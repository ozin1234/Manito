"""Fine-tune on development countries; freeze before country-held-out testing."""

import hashlib
import json
import math
import random
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch

from .data import decode_image
from .localized_cnn import CLASSES, binary_metrics, choose_operating_point, pooled, save_weights, view_scores
from .center_cnn import EXTRACTOR, CenterNetwork, SceneDataset, focal_loss
from .model import canonical_json, model_id, load_photo_model
from .taxonomy import PROTOCOL
from .recall_metrics import balanced_mining_weights, cluster_intervals

EVALUATION_CRITERIA = {"minimumRecall": 0.85, "minimumPrecision": 0.85, "maximumFalsePositiveRate": 0.10,
                       "minimumCountryRecall": 0.80, "minimumCountryPrecision": 0.80, "maximumCountryFalsePositiveRate": 0.15,
                       "minimumRecallLower95Bound": 0.75, "minimumPositiveCasesPerCountry": 50,
                       "minimumNegativeCasesPerCountry": 100, "scope": "pothole_evidence_only"}


def load_rows(manifest):
    manifest = Path(manifest).resolve()
    rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines() if line.strip()]
    ids, groups = set(), {}
    for row in rows:
        file = (manifest.parent / row["file"]).resolve()
        if not file.is_relative_to(manifest.parent) or Path(row["file"]).is_absolute():
            raise ValueError("Photo path escapes recall dataset")
        if hashlib.sha256(file.read_bytes()).hexdigest() != row.get("photoSha256"):
            raise ValueError("Photo differs from the frozen verified manifest")
        if row.get("humanVerified") is not True or row.get("trainingAllowed") is not True or not row.get("source"):
            raise ValueError("Verified labels and training rights are required")
        if row["id"] in ids or row["split"] not in {"train", "validation", "test"}:
            raise ValueError("Duplicate ID or invalid split")
        ids.add(row["id"])
        if groups.setdefault(row["incidentId"], row["split"]) != row["split"]:
            raise ValueError("Acquisition group crosses dataset splits")
        if bool(row["potholeBoxes"]) != (row["issueType"] == "pothole"):
            raise ValueError("Photo label contradicts object annotations")
        if row["dataset"] in {"japan", "czech"} and row["split"] != "test":
            raise ValueError("Reserved external country appeared in development data")
    return rows


def predict_rows(model, rows, root, progress=print):
    scores, timings = [], []
    model.eval()
    for index, row in enumerate(rows):
        started = time.perf_counter()
        image = decode_image((root / row["file"]).read_bytes())
        scores.append(np.asarray([model.score_image(image)]) if hasattr(model, "score_image") else view_scores(model, image))
        timings.append((time.perf_counter() - started) * 1000)
        if (index + 1) % 100 == 0:
            progress(f"Scored {index + 1}/{len(rows)} photos", flush=True)
    return scores, timings


