"""Reproducible bootstrap from the authors' human-annotated Brazilian road masks.

The negative class is UNKNOWN, never a claim that a whole scene has no issue.
No existing K-ROAD report or Gemini evaluation photo is used for training.
"""

import hashlib
import io
import json
import re
import urllib.request
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image
from sklearn.model_selection import GroupShuffleSplit

from .data import decode_image, difference_hash

COMMIT = "1f200541d2e88596fb9dcd91f4262c1ac5f6202e"
REPOSITORY = "https://github.com/biankatpas/Cracks-and-Potholes-in-Road-Images-Dataset"
ARCHIVE_URL = "https://codeload.github.com/biankatpas/Cracks-and-Potholes-in-Road-Images-Dataset/zip/" + COMMIT
ARCHIVE_SHA256 = "5f930ceaef5e88fe856371419e1ea0a264eae250ada4ae0a841a099800c8d4ad"


def choose_holdout(indices, labels, groups, fraction, seed):
    """Balance sample/class counts while keeping entire capture routes together.

    This uses label counts before any model fitting, never model predictions.
    """
    classes = sorted(set(labels[indices]))
    global_balance = {label: float((labels[indices] == label).mean()) for label in classes}
    best = None
    splitter = GroupShuffleSplit(n_splits=512, test_size=fraction, random_state=seed)
    for left, right in splitter.split(indices, labels[indices], groups[indices]):
        train, holdout = indices[left], indices[right]
        if any((labels[holdout] == label).sum() < 20 or (labels[train] == label).sum() < 20 for label in classes):
            continue
        score = abs(len(holdout) / len(indices) - fraction) + sum(abs(float((labels[holdout] == label).mean()) - global_balance[label]) for label in classes)
        if best is None or score < best[0]:
            best = (score, train, holdout)
    if best is None:
        raise ValueError("Cannot create a sufficiently populated route-separated public holdout")
    return best[1:]


