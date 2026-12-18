"""Two-fencer tracking with left/right labels, plus shot labelling.

Per processed frame:
  1. detect people (every few frames; in between, boxes follow the previous
     keypoints) and keep fencer-like candidates: white kit, plausible size,
     stricter on whiteness for boxes cut by the score bar, which are often
     officials in the foreground;
  2. pick the two largest candidates (fencers are the people closest to the
     camera), with continuity as a tie-breaker, and label them by x order;
  3. run pose on the (at most two) chosen boxes only.

x-order labels are wrong for the few frames of a pass or fleche that crosses
the fencers; in foil each fencer otherwise keeps their end of the piste.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

from .pose import FOOT_POINTS, PoseModels

LEFT, RIGHT = 0, 1
CUT_DISTANCE = 0.45  # Bhattacharyya distance between consecutive frames
LOST_AFTER_SECONDS = 0.5
MIN_HEIGHT_RATIO = 0.18  # background people (officials' table, spectators) are smaller
MAX_HEIGHT_RATIO = 0.85
MIN_WHITENESS = 0.18
MIN_WHITENESS_AT_BAR = 0.3
ASSOCIATION_GATE = 1.2  # in box heights
KEYPOINT_BOX_MIN_SCORE = 0.3
FENCER_MIN_RELATIVE_HEIGHT = 0.4  # a lunging fencer near the camera is ~1.7x the far one


@dataclass
class Candidate:
    box: np.ndarray
    score: float
    whiteness: float

    @property
    def foot(self) -> np.ndarray:
        return np.array([(self.box[0] + self.box[2]) / 2, self.box[3]])

    @property
    def height(self) -> float:
        return float(self.box[3] - self.box[1])


def whiteness(frame: np.ndarray, box: np.ndarray) -> float:
    x0, y0, x1, y1 = box.astype(int)
    w, h = x1 - x0, y1 - y0
    region = frame[max(0, y0 + h // 5): max(0, y0 + 9 * h // 10), max(0, x0 + w // 5): max(0, x1 - w // 5)]
    if region.size == 0:
        return 0.0
    hsv = cv2.cvtColor(region, cv2.COLOR_BGR2HSV)
    return float(((hsv[..., 1] < 60) & (hsv[..., 2] > 150)).mean())


def frame_histogram(frame: np.ndarray) -> np.ndarray:
    small = cv2.resize(frame, (160, 90))
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [16, 4, 4], [0, 180, 0, 256, 0, 256])
    return cv2.normalize(hist, None).flatten()


@dataclass
class TrackResult:
    frames: np.ndarray  # source frame index per processed frame
    fps: float  # processed frames per second
    keypoints: np.ndarray  # (T, 2, 26, 2)
    keypoint_scores: np.ndarray  # (T, 2, 26)
    boxes: np.ndarray  # (T, 2, 4)
    present: np.ndarray  # (T, 2) bool
    shot: np.ndarray  # (T,) shot id
    histograms: np.ndarray  # (T, 128) for shot classification
    candidates: np.ndarray  # (T,) fencer-like candidates seen
    detections: np.ndarray  # (T,) all people seen


def track_video(
    video_path: str,
    overlay_top_ratio: float,
    models: PoseModels | None = None,
    target_fps: float = 30.0,
    start_seconds: float = 0.0,
    end_seconds: float | None = None,
    detect_every: int = 3,
    progress=None,
) -> TrackResult:
    """`detect_every` > 1 runs the person detector on every n-th frame only;
    in between each fencer's box comes from their previous keypoints. A shot
    cut or a lost fencer forces a detection on the next frame."""
    models = models or PoseModels()
    cap = cv2.VideoCapture(video_path)
    source_fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    stride = max(1, round(source_fps / target_fps))
    fps = source_fps / stride
    first = int(start_seconds * source_fps)
    last = total if end_seconds is None else min(total, int(end_seconds * source_fps))
    if first:
        cap.set(cv2.CAP_PROP_POS_FRAMES, first)
    bar_top = overlay_top_ratio * height
    centre_x = cap.get(cv2.CAP_PROP_FRAME_WIDTH) / 2
    lost_after = int(LOST_AFTER_SECONDS * fps)

    frames, kps, kp_scores, boxes, present, shots, hists, n_cand, n_det = [], [], [], [], [], [], [], [], []
    tracks: list[Candidate | None] = [None, None]
    missed = [0, 0]
    shot_id = 0
    previous_hist = None
    since_detection = detect_every

    index = first
    while index < last:
        ok = cap.grab()
        if not ok:
            break
        if (index - first) % stride:
            index += 1
            continue
        ok, frame = cap.retrieve()
        if not ok:
            break

        hist = frame_histogram(frame)
        cut = previous_hist is not None and cv2.compareHist(previous_hist, hist, cv2.HISTCMP_BHATTACHARYYA) > CUT_DISTANCE
        if cut:
            shot_id += 1
            tracks, missed = [None, None], [0, 0]
        previous_hist = hist

        propagated = None
        if since_detection < detect_every and not cut and kps:
            propagated = _boxes_from_keypoints(tracks, missed, kps[-1], kp_scores[-1], frame.shape)
        if propagated is not None:
            tracks = propagated
            n_found = len(det_boxes_last)
            since_detection += 1
        else:
            det_boxes, det_scores = models.detect(frame)
            det_boxes_last = det_boxes
            n_found = len(det_boxes)
            since_detection = 1
            candidates = []
            for box, score in zip(det_boxes, det_scores):
                box_height = box[3] - box[1]
                if not (MIN_HEIGHT_RATIO * height <= box_height <= MAX_HEIGHT_RATIO * height):
                    continue
                white = whiteness(frame, box)
                # A box reaching into the score bar is either a lunging fencer
                # close to the camera or an official cut off by the bar; only
                # the fencer is clearly in white.
                needed = MIN_WHITENESS_AT_BAR if box[3] > bar_top + 4 else MIN_WHITENESS
                if white < needed:
                    continue
                candidates.append(Candidate(box=box.astype(np.float32), score=float(score), whiteness=white))
            tracks, missed = _associate(tracks, missed, candidates, lost_after, centre_x)

        chosen = [t for t in tracks if t is not None]
        points, scores = models.keypoints(frame, np.array([t.box for t in chosen])) if chosen else (None, None)
        frame_kp = np.zeros((2, 26, 2), np.float32)
        frame_sc = np.zeros((2, 26), np.float32)
        frame_box = np.zeros((2, 4), np.float32)
        frame_present = np.zeros(2, bool)
        j = 0
        for side in (LEFT, RIGHT):
            if tracks[side] is None:
                continue
            frame_kp[side], frame_sc[side], frame_box[side] = points[j], scores[j], tracks[side].box
            frame_present[side] = missed[side] == 0
            j += 1

        frames.append(index)
        kps.append(frame_kp)
        kp_scores.append(frame_sc)
        boxes.append(frame_box)
        present.append(frame_present)
        shots.append(shot_id)
        hists.append(hist)
        n_cand.append(len(candidates))
        n_det.append(n_found)
        if progress and len(frames) % 150 == 0:
            progress(index - first, last - first)
        index += 1

    cap.release()
    return TrackResult(
        frames=np.array(frames),
        fps=fps,
        keypoints=np.array(kps),
        keypoint_scores=np.array(kp_scores),
        boxes=np.array(boxes),
        present=np.array(present),
        shot=np.array(shots),
        histograms=np.array(hists),
        candidates=np.array(n_cand),
        detections=np.array(n_det),
    )


def _boxes_from_keypoints(tracks, missed, last_kp, last_sc, shape):
    """Next-frame boxes from each live fencer's keypoints, or None when a
    detection is needed (a fencer is missing or their pose is unreliable)."""
    if any(t is None for t in tracks) or any(m > 0 for m in missed):
        return None
    new_tracks = []
    for side in (LEFT, RIGHT):
        good = last_sc[side] > KEYPOINT_BOX_MIN_SCORE
        if good.sum() < 8:
            return None
        points = last_kp[side][good]
        x0, y0 = points.min(axis=0)
        x1, y1 = points.max(axis=0)
        w, h = x1 - x0, y1 - y0
        # Keypoints sit inside the body outline: pad like a detector box would be.
        box = np.array([x0 - 0.25 * w - 0.1 * h, y0 - 0.15 * h, x1 + 0.25 * w + 0.1 * h, y1 + 0.08 * h], np.float32)
        box[[0, 2]] = box[[0, 2]].clip(0, shape[1] - 1)
        box[[1, 3]] = box[[1, 3]].clip(0, shape[0] - 1)
        previous = tracks[side]
        new_tracks.append(Candidate(box=box, score=previous.score, whiteness=previous.whiteness))
    return new_tracks


def _associate(tracks, missed, candidates, lost_after, centre_x):
    """Pick the two fencers among the candidates, then label them by x.

    The fencers are the two largest white-kit people in the main camera:
    anyone under FENCER_MIN_RELATIVE_HEIGHT of the largest candidate is
    background (officials, spectators, other pistes). Continuity only decides
    between candidates of similar size, so a track can never stay locked on a
    background figure once a fencer is in view. Labels come from x order: in
    foil the fencers keep their ends during the action; a pass or fleche that
    crosses them swaps the labels for those few frames.
    """
    if candidates:
        tallest = max(c.height for c in candidates)
        candidates = [c for c in candidates if c.height >= FENCER_MIN_RELATIVE_HEIGHT * tallest]

    live = [t for t in tracks if t is not None]

    def continuity(c: Candidate) -> float:
        if not live:
            return 0.0
        nearest = min(np.linalg.norm(c.foot - t.foot) / max(t.height, 1) for t in live)
        return 1.0 if nearest < ASSOCIATION_GATE else 0.0

    # Size first (fencers are the closest people to the camera), continuity
    # as a bonus worth about a fifth of the size.
    ranked = sorted(candidates, key=lambda c: c.height * (1 + 0.2 * continuity(c)) * c.whiteness ** 0.25, reverse=True)
    chosen = ranked[:2]

    if len(chosen) == 2:
        chosen.sort(key=lambda c: c.foot[0])
        return [chosen[0], chosen[1]], [0, 0]

    new_tracks, new_missed = list(tracks), [m + 1 for m in missed]
    if len(chosen) == 1:
        only = chosen[0]
        # One fencer in view: give it to the side it continues, else by
        # where it stands relative to the other track or the frame centre.
        if live:
            distances = [np.inf if t is None else np.linalg.norm(only.foot - t.foot) for t in tracks]
            side = int(np.argmin(distances))
            other = tracks[1 - side]
            if other is not None and (only.foot[0] < other.foot[0]) != (side == LEFT):
                side = 1 - side
        else:
            side = LEFT if only.foot[0] < centre_x else RIGHT
        new_tracks[side], new_missed[side] = only, 0
    for side in (LEFT, RIGHT):
        if new_missed[side] > lost_after:
            new_tracks[side], new_missed[side] = None, 0
    return new_tracks, new_missed


def classify_shots(result: TrackResult, min_main_seconds: float = 3.0) -> np.ndarray:
    """True per processed frame when it belongs to the main wide camera.

    The main camera is the one most of the bout is filmed from: its shots are
    long, show two fencer-like people most of the time, and look alike. The
    reference is the duration-weighted histogram of shots that satisfy the
    first two; a shot is main when it is close to that reference.
    """
    shot_ids = np.unique(result.shot)
    stats = {}
    for shot in shot_ids:
        mask = result.shot == shot
        both = (result.present[mask].sum(axis=1) == 2).mean()
        heights = (result.boxes[mask][..., 3] - result.boxes[mask][..., 1])[result.present[mask]]
        stats[shot] = {
            "frames": int(mask.sum()),
            "both": float(both),
            "height": float(np.median(heights)) if len(heights) else 0.0,
            "hist": result.histograms[mask].mean(axis=0).astype(np.float32),
        }
    seeds = [s for s, v in stats.items() if v["frames"] >= min_main_seconds * result.fps and v["both"] > 0.6]
    if not seeds:
        return np.ones(len(result.frames), bool)
    weights = np.array([stats[s]["frames"] for s in seeds], np.float32)
    reference = np.average([stats[s]["hist"] for s in seeds], axis=0, weights=weights).astype(np.float32)
    reference_height = float(np.average([stats[s]["height"] for s in seeds], weights=weights))
    main = np.zeros(len(result.frames), bool)
    for shot, v in stats.items():
        distance = cv2.compareHist(reference, v["hist"], cv2.HISTCMP_BHATTACHARYYA)
        size_ok = v["height"] == 0 or 0.6 < v["height"] / reference_height < 1.6
        if distance < 0.35 and size_ok and v["both"] > 0.3:
            main[result.shot == shot] = True
    return main


def one_euro(values: np.ndarray, fps: float, min_cutoff: float = 1.5, beta: float = 0.05, d_cutoff: float = 1.0) -> np.ndarray:
    """One-Euro filter along axis 0. Lags less than an EMA during fast lunges."""

    def alpha(cutoff: float) -> float:
        tau = 1.0 / (2 * np.pi * cutoff)
        return 1.0 / (1.0 + tau * fps)

    out = np.empty_like(values)
    out[0] = values[0]
    derivative = np.zeros_like(values[0])
    for t in range(1, len(values)):
        raw_derivative = (values[t] - out[t - 1]) * fps
        derivative = derivative + alpha(d_cutoff) * (raw_derivative - derivative)
        cutoff = min_cutoff + beta * np.abs(derivative)
        a = 1.0 / (1.0 + (1.0 / (2 * np.pi * cutoff)) * fps)
        out[t] = out[t - 1] + a * (values[t] - out[t - 1])
    return out


def smooth_keypoints(result: TrackResult) -> np.ndarray:
    """One-Euro smoothing per side, restarted at cuts and gaps."""
    smoothed = result.keypoints.copy()
    for side in (LEFT, RIGHT):
        present = result.present[:, side]
        start = None
        for t in range(len(present) + 1):
            boundary = t == len(present) or not present[t] or (t > 0 and result.shot[t] != result.shot[t - 1])
            if start is not None and boundary:
                if t - start >= 3:
                    segment = result.keypoints[start:t, side]
                    smoothed[start:t, side] = one_euro(segment, result.fps)
                start = None
            if t < len(present) and present[t] and start is None:
                start = t
    return smoothed


def foot_point(keypoints: np.ndarray, scores: np.ndarray, threshold: float = 0.3) -> np.ndarray | None:
    """Mean of confident foot keypoints (ankles, heels, toes) for one fencer."""
    good = [k for k in FOOT_POINTS if scores[k] > threshold]
    if not good:
        return None
    return keypoints[good].mean(axis=0)
