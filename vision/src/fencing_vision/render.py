"""Annotated preview clips and stills for checking the detectors by eye.

Draws each fencer's skeleton (left red, right green, as in the app), their
foot point, and a header with the detected event, the overlay read (score,
clock, lamps) and whether the frame is from the main camera.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np

from .pose import SKELETON
from .tracking import foot_point

SIDE_BGR = {0: (60, 60, 230), 1: (80, 200, 80)}  # left red, right green
KEYPOINT_MIN_SCORE = 0.3


class TrackIndex:
    """Look up the tracked pose for a source frame (tracks may skip frames)."""

    def __init__(self, track: dict) -> None:
        self.track = track
        self.frames = track["frames"]

    def at(self, frame: int) -> int | None:
        if len(self.frames) == 0:
            return None
        i = int(np.searchsorted(self.frames, frame))
        candidates = [k for k in (i - 1, i) if 0 <= k < len(self.frames)]
        best = min(candidates, key=lambda k: abs(int(self.frames[k]) - frame))
        stride = int(self.frames[1] - self.frames[0]) if len(self.frames) > 1 else 1
        return best if abs(int(self.frames[best]) - frame) <= stride else None


def draw_pose(image: np.ndarray, track: dict, t: int, smoothed: bool = True) -> None:
    points = track["keypoints_smoothed" if smoothed else "keypoints"][t]
    scores = track["keypoint_scores"][t]
    for side in (0, 1):
        if not track["present"][t, side]:
            continue
        colour = SIDE_BGR[side]
        kp, sc = points[side], scores[side]
        for a, b in SKELETON:
            if sc[a] > KEYPOINT_MIN_SCORE and sc[b] > KEYPOINT_MIN_SCORE:
                cv2.line(image, tuple(map(int, kp[a])), tuple(map(int, kp[b])), colour, 2, cv2.LINE_AA)
        for k in range(len(kp)):
            if sc[k] > KEYPOINT_MIN_SCORE:
                cv2.circle(image, tuple(map(int, kp[k])), 3, colour, -1, cv2.LINE_AA)
        foot = foot_point(kp, sc)
        if foot is not None:
            cv2.drawMarker(image, tuple(map(int, foot)), (255, 255, 255), cv2.MARKER_TILTED_CROSS, 14, 2)


def draw_header(image: np.ndarray, lines: list[tuple[str, tuple[int, int, int]]]) -> None:
    scale = image.shape[0] / 720
    height = int((18 + 26 * len(lines)) * scale)
    overlay = image.copy()
    cv2.rectangle(overlay, (0, 0), (image.shape[1], height), (0, 0, 0), -1)
    cv2.addWeighted(overlay, 0.6, image, 0.4, 0, image)
    for i, (text, colour) in enumerate(lines):
        cv2.putText(image, text, (int(12 * scale), int((30 + 26 * i) * scale)), cv2.FONT_HERSHEY_SIMPLEX,
                    0.7 * scale, colour, max(1, int(2 * scale)), cv2.LINE_AA)


def event_label(event: dict) -> tuple[str, tuple[int, int, int]]:
    side = event.get("side")
    if event["kind"] == "touch":
        colour = SIDE_BGR[0 if side == "L" else 1]
        text = f"TOUCH {side}  {event['scoreBefore']} -> {event['scoreAfter']}"
    else:
        colour = (200, 200, 200)
        text = f"{event['kind'].upper()}"
    lamps = event.get("lamps") or {}
    text += f"   lamps L={lamps.get('left') or '-'} R={lamps.get('right') or '-'}"
    text += f"   clock {event.get('matchClock')} p{event.get('matchPeriod')}"
    return text, colour


def render_clip(
    video: str,
    analysis: dict,
    track: dict | None,
    windows: list[tuple[float, float]],
    out_path: Path,
    reference: list | None = None,
    width: int = 960,
    positions: dict | None = None,
    blades: dict | None = None,
) -> Path:
    """Concatenate the given (start, end) second windows into one H.264 clip.
    With `positions`, a top-down piste strip under the video shows both
    fencers' feet in metres. With `blades` (blade.npz), each detected blade
    is drawn from the guard: solid when its tip was seen, thin otherwise."""
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    src_w, src_h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    height = int(round(src_h * width / src_w / 2) * 2)
    video_height = height
    if positions is not None:
        height += STRIP_HEIGHT
        position_index = {int(f): i for i, f in enumerate(positions["frames"])}
    out_fps = fps if fps <= 30 else fps / 2
    step = 1 if fps <= 30 else 2
    raw_path = out_path.with_suffix(".raw.mp4")
    writer = cv2.VideoWriter(str(raw_path), cv2.VideoWriter_fourcc(*"mp4v"), out_fps, (width, height))
    index = TrackIndex(track) if track is not None else None
    events = analysis["events"]
    main = track["main_shot"] if track is not None else None

    for start, end in windows:
        first, last = int(start * fps), int(end * fps)
        cap.set(cv2.CAP_PROP_POS_FRAMES, first)
        for frame_number in range(first, last):
            ok, frame = cap.read()
            if not ok:
                break
            if (frame_number - first) % step:
                continue
            now = frame_number / fps
            t = index.at(frame_number) if index else None
            if t is not None:
                draw_pose(frame, track, t)
                if blades is not None:
                    draw_blades(frame, blades, t)
            lines = [(f"t={now:7.2f}s  frame {frame_number}", (255, 255, 255))]
            if t is not None:
                shot = "main camera" if main[t] else "other shot / replay"
                lines[0] = (lines[0][0] + f"   {shot}", (255, 255, 255) if main[t] else (0, 200, 255))
            for extension in analysis.get("armExtensions", []):
                if extension["start"] <= now <= extension["end"] + 0.3:
                    side = 0 if extension["fencer"] == "L" else 1
                    lines.append((f"{extension['fencer']}: ARM EXTENDS", SIDE_BGR[side]))
            for movement in analysis.get("movements", []):
                if movement["start"] <= now <= movement["end"] + 0.3:
                    side = 0 if movement["fencer"] == "L" else 1
                    lines.append((f"{movement['fencer']}: {movement['kind'].upper()}", SIDE_BGR[side]))
            recent = [e for e in events if e["time"] <= now < e["time"] + 2.5]
            for event in recent:
                lines.append(event_label(event))
            if reference:
                tags = [r for r in reference if 0 <= now - r.time < 1.5]
                for tag in tags:
                    lines.append((f"YOUR TAG: {tag.side or '-'} {tag.action or ''}", (0, 220, 255)))
            draw_header(frame, lines)
            scaled = cv2.resize(frame, (width, video_height), interpolation=cv2.INTER_AREA)
            if positions is not None:
                i = position_index.get(frame_number)
                feet = None
                if i is not None:
                    feet = (positions["front"][i], positions["back"][i])
                scaled = np.vstack([scaled, piste_strip(width, feet)])
            writer.write(scaled)
        # A short black gap between windows.
        for _ in range(int(out_fps * 0.4)):
            writer.write(np.zeros((height, width, 3), np.uint8))
    writer.release()
    cap.release()
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw_path), "-c:v", "libx264", "-pix_fmt", "yuv420p",
         "-crf", "23", "-movflags", "+faststart", str(out_path)],
        check=True,
    )
    raw_path.unlink()
    return out_path


def draw_blades(image: np.ndarray, blades: dict, t: int) -> None:
    for side in (0, 1):
        if not blades["blade_found"][t, side]:
            continue
        guard = tuple(int(v) for v in blades["blade_guard"][t, side])
        far = tuple(int(v) for v in blades["blade_far"][t, side])
        tip = not np.isnan(blades["blade_tip"][t, side, 0])
        cv2.line(image, guard, far, (0, 255, 255), 3 if tip else 1, cv2.LINE_AA)
        cv2.circle(image, guard, 6, (0, 255, 255), 2, cv2.LINE_AA)


STRIP_HEIGHT = 96
STRIP_RANGE = 9.0  # metres either side of the centre shown in the strip


def piste_strip(width: int, feet) -> np.ndarray:
    """Top-down piste, -9..9 m: warning zones shaded, marks drawn, each
    fencer's back foot (hollow) and front foot (filled)."""
    strip = np.full((STRIP_HEIGHT, width, 3), 30, np.uint8)
    margin = 20

    def px(x: float) -> int:
        return int(margin + (x + STRIP_RANGE) / (2 * STRIP_RANGE) * (width - 2 * margin))

    top, bottom = 22, 58
    cv2.rectangle(strip, (px(-7), top), (px(7), bottom), (90, 140, 90), -1)
    for a, b in ((-7, -5), (5, 7)):
        cv2.rectangle(strip, (px(a), top), (px(b), bottom), (200, 200, 200), -1)
    for mark in (-7, -5, -2, 0, 2, 5, 7):
        cv2.line(strip, (px(mark), top), (px(mark), bottom), (255, 255, 255), 1)
        cv2.putText(strip, f"{mark:+d}" if mark else "0", (px(mark) - 10, top - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (220, 220, 220), 1)
    if feet is None:
        cv2.putText(strip, "no position", (margin, STRIP_HEIGHT - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (160, 160, 160), 1)
        return strip
    front, back = feet
    texts = []
    for side, colour, name in ((0, SIDE_BGR[0], "L"), (1, SIDE_BGR[1], "R")):
        y = top + 10 if side == 0 else bottom - 10
        if not np.isnan(back[side]):
            cv2.circle(strip, (px(float(np.clip(back[side], -STRIP_RANGE, STRIP_RANGE))), y), 7, colour, 2, cv2.LINE_AA)
        if not np.isnan(front[side]):
            cv2.circle(strip, (px(float(np.clip(front[side], -STRIP_RANGE, STRIP_RANGE))), y), 7, colour, -1, cv2.LINE_AA)
            texts.append(f"{name} front {front[side]:+.2f} m")
    if not np.isnan(front).any():
        texts.append(f"gap {front[1] - front[0]:.2f} m")
    cv2.putText(strip, "   ".join(texts), (margin, STRIP_HEIGHT - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (240, 240, 240), 1, cv2.LINE_AA)
    return strip


def render_still(video: str, analysis: dict, track: dict | None, time: float, out_path: Path,
                 caption: str | None = None, width: int = 960) -> Path:
    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    frame_number = int(round(time * fps))
    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_number)
    ok, frame = cap.read()
    cap.release()
    if not ok:
        raise ValueError(f"cannot read frame at {time}s")
    if track is not None:
        t = TrackIndex(track).at(frame_number)
        if t is not None:
            draw_pose(frame, track, t)
    lines = [(caption or f"t={time:.2f}s", (255, 255, 255))]
    draw_header(frame, lines)
    h = int(frame.shape[0] * width / frame.shape[1])
    cv2.imwrite(str(out_path), cv2.resize(frame, (width, h), interpolation=cv2.INTER_AREA))
    return out_path
