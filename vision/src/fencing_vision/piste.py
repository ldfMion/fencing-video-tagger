"""Register each frame to the piste: image pixels -> metres along the piste.

A foil piste is 14 m between the rear-limit lines, marked with a dashed
centre line (0 m), solid on-guard lines (±2 m) and a coloured last 2 m before
each rear limit (±5 m to ±7 m). Per frame:

  1. find the piste the fencers stand on and fit its near and far long edges;
  2. find lines across it (painted lines and colour boundaries) and classify
     them as dashed, solid or boundary;
  3. decide which mark each line is: every assignment of lines to marks
     implies a projective map along the piste, scored on painted lines,
     warning-zone colour and the fencers' size;
  4. keep the best few readings. X is metres along the piste, 0 at the
     centre, negative towards the left of the screen; a point is carried to
     the far edge through the lines' vanishing point, then mapped.

Over the whole video, `smooth_registration` picks one consistent reading per
frame, and positions.py carries trusted readings to every frame through the
camera motion (motion.py).
"""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

WORK_WIDTH = 1280  # frames are processed at this width
FENCER_HEIGHT_M = 1.6  # box height of a fencer on guard, roughly
SCALE_SLACK = 1.4
ZONE_WEIGHT = 6.0
BOUNDARY_CONTRAST = 0.5
MAX_VISIBLE_X = 11.0  # rear limit 7 m + run-off and end pieces
TOP_HYPOTHESES = 5
HATCH_DENSITY = 0.3
DEBUG_HYPOTHESES: list | None = None  # set to [] to collect every scored hypothesis
MIN_FORESHORTENING = 0.25  # oblique views shrink the piste, but not below this


@dataclass(frozen=True)
class PisteStyle:
    """Colours of one venue's piste."""

    name: str
    # HSV ranges (OpenCV: H 0-180) of the playing surface, any of these.
    surface: tuple[tuple[tuple[int, int], tuple[int, int], tuple[int, int]], ...]
    # Painted lines across the piste.
    line: tuple[tuple[int, int], tuple[int, int], tuple[int, int]]
    # Colour of the last 2 m before each rear limit (warning zone).
    warning: tuple[tuple[int, int], tuple[int, int], tuple[int, int]]
    # Share of warning-colour pixels in a warning zone (solid paint ~0.8,
    # hatching ~0.35).
    warning_fill: float
    # White lines look like fencing kit: mask whole fencers, not just bodies.
    lines_look_like_kit: bool
    # Beyond the rear limits: (from, to) in |metres| painted in the warning
    # colour or not. Distances not listed are not scored.
    runoff: tuple[tuple[float, float, bool], ...] = ()


PAN_AM_2026 = PisteStyle(
    name="pan-am-2026",
    surface=(((40, 95), (40, 255), (90, 255)), ((0, 180), (0, 40), (170, 255))),
    line=((0, 180), (0, 45), (200, 255)),
    warning=((0, 180), (0, 40), (170, 255)),
    warning_fill=0.7,
    lines_look_like_kit=True,
    # Measured on registered frames: 1 m of green, then a white end piece.
    runoff=((7.0, 8.0, False), (8.0, 9.0, True)),
)
WORLDS_2026 = PisteStyle(
    name="worlds-2026",
    surface=(((0, 180), (0, 60), (110, 255)),),
    line=((100, 130), (70, 255), (120, 255)),
    warning=((100, 130), (70, 255), (120, 255)),
    warning_fill=0.3,
    lines_look_like_kit=False,
    # Grey surface continues ~1.5 m past the hatched warning zone.
    runoff=((7.0, 8.5, False),),
)
STYLES = {"fencingtv-pan-am-2026": PAN_AM_2026, "fencingtv-worlds-2026": WORLDS_2026}


def in_range(hsv: np.ndarray, ranges) -> np.ndarray:
    (h0, h1), (s0, s1), (v0, v1) = ranges
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    return (h >= h0) & (h <= h1) & (s >= s0) & (s <= s1) & (v >= v0) & (v <= v1)


def surface_mask(hsv: np.ndarray, style: PisteStyle) -> np.ndarray:
    mask = np.zeros(hsv.shape[:2], bool)
    for ranges in style.surface:
        mask |= in_range(hsv, ranges)
    return mask


# --- lines as homogeneous 3-vectors ---------------------------------------


def cross3(a, b) -> np.ndarray:
    """Cross product of two 3-vectors (np.cross is slow for single vectors)."""
    return np.array([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])


def line_through(p: np.ndarray, q: np.ndarray) -> np.ndarray:
    line = cross3((p[0], p[1], 1.0), (q[0], q[1], 1.0))
    return line / np.hypot(line[0], line[1])


def intersect(a: np.ndarray, b: np.ndarray) -> np.ndarray | None:
    point = cross3(a, b)
    if abs(point[2]) < 1e-9:
        return None
    return point[:2] / point[2]


def fit_line_ransac(points: np.ndarray, threshold: float, iterations: int = 300, rng=None) -> tuple[np.ndarray, np.ndarray] | None:
    """Robust line fit; returns (line, inlier mask)."""
    if len(points) < 10:
        return None
    rng = rng or np.random.default_rng(0)
    best, best_count = None, 0
    homogeneous = np.c_[points, np.ones(len(points))]
    for _ in range(iterations):
        i, j = rng.choice(len(points), 2, replace=False)
        if np.linalg.norm(points[i] - points[j]) < 20:
            continue
        line = line_through(points[i], points[j])
        inliers = np.abs(homogeneous @ line) < threshold
        count = int(inliers.sum())
        if count > best_count:
            best, best_count = inliers, count
    if best is None:
        return None
    # Refine with total least squares on the inliers.
    pts = points[best]
    centre = pts.mean(axis=0)
    _, _, vt = np.linalg.svd(pts - centre)
    direction = vt[0]
    line = line_through(centre, centre + direction)
    inliers = np.abs(homogeneous @ line) < threshold
    return line, inliers


