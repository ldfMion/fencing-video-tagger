"""Read the broadcast score bar: hit lamps, scores, clock, period and names.

Lamps are classified on every frame from the colour of the name panels.
Text fields go through OCR (RapidOCR by default), but only when the field's pixels
change, so a 13-minute bout costs about a thousand OCR calls.
"""

from __future__ import annotations

import hashlib
import io
import re
import time
from collections import Counter
from dataclasses import dataclass, field

import cv2
import numpy as np
from PIL import Image

from .templates import Box, OverlayTemplate

LAMP_OFF, LAMP_RED, LAMP_GREEN, LAMP_WHITE = 0, 1, 2, 3
LAMP_NAMES = {LAMP_OFF: None, LAMP_RED: "red", LAMP_GREEN: "green", LAMP_WHITE: "white"}
LIT_FRACTION = 0.5

TEXT_FIELDS = ("clock", "left_score", "right_score", "period")
# Crops are upscaled to this height before OCR.
OCR_TARGET_HEIGHT = 96
# A field is re-read when its mean grey level moves by CHANGE_MEAN, or when
# CHANGE_SHARE of its binarised pixels flip: one digit changing in a wide,
# low-contrast clock crop moves the mean very little. A field whose last read
# did not parse is retried every UNREAD_RETRY_SECONDS (clock and period only).
CHANGE_MEAN = 6.0
CHANGE_SHARE = 0.01
UNREAD_RETRY_SECONDS = 1.0
# Scores are not retried: unread score crops get their value from glyph
# grouping (resolve_scores), and extra reads only add groups.
RETRY_UNREAD_FIELDS = ("clock", "period")
# One line of text: read without text detection, which splits "2:03" at the
# colon. Scores keep detection, which reads digits on coloured panels better.
SINGLE_LINE_FIELDS = ("clock", "period")


def crop(frame: np.ndarray, box: Box) -> np.ndarray:
    x0, y0, x1, y1 = box
    return frame[y0:y1, x0:x1]


def classify_lamp(panel: np.ndarray) -> int:
    hsv = cv2.cvtColor(panel, cv2.COLOR_BGR2HSV)
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    red = (((h < 10) | (h > 170)) & (s > 110) & (v > 110)).mean()
    green = ((h > 40) & (h < 90) & (s > 90) & (v > 70)).mean()
    white = ((s < 50) & (v > 190)).mean()
    best = max((red, LAMP_RED), (green, LAMP_GREEN), (white, LAMP_WHITE))
    return best[1] if best[0] > LIT_FRACTION else LAMP_OFF


class OcrError(RuntimeError):
    pass


