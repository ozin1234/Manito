import unittest

import torch
from PIL import Image

from kroad_photo_ml.ssd_cnn import SsdNetwork, photo_tensor


class SsdTests(unittest.TestCase):
    def test_empty_full_scene_controls_train_the_classifier_instead_of_being_ignored(self):
        torch.set_num_threads(2)
        torch.manual_seed(381)
        network = SsdNetwork().train()
        for layer in network.modules():
            if isinstance(layer, torch.nn.BatchNorm2d):
                layer.eval()
        image, geometry = photo_tensor(Image.new("RGB", (640, 360), (128, 128, 128)))
        self.assertEqual(tuple(image.shape), (3, 320, 320))
        self.assertEqual(geometry, (0, 70, 320, 180))
        losses = network([image], [{"boxes": torch.zeros(0, 4), "labels": torch.zeros(0, dtype=torch.long)}])
        self.assertGreater(float(losses["classification"].detach()), 0)
        sum(losses.values()).backward()
        self.assertTrue(any(parameter.grad is not None and float(parameter.grad.abs().sum()) > 0 for parameter in network.detector.head.classification_head.parameters()))
        network.eval()
        with torch.inference_mode():
            prediction, _ = network.detections(Image.new("RGB", (640, 360)))
        self.assertTrue(torch.isfinite(prediction["scores"]).all())
        self.assertLessEqual(len(prediction["scores"]), 20)
