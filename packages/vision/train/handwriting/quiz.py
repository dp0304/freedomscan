"""Papers of a secondary school: close lines of print with formulas in them, two pages side by side, worked on in black.

What makes them hard is that print and pen show the same signs: a printed `sin α` leans like a written one, and the
pupil writes `sin α` right above it. So every formula that is written here stands next to printed ones, often next to
the very same, and the marks of somebody who works through a paper lie across the print: a big tick over an option,
a letter over the brackets, rings around numbers and words, lines under (and through) a sentence.
"""

from __future__ import annotations

import math

import numpy as np

import texts as T
from formula import Formulas, Pencil, Tree

GREEK = "ααββθθφωπλ"
ASK = {
    "hans": "已知函数|则下列结论正确的是|的取值范围是|若|则|的最小值为|的大小关系是|设集合|在区间|上单调递增|是偶函数|的图象可由|向左平移|个单位长度得到|则下列说法中正确的有|下列关系中正确的是|的解集为|且|求|的值|的终边经过点|充分不必要条件|必要不充分条件|如图|半径为|的圆|与直线|相切于点|记|的面积为|对任意|恒成立|有两个不同的实数根|关于|对称|的定义域为|等于|当|时|取得最大值|满足|为锐角|的周期|与|是方程|的两根".split("|"),
    "hant": "已知函數|則下列敘述何者正確|的範圍為|若|則|的最小值為|的大小關係為|設集合|在區間|上遞增|是偶函數|的圖形|向左平移|個單位|下列選項何者正確|的解為|且|求|的值|如圖|半徑為|的圓|與直線|相切於點|的面積為|對任意|恆成立|有兩相異實根|對稱|等於|當|時|有最大值|滿足|為銳角|的週期|與|是方程式|的兩根".split("|"),
}


