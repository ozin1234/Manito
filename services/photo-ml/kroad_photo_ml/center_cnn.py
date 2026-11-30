"""Full-scene pothole center supervision; search windows are not object bounds."""

import hashlib
import json
import random
from collections import OrderedDict
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torchvision import transforms
from torchvision.models import MobileNet_V3_Large_Weights, mobilenet_v3_large

from .data import decode_image
from .localized_cnn import CLASSES, NORMALIZE, load_weights
from .model import model_id
from .taxonomy import PROTOCOL

EXTRACTOR = "mobilenet_v3_large.imagenet1k_v2.center384.s16.v1"
SIDE, STRIDE = 384, 16
GRID = SIDE // STRIDE


def letterbox(image):
    resized = ImageOps.contain(image, (SIDE, SIDE), Image.Resampling.BILINEAR)
    left, top = (SIDE - resized.width) // 2, (SIDE - resized.height) // 2
    frame = Image.new("RGB", (SIDE, SIDE), (124, 116, 104))
    frame.paste(resized, (left, top))
    geometry = (left, top, resized.width, resized.height, image.width, image.height)
    return NORMALIZE(frame), geometry


def targets(boxes, geometry):
    left, top, width, height, original_width, original_height = geometry
    xs, ys = np.meshgrid(np.arange(GRID), np.arange(GRID))
    # Include partially covered edge cells, including centers of clipped objects.
    valid = ((xs * STRIDE < left + width) & ((xs + 1) * STRIDE > left) &
             (ys * STRIDE < top + height) & ((ys + 1) * STRIDE > top)).astype(np.float32)
    heat = np.zeros((GRID, GRID), dtype=np.float32)
    for x1, y1, x2, y2 in boxes:
        cx = min(GRID - 1, max(0, int((left + (x1 + x2) * width / original_width / 2) / STRIDE)))
        cy = min(GRID - 1, max(0, int((top + (y1 + y2) * height / original_height / 2) / STRIDE)))
        radius = min(3, max(1, int(min((x2 - x1) * width / original_width, (y2 - y1) * height / original_height) / STRIDE / 3)))
        sigma = (2 * radius + 1) / 6
        distance = (xs - cx) ** 2 + (ys - cy) ** 2
        gaussian = np.exp(-distance / (2 * sigma * sigma))
        gaussian[(abs(xs - cx) > radius) | (abs(ys - cy) > radius)] = 0
        heat = np.maximum(heat, gaussian.astype(np.float32))
    return torch.from_numpy(heat)[None], torch.from_numpy(valid)[None]


class CenterNetwork(torch.nn.Module):
    def __init__(self, pretrained=False):
        super().__init__()
        self.features = mobilenet_v3_large(weights=MobileNet_V3_Large_Weights.IMAGENET1K_V2 if pretrained else None).features[:13]
        self.classifier = torch.nn.Sequential(torch.nn.Conv2d(112, 64, 3, padding=1), torch.nn.GroupNorm(8, 64),
                                               torch.nn.ReLU(), torch.nn.Conv2d(64, 1, 1))
        torch.nn.init.constant_(self.classifier[-1].bias, -2.19)

    def forward(self, images):
        return self.classifier(self.features(images))

    def score_map(self, image):
        values, geometry = letterbox(image)
        _, valid = targets([], geometry)
        with torch.inference_mode():
            score = self(values[None]).sigmoid()[0, 0].cpu().numpy()
        return score * valid[0].numpy(), geometry

    def score_image(self, image):
        values, _ = self.score_map(image)
        return float(values.max())


def focal_loss(logits, target, valid):
    probability = logits.sigmoid().clamp(1e-5, 1 - 1e-5)
    positives = (target == 1).float() * valid
    negatives = (target < 1).float() * valid
    positive_loss = -(probability.log() * (1 - probability).square() * positives).sum()
    negative_loss = -((1 - probability).log() * probability.square() * (1 - target).pow(4) * negatives).sum()
    return (positive_loss + negative_loss) / positives.sum().clamp_min(1)


