"""Camera motion between consecutive frames, so a confident piste reading in
one frame can be carried to nearby frames where the lines are hidden.

The broadcast camera pans, tilts and zooms from a fixed spot, so two frames
are related by a homography. It is estimated from ORB features on the scene,
with the fencers, the score bar and the top strip (channel logo, caption) cut
out: those do not move with the camera.
"""

from __future__ import annotations

import cv2
import numpy as np

WORK_WIDTH = 640
TOP_STRIP = 0.15  # share of the frame height holding static graphics
MIN_INLIERS = 40


def _mask(shape, boxes, bar_top_scaled) -> np.ndarray:
    h, w = shape
    mask = np.full((h, w), 255, np.uint8)
    mask[: int(TOP_STRIP * h)] = 0
    mask[int(bar_top_scaled) - 2:] = 0
    for b in boxes:
        pad_x, pad_y = 0.2 * (b[2] - b[0]), 0.05 * (b[3] - b[1])
        mask[max(0, int(b[1] - pad_y)): int(b[3] + pad_y), max(0, int(b[0] - pad_x)): int(b[2] + pad_x)] = 0
    return mask


def _features(orb, frame, boxes, bar_top, scale):
    grey = cv2.cvtColor(cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
    mask = _mask(grey.shape, [np.asarray(b) * scale for b in boxes], bar_top * scale)
    return orb.detectAndCompute(grey, mask)


def _chunk(args):
    video, frames, boxes_by_frame, bar_top = args
    cap = cv2.VideoCapture(video)
    width = cap.get(cv2.CAP_PROP_FRAME_WIDTH)
    scale = WORK_WIDTH / width
    orb = cv2.ORB_create(nfeatures=1200, fastThreshold=12)
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)
    out = []
    position = None
    previous = None
    for frame_number in frames:
        if position is None or frame_number - position > 8:
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_number)
            position = frame_number
        while position < frame_number:
            cap.grab()
            position += 1
        ok, frame = cap.read()
        position += 1
        if not ok:
            break
        keypoints, descriptors = _features(orb, frame, boxes_by_frame.get(frame_number, []), bar_top, scale)
        homography, inliers = None, 0
        if previous is not None and descriptors is not None and previous[1] is not None and len(keypoints) >= 8:
            matches = matcher.match(descriptors, previous[1])
            if len(matches) >= 8:
                src = np.float32([keypoints[m.queryIdx].pt for m in matches])
                dst = np.float32([previous[0][m.trainIdx].pt for m in matches])
                found, inlier_mask = cv2.findHomography(src, dst, cv2.RANSAC, 2.0)
                if found is not None:
                    inliers = int(inlier_mask.sum())
                    if inliers >= MIN_INLIERS:
                        # Same homography at full resolution.
                        s = np.diag([scale, scale, 1.0])
                        homography = np.linalg.inv(s) @ found @ s
        out.append((frame_number, homography, inliers))
        previous = (keypoints, descriptors)
    cap.release()
    return out


def estimate_motion(video: str, track: dict, bar_top: float, workers: int = 6, progress=None) -> dict:
    """For each tracked frame i: H mapping its pixels to frame i-1's pixels
    (full resolution), or NaN when no reliable estimate (a cut, motion blur,
    or the first frame of a chunk... chunks overlap by one frame)."""
    from concurrent.futures import ProcessPoolExecutor

    frames = [int(f) for f in track["frames"]]
    boxes_by_frame = {
        int(f): [track["boxes"][k, side] for side in (0, 1) if track["present"][k, side]]
        for k, f in enumerate(track["frames"])
    }
    size = max(2, len(frames) // (workers * 4))
    chunks = []
    for start in range(0, len(frames), size):
        # Start one frame early so the first frame of the chunk gets its H.
        chunk = frames[max(0, start - 1): start + size]
        chunks.append((video, chunk, {f: boxes_by_frame[f] for f in chunk}, bar_top))
    results = {}
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for done, chunk_result in enumerate(pool.map(_chunk, chunks), start=1):
            for frame_number, homography, inliers in chunk_result:
                if frame_number not in results or homography is not None:
                    results[frame_number] = (homography, inliers)
            if progress:
                progress(done, len(chunks))
    h = np.full((len(frames), 3, 3), np.nan)
    inliers = np.zeros(len(frames), int)
    for i, f in enumerate(frames):
        homography, count = results.get(f, (None, 0))
        if homography is not None:
            h[i] = homography
        inliers[i] = count
    return {"frames": np.array(frames), "to_previous": h, "inliers": inliers}
