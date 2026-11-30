"""Supervised pothole evidence model with annotation-guided training and local views.

Negative means 'no annotated pothole', never 'no civic issue'. The model cannot
decide depth, road safety, legal liability, consent, or whether to submit a report.
"""

import hashlib
import json
import math
import random
from collections import OrderedDict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import torch
from PIL import Image, ImageOps
from torchvision import transforms
from torchvision.models import MobileNet_V3_Large_Weights, mobilenet_v3_large

from .data import decode_image
from .model import canonical_json, model_id
from .taxonomy import PROTOCOL
from .recall_metrics import binary_metrics, choose_operating_point

LOCAL_EXTRACTOR = "mobilenet_v3_large.imagenet1k_v2.local224.avgmax.v1"
CLASSES = ["not_pothole", "pothole"]
NORMALIZE = transforms.Compose([transforms.PILToTensor(), transforms.ConvertImageDtype(torch.float32),
                                transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])


class AverageAndMaxPool(torch.nn.Module):
    def forward(self, values):
        return torch.cat((values.mean(dim=(2, 3), keepdim=True), values.amax(dim=(2, 3), keepdim=True)), dim=1)


def network(pretrained=False):
    model = mobilenet_v3_large(weights=MobileNet_V3_Large_Weights.IMAGENET1K_V2 if pretrained else None)
    model.avgpool = AverageAndMaxPool()
    model.classifier = torch.nn.Sequential(torch.nn.Linear(1920, 256), torch.nn.Hardswish(), torch.nn.Dropout(0.2), torch.nn.Linear(256, 1))
    return model


