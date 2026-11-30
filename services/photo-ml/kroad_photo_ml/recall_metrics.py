"""Recall trade-offs are selected on validation data, under explicit FP limits."""

import math
import numpy as np


def binary_metrics(labels, values, threshold):
    labels, predicted = np.asarray(labels, dtype=bool), np.asarray(values) >= threshold
    tp, fp = int((labels & predicted).sum()), int((~labels & predicted).sum())
    fn, tn = int((labels & ~predicted).sum()), int((~labels & ~predicted).sum())
    recall, precision = tp / max(1, tp + fn), tp / max(1, tp + fp)
    return {"samples": len(labels), "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "recall": recall, "precision": precision, "falsePositiveRate": fp / max(1, fp + tn),
            "f2": 5 * precision * recall / max(1e-12, 4 * precision + recall),
            "accuracy": (tp + tn) / max(1, len(labels)), "positiveRate": float(predicted.mean())}


def choose_operating_point(labels, scores):
    choices = []
    for threshold in sorted(set([0.05, 0.5, 0.95] + np.clip(np.asarray(scores), 1e-7, 1 - 1e-7).tolist())):
        metric = binary_metrics(labels, scores, threshold)
        feasible = metric["precision"] >= 0.85 and metric["falsePositiveRate"] <= 0.1
        rank = (int(feasible), metric["recall"] if feasible else metric["f2"], metric["precision"], threshold)
        choices.append((rank, float(threshold), metric, feasible))
    _, threshold, metric, feasible = max(choices, key=lambda item: item[0])
    return {"threshold": threshold, "metrics": metric, "constraintsMet": feasible,
            "minimumPrecision": 0.85, "maximumFalsePositiveRate": 0.1, "targetRecall": 0.9}


def wilson(successes, count):
    if not count:
        return [None, None]
    z, p = 1.959963984540054, successes / count
    denominator = 1 + z * z / count
    middle = (p + z * z / (2 * count)) / denominator
    spread = z * math.sqrt(p * (1 - p) / count + z * z / (4 * count * count)) / denominator
    return [middle - spread, middle + spread]


def cluster_intervals(labels, values, groups, threshold, repeats=1000):
    labels, values, groups = np.asarray(labels), np.asarray(values), np.asarray(groups)
    indexes = [np.flatnonzero(groups == group) for group in sorted(set(groups))]
    rng, samples = np.random.default_rng(381), []
    for _ in range(repeats):
        selected = np.concatenate([indexes[index] for index in rng.integers(0, len(indexes), len(indexes))])
        metric = binary_metrics(labels[selected], values[selected], threshold)
        if metric["tp"] + metric["fn"] and metric["tn"] + metric["fp"]:
            samples.append([metric["recall"], metric["precision"], metric["falsePositiveRate"]])
    bounds = np.quantile(samples, [0.025, 0.975], axis=0)
    return {"groups": len(indexes), "repeats": repeats, "recall": bounds[:, 0].tolist(),
            "precision": bounds[:, 1].tolist(), "falsePositiveRate": bounds[:, 2].tolist()}


def balanced_mining_weights(labels, hard_indexes=()):
    labels = np.asarray(labels)
    weights = np.ones(len(labels), dtype=float)
    for index in hard_indexes:
        if labels[index] != 0:
            raise ValueError("Hard negatives must be negative training patches")
        weights[index] = 3.0
    for label in (0, 1):
        mask = labels == label
        if not mask.any():
            raise ValueError("Both patch classes are required")
        weights[mask] /= weights[mask].sum()
    return weights
