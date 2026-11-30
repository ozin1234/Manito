"""Fine-tune detector heads and late backbone blocks, selecting validation recall."""

import hashlib
import json
import random
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch

from .localized_cnn import CLASSES, save_weights, load_weights
from .model import canonical_json, model_id
from .recall_metrics import balanced_mining_weights, choose_operating_point, binary_metrics
from .recall_train import EVALUATION_CRITERIA, load_rows, predict_rows
from .ssd_cnn import EXTRACTOR, ANCHOR_SCALES, BoxDataset, SsdNetwork
from .taxonomy import PROTOCOL


def train_ssd(manifest, output, epochs=6, batch_size=4, progress=print, warm_start=None):
    torch.set_num_threads(2)
    torch.manual_seed(381)
    random.seed(381)
    np.random.seed(381)
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new SSD model directory")
    rows = load_rows(manifest)
    training = [row for row in rows if row["split"] == "train"]
    validation = [row for row in rows if row["split"] == "validation"]
    output.mkdir(parents=True)
    (output / "evaluation-plan.json").write_text(canonical_json({"criteria": EVALUATION_CRITERIA, "reservedCountries": ["japan", "czech"], "testReadForModelSelection": False}) + "\n", encoding="utf-8")
    data = BoxDataset(training, manifest.parent)
    weights = torch.tensor(balanced_mining_weights([int(bool(row["potholeBoxes"])) for row in training]), dtype=torch.double)
    sampler = torch.utils.data.WeightedRandomSampler(weights, min(1500, len(data)), replacement=True, generator=torch.Generator().manual_seed(381))
    loader = torch.utils.data.DataLoader(data, batch_size=batch_size, sampler=sampler, num_workers=0, collate_fn=lambda batch: tuple(zip(*batch)))
    progress(f"SSD object-box transfer: {len(training)} training and {len(validation)} validation photos. Reserved countries are not scored.", flush=True)
    model = SsdNetwork(pretrained=True)
    if warm_start:
        load_weights(model, warm_start)
    optimizer = torch.optim.AdamW([{"params": [p for p in model.detector.backbone.parameters() if p.requires_grad], "lr": .0001},
                                   {"params": model.detector.head.parameters(), "lr": .001}], weight_decay=.0001)
    scheduler = torch.optim.lr_scheduler.ExponentialLR(optimizer, gamma=.85)
    labels = np.asarray([bool(row["potholeBoxes"]) for row in validation])
    history, best_rank, best_epoch = [], None, 0
    for epoch in range(epochs):
        model.train()
        # Small CPU batches and 1x1 feature maps require fixed pretrained BN statistics.
        for layer in model.modules():
            if isinstance(layer, torch.nn.BatchNorm2d):
                layer.eval()
        losses = []
        for step, (images, targets) in enumerate(loader):
            optimizer.zero_grad(set_to_none=True)
            terms = model(list(images), list(targets))
            loss = sum(terms.values())
            if not torch.isfinite(loss):
                raise ValueError("Detector loss became nonfinite")
            loss.backward()
            torch.nn.utils.clip_grad_norm_((parameter for parameter in model.parameters() if parameter.requires_grad), 10)
            optimizer.step()
            losses.append(float(loss.detach()))
            if (step + 1) % 80 == 0:
                progress(f"SSD epoch {epoch + 1}/{epochs}, batch {step + 1}/{len(loader)}, loss={np.mean(losses):.4f}", flush=True)
        scheduler.step()
        scores, timings = predict_rows(model, validation, manifest.parent, progress)
        values = np.asarray([float(value.max()) for value in scores])
        point = choose_operating_point(labels, values)
        metric = point["metrics"]
        rank = int(point["constraintsMet"]), metric["recall"] if point["constraintsMet"] else metric["f2"], metric["precision"]
        by_source = {}
        for source in sorted({row["dataset"] for row in validation}):
            mask = np.asarray([row["dataset"] == source for row in validation])
            by_source[source] = binary_metrics(labels[mask], values[mask], point["threshold"])
        entry = {"epoch": epoch + 1, "trainingLoss": float(np.mean(losses)), "operatingPoint": point, "validationBySource": by_source,
                 "validationP50Ms": float(np.quantile(timings, .5)), "validationP95Ms": float(np.quantile(timings, .95))}
        history.append(entry)
        progress(json.dumps(entry), flush=True)
        if best_rank is None or rank > best_rank:
            best_rank, best_epoch, selected = rank, epoch + 1, entry
            save_weights(model, output / "network.npz")
        (output / "training-history.json").write_text(json.dumps(history, indent=2) + "\n", encoding="utf-8")
        if epoch >= 3 and epoch + 1 - best_epoch >= 3:
            progress("SSD validation patience reached; no country holdout was used.", flush=True)
            break
    meta = {"protocol": PROTOCOL, "extractor": EXTRACTOR, "headType": "ssdlite_pothole", "classes": CLASSES, "datasetKind": "public_pilot",
            "assistEligible": False, "advisoryScope": "pothole_evidence_only", "externalEvaluationPending": True, "decisionThreshold": selected["operatingPoint"]["threshold"], "pooling": "max",
            "createdAt": datetime.now(timezone.utc).isoformat(), "evaluationCriteria": EVALUATION_CRITERIA,
            "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(), "weightsSha256": hashlib.sha256((output / "network.npz").read_bytes()).hexdigest(),
            "training": {"method": "COCO-pretrained SSDLite box regression and classification fine-tuning", "backboneTrained": True,
                         "trainableBackboneStages": 3, "normalPhotosIncludedInClassificationLoss": True, "seed": 381,
                         "anchorScales": ANCHOR_SCALES, "anchorSelectionSource": "training boxes only, including retained-object half-size crop augmentation",
                         "samplesPerEpoch": min(1500, len(data)), "retainedObjectCropProbability": .7, "inferenceViews": 5,
                         "warmStartSha256": hashlib.sha256(Path(warm_start).read_bytes()).hexdigest() if warm_start else None,
                         "trainingPhotos": len(training), "validationPhotos": len(validation), "selectedEpoch": best_epoch, "epochsExecuted": len(history), "batchSize": batch_size},
            "validation": selected, "limitations": ["Region proposals are unverified visual evidence, not depth or safety findings.", "No Korean field performance established."]}
    meta["modelId"] = model_id(meta)
    (output / "model.json").write_text(canonical_json(meta) + "\n", encoding="utf-8")
    return {"modelId": meta["modelId"], "validation": selected, "externalEvaluationPending": True}