@dataclass
class Edges:
    near: np.ndarray | None  # line, lower in the image; None when hidden
    far: np.ndarray
    near_support: float  # share of sampled columns that agree with the line
    far_support: float


def find_edges(mask: np.ndarray, feet: list[np.ndarray], bottom_limit: int | None = None,
               hidden: np.ndarray | None = None) -> Edges | None:
    """Near and far long edges of the piste the fencers stand on. Boundary
    points on the frame border or at the score bar (`bottom_limit`) are not
    edges and are dropped, so a hidden edge comes back as None. So are points
    touching `hidden` pixels (cut-out fencers): the edge there is unknown."""
    mask_u8 = mask.astype(np.uint8)
    mask_u8 = cv2.morphologyEx(mask_u8, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask_u8, connectivity=8)
    if count <= 1:
        return None
    h, w = mask.shape
    chosen = None
    for foot in feet:
        x, y = int(np.clip(foot[0], 0, w - 1)), int(np.clip(foot[1], 0, h - 1))
        # The foot itself is not piste-coloured: look just below and around it.
        window = labels[min(h - 1, y): min(h, y + 12), max(0, x - 15): min(w, x + 15)]
        values = window[window > 0]
        if len(values):
            chosen = int(np.bincount(values).argmax())
            break
    if chosen is None:
        # Largest component in the lower half of the frame.
        areas = [(stats[k, cv2.CC_STAT_AREA], k) for k in range(1, count) if stats[k, cv2.CC_STAT_TOP] + stats[k, cv2.CC_STAT_HEIGHT] > h / 2]
        if not areas:
            return None
        chosen = max(areas)[1]
    component = labels == chosen
    columns = np.arange(0, w, 4)
    limit = (h - 1) if bottom_limit is None else min(h - 1, bottom_limit)
    tops, bottoms = [], []
    for x in columns:
        ys = np.flatnonzero(component[:limit, x])
        if len(ys) < 3:
            continue
        top, bottom = ys[0], ys[-1]
        if top > 2 and (hidden is None or not hidden[max(0, top - 3): top, x].any()):
            tops.append((x, top))
        if bottom < limit - 3 and (hidden is None or not hidden[bottom + 1: bottom + 4, x].any()):
            bottoms.append((x, bottom))
    near = fit_line_ransac(np.array(bottoms, float), threshold=3.0) if len(bottoms) >= 20 else None
    far = fit_line_ransac(np.array(tops, float), threshold=3.0) if len(tops) >= 20 else None
    if far is None:
        return None
    return Edges(
        near=None if near is None else near[0],
        far=far[0],
        near_support=0.0 if near is None else float(near[1].sum() / max(len(columns), 1)),
        far_support=float(far[1].sum() / max(len(columns), 1)),
    )


# --- lines across the piste -------------------------------------------------

MARKS = (-7.0, -5.0, -2.0, 0.0, 2.0, 5.0, 7.0)
MARK_KIND = {-7.0: "boundary", -5.0: "boundary", -2.0: "solid", 0.0: "dashed", 2.0: "solid", 5.0: "boundary", 7.0: "boundary"}
# Zones along the piste: True inside the warning zone (last 2 m).
def in_warning_zone(x: np.ndarray) -> np.ndarray:
    return (np.abs(x) >= 5.0) & (np.abs(x) <= 7.0)


def thin_line_mask(hsv: np.ndarray, style: PisteStyle) -> np.ndarray:
    """Line-coloured pixels in thin structures; large painted areas removed."""
    mask = in_range(hsv, style.line).astype(np.uint8)
    opened = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23)))
    return (mask & (1 - opened)).astype(bool)


@dataclass
class CrossLine:
    line: np.ndarray
    u: float  # x of its intersection with the far edge
    length: float  # total supporting segment length, px
    coverage: float  # share of the line (inside the band) on line-coloured pixels
    runs: int  # number of separate painted runs along it (dashes)
    far_point: np.ndarray | None = None  # cached for vanishing-point search
    middle: np.ndarray | None = None
    # Difference in warning-zone colour between the two sides of the line:
    # high at the edge of a rear zone, low at a painted line.
    side_contrast: float = 0.0

    @property
    def kind(self) -> str:
        if self.side_contrast >= BOUNDARY_CONTRAST:
            return "boundary"
        if self.runs >= 4 and 0.25 <= self.coverage <= 0.8:
            return "dashed"
        if self.coverage >= 0.6:
            return "solid"
        return "boundary"


def _side_sign(line: np.ndarray, point) -> float:
    return float(np.sign(line[0] * point[0] + line[1] * point[1] + line[2]))


def band_mask(shape, edges: Edges, bottom: int) -> np.ndarray:
    """Pixels between the far edge and the near edge (or the score bar)."""
    h, w = shape
    ys, xs = np.mgrid[0:h, 0:w]
    far = edges.far
    below = _side_sign(far, (w / 2, h - 1))
    mask = (far[0] * xs + far[1] * ys + far[2]) * below > -2
    if edges.near is not None:
        near = edges.near
        above = _side_sign(near, (w / 2, 0))
        mask &= (near[0] * xs + near[1] * ys + near[2]) * above > -2
    mask &= ys < bottom
    return mask


