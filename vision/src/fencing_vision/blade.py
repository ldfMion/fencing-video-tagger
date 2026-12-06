"""Guard and blade direction for each fencer, from the image around the
weapon hand.

A foil blade in a wide broadcast shot is a 1-3 px line about half a
fencer's height long. It starts at the guard, in the weapon hand. Per
frame, the detector:

1. enhances thin lines, light or dark, around the weapon wrist (a ridge
   filter: the image minus its morphological opening or closing);
2. finds straight segments there and merges the collinear ones;
3. keeps segments that point away from the hand and start close to it.
   Piste markings and edges also run past the hand, but they continue
   behind it as well, and that costs them;
4. scores what is left by length, contrast, and agreement with the forearm
   and with the previous frame.

Its outputs:
- the guard: where the blade starts, or the wrist when no blade is found
- the blade angle
- the visible length as a share of the expected blade length
- the tip, when the whole blade is visible
- a confidence

The blade is not reported when nothing passes, for example when it is
blurred, hidden by a body, or in front of the white kit.
"""

from __future__ import annotations

import cv2
import numpy as np

BLADE_LENGTH = 0.55  # expected blade length in the image, share of the fencer box height
ROI = 0.75  # search radius around the wrist, share of box height
PASS_NEAR = 0.07  # the blade's line passes this close to the wrist (share of height)
START_NEAR = 0.22  # its near end starts within this of the wrist
MIN_LENGTH = 0.12  # shortest usable segment
RIDGE_MIN = 10  # grey levels above the local background
TIP_SHARE = 0.8  # a blade at least this share of the expected length gives a tip
FOREARM_MIN_DOT = -0.2  # blade vs forearm direction (cosine); the wrist bends, but not backwards
MAX_REACH = 1.3  # a line running further than this share of the expected length is scenery (poles, edges)


def _ridge(grey: np.ndarray, width: int) -> np.ndarray:
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (width, width))
    light = cv2.subtract(grey, cv2.morphologyEx(grey, cv2.MORPH_OPEN, k))
    dark = cv2.subtract(cv2.morphologyEx(grey, cv2.MORPH_CLOSE, k), grey)
    return cv2.max(light, dark)


def _merge(segments: np.ndarray, angle_tol=4.0, offset_tol=4.0) -> list[tuple[np.ndarray, np.ndarray]]:
    """Merge collinear segments into longer ones (blades break up into
    pieces against busy backgrounds)."""
    items = []
    for x1, y1, x2, y2 in segments:
        p, q = np.array([x1, y1], float), np.array([x2, y2], float)
        d = q - p
        if np.hypot(*d) < 1:
            continue
        angle = np.degrees(np.arctan2(d[1], d[0])) % 180
        items.append([p, q, angle])
    merged = []
    used = [False] * len(items)
    for i, (p, q, a) in enumerate(items):
        if used[i]:
            continue
        used[i] = True
        u = (q - p) / np.linalg.norm(q - p)
        normal = np.array([-u[1], u[0]])
        points = [p, q]
        for j in range(i + 1, len(items)):
            if used[j]:
                continue
            p2, q2, a2 = items[j]
            diff = min(abs(a - a2), 180 - abs(a - a2))
            if diff > angle_tol:
                continue
            if abs(np.dot(p2 - p, normal)) > offset_tol or abs(np.dot(q2 - p, normal)) > offset_tol:
                continue
            used[j] = True
            points += [p2, q2]
        s = [np.dot(pt - p, u) for pt in points]
        merged.append((p + u * min(s), p + u * max(s)))
    return merged


def _support(ridge: np.ndarray, a: np.ndarray, b: np.ndarray, threshold: int) -> float:
    """Share of points along a->b where the ridge image is above threshold."""
    n = int(max(2, np.hypot(*(b - a))))
    xs = np.clip(np.linspace(a[0], b[0], n).round().astype(int), 0, ridge.shape[1] - 1)
    ys = np.clip(np.linspace(a[1], b[1], n).round().astype(int), 0, ridge.shape[0] - 1)
    return float((ridge[ys, xs] > threshold).mean())


