"""Formulas in two dimensions, in print and by hand: fractions, roots, powers, sums, matrices.

Printed mathematics leans, hangs above and below the line and has roots and brackets of every size. To a network that
has only seen lines of text that looks written, so formulas are set here the way a textbook sets them, and the same
formulas are also written with the pens of `pen.py`.
"""

from __future__ import annotations

import random
import sys
from pathlib import Path
from typing import Callable

import numpy as np
import skia

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glyphs import Face, open_face, weight_range  # noqa: E402
from pen import SIGNS  # noqa: E402

Tree = tuple
LOWER = "abcdkmnpqrstuvxyz"
GREEK = "αβγδεθλμπρστφω"


class Formulas:
    """Random formulas as trees; what a page shows is the business of `Press` and `Pencil`."""

    def __init__(self, r: random.Random) -> None:
        self.r = r

    def var(self) -> Tree:
        r = self.r
        k = r.random()
        return ("i", r.choice("xxxyyabcn" if k < 0.45 else LOWER if k < 0.75 else "ABCDEFMNPRSTV" if k < 0.88 else GREEK))

    def num(self) -> Tree:
        r = self.r
        return ("u", r.choice([str(r.randint(0, 9)), str(r.randint(1, 12)), str(r.randint(10, 99)), f"{r.randint(0, 9)}.{r.randint(1, 99)}"]))

    def atom(self, d: int) -> Tree:
        r = self.r
        k = r.random()
        if d <= 0 or k < 0.42:
            return self.var() if r.random() < 0.6 else self.num()
        if k < 0.62:
            return ("sup", self.var(), r.choice([("u", "2"), ("u", "2"), ("u", "3"), self.var(), ("row", (("u", "−"), self.num()))]), None)
        if k < 0.7:
            return ("sup", self.var(), None, r.choice([("u", "1"), ("u", "2"), ("i", "n"), ("i", "k"), ("u", "0")]))
        if k < 0.8:
            return ("frac", self.expr(d - 1), self.expr(d - 1))
        if k < 0.88:
            return ("root", self.expr(d - 1), r.choice([None, None, None, ("u", "3"), ("i", "n")]))
        if k < 0.95:
            return ("fence", r.choice(["()", "()", "()", "[]", "||", "{}"]), self.expr(d - 1))
        return ("row", (("f", r.choice(["sin", "cos", "tan", "ln", "log", "lg", "exp"])), r.choice([self.var(), ("u", "30°"), ("u", "60°")])))

    def term(self, d: int) -> Tree:
        r = self.r
        k = r.random()
        if k < 0.35:
            return ("row", (self.num(), self.atom(d)))
        if k < 0.5:
            return ("row", (self.var(), self.atom(d)))
        return self.atom(d)

    def expr(self, d: int, most: int = 3) -> Tree:
        r = self.r
        parts: list[Tree] = [("u", "−")] if r.random() < 0.12 else []
        parts.append(self.term(d))
        for _ in range(r.choices(range(most), [5, 4, 2][:most])[0]):
            parts += [("o", r.choice("++++−−−−×·÷±")), self.term(d)]
        return ("row", tuple(parts))

    def relation(self, d: int = 2) -> Tree:
        r = self.r
        return ("row", (self.expr(d), ("o", r.choice("=======<>≤≥≠≈")), self.expr(d)))

    def known(self) -> Tree:
        """The formulas everybody knows, with other letters."""
        r = self.r
        v = lambda: self.var()  # noqa: E731
        x, a, b, c, n = self.var(), v(), v(), v(), ("i", r.choice("nnkm"))
        two = ("u", "2")
        sq = lambda t: ("sup", t, two, None)  # noqa: E731
        row = lambda *t: ("row", t)  # noqa: E731
        eq, plus, minus = ("o", "="), ("o", "+"), ("o", "−")
        k = r.choice((0, 0, 17, *range(17)))
        if k == 17:
            return row(r.choice([("u", "Δ"), ("i", "D"), x]), eq, sq(b), minus, ("u", "4"), a, c, *r.choice([(), (eq, self.num()), (("o", ">"), ("u", "0"))]))
        if k == 0:
            return row(x, eq, ("frac", row(("u", "−"), b, ("o", "±"), ("root", row(sq(b), minus, ("u", "4"), a, c), None)), row(two, a)))
        if k == 1:
            low, high = row(n, eq, ("u", r.choice("01"))), r.choice([("u", "∞"), ("i", "n"), ("u", str(r.randint(3, 20)))])
            return row(self.expr(1, 2), eq, ("big", r.choice("∑∑∑∏"), low, high), self.atom(2))
        if k == 2:
            return row(("big", "∫", r.choice([self.num(), v(), None]), r.choice([self.num(), v()])), self.atom(2), ("i", "d"), x, eq, self.expr(2, 2))
        if k == 3:
            return row(("under", ("f", "lim"), row(x, ("u", "→"), r.choice([("u", "0"), ("u", "∞"), a]))), ("frac", self.expr(1), self.expr(1)), eq, self.expr(1, 2))
        if k == 4:
            rows, cols = r.choice([2, 2, 3]), r.choice([1, 2, 2, 3])
            cells = tuple(tuple(r.choice([self.num(), v(), self.num()]) for _ in range(cols)) for _ in range(rows))
            return row(("i", r.choice("ABCM")), eq, ("grid", cells, r.choice(["()", "[]", "||"])))
        if k == 5:
            cells = tuple((self.expr(1, 2), row(x, ("o", r.choice("<>≤≥=")), self.num())) for _ in range(r.choice([2, 2, 3])))
            return row(("i", r.choice("fgh")), ("fence", "()", x), eq, ("grid", cells, "{ "))
        if k == 6:
            t: Tree = ("frac", ("u", "1"), self.num())
            for _ in range(r.randint(1, 3)):
                t = ("frac", ("u", "1"), row(self.num(), plus, t))
            return row(self.num(), plus, t)
        if k == 7:
            return row(("frac", row(("i", "d"), a), row(("i", "d"), x)), eq, self.expr(2, 2))
        if k == 8:
            return row(sq(a), plus, sq(b), eq, sq(c))
        if k == 9:
            return row(("frac", sq(x), sq(a)), r.choice([plus, minus]), ("frac", sq(b), sq(c)), eq, ("u", "1"))
        if k == 10:  # mixed numbers and fractions of a primary school
            f = lambda: ("frac", ("u", str(r.randint(1, 12))), ("u", str(r.randint(2, 20))))  # noqa: E731
            return row(self.num() if r.random() < 0.4 else ("u", ""), f(), ("o", r.choice("+−×÷")), f(), eq, r.choice([f(), ("u", "")]))
        if k == 11:
            return row(("f", r.choice(["sin", "cos", "tan"])), ("u", r.choice(["30°", "45°", "60°"])), eq, ("frac", ("root", self.num(), None), two))
        if k == 12:
            return row(("i", r.choice("Sasu")), ("fence", "()", n), eq, ("frac", row(n, ("fence", "()", row(n, plus, ("u", "1")))), two))
        if k == 13:
            return row(("over", ("i", r.choice(["AB", "a", "CD", "b", "x"])), r.choice("→→¯^")), eq, self.expr(1))
        if k == 14:  # chemistry
            def m(name: str) -> Tree:
                parts = [("sup", ("u", ""), None, ("u", p)) if p.isdigit() else ("u", p) for p in name.split()]
                return ("row", tuple(parts if r.random() < 0.5 else [("u", str(r.randint(2, 6))), *parts]))

            left, right = r.choice(["H 2|O 2", "NaOH|HCl", "CH 4|O 2", "Fe 2 O 3|CO", "CaCO 3|HCl", "Cu|HNO 3"]).split("|")
            return row(m(left), plus, m(right), ("o", r.choice("→=")), m(r.choice(["CO 2", "NaCl", "Fe", "CuSO 4"])), plus, m("H 2 O"))
        if k == 15:
            return row(("grid", ((n,), (("i", "k"),)), "()"), eq, ("frac", row(n, ("u", "!")), row(("i", "k"), ("u", "!"), ("fence", "()", row(n, minus, ("i", "k"))), ("u", "!"))))
        return row(("i", r.choice("EFvPSVΔ")), eq, ("frac", ("u", "1"), two), ("i", r.choice("mabk")), sq(("i", r.choice("vtxc"))))

    def one(self) -> Tree:
        return self.known() if self.r.random() < 0.6 else self.relation(self.r.choice([1, 2, 2])) if self.r.random() < 0.7 else self.expr(2)


