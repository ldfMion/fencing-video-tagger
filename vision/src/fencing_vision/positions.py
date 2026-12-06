"""Fencer positions in metres along the piste, and checks on them.

X is metres from the centre line, negative towards the left of the screen.
For each fencer the front foot is the foot nearer the opponent (largest X
for the left fencer, smallest for the right one); the back foot the other.
"""

from __future__ import annotations

import numpy as np

from .piste import MAX_VISIBLE_X, axis_at
from .pose import KEYPOINTS

FOOT_SETS = {
    "left_foot": [KEYPOINTS.index(n) for n in ("left_ankle", "left_heel", "left_big_toe", "left_small_toe")],
    "right_foot": [KEYPOINTS.index(n) for n in ("right_ankle", "right_heel", "right_big_toe", "right_small_toe")],
}
MIN_KEYPOINT_SCORE = 0.3


def foot_points(keypoints: np.ndarray, scores: np.ndarray) -> list[np.ndarray]:
    """One ground point per visible foot (see `foot_points_by_side`)."""
    return list(foot_points_by_side(keypoints, scores).values())


def foot_points_by_side(keypoints: np.ndarray, scores: np.ndarray) -> dict[int, np.ndarray]:
    """{0: left foot, 1: right foot} ground points, for the feet that are
    visible: the mean of the foot's confident points, pulled down to the
    lowest of them (the sole is on the piste)."""
    feet = {}
    for foot, indices in enumerate(FOOT_SETS.values()):
        good = [k for k in indices if scores[k] > MIN_KEYPOINT_SCORE]
        if not good:
            continue
        points = keypoints[good]
        feet[foot] = np.array([points[:, 0].mean(), points[:, 1].max()])
    return feet


def restarts(clock_readings: list[dict], min_frozen_seconds: float = 3.0) -> list[float]:
    """Times the clock started running again after a stop ("allez").

    Readings are taken when the clock display changes. After a stop, the
    first change comes within a second of the restart, so the restart lies
    in the second before that reading.
    """
    times = []
    valued = []
    for reading in clock_readings:
        if reading.get("value") is None:
            continue
        # The same value is often re-read while the clock is stopped; keep the
        # first time each value appeared.
        if valued and valued[-1]["value"] == reading["value"]:
            continue
        valued.append(reading)
    for previous, current in zip(valued, valued[1:]):
        frozen = current["time"] - previous["time"]
        step = previous["value"] - current["value"]
        if frozen >= min_frozen_seconds and 0 < step <= 1.5:
            times.append(float(current["time"]))
    return times


def centre_restarts(restart_times: list[float], events: list[dict]) -> list[float]:
    """Restarts from the on-guard lines: the bout start and the first restart
    after each point. After a halt without a point the fencers resume where
    they stood, so those restarts say nothing about the lines."""
    touch_times = [e["time"] for e in events if e["kind"] == "touch"]
    lamp_times = [e["time"] for e in events if e.get("lamps")]
    # A clock change right at a lamp is the last tick before the stop, not a
    # restart (the previous tick was simply not read).
    restart_times = [r for r in restart_times if not any(0 <= r - lamp <= 1.5 for lamp in lamp_times)]
    chosen = []
    for restart in restart_times:
        previous_restarts = [r for r in restart_times if r < restart]
        last = previous_restarts[-1] if previous_restarts else -1.0
        if not previous_restarts or any(last < t < restart for t in touch_times):
            chosen.append(restart)
    return chosen


