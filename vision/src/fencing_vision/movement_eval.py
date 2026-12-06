"""Score detected movements against labelled windows, and merge several
labellers' passes into consensus labels.

Labels are segments {fencer, kind, start, end, confidence} in absolute
seconds, plus the list of windows they cover. A detected and a labelled
movement match when they are for the same fencer, are the same class after
grouping (`GROUP`), and overlap once both are widened by `TOLERANCE`. Each
label matches at most one detection.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

TOLERANCE = 0.2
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


def group(kind: str) -> str:
    return GROUP.get(kind, kind)


def _overlap(a, b, tol=TOLERANCE) -> float:
    return min(a["end"], b["end"]) + tol - max(a["start"], b["start"])


def match(detected: list[dict], labels: list[dict], tol=TOLERANCE) -> list[tuple[int, int]]:
    """One-to-one pairs (label index, detection index), best overlaps first."""
    candidates = []
    for i, lab in enumerate(labels):
        for j, det in enumerate(detected):
            if det["fencer"] != lab["fencer"] or group(det["kind"]) != group(lab["kind"]):
                continue
            o = _overlap(lab, det, tol)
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
          tol=TOLERANCE, uncertain: list[dict] | None = None) -> dict:
    """Per-class recall, precision and F1 inside the labelled windows, and
    the macro-F1 over `classes` that have at least 3 labels. Detections
    that match no label but match an `uncertain` one (labellers disagreed)
    are left out instead of counted as false."""
    def inside(m):
        middle = (m["start"] + m["end"]) / 2
        return any(w["start"] <= middle <= w["end"] for w in windows)

    det = [m for m in detected if inside(m) and group(m["kind"]) in classes]
    lab = [m for m in labels if inside(m) and group(m["kind"]) in classes]
    pairs = match(det, lab, tol)
    if uncertain:
        matched = {j for _, j in pairs}
        rest = [d for j, d in enumerate(det) if j not in matched]
        unsure = {id(rest[j]) for _, j in match(rest, uncertain, tol)}
        det = [d for d in det if id(d) not in unsure]
        pairs = match(det, lab, tol)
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
        if n_lab[c] >= 3:
            f1s.append(f1)
    # Timing of matched pairs.
    starts = [det[j]["start"] - lab[i]["start"] for i, j in pairs]
    total_l, total_d, total_m = sum(n_lab.values()), sum(n_det.values()), len(pairs)
    return {
        "classes": per_class,
        "macroF1": round(float(np.mean(f1s)), 3) if f1s else None,
        "overall": {"labels": total_l, "detected": total_d, "matched": total_m,
                    "recall": round(total_m / max(total_l, 1), 3),
                    "precision": round(total_m / max(total_d, 1), 3)},
        "startErrorMedian": round(float(np.median(np.abs(starts))), 3) if starts else None,
    }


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
        over = sorted({group(d["kind"]) for d in det if d["fencer"] == l["fencer"] and _overlap(l, d, tol) > 0})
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


def consensus(passes: list[list[dict]], min_votes: int = 2, tol: float = 0.15) -> tuple[list[dict], list[dict]]:
    """Segments that at least `min_votes` passes agree on (same fencer, same
    grouped class, overlapping), with median times; and the rest, flagged."""
    items = [(p, k, s) for p, segs in enumerate(passes) for k, s in enumerate(segs)]
    parent = {(p, k): (p, k) for p, k, _ in items}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    by_key = defaultdict(list)
    for p, k, s in items:
        by_key[(s["fencer"], group(s["kind"]))].append((p, k, s))
    for group_items in by_key.values():
        group_items.sort(key=lambda x: x[2]["start"])
        for a in range(len(group_items)):
            for b in range(a + 1, len(group_items)):
                pa, ka, sa = group_items[a]
                pb, kb, sb = group_items[b]
                if sb["start"] > sa["end"] + tol:
                    break
                if pa != pb and _overlap(sa, sb, tol) > 0:
                    parent[find((pa, ka))] = find((pb, kb))
    clusters = defaultdict(list)
    for p, k, s in items:
        clusters[find((p, k))].append((p, s))
    agreed, flagged = [], []
    for members in clusters.values():
        votes = len({p for p, _ in members})
        segs = [s for _, s in members]
        kinds = Counter(s["kind"] for s in segs).most_common(1)[0][0]
        merged = {"fencer": segs[0]["fencer"], "kind": kinds,
                  "start": round(float(np.median([s["start"] for s in segs])), 2),
                  "end": round(float(np.median([s["end"] for s in segs])), 2),
                  "votes": votes, "window": segs[0].get("window")}
        if votes >= min_votes:
            # A pass that split one movement in two adds members but not votes.
            agreed.append(merged)
        else:
            flagged.append(merged)
    agreed.sort(key=lambda s: (s["start"], s["fencer"]))
    flagged.sort(key=lambda s: (s["start"], s["fencer"]))
    return agreed, flagged
