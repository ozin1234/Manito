import hashlib
import json
import platform
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

from .data import check_training_splits, read_manifest
from .model import accepted_mask, canonical_json, model_id, probabilities, rbf_probabilities
from .taxonomy import EXTRACTOR, PROTOCOL


def select_policy(scores, labels, classes, target_precision=0.9, minimum_accepted=10):
    predicted = np.asarray(classes)[scores.argmax(axis=1)]
    best = {"enabled": False, "threshold": 1.0, "margin": 0.15, "targetValidationPrecision": target_precision, "minimumAcceptedValidation": minimum_accepted}
    best_count = 0
    for threshold in np.linspace(0.5, 0.99, 50):
        policy = {**best, "enabled": True, "threshold": float(threshold)}
        accepted = accepted_mask(scores, classes, policy)
        count = int(accepted.sum())
        if count >= minimum_accepted and count > best_count and float((predicted[accepted] == labels[accepted]).mean()) >= target_precision:
            best, best_count = policy, count
    return best


def metrics(labels, scores, classes, policy):
    predicted = np.asarray(classes)[scores.argmax(axis=1)]
    accepted = accepted_mask(scores, classes, policy)
    normal = labels == "none"
    accepted_count = int(accepted.sum())
    return {
        "samples": len(labels),
        "accuracy": float(accuracy_score(labels, predicted)),
        "macroF1": float(f1_score(labels, predicted, labels=classes, average="macro", zero_division=0)),
        "confusionMatrix": confusion_matrix(labels, predicted, labels=classes).tolist(),
        "perClass": classification_report(labels, predicted, labels=classes, output_dict=True, zero_division=0),
        "accepted": accepted_count,
        "coverage": float(accepted.mean()),
        "acceptedPrecision": float((predicted[accepted] == labels[accepted]).mean()) if accepted_count else None,
        "normalFalsePositiveRate": float((predicted[normal] != "none").mean()) if normal.any() else None,
    }


