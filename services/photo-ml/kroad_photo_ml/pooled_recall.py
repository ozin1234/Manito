"""Mean+peak feature alternative selected strictly before the country holdout."""

import hashlib
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

from .civic_features import CivicFeatures, EXTRACTOR
from .civic_model import head_scores
from .data import Sample
from .localized_cnn import CLASSES, save_weights
from .model import canonical_json, model_id
from .recall_metrics import choose_operating_point
from .recall_train import load_rows, EVALUATION_CRITERIA
from .taxonomy import PROTOCOL


def train_pooled(manifest, output, cache_dir=None, progress=print):
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new pooled model directory")
    rows = [row for row in load_rows(manifest) if row["split"] != "test"]
    output.mkdir(parents=True)
    (output / "evaluation-plan.json").write_text(canonical_json({"criteria": EVALUATION_CRITERIA, "reservedCountries": ["japan", "czech"], "testReadForModelSelection": False}) + "\n", encoding="utf-8")
    samples = [Sample(row["id"], manifest.parent / row["file"], row["issueType"], row["incidentId"], row["split"], row["photoSha256"], row["dhash"]) for row in rows]
    progress(f"Extracting mean+peak features for {len(rows)} development photos only.", flush=True)
    extractor = CivicFeatures()
    features = extractor.samples(samples, cache_dir, progress=progress)
    training = np.asarray([i for i, row in enumerate(rows) if row["split"] == "train"])
    validation = np.asarray([i for i, row in enumerate(rows) if row["split"] == "validation"])
    labels = np.asarray([bool(row["potholeBoxes"]) for row in rows])
    scaler = StandardScaler().fit(features[training])
    normalized = scaler.transform(features)
    best, selection = None, []
    for kind, c, estimator in [("linear", c, LogisticRegression(C=c, class_weight="balanced", max_iter=2000, random_state=381)) for c in (.01, .1, 1)] + [("rbf_svm", c, SVC(C=c, gamma="scale", class_weight="balanced", random_state=381)) for c in (.1, 1, 10)]:
        estimator.fit(normalized[training], labels[training].astype(int))
        arrays = {"mean": scaler.mean_, "scale": scaler.scale_, "coefficient": estimator.dual_coef_ if kind == "rbf_svm" else estimator.coef_, "intercept": estimator.intercept_}
        if kind == "rbf_svm":
            arrays.update(supportVectors=estimator.support_vectors_, gamma=np.asarray([estimator._gamma]))
        values = head_scores(features[validation], arrays, kind)
        point = choose_operating_point(labels[validation], values)
        metric = point["metrics"]
        rank = int(point["constraintsMet"]), metric["recall"] if point["constraintsMet"] else metric["f2"], metric["precision"]
        selection.append({"kind": kind, "C": c, "operatingPoint": point})
        if best is None or rank > best[0]:
            best = rank, kind, c, arrays, point
    _, kind, c, arrays, point = best
    np.savez_compressed(output / "heads.npz", **{"pothole." + key: value for key, value in arrays.items()})
    save_weights(extractor.network, output / "backbone.npz")
    meta = {"protocol": PROTOCOL, "extractor": EXTRACTOR, "headType": "pooled_pothole", "classes": CLASSES, "datasetKind": "public_pilot",
            "assistEligible": False, "advisoryScope": "pothole_evidence_only", "externalEvaluationPending": True, "decisionThreshold": point["threshold"], "pooling": "max",
            "heads": {"pothole": {"kind": kind, "C": c, "threshold": point["threshold"], "heldOutCriteriaPassed": False}},
            "createdAt": datetime.now(timezone.utc).isoformat(), "evaluationCriteria": EVALUATION_CRITERIA,
            "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
            "headsSha256": hashlib.sha256((output / "heads.npz").read_bytes()).hexdigest(), "backboneSha256": hashlib.sha256((output / "backbone.npz").read_bytes()).hexdigest(),
            "weightsSha256": hashlib.sha256((output / "heads.npz").read_bytes() + (output / "backbone.npz").read_bytes()).hexdigest(),
            "training": {"method": "frozen Large mean+peak features and validation-recall-selected supervised head", "backboneTrained": False,
                         "trainingPhotos": len(training), "validationPhotos": len(validation), "seed": 381, "selection": selection},
            "validation": {"operatingPoint": point}, "limitations": ["No spatial object boundaries.", "Negative is no annotated pothole, not an issue-free scene.", "No Korean field performance established."]}
    meta["modelId"] = model_id(meta)
    (output / "model.json").write_text(canonical_json(meta) + "\n", encoding="utf-8")
    progress(canonical_json(meta["validation"]), flush=True)
    return {"modelId": meta["modelId"], "validation": meta["validation"], "externalEvaluationPending": True}