def lower_reference(edges: Edges, bottom: int) -> np.ndarray:
    return edges.near if edges.near is not None else np.array([0.0, 1.0, -(bottom - 1.0)])


def find_cross_lines(thin: np.ndarray, band: np.ndarray, edges: Edges, bottom: int) -> list[CrossLine]:
    h, w = thin.shape
    t = (thin & band).astype(np.uint8) * 255
    segments = cv2.HoughLinesP(t, 1, np.pi / 180, threshold=20, minLineLength=20, maxLineGap=30)
    if segments is None:
        return []
    far_direction = np.array([edges.far[1], -edges.far[0]])
    reference = lower_reference(edges, bottom)
    candidates = []
    for x0, y0, x1, y1 in segments.reshape(-1, 4):
        d = np.array([x1 - x0, y1 - y0], float)
        d /= np.linalg.norm(d)
        if abs(d @ far_direction) > np.cos(np.radians(20)):
            continue  # runs along the piste: an edge or a border line
        line = line_through(np.array([x0, y0], float), np.array([x1, y1], float))
        a, b = intersect(line, edges.far), intersect(line, reference)
        if a is None or b is None:
            continue
        candidates.append((a, b, (x0, y0, x1, y1), float(np.hypot(x1 - x0, y1 - y0))))
    # Two segments are the same line when they cross both the far edge and the
    # lower reference at nearly the same points.
    clusters: list[list] = []
    for candidate in sorted(candidates, key=lambda c: c[0][0]):
        for cluster in clusters:
            a, b = cluster[0][0], cluster[0][1]
            if np.linalg.norm(a - candidate[0]) < 18 and np.linalg.norm(b - candidate[1]) < 18:
                cluster.append(candidate)
                break
        else:
            clusters.append([candidate])
    lines = []
    for cluster in clusters:
        points = np.array([p for c in cluster for p in ((c[2][0], c[2][1]), (c[2][2], c[2][3]))], float)
        centre = points.mean(axis=0)
        _, _, vt = np.linalg.svd(points - centre)
        line = line_through(centre, centre + vt[0])
        coverage, runs = _coverage(thin, line, edges, bottom)
        far_point = intersect(line, edges.far)
        if far_point is None:
            continue
        lines.append(CrossLine(line=line, u=float(far_point[0]), length=sum(c[3] for c in cluster), coverage=coverage, runs=runs))
    return lines


def _coverage(thin: np.ndarray, line: np.ndarray, edges: Edges, bottom: int) -> tuple[float, int]:
    h, w = thin.shape
    a, b = intersect(line, edges.far), intersect(line, lower_reference(edges, bottom))
    if a is None or b is None:
        return 0.0, 0
    n = int(np.linalg.norm(b - a))
    if n < 5:
        return 0.0, 0
    hits = []
    for k in range(n):
        p = a + (b - a) * k / n
        x, y = int(round(p[0])), int(round(p[1]))
        if 0 <= x < w and 0 <= y < h:
            hits.append(bool(thin[max(0, y - 2): y + 3, max(0, x - 3): x + 4].any()))
    if not hits:
        return 0.0, 0
    hits_array = np.array(hits, int)
    runs = int(np.count_nonzero(np.diff(hits_array) == 1) + hits_array[0])
    return float(hits_array.mean()), runs


def vanishing_point(lines: list[CrossLine], edges: Edges, bottom: int, tolerance: float = 8.0) -> tuple[np.ndarray, list[int]] | None:
    """Common point of the lines across the piste (homogeneous, may be at
    infinity) and the indices of the lines that agree with it: carried
    through V from its middle, a line must reach the far edge within
    `tolerance` pixels of where it actually crosses it."""
    if len(lines) < 2:
        return None
    best, best_score = None, -1.0
    for i in range(len(lines)):
        for j in range(i + 1, len(lines)):
            v = cross3(lines[i].line, lines[j].line)
            if np.linalg.norm(v) < 1e-12:
                continue
            v = v / np.linalg.norm(v)
            agree = [k for k, l in enumerate(lines) if _far_miss(l, v, edges, bottom) < tolerance]
            score = sum(lines[k].length for k in agree)
            if len(agree) >= 2 and score > best_score:
                best, best_score = (v, agree), score
    if best is None:
        return None
    # Least-squares V over the agreeing lines.
    v, agree = best
    stacked = np.array([lines[k].line for k in agree])
    _, _, vt = np.linalg.svd(stacked)
    refined = vt[-1] / np.linalg.norm(vt[-1])
    agree_refined = [k for k, l in enumerate(lines) if _far_miss(l, refined, edges, bottom) < tolerance]
    if len(agree_refined) >= len(agree):
        return refined, agree_refined
    return v, agree


def _far_miss(line: CrossLine, v: np.ndarray, edges: Edges, bottom: int) -> float:
    if line.far_point is None or line.middle is None:
        far_point = intersect(line.line, edges.far)
        low_point = intersect(line.line, lower_reference(edges, bottom))
        if far_point is None or low_point is None:
            return np.inf
        line.far_point, line.middle = far_point, (far_point + low_point) / 2
    far_point, middle = line.far_point, line.middle
    through = cross3((middle[0], middle[1], 1.0), v)
    if np.linalg.norm(through[:2]) < 1e-12:
        return np.inf
    reached = intersect(through, edges.far)
    return np.inf if reached is None else float(np.linalg.norm(reached - far_point))


# --- position along the piste ------------------------------------------------


