import hashlib
import json
from pathlib import Path

import numpy as np

from .taxonomy import ABSTAIN_LABELS, EXTRACTOR, ISSUES, PROTOCOL


def canonical_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def model_id(metadata):
    return hashlib.sha256(canonical_json({key: value for key, value in metadata.items() if key != "modelId"}).encode()).hexdigest()


def probabilities(features, coefficient, intercept):
    logits = features @ coefficient.T + intercept
    if coefficient.shape[0] == 1:
        positive = 1 / (1 + np.exp(-np.clip(logits[:, 0], -700, 700)))
        return np.column_stack((1 - positive, positive))
    logits -= logits.max(axis=1, keepdims=True)
    values = np.exp(logits)
    return values / values.sum(axis=1, keepdims=True)


def rbf_probabilities(features, support_vectors, dual, intercept, gamma):
    distance = np.maximum((features ** 2).sum(axis=1, keepdims=True) + (support_vectors ** 2).sum(axis=1) - 2 * features @ support_vectors.T, 0)
    margin = np.exp(-gamma * distance) @ dual.reshape(-1) + float(intercept[0])
    # A bounded ranking score, deliberately not advertised as a calibrated probability.
    positive = 1 / (1 + np.exp(-np.clip(margin, -700, 700)))
    return np.column_stack((1 - positive, positive))


def accepted_mask(scores, classes, policy):
    ordered = np.sort(scores, axis=1)
    predictions = np.argmax(scores, axis=1)
    return (bool(policy["enabled"]) & (ordered[:, -1] >= policy["threshold"]) &
            ((ordered[:, -1] - ordered[:, -2]) >= policy["margin"]) &
            np.asarray([classes[index] not in ABSTAIN_LABELS for index in predictions]))


class PhotoModel:
    def __init__(self, folder, extractor=None):
        self.folder = Path(folder).resolve()
        file = self.folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Model metadata is too large")
        self.metadata = json.loads(file.read_text(encoding="utf-8"))
        meta = self.metadata
        if meta.get("protocol") != PROTOCOL or meta.get("extractor") != EXTRACTOR or meta.get("modelId") != model_id(meta):
            raise ValueError("Model version, extractor or metadata digest is invalid")
        self.classes = meta.get("classes", [])
        if not 2 <= len(self.classes) <= len(ISSUES) or len(set(self.classes)) != len(self.classes) or any(label not in ISSUES for label in self.classes):
            raise ValueError("Invalid model classes")
        policy = meta.get("acceptance", {})
        if (type(policy.get("enabled")) is not bool or not isinstance(policy.get("threshold"), (int, float)) or
            not 0 <= policy["threshold"] <= 1 or not isinstance(policy.get("margin"), (int, float)) or not 0 <= policy["margin"] <= 1):
            raise ValueError("Invalid acceptance policy")
        filename = self.folder / "head.npz"
        if filename.stat().st_size > 32_000_000 or hashlib.sha256(filename.read_bytes()).hexdigest() != meta.get("headSha256"):
            raise ValueError("Model head digest is invalid")
        with np.load(filename, allow_pickle=False) as head:
            self.head_type = meta.get("headType", "linear")
            self.coefficient = head["coefficient"].copy()
            self.intercept = head["intercept"].copy()
            self.mean = head["mean"].copy() if "mean" in head else np.zeros(576)
            self.scale = head["scale"].copy() if "scale" in head else np.ones(576)
            self.support_vectors = head["supportVectors"].copy() if "supportVectors" in head else None
            self.gamma = float(head["gamma"][0]) if "gamma" in head else None
        expected_rows = 1 if len(self.classes) == 2 else len(self.classes)
        if self.mean.shape != (576,) or self.scale.shape != (576,) or not np.isfinite(self.mean).all() or not np.isfinite(self.scale).all() or not (self.scale > 0).all():
            raise ValueError("Invalid training-only feature normalization")
        valid_shape = self.head_type == "linear" and self.coefficient.shape == (expected_rows, 576) and self.intercept.shape == (expected_rows,)
        if self.head_type == "rbf_svm" and len(self.classes) == 2 and self.support_vectors is not None:
            valid_shape = (self.support_vectors.ndim == 2 and self.support_vectors.shape[1] == 576 and 1 <= len(self.support_vectors) <= 10000 and
                           self.coefficient.shape == (1, len(self.support_vectors)) and self.intercept.shape == (1,) and
                           np.isfinite(self.support_vectors).all() and self.gamma is not None and np.isfinite(self.gamma) and self.gamma > 0)
        if not valid_shape or not np.isfinite(self.coefficient).all() or not np.isfinite(self.intercept).all():
            raise ValueError("Invalid model head shape or numbers")
        if extractor is None:
            from .features import ImageFeatures
            extractor = ImageFeatures()
        self.extractor = extractor

    def predict(self, image):
        features = (self.extractor.images([image]) - self.mean) / self.scale
        scores = (rbf_probabilities(features, self.support_vectors, self.coefficient, self.intercept, self.gamma)
                  if self.head_type == "rbf_svm" else probabilities(features, self.coefficient, self.intercept))
        accepted = bool(accepted_mask(scores, self.classes, self.metadata["acceptance"])[0])
        ordered = np.argsort(scores[0])[::-1]
        return {
            "protocol": PROTOCOL,
            "modelId": self.metadata["modelId"],
            "datasetKind": self.metadata["datasetKind"],
            "assistEligible": self.metadata["assistEligible"],
            "abstained": not accepted,
            "candidates": [{"issueType": self.classes[index], "score": float(scores[0, index])} for index in ordered],
        }


