"""Add real full-scene litter/pile controls; never call unannotated frames normal."""

import hashlib
import json
import os
import re
import shutil
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import requests
from PIL import ImageOps, Image
from sklearn.model_selection import GroupShuffleSplit

from .civic_data import safe_photo
from .data import decode_image, difference_hash
from .recall_data import phash
from .remote_zip import RemoteZipReader

ANNOTATION_MD5 = "2484e076b1e9d66036b0a15e9928692f"


def annotated_issue_targets(categories):
    if not categories:
        return None
    if set(categories) - set(range(1, 11)):
        raise ValueError("Unrecognized publisher litter category")
    return {"trash_scattered": bool(set(categories) & {1, 3, 5, 6, 7, 8, 9, 10}), "trash_pile": 2 in categories}


def expand_litter(existing, output, sources, progress=print):
    existing, output, sources = Path(existing).resolve(), Path(output).resolve(), Path(sources).resolve()
    if output.exists():
        raise ValueError("Use a new expanded dataset directory")
    sources.mkdir(parents=True, exist_ok=True)
    annotation_file = sources / "plitter-annotations.zip"
    if not annotation_file.exists():
        response = requests.get("https://zenodo.org/records/8288500/files/annotations.zip?download=1", timeout=60)
        response.raise_for_status()
        if len(response.content) > 10_000_000 or hashlib.md5(response.content).hexdigest() != ANNOTATION_MD5:
            raise ValueError("pLitter annotation checksum failed")
        annotation_file.write_bytes(response.content)
    if hashlib.md5(annotation_file.read_bytes()).hexdigest() != ANNOTATION_MD5:
        raise ValueError("pLitter annotations differ from the fixed public version")
    with ZipFile(annotation_file) as archive:
        data = json.loads(archive.read("annotations/10_class_splits/annotations_all.json"))
    if {item["id"]: item["name"] for item in data["categories"]}.get(2) != "pile":
        raise ValueError("Unexpected pLitter class map")
    annotations = defaultdict(set)
    for item in data["annotations"]:
        annotations[item["image_id"]].add(item["category_id"])
    candidates, excluded = [], []
    for row in data["images"]:
        categories = annotations[row["id"]]
        region = row["path"].split("/")[2]
        stem = Path(row["file_name"]).stem
        # Export status does not verify empty frames as negative. Exclude
        # them instead of inventing no-litter/no-pile ground truth.
        targets = annotated_issue_targets(categories)
        if targets is None or region == "Mekong_2020" or not re.search(r"_\d+$", stem):
            excluded.append({"id": row["id"], "reason": "unannotated_or_unreliable_capture_group"})
            continue
        group = "plitter:" + region + ":" + stem.rsplit("_", 1)[0]
        candidates.append({**row, "group": group, "region": region,
                           "targets": targets})
    groups = np.asarray([row["group"] for row in candidates])
    scatter = np.asarray([row["targets"]["trash_scattered"] for row in candidates])
    pile = np.asarray([row["targets"]["trash_pile"] for row in candidates])
    best = None
    for training_valid, testing in GroupShuffleSplit(n_splits=512, test_size=.3, random_state=381).split(candidates, groups=groups):
        train_part, valid_part = next(GroupShuffleSplit(n_splits=1, test_size=.2857, random_state=382).split(training_valid, groups=groups[training_valid]))
        training, validation = training_valid[train_part], training_valid[valid_part]
        indexes = {"train": training, "validation": validation, "test": testing}
        if any(int(pile[index].sum()) < 50 or int((~pile[index]).sum()) < 100 for index in indexes.values()):
            continue
        if any(int((~scatter[index]).sum()) < minimum for index, minimum in ((training, 40), (validation, 25), (testing, 50))):
            continue
        score = sum(abs(float(pile[index].mean()) - float(pile.mean())) for index in indexes.values())
        score += sum(abs(float(scatter[index].mean()) - float(scatter.mean())) for index in indexes.values())
        if best is None or score < best[0]:
            best = score, indexes
    if best is None:
        raise ValueError("Cannot reserve enough real full-scene controls without crossing capture groups")
    roles = {int(index): split for split, indexes in best[1].items() for index in indexes}
    picked = set()
    for split, cap in (("train", 160), ("validation", 60), ("test", 80)):
        for issue in ("trash_scattered", "trash_pile"):
            for value in (False, True):
                subset = [index for index, row in enumerate(candidates) if roles[index] == split and row["targets"][issue] == value]
                subset.sort(key=lambda index: hashlib.sha256(("street-v1:" + str(candidates[index]["id"])).encode()).hexdigest())
                counts, added = Counter(), 0
                for index in subset:
                    if counts[candidates[index]["group"]] >= 4:
                        continue
                    counts[candidates[index]["group"]] += 1
                    picked.add(index)
                    added += 1
                    if added >= cap:
                        break
    output.mkdir(parents=True)
    (output / "images").mkdir()
    rows = []
    old_rows = [json.loads(line) for line in existing.read_text(encoding="utf-8").splitlines() if line.strip()]
    for row in old_rows:
        source = (existing.parent / row["file"]).resolve()
        if not source.is_relative_to(existing.parent):
            raise ValueError("Existing image escapes the verified dataset")
        destination = output / row["file"]
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(source, destination)
        except OSError:
            shutil.copyfile(source, destination)
        image = decode_image(destination.read_bytes())
        row.update(dhash=difference_hash(image), phash=phash(image))
        # The old TACO benchmark was inspected. Retire it into development
        # validation; new litter tests come only from untouched capture groups.
        if row["id"].startswith("taco-") and row["split"] == "test":
            row["split"] = "validation"
            row["retiredBenchmark"] = "TACO v0.2 prior revision test"
        rows.append(row)
    reader = RemoteZipReader("https://zenodo.org/records/8288500/files/images.zip?download=1", 13728630001, sources.parent / "plitter-cache")
    with ZipFile(reader) as archive:
        members = {Path(info.filename).name: info for info in archive.infolist() if info.filename.lower().endswith((".jpg", ".jpeg"))}
        selected = [index for index in sorted(picked) if candidates[index]["file_name"] in members]
        progress(f"Fetching {len(selected)} pLitter whole photos; capture groups were reserved before fitting.", flush=True)
        reader.prefetch([members[candidates[index]["file_name"]] for index in selected], progress=progress)
        for number, index in enumerate(selected):
            row = candidates[index]
            raw = archive.read(members[row["file_name"]])
            try:
                image = safe_photo(raw)
            except (ValueError, OSError):
                excluded.append({"id": row["id"], "reason": "invalid_or_oversized_source_photo"})
                continue
            image = ImageOps.contain(image, (1024, 1024), Image.Resampling.LANCZOS)
            ident = "street-" + str(row["id"])
            file = output / "images" / (ident + ".jpg")
            image.save(file, quality=92)
            image = decode_image(file.read_bytes())
            targets = row["targets"]
            rows.append({"id": ident, "file": file.relative_to(output).as_posix(), "issueType": "trash_pile" if targets["trash_pile"] else "trash_scattered" if targets["trash_scattered"] else "unknown",
                         "targets": targets, "incidentId": row["group"], "split": roles[index], "source": "10.5281/zenodo.8288500; pLitterStreet; publisher object annotations",
                         "license": "CC-BY-4.0", "humanVerified": True, "trainingAllowed": True, "labelOrigin": "publisher_manual_annotations",
                         "fullSceneControl": True, "region": row["region"], "rawSha256": hashlib.sha256(raw).hexdigest(),
                         "photoSha256": hashlib.sha256(file.read_bytes()).hexdigest(), "dhash": difference_hash(image), "phash": phash(image), "width": image.width, "height": image.height})
            if (number + 1) % 100 == 0:
                progress(f"Prepared {number + 1}/{len(selected)} pLitter photos", flush=True)
    kept = []
    for row in sorted(rows, key=lambda row: ({"test": 0, "validation": 1, "train": 2}[row["split"]], row["id"])):
        if any(row["photoSha256"] == old["photoSha256"] or (row["split"] != old["split"] and (row["dhash"] ^ old["dhash"]).bit_count() <= 3) for old in kept):
            excluded.append({"id": row["id"], "reason": "duplicate_or_cross_split_visual_neighbor"})
            continue
        kept.append(row)
    manifest = output / "manifest.jsonl"
    manifest.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in kept), encoding="utf-8")
    report = {"manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(), "previousManifestSha256": hashlib.sha256(existing.read_bytes()).hexdigest(),
              "newSource": "10.5281/zenodo.8288500", "annotationMd5": ANNOTATION_MD5, "wholeImageArchiveMd5Rechecked": False,
              "subsetIntegrity": "ZIP member CRC32 plus image SHA256", "oldTacoTestRetiredToValidation": True,
              "counts": {split: dict(Counter(row["issueType"] for row in kept if row["split"] == split)) for split in ("train", "validation", "test")},
              "knownTargetCounts": {issue: {split: dict(Counter(str(row["targets"][issue]) for row in kept if row["split"] == split and issue in row["targets"])) for split in ("train", "validation", "test")} for issue in ("trash_scattered", "trash_pile")},
              "excluded": excluded, "limitations": ["Unannotated frames are excluded, not labelled normal.", "Controls mean no publisher target annotation, not no other civic issue.",
                             "Capture clip identifiers are proxies, not verified GPS incidents.", "Flood and road revision benchmarks are retained; only the new litter capture groups are untouched tests.",
                             "No Korean field performance or operational eligibility is established."]}
    (output / "provenance.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    progress(json.dumps({key: value for key, value in report.items() if key != "excluded"}), flush=True)
    return report