MAX_ELEVATION = 70.0  # degrees; steeper lines were almost never the blade on checked frames
MOVING_MIN = 12  # grey levels of change against the aligned neighbour frames


def find_blade(frame: np.ndarray, wrist, elbow, height: float, forward: float, previous_angle=None,
               exclude=None, neighbours=None) -> dict | None:
    """Best blade candidate for one fencer in one frame, or None.

    wrist, elbow: image points of the weapon arm; height: fencer box height
    in pixels; forward: +1 when the opponent is to the right, -1 to the left;
    previous_angle: image angle (degrees, 0 = right, 90 = down) of the blade
    in the previous frame, if any; exclude: boxes (x0, y0, x1, y1) of other
    things to ignore (score bar); neighbours: frames a few tenths of a
    second away, warped onto this one by the camera motion. Floor markings,
    poles and edges look the same in them; the blade has moved with the
    hand. With neighbours, only lines on pixels that changed are kept."""
    wrist = np.asarray(wrist, float)
    r = ROI * height
    H, W = frame.shape[:2]
    x0, y0 = int(max(0, wrist[0] - r)), int(max(0, wrist[1] - r))
    x1, y1 = int(min(W, wrist[0] + r)), int(min(H, wrist[1] + r))
    if x1 - x0 < 20 or y1 - y0 < 20:
        return None
    grey = cv2.cvtColor(frame[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
    width = max(5, int(round(0.012 * height)) | 1)
    ridge = _ridge(grey, width)
    mask = (ridge > RIDGE_MIN).astype(np.uint8) * 255
    if neighbours:
        change = None
        for other in neighbours:
            g = cv2.cvtColor(other[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
            d = cv2.absdiff(grey, g)
            change = d if change is None else cv2.min(change, d)
        moving = cv2.dilate((change > MOVING_MIN).astype(np.uint8), np.ones((5, 5), np.uint8))
        mask = mask * moving
    segments = cv2.HoughLinesP(mask, 1, np.pi / 360, threshold=int(0.06 * height),
                               minLineLength=int(MIN_LENGTH * height * 0.6), maxLineGap=int(0.03 * height) + 2)
    if segments is None:
        return None
    local_wrist = wrist - (x0, y0)
    forearm = None
    if elbow is not None and not np.isnan(elbow).any():
        f = wrist - np.asarray(elbow, float)
        if np.hypot(*f) > 1:
            forearm = f / np.hypot(*f)
    best = None
    expected = BLADE_LENGTH * height
    for p, q in _merge(segments.reshape(-1, 4)):
        d = q - p
        length = np.hypot(*d)
        u = d / length
        # Distance from the wrist to the infinite line, and which end is near.
        normal = np.array([-u[1], u[0]])
        pass_dist = abs(np.dot(local_wrist - p, normal))
        if pass_dist > PASS_NEAR * height:
            continue
        near, far = (p, q) if np.hypot(*(p - local_wrist)) <= np.hypot(*(q - local_wrist)) else (q, p)
        start_dist = np.hypot(*(near - local_wrist))
        if start_dist > START_NEAR * height:
            continue
        reach = np.hypot(*(far - local_wrist))
        if reach < MIN_LENGTH * height or reach <= start_dist:
            continue
        if reach > MAX_REACH * BLADE_LENGTH * height:
            continue
        direction = (far - local_wrist) / reach
        # Pointing back over the fencer's own shoulder: almost never a blade
        # (and usually a floor marking running through the hand).
        if np.dot(direction, (forward, 0.0)) < -0.35:
            continue
        if forearm is not None and np.dot(direction, forearm) < FOREARM_MIN_DOT:
            continue
        # A line that also runs behind the hand is scenery, not a blade.
        behind = _support(ridge, local_wrist - direction * 0.05 * height, local_wrist - direction * 0.3 * height, RIDGE_MIN)
        visible = min(1.0, (reach - start_dist) / expected)
        score = 2.0 * visible - 2.5 * behind - 1.5 * pass_dist / (PASS_NEAR * height) - start_dist / (START_NEAR * height)
        if forearm is not None:
            score += 0.8 * float(np.dot(direction, forearm))
        angle = float(np.degrees(np.arctan2(direction[1], direction[0])))
        if previous_angle is not None:
            change = abs((angle - previous_angle + 180) % 360 - 180)
            score -= change / 60.0
        if exclude is not None:
            tip = far + (x0, y0)
            if any(b[0] <= tip[0] <= b[2] and b[1] <= tip[1] <= b[3] for b in exclude):
                continue
        if best is None or score > best["score"]:
            best = {
                "score": float(score),
                "guard": (near + (x0, y0)).tolist() if start_dist < 0.1 * height else wrist.tolist(),
                "far": (far + (x0, y0)).tolist(),
                "angle": angle,
                "visible": float(visible),
                "behind": float(behind),
            }
    if best is None:
        return None
    best["tip"] = best["far"] if best["visible"] >= TIP_SHARE else None
    # Blade elevation relative to forward: + up, - down; |...| > 90 points backwards.
    a = np.radians(best["angle"])
    best["elevation"] = float(np.degrees(np.arctan2(-np.sin(a), np.cos(a) * forward)))
    best["confidence"] = float(1 / (1 + np.exp(-(best["score"] - 0.5) * 2)))
    if abs(best["elevation"]) > MAX_ELEVATION:
        return None
    return best


def detect_video(video: str, track: dict, fps: float, intervals: list[tuple[float, float]],
                 series: dict, progress=None) -> dict:
    """Run `find_blade` on every tracked frame inside `intervals`, carrying
    each fencer's previous blade angle for continuity (reset after 0.2 s
    without a blade). Returns arrays over tracked frames: found, guard,
    far, tip, angle, elevation, visible, confidence."""
    from .arm import ELBOW

    frames = track["frames"]
    n = len(frames)
    out = {
        "frames": frames,
        "found": np.zeros((n, 2), bool),
        "guard": np.full((n, 2, 2), np.nan),
        "far": np.full((n, 2, 2), np.nan),
        "tip": np.full((n, 2, 2), np.nan),
        "angle": np.full((n, 2), np.nan),
        "elevation": np.full((n, 2), np.nan),
        "visible": np.full((n, 2), np.nan),
        "confidence": np.zeros((n, 2)),
    }
    times = frames / fps
    wanted = np.zeros(n, bool)
    for a, b in intervals:
        wanted |= (times >= a) & (times <= b)
    cap = cv2.VideoCapture(video)
    position = None
    last_angle = [None, None]
    last_seen = [-1e9, -1e9]
    todo = np.flatnonzero(wanted)
    for count, k in enumerate(todo):
        f = int(frames[k])
        if position is None or f < position or f - position > 30:
            cap.set(cv2.CAP_PROP_POS_FRAMES, f)
            position = f
        while position < f:
            cap.grab()
            position += 1
        ok, image = cap.read()
        position += 1
        if not ok:
            break
        for side in (0, 1):
            arm = series["arm"][k, side]
            if arm < 0 or not track["present"][k, side]:
                continue
            box = track["boxes"][k, side]
            wrist = (series["wrist_x"][k, side], series["wrist_y"][k, side])
            elbow = track["keypoints_smoothed"][k, side, ELBOW[arm]]
            other = track["boxes"][k, 1 - side]
            forward = (1.0 if side == 0 else -1.0) if not track["present"][k, 1 - side] else (
                1.0 if (other[0] + other[2]) > (box[0] + box[2]) else -1.0)
            previous = last_angle[side] if times[k] - last_seen[side] <= 0.2 else None
            found = find_blade(image, wrist, elbow, box[3] - box[1], forward, previous)
            if found is None:
                continue
            out["found"][k, side] = True
            out["guard"][k, side] = found["guard"]
            out["far"][k, side] = found["far"]
            if found["tip"] is not None:
                out["tip"][k, side] = found["tip"]
            for key in ("angle", "elevation", "visible", "confidence"):
                out[key][k, side] = found[key]
            last_angle[side], last_seen[side] = found["angle"], times[k]
        if progress and count % 300 == 0:
            progress(count, len(todo))
    cap.release()
    return out
