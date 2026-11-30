"""Explicit verified labels and incident-separated splits; never import live reports."""

import base64
import hashlib
import io
import json
import warnings
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps

from .taxonomy import ISSUES

MAX_BYTES = 3 * 1024 * 1024
MAX_PIXELS = 20_000_000
MIMES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


def decode_image(raw, expected_mime=None):
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("Image must be between 1 byte and 3 MiB")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            opened = Image.open(io.BytesIO(raw))
        except (Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
            raise ValueError("Image exceeds the supported pixel limit") from error
        with opened as source:
            if source.format not in MIMES or (expected_mime and MIMES[source.format] != expected_mime):
                raise ValueError("Image content must match JPEG, PNG or WebP MIME")
            if source.width * source.height > MAX_PIXELS or min(source.size) < 32:
                raise ValueError("Image must have sides >=32 pixels and at most 20 million pixels")
            if getattr(source, "n_frames", 1) != 1:
                raise ValueError("Animated images are not supported")
            source.load()
            return ImageOps.exif_transpose(source).convert("RGB")


def decode_data_url(value):
    if not isinstance(value, str) or len(value) > 4_200_000:
        raise ValueError("Invalid image data URL")
    header, separator, encoded = value.partition(",")
    if not separator or header not in {f"data:{mime};base64" for mime in MIMES.values()}:
        raise ValueError("Only JPEG, PNG and WebP base64 data URLs are supported")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError) as exc:
        raise ValueError("Invalid base64 image") from exc
    return decode_image(raw, header[5:-7])


def difference_hash(image):
    pixels = list(image.convert("L").resize((9, 8)).get_flattened_data())
    result = 0
    for row in range(8):
        for col in range(8):
            result = (result << 1) | int(pixels[row * 9 + col] > pixels[row * 9 + col + 1])
    return result


@dataclass(frozen=True)
class Sample:
    id: str
    file: Path
    issue_type: str
    incident_id: str
    split: str
    sha256: str
    visual_hash: int


def read_manifest(filename, image_root=None, check_near_duplicates=True):
    filename = Path(filename).resolve()
    root = Path(image_root).resolve() if image_root else filename.parent
    rows, ids, incidents, hashes = [], set(), {}, {}
    for line_number, line in enumerate(filename.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSON at line {line_number}") from exc
        if not isinstance(row, dict):
            raise ValueError(f"Line {line_number}: expected an object")
        required = ("id", "file", "issueType", "incidentId", "split", "source")
        if any(not isinstance(row.get(key), str) or not row[key].strip() for key in required):
            raise ValueError(f"Line {line_number}: missing nonempty {required}")
        if row.get("humanVerified") is not True or row.get("trainingAllowed") is not True:
            raise ValueError(f"Line {line_number}: human verification and training permission are required")
        if row["issueType"] not in ISSUES or row["split"] not in {"train", "validation", "test"}:
            raise ValueError(f"Line {line_number}: invalid issueType or split")
        if row["id"] in ids:
            raise ValueError(f"Duplicate sample id: {row['id']}")
        ids.add(row["id"])
        file = (root / row["file"]).resolve()
        if Path(row["file"]).is_absolute() or not file.is_relative_to(root):
            raise ValueError(f"Line {line_number}: image path escapes image root")
        raw = file.read_bytes()
        image = decode_image(raw)
        sha = hashlib.sha256(raw).hexdigest()
        if sha in hashes:
            raise ValueError(f"Duplicate photo bytes: {row['id']} and {hashes[sha]}")
        hashes[sha] = row["id"]
        old_split = incidents.setdefault(row["incidentId"], row["split"])
        if old_split != row["split"]:
            raise ValueError(f"Incident leaks across splits: {row['incidentId']}")
        rows.append(Sample(row["id"], file, row["issueType"], row["incidentId"], row["split"], sha, difference_hash(image)))
    if not rows:
        raise ValueError("Manifest is empty")
    if check_near_duplicates:
        # dHash is an extra alarm, not a substitute for a human incident/location review.
        for index, row in enumerate(rows):
            for other in rows[:index]:
                if row.split != other.split and (row.visual_hash ^ other.visual_hash).bit_count() <= 3:
                    raise ValueError(f"Possible near duplicate across splits: {row.id}, {other.id}; review the photos")
    return rows


def check_training_splits(rows):
    splits = {name: [row for row in rows if row.split == name] for name in ("train", "validation", "test")}
    if not all(splits.values()):
        raise ValueError("Separate train, validation and test photos are required")
    classes = sorted({row.issue_type for row in splits["train"]})
    if len(classes) < 2:
        raise ValueError("Training requires at least two classes")
    for split, samples in splits.items():
        if {row.issue_type for row in samples} != set(classes):
            raise ValueError(f"Every training class must also appear in {split}; unsupported classes cannot be evaluated")
        for label in classes:
            groups = {row.incident_id for row in samples if row.issue_type == label}
            if len(groups) < (2 if split == "train" else 1):
                raise ValueError(f"Not enough separate incidents for {label} in {split}")
    return splits, classes


def prepare_manifest(image_root, output):
    root, output = Path(image_root).resolve(), Path(output).resolve()
    files = sorted(file for file in root.rglob("*") if file.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"})
    if not files:
        raise ValueError("No supported images found")
    if output.exists():
        raise ValueError("Refusing to overwrite an existing label manifest")
    output.parent.mkdir(parents=True, exist_ok=True)
    rows = [{"id": f"photo-{i:06d}", "file": file.relative_to(root).as_posix(), "issueType": "TODO", "targets": {}, "incidentId": "TODO", "split": "TODO", "humanVerified": False, "trainingAllowed": False, "source": "TODO: ownership/license and consent basis"} for i, file in enumerate(files, 1)]
    output.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    return len(rows)
