"""Keep road specialist and other-category evidence together without promotion."""

import json
import hashlib
import shutil
from pathlib import Path

from .model import canonical_json, model_id
from .taxonomy import PROTOCOL


class EvidenceBundle:
    def __init__(self, folder):
        from .model import load_photo_model
        self.folder = Path(folder).resolve()
        file = self.folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Bundle metadata is too large")
        self.metadata = json.loads(file.read_text(encoding="utf-8"))
        meta = self.metadata
        if meta.get("protocol") != PROTOCOL or meta.get("headType") != "evidence_bundle" or meta.get("modelId") != model_id(meta):
            raise ValueError("Invalid evidence bundle metadata")
        primary_meta = json.loads((self.folder / "pothole/model.json").read_text(encoding="utf-8"))
        legacy = primary_meta.get("headType") in {"linear", "rbf_svm"}
        if legacy:
            from .features import ImageFeatures
            from .model import PhotoModel
            backbone = self.folder / "pothole/backbone.npz"
            if backbone.stat().st_size > 64_000_000 or hashlib.sha256(backbone.read_bytes()).hexdigest() != meta.get("legacyBackboneSha256"):
                raise ValueError("Preserved baseline backbone digest is invalid")
            self.primary = PhotoModel(self.folder / "pothole", ImageFeatures(backbone))
        else:
            self.primary = load_photo_model(self.folder / "pothole")
        self.secondary = load_photo_model(self.folder / "civic")
        if (self.primary.metadata["headType"] not in {"linear", "rbf_svm", "pooled_pothole", "center_heatmap", "ssdlite_pothole"} or self.secondary.metadata["headType"] != "civic_multilabel" or
            meta.get("primaryModelId") != self.primary.metadata["modelId"] or meta.get("civicModelId") != self.secondary.metadata["modelId"] or
            meta.get("datasetKind") != "public_pilot" or self.primary.metadata.get("datasetKind") != "public_pilot" or
            meta.get("assistEligible") != self.primary.metadata["assistEligible"] or self.secondary.metadata["assistEligible"]):
            raise ValueError("Bundle components or eligibility differ from sealed metadata")
        if legacy:
            if set(self.primary.metadata["classes"]) != {"pothole", "road_damage"} or self.primary.metadata["assistEligible"]:
                raise ValueError("Only the original shadow road baseline may be preserved")
        elif self.primary.metadata.get("externalEvaluationPending") is not False or not self.primary.metadata.get("assistEligible"):
            raise ValueError("A failed road candidate cannot replace the preserved baseline")
        if not self.secondary.metadata.get("training", {}).get("geometryShortcutMitigation"):
            raise ValueError("Use the civic model with corrected input geometry")

    def predict(self, image):
        result = self.primary.predict(image)
        result["modelId"] = self.metadata["modelId"]
        # Additional evidence stays in shadow. It is not sent as qualified road
        # guidance and cannot mark other issues, consent or reports as complete.
        extra = self.secondary.predict(image)
        result["evidence"] = extra["evidence"]
        return result


def create_bundle(primary_dir, civic_dir, output, rejected_candidate=None):
    from .model import load_photo_model
    primary_dir, civic_dir, output = Path(primary_dir).resolve(), Path(civic_dir).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new evidence bundle directory")
    primary, civic = load_photo_model(primary_dir), load_photo_model(civic_dir)
    legacy = primary.metadata["headType"] in {"linear", "rbf_svm"}
    if civic.metadata["headType"] != "civic_multilabel" or primary.metadata.get("datasetKind") != "public_pilot":
        raise ValueError("Train the civic model and use a public road evidence model")
    if legacy:
        if set(primary.metadata["classes"]) != {"pothole", "road_damage"} or primary.metadata["assistEligible"]:
            raise ValueError("Only the original shadow road baseline may be preserved")
    elif primary.metadata.get("externalEvaluationPending") is not False or not primary.metadata.get("assistEligible"):
        raise ValueError("Road candidate failed qualification; preserve the existing baseline")
    if not civic.metadata.get("training", {}).get("geometryShortcutMitigation"):
        raise ValueError("Use the civic model with corrected input geometry")
    if primary.metadata["headType"] not in {"linear", "rbf_svm", "pooled_pothole", "center_heatmap", "ssdlite_pothole"}:
        raise ValueError("Unsupported road specialist")
    output.mkdir(parents=True)
    for role, source, files in (("pothole", primary_dir, ["model.json"] + (["head.npz"] if legacy else ["network.npz"] if primary.metadata["headType"] in {"center_heatmap", "ssdlite_pothole"} else ["heads.npz", "backbone.npz"])),
                                ("civic", civic_dir, ["model.json", "heads.npz", "backbone.npz"])):
        destination = output / role
        destination.mkdir()
        for filename in files:
            shutil.copyfile(source / filename, destination / filename)
    meta = {"protocol": PROTOCOL, "headType": "evidence_bundle", "datasetKind": "public_pilot", "assistEligible": primary.metadata["assistEligible"],
            "primaryModelId": primary.metadata["modelId"], "civicModelId": civic.metadata["modelId"], "coverage": civic.metadata["coverage"],
            "roadUpgradeAdopted": not legacy,
            "limitations": ["The original road baseline is preserved when the new candidate fails qualification.", "Other-category evidence remains shadow-only until target-domain validation."]}
    if legacy:
        from .localized_cnn import save_weights
        save_weights(primary.extractor.network, output / "pothole/backbone.npz")
        meta["legacyBackboneSha256"] = hashlib.sha256((output / "pothole/backbone.npz").read_bytes()).hexdigest()
    if rejected_candidate:
        rejected = load_photo_model(rejected_candidate).metadata
        if rejected.get("externalEvaluationPending") is not False or rejected.get("externalEvaluation", {}).get("advisoryCriteriaPassed") is not False:
            raise ValueError("Rejected-candidate record must contain a sealed failing external evaluation")
        meta["rejectedRoadCandidate"] = {"modelId": rejected["modelId"], "externalEvaluation": rejected["externalEvaluation"]}
    meta["modelId"] = model_id(meta)
    (output / "model.json").write_text(canonical_json(meta) + "\n", encoding="utf-8")
    EvidenceBundle(output)
    return meta