class School(Formulas):
    """Formulas as they stand in such a paper: functions, sines, logarithms, sets, intervals, short equations."""

    def angle(self) -> Tree:
        r = self.r
        a: Tree = ("i", r.choice(GREEK + "xx"))
        k = r.random()
        pi: Tree = ("frac", r.choice([("u", "π"), ("row", (("u", r.choice("235")), ("u", "π")))]), ("u", r.choice("23468")))
        if k < 0.45:
            return a
        if k < 0.6:
            return ("row", (("u", "2"), a))
        if k < 0.8:
            return ("fence", "()", ("row", r.choice([(a, ("o", r.choice("+−")), pi), (pi, ("o", r.choice("+−")), a), (("i", "ω"), a, ("o", "+"), ("i", "φ"))])))
        return pi if k < 0.9 else ("fence", "()", ("row", (("u", r.choice("23")), ("u", "π"), ("o", "−"), a)))

    def trig(self) -> Tree:
        r = self.r
        name: Tree = ("f", r.choice(["sin", "cos", "sin", "cos", "tan"]))
        if r.random() < 0.12:
            name = ("sup", name, ("u", "2"), None)
        return ("row", (name, self.angle()))

    def value(self) -> Tree:
        r = self.r
        root: Tree = ("root", ("u", str(r.choice([2, 3, 5, 6, 7, 10, 13, 15]))), None)
        k = r.random()
        if k < 0.3:
            v: Tree = ("frac", r.choice([root, ("u", str(r.randint(1, 9))), ("row", (("u", r.choice("23")), root))]), ("u", str(r.choice([2, 3, 4, 5, 8, 10]))))
        elif k < 0.45:
            v = r.choice([root, ("row", (("u", r.choice("23")), root))])
        elif k < 0.6:
            v = ("frac", r.choice([("u", "π"), ("row", (("u", r.choice("235")), ("u", "π")))]), ("u", r.choice("23468")))
        else:
            v = ("u", r.choice([str(r.randint(0, 12)), str(r.randint(0, 3)), f"0.{r.randint(1, 9)}", str(r.randint(10, 99))]))
        return ("row", (("u", "−"), v)) if r.random() < 0.25 else v

    def power(self) -> Tree:
        r = self.r
        return ("sup", r.choice([("i", r.choice("xxabet")), ("u", str(r.choice([2, 3, 2, 10, 2026])))]), r.choice([("u", "2"), ("u", "3"), ("i", "x"), ("row", (("u", "−"), ("i", "x"))), ("u", "0.5"), ("frac", ("u", "1"), ("u", "2")), ("row", (("u", "−"), ("u", "1")))]), None)

    def log(self) -> Tree:
        r = self.r
        arg: Tree = r.choice([("i", "x"), ("u", str(r.randint(2, 9))), ("u", "0.5"), ("i", r.choice("aby")), ("fence", "()", ("row", (self.power(), ("o", r.choice("+−")), ("row", (("u", r.choice("123")), ("i", "x"))))))])
        return ("row", (("sup", ("f", "log"), None, r.choice([("u", "2"), ("u", "3"), ("u", "0.5"), ("i", "a")])), arg)) if r.random() < 0.8 else ("row", (("f", r.choice(["ln", "lg"])), arg))

    def call(self) -> Tree:
        r = self.r
        x = self.r.random()
        inner: Tree = ("i", r.choice("xxxabct")) if x < 0.6 else ("row", (("i", "x"), ("o", r.choice("+−")), ("u", str(r.randint(1, 5))))) if x < 0.85 else self.value()
        return ("row", (("i", r.choice("fffgh")), ("fence", "()", inner)))

    def poly(self) -> Tree:
        r = self.r
        x: Tree = ("i", r.choice("xxxxat"))
        out: list[Tree] = [("sup", x, ("u", "2"), None), ("o", r.choice("+−")), ("row", (("u", str(r.randint(2, 9))), x))]
        if r.random() < 0.7:
            out += [("o", r.choice("+−")), ("u", str(r.randint(1, 12)))]
        return ("row", tuple(out[r.choice([0, 0, 2]) :]))

    def set_of(self) -> Tree:
        r = self.r
        x: Tree = ("i", "x")
        le = lambda: ("o", r.choice("<≤<≤>≥"))  # noqa: E731
        cond = r.choice([("row", (self.value(), le(), x, le(), self.value())), ("row", (("fence", "||", x), le(), ("u", str(r.randint(1, 9))))), ("row", (self.poly(), le(), ("u", "0")))])
        return ("fence", "{}", ("row", (x, ("u", "|"), cond)))

    def span(self) -> Tree:
        r = self.r
        a, b = r.choice([(self.value(), self.value()), (self.value(), self.value()), (self.value(), ("row", (("u", "+"), ("u", "∞")))), (("row", (("u", "−"), ("u", "∞"))), self.value())])
        return ("fence", r.choice(["()", "()", "[]", "[)", "(]"]), ("row", (a, ("u", ", "), b)))

    def part(self) -> Tree:
        r = self.r
        return r.choice([self.trig, self.trig, self.power, self.log, self.call, self.call, self.value, self.poly, lambda: ("i", r.choice("abcxyAB" + GREEK))])()

    def short(self) -> Tree:
        """An option, a note between the lines."""
        r = self.r
        k = r.random()
        if k < 0.3:
            return self.value()
        if k < 0.5:
            a, b, c = r.sample(["a", "b", "c"], 3)
            o = r.choice("<<>")
            f = r.random() < 0.35
            w = (lambda q: ("row", (("i", "f"), ("fence", "()", ("i", q))))) if f else (lambda q: ("i", q))
            return ("row", (w(a), ("o", o), w(b), ("o", o), w(c)))
        if k < 0.65:
            return ("row", (("i", r.choice("yyxab")), ("o", "="), self.part()))
        if k < 0.78:
            return ("row", (r.choice([("i", r.choice("xab" + GREEK)), self.trig()]), ("o", r.choice("<>≤≥=")), self.value()))
        if k < 0.88:
            return self.span()
        return self.set_of() if k < 0.94 else self.call()

    def long(self) -> Tree:
        """What a question is about."""
        r = self.r
        k = r.random()
        if k < 0.3:
            return ("row", (self.call(), ("o", "="), self.part(), ("o", r.choice("+−")), self.part()))
        if k < 0.45:
            return ("row", (self.trig(), ("o", r.choice("+−")), self.trig(), ("o", "="), self.value()))
        if k < 0.55:
            return ("row", (("frac", ("row", (self.trig(), ("u", "·"), self.trig())), self.trig()), ("o", "="), self.value()))
        if k < 0.65:
            return ("row", (("i", r.choice("ABMN")), ("o", "="), self.set_of()))
        if k < 0.75:
            return ("row", (("i", r.choice("xab" + GREEK)), ("o", "∈"), r.choice([self.span(), ("i", "R")])))
        if k < 0.9:
            return ("row", (("i", r.choice("abcxy")), ("o", "="), self.part()))
        return ("row", (self.call(), ("o", r.choice("+−")), self.call(), ("o", r.choice("=<>")), self.value()))

    def step(self) -> Tree:
        """One line of somebody's working."""
        r = self.r
        k = r.random()
        if k < 0.5:
            return ("row", (self.trig(), ("o", "="), self.value()))
        if k < 0.75:
            return ("row", (self.trig(), ("o", "="), self.trig(), ("o", "="), self.value()))
        if k < 0.9:
            return ("row", (("i", r.choice("ABPQ")), self.span()))
        return ("row", (self.poly(), ("o", "="), ("sup", ("fence", "()", ("row", (("i", "x"), ("o", r.choice("+−")), self.value()))), ("u", "2"), None), ("o", r.choice("+−")), self.value()))