def train_localized(manifest, output, epochs=10, samples_per_epoch=3000, batch_size=8, progress=print):
    torch.set_num_threads(2)
    torch.manual_seed(381)
    np.random.seed(381)
    random.seed(381)
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new CNN model directory")
    rows = load_rows(manifest)
    training = [row for row in rows if row["split"] == "train"]
    validation = [row for row in rows if row["split"] == "validation"]
    if not training or not validation or not all(any(bool(row["potholeBoxes"]) == value for row in validation) for value in (False, True)):
        raise ValueError("Training and validation require positive and negative photos")
    output.mkdir(parents=True)
    (output / "evaluation-plan.json").write_text(canonical_json({"criteria": EVALUATION_CRITERIA, "reservedCountries": ["japan", "czech"], "testReadForModelSelection": False}) + "\n", encoding="utf-8")
    data = SceneDataset(training, manifest.parent)
    counts = Counter(item[2] for item in data.samples)
    patch_labels = np.asarray([item[2] for item in data.samples])
    weights = torch.tensor(balanced_mining_weights(patch_labels), dtype=torch.double)
    generator = torch.Generator().manual_seed(381)
    sampler = torch.utils.data.WeightedRandomSampler(weights, num_samples=min(samples_per_epoch, len(data)), replacement=True, generator=generator)
    loader = torch.utils.data.DataLoader(data, batch_size=batch_size, sampler=sampler, num_workers=0)
    progress(f"Development photos: train={len(training)}, validation={len(validation)}; full scenes={len(data)}; reserved countries are not scored.", flush=True)
    model = CenterNetwork(pretrained=True)
    for parameter in model.features.parameters():
        parameter.requires_grad_(False)
    optimizer = torch.optim.AdamW([{"params": model.classifier.parameters(), "lr": 0.001},
                                   {"params": model.features[-6:].parameters(), "lr": 0.0002}], weight_decay=0.0001)
    history, best_rank, best_epoch = [], None, 0
    for epoch in range(epochs):
        mining = None
        if epoch in {2, 4}:
            model.eval()
            data.augment = False
            negative_indexes = np.flatnonzero(patch_labels == 0)
            rng = np.random.default_rng(381 + epoch)
            probe = rng.choice(negative_indexes, min(1000, len(negative_indexes)), replace=False)
            ranked = []
            with torch.inference_mode():
                for start in range(0, len(probe), batch_size):
                    indexes = probe[start:start + batch_size]
                    images = torch.stack([data[int(index)][0] for index in indexes])
                    values = model(images).flatten(1).amax(1).sigmoid().cpu().tolist()
                    ranked.extend(zip(indexes.tolist(), values))
            hard = [index for index, value in sorted(ranked, key=lambda item: item[1], reverse=True)[:200]]
            sampler.weights.copy_(torch.tensor(balanced_mining_weights(patch_labels, hard), dtype=torch.double))
            data.augment = True
            mining = {"negativeTrainingScenesScored": len(probe), "hardNegativesReweighted": len(hard), "validationOrTestUsed": False}
            progress(json.dumps({"epoch": epoch + 1, "trainingOnlyHardNegativeMining": mining}), flush=True)
        if epoch:
            for parameter in model.features[-6:].parameters():
                parameter.requires_grad_(True)
        model.train()
        model.features.eval()
        if epoch:
            model.features[-6:].train()
        losses = []
        for step, (images, target, valid) in enumerate(loader):
            optimizer.zero_grad(set_to_none=True)
            logits = model(images)
            loss = focal_loss(logits, target, valid)
            if not torch.isfinite(loss):
                raise ValueError("Training loss became nonfinite")
            loss.backward()
            torch.nn.utils.clip_grad_norm_((parameter for parameter in model.parameters() if parameter.requires_grad), 1.0)
            optimizer.step()
            losses.append(float(loss.detach()))
            if (step + 1) % 40 == 0:
                progress(f"Epoch {epoch + 1}/{epochs}, batch {step + 1}/{len(loader)}, loss={np.mean(losses):.4f}", flush=True)
        scores, timings = predict_rows(model, validation, manifest.parent, progress)
        labels = np.asarray([bool(row["potholeBoxes"]) for row in validation])
        variants = []
        for pooling in ("max",):
            values = np.asarray([pooled(value, pooling) for value in scores])
            point = choose_operating_point(labels, values)
            metric = point["metrics"]
            rank = (int(point["constraintsMet"]), metric["recall"] if point["constraintsMet"] else metric["f2"], metric["precision"])
            variants.append((rank, pooling, point, values))
        rank, pooling, point, values = max(variants, key=lambda variant: variant[0])
        by_source = {}
        for source in sorted({row["dataset"] for row in validation}):
            mask = np.asarray([row["dataset"] == source for row in validation])
            by_source[source] = binary_metrics(labels[mask], values[mask], point["threshold"])
        entry = {"epoch": epoch + 1, "trainingLoss": float(np.mean(losses)), "pooling": pooling, "operatingPoint": point, "validationBySource": by_source, "hardNegativeMining": mining,
                 "validationP50Ms": float(np.quantile(timings, 0.5)), "validationP95Ms": float(np.quantile(timings, 0.95))}
        history.append(entry)
        progress(json.dumps(entry), flush=True)
        if best_rank is None or rank > best_rank:
            best_rank, best_epoch = rank, epoch + 1
            save_weights(model, output / "network.npz")
            selected = entry
        (output / "training-history.json").write_text(json.dumps(history, indent=2) + "\n", encoding="utf-8")
        if epoch >= 3 and epoch + 1 - best_epoch >= 3:
            progress("Validation patience reached; no external test was used for early stopping.", flush=True)
            break
    threshold = min(1 - 1e-7, max(1e-7, selected["operatingPoint"]["threshold"]))
    metadata = {"protocol": PROTOCOL, "extractor": EXTRACTOR, "headType": "center_heatmap", "classes": CLASSES,
                "datasetKind": "public_pilot", "advisoryScope": "pothole_evidence_only", "assistEligible": False,
                "externalEvaluationPending": True, "decisionThreshold": threshold, "pooling": selected["pooling"],
                "createdAt": datetime.now(timezone.utc).isoformat(), "weightsSha256": hashlib.sha256((output / "network.npz").read_bytes()).hexdigest(),
                "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(), "evaluationCriteria": EVALUATION_CRITERIA,
                "training": {"method": "full-scene Gaussian center supervision and focal loss", "backboneTrained": best_epoch > 1, "trainableFeatureBlocks": "last six stride-16 blocks", "seed": 381,
                             "selectedEpoch": best_epoch, "epochsExecuted": len(history), "samplesPerEpoch": min(samples_per_epoch, len(data)), "batchSize": batch_size,
                             "trainingPhotos": len(training), "validationPhotos": len(validation), "trainingScenes": len(data), "sceneClassCounts": dict(counts)},
                "validation": selected, "limitations": ["Negative is no annotated pothole, not an issue-free scene.", "Peaks define search windows, not localized object boundaries.", "No Korean field, depth, severity or safety guarantee."]}
    metadata["modelId"] = model_id(metadata)
    (output / "model.json").write_text(canonical_json(metadata) + "\n", encoding="utf-8")
    return metadata


