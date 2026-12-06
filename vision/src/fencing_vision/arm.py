"""Weapon-arm extension from the 2D pose.

The weapon arm is the arm whose wrist is further towards the opponent. It
counts as extended when it is close to straight and points forward, not up
or down. An extension is the arm going from bent to extended. It starts
when the arm begins to open, and ends when it is straight.

Everything is measured in the image. The broadcast camera films from the
side, so a straight arm pointing at the opponent stays close to straight in
the image. Arms pointing at or away from the camera look shorter, and are
missed.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

SHOULDER, ELBOW, WRIST = (5, 6), (7, 8), (9, 10)  # Halpe-26: left, right
MIN_SCORE = 0.3
STRAIGHT = 0.90  # |shoulder->wrist| / (|shoulder->elbow| + |elbow->wrist|) at or above: straight
BENT = 0.88  # ...at or below: bent
MAX_ANGLE = 45.0  # degrees from horizontal-forward for an extended arm
MAX_RISE_SECONDS = 0.4  # bent to straight within this
MIN_HOLD = 0.05  # s the arm must stay extended (brief straightness spikes are pose noise)
FIXED_ARM = True  # one weapon arm per fencer for the whole bout
MIN_REACH = 0.75  # wrist ahead of the shoulder by this share of the upper-arm + forearm length when extended


@dataclass
class Extension:
    fencer: str
    kind: str  # "arm extension"
    start: float
    end: float
    held_until: float  # s, until when the arm stays extended
    straightness: float
    angle: float  # degrees above (+) or below (-) horizontal


def arm_series(track: dict, fps: float) -> dict:
    """Per tracked frame and fencer: straightness, angle and reach of the
    weapon arm (NaN when the arm's keypoints are unreliable)."""
    kp = track["keypoints_smoothed"]
    sc = track["keypoint_scores"]
    present = track["present"]
    n = len(track["frames"])
    out = {k: np.full((n, 2), np.nan) for k in ("straightness", "angle", "reach", "wrist_x", "wrist_y")}
    out["arm"] = np.full((n, 2), -1, np.int8)
    centre = np.where(present[..., None], track["boxes"][..., [0, 2]].mean(axis=-1, keepdims=True), np.nan)[..., 0]
    for side in (0, 1):
        # Forward is towards the other fencer; fall back to the screen
        # direction when only one is visible.
        other = centre[:, 1 - side]
        default = 1.0 if side == 0 else -1.0
        direction = np.where(np.isnan(other) | np.isnan(centre[:, side]), default, np.sign(other - centre[:, side]))
        direction[direction == 0] = default
        candidates = []
        for arm in (0, 1):
            s, e, w = kp[:, side, SHOULDER[arm]], kp[:, side, ELBOW[arm]], kp[:, side, WRIST[arm]]
            ok = present[:, side] & (sc[:, side, SHOULDER[arm]] > MIN_SCORE) & (sc[:, side, ELBOW[arm]] > MIN_SCORE) & (sc[:, side, WRIST[arm]] > MIN_SCORE)
            upper = np.linalg.norm(e - s, axis=1)
            fore = np.linalg.norm(w - e, axis=1)
            span = np.linalg.norm(w - s, axis=1)
            with np.errstate(all="ignore"):
                straight = span / (upper + fore)
                forward = (w[:, 0] - s[:, 0]) * direction
                angle = np.degrees(np.arctan2(s[:, 1] - w[:, 1], np.abs(w[:, 0] - s[:, 0])))
                reach = forward / (upper + fore)
            candidates.append((np.where(ok, forward, np.nan), straight, angle, reach, w, ok))
        f0, f1 = candidates[0][0], candidates[1][0]
        pick = np.where(np.isnan(f1) | (~np.isnan(f0) & (f0 >= f1)), 0, 1)
        if FIXED_ARM:
            # A fencer holds the weapon in the same hand all bout: the arm
            # that is in front most often. Fall back per frame when that
            # arm's keypoints are missing.
            both_known = ~np.isnan(f0) & ~np.isnan(f1)
            if both_known.sum() > 50:
                weapon = 0 if np.mean(pick[both_known] == 0) >= 0.5 else 1
                pick = np.where(candidates[weapon][5], weapon, 1 - weapon)
        valid = candidates[0][5] | candidates[1][5]
        for name, col in (("straightness", 1), ("angle", 2), ("reach", 3)):
            values = np.where(pick == 0, candidates[0][col], candidates[1][col])
            out[name][:, side] = np.where(valid, values, np.nan)
        wrist = np.where((pick == 0)[:, None], candidates[0][4], candidates[1][4])
        out["wrist_x"][:, side] = np.where(valid, wrist[:, 0], np.nan)
        out["wrist_y"][:, side] = np.where(valid, wrist[:, 1], np.nan)
        out["arm"][:, side] = np.where(valid, pick, -1)
    out["frames"] = track["frames"]
    return out


def _extended(series: dict, side: int) -> np.ndarray:
    s, a, r = series["straightness"][:, side], series["angle"][:, side], series["reach"][:, side]
    with np.errstate(invalid="ignore"):
        return (s >= STRAIGHT) & (np.abs(a) <= MAX_ANGLE) & (r >= MIN_REACH)


def detect_extensions(series: dict, fps: float) -> list[Extension]:
    """Bent-to-extended transitions of each fencer's weapon arm."""
    times = series["frames"] / fps
    step = float(np.median(np.diff(series["frames"]))) if len(times) > 1 else 1.0
    rise = max(1, int(MAX_RISE_SECONDS * fps / step))
    out = []
    for side, name in ((0, "L"), (1, "R")):
        straight = series["straightness"][:, side]
        extended = _extended(series, side)
        n = len(times)
        t = 1
        while t < n:
            if not extended[t] or extended[t - 1]:
                t += 1
                continue
            # Look back for the last bent frame within the rise window.
            lo = max(0, t - rise)
            window = straight[lo:t]
            bent = np.flatnonzero(window <= BENT)
            if len(bent) == 0:
                t += 1
                continue
            start = lo + int(bent[-1])
            # The arm reaches straight at t; it stays extended until...
            held = t
            while held + 1 < n and (extended[held + 1] or np.isnan(straight[held + 1])):
                held += 1
            if (held - t) * step / fps < MIN_HOLD:
                t = held + 1
                continue
            out.append(Extension(
                fencer=name, kind="arm extension",
                start=round(float(times[start]), 2), end=round(float(times[t]), 2),
                held_until=round(float(times[held]), 2),
                straightness=round(float(straight[t]), 3),
                angle=round(float(series["angle"][t, side]), 1),
            ))
            t = held + 1
    out.sort(key=lambda e: (e.start, e.fencer))
    return out


def extensions_json(extensions: list[Extension]) -> list[dict]:
    return [asdict(e) for e in extensions]
