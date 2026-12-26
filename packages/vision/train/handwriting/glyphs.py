"""Fonts as outlines: shaping with HarfBuzz, paths for Skia, and one-line letters and strokes of characters."""

from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import numpy as np
import skia
import uharfbuzz as hb

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sources as S  # noqa: E402


class _Outline:
    """Collects the outline of a glyph as verbs and points (font units, y up)."""

    def __init__(self) -> None:
        self.verbs: list[str] = []
        self.points: list[tuple[float, float]] = []

    def moveTo(self, p):  # noqa: N802 (pen protocol)
        self.verbs.append("M")
        self.points.append(p)

    def lineTo(self, p):  # noqa: N802
        self.verbs.append("L")
        self.points.append(p)

    def qCurveTo(self, c, p):  # noqa: N802
        self.verbs.append("Q")
        self.points += [c, p]

    def curveTo(self, a, b, p):  # noqa: N802
        self.verbs.append("C")
        self.points += [a, b, p]

    def closePath(self):  # noqa: N802
        self.verbs.append("Z")

    def endPath(self):  # noqa: N802
        pass


def build_path(verbs: str, p: np.ndarray) -> skia.Path:
    path = skia.Path()
    pts = p.tolist()
    i = 0
    for v in verbs:
        if v == "M":
            path.moveTo(*pts[i])
            i += 1
        elif v == "L":
            path.lineTo(*pts[i])
            i += 1
        elif v == "Q":
            path.quadTo(*pts[i], *pts[i + 1])
            i += 2
        elif v == "C":
            path.cubicTo(*pts[i], *pts[i + 1], *pts[i + 2])
            i += 3
        else:
            path.close()
    return path


class Face:
    """One font at one weight. Everything in em units, y down, baseline at 0."""

    def __init__(self, path: Path, name: str, variations: dict[str, float] | None = None) -> None:
        self.name = name
        self.file = path
        blob = hb.Blob.from_file_path(str(path))
        face = hb.Face(blob)
        self.upem = face.upem
        self.font = hb.Font(face)
        if variations:
            self.font.set_variations(variations)
        self.chars = frozenset(face.unicodes)
        self._outlines: dict[int, tuple[str, np.ndarray]] = {}
        self._paths: dict[int, skia.Path] = {}

    def has(self, text: str) -> bool:
        return all(ord(c) in self.chars or c == " " for c in text)

    def shape(self, text: str, direction: str | None = None) -> list[tuple[int, float, float, float]]:
        """(glyph, advance, x offset, y offset) per glyph."""
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        if direction:
            buf.direction = direction
        hb.shape(self.font, buf)
        k = 1 / self.upem
        return [
            (i.codepoint, p.x_advance * k, p.x_offset * k, -p.y_offset * k)
            for i, p in zip(buf.glyph_infos, buf.glyph_positions)
        ]

    def outline(self, gid: int) -> tuple[str, np.ndarray]:
        o = self._outlines.get(gid)
        if o is None:
            pen = _Outline()
            self.font.draw_glyph_with_pen(gid, pen)
            pts = np.asarray(pen.points, np.float32).reshape(-1, 2) / self.upem
            pts = pts * np.float32([1, -1])
            o = ("".join(pen.verbs), pts)
            self._outlines[gid] = o
        return o

    def path(self, gid: int) -> skia.Path:
        p = self._paths.get(gid)
        if p is None:
            p = build_path(*self.outline(gid))
            self._paths[gid] = p
        return p


def _weights(path: Path) -> tuple[float, float] | None:
    face = hb.Face(hb.Blob.from_file_path(str(path)))
    for a in face.axis_infos:
        if a.tag == "wght":
            return a.min_value, a.max_value
    return None


class Library:
    """The downloaded fonts by role. Faces are opened when first used and stay open."""

    def __init__(self, data: Path, held_out: bool = False) -> None:
        self.data = data
        self.held_out = held_out
        self.print_cjk = self._google(S.PRINT_CJK)
        self.print_latin = self._google([n for n in S.PRINT_LATIN if n != "notoemoji"])
        self.hand_cjk = self._google(S.HAND_CJK)
        self.hand_latin = self._google(S.HAND_LATIN)
        self.emoji = self._google(["notoemoji"], everything=True)
        for name, (role, _u, _l, _t) in S.FILES.items():
            stem = name.rsplit(".", 1)[0]
            if role not in ("print", "hand") or (stem in S.HELD_OUT) != held_out:
                continue
            files = sorted(p for p in (data / "files" / stem).glob("*.[to]tf"))
            (self.print_cjk if role == "print" else self.hand_cjk).extend((stem, f) for f in files)
        self.lines = [
            data / "files" / n / f"{n}.svg" for n in S.EMS_FONTS if (n in S.HELD_OUT) == held_out
        ]

    def _google(self, names: list[str], everything: bool = False) -> list[tuple[str, Path]]:
        out: list[tuple[str, Path]] = []
        for n in names:
            if not everything and (n in S.HELD_OUT) != self.held_out:
                continue
            for f in sorted(self.data.glob(f"google-fonts/*/{n}/*.ttf")):
                out.append((n, f))
        return out


@lru_cache(maxsize=260)
def open_face(path: Path, name: str, wght: int | None = None) -> Face:
    return Face(path, name, {"wght": wght} if wght else None)


@lru_cache(maxsize=None)
def weight_range(path: Path) -> tuple[float, float] | None:
    return _weights(path)


# ---------------------------------------------------------------- one-line letters


_TOKEN = re.compile(r"([MLCQHVZmlcqhvz])|(-?\d*\.?\d+(?:[eE][-+]?\d+)?)")