class SceneDataset(torch.utils.data.Dataset):
    def __init__(self, rows, root):
        self.rows, self.root, self.cache = rows, Path(root), OrderedDict()
        self.samples = [(index, None, int(bool(row["potholeBoxes"]))) for index, row in enumerate(rows)]
        self.augment = True
        self.jitter = transforms.ColorJitter(brightness=0.2, contrast=0.2, saturation=0.1, hue=0.015)

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, index):
        if index not in self.cache:
            self.cache[index] = decode_image((self.root / self.rows[index]["file"]).read_bytes())
            if len(self.cache) > 8:
                self.cache.popitem(last=False)
        image = self.cache[index]
        boxes = self.rows[index]["potholeBoxes"]
        if self.augment:
            if random.random() < 0.5:
                boxes = [[image.width - x2, y1, image.width - x1, y2] for x1, y1, x2, y2 in boxes]
                image = ImageOps.mirror(image)
            image = self.jitter(image)
        values, geometry = letterbox(image)
        heat, valid = targets(boxes, geometry)
        return values, heat, valid


class CenterPhotoModel:
    def __init__(self, folder):
        torch.set_num_threads(2)
        self.folder = Path(folder).resolve()
        file = self.folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Center metadata is too large")
        self.metadata = json.loads(file.read_text(encoding="utf-8"))
        meta, threshold = self.metadata, self.metadata.get("decisionThreshold")
        if (meta.get("protocol") != PROTOCOL or meta.get("extractor") != EXTRACTOR or meta.get("headType") != "center_heatmap" or
            meta.get("classes") != CLASSES or meta.get("modelId") != model_id(meta) or meta.get("pooling") != "max" or
            type(threshold) not in {int, float} or not 0 < threshold < 1 or type(meta.get("assistEligible")) is not bool or
            meta.get("datasetKind") not in {"public_pilot", "field"} or meta.get("advisoryScope") != "pothole_evidence_only"):
            raise ValueError("Invalid center model version, classes or operating point")
        if meta["assistEligible"] and (meta.get("externalEvaluationPending") is not False or meta.get("externalEvaluation", {}).get("advisoryCriteriaPassed") is not True):
            raise ValueError("Center model has no sealed passing external evaluation")
        weights = self.folder / "network.npz"
        if hashlib.sha256(weights.read_bytes()).hexdigest() != meta.get("weightsSha256"):
            raise ValueError("Center weights digest is invalid")
        self.network = CenterNetwork().eval()
        load_weights(self.network, weights)

    def predict(self, image):
        values, geometry = self.network.score_map(image)
        raw = float(values.max())
        threshold = self.metadata["decisionThreshold"]
        score = float(np.clip(0.5 + (raw - threshold) / 2, 0, 1))
        candidates = [{"issueType": "pothole", "score": score}, {"issueType": "not_pothole", "score": 1 - score}]
        candidates.sort(key=lambda candidate: candidate["score"], reverse=True)
        left, top, width, height, _, _ = geometry
        regions, remaining = [], values.copy()
        for _ in range(2):
            y, x = np.unravel_index(remaining.argmax(), remaining.shape)
            if remaining[y, x] < threshold:
                break
            cx, cy = ((x + 0.5) * STRIDE - left) / width, ((y + 0.5) * STRIDE - top) / height
            x1, y1, x2, y2 = max(0, cx - 0.15), max(0, cy - 0.15), min(1, cx + 0.15), min(1, cy + 0.15)
            if x1 < x2 and y1 < y2:
                regions.append({"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1})
            remaining[max(0, y - 2):y + 3, max(0, x - 2):x + 3] = 0
        return {"protocol": PROTOCOL, "modelId": self.metadata["modelId"], "datasetKind": self.metadata["datasetKind"],
                "assistEligible": self.metadata["assistEligible"], "advisoryScope": "pothole_evidence_only",
                "evaluationStage": "pending" if self.metadata.get("externalEvaluationPending") else "country_holdout_passed" if self.metadata["assistEligible"] else "country_holdout_failed",
                "regions": regions, "abstained": raw < threshold, "candidates": candidates}
