"""Turn the overlay timeline into lamp events, touches and halts without a point.

A lamp event starts on the first frame either name panel lights up. The
score bar then decides what it was: a point to one side, or no point
(off-target, right of way to the other fencer, annulled). The clock is frozen
from the lamp until the next "allez", so its reading just after the lamp is
the match clock at the touch.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .overlay import LAMP_NAMES, LAMP_OFF, OverlayTimeline

MERGE_GAP_SECONDS = 0.3
MIN_EVENT_SECONDS = 0.25
STABLE_SCORE_SECONDS = 0.8
SCORE_SEARCH_SECONDS = 45.0
# The foil box locks out 300 ms after the first hit; a second lamp later than
# this (plus broadcast lag) came after the action, e.g. a hit after the halt.
LOCKOUT_SECONDS = 0.4


@dataclass
class LampEvent:
    start_frame: int
    end_frame: int
    left: str | None  # "red" | "white" | None
    right: str | None  # "green" | "white" | None
    left_onset_frame: int | None
    right_onset_frame: int | None


@dataclass
class TouchEvent:
    kind: str  # "touch" | "halt-without-point" | "score-without-lamp"
    frame: int
    time: float
    side: str | None
    lamps: dict
    score_before: tuple[int, int] | None
    score_after: tuple[int, int] | None
    match_clock: str | None
    match_period: str | None
    confidence: float
    notes: list[str] = field(default_factory=list)


def lamp_events(timeline: OverlayTimeline) -> list[LampEvent]:
    lit = (timeline.left_lamp != LAMP_OFF) | (timeline.right_lamp != LAMP_OFF)
    fps = timeline.fps
    runs: list[list[int]] = []
    index = 0
    n = len(lit)
    while index < n:
        if not lit[index]:
            index += 1
            continue
        start = index
        while index < n and lit[index]:
            index += 1
        if runs and start - runs[-1][1] <= MERGE_GAP_SECONDS * fps:
            runs[-1][1] = index
        else:
            runs.append([start, index])

    events = []
    for start, end in runs:
        if (end - start) < MIN_EVENT_SECONDS * fps:
            continue
        events.append(
            LampEvent(
                start_frame=start,
                end_frame=end,
                left=_dominant(timeline.left_lamp[start:end]),
                right=_dominant(timeline.right_lamp[start:end]),
                left_onset_frame=_onset(timeline.left_lamp, start, end),
                right_onset_frame=_onset(timeline.right_lamp, start, end),
            )
        )
    return events


def _dominant(values: np.ndarray) -> str | None:
    lit = values[values != LAMP_OFF]
    if len(lit) == 0:
        return None
    codes, counts = np.unique(lit, return_counts=True)
    return LAMP_NAMES[int(codes[np.argmax(counts)])]


def _onset(values: np.ndarray, start: int, end: int) -> int | None:
    hits = np.flatnonzero(values[start:end] != LAMP_OFF)
    return int(start + hits[0]) if len(hits) else None


def stable_scores(timeline: OverlayTimeline) -> list[tuple[int, tuple[int, int]]]:
    """(frame, (left, right)) whenever the pair changes and holds long enough."""
    min_frames = STABLE_SCORE_SECONDS * timeline.fps
    points = sorted(
        [(r.frame, "L", r.value) for r in timeline.readings["left_score"] if r.value is not None]
        + [(r.frame, "R", r.value) for r in timeline.readings["right_score"] if r.value is not None]
    )
    states: list[tuple[int, tuple[int, int]]] = []
    left = right = None
    for frame, side, value in points:
        if side == "L":
            left = value
        else:
            right = value
        if left is not None and right is not None:
            states.append((frame, (left, right)))
    # Keep a state only if it lasts long enough before the next one.
    stable: list[tuple[int, tuple[int, int]]] = []
    for i, (frame, pair) in enumerate(states):
        next_frame = states[i + 1][0] if i + 1 < len(states) else timeline.frame_count
        if next_frame - frame < min_frames:
            continue
        if stable and stable[-1][1] == pair:
            continue
        stable.append((frame, pair))
    return stable


def score_at(stable: list[tuple[int, tuple[int, int]]], frame: int) -> tuple[int, int] | None:
    current = None
    for change_frame, pair in stable:
        if change_frame > frame:
            break
        current = pair
    return current


def format_clock(seconds: float | None) -> str | None:
    if seconds is None:
        return None
    whole = int(seconds)
    return f"{whole // 60}:{whole % 60:02d}"


VALID_LAMP = {"L": "red", "R": "green"}


def _late_side(event: LampEvent, fps: float) -> str | None:
    """The side whose lamp lit after the lockout, if any: not part of the touch."""
    if event.left_onset_frame is None or event.right_onset_frame is None:
        return None
    gap = (event.right_onset_frame - event.left_onset_frame) / fps
    if abs(gap) <= LOCKOUT_SECONDS:
        return None
    return "right" if gap > 0 else "left"


def _move_reviewed_points(touches: list[TouchEvent]) -> None:
    """Give a late-awarded point back to the lamp that earned it.

    After a video review or a long referee explanation the score can change
    several lamp events later (the panels flash in between). A point needs
    the scorer's valid lamp, so when the score moves to a side whose lamp was
    not valid on that event, the touch belongs to the latest earlier event
    with that side's valid lamp, no score change, and the clock still stopped
    at the same time.
    """
    for i, touch in enumerate(touches):
        if touch.kind != "touch" or touch.side is None:
            continue
        if touch.lamps.get("left" if touch.side == "L" else "right") == VALID_LAMP[touch.side]:
            continue
        for j in range(i - 1, -1, -1):
            earlier = touches[j]
            if earlier.kind != "halt-without-point" or earlier.match_clock != touch.match_clock:
                break
            if earlier.lamps.get("left" if touch.side == "L" else "right") != VALID_LAMP[touch.side]:
                continue
            earlier.kind, earlier.side = "touch", touch.side
            earlier.score_after = touch.score_after
            earlier.confidence = 0.7
            earlier.notes.append(f"point awarded {touch.time - earlier.time:.1f}s later, after a review or discussion")
            touch.kind, touch.side = "halt-without-point", None
            touch.score_before = touch.score_after
            touch.notes = [f"score changed here for the lamp at {earlier.time:.1f}s"]
            break


def detect_touches(timeline: OverlayTimeline) -> tuple[list[TouchEvent], list[LampEvent]]:
    fps = timeline.fps
    events = lamp_events(timeline)
    stable = stable_scores(timeline)
    touches: list[TouchEvent] = []
    claimed_changes: set[int] = set()

    for i, event in enumerate(events):
        next_start = events[i + 1].start_frame if i + 1 < len(events) else timeline.frame_count
        window_end = min(next_start, event.start_frame + int(SCORE_SEARCH_SECONDS * fps))
        before = score_at(stable, event.start_frame - 1)
        after = score_at(stable, window_end - 1)
        for index, (change_frame, _) in enumerate(stable):
            if event.start_frame <= change_frame < window_end:
                claimed_changes.add(index)

        # The clock freezes on the lamp; read it a moment later to skip the
        # frame where the digits may still be changing.
        clock = timeline.value_at("clock", event.start_frame + int(0.5 * fps))
        period = timeline.value_at("period", event.start_frame)
        notes: list[str] = []
        side = None
        confidence = 0.9
        if before is None or after is None:
            kind = "halt-without-point"
            confidence = 0.4
            notes.append("score unreadable around this lamp")
        else:
            delta = (after[0] - before[0], after[1] - before[1])
            if delta == (0, 0):
                kind = "halt-without-point"
            elif delta[0] > 0 and delta[1] == 0:
                kind, side = "touch", "L"
            elif delta[1] > 0 and delta[0] == 0:
                kind, side = "touch", "R"
            elif delta[0] <= 0 and delta[1] <= 0:
                kind = "halt-without-point"
                confidence = 0.5
                notes.append(f"score went down {before} -> {after}: correction or overlay reset")
            else:
                kind = "touch"
                side = "L" if delta[0] > delta[1] else "R" if delta[1] > delta[0] else None
                confidence = 0.5
                notes.append(f"unusual score change {before} -> {after}")
            if side == "L" and event.left in (None, "white"):
                notes.append("left scored but its lamp was not a valid hit")
                confidence = min(confidence, 0.6)
            if side == "R" and event.right in (None, "white"):
                notes.append("right scored but its lamp was not a valid hit")
                confidence = min(confidence, 0.6)

        touches.append(
            TouchEvent(
                kind=kind,
                frame=event.start_frame,
                time=event.start_frame / fps,
                side=side,
                lamps={
                    "left": event.left,
                    "right": event.right,
                    "leftOnset": None if event.left_onset_frame is None else event.left_onset_frame / fps,
                    "rightOnset": None if event.right_onset_frame is None else event.right_onset_frame / fps,
                    "end": event.end_frame / fps,
                    "late": _late_side(event, fps),
                },
                score_before=before,
                score_after=after,
                match_clock=format_clock(clock),
                match_period=period,
                confidence=confidence,
                notes=notes,
            )
        )

    _move_reviewed_points(touches)

    # Score changes no lamp explains: penalty points, corrections, or a lamp we missed.
    previous = None
    for index, (frame, pair) in enumerate(stable):
        if previous is not None and index not in claimed_changes and pair != previous:
            delta = (pair[0] - previous[0], pair[1] - previous[1])
            side = "L" if delta[0] > 0 and delta[1] == 0 else "R" if delta[1] > 0 and delta[0] == 0 else None
            touches.append(
                TouchEvent(
                    kind="score-without-lamp" if side else "score-correction",
                    frame=frame,
                    time=frame / fps,
                    side=side,
                    lamps={},
                    score_before=previous,
                    score_after=pair,
                    match_clock=format_clock(timeline.value_at("clock", frame)),
                    match_period=timeline.value_at("period", frame),
                    confidence=0.5,
                    notes=[f"score changed {previous} -> {pair} with no lamp"],
                )
            )
        previous = pair

    touches.sort(key=lambda t: t.frame)
    return touches, events
