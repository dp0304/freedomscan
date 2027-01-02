"""Papers of a secondary school that have been scanned before, for measuring only (see papers.py).

    python scans.py <out folder> <first seed> <count> --korean recordings.parquet [--set tune|final]

Black and white as an app or a copier leaves them, 800 to 1000 pixels to a page, mostly two pages side by side, full of
printed formulas, and everything on them in black pen: ticks across the options, letters over the brackets, rings around
numbers, lines under the questions, sums between the lines, letters in the figures. The print is set in faces of macOS,
the hands are its handwriting faces and real strokes; no font and no mark is one of the training.

The truth also says where every question and every option stands, and what kind of mark every stroke is, so that it can
be counted what can still be read and what is gone.
"""

from __future__ import annotations

import argparse
import json
import math
import multiprocessing as mp
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv2  # noqa: E402
import numpy as np  # noqa: E402

import papers as P  # noqa: E402
import skia  # noqa: E402
from formula import Box, Pencil, Setter  # noqa: E402
from quiz import ASK, School  # noqa: E402

U = P.U
LIB = "/System/Library/Fonts/"
SUP = LIB + "Supplemental/"
TYPE = {  # upright and leaning, for letters and for numbers
    "tune": [((SUP + "Times New Roman.ttf", 0), (SUP + "Times New Roman Italic.ttf", 0)), ((SUP + "Georgia.ttf", 0), (SUP + "Georgia Italic.ttf", 0))],
    "final": [((LIB + "Palatino.ttc", 0), (LIB + "Palatino.ttc", 1)), ((SUP + "Charter.ttc", 0), (SUP + "Charter.ttc", 1)), ((SUP + "Cochin.ttc", 0), (SUP + "Cochin.ttc", 2))],
}
LETTERS = {"tune": [("bradley", SUP + "Bradley Hand Bold.ttf", 0)], "final": [("noteworthy", LIB + "Noteworthy.ttc", 0)]}
KINDS = ("name", "letter", "tick", "cross", "ring", "under", "between", "figure", "working", "dot")


class Type(Setter):
    """Print: formulas in faces of macOS."""

    axis = 0.26

    def __init__(self, page: "Scan", size: float) -> None:
        super().__init__(page.r, size)
        a, b = page.r.choice(TYPE[P._set])
        self.page = page
        self.up, self.it = P.Sub(a[0], a[1], a[0]), P.Sub(b[0], b[1], b[0])
        self.more = P.Sub(SUP + "STIXTwoMath.otf", 0, "signs")

    def run(self, s: str, size: float, style: str) -> Box:
        got = []
        for c in s:
            f = next((f for f in ((self.it if style == "i" else self.up), self.up, self.more) if ord(c) in f.chars), self.up)
            gid, adv = f.shape(c)[0][:2]
            got.append((f.path(gid), adv))
        up = max((-p.getBounds().top() for p, _ in got), default=0.5) * size
        down = max((p.getBounds().bottom() for p, _ in got), default=0.0) * size

        def draw(x: float, y: float) -> None:
            for p, adv in got:
                q = skia.Path(p)
                q.transform(skia.Matrix().setScale(size, size).postTranslate(x, y))
                self.page.put(q)
                x += adv * size

        return Box(sum(a for _, a in got) * size + (0.12 * size if style == "f" else 0), max(0.0, up), max(0.0, down), draw)

    def bar(self, x0: float, y0: float, x1: float, y1: float, size: float) -> None:
        self.page.line(x0, y0, x1, y1, 0.05 * size / U)

    def root_sign(self, x: float, top: float, bottom: float, size: float) -> None:
        h = bottom - top
        for a, b, w in (((0.04, 0.55), (0.2, 0.48), 0.04), ((0.2, 0.48), (0.42, 1.0), 0.09), ((0.42, 1.0), (0.72, 0.0), 0.045)):
            self.page.line(x + a[0] * size, top + a[1] * h, x + b[0] * size, top + b[1] * h, w * size / U)

    def fence_sign(self, c: str, x: float, top: float, bottom: float, w: float, size: float) -> None:
        if c == "|":
            self.bar(x + w / 2, top, x + w / 2, bottom, size)
            return
        g = self.more.path(self.more.shape(c)[0][0])
        b = g.getBounds()
        ky = (bottom - top) / b.height()
        kx = min(ky, 0.75 * w / b.width())
        q = skia.Path(g)
        q.transform(skia.Matrix().setScale(kx, ky).postTranslate(x + w / 2 - kx * b.centerX(), top - ky * b.top()))
        self.page.put(q)

    def big_sign(self, c: str, size: float) -> Box:
        return self.run(c, 1.4 * size, "u")


