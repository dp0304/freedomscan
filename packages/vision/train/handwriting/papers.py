"""Chinese school papers as they are photographed at home: for measuring only, never for training.

    python papers.py <out folder> <first seed> <count> [--korean recordings.parquet] [--data fetched sources]

Nothing that draws these pages draws a training page: the print is set in the faces of macOS, the hands are its
handwriting faces and the pen strokes that a person really made (Korean Handwriting Strokes, Jonathan Baudanza /
Jo YW, CC BY-SA 4.0: measured with, not trained on). So is the photograph: in colour, twelve megapixels, lying on a table.

One page has one kind of writing (black, blue, pencil; red marks of a teacher on some). For every page:
  <name>.jpg        the photo, what the app gets
  <name>.truth.png  the same view: red = cover of the writing, green = cover of the print, blue = which pen
  <name>.json       corners of the sheet in the photo, kind, pen, hand, light
"""

from __future__ import annotations

import argparse
import json
import math
import multiprocessing as mp
import random
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv2  # noqa: E402
import numpy as np  # noqa: E402
import skia  # noqa: E402
import uharfbuzz as hb  # noqa: E402

import texts as T  # noqa: E402
from glyphs import Face  # noqa: E402
from pen import Pen, Writer, finish  # noqa: E402
from photo import _light, _waves  # noqa: E402

DPI = 300
U = DPI / 25.4
PENS = ("black", "blue", "pencil", "red")
INK = {"black": (26, 26, 32), "blue": (30, 52, 150), "pencil": (70, 70, 76), "red": (205, 30, 42)}
HANDS = {  # family → (file, style)
    "hannotate": "Hannotate SC", "hanzipen": "HanziPen SC", "lingwai": "LingWai SC", "xingkai": "Xingkai SC", "klee": "Klee",
}
# what the numbers of the vote are chosen on, and what only the last measurement sees
SETS = {"tune": ("hannotate", "korean", "klee", "korean", "hannotate"), "final": ("hanzipen", "korean", "xingkai", "lingwai", "korean")}
PRINT = {"song": "Songti SC", "kai": "Kaiti SC", "hei": "PingFang SC", "fang": "STFangsong", "gb": "Hiragino Sans GB"}


def files() -> dict[str, str]:
    out = {}
    for line in subprocess.run(["fc-list", ":", "file", "family", "index", "weight"], capture_output=True, text=True, check=True).stdout.splitlines():
        path, _, rest = line.partition(": ")
        families = rest.split(":")[0]
        index = rest.split("index=")[1].split(":")[0] if "index=" in rest else "0"
        weight = rest.split("weight=")[1].split(":")[0] if "weight=" in rest else "80"
        for name in {**HANDS, **PRINT}.values():
            if name in [f.strip() for f in families.split(",")]:
                out.setdefault(name, []).append((path, int(index) & 0xFFFF, weight))
    return {k: sorted(v, key=lambda t: abs(float(t[2].strip("[]").split(" ")[0]) - 80))[0] for k, v in out.items()}


class Sub(Face):
    """A face of a collection."""

    def __init__(self, path: str, index: int, name: str) -> None:
        self.name, self.file = name, Path(path)
        face = hb.Face(hb.Blob.from_file_path(path), index)
        self.upem, self.font, self.chars = face.upem, hb.Font(face), frozenset(face.unicodes)
        self._outlines, self._paths = {}, {}


_faces: dict[str, Face] = {}
_korean: list | None = None
_set = "tune"


def face(name: str) -> Face:
    if name not in _faces:
        path, index, _w = _faces_at[name]
        _faces[name] = Sub(path, index, name)
    return _faces[name]


_faces_at: dict[str, tuple] = {}

