"""Whole pages: exam papers, worksheets, forms, contracts, notes, receipts … printed, then written on.

`make(seed, lib)` gives five planes of one page (0..255): darkness and cover of the print, darkness and cover of
the writing, and a light tint that is neither. The planes stay apart so that training can change the strength of
print and pen independently before it photographs the page.
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import numpy as np
import skia

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quiz  # noqa: E402
import texts as T  # noqa: E402
from formula import Box, Formulas, Pencil, Press, Setter  # noqa: E402
from glyphs import Library, open_face, weight_range  # noqa: E402
from pen import Pen, Writer, finish  # noqa: E402
from sheet import LATIN_LANGS, Sheet, Style  # noqa: E402

DPI = 210
NEAT = 0.2  # so many of the hands letter their answers in black: the writing that is easiest to take for print


class Hand:
    """One pen in one hand, with a layer of its own."""

    def __init__(self, m: "Maker", kind: str | None = None) -> None:
        s = m.s
        self.pic = np.zeros((s.h, s.w, 4), np.uint8)
        self.pic[:, :, 3] = 255
        self.surface = skia.Surface(self.pic, colorType=skia.kRGBA_8888_ColorType)
        self.pen = Pen(m.r, m.g, self.surface.getCanvas(), s.u, kind)
        neat = kind is None and m.r.random() < NEAT
        if neat:
            self.pen.letter()
        self.writer = Writer(m.r, m.g, m.lib, self.pen, m.lang, neat)
        # drawn again along the middle line: only pens that make lines, not brushes
        self.middle = not neat and self.writer.mode == "outline" and self.pen.kind != "felt" and m.r.random() < 0.4
        self.size = m.r.uniform(3.6, 7.2) * s.u if m.lang not in LATIN_LANGS else m.r.uniform(4.2, 8.0) * s.u
        if self.middle:
            self.pen.width = min(self.pen.width, 0.08 * self.size)
            self.writer.bolder = max(self.writer.bolder, 0.12 * s.u)


class Maker:
    def __init__(self, seed: int, lib: Library, kinds: tuple[str, ...] = ()) -> None:
        r = self.r = random.Random(seed)
        g = self.g = np.random.default_rng(seed)
        self.lib = lib
        self.lang = r.choices(["hans", "hant", "en", "ja", "ko", "latin", "cyr", "greek", "thai", "deva", "arab", "hebr"], [32, 20, 24, 8, 4, 5, 1.5, 0.7, 0.8, 0.8, 0.8, 0.4])[0]
        self.kind = r.choices(
            ["exam", "work", "form", "contract", "receipt", "notes", "book", "figures", "drill", "grids", "letter", "maths"],
            [30, 15, 10, 6, 4, 8, 5, 11, 6, 3, 2, 8],
        )[0]
        if kinds:
            self.kind = r.choice(kinds)
        if self.kind == "squares" and self.lang not in ("hans", "hant", "ja") or self.kind == "over" and self.lang in LATIN_LANGS and r.random() < 0.7:
            self.lang = r.choice(["hans", "hans", "hant"])
        w, h = r.choices([(210, 297), (182, 257), (216, 279), (148, 210), (210, 148), (297, 210), (370, 260), (195, 270)], [44, 8, 10, 6, 3, 5, 9, 15])[0]
        if self.kind == "quiz":
            if self.lang not in ("hans", "hant"):
                self.lang = "hans"
            w, h = r.choice([(420, 297), (420, 297), (210, 297), (210, 297), (370, 260), (195, 270)])
        if self.kind == "receipt":
            w = r.choice([58, 80, 110])
            h = r.uniform(1.4, 3.2) * w
        self.s = Sheet(r, g, lib, w, h, DPI)
        s = self.s
        self.wide = w > 280
        # how much is written: nothing on a good part of the pages, the network must learn to leave those alone
        self.fill = r.choices([0.0, r.uniform(0.15, 0.6), r.uniform(0.7, 1.0)], [0.2, 0.25, 0.55])[0]
        if self.kind in ("contract", "receipt", "book", "letter") and r.random() < 0.6:
            self.fill = 0.0
        size = {"receipt": r.uniform(7, 10)}.get(self.kind, r.choice([r.uniform(8, 10), r.uniform(9.5, 12), r.uniform(9.5, 12), r.uniform(12, 17)]))
        if self.kind == "quiz":
            size = r.uniform(9.5, 12)
        self.st = s.style(self.lang, size)
        self.st_b = s.style(self.lang, size * r.uniform(1.0, 1.25), self.st.dark) if r.random() < 0.7 else self.st.but(bold=0.03)
        self.st_m = s.style("en", size, self.st.dark, latin=True)
        self.st_m.skew = 0.2 if self.st_m.skew == 0 and r.random() < 0.5 else self.st_m.skew
        self.lead = self.st.size * r.uniform(1.35, 2.3)
        self.line_mm = r.choice([0.1, 0.15, 0.2, 0.25, 0.35])
        self.origin: tuple[float, float, float] | None = None  # of the last coordinate system
        self.sums = Formulas(r)
        self._press: Press | None = None  # one face for all formulas of a page
        self.hands: list[Hand] = []
        if self.fill and self.kind == "quiz":  # gel pens, as black and as thick as the print
            self.hands.append(Hand(self, r.choices([None, "gel", "ball", "pencil"], [20, 60, 10, 10])[0]))
            if self.hands[0].pen.kind == "gel" and r.random() < 0.8:
                self.hands[0].pen.dark = r.uniform(0.88, 1.0)
        elif self.fill:
            self.hands.append(Hand(self))
            if r.random() < 0.25:
                self.hands.append(Hand(self))
        # figures are drawn in with a pencil, whatever the answers are written with
        self.drawing = Hand(self, "pencil") if self.fill and self.kind in ("exam", "work", "figures", "maths") and r.random() < 0.5 else None
        self.teacher = Hand(self) if self.fill and self.kind in ("exam", "work", "drill", "grids", "maths") and r.random() < 0.45 else None
        if self.teacher:
            self.teacher.pen.dark = r.uniform(0.4, 0.75)

    @property
    def press(self) -> Press:
        if self._press is None:
            self._press = Press(self.s, self.st.size * self.r.uniform(0.95, 1.2), self.st.dark)
        return self._press

    def formula(self, by: Setter, wide: float, simple: bool = False) -> Box:
        """A formula that fits into `wide`, set by the press or by a hand."""
        for _ in range(12):
            box = by.set(self.sums.expr(1, 2) if simple else self.sums.one())
            if box.w <= wide:
                return box
        return by.set(self.sums.term(0))

    # ---- writing

    @property
    def hand(self) -> Hand:
        return self.hands[0] if len(self.hands) == 1 or self.r.random() < 0.75 else self.hands[1]

    def writes(self, p: float = 1.0) -> bool:
        return bool(self.hands) and self.r.random() < self.fill * p

    def write_in(self, x0: float, x1: float, y: float, room: float, text: str | None = None, center: bool | None = None, hand: Hand | None = None, fit: bool = False) -> None:
        """An answer between x0 and x1 near the baseline y, not higher than `room`."""
        r = self.r
        h = hand or self.hand
        s = text or T.answer(r, self.lang)
        size = min(h.size * r.uniform(0.85, 1.15), room * r.uniform(0.85, 1.35))
        if fit:  # as large as the square it is written into
            size = room * r.uniform(0.55, 0.98)
            y -= (room - size) * r.uniform(0.2, 0.7)
        w = h.writer.measure(s, size)
        full = (x1 - x0) * r.uniform(0.95, 1.1)
        if w > full:
            k = max(0.62, full / w)
            size *= k
            w *= k
            while w > full * 1.15 and len(s) > 1:
                s = s[:-1]
                w = h.writer.measure(s, size)
        free = max(0.0, x1 - x0 - w)
        x = x0 + (free / 2 + r.gauss(0, 0.1) * free if (center if center is not None else r.random() < 0.6) else r.uniform(0, 0.3) * free)
        h.writer.write(x, y - r.uniform(-0.12, 0.14) * size, s, size)
        if r.random() < 0.03:
            h.pen.scribble(x, y - 0.75 * size, x + w, y - 0.1 * size)
            if r.random() < 0.6:
                h.writer.write(x + r.uniform(-0.2, 0.6) * size, y - r.uniform(0.8, 1.2) * size, s, size * 0.85)

    def answers(self, x0: float, y0: float, x1: float, y1: float, lined: float | None = None) -> None:
        """Several lines by hand in a free area; `lined` = distance of printed lines the writing follows."""
        r = self.r
        h = self.hand
        step = lined or h.size * r.uniform(1.15, 1.8)
        y = y0 + step * (0.86 if lined else r.uniform(0.8, 1.1))
        turn = (r.gauss(0, 0.008) if lined else r.gauss(0, 0.02)) * min(1, 0.2 + h.writer.loose)
        left = x0 + r.uniform(0, 0.08) * (x1 - x0)
        size = min(h.size, step * r.uniform(0.6, 0.95))
        pencil = Pencil(r, h, size * r.uniform(0.8, 1.05))
        maths = 0.6 if self.kind == "maths" else 0.05
        while y < y1 - 0.1 * step:
            if r.random() < maths:  # a step with fractions and roots takes the height it needs
                box = self.formula(pencil, x1 - left)
                low = y - 0.8 * step + box.up
                if low + box.down < y1:
                    box.draw(left + r.uniform(0, 0.3) * max(0.0, x1 - left - box.w), low)
                    y += max(step, math.ceil((box.up + box.down + 0.3 * size) / step) * step if lined else box.up + box.down + 0.4 * size)
                    continue
            s = T.sentence(r, self.lang)
            while h.writer.measure(s, size) > x1 - left and len(s) > 2:
                s = s[: int(len(s) * 0.85)]
            if r.random() < 0.9:
                h.writer.write(left + r.gauss(0, 0.01) * min(1, h.writer.loose) * (x1 - x0), y, s, size, turn)
                k = r.random()
                w = h.writer.measure(s, size)
                if k < 0.05:
                    h.pen.scribble(left + w * 0.3, y - 0.7 * size, left + w * r.uniform(0.4, 0.7), y - 0.1 * size)
                elif k < 0.09:
                    h.pen.line(left, y - 0.35 * size, left + w * r.uniform(0.3, 1), y - 0.35 * size)
                elif k < 0.13:
                    h.pen.line(left + w * 0.1, y + 0.2 * size, left + w * r.uniform(0.4, 1), y + 0.2 * size)
            y += step
            if r.random() < 0.1:
                break

    # ---- blocks: each takes the area x0..x1 from y on and returns where the next one starts

    def mm(self, v: float) -> float:
        return v * self.s.u

    def head(self, x0: float, x1: float, y: float) -> float:
        r, s = self.r, self.s
        big = self.st_b.but(size=self.st.size * r.uniform(1.35, 2.1))
        title = T.phrase(r, self.lang)
        for _ in range(r.choice([1, 1, 2])):
            w = big.width(title)
            y += big.size * 1.1
            if w < x1 - x0:
                s.text((x0 + x1 - w) / 2, y, title, big)
            title = T.phrase(r, self.lang)
            y += big.size * 0.5
            big = big.but(size=big.size * 0.75)
        if r.random() < 0.75:
            labels = {"hans": ["班级", "姓名", "学号", "得分"], "hant": ["班級", "姓名", "座號", "得分"], "ja": ["組", "番", "氏名"], "ko": ["학년", "반", "이름"]}.get(self.lang, ["Class", "Name", "Date", "Score"])
            toks: list[tuple] = []
            for lab in labels[: r.randint(2, 4)]:
                toks += [("t", lab + r.choice(["：", ":", " "])), ("gap", self.mm(r.uniform(18, 34)), r.choice(["line", "line", "none", "box"])), ("t", "  ")]
            y += self.lead
            y, placed = s.flow(toks, x0, x1, y, self.st, self.lead * 1.2)
            for p in placed:
                if p["kind"] == "gap" and self.writes():
                    name = r.choice([None, T.han(r, r.choice([2, 3, 3]), self.lang == "hant") if self.lang in ("hans", "hant") else None, str(r.randint(1, 60))])
                    self.write_in(p["x0"], p["x1"], p["y"], self.lead, name)
        if r.random() < 0.2:
            n = r.randint(4, 8)
            cw, ch = min((x1 - x0) / n, self.mm(20)), self.lead * 1.1
            x = (x0 + x1 - n * cw) / 2
            for a in range(2):
                for b in range(n):
                    s.rect(x + b * cw, y + a * ch, x + (b + 1) * cw, y + (a + 1) * ch, self.line_mm, self.st.dark)
                    if a == 0:
                        s.text(x + (b + 0.25) * cw, y + 0.75 * ch, "一二三四五六七八"[b] if self.lang in ("hans", "hant") else str(b + 1), self.st)
                    elif self.teacher and r.random() < 0.7:
                        self.write_in(x + b * cw, x + (b + 1) * cw, y + (a + 0.8) * ch, ch, str(r.randint(0, 25)), True, self.teacher)
            y += 2.6 * ch
        if r.random() < 0.3:
            s.rule(x0, y, x1, y, r.choice([0.2, 0.4, 0.8]), self.st.dark)
            y += self.mm(2)
        return y + self.mm(r.uniform(1, 5))

    def seal_line(self) -> None:
        """The dashed line along the edge of Chinese exam papers, with turned text."""
        r, s = self.r, self.s
        x = self.mm(r.uniform(9, 14))
        s.rule(x, self.mm(8), x, s.h - self.mm(8), 0.25, self.st.dark, r.choice(["dash", "dots", "short"]))
        for i, ch in enumerate("密封线内不要答题"):
            s.text(x - self.mm(4), s.h * (0.15 + 0.09 * i), ch, self.st, turn=-90 if r.random() < 0.7 else 0)

    def section(self, x0: float, x1: float, y: float) -> float:
        y += self.lead
        self.s.flow([("t", T.phrase(self.r, self.lang))], x0, x1, y, self.st_b, self.lead)
        return y + self.lead * 0.35

    def number(self) -> str:
        self.no = getattr(self, "no", 0) + 1
        return self.r.choice([f"{self.no}. ", f"{self.no}．", f"({self.no}) ", f"{self.no}、"])

    def stem(self, lo: int = 12, hi: int = 70) -> str:
        r = self.r
        t = T.running(r, self.lang, r.randint(lo, hi))
        if r.random() < 0.3:
            k = r.randint(0, len(t))
            # (what pupils write stands in print as well: the words are no sign of a hand)
            t = t[:k] + " " + (r.choice(T.MATH) if r.random() < 0.65 else r.choice(T.HAND_MATH) if r.random() < 0.5 else T.step(r, self.lang)) + " " + t[k:]
        return t

    def choice(self, x0: float, x1: float, y: float) -> float:
        r, s, st = self.r, self.s, self.st
        ans = r.choice("ABCD")
        in_paren = r.random() < 0.7
        toks: list[tuple] = [("t", self.number() + self.stem())]
        gap = ("gap", self.mm(r.uniform(7, 14)), "paren", ans)
        if in_paren:
            if r.random() < 0.3:
                toks.insert(0, gap)
            else:
                toks.append(gap)
        y0 = y + self.lead
        y, placed = s.flow(toks, x0, x1, y0, st, self.lead)
        for p in placed:
            if p["kind"] == "gap" and self.writes():
                self.write_in(p["x0"], p["x1"], p["y"], self.lead * 1.1, ans, True)
        self.marks_on(placed, 0.12)
        cols = r.choice([1, 2, 4, 4])
        cw = (x1 - x0 - self.mm(4)) / cols
        form = r.choice(["A. ", "A．", "(A) ", "A "])
        boxes = []
        lead = self.lead
        sums: list[Box] = []
        if r.random() < (0.6 if self.kind == "maths" else 0.06):
            sums = [self.formula(self.press, cw - st.width(form) - 0.8 * st.size, True) for _ in range(4)]
            up, down = max(b.up for b in sums), max(b.down for b in sums)
            lead = max(lead, up + down + 0.3 * st.size)
            y += max(0.0, up - 0.8 * st.size)
        for i in range(4):
            c = i % cols
            if c == 0 and i:
                y += lead
            x = x0 + self.mm(4) + c * cw
            lab = form.replace("A", "ABCD"[i])
            if sums:
                wl = s.text(x, y, lab, st)
                sums[i].draw(x + wl, y)
                boxes.append((x, y, st.width(lab[: 2 if lab[0] != "(" else 3]), wl + sums[i].w))
                continue
            t = r.choice(T.MATH) if r.random() < 0.35 else T.running(r, self.lang, r.randint(2, 12 if cols > 1 else 34)).strip()
            while st.width(lab + t) > cw and len(t) > 1:
                t = t[:-1]
            w = s.text(x, y, lab + t, st)
            boxes.append((x, y, st.width(lab[: 2 if lab[0] != "(" else 3]), w))
        if self.writes(0.45 if in_paren else 1.0):
            h = self.hand
            k = "ABCD".index(ans) if r.random() < 0.8 else r.randrange(4)
            x, yy, wl, w = boxes[k]
            how = r.random()
            em = st.size
            if how < 0.6:
                h.pen.ring(x + wl * 0.42, yy - 0.36 * em, em * r.uniform(0.55, 0.95), em * r.uniform(0.55, 0.85))
            elif how < 0.75:
                h.pen.ring(x + w / 2, yy - 0.36 * em, w * 0.55 + 0.2 * em, em * r.uniform(0.6, 0.9))
            elif how < 0.9:
                h.pen.tick(x + wl * r.uniform(-0.5, 1), yy - 0.4 * em, em * r.uniform(0.8, 1.8))
            else:
                h.pen.line(x, yy + 0.2 * em, x + w, yy + 0.2 * em)
            for j in range(4):
                if j != k and r.random() < 0.08:
                    x, yy, wl, w = boxes[j]
                    if r.random() < 0.5:
                        h.pen.line(x, yy - 0.35 * em, x + w, yy - 0.35 * em)
                    else:
                        h.pen.cross(x + wl * 0.4, yy - 0.35 * em, em)
        return self.graded(x0, x1, y0, y + (max(b.down for b in sums) if sums else 0) + self.lead * r.uniform(0.2, 0.7))

    def gaps(self, x0: float, x1: float, y: float) -> float:
        """Sentences with blanks to fill in."""
        r, s = self.r, self.s
        toks: list[tuple] = [("t", self.number())]
        kind = r.choice(["line", "line", "line", "paren", "dots", "box", "none"])
        for _ in range(r.randint(1, 5)):
            toks.append(("t", self.stem(4, 34)))
            toks.append(("gap", self.mm(r.uniform(10, 45)), kind))
        toks.append(("t", self.stem(2, 14)))
        lead = self.lead * r.uniform(1.0, 1.5)
        y0 = y + lead
        y, placed = s.flow(toks, x0, x1, y0, self.st, lead)
        for p in placed:
            if p["kind"] == "gap" and self.writes():
                self.write_in(p["x0"], p["x1"], p["y"], lead)
        self.marks_on(placed, 0.08)
        return self.graded(x0, x1, y0, y - lead + self.lead * 0.6)

    def formulas(self, x0: float, x1: float, y: float) -> float:
        """Text with formulas in it and formulas on lines of their own, as in a textbook, some with the working below."""
        r, s, p = self.r, self.s, self.press
        toks: list[tuple] = [("t", self.number() if r.random() < 0.7 else ""), ("t", self.stem(3, 40))]
        for _ in range(r.choice([0, 1, 1, 2])):
            toks += [("set", self.formula(p, (x1 - x0) * 0.4, True)), ("t", " " + self.stem(3, 25))]
        y0 = y + self.lead * 1.1
        y, placed = s.flow(toks, x0, x1, y0, self.st, self.lead * 1.25)
        self.marks_on(placed, 0.1)
        y -= self.lead * 0.75
        n = r.choice([0, 1, 1, 1, 2, 3, 4])
        for _ in range(r.randint(1, 3) if n else 0):
            cw = (x1 - x0) / n
            boxes = [self.formula(p, cw * 0.84) for _ in range(n)]
            y += r.uniform(0.3, 0.9) * self.st.size + max(b.up for b in boxes)
            down = max(b.down for b in boxes)
            if y + down > s.h - self.mm(8):
                return s.h
            middle = n == 1 and r.random() < 0.7
            for i, b in enumerate(boxes):
                x = x0 + i * cw
                if middle:
                    x += (cw - b.w) / 2
                    if r.random() < 0.4:
                        k = f"({r.randint(1, 12)}.{r.randint(1, 40)})"
                        s.text(x1 - self.st.width(k), y, k, self.st)
                elif r.random() < 0.7:
                    x += s.text(x, y, f"({i + 1}) ", self.st)
                b.draw(x, y)
                if self.writes(0.12):
                    h, em = self.hand, self.st.size
                    k = r.random()
                    if k < 0.3:
                        h.pen.line(x, y + b.down + 0.15 * em, x + b.w, y + b.down + 0.15 * em)
                    elif k < 0.55:
                        h.pen.ring(x + b.w / 2, y + (b.down - b.up) / 2, b.w / 2 + 0.4 * em, (b.up + b.down) / 2 + 0.4 * em)
                    elif k < 0.8 and x + b.w + 2 * em < x0 + (i + 1) * cw:
                        self.write_in(x + b.w + 0.2 * em, x0 + (i + 1) * cw, y, self.lead)
                    else:
                        h.pen.tick(x + b.w, y, em * r.uniform(1, 2.5))
            y += down
        y += r.uniform(0.2, 0.6) * self.st.size
        room = min(self.mm(r.uniform(12, 50)), s.h - self.mm(8) - y)
        if r.random() < 0.45 and room > self.mm(10):
            if self.writes(0.95):
                self.answers(x0 + self.mm(1.5), y, x1 if r.random() < 0.6 else (x0 + x1) / 2, y + room)
            y += room
        return self.graded(x0, x1, y0, y)

    def marks_on(self, placed: list[dict], p: float) -> None:
        """Somebody works with a pen in the printed text: underlines, rings, crossings-out, notes between the lines."""
        r = self.r
        words = [w for w in placed if w["kind"] == "word" and w["x1"] - w["x0"] > 2]
        if not words:
            return
        for _ in range(r.choice([1, 1, 2, 3])):
            if not self.writes(p):
                continue
            i = r.randrange(len(words))
            j = min(len(words) - 1, i + r.randint(0, 9))
            while words[j]["y"] != words[i]["y"]:
                j -= 1
            xa, xb, y = words[i]["x0"], words[j]["x1"], words[i]["y"]
            em, h = self.st.size, self.hand
            k = r.random()
            if k < 0.4:
                h.pen.line(xa, y + r.uniform(0.12, 0.3) * em, xb, y + r.uniform(0.12, 0.3) * em)
                if r.random() < 0.2:
                    h.pen.line(xa, y + 0.42 * em, xb, y + 0.42 * em)
            elif k < 0.52:
                h.pen.line(xa, y + 0.28 * em, xb, y + 0.28 * em, wave=r.uniform(0.16, 0.34) * em)
            elif k < 0.72:
                h.pen.ring((xa + xb) / 2, y - 0.36 * em, (xb - xa) / 2 + 0.25 * em, em * r.uniform(0.6, 0.95))
            elif k < 0.84:
                h.pen.line(xa, y - 0.35 * em, xb, y - 0.35 * em)
            elif k < 0.9:
                h.pen.scribble(xa, y - 0.8 * em, xb, y + 0.05 * em)
            else:
                size = em * r.uniform(0.8, 1.2)
                h.writer.write(xa, y - 0.95 * em, T.answer(r, self.lang), size)

    def graded(self, x0: float, x1: float, y0: float, y1: float) -> float:
        """The teacher's mark on a question."""
        r, t = self.r, self.teacher
        if t and r.random() < 0.5:
            x, y = r.uniform(x0, x1), r.uniform(y0, max(y0 + 1, y1))
            size = self.mm(r.uniform(5, 15))
            k = r.random()
            if k < 0.55:
                t.pen.tick(x, y, size, width=t.pen.width * r.uniform(1, 1.6))
            elif k < 0.75:
                t.pen.cross(x, y, size * 0.7)
            elif k < 0.85:
                t.pen.ring(x, y, size * r.uniform(0.4, 1.4), size * 0.4)
            else:
                t.writer.write(x, y, r.choice(["-2", "-3", "+5", "10", "8", "?", "好", "OK", "Good", "×"]), size * 0.8)
        return y1

    def open(self, x0: float, x1: float, y: float) -> float:
        """A question with room for an answer."""
        r, s = self.r, self.s
        y0 = y + self.lead
        y, placed = s.flow([("t", self.number() + self.stem(20, 110))], x0, x1, y0, self.st, self.lead)
        self.marks_on(placed, 0.1)
        y -= self.lead * 0.7
        room = self.mm(r.uniform(14, 62))
        room = min(room, s.h - self.mm(8) - y)
        if room < self.mm(9):
            return y + room
        k = r.random()
        lined = None
        if k < 0.35:
            lined = self.mm(r.uniform(6.5, 11))
            n = max(1, int(room / lined))
            kind = r.choice(["solid", "solid", "dots", "short"])
            d = r.choice([self.st.dark, r.uniform(0.12, 0.5)])
            for i in range(1, n + 1):
                s.rule(x0, y + i * lined, x1, y + i * lined, self.line_mm, d, kind)
        elif k < 0.45:
            s.rect(x0, y + self.mm(1), x1, y + room, self.line_mm, self.st.dark)
        elif k < 0.52:
            self.grid_paper(x0, y + self.mm(1), x1, y + room)
        split_at = x0 + (x1 - x0) * r.uniform(0.45, 0.7) if r.random() < 0.3 else x1
        if split_at < x1:
            self.shape(split_at + self.mm(3), y + self.mm(2), x1 - self.mm(1), y + room - self.mm(1))
        top = y + (0 if lined else self.mm(1))
        if r.random() < 0.16:  # the solution is printed: the words of an answer are no sign of a hand
            top = self.solution(x0 + self.mm(1.5), top, split_at - self.mm(1), y + room * r.uniform(0.3, 1), lined)
        if self.writes(0.95) and y + room - top > self.mm(7):
            self.answers(x0 + self.mm(1.5), top, split_at - self.mm(1), y + room * r.uniform(0.5, 1), lined)
        return self.graded(x0, x1, y0, y + room + self.mm(1))

    def solution(self, x0: float, y0: float, x1: float, y1: float, lined: float | None) -> float:
        """The same steps and sentences as by hand, in print: often in the face of an example or a round one."""
        r, s = self.r, self.s
        st = self.st if r.random() < 0.4 else s.style(self.lang, self.st.size / s.u / 25.4 * 72 * r.uniform(0.9, 1.25), self.st.dark)
        step = lined or st.size * r.uniform(1.3, 1.9)
        y = y0 + step * 0.85
        while y < y1:
            t = T.sentence(r, self.lang)
            while st.width(t) > x1 - x0 and len(t) > 2:
                t = t[: int(len(t) * 0.85)]
            s.text(x0, y, t, st)
            y += step
        return y - step * 0.6

    def grid_paper(self, x0: float, y0: float, x1: float, y1: float) -> None:
        r, s = self.r, self.s
        k = self.mm(r.choice([4, 5, 5, 7]))
        d = r.uniform(0.08, 0.45)
        kind = r.choice(["solid", "solid", "dots", "short"])
        for i in range(int((y1 - y0) / k) + 1):
            s.rule(x0, y0 + i * k, x1, y0 + i * k, 0.12, d, kind)
        for i in range(int((x1 - x0) / k) + 1):
            s.rule(x0 + i * k, y0, x0 + i * k, y1, 0.12, d, kind)

    def drill(self, x0: float, x1: float, y: float) -> float:
        """Rows of small sums."""
        r, s = self.r, self.s
        st = self.st.but(size=self.st.size * r.uniform(1.0, 1.6))
        if r.random() < 0.6:
            st = self.st_m.but(size=st.size, skew=0)
        cols = r.choice([2, 3, 4, 5])
        rows = r.randint(2, 7)
        cw = (x1 - x0) / cols
        lead = st.size * r.uniform(1.7, 3.0)
        end = r.choice(["", "____", "( )", "□"])
        for _ in range(rows):
            y += lead
            if y > s.h - self.mm(10):
                break
            for c in range(cols):
                a, b = r.randint(1, 99), r.randint(1, 30)
                op = r.choice("+−×÷")
                v = {"+": a + b, "−": abs(a - b), "×": a * b, "÷": max(1, a // b)}[op]
                t = f"{max(a, b)} {op} {min(a, b)} = "
                x = x0 + c * cw
                w = s.text(x, y, t, st)
                g1 = x + max(w + 1, min(cw * 0.95, w + self.mm(18)))
                if end == "____":
                    s.rule(x + w, y + 0.12 * st.size, g1, y + 0.12 * st.size, self.line_mm, st.dark)
                elif end == "( )":
                    s.text(x + w, y, "(", st)
                    s.text(g1 - st.size * 0.3, y, ")", st)
                elif end == "□":
                    s.rect(x + w, y - 0.9 * st.size, x + w + 1.3 * st.size, y + 0.25 * st.size, self.line_mm, st.dark)
                if self.writes():
                    self.write_in(x + w, g1, y, lead, str(v if r.random() < 0.9 else r.randint(0, 99)), False)
                    if self.teacher and r.random() < 0.35:
                        (self.teacher.pen.tick if r.random() < 0.85 else self.teacher.pen.cross)(g1 - self.mm(3), y - self.mm(1), self.mm(r.uniform(4, 8)))
        return y + lead * 0.5

    def column_sums(self, x0: float, x1: float, y: float) -> float:
        """Sums written one below the other, by the book or by the pupil."""
        r, s = self.r, self.s
        n = r.randint(2, 5)
        cw = (x1 - x0) / n
        by_hand = self.writes()
        h = self.hand if by_hand else None
        size = h.size if h else self.st.size * 1.2
        k = size * 1.15
        for c in range(n):
            a, b = r.randint(100, 9999), r.randint(10, 999)
            op = r.choice("+−×")
            v = {"+": a + b, "−": a - b, "×": a * b}[op]
            right = x0 + (c + 0.75) * cw
            for i, t in enumerate((str(a), op + " " + str(b), str(v))):
                yy = y + (i + 1) * k + (0.2 * k if i == 2 else 0)
                if h:
                    h.writer.write(right - h.writer.measure(t, size), yy, t, size)
                else:
                    s.text(right - self.st_m.but(size=size).width(t), yy, t, self.st_m.but(size=size))
            if h:
                h.pen.line(right - 3.2 * size, y + 2.25 * k, right + 0.3 * size, y + 2.25 * k)
            else:
                s.rule(right - 3.2 * size, y + 2.25 * k, right + 0.3 * size, y + 2.25 * k, 0.25, self.st.dark)
        return y + 3.9 * k

    def copies(self, x0: float, x1: float, y: float) -> float:
        """Characters to copy: a small printed row, and a box under it with the same by hand."""
        r, s = self.r, self.s
        st = s.style("en", r.uniform(7, 11.5), self.st.dark, latin=True) if r.random() < 0.7 or self.lang in LATIN_LANGS else self.st
        y += self.mm(r.uniform(1, 4))
        room = self.mm(r.uniform(6, 11))
        for _ in range(r.randint(1, 6)):
            if y + 1.4 * st.size + room > s.h - self.mm(9):
                break
            x = x0
            while x < x1 - self.mm(9):
                k = r.random()
                t = T.digits(r, 2, 7) if k < 0.6 else "0123456789" if k < 0.7 else "".join(r.sample("abcdefghijklmnopqrstuvwxyz", r.randint(4, 24))) if k < 0.85 else T.answer(r, self.lang)
                if k >= 0.7 and r.random() < 0.4:
                    t = t.upper()
                shown = " ".join(t) if 0.6 <= k < 0.85 or r.random() < 0.1 else t
                w = max(st.width(shown) * r.uniform(1.05, 1.5), len(t) * 0.55 * room, self.mm(8))
                if x + w > x1:
                    break
                s.text(x + r.uniform(0.05, 0.95) * (w - st.width(shown)), y + st.size, shown, st)
                top = y + st.size * 1.3
                s.rect(x, top, x + w, top + room, self.line_mm * r.uniform(1, 2.5), self.st.dark)
                if self.writes():
                    self.write_in(x + self.mm(0.6), x + w - self.mm(0.6), top + 0.82 * room, room, t)
                x += w + self.mm(r.uniform(3, 14))
            y += st.size * 1.3 + room + self.mm(r.uniform(1, 5))
        return y

    def table(self, x0: float, x1: float, y: float) -> float:
        r, s = self.r, self.s
        cols = r.randint(2, 7)
        rows = r.randint(2, 10)
        cuts = np.cumsum([0] + [r.uniform(0.5, 1.8) for _ in range(cols)])
        xs = x0 + (x1 - x0) * cuts / cuts[-1]
        st = self.st.but(size=self.st.size * r.uniform(0.75, 1.05))
        rh = st.size * r.uniform(1.5, 3.2)
        mm = r.choice([0.1, 0.2, 0.3, 0.5])
        look = r.choice(["grid", "grid", "grid", "rows", "head", "dash"])
        d = r.choice([self.st.dark, r.uniform(0.2, 0.6)])
        label_col = r.random() < 0.6
        y += self.mm(2)
        y0 = y
        for i in range(rows):
            if y + rh > s.h - self.mm(8):
                rows = i
                break
            if i == 0 and r.random() < 0.35:
                s.shade(x0, y, x1, y + rh, r.uniform(0.05, 0.25))
            for c in range(cols):
                a, b = xs[c], xs[c + 1]
                pad = self.mm(1)
                printed = i == 0 or (c == 0 and label_col)
                if not printed:
                    printed = r.random() < 0.35 + 0.5 * (self.fill == 0)
                if printed:
                    t = r.choice([T.running(r, self.lang, r.randint(2, 8)).strip(" ，。、；：？！,.;?"), T.phrase(r, self.lang), T.money(r), T.digits(r)] if i else [T.running(r, self.lang, r.randint(2, 6)).strip(" ，。、；：？！,.;?")])
                    while st.width(t) > b - a - 2 * pad and len(t) > 1:
                        t = t[:-1]
                    w = st.width(t)
                    s.text(r.choice([a + pad, (a + b - w) / 2, b - pad - w]), y + rh / 2 + 0.36 * st.size, t, st)
                elif self.writes(0.85):
                    self.write_in(a + pad * 0.5, b - pad * 0.5, y + rh / 2 + 0.4 * st.size, rh * 0.9, None if r.random() < 0.6 else str(r.randint(0, 5000)))
            y += rh
        if look in ("grid", "dash"):
            kind = "solid" if look == "grid" else r.choice(["dash", "dots", "short"])
            for i in range(rows + 1):
                s.rule(x0, y0 + i * rh, x1, y0 + i * rh, mm, d, kind)
            for x in xs:
                s.rule(x, y0, x, y0 + rows * rh, mm, d, kind)
        elif look == "rows":
            for i in range(rows + 1):
                s.rule(x0, y0 + i * rh, x1, y0 + i * rh, mm, d)
        else:
            for yy in (y0, y0 + rh, y0 + rows * rh):
                s.rule(x0, yy, x1, yy, mm * 1.5, d)
        return y + self.mm(3)

    # ---- figures

    def shape(self, x0: float, y0: float, x1: float, y1: float) -> None:
        """One printed figure in a box, sometimes with lines and letters added by hand."""
        r = self.r
        if x1 - x0 < self.mm(8) or y1 - y0 < self.mm(8):
            return
        k = r.random()
        pick = "geometry" if k < 0.42 else "axes" if k < 0.62 else "clip" if k < 0.76 else "chart" if k < 0.84 else "wires" if k < 0.9 else "photo" if k < 0.95 else "map"
        self.origin = None
        pts = getattr(self, pick)(x0, y0, x1, y1)
        if self.writes(0.75):
            self.on_figure(pts, x0, y0, x1, y1)

    def label(self, x: float, y: float, t: str) -> None:
        st = self.st_m
        self.s.text(x, y, t, st.but(size=st.size * self.r.uniform(0.85, 1.05)))

    def geometry(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        r, s = self.r, self.s
        d, mm = self.st.dark * r.uniform(0.85, 1), r.choice([0.15, 0.2, 0.25, 0.35])
        cx, cy, w, h = (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0
        rad = min(w, h) * 0.42
        pts: list[tuple[float, float]] = []
        k = r.random()
        if k < 0.45:
            n = r.choice([3, 3, 3, 4, 4, 5, 6])
            a0 = r.uniform(0, 6.28)
            ang = sorted(a0 + 2 * math.pi * (i + r.uniform(-0.3, 0.3)) / n for i in range(n))
            pts = [(cx + rad * r.uniform(0.8, 1.15) * math.cos(a), cy + rad * r.uniform(0.7, 1) * math.sin(a)) for a in ang]
        elif k < 0.62:
            pts = [(x0 + 0.1 * w, y1 - 0.12 * h), (x0 + 0.1 * w, y0 + 0.12 * h), (x1 - 0.1 * w, y1 - 0.12 * h)]
            q = self.mm(2)
            s.curve(np.float32([(pts[0][0] + q, pts[0][1]), (pts[0][0] + q, pts[0][1] - q), (pts[0][0], pts[0][1] - q)]), mm, d)
        elif k < 0.8:
            s.canvas.drawCircle(cx, cy, rad, s.paint(d, self.mm(mm)))
            pts = [(cx + rad * math.cos(a), cy + rad * math.sin(a)) for a in (r.uniform(0, 6.28) for _ in range(r.randint(2, 4)))]
            if r.random() < 0.6:
                s.canvas.drawCircle(cx, cy, self.mm(0.5), s.paint(d))
                self.label(cx + self.mm(0.6), cy - self.mm(0.6), "O")
        else:  # a box in perspective, hidden edges dashed
            q = 0.28 * w
            a = [(x0 + 0.08 * w, y0 + 0.35 * h), (x0 + 0.62 * w, y0 + 0.35 * h), (x0 + 0.62 * w, y1 - 0.1 * h), (x0 + 0.08 * w, y1 - 0.1 * h)]
            b = [(px + q, py - 0.25 * h) for px, py in a]
            for i in range(4):
                s.rule(*a[i], *a[(i + 1) % 4], mm, d)
                s.rule(*b[i], *b[(i + 1) % 4], mm, d, "dash" if i in (2, 3) else "solid")
                s.rule(*a[i], *b[i], mm, d, "dash" if i == 3 else "solid")
            pts = a + b
        if k < 0.8:
            s.curve(np.float32(pts), mm, d, closed=True)
            for _ in range(r.choice([0, 0, 1, 2])):
                i, j = r.randrange(len(pts)), r.randrange(len(pts))
                t = r.random()
                a, b, c = pts[i], pts[j], pts[(j + 1) % len(pts)]
                s.rule(a[0], a[1], b[0] * t + c[0] * (1 - t), b[1] * t + c[1] * (1 - t), mm, d, r.choice(["solid", "dash", "short"]))
        for i, (px, py) in enumerate(pts):
            a = math.atan2(py - cy, px - cx)
            self.label(px + math.cos(a) * self.mm(2.6) - self.mm(1), py + math.sin(a) * self.mm(2.6) + self.mm(1.2), "ABCDEFGHPQMN"[i])
        if r.random() < 0.35 and len(pts) > 2:
            a, b, c = pts[0], pts[1], pts[2]
            t0, t1 = math.degrees(math.atan2(a[1] - b[1], a[0] - b[0])), math.degrees(math.atan2(c[1] - b[1], c[0] - b[0]))
            sweep = (t1 - t0 + 540) % 360 - 180
            q = self.mm(r.uniform(2, 4))
            s.canvas.drawArc(skia.Rect.MakeLTRB(b[0] - q, b[1] - q, b[0] + q, b[1] + q), t0, sweep, False, s.paint(d, self.mm(mm)))
        if r.random() < 0.3:
            self.label(cx, cy, r.choice(["1", "2", "x", "a", "60°", "5cm", "h"]))
        return pts

    def axes(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        r, s = self.r, self.s
        d, mm = self.st.dark, r.choice([0.15, 0.2, 0.3])
        ox, oy = x0 + (x1 - x0) * r.uniform(0.1, 0.55), y1 - (y1 - y0) * r.uniform(0.1, 0.5)
        k = self.mm(r.uniform(4, 9))
        if r.random() < 0.3:
            self.grid_paper(x0, y0, x1, y1)
        only_x = r.random() < 0.25
        for a, b, c, e in ((x0, oy, x1, oy), (ox, y1, ox, y0)):
            if only_x and a == ox:
                continue
            s.rule(a, b, c, e, mm, d)
            t = math.atan2(e - b, c - a)
            q = self.mm(2)
            s.curve(np.float32([(c - q * math.cos(t - 0.35), e - q * math.sin(t - 0.35)), (c, e), (c - q * math.cos(t + 0.35), e - q * math.sin(t + 0.35))]), mm, d, closed=r.random() < 0.5, fill=r.random() < 0.5)
        num = self.st_m.but(size=self.st_m.size * 0.75, skew=0)
        for i in range(-20, 21):
            if x0 < ox + i * k < x1 - k * 0.5:
                s.rule(ox + i * k, oy - self.mm(0.8), ox + i * k, oy, mm, d)
                if i and r.random() < 0.8:
                    s.text(ox + i * k - self.mm(0.8), oy + self.mm(3.2), str(i).replace("-", "−"), num)
            if not only_x and y0 + k * 0.5 < oy - i * k < y1:
                s.rule(ox, oy - i * k, ox + self.mm(0.8), oy - i * k, mm, d)
        self.label(x1 - self.mm(2.5), oy + self.mm(4), "x")
        if only_x:
            return [(ox + r.randint(-3, 5) * k, oy) for _ in range(3)]
        self.label(ox + self.mm(1.4), y0 + self.mm(3), "y")
        self.label(ox - self.mm(3.4), oy + self.mm(3.6), "O")
        self.origin = (ox, oy, k)
        out = []
        for _ in range(r.randint(0, 3)):
            xs = np.linspace(x0 + 2, x1 - k, 90)
            t = (xs - ox) / k
            f = r.choice([lambda t: r1 * t + r2, lambda t: r1 * (t - r2) ** 2 - 1, lambda t: 1.6 * np.sin(t * r1 * 3 + r2), lambda t: r1 * 3 / np.where(np.abs(t) < 0.12, 0.12, t), lambda t: np.exp(t * r1) - 1])
            r1, r2 = r.uniform(-1.2, 1.2), r.uniform(-2, 2)
            ys = oy - f(t) * k
            ok = (ys > y0) & (ys < y1)
            cut = np.nonzero(np.diff(ok.astype(int)))[0] + 1
            for part in np.split(np.arange(len(xs)), cut):
                if len(part) > 3 and ok[part[0]]:
                    s.curve(np.stack([xs[part], ys[part]], 1), mm * 1.5, d, r.choice([None, None, (self.mm(1.5), self.mm(1))]))
                    out.append((float(xs[part[len(part) // 2]]), float(ys[part[len(part) // 2]])))
        return out or [(ox, oy)]

    def clip(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        """Line art as in schoolbooks: the outline font of emoji and symbols."""
        r, s = self.r, self.s
        size = min(x1 - x0, y1 - y0) * r.uniform(0.6, 1)
        n = 1 if r.random() < 0.6 else r.randint(2, 6)
        if n > 1:
            size = min(size, (x1 - x0) / n)
        name, path = self.lib.emoji[0]
        w = weight_range(path)
        f = open_face(path, name, int(r.choice([300, 400, 500, 700])) if w else None)
        same = r.random() < 0.5
        pool = [c for c in f.chars if c > 0x2600 and not (0xFE00 <= c <= 0xFE0F) and not (0x1F1E6 <= c <= 0x1F1FF) and c < 0xE0000]
        pool.sort()
        c = chr(r.choice(pool))
        for i in range(n):
            st = Style(f, size, self.st.dark * r.uniform(0.7, 1))
            s.text(x0 + i * size * 1.05, y0 + size * 0.85, c, st)
            if not same:
                c = chr(r.choice(pool))
        return [(x0 + (i + 0.5) * size, y0 + size / 2) for i in range(n)]

    def chart(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        r, s = self.r, self.s
        d = self.st.dark
        s.rule(x0, y0, x0, y1, 0.25, d)
        s.rule(x0, y1, x1, y1, 0.25, d)
        n = r.randint(3, 8)
        k = (x1 - x0) / (n + 0.5)
        small = self.st.but(size=self.st.size * 0.75)
        pts = []
        lines = r.random() < 0.4
        for i in range(1, 5):
            s.rule(x0, y1 - i * (y1 - y0) / 5, x1, y1 - i * (y1 - y0) / 5, 0.1, d * 0.5, "short")
        for i in range(n):
            v = r.uniform(0.1, 0.9) * (y1 - y0)
            a, b = x0 + (i + 0.3) * k, x0 + (i + 0.95) * k
            pts.append(((a + b) / 2, y1 - v))
            if not lines:
                s.canvas.drawRect(skia.Rect.MakeLTRB(a, y1 - v, b, y1), s.paint(d * r.uniform(0.3, 1)) if r.random() < 0.5 else s.paint(d, self.mm(0.25)))
            s.text(a, y1 + small.size * 1.1, str(2010 + i), small)
        if lines:
            s.curve(np.float32(pts), 0.35, d)
            for p in pts:
                s.canvas.drawCircle(*p, self.mm(0.7), s.paint(d))
        return pts

    def wires(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        """A circuit: straight wires, resistors, a battery, lamps."""
        r, s = self.r, self.s
        d, mm = self.st.dark, 0.25
        q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        out = []
        for i in range(4):
            (ax, ay), (bx, by) = q[i], q[(i + 1) % 4]
            mx, my = (ax + bx) / 2, (ay + by) / 2
            e = self.mm(r.uniform(3, 6))
            t = math.atan2(by - ay, bx - ax)
            c, z = math.cos(t), math.sin(t)
            s.rule(ax, ay, mx - e * c, my - e * z, mm, d)
            s.rule(mx + e * c, my + e * z, bx, by, mm, d)
            k = r.randrange(4)
            if k == 0:
                s.canvas.drawRect(skia.Rect.MakeLTRB(min(mx - e * c, mx + e * c) - abs(z) * e / 3, min(my - e * z, my + e * z) - abs(c) * e / 3, max(mx - e * c, mx + e * c) + abs(z) * e / 3, max(my - e * z, my + e * z) + abs(c) * e / 3), s.paint(d, self.mm(mm)))
            elif k == 1:
                s.canvas.drawCircle(mx, my, e, s.paint(d, self.mm(mm)))
                s.rule(mx - 0.7 * e, my - 0.7 * e, mx + 0.7 * e, my + 0.7 * e, mm, d)
                s.rule(mx + 0.7 * e, my - 0.7 * e, mx - 0.7 * e, my + 0.7 * e, mm, d)
            elif k == 2:
                zz = [(mx + (j / 6 - 0.5) * 2 * e * c - (0.4 * e * (1 if j % 2 else -1) if 0 < j < 6 else 0) * z, my + (j / 6 - 0.5) * 2 * e * z + (0.4 * e * (1 if j % 2 else -1) if 0 < j < 6 else 0) * c) for j in range(7)]
                s.curve(np.float32(zz), mm, d)
            else:
                s.rule(mx - e * c, my - e * z, mx + e * c, my + e * z, mm, d)
            self.label(mx + self.mm(1), my - self.mm(4), r.choice(["R", "L", "S", "A", "V", "R₁", "U"]))
            out.append((mx, my))
        return out

    def map(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        """Closed smooth outlines, as on maps and in biology books."""
        r, s = self.r, self.s
        out = []
        for _ in range(r.randint(1, 5)):
            cx, cy = r.uniform(x0, x1), r.uniform(y0, y1)
            rad = min(x1 - x0, y1 - y0) * r.uniform(0.1, 0.45)
            t = np.linspace(0, 2 * math.pi, 80)
            q = sum(r.gauss(0, 0.5 / k) * np.sin(k * t + r.uniform(0, 6.28)) for k in range(1, 9))
            p = np.stack([np.clip(cx + rad * (1 + 0.3 * q) * np.cos(t), x0, x1), np.clip(cy + rad * (1 + 0.3 * q) * np.sin(t), y0, y1)], 1)
            s.curve(p, r.choice([0.15, 0.25, 0.4]), self.st.dark, closed=True)
            self.label(cx, cy, r.choice(["A", "B", "①", "②", "甲", "乙", "a", "1"]))
            out.append((cx, cy))
        return out

    def photo(self, x0: float, y0: float, x1: float, y1: float) -> list[tuple[float, float]]:
        self.s.photo(x0, y0, x1, y1)
        return [((x0 + x1) / 2, (y0 + y1) / 2)]

    def on_figure(self, pts: list[tuple[float, float]], x0: float, y0: float, x1: float, y1: float) -> None:
        r, h = self.r, self.drawing or self.hand
        ruler, dashed = r.random() < 0.55, r.random() < 0.55
        names = ["A", "D", "E", "F", "M", "H", "1", "2", "5", "-2", "60°", "90°", "x", "3cm", "h", "P"]
        if self.origin and r.random() < 0.7:
            self.on_axes(h, pts, x0, y0, x1, y1, ruler)
        elif len(pts) > 2 and r.random() < 0.3:  # completed to a parallelogram
            i = r.randrange(len(pts))
            a, b, c = pts[i - 2], pts[i - 1], pts[i]
            e = (a[0] + c[0] - b[0], a[1] + c[1] - b[1])
            for p in (a, c) if r.random() < 0.7 else (a, c, b):
                self.aux(h, p, e, dashed, ruler)
            h.writer.write(e[0] + self.mm(1), e[1] - self.mm(1), r.choice("DEFGH"), h.size * r.uniform(0.6, 1))
        for _ in range(r.randint(1, 4)):
            a = r.choice(pts)
            b = r.choice(pts) if r.random() < 0.5 else (r.uniform(x0, x1), r.uniform(y0, y1))
            k = r.random()
            if k < 0.55 and math.hypot(a[0] - b[0], a[1] - b[1]) > self.mm(5):
                if r.random() < 0.25:  # and beyond
                    t = r.uniform(1.1, 1.6)
                    b = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                self.aux(h, a, b, dashed if r.random() < 0.8 else not dashed, ruler)
                if r.random() < 0.4:
                    h.writer.write(b[0] + self.mm(0.8), b[1] - self.mm(0.8), r.choice(names), h.size * r.uniform(0.6, 1))
            elif k < 0.8:
                h.writer.write(b[0], b[1], r.choice(names), h.size * r.uniform(0.6, 1))
            elif k < 0.9:
                h.pen.ring(*b, self.mm(r.uniform(1.5, 6)), self.mm(r.uniform(1.5, 5)))
            else:
                q = self.mm(r.uniform(3, 9))
                h.pen.hatch(b[0] - q / 2, b[1] - q / 2, b[0] + q / 2, b[1] + q / 2)

    def aux(self, h: Hand, a: tuple[float, float], b: tuple[float, float], dashed: bool, ruler: bool) -> None:
        """An auxiliary line, with or without a ruler."""
        r = self.r
        ln = math.hypot(a[0] - b[0], a[1] - b[1])
        kw = {"bend": 0.0, "taper": 0.0} if ruler else {}
        draw = (lambda p, q: h.pen.stroke(np.float32([p, q]), **kw)) if ruler else (lambda p, q: h.pen.line(*p, *q))
        at = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)  # noqa: E731
        if not dashed:
            draw(a, b)
            return
        dash = self.mm(r.uniform(1.2, 4.5))
        gap = dash * r.uniform(0.35, 1)
        t = 0.0
        while t < ln:
            e = min(ln, t + dash * r.uniform(0.85, 1.15))
            draw(at(t / ln), at(e / ln))
            t = e + gap * r.uniform(0.8, 1.2)

    def on_axes(self, h: Hand, pts: list[tuple[float, float]], x0: float, y0: float, x1: float, y1: float, ruler: bool) -> None:
        """What is drawn into a printed coordinate system: a curve, its axis, feet of points, a piece of an axis."""
        r = self.r
        assert self.origin
        ox, oy, k = self.origin
        if r.random() < 0.45:
            r1, r2, r3 = r.uniform(0.2, 1) * r.choice([-1, 1]), r.uniform(-2, 2), r.uniform(-2, 2)
            xs = np.linspace(x0, x1, 24)
            t = (xs - ox) / k
            ys = oy - (r1 * t + r3 if r.random() < 0.4 else r1 * (t - r2) ** 2 + r3) * k
            ok = (ys > y0) & (ys < y1)
            if ok.sum() > 3:
                h.pen.stroke(np.stack([xs[ok], ys[ok]], 1))
        if r.random() < 0.5:
            x = ox + r.uniform(-2, 4) * k
            if x0 < x < x1:
                self.aux(h, (x, y0), (x, y1), r.random() < 0.8, ruler)
        for p in pts:
            if r.random() < 0.3:
                self.aux(h, p, (p[0], oy), r.random() < 0.7, ruler)
                self.aux(h, p, (ox, p[1]), r.random() < 0.7, ruler)
        if r.random() < 0.35:
            a, b = ox + r.uniform(-2, 1) * k, ox + r.uniform(1, 4) * k
            self.aux(h, (a, oy + r.gauss(0, 0.3) * self.mm(1)), (min(b, x1), oy + r.gauss(0, 0.3) * self.mm(1)), False, ruler)
        for _ in range(r.randint(0, 2)):
            h.writer.write(ox + r.uniform(-1, 4) * k, oy + r.uniform(-2, 2) * k, r.choice(["1", "2", "3", "-1", "-3", "x=1", "(1,-4)", "(2,0)", "A", "P"]), h.size * r.uniform(0.6, 0.95))

    def figure(self, x0: float, x1: float, y: float) -> float:
        r = self.r
        h = self.mm(r.uniform(22, 60))
        n = r.choice([1, 1, 2, 3])
        k = (x1 - x0) / n
        for i in range(n):
            self.shape(x0 + i * k + self.mm(4), y + self.mm(3), x0 + (i + 1) * k - self.mm(4), y + h - self.mm(5))
            if r.random() < 0.3:
                self.s.text(x0 + (i + 0.4) * k, y + h, T.phrase(r, "en")[:8] if self.lang in LATIN_LANGS else f"图{i + 1}", self.st.but(size=self.st.size * 0.85))
        return y + h + self.mm(2)

    # ---- grids for writing

    def cells(self, x0: float, x1: float, y: float) -> float:
        """Squares for characters (with crosses), staves for letters, manuscript paper."""
        r, s = self.r, self.s
        k = r.random()
        d = r.uniform(0.2, 0.8)
        if k < 0.3:  # four lines for letters
            gap = self.mm(r.uniform(2.6, 4))
            rows = r.randint(1, 4)
            for _ in range(rows):
                y += gap * 1.2
                for i in range(4):
                    s.rule(x0, y + i * gap, x1, y + i * gap, 0.15, d, "solid" if i in (0, 3) or r.random() < 0.7 else "short")
                if self.writes():
                    h = self.hand
                    t = T.running(r, "en", 60)
                    size = gap * r.uniform(2.3, 3.0)
                    while h.writer.measure(t, size) > (x1 - x0) * 0.95:
                        t = t[: int(len(t) * 0.9)]
                    h.writer.write(x0 + self.mm(1), y + 2 * gap + r.gauss(0, 0.1) * gap, t, size)
                elif r.random() < 0.5:
                    s.text(x0 + self.mm(1), y + 2 * gap, T.running(r, "en", 24), self.st_m.but(size=gap * 2.6))
                y += 4 * gap
            return y + self.mm(3)
        size = self.mm(r.uniform(7, 15))
        gap = 0 if r.random() < 0.6 else size * r.uniform(0.1, 0.6)
        cols = max(1, int((x1 - x0) / (size + (gap if k < 0.5 else 0))))
        rows = r.randint(1, 5)
        inner = r.choice(["cross", "star", "none", "none"])
        above = self.lang in ("hans", "hant") and r.random() < 0.4
        for _ in range(rows):
            if above:
                y += size * 0.45
            if y + size > s.h - self.mm(8):
                break
            for c in range(cols):
                x = x0 + c * (size + (gap if k < 0.5 else 0))
                self.frame(x, y, size, self.line_mm, d, inner)
                if above and r.random() < 0.8:
                    s.text(x + size * 0.1, y - size * 0.1, "".join(r.choice("abcdefghāáǎàēéīíōóūúnghzhsh") for _ in range(r.randint(2, 5))), self.st_m.but(size=size * 0.33, skew=0))
                ch = T.answer(r, self.lang)[0] if self.lang in LATIN_LANGS else T.han(r, 1, self.lang == "hant")
                t = r.random()
                if t < 0.15:  # to be traced: light print
                    s.text(x + size * 0.08, y + size * 0.84, ch, self.st.but(size=size * 0.84, dark=r.uniform(0.12, 0.8)))
                    if self.writes(0.4):
                        self.write_in(x, x + size, y + size * 0.84, size, ch, True, fit=True)
                elif self.writes(0.9):
                    self.write_in(x, x + size, y + size * 0.86, size * 0.95, ch, True, fit=True)
            y += size + gap
        return y + self.mm(3)

    def frame(self, x: float, y: float, size: float, mm: float, dark: float, inner: str) -> None:
        """One square for a character, with a cross or a star to aim at."""
        s = self.s
        s.rect(x, y, x + size, y + size, mm, dark)
        if inner != "none":
            e = dark * 0.7
            s.rule(x, y + size / 2, x + size, y + size / 2, 0.12, e, "short")
            s.rule(x + size / 2, y, x + size / 2, y + size, 0.12, e, "short")
            if inner == "star":
                s.rule(x, y, x + size, y + size, 0.12, e, "short")
                s.rule(x + size, y, x, y + size, 0.12, e, "short")

    def squares(self, x0: float, x1: float, y: float) -> float:
        """Manuscript paper: an essay, one character to a square. Now and then it is the printed example."""
        r, s = self.r, self.s
        size = self.mm(r.uniform(5.5, 11.5))
        gap = 0.0 if r.random() < 0.35 else size * r.uniform(0.08, 0.5)
        cols = max(1, int((x1 - x0) / size))
        rows = r.randint(3, 14)
        dark, mm = r.uniform(0.15, 0.9), self.line_mm * r.uniform(0.7, 1.6)
        inner = r.choice(["none"] * 6 + ["cross", "star"])
        blank = not self.writes(1.6)
        printed = blank and r.random() < 0.25
        h = self.hand if self.hands else None
        part = r.uniform(0.3, 1.0) if r.random() < 0.3 else 1.0  # … of the squares are used
        share = r.uniform(0.62, 0.98)
        text = ""
        col = 2
        for row in range(rows):
            if y + size > s.h - self.mm(8):
                break
            for c in range(cols):
                x = x0 + c * size
                self.frame(x, y, size, mm, dark, inner)
                if row == 0 and c < col or row > part * rows or r.random() < 0.015:
                    continue
                if not text:
                    text = T.running(r, self.lang, r.randint(20, 90)).replace(" ", "")
                    if r.random() < 0.3:  # a new paragraph
                        col = c + r.randint(2, 6)
                ch, text = text[0], text[1:]
                if printed:
                    st = self.st.but(size=size * share * 0.95)
                    s.text(x + (size - st.width(ch)) / 2, y + size * 0.8, ch, st)
                elif not blank:
                    self.write_in(x, x + size, y + size * r.uniform(0.84, 0.94), size * share, ch, True, hand=h, fit=True)
            y += size + gap
        return y + self.mm(3)

    def models(self, x0: float, x1: float, y: float) -> float:
        """A printed character at the start of a row of squares (or above it), and the same by hand in all the others."""
        r, s = self.r, self.s
        size = self.mm(r.uniform(8, 16))
        gap = size * r.choice([0.0, r.uniform(0.1, 0.6)])
        cols = max(2, int((x1 - x0) / size))
        dark, mm = r.uniform(0.2, 0.9), self.line_mm * r.uniform(0.8, 1.8)
        inner = r.choice(["cross", "cross", "star", "none"])
        st = s.style(self.lang, 12, self.st.dark) if r.random() < 0.5 else self.st
        h = self.hand if self.hands else None
        for _ in range(r.randint(1, 6)):
            if y + size > s.h - self.mm(8):
                break
            word = T.han(r, r.choice([1, 1, 1, 2, 4]), self.lang == "hant")
            shown = r.choice([1, 1, 1, 2]) * len(word)
            big = st.but(size=size * r.uniform(0.6, 0.86))
            written = self.writes(1.4)
            for c in range(cols):
                x, ch = x0 + c * size, word[c % len(word)]
                self.frame(x, y, size, mm, dark, inner)
                if c < shown:
                    s.text(x + (size - big.width(ch)) / 2, y + size * 0.5 + big.size * 0.37, ch, big)
                elif c < 2 * shown and r.random() < 0.15:  # to be traced
                    s.text(x + (size - big.width(ch)) / 2, y + size * 0.5 + big.size * 0.37, ch, big.but(dark=r.uniform(0.12, 0.45)))
                elif written and r.random() < 0.95:
                    self.write_in(x, x + size, y + size * 0.9, size * r.uniform(0.8, 1.0), ch, True, hand=h, fit=True)
            y += size + gap
        return y + self.mm(3)

    def over(self, x0: float, x1: float, y: float) -> float:
        """Close printed lines, and answers, notes and corrections written between, onto and across them."""
        r, s = self.r, self.s
        lead = self.st.size * r.uniform(1.15, 2.0)
        top = y
        y, placed = s.flow([("t", T.running(r, self.lang, r.randint(40, 320)))], x0, x1, y + lead, self.st, lead, indent=r.choice([0, 2]) * self.st.size)
        for _ in range(r.choice([1, 2, 2, 3])):
            self.marks_on(placed, 1.2)
        em = self.st.size
        for _ in range(r.choice([1, 2, 2, 3, 4, 6])):
            if not self.writes(1.2):
                continue
            h = self.hand
            size = min(em * r.uniform(0.85, 2.4), 1.25 * h.size)
            t = T.answer(r, self.lang) if r.random() < 0.45 else T.sentence(r, self.lang)
            x = r.uniform(x0, x0 + 0.75 * (x1 - x0))
            while len(t) > 1 and x + h.writer.measure(t, size) > x1 + self.mm(6):
                t = t[:-1]
            at = r.uniform(top + 0.6 * lead, y - 0.3 * lead)
            h.writer.write(x, at, t, size, r.gauss(0, 0.02))
            if r.random() < 0.2:
                w = h.writer.measure(t, size)
                h.pen.line(x, at + 0.2 * size, x + w, at + 0.2 * size + r.gauss(0, 0.06) * size)
            elif r.random() < 0.08:
                w = h.writer.measure(t, size)
                h.pen.ring(x + w / 2, at - 0.35 * size, 0.55 * w + 0.3 * size, 0.85 * size)
        return y - lead + self.lead * r.uniform(0.9, 1.6)

    def passage(self, x0: float, x1: float, y: float) -> float:
        r, s = self.r, self.s
        cols = r.choice([1, 1, 1, 2])
        gap = self.mm(6)
        w = (x1 - x0 - gap * (cols - 1)) / cols
        ends = []
        for c in range(cols):
            yy = y
            for _ in range(r.randint(1, 4)):
                a = x0 + c * (w + gap)
                yy += self.lead
                yy, placed = s.flow([("t", T.running(r, self.lang, r.randint(60, 420)))], a, a + w, yy, self.st, self.lead, indent=2 * self.st.size)
                yy -= self.lead
                self.marks_on(placed, 0.5)
                if yy > s.h - self.mm(20):
                    break
            ends.append(yy)
        y1 = max(ends)
        if self.writes(0.3):  # a note in the margin
            h = self.hand
            yy = r.uniform(y + self.lead, y1)
            h.pen.brace(x1 + self.mm(2), yy - self.mm(8), yy + self.mm(8), 1) if r.random() < 0.5 else None
            h.writer.write(x1 - self.mm(r.uniform(0, 10)), yy, T.answer(r, self.lang), h.size * 0.8)
        return y1 + self.lead * 0.6

    def match(self, x0: float, x1: float, y: float) -> float:
        """Two columns to be joined by lines."""
        r, s = self.r, self.s
        n = r.randint(3, 6)
        gap = self.lead * r.uniform(1.2, 1.9)
        right = list(range(n))
        r.shuffle(right)
        xa, xb = x0 + (x1 - x0) * 0.32, x0 + (x1 - x0) * 0.62
        dots = r.random() < 0.6
        for i in range(n):
            yy = y + (i + 1) * gap
            for x, side in ((xa, -1), (xb, 1)):
                t = T.answer(r, self.lang)
                w = self.st.width(t)
                s.text(x - w - self.mm(2) if side < 0 else x + self.mm(2), yy, t, self.st)
                if dots:
                    s.canvas.drawCircle(x, yy - 0.35 * self.st.size, self.mm(0.6), s.paint(self.st.dark))
        for i in range(n):
            if self.writes():
                self.hand.pen.line(xa + r.gauss(0, 1) * self.mm(0.8), y + (i + 1) * gap - 0.35 * self.st.size, xb + r.gauss(0, 1) * self.mm(0.8), y + (right[i] + 1) * gap - 0.35 * self.st.size, bend=0.0 if r.random() < 0.4 else None)
        return y + (n + 0.8) * gap

    def checks(self, x0: float, x1: float, y: float) -> float:
        """Boxes and bubbles to tick."""
        r, s = self.r, self.s
        em = self.st.size
        kind = r.choice(["box", "box", "bubble", "round"])
        for _ in range(r.randint(1, 6)):
            y += self.lead * 1.1
            x = x0
            for _ in range(r.randint(1, 5)):
                t = T.running(r, self.lang, r.randint(2, 8)).strip()
                w = self.st.width(t)
                if x + w + 3 * em > x1:
                    break
                q = em * (0.85 if kind != "bubble" else 0.75)
                cy = y - 0.36 * em
                if kind == "box":
                    s.rect(x, cy - q / 2, x + q, cy + q / 2, 0.2, self.st.dark)
                elif kind == "round":
                    s.canvas.drawCircle(x + q / 2, cy, q / 2, s.paint(self.st.dark, self.mm(0.18)))
                else:
                    s.canvas.drawRoundRect(skia.Rect.MakeLTRB(x - 0.2 * q, cy - q / 2, x + 1.5 * q, cy + q / 2), q / 2, q / 2, s.paint(self.st.dark * 0.8, self.mm(0.15)))
                    s.text(x + 0.35 * q, y - 0.1 * em, r.choice("ABCD1234"), self.st_m.but(size=em * 0.6, skew=0))
                if self.writes(0.45):
                    h = self.hand
                    if kind == "bubble" or r.random() < 0.15:
                        h.pen.hatch(x - 0.1 * q, cy - q * 0.42, x + 1.2 * q, cy + q * 0.42)
                    elif r.random() < 0.7:
                        h.pen.tick(x + q / 2, cy, q * r.uniform(0.9, 2))
                    else:
                        h.pen.cross(x + q / 2, cy, q * r.uniform(0.7, 1.3))
                s.text(x + 1.8 * em, y, t, self.st)
                x += w + 3.6 * em
        return y + self.lead * 0.6

    def fields(self, x0: float, x1: float, y: float) -> float:
        """Label and line, label and line."""
        r, s = self.r, self.s
        lead = self.lead * r.uniform(1.2, 1.8)
        kind = r.choice(["line", "line", "dots", "box", "none"])
        for _ in range(r.randint(2, 7)):
            toks: list[tuple] = []
            for _ in range(r.choice([1, 2, 2, 3])):
                toks += [("t", T.phrase(r, self.lang)[:12] + (":" if self.lang in LATIN_LANGS else "：")), ("gap", self.mm(r.uniform(20, 65)), kind), ("t", "  ")]
            y += lead
            y, placed = s.flow(toks, x0, x1, y, self.st, lead)
            y -= lead
            for p in placed:
                if p["kind"] == "gap" and self.writes():
                    self.write_in(p["x0"], p["x1"], p["y"], lead, r.choice([None, T.date(r), T.digits(r, 6, 14), None]), False)
            if y > s.h - self.mm(15):
                break
        return y + self.lead

    def signature(self, x0: float, x1: float, y: float) -> float:
        r, s = self.r, self.s
        y += self.mm(r.uniform(10, 20))
        for a, b in ((x0, (x0 + x1) / 2 - self.mm(5)), ((x0 + x1) / 2 + self.mm(5), x1)):
            lab = T.phrase(r, self.lang)[:9]
            w = s.text(a, y, lab, self.st)
            s.rule(a + w, y + self.mm(1), b, y + self.mm(1), 0.2, self.st.dark)
            if self.writes():
                h = self.hand
                size = h.size * r.uniform(1.2, 2.2)
                h.writer.write(a + w + self.mm(2), y, T.han(r, r.choice([2, 3]), self.lang == "hant") if self.lang in ("hans", "hant") else " ".join(x.capitalize() for x in r.sample(T.EN, 2)), size, r.gauss(0, 0.06))
                if r.random() < 0.4:
                    h.pen.stroke(np.float32([(a + w, y + self.mm(1)), ((a + w + b) / 2, y - self.mm(3)), (b, y + self.mm(r.uniform(-4, 2)))]))
            if r.random() < 0.3:
                s.stamp(r.uniform(a, b), y - self.mm(4), self.mm(r.uniform(9, 20)), self.lang)
        return y + self.lead * 1.5

    def notes(self, x0: float, x1: float, y: float) -> float:
        """A page out of an exercise book."""
        r, s = self.r, self.s
        step = self.mm(r.uniform(6, 11))
        k = r.random()
        d = r.uniform(0.1, 0.6)
        end = s.h - self.mm(8)
        kind = r.choice(["solid", "solid", "solid", "dots", "short"])
        if k < 0.6:
            for i in range(int((end - y) / step) + 1):
                s.rule(0 if r.random() < 0.0 else x0 - self.mm(6), y + i * step, x1 + self.mm(6), y + i * step, 0.15, d, kind)
            if r.random() < 0.4:
                s.rule(x0 + self.mm(6), 0, x0 + self.mm(6), s.h, 0.2, d)
        elif k < 0.75:
            self.grid_paper(x0, y, x1, end)
        lined = step if k < 0.6 else None
        while y < end - step and self.hands:
            y1 = min(end, y + step * r.randint(3, 9))
            if r.random() < 0.85:
                self.answers(x0 + self.mm(r.uniform(0, 8)), y, x1, y1, lined)
            y = y1
        return s.h

    def receipt(self, x0: float, x1: float, y: float) -> float:
        r, s = self.r, self.s
        st = self.st
        while y < s.h - self.mm(24):
            y += st.size * 1.5
            k = r.random()
            if k < 0.12:
                s.rule(x0, y - st.size * 0.4, x1, y - st.size * 0.4, 0.2, st.dark, r.choice(["dash", "dots", "solid", "short"]))
            elif k < 0.25:
                t = T.phrase(r, self.lang)
                w = st.width(t)
                s.text(max(x0, (x0 + x1 - w) / 2), y, t, st)
            else:
                t = T.running(r, self.lang, r.randint(4, 14)).strip(" ，。,.;")
                while st.width(t) > (x1 - x0) * 0.6 and len(t) > 1:
                    t = t[:-1]
                s.text(x0, y, t, st)
                m = T.money(r)
                s.text(x1 - st.width(m), y, m, st)
        if r.random() < 0.5:
            s.code((x0 + x1) / 2 - self.mm(9), y + self.mm(3), self.mm(18), st.dark)
        else:
            s.bars(x0 + self.mm(3), y + self.mm(3), (x1 - x0) * 0.8, self.mm(10), st.dark)
        if self.writes(0.6):
            self.write_in(x0, x1, r.uniform(0.2, 0.9) * s.h, self.mm(12))
        return s.h

    # ---- the page

    def page(self) -> None:
        r, s = self.r, self.s
        m = self.mm(r.uniform(9, 24)) if self.kind != "receipt" else self.mm(4)
        cols = 2 if self.wide else 1
        w = (s.w - 2 * m - (cols - 1) * self.mm(12)) / cols
        plan = {
            "exam": {"choice": 5, "gaps": 4, "open": 4, "figure": 1.5, "table": 0.7, "passage": 0.8, "drill": 0.7, "copies": 0.4, "formulas": 0.6, "section": 1.2},
            "work": {"gaps": 4, "drill": 2, "column_sums": 1, "figure": 2.5, "match": 1.5, "cells": 1.5, "copies": 1.2, "choice": 2, "open": 2, "formulas": 0.6, "section": 1},
            "form": {"fields": 5, "table": 4, "checks": 3, "passage": 0.5, "copies": 1.5, "signature": 1, "section": 1},
            "contract": {"passage": 6, "fields": 1.5, "section": 1, "table": 0.5, "signature": 1.2},
            "book": {"passage": 5, "figure": 1.5, "formulas": 1, "section": 1, "table": 0.5},
            "maths": {"formulas": 6, "choice": 2, "open": 1.5, "gaps": 0.7, "figure": 0.8, "passage": 0.4, "section": 0.7},
            "letter": {"passage": 5, "signature": 1},
            "figures": {"figure": 6, "gaps": 1, "open": 1.5, "choice": 1},
            "drill": {"drill": 5, "column_sums": 2, "copies": 2, "section": 0.7},
            "grids": {"cells": 5, "copies": 2, "gaps": 1, "section": 0.7},
            "squares": {"squares": 5, "models": 2, "section": 1, "gaps": 0.7, "passage": 0.4},
            "over": {"over": 6, "passage": 1, "gaps": 1.5, "choice": 1.5, "section": 1, "open": 0.5},
        }.get(self.kind)
        if self.kind == "exam" and self.lang in ("hans", "hant") and r.random() < 0.25:
            self.seal_line()
        for c in range(cols):
            x0, x1 = m + c * (w + self.mm(12)), m + c * (w + self.mm(12)) + w
            y = m * r.uniform(0.6, 1)
            if self.kind == "receipt":
                self.receipt(x0, x1, y)
                continue
            if self.kind == "quiz":
                quiz.page(self, x0, x1)
                continue
            if c == 0 and r.random() < 0.8:
                y = self.head(x0, x1, y)
            if self.kind == "notes":
                self.notes(x0, x1, y)
                continue
            assert plan
            last = ""
            while y < s.h - self.mm(22):
                name = r.choices(list(plan), list(plan.values()))[0]
                if name == "section" and last == "section":
                    continue
                last = name
                y = getattr(self, name)(x0, x1, y) + self.mm(r.uniform(0, 3))
        if self.kind == "quiz" and r.random() < 0.7:
            return
        self.trimmings(m)
        self.loose_marks()

    def trimmings(self, m: float) -> None:
        r, s = self.r, self.s
        small = self.st.but(size=self.st.size * r.uniform(0.7, 0.9), dark=self.st.dark * r.uniform(0.5, 1))
        if r.random() < 0.5 and self.kind != "receipt":
            t = r.choice([f"— {r.randint(1, 99)} —", str(r.randint(1, 200)), f"Page {r.randint(1, 9)} of 9", "第 2 页 共 4 页"])
            s.text((s.w - small.width(t)) / 2, s.h - self.mm(r.uniform(4, 8)), t, small)
        if r.random() < 0.25:
            t = T.running(r, self.lang, 24)
            s.text(m, self.mm(5), t, small)
            s.rule(m, self.mm(6.5), s.w - m, self.mm(6.5), 0.15, small.dark)
        if r.random() < (0.5 if self.kind in ("form", "contract") else 0.08):
            for _ in range(r.randint(1, 2)):
                s.stamp(r.uniform(0.15, 0.85) * s.w, r.uniform(0.1, 0.9) * s.h, self.mm(r.uniform(8, 22)), self.lang)
        if r.random() < 0.06:
            s.code(s.w - m - self.mm(20), self.mm(6), self.mm(r.uniform(12, 20)), self.st.dark)
        if r.random() < 0.05:
            s.bars(m, self.mm(5), self.mm(45), self.mm(9), self.st.dark)
        for _ in range(r.choice([0, 0, 0, 0, 1, 3])):  # highlighter over print
            x, y, w = r.uniform(0.05, 0.7) * s.w, r.uniform(0.05, 0.95) * s.h, r.uniform(0.05, 0.4) * s.w
            s.shade(x, y, x + w, y + self.st.size * r.uniform(0.8, 1.4), r.uniform(0.04, 0.3))

    def loose_marks(self) -> None:
        """Marks that respect nothing: scores, big ticks, doodles, arrows between lines."""
        r, s = self.r, self.s
        if not self.hands:
            return
        t = self.teacher or self.hand
        if self.teacher and r.random() < 0.5:
            x, y = r.uniform(0.6, 0.9) * s.w, self.mm(r.uniform(14, 28))
            t.writer.write(x, y, str(r.randint(0, 100)), self.mm(r.uniform(9, 16)))
            if r.random() < 0.6:
                t.pen.line(x, y + self.mm(2), x + self.mm(20), y + self.mm(2))
                t.pen.line(x, y + self.mm(4), x + self.mm(19), y + self.mm(3.6))
        for _ in range(r.choice([0, 0, 1, 1, 2, 3])):  # sums at the edge
            h = self.drawing if self.drawing and r.random() < 0.6 else self.hand
            size = h.size * r.uniform(0.55, 0.95)
            lines = [T.scratch(r) for _ in range(r.randint(1, 4))]
            w = max(h.writer.measure(q, size) for q in lines)
            x, y = self.blank_spot(w, len(lines) * 1.5 * size)
            for i, q in enumerate(lines):
                h.writer.write(x + r.gauss(0, 0.2) * size, y + (i + 1) * 1.45 * size, q, size)
        for _ in range(r.choice([0, 0, 1, 2, 4])):
            h = t if r.random() < 0.5 else self.hand
            x, y = r.uniform(0.08, 0.9) * s.w, r.uniform(0.05, 0.95) * s.h
            k = r.random()
            q = self.mm(r.uniform(4, 16))
            if k < 0.25:
                h.pen.tick(x, y, q)
            elif k < 0.35:
                h.pen.cross(x, y, q)
            elif k < 0.5:
                h.pen.ring(x, y, q * r.uniform(0.5, 2), q * 0.5)
            elif k < 0.62:
                h.pen.arrow(x, y, x + r.uniform(-3, 3) * q, y + r.uniform(-2, 2) * q)
            elif k < 0.7:
                h.pen.brace(x, y, y + 2.5 * q, r.choice([-1, 1]))
            elif k < 0.8:
                h.pen.scribble(x, y, x + 2 * q, y + 0.7 * q)
            elif k < 0.9:
                h.writer.write(x, y, T.answer(r, self.lang), h.size * r.uniform(0.9, 1.8), r.gauss(0, 0.1))
            else:
                h.pen.line(x, y, min(s.w * 0.97, x + r.uniform(2, 9) * q), y + r.gauss(0, 0.2) * q)

    def blank_spot(self, w: float, h: float) -> tuple[float, float]:
        """A place of this size with little print on it."""
        r, s = self.r, self.s
        s.surface.flushAndSubmit()
        best, least = (0.0, 0.0), math.inf
        for _ in range(8):
            x, y = r.uniform(0.02, 0.98) * max(1.0, s.w - w), r.uniform(0.02, 0.98) * max(1.0, s.h - h)
            part = s.pic[int(y) : int(y + h) + 1 : 3, int(x) : int(x + w) + 1 : 3, 1]
            v = float((part > 40).mean()) if part.size else 1.0
            if v < least:
                best, least = (x, y), v
        return best

    def planes(self) -> dict[str, np.ndarray]:
        self.page()
        s = self.s
        pi, pc = s.finish()
        hi, hc = np.zeros_like(pi), np.zeros_like(pi)
        for h in [*self.hands, *filter(None, (self.drawing, self.teacher))]:
            h.surface.flushAndSubmit()
            a, b = finish(self.r, self.g, h.pic, h.pen, s.u, h.middle)
            hi = 1 - (1 - hi) * (1 - a)
            hc = np.maximum(hc, b)
        q = lambda a: np.round(a * 255).astype(np.uint8)  # noqa: E731
        return {"print": q(pi), "print_cover": q(pc), "hand": q(hi), "hand_cover": q(hc), "tint": q(np.clip(s.tint, 0, 1))}


def make(seed: int, lib: Library, kinds: tuple[str, ...] = ()) -> dict[str, np.ndarray]:
    return Maker(seed, lib, kinds).planes()