@dataclass
class AxisMap:
    """Image point -> metres along the piste, for one frame.

    A point is carried along its cross line (through the vanishing point V)
    to the far edge; its position u along the far edge maps to metres by a
    1D projective map X = (p0 u + p1) / (p2 u + p3).
    """

    far: np.ndarray
    vanishing: np.ndarray  # homogeneous
    params: np.ndarray  # p0..p3
    origin: np.ndarray  # point on the far edge where u = 0
    direction: np.ndarray  # unit vector along the far edge, pointing right
    score: float = 0.0
    matched: dict = field(default_factory=dict)  # mark -> u
    # Other readings of the same lines, best first: (params, score).
    alternatives: list = field(default_factory=list)

    def u_of(self, point) -> float | None:
        line = np.cross([point[0], point[1], 1.0], self.vanishing)
        if np.linalg.norm(line[:2]) < 1e-12:
            return None
        q = intersect(line / np.linalg.norm(line[:2]), self.far)
        return None if q is None else float((q - self.origin) @ self.direction)

    def x_of_u(self, u: float) -> float:
        p0, p1, p2, p3 = self.params
        return float((p0 * u + p1) / (p2 * u + p3))

    def u_of_x(self, x: float) -> float:
        p0, p1, p2, p3 = self.params
        return float((p3 * x - p1) / (p0 - p2 * x))

    def x_of(self, point) -> float | None:
        u = self.u_of(point)
        return None if u is None else self.x_of_u(u)

    def far_point(self, x: float) -> np.ndarray:
        return self.origin + self.u_of_x(x) * self.direction


def fit_projective_1d(us: np.ndarray, xs: np.ndarray, u_infinity: float | None = None) -> np.ndarray | None:
    rows = [[u, 1.0, -x * u, -x] for u, x in zip(us, xs)]
    if u_infinity is not None:
        rows.append([0.0, 0.0, 10.0 * u_infinity / max(1.0, abs(u_infinity)), 10.0 / max(1.0, abs(u_infinity))])
    a = np.array(rows, float)
    if len(a) < 3:
        return None
    _, _, vt = np.linalg.svd(a)
    params = vt[-1]
    return params if abs(params).max() > 0 else None


@dataclass
class FrameEvidence:
    """What one frame shows, at working scale (for scoring and debugging)."""

    scale: float
    edges: Edges | None = None
    lines: list[CrossLine] = field(default_factory=list)
    consistent: list[int] = field(default_factory=list)
    vanishing: np.ndarray | None = None
    sample_u: np.ndarray | None = None
    sample_warning: np.ndarray | None = None


def along_piste_density(mask: np.ndarray) -> np.ndarray:
    """Share of `mask` pixels in a window long along the piste (roughly
    horizontal in broadcast views) and short across it. A painted line
    across the piste is narrow in this window (~0.15); paint or hatching
    covering an area is not."""
    return cv2.blur(mask.astype(np.float32), (101, 5))


def warning_mask(hsv: np.ndarray, style: PisteStyle) -> np.ndarray:
    """Warning-zone colour where it is dense: solid paint or hatching, not a
    single painted line."""
    colour = in_range(hsv, style.warning)
    return colour & (along_piste_density(colour) >= 0.7 * style.warning_fill)