class Box:
    """Something set: its width and how far it reaches above and below the base line. `draw(x, y)` puts it there."""

    __slots__ = ("w", "up", "down", "draw")

    def __init__(self, w: float, up: float, down: float, draw: Callable[[float, float], None]) -> None:
        self.w, self.up, self.down, self.draw = w, up, down, draw


def row(boxes: list[Box]) -> Box:
    def draw(x: float, y: float) -> None:
        for b in boxes:
            b.draw(x, y)
            x += b.w

    return Box(sum(b.w for b in boxes), max((b.up for b in boxes), default=0), max((b.down for b in boxes), default=0), draw)


def moved(b: Box, dy: float) -> Box:
    return Box(b.w, b.up - dy, b.down + dy, lambda x, y: b.draw(x, y + dy))


class Setter:
    """Sets trees with the letters, lines and signs of a subclass. `size` is the height of the em in pixels."""

    axis = 0.26  # height of fraction bars above the base line, in em

    def __init__(self, r: random.Random, size: float) -> None:
        self.r, self.size = r, size
        self.script = r.uniform(0.62, 0.76)
        self.thick = r.uniform(0.035, 0.06)

    # what a subclass draws
    def run(self, s: str, size: float, style: str) -> Box: ...
    def bar(self, x0: float, y0: float, x1: float, y1: float, size: float) -> None: ...
    def root_sign(self, x: float, top: float, bottom: float, size: float) -> None: ...
    def fence_sign(self, c: str, x: float, top: float, bottom: float, w: float, size: float) -> None: ...
    def big_sign(self, c: str, size: float) -> Box: ...

    def set(self, t: Tree, size: float | None = None) -> Box:
        z = size or self.size
        kind = t[0]
        if kind in "iuf":
            return self.run(t[1], z, kind)
        if kind == "o":
            b = self.run(t[1], z, "u")
            gap = z * 0.24
            return Box(b.w + 2 * gap, b.up, b.down, lambda x, y: b.draw(x + gap, y))
        if kind == "row":
            return row([self.set(c, z) for c in t[1]])
        small = max(z * self.script, self.size * 0.45)
        if kind == "sup":
            base = self.set(t[1], z)
            up = self.set(t[2], small) if t[2] else None
            low = self.set(t[3], small) if t[3] else None
            up_at, low_at = -max(0.36 * z, base.up - 0.35 * small), max(0.16 * z, base.down)
            w = max(up.w if up else 0, low.w if low else 0) + 0.05 * z

            def scripts(x: float, y: float) -> None:
                base.draw(x, y)
                if up:
                    up.draw(x + base.w + 0.03 * z, y + up_at)
                if low:
                    low.draw(x + base.w, y + low_at)

            return Box(base.w + w, max(base.up, up.up - up_at if up else 0), max(base.down, low.down + low_at if low else 0), scripts)
        if kind == "frac":
            inner = z if z >= self.size and self.r.random() < 0.6 else max(small, z * 0.72)
            a, b = self.set(t[1], inner), self.set(t[2], inner)
            w = max(a.w, b.w) + 0.24 * z
            ax, gap = self.axis * z, 0.14 * z

            def frac(x: float, y: float) -> None:
                self.bar(x + 0.04 * z, y - ax, x + w - 0.04 * z, y - ax, z)
                a.draw(x + (w - a.w) / 2, y - ax - gap - a.down)
                b.draw(x + (w - b.w) / 2, y - ax + gap + b.up)

            return Box(w + 0.06 * z, ax + gap + a.down + a.up, -ax + gap + b.up + b.down, frac)
        if kind == "root":
            a = self.set(t[1], z)
            idx = self.set(t[2], small * 0.8) if t[2] else None
            sign = 0.72 * z
            up, down = a.up + 0.16 * z, max(a.down, 0.04 * z)

            def root(x: float, y: float) -> None:
                self.root_sign(x, y - up, y + down, z)
                self.bar(x + sign, y - up, x + sign + a.w + 0.1 * z, y - up, z)
                a.draw(x + sign + 0.05 * z, y)
                if idx:
                    idx.draw(x + 0.02 * z, y - up * 0.55)

            return Box(sign + a.w + 0.16 * z, up + 0.05 * z, down, root)
        if kind == "fence":
            a = self.set(t[2], z)
            return self.fenced(a, t[1], z)
        if kind == "grid":
            cells = [[self.set(c, z) for c in line] for line in t[1]]
            n = max(len(line) for line in cells)
            wide = [max((line[j].w for line in cells if j < len(line)), default=0) for j in range(n)]
            step = [max(b.up for b in line) + max(b.down for b in line) for line in cells]
            gap_x, gap_y = self.r.uniform(0.6, 1.2) * z, self.r.uniform(0.25, 0.5) * z
            total = sum(step) + gap_y * (len(cells) - 1)
            up = total / 2 + self.axis * z
            left = t[2].endswith(" ")

            def grid(x: float, y: float) -> None:
                top = y - up
                for line, s in zip(cells, step):
                    base = top + max(b.up for b in line)
                    at = x
                    for b, w in zip(line, wide):
                        b.draw(at if left else at + (w - b.w) / 2, base)
                        at += w + gap_x
                    top += s + gap_y

            return self.fenced(Box(sum(wide) + gap_x * (n - 1), up, total - up, grid), t[2], z)
        if kind in ("big", "under"):
            sign = self.big_sign(t[1], z) if kind == "big" else self.set(t[1], z)
            lo = self.set(t[2], small) if t[2] else None
            hi = self.set(t[3], small) if kind == "big" and t[3] else None
            if kind == "big" and t[1] == "∫":
                w = max(lo.w if lo else 0, hi.w if hi else 0)

                def integral(x: float, y: float) -> None:
                    sign.draw(x, y)
                    if hi:
                        hi.draw(x + sign.w, y - sign.up + hi.up * 0.7)
                    if lo:
                        lo.draw(x + sign.w * 0.7, y + sign.down)

                return Box(sign.w + w + 0.12 * z, sign.up + 0.2 * z, sign.down + (lo.down if lo else 0), integral)
            w = max(sign.w, lo.w if lo else 0, hi.w if hi else 0)

            def limits(x: float, y: float) -> None:
                sign.draw(x + (w - sign.w) / 2, y)
                if hi:
                    hi.draw(x + (w - hi.w) / 2, y - sign.up - 0.1 * z - hi.down)
                if lo:
                    lo.draw(x + (w - lo.w) / 2, y + sign.down + 0.1 * z + lo.up)

            return Box(w + 0.18 * z, sign.up + (0.1 * z + hi.up + hi.down if hi else 0), sign.down + (0.1 * z + lo.up + lo.down if lo else 0), limits)
        if kind == "over":
            a = self.set(t[1], z)

            def over(x: float, y: float) -> None:
                a.draw(x, y)
                top = y - a.up - 0.12 * z
                self.bar(x, top, x + a.w, top, z)
                if t[2] == "→":
                    self.bar(x + a.w - 0.16 * z, top - 0.1 * z, x + a.w, top, z)
                    self.bar(x + a.w - 0.16 * z, top + 0.1 * z, x + a.w, top, z)

            return Box(a.w + 0.04 * z, a.up + 0.24 * z, a.down, over)
        raise ValueError(kind)

    def fenced(self, a: Box, signs: str, z: float) -> Box:
        up, down = max(a.up + 0.06 * z, 0.74 * z), max(a.down + 0.06 * z, 0.22 * z)
        w = z * (0.3 + 0.05 * min(6, (up + down) / z))

        def draw(x: float, y: float) -> None:
            if signs[0] != " ":
                self.fence_sign(signs[0], x, y - up, y + down, w, z)
            a.draw(x + w, y)
            if signs[-1] != " ":
                self.fence_sign(signs[-1], x + w + a.w, y - up, y + down, w, z)

        return Box(2 * w + a.w, up, down, draw)