def on_guard_check(positions: dict, fps: float, restart_times: list[float], window=(-2.5, -1.2)) -> dict:
    """Front-foot X in the still moment before each centre restart.

    At "en garde" each fencer's front foot is just behind their on-guard
    line, 2 m from the centre, so the left front foot should sit near -2 and
    the right near +2 (a little further out: the line is the limit, and the
    foot point is the middle of the foot).
    """
    times = positions["frames"] / fps
    rows = []
    for restart in restart_times:
        in_window = (times >= restart + window[0]) & (times <= restart + window[1])
        if in_window.sum() < 5:
            continue
        left = positions["front"][in_window, 0]
        right = positions["front"][in_window, 1]
        rows.append(
            {
                "restart": round(restart, 2),
                "left_front": None if np.isnan(left).all() else round(float(np.nanmedian(left)), 2),
                "right_front": None if np.isnan(right).all() else round(float(np.nanmedian(right)), 2),
            }
        )
    lefts = np.array([r["left_front"] for r in rows if r["left_front"] is not None], float)
    rights = np.array([r["right_front"] for r in rows if r["right_front"] is not None], float)
    both = [(r["left_front"], r["right_front"]) for r in rows if r["left_front"] is not None and r["right_front"] is not None]
    gaps = np.array([b - a for a, b in both], float)

    def summary(values: np.ndarray, target: float) -> dict | None:
        if len(values) == 0:
            return None
        error = values - target
        return {
            "n": int(len(values)),
            "median": round(float(np.median(values)), 2),
            "medianAbsError": round(float(np.median(np.abs(error))), 2),
            "within30cm": round(float(np.mean(np.abs(error) <= 0.3)), 3),
            "within60cm": round(float(np.mean(np.abs(error) <= 0.6)), 3),
        }

    return {
        "restarts": len(restart_times),
        "measured": len(rows),
        "leftFrontVsMinus2": summary(lefts, -2.0),
        "rightFrontVsPlus2": summary(rights, 2.0),
        "gapVs4m": summary(gaps, 4.0),
        "rows": rows,
    }


ANCHOR_MIN_SCORE = 5.0


def anchor_rows(registration: dict) -> np.ndarray:
    """Registered frames trusted on their own. The chosen reading must be the
    frame's best one, and either match the centre line and at least three
    marks, or (near the ends, where the centre is out of view) match a rear
    zone boundary with a strong overall score."""
    best = registration["ok"] & (registration.get("choice", np.zeros(len(registration["ok"]), int)) == 0)
    centre = registration["has_centre"] & (registration["mark_count"] >= 3)
    end = registration.get("has_boundary", np.zeros(len(best), bool)) & (registration["mark_count"] >= 2) & (
        registration["score"] >= ANCHOR_MIN_SCORE
    )
    return np.flatnonzero(best & (centre | end))


ANCHOR_CHECK_SECONDS = 3.0  # compare each anchor with others this close in time
ANCHOR_AGREE = 0.4  # m
ANCHOR_DISAGREE = 0.75  # m


def consistent_anchors(track: dict, registration: dict, motion: dict, anchors: dict) -> dict:
    """Drop anchors whose reading disagrees with most of their neighbours.

    Each pair of anchors close in time is compared on the fencers' feet: a
    foot read through one anchor's piste map, and the same foot carried by
    the camera motion into the other anchor's frame and read there. A
    wrong registration (a mark matched to the wrong line) disagrees with
    its neighbours by a metre or more, while they agree with each other."""
    frames = track["frames"]
    fps = float(registration["fps"])
    to_previous = motion["to_previous"]
    order = sorted(anchors)
    if len(order) < 3:
        return anchors
    max_gap = ANCHOR_CHECK_SECONDS * fps
    axes = {i: axis_at(registration, int(anchors[i])) for i in order}
    probes = {}
    for i in order:
        pts = []
        for side in (0, 1):
            if track["present"][i, side]:
                pts += list(foot_points_by_side(track["keypoints_smoothed"][i, side], track["keypoint_scores"][i, side]).values())
        probes[i] = np.array(pts, float).reshape(-1, 2)
    agree = {i: 0 for i in order}
    disagree = {i: 0 for i in order}
    for a_pos, a in enumerate(order):
        if axes[a] is None or len(probes[a]) == 0:
            continue
        h = np.eye(3)
        k = a
        for b in order[a_pos + 1:]:
            if frames[b] - frames[a] > max_gap:
                break
            ok = True
            while k < b:
                step = to_previous[k + 1]
                if np.isnan(step).any():
                    ok = False
                    break
                h = np.linalg.inv(step) @ h
                k += 1
            if not ok:
                break
            if axes[b] is None:
                continue
            (axis_a, scale_a), (axis_b, scale_b) = axes[a], axes[b]
            diffs = []
            for p in probes[a]:
                q = h @ np.array([p[0], p[1], 1.0])
                xa = axis_a.x_of(p * scale_a)
                xb = axis_b.x_of(q[:2] / q[2] * scale_b)
                if xa is not None and xb is not None and np.isfinite(xa) and np.isfinite(xb):
                    diffs.append(abs(xa - xb))
            if not diffs:
                continue
            d = float(np.median(diffs))
            for x in (a, b):
                if d <= ANCHOR_AGREE:
                    agree[x] += 1
                elif d > ANCHOR_DISAGREE:
                    disagree[x] += 1
    return {i: row for i, row in anchors.items()
            if not ((disagree[i] >= 2 and disagree[i] > agree[i]) or (disagree[i] >= 1 and agree[i] == 0))}


