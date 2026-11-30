"""Transfer a pretrained object detector using human pothole boxes and controls."""

import hashlib
import json
import random
import types
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torchvision import transforms
from torchvision.models.detection import ssdlite320_mobilenet_v3_large, SSDLite320_MobileNet_V3_Large_Weights
from torchvision.models.detection.ssd import SSD
from torchvision.models.detection.anchor_utils import DefaultBoxGenerator
from torchvision.ops import nms

from .data import decode_image
from .localized_cnn import CLASSES, load_weights
from .model import model_id
from .taxonomy import PROTOCOL

EXTRACTOR = "ssdlite320_mobilenet_v3_large.coco_v1.pothole.tiles5.v2"
ANCHOR_SCALES = [.08, .12, .22, .36, .54, .76, 1.0]
SIDE = 320


def photo_tensor(image):
    resized = ImageOps.contain(image, (SIDE, SIDE), Image.Resampling.BILINEAR)
    left, top = (SIDE - resized.width) // 2, (SIDE - resized.height) // 2
    frame = Image.new("RGB", (SIDE, SIDE), (128, 128, 128))
    frame.paste(resized, (left, top))
    return transforms.functional.pil_to_tensor(frame).float() / 255, (left, top, resized.width, resized.height)


def loss_with_empty_controls(self, targets, head_outputs, anchors, matched_idxs):
    losses = SSD.compute_loss(self, targets, head_outputs, anchors, matched_idxs)
    empty = [index for index, target in enumerate(targets) if len(target["boxes"]) == 0]
    if empty:
        logits = head_outputs["cls_logits"][empty]
        loss = torch.nn.functional.cross_entropy(logits.reshape(-1, 2), torch.zeros(logits.shape[0] * logits.shape[1], dtype=torch.long), reduction="none").reshape(logits.shape[:2])
        # Native SSD takes zero negatives for an empty photo. Explicitly teach
        # the strongest background anchors instead of silently ignoring controls.
        losses["classification"] = losses["classification"] + loss.topk(min(20, loss.shape[1]), dim=1).values.mean()
    return losses


def detector(pretrained=False):
    model = ssdlite320_mobilenet_v3_large(weights=SSDLite320_MobileNet_V3_Large_Weights.COCO_V1 if pretrained else None,
                                         weights_backbone=None, num_classes=None if pretrained else 2,
                                         trainable_backbone_layers=3 if pretrained else None,
                                         score_thresh=0.000001, nms_thresh=0.45, detections_per_img=20, topk_candidates=100)
    if pretrained:
        for block, anchors in zip(model.head.classification_head.module_list, model.anchor_generator.num_anchors_per_location()):
            old = block[-1]
            block[-1] = torch.nn.Conv2d(old.in_channels, anchors * 2, 1)
            torch.nn.init.normal_(block[-1].weight, std=.01)
            with torch.no_grad():
                block[-1].bias[0::2].fill_(0)
                block[-1].bias[1::2].fill_(-2)
        model.head.classification_head.num_columns = 2
    # Retained-object half-size training crops double the train-only median
    # equivalent side (18.2px); dense first-level anchors cover this scale.
    model.anchor_generator = DefaultBoxGenerator(model.anchor_generator.aspect_ratios, scales=ANCHOR_SCALES)
    model.compute_loss = types.MethodType(loss_with_empty_controls, model)
    return model


class SsdNetwork(torch.nn.Module):
    def __init__(self, pretrained=False):
        super().__init__()
        self.detector = detector(pretrained)

    def forward(self, images, targets=None):
        return self.detector(images, targets)

    def detections(self, image):
        width, height = image.size
        middle_x, middle_y = width // 2, height // 2
        views = [(0, 0, width, height), (0, 0, middle_x, middle_y), (middle_x, 0, width, middle_y),
                 (0, middle_y, middle_x, height), (middle_x, middle_y, width, height)]
        views = [box for box in views if min(box[2] - box[0], box[3] - box[1]) >= 16]
        prepared = [photo_tensor(image.crop(box)) for box in views]
        with torch.inference_mode():
            outputs = self.detector([values for values, _ in prepared])
        boxes, scores = [], []
        for view, (_, geometry), result in zip(views, prepared, outputs):
            left, top, resized_width, resized_height = geometry
            centers = (result["boxes"][:, :2] + result["boxes"][:, 2:]) / 2
            valid = (centers[:, 0] >= left) & (centers[:, 0] < left + resized_width) & (centers[:, 1] >= top) & (centers[:, 1] < top + resized_height)
            mapped = result["boxes"][valid].clone()
            mapped[:, [0, 2]] = ((mapped[:, [0, 2]] - left) / resized_width).clamp(0, 1) * (view[2] - view[0]) + view[0]
            mapped[:, [1, 3]] = ((mapped[:, [1, 3]] - top) / resized_height).clamp(0, 1) * (view[3] - view[1]) + view[1]
            boxes.append(mapped)
            scores.append(result["scores"][valid])
        boxes, scores = torch.cat(boxes), torch.cat(scores)
        keep = nms(boxes, scores, .45)[:20]
        return {"boxes": boxes[keep], "scores": scores[keep], "labels": torch.ones(len(keep), dtype=torch.long)}, (0, 0, width, height)

    def score_image(self, image):
        result, _ = self.detections(image)
        return float(result["scores"].max()) if len(result["scores"]) else 0.0


