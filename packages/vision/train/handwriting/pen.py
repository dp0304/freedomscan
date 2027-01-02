"""Somebody writing: a person (size, slant, rhythm, slips) with a pen (width, pressure, grain).

Three ways to the letters, so that the network does not learn the outlines of a few fonts:
  outline  a handwriting font, every glyph bent, turned and scaled on its own
  line     the middle line of such a font, drawn again with our pen
  strokes  stroke data (Make Me a Hanzi, one-line fonts) drawn with our pen, with joins between strokes
Marks (ticks, crosses, rings, underlines, crossings-out, arrows, scribbles) come from the same pen.
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import cv2
import numpy as np
import skia

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glyphs import Face, Library, LineFont, build_path, hanzi, open_face, open_lines  # noqa: E402
from sources import LETTERING  # noqa: E402

# signs no font of ours has, as strokes in the unit square (y down, baseline at 0.85)
_C = [(0.5 + 0.38 * math.cos(t), 0.5 + 0.38 * math.sin(t)) for t in np.linspace(-1.6, 4.8, 22)]
SIGNS: dict[str, list[list[tuple[float, float]]]] = {
    "√": [[(0.05, 0.5), (0.2, 0.42), (0.36, 0.86), (0.62, 0.1), (1.05, 0.08)]],
    "✓": [[(0.08, 0.5), (0.34, 0.86), (0.98, 0.08)]],
    "×": [[(0.2, 0.28), (0.8, 0.82)], [(0.8, 0.28), (0.2, 0.82)]],
    "÷": [[(0.15, 0.55), (0.85, 0.55)], [(0.5, 0.3), (0.52, 0.34)], [(0.5, 0.76), (0.52, 0.8)]],
    "○": [_C],
    "=": [[(0.14, 0.44), (0.86, 0.42)], [(0.14, 0.66), (0.88, 0.65)]],
    "+": [[(0.5, 0.26), (0.5, 0.84)], [(0.18, 0.55), (0.84, 0.54)]],
    "-": [[(0.18, 0.56), (0.82, 0.54)]],
    "−": [[(0.18, 0.56), (0.82, 0.54)]],
    "∠": [[(0.75, 0.2), (0.12, 0.84), (0.92, 0.84)]],
    "△": [[(0.5, 0.18), (0.1, 0.85), (0.92, 0.84), (0.5, 0.18)]],
    "∴": [[(0.5, 0.36), (0.52, 0.4)], [(0.24, 0.74), (0.26, 0.78)], [(0.76, 0.74), (0.78, 0.78)]],
    "∵": [[(0.24, 0.36), (0.26, 0.4)], [(0.76, 0.36), (0.78, 0.4)], [(0.5, 0.74), (0.52, 0.78)]],
    "°": [[(0.3 + 0.12 * math.cos(t), 0.2 + 0.12 * math.sin(t)) for t in np.linspace(0, 6.5, 12)]],
    "≤": [[(0.8, 0.2), (0.2, 0.46), (0.8, 0.7)], [(0.2, 0.86), (0.82, 0.86)]],
    "≥": [[(0.2, 0.2), (0.8, 0.46), (0.2, 0.7)], [(0.2, 0.86), (0.82, 0.86)]],
    ">": [[(0.2, 0.25), (0.8, 0.54), (0.2, 0.82)]],
    "<": [[(0.8, 0.25), (0.2, 0.54), (0.8, 0.82)]],
    "±": [[(0.5, 0.2), (0.5, 0.66)], [(0.2, 0.43), (0.8, 0.43)], [(0.2, 0.84), (0.8, 0.84)]],
    "/": [[(0.7, 0.12), (0.28, 0.92)]],
    "，": [[(0.2, 0.78), (0.24, 0.84), (0.14, 0.98)]],
    "。": [[(0.22 + 0.08 * math.cos(t), 0.82 + 0.08 * math.sin(t)) for t in np.linspace(0, 6.5, 9)]],
    "、": [[(0.14, 0.76), (0.28, 0.9)]],
    "；": [[(0.2, 0.5), (0.22, 0.53)], [(0.2, 0.78), (0.24, 0.84), (0.14, 0.98)]],
    "：": [[(0.2, 0.46), (0.22, 0.5)], [(0.2, 0.78), (0.22, 0.82)]],
    "？": [[(0.15, 0.3), (0.35, 0.15), (0.55, 0.3), (0.36, 0.5), (0.34, 0.66)], [(0.34, 0.83), (0.35, 0.86)]],
    "！": [[(0.3, 0.12), (0.28, 0.62)], [(0.27, 0.82), (0.28, 0.85)]],
    "∥": [[(0.42, 0.15), (0.28, 0.9)], [(0.72, 0.15), (0.58, 0.9)]],
    "⊥": [[(0.5, 0.2), (0.5, 0.84)], [(0.1, 0.84), (0.9, 0.84)]],
    "≌": [[(0.12, 0.3), (0.3, 0.18), (0.6, 0.34), (0.85, 0.22)], [(0.12, 0.54), (0.88, 0.54)], [(0.12, 0.76), (0.88, 0.76)]],
    "²": [[(0.08, 0.16), (0.24, 0.04), (0.36, 0.16), (0.06, 0.4), (0.4, 0.4)]],
    "½": [[(0.16, 0.1), (0.15, 0.44)], [(0.02, 0.52), (0.4, 0.5)], [(0.06, 0.64), (0.22, 0.56), (0.34, 0.68), (0.04, 0.94), (0.4, 0.94)]],
    "Δ": [[(0.5, 0.18), (0.1, 0.85), (0.92, 0.84), (0.5, 0.18)]],
    "%": [[(0.8, 0.15), (0.2, 0.85)], [(0.25 + 0.1 * math.cos(t), 0.28 + 0.1 * math.sin(t)) for t in np.linspace(0, 6.5, 9)], [(0.75 + 0.1 * math.cos(t), 0.74 + 0.1 * math.sin(t)) for t in np.linspace(0, 6.5, 9)]],
    "≠": [[(0.14, 0.44), (0.86, 0.42)], [(0.14, 0.66), (0.88, 0.65)], [(0.7, 0.2), (0.3, 0.88)]],
    "∈": [[(0.82, 0.24), (0.4, 0.26), (0.16, 0.54), (0.4, 0.82), (0.84, 0.82)], [(0.18, 0.54), (0.76, 0.53)]],
    "∞": [[(0.5, 0.56), (0.24, 0.38), (0.06, 0.56), (0.24, 0.74), (0.5, 0.56), (0.78, 0.38), (0.96, 0.56), (0.78, 0.74), (0.5, 0.56)]],
    "α": [[(0.9, 0.42), (0.62, 0.68), (0.34, 0.86), (0.12, 0.66), (0.32, 0.42), (0.6, 0.62), (0.92, 0.86)]],
    "β": [[(0.1, 1.1), (0.24, 0.5), (0.4, 0.16), (0.66, 0.22), (0.58, 0.44), (0.36, 0.5), (0.72, 0.6), (0.64, 0.84), (0.24, 0.84)]],
    "θ": [[(0.52, 0.16), (0.22, 0.42), (0.28, 0.82), (0.56, 0.78), (0.72, 0.4), (0.52, 0.16)], [(0.24, 0.52), (0.7, 0.48)]],
    "φ": [[(0.32, 0.46), (0.14, 0.64), (0.4, 0.84), (0.82, 0.68), (0.72, 0.42), (0.52, 0.5), (0.38, 1.12)]],
    "ω": [[(0.18, 0.44), (0.08, 0.72), (0.28, 0.86), (0.48, 0.58), (0.56, 0.84), (0.82, 0.78), (0.86, 0.42)]],
    "π": [[(0.06, 0.5), (0.24, 0.42), (0.94, 0.42)], [(0.34, 0.44), (0.22, 0.86)], [(0.66, 0.44), (0.62, 0.78), (0.8, 0.86)]],
    "λ": [[(0.14, 0.2), (0.34, 0.22), (0.86, 0.86)], [(0.46, 0.5), (0.1, 0.86)]],
}
_NARROW = set("，。、；：？！°²½,.;:!'\"")


def smooth(p: np.ndarray, step: float) -> np.ndarray:
    """Catmull-Rom through the points, about one point per `step`."""
    if len(p) < 3:
        n = max(2, int(np.hypot(*(p[-1] - p[0])) / step) + 1)
        t = np.linspace(0, 1, n)[:, None]
        return p[0] * (1 - t) + p[-1] * t
    q = np.concatenate([p[:1] * 2 - p[1:2], p, p[-1:] * 2 - p[-2:-1]])
    out = []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1], q[i], q[i + 1], q[i + 2]
        n = min(40, max(2, int(np.hypot(*(c - b)) / step) + 1))
        t = np.arange(n)[:, None] / n
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - 3 * c + d - a) * t**3))
    out.append(p[-1:])
    return np.concatenate(out)


class Bend:
    """A smooth random displacement: a few long waves."""

    def __init__(self, g: np.random.Generator, amp: float, lo: float, hi: float, n: int = 3) -> None:
        self.k = g.normal(size=(n, 2))
        self.k *= (g.uniform(lo, hi, n) * 2 * np.pi / np.maximum(1e-6, np.hypot(self.k[:, 0], self.k[:, 1])))[:, None]
        self.ph = g.uniform(0, 2 * np.pi, (n, 2))
        self.a = g.normal(size=(n, 2)) * amp / math.sqrt(n)

    def __call__(self, p: np.ndarray) -> np.ndarray:
        w = p @ self.k.T
        return p + (np.sin(w[:, :, None] + self.ph[None]) * self.a[None]).sum(1).astype(np.float32)


class Pen:
    """Draws into an RGBA picture: red = darkness of the ink, green = where the pen has been."""

    KINDS = {  # weight, width in mm, darkness
        "gel": (0.34, (0.28, 0.6), (0.72, 0.97)),
        "ball": (0.24, (0.22, 0.45), (0.45, 0.85)),
        "pencil": (0.3, (0.3, 0.75), (0.2, 0.68)),
        "ink": (0.07, (0.4, 1.0), (0.6, 0.95)),
        "felt": (0.05, (0.9, 2.2), (0.5, 0.95)),
    }

    def __init__(self, r: random.Random, g: np.random.Generator, canvas: skia.Canvas, unit: float, kind: str | None = None) -> None:
        self.r, self.g, self.canvas, self.u = r, g, canvas, unit
        names = list(self.KINDS)
        self.kind = kind or r.choices(names, [self.KINDS[n][0] for n in names])[0]
        _w, width, dark = self.KINDS[self.kind]
        self.width = r.uniform(*width) * unit
        self.dark = r.uniform(*dark)
        self.pressure = r.uniform(0.02, 0.35) if self.kind != "felt" else 0.04
        self.taper = r.uniform(0, 0.7)
        self.wobble = r.choice([0.0, r.uniform(0.01, 0.06), r.uniform(0.02, 0.12)]) * unit
        self.loose = 1.0  # set by the writer: how unsteady the hand is

    def letter(self) -> None:
        """A pen that makes even lines, as thick as those of bold print: as black as print, or a pencil."""
        r = self.r
        self.width = r.uniform(0.35, 0.8) * self.u
        self.dark = r.uniform(0.8, 1.0) if r.random() < 0.55 else r.uniform(0.25, 0.7)
        self.pressure, self.taper, self.wobble = r.uniform(0, 0.05), r.uniform(0, 0.15), 0.0

    def paint(self, dark: float | None = None) -> skia.Paint:
        d = self.dark if dark is None else dark
        return skia.Paint(AntiAlias=True, Color=skia.Color(int(255 * max(0.05, min(1, d))), 255, 0), BlendMode=skia.BlendMode.kLighten)

    def stroke(self, pts: np.ndarray, width: float | None = None, dark: float | None = None, taper: float | None = None, bend: float | None = None) -> None:
        """One stroke through the points (px), with changing pressure and thin ends."""
        r, g = self.r, self.g
        w0 = (width or self.width) * (1 + r.gauss(0, 0.06))
        p = smooth(np.asarray(pts, np.float32).reshape(-1, 2), max(1.2, w0 * 0.5))
        if len(p) < 2:
            return
        amp = self.wobble if bend is None else bend
        if amp > 0:
            p = Bend(g, amp, 0.08 / self.u, 0.7 / self.u)(p)
        n = len(p)
        s = np.linspace(0, 1, n)
        w = np.full(n, w0, np.float32)
        if self.pressure:
            w *= 1 + self.pressure * (np.sin(s * r.uniform(2, 9) + r.uniform(0, 6.3)) * 0.6 + r.uniform(-0.4, 0.4))
        t = self.taper if taper is None else taper
        if t > 0 and n > 4:
            e = r.uniform(0.05, 0.35)
            w *= 1 - t * np.clip(1 - s / e, 0, 1) * r.random() * 0.6
            w *= 1 - t * np.clip(1 - (1 - s) / e, 0, 1) * r.uniform(0.2, 1)
        w = np.maximum(0.6, w)
        d = np.gradient(p, axis=0)
        ln = np.maximum(1e-4, np.hypot(d[:, 0], d[:, 1]))
        nrm = np.stack([-d[:, 1] / ln, d[:, 0] / ln], 1) * (w / 2)[:, None]
        poly = np.concatenate([p + nrm, (p - nrm)[::-1]])
        path = skia.Path()
        path.addPoly([skia.Point(float(x), float(y)) for x, y in poly], True)
        # same direction as the outline above, or the overlaps would become holes
        ccw = skia.PathDirection.kCCW
        path.addCircle(float(p[0, 0]), float(p[0, 1]), float(w[0] / 2), ccw)
        path.addCircle(float(p[-1, 0]), float(p[-1, 1]), float(w[-1] / 2), ccw)
        # sharp turns leave a notch between the two offset lines
        turn = np.abs(np.diff(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))))
        for i in np.nonzero(turn > 0.5)[0]:
            path.addCircle(float(p[i + 1, 0]), float(p[i + 1, 1]), float(w[i + 1] / 2), ccw)
        path.setFillType(skia.PathFillType.kWinding)
        self.canvas.drawPath(path, self.paint(dark))

    # ---- marks; sizes in px

    def _amp(self, size: float, k: float = 0.05) -> np.ndarray:
        return self.g.normal(size=2) * size * k

    def line(self, x0: float, y0: float, x1: float, y1: float, wave: float = 0.0, **kw) -> None:
        """A line drawn by hand, a little bent; `wave` = height of a wavy line."""
        n = max(3, int(math.hypot(x1 - x0, y1 - y0) / (6 * self.u)) + 1)
        t = np.linspace(0, 1, n)[:, None]
        p = np.float32([x0, y0]) * (1 - t) + np.float32([x1, y1]) * t
        ln = math.hypot(x1 - x0, y1 - y0)
        if wave:
            m = max(4, int(ln / (wave * 2.2)))
            t = np.linspace(0, 1, m * 2 + 1)
            p = np.stack([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + wave / 2 * np.where(np.arange(m * 2 + 1) % 2, 1, -1)], 1)
            p += self.g.normal(size=p.shape) * wave * 0.12
        else:
            p = p + self.g.normal(size=p.shape) * min(0.35 * self.u, ln * 0.012)
            p[:, 1] += np.sin(np.linspace(0, math.pi, n)) * self.r.gauss(0, 0.012) * ln
        self.stroke(p, **kw)

    def tick(self, x: float, y: float, s: float, **kw) -> None:
        r = self.r
        p = [(-0.45, r.uniform(-0.2, 0.1)), (-0.2, r.uniform(0.2, 0.4)), (-0.05, r.uniform(0.3, 0.5)), (0.2, 0), (r.uniform(0.4, 0.9), r.uniform(-0.8, -0.4))]
        self.stroke(np.float32([(x + (a + r.gauss(0, 0.04)) * s, y + (b + r.gauss(0, 0.04)) * s) for a, b in p]), **kw)

    def cross(self, x: float, y: float, s: float, **kw) -> None:
        r = self.r
        j = lambda: r.gauss(0, 0.06) * s  # noqa: E731
        h = s / 2
        self.stroke(np.float32([(x - h + j(), y - h + j()), (x + j(), y + j()), (x + h + j(), y + h + j())]), **kw)
        self.stroke(np.float32([(x + h + j(), y - h + j()), (x + j(), y + j()), (x - h + j(), y + h + j())]), **kw)

    def ring(self, x: float, y: float, rx: float, ry: float, **kw) -> None:
        r = self.r
        start, turn = r.uniform(0, 6.28), r.uniform(0.92, 1.25) * r.choice([-1, 1])
        t = start + np.linspace(0, 1, 16) * 2 * math.pi * turn
        grow = 1 + np.linspace(r.uniform(-0.1, 0.05), r.uniform(-0.05, 0.14), 16) + self.g.normal(size=16) * 0.025
        tilt = r.gauss(0, 0.12)
        px, py = rx * grow * np.cos(t), ry * grow * np.sin(t)
        self.stroke(np.stack([x + px * math.cos(tilt) - py * math.sin(tilt), y + px * math.sin(tilt) + py * math.cos(tilt)], 1), **kw)

    def scribble(self, x0: float, y0: float, x1: float, y1: float, **kw) -> None:
        """Crossed out so that nobody can read it."""
        r = self.r
        n = max(5, int((x1 - x0) / (self.u * r.uniform(0.5, 1.8))))
        n = min(60, n)
        xs = np.linspace(x0, x1, n) + self.g.normal(size=n) * self.u * 0.5
        ys = np.where(np.arange(n) % 2, y0, y1) + self.g.normal(size=n) * (y1 - y0) * 0.14
        self.stroke(np.stack([xs, ys], 1), **kw)

    def arrow(self, x0: float, y0: float, x1: float, y1: float, **kw) -> None:
        r = self.r
        mx, my = (x0 + x1) / 2 + r.gauss(0, 0.15) * (y1 - y0), (y0 + y1) / 2 + r.gauss(0, 0.15) * (x1 - x0)
        self.stroke(np.float32([(x0, y0), (mx, my), (x1, y1)]), **kw)
        a = math.atan2(y1 - my, x1 - mx)
        s = r.uniform(1.6, 3.6) * self.u
        for k in (-1, 1):
            b = a + math.pi + k * r.uniform(0.35, 0.7)
            self.stroke(np.float32([(x1, y1), (x1 + s * math.cos(b), y1 + s * math.sin(b))]), **kw)

    def brace(self, x: float, y0: float, y1: float, side: int, **kw) -> None:
        s = min(4 * self.u, (y1 - y0) * 0.2) * side
        ym = (y0 + y1) / 2
        self.stroke(np.float32([(x + s, y0), (x + 0.2 * s, y0 + abs(s) * 0.8), (x + 0.2 * s, ym - abs(s) * 0.6), (x - 0.6 * s, ym), (x + 0.2 * s, ym + abs(s) * 0.6), (x + 0.2 * s, y1 - abs(s) * 0.8), (x + s, y1)]), **kw)

    def hatch(self, x0: float, y0: float, x1: float, y1: float, **kw) -> None:
        """An area shaded by hand (bubbles of an answer sheet, parts of a figure)."""
        gap = self.width * self.r.uniform(0.7, 2.4)
        slope = self.r.uniform(-0.6, 0.6)
        y = y0
        while y < y1:
            self.stroke(np.float32([(x0 + self.r.gauss(0, 0.2) * self.u, y), (x1 + self.r.gauss(0, 0.2) * self.u, y + slope * (x1 - x0) * 0.4)]), **kw)
            y += gap


class Writer:
    """A hand: fonts or strokes, and everything that differs from person to person."""

    def __init__(self, r: random.Random, g: np.random.Generator, lib: Library, pen: Pen, lang: str, neat: bool = False) -> None:
        self.r, self.g, self.pen, self.lib = r, g, pen, lib
        self.mode = "strokes" if r.random() < (0.25 if neat else 0.38) else "outline"
        self.hanzi = hanzi(lib.data / "files" / "hanzi-strokes" / "hanzi-strokes.txt") if self.mode == "strokes" else None
        cjk = lib.hand_cjk
        if lang == "ko":
            cjk = [f for f in cjk if f[0] in ("nanumpenscript", "nanumbrushscript", "gaegu", "himelody", "gamjaflower", "eastseadokdo", "poorstory")] or cjk
        elif lang == "ja":
            cjk = [f for f in cjk if f[0] in ("yomogi", "slacksideone", "zenkurenaido", "yuseimagic", "xiaolai", "kapakana")] or cjk
        elif lang == "hans":
            cjk = [f for f in cjk if f[0] in ("longcang", "liujianmaocao", "zhimangxing", "mashanzheng", "xiaolai", "yozai-light", "yozai-regular", "chenyuluoyan", "chenyuluoyan-mono")] or cjk
        elif lang == "hant":
            cjk = [f for f in cjk if f[0].startswith(("jason", "chenyu", "xiaolai", "yozai"))] or cjk
        latin = lib.hand_latin
        if neat:
            cjk = [f for f in cjk if f[0] in LETTERING] or cjk
            latin = [f for f in latin if f[0] in LETTERING] or latin
        self.cjk = self._open(self._pick(cjk))
        self.latin: Face = self._open(self._pick(latin)) if r.random() < (0.5 if neat else 0.8) or lang == "en" else self.cjk
        self.latin_lines: LineFont | None = open_lines(r.choice(lib.lines)) if lib.lines and (self.mode == "strokes" or r.random() < 0.25) else None
        # from somebody who writes like a typewriter to somebody in a hurry
        loose = r.uniform(0, 0.2) if neat else r.choices([r.uniform(0, 0.18), 0.35, 0.7, 1.0, 1.4], [0.34, 0.18, 0.2, 0.16, 0.12])[0]
        self.loose = pen.loose = loose
        self.turn = r.uniform(0.5, 5) * loose * math.pi / 180
        self.scale = r.uniform(0.015, 0.09) * loose
        self.drop = r.uniform(0.01, 0.05) * loose
        self.gap = r.uniform(0.0, 0.07) * loose
        self.spacing = r.uniform(-0.05, 0.14)
        self.slant = r.gauss(0.05, 0.12) * min(1, 0.25 + loose)
        self.aspect = r.uniform(0.82, 1.15)
        self.bend = r.uniform(0.005, 0.045) * loose
        self.climb = r.gauss(0, 0.012) * min(1, loose)
        self.bolder = min(0.3, max(0.0, r.gauss(0.1, 0.12))) * pen.u if r.random() < 0.6 else 0.0
        self.thick = 0.03  # how much of its size a letter may gain in weight
        self.broad = 0.075  # the widest line for its size
        self.rise = 0.0  # of the level strokes, to the right
        self.join = r.random() ** 2 * 0.8 if self.mode == "strokes" and not neat else 0.0
        self.slip = r.uniform(0.004, 0.03) * loose
        if neat:  # the lines stand like print, the strokes are still drawn by a person
            self.bolder, self.thick = r.uniform(0, 0.35) * pen.u, 0.055
            self.broad = r.uniform(0.055, 0.1)
            self.rise = r.uniform(-0.01, 0.07)
            self.bend = r.uniform(0.008, 0.04)
            self.slip = r.uniform(0.003, 0.018)

    def _pick(self, fonts: list[tuple[str, Path]]) -> tuple[str, Path]:
        """Every family counts once, however many weights it has."""
        name = self.r.choice(sorted({f[0] for f in fonts}))
        return self.r.choice([f for f in fonts if f[0] == name])

    def _open(self, f: tuple[str, Path]) -> Face:
        from glyphs import weight_range

        w = weight_range(f[1])
        return open_face(f[1], f[0], int(self.r.uniform(w[0], min(w[1], 600)) // 100 * 100) if w else None)

    def _face(self, c: str) -> Face | None:
        o = ord(c)
        first, second = (self.latin, self.cjk) if o < 0x2E80 else (self.cjk, self.latin)
        if o in first.chars:
            return first
        return second if o in second.chars else None

    def advance(self, c: str) -> float:
        if c == " ":
            return 0.3
        if c in "①②③④⑤⑥⑦⑧⑨":
            return 1.05
        if c in _NARROW:
            return 0.4
        if self.mode == "strokes" and self.latin_lines and c in self.latin_lines.glyphs:
            return self.latin_lines.glyphs[c][0]
        f = self._face(c)
        if f is None:
            return 0.8
        return f.shape(c)[0][1]

    def measure(self, text: str, size: float) -> float:
        return sum(self.advance(c) * self.aspect + self.spacing for c in text) * size

    def write(self, x: float, y: float, text: str, size: float, turn: float = 0.0, dark: float | None = None) -> tuple[float, float, float, float]:
        """Writes from x along the baseline y (px). Returns the box it covers."""
        r, g = self.r, self.g
        x0, base = x, 0.0
        climb = self.climb + turn
        for c in text:
            adv = self.advance(c) * self.aspect * size
            if c != " ":
                base = 0.85 * base + r.gauss(0, self.drop) * size
                s = size * (1 + r.gauss(0, self.scale))
                a = r.gauss(0, self.turn) + climb
                ox, oy = x + r.gauss(0, self.gap) * size, y + (x - x0) * climb + base
                self._char(c, ox, oy, s, a, dark)
            x += adv + self.spacing * size
        return x0, y - size, x, y + size * 0.25

    def _char(self, c: str, x: float, y: float, s: float, a: float, dark: float | None) -> None:
        r, g, pen = self.r, self.g, self.pen
        ca, sa = math.cos(a), math.sin(a)
        slant = self.slant + r.gauss(0, 0.03) * min(1, self.loose)
        m = np.float32([[s * self.aspect * ca, s * (sa - self.rise)], [-s * sa - slant * s * ca, s * ca - slant * s * sa]])
        bend = Bend(g, self.bend, 0.3, 1.1)
        strokes = None
        shift = 0.0
        if self.mode == "strokes":
            if self.hanzi and c in self.hanzi:
                strokes, shift = self.hanzi[c], 0.88
            elif self.latin_lines and c in self.latin_lines.glyphs:
                strokes = self.latin_lines.glyphs[c][1]
        if c in "①②③④⑤⑥⑦⑧⑨":  # a digit in a ring
            pen.ring(x + 0.5 * s, y - 0.36 * s, 0.46 * s, 0.46 * s, width=min(pen.width, 0.08 * s), dark=dark)
            self._char(str("①②③④⑤⑥⑦⑧⑨".index(c) + 1), x + 0.28 * s, y - 0.12 * s, 0.62 * s, a, dark)
            return
        if strokes is None and (c in SIGNS and (self.mode == "strokes" or r.random() < 0.5 or self._face(c) is None)):
            strokes, shift = [np.float32(k) for k in SIGNS[c]], 0.85
        if strokes is not None:
            last = None
            size = s
            # nobody writes small characters with a broad pen
            width = min(pen.width, (self.broad if ord(c) > 0x2E80 else self.broad + 0.035) * s)
            for k in strokes:
                q = k - np.float32([0, shift])
                q = bend(q + g.normal(size=q.shape).astype(np.float32) * self.slip + g.normal(size=(1, 2)).astype(np.float32) * self.slip)
                q = (q @ m) + np.float32([x, y])
                if last is not None and r.random() < self.join:
                    d = math.hypot(*(q[0] - last))
                    if d < 0.7 * size:
                        pen.stroke(np.stack([last, (last + q[0]) / 2 + g.normal(size=2) * 0.03 * size, q[0]]), width=width * r.uniform(0.35, 0.8), dark=dark)
                pen.stroke(q, width=width, dark=dark)
                last = q[-1]
            return
        f = self._face(c)
        if f is None:
            return
        paint = pen.paint(dark)
        if self.bolder:
            paint.setStyle(skia.Paint.kStrokeAndFill_Style)
            paint.setStrokeWidth(min(self.bolder, self.thick * s))
            paint.setStrokeJoin(skia.Paint.kRound_Join)
        for gid, _adv, _ox, _oy in f.shape(c):
            verbs, p = f.outline(gid)
            if len(p):
                pen.canvas.drawPath(build_path(verbs, bend(p) @ m + np.float32([x, y])), paint)


def finish(r: random.Random, g: np.random.Generator, pic: np.ndarray, pen: Pen, unit: float, middle: bool) -> tuple[np.ndarray, np.ndarray]:
    """The layer of one pen (RGBA) → darkness and cover, both 0..1: our own pen along the middle line of the letters if asked
    for, a shaky hand, changing pressure, grain of pencil on paper, gaps of a ball pen."""
    h, w = pic.shape[:2]
    ink = pic[:, :, 0].astype(np.float32) / 255
    cov = pic[:, :, 1].astype(np.float32) / 255
    rows, cols = np.nonzero(cov.max(1) > 0)[0], np.nonzero(cov.max(0) > 0)[0]
    if not len(rows):
        return ink, cov
    m = int(4 * unit)
    box = (slice(max(0, rows[0] - m), rows[-1] + m), slice(max(0, cols[0] - m), cols[-1] + m))
    a, b = ink[box], cov[box]
    if middle:
        from skimage.morphology import skeletonize

        k = skeletonize(b > 0.5)
        d = cv2.distanceTransform((~k).astype(np.uint8), cv2.DIST_L2, 3)
        half = pen.width / 2 * (1 + pen.pressure * _noise(g, b.shape, 2.5 * unit))
        b = np.clip(half + 0.5 - d, 0, 1).astype(np.float32)
        a = b * pen.dark
    # a shaky hand: long waves for the lines, short ones for the strokes
    amp, tremor = r.uniform(0.0, 0.5) * min(1, pen.loose * 1.4) * unit, r.choice([0, 0, r.uniform(0.02, 0.09)]) * unit
    yy, xx = np.mgrid[0 : a.shape[0], 0 : a.shape[1]].astype(np.float32)
    for size, k in ((r.uniform(8, 25) * unit, amp), (r.uniform(0.8, 2) * unit, tremor)):
        if k > 0:
            xx += _noise(g, a.shape, size) * k
            yy += _noise(g, a.shape, size) * k
    a = cv2.remap(a, xx, yy, cv2.INTER_LINEAR)
    b = cv2.remap(b, xx, yy, cv2.INTER_LINEAR)
    a = a * (1 + (0.1 if pen.kind in ("gel", "felt") else 0.28) * _noise(g, a.shape, r.uniform(2, 9) * unit))
    if pen.kind == "pencil":
        grain = cv2.GaussianBlur(g.normal(size=a.shape).astype(np.float32), (0, 0), r.uniform(0.6, 1.1))
        grain = grain / (grain.std() + 1e-6)
        rough = r.uniform(0.15, 0.8)
        a = a * np.clip(1 - rough * np.clip(0.3 + 0.55 * grain, 0, 1), 0, 1)
        a = cv2.GaussianBlur(a, (0, 0), r.uniform(0.35, 0.8))
    elif pen.kind == "ball" and r.random() < 0.6:
        gaps = _noise(g, a.shape, r.uniform(0.25, 0.8) * unit)
        a = a * np.clip(1.25 - r.uniform(0.2, 0.9) * np.clip(gaps, 0, 2), 0.15, 1)
    ink[:] = 0
    cov[:] = 0
    ink[box], cov[box] = np.clip(a, 0, 1), np.clip(b, 0, 1)
    return ink, cov


def _noise(g: np.random.Generator, shape: tuple[int, int], size: float) -> np.ndarray:
    """Smooth noise, about N(0, 1), with details of `size` px."""
    h, w = shape
    n = g.normal(size=(max(2, int(h / size) + 2), max(2, int(w / size) + 2))).astype(np.float32)
    return cv2.resize(n, (w, h), interpolation=cv2.INTER_CUBIC)
