"""Reproducible three-category pilot data; no private reports or AI labels."""

import hashlib
import io
import json
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageOps
from sklearn.model_selection import GroupShuffleSplit

from .data import difference_hash
from .recall_data import phash
from .remote_zip import RemoteZipReader

TACO_RECORD = "3354286"
TACO_SIZE = 1110286487


def safe_photo(raw):
    if not 0 < len(raw) < 30_000_000:
        raise ValueError("Public source photo size is unsupported")
    with Image.open(io.BytesIO(raw)) as source:
        if source.width * source.height > 20_000_000 or min(source.size) < 32 or getattr(source, "n_frames", 1) != 1:
            raise ValueError("Public source photo dimensions are unsupported")
        source.load()
        return ImageOps.exif_transpose(source).convert("RGB")


def background_window(mask):
    """A crop without publisher-annotated target pixels, never 'safe/no issue'."""
    width, height = mask.size
    side = max(32, int(min(width, height) * 0.45))
    values = np.asarray(mask)
    for y in np.linspace(0, height - side, 4).round().astype(int):
        for x in np.linspace(0, width - side, 4).round().astype(int):
            if values[y:y + side, x:x + side].max() == 0:
                return int(x), int(y), int(x + side), int(y + side)
    return None


def prepare_civic(output, source_root, recall_manifest, progress=print):
    output, source_root, recall_manifest = Path(output).resolve(), Path(source_root).resolve(), Path(recall_manifest).resolve()
    if output.exists():
        raise ValueError("Use a new civic dataset directory")
    output.mkdir(parents=True)
    (output / "images").mkdir()
    rows, excluded = [], []

    def save(image, ident, issue, group, split, source, original_hash, derived=None, targets=None):
        image = ImageOps.contain(image, (1024, 1024), Image.Resampling.LANCZOS)
        file = output / "images" / (ident + ".jpg")
        image.save(file, quality=92)
        row = {"id": ident, "file": file.relative_to(output).as_posix(), "issueType": issue, "incidentId": group,
               "split": split, "source": source, "humanVerified": True, "trainingAllowed": True,
               "labelOrigin": "publisher_manual_annotations", "license": "CC-BY-4.0", "rawSha256": original_hash,
               "photoSha256": hashlib.sha256(file.read_bytes()).hexdigest(), "dhash": difference_hash(image), "phash": phash(image),
               "width": image.width, "height": image.height,
               "targets": targets if targets is not None else {"trash_scattered" if ident.startswith("taco-") else "flooding": issue != "unknown"}}
        if derived:
            row.update(derivedFrom=derived, labelMeaning="No target annotation in this crop, not an issue-free scene")
        rows.append(row)

    reader = RemoteZipReader("https://zenodo.org/records/3354286/files/TACO.zip?download=1", TACO_SIZE, source_root.parent / "cache-3354286")
    with ZipFile(reader) as archive:
        annotation_raw = archive.read("TACO/data/annotations.json")
        metadata = json.loads(annotation_raw)
        annotations = defaultdict(list)
        for obj in metadata["annotations"]:
            annotations[obj["image_id"]].append(obj)
        selected = []
        for batch in range(1, 8):
            subset = [image for image in metadata["images"] if image["file_name"].startswith(f"batch_{batch}/")]
            subset.sort(key=lambda row: hashlib.sha256(("civic-v1:" + row["file_name"]).encode()).hexdigest())
            selected.extend(subset[:60])
        progress(f"Fetching {len(selected)} TACO photos; batches 5/6/7 reserved for validation/test before fitting.", flush=True)
        reader.prefetch([archive.getinfo("TACO/data/" + item["file_name"]) for item in selected], progress=progress)
        for item in selected:
            ident = "taco-" + item["file_name"].replace("/", "-").rsplit(".", 1)[0]
            try:
                raw = archive.read("TACO/data/" + item["file_name"])
                image = safe_photo(raw)
                if image.size != (item["width"], item["height"]):
                    raise ValueError("Orientation differs from publisher annotation geometry")
                mask = Image.new("L", image.size)
                drawing = ImageDraw.Draw(mask)
                for obj in annotations[item["id"]]:
                    # The source's v0.2 bounding boxes can differ from its polygons.
                    # Use the original manual polygon, not an invented corrected label.
                    for polygon in obj.get("segmentation", []):
                        if len(polygon) >= 6:
                            drawing.polygon(list(zip(polygon[0::2], polygon[1::2])), fill=255)
                if not np.asarray(mask).max():
                    raise ValueError("No publisher polygon")
                batch = int(item["file_name"].split("/")[0].split("_")[1])
                split = "train" if batch <= 4 else "validation" if batch == 5 else "test"
                group = "taco:batch-" + str(batch)
                digest = hashlib.sha256(raw).hexdigest()
                source = "10.5281/zenodo.3354286; Proenca and Simoes; CC-BY-4.0 deposit v0.2"
                save(image, ident, "trash_scattered", group, split, source, digest)
                box = background_window(mask)
                if box:
                    save(image.crop(box), ident + "-background", "unknown", group, split, source, digest, ident)
            except (ValueError, OSError):
                excluded.append({"id": ident, "reason": "invalid_source_photo_or_polygon"})

    flood_file = source_root / "roadway-flood.zip"
    if not flood_file.exists():
        url = "https://www.kaggle.com/api/v1/datasets/download/saurabhshahane/roadway-flooding-image-dataset"
        with requests.get(url, stream=True, timeout=60) as response:
            response.raise_for_status()
            count = 0
            with flood_file.with_suffix(".part").open("xb") as target:
                for chunk in response.iter_content(1024 * 1024):
                    count += len(chunk)
                    if count > 30_000_000:
                        raise ValueError("Flood archive exceeds the fixed source size budget")
                    target.write(chunk)
        flood_file.with_suffix(".part").rename(flood_file)
    with ZipFile(flood_file) as archive:
        flood_items = []
        for filename in sorted(name for name in archive.namelist() if "/images/" in name and name.endswith(".jpg")):
            raw = archive.read(filename)
            image = safe_photo(raw)
            number = Path(filename).stem.split("_")[-1]
            with Image.open(io.BytesIO(archive.read("Dataset/labels/label_" + number + ".png"))) as original:
                mask = original.convert("L")
            if mask.size != image.size or not np.asarray(mask).max():
                excluded.append({"id": "flood-" + number, "reason": "invalid_or_empty_water_mask"})
                continue
            flood_items.append({"id": "flood-" + number, "filename": filename, "dhash": difference_hash(image), "phash": phash(image)})
        # Visual-neighbor components stay together; unavailable event/GPS IDs are not invented.
        parent = list(range(len(flood_items)))

        def find(index):
            while parent[index] != index:
                parent[index] = parent[parent[index]]
                index = parent[index]
            return index

        for i, left in enumerate(flood_items):
            for j, right in enumerate(flood_items[:i]):
                if (left["dhash"] ^ right["dhash"]).bit_count() <= 7 and (left["phash"] ^ right["phash"]).bit_count() <= 10:
                    parent[find(i)] = find(j)
        groups = [find(i) for i in range(len(flood_items))]
        train, held = next(GroupShuffleSplit(n_splits=1, test_size=0.4, random_state=381).split(flood_items, groups=groups))
        held_groups = np.asarray(groups)[held]
        valid, test = next(GroupShuffleSplit(n_splits=1, test_size=0.5, random_state=382).split(held, groups=held_groups))
        roles = {int(i): "train" for i in train}
        roles.update({int(held[i]): "validation" for i in valid})
        roles.update({int(held[i]): "test" for i in test})
        for i, item in enumerate(flood_items):
            raw = archive.read(item["filename"])
            image = safe_photo(raw)
            number = item["id"].split("-")[-1]
            with Image.open(io.BytesIO(archive.read("Dataset/labels/label_" + number + ".png"))) as original:
                mask = original.convert("L")
            group = "flood:visual-group-" + str(groups[i])
            source = "10.17632/t395bwcvbw.1; Sazara, Cetin, Iftekharuddin; CC-BY-4.0; Kaggle mirror"
            digest = hashlib.sha256(raw).hexdigest()
            save(image, item["id"], "flooding", group, roles[i], source, digest)
            box = background_window(mask)
            if box:
                save(image.crop(box), item["id"] + "-background", "unknown", group, roles[i], source, digest, item["id"])

    recall_rows = [json.loads(line) for line in recall_manifest.read_text(encoding="utf-8").splitlines() if line.strip()]
    choices = defaultdict(list)
    with ZipFile(recall_manifest.parent.parent / "sources/italy.zip") as archive:
        italy = json.loads(archive.read("data/annotations_coco.json"))
    italy_names = {item["id"]: item["file_name"] for item in italy["images"]}
    italy_cracks = {italy_names[item["image_id"]] for item in italy["annotations"] if item["category_id"] == 1}
    for item in recall_rows:
        damage = item["originalFile"] in italy_cracks if item["dataset"] == "italy" else any(label in item.get("publisherLabels", []) for label in ("D00", "D10", "D20"))
        item["civicTargets"] = {"pothole": bool(item["potholeBoxes"]), "road_damage": damage}
        issue = "pothole" if item["potholeBoxes"] else "road_damage" if damage else "unknown"
        choices[(item["split"], issue)].append(item)
    for (split, issue), items in sorted(choices.items()):
        items.sort(key=lambda item: hashlib.sha256(("civic-road:" + item["id"]).encode()).hexdigest())
        for item in items[:300 if split == "train" else 120]:
            raw = (recall_manifest.parent / item["file"]).read_bytes()
            save(safe_photo(raw), "road-" + item["id"], issue, item["incidentId"], split, item["source"], item["photoSha256"], targets=item["civicTargets"])

    # Keep reserved test first, then validation: exclude possible cross-split neighbors
    # rather than moving a held-out photo into training.
    kept = []
    for item in sorted(rows, key=lambda row: ({"test": 0, "validation": 1, "train": 2}[row["split"]], row["id"])):
        if any(item["photoSha256"] == old["photoSha256"] or (item["split"] != old["split"] and
               (item["dhash"] ^ old["dhash"]).bit_count() <= 3) for old in kept):
            excluded.append({"id": item["id"], "reason": "duplicate_or_cross_split_visual_neighbor"})
            continue
        kept.append(item)
    manifest = output / "manifest.jsonl"
    manifest.write_text("".join(json.dumps(item, ensure_ascii=False) + "\n" for item in kept), encoding="utf-8")
    report = {"manifestSha256": hashlib.sha256(manifest.read_bytes()).hexdigest(),
              "tacoAnnotationSha256": hashlib.sha256(annotation_raw).hexdigest(), "floodArchiveSha256": hashlib.sha256(flood_file.read_bytes()).hexdigest(),
              "counts": {split: dict(Counter(row["issueType"] for row in kept if row["split"] == split)) for split in ("train", "validation", "test")},
              "acquisitionGroups": {split: len({row["incidentId"] for row in kept if row["split"] == split}) for split in ("train", "validation", "test")},
              "excluded": excluded, "scope": ["living", "road", "safety"],
              "limitations": ["Trash label means visible litter, not proof of illegal dumping or a distinction between scattered litter and piles.",
                             "Unknown crops have no target annotation, not a guarantee of no other issue.",
                             "TACO batches and flood visual groups are proxies, not verified independent sites or events.",
                             "No Korean field performance or operational eligibility is established by this public pilot.",
                             "Source annotations are human-made; the K-ROAD team has not independently re-annotated every image."]}
    (output / "provenance.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    progress(json.dumps({key: value for key, value in report.items() if key != "excluded"}), flush=True)
    return report