class Scan(P.Page):
    def __init__(self, seed: int) -> None:
        super().__init__(seed)
        r = self.r
        self.kind, self.pen = "scan", "black"
        self.pages = 2 if seed % 4 else 1
        self.w = round(210 * self.pages * U)
        self.print = np.full((self.h, self.w, 4), 255, np.uint8)
        self.cover = np.zeros((self.h, self.w, 4), np.uint8)
        self.canvas = [skia.Surface(a, colorType=skia.kRGBA_8888_ColorType).getCanvas() for a in (self.print, self.cover)]
        hands = [h for h in P.SETS[P._set] if h != "korean"]
        self.hand = hands[seed % len(hands)]
        name, file, index = LETTERS[P._set][0]
        P.HANDS[name] = name
        P._faces[name] = P.Sub(file, index, name)
        # every kind of mark has a layer of its own: then the truth knows it
        pen = r.uniform(0.4, 0.62) * U
        bare = seed % 7 == 6  # nobody has written on this one
        self.bare = bare
        self.size = r.uniform(3.5, 4.1) * U
        self.type = Type(self, self.size * r.uniform(0.98, 1.12))
        self.sums = School(r)
        self.ink = {}
        mine = name if r.random() < 0.6 else self.hand
        for k in KINDS:
            i = P.Ink(self, "black", self.hand if k == "name" else mine)
            i.pen.width, i.pen.dark = pen, r.uniform(0.92, 1.0)
            i.middle = False
            self.ink[k] = i
        self.main, self.red = self.ink["name"], None
        self.real = P.Ink(self, "black", "korean")
        self.real.pen.width, self.real.pen.dark = pen, 0.97
        self.items: list[dict] = []

    def sets(self, what, wide: float):
        for _ in range(15):
            t = what()
            b = self.type.set(t)
            if b.w <= wide:
                return t, b
        t = ("i", "x")
        return t, self.type.set(t)

    def item(self, q: int, part: str, x0: float, y0: float, x1: float, y1: float) -> None:
        self.items.append({"q": q, "part": part, "box": [x0, y0, x1, y1]})

    def draw(self) -> None:
        for k in range(self.pages):
            self.page_at(k * 210 * U + 18 * U, (k + 1) * 210 * U - 18 * U, k)

    def page_at(self, x0: float, x1: float, k: int) -> None:
        r, z = self.r, self.size
        y = 20 * U
        if k == 0:
            t = r.choice(["高一数学周末练习（十二）", "高三数学限时训练", "九年级数学期末复习卷"])
            self.text((x0 + x1) / 2 - 0.7 * z * len(t), y, t, 1.4 * z, self.bold)
            y += 10 * U
            x = x0 + 12 * U
            for name, a in (("姓名：", r.choice(["赵一凡", "钱小雨", "孙浩然"])), ("班级：", "103"), ("学号：", str(r.randint(1, 50)))):
                x = self.text(x, y, name)
                self.line(x, y + 1 * U, x + 26 * U, y + 1 * U)
                if not self.bare:
                    self.ink["name"].write(x + 2 * U, y, a, r.uniform(6, 8.5) * U, 24 * U)
                x += 30 * U
            y += 4 * U
        n = 1 + 9 * k
        while y < self.h - 42 * U:
            y = self.ask(n, x0, x1, y)
            n += 1
        self.text((x0 + x1) / 2 - 12 * U, self.h - 9 * U, f"第 {k + 1} 页 共 8 页", 3.2 * U)

    def ask(self, n: int, x0: float, x1: float, y: float) -> float:
        r, z, s = self.r, self.size, self.sums
        kind = r.choices(["choice", "blank", "open"], [6, 2, 2])[0]
        shown, words, runs = [], [], []
        line: list = []
        x = self.w  # width still to be laid out: collect first, then set line by line
        todo: list = [("t", f"{n}．")]
        for _ in range(r.choice([2, 2, 3])):
            todo.append(("t", r.choice(ASK["hans"])))
            t, b = self.sets(s.long if r.random() < 0.6 else s.short, 0.6 * (x1 - x0))
            shown.append(t)
            todo += [("b", b), ("t", r.choice("，，；"))]
        todo.append(("t", r.choice(ASK["hans"])))
        todo.append(("gap", 2.2 * z if kind == "choice" else 20 * U if kind == "blank" else 0))
        lines, x = [[]], x0
        for what, v in todo:
            for v in v if what == "t" else [v]:
                w = z if what == "t" else v.w + 0.2 * z if what == "b" else v + 2 * z
                if x + w > x1:
                    lines.append([])
                    x = x0
                lines[-1].append((what, v, x, w))
                x += w
        gap = None
        for li in lines:
            up = max([v.up for what, v, *_ in li if what == "b"] or [0.8 * z])
            down = max([v.down for what, v, *_ in li if what == "b"] or [0.2 * z])
            y += max(1.1 * z, up + 0.55 * z)
            for what, v, x, w in li:
                if what == "t":
                    self.text(x, y, v)
                    words.append((x, x + z, y))
                elif what == "b":
                    v.draw(x + 0.1 * z, y)
                    runs.append((x, x + w, y))
                elif v:
                    gap = (x + z, y, v)
                    if kind == "choice":
                        self.text(x, y, "（")
                        self.text(x + z + v, y, "）")
                    else:
                        self.line(x, y + 0.2 * z, x + w, y + 0.2 * z)
            self.item(n, "stem", x0 - 1, y - max(up, 0.9 * z) - 2, x1 + 1, y + max(down, 0.22 * z) + 2)
            y += max(0.55 * z, down + 0.2 * z)
        good = "".join(sorted(r.sample("ABCD", r.choice([1, 1, 2, 3]))))
        options = []
        if kind == "choice":
            cols = r.choice([4, 2, 2])
            cw = (x1 - x0 - z) / cols
            made = [self.sets(s.short, cw - 2.4 * z)[1] for _ in range(4)]
            up, down = max(b.up for b in made), max(b.down for b in made)
            for i, b in enumerate(made):
                if i % cols == 0:
                    y += max(1.3 * z, up + 0.5 * z)
                x = x0 + z + (i % cols) * cw
                a = self.text(x, y, "ABCD"[i] + "．", z)
                b.draw(a, y)
                options.append((x, a + b.w, y))
                self.item(n, "ABCD"[i], x - 2, y - max(b.up, 0.8 * z) - 2, a + b.w + 2, y + max(b.down, 0.2 * z) + 2)
                if i % cols == cols - 1:
                    y += down + 0.2 * z
        if r.random() < 0.18 and kind != "choice" and y < self.h - 60 * U:
            self.figure(x1 - 42 * U, y + 2 * U, x1, y + 34 * U)
            y += 34 * U if kind != "open" else 0
        if not self.bare:
            self.worked(n, x0, x1, shown, words, runs, gap, options, good, kind)
        if kind == "open":
            room = min(r.uniform(35, 75) * U, self.h - 18 * U - y)
            if not self.bare and room > 12 * U:
                self.working(x0 + 2 * U, y + 1 * U, x0 + 118 * U, y + room)
            y += room
        return y + r.uniform(0.3, 1.0) * z

    # ---- the pupil

    def curve(self, kind: str, pts) -> None:
        i = self.ink[kind]
        i.pen.stroke(np.float32(pts), bend=0.02 * U)

    def sign(self, kind: str, tree, size: float) -> Box:
        i = self.ink[kind]
        return Pencil(self.r, i, size).set(tree)

    def worked(self, n, x0, x1, shown, words, runs, gap, options, good, kind) -> None:
        r, z, s = self.r, self.size, self.sums
        j = lambda v: r.gauss(0, v)  # noqa: E731
        if gap and kind == "choice" and r.random() < 0.92:
            self.ink["letter"].write(gap[0] + r.uniform(-0.3, 0.8) * z, gap[1] + r.uniform(0, 0.7) * z, good, r.uniform(1.6, 2.9) * z)
        elif gap:
            b = self.sign("between", s.value() if r.random() < 0.7 else s.span(), r.uniform(1.0, 1.5) * z)
            b.draw(gap[0], gap[1] - 0.1 * z - 0.7 * b.down)
        for i, (a, b, y) in enumerate(options):
            if "ABCD"[i] in good and r.random() < 0.8:
                q = r.uniform(2.2, 5) * z
                x = a + r.uniform(0.1, 0.7) * (b - a)
                t = np.linspace(0, 1, 7)
                down = [(x - 0.22 * q + j(0.02) * q, y - 0.14 * q), (x - 0.1 * q, y + 0.05 * q)]
                rise = [(x + 0.95 * q * v, y + 0.1 * q - 0.75 * q * v ** r.uniform(0.75, 1.25)) for v in t]
                self.curve("tick", down + rise)
                if r.random() < 0.4:
                    self.curve("dot", [(x + 0.7 * q, y + 0.2 * z), (x + 0.7 * q + 0.06 * z, y + 0.22 * z)])
            elif r.random() < 0.3:
                q, x = r.uniform(0.9, 1.7) * z, b + r.uniform(0.5, 1.5) * z if r.random() < 0.6 else r.uniform(a, b)
                self.curve("cross", [(x - 0.4 * q, y - 0.9 * q), (x + 0.1 * q, y - 0.3 * q), (x + 0.42 * q, y + 0.05 * q)])
                self.curve("cross", [(x + 0.4 * q, y - 0.85 * q), (x, y - 0.35 * q), (x - 0.42 * q, y + 0.1 * q)])
        loop = lambda cx, cy, a, b: [(cx + a * (1 + 0.05 * v) * math.cos(v - 2), cy + b * (1 - 0.03 * v) * math.sin(v - 2)) for v in np.linspace(0, r.uniform(5.6, 6.9), 14)]  # noqa: E731
        if r.random() < 0.3:
            self.curve("ring", loop(words[0][0] + 0.7 * z, words[0][2] - 0.35 * z, 1.1 * z, r.uniform(0.9, 1.2) * z))
        if r.random() < 0.4:
            i = r.randrange(len(words))
            self.curve("ring", loop(words[i][0] + z, words[i][2] - 0.35 * z, r.uniform(1.1, 2.2) * z, r.uniform(0.8, 1.15) * z))
        if r.random() < 0.4:
            a, _b, y = r.choice(words + runs)
            e = min(x1, a + r.uniform(4, 15) * z)
            self.curve("under", [(a + (e - a) * v, y + (0.25 + j(0.06)) * z) for v in np.linspace(0, 1, 6)])
        for _ in range(r.choice([0, 1, 1, 2])):
            a, _b, y = r.choice(words + runs)
            if r.random() < 0.3 and P._korean:
                self.real.write(a, y - r.uniform(0.7, 1.1) * z, "abc", r.uniform(0.9, 1.4) * z, 6 * z)
                continue
            b = self.sign("between", r.choice(shown) if r.random() < 0.4 else r.choice([s.short, s.trig, s.value])(), r.uniform(0.8, 1.35) * z)
            if a + b.w < x1 + 2 * z:
                b.draw(a, y - r.uniform(0.8, 1.15) * z - 0.5 * b.down)

    def working(self, x0: float, y0: float, x1: float, y1: float) -> None:
        r, y, first = self.r, y0, True
        size = r.uniform(4.0, 5.6) * U
        while True:
            b = self.sign("working", self.sums.step(), size)
            up, down = max(b.up, 0.8 * size), max(b.down, 0.2 * size)
            if y + up + down > y1:
                return
            x = x0 + r.uniform(0, 4) * U
            lead = "解：" if first else r.choice(["∴", "∵", ""])
            first = False
            if lead:
                x = self.ink["working"].write(x, y + up, lead, size) + 0.1 * size
            if x + b.w < x1 + 20 * U:
                b.draw(x, y + up)
            y += up + down + r.uniform(0.1, 0.4) * size

    def figure(self, x0: float, y0: float, x1: float, y1: float) -> None:
        r, z = self.r, self.size
        cx, cy, q = (x0 + x1) / 2, (y0 + y1) / 2, 0.38 * (y1 - y0)
        ring = skia.Path()
        ring.addCircle(cx, cy, q)
        self.put(ring, stroke=0.25 * U)
        self.line(x0, cy, x1, cy, 0.25)
        self.line(cx, y1, cx, y0, 0.25)
        for a, b in (((x1, cy), (x1 - 2 * U, cy - 1 * U)), ((x1, cy), (x1 - 2 * U, cy + 1 * U)), ((cx, y0), (cx - 1 * U, y0 + 2 * U)), ((cx, y0), (cx + 1 * U, y0 + 2 * U))):
            self.line(*a, *b, 0.25)
        a = r.uniform(0.5, 1.1)
        px, py = cx + q * math.cos(a), cy - q * math.sin(a)
        self.line(cx, cy, px, py, 0.25)
        for s, x, y in (("P", px + 1 * U, py), ("O", cx - 4 * U, cy + 4 * U), ("x", x1 - 2 * U, cy + 4 * U), ("y", cx + 1.5 * U, y0 + 3 * U)):
            self.type.run(s, z, "i").draw(x, y)
        if self.bare:
            return
        for t in np.arange(0, 1, 0.22):
            self.curve("figure", [(px, py + (cy - py) * t), (px + 1, py + (cy - py) * (t + 0.13))])
        self.curve("figure", [(cx + 0.35 * q * math.cos(v), cy - 0.35 * q * math.sin(v)) for v in np.linspace(0, a, 6)])
        self.sign("figure", ("i", r.choice("αθ")), 1.1 * z).draw(cx + 0.45 * q, cy - 0.1 * q)


