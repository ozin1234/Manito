"""Train recall-oriented independent heads using only explicitly known labels."""

import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC

from .data import read_manifest
from .civic_model import head_scores
from .model import canonical_json, model_id, probabilities, rbf_probabilities
from .recall_metrics import binary_metrics, choose_operating_point, cluster_intervals, wilson
from .taxonomy import ISSUES, PROTOCOL
from .civic_features import SQUARE_EXTRACTOR, DIMENSION
from .localized_cnn import save_weights


def known_indexes(rows, issue, split):
    """A type missing from a photo's annotations is unlabelled, not negative."""
    return np.asarray([index for index, row in enumerate(rows) if row["split"] == split and issue in row["targets"]], dtype=int)


def train_civic(manifest, output, cache_dir=None, progress=print):
    from .civic_features import CivicFeatures
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new civic model directory")
    raw_rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines() if line.strip()]
    checked = read_manifest(manifest)
    if len(checked) != len(raw_rows):
        raise ValueError("Civic manifest row mismatch")
    for row in raw_rows:
        if hashlib.sha256((manifest.parent / row["file"]).read_bytes()).hexdigest() != row.get("photoSha256"):
            raise ValueError("Civic photo differs from its verified manifest")
        if not isinstance(row.get("targets"), dict) or not row["targets"] or any(issue not in ISSUES or issue in {"none", "unknown"} or issue.startswith("other_") or type(label) is not bool for issue, label in row["targets"].items()):
            raise ValueError("Explicit human annotation targets are required")
    issues = sorted(set().union(*(set(row["targets"]) for row in raw_rows)))
    if len(issues) < 2:
        raise ValueError("Civic training requires multiple issue types")
    output.mkdir(parents=True)
    plan = {"selection": "validation recall with precision>=0.85 and FPR<=0.10", "testUsedForSelection": False,
            "criteria": {"recall": 0.85, "precision": 0.85, "maximumFalsePositiveRate": 0.1, "minimumPositive": 50, "minimumNegative": 50,
                         "minimumAcquisitionGroups": 5, "minimumRecall95LowerBound": .75},
            "operationalEligibility": False, "reason": "Public-source/background-crop evaluation is not independent Korean full-scene field validation",
            "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest()}
    (output / "evaluation-plan.json").write_text(json.dumps(plan, indent=2) + "\n", encoding="utf-8")
    progress(f"Extracting fixed shared CNN features for {len(checked)} photos; missing issue labels stay unknown.", flush=True)
    extractor = CivicFeatures(geometry="resize_square")
    features = extractor.samples(checked, cache_dir, progress=progress)
    if features.shape != (len(raw_rows), DIMENSION) or not np.isfinite(features).all():
        raise ValueError("Invalid shared civic features")
    heads, arrays, evaluations = {}, {}, {}
    for issue in issues:
        indexes = {split: known_indexes(raw_rows, issue, split) for split in ("train", "validation", "test")}
        labels = np.asarray([bool(row["targets"].get(issue, False)) for row in raw_rows])
        if any(len(np.unique(labels[index])) != 2 for index in indexes.values()):
            raise ValueError(f"Both known positive and negative labels are required in each split for {issue}")
        scaler = StandardScaler().fit(features[indexes["train"]])
        normalized = scaler.transform(features)
        candidates, best = [], None
        for kind, regularization, estimator in [("linear", c, LogisticRegression(C=c, class_weight="balanced", max_iter=2000, random_state=381)) for c in (.01, .1, 1)] + [("rbf_svm", c, SVC(C=c, gamma="scale", class_weight="balanced", random_state=381)) for c in (.1, 1, 10)]:
            estimator.fit(normalized[indexes["train"]], labels[indexes["train"]].astype(int))
            exported = {"mean": scaler.mean_, "scale": scaler.scale_, "coefficient": estimator.dual_coef_ if kind == "rbf_svm" else estimator.coef_, "intercept": estimator.intercept_}
            if kind == "rbf_svm":
                exported.update(supportVectors=estimator.support_vectors_, gamma=np.asarray([estimator._gamma]))
            scores = head_scores(features[indexes["validation"]], exported, kind)
            point = choose_operating_point(labels[indexes["validation"]], scores)
            metric = point["metrics"]
            rank = (int(point["constraintsMet"]), metric["recall"] if point["constraintsMet"] else metric["f2"], metric["precision"])
            candidates.append({"kind": kind, "C": regularization, "validation": point})
            if best is None or rank > best[0]:
                best = rank, kind, regularization, exported, point
        _, kind, regularization, exported, point = best
        heads[issue] = {"kind": kind, "C": regularization, "threshold": point["threshold"], "validation": point,
                        "counts": {split: dict(Counter(str(int(label)) for label in labels[index])) for split, index in indexes.items()}, "candidates": candidates}
        for name, values in exported.items():
            arrays[issue + "." + name] = values
        evaluations[issue] = {"labels": labels, "testIndexes": indexes["test"], "arrays": exported, "kind": kind, "threshold": point["threshold"]}
        progress(json.dumps({"issue": issue, "selectedValidation": point}), flush=True)
    # Freeze all selected weights and operating points before scoring any test head.
    np.savez_compressed(output / "heads.npz", **arrays)
    save_weights(extractor.network, output / "backbone.npz")
    (output / "frozen-selection.json").write_text(canonical_json(heads) + "\n", encoding="utf-8")
    results, predictions = {}, []
    for issue, selected in evaluations.items():
        index = selected["testIndexes"]
        scores = head_scores(features[index], selected["arrays"], selected["kind"])
        labels = selected["labels"][index]
        metric = binary_metrics(labels, scores, selected["threshold"])
        metric["acquisitionCluster95Bootstrap"] = cluster_intervals(labels, scores, [raw_rows[i]["incidentId"] for i in index], selected["threshold"])
        metric["recall95Wilson"] = wilson(metric["tp"], metric["tp"] + metric["fn"])
        metric["precision95Wilson"] = wilson(metric["tp"], metric["tp"] + metric["fp"])
        metric["falsePositive95Wilson"] = wilson(metric["fp"], metric["fp"] + metric["tn"])
        metric["benchmarkRole"] = "new_published_capture_groups_not_Korean_field" if all(raw_rows[i]["id"].startswith("street-") for i in index) else "reused_public_revision_benchmark"
        c = plan["criteria"]
        passed = (metric["recall"] >= c["recall"] and metric["precision"] >= c["precision"] and metric["falsePositiveRate"] <= c["maximumFalsePositiveRate"] and
                  metric["tp"] + metric["fn"] >= c["minimumPositive"] and metric["tn"] + metric["fp"] >= c["minimumNegative"] and
                  metric["acquisitionCluster95Bootstrap"]["groups"] >= c["minimumAcquisitionGroups"] and
                  min(metric["recall95Wilson"][0], metric["acquisitionCluster95Bootstrap"]["recall"][0]) >= c["minimumRecall95LowerBound"])
        heads[issue]["heldOutCriteriaPassed"] = bool(passed)
        results[issue] = {**metric, "heldOutCriteriaPassed": bool(passed), "operationalEligibility": False}
        predictions.extend({"id": raw_rows[i]["id"], "issueType": issue, "expected": bool(label), "score": float(score), "predicted": bool(score >= selected["threshold"])} for i, label, score in zip(index, labels, scores))
    meta = {"protocol": PROTOCOL, "headType": "civic_multilabel", "extractor": SQUARE_EXTRACTOR, "datasetKind": "public_pilot", "assistEligible": False,
            "classes": issues + ["unknown"], "heads": heads, "createdAt": datetime.now(timezone.utc).isoformat(),
            "headsSha256": hashlib.sha256((output / "heads.npz").read_bytes()).hexdigest(), "manifestSha256": plan["manifestSha256"],
            "backboneSha256": hashlib.sha256((output / "backbone.npz").read_bytes()).hexdigest(),
            "training": {"method": "shared frozen MobileNetV3 Large mean+peak features and independent validation-selected supervised heads", "backboneTrained": False,
                         "inputGeometry": "resize_square_without_padding", "geometryShortcutMitigation": True,
                         "seed": 381, "photos": len(raw_rows), "unknownTargetTreatedAsNegative": False},
            "coverage": {issue: {"category": category, "trained": issue in heads} for issue, (category, _) in ISSUES.items() if category and not issue.startswith("other_")},
            "evaluation": results, "limitations": ["Scores are not calibrated safety probabilities.", "Source batches/visual groups are not verified independent sites.",
                                                  "Background crops are not full-scene ordinary-photo negatives; scale/context artifacts can remain.", "Reused public revision split is not a new independent field test.", "Litter evidence does not distinguish a pile or establish illegal dumping.",
                                                  "Not validated on Korean field photos; unsupported issue types remain with Gemini."]}
    meta["modelId"] = model_id(meta)
    (output / "model.json").write_text(canonical_json(meta) + "\n", encoding="utf-8")
    (output / "evaluation.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    (output / "test-predictions.jsonl").write_text("".join(json.dumps(item) + "\n" for item in predictions), encoding="utf-8")
    return {"modelId": meta["modelId"], "heads": issues, "evaluation": results, "operationalEligibility": False}