ASK = """下列词语中加点字的读音完全正确的一项是|下列句子中没有语病的一项是|把下列句子改成反问句|根据课文内容填空|照样子写句子|小明买了3支铅笔和2个本子，一共花了12元，每支铅笔多少元？|一个长方形的长是15厘米，宽是8厘米，它的面积是多少平方厘米？|修一条长360米的路，前4天修了120米，照这样计算，还要多少天才能修完？|阅读短文，回答下面的问题|文中画线句子运用了什么修辞手法？有什么作用？|请用自己的话说说这段话的意思|下列物质中属于纯净物的是|如图所示，电源电压保持不变，闭合开关后，灯泡正常发光|已知函数的图象经过点（1，3），求这个函数的解析式|写出下列化学方程式|选择正确的答案，把序号填在括号里|用竖式计算下面各题|甲、乙两地相距480千米，一辆汽车从甲地开往乙地|在括号里填上合适的数|结合上下文，解释下面词语的意思|我国古代四大发明是什么？请简要说明它们的影响""".split("|")
ANSWERS = """春风又绿江南岸|这句话运用了比喻的修辞手法|把月亮比作小船，生动形象|因为天气太热，所以大家都没去|15×8=120（平方厘米）|答：它的面积是120平方厘米|360÷（120÷4）-4=8（天）|答：还要8天才能修完|(12-2×3)÷3=2（元）|表达了作者对家乡的思念之情|我觉得他是一个勇敢的人|设每支铅笔x元|解：由题意得 3x+6=12|x=2|他认真地写完了作业|造纸术、印刷术、指南针、火药|促进了世界文明的发展|难道我们不应该爱护环境吗|小鸟在树上快乐地唱歌|当x=1时，y=3，所以k=2|∴ AB=CD，∠A=∠C|电流增大，灯泡变亮|高兴地跳了起来|突然下起了大雨|四面八方|兴高采烈|一心一意|专心致志""".split("|")
SHORT = "24|120|15|3.5|x=2|对|错|√|×|A|B|C|D|AC|BD|高兴|美丽|漂亮|因为|虽然|36°|90°|75%|1/2|快乐|认真|仔细|春天|李白|杜甫|苏轼|氧气|北京|长江|8元|40米|相等|平行".split("|")
OPTIONS = "春天的花园里开满了鲜花|他把书放在桌子上|通过这次活动使我明白了道理|我们要养成良好的学习习惯|水的沸点与气压有关|物体的质量不随位置改变|两条直线平行，同位角相等|他的成绩有了明显的提高|小河静静地流过村庄|空气中氧气约占五分之一".split("|")