def prepare_public(output, archive=None):
    output = Path(output).resolve()
    if output.exists() and any(file.name != "source.zip" for file in output.iterdir()):
        raise ValueError("Public output directory is not empty; use a new directory")
    output.mkdir(parents=True, exist_ok=True)
    archive = Path(archive) if archive else output / "source.zip"
    if not archive.exists():
        request = urllib.request.Request(ARCHIVE_URL, headers={"User-Agent": "KROAD-photo-ML-dataset-preparation"})
        with urllib.request.urlopen(request, timeout=120) as response, archive.open("xb") as target:
            size = 0
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > 400_000_000:
                    raise ValueError("Public archive exceeded expected size")
                target.write(chunk)
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    if digest.hexdigest() != ARCHIVE_SHA256:
        raise ValueError("Public archive checksum differs from the reviewed snapshot")
    rows, rejected, hashes = [], [], set()
    with ZipFile(archive) as source:
        prefix = f"Cracks-and-Potholes-in-Road-Images-Dataset-{COMMIT}/"
        license_text = source.read(prefix + "LICENSE").decode("utf-8")
        if "MIT License" not in license_text or "Bianka Passos" not in license_text:
            raise ValueError("Unexpected dataset license")
        (output / "SOURCE_LICENSE.txt").write_text(license_text, encoding="utf-8")
        originals = sorted(name for name in source.namelist() if name.startswith(prefix + "Dataset/") and name.endswith("_RAW.jpg"))
        for name in originals:
            identifier = Path(name).name[:-8]
            match = re.fullmatch(r"\d+_([A-Z]{2}_\d+_[A-Za-z0-9]+)(?:_\d+)*_\d+", identifier)
            if not match:
                rejected.append({"id": identifier, "reason": "unrecognized_capture_group"})
                continue
            raw = source.read(name)
            try:
                image = decode_image(raw)
                mask = Image.open(io.BytesIO(source.read(name[:-8] + "_POTHOLE.png"))).convert("L")
                crack = Image.open(io.BytesIO(source.read(name[:-8] + "_CRACK.png"))).convert("L")
                if mask.size != image.size or crack.size != image.size:
                    raise ValueError("Mask size mismatch")
                label = "pothole" if mask.getbbox() else "road_damage" if crack.getbbox() else "unknown"
            except (ValueError, OSError, KeyError):
                rejected.append({"id": identifier, "reason": "invalid_photo_or_mask"})
                continue
            if label == "unknown":
                rejected.append({"id": identifier, "reason": "no_annotated_defect_is_not_a_verified_normal_scene"})
                continue
            sha = hashlib.sha256(raw).hexdigest()
            if sha in hashes:
                rejected.append({"id": identifier, "reason": "duplicate_bytes"})
                continue
            hashes.add(sha)
            rows.append({"id": identifier, "issueType": label, "incidentId": match[1], "sha": sha,
                         "visualHash": difference_hash(image), "rawName": name})
        if len(rows) < 100:
            raise ValueError("Insufficient valid public samples")
        labels = np.asarray([row["issueType"] for row in rows])
        groups = np.asarray([row["incidentId"] for row in rows])
        remaining, test = choose_holdout(np.arange(len(rows)), labels, groups, 0.2, 42)
        training, validation = choose_holdout(remaining, labels, groups, 0.25, 43)
        for split, indexes in (("train", training), ("validation", validation), ("test", test)):
            for index in indexes:
                rows[index]["split"] = split
        # Remove cross-split lookalikes without looking at labels or model results.
        # Training is retained first; a held-out lookalike is excluded rather than leaked.
        selected = []
        for row in sorted(rows, key=lambda value: ({"train": 0, "validation": 1, "test": 2}[value["split"]], value["id"])):
            if any(row["split"] != old["split"] and (row["visualHash"] ^ old["visualHash"]).bit_count() <= 3 for old in selected):
                rejected.append({"id": row["id"], "reason": "cross_split_near_duplicate"})
                continue
            selected.append(row)
        manifest = []
        (output / "images").mkdir(exist_ok=True)
        for row in selected:
            relative = "images/" + row["id"] + ".jpg"
            (output / relative).write_bytes(source.read(row["rawName"]))
            manifest.append({"id": row["id"], "file": relative, "issueType": row["issueType"], "incidentId": row["incidentId"],
                             "split": row["split"], "humanVerified": True, "trainingAllowed": True,
                             "source": REPOSITORY + "/tree/" + COMMIT, "labelOrigin": "publisher_human_mask",
                             "license": "MIT", "labelRule": "pothole mask > crack mask > unknown; unknown is not no_issue"})
    (output / "manifest.jsonl").write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in manifest), encoding="utf-8")
    provenance = {"dataset": "Cracks and Potholes in Road Images", "authors": "Bianka T. Passos; Mateus J. Cassaniga; Anita M. R. Fernandes; Katya B. Medeiros; Eros Comunello",
                  "doi": "10.17632/t576ydh9v8.4", "repository": REPOSITORY, "commit": COMMIT, "license": "MIT (authors' repository)",
                  "archiveSha256": digest.hexdigest(), "originalPhotos": len(originals), "selectedPhotos": len(manifest),
                  "splitPolicy": "Capture route groups, seed 42/43; label-count balancing before training, approximately 60/20/20; cross-split dHash<=3 removed",
                  "counts": {split: dict(Counter(row["issueType"] for row in manifest if row["split"] == split)) for split in ("train", "validation", "test")},
                  "captureGroups": {split: len({row["incidentId"] for row in manifest if row["split"] == split}) for split in ("train", "validation", "test")},
                  "excluded": rejected, "limitations": ["Brazilian survey vehicle road images, not Korean resident photos.", "Masks were annotated by the publisher; K-ROAD has not individually reviewed every image.", "No-pothole/no-crack mask does not establish an issue-free scene.", "No public-pilot model is eligible for assist mode."]}
    (output / "provenance.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {key: value for key, value in provenance.items() if key != "excluded"}