def register_frame(
    frame: np.ndarray,
    style: PisteStyle,
    fencer_boxes: list[np.ndarray],
    bar_top: float,
    previous: AxisMap | None = None,
    continuity_bonus: bool = True,
) -> tuple[AxisMap | None, FrameEvidence]:
    """`previous` supplies the vanishing point when too few lines are seen,
    and (with `continuity_bonus`) favours readings close to it."""
    scale = WORK_WIDTH / frame.shape[1]
    image = cv2.resize(frame, (WORK_WIDTH, int(round(frame.shape[0] * scale))), interpolation=cv2.INTER_AREA)
    h, w = image.shape[:2]
    bottom = int(bar_top * scale) - 2
    boxes = [np.asarray(b, float) * scale for b in fencer_boxes]
    feet = [np.array([(b[0] + b[2]) / 2, b[3]]) for b in boxes]
    evidence = FrameEvidence(scale=scale)

    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    surface = surface_mask(hsv, style)
    # Fencers in white join the piste to its surroundings in the colour mask;
    # cut them out (feet excepted, which pick the piste) before finding edges.
    cut = np.zeros((h, w), bool)
    for b in boxes:
        cut[max(0, int(b[1])): max(0, int(b[3] - 0.1 * (b[3] - b[1]))), max(0, int(b[0])): int(b[2])] = True
    surface &= ~cut
    edges = find_edges(surface, feet, bottom_limit=bottom, hidden=cut)
    evidence.edges = edges
    if edges is None:
        return None, evidence

    thin = thin_line_mask(hsv, style)
    people = np.zeros((h, w), bool)  # whole fencer, for colour sampling
    bodies = np.zeros((h, w), bool)  # above the knees, for line detection:
    for b in boxes:  # lines stay visible between the legs
        pad_x, pad_y = 0.15 * (b[2] - b[0]), 0.05 * (b[3] - b[1])
        x0, x1 = max(0, int(b[0] - pad_x)), int(b[2] + pad_x)
        people[max(0, int(b[1] - pad_y)): int(b[3] + pad_y), x0:x1] = True
        bodies[max(0, int(b[1] - pad_y)): int(b[1] + 0.7 * (b[3] - b[1])), x0:x1] = True
    thin_visible = thin & ~(people if style.lines_look_like_kit else bodies)
    if style.warning == style.line:
        # Hatched warning zones are dense with line colour; their stripes are
        # not marks (the zone itself is scored by colour).
        thin_visible &= along_piste_density(in_range(hsv, style.line)) < HATCH_DENSITY
    band = band_mask((h, w), edges, bottom)
    lines = find_cross_lines(thin_visible, band, edges, bottom)
    warning = warning_mask(hsv, style)
    for line in lines:
        line.side_contrast = _side_contrast(line, warning, band & ~people, edges, bottom)
    evidence.lines = lines
    found = vanishing_point(lines, edges, bottom)
    if found is None:
        if previous is None or len(lines) == 0:
            return None, evidence
        vanishing, consistent = previous.vanishing, [
            k for k, l in enumerate(lines) if _far_miss(l, previous.vanishing, edges, bottom) < 12.0
        ]
    else:
        vanishing, consistent = found
        if abs(vanishing[2]) > 1e-9:
            # Lines across the piste converge away from the camera: beyond the far edge.
            point = vanishing[:2] / vanishing[2]
            if _side_sign(edges.far, point) == _side_sign(edges.far, (w / 2, h - 1)):
                return None, evidence
    consistent = _merge_duplicates(lines, consistent, edges)
    evidence.vanishing, evidence.consistent = vanishing, consistent

    origin = intersect(edges.far, np.array([1.0, 0.0, 0.0]))
    if origin is None:
        return None, evidence
    direction = np.array([edges.far[1], -edges.far[0]])
    direction = direction if direction[0] >= 0 else -direction
    axis = AxisMap(far=edges.far, vanishing=vanishing, params=np.zeros(4), origin=origin, direction=direction)

    # Evidence sampled over the visible piste, away from its edges (edge
    # lighting and border lines are not zone colour).
    inner = cv2.erode(band.astype(np.uint8), np.ones((15, 15), np.uint8)).astype(bool)
    ys, xs = np.mgrid[0:h:6, 0:w:6]
    # Only piste-coloured pixels: past the end of the piste the band runs
    # onto the floor, which says nothing about the marks.
    on_piste = cv2.dilate(surface_mask(hsv, style).astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool)
    keep = inner[ys, xs] & ~people[ys, xs] & on_piste[ys, xs]
    points = np.c_[xs[keep], ys[keep]].astype(float)
    if len(points) < 50:
        return None, evidence
    sample_u = _u_many(axis, points)
    warn = warning_mask(hsv, style)[ys[keep], xs[keep]]
    ok = np.isfinite(sample_u)
    evidence.sample_u, evidence.sample_warning = sample_u[ok], warn[ok]

    line_u = np.array([(intersect(lines[k].line, edges.far) - origin) @ direction for k in consistent])
    kinds = [lines[k].kind for k in consistent]
    u_infinity = None
    if edges.near is not None:
        corner = np.cross(edges.far, edges.near)
        if abs(corner[2]) > 1e-9:
            u_infinity = float((corner[:2] / corner[2] - origin) @ direction)
        else:
            u_infinity = np.inf

    # Scale bound from the fencers: along the piste a metre cannot cover more
    # pixels than a metre of height does on a fencer standing there.
    scale_checks = []
    for b, foot in zip(boxes, feet):
        u_foot = _u_many(axis, foot[None])[0]
        if np.isfinite(u_foot):
            scale_checks.append((u_foot, (b[3] - b[1]) / FENCER_HEIGHT_M))
    rows, cols = np.nonzero((people & band)[::4, ::4])
    occluded_u = _u_many(axis, np.c_[cols * 4, rows * 4].astype(float)) if len(rows) else np.zeros(0)
    best = _best_hypothesis(line_u, kinds, u_infinity, evidence, w, previous if continuity_bonus else None,
                            scale_checks, style.warning_fill, occluded_u, style.runoff)
    if best is None:
        return None, evidence
    params, score, matched = best[0]
    axis.params, axis.score, axis.matched = params, score, matched
    axis.alternatives = [(p, sc) for p, sc, _ in best]
    return axis, evidence


def _side_contrast(line: CrossLine, warning: np.ndarray, valid: np.ndarray, edges: Edges, bottom: int,
                   offset: float = 14.0) -> float:
    """|warning share on one side - the other|, sampled just off the line
    along the piste direction."""
    a, b = intersect(line.line, edges.far), intersect(line.line, lower_reference(edges, bottom))
    if a is None or b is None:
        return 0.0
    h, w = warning.shape
    direction = np.array([edges.far[1], -edges.far[0]])
    direction /= np.linalg.norm(direction)
    sides = [[], []]
    for k in np.linspace(0.1, 0.9, 25):
        p = a + (b - a) * k
        for i, sign in enumerate((-1, 1)):
            x, y = (p + sign * offset * direction).astype(int)
            if 0 <= x < w and 0 <= y < h and valid[y, x]:
                sides[i].append(warning[y, x])
    if min(len(sides[0]), len(sides[1])) < 5:
        return 0.0
    return float(abs(np.mean(sides[0]) - np.mean(sides[1])))


def _merge_duplicates(lines: list[CrossLine], indices: list[int], edges: Edges, gap: float = 12.0) -> list[int]:
    """One line can be detected twice (its two painted borders): keep the
    longer of any two that cross the far edge within `gap` pixels."""
    kept: list[int] = []
    for k in sorted(indices, key=lambda k: -lines[k].length):
        point = intersect(lines[k].line, edges.far)
        if point is None:
            continue
        if all(np.linalg.norm(point - intersect(lines[j].line, edges.far)) >= gap for j in kept):
            kept.append(k)
    return sorted(kept, key=lambda k: lines[k].u)


