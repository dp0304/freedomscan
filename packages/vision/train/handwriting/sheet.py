"""The printed layer of a page: text with line breaking, rules, tables, figures, stamps, pictures."""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import cv2
import numpy as np
import skia

sys.path.insert(0, str(Path(__file__).resolve().parent))
import texts as T  # noqa: E402
from glyphs import Face, KaiFace, Library, kai_face, open_face, weight_range  # noqa: E402

LATIN_LANGS = ("en", "latin", "cyr", "greek", "thai", "deva", "arab", "hebr")
KAI = 0.2  # share of the Chinese styles in the Kai of textbooks, the print that looks most like writing
_SCRIPT_FONT = {"thai": "notosansthai", "deva": "notosansdevanagari", "arab": "notonaskharabic", "hebr": "notosanshebrew"}


class Style:
    """A typeface with size and strength of the ink."""

    def __init__(self, face: Face, size: float, dark: float, bold: float = 0.0, skew: float = 0.0, track: float = 0.0, fallback: tuple[Face, ...] = ()) -> None:
        self.face, self.size, self.dark, self.bold, self.skew, self.track, self.fallback = face, size, dark, bold, skew, track, fallback
        self._atoms: dict[str, tuple[list[tuple[Face, int, float, float, float]], float]] = {}

    def but(self, **kw) -> "Style":
        d = dict(face=self.face, size=self.size, dark=self.dark, bold=self.bold, skew=self.skew, track=self.track, fallback=self.fallback)
        d.update(kw)
        return Style(**d)

    def atom(self, s: str) -> tuple[list[tuple[Face, int, float, float, float]], float]:
        """Glyphs (face, id, x, dx, dy) and width of a piece of text, in em."""
        hit = self._atoms.get(s)
        if hit:
            return hit
        out: list[tuple[Face, int, float, float, float]] = []
        x = 0.0
        run = ""
        cur: Face | None = None

        def flush() -> None:
            nonlocal x, run
            if run and cur:
                for gid, adv, ox, oy in cur.shape(run):
                    out.append((cur, gid, x + ox, 0.0, oy))
                    x += adv + self.track
            run = ""

        for c in s:
            f = self.face
            if ord(c) not in f.chars and c != " ":
                f = next((k for k in self.fallback if ord(c) in k.chars), f)
            if f is not cur:
                flush()
                cur = f
            run += c
        flush()
        self._atoms[s] = (out, x)
        return out, x

    def width(self, s: str) -> float:
        return sum(self.atom(a)[1] for a in split(s)) * self.size


def split(s: str) -> list[str]:
    """Pieces between which a line may break: words with their space, single ideographs."""
    out: list[str] = []
    word = ""
    for c in s:
        if ord(c) >= 0x2E80 and not (0xAC00 <= ord(c) < 0xD7A4):
            if word:
                out.append(word)
                word = ""
            if out and c in "，。、；：？！）》」』”’" and out[-1] and ord(out[-1][-1]) >= 0x2E80:
                out[-1] += c
            else:
                out.append(c)
        else:
            word += c
            if c == " ":
                out.append(word)
                word = ""
    if word:
        out.append(word)
    return out