def page(m, x0: float, x1: float) -> None:
    """One page of the paper between x0 and x1, all the way down."""
    r, s = m.r, m.s
    sums = School(r)
    y = m.mm(r.uniform(9, 20))
    if x0 < 0.3 * s.w or r.random() < 0.3:
        big = m.st_b.but(size=m.st.size * r.uniform(1.2, 1.6))
        t = r.choice(T.PRINT_PHRASES_HANS if m.lang == "hans" else T.PRINT_PHRASES_HANT)
        t = r.choice(["高一数学 第十七周周末卷", "高二数学月考试卷", "八年级数学单元检测", "函数与导数专题练习"]) if m.lang == "hans" and r.random() < 0.6 else t
        y += big.size
        s.text((x0 + x1 - big.width(t)) / 2, y, t, big)
        y += 1.9 * m.st.size
        x = x0 + r.uniform(0.05, 0.25) * (x1 - x0)
        for name in ("姓名：", "班级：" if m.lang == "hans" else "班級：", "学号：" if m.lang == "hans" else "座號：")[: r.choice([2, 3, 3])]:
            x += s.text(x, y, name, m.st)
            w = m.mm(r.uniform(16, 26))
            s.rule(x, y + 0.15 * m.st.size, x + w, y + 0.15 * m.st.size, m.line_mm, m.st.dark)
            if m.writes(1.4):
                m.write_in(x, x + w, y, m.st.size * r.uniform(1.5, 2.8), T.han(r, r.choice([2, 3])) if name.startswith("姓") else str(r.randint(1, 999)), True)
            x += w + m.mm(3)
        y += 0.8 * m.lead
    n = r.randint(1, 9)
    while y < s.h - m.mm(26):
        if r.random() < 0.12:
            y += m.lead
            s.text(x0, y, r.choice(["一、单选题", "二、多选题", "三、填空题", "四、解答题"]), m.st_b)
            y += 0.2 * m.lead
        y = question(m, sums, n, x0, x1, y)
        n += 1
    foot = m.st.but(size=0.85 * m.st.size)
    t = f"第 {r.randint(1, 8)} 页 共 8 页"
    s.text((x0 + x1 - foot.width(t)) / 2, s.h - m.mm(r.uniform(5, 10)), t, foot)


