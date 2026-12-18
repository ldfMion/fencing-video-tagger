"""Broadcast overlay layouts.

Each FencingTV event uses its own score-bar design, so field positions are
declared per layout in the layout's reference resolution and scaled to the
video at runtime. Boxes are (x0, y0, x1, y1) in pixels.
"""

from __future__ import annotations

from dataclasses import dataclass

Box = tuple[int, int, int, int]


@dataclass(frozen=True)
class OverlayTemplate:
    name: str
    width: int
    height: int
    left_lamp: Box
    right_lamp: Box
    left_score: Box
    right_score: Box
    clock: Box
    period: Box
    left_name: Box
    right_name: Box
    # How the period field is written, e.g. "1" or "1st Rnd".
    period_style: str

    def scaled(self, width: int, height: int) -> "OverlayTemplate":
        sx, sy = width / self.width, height / self.height

        def scale(box: Box) -> Box:
            x0, y0, x1, y1 = box
            return (round(x0 * sx), round(y0 * sy), round(x1 * sx), round(y1 * sy))

        return OverlayTemplate(
            name=self.name,
            width=width,
            height=height,
            left_lamp=scale(self.left_lamp),
            right_lamp=scale(self.right_lamp),
            left_score=scale(self.left_score),
            right_score=scale(self.right_score),
            clock=scale(self.clock),
            period=scale(self.period),
            left_name=scale(self.left_name),
            right_name=scale(self.right_name),
            period_style=self.period_style,
        )


# Pan American Championships 2026: black bar, names in fencer colours, the
# whole name panel fills red, green or white when a lamp is on.
PAN_AM_2026 = OverlayTemplate(
    name="fencingtv-pan-am-2026",
    width=1280,
    height=720,
    left_lamp=(120, 678, 438, 716),
    right_lamp=(842, 678, 1162, 716),
    left_score=(452, 676, 500, 718),
    right_score=(780, 676, 828, 718),
    clock=(608, 676, 672, 700),
    period=(628, 699, 652, 718),
    left_name=(120, 676, 440, 718),
    right_name=(840, 676, 1164, 718),
    period_style="digit",
)

# World Championships 2026 (Hong Kong): chevron bar; name panels fill red or
# green for valid hits and white for off-target hits.
WORLDS_2026 = OverlayTemplate(
    name="fencingtv-worlds-2026",
    width=1920,
    height=1080,
    left_lamp=(300, 966, 660, 1004),
    right_lamp=(1262, 966, 1612, 1004),
    left_score=(690, 962, 756, 1010),
    right_score=(1162, 962, 1230, 1010),
    clock=(896, 962, 1024, 1010),
    period=(776, 966, 866, 1004),
    left_name=(290, 962, 670, 1010),
    right_name=(1250, 962, 1630, 1010),
    period_style="ordinal-round",
)

TEMPLATES = [PAN_AM_2026, WORLDS_2026]


def by_name(name: str) -> OverlayTemplate:
    for template in TEMPLATES:
        if template.name == name:
            return template
    raise KeyError(f"unknown overlay template {name!r}; known: {[t.name for t in TEMPLATES]}")