class Press(Setter):
    """Print: letters from the fonts of mathematics or from a serif with its italics."""

    def __init__(self, sheet, size: float, dark: float) -> None:
        super().__init__(sheet.r, size)
        r = sheet.r
        self.s, self.dark = sheet, dark
        self.bold = r.choice([0, 0, 0, 0.015, 0.03])
        lib = sheet.lib
        files = {} if lib.held_out else {p.name: p for p in sorted((lib.data / "files" / "katex").glob("*.ttf"))}
        stix = next((open_face(p, n) for n, p in lib.print_latin if n == "stixtwomath"), None)
        sans = next((open_face(p, n) for n, p in lib.print_latin if n == "notosansmath"), None)
        self.stix = stix or sans
        k = r.random()
        self.alphabet = False  # letters of the mathematical alphabets (one font for all)
        self.sizes: list[Face] = []
        if files and k < 0.45:
            cut = "Bold" if r.random() < 0.12 else "Regular"
            self.main = open_face(files[f"KaTeX_Main-{cut}.ttf"], "katex")
            self.letters = open_face(files["KaTeX_Math-BoldItalic.ttf" if cut == "Bold" else "KaTeX_Math-Italic.ttf"], "katex")
            self.sizes = [open_face(files[f"KaTeX_Size{i}-Regular.ttf"], "katex") for i in (1, 2, 3, 4)]
        elif k < 0.6 and self.stix:
            self.main = self.letters = self.stix if r.random() < 0.7 or not sans else sans
            self.alphabet = True
        else:
            pairs = []
            for n, p in lib.print_latin:
                if "Italic" not in p.name and any(m == n and "Italic" in q.name for m, q in lib.print_latin):
                    pairs.append((n, p))
            times = [x for x in pairs if x[0] == "tinos"]
            name, plain = r.choice(times) if times and r.random() < 0.45 else r.choice(pairs)
            weight = r.choice([400, 400, 400, 500, 700])
            slanted = r.choice([(n, p) for n, p in lib.print_latin if n == name and "Italic" in p.name])
            self.main = self._open(name, plain, weight)
            self.letters = self._open(name, slanted[1], weight) if r.random() < 0.9 else self.main

    @staticmethod
    def _open(name: str, path: Path, weight: int) -> Face:
        w = weight_range(path)
        return open_face(path, name, int(min(w[1], max(w[0], weight))) if w else None)

    def _paint(self) -> skia.Paint:
        p = self.s.paint(self.dark)
        if self.bold:
            p.setStyle(skia.Paint.kStrokeAndFill_Style)
            p.setStrokeWidth(self.bold)
        return p

    def _glyph(self, c: str, italic: bool) -> tuple[Face, int, float]:
        f = self.letters if italic else self.main
        if self.alphabet and italic and c.isascii() and c.isalpha():
            c = "ℎ" if c == "h" else chr((0x1D44E + ord(c) - 97) if c.islower() else (0x1D434 + ord(c) - 65))
        for face in (f, self.main, self.stix, *self.s.fallbacks()):
            if face and ord(c) in face.chars:
                gid, adv, _x, _y = face.shape(c)[0]
                return face, gid, adv
        gid, adv, _x, _y = f.shape("x")[0]
        return f, gid, adv

    def _put(self, face: Face, gid: int, x: float, y: float, kx: float, ky: float) -> None:
        c = self.s.canvas
        c.save()
        c.translate(x, y)
        c.scale(kx, ky)
        c.drawPath(face.path(gid), self._paint())
        c.restore()

    def run(self, s: str, size: float, style: str) -> Box:
        glyphs = [self._glyph(c, style == "i") for c in s]
        up = max((-f.path(g).getBounds().top() for f, g, _ in glyphs), default=0.4) * size
        down = max((f.path(g).getBounds().bottom() for f, g, _ in glyphs), default=0) * size
        lead = 0.12 * size if style == "f" else 0

        def draw(x: float, y: float) -> None:
            for f, g, adv in glyphs:
                self._put(f, g, x, y, size, size)
                x += adv * size

        return Box(sum(a for _f, _g, a in glyphs) * size + lead, max(0.0, up), max(0.0, down), draw)

    def bar(self, x0: float, y0: float, x1: float, y1: float, size: float) -> None:
        self.s.canvas.drawLine(x0, y0, x1, y1, self.s.paint(self.dark, max(0.6, self.thick * size)))

    def _fit(self, c: str, x: float, top: float, bottom: float, w: float) -> bool:
        """A sign stretched into a box, from the face whose own size is nearest."""
        best = None
        for f in (*self.sizes, self.main, self.stix):
            if not f or ord(c) not in f.chars:
                continue
            gid = f.shape(c)[0][0]
            b = f.path(gid).getBounds()
            if b.height() <= 0:
                continue
            off = abs(np.log((bottom - top) / self.size / b.height()))
            if best is None or off < best[0]:
                best = (off, f, gid, b)
        if not best:
            return False
        _off, f, gid, b = best
        ky = (bottom - top) / b.height()
        kx = min(w / max(b.width(), 0.05), ky if self.r.random() < 0.5 else max(self.size, 0.5 * ky))
        self._put(f, gid, x + (w - b.width() * kx) / 2 - b.left() * kx, top - b.top() * ky, kx, ky)
        return True

    def root_sign(self, x: float, top: float, bottom: float, size: float) -> None:
        w = 0.72 * size
        if self.sizes or self.r.random() < 0.4:
            f = next((f for f in (*self.sizes, self.main, self.stix) if f and ord("√") in f.chars), None)
            if f:
                gid = f.shape("√")[0][0]
                b = f.path(gid).getBounds()
                kx, ky = w / b.width(), (bottom - top + self.thick * size * 0.5) / b.height()
                self._put(f, gid, x - b.left() * kx, top - self.thick * size * 0.5 - b.top() * ky, kx, ky)
                return
        h = bottom - top
        p = skia.Path()
        t = self.thick * size
        a = [(x + 0.02 * size, bottom - 0.42 * min(h, 1.6 * size)), (x + 0.2 * size, bottom - 0.52 * min(h, 1.6 * size)), (x + 0.42 * size, bottom - 0.1 * size), (x + w - 0.6 * t, top - 0.5 * t), (x + w + t, top - 0.5 * t), (x + w + t, top + 0.5 * t), (x + w, top + 0.5 * t), (x + 0.42 * size, bottom), (x + 0.36 * size, bottom), (x + 0.14 * size, bottom - 0.46 * min(h, 1.6 * size)), (x + 0.04 * size, bottom - 0.4 * min(h, 1.6 * size))]
        p.addPoly([skia.Point(*q) for q in a], True)
        self.s.canvas.drawPath(p, self.s.paint(self.dark, fill=True))

    def fence_sign(self, c: str, x: float, top: float, bottom: float, w: float, size: float) -> None:
        if c == "|":
            self.bar(x + w / 2, top, x + w / 2, bottom, size)
        else:
            self._fit(c, x + 0.04 * size, top, bottom, w - 0.08 * size)

    def big_sign(self, c: str, size: float) -> Box:
        k = self.r.uniform(1.25, 1.7) if c != "∫" else self.r.uniform(1.7, 2.4)
        f = next((f for f in (*self.sizes[1:2], *self.sizes[:1], self.stix, self.main) if f and ord(c) in f.chars), None)
        if not f:
            return self.run(c, size, "u")
        gid = f.shape(c)[0][0]
        b = f.path(gid).getBounds()
        z = k * size / b.height()
        up = k * size / 2 + self.axis * size

        return Box(b.width() * z + 0.08 * size, up, k * size - up, lambda x, y: self._put(f, gid, x - b.left() * z + 0.04 * size, y - up - b.top() * z, z, z))


