"""Versioned localized training data and country-held-out evaluations.

Original labels are retained. No Gemini-generated labels, prior test images,
live reports or private user photos are imported.
"""

import hashlib
import io
import json
import re
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from scipy.fft import dctn
from sklearn.model_selection import GroupShuffleSplit

from .data import decode_image, difference_hash
from .remote_zip import RemoteZipReader, ZipSlice

RDD_URL = "https://ndownloader.figshare.com/files/38030910"
RDD_SIZE = 13264172619
RDD_DOI = "10.6084/m9.figshare.21431547.v1"
ITALY_DOI = "10.5281/zenodo.18528034"
ITALY_SHA256 = "c7b7247c611efa0a12eb8b998583da496f90c9b4859e9e1de2c1b06adbb80cef"


def download_italy(source_dir):
    root = Path(source_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    target = root / "italy.zip"
    if target.exists():
        if hashlib.sha256(target.read_bytes()).hexdigest() != ITALY_SHA256:
            raise ValueError("Existing Italy archive differs from the reviewed version")
        return target
    url = "https://zenodo.org/api/records/18528034/files/data.zip/content"
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=root, prefix="italy-download-", suffix=".part", delete=False) as output:
            temporary = Path(output.name)
            with urllib.request.urlopen(url, timeout=60) as response:
                size = 0
                while chunk := response.read(1024 * 1024):
                    size += len(chunk)
                    if size > 200_000_000:
                        raise ValueError("Italy archive exceeds the reviewed size")
                    output.write(chunk)
        if hashlib.sha256(temporary.read_bytes()).hexdigest() != ITALY_SHA256:
            raise ValueError("Downloaded Italy archive checksum failed")
        if target.exists():
            raise ValueError("An archive appeared during download; existing data was preserved")
        temporary.replace(target)
        return target
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def phash(image):
    values = np.asarray(image.convert("L").resize((32, 32)), dtype=float)
    frequencies = dctn(values, norm="ortho")[:8, :8].reshape(-1)[1:]
    median = np.median(frequencies)
    result = 0
    for value in frequencies:
        result = (result << 1) | int(value > median)
    return result


def similar(left, right):
    return left["pixelSha256"] == right["pixelSha256"] or ((left["dhash"] ^ right["dhash"]).bit_count() <= 3 and
                                                           (left["phash"] ^ right["phash"]).bit_count() <= 5)


def select_rows(rows, per_class):
    result = []
    for positive in (False, True):
        subset = [row for row in rows if bool(row["potholeBoxes"]) == positive]
        subset.sort(key=lambda row: hashlib.sha256(("recall-v1:" + row["id"]).encode()).hexdigest())
        result.extend(subset[:per_class])
    return result


def bounds(boxes, width, height):
    for box in boxes:
        if len(box) != 4 or not all(np.isfinite(value) for value in box):
            return False
        x1, y1, x2, y2 = box
        if not (-1 <= x1 < x2 <= width + 1 and -1 <= y1 < y2 <= height + 1):
            return False
    return True


def group_italy(filename):
    date = re.search(r"(202[0-9])[-_]?(\d{2})[-_]?(\d{2})", filename)
    return "italy:" + ("".join(date.groups()) if date else "undated-video")


def development_split(rows):
    groups = np.asarray([row["incidentId"] for row in rows])
    labels = np.asarray([bool(row["potholeBoxes"]) for row in rows])
    datasets = np.asarray([row["dataset"] for row in rows])
    best = None
    for training, validation in GroupShuffleSplit(n_splits=512, test_size=0.2, random_state=381).split(rows, labels, groups):
        valid = all(((datasets[validation] == source) & (labels[validation] == label)).sum() >= 20
                    for source in set(datasets) for label in (False, True))
        if not valid:
            continue
        score = abs(len(validation) / len(rows) - 0.2)
        score += sum(abs(float(((datasets[validation] == source) & (labels[validation] == label)).mean()) -
                         float(((datasets == source) & (labels == label)).mean())) for source in set(datasets) for label in (False, True))
        if best is None or score < best[0]:
            best = (score, set(training), set(validation))
    if best is None:
        raise ValueError("Cannot create country-balanced development validation without crossing acquisition groups")
    for index, row in enumerate(rows):
        row["split"] = "train" if index in best[1] else "validation"