def compute_positions_propagated(track: dict, registration: dict, motion: dict, max_anchor_seconds: float = 3.0,
                                 disagreement: float = 0.75, check_anchors: bool = True) -> dict:
    """Front/back foot X on every tracked frame, read through the nearest
    trusted registration before and after it, carried by the camera motion.

    Each estimate maps the foot into the anchor frame with the chained
    frame-to-frame homographies, then applies the anchor's piste reading.
    With both anchors the estimates are blended by time; when they disagree
    by more than `disagreement` metres the nearer one is used and the frame
    is flagged.
    """
    frames = track["frames"]
    n = len(frames)
    fps = float(registration["fps"])
    to_previous = motion["to_previous"]
    index_of = {int(f): i for i, f in enumerate(frames)}
    anchors = {}
    for row in anchor_rows(registration):
        i = index_of.get(int(registration["frames"][row]))
        if i is not None:
            anchors[i] = row
    if check_anchors:
        anchors = consistent_anchors(track, registration, motion, anchors)
    max_steps = int(max_anchor_seconds * fps / max(1, (frames[1] - frames[0]) if n > 1 else 1))

    # Forward: H mapping frame t into the last anchor at or before t.
    forward = [None] * n
    forward_anchor = np.full(n, -1)
    current, anchor, steps = None, -1, 0
    for t in range(n):
        if t in anchors:
            current, anchor, steps = np.eye(3), t, 0
        elif current is not None:
            step = to_previous[t]
            steps += 1
            if np.isnan(step).any() or steps > max_steps:
                current, anchor = None, -1
            else:
                current = current @ step
        forward[t], forward_anchor[t] = current, anchor
    # Backward: H mapping frame t into the first anchor at or after t.
    backward = [None] * n
    backward_anchor = np.full(n, -1)
    current, anchor, steps = None, -1, 0
    for t in range(n - 1, -1, -1):
        if t in anchors:
            current, anchor, steps = np.eye(3), t, 0
        elif current is not None:
            step = to_previous[t + 1]  # maps t+1 into t
            steps += 1
            if np.isnan(step).any() or steps > max_steps:
                current, anchor = None, -1
            else:
                current = current @ np.linalg.inv(step)
        backward[t], backward_anchor[t] = current, anchor

    axes = {i: axis_at(registration, int(row)) for i, row in anchors.items()}
    front = np.full((n, 2), np.nan)
    back = np.full((n, 2), np.nan)
    feet_x = np.full((n, 2, 2), np.nan)  # fencer, anatomical foot (left, right)
    flagged = np.zeros(n, bool)
    source = np.zeros(n, np.int8)  # 0 none, 1 forward, 2 backward, 3 both
    for t in range(n):
        estimates = []
        for homography, anchor in ((forward[t], forward_anchor[t]), (backward[t], backward_anchor[t])):
            if homography is None or anchor < 0:
                continue
            axis, scale = axes[anchor]
            estimates.append((abs(t - anchor), homography, axis, scale))
        if not estimates:
            continue
        for side in (0, 1):
            if not track["present"][t, side]:
                continue
            points = foot_points_by_side(track["keypoints_smoothed"][t, side], track["keypoint_scores"][t, side])
            if not points:
                continue
            per_estimate = []
            for distance, homography, axis, scale in estimates:
                by_foot = {}
                for foot, point in points.items():
                    mapped = homography @ np.array([point[0], point[1], 1.0])
                    x = axis.x_of(mapped[:2] / mapped[2] * scale)
                    if x is not None and np.isfinite(x) and abs(x) <= MAX_VISIBLE_X:
                        by_foot[foot] = x
                if by_foot:
                    per_estimate.append((distance, by_foot))
            if not per_estimate:
                continue
            if len(per_estimate) == 2:
                (d1, f1), (d2, f2) = per_estimate
                if abs(np.mean(list(f1.values())) - np.mean(list(f2.values()))) > disagreement:
                    flagged[t] = True
                    by_foot = f1 if d1 <= d2 else f2
                elif f1.keys() == f2.keys():
                    w1, w2 = 1.0 / (d1 + 1), 1.0 / (d2 + 1)
                    by_foot = {k: (f1[k] * w1 + f2[k] * w2) / (w1 + w2) for k in f1}
                else:
                    by_foot = f1 if d1 <= d2 else f2
            else:
                by_foot = per_estimate[0][1]
            for foot, x in by_foot.items():
                feet_x[t, side, foot] = x
            xs = list(by_foot.values())
            if side == 0:
                front[t, side], back[t, side] = max(xs), min(xs)
            else:
                front[t, side], back[t, side] = min(xs), max(xs)
        source[t] = (1 if forward[t] is not None else 0) + (2 if backward[t] is not None else 0)
    return {"frames": frames, "front": front, "back": back, "feet": feet_x, "flagged": flagged, "source": source}