def _u_many(axis: AxisMap, points: np.ndarray) -> np.ndarray:
    homogeneous = np.c_[points, np.ones(len(points))]
    lines = np.cross(homogeneous, axis.vanishing)
    q = np.cross(lines, axis.far)
    with np.errstate(divide="ignore", invalid="ignore"):
        q = q[:, :2] / q[:, 2:3]
    return (q - axis.origin) @ axis.direction


def _fit(us, xs, u_infinity):
    if u_infinity is None:
        return fit_projective_1d(np.array(us), np.array(xs))
    if np.isinf(u_infinity):
        # Parallel edges in the image: the map is affine (p2 = 0).
        a = np.c_[np.array(us), np.ones(len(us))]
        if len(us) < 2:
            return None
        sol, *_ = np.linalg.lstsq(a, np.array(xs), rcond=None)
        return np.array([sol[0], sol[1], 0.0, 1.0])
    return fit_projective_1d(np.array(us), np.array(xs), u_infinity)


def _monotonic(params, u_lo, u_hi) -> bool:
    p0, p1, p2, p3 = params
    d_lo, d_hi = p2 * u_lo + p3, p2 * u_hi + p3
    if d_lo * d_hi <= 0:
        return False  # the pole (X = infinity) is inside the view
    x_lo, x_hi = (p0 * u_lo + p1) / d_lo, (p0 * u_hi + p1) / d_hi
    return x_hi > x_lo


def _best_hypothesis(line_u, kinds, u_infinity, evidence: FrameEvidence, width, previous, scale_checks=(), warning_fill=0.5, occluded_u=np.zeros(0), runoff=()):
    n = len(line_u)
    anchors_needed = 2 if u_infinity is not None else 3
    if n < anchors_needed:
        return None
    sample_u, sample_warning = evidence.sample_u, evidence.sample_warning
    u_lo, u_hi = np.percentile(sample_u, 1), np.percentile(sample_u, 99)
    tolerance = max(6.0, 0.008 * width)
    order = np.argsort(line_u)
    line_u = line_u[order]
    kinds = [kinds[k] for k in order]
    from itertools import combinations

    by_assignment: dict[tuple, tuple] = {}
    for line_idx in combinations(range(n), anchors_needed):
        for mark_idx in combinations(range(len(MARKS)), anchors_needed):
            marks = [MARKS[m] for m in mark_idx]
            if any(kinds[i] == "dashed" and m != 0.0 for i, m in zip(line_idx, marks)):
                continue
            params = _fit([line_u[i] for i in line_idx], marks, u_infinity)
            if params is None or not _monotonic(params, u_lo, u_hi):
                continue
            result = _score(params, line_u, kinds, u_lo, u_hi, tolerance, sample_u, sample_warning, previous, scale_checks, warning_fill, occluded_u, runoff)
            if result is None:
                continue
            score, matched, parts = result
            if DEBUG_HYPOTHESES is not None:
                DEBUG_HYPOTHESES.append((score, sorted(matched), parts))
            key = tuple(sorted(matched.items()))
            if key not in by_assignment or score > by_assignment[key][1]:
                by_assignment[key] = (params, score, matched)
    if not by_assignment:
        return None
    ranked = []
    for params, score, matched in sorted(by_assignment.values(), key=lambda r: -r[1])[:TOP_HYPOTHESES]:
        # Refit on every matched line.
        us = [line_u[i] for i in matched.values()]
        xs = list(matched.keys())
        refined = _fit(us, xs, u_infinity) if len(us) >= anchors_needed else None
        if refined is not None and _monotonic(refined, u_lo, u_hi):
            params = refined
        ranked.append((params, score, {x: float(line_u[i]) for x, i in matched.items()}))
    return ranked


def _score(params, line_u, kinds, u_lo, u_hi, tolerance, sample_u, sample_warning, previous, scale_checks=(), warning_fill=0.5, occluded_u=np.zeros(0), runoff=()):
    p0, p1, p2, p3 = params
    with np.errstate(divide="ignore", invalid="ignore"):
        sample_x = (p0 * sample_u + p1) / (p2 * sample_u + p3)
    score = 0.0
    parts: dict[str, float] = {}
    matched: dict[float, int] = {}
    used = set()
    for mark in MARKS:
        denominator = p0 - p2 * mark
        if abs(denominator) < 1e-12:
            continue
        u_mark = (p3 * mark - p1) / denominator
        if not (u_lo <= u_mark <= u_hi):
            continue
        distances = np.abs(line_u - u_mark)
        k = int(np.argmin(distances)) if len(distances) else -1
        if k >= 0 and distances[k] <= tolerance and k not in used:
            kind = kinds[k]
            expected = MARK_KIND[mark]
            if kind == "dashed":
                score += 1.5 if expected == "dashed" else -1.0
            elif expected == "dashed":
                score += 0.3
            else:
                score += 1.0
            matched[mark] = k
            used.add(k)
        elif not (len(occluded_u) and np.any(np.abs(occluded_u - u_mark) < tolerance)):
            score -= 0.5  # predicted in clear view, but nothing painted there
    score -= 0.3 * (len(line_u) - len(used))
    parts["lines"] = score
    # Plausible X range for anything visible on the piste (with run-off).
    if np.nanmin(sample_x) < -MAX_VISIBLE_X or np.nanmax(sample_x) > MAX_VISIBLE_X:
        score -= 2.0
    # Warning-zone colour, half a metre at a time: painted where the model
    # puts the last 2 m before a rear limit, absent everywhere else. Each
    # half-metre counts by its visible area, so shrinking the scale to fit
    # more of the model into view earns nothing.
    finite = np.isfinite(sample_x) & (np.abs(sample_x) < 50)
    if finite.any():
        bins = np.floor(sample_x[finite] / 0.5).astype(int)
        bins -= bins.min()
        counts = np.bincount(bins)
        warned = np.bincount(bins, weights=sample_warning[finite].astype(float))
        centres_all = (np.arange(len(counts)) + np.floor(sample_x[finite] / 0.5).min() + 0.5) * 0.5
        # Beyond the rear limits only the venue's known run-off is scored.
        expected_all = in_warning_zone(centres_all)
        known = np.abs(centres_all) <= 7.0
        for start, stop, painted in runoff:
            inside = (np.abs(centres_all) > start) & (np.abs(centres_all) <= stop)
            known |= inside
            expected_all = np.where(inside, painted, expected_all)
        valid = (counts >= 10) & known
        if valid.any():
            filled = np.minimum(1.0, warned[valid] / counts[valid] / warning_fill)
            expected = expected_all[valid]
            agreement = np.where(expected, 2 * filled - 1, 1 - 2 * filled)
            zone = ZONE_WEIGHT * float((agreement * counts[valid]).sum() / counts[valid].sum())
            score += zone
            parts["zone"] = zone
    for u_foot, pixels_per_metre_up in scale_checks:
        # |dX/du| at the foot, in metres per pixel along the far edge.
        derivative = abs((p0 * p3 - p1 * p2) / (p2 * u_foot + p3) ** 2)
        if derivative <= 0:
            continue
        pixels_per_metre_along = 1.0 / derivative
        ratio = pixels_per_metre_along / pixels_per_metre_up
        parts.setdefault("scale_ratio", round(ratio, 2))
        if ratio > SCALE_SLACK or ratio < MIN_FORESHORTENING:
            score -= 3.0
    if previous is not None and matched:
        shifts = [abs(previous.u_of_x(m) - line_u[k]) for m, k in matched.items()]
        if np.median(shifts) < 40:
            score += 1.0
    if len(matched) < 2:
        return None
    return score, matched, parts


