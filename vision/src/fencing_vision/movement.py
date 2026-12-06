"""Footwork from foot positions along the piste: advances, retreats, lunges,
recoveries, flèches and jumps.

Each fencer is handled in their own frame: s is metres towards the opponent
(X for the left fencer, -X for the right one). The front foot is the foot
furthest forward, the back foot the other one. Every foot is split into
moving and planted stretches; movements are read from the order and size
of those stretches:

  advance    front foot forward, then the back foot follows
  retreat    back foot backward, then the front foot follows
  lunge      front foot far forward while the back foot stays planted,
             stance widening a lot
  recovery   after a lunge, the stance narrows again (front foot back, or
             back foot brought forward)
  flèche     the anatomical back foot overtakes the front one while running
             forward (walking also crosses the feet, but slowly)
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

# Durations are in seconds and converted to samples at the track's own rate
# (a bout tracked on every second frame has half the samples per second).
MAX_GAP_SECONDS = 1 / 3  # missing positions interpolated across short gaps
SMOOTH_SECONDS = 1 / 6  # median then mean filter over this long
START_SPEED = 0.65  # m/s: a foot starts moving
KEEP_SPEED = 0.25  # m/s: ...and keeps moving while above this
MIN_SEGMENT_SECONDS = 0.1
MIN_SEGMENT_DISTANCE = 0.05  # m
FOLLOW_SECONDS = 0.2  # the second foot of a step starts within this
TOGETHER_SECONDS = 0.0  # the back foot may start this much before the front one
LUNGE_WIDENING = 0.3  # m of extra stance width...
LUNGE_RISE_SECONDS = 0.7  # ...gained within this
LUNGE_MIN_WIDTH = 1.4  # m, stance width at the end of a lunge
LUNGE_REACH = 0.5  # m of front-foot travel during the widening (an advance moves it ~0.3-0.5)
RECOVERY_NARROWING = 0.35  # m the stance closes again after a lunge
LUNGE_HOLD_SECONDS = 0.2  # back foot catching up sooner than this: a long advance
# Lunges come with the weapon arm extending; with this on, a widening without
# an arm extension (from arm.py) that the back foot then closes is a long
# advance. Off: it did not help against one-to-one labels on either bout.
LUNGE_NEEDS_ARM = False
ARM_BEFORE = 0.3  # s before the lunge starts...
ARM_AFTER = 0.2  # ...to after it peaks, for the extension
FLECHE_SPEED = 2.0  # m/s of the overtaking foot
FLECHE_MAX_SPEED = 9.0  # m/s: faster is a position glitch, not a run
FLECHE_CROSS = 0.15  # m the back foot must get ahead...
FLECHE_MIN_CROSSED_SECONDS = 0.2  # ...for at least this long
FLECHE_MIN_TRAVEL = 0.8  # m the overtaking foot runs


@dataclass
class Segment:
    foot: str  # "front" | "back"
    start: int  # frame index
    end: int
    distance: float  # m, + forward
    peak_speed: float


@dataclass
class Movement:
    fencer: str  # "L" | "R"
    kind: str
    start: float  # s
    end: float
    distance: float  # m travelled by the middle of the feet, + forward
    front_reach: float  # m travelled by the front foot
    peak_speed: float  # m/s, fastest foot
    width_before: float | None
    width_after: float | None


def _samples(seconds: float, rate: float) -> int:
    return max(1, int(round(seconds * rate)))


def _fill_and_smooth(values: np.ndarray, rate: float) -> np.ndarray:
    """Interpolate short NaN gaps, then a median and a mean filter."""
    out = values.astype(float).copy()
    n = len(out)
    known = ~np.isnan(out)
    if known.sum() < 2:
        return out
    idx = np.arange(n)
    filled = np.interp(idx, idx[known], out[known])
    # Only fill short gaps.
    gap = np.zeros(n, int)
    run = 0
    for i in range(n):
        run = run + 1 if not known[i] else 0
        gap[i] = run
    # Gap length per missing frame = length of its run.
    lengths = np.zeros(n, int)
    i = 0
    while i < n:
        if known[i]:
            i += 1
            continue
        j = i
        while j < n and not known[j]:
            j += 1
        lengths[i:j] = j - i
        i = j
    usable = known | ((lengths <= _samples(MAX_GAP_SECONDS, rate)) & (idx > idx[known][0]) & (idx < idx[known][-1]))
    out = np.where(usable, filled, np.nan)
    half = max(1, _samples(SMOOTH_SECONDS, rate) // 2)
    padded = np.pad(out, half, mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * half + 1)
    with np.errstate(all="ignore"):
        median = np.nanmedian(windows, axis=1)
    padded = np.pad(median, half, mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * half + 1)
    with np.errstate(all="ignore"):
        smooth = np.nanmean(windows, axis=1)
    return np.where(usable, smooth, np.nan)


def _segments(position: np.ndarray, fps: float, foot: str) -> list[Segment]:
    velocity = np.gradient(position) * fps
    segments = []
    i, n = 0, len(position)
    while i < n:
        if np.isnan(velocity[i]) or abs(velocity[i]) < START_SPEED:
            i += 1
            continue
        direction = np.sign(velocity[i])
        start = i
        # Walk back to where the foot left the floor.
        while start > 0 and not np.isnan(velocity[start - 1]) and velocity[start - 1] * direction > KEEP_SPEED:
            start -= 1
        end = i
        while end + 1 < n and not np.isnan(velocity[end + 1]) and velocity[end + 1] * direction > KEEP_SPEED:
            end += 1
        distance = position[end] - position[start]
        if end - start + 1 >= _samples(MIN_SEGMENT_SECONDS, fps) and abs(distance) >= MIN_SEGMENT_DISTANCE:
            peak = float(np.nanmax(np.abs(velocity[start: end + 1])))
            segments.append(Segment(foot, start, end, float(distance), peak))
        i = end + 1
    return segments


def detect_movements(positions: dict, fps: float, extensions: list | None = None) -> list[Movement]:
    """fps: the video's frame rate (positions["frames"] are video frame
    numbers, possibly every second one). extensions: arm extensions (arm.Extension or dicts with fencer/start/
    end), used to tell lunges from long advances; None ignores the arm."""
    import warnings

    with warnings.catch_warnings():
        # Long stretches without positions make empty median/max windows.
        warnings.simplefilter("ignore", RuntimeWarning)
        return _detect_movements(positions, fps, extensions)


def _arm_intervals(extensions, name):
    if extensions is None:
        return None
    out = []
    for e in extensions:
        e = e if isinstance(e, dict) else e.__dict__
        if e["fencer"] == name:
            out.append((e["start"], e.get("held_until", e["end"])))
    return out


def _detect_movements(positions: dict, fps: float, extensions=None) -> list[Movement]:
    frames = positions["frames"]
    times = frames / fps
    # Speeds and windows below are per sample, at the rate positions were taken.
    step = float(np.median(np.diff(frames))) if len(frames) > 1 else 1.0
    fps = fps / step
    feet = positions["feet"]  # (n, fencer, anatomical foot)
    movements: list[Movement] = []
    for side, name in ((0, "L"), (1, "R")):
        sign = 1.0 if side == 0 else -1.0
        anatomical = np.stack([_fill_and_smooth(sign * feet[:, side, k], fps) for k in (0, 1)], axis=1)
        with np.errstate(all="ignore"):
            front = np.nanmax(anatomical, axis=1)
            back = np.nanmin(anatomical, axis=1)
        both = ~np.isnan(anatomical).any(axis=1)
        front = np.where(both, front, np.nan)
        back = np.where(both, back, np.nan)
        width = front - back
        middle = (front + back) / 2
        lunges, lunge_frames = _lunges(name, front, back, width, middle, times, fps, _arm_intervals(extensions, name))
        movements.extend(lunges)
        # Steps are read from the foot motion outside lunges and recoveries;
        # a step that runs straight into a lunge keeps its part before it.
        front_segments = _trim(_segments(front, fps, "front"), front, lunge_frames, fps)
        back_segments = _trim(_segments(back, fps, "back"), back, lunge_frames, fps)
        movements.extend(
            _assemble(name, front_segments, back_segments, width, middle, front, times, fps)
        )
        movements.extend(_fleches(name, anatomical, times, fps))
    movements.sort(key=lambda m: (m.start, m.fencer))
    return _drop_overlapped_by_fleche(movements)


def _assemble(name, front_segments, back_segments, width, middle, front, times, fps) -> list[Movement]:
    follow = int(FOLLOW_SECONDS * fps)
    together = int(TOGETHER_SECONDS * fps)
    used_back: set[int] = set()
    out: list[Movement] = []

    def movement(kind, start, end, peak):
        before = width[max(0, start - 2)]
        after = width[min(len(width) - 1, end + 2)]
        return Movement(
            fencer=name,
            kind=kind,
            start=round(float(times[start]), 2),
            end=round(float(times[end]), 2),
            distance=round(float(middle[end] - middle[start]), 2),
            front_reach=round(float(front[end] - front[start]), 2),
            peak_speed=round(peak, 2),
            width_before=None if np.isnan(before) else round(float(before), 2),
            width_after=None if np.isnan(after) else round(float(after), 2),
        )

    for f in front_segments:
        partner = None
        for k, b in enumerate(back_segments):
            if k in used_back or np.sign(b.distance) != np.sign(f.distance):
                continue
            if f.distance > 0 and f.start - together <= b.start <= f.end + follow:
                partner = k
                break
            if f.distance < 0 and b.start <= f.start + together and b.end >= f.start - follow:
                partner = k
                break
        # Both feet moving almost together is still read as a step: in these
        # broadcasts a true jump (balestra) could not be told from a quick
        # step, and blind labels found almost none.
        if f.distance > 0:
            if partner is not None:
                b = back_segments[partner]
                used_back.add(partner)
                out.append(movement("advance", f.start, max(f.end, b.end), max(f.peak_speed, b.peak_speed)))
        else:
            if partner is not None:
                b = back_segments[partner]
                used_back.add(partner)
                out.append(movement("retreat", min(f.start, b.start), max(f.end, b.end), max(f.peak_speed, b.peak_speed)))
    return out


def _movement(name, kind, start, end, times, width, middle, front, peak) -> Movement:
    before = width[max(0, start - 2)]
    after = width[min(len(width) - 1, end + 2)]
    return Movement(
        fencer=name,
        kind=kind,
        start=round(float(times[start]), 2),
        end=round(float(times[end]), 2),
        distance=round(float(middle[end] - middle[start]), 2),
        front_reach=round(float(front[end] - front[start]), 2),
        peak_speed=round(float(peak), 2),
        width_before=None if np.isnan(before) else round(float(before), 2),
        width_after=None if np.isnan(after) else round(float(after), 2),
    )


def _lunges(name, front, back, width, middle, times, fps, arm=None) -> tuple[list[Movement], np.ndarray]:
    """Lunges read from the stance width: a fast widening to a long stance
    while the front foot travels forward. A recovery follows when the
    stance closes again. Returns the movements and a mask of their frames."""
    n = len(width)
    rise = int(LUNGE_RISE_SECONDS * fps)
    front_speed = np.abs(np.gradient(front)) * fps
    back_speed = np.abs(np.gradient(back)) * fps
    mask = np.zeros(n, bool)
    out = []
    t = 1
    while t < n - 1:
        w = width[t]
        if np.isnan(w) or w < LUNGE_MIN_WIDTH or not (w >= width[t - 1] and w >= width[t + 1]):
            t += 1
            continue
        # Extend to the top of the widening (plateaus included).
        peak = t
        while peak + 1 < n and not np.isnan(width[peak + 1]) and width[peak + 1] >= width[peak] - 0.02 and peak - t < rise:
            peak += 1
        window = width[max(0, t - rise): t + 1]
        if np.isnan(window).all():
            t += 1
            continue
        low = max(0, t - rise) + int(np.nanargmin(window))
        if width[peak] - width[low] < LUNGE_WIDENING or front[peak] - front[low] < LUNGE_REACH:
            t += 1
            continue
        # Start: the last moment the stance was still near its lowest width.
        start = low
        while start + 1 < peak and width[start + 1] <= width[low] + 0.05:
            start += 1
        # Recovery: the stance narrows again within a second.
        after = width[peak: min(n, peak + int(1.0 * fps))]
        closes = np.flatnonzero(after <= width[peak] - RECOVERY_NARROWING)
        if len(closes):
            end = peak + int(np.nanargmin(after))  # where the narrowing stops
            first_close = peak + int(closes[0])
            front_back = front[end] - front[peak]
            back_forward = back[end] - back[peak]
            forward_close = back_forward > -front_back
            no_arm = LUNGE_NEEDS_ARM and arm is not None and not any(
                a <= times[peak] + ARM_AFTER and times[start] - ARM_BEFORE <= b for a, b in arm)
            if forward_close and ((first_close - peak) <= int(LUNGE_HOLD_SECONDS * fps) or no_arm):
                # The back foot caught up straight away: a long advance.
                out.append(_movement(name, "advance", start, end, times, width, middle, front,
                                     np.nanmax(np.r_[front_speed[start: end + 1], back_speed[start: end + 1]])))
                mask[start: end + 1] = True
                t = end + 1
                continue
            out.append(_movement(name, "lunge", start, peak, times, width, middle, front,
                                 np.nanmax(front_speed[start: peak + 1])))
            kind = "recovery forward" if forward_close else "recovery backward"
            out.append(_movement(name, kind, peak, end, times, width, middle, front,
                                 np.nanmax(np.r_[front_speed[peak: end + 1], back_speed[peak: end + 1]])))
            mask[start: end + 1] = True
            t = end + 1
        else:
            out.append(_movement(name, "lunge", start, peak, times, width, middle, front,
                                 np.nanmax(front_speed[start: peak + 1])))
            mask[start: peak + 1] = True
            t = peak + 1
    return out, mask


def _trim(segments: list[Segment], position: np.ndarray, blocked: np.ndarray, rate: float) -> list[Segment]:
    """Cut each segment at the first blocked frame; drop what becomes too small."""
    kept = []
    for seg in segments:
        inside = np.flatnonzero(blocked[seg.start: seg.end + 1])
        if len(inside) == 0:
            kept.append(seg)
            continue
        end = seg.start + int(inside[0]) - 1
        if end - seg.start + 1 < _samples(MIN_SEGMENT_SECONDS, rate):
            continue
        distance = float(position[end] - position[seg.start])
        if abs(distance) >= MIN_SEGMENT_DISTANCE and np.sign(distance) == np.sign(seg.distance):
            kept.append(Segment(seg.foot, seg.start, end, distance, seg.peak_speed))
    return kept


def _fleches(name, anatomical, times, fps) -> list[Movement]:
    """The anatomical back foot running past the front foot."""
    a, b = anatomical[:, 0], anatomical[:, 1]
    known = ~np.isnan(a) & ~np.isnan(b)
    if known.sum() < 10:
        return []
    lead = 0 if np.nanmedian(a[known] - b[known]) > 0 else 1
    lead_s, trail_s = anatomical[:, lead], anatomical[:, 1 - lead]
    trail_speed = np.gradient(trail_s) * fps
    ahead = (trail_s - lead_s) > FLECHE_CROSS
    out = []
    i, n = 0, len(times)
    while i < n:
        if not (ahead[i] and trail_speed[i] > FLECHE_SPEED):
            i += 1
            continue
        start = i
        while start > 0 and trail_speed[start - 1] > KEEP_SPEED:
            start -= 1
        end = i
        while end + 1 < n and (trail_speed[end + 1] > KEEP_SPEED or ahead[end + 1]) and end - i < int(1.5 * fps):
            end += 1
        # A pose left/right mix-up also puts the "back" foot ahead, but in a
        # single frame and without the foot travelling: require a sustained
        # crossing and a real run.
        crossed_frames = int(ahead[start: end + 1].sum())
        travel = trail_s[end] - trail_s[start] if not np.isnan(trail_s[[start, end]]).any() else 0.0
        too_fast = np.nanmax(trail_speed[start: end + 1]) > FLECHE_MAX_SPEED
        if crossed_frames < int(FLECHE_MIN_CROSSED_SECONDS * fps) or travel < FLECHE_MIN_TRAVEL or too_fast:
            i = end + 1
            continue
        middle = (lead_s + trail_s) / 2
        out.append(
            Movement(
                fencer=name,
                kind="fleche",
                start=round(float(times[start]), 2),
                end=round(float(times[end]), 2),
                distance=round(float(middle[end] - middle[start]), 2) if not np.isnan(middle[[start, end]]).any() else 0.0,
                front_reach=round(float(np.nanmax(trail_s[start: end + 1]) - lead_s[start]), 2) if not np.isnan(lead_s[start]) else 0.0,
                peak_speed=round(float(np.nanmax(trail_speed[start: end + 1])), 2),
                width_before=None,
                width_after=None,
            )
        )
        i = end + 1
    return out


def _drop_overlapped_by_fleche(movements: list[Movement]) -> list[Movement]:
    fleches = [m for m in movements if m.kind == "fleche"]
    kept = []
    for m in movements:
        if m.kind != "fleche" and any(
            f.fencer == m.fencer and m.start < f.end and f.start < m.end for f in fleches
        ):
            continue
        kept.append(m)
    return kept


def movements_json(movements: list[Movement]) -> list[dict]:
    return [asdict(m) for m in movements]


def fencing_intervals(clock_readings: list[dict], events: list[dict], lead_in: float = 0.3,
                      tail: float = 0.3) -> list[tuple[float, float]]:
    """Stretches of actual fencing: from each restart ("allez", the clock
    starting) to the next lamp. Walking back to the lines between points is
    not footwork."""
    from .positions import restarts

    starts = restarts(clock_readings)
    lamps = sorted(e["time"] for e in events if e.get("lamps"))
    intervals = []
    for start in starts:
        # The restart lies in the second before the clock's first change.
        begin = start - 1.0 - lead_in
        following = [lamp for lamp in lamps if lamp > start - 1.0]
        end = following[0] + tail if following else start + 60.0
        if intervals and begin < intervals[-1][1]:
            intervals[-1] = (intervals[-1][0], max(intervals[-1][1], end))
        else:
            intervals.append((begin, end))
    return intervals


def during(movements: list[Movement], intervals: list[tuple[float, float]]) -> list[Movement]:
    return [m for m in movements if any(a <= m.start and m.end <= b + 0.5 for a, b in intervals)]
