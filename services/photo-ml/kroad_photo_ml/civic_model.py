"""Independent photographic evidence heads; missing labels never mean negative."""

import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np

from .model import model_id, rbf_probabilities, probabilities
from .taxonomy import ISSUES, PROTOCOL
from .civic_features import EXTRACTOR, SQUARE_EXTRACTOR, DIMENSION


def head_scores(features, arrays, kind):
    values = (features - arrays["mean"]) / arrays["scale"]
    result = (rbf_probabilities(values, arrays["supportVectors"], arrays["coefficient"], arrays["intercept"], float(arrays["gamma"][0]))
              if kind == "rbf_svm" else probabilities(values, arrays["coefficient"], arrays["intercept"]))
    return result[:, 1]


class CivicPhotoModel:
    def __init__(self, folder, extractor=None):
        self.folder = Path(folder).resolve()
        file = self.folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Civic model metadata is too large")
        self.metadata = json.loads(file.read_text(encoding="utf-8"))
        meta = self.metadata
        binary = meta.get("headType") == "pooled_pothole"
        if (meta.get("protocol") != PROTOCOL or meta.get("extractor") not in {EXTRACTOR, SQUARE_EXTRACTOR} or meta.get("headType") not in {"civic_multilabel", "pooled_pothole"} or
            meta.get("modelId") != model_id(meta) or meta.get("datasetKind") != "public_pilot" or type(meta.get("assistEligible")) is not bool or
            not isinstance(meta.get("heads"), dict) or not (1 if binary else 2) <= len(meta["heads"]) <= 12):
            raise ValueError("Invalid civic evidence model metadata")
        if binary:
            if set(meta["heads"]) != {"pothole"} or meta.get("pooling") != "max" or meta.get("decisionThreshold") != meta["heads"]["pothole"].get("threshold"):
                raise ValueError("Invalid pooled pothole operating point")
            if meta["assistEligible"] and (meta.get("externalEvaluationPending") is not False or meta.get("externalEvaluation", {}).get("advisoryCriteriaPassed") is not True):
                raise ValueError("Pooled head has no sealed passing external evaluation")
        elif meta["assistEligible"]:
            raise ValueError("Invalid civic evidence model metadata")
        file = self.folder / "heads.npz"
        if file.stat().st_size > 64_000_000 or hashlib.sha256(file.read_bytes()).hexdigest() != meta.get("headsSha256"):
            raise ValueError("Invalid civic evidence model weights digest or size")
        with ZipFile(file) as archive:
            if sum(item.file_size for item in archive.infolist()) > 96_000_000:
                raise ValueError("Civic weights expand beyond supported size")
        self.heads, expected = {}, set()
        with np.load(file, allow_pickle=False) as source:
            for issue, head in meta["heads"].items():
                if issue not in ISSUES or issue in {"none", "unknown", "other_living", "other_road", "other_safety"} or head.get("kind") not in {"linear", "rbf_svm"}:
                    raise ValueError("Invalid civic head issue type or kind")
                threshold = head.get("threshold")
                if type(threshold) not in {int, float} or not 0 < threshold < 1:
                    raise ValueError("Invalid civic operating threshold")
                names = {"mean", "scale", "coefficient", "intercept"} | ({"supportVectors", "gamma"} if head["kind"] == "rbf_svm" else set())
                expected.update(issue + "." + name for name in names)
                arrays = {name: source[issue + "." + name] for name in names}
                if any(not np.isfinite(array).all() for array in arrays.values()):
                    raise ValueError("Nonfinite civic model parameters")
                if arrays["mean"].shape != (DIMENSION,) or arrays["scale"].shape != (DIMENSION,) or (arrays["scale"] <= 0).any() or arrays["intercept"].shape != (1,):
                    raise ValueError("Invalid civic scaler or intercept shape")
                if head["kind"] == "linear":
                    if arrays["coefficient"].shape != (1, DIMENSION):
                        raise ValueError("Invalid civic linear head shape")
                elif (arrays["supportVectors"].ndim != 2 or arrays["supportVectors"].shape[1] != DIMENSION or
                      arrays["coefficient"].shape != (1, len(arrays["supportVectors"])) or arrays["gamma"].shape != (1,) or arrays["gamma"][0] <= 0):
                    raise ValueError("Invalid civic RBF head shape")
                self.heads[issue] = arrays
            if set(source.files) != expected:
                raise ValueError("Unexpected or missing civic parameters")
        if extractor is None:
            from .civic_features import CivicFeatures
            backbone = self.folder / "backbone.npz"
            if not backbone.is_file() or backbone.stat().st_size > 64_000_000 or hashlib.sha256(backbone.read_bytes()).hexdigest() != meta.get("backboneSha256"):
                raise ValueError("Invalid civic backbone weights digest or size")
            extractor = CivicFeatures(backbone, geometry="resize_square" if meta["extractor"] == SQUARE_EXTRACTOR else "letterbox")
        self.extractor = extractor
        if binary:
            self.network = self

    def eval(self):
        return self

    def score_image(self, image):
        return float(head_scores(self.extractor.images([image]), self.heads["pothole"], self.metadata["heads"]["pothole"]["kind"])[0])

    def predict(self, image):
        if self.metadata["headType"] == "pooled_pothole":
            raw, threshold = self.score_image(image), self.metadata["decisionThreshold"]
            score = float(np.clip(0.5 + (raw - threshold) / 2, 0, 1))
            candidates = sorted([{"issueType": "pothole", "score": score}, {"issueType": "not_pothole", "score": 1 - score}], key=lambda value: value["score"], reverse=True)
            return {"protocol": PROTOCOL, "modelId": self.metadata["modelId"], "datasetKind": "public_pilot", "assistEligible": self.metadata["assistEligible"],
                    "advisoryScope": "pothole_evidence_only", "evaluationStage": "pending" if self.metadata.get("externalEvaluationPending") else "country_holdout_passed" if self.metadata["assistEligible"] else "country_holdout_failed",
                    "regions": [], "abstained": raw < threshold, "candidates": candidates}
        features = self.extractor.images([image])
        evidence, ranking = [], {}
        for issue, arrays in self.heads.items():
            head = self.metadata["heads"][issue]
            score = float(head_scores(features, arrays, head["kind"])[0])
            predicted = score >= head["threshold"]
            evidence.append({"issueType": issue, "score": score, "threshold": head["threshold"], "predicted": bool(predicted),
                             "heldOutCriteriaPassed": bool(head["heldOutCriteriaPassed"])})
            ranking[issue] = max(0, score - head["threshold"])
        # Compatibility ranking only. Independent heads do not sum to one and are
        # exposed separately in evidence; neither representation is a safety probability.
        ranking["unknown"] = max(0.01, 0.1 - max(ranking.values()))
        total = sum(ranking.values())
        candidates = sorted(({"issueType": key, "score": value / total} for key, value in ranking.items()), key=lambda value: value["score"], reverse=True)
        return {"protocol": PROTOCOL, "modelId": self.metadata["modelId"], "datasetKind": "public_pilot", "assistEligible": False,
                "advisoryScope": "civic_evidence_only", "evaluationStage": "public_pilot_only", "regions": [],
                "evidence": evidence, "abstained": not any(item["predicted"] for item in evidence), "candidates": candidates}
