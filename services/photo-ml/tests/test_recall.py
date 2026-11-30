import hashlib
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile, ZIP_STORED, ZIP_DEFLATED

import numpy as np

from kroad_photo_ml.recall_metrics import (balanced_mining_weights, binary_metrics, choose_operating_point,
                                          cluster_intervals, wilson)
from kroad_photo_ml.remote_zip import RemoteZipReader, ZipSlice
from kroad_photo_ml.recall_data import group_italy, similar


class RecallMetricsTests(unittest.TestCase):
    def test_recall_improvement_must_not_accept_an_all_positive_classifier(self):
        labels = [True] * 50 + [False] * 50
        point = choose_operating_point(labels, [0.9] * 100)
        self.assertFalse(point["constraintsMet"])
        self.assertEqual(point["metrics"]["falsePositiveRate"], 1)

    def test_lower_validation_threshold_can_recover_weak_positives_without_spamming_negatives(self):
        labels = [True] * 50 + [False] * 50
        scores = [0.9] * 10 + [0.4] * 40 + [0.1] * 50
        self.assertEqual(binary_metrics(labels, scores, 0.5)["recall"], 0.2)
        point = choose_operating_point(labels, scores)
        self.assertTrue(point["constraintsMet"])
        self.assertEqual(point["metrics"]["recall"], 1)
        self.assertEqual(point["metrics"]["falsePositiveRate"], 0)

    def test_hard_negative_mining_keeps_the_two_classes_balanced(self):
        labels = [0] * 90 + [1] * 10
        original = balanced_mining_weights(labels)
        mined = balanced_mining_weights(labels, [0, 1])
        self.assertGreater(mined[0], original[0])
        self.assertAlmostEqual(mined[:90].sum(), mined[90:].sum())
        with self.assertRaises(ValueError):
            balanced_mining_weights(labels, [95])

    def test_intervals_do_not_report_perfect_certainty_for_a_small_perfect_sample(self):
        lower, upper = wilson(10, 10)
        self.assertLess(lower, 0.8)
        self.assertLessEqual(upper, 1.00000001)
        self.assertEqual(wilson(0, 0), [None, None])

    def test_cluster_bootstrap_retains_group_uncertainty(self):
        labels = [1, 1, 0, 0] * 10
        scores = [0.9, 0.1, 0.8, 0.1] * 10
        groups = [str(i // 4) for i in range(40)]
        result = cluster_intervals(labels, scores, groups, 0.5, repeats=100)
        self.assertEqual(result["groups"], 10)
        self.assertLessEqual(result["recall"][0], 0.5)
        self.assertGreaterEqual(result["recall"][1], 0.5)

    def test_reencoded_duplicates_need_both_visual_hashes_or_exact_pixels(self):
        a = {"pixelSha256": "a", "dhash": 0, "phash": 0}
        self.assertTrue(similar(a, {"pixelSha256": "a", "dhash": 1000, "phash": 1000}))
        self.assertTrue(similar(a, {"pixelSha256": "b", "dhash": 1, "phash": 1}))
        self.assertFalse(similar(a, {"pixelSha256": "b", "dhash": 1, "phash": (1 << 63) - 1}))

    def test_dates_and_video_frames_share_conservative_capture_groups(self):
        self.assertEqual(group_italy("20250223_144944.jpg"), group_italy("vlcsnap-2025-02-23-17h03m54s730.jpg"))
        self.assertEqual(group_italy("vlcsnap-00162.jpg"), group_italy("vlcsnap-00543.jpg"))


class PublicArchiveTests(unittest.TestCase):
    def test_nested_stored_archive_is_read_with_crc_validation_without_fetching_13gb(self):
        inner = io.BytesIO()
        with ZipFile(inner, "w", ZIP_DEFLATED) as z:
            z.writestr("train/example.xml", "<annotation>published ground truth</annotation>")
        outer = io.BytesIO()
        with ZipFile(outer, "w", ZIP_STORED) as z:
            z.writestr("RDD2022/Country.zip", inner.getvalue())
        raw = outer.getvalue()
        with tempfile.TemporaryDirectory(prefix="kroad-range-test-") as tmp:
            reader = RemoteZipReader("https://public.example/asset", len(raw), tmp)
            cache = Path(tmp) / f"0-{len(raw)-1}.bin"
            cache.write_bytes(raw)
            reader.ranges.append((0, len(raw) - 1, cache))
            with patch("requests.Session.get", side_effect=AssertionError("Must use the reviewed cached bytes")):
                with ZipFile(reader) as parent:
                    sliced = ZipSlice(reader, parent.getinfo("RDD2022/Country.zip"))
                    with ZipFile(sliced) as child:
                        self.assertEqual(child.read("train/example.xml"), b"<annotation>published ground truth</annotation>")

    def test_wrong_length_cache_is_rejected(self):
        with tempfile.TemporaryDirectory(prefix="kroad-range-test-") as tmp:
            (Path(tmp) / "0-99.bin").write_bytes(b"short")
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                RemoteZipReader("https://public.example/asset", 100, tmp)


class LocalizedCnnTests(unittest.TestCase):
    def test_center_targets_keep_edge_objects_valid_and_padding_negative(self):
        from PIL import Image
        from kroad_photo_ml.center_cnn import letterbox, targets
        _, geometry = letterbox(Image.new("RGB", (640, 360)))
        target, valid = targets([[620, 340, 639, 359]], geometry)
        self.assertEqual(float(target.max()), 1)
        self.assertEqual(float((target.eq(1) * valid).sum()), 1)
        self.assertEqual(float(valid[0, 0].sum()), 0)
        self.assertGreater(float(valid.sum()), 0)
        self.assertTrue(np.isfinite(target.numpy()).all())

    def test_focal_loss_penalizes_false_positives_and_missed_centers(self):
        import torch
        from kroad_photo_ml.center_cnn import focal_loss
        target, valid = torch.zeros(1, 1, 4, 4), torch.ones(1, 1, 4, 4)
        target[0, 0, 2, 2] = 1
        good = torch.full_like(target, -5)
        good[0, 0, 2, 2] = 5
        self.assertLess(float(focal_loss(good, target, valid)), float(focal_loss(-good, target, valid)))
        self.assertEqual(float(focal_loss(good, target, valid * 0)), 0)

    def test_center_weights_roundtrip_with_full_scene_geometry(self):
        import torch
        from kroad_photo_ml.center_cnn import CenterNetwork
        from kroad_photo_ml.localized_cnn import save_weights, load_weights
        torch.set_num_threads(2)
        original = CenterNetwork().eval()
        with tempfile.TemporaryDirectory(prefix="kroad-center-test-") as tmp:
            file = Path(tmp) / "network.npz"
            save_weights(original, file)
            copied = CenterNetwork().eval()
            load_weights(copied, file)
            image = torch.zeros(1, 3, 384, 384)
            with torch.inference_mode():
                self.assertEqual(tuple(original(image).shape), (1, 1, 24, 24))
                torch.testing.assert_close(original(image), copied(image), rtol=0, atol=0)

    def test_small_windows_cover_corners_and_do_not_escape_the_photo(self):
        from kroad_photo_ml.localized_cnn import windows, square_box
        boxes = windows(640, 360)
        self.assertEqual(boxes[0], (0, 0, 640, 360))
        self.assertGreater(len(boxes), 5)
        self.assertTrue(all(0 <= x1 < x2 <= 640 and 0 <= y1 < y2 <= 360 for x1, y1, x2, y2 in boxes))
        roi = square_box([600, 320, 639, 359], 640, 360)
        self.assertTrue(roi[0] <= 600 and roi[1] <= 320 and roi[2] >= 639 and roi[3] >= 359)

    def test_numeric_cnn_weights_roundtrip_and_reject_tampering(self):
        import torch
        from kroad_photo_ml.localized_cnn import network, save_weights, load_weights
        torch.set_num_threads(2)
        torch.manual_seed(38)
        model = network().eval()
        with tempfile.TemporaryDirectory(prefix="kroad-cnn-test-") as tmp:
            file = Path(tmp) / "network.npz"
            save_weights(model, file)
            copied = network().eval()
            load_weights(copied, file)
            image = torch.rand(1, 3, 224, 224)
            with torch.inference_mode():
                torch.testing.assert_close(model(image), copied(image), rtol=0, atol=0)
            np.savez_compressed(file, invalid=np.ones(2))
            with self.assertRaisesRegex(ValueError, "parameter names"):
                load_weights(copied, file)
