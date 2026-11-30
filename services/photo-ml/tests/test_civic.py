import hashlib
import json
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from kroad_photo_ml.civic_data import background_window
from kroad_photo_ml.civic_model import CivicPhotoModel
from kroad_photo_ml.civic_train import known_indexes
from kroad_photo_ml.model import model_id
from kroad_photo_ml.taxonomy import PROTOCOL
from kroad_photo_ml.civic_features import EXTRACTOR, DIMENSION


class CivicTests(unittest.TestCase):
    def test_unannotated_street_frames_are_not_invented_as_negative_labels(self):
        from kroad_photo_ml.street_litter import annotated_issue_targets
        self.assertIsNone(annotated_issue_targets(set()))
        self.assertEqual(annotated_issue_targets({4}), {"trash_scattered": False, "trash_pile": False})
        self.assertEqual(annotated_issue_targets({2, 6}), {"trash_scattered": True, "trash_pile": True})
        with self.assertRaisesRegex(ValueError, "Unrecognized"):
            annotated_issue_targets({99})

    def test_failed_road_candidate_cannot_replace_the_existing_baseline(self):
        from kroad_photo_ml.bundle import create_bundle
        candidate = SimpleNamespace(metadata={"headType": "ssdlite_pothole", "datasetKind": "public_pilot", "assistEligible": False, "externalEvaluationPending": False})
        civic = SimpleNamespace(metadata={"headType": "civic_multilabel", "training": {"geometryShortcutMitigation": True}})
        with tempfile.TemporaryDirectory(prefix="kroad-promotion-test-") as tmp:
            output = Path(tmp) / "release"
            with patch("kroad_photo_ml.model.load_photo_model", side_effect=[candidate, civic]):
                with self.assertRaisesRegex(ValueError, "failed qualification"):
                    create_bundle("candidate", "civic", output)
            self.assertFalse(output.exists())

    def test_square_geometry_removes_letterbox_aspect_ratio_shortcut(self):
        import torch
        from kroad_photo_ml.civic_features import CivicFeatures
        features = object.__new__(CivicFeatures)
        features.network = lambda values: values
        features.geometry = "resize_square"
        rectangle, square = Image.new("RGB", (400, 200), "white"), Image.new("RGB", (200, 200), "white")
        values = features.images([rectangle, square])
        np.testing.assert_allclose(values[0], values[1], rtol=0, atol=0)
        features.geometry = "letterbox"
        values = features.images([rectangle, square])
        self.assertFalse(np.allclose(values[0], values[1]))

    def test_missing_issue_annotations_are_not_used_as_negative_training_labels(self):
        rows = [{"split": "train", "targets": {"flooding": True}},
                {"split": "train", "targets": {"trash_scattered": True}},
                {"split": "train", "targets": {"trash_scattered": False}},
                {"split": "test", "targets": {"trash_scattered": False}}]
        self.assertEqual(known_indexes(rows, "trash_scattered", "train").tolist(), [1, 2])
        self.assertEqual(known_indexes(rows, "flooding", "train").tolist(), [0])

    def test_background_crops_exclude_every_publisher_target_pixel(self):
        mask = Image.new("L", (300, 200))
        ImageDraw.Draw(mask).rectangle((0, 0, 150, 200), fill=255)
        box = background_window(mask)
        self.assertIsNotNone(box)
        self.assertEqual(np.asarray(mask.crop(box)).max(), 0)
        self.assertIsNone(background_window(Image.new("L", (300, 200), 255)))

    def test_independent_heads_can_report_two_clues_without_claiming_operational_readiness(self):
        class FakeFeatures:
            def images(self, images):
                return np.zeros((len(images), DIMENSION))
        with tempfile.TemporaryDirectory(prefix="kroad-civic-test-") as tmp:
            root, arrays = Path(tmp), {}
            heads = {}
            for issue in ("trash_scattered", "flooding"):
                for key, value in {"mean": np.zeros(DIMENSION), "scale": np.ones(DIMENSION), "coefficient": np.zeros((1, DIMENSION)), "intercept": np.asarray([3.0])}.items():
                    arrays[issue + "." + key] = value
                heads[issue] = {"kind": "linear", "threshold": .7, "heldOutCriteriaPassed": True}
            np.savez_compressed(root / "heads.npz", **arrays)
            meta = {"protocol": PROTOCOL, "extractor": EXTRACTOR, "headType": "civic_multilabel", "datasetKind": "public_pilot",
                    "assistEligible": False, "heads": heads, "headsSha256": hashlib.sha256((root / "heads.npz").read_bytes()).hexdigest()}
            meta["modelId"] = model_id(meta)
            (root / "model.json").write_text(json.dumps(meta), encoding="utf-8")
            prediction = CivicPhotoModel(root, FakeFeatures()).predict(Image.new("RGB", (200, 200)))
            self.assertEqual(sum(item["predicted"] for item in prediction["evidence"]), 2)
            self.assertFalse(prediction["assistEligible"])
            self.assertAlmostEqual(sum(item["score"] for item in prediction["candidates"]), 1)
            meta["assistEligible"] = True
            meta["modelId"] = model_id(meta)
            (root / "model.json").write_text(json.dumps(meta), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "metadata"):
                CivicPhotoModel(root, FakeFeatures())
            meta.update(headType="pooled_pothole", assistEligible=False, pooling="max", decisionThreshold=.7, externalEvaluationPending=True,
                        heads={"pothole": {"kind": "linear", "threshold": .7, "heldOutCriteriaPassed": False}})
            single = {"pothole." + key.split(".", 1)[1]: value for key, value in arrays.items() if key.startswith("flooding.")}
            np.savez_compressed(root / "heads.npz", **single)
            meta["headsSha256"] = hashlib.sha256((root / "heads.npz").read_bytes()).hexdigest()
            meta["modelId"] = model_id(meta)
            (root / "model.json").write_text(json.dumps(meta), encoding="utf-8")
            prediction = CivicPhotoModel(root, FakeFeatures()).predict(Image.new("RGB", (200, 200)))
            self.assertEqual(prediction["candidates"][0]["issueType"], "pothole")
            self.assertEqual(prediction["evaluationStage"], "pending")
            self.assertFalse(prediction["assistEligible"])