class Ink:
    """The layer of one pen."""

    def __init__(self, page: "Page", pen: str, hand: str) -> None:
        r = page.r
        self.page, self.kind, self.hand = page, pen, hand
        self.pic = np.zeros((page.h, page.w, 4), np.uint8)
        self.pic[:, :, 3] = 255
        self.surface = skia.Surface(self.pic, colorType=skia.kRGBA_8888_ColorType)
        real = {"black": r.choice(["gel", "gel", "ball"]), "blue": r.choice(["gel", "ball"]), "pencil": "pencil", "red": r.choice(["gel", "ball"])}[pen]
        self.pen = Pen(r, page.g, self.surface.getCanvas(), U, real)
        self.pen.width = {"gel": r.uniform(0.38, 0.58), "ball": r.uniform(0.3, 0.48), "pencil": r.uniform(0.35, 0.6)}[real] * U
        self.pen.dark = {"black": r.uniform(0.85, 1.0), "blue": r.uniform(0.8, 1.0), "red": r.uniform(0.8, 1.0), "pencil": r.uniform(0.45, 0.85)}[pen]
        self.size = r.uniform(5.0, 7.0) * U
        self.writer = None
        if hand != "korean":
            f = face(HANDS[hand])
            lib = SimpleNamespace(hand_cjk=[(hand, f.file)], hand_latin=[(hand, f.file)], lines=[], data=Path("."))
            w = Writer.__new__(Writer)
            opened = Writer._open
            Writer._open = lambda _s, _f: f  # type: ignore[method-assign]
            state = r.getstate()
            for k in range(50):  # (strokes of a dictionary are in the training: outlines only)
                r.setstate(state)
                r.seed(f"{page.seed} {k}")
                if r.random() >= 0.38:
                    r.seed(f"{page.seed} {k}")
                    break
            Writer.__init__(w, r, page.g, lib, self.pen, "hans")
            Writer._open = opened  # type: ignore[method-assign]
            # a person in no great hurry to one who is late
            loose = r.uniform(0.35, 1.5)
            w.loose = self.pen.loose = loose
            w.turn, w.scale, w.drop, w.gap = r.uniform(1, 4) * loose * math.pi / 180, r.uniform(0.03, 0.08) * loose, r.uniform(0.015, 0.045) * loose, r.uniform(0.0, 0.06) * loose
            w.bend, w.slant, w.spacing = r.uniform(0.012, 0.04) * loose, r.gauss(0.05, 0.1), r.uniform(-0.08, 0.08)
            w.bolder = r.uniform(0, 0.12) * U
            self.writer = w
            self.middle = hand in ("hannotate", "hanzipen", "klee") and r.random() < 0.5
        else:
            self.middle = False

    def width(self, s: str, size: float) -> float:
        return self.writer.measure(s, size) if self.writer else 0.8 * size * len(s)

    def write(self, x: float, y: float, s: str, size: float | None = None, room: float | None = None) -> float:
        """From x along the baseline y; returns where it ends."""
        size = size or self.size
        if self.writer:
            if room and self.writer.measure(s, size) > room:
                size *= max(0.6, room / self.writer.measure(s, size))
                while len(s) > 1 and self.writer.measure(s, size) > room:
                    s = s[:-1]
            return self.writer.write(x, y, s, size)[2]
        return self._real(x, y, len(s), size, room)

    def _real(self, x: float, y: float, n: int, size: float, room: float | None) -> float:
        """Strokes that a person made: as many as about n characters have."""
        r = self.page.r
        line = r.choice(_korean)
        strokes = [np.stack([np.float32(k["x"]), np.float32(k["y"])], 1) for k in line["strokes"] if len(k["x"]) > 1]
        mid = np.median(np.concatenate(strokes)[:, 1])
        strokes = [k for k in strokes if abs(np.median(k[:, 1]) - mid) < 3 and np.ptp(k[:, 0]) < 4 and np.ptp(k[:, 1]) < 4]
        every = np.concatenate(strokes)
        lo, hi = np.percentile(every[:, 1], [3, 97])
        k = 0.92 * size / max(0.8, hi - lo)
        x0 = every[:, 0].min()
        end = x
        most = min(room or 1e9, 1.1 * size * n)
        for s in strokes:
            p = (s - np.float32([x0, hi])) * k + np.float32([x, y])
            if p[:, 0].max() - x > most:
                continue
            self.pen.stroke(p, bend=0)
            end = max(end, float(p[:, 0].max()))
        return end

    def done(self) -> tuple[np.ndarray, np.ndarray]:
        return finish(self.page.r, self.page.g, self.pic, self.pen, U, self.middle)