def scan(p: Scan) -> tuple[np.ndarray, np.ndarray, dict]:
    """What a copier and an app make of it: 800 to 1000 pixels to a page, white paper, black ink, gray edges."""
    g, r = p.g, p.r
    page = p.print[:, :, 1].astype(np.float32) / 255
    hand, who = np.zeros((p.h, p.w), np.float32), np.zeros((p.h, p.w), np.uint8)
    for i, ink in enumerate([*p.ink.values(), p.real]):
        d, c = ink.done()
        page = page * (1 - d)
        who[c > hand] = (KINDS.index("between") if i == len(KINDS) else i) + 1
        hand = np.maximum(hand, c)
    wide = r.uniform(800, 1000) * p.pages
    k = wide / p.w
    w, h = round(wide), round(p.h * k)
    a = math.radians(r.gauss(0, 0.25))
    m = np.float32([[k * math.cos(a), -k * math.sin(a), 0], [k * math.sin(a), k * math.cos(a), 0]])
    m[:, 2] = (w / 2, h / 2) - m[:, :2] @ np.float32([p.w / 2, p.h / 2])
    inv = cv2.invertAffineTransform(m)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mx, my = inv[0, 0] * xx + inv[0, 1] * yy + inv[0, 2], inv[1, 0] * xx + inv[1, 1] * yy + inv[1, 2]
    my = my + r.uniform(0, 2.0) * U * np.sin(mx / (210 * U) * math.pi + r.uniform(0, 3))  # it lay in a book, or had been folded
    soft = lambda q, s: cv2.GaussianBlur(q, (0, 0), s / k)  # noqa: E731
    warp = lambda q, b, s: cv2.remap(soft(q, s), mx.astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=b)  # noqa: E731
    img = warp(page, 1.0, r.uniform(0.45, 0.75))
    low, high = r.uniform(0.1, 0.35), r.uniform(0.72, 0.92)
    img = np.clip((img - low) / (high - low), 0, 1)
    img = np.clip(img + 0.5 * (img - cv2.GaussianBlur(img, (0, 0), 1.0)) + cv2.GaussianBlur(g.normal(size=img.shape).astype(np.float32), (0, 0), 0.7) * 0.015, 0, 1)
    u8 = np.repeat((img * 255).astype(np.uint8)[:, :, None], 3, 2)
    truth = np.stack([warp(hand, 0.0, 0.42) * 255, warp(p.cover[:, :, 0].astype(np.float32) / 255, 0.0, 0.42) * 255, cv2.remap(who, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_NEAREST).astype(np.float32) * 20], 2)
    out = []
    for i in p.items:
        x0, y0, x1, y1 = i["box"]
        q = np.float32([(x0, y0), (x1, y0), (x1, y1), (x0, y1)]) @ m[:, :2].T + m[:, 2]
        lift = 2.0 * U * k
        out.append({**i, "box": [float(q[:, 0].min()), float(q[:, 1].min()) - lift, float(q[:, 0].max()), float(q[:, 1].max())]})
    return u8, np.clip(truth, 0, 255).astype(np.uint8), {"corners": [[0, 0], [w, 0], [w, h], [0, h]], "light": "scan", "curl": False, "items": out, "marks": list(KINDS), "pages": p.pages, "bare": p.bare}


def one(seed: int) -> str:
    p = Scan(seed)
    p.draw()
    img, truth, more = scan(p)
    name = f"{seed:04d}-scan-{'bare' if p.bare else 'black'}"
    cv2.imwrite(str(P._out / f"{name}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, p.r.randint(60, 92)])
    cv2.imwrite(str(P._out / f"{name}.truth.png"), truth[:, :, ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 3])
    (P._out / f"{name}.json").write_text(json.dumps({"name": name, "kind": "scan", "pen": "black", "hand": p.hand, "red": False, "print": p.face.name, **more}))
    return name


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("out")
    a.add_argument("first", type=int)
    a.add_argument("count", type=int)
    a.add_argument("--korean", required=True)
    a.add_argument("--set", choices=list(P.SETS), default="tune")
    a.add_argument("--jobs", type=int, default=5)
    o = a.parse_args()
    Path(o.out).mkdir(parents=True, exist_ok=True)
    with mp.get_context("spawn").Pool(o.jobs, P._start, (P.files(), o.korean, o.out, o.set)) as pool:
        for name in pool.imap_unordered(one, range(o.first, o.first + o.count)):
            print(name, flush=True)