def question(m, sums: School, n: int, x0: float, x1: float, y: float) -> float:
    r, s, st, press = m.r, m.s, m.st, m.press
    em = st.size
    kind = r.choices(["choice", "blank", "open"], [7, 2, 2])[0]
    figure = r.random() < 0.14
    right = x1 - m.mm(r.uniform(32, 48)) if figure else x1
    shown: list[Tree] = []

    def formula(what, wide: float):
        for _ in range(12):
            t = what()
            b = press.set(t)
            if b.w <= wide:
                return t, b
        t = ("i", "x")
        return t, press.set(t)

    ask = ASK.get(m.lang, ASK["hans"])
    toks: list[tuple] = [("t", f"{n}{r.choice(['.', '．', '. '])}")]
    for _ in range(r.choice([1, 2, 2, 3, 4])):
        toks.append(("t", r.choice(ask)))
        if r.random() < 0.85:
            t, b = formula(sums.long if r.random() < 0.6 else sums.short, 0.6 * (right - x0))
            shown.append(t)
            toks.append(("set", b))
            toks.append(("t", r.choice("，，；。")))
    toks.append(("t", r.choice(ask)))
    letters = "".join(sorted(r.sample("ABCD", r.choice([1, 1, 1, 2, 3]))))
    if kind == "choice":
        toks.append(("gap", m.mm(r.uniform(6, 11)), "paren", letters))
    elif kind == "blank":
        toks.append(("gap", m.mm(r.uniform(12, 26)), "line"))
    high = max([b[1].up + b[1].down for b in toks if b[0] == "set"] or [0])
    lead = max(m.lead, high * r.uniform(0.85, 1.05) + 0.25 * em)
    first = y + max(m.lead, 0.5 * high + 0.8 * em)
    top = first
    y, placed = s.flow(toks, x0, right, first, st, lead)
    y -= lead
    if figure:
        fh = min(m.mm(r.uniform(24, 36)), s.h - m.mm(10) - top)
        if fh > m.mm(15):
            box = (right + m.mm(3), top - em, x1, top - em + fh)
            m.origin = None
            pts = m.geometry(*box) if r.random() < 0.6 else m.axes(*box)
            if m.writes(0.8):
                on_figure(m, pts, box)
        y = max(y, top - em + (fh if kind == "open" else 0.5 * fh))
    options: list[tuple[float, float, float, float]] = []  # x, baseline, width of the letter, width
    if kind == "choice":
        cols = r.choice([4, 4, 2, 2, 1])
        cw = (right - x0 - 1.5 * em) / cols
        words = r.random() < 0.2
        made = [] if words else [formula(sums.short, cw - 2.6 * em) for _ in range(4)]
        shown += [t for t, _ in made]
        up = max([b.up for _, b in made] or [0])
        step = max(m.lead, up + max([b.down for _, b in made] or [0]) + 0.35 * em)
        y += max(m.lead, up + 0.6 * em)
        for i in range(4):
            if i and i % cols == 0:
                y += step
            x = x0 + 1.5 * em + (i % cols) * cw
            wl = s.text(x, y, "ABCD"[i] + r.choice([". ", "．"]), st)
            if words:
                t = r.choice(ask) + (r.choice(ask) if cols < 4 else "")
                while st.width(t) > cw - 2.2 * em and len(t) > 1:
                    t = t[:-1]
                w = s.text(x + wl, y, t, st)
            else:
                w = made[i][1].w
                made[i][1].draw(x + wl, y)
            options.append((x, y, wl, wl + w))
        y += max([b.down for _, b in made] or [0]) * 0.6
    work(m, sums, shown, placed, options, letters, x0, right, em)
    if kind == "open":
        room = min(m.mm(r.uniform(25, 70)), s.h - m.mm(12) - y)
        if room > m.mm(10):
            if m.writes(0.95):
                working(m, sums, x0 + m.mm(1), y + 0.4 * em, x1 if r.random() < 0.5 else x0 + 0.65 * (x1 - x0), y + room * r.uniform(0.6, 1))
            y += room
    elif options and r.random() < 0.2 and m.writes():  # worked out beside or below the options
        room = m.mm(r.uniform(8, 20)) if r.random() < 0.5 else 0
        a = x0 + r.uniform(0.3, 0.7) * (x1 - x0)
        working(m, sums, a, y + 0.3 * em - (0 if room else 2.5 * em), x1, y + max(room, 1.2 * em), 0.75)
        y += room
    return y + r.uniform(0.05, 0.5) * m.lead


def sweep(m, h, x: float, y: float, size: float) -> None:
    """A tick made in passing: a short way down, a long way up to the right, across whatever stands there."""
    r = m.r
    lean = r.uniform(0.45, 1.1)
    q = [(-0.3, -0.16), (-0.2, 0.02), (-0.06, 0.1), (0.25, -0.12), (0.62, -0.3 - 0.4 * lean), (r.uniform(0.8, 1.15), -0.38 - 0.62 * lean)]
    if r.random() < 0.15:
        q = q[1:]
    h.pen.stroke(np.float32([(x + (a + r.gauss(0, 0.03)) * size, y + (b + r.gauss(0, 0.03)) * size) for a, b in q]))