def draw_axis(image: np.ndarray, axis: AxisMap, scale: float = 1.0, colour=(0, 255, 255)) -> None:
    """Draw the model's marks (dashed centre, on-guard, warning, rear limit)
    as lines through the vanishing point, for checking by eye."""
    h, w = image.shape[:2]
    for mark in MARKS:
        try:
            p = axis.far_point(mark)
        except ZeroDivisionError:
            continue
        if not np.all(np.isfinite(p)):
            continue
        line = np.cross([p[0], p[1], 1.0], axis.vanishing)
        if np.linalg.norm(line[:2]) < 1e-12:
            continue
        top = intersect(line, np.array([0.0, 1.0, -p[1]]))
        bottom = intersect(line, np.array([0.0, 1.0, -(h / scale)]))
        if top is None or bottom is None:
            continue
        a, b = (top * scale).astype(int), (bottom * scale).astype(int)
        cv2.line(image, tuple(a), tuple(b), colour, 2, cv2.LINE_AA)
        cv2.putText(image, f"{mark:+.0f}", (int(a[0]) + 4, int(a[1]) - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.6 * scale * 2, colour, 2)


# --- whole video ------------------------------------------------------------


def _register_chunk(args) -> list[dict]:
    video, style_name, bar_top, frames, boxes_by_frame = args
    style = STYLES[style_name]
    cap = cv2.VideoCapture(video)
    results = []
    previous = None
    position = None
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
        axis, evidence = register_frame(frame, style, boxes_by_frame.get(frame_number, []), bar_top, previous,
                                        continuity_bonus=False)
        if axis is None:
            results.append({"frame": frame_number, "ok": False, "lines": len(evidence.lines)})
            continue
        previous = axis
        scale = evidence.scale
        results.append(
            {
                "frame": frame_number,
                "ok": True,
                "scale": scale,
                "far": axis.far,
                "vanishing": axis.vanishing,
                "params": axis.params,
                "origin": axis.origin,
                "direction": axis.direction,
                "score": axis.score,
                "alternatives": axis.alternatives,
                "marks": sorted(axis.matched),
                "lines": len(evidence.lines),
            }
        )
    cap.release()
    return results


def register_video(video: str, template_name: str, track: dict, bar_top: float, step_seconds: float = 0.1,
                   workers: int = 6, progress=None) -> dict:
    """Register frames every `step_seconds`. Chunks run in parallel; inside a
    chunk each frame uses the previous registration as a prior."""
    from concurrent.futures import ProcessPoolExecutor

    cap = cv2.VideoCapture(video)
    fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    step = max(1, round(step_seconds * fps))
    frames = list(range(0, total, step))
    track_frames = track["frames"]
    boxes_by_frame = {}
    for f in frames:
        k = int(np.clip(np.searchsorted(track_frames, f), 0, len(track_frames) - 1))
        if abs(int(track_frames[k]) - f) <= step:
            boxes_by_frame[f] = [track["boxes"][k, side] for side in (0, 1) if track["present"][k, side]]
    chunk_size = max(1, len(frames) // (workers * 4))
    chunks = [frames[i: i + chunk_size] for i in range(0, len(frames), chunk_size)]
    jobs = [(video, template_name, bar_top, chunk, {f: boxes_by_frame.get(f, []) for f in chunk}) for chunk in chunks]
    results: list[dict] = []
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for done, chunk_result in enumerate(pool.map(_register_chunk, jobs), start=1):
            results.extend(chunk_result)
            if progress:
                progress(done, len(jobs))
    results.sort(key=lambda r: r["frame"])
    n = len(results)
    out = {
        "fps": fps,
        "frames": np.array([r["frame"] for r in results]),
        "ok": np.array([r["ok"] for r in results]),
        "scale": np.array([r.get("scale", np.nan) for r in results]),
        "far": np.array([r.get("far", np.full(3, np.nan)) for r in results]),
        "vanishing": np.array([r.get("vanishing", np.full(3, np.nan)) for r in results]),
        "params": np.array([r.get("params", np.full(4, np.nan)) for r in results]),
        "origin": np.array([r.get("origin", np.full(2, np.nan)) for r in results]),
        "direction": np.array([r.get("direction", np.full(2, np.nan)) for r in results]),
        "score": np.array([r.get("score", np.nan) for r in results]),
        "alt_params": np.array([_padded([a[0] for a in r.get("alternatives", [])], (TOP_HYPOTHESES, 4)) for r in results]),
        "alt_scores": np.array([_padded([a[1] for a in r.get("alternatives", [])], (TOP_HYPOTHESES,)) for r in results]),
        "mark_count": np.array([len(r.get("marks", [])) for r in results]),
        "has_centre": np.array([0.0 in r.get("marks", []) for r in results]),
        "has_boundary": np.array([any(abs(m) >= 5 for m in r.get("marks", [])) for r in results]),
        "lines": np.array([r["lines"] for r in results]),
    }
    assert len(out["frames"]) == n
    return out


def _padded(values: list, shape: tuple) -> np.ndarray:
    out = np.full(shape, np.nan)
    for i, v in enumerate(values[: shape[0]]):
        out[i] = v
    return out


def axis_at(registration: dict, index: int) -> tuple[AxisMap, float] | None:
    """AxisMap for registration row `index` and its image scale."""
    if not registration["ok"][index]:
        return None
    axis = AxisMap(
        far=registration["far"][index],
        vanishing=registration["vanishing"][index],
        params=registration["params"][index],
        origin=registration["origin"][index],
        direction=registration["direction"][index],
        score=float(registration["score"][index]),
    )
    return axis, float(registration["scale"][index])


# --- choosing one consistent reading over time --------------------------------

FENCER_MAX_SPEED = 6.0  # m/s, feet during a lunge or fleche
POSITION_SLACK = 0.3  # m, pose and registration noise
JUMP_COST = 3.0  # score points per metre a fencer would have to teleport


def smooth_registration(registration: dict, track: dict) -> dict:
    """Pick, for every registered frame, one of its candidate readings so the
    whole sequence is consistent: fencers cannot jump along the piste between
    frames. Viterbi over (frame, candidate); returns a copy with `params` and
    `score` replaced by the chosen candidate and `choice` added."""
    from .positions import foot_points

    rows = np.flatnonzero(registration["ok"])
    fps = float(registration["fps"])
    track_frames = track["frames"]
    chosen = registration["params"].copy()
    choice = np.full(len(registration["frames"]), -1)
    if len(rows) == 0:
        return {**registration, "choice": choice}

    # X of each fencer's feet (mean of their foot points) under each candidate.
    feet_x = []  # per row: array (K, 2) with NaN where unknown
    for row in rows:
        frame = int(registration["frames"][row])
        k = int(np.clip(np.searchsorted(track_frames, frame), 0, len(track_frames) - 1))
        params_k = registration["alt_params"][row]
        out = np.full((len(params_k), 2), np.nan)
        if abs(int(track_frames[k]) - frame) <= 2:
            geometry = axis_at(registration, int(row))
            if geometry is not None:
                axis, scale = geometry
                for side in (0, 1):
                    if not track["present"][k, side]:
                        continue
                    points = foot_points(track["keypoints_smoothed"][k, side], track["keypoint_scores"][k, side])
                    if not points:
                        continue
                    us = [axis.u_of(np.asarray(pt) * scale) for pt in points]
                    us = [u for u in us if u is not None and np.isfinite(u)]
                    if not us:
                        continue
                    u = float(np.mean(us))
                    for c, params in enumerate(params_k):
                        if np.all(np.isfinite(params)):
                            p0, p1, p2, p3 = params
                            out[c, side] = (p0 * u + p1) / (p2 * u + p3)
        feet_x.append(out)

    n_candidates = registration["alt_params"].shape[1]
    emissions = -np.nan_to_num(registration["alt_scores"][rows], nan=-1e6)  # cost
    cost = emissions[0].copy()
    back = np.zeros((len(rows), n_candidates), int)
    for i in range(1, len(rows)):
        dt = (registration["frames"][rows[i]] - registration["frames"][rows[i - 1]]) / fps
        allowance = POSITION_SLACK + FENCER_MAX_SPEED * dt
        a, b = feet_x[i - 1], feet_x[i]  # (K, 2)
        diff = np.abs(b[None, :, :] - a[:, None, :])  # (K_prev, K_cur, 2)
        excess = np.where(np.isnan(diff), 0.0, np.maximum(0.0, diff - allowance))
        transition = JUMP_COST * excess.sum(axis=2)
        total = cost[:, None] + transition
        back[i] = np.argmin(total, axis=0)
        cost = total[back[i], np.arange(n_candidates)] + emissions[i]
    path = np.zeros(len(rows), int)
    path[-1] = int(np.argmin(cost))
    for i in range(len(rows) - 1, 0, -1):
        path[i - 1] = back[i, path[i]]
    for i, row in enumerate(rows):
        chosen[row] = registration["alt_params"][row, path[i]]
        choice[row] = path[i]
    score = registration["score"].copy()
    score[rows] = registration["alt_scores"][rows, path]
    return {**registration, "params": chosen, "score": score, "choice": choice}
