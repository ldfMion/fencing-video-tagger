"""Compare detected touches with the tags in the app database.

The database is opened read-only. Reference touches are tags with a side;
tags without a side are treated as reference halts. Lorenzo's timestamps sit
between about 2 s before and 3 s after the lamp, so pairing uses an
asymmetric window around the detected lamp time.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass

import numpy as np

PAIR_BEFORE_SECONDS = 2.5  # tag may be this much before the lamp
PAIR_AFTER_SECONDS = 4.0  # ...or this much after
# Second pass: a tag up to this late still pairs when it has the same side and
# no other detected or reference touch lies between the two.
LATE_PAIR_SECONDS = 8.0


@dataclass
class ReferenceTag:
    time: float
    side: str | None
    action: str | None
    strip_zone: str | None
    match_period: str | None
    match_clock: str | None
    comment: str


def load_reference(db_path: str, bout_id: str) -> tuple[dict, list[ReferenceTag]]:
    connection = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        bout = connection.execute(
            "select file_name, left_fencer, right_fencer, bout_date from bouts where id = ?", (bout_id,)
        ).fetchone()
        if bout is None:
            raise SystemExit(f"bout {bout_id} not found in {db_path}")
        rows = connection.execute(
            """
            select t.timestamp, t.side, t.action, t.strip_zone, t.match_period, t.match_clock, coalesce(c.body, '')
            from tags t left join comments c on c.tag_row_id = t.row_id
            where t.bout_id = ? and t.timestamp is not null
            order by t.timestamp
            """,
            (bout_id,),
        ).fetchall()
    finally:
        connection.close()
    meta = {"fileName": bout[0], "leftFencer": bout[1], "rightFencer": bout[2], "boutDate": bout[3]}
    return meta, [ReferenceTag(*row) for row in rows]


def _pair(detected: list[dict], reference: list[ReferenceTag]) -> list[tuple[int, int]]:
    """Greedy pairing by smallest time gap within the asymmetric window."""
    candidates = []
    for di, d in enumerate(detected):
        for ri, r in enumerate(reference):
            offset = r.time - d["time"]
            if -PAIR_BEFORE_SECONDS <= offset <= PAIR_AFTER_SECONDS:
                candidates.append((abs(offset - 0.5), di, ri))
    candidates.sort()
    used_d, used_r, pairs = set(), set(), []
    for _, di, ri in candidates:
        if di in used_d or ri in used_r:
            continue
        used_d.add(di)
        used_r.add(ri)
        pairs.append((di, ri))
    for di, d in enumerate(detected):
        if di in used_d:
            continue
        for ri, r in enumerate(reference):
            if ri in used_r or r.side != d.get("side"):
                continue
            a, b = sorted((d["time"], r.time))
            if b - a > LATE_PAIR_SECONDS:
                continue
            between = any(a < x["time"] < b for k, x in enumerate(detected) if k != di) or any(
                a < y.time < b for k, y in enumerate(reference) if k != ri
            )
            if not between:
                used_d.add(di)
                used_r.add(ri)
                pairs.append((di, ri))
                break
    return sorted(pairs, key=lambda p: detected[p[0]]["time"])


def evaluate(events: list[dict], reference: list[ReferenceTag]) -> dict:
    detected_touches = [e for e in events if e["kind"] in ("touch", "score-without-lamp")]
    reference_touches = [r for r in reference if r.side and r.action not in ("yc", "rc")]
    pairs = _pair(detected_touches, reference_touches)
    offsets = np.array([reference_touches[ri].time - detected_touches[di]["time"] for di, ri in pairs])
    side_ok = [detected_touches[di]["side"] == reference_touches[ri].side for di, ri in pairs]

    matched_d = {di for di, _ in pairs}
    matched_r = {ri for _, ri in pairs}
    clock_pairs = [
        (detected_touches[di]["matchClock"], reference_touches[ri].match_clock)
        for di, ri in pairs
        if reference_touches[ri].match_clock
    ]
    period_pairs = [
        (detected_touches[di]["matchPeriod"], reference_touches[ri].match_period)
        for di, ri in pairs
        if reference_touches[ri].match_period
    ]

    detected_halts = [e for e in events if e["kind"] == "halt-without-point"]
    reference_halts = [r for r in reference if not r.side]
    halt_pairs = _pair(detected_halts, reference_halts)

    def share(values):
        return None if not values else round(sum(values) / len(values), 3)

    return {
        "touches": {
            "reference": len(reference_touches),
            "detected": len(detected_touches),
            "matched": len(pairs),
            "recall": share([i in matched_r for i in range(len(reference_touches))]),
            "precision": share([i in matched_d for i in range(len(detected_touches))]),
            "sideAccuracy": share(side_ok),
            "tagMinusLampSeconds": None
            if len(offsets) == 0
            else {
                "median": round(float(np.median(offsets)), 2),
                "p10": round(float(np.percentile(offsets, 10)), 2),
                "p90": round(float(np.percentile(offsets, 90)), 2),
                "min": round(float(offsets.min()), 2),
                "max": round(float(offsets.max()), 2),
            },
            "clockAccuracy": share([a == b for a, b in clock_pairs]) if clock_pairs else None,
            "periodAccuracy": share([a == b for a, b in period_pairs]) if period_pairs else None,
            "missed": [
                {"time": round(r.time, 1), "side": r.side, "action": r.action}
                for i, r in enumerate(reference_touches)
                if i not in matched_r
            ],
            "extra": [
                {"time": round(d["time"], 1), "kind": d["kind"], "side": d["side"], "notes": d["notes"]}
                for i, d in enumerate(detected_touches)
                if i not in matched_d
            ],
            "sideErrors": [
                {
                    "time": round(detected_touches[di]["time"], 1),
                    "detected": detected_touches[di]["side"],
                    "reference": reference_touches[ri].side,
                }
                for (di, ri), ok in zip(pairs, side_ok)
                if not ok
            ],
        },
        "halts": {
            "reference": len(reference_halts),
            "detected": len(detected_halts),
            "matched": len(halt_pairs),
            "referenceTimes": [round(r.time, 1) for r in reference_halts],
            "matchedReference": [round(reference_halts[ri].time, 1) for _, ri in halt_pairs],
        },
    }


def track_stats(track: dict, events: list[dict]) -> dict:
    """Tracking quality without ground truth: coverage, left/right order,
    foot confidence and jitter, overall and in the 5 s before each touch."""
    from .pose import FOOT_POINTS
    from .tracking import foot_point

    fps = float(track["fps"])
    source_fps = fps * (int(track["frames"][1] - track["frames"][0]) if len(track["frames"]) > 1 else 1)
    times = track["frames"] / source_fps
    main = track["main_shot"].astype(bool)
    present = track["present"].astype(bool)
    both = present.all(axis=1)
    scores = track["keypoint_scores"]
    points = track["keypoints_smoothed"]

    feet = np.full((len(times), 2, 2), np.nan)
    for t in np.flatnonzero(both):
        for side in (0, 1):
            foot = foot_point(points[t, side], scores[t, side])
            if foot is not None:
                feet[t, side] = foot
    heights = track["boxes"][..., 3] - track["boxes"][..., 1]

    def summary(mask: np.ndarray) -> dict:
        m = mask & main
        mb = m & both
        order_ok = feet[mb, 0, 0] < feet[mb, 1, 0]
        valid = ~np.isnan(feet[mb, 0, 0]) & ~np.isnan(feet[mb, 1, 0])
        foot_conf = scores[mb][:, :, FOOT_POINTS].mean() if mb.any() else None
        # Jitter: frame-to-frame foot motion / body height, median over frames.
        steps = []
        idx = np.flatnonzero(mb)
        for a, b in zip(idx[:-1], idx[1:]):
            if b == a + 1 and track["shot"][a] == track["shot"][b]:
                for side in (0, 1):
                    d = np.linalg.norm(feet[b, side] - feet[a, side]) / max(heights[a, side], 1)
                    if not np.isnan(d):
                        steps.append(d)
        return {
            "frames": int(mask.sum()),
            "mainCameraShare": round(float(m.sum() / max(mask.sum(), 1)), 3),
            "bothFencersOnMain": round(float(mb.sum() / max(m.sum(), 1)), 3),
            "leftIsLeftOfRight": round(float(order_ok[valid].mean()), 3) if valid.any() else None,
            "footKeypointConfidence": None if foot_conf is None else round(float(foot_conf), 3),
            "footStepMedianBodyHeights": round(float(np.median(steps)), 4) if steps else None,
        }

    before_touch = np.zeros(len(times), bool)
    for event in events:
        if event["kind"] == "touch":
            before_touch |= (times >= event["time"] - 5) & (times < event["time"])

    # Order flips inside one main-camera shot are candidate identity swaps.
    flips = []
    order = np.where(both & main, np.sign(feet[:, 1, 0] - feet[:, 0, 0]), np.nan)
    for t in range(1, len(times)):
        if track["shot"][t] == track["shot"][t - 1] and order[t] * order[t - 1] < 0:
            flips.append(round(float(times[t]), 2))
    return {
        "processingFps": fps,
        "shots": int(track["shot"].max() + 1),
        "all": summary(np.ones(len(times), bool)),
        "fiveSecondsBeforeTouches": summary(before_touch),
        "orderFlipTimes": flips,
    }