def struck(m, h, x: float, y: float, size: float) -> None:
    """Wrong: a cross in one go, with the loop where the pen turns."""
    r = m.r
    if r.random() < 0.35:
        h.pen.cross(x, y, size)
        return
    q = [(-0.45, -0.5), (0.0, 0.05), (0.32, 0.38), (0.5, 0.1), (0.3, -0.12), (-0.1, 0.15), (-0.45, 0.55)]
    h.pen.stroke(np.float32([(x + (a + r.gauss(0, 0.04)) * size, y + (b + r.gauss(0, 0.04)) * size) for a, b in q]))


def work(m, sums: School, shown: list[Tree], placed: list[dict], options: list, letters: str, x0: float, x1: float, em: float) -> None:
    """The marks of somebody who works through a question."""
    r = m.r
    if not m.writes(1.2):
        return
    h = m.hand
    rest = []  # the pen comes to rest: a dot after a mark
    for p in placed:
        if p["kind"] != "gap":
            continue
        if p["gap"] == "paren" and r.random() < 0.9:
            size = em * r.uniform(1.3, 3.2)
            w = h.writer.measure(letters, size)
            x = (p["x0"] + p["x1"] - w) / 2 + r.gauss(0, 0.25) * size
            h.writer.write(x, p["y"] + r.uniform(0.0, 0.45) * size, letters, size)
            rest.append((x + w + 0.3 * em, p["y"] + 0.2 * em))
        elif p["gap"] == "line":
            b = Pencil(r, h, em * r.uniform(1.0, 1.7)).set(sums.value() if r.random() < 0.6 else sums.short())
            b.draw(p["x0"] + max(0.0, p["x1"] - p["x0"] - b.w) * r.random(), p["y"] - r.uniform(-0.1, 0.3) * em - 0.6 * b.down)
    for i, (x, y, wl, w) in enumerate(options):
        if "ABCD"[i] in letters and r.random() < 0.75:
            size = em * r.uniform(1.8, 5.5)
            sx = x + r.uniform(0.0, 0.8) * w
            sweep(m, h, sx, y + r.uniform(-0.2, 0.5) * em, size)
            rest.append((sx + size, y + 0.3 * em))
        elif r.random() < 0.3:
            over = r.random() < 0.4
            struck(m, h, x + (r.uniform(0.2, 0.95) * w if over else w + r.uniform(0.6, 2) * em), y - r.uniform(0.0, 0.6) * em, em * r.uniform(0.9, 2.0))
    words = [p for p in placed if p["kind"] == "word" and p["x1"] - p["x0"] > 2]
    if r.random() < 0.3:  # the number of the question
        a = words[0]
        h.pen.ring((a["x0"] + a["x1"]) / 2, a["y"] - 0.35 * em, (a["x1"] - a["x0"]) / 2 + r.uniform(0.3, 0.9) * em, em * r.uniform(0.8, 1.3))
    for _ in range(r.choice([0, 0, 1, 1, 2])):  # what to look out for
        a = r.choice(words)
        b = next((q for q in reversed(words) if q["y"] == a["y"] and q["x0"] >= a["x0"] and q["x1"] < a["x0"] + r.uniform(2, 14) * em), a)
        if r.random() < 0.45:
            h.pen.ring((a["x0"] + b["x1"]) / 2 + r.gauss(0, 0.3) * em, a["y"] - r.uniform(0.1, 0.5) * em, (b["x1"] - a["x0"]) / 2 + r.uniform(0.1, 0.6) * em, em * r.uniform(0.75, 1.3))
        else:
            d = r.uniform(-0.05, 0.4) * em
            h.pen.line(a["x0"], a["y"] + d, b["x1"] + r.uniform(0, 1) * em, a["y"] + d + r.gauss(0, 0.12) * em)
    for _ in range(r.choice([0, 1, 1, 2, 3])):  # between the lines, often what is printed there
        b = Pencil(r, h, em * r.uniform(0.75, 1.5)).set(r.choice(shown) if shown and r.random() < 0.45 else r.choice([sums.short, sums.value, sums.trig])())
        if b.w > 0.6 * (x1 - x0):
            continue
        a = r.choice(words)
        x, y = a["x0"] + r.uniform(-1, 2) * em, a["y"] - r.choice([r.uniform(0.75, 1.15), r.uniform(0.75, 1.15), r.uniform(-0.3, 0.8), r.uniform(-1.6, -0.9)]) * em
        b.draw(min(x, x1 - b.w), y - 0.5 * b.down)
        rest.append((x + b.w + 0.4 * em, y))
    if r.random() < 0.12:
        a = r.choice(words)
        h.writer.write(a["x0"], a["y"] - r.uniform(0.6, 1.3) * em, r.choice(["对", "错", "T1", "T2", "奇", "偶", "增", "减", "T.", "?"]), em * r.uniform(1, 1.7))
    if r.random() < 0.08:
        a, b = r.choice(words), r.choice(words)
        h.pen.arrow(a["x0"], a["y"] + em, b["x0"], b["y"] + 0.3 * em)
    for x, y in rest:
        if r.random() < 0.4:
            dot(m, h, x + r.gauss(0, 0.5) * em, y + r.gauss(0, 0.4) * em)