def wilson(successes, count):
    if not count:
        return [None, None]
    z, p = 1.959963984540054, successes / count
    denominator = 1 + z * z / count
    middle = (p + z * z / (2 * count)) / denominator
    spread = z * math.sqrt(p * (1 - p) / count + z * z / (4 * count * count)) / denominator
    return [middle - spread, middle + spread]


def metric_with_intervals(labels, values, threshold):
    result = binary_metrics(labels, values, threshold)
    result["recall95Wilson"] = wilson(result["tp"], result["tp"] + result["fn"])
    result["precision95Wilson"] = wilson(result["tp"], result["tp"] + result["fp"])
    result["falsePositive95Wilson"] = wilson(result["fp"], result["fp"] + result["tn"])
    return result


def evaluate_external(manifest, model_dir, progress=print):
    manifest, model_dir = Path(manifest).resolve(), Path(model_dir).resolve()
    model = load_photo_model(model_dir)
    if not model.metadata.get("externalEvaluationPending"):
        raise ValueError("This model's external evaluation has already been sealed")
    if hashlib.sha256(manifest.read_bytes()).hexdigest() != model.metadata["manifestSha256"]:
        raise ValueError("External cohort differs from the frozen training manifest")
    rows = [row for row in load_rows(manifest) if row["split"] == "test"]
    if {row["dataset"] for row in rows} != {"japan", "czech"}:
        raise ValueError("Both pre-reserved external countries are required")
    scores, timings = predict_rows(model.network, rows, manifest.parent, progress)
    values = np.asarray([pooled(value, model.metadata["pooling"]) for value in scores])
    labels = np.asarray([bool(row["potholeBoxes"]) for row in rows])
    threshold = model.metadata["decisionThreshold"]
    summary = metric_with_intervals(labels, values, threshold)
    summary["acquisitionCluster95Bootstrap"] = cluster_intervals(labels, values, [row["incidentId"] for row in rows], threshold)
    countries = {}
    for source in sorted({row["dataset"] for row in rows}):
        mask = np.asarray([row["dataset"] == source for row in rows])
        countries[source] = metric_with_intervals(labels[mask], values[mask], threshold)
        countries[source]["acquisitionCluster95Bootstrap"] = cluster_intervals(labels[mask], values[mask], [row["incidentId"] for row in rows if row["dataset"] == source], threshold)
    c = model.metadata["evaluationCriteria"]
    if c != EVALUATION_CRITERIA:
        raise ValueError("External acceptance criteria differ from the pre-registered training plan")
    eligible = (summary["recall"] >= c["minimumRecall"] and summary["precision"] >= c["minimumPrecision"] and
                summary["falsePositiveRate"] <= c["maximumFalsePositiveRate"] and summary["acquisitionCluster95Bootstrap"]["recall"][0] >= c["minimumRecallLower95Bound"] and
                all(item["recall"] >= c["minimumCountryRecall"] and item["precision"] >= c["minimumCountryPrecision"] and
                    item["falsePositiveRate"] <= c["maximumCountryFalsePositiveRate"] and item["tp"] + item["fn"] >= c["minimumPositiveCasesPerCountry"] and
                    item["tn"] + item["fp"] >= c["minimumNegativeCasesPerCountry"] for item in countries.values()))
    rows_output = [{"id": row["id"], "dataset": row["dataset"], "acquisitionGroup": row["incidentId"], "expectedPothole": bool(label), "score": float(value), "predictedPothole": bool(value >= threshold)}
                   for row, label, value in zip(rows, labels, values)]
    report = {"candidateModelId": model.metadata["modelId"], "weightsSha256": model.metadata["weightsSha256"], "threshold": threshold,
              "criteriaFixedBeforeExternalScoring": c, "summary": summary, "byCountry": countries, "advisoryCriteriaPassed": bool(eligible),
              "latencyMs": {"p50": float(np.quantile(timings, 0.5)), "p95": float(np.quantile(timings, 0.95))},
              "limitations": ["Wilson intervals assume independent samples; nearby frames may remain correlated.", "Country-held-out results do not establish Korean field-photo performance."]}
    (model_dir / "external-predictions.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows_output), encoding="utf-8")
    (model_dir / "external-evaluation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    metadata = model.metadata
    metadata.update(assistEligible=bool(eligible), externalEvaluationPending=False, externalEvaluation=report)
    metadata["modelId"] = model_id(metadata)
    (model_dir / "model.json").write_text(canonical_json(metadata) + "\n", encoding="utf-8")
    return report


def compare_legacy(legacy_manifest, legacy_model_dir, model_dir, progress=print):
    """Paired diagnostic on the previously viewed Brazil set, never a fresh test."""
    from .model import PhotoModel
    legacy_manifest, model_dir = Path(legacy_manifest).resolve(), Path(model_dir).resolve()
    rows = [json.loads(line) for line in legacy_manifest.read_text(encoding="utf-8").splitlines() if line.strip()]
    rows = [row for row in rows if row["split"] == "test"]
    old, new = PhotoModel(legacy_model_dir), load_photo_model(model_dir)
    labels, old_scores, new_scores, results = [], [], [], []
    for index, row in enumerate(rows):
        image = decode_image((legacy_manifest.parent / row["file"]).read_bytes())
        old_result, new_result = old.predict(image), new.predict(image)
        old_positive = old_result["candidates"][0]["issueType"] == "pothole"
        new_positive = new_result["candidates"][0]["issueType"] == "pothole"
        expected = row["issueType"] == "pothole"
        labels.append(expected)
        old_scores.append(float(old_positive))
        new_scores.append(float(new_positive))
        results.append({"id": row["id"], "expectedPothole": expected, "oldPredictedPothole": old_positive, "newPredictedPothole": new_positive})
        if (index + 1) % 100 == 0:
            progress(f"Legacy diagnostic {index + 1}/{len(rows)}", flush=True)
    report = {"role": "previously_viewed_legacy_diagnostic_not_independent_test", "old": metric_with_intervals(labels, old_scores, 0.5),
              "new": metric_with_intervals(labels, new_scores, 0.5), "cases": results,
              "limitations": ["Brazilian masks use the publisher's original defect definition.", "This set was viewed during earlier development; its results do not select the new model."]}
    (model_dir / "legacy-diagnostic.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def calibrate_baseline(manifest, legacy_model_dir, output, progress=print):
    from .model import PhotoModel
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new immutable baseline calibration record")
    model = PhotoModel(legacy_model_dir)
    rows = [row for row in load_rows(manifest) if row["split"] == "validation"]
    scores = []
    for index, row in enumerate(rows):
        result = model.predict(decode_image((manifest.parent / row["file"]).read_bytes()))
        scores.append(next(candidate["score"] for candidate in result["candidates"] if candidate["issueType"] == "pothole"))
        if (index + 1) % 100 == 0:
            progress(f"Baseline development calibration {index + 1}/{len(rows)}", flush=True)
    point = choose_operating_point([bool(row["potholeBoxes"]) for row in rows], scores)
    report = {"modelId": model.metadata["modelId"], "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
              "selectionUses": "validation_only", "testUsedForCalibration": False, "operatingPoint": point}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def compare_external_baseline(manifest, legacy_model_dir, model_dir, progress=print, calibration=None):
    """Compare the old head on exactly the sealed new external cohort."""
    from .model import PhotoModel
    manifest, model_dir = Path(manifest).resolve(), Path(model_dir).resolve()
    metadata = json.loads((model_dir / "model.json").read_text(encoding="utf-8"))
    if metadata.get("externalEvaluationPending") is not False:
        raise ValueError("Seal the new model's external test before comparing the baseline")
    rows = [row for row in load_rows(manifest) if row["split"] == "test"]
    predictions = [json.loads(line) for line in (model_dir / "external-predictions.jsonl").read_text(encoding="utf-8").splitlines()]
    by_id = {row["id"]: row for row in predictions}
    if set(by_id) != {row["id"] for row in rows}:
        raise ValueError("Baseline cohort differs from the sealed test cohort")
    baseline = PhotoModel(legacy_model_dir)
    point = None
    if calibration:
        record = json.loads(Path(calibration).read_text(encoding="utf-8"))
        if record.get("modelId") != baseline.metadata["modelId"] or record.get("manifestSha256") != metadata["manifestSha256"] or record.get("testUsedForCalibration") is not False or record.get("selectionUses") != "validation_only":
            raise ValueError("Baseline calibration differs from the frozen development-only protocol")
        point = record["operatingPoint"]
    labels, old_scores, new_scores, calibrated_scores, cases = [], [], [], [], []
    for index, row in enumerate(rows):
        image = decode_image((manifest.parent / row["file"]).read_bytes())
        old_result = baseline.predict(image)
        old_positive = old_result["candidates"][0]["issueType"] == "pothole"
        old_raw = next(candidate["score"] for candidate in old_result["candidates"] if candidate["issueType"] == "pothole")
        new_positive = by_id[row["id"]]["predictedPothole"]
        expected = bool(row["potholeBoxes"])
        labels.append(expected)
        old_scores.append(float(old_positive))
        new_scores.append(float(new_positive))
        calibrated_scores.append(old_raw)
        cases.append({"id": row["id"], "dataset": row["dataset"], "expectedPothole": expected,
                      "oldPredictedPothole": old_positive, "newPredictedPothole": new_positive})
        if (index + 1) % 100 == 0:
            progress(f"External baseline comparison {index + 1}/{len(rows)}", flush=True)
    report = {"sameCohort": True, "newModelUnchangedAfterSealedTest": True, "old": metric_with_intervals(labels, old_scores, 0.5),
              "new": metric_with_intervals(labels, new_scores, 0.5), "cases": cases,
              "note": "The old classifier did not train on the new normal/other-damage controls; its negative class was road_damage."}
    if point:
        report["oldAtSameValidationConstraints"] = {"calibration": point, "test": metric_with_intervals(labels, calibrated_scores, point["threshold"])}
    (model_dir / "paired-external-comparison.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report
