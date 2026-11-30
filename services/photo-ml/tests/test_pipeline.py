import base64
import io
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.svm import SVC

from kroad_photo_ml.data import decode_data_url, decode_image, read_manifest, prepare_manifest
from kroad_photo_ml.model import PhotoModel, probabilities, rbf_probabilities
from kroad_photo_ml.server import make_server
from kroad_photo_ml.train import train, select_policy
from kroad_photo_ml.public_data import choose_holdout, prepare_public


def test_images(root):
    """Synthetic noise only: this fixture is not evidence of real photo accuracy."""
    rows, counter = [], 0
    for split, count in [("train", 2), ("validation", 1), ("test", 1)]:
        for label in ("none", "pothole"):
            for _ in range(count):
                counter += 1
                image = Image.fromarray(np.random.default_rng(counter).integers(0, 255, (64, 64, 3), dtype=np.uint8))
                file = f"{counter}.png"
                image.save(root / file)
                rows.append({"id": str(counter), "file": file, "issueType": label, "incidentId": str(counter), "split": split,
                             "humanVerified": True, "trainingAllowed": True, "source": "Generated synthetic unit-test fixture only"})
    return rows


class FakeFeatures:
    def samples(self, rows, cache_dir=None):
        values = np.zeros((len(rows), 576))
        for index, row in enumerate(rows):
            values[index, 0] = 1 if row.issue_type == "pothole" else -1
        return values

    def images(self, images):
        values = np.zeros((len(images), 576))
        values[:, 0] = 1
        return values


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="kroad-ml-unit-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.rows = test_images(self.root)
        self.manifest = self.root / "manifest.jsonl"
        self.write_rows()

    def write_rows(self):
        self.manifest.write_text("".join(json.dumps(row) + "\n" for row in self.rows), encoding="utf-8")

    def train_fixture(self):
        folder = self.root / "model"
        meta = train(self.manifest, folder, dataset_kind="synthetic", extractor=FakeFeatures())
        return folder, meta

    def test_permissions_and_human_review_are_required(self):
        for field in ("trainingAllowed", "humanVerified"):
            self.rows[0][field] = False
            self.write_rows()
            with self.assertRaisesRegex(ValueError, "verification"):
                read_manifest(self.manifest)
            self.rows[0][field] = True

    def test_image_path_cannot_escape_root(self):
        self.rows[0]["file"] = "../outside.png"
        self.write_rows()
        with self.assertRaisesRegex(ValueError, "escapes"):
            read_manifest(self.manifest)

    def test_same_photo_cannot_be_copied_between_splits(self):
        (self.root / self.rows[-1]["file"]).write_bytes((self.root / self.rows[0]["file"]).read_bytes())
        with self.assertRaisesRegex(ValueError, "Duplicate photo"):
            read_manifest(self.manifest)

    def test_reencoded_near_duplicate_is_rejected(self):
        image = Image.open(self.root / self.rows[0]["file"]).convert("RGB")
        image.save(self.root / "reencoded.jpg", quality=98)
        self.rows[-1]["file"] = "reencoded.jpg"
        self.write_rows()
        with self.assertRaisesRegex(ValueError, "near duplicate"):
            read_manifest(self.manifest)

    def test_same_incident_cannot_cross_splits(self):
        self.rows[-1]["incidentId"] = self.rows[0]["incidentId"]
        self.write_rows()
        with self.assertRaisesRegex(ValueError, "Incident leaks"):
            read_manifest(self.manifest)

    def test_missing_held_out_class_blocks_training(self):
        self.rows = [row for row in self.rows if not (row["split"] == "test" and row["issueType"] == "none")]
        self.write_rows()
        with self.assertRaisesRegex(ValueError, "Every training class"):
            self.train_fixture()

    def test_prepare_never_marks_unreviewed_photos_as_verified(self):
        output = self.root / "draft.jsonl"
        self.assertEqual(prepare_manifest(self.root, output), 8)
        first = json.loads(output.read_text().splitlines()[0])
        self.assertFalse(first["humanVerified"])
        self.assertFalse(first["trainingAllowed"])
        with self.assertRaisesRegex(ValueError, "overwrite"):
            prepare_manifest(self.root, output)

    def test_public_preparation_preserves_existing_directory_contents(self):
        retained = self.root / "keep.txt"
        retained.write_text("user data", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "not empty"):
            prepare_public(self.root)
        self.assertEqual(retained.read_text(), "user data")

    def test_corrupt_mismatched_and_oversized_images_are_rejected(self):
        with self.assertRaises(ValueError):
            decode_data_url("data:image/png;base64,invalid")
        raw = (self.root / "1.png").read_bytes()
        with self.assertRaisesRegex(ValueError, "MIME"):
            decode_image(raw, "image/jpeg")
        with self.assertRaisesRegex(ValueError, "3 MiB"):
            decode_image(b"x" * (3 * 1024 * 1024 + 1))

    def test_head_export_matches_sklearn_binary_and_multiclass(self):
        rng = np.random.default_rng(42)
        features = rng.normal(size=(60, 576))
        for count in (2, 3):
            model = LogisticRegression(max_iter=1000).fit(features, np.arange(60) % count)
            np.testing.assert_allclose(probabilities(features, model.coef_, model.intercept_), model.predict_proba(features), rtol=1e-10)

    def test_safe_rbf_export_preserves_sklearn_decision_boundary(self):
        rng = np.random.default_rng(45)
        features = rng.normal(size=(60, 576))
        model = SVC(C=1).fit(features, np.arange(60) % 2)
        scores = rbf_probabilities(features, model.support_vectors_, model.dual_coef_, model.intercept_, model._gamma)
        np.testing.assert_allclose(np.log(scores[:, 1] / scores[:, 0]), model.decision_function(features), atol=1e-10)

    def test_synthetic_training_never_qualifies_for_assist(self):
        folder, metadata = self.train_fixture()
        self.assertFalse(metadata["assistEligible"])
        self.assertFalse(metadata["acceptance"]["enabled"])
        self.assertEqual(metadata["evaluation"]["test"]["samples"], 2)
        model = PhotoModel(folder, FakeFeatures())
        result = model.predict(Image.new("RGB", (64, 64)))
        self.assertEqual(result["datasetKind"], "synthetic")
        self.assertTrue(result["abstained"])
        self.assertEqual(result["candidates"][0]["issueType"], "pothole")
        self.assertEqual(sum(row["score"] for row in result["candidates"]), 1)
        with self.assertRaisesRegex(ValueError, "never overwritten"):
            train(self.manifest, folder, dataset_kind="synthetic", extractor=FakeFeatures())

    def test_artifact_tampering_is_rejected(self):
        folder, metadata = self.train_fixture()
        (folder / "head.npz").write_bytes(b"corrupted")
        with self.assertRaisesRegex(ValueError, "digest"):
            PhotoModel(folder, FakeFeatures())
        metadata["assistEligible"] = True
        (folder / "model.json").write_text(json.dumps(metadata), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "digest"):
            PhotoModel(folder, FakeFeatures())

    def test_too_few_validation_cases_cannot_enable_acceptance(self):
        result = select_policy(np.array([[0.01, 0.99]] * 9), np.array(["pothole"] * 9), ["none", "pothole"])
        self.assertFalse(result["enabled"])

    def test_uneven_capture_routes_still_have_a_populated_independent_holdout(self):
        groups = np.repeat(np.arange(20), [400] + [40] * 19)
        labels = np.asarray(["pothole" if index % 4 == 0 else "road_damage" for index in range(len(groups))])
        remaining, holdout = choose_holdout(np.arange(len(groups)), labels, groups, 0.2, 42)
        self.assertFalse(set(groups[remaining]) & set(groups[holdout]))
        self.assertGreater(len(holdout) / len(groups), 0.12)
        self.assertLess(len(holdout) / len(groups), 0.3)
        self.assertTrue(all((labels[holdout] == label).sum() >= 20 for label in set(labels)))

    def test_authenticated_http_roundtrip_and_invalid_image(self):
        folder, _ = self.train_fixture()
        token = "unit-test-token-with-at-least32characters"
        server = make_server(PhotoModel(folder, FakeFeatures()), token, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        def request(route, payload=None, authorized=True):
            headers = {"Content-Type": "application/json"}
            if authorized:
                headers["Authorization"] = "Bearer " + token
            return urllib.request.urlopen(urllib.request.Request(base + route, data=json.dumps(payload).encode() if payload is not None else None, headers=headers), timeout=3)
        try:
            with self.assertRaises(urllib.error.HTTPError) as error:
                request("/healthz", authorized=False)
            self.assertEqual(error.exception.code, 401)
            with request("/healthz") as response:
                self.assertEqual(json.load(response)["datasetKind"], "synthetic")
                self.assertIsNone(response.headers.get("Access-Control-Allow-Origin"))
            photo = "data:image/png;base64," + base64.b64encode((self.root / "1.png").read_bytes()).decode()
            with request("/v1/classify", {"photoDataUrl": photo}) as response:
                self.assertEqual(json.load(response)["candidates"][0]["issueType"], "pothole")
            with self.assertRaises(urllib.error.HTTPError) as error:
                request("/v1/classify", {"photoDataUrl": "invalid"})
            self.assertEqual(error.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)


if __name__ == "__main__":
    unittest.main()