def dot(m, h, x: float, y: float) -> None:
    w = h.pen.width
    h.pen.stroke(np.float32([(x, y), (x + m.r.uniform(0.1, 1.6) * w, y + m.r.gauss(0, 0.4) * w)]), width=w * m.r.uniform(0.9, 1.5), taper=0.0)


def working(m, sums: School, x0: float, y0: float, x1: float, y1: float, small: float = 1.0) -> None:
    """Lines of a solution, fractions and roots in them, two side by side now and then."""
    r, h = m.r, m.hand
    size = small * min(h.size, m.mm(r.uniform(3.6, 5.8)))
    pen = Pencil(r, h, size)
    y = y0
    left = x0 + r.uniform(0, 0.06) * (x1 - x0)
    begin = True
    while True:
        x, line = left, []
        for _ in range(r.choice([1, 1, 2])):
            lead = ("解：" if begin else r.choice(["∴", "∵", "", "", "(1) ", "即", "由题意知 "])) if r.random() < 0.7 else ""
            begin = False
            b = pen.set(sums.step())
            w = h.writer.measure(lead, size)
            if x + w + b.w > x1:
                break
            line.append((x, lead, w, b))
            x += w + b.w + r.uniform(0.8, 3) * size
        if not line:
            b = pen.set(sums.value())
            line = [(left, "", 0.0, b)]
        up, down = max(0.8 * size, *(b.up for *_q, b in line)), max(b.down for *_q, b in line)
        if y + up + down > y1:
            return
        for x, lead, w, b in line:
            if lead:
                h.writer.write(x, y + up, lead, size)
            b.draw(x + w, y + up)
            if r.random() < 0.25:
                dot(m, h, x + w + b.w + 0.3 * size, y + up)
        y += up + down + r.uniform(0.15, 0.6) * size


def on_figure(m, pts: list[tuple[float, float]], box: tuple[float, float, float, float]) -> None:
    """Small things in a small figure: an angle with its letter, a dashed line down to the axis, a name."""
    r, h = m.r, m.drawing or m.hand
    em = m.st.size
    for _ in range(r.randint(1, 4)):
        a = r.choice(pts)
        k = r.random()
        if k < 0.35:
            q, t = em * r.uniform(0.7, 1.6), r.uniform(0, 6.28)
            e = np.linspace(t, t + r.uniform(0.5, 1.4), 7)
            h.pen.stroke(np.float32(np.stack([a[0] + q * np.cos(e), a[1] + q * np.sin(e)], 1)))
            h.writer.write(a[0] + 1.5 * q * math.cos(e[3]) - 0.3 * em, a[1] + 1.5 * q * math.sin(e[3]) + 0.3 * em, r.choice("αβθ12x"), em * r.uniform(0.8, 1.3))
        elif k < 0.7:
            b = (a[0], r.uniform(box[1], box[3])) if r.random() < 0.6 else r.choice(pts)
            if math.hypot(a[0] - b[0], a[1] - b[1]) > em:
                m.aux(h, a, b, r.random() < 0.75, r.random() < 0.3)
        else:
            h.writer.write(r.uniform(box[0], box[2] - em), r.uniform(box[1] + em, box[3]), r.choice(["S", "S1", "S2", "h", "r", "1", "2", "P", "Q", "A", "(0,1)"]), em * r.uniform(0.9, 1.5))