def train(manifest, output, image_root=None, dataset_kind="field", cache_dir=None, extractor=None, progress=None):
    output = Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new model directory; existing models are never overwritten")
    report = progress or (lambda message: None)
    report("Checking image labels, permissions, incident separation and duplicate photos...")
    rows = read_manifest(manifest, image_root)
    splits, classes = check_training_splits(rows)
    if dataset_kind not in {"field", "public_pilot", "synthetic"}:
        raise ValueError("Invalid dataset kind")
    report(f"Validated {len(rows)} photos across {len(classes)} classes. Loading the frozen image backbone...")
    if extractor is None:
        from .features import ImageFeatures
        extractor = ImageFeatures()
    report("Extracting visual features (the first run downloads official pretrained weights)...")
    features = extractor.samples(rows, cache_dir)
    if features.shape != (len(rows), 576) or not np.isfinite(features).all():
        raise ValueError("Invalid feature matrix")
    indexes = {name: np.asarray([index for index, row in enumerate(rows) if row.split == name]) for name in splits}
    labels = np.asarray([row.issue_type for row in rows])
    report("Training classification candidates; selecting by validation macro-F1 only...")
    scaler = StandardScaler().fit(features[indexes["train"]])
    features = scaler.transform(features)
    candidates = [("linear", value, LogisticRegression(C=value, max_iter=2000, class_weight="balanced", random_state=42)) for value in (0.01, 0.1, 1.0)]
    if len(classes) == 2:
        candidates += [("rbf_svm", value, SVC(C=value, gamma="scale", class_weight="balanced", random_state=42)) for value in (0.1, 1.0, 10.0)]
    chosen, selection = None, []
    def score(model, head_type, values):
        return (rbf_probabilities(values, model.support_vectors_, model.dual_coef_, model.intercept_, model._gamma)
                if head_type == "rbf_svm" else probabilities(values, model.coef_, model.intercept_))
    for head_type, regularization, candidate in candidates:
        candidate.fit(features[indexes["train"]], labels[indexes["train"]])
        validation_scores = score(candidate, head_type, features[indexes["validation"]])
        candidate_classes = candidate.classes_.tolist()
        f1 = float(f1_score(labels[indexes["validation"]], np.asarray(candidate_classes)[validation_scores.argmax(axis=1)], labels=candidate_classes, average="macro", zero_division=0))
        selection.append({"head": head_type, "C": regularization, "validationMacroF1": f1})
        if chosen is None or f1 > chosen[0]:
            chosen = (f1, head_type, regularization, candidate)
    _, head_type, regularization, classifier = chosen
    classes = classifier.classes_.tolist()
    validation_scores = score(classifier, head_type, features[indexes["validation"]])
    policy = select_policy(validation_scores, labels[indexes["validation"]], classes)
    reports = {}
    for name in ("validation", "test"):
        scores = score(classifier, head_type, features[indexes[name]])
        reports[name] = metrics(labels[indexes[name]], scores, classes, policy)
        majority = Counter(labels[indexes["train"]]).most_common(1)[0][0]
        baseline = np.zeros_like(scores)
        baseline[:, classes.index(majority)] = 1
        reports[name]["majorityBaseline"] = metrics(labels[indexes[name]], baseline, classes, {**policy, "enabled": False})
    # The held-out test is scored only after the validation-only threshold has been fixed.
    report("Validation threshold fixed; independent test scoring completed. Saving a versioned model...")
    test = reports["test"]
    test_counts = Counter(row.issue_type for row in splits["test"])
    eligible = (dataset_kind == "field" and "none" in classes and min(test_counts.values()) >= 5 and
                test["samples"] >= 30 and test["macroF1"] >= 0.7 and test["macroF1"] > test["majorityBaseline"]["macroF1"] and test["accepted"] >= 10 and
                (test["acceptedPrecision"] or 0) >= 0.9 and test["coverage"] >= 0.2 and
                test["normalFalsePositiveRate"] is not None and test["normalFalsePositiveRate"] <= 0.1)
    output.mkdir(parents=True)
    head = output / "head.npz"
    arrays = {"coefficient": classifier.dual_coef_ if head_type == "rbf_svm" else classifier.coef_, "intercept": classifier.intercept_, "mean": scaler.mean_, "scale": scaler.scale_}
    if head_type == "rbf_svm":
        arrays.update(supportVectors=classifier.support_vectors_, gamma=np.asarray([classifier._gamma]))
    np.savez_compressed(head, **arrays)
    import sklearn
    metadata = {
        "protocol": PROTOCOL, "extractor": EXTRACTOR, "classes": classes, "headType": head_type,
        "createdAt": datetime.now(timezone.utc).isoformat(), "datasetKind": dataset_kind,
        "assistEligible": bool(eligible), "acceptance": policy,
        "headSha256": hashlib.sha256(head.read_bytes()).hexdigest(),
        "manifestSha256": hashlib.sha256(Path(manifest).read_bytes()).hexdigest(),
        "training": {"method": "frozen MobileNetV3 Small + train-only standardization + validation-selected classifier", "backboneTrained": False, "C": regularization, "headType": head_type, "seed": 42, "selection": selection,
                     "python": platform.python_version(), "scikitLearn": sklearn.__version__,
                     "counts": {name: dict(Counter(row.issue_type for row in samples)) for name, samples in splits.items()},
                     "incidents": {name: len({row.incident_id for row in samples}) for name, samples in splits.items()}},
        "evaluation": reports,
        "limitations": ["One primary image label, not object detection or incident severity.", "Class scores are not calibrated safety probabilities.", "Public/synthetic data never qualifies for assist mode.", "Dataset/label/incident review and independent target-domain evaluation remain necessary."],
    }
    metadata["modelId"] = model_id(metadata)
    (output / "model.json").write_text(canonical_json(metadata) + "\n", encoding="utf-8")
    (output / "evaluation.json").write_text(json.dumps(reports, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    # No paths, photos, people or private source strings are written to public reports.
    return metadata