class BoxDataset(torch.utils.data.Dataset):
    def __init__(self, rows, root):
        self.rows, self.root = rows, Path(root)
        self.jitter = transforms.ColorJitter(brightness=.2, contrast=.2, saturation=.1)

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        image = decode_image((self.root / row["file"]).read_bytes())
        boxes = row["potholeBoxes"]
        if random.random() < .5:
            boxes = [[image.width - x2, y1, image.width - x1, y2] for x1, y1, x2, y2 in boxes]
            image = ImageOps.mirror(image)
        if random.random() < .7:
            crop_width, crop_height = (image.width + 1) // 2, (image.height + 1) // 2
            if boxes:
                chosen = random.choice(boxes)
                cx, cy = (chosen[0] + chosen[2]) / 2, (chosen[1] + chosen[3]) / 2
                left = int(np.clip(cx - crop_width / 2 + random.uniform(-.2, .2) * crop_width, 0, image.width - crop_width))
                top = int(np.clip(cy - crop_height / 2 + random.uniform(-.2, .2) * crop_height, 0, image.height - crop_height))
            else:
                left, top = random.randint(0, image.width - crop_width), random.randint(0, image.height - crop_height)
            right, bottom = left + crop_width, top + crop_height
            boxes = [[max(x1, left) - left, max(y1, top) - top, min(x2, right) - left, min(y2, bottom) - top]
                     for x1, y1, x2, y2 in boxes if min(x2, right) - max(x1, left) >= 2 and min(y2, bottom) - max(y1, top) >= 2]
            image = image.crop((left, top, right, bottom))
        values, (left, top, width, height) = photo_tensor(self.jitter(image))
        adjusted = [[max(0, left + x1 * width / image.width), max(0, top + y1 * height / image.height),
                     min(SIDE, left + x2 * width / image.width), min(SIDE, top + y2 * height / image.height)] for x1, y1, x2, y2 in boxes]
        return values, {"boxes": torch.tensor(adjusted, dtype=torch.float32).reshape(-1, 4), "labels": torch.ones(len(boxes), dtype=torch.long)}


class SsdPhotoModel:
    def __init__(self, folder):
        torch.set_num_threads(2)
        self.folder = Path(folder).resolve()
        file = self.folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("SSD metadata is too large")
        self.metadata = json.loads(file.read_text(encoding="utf-8"))
        meta, threshold = self.metadata, self.metadata.get("decisionThreshold")
        if (meta.get("protocol") != PROTOCOL or meta.get("extractor") != EXTRACTOR or meta.get("headType") != "ssdlite_pothole" or
            meta.get("classes") != CLASSES or meta.get("modelId") != model_id(meta) or meta.get("pooling") != "max" or
            type(threshold) not in {int, float} or not 0 < threshold < 1 or type(meta.get("assistEligible")) is not bool or
            meta.get("datasetKind") != "public_pilot" or meta.get("advisoryScope") != "pothole_evidence_only"):
            raise ValueError("Invalid SSD metadata or operating point")
        if meta["assistEligible"] and (meta.get("externalEvaluationPending") is not False or meta.get("externalEvaluation", {}).get("advisoryCriteriaPassed") is not True):
            raise ValueError("SSD has no sealed passing external evaluation")
        weights = self.folder / "network.npz"
        if weights.stat().st_size > 64_000_000 or hashlib.sha256(weights.read_bytes()).hexdigest() != meta.get("weightsSha256"):
            raise ValueError("SSD weights digest or size is invalid")
        self.network = SsdNetwork().eval()
        load_weights(self.network, weights)

    def predict(self, image):
        detected, (left, top, width, height) = self.network.detections(image)
        raw = float(detected["scores"].max()) if len(detected["scores"]) else 0.0
        threshold = self.metadata["decisionThreshold"]
        score = float(np.clip(.5 + (raw - threshold) / 2, 0, 1))
        candidates = sorted([{"issueType": "pothole", "score": score}, {"issueType": "not_pothole", "score": 1 - score}], key=lambda item: item["score"], reverse=True)
        regions = []
        for box, probability in zip(detected["boxes"], detected["scores"]):
            if probability < threshold:
                continue
            x1, y1, x2, y2 = box.cpu().tolist()
            x1, x2 = np.clip([(x1 - left) / width, (x2 - left) / width], 0, 1)
            y1, y2 = np.clip([(y1 - top) / height, (y2 - top) / height], 0, 1)
            if x1 < x2 and y1 < y2:
                regions.append({"x": float(x1), "y": float(y1), "width": float(x2 - x1), "height": float(y2 - y1)})
            if len(regions) == 2:
                break
        return {"protocol": PROTOCOL, "modelId": self.metadata["modelId"], "datasetKind": "public_pilot", "assistEligible": self.metadata["assistEligible"],
                "advisoryScope": "pothole_evidence_only", "evaluationStage": "pending" if self.metadata.get("externalEvaluationPending") else "country_holdout_passed" if self.metadata["assistEligible"] else "country_holdout_failed",
                "regions": regions, "abstained": raw < threshold, "candidates": candidates}