class Pencil(Setter):
    """The same by hand: every sign and every line is a stroke of the writer's pen."""

    def __init__(self, r: random.Random, hand, size: float) -> None:
        super().__init__(r, size)
        self.h = hand
        self.axis = r.uniform(0.22, 0.4)

    def run(self, s: str, size: float, style: str) -> Box:
        w = self.h.writer
        s = s.replace("−", "-").replace("·", ".")
        # signs that this hand does not have are left out, letters replaced
        s = "".join(c if c in SIGNS or w._face(c) else self.r.choice("abxyn") if c.isalpha() else "" for c in s)

        def draw(x: float, y: float) -> None:
            if s:
                w.write(x, y + self.r.gauss(0, 0.02) * size, s, size)

        return Box(w.measure(s, size) + 0.06 * size, 0.78 * size, 0.08 * size, draw)

    def bar(self, x0: float, y0: float, x1: float, y1: float, size: float) -> None:
        j = lambda: self.r.gauss(0, 0.03) * size  # noqa: E731
        self.h.pen.line(x0 + j(), y0 + j(), x1 + j(), y1 + j())

    def root_sign(self, x: float, top: float, bottom: float, size: float) -> None:
        r, h = self.r, bottom - top
        q = [(0, bottom - 0.38 * h), (0.16 * size, bottom - 0.5 * h), (0.38 * size, bottom + 0.02 * size), (0.72 * size, top)]
        self.h.pen.stroke(np.float32([(x + a + r.gauss(0, 0.03) * size, b + r.gauss(0, 0.03) * size) for a, b in q]))

    def fence_sign(self, c: str, x: float, top: float, bottom: float, w: float, size: float) -> None:
        if c in "{}":
            self.h.pen.brace(x + w * 0.5, top, bottom, 1 if c == "{" else -1)
            return
        side = -1 if c in "([" else 1 if c in ")]" else 0
        t = np.linspace(-1, 1, 9)
        bow = (1 - t**2) * 0.5 * w * side if c in "()" else 0 * t
        self.h.pen.stroke(np.float32(np.stack([x + w * (0.5 - 0.25 * side) + bow, (top + bottom) / 2 + t * (bottom - top) / 2], 1)))

    def big_sign(self, c: str, size: float) -> Box:
        z = size * (1.3 if c != "∫" else 1.8)
        shapes = {
            "∑": [[(0.8, 0.05), (0.1, 0), (0.5, 0.5), (0.08, 1), (0.85, 0.96)]],
            "∏": [[(0.05, 0.02), (0.95, 0)], [(0.25, 0), (0.22, 1)], [(0.75, 0), (0.78, 1)]],
            "∫": [[(0.62, 0.08), (0.5, 0), (0.38, 0.12), (0.32, 0.5), (0.26, 0.88), (0.14, 1), (0.02, 0.92)]],
        }
        up = z / 2 + self.axis * size

        def draw(x: float, y: float) -> None:
            for part in shapes[c]:
                self.h.pen.stroke(np.float32([(x + (a * 0.72 + self.r.gauss(0, 0.02)) * z, y - up + (b + self.r.gauss(0, 0.02)) * z) for a, b in part]))

        return Box(0.75 * z, up, z - up, draw)