class Ocr:
    """Field OCR with a cache keyed on the binarised crop. Backends implement
    `_recognize(bgr_image) -> [(text, left_x)]` and raise OcrError on failure.

    An error is retried, never cached, and raised if it persists, so a
    failure cannot pass for an empty field.
    """

    RETRY_DELAYS = (0.5, 2.0, 5.0, 15.0)
    EMPTY_RETRY_DELAYS = (0.5, 2.0)

    def __init__(self) -> None:
        self._cache: dict[str, str] = {}
        self.calls = 0
        self.retries = 0
        self.empty_after_retries = 0

    def _recognize(self, image: np.ndarray, single_line: bool) -> list[tuple[str, float]]:
        raise NotImplementedError

    def _recognize_with_retry(self, image: np.ndarray, single_line: bool) -> list[tuple[str, float]]:
        for delay in self.RETRY_DELAYS:
            try:
                return self._recognize(image, single_line)
            except OcrError:
                self.retries += 1
                time.sleep(delay)
        return self._recognize(image, single_line)

    def read(
        self, image: np.ndarray, prefixed: bool = False, expect_text: bool | None = None, single_line: bool = False
    ) -> str:
        """OCR a field. `prefixed` draws "NO." before the crop: OCR engines
        skip a lone character but read it as part of a word. `expect_text`
        (default: same as `prefixed`) retries an empty result. `single_line`
        reads the crop as one line of text, without text detection, which can
        split "2:03" at the colon."""
        expect_text = prefixed if expect_text is None else expect_text
        grey = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        _, binary = cv2.threshold(grey, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        key = hashlib.blake2b(binary.tobytes() + bytes([prefixed, single_line]), digest_size=12).hexdigest()
        if key in self._cache:
            return self._cache[key]
        scale = max(1.0, OCR_TARGET_HEIGHT / image.shape[0])
        big = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        if prefixed:
            height = big.shape[0]
            label = np.zeros((height, int(height * 2.6), 3), np.uint8)
            cv2.putText(label, "NO.", (4, int(height * 0.8)), cv2.FONT_HERSHEY_SIMPLEX,
                        height / 40, (255, 255, 255), max(2, height // 20))
            big = np.hstack([label, big])
        # A dark margin keeps the engine from ignoring text that touches the edge.
        big = cv2.copyMakeBorder(big, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=(0, 0, 0))
        results = self._recognize_with_retry(big, single_line)
        # The prefix alone always reads, so nothing at all means the engine
        # gave up on the request rather than that the field is blank.
        for delay in self.EMPTY_RETRY_DELAYS:
            if results or not expect_text:
                break
            self.retries += 1
            time.sleep(delay)
            results = self._recognize_with_retry(big, single_line)
        self.calls += 1
        if not results and expect_text:
            self.empty_after_retries += 1
        text = " ".join(t for t, _ in sorted(results, key=lambda r: r[1])).strip()
        if prefixed:
            text = re.sub(r"^\s*N[O0o]\s*[.．。,]?\s*", "", text)
        self._cache[key] = text
        return text


class RapidOcr(Ocr):
    """PaddleOCR models through onnxruntime on the CPU. The default: it does
    not depend on the Neural Engine, which Vision shares with the CoreML pose
    models and with anything else running on the machine."""

    def __init__(self) -> None:
        super().__init__()
        from rapidocr_onnxruntime import RapidOCR

        self._engine = RapidOCR()

    def _recognize(self, image: np.ndarray, single_line: bool) -> list[tuple[str, float]]:
        try:
            if single_line:
                results, _ = self._engine(image, use_det=False, use_cls=False)
                return [(text, 0.0) for text, _ in (results or []) if text.strip()]
            results, _ = self._engine(image)
        except Exception as error:  # onnxruntime errors have no common base
            raise OcrError(str(error)) from error
        return [(text, float(min(point[0] for point in box))) for box, text, _ in (results or [])]


class VisionOcr(Ocr):
    """Apple Vision, called directly: ocrmac turns request errors into an
    empty result. Vision fails (e5rt errors) whenever it cannot get the
    Neural Engine, e.g. while `track` or a simulator is running."""

    def __init__(self) -> None:
        super().__init__()
        import objc
        import Vision

        self._objc = objc
        self._vision = Vision

    def _recognize(self, image: np.ndarray, single_line: bool) -> list[tuple[str, float]]:
        buffer = io.BytesIO()
        Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB)).save(buffer, format="PNG")
        with self._objc.autorelease_pool():
            request = self._vision.VNRecognizeTextRequest.alloc().init()
            request.setRecognitionLevel_(0)  # accurate
            request.setRecognitionLanguages_(["en-US"])
            handler = self._vision.VNImageRequestHandler.alloc().initWithData_options_(buffer.getvalue(), None)
            outcome = handler.performRequests_error_([request], None)
            ok, error = outcome if isinstance(outcome, tuple) else (bool(outcome), None)
            if not ok or error is not None:
                raise OcrError(str(error))
            return [(r.text(), r.boundingBox().origin.x) for r in (request.results() or [])]


OCR_BACKENDS = {"rapid": RapidOcr, "vision": VisionOcr}


DIGIT_FIXES = str.maketrans({"O": "0", "o": "0", "D": "0", "I": "1", "l": "1", "|": "1", "S": "5", "B": "8"})


# A flagged or footed "1" in the score fonts comes back as T or L.
SCORE_FIXES = str.maketrans({"T": "1", "L": "1"})


def parse_score(text: str) -> int | None:
    digits = re.sub(r"\D", "", text.translate(DIGIT_FIXES).translate(SCORE_FIXES))
    if not digits or len(digits) > 2:
        return None
    value = int(digits)
    return value if value <= 45 else None


def parse_clock(text: str) -> float | None:
    """Remaining time in seconds. m:ss or mm:ss with a colon; under ten
    seconds the broadcasts switch to ss.t / ss.hh, with a dot or comma. Stray
    characters around the time (OCR noise) are ignored."""
    cleaned = text.translate(DIGIT_FIXES)
    match = re.search(r"(\d{1,2})\s*([:;.,])\s*(\d{1,2})", cleaned)
    if not match:
        return None
    whole, separator, fraction = int(match.group(1)), match.group(2), match.group(3)
    if separator in ":;":
        if len(fraction) == 2 and int(fraction) < 60 and whole <= 9:
            return float(whole * 60 + int(fraction))
        return None
    return whole + int(fraction) / 10 ** len(fraction) if whole < 60 else None


def parse_period(text: str) -> str | None:
    cleaned = text.translate(DIGIT_FIXES).lower()
    if "pri" in cleaned or cleaned.strip() in {"p", "ot"}:
        return "priority"
    match = re.search(r"([123])", cleaned)
    return match.group(1) if match else None


PARSERS = {
    "clock": parse_clock,
    "left_score": parse_score,
    "right_score": parse_score,
    "period": parse_period,
}


@dataclass
class FieldReading:
    frame: int
    raw: str
    value: object
    glyph: np.ndarray | None = None  # normalised binarised crop, scores only
    digits: int | None = None  # separate digit blobs in the crop, scores only
    inferred: bool = False  # value filled in from neighbouring scores, not OCR


@dataclass
class OverlayTimeline:
    template: str
    fps: float
    frame_count: int
    width: int
    height: int
    left_lamp: np.ndarray  # int8 per frame
    right_lamp: np.ndarray
    readings: dict[str, list[FieldReading]] = field(default_factory=dict)
    left_name: str | None = None
    right_name: str | None = None
    ocr_calls: int = 0
    ocr_retries: int = 0
    ocr_empty: int = 0  # fields still unread after retries

    def value_at(self, field_name: str, frame: int, after: bool = False) -> object:
        """Last parsed value at or before `frame` (or the first at/after it)."""
        readings = [r for r in self.readings.get(field_name, []) if r.value is not None]
        if after:
            for reading in readings:
                if reading.frame >= frame:
                    return reading.value
            return None
        value = None
        for reading in readings:
            if reading.frame > frame:
                break
            value = reading.value
        return value


def read_overlay(video_path: str, template: OverlayTemplate, progress=None, ocr: str = "rapid") -> OverlayTimeline:
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tpl = template.scaled(width, height)
    ocr = OCR_BACKENDS[ocr]()

    left = np.zeros(frame_count + 64, np.int8)
    right = np.zeros(frame_count + 64, np.int8)
    readings: dict[str, list[FieldReading]] = {name: [] for name in TEXT_FIELDS}
    last_grey: dict[str, np.ndarray] = {}
    ocr_every = max(1, round(fps / 10))
    names_left: Counter[str] = Counter()
    names_right: Counter[str] = Counter()
    name_every = round(fps * 20)

    index = 0
    while True:
        ok = cap.grab()
        if not ok:
            break
        ok, frame = cap.retrieve()
        if not ok:
            break
        left[index] = classify_lamp(crop(frame, tpl.left_lamp))
        right[index] = classify_lamp(crop(frame, tpl.right_lamp))

        if index % ocr_every == 0:
            for name in TEXT_FIELDS:
                region = crop(frame, getattr(tpl, name))
                grey = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY).astype(np.float32)
                binary = cv2.threshold(grey.astype(np.uint8), 0, 1, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
                previous = last_grey.get(name)
                if previous is not None:
                    previous_grey, previous_binary = previous
                    changed = (
                        np.abs(grey - previous_grey).mean() >= CHANGE_MEAN
                        or (binary != previous_binary).mean() >= CHANGE_SHARE
                    )
                    last = readings[name][-1]
                    unread_retry = (
                        name in RETRY_UNREAD_FIELDS
                        and last.value is None
                        and index - last.frame >= UNREAD_RETRY_SECONDS * fps
                    )
                    if not (changed or unread_retry):
                        continue
                last_grey[name] = (grey, binary)
                single = name != "clock"
                raw = ocr.read(region, prefixed=single, expect_text=True, single_line=name in SINGLE_LINE_FIELDS)
                glyph, digits = glyph_signature(region) if name.endswith("score") else (None, None)
                readings[name].append(FieldReading(index, raw, PARSERS[name](raw), glyph, digits))

        # Names: sample sparsely while both lamps are off (lit panels change colours).
        if index % name_every == 0 and left[index] == LAMP_OFF and right[index] == LAMP_OFF:
            names_left[ocr.read(crop(frame, tpl.left_name))] += 1
            names_right[ocr.read(crop(frame, tpl.right_name))] += 1

        if progress and index % 600 == 0:
            progress(index, frame_count)
        index += 1

    cap.release()
    frame_count = index
    clock_reads = readings["clock"]
    if len(clock_reads) > 10 and not any(r.raw for r in clock_reads):
        raise RuntimeError("OCR returned no text for any clock read; re-run the overlay pass")
    for name in ("left_score", "right_score"):
        resolve_scores(readings[name])
    clean_clock(readings["clock"])
    return OverlayTimeline(
        template=template.name,
        fps=fps,
        frame_count=frame_count,
        width=width,
        height=height,
        left_lamp=left[:frame_count],
        right_lamp=right[:frame_count],
        readings=readings,
        left_name=_best_name(names_left),
        right_name=_best_name(names_right),
        ocr_calls=ocr.calls,
        ocr_retries=ocr.retries,
        ocr_empty=ocr.empty_after_retries,
    )


def _best_name(counter: Counter[str]) -> str | None:
    candidates = [(count, text) for text, count in counter.items() if re.search(r"[A-Za-z]{2}", text)]
    return max(candidates)[1] if candidates else None


GLYPH_SIZE = (24, 32)  # width, height
SAME_GLYPH_IOU = 0.88  # overlap of digit pixels for two crops to count as the same number


def glyph_signature(region: np.ndarray) -> tuple[np.ndarray, int]:
    grey = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY)
    _, binary = cv2.threshold(grey, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # Digits are the minority colour; make them white whatever the panel colour.
    if (binary > 0).mean() > 0.5:
        binary = 255 - binary
    # Crop to the digits so the same number lines up wherever it sits in the box.
    ys, xs = np.nonzero(binary)
    if len(xs):
        binary = binary[ys.min(): ys.max() + 1, xs.min(): xs.max() + 1]
    glyph = cv2.resize(binary, GLYPH_SIZE, interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    return glyph, count_digits(binary)


def count_digits(binary: np.ndarray) -> int:
    """Runs of foreground columns at least 2 px wide: one per digit in these fonts."""
    columns = (binary > 0).sum(axis=0) > max(1, binary.shape[0] // 8)
    runs, width = 0, 0
    for filled in list(columns) + [False]:
        if filled:
            width += 1
        else:
            runs += width >= 2
            width = 0
    return runs


def glyph_iou(a: np.ndarray, b: np.ndarray) -> float:
    fa, fb = a > 0.5, b > 0.5
    union = (fa | fb).sum()
    return float((fa & fb).sum() / union) if union else 1.0


def resolve_scores(readings: list[FieldReading]) -> None:
    """Fill in score values OCR could not read.

    Readings are grouped by glyph appearance; a group takes the value OCR
    agrees on most. Groups OCR never read get a value from their neighbours
    in time, since a score moves one point at a time.
    """
    groups: list[list[int]] = []
    centres: list[np.ndarray] = []
    membership = []
    for reading in readings:
        assigned = None
        for g, centre in enumerate(centres):
            if glyph_iou(reading.glyph, centre) > SAME_GLYPH_IOU:
                assigned = g
                break
        if assigned is None:
            centres.append(reading.glyph)
            groups.append([])
            assigned = len(groups) - 1
        groups[assigned].append(len(membership))
        membership.append(assigned)

    group_digits = {
        g: Counter(readings[i].digits for i in members).most_common(1)[0][0] for g, members in enumerate(groups)
    }

    def fits(g: int, value: int) -> bool:
        return value >= 0 and len(str(value)) == group_digits[g]

    labels: dict[int, int] = {}
    for g, members in enumerate(groups):
        votes = Counter(readings[i].value for i in members if readings[i].value is not None)
        if votes:
            labels[g] = votes.most_common(1)[0][0]

    # Sequence of distinct consecutive groups in time.
    sequence = []
    for g in membership:
        if not sequence or sequence[-1] != g:
            sequence.append(g)
    # Breadth-first from the OCR-read positions, so each unknown takes its
    # value from the nearest read score. A group that recurs (e.g. "0" at the
    # start and again after the bar resets) gets the label of its nearest
    # occurrence to an anchor, not of whichever end is visited first.
    frontier = [i for i, g in enumerate(sequence) if g in labels]
    while frontier:
        next_frontier = []
        for i in frontier:
            for j, step in ((i - 1, -1), (i + 1, +1)):
                if 0 <= j < len(sequence) and sequence[j] not in labels:
                    value = labels[sequence[i]] + step
                    if fits(sequence[j], value):
                        labels[sequence[j]] = value
                        next_frontier.append(j)
        frontier = next_frontier
    for reading, g in zip(readings, membership):
        if reading.value is None and g in labels:
            reading.value = labels[g]
            reading.inferred = True
        reading.glyph = None  # not needed after resolution; keeps pickles small


CLOCK_RESET_SECONDS = 30  # a jump up larger than this is a new period, not a misread


def clean_clock(readings: list[FieldReading]) -> None:
    """Fix misreads using the fact that the clock only counts down within a
    period and only jumps up at a period reset.

    - A reading lower than the next one by less than a reset is a misread.
    - A reading far below both neighbours (a dip and straight back up, e.g.
      "1:35" read as "1.35") is a misread too.
    Either way it takes the next reading's value. Walking backwards lets a
    run of misreads resolve in one pass.
    """
    valued = [r for r in readings if r.value is not None]
    for i in range(len(valued) - 2, -1, -1):
        value, later = valued[i].value, valued[i + 1].value
        earlier = valued[i - 1].value if i > 0 else None
        small_rise = later > value and later - value < CLOCK_RESET_SECONDS
        dip = earlier is not None and earlier - value > CLOCK_RESET_SECONDS and later - value > CLOCK_RESET_SECONDS
        if small_rise or dip:
            valued[i].value = later
            valued[i].inferred = True
