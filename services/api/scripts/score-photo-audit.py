"""Score the blind, paired field audit. Python 3.10+, standard library only."""
import argparse
import json
import math
from collections import Counter
from pathlib import Path


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def read_attempts(path, manifest):
    expected = {case["id"]: case for case in manifest}
    predictions = {}
    errors = Counter()
    attempts = 0
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        row = json.loads(line)
        key = row["id"]
        if key not in expected or row["sha256"] != expected[key]["sha256"]:
            raise ValueError(f"Unexpected image or changed bytes: {key}")
        attempts += 1
        if row.get("error"):
            errors[row["error"]] += 1
            predictions.setdefault(key, row)
        elif key in predictions and not predictions[key].get("error"):
            raise ValueError(f"More than one successful prediction for {key}")
        else:
            predictions[key] = row
    if set(expected) != set(predictions):
        raise ValueError(f"Missing {len(expected.keys() - predictions.keys())} predictions")
    return predictions, {"totalAttempts": attempts, "errorsIncludingRecovered": dict(errors)}


def action(row):
    if row.get("error"):
        return "error"
    if row["phase"] == "submitted":
        return "submit"
    if row["phase"] == "needs_clarification":
        return "ask"
    if row["intent"] == "no_issue":
        return "none"
    if row["phase"] == "conversation" and "119" in row["reply"]:
        return "urgent"
    return "other"


def metrics(rows, types):
    # Per-class accuracy uses all successfully classified photos, as a binary one-vs-rest task.
    # Recall, exact-match and workflow measures count any terminal technical failure as unsuccessful.
    successful = [row for row in rows if row["action"] != "error"]
    result = {}
    for name in types:
        positive = [row for row in rows if row["expectedType"] == name]
        predicted = [row for row in successful if row["type"] == name]
        true_positive = sum(row["type"] == name for row in positive)
        true_negative = sum(row["expectedType"] != name and row["type"] != name for row in successful)
        unneeded = [row for row in positive if row["expectedAction"] != "ask"]
        result[name] = {
            "support": len(positive), "predicted": len(predicted), "tp": true_positive,
            "fp": len(predicted) - true_positive, "fn": len(positive) - true_positive, "tn": true_negative,
            "accuracyNumerator": true_positive + true_negative, "accuracyDenominator": len(successful),
            "unnecessaryQuestions": sum(row["action"] == "ask" for row in unneeded),
            "unnecessaryQuestionOpportunities": len(unneeded),
        }
    positive = [row for row in rows if row["expectedType"] != "none"]
    clear = [row for row in rows if row["expectedAction"] != "ask"]
    ambiguous = [row for row in rows if row["expectedAction"] == "ask"]
    return {
        "n": len(rows), "successful": len(successful), "correctType": sum(row["type"] == row["expectedType"] for row in rows),
        "positiveN": len(positive), "positiveCorrect": sum(row["type"] == row["expectedType"] for row in positive),
        "positiveDismissed": sum(row["action"] == "none" for row in positive),
        "unnecessaryQuestions": sum(row["action"] == "ask" for row in clear), "unnecessaryQuestionOpportunities": len(clear),
        "necessaryQuestionsAsked": sum(row["action"] == "ask" for row in ambiguous), "necessaryQuestionsExpected": len(ambiguous),
        "wrongAction": sum(row["action"] != row["expectedAction"] for row in rows),
        "exactTypeAndAction": sum(row["type"] == row["expectedType"] and row["action"] == row["expectedAction"] for row in rows),
        "normalN": sum(row["expectedType"] == "none" for row in rows),
        "normalSubmitted": sum(row["expectedType"] == "none" and row["action"] == "submit" for row in rows),
        "byType": result,
    }


def score(manifest, path):
    observed, transport = read_attempts(path, manifest)
    rows = []
    for case in manifest:
        row = observed[case["id"]]
        rows.append({"id": case["id"], "expectedType": case["expectedType"], "expectedAction": case["expectedAction"],
                     "type": row.get("type"), "action": action(row), "question": row.get("question"),
                     "options": row.get("options", []), "error": row.get("error")})
    return {**transport, **metrics(rows, sorted({case["expectedType"] for case in manifest})), "cases": rows}


def paired(before, after):
    pairs = list(zip(before["cases"], after["cases"], strict=True))
    improved = worsened = 0
    for a,b in pairs:
        assert a["id"] == b["id"]
        old = a["type"] == a["expectedType"]
        new = b["type"] == b["expectedType"]
        improved += int(new and not old)
        worsened += int(old and not new)
    discordant = improved + worsened
    p = min(1, 2 * sum(math.comb(discordant,k) for k in range(min(improved,worsened)+1)) / 2**discordant)
    return {"improvedTypes": improved, "worsenedTypes": worsened, "twoSidedExactMcNemarP": p}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "before", "after", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    truth = read_json(args.manifest)
    if len({c["id"] for c in truth}) != len(truth) or len({c["sha256"] for c in truth}) != len(truth):
        parser.error("Duplicate case or image in ground truth")
    old, new = (score(truth, f) for f in (args.before,args.after))
    args.output.write_text(json.dumps({"before":old, "after":new, "paired":paired(old,new)}, ensure_ascii=False, indent=2), encoding="utf8")