def prepare_recall_data(output, source_dir, cache_dir, progress=print):
    output, source_dir = Path(output).resolve(), Path(source_dir).resolve()
    if output.exists():
        raise ValueError("Use a new recall dataset directory")
    output.mkdir(parents=True)
    (output / "images").mkdir()
    italy = source_dir / "italy.zip"
    if hashlib.sha256(italy.read_bytes()).hexdigest() != ITALY_SHA256:
        raise ValueError("Italy data differs from the reviewed source snapshot")
    rows, excluded = [], []

    def add(row, raw):
        try:
            image = decode_image(raw)
            if image.size != (row["width"], row["height"]):
                raise ValueError("Annotation dimensions differ from photo")
            if not bounds(row["potholeBoxes"] + row["otherBoxes"], *image.size):
                raise ValueError("Invalid annotation box")
        except (ValueError, OSError):
            excluded.append({"id": row["id"], "reason": "invalid_photo_or_annotation"})
            return
        filename = "images/" + row["id"] + ".jpg"
        # Remove EXIF and retain the full field of view, including publisher marks.
        image.save(output / filename, quality=95)
        row.update(file=filename, issueType="pothole" if row["potholeBoxes"] else "not_pothole", humanVerified=True,
                   trainingAllowed=True, labelOrigin="publisher_object_annotations", license="CC-BY-4.0",
                   rawSha256=hashlib.sha256(raw).hexdigest(), pixelSha256=hashlib.sha256(image.tobytes()).hexdigest(),
                   dhash=difference_hash(image), phash=phash(image))
        row["photoSha256"] = hashlib.sha256((output / filename).read_bytes()).hexdigest()
        rows.append(row)

    progress("Reading Italy object annotations and photos...", flush=True)
    with ZipFile(italy) as archive:
        metadata = json.loads(archive.read("data/annotations_coco.json"))
        if {item["id"]: item["name"] for item in metadata["categories"]} != {0: "pothole", 1: "crack", 2: "manhole"}:
            raise ValueError("Unexpected Italy class map")
        annotations = defaultdict(list)
        for item in metadata["annotations"]:
            annotations[item["image_id"]].append(item)
        for item in metadata["images"]:
            positive, other = [], []
            for annotation in annotations[item["id"]]:
                x, y, width, height = annotation["bbox"]
                (positive if annotation["category_id"] == 0 else other).append([x, y, x + width, y + height])
            filename = item["file_name"]
            add({"id": "italy-" + Path(filename).stem, "dataset": "italy", "source": ITALY_DOI,
                 "width": item["width"], "height": item["height"], "potholeBoxes": positive, "otherBoxes": other,
                 "incidentId": group_italy(filename), "originalFile": filename}, archive.read("data/images/" + filename))

    reader = RemoteZipReader(RDD_URL, RDD_SIZE, cache_dir)
    with ZipFile(reader) as outer:
        for country, count in (("India", 350), ("Japan", 150), ("Czech", 150)):
            progress(f"Preparing {country} published annotations...", flush=True)
            sliced = ZipSlice(reader, outer.getinfo("RDD2022/" + country + ".zip"))
            with ZipFile(sliced) as archive:
                xmls = [info for info in archive.infolist() if "/train/" in info.filename and info.filename.endswith(".xml")]
                sliced.prefetch(xmls)
                candidates = []
                for info in xmls:
                    node = ET.fromstring(archive.read(info))
                    labels = [item.findtext("name") for item in node.findall("object")]
                    if set(labels) - {"D00", "D01", "D10", "D11", "D20", "D40", "D43", "D44", "D50"}:
                        excluded.append({"id": info.filename, "reason": "unrecognized_publisher_label"})
                        continue
                    positive, other = [], []
                    for obj in node.findall("object"):
                        box = [float(obj.findtext("bndbox/" + name)) for name in ("xmin", "ymin", "xmax", "ymax")]
                        (positive if obj.findtext("name") == "D40" else other).append(box)
                    stem = Path(info.filename).stem
                    number = int(re.search(r"(\d+)$", stem).group(1))
                    candidates.append({"id": country.lower() + "-" + stem, "dataset": country.lower(), "source": RDD_DOI,
                                       "width": int(node.findtext("size/width")), "height": int(node.findtext("size/height")),
                                       "potholeBoxes": positive, "otherBoxes": other,
                                       "incidentId": country.lower() + ":sequence-block-" + str(number // 100),
                                       "originalFile": stem + ".jpg", "publisherLabels": labels})
                selected = select_rows(candidates, count)
                images = {Path(info.filename).name: info for info in archive.infolist() if "/train/" in info.filename and info.filename.lower().endswith(".jpg")}
                selected = [row for row in selected if row["originalFile"] in images]
                progress(f"Fetching {len(selected)} selected {country} photos via public byte ranges...", flush=True)
                sliced.prefetch([images[row["originalFile"]] for row in selected], progress=progress)
                for row in selected:
                    add(row, archive.read(images[row["originalFile"]]))
    # External countries are reserved before any model fitting or threshold search.
    external = [row for row in rows if row["dataset"] in {"japan", "czech"}]
    development = [row for row in rows if row["dataset"] in {"india", "italy"}]
    selected = []
    for row in external:
        if any(similar(row, old) for old in selected):
            excluded.append({"id": row["id"], "reason": "external_near_duplicate"})
        else:
            row["split"] = "test"
            selected.append(row)
    reserved = list(selected)
    # Quarantine close duplicates with conflicting labels rather than inventing a corrected label.
    retained, conflicts = [], []
    for row in development:
        if any(similar(row, old) for old in reserved):
            excluded.append({"id": row["id"], "reason": "overlap_with_reserved_external_country"})
            continue
        if any(similar(row, old) for old in conflicts):
            excluded.append({"id": row["id"], "reason": "ambiguous_duplicate_label"})
            continue
        matches = [old for old in retained if similar(row, old)]
        if matches:
            if any(old["issueType"] != row["issueType"] for old in matches):
                for old in matches:
                    retained.remove(old)
                    excluded.append({"id": old["id"], "reason": "ambiguous_duplicate_label"})
                conflicts.extend(matches + [row])
                excluded.append({"id": row["id"], "reason": "ambiguous_duplicate_label"})
                continue
            excluded.append({"id": row["id"], "reason": "development_near_duplicate"})
            continue
        retained.append(row)
    development_split(retained)
    # Any same-photo acquisition group shared across train/validation is kept in train only.
    selected.extend(retained)
    manifest = output / "manifest.jsonl"
    manifest.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in selected), encoding="utf-8")
    summary = {"version": "recall-data-v2", "labelMeaning": "Annotated pothole vs no annotated pothole; negative does not mean no other issue",
               "manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
               "counts": {split: dict(Counter(row["dataset"] + ":" + row["issueType"] for row in selected if row["split"] == split)) for split in ("train", "validation", "test")},
               "acquisitionGroups": {split: len({row["incidentId"] for row in selected if row["split"] == split}) for split in ("train", "validation", "test")},
               "exclusions": dict(Counter(row["reason"] for row in excluded)), "excluded": excluded,
               "externalCountriesReservedBeforeTraining": ["japan", "czech"],
               "sources": [{"doi": ITALY_DOI, "sha256": ITALY_SHA256, "license": "CC-BY-4.0"},
                           {"doi": RDD_DOI, "fileId": 38030910, "publishedWholeArchiveMd5": "b62bd51d2ffcfaa76c60f234f0cc2bb3", "wholeArchiveMd5Rechecked": False, "subsetIntegrity": "ZIP member CRC32 and extracted photo SHA256", "license": "CC-BY-4.0"}],
               "limitations": ["Acquisition groups are conservative date/filename sequence proxies, not verified GPS routes.", "Publisher labels were not independently re-annotated by K-ROAD.", "Country-held-out testing does not establish Korean resident-photo performance."]}
    (output / "provenance.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    progress(json.dumps({key: value for key, value in summary.items() if key != "excluded"}, ensure_ascii=True), flush=True)
    return summary
