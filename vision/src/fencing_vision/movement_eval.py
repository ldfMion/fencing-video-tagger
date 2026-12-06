"""Score detected movements against labelled windows, and merge several
labellers' passes into consensus labels.

Labels are segments {fencer, kind, start, end, confidence} in absolute
seconds, plus the list of windows they cover. A detected and a labelled
movement match when they are for the same fencer, are the same class after
grouping (`GROUP`), and line up in time: they overlap by at least `MIN_IOU`
of their union, or both their starts and their ends are within `TOLERANCE`.
Matching is one to one, so one long detection over three labelled steps
matches one of them.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import numpy as np

TOLERANCE = 0.2  # s
MIN_IOU = 0.3
# Classes as scored: half steps count with full steps (the detector has no
# half steps yet), and both recoveries are one class.
GROUP = {
    "advance": "advance", "half advance": "advance",
    "retreat": "retreat", "half retreat": "retreat",
    "lunge": "lunge", "fleche": "fleche", "balestra": "balestra",
    "recovery forward": "recovery", "recovery backward": "recovery", "recovery": "recovery",
    "arm extension": "arm extension",
}
FOOTWORK = ("advance", "retreat", "lunge", "recovery", "fleche")
# Macro-F1 averages these, the same set on every bout. Flèches are too rare
# (1 to 4 per bout) to average in; they are reported per class.
MACRO = ("advance", "retreat", "lunge", "recovery")


def group(kind: str) -> str:
    return GROUP.get(kind, kind)


def _overlap(a, b, tol=0.0) -> float:
    return min(a["end"], b["end"]) + tol - max(a["start"], b["start"])


def iou(a, b) -> float:
    inter = max(0.0, _overlap(a, b))
    union = max(a["end"], b["end"]) - min(a["start"], b["start"])
    return inter / union if union > 0 else 0.0


def agrees(a, b, tol=TOLERANCE, min_iou=MIN_IOU) -> float:
    """How well two segments line up (0 when they don't): their IoU, or a
    small positive value for short segments whose ends are within tol."""
    overlap = iou(a, b)
    if overlap >= min_iou:
        return overlap
    if abs(a["start"] - b["start"]) <= tol and abs(a["end"] - b["end"]) <= tol:
        return max(overlap, 1e-3)
    return 0.0


def match(detected: list[dict], labels: list[dict], tol=TOLERANCE, min_iou=MIN_IOU) -> list[tuple[int, int]]:
    """One-to-one pairs (label index, detection index), best agreement first."""
    candidates = []
    for i, lab in enumerate(labels):
        for j, det in enumerate(detected):
            if det["fencer"] != lab["fencer"] or group(det["kind"]) != group(lab["kind"]):
                continue
            if det["start"] > lab["end"] + tol or lab["start"] > det["end"] + tol:
                continue
            o = agrees(lab, det, tol, min_iou)
            if o > 0:
                candidates.append((-o, i, j))
    candidates.sort()
    used_l, used_d, pairs = set(), set(), []
    for _, i, j in candidates:
        if i in used_l or j in used_d:
            continue
        used_l.add(i)
        used_d.add(j)
        pairs.append((i, j))
    return pairs


def score(detected: list[dict], labels: list[dict], windows: list[dict], classes=FOOTWORK,
          tol=TOLERANCE, uncertain: list[dict] | None = None, macro=MACRO, min_iou=MIN_IOU) -> dict:
    """Per-class recall, precision and F1 inside the labelled windows, and
    the macro-F1 over `macro`. With `uncertain` (labels only one labeller
    wrote), detections that match only those are left out instead of
    counted as false; that flatters precision, so it is off by default."""
    def inside(m):
        middle = (m["start"] + m["end"]) / 2
        return any(w["start"] <= middle <= w["end"] for w in windows)

    det = [m for m in detected if inside(m) and group(m["kind"]) in classes]
    lab = [m for m in labels if inside(m) and group(m["kind"]) in classes]
    pairs = match(det, lab, tol, min_iou)
    if uncertain:
        matched = {j for _, j in pairs}
        rest = [d for j, d in enumerate(det) if j not in matched]
        unsure = {id(rest[j]) for _, j in match(rest, uncertain, tol, min_iou)}
        det = [d for d in det if id(d) not in unsure]
        pairs = match(det, lab, tol, min_iou)
    n_lab = Counter(group(m["kind"]) for m in lab)
    n_det = Counter(group(m["kind"]) for m in det)
    n_hit = Counter(group(lab[i]["kind"]) for i, _ in pairs)
    per_class = {}
    f1s = []
    for c in classes:
        r = n_hit[c] / n_lab[c] if n_lab[c] else None
        p = n_hit[c] / n_det[c] if n_det[c] else None
        f1 = 2 * r * p / (r + p) if r and p else 0.0 if n_lab[c] else None
        per_class[c] = {"labels": n_lab[c], "detected": n_det[c], "matched": n_hit[c],
                        "recall": None if r is None else round(r, 3),
                        "precision": None if p is None else round(p, 3),
                        "f1": None if f1 is None else round(f1, 3)}
        if c in macro and n_lab[c]:
            f1s.append(f1)
    # Timing of matched pairs.
    starts = [det[j]["start"] - lab[i]["start"] for i, j in pairs]
    total_l, total_d, total_m = sum(n_lab.values()), sum(n_det.values()), len(pairs)
    ends = [det[j]["end"] - lab[i]["end"] for i, j in pairs]
    return {
        "classes": per_class,
        "macroF1": round(float(np.mean(f1s)), 3) if f1s else None,
        "overall": {"labels": total_l, "detected": total_d, "matched": total_m,
                    "recall": round(total_m / max(total_l, 1), 3),
                    "precision": round(total_m / max(total_d, 1), 3)},
        "startErrorMedian": round(float(np.median(np.abs(starts))), 3) if starts else None,
        "startBiasMedian": round(float(np.median(starts)), 3) if starts else None,
        "endErrorMedian": round(float(np.median(np.abs(ends))), 3) if ends else None,
    }


def bootstrap(detected: list[dict], labels: list[dict], windows: list[dict], runs: int = 1000,
              seed: int = 0, **kwargs) -> tuple[float, float]:
    """95% interval of the macro-F1 when the labelled windows are resampled."""
    def within(items, w):
        return [m for m in items if w["start"] <= (m["start"] + m["end"]) / 2 <= w["end"]]

    per_window = [(w, within(detected, w), within(labels, w)) for w in windows]
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(runs):
        pick = [per_window[k] for k in rng.integers(len(per_window), size=len(per_window))]
        # Shift each copy in time so repeated windows stay distinct.
        det, lab, wins = [], [], []
        for n, (w, d, l) in enumerate(pick):
            shift = 10000.0 * (n + 1)
            wins.append({"start": w["start"] + shift, "end": w["end"] + shift})
            det += [dict(m, start=m["start"] + shift, end=m["end"] + shift) for m in d]
            lab += [dict(m, start=m["start"] + shift, end=m["end"] + shift) for m in l]
        f = score(det, lab, wins, **kwargs)["macroF1"]
        if f is not None:
            values.append(f)
    return round(float(np.percentile(values, 2.5)), 3), round(float(np.percentile(values, 97.5)), 3)


def confusion(detected: list[dict], labels: list[dict], classes=FOOTWORK, tol=TOLERANCE) -> Counter:
    """For each missed label: what the detector had overlapping it."""
    det = [m for m in detected if group(m["kind"]) in classes]
    lab = [m for m in labels if group(m["kind"]) in classes]
    pairs = match(det, lab, tol)
    hit = {i for i, _ in pairs}
    out = Counter()
    for i, l in enumerate(lab):
        if i in hit:
            continue
        over = sorted({group(d["kind"]) for d in det if d["fencer"] == l["fencer"] and _overlap(l, d) > 0})
        out[(group(l["kind"]), ", ".join(over) or "nothing")] += 1
    return out


# Agent label files ---------------------------------------------------------

def load_agent_pass(paths: list[Path], windows: list[dict]) -> list[dict]:
    """Agent outputs (times relative to each window's start) -> absolute segments."""
    by_id = {i: w for i, w in enumerate(windows)}
    out = []
    for path in paths:
        data = json.loads(Path(path).read_text())
        for entry in data["windows"]:
            w = by_id[int(entry["window"])]
            for fencer in ("L", "R"):
                for seg in entry.get(fencer, []):
                    kind = seg["label"].replace("flèche", "fleche")
                    start, end = float(seg["start"]), float(seg["end"])
                    if end < start:
                        start, end = end, start
                    out.append({"fencer": fencer, "kind": kind, "start": round(w["start"] + start, 2),
                                "end": round(w["start"] + max(end, start + 0.05), 2),
                                "confidence": seg.get("confidence", "medium"), "window": int(entry["window"])})
    return out


def consensus(passes: list[list[dict]], min_votes: int = 2, tol: float = TOLERANCE,
              min_iou: float = MIN_IOU) -> tuple[list[dict], list[dict]]:
    """Segments that at least `min_votes` passes agree on, with median times;
    and the rest, flagged. Each pass contributes at most one segment to an
    agreed one: segments are paired one to one (same fencer, same grouped
    class, lined up in time as in `match`), so a run of steps stays a run
    of steps instead of chaining into one long segment."""
    clusters: list[list[dict]] = []
    for segs in passes:
        current = [{"fencer": c[0]["fencer"], "kind": c[0]["kind"],
                    "start": float(np.median([m["start"] for m in c])),
                    "end": float(np.median([m["end"] for m in c]))} for c in clusters]
        pairs = match(segs, current, tol, min_iou)
        for i, j in pairs:
            clusters[i].append(segs[j])
        paired = {j for _, j in pairs}
        clusters += [[s] for j, s in enumerate(segs) if j not in paired]
    agreed, flagged = [], []
    for segs in clusters:
        kinds = Counter(s["kind"] for s in segs).most_common(1)[0][0]
        merged = {"fencer": segs[0]["fencer"], "kind": kinds,
                  "start": round(float(np.median([s["start"] for s in segs])), 2),
                  "end": round(float(np.median([s["end"] for s in segs])), 2),
                  "votes": len(segs), "window": segs[0].get("window")}
        (agreed if len(segs) >= min_votes else flagged).append(merged)
    agreed.sort(key=lambda s: (s["start"], s["fencer"]))
    flagged.sort(key=lambda s: (s["start"], s["fencer"]))
    return agreed, flagged
