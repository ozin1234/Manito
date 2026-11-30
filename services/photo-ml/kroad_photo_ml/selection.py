"""Freeze a validation-only specialist choice before any country test scoring."""

import json
from pathlib import Path

from .model import model_id
from .recall_train import EVALUATION_CRITERIA


def select_candidate(output, folders):
    output = Path(output).resolve()
    if output.exists():
        raise ValueError("Use a new immutable selection record")
    choices, manifests = [], set()
    for folder in folders:
        folder = Path(folder).resolve()
        file = folder / "model.json"
        if file.stat().st_size > 2_000_000:
            raise ValueError("Candidate metadata is too large")
        meta = json.loads(file.read_text(encoding="utf-8"))
        if (meta.get("headType") not in {"center_heatmap", "pooled_pothole", "ssdlite_pothole"} or meta.get("modelId") != model_id(meta) or
            meta.get("externalEvaluationPending") is not True or meta.get("evaluationCriteria") != EVALUATION_CRITERIA):
            raise ValueError("Only sealed development candidates with untouched external tests may be compared")
        manifests.add(meta["manifestSha256"])
        point = meta["validation"]["operatingPoint"]
        metric = point["metrics"]
        rank = [int(point["constraintsMet"]), metric["recall"] if point["constraintsMet"] else metric["f2"], metric["precision"]]
        choices.append({"directoryName": folder.name, "modelId": meta["modelId"], "weightsSha256": meta["weightsSha256"],
                        "headType": meta["headType"], "validation": point, "rank": rank})
    if len(manifests) != 1 or not choices:
        raise ValueError("Candidates must use the exact same frozen development and test manifest")
    selected = max(choices, key=lambda candidate: (candidate["rank"], candidate["modelId"]))
    result = {"selectionUses": "same-development-cohort validation precision/FPR-constrained recall only", "externalTestUsedForSelection": False,
              "manifestSha256": next(iter(manifests)), "selectedDirectoryName": selected["directoryName"], "selectedCandidateId": selected["modelId"],
              "selectedWeightsSha256": selected["weightsSha256"], "candidates": choices}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result