def load_photo_model(folder):
    filename = Path(folder) / "model.json"
    if filename.stat().st_size > 2_000_000:
        raise ValueError("Model metadata is too large")
    metadata = json.loads(filename.read_text(encoding="utf-8"))
    if metadata.get("headType") == "ssdlite_pothole":
        from .ssd_cnn import SsdPhotoModel
        return SsdPhotoModel(folder)
    if metadata.get("headType") == "evidence_bundle":
        from .bundle import EvidenceBundle
        return EvidenceBundle(folder)
    if metadata.get("headType") in {"civic_multilabel", "pooled_pothole"}:
        from .civic_model import CivicPhotoModel
        return CivicPhotoModel(folder)
    if metadata.get("headType") == "center_heatmap":
        from .center_cnn import CenterPhotoModel
        return CenterPhotoModel(folder)
    if metadata.get("headType") == "localized_cnn":
        from .localized_cnn import LocalizedCnnModel
        return LocalizedCnnModel(folder)
    return PhotoModel(folder)


def read_evaluation(folder):
    """Read sealed reports without downloading backbones or rerunning a test."""
    folder = Path(folder).resolve()
    def metadata(directory):
        file = directory / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Model metadata is too large")
        value = json.loads(file.read_text(encoding="utf-8"))
        if value.get("protocol") != PROTOCOL or value.get("modelId") != model_id(value):
            raise ValueError("Model report metadata digest is invalid")
        return value
    meta = metadata(folder)
    if meta.get("headType") == "evidence_bundle":
        primary, civic = metadata(folder / "pothole"), metadata(folder / "civic")
        if primary["modelId"] != meta["primaryModelId"] or civic["modelId"] != meta["civicModelId"]:
            raise ValueError("Report components differ from the frozen bundle")
        return {"modelId": meta["modelId"], "assistEligible": meta["assistEligible"], "coverage": meta["coverage"],
                "roadUpgradeAdopted": meta.get("roadUpgradeAdopted", False), "roadSpecialist": primary.get("externalEvaluation") or primary.get("evaluation"),
                "rejectedRoadCandidate": meta.get("rejectedRoadCandidate"), "categoryEvidence": civic["evaluation"]}
    if meta.get("externalEvaluationPending") is True:
        raise ValueError("The external test has not been sealed; use recall-evaluate first")
    report = meta.get("externalEvaluation") or meta.get("evaluation")
    if not isinstance(report, dict):
        raise ValueError("No sealed evaluation report is available")
    return report