def positions_at_events(positions: dict, fps: float, events: list[dict], window=(-0.3, 0.1)) -> list[dict | None]:
    """Front/back foot X of both fencers around each event's lamp."""
    times = positions["frames"] / fps
    summaries = []
    for event in events:
        in_window = (times >= event["time"] + window[0]) & (times <= event["time"] + window[1])
        if not in_window.any():
            summaries.append(None)
            continue

        def median(values):
            values = values[~np.isnan(values)]
            return None if len(values) == 0 else round(float(np.median(values)), 2)

        left_front, right_front = median(positions["front"][in_window, 0]), median(positions["front"][in_window, 1])
        summaries.append(
            {
                "leftFront": left_front,
                "leftBack": median(positions["back"][in_window, 0]),
                "rightFront": right_front,
                "rightBack": median(positions["back"][in_window, 1]),
                "frontFootGap": None if left_front is None or right_front is None else round(right_front - left_front, 2),
            }
        )
    return summaries


ZONE_BOUNDARIES = {
    "five equal parts of 14 m": [-4.2, -1.4, 1.4, 4.2],
    "painted marks (rear zones, on-guard lines)": [-5.0, -2.0, 2.0, 5.0],
    "narrow centre": [-3.5, -1.0, 1.0, 3.5],
}


def compare_zone_rules(events: list[dict], reference) -> dict:
    """How candidate position -> zone rules match the app's zone tags.

    Zones 1-5 run left to right on screen. Each rule is a set of zone
    boundaries applied to one reference position, read either in screen
    orientation or from the scorer's end.
    """
    from itertools import product

    from .evaluate import _pair

    touches = [e for e in events if e["kind"] == "touch" and e.get("positions")]
    tagged = [r for r in reference if r.side and r.strip_zone and r.action not in ("yc", "rc")]
    pairs = _pair(touches, tagged)
    rows = []
    for di, ri in pairs:
        p = touches[di]["positions"]
        if p["leftFront"] is None or p["rightFront"] is None:
            continue
        rows.append({"side": touches[di]["side"], "zone": int(tagged[ri].strip_zone), **p})
    references = {
        "midpoint of the front feet": lambda r: (r["leftFront"] + r["rightFront"]) / 2,
        "scorer's front foot": lambda r: r["leftFront"] if r["side"] == "L" else r["rightFront"],
        "hit fencer's front foot": lambda r: r["rightFront"] if r["side"] == "L" else r["leftFront"],
    }
    results = []
    for (ref_name, ref), (rule_name, bounds), orientation in product(
        references.items(), ZONE_BOUNDARIES.items(), ("screen", "scorer's end")
    ):
        predicted, actual = [], []
        for r in rows:
            x = ref(r)
            if orientation == "scorer's end" and r["side"] == "R":
                x = -x
            predicted.append(1 + int(np.searchsorted(bounds, x)))
            actual.append(r["zone"])
        predicted, actual = np.array(predicted), np.array(actual)
        results.append(
            {
                "position": ref_name,
                "boundaries": rule_name,
                "orientation": orientation,
                "exact": round(float(np.mean(predicted == actual)), 3) if len(rows) else None,
                "withinOne": round(float(np.mean(np.abs(predicted - actual) <= 1)), 3) if len(rows) else None,
            }
        )
    results.sort(key=lambda r: (-(r["exact"] or 0), -(r["withinOne"] or 0)))
    return {"touchesCompared": len(rows), "tagged": len(tagged), "rules": results}