def _svg_strokes(d: str) -> list[np.ndarray]:
    """The polylines of an SVG path (only the commands these fonts use)."""
    out: list[list[tuple[float, float]]] = []
    cmd = ""
    nums: list[float] = []
    x = y = 0.0

    def flush() -> None:
        nonlocal x, y, nums
        if not cmd:
            nums = []
            return
        up = cmd.upper()
        rel = cmd.islower()
        size = {"M": 2, "L": 2, "C": 6, "Q": 4, "H": 1, "V": 1, "Z": 0}[up]
        if up == "Z":
            if out and out[-1]:
                out[-1].append(out[-1][0])
            nums = []
            return
        first = True
        for k in range(0, len(nums) - size + 1, size):
            v = nums[k : k + size]
            if up == "H":
                x = v[0] + (x if rel else 0)
                out[-1].append((x, y))
                continue
            if up == "V":
                y = v[0] + (y if rel else 0)
                out[-1].append((x, y))
                continue
            pts = [(v[i] + (x if rel else 0), v[i + 1] + (y if rel else 0)) for i in range(0, size, 2)]
            if up == "M" and first:
                out.append([pts[0]])
            elif up in "ML":
                out[-1].append(pts[0])
            else:
                p0 = np.array([x, y])
                q = [p0, *map(np.array, pts)]
                for t in np.linspace(0, 1, 9)[1:]:
                    r = q
                    while len(r) > 1:
                        r = [a * (1 - t) + b * t for a, b in zip(r, r[1:])]
                    out[-1].append((float(r[0][0]), float(r[0][1])))
            x, y = pts[-1]
            first = False
        nums = []

    for m in _TOKEN.finditer(d):
        if m.group(1):
            flush()
            cmd = m.group(1)
            if cmd in "Zz":
                flush()
                cmd = ""
        else:
            nums.append(float(m.group(2)))
    flush()
    return [np.asarray(s, np.float32) for s in out if len(s) > 1]


class LineFont:
    """An SVG font whose letters are single lines (EMS fonts). em units, y down."""

    def __init__(self, path: Path) -> None:
        self.name = path.stem
        ns = "{http://www.w3.org/2000/svg}"
        root = ET.fromstring(path.read_bytes())
        font = root.find(f".//{ns}font")
        face = root.find(f".//{ns}font-face")
        assert font is not None and face is not None
        upem = float(face.get("units-per-em", "1000"))
        base = float(font.get("horiz-adv-x", upem / 2))
        self.glyphs: dict[str, tuple[float, list[np.ndarray]]] = {}
        for g in font.iter(f"{ns}glyph"):
            u = g.get("unicode")
            if not u or len(u) != 1:
                continue
            strokes = [s / upem * np.float32([1, -1]) for s in _svg_strokes(g.get("d") or "")]
            self.glyphs[u] = (float(g.get("horiz-adv-x", base)) / upem, strokes)

    def has(self, text: str) -> bool:
        return all(c in self.glyphs or c == " " for c in text)


@lru_cache(maxsize=None)
def open_lines(path: Path) -> LineFont:
    return LineFont(path)


@lru_cache(maxsize=1)
def _hanzi_file(path: Path) -> tuple[dict[str, list[np.ndarray]], dict[str, list[str]]]:
    lines: dict[str, list[np.ndarray]] = {}
    outlines: dict[str, list[str]] = {}
    with path.open(encoding="utf8") as f:
        for line in f:
            r = json.loads(line)
            lines[r["character"]] = [
                (np.asarray(m, np.float32) * np.float32([1, -1]) + np.float32([0, 900])) / 1024 for m in r["medians"]
            ]
            outlines[r["character"]] = r["strokes"]
    return lines, outlines


def hanzi(path: Path) -> dict[str, list[np.ndarray]]:
    """Middle lines of the strokes of each character, unit square, y down (Make Me a Hanzi)."""
    return _hanzi_file(path)[0]


class KaiFace:
    """The Kai of textbooks and exam papers: the outlines of the same strokes, as the brush and the type have them.

    The very characters that a hand of ours writes along their middle lines, so that the network learns the difference.
    Only ideographs; everything else comes from the fallbacks of the style.
    """

    name = "kai"

    def __init__(self, path: Path) -> None:
        self._strokes = _hanzi_file(path)[1]
        self.chars = frozenset(map(ord, self._strokes))
        self._paths: dict[int, skia.Path] = {}

    def shape(self, text: str, direction: str | None = None) -> list[tuple[int, float, float, float]]:
        return [(ord(c), 0.5 if c == " " else 1.0, 0.0, 0.0) for c in text]

    def path(self, gid: int) -> skia.Path:
        p = self._paths.get(gid)
        if p is None:
            p = skia.Path()
            for d in self._strokes.get(chr(gid), []):
                verbs = "".join(re.findall("[MLQCZ]", d))
                pts = np.array(re.findall(r"-?\d+\.?\d*", d), np.float32).reshape(-1, 2) * np.float32([1, -1]) / 1024
                x, y = pts[:, 0], pts[:, 1]
                # all round the same way, or crossings would become holes
                if float((x * np.roll(y, -1) - np.roll(x, -1) * y).sum()) < 0:
                    p.reverseAddPath(build_path(verbs, pts))
                else:
                    p.addPath(build_path(verbs, pts))
            p.setFillType(skia.PathFillType.kWinding)
            self._paths[gid] = p
        return p


@lru_cache(maxsize=1)
def kai_face(path: Path) -> KaiFace:
    return KaiFace(path)