class Page:
    def __init__(self, seed: int) -> None:
        self.seed = seed
        r = self.r = random.Random(seed)
        self.g = np.random.default_rng(seed)
        self.w, self.h = round(210 * U), round(297 * U)
        self.print = np.full((self.h, self.w, 4), 255, np.uint8)
        self.cover = np.zeros((self.h, self.w, 4), np.uint8)
        self.canvas = [skia.Surface(a, colorType=skia.kRGBA_8888_ColorType).getCanvas() for a in (self.print, self.cover)]
        self.kind = ["fill", "choice", "maths", "essay", "grid", "overlap", "workbook", "notes"][seed % 8]
        self.pen = ("black", "pencil", "blue", "black")[(seed // 8) % 4]
        hands = SETS[_set]
        self.hand = hands[(seed // 8 + seed) % len(hands)]
        self.face = face(PRINT[r.choices(["song", "kai", "hei", "fang", "gb"], [5, 2, 1, 1, 1])[0]])
        self.bold = face(PRINT["hei"])
        self.size = r.uniform(3.6, 4.6) * U
        self.main = Ink(self, self.pen, self.hand)
        self.red = Ink(self, "red", r.choice([h for h in SETS[_set] if h != "korean"])) if self.kind in ("fill", "choice", "maths", "overlap", "workbook") and r.random() < 0.6 else None
        self.accent = r.choice([(40, 130, 90), (30, 110, 180), (220, 120, 40), (150, 60, 140)]) if self.kind == "workbook" else (28, 28, 30)

    # ---- the press

    def put(self, path: skia.Path, colour=(28, 28, 30), stroke: float = 0.0) -> None:
        for c, col in zip(self.canvas, (skia.Color(*colour), skia.Color(255, 255, 255))):
            p = skia.Paint(AntiAlias=True, Color=col)
            if stroke:
                p.setStyle(skia.Paint.kStroke_Style)
                p.setStrokeWidth(stroke)
            c.drawPath(path, p)

    def text(self, x: float, y: float, s: str, size: float | None = None, f: Face | None = None, colour=(28, 28, 30)) -> float:
        size, f = size or self.size, f or self.face
        for ch in s:
            g = f if ord(ch) in f.chars else self.bold
            if ch == " ":
                x += 0.5 * size
                continue
            for gid, adv, ox, oy in g.shape(ch):
                p = skia.Path(g.path(gid))
                p.transform(skia.Matrix().setScale(size, size).postTranslate(x + ox * size, y + oy * size))
                self.put(p, colour)
                x += adv * size
        return x

    def line(self, x0: float, y0: float, x1: float, y1: float, mm: float = 0.2, colour=(28, 28, 30)) -> None:
        p = skia.Path()
        p.moveTo(x0, y0)
        p.lineTo(x1, y1)
        self.put(p, colour, mm * U)

    def box(self, x0: float, y0: float, x1: float, y1: float, mm: float = 0.2, colour=(28, 28, 30)) -> None:
        p = skia.Path()
        p.addRect(skia.Rect.MakeLTRB(x0, y0, x1, y1))
        self.put(p, colour, mm * U)

    def shade(self, x0: float, y0: float, x1: float, y1: float, colour) -> None:
        self.canvas[0].drawRect(skia.Rect.MakeLTRB(x0, y0, x1, y1), skia.Paint(Color=skia.Color(*colour)))

    # ---- what stands on them

    def head(self) -> float:
        r = self.r
        t = r.choice(["三年级语文期中测试卷", "五年级数学下册单元练习", "八年级物理第二次月考试题", "九年级数学模拟试卷（一）", "四年级语文阅读理解专项训练", "七年级上册期末质量检测"])
        size = 6 * U
        y = 24 * U
        if self.kind == "workbook":
            self.shade(0, 8 * U, self.w, 17 * U, tuple(255 - (255 - c) // 3 for c in self.accent))
        self.text((self.w - size * len(t)) / 2, y, t, size, self.bold, self.accent)
        y += 10 * U
        x = 26 * U
        for k, a in (("姓名：", r.choice(["王小明", "李思雨", "张子涵", "陈一诺"])), ("班级：", r.choice(["三（2）班", "五（1）班", "八（4）班"])), ("得分：", "")):
            x = self.text(x, y, k)
            self.line(x, y + 1 * U, x + 32 * U, y + 1 * U)
            if a:
                self.main.write(x + 2 * U, y - 0.2 * U, a, room=29 * U)
            elif self.red:
                self.red.write(x + 8 * U, y, str(r.randint(61, 99)), 9 * U)
            x += 36 * U
        return y + 11 * U

    def question(self, n: int, y: float, options: bool = False) -> float:
        r = self.r
        x = 20 * U
        s = f"{n}．" + r.choice(ASK) + ("（　　）" if options else "")
        per = int((self.w - 40 * U) / self.size)
        while s:
            end = self.text(x, y, s[:per])
            s = s[per:]
            if s:
                y += 1.7 * self.size
        if options:
            self.main.write(end - 2.1 * self.size, y, r.choice("ABCD"), self.size * 1.35)
        return y

    def mark(self, x: float, y: float) -> None:
        if not self.red or self.r.random() < 0.25:
            return
        (self.red.pen.tick if self.r.random() < 0.7 else self.red.pen.cross)(x, y, self.r.uniform(7, 12) * U)

    def lines(self, y: float, n: int, gap: float, x0: float = 24 * U, mm: float = 0.2, colour=(28, 28, 30), words: bool = True) -> float:
        for _ in range(n):
            y += gap
            self.line(x0, y, self.w - 20 * U, y, mm, colour)
            if words and self.r.random() < 0.92:
                x = x0 + self.r.uniform(1, 8) * U
                while x < self.w - 60 * U:
                    x = self.main.write(x, y - self.r.uniform(0.06, 0.2) * gap, self.r.choice(ANSWERS), min(self.main.size, 0.8 * gap), self.w - 24 * U - x) + 2 * U
                    if self.r.random() < 0.45:
                        break
        return y

    def fill(self, y: float) -> None:
        r, n = self.r, 1
        while y < self.h - 30 * U:
            x = self.text(20 * U, y, f"{n}．")
            while x < self.w - 60 * U:
                x = self.text(x, y, r.choice(OPTIONS)[: r.randint(3, 8)])
                wide = r.uniform(18, 36) * U
                if r.random() < 0.3:
                    self.text(x, y, "（")
                    self.text(x + wide, y, "）")
                else:
                    self.line(x, y + 0.9 * U, x + wide, y + 0.9 * U)
                if r.random() < 0.9:
                    self.main.write(x + r.uniform(2, 6) * U, y - r.uniform(-0.3, 0.8) * U, r.choice(SHORT + ANSWERS[-4:]), room=wide - 3 * U)
                x += wide + r.uniform(1, 3) * U
            self.text(x, y, "。")
            self.mark(self.w - 16 * U, y - 3 * U)
            y += r.uniform(11, 14) * U
            n += 1

    def choice(self, y: float) -> None:
        r, n = self.r, 1
        while y < self.h - 45 * U:
            y = self.question(n, y, True)
            self.mark(self.w - 15 * U, y)
            hit = r.randrange(4)
            for k in range(4):
                if k % 2 == 0:
                    y += 7.5 * U
                x = (24 if k % 2 == 0 else 108) * U
                self.text(x, y, "ABCD"[k] + "．" + r.choice(OPTIONS)[:14])
                if k == hit and r.random() < 0.8:
                    if r.random() < 0.6:
                        self.main.pen.ring(x + 0.35 * self.size, y - 0.35 * self.size, 0.85 * self.size, 0.8 * self.size)
                    else:
                        self.main.pen.tick(x + 0.3 * self.size, y - 0.4 * self.size, 1.8 * self.size)
                elif r.random() < 0.15:
                    self.main.pen.line(x, y - 0.35 * self.size, x + 9 * self.size, y - 0.3 * self.size)
            if r.random() < 0.35:
                self.main.write(120 * U, y + 7 * U, T.scratch(r), 4.6 * U)
            y += 13 * U
            n += 1

    def maths(self, y: float) -> None:
        r, n = self.r, 1
        while y < self.h - 60 * U:
            y = self.question(n, y)
            for _ in range(r.randint(3, 5)):
                y += r.uniform(8.5, 10) * U
                x = self.main.write(28 * U + r.uniform(0, 10) * U, y, r.choice(ANSWERS[4:19] + [T.step(r, "hans"), T.step(r, "hans")]), room=110 * U)
                if r.random() < 0.3:
                    self.main.write(max(x + 8 * U, 140 * U), y, T.scratch(r), 4.8 * U, 45 * U)
            self.mark(self.w - 25 * U, y - 12 * U)
            y += 13 * U
            n += 1

    def essay(self, y: float) -> None:
        y = self.question(1, y) + 5 * U
        colour = self.r.choice([(28, 28, 30), (60, 140, 90), (190, 80, 70)])
        cell = 8.4 * U
        per = 20
        x0 = (self.w - per * cell) / 2
        while y < self.h - 25 * U:
            for k in range(per):
                self.box(x0 + k * cell, y, x0 + (k + 1) * cell, y + cell, 0.15, colour)
            s = "　　" if self.r.random() < 0.15 else ""
            while len(s) < per:
                s += self.r.choice(ANSWERS[:3] + ANSWERS[9:11] + ANSWERS[14:19]) + self.r.choice("，。")
            if self.main.writer:
                for k, ch in enumerate(s[:per]):
                    if ch != "　":
                        self.main.write(x0 + (k + 0.1) * cell, y + 0.83 * cell, ch, 0.78 * cell)
            else:
                self.main.write(x0 + 0.1 * cell, y + 0.83 * cell, s[:per], 0.75 * cell, per * cell)
            y += cell + 2.4 * U

    def grid(self, y: float) -> None:
        """Characters to copy: 田字格 with print to trace in the first square."""
        colour = self.r.choice([(200, 70, 60), (60, 150, 90), (120, 120, 125)])
        cell = 14 * U
        per = 12
        x0 = (self.w - per * cell) / 2
        kai = face(PRINT["kai"])
        while y < self.h - 30 * U:
            ch = self.r.choice("春江花月夜风雨云山水田土人木火日明林森海河湖")
            for k in range(per):
                x = x0 + k * cell
                self.box(x, y, x + cell, y + cell, 0.25, colour)
                for a, b, c, d in ((x, y + cell / 2, x + cell, y + cell / 2), (x + cell / 2, y, x + cell / 2, y + cell)):
                    for t in np.arange(0, 1, 0.1):
                        self.line(a + (c - a) * t, b + (d - b) * t, a + (c - a) * (t + 0.06), b + (d - b) * (t + 0.06), 0.15, colour)
                if k == 0:
                    self.text(x + 0.1 * cell, y + 0.8 * cell, ch, 0.8 * cell, kai)
                elif k < 10 and (self.main.writer or k % 2):
                    self.main.write(x + 0.12 * cell, y + 0.8 * cell, ch, 0.76 * cell, None if self.main.writer else 0.8 * cell)
            y += cell + 6 * U

    def overlap(self, y: float) -> None:
        """Answers that run into the print, corrections across it."""
        r, n = self.r, 1
        while y < self.h - 40 * U:
            top = y
            y = self.question(n, y)
            for _ in range(2):
                y += 1.65 * self.size
                self.text(20 * U, y, "".join(r.choices(OPTIONS, k=4))[: int((self.w - 42 * U) / self.size)])
                if r.random() < 0.7:
                    self.main.write(r.uniform(30, 110) * U, y - r.uniform(0.25, 0.9) * self.size, r.choice(ANSWERS), room=80 * U)
                if r.random() < 0.5:
                    a = r.uniform(25, 120) * U
                    self.main.pen.line(a, y + 0.15 * self.size, a + r.uniform(20, 60) * U, y + 0.15 * self.size, wave=r.choice([0, 1.2 * U]))
            if r.random() < 0.5:
                self.main.pen.ring(r.uniform(40, 150) * U, top - 0.35 * self.size, r.uniform(7, 16) * U, 0.9 * self.size)
            self.mark(r.uniform(150, 190) * U, y - self.size)
            y += 12 * U
            n += 1

    def workbook(self, y: float) -> None:
        r, n = self.r, 1
        pale = tuple(255 - (255 - c) // 7 for c in self.accent)
        while y < self.h - 75 * U:
            self.shade(18 * U, y - 6 * U, 60 * U, y + 2 * U, tuple(255 - (255 - c) // 2 for c in self.accent))
            self.text(20 * U, y, "例题精讲" if n % 2 else "课后练习", 4.6 * U, self.bold, self.accent)
            y = self.question(n, y + 10 * U)
            rows, cols = r.randint(2, 4), r.randint(3, 5)
            y += 5 * U
            wide = (self.w - 44 * U) / cols
            for i in range(rows):
                for k in range(cols):
                    x = 22 * U + k * wide
                    if i == 0 or k == 0:
                        self.shade(x, y, x + wide, y + 10 * U, pale)
                    self.box(x, y, x + wide, y + 10 * U, 0.25, self.accent)
                    if i == 0 or k == 0:
                        self.text(x + 3 * U, y + 6.6 * U, r.choice(["数量", "单价", "总价", "长度", "时间", "甲", "乙", "面积"]), colour=self.accent if i == 0 else (28, 28, 30))
                    elif r.random() < 0.9:
                        self.main.write(x + 4 * U, y + 7.6 * U, r.choice(SHORT), room=wide - 5 * U)
                y += 10 * U
            y = self.lines(y + 2 * U, r.randint(1, 3), 10 * U, mm=0.2, colour=self.accent)
            self.mark(self.w - 24 * U, y - 6 * U)
            y += 17 * U
            n += 1

    def notes(self, y: float) -> None:
        self.question(1, y)
        self.lines(y + 4 * U, int((self.h - y - 30 * U) / (9 * U)), 9 * U, 15 * U, 0.15, (150, 170, 200))

    def draw(self) -> None:
        getattr(self, self.kind)(self.head())
        self.text(self.w / 2 - 20 * U, self.h - 10 * U, "第 1 页（共 4 页）", 3.4 * U)


def shoot(p: Page) -> tuple[np.ndarray, np.ndarray, dict]:
    """A phone over a table: 3024 × 4032 in colour."""
    g, r = p.g, p.r
    W, H = 3024, 4032
    light = r.choices(["even", "shade", "hard"], [0.45, 0.4, 0.15])[0]
    curl = r.random() < 0.55  # paper that somebody has written on does not lie flat
    page = p.print[:, :, :3].astype(np.float32) / 255
    hand = np.zeros((p.h, p.w), np.float32)
    who = np.zeros((p.h, p.w), np.uint8)
    for ink in (p.main, p.red):
        if ink is None:
            continue
        d, c = ink.done()
        rgb = np.float32(INK[ink.kind]) / 255
        page *= 1 - d[:, :, None] * (1 - rgb)
        who[c > hand] = PENS.index(ink.kind) + 1
        hand = np.maximum(hand, c)
    page *= np.float32(r.choice([(1, 1, 1), (0.99, 0.98, 0.95), (0.97, 0.96, 0.94)]))
    # where the sheet lies in the picture
    z = r.uniform(0.86, 0.96)
    ph = min(H * z, W * z * p.h / p.w)
    pw = ph * p.w / p.h
    cx, cy = W / 2 + r.gauss(0, 20), H / 2 + r.gauss(0, 30)
    a = math.radians(r.gauss(0, 1.5))
    corners = []
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        x, y = sx * pw / 2, sy * ph / 2
        x *= 1 + sy * p_tilt(r)
        corners.append((cx + x * math.cos(a) - y * math.sin(a), cy + x * math.sin(a) + y * math.cos(a)))
    m = cv2.getPerspectiveTransform(np.float32([(0, 0), (p.w, 0), (p.w, p.h), (0, p.h)]), np.float32(corners))
    inv = np.linalg.inv(m)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    den = inv[2, 0] * xx + inv[2, 1] * yy + inv[2, 2]
    mx = ((inv[0, 0] * xx + inv[0, 1] * yy + inv[0, 2]) / den).astype(np.float32)
    my = ((inv[1, 0] * xx + inv[1, 1] * yy + inv[1, 2]) / den).astype(np.float32)
    if curl:  # (the edges stay where they are)
        k = r.uniform(0.8, 4.0) * U
        fade = 0.35 + 0.65 * np.sin(np.clip(my / p.h, 0, 1) * math.pi)
        my = my + (k * fade * np.sin(mx / p.w * math.pi * r.uniform(0.8, 1.6) + r.uniform(0, 3))).astype(np.float32)
    s = p.w / pw
    soft = lambda q: cv2.GaussianBlur(q, (0, 0), max(0.3, 0.42 * s))  # noqa: E731
    warp = lambda q, b: cv2.remap(soft(q), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=b)  # noqa: E731
    desk = np.float32(r.choice([(0.45, 0.3, 0.2), (0.3, 0.3, 0.32), (0.62, 0.5, 0.36), (0.2, 0.24, 0.28)]))
    img = warp(page, tuple(map(float, desk)))
    on = warp(np.ones((p.h, p.w), np.float32), 0.0)
    grain = _waves(g, H, W, 30)[:, :, None] * 0.03 + _waves(g, H // 1, W, 6)[:, :, None] * 0.02
    img = img + (1 - on[:, :, None]) * grain
    hard = {"even": 0.0, "shade": 0.45, "hard": 0.95}[light]
    lit, glare = _light(g, H, W, hard)
    if light == "even":
        lit = 0.9 + 0.1 * lit
        glare = glare * 0
    if light == "shade":
        glare = glare * 0
    tone = np.float32({"even": (1.0, 0.985, 0.96), "shade": (1.0, 0.95, 0.87), "hard": (0.97, 0.98, 1.0)}[light]) * r.uniform(0.78, 0.97)
    img = img * lit[:, :, None] * tone
    img = img + (1 - img) * (glare[:, :, None] * 0.8)
    img = cv2.GaussianBlur(img, (0, 0), r.uniform(0.6, 1.3) + 0.6 * hard * r.random())
    img = img + 0.5 * (img - cv2.GaussianBlur(img, (0, 0), 1.4))
    noise = g.normal(size=(H, W, 3)).astype(np.float32)
    img = img + cv2.GaussianBlur(noise, (0, 0), 0.7) * 1.6 * r.uniform(0.004, 0.012)
    u8 = np.clip(img * 255 + 0.5, 0, 255).astype(np.uint8)
    truth = np.stack([np.clip(warp(hand, 0.0) * 255, 0, 255), np.clip(warp(p.cover[:, :, 0].astype(np.float32) / 255, 0.0) * 255, 0, 255), cv2.remap(who, mx, my, cv2.INTER_NEAREST).astype(np.float32) * 60], 2).astype(np.uint8)
    return u8, truth, {"corners": corners, "light": light, "curl": curl}


def p_tilt(r: random.Random) -> float:
    return r.gauss(0, 0.012)


def _start(at: dict, korean: str | None, out: str, which: str) -> None:
    global _faces_at, _korean, _out, _set
    _faces_at, _out, _set = at, Path(out), which
    cv2.setNumThreads(1)
    if korean:
        import pyarrow.parquet as pq

        t = pq.read_table(korean)
        _korean = t.take(list(range(0 if which == "tune" else 10, t.num_rows, 20))).to_pylist()


def one(seed: int) -> str:
    p = Page(seed)
    p.draw()
    img, truth, more = shoot(p)
    name = f"{seed:04d}-{p.kind}-{p.pen}"
    cv2.imwrite(str(_out / f"{name}.jpg"), img[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 92])
    cv2.imwrite(str(_out / f"{name}.truth.png"), truth[:, :, ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 3])
    (_out / f"{name}.json").write_text(json.dumps({"name": name, "kind": p.kind, "pen": p.pen, "hand": p.hand, "red": p.red is not None, "print": p.face.name, **more}))
    return name


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("out")
    a.add_argument("first", type=int)
    a.add_argument("count", type=int)
    a.add_argument("--korean", required=True)
    a.add_argument("--set", choices=list(SETS), default="tune")
    a.add_argument("--jobs", type=int, default=5)
    o = a.parse_args()
    Path(o.out).mkdir(parents=True, exist_ok=True)
    with mp.get_context("spawn").Pool(o.jobs, _start, (files(), o.korean, o.out, o.set)) as pool:
        for name in pool.imap_unordered(one, range(o.first, o.first + o.count)):
            print(name, flush=True)