def tensor(image):
    image = ImageOps.contain(image, (224, 224), Image.Resampling.BILINEAR)
    frame = Image.new("RGB", (224, 224), (124, 116, 104))
    frame.paste(image, ((224 - image.width) // 2, (224 - image.height) // 2))
    return NORMALIZE(frame)


def windows(width, height):
    result = [(0, 0, width, height)]
    for fraction, grid in ((0.75, 2), (0.45, 3)):
        side = max(32, int(min(width, height) * fraction))
        for y in np.linspace(0, height - side, grid).round().astype(int):
            for x in np.linspace(0, width - side, grid).round().astype(int):
                box = (int(x), int(y), int(x + side), int(y + side))
                if box not in result:
                    result.append(box)
    return result


def square_box(box, width, height, factor=1.8):
    x1, y1, x2, y2 = box
    side = min(max(64, int(max(x2 - x1, y2 - y1) * factor)), width, height)
    left = max(0, min(width - side, int((x1 + x2 - side) / 2)))
    top = max(0, min(height - side, int((y1 + y2 - side) / 2)))
    return left, top, left + side, top + side


def overlaps(a, b):
    return min(a[2], b[2]) > max(a[0], b[0]) and min(a[3], b[3]) > max(a[1], b[1])


class PatchDataset(torch.utils.data.Dataset):
    def __init__(self, rows, root):
        self.rows, self.root = rows, Path(root)
        self.samples, self.cache = [], OrderedDict()
        self.augment = True
        self.jitter = transforms.ColorJitter(brightness=0.2, contrast=0.2, saturation=0.1, hue=0.015)
        for index, row in enumerate(rows):
            width, height = row["width"], row["height"]
            boxes = row["potholeBoxes"]
            if boxes:
                ranked = sorted(boxes, key=lambda box: (box[2] - box[0]) * (box[3] - box[1]), reverse=True)[:3]
                for box in ranked:
                    self.samples.append((index, square_box(box, width, height, 1.5), 1))
                    self.samples.append((index, square_box(box, width, height, 2.5), 1))
                    self.samples.append((index, square_box(box, width, height, 5.0), 1))
                if any((box[2] - box[0]) * (box[3] - box[1]) / (width * height) >= 0.003 for box in boxes):
                    self.samples.append((index, (0, 0, width, height), 1))
                negatives = [box for box in windows(width, height)[1:] if not any(overlaps(box, positive) for positive in boxes)]
                for box in negatives[:2]:
                    self.samples.append((index, box, 0))
            else:
                self.samples.append((index, (0, 0, width, height), 0))
                # Cracks, manholes, markings and repaired asphalt retain negative labels.
                for box in row.get("otherBoxes", [])[:2]:
                    self.samples.append((index, square_box(box, width, height), 0))
                for box in windows(width, height)[1:3]:
                    self.samples.append((index, box, 0))

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, index):
        row_index, box, label = self.samples[index]
        if row_index not in self.cache:
            self.cache[row_index] = decode_image((self.root / self.rows[row_index]["file"]).read_bytes())
            if len(self.cache) > 8:
                self.cache.popitem(last=False)
        image = self.cache[row_index].crop(box)
        if self.augment:
            if random.random() < 0.5:
                image = ImageOps.mirror(image)
            image = self.jitter(image)
        return tensor(image), torch.tensor(float(label))


def view_scores(model, image, batch_size=16):
    boxes = windows(*image.size)
    values = []
    with torch.inference_mode():
        for start in range(0, len(boxes), batch_size):
            batch = torch.stack([tensor(image.crop(box)) for box in boxes[start:start + batch_size]])
            values.extend(model(batch).reshape(-1).sigmoid().cpu().tolist())
    return np.asarray(values, dtype=float)


def pooled(values, mode):
    ordered = np.sort(values)
    return float(ordered[-1] if mode == "max" else ordered[-min(2, len(values)):].mean())


def save_weights(model, filename):
    np.savez_compressed(filename, **{key: value.detach().cpu().numpy() for key, value in model.state_dict().items()})


def load_weights(model, filename):
    if Path(filename).stat().st_size > 64_000_000:
        raise ValueError("CNN weights exceed supported size")
    with ZipFile(filename) as archive:
        if sum(info.file_size for info in archive.infolist()) > 96_000_000:
            raise ValueError("CNN weights expand beyond supported size")
    reference = model.state_dict()
    state = {}
    with np.load(filename, allow_pickle=False) as arrays:
        if set(arrays.files) != set(reference):
            raise ValueError("CNN parameter names do not match the fixed architecture")
        for key, target in reference.items():
            value = arrays[key]
            if value.shape != tuple(target.shape) or not np.isfinite(value).all():
                raise ValueError("Invalid CNN parameter shape or numbers")
            state[key] = torch.from_numpy(value.copy()).to(dtype=target.dtype)
    model.load_state_dict(state, strict=True)


class LocalizedCnnModel:
    def __init__(self, folder):
        torch.set_num_threads(2)
        self.folder = Path(folder).resolve()
        filename = self.folder / "model.json"
        if filename.stat().st_size > 2_000_000:
            raise ValueError("CNN metadata is too large")
        self.metadata = json.loads(filename.read_text(encoding="utf-8"))
        meta = self.metadata
        if meta.get("protocol") != PROTOCOL or meta.get("extractor") != LOCAL_EXTRACTOR or meta.get("modelId") != model_id(meta):
            raise ValueError("CNN metadata digest or version is invalid")
        threshold = meta.get("decisionThreshold")
        if (meta.get("headType") != "localized_cnn" or meta.get("classes") != CLASSES or meta.get("pooling") not in {"max", "top2"} or
            type(threshold) not in {int, float} or not 0 < threshold < 1 or type(meta.get("assistEligible")) is not bool or
            meta.get("datasetKind") not in {"public_pilot", "field"} or meta.get("advisoryScope") != "pothole_evidence_only"):
            raise ValueError("Invalid CNN classes or operating point")
        if meta["assistEligible"] and (meta.get("externalEvaluationPending") is not False or meta.get("externalEvaluation", {}).get("advisoryCriteriaPassed") is not True):
            raise ValueError("CNN has no sealed passing external evaluation")
        weights = self.folder / "network.npz"
        if hashlib.sha256(weights.read_bytes()).hexdigest() != meta.get("weightsSha256"):
            raise ValueError("CNN weights digest is invalid")
        self.network = network().eval()
        load_weights(self.network, weights)
        with torch.inference_mode():
            self.network(torch.zeros(1, 3, 224, 224))

    def predict(self, image):
        values = view_scores(self.network, image)
        raw = pooled(values, self.metadata["pooling"])
        threshold = self.metadata["decisionThreshold"]
        # Ranking scores encode the fixed operating point; they are not probabilities.
        positive_score = float(np.clip(0.5 + (raw - threshold) / 2, 0, 1))
        candidates = [{"issueType": "pothole", "score": positive_score}, {"issueType": "not_pothole", "score": 1 - positive_score}]
        candidates.sort(key=lambda item: item["score"], reverse=True)
        boxes = windows(*image.size)
        regions = []
        for index in np.argsort(values)[::-1]:
            if index == 0:
                continue
            x1, y1, x2, y2 = boxes[index]
            regions.append({"x": x1 / image.width, "y": y1 / image.height, "width": (x2 - x1) / image.width, "height": (y2 - y1) / image.height})
            if len(regions) == 2:
                break
        return {"protocol": PROTOCOL, "modelId": self.metadata["modelId"], "datasetKind": self.metadata["datasetKind"],
                "assistEligible": self.metadata["assistEligible"], "advisoryScope": "pothole_evidence_only",
                "evaluationStage": "pending" if self.metadata.get("externalEvaluationPending") else "country_holdout_passed" if self.metadata["assistEligible"] else "country_holdout_failed",
                "regions": regions, "abstained": raw < threshold, "candidates": candidates}