class Sheet:
    """A page of paper. Print goes to `canvas` (red = darkness, green = cover)."""

    def __init__(self, r: random.Random, g: np.random.Generator, lib: Library, w_mm: float, h_mm: float, dpi: float) -> None:
        self.r, self.g, self.lib = r, g, lib
        self.u = dpi / 25.4
        self.w, self.h = int(w_mm * self.u), int(h_mm * self.u)
        self.dpi = dpi
        self.pic = np.zeros((self.h, self.w, 4), np.uint8)
        self.pic[:, :, 3] = 255
        self.surface = skia.Surface(self.pic, colorType=skia.kRGBA_8888_ColorType)
        self.canvas = self.surface.getCanvas()
        # things that are neither print nor writing: tints, highlighters, folds
        self.tint = np.zeros((self.h, self.w), np.float32)

    # ---- styles

    def pt(self, size: float) -> float:
        return size * self.dpi / 72

    def face(self, lang: str, latin: bool = False) -> Face:
        r, lib = self.r, self.lib
        if lang in _SCRIPT_FONT:
            pool = [f for f in lib.print_latin if f[0] == _SCRIPT_FONT[lang]] or lib.print_latin
        elif lang in LATIN_LANGS or latin:
            pool = [f for f in lib.print_latin if not f[0].startswith(("notosansthai", "notosansdeva", "notonaskh", "notosansarab", "notosanshebr", "notosansmath", "notosanssymb"))]
        elif lang in ("hans", "hant") and r.random() < KAI:
            return kai_face(lib.data / "files" / "hanzi-strokes" / "hanzi-strokes.txt")
        else:
            want = {
                "hans": ("notoserifsc", "notosanssc", "wenkai", "zhuque", "zcool", "wdxllubrifontsc", "lxgwwenkaitc"),
                "hant": ("notoseriftc", "notosanstc", "lxgwwenkaitc", "wenkai", "zhuque", "cactus", "chocolate", "chiron", "huninn", "bpmf", "wdxllubrifonttc", "uoqm"),
                "ja": ("notoserifjp", "notosansjp", "bizud", "shippori", "zen", "mplus", "kosugi", "sawarabi", "kaisei", "hina", "ibmplexsansjp", "yuji", "dotgothic", "kiwi"),
                "ko": ("notoserifkr", "notosanskr", "ibmplexsanskr", "nanum", "gowun", "batang", "gulim", "gungsuh"),
            }[lang]
            pool = [f for f in lib.print_cjk if f[0].startswith(want)] or lib.print_cjk
            # families with nine weights would drown the others
            names = sorted({f[0] for f in pool})
            name = r.choice(names)
            if r.random() < 0.3:
                name = r.choice([n for n in names if n.startswith(("wenkai", "lxgwwenkai", "zhuque", "yuji", "bpmfzihi", "notoserif"))] or names)
            pool = [f for f in pool if f[0] == name]
        if lang in LATIN_LANGS or latin:
            name = r.choice(sorted({f[0] for f in pool}))
            pool = [f for f in pool if f[0] == name]
        f = r.choice(pool)
        w = weight_range(f[1])
        wght = None
        if w:
            wght = int(min(w[1], max(w[0], r.choice([300, 400, 400, 400, 500, 700]))))
        return open_face(f[1], f[0], wght)

    def fallbacks(self) -> tuple[Face, ...]:
        by = {f[0]: f[1] for f in self.lib.print_latin + self.lib.print_cjk}
        names = ["notosanssc", "notosanstc", "stixtwomath", "notosansmath", "notosanssymbols2", "notosanssymbols", "notosansjp", "notosanskr", "notosans", *_SCRIPT_FONT.values()]
        return tuple(open_face(by[n], n, 400 if weight_range(by[n]) else None) for n in names if n in by)

    def style(self, lang: str, size_pt: float, dark: float | None = None, latin: bool = False) -> Style:
        r = self.r
        d = dark if dark is not None else r.choice([r.uniform(0.82, 0.97), r.uniform(0.82, 0.97), r.uniform(0.6, 0.9), r.uniform(0.3, 0.6)])
        face = self.face(lang, latin)
        own: tuple[Face, ...] = ()
        if isinstance(face, KaiFace):  # letters and digits between Kai come from a face of their own, often a Times
            times = [f for f in self.lib.print_latin if f[1].name == "Tinos-Regular.ttf"]
            own = (open_face(times[0][1], times[0][0]) if times and r.random() < 0.5 else self.face("en", True),)
        return Style(
            face, self.pt(size_pt), d,
            bold=r.choice([0, 0, 0, 0.012, 0.03]), skew=r.choice([0, 0, 0, 0, 0, 0.2]) if lang in LATIN_LANGS or latin else r.choice([0] * 14 + [0.2]),
            track=r.choice([0, 0, 0, 0.02, 0.06]), fallback=own + self.fallbacks(),
        )

    def paint(self, dark: float, width: float = 0.0, dash: tuple[float, ...] | None = None, fill: bool = False) -> skia.Paint:
        p = skia.Paint(AntiAlias=True, Color=skia.Color(int(255 * max(0.03, min(1, dark))), 255, 0), BlendMode=skia.BlendMode.kLighten)
        if width and not fill:
            p.setStyle(skia.Paint.kStroke_Style)
            p.setStrokeWidth(width)
            p.setStrokeCap(skia.Paint.kButt_Cap)
            p.setStrokeJoin(skia.Paint.kMiter_Join)
            if dash:
                p.setPathEffect(skia.DashPathEffect.Make(list(dash), 0))
        return p

    # ---- text

    def text(self, x: float, y: float, s: str, st: Style, turn: float = 0.0) -> float:
        """One line from x on the baseline y. Returns its width."""
        c = self.canvas
        p = self.paint(st.dark)
        if st.bold:
            p.setStyle(skia.Paint.kStrokeAndFill_Style)
            p.setStrokeWidth(st.bold)
        c.save()
        c.translate(x, y)
        if turn:
            c.rotate(turn)
        c.scale(st.size, st.size)
        if st.skew:
            c.skew(-st.skew, 0)
        at = 0.0
        for a in split(s):
            glyphs, w = st.atom(a)
            for f, gid, gx, dx, dy in glyphs:
                path = f.path(gid)
                if path.isEmpty():
                    continue
                c.save()
                c.translate(at + gx + dx, dy)
                c.drawPath(path, p)
                c.restore()
            at += w
        c.restore()
        return at * st.size

    def flow(self, tokens: list[tuple], x0: float, x1: float, y: float, st: Style, leading: float, indent: float = 0.0) -> tuple[float, list[dict]]:
        """Sets text with gaps for answers between x0 and x1 from the baseline y on. Tokens: ("t", text),
        ("set", a formula), ("gap", width in px, kind). Returns the baseline after the last line and where things landed."""
        x = x0 + indent
        placed: list[dict] = []
        for tok in tokens:
            if tok[0] == "t":
                for a in split(tok[1]):
                    w = st.atom(a)[1] * st.size
                    if x + w > x1 and x > x0 + 1:
                        x = x0
                        y += leading
                    self.text(x, y, a, st)
                    placed.append({"kind": "word", "x0": x, "x1": x + w, "y": y, "text": a})
                    x += w
            elif tok[0] == "set":
                box = tok[1]
                if x + box.w > x1 and x > x0 + 1:
                    x = x0
                    y += leading
                box.draw(x, y)
                placed.append({"kind": "word", "x0": x, "x1": x + box.w, "y": y, "text": ""})
                x += box.w
            else:
                _t, w, kind = tok[:3]
                w = min(w, x1 - x0)
                if x + w > x1:
                    x = x0
                    y += leading
                if kind == "line":
                    self.canvas.drawLine(x, y + 0.14 * st.size, x + w, y + 0.14 * st.size, self.paint(st.dark, max(1.0, 0.045 * st.size)))
                elif kind == "dots":
                    self.canvas.drawLine(x, y + 0.14 * st.size, x + w, y + 0.14 * st.size, self.paint(st.dark, max(1.0, 0.07 * st.size), (0.07 * st.size, 0.16 * st.size)))
                elif kind == "box":
                    self.canvas.drawRect(skia.Rect.MakeLTRB(x + 1, y - 0.95 * st.size, x + w - 1, y + 0.25 * st.size), self.paint(st.dark, max(1.0, 0.045 * st.size)))
                elif kind == "paren":
                    a, b = ("（", "）") if (ord("（") in st.face.chars or isinstance(st.face, KaiFace)) and self.r.random() < 0.6 else ("(", ")")
                    wa = self.text(x, y, a, st)
                    wb = st.width(b)
                    self.text(x + max(wa, w - wb), y, b, st)
                    placed.append({"kind": "gap", "x0": x + wa, "x1": x + max(wa, w - wb), "y": y, "gap": kind, "answer": tok[3] if len(tok) > 3 else None})
                    x += max(w, wa + wb)
                    continue
                placed.append({"kind": "gap", "x0": x, "x1": x + w, "y": y, "gap": kind, "answer": tok[3] if len(tok) > 3 else None})
                x += w
        return y + leading, placed

    # ---- lines

    def rule(self, x0: float, y0: float, x1: float, y1: float, mm: float = 0.2, dark: float = 0.85, kind: str = "solid") -> None:
        w = max(0.7, mm * self.u)
        dash = {"solid": None, "dash": (2.2 * self.u, 1.2 * self.u), "short": (1.0 * self.u, 0.8 * self.u), "dots": (w, 2.2 * w), "loose": (w, 4.5 * w)}[kind]
        if kind in ("dots", "loose") and self.r.random() < 0.5:
            p = self.paint(dark, w, (0.01, dash[0] + dash[1]))
            p.setStrokeCap(skia.Paint.kRound_Cap)
            self.canvas.drawLine(x0, y0, x1, y1, p)
            return
        self.canvas.drawLine(x0, y0, x1, y1, self.paint(dark, w, dash))

    def rect(self, x0: float, y0: float, x1: float, y1: float, mm: float = 0.2, dark: float = 0.85, radius: float = 0.0, fill: float = 0.0) -> None:
        q = skia.Rect.MakeLTRB(x0, y0, x1, y1)
        if fill:
            self.shade(x0, y0, x1, y1, fill)
        if radius:
            self.canvas.drawRoundRect(q, radius, radius, self.paint(dark, max(0.7, mm * self.u)))
        else:
            self.canvas.drawRect(q, self.paint(dark, max(0.7, mm * self.u)))

    def shade(self, x0: float, y0: float, x1: float, y1: float, dark: float) -> None:
        """A light tint: part of the paper as far as the network is concerned."""
        a, b, c, d = (int(max(0, v)) for v in (y0, y1, x0, x1))
        self.tint[a:b, c:d] = np.maximum(self.tint[a:b, c:d], dark)

    def curve(self, pts: np.ndarray, mm: float, dark: float, dash: tuple[float, ...] | None = None, closed: bool = False, fill: bool = False) -> None:
        p = skia.Path()
        p.addPoly([skia.Point(float(a), float(b)) for a, b in pts], closed)
        q = self.paint(dark, max(0.7, mm * self.u), dash, fill)
        if not fill:
            q.setStrokeJoin(skia.Paint.kRound_Join)
        self.canvas.drawPath(p, q)

    # ---- pictures

    def photo(self, x0: float, y0: float, x1: float, y1: float) -> None:
        """A printed photograph: clouds, edges, maybe as halftone."""
        r, g = self.r, self.g
        w, h = int(x1 - x0), int(y1 - y0)
        if w < 8 or h < 8:
            return
        a = np.zeros((h, w), np.float32)
        for k in (3, 6, 14, 40):
            n = g.normal(size=(max(2, h * k // max(w, h) + 2), max(2, w * k // max(w, h) + 2))).astype(np.float32)
            a += cv2.resize(n, (w, h), interpolation=cv2.INTER_CUBIC) / math.sqrt(k)
        for _ in range(r.randint(2, 9)):
            cx, cy = r.uniform(0, w), r.uniform(0, h)
            pts = np.int32([(cx + r.gauss(0, 0.2) * w, cy + r.gauss(0, 0.2) * h) for _ in range(r.randint(3, 7))])
            cv2.fillPoly(a, [pts], float(r.gauss(0, 1.3)))
        a = cv2.GaussianBlur(a, (0, 0), r.uniform(0.6, 2.5))
        a = (a - a.min()) / max(1e-6, a.max() - a.min())
        a = np.clip(r.uniform(0.0, 0.3) + a * r.uniform(0.5, 0.95), 0, 1)
        if r.random() < 0.4:
            f = 2 * math.pi / (r.uniform(0.35, 0.8) * self.u)
            t = r.uniform(0, 1.57)
            yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
            s = (np.sin(f * (xx * math.cos(t) + yy * math.sin(t))) * np.sin(f * (yy * math.cos(t) - xx * math.sin(t))) + 1) / 2
            a = np.clip((a - s) * 4 + 0.5, 0, 1) * 0.9
        box = self.pic[int(y0) : int(y0) + h, int(x0) : int(x0) + w]
        a = a[: box.shape[0], : box.shape[1]]
        box[:, :, 0] = np.maximum(box[:, :, 0], (a * 255).astype(np.uint8))
        box[:, :, 1] = 255

    def code(self, x0: float, y0: float, size: float, dark: float) -> None:
        """A QR code."""
        n = self.r.choice([21, 25, 29, 33])
        k = size / n
        m = self.g.random((n, n)) < 0.5
        for a, b in ((0, 0), (0, n - 7), (n - 7, 0)):
            m[a : a + 7, b : b + 7] = True
            m[a + 1 : a + 6, b + 1 : b + 6] = False
            m[a + 2 : a + 5, b + 2 : b + 5] = True
        p = self.paint(dark)
        path = skia.Path()
        for i, j in zip(*np.nonzero(m)):
            path.addRect(skia.Rect.MakeXYWH(x0 + j * k, y0 + i * k, k * 1.02, k * 1.02))
        self.canvas.drawPath(path, p)

    def bars(self, x0: float, y0: float, w: float, h: float, dark: float) -> None:
        x = x0
        k = self.r.uniform(0.2, 0.38) * self.u
        path = skia.Path()
        while x < x0 + w:
            b = k * self.r.choice([1, 1, 2, 3])
            path.addRect(skia.Rect.MakeXYWH(x, y0, b, h))
            x += b + k * self.r.choice([1, 1, 2, 3])
        self.canvas.drawPath(path, self.paint(dark))

    def stamp(self, x: float, y: float, rad: float, lang: str) -> None:
        """A round or square stamp, over whatever is there."""
        r = self.r
        dark = r.uniform(0.25, 0.7)
        c = self.canvas
        c.save()
        c.translate(x, y)
        c.rotate(r.uniform(-25, 25))
        p = self.paint(dark, r.uniform(0.4, 1.1) * self.u)
        st = self.style(lang if lang in ("hans", "hant", "ja", "ko") else "en", 10, dark)
        if r.random() < 0.6:
            c.drawCircle(0, 0, rad, p)
            if r.random() < 0.4:
                c.drawCircle(0, 0, rad * 0.86, self.paint(dark, 0.2 * self.u))
            s = T.han(r, r.randint(8, 16), lang == "hant") if lang in ("hans", "hant") else T.running(r, lang, 18)
            st.size = rad * r.uniform(0.24, 0.34)
            step = min(0.36, 4.4 / max(1, len(s)))
            for i, ch in enumerate(s):
                a = -math.pi / 2 + (i - (len(s) - 1) / 2) * step
                c.save()
                c.rotate(math.degrees(a) + 90)
                self.text(-st.size / 2, -rad * 0.62, ch, st)
                c.restore()
            if r.random() < 0.7:
                star = [(rad * k * math.sin(j * math.pi / 5), -rad * k * math.cos(j * math.pi / 5)) for j in range(10) for k in [0.3 if j % 2 == 0 else 0.12]]
                self.curve(np.float32(star), 0.1, dark, closed=True, fill=True)
        else:
            w, h = rad * r.uniform(0.7, 1.8), rad * r.uniform(0.5, 0.9)
            c.drawRect(skia.Rect.MakeLTRB(-w, -h, w, h), p)
            n = r.randint(1, 2)
            st.size = 1.5 * h / n * 0.8
            for i in range(n):
                s = T.han(r, 5, lang == "hant") if lang in ("hans", "hant") else T.running(r, lang, 7)
                while st.width(s) > 1.85 * w and len(s) > 1:
                    s = s[:-1]
                self.text(-st.width(s) / 2, -h + (i + 0.85) * (2 * h / n), s, st)
        c.restore()

    def finish(self) -> tuple[np.ndarray, np.ndarray]:
        """Darkness and cover of the print, 0..1, through a printer or a copier."""
        r, g = self.r, self.g
        self.surface.flushAndSubmit()
        ink = self.pic[:, :, 0].astype(np.float32) / 255
        cov = self.pic[:, :, 1].astype(np.float32) / 255
        k = r.random()
        if k < 0.3:  # a copy of a copy: hard edges, holes, specks
            soft = cv2.GaussianBlur(ink, (0, 0), r.uniform(0.6, 1.6))
            low = cv2.GaussianBlur(g.normal(size=ink.shape).astype(np.float32), (0, 0), r.uniform(0.7, 1.6))
            t = r.uniform(0.25, 0.6) * max(0.3, float(np.quantile(ink[ink > 0.1], 0.6)) if (ink > 0.1).any() else 0.5)
            hard = np.clip((soft - t + low / (low.std() + 1e-6) * r.uniform(0.01, 0.12) * t) * r.uniform(3, 12) + 0.5, 0, 1)
            level = r.uniform(0.6, 0.95)
            photo = cv2.blur(cov, (25, 25)) > 0.9
            ink = np.where(photo, ink, hard * level)
            cov = np.maximum(cov, (hard > 0.5).astype(np.float32))
            if r.random() < 0.5:
                n = int(self.w * self.h * r.uniform(0.2, 2.5) * 1e-5)
                ys, xs = g.integers(0, self.h - 2, n), g.integers(0, self.w - 2, n)
                ink[ys, xs] = np.maximum(ink[ys, xs], level * g.uniform(0.4, 1, n).astype(np.float32))
        elif k < 0.45:  # toner that does not cover
            low = cv2.resize(g.normal(size=(self.h // 6 + 1, self.w // 6 + 1)).astype(np.float32), (self.w, self.h), interpolation=cv2.INTER_CUBIC)
            fine = cv2.GaussianBlur(g.normal(size=ink.shape).astype(np.float32), (0, 0), 0.8)
            ink = ink * np.clip(1 - r.uniform(0.1, 0.45) * np.clip(low * 0.6 + fine * 1.5, 0, 1.4), 0.1, 1)
        elif k < 0.55:  # a thermal or dot printer
            yy = np.arange(self.h, dtype=np.float32)
            ink = ink * (1 - r.uniform(0.1, 0.4) * (np.sin(yy * 2 * math.pi / r.uniform(2.2, 5)) > 0.3))[:, None]
        return np.clip(ink, 0, 1), np.clip(cov, 0, 1)
