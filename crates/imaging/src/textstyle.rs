//! Text in a scan, for an editor that changes words: what a line looks like (kind of typeface, size, weight, slant, colour, baseline, focus,
//! grain), and new text, drawn by the app with a system font, set into the page with the same softness, grain and ink.
//!
//! All of it is measured on a strip cut out along the line, as ink coverage relative to the paper. A stroke in a photo is a bar of some width
//! and darkness, blurred: thin strokes never get as dark as their ink. So the mean profile across many strokes is fitted with such a bar,
//! which gives width, softness and true darkness together.
use std::f64::consts::{PI, SQRT_2};

use crate::components::{Bounds, connected_runs};
use crate::image::{Image, Point};
use crate::num::{blue, byte, clamp, green, hypot, median, pack, red, round};
use crate::paper::estimate_paper;
use crate::sheet::{Backdrop, Sheet, Whole};
use crate::sort;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Typeface {
    Sans,
    Serif,
    Mono,
    Handwriting,
}

/// Lengths in pixels of the page.
#[derive(Clone, Debug)]
pub struct TextStyle {
    pub family: Typeface,
    /// Chinese / Japanese / Korean glyphs, or letters and digits only.
    pub cjk: bool,
    /// Font size for the usual system faces.
    pub size: f64,
    /// Height of capitals and digits.
    pub cap_height: f64,
    /// CSS font weight, 100 … 900.
    pub weight: f64,
    /// Width of the main strokes.
    pub stroke: f64,
    /// Lean of the letters in degrees, positive to the right.
    pub slant: f64,
    pub italic: bool,
    /// Left end of the baseline, and its direction in degrees (clockwise).
    pub baseline: Point,
    pub angle: f64,
    /// From the first to the last ink along the baseline.
    pub width: f64,
    pub tones: Tones,
    /// Softness of the edges (σ).
    pub blur: f64,
}

/// Colours and grain.
#[derive(Clone, Debug)]
pub struct Tones {
    /// Colour of the ink where it is solid, and of the paper around it, as they are in the picture.
    pub colour: [f64; 3],
    pub paper: [f64; 3],
    /// Grain of the paper (RMS in levels).
    pub noise: f64,
    /// The page is black and white only.
    pub bilevel: bool,
}

/// Where the line is.
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub cx: f64,
    pub cy: f64,
    pub w: f64,
    pub h: f64,
    /// Direction of the line in radians, and as cosine and sine.
    pub angle: f64,
    pub along: [f64; 2],
}

/// The text that stands there, as far as it says something about its look.
#[derive(Clone, Copy, Debug)]
pub struct Words {
    /// There are letters: with ideographs, or without.
    pub cjk: Option<bool>,
    /// More than one capital or digit.
    pub digits: bool,
    /// Small letters only, none of them as high as a capital; with a t among them.
    pub low: bool,
    pub with_t: bool,
}

/// What the text in a frame looks like; None when there is no text there. `level_box`: the frame is an upright box around the line, which may
/// be tilted in it. `words`: None when nobody has read them.
pub fn text_style(page: Whole, f: &Frame, level_box: bool, words: Option<Words>) -> Option<TextStyle> {
    let Some((frame, negative)) = light_text(page.img, f) else { return style_of(page, f, level_box, words) };
    // light letters on a dark ground: the same on the negative
    let model = estimate_paper(&negative);
    let page = Whole { img: &negative, model: &model, backdrop: &Backdrop::of(&model) };
    let (x, y) = (frame.x0 as f64, frame.y0 as f64);
    let mut s = style_of(page, &Frame { cx: f.cx - x, cy: f.cy - y, ..*f }, level_box, words)?;
    s.baseline = Point { x: s.baseline.x + x, y: s.baseline.y + y };
    for c in [&mut s.tones.colour, &mut s.tones.paper] {
        *c = c.map(|v| 255.0 - v);
    }
    Some(s)
}

impl Frame {
    /// Pixel bounds with `pad` pixels around it, within the picture.
    fn bounds(&self, pad: f64, img: &Image) -> Bounds {
        let [c, s] = self.along.map(f64::abs);
        let rx = (self.w * c + self.h * s) / 2.0 + pad;
        let ry = (self.w * s + self.h * c) / 2.0 + pad;
        let (w, h) = (img.width as f64, img.height as f64);
        Bounds {
            x0: clamp((self.cx - rx).floor(), 0.0, w - 1.0) as usize,
            y0: clamp((self.cy - ry).floor(), 0.0, h - 1.0) as usize,
            x1: clamp((self.cx + rx).ceil(), 1.0, w) as usize,
            y1: clamp((self.cy + ry).ceil(), 1.0, h) as usize,
        }
    }
}

/// The surroundings of light text on a dark ground as a negative, and where they are; None for dark text.
fn light_text(img: &Image, f: &Frame) -> Option<(Bounds, Image)> {
    let part = |b: Bounds| (b.y0..b.y1).flat_map(move |y| &img.px[y * img.width + b.x0..y * img.width + b.x1]);
    let inner = f.bounds(0.0, img);
    let mut hist = [0usize; 256];
    for &p in part(inner) {
        hist[green(p) as usize] += 1;
    }
    let total = (inner.width() * inner.height()) as f64;
    let (mut mid, mut acc) = (0, 0);
    while mid < 255 && ((acc + hist[mid]) as f64) < total / 2.0 {
        acc += hist[mid];
        mid += 1;
    }
    let above = hist.iter().skip(mid + 51).sum::<usize>();
    let below = hist.iter().take(mid.saturating_sub(50)).sum::<usize>();
    if mid > 170 || (above as f64) < 0.04 * total || above < 3 * below {
        return None;
    }
    let frame = f.bounds(1.5 * f.h + 8.0, img);
    let px = part(frame).map(|&p| 0xff00_0000 | (!p & 0x00ff_ffff)).collect();
    Some((frame, Image::new(frame.width(), frame.height(), px)))
}

/// A strip cut out along the text: ink coverage, 0 = paper, 1 = the darkness ink reaches.
struct Strip {
    w: usize,
    h: usize,
    ink: Vec<f32>,
    /// Rows that belong to the line; above and below may be its neighbours.
    y0: usize,
    y1: usize,
    frame: Frame,
}

/// Cubic (Catmull-Rom) weights: unlike linear interpolation they don't soften the strokes.
fn cubic(f: f64) -> [f64; 4] {
    let f2 = f * f;
    let f3 = f2 * f;
    [-0.5 * f3 + f2 - 0.5 * f, 1.5 * f3 - 2.5 * f2 + 1.0, -1.5 * f3 + 2.0 * f2 + 0.5 * f, 0.5 * f3 - 0.5 * f2].map(|v| f64::from(v as f32))
}

impl Strip {
    /// `scale`: pixels of the strip for one of the page; `level`: darkness that ink reaches.
    fn cut(s: &Sheet, frame: Frame, scale: f64, level: f64) -> Self {
        let pad = 0.4 * frame.h;
        let [c, n] = frame.along.map(|v| v / scale);
        let w = round((frame.w + 2.0 * pad) * scale).max(8.0) as usize;
        let h = round((frame.h + 2.0 * pad) * scale).max(8.0) as usize;
        let mut ink = vec![0f32; w * h];
        let base = s.base as f64;
        let k = 1.0 / (level - base).max(1.0);
        for (i, ink) in ink.iter_mut().enumerate() {
            let u = (i % w) as f64 - (w as f64 - 1.0) / 2.0;
            let v = (i / w) as f64 - (h as f64 - 1.0) / 2.0;
            let x = frame.cx + u * c - v * n - s.frame.x0 as f64 - 0.5;
            let y = frame.cy + u * n + v * c - s.frame.y0 as f64 - 0.5;
            let (x0, y0) = (x.floor(), y.floor());
            if x0 < 1.0 || y0 < 1.0 || x0 + 2.0 >= s.w as f64 || y0 + 2.0 >= s.h as f64 {
                continue;
            }
            let (wx, wy) = (cubic(x - x0), cubic(y - y0));
            let start = (y0 as usize - 1) * s.w + x0 as usize - 1;
            let mut sum = 0.0;
            for (b, wy) in wy.iter().enumerate() {
                let d: [f64; 4] = std::array::from_fn(|a| s.dark[start + b * s.w + a] as f64);
                sum += wy * (wx[0] * d[0] + wx[1] * d[1] + wx[2] * d[2] + wx[3] * d[3]);
            }
            *ink = clamp((sum - base) * k, 0.0, 2.0) as f32;
        }
        let margin = round(0.6 * pad * scale) as usize;
        let mut strip = Self { w, h, ink, y0: margin, y1: h - margin, frame };
        strip.drop_lines();
        strip
    }

    fn at(&self, i: usize) -> f64 {
        self.ink[i] as f64
    }

    /// Underlines and table lines across the whole strip are not text.
    fn drop_lines(&mut self) {
        let (w, h) = (self.w, self.h);
        if w < 3 * h {
            return;
        }
        let mut y = 0;
        while y < h {
            let n = self.ink[y * w..(y + 1) * w].iter().filter(|&&v| v as f64 > 0.3).count();
            if n as f64 >= 0.8 * w as f64 {
                self.ink[y.saturating_sub(1) * w..(y + 2).min(h) * w].fill(0.0);
                y += 1;
            }
            y += 1;
        }
    }

    /// Where there is ink, and how much.
    fn spots(&self) -> Vec<(usize, usize, f64)> {
        let rows = (self.y0 * self.w..self.y1 * self.w).filter(|&i| self.at(i) >= 0.2);
        rows.map(|i| (i % self.w, i / self.w, self.at(i))).collect()
    }

    /// Sharpness of the profile along the rows (or columns) when the ink is sheared by `k`.
    fn sharpness(&self, spots: &[(usize, usize, f64)], k: f64, rows: bool) -> f64 {
        let (y0, y1, w) = (self.y0 as f64, self.y1 as f64, self.w as f64);
        let mid = if rows { w / 2.0 } else { (y0 + y1) / 2.0 };
        let room = (k.abs() * if rows { w / 2.0 } else { (y1 - y0) / 2.0 }).ceil() + 2.0;
        let mut profile = vec![0f64; if rows { self.y1 - self.y0 } else { self.w } + 2 * room as usize];
        for &(x, y, v) in spots {
            let (x, y) = (x as f64, y as f64);
            let q = if rows { y - y0 - (x - mid) * k } else { x + (y - mid) * k } + room;
            let a = q.floor();
            profile[a as usize] += v * (1.0 - q + a);
            profile[a as usize + 1] += v * (q - a);
        }
        profile.windows(2).fold(0.0, |e, p| e + (p[1] - p[0]) * (p[1] - p[0]))
    }

    /// Slope of the lines of letters (`rows`), or lean of the letters.
    fn shear(&self, rows: bool, from: f64, to: f64, step: f64, prior: f64) -> f64 {
        let spots = self.spots();
        best_shear(|k| self.sharpness(&spots, k, rows), from, to, step, prior)
    }
}

/// Darkness that the ink within a frame reaches: the upper part of its histogram.
fn ink_level(s: &Sheet, f: &Frame) -> f64 {
    let mut hist = [0usize; 256];
    for (i, &d) in s.dark.iter().enumerate() {
        let (u, v) = f.place((i % s.w + s.frame.x0) as f64 + 0.5, (i / s.w + s.frame.y0) as f64 + 0.5);
        if u.abs() <= f.w / 2.0 && v.abs() <= f.h / 2.0 {
            hist[d as usize] += 1;
        }
    }
    let top = |share: f64, from: usize| {
        let total: usize = hist[from..].iter().sum();
        let mut acc = 0;
        let reached = |v: &usize| {
            acc += hist[*v];
            acc as f64 >= share * total as f64
        };
        (from + 1..256).rev().find(reached).unwrap_or(from)
    };
    top(0.2, (s.ink() as usize).max(round(0.45 * top(0.005, 0) as f64) as usize)) as f64
}

impl Frame {
    /// A place on the page along the line and across it, from its middle.
    fn place(&self, x: f64, y: f64) -> (f64, f64) {
        let ([c, n], dx, dy) = (self.along, x - self.cx, y - self.cy);
        (dx * c + dy * n, dy * c - dx * n)
    }
}

/// The shear with the highest score; 0 unless another one is clearly better.
fn best_shear(score: impl Fn(f64) -> f64, from: f64, to: f64, step: f64, prior: f64) -> f64 {
    let first = round(from / step) as i64;
    let e: Vec<f64> = (first..=round(to / step) as i64).map(|k| score(k as f64 * step) * if k != 0 { 1.0 } else { prior }).collect();
    let mut best = 0;
    for i in 1..e.len() {
        if e[i] > e[best] {
            best = i;
        }
    }
    let at = best as i64 + first;
    if at == 0 {
        return 0.0;
    }
    // (between the steps: a parabola through the neighbours)
    let (a, b, c) = (e[best.saturating_sub(1)], e[best], e[(best + 1).min(e.len() - 1)]);
    let d = a - 2.0 * b + c;
    (at as f64 + if d < 0.0 { clamp((0.5 * (a - c)) / d, -0.5, 0.5) } else { 0.0 }) * step
}

/// A letter: its box, right and bottom exclusive.
#[derive(Clone, Copy, Debug)]
struct Glyph {
    x0: usize,
    x1: usize,
    top: usize,
    bottom: usize,
}

impl Glyph {
    fn width(&self) -> f64 {
        (self.x1 - self.x0) as f64
    }
    fn height(&self) -> f64 {
        (self.bottom - self.top) as f64
    }
    fn middle(&self) -> f64 {
        (self.x0 + self.x1) as f64 / 2.0
    }
    /// An ideograph as a whole: about as wide as high.
    fn is_square(&self, tall: f64) -> bool {
        self.height() > 0.8 * tall && self.width() > 0.7 * tall && self.width() < 1.3 * tall
    }
}

/// Slope of a line of ideographs, at most `most`. (Rows of ink over the whole line, as for Latin, match by chance here: there are level strokes
/// at all heights.) In long lines the upper and lower ends of the glyphs tell, in short ones their level strokes; and most text on a
/// flattened page is level.
fn tilt_of_glyphs(strip: &Strip, glyphs: &[Glyph], tall: f64, most: f64) -> f64 {
    let squares: Vec<&Glyph> = glyphs.iter().filter(|g| g.is_square(tall)).collect();
    let mut slope = 0.0;
    let mut certain = 1.0 / (0.02 * 0.02);
    let mut add = |k: f64, sigma: f64| {
        slope += k / (sigma * sigma);
        certain += 1.0 / (sigma * sigma);
    };
    if squares.len() > 1 {
        let xs: Vec<f64> = squares.iter().map(|g| g.middle()).collect();
        let mx = xs.iter().fold(0.0, |a, x| a + x) / xs.len() as f64;
        let vx = xs.iter().fold(0.0, |a, x| a + (x - mx) * (x - mx));
        for end in [|g: &Glyph| g.top as f64, |g: &Glyph| g.bottom as f64] {
            let k = xs.iter().zip(&squares).fold(0.0, |a, (x, g)| a + (x - mx) * end(g)) / vx;
            if k.abs() < 0.12 {
                add(k, (0.04 * tall) / vx.sqrt());
            }
        }
    }
    // (without one whole glyph `tall` may be that of a table line; and strokes that rise more than the line can are the typeface's: Kai, and
    // handwriting)
    if let Some(k) = if squares.is_empty() { None } else { tilt_of_strokes(strip, tall) }.filter(|k| k.abs() < most) {
        add(k, 0.007);
    }
    let k = slope / certain;
    if k.abs() < 1.2 / certain.sqrt() { 0.0 } else { k }
}

/// Slope of the level strokes: each is followed along its lower edge (which is straight in all faces; in Song type the upper one ends in a
/// triangle), across the upright strokes that cut it, and fitted with a straight line. What is longer than a glyph has run on into the
/// next one, whose strokes stand a little higher or lower. None where no three agree, or most don't, as in handwriting.
fn tilt_of_strokes(strip: &Strip, tall: f64) -> Option<f64> {
    struct Trace {
        /// Where it is by now, and all of it.
        x: usize,
        y: f64,
        edge: Vec<(f64, f64)>,
    }
    let w = strip.w;
    let thick = (0.24 * tall).max(3.0);
    let bridge = (0.2 * tall).max(3.0);
    let mut found: Vec<(f64, f64)> = Vec::new();
    let mut finish = |t: &Trace| {
        let cut = round(0.1 * t.edge.len() as f64) as usize;
        let n = t.edge.len() as f64 - 2.0 * cut as f64;
        if n < 0.32 * tall || n < 6.0 || n > tall {
            return;
        }
        let (x0, y0) = t.edge[0];
        let [mut sx, mut sy, mut sxx, mut sxy, mut syy] = [0.0; 5];
        for (x, y) in &t.edge[cut..t.edge.len() - cut] {
            let (x, y) = (x - x0, y - y0);
            sx += x;
            sy += y;
            sxx += x * x;
            sxy += x * y;
            syy += y * y;
        }
        let vx = sxx - (sx * sx) / n;
        let slope = (sxy - (sx * sy) / n) / vx;
        let off = ((syy - (sy * sy) / n - slope * slope * vx).max(0.0) / n).sqrt();
        if slope.abs() < 0.12 && off < 0.3 + 0.006 * n {
            found.push((slope, vx));
        }
    };
    let mut open: Vec<Trace> = Vec::new();
    for x in 0..w {
        let at = |y: usize| strip.at(y * w + x);
        let mut y = strip.y0;
        while y < strip.y1 {
            if at(y) < 0.2 {
                y += 1;
                continue;
            }
            let from = y;
            let mut peak = 0f64;
            while y < strip.y1 && at(y) >= 0.2 {
                peak = peak.max(at(y));
                y += 1;
            }
            let end = y;
            y += 1;
            if (end - from) as f64 > thick || peak < 0.3 {
                continue;
            }
            let v = at(end - 1);
            let edge = end as f64 - 1.0 + (v - 0.2) / (v - at(end)).max(0.01);
            let goes_on = |t: &Trace| t.x < x && (t.y - edge).abs() < if t.x + 1 == x { 0.8 } else { 1.3 };
            let k = open.iter().position(goes_on).unwrap_or(open.len());
            if k == open.len() {
                open.push(Trace { x, y: edge, edge: Vec::new() });
            }
            let t = &mut open[k];
            (t.x, t.y) = (x, edge);
            t.edge.push((x as f64, edge));
        }
        open.retain(|t| {
            let stays = (x - t.x) as f64 <= bridge;
            if !stays {
                finish(t);
            }
            stays
        });
    }
    open.iter().for_each(&mut finish);
    if found.len() < 3 {
        return None;
    }
    sort::by(&mut found, |f| f.0);
    let weight = |list: &[(f64, f64)]| list.iter().fold(0.0, |a, c| a + c.1);
    let total = weight(&found);
    let mut acc = 0.0;
    let half = |c: &&(f64, f64)| {
        acc += c.1;
        acc >= total / 2.0
    };
    let mid = found.iter().find(half).map_or(0.0, |c| c.0);
    let near: Vec<(f64, f64)> = found.iter().copied().filter(|c| (c.0 - mid).abs() < 0.013).collect();
    let m = weight(&near);
    (near.len() > 2 && m > 0.5 * total).then(|| near.iter().fold(0.0, |a, c| a + c.1 * c.0) / m)
}

/// Connected ink, parts above each other put together (i, é, 二).
fn glyphs_of(strip: &Strip) -> Vec<Glyph> {
    let (w, h, y0, y1) = (strip.w, strip.h, strip.y0, strip.y1);
    let mask: Vec<u8> = strip.ink.iter().map(|&v| u8::from(v >= 0.5)).collect();
    let runs = connected_runs(&mask, w, h, true);
    let (area, boxes) = runs.measured(w, h);
    let speck = (0.06 * (y1 - y0) as f64) * (0.06 * (y1 - y0) as f64);
    let mut seen = vec![false; runs.count + 1];
    let mut found: Vec<Glyph> = Vec::new();
    for (c, _, _, _) in runs.iter().filter(|r| r.1 >= y0 && r.1 < y1) {
        if std::mem::replace(&mut seen[c], true) {
            continue;
        }
        let b = boxes[c];
        // what reaches in from the lines above and below
        if b.y0 < 1 || b.y1 > h - 1 || b.y1 < y0 + 2 || y1 < b.y0 + 2 {
            continue;
        }
        if (y0.saturating_sub(b.y0) + b.y1.saturating_sub(y1)) as f64 > 0.3 * b.height() as f64 {
            continue;
        }
        if area[c] as f64 > speck {
            found.push(Glyph { x0: b.x0, x1: b.x1, top: b.y0, bottom: b.y1 });
        }
    }
    sort::by(&mut found, |g| g.x0 as f64);
    let mut out: Vec<Glyph> = Vec::new();
    for g in found {
        match out.last_mut() {
            Some(last) if last.x1.min(g.x1) as f64 - last.x0.max(g.x0) as f64 > 0.45 * last.width().min(g.width()) => {
                last.x1 = last.x1.max(g.x1);
                last.top = last.top.min(g.top);
                last.bottom = last.bottom.max(g.bottom);
            }
            _ => out.push(g),
        }
    }
    // thin tops and feet of round letters are faint: up to where they end
    let most = (0.08 * (y1 - y0) as f64).ceil() as usize;
    for g in &mut out {
        let is_inked = |g: &Glyph, y: usize| strip.ink[y * w + g.x0..y * w + g.x1].iter().any(|&v| v as f64 >= 0.35);
        for _ in 0..most {
            if g.top == 0 || !is_inked(g, g.top - 1) {
                break;
            }
            g.top -= 1;
        }
        for _ in 0..most {
            if g.bottom == h || !is_inked(g, g.bottom) {
                break;
            }
            g.bottom += 1;
        }
    }
    out
}

/// The value around which most of the weight lies within ± r. (`values`: value and weight)
fn crowd(values: &[(f64, f64)], r: f64) -> f64 {
    let (mut best, mut at) = (0.0, 0.0);
    for c in values {
        let (mut m, mut s) = (0.0, 0.0);
        for o in values.iter().filter(|o| (o.0 - c.0).abs() <= r) {
            m += o.1;
            s += o.1 * o.0;
        }
        if m > best {
            (best, at) = (m, s / m);
        }
    }
    at
}

/// A cut across a stroke: the pixels from `from` to `to` (steps from its peak at `at`), their sum and centre.
struct Cut {
    at: usize,
    from: isize,
    to: isize,
    sum: f64,
    centre: f64,
}

/// Cuts across the upright (or level) strokes, wherever a stroke goes on for `reach` pixels to both sides of the cut.
fn cuts_across(strip: &Strip, upright: bool, reach: f64, most: f64, lean: f64) -> Vec<Cut> {
    let (w, h) = (strip.w as isize, strip.h as isize);
    let at = |x: isize, y: isize| if x < 0 || y < 0 || x >= w || y >= h { 0.0 } else { strip.at((y * w + x) as usize) };
    let (ax, ay) = if upright { (1, 0) } else { (0, 1) };
    // (upright strokes of slanted letters lean)
    let (rx, ry) = if upright { (round(-reach * lean) as isize, reach as isize) } else { (reach as isize, 0) };
    let mut out = Vec::new();
    for y in strip.y0 as isize..strip.y1 as isize {
        for x in 0..w {
            let peak = at(x, y);
            if peak < 0.35 || at(x - ax, y - ay) > peak || at(x + ax, y + ay) >= peak {
                continue;
            }
            if at(x - rx, y - ry).min(at(x + rx, y + ry)) < 0.6 * peak {
                continue;
            }
            let (mut sum, mut moment, mut ends, mut ok) = (peak, 0.0, [0, 0], true);
            for (d, end) in [-1, 1].into_iter().zip(&mut ends) {
                if !ok {
                    break;
                }
                let mut last = peak;
                for k in 1.. {
                    let t = at(x + d * k * ax, y + d * k * ay);
                    if t > last + 0.08 {
                        ok = last < 0.4; // the next stroke begins before this one has faded
                        break;
                    }
                    last = t;
                    if t < 0.05 {
                        break;
                    }
                    *end = d * k;
                    sum += t;
                    moment += (d * k) as f64 * t;
                    if sum > most {
                        ok = false;
                        break;
                    }
                }
            }
            if ok {
                out.push(Cut { at: (y * w + x) as usize, from: ends[0], to: ends[1], sum, centre: moment / sum });
            }
        }
    }
    out
}

/// Error function (Abramowitz & Stegun 7.1.26).
fn erf(x: f64) -> f64 {
    let t = 1.0 / (1.0 + 0.3275911 * x.abs());
    let y = 1.0 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * libm::exp(-x * x);
    if x < 0.0 { -y } else { y }
}

/// A stroke as a blurred bar: its width, softness (σ) and full darkness.
struct Bar {
    width: f64,
    sigma: f64,
    full: f64,
}

/// The bar (at most `black`) that explains the cuts across upright strokes.
fn bar_of(strip: &Strip, mut cuts: Vec<Cut>, black: f64) -> Option<Bar> {
    if cuts.len() < 6 {
        return None;
    }
    sort::by(&mut cuts, |c| c.sum);
    let n = cuts.len() as f64;
    let by = &cuts[(0.35 * n).floor() as usize..(0.65 * n).ceil() as usize];
    // the mean profile, in quarter pixels from the centre: free of noise, both sides folded together
    const Q: f64 = 4.0;
    let mut bins = [[0f64; 3]; 160]; // sum, sum of squares, how many
    let mut sum = 0.0;
    for c in by {
        sum += c.sum / by.len() as f64;
        for k in c.from - 1..=c.to + 1 {
            let q = round(Q * (k as f64 - c.centre).abs()) as usize;
            let v = strip.at(c.at.wrapping_add_signed(k));
            if q >= bins.len() || ((k < c.from || k > c.to) && v >= 0.05) {
                continue;
            }
            let b = &mut bins[q];
            *b = [b[0] + v, b[1] + v * v, b[2] + 1.0];
        }
    }
    // distance from the centre, mean, mean square, how many
    let spots: Vec<[f64; 4]> = bins
        .iter()
        .enumerate()
        .filter(|(_, b)| b[2] >= 0.08 * by.len() as f64)
        .map(|(q, b)| [q as f64 / Q, b[0] / b[2], b[1] / b[2], b[2]])
        .collect();
    if spots.len() < 5 {
        return None;
    }
    // how far the means may be off: the model never fits exactly, and few cuts or pale ink leave noise
    let doubt = 0.012 * 0.012 + spots.iter().fold(0.0, |a, [_, v, square, m]| a + (square - v * v).max(0.0) / m) / spots.len() as f64;
    // the sum is width × darkness however soft it is: that leaves two unknowns to search
    let all = spots.iter().fold(0.0, |a, s| a + s[3]);
    let mut best = (sum.max(1.0), 0.5, f64::INFINITY);
    let test = |width: f64, sigma: f64, best: &mut (f64, f64, f64)| {
        if sum > black * width {
            return;
        }
        let k = 1.0 / (SQRT_2 * sigma);
        let mut e = 0.0;
        for [x, v, _, m] in &spots {
            let off = (sum / (2.0 * width)) * (erf((x + width / 2.0) * k) - erf((x - width / 2.0) * k)) - v;
            e += m * (off * off);
        }
        // very soft strokes look the same whether thin and black or broad and grey: then, what is usual
        let odd = libm::log(width / (3.5 * sigma)) / 0.5;
        let e = (8.0 * e) / (all * doubt) + odd * odd;
        if e < best.2 {
            *best = (width, sigma, e);
        }
    };
    let mut a = 0.45 * sum;
    while a <= 1.35 * sum {
        let mut b = 0.25;
        while b < 0.75 * sum + 0.5 {
            test(a, b, &mut best);
            b *= 1.2;
        }
        a *= 1.12;
    }
    let mut step = 0.06;
    while step > 0.004 {
        for _ in 0..8 {
            let (width, sigma, e) = best;
            for u in [-1.0, 0.0, 1.0] {
                for v in [-1.0, 0.0, 1.0] {
                    if u != 0.0 || v != 0.0 {
                        test(width * (1.0 + u * step), (sigma * (1.0 + v * step)).max(0.2), &mut best);
                    }
                }
            }
            if best.2 == e {
                break;
            }
        }
        step /= 2.0;
    }
    Some(Bar { width: best.0, sigma: best.1, full: sum / best.0 })
}

/// How far the letters are off a constant pitch, at best: RMS distance over pitch.
fn pitch_of(glyphs: &[Glyph], cap: f64) -> f64 {
    let c: Vec<f64> = glyphs.iter().filter(|g| g.width() < 1.15 * cap).map(Glyph::middle).collect();
    let mut best = 1f64;
    if c.len() < 6 {
        return best;
    }
    let mut p = 0.72 * cap;
    while p <= 1.2 * cap {
        // circular mean of the positions within the pitch
        let (mut a, mut b) = (0.0, 0.0);
        for x in &c {
            let turn = (2.0 * PI * x) / p;
            a += libm::cos(turn);
            b += libm::sin(turn);
        }
        let off = (-2.0 * libm::log((hypot(a, b) / c.len() as f64).max(1e-6))).max(0.0).sqrt() / (2.0 * PI);
        best = best.min(off);
        p += 0.004 * cap;
    }
    best
}

/// Dense glyphs: many strokes above each other.
fn looks_cjk(strip: &Strip, glyphs: &[Glyph], tall: f64) -> bool {
    let (mut columns, mut runs, mut dense) = (0, 0, 0);
    for x in 0..strip.w {
        let is_ink = |y: usize| strip.ink[y * strip.w + x] >= 0.5;
        let n = (strip.y0..strip.y1).filter(|&y| is_ink(y) && !is_ink(y - 1)).count();
        columns += usize::from(n > 0);
        dense += usize::from(n > 3);
        runs += n;
    }
    let (columns, runs, dense) = (columns as f64, runs as f64, dense as f64);
    let (mut square, mut all) = (0.0, 0.0);
    for g in glyphs {
        let b = g.width();
        all += b;
        if g.height() > 0.75 * tall && b > 0.72 * tall && b < 1.3 * tall {
            square += b;
        }
    }
    // (Latin capitals are square, too, and E or S have three strokes: only ideographs have four and more)
    dense > 0.06 * columns || (dense > 0.012 * columns && (runs > 2.05 * columns || square > 0.4 * all))
}

/// What the style is decided from; lengths in strip pixels.
struct Measures {
    strip: Strip,
    glyphs: Vec<Glyph>,
    cjk: bool,
    /// Widths of the upright and of the thin level strokes, and their softness.
    stem: Option<f64>,
    hair: Option<f64>,
    sigma: Option<f64>,
    /// Darkness of solid ink over the darkness that the ink reaches.
    full: f64,
    /// Share of the edges that run along or across the line.
    axis: f64,
    lean: f64,
    base: f64,
    /// In a line of ideographs: where its digits and capitals stand, if there are any.
    digits: Option<f64>,
    /// Height of capitals and digits over the baseline.
    cap: f64,
    /// There are small letters, and letters that hang below the baseline.
    small: bool,
    below: bool,
    /// Full height of the glyphs.
    tall: f64,
    mono: bool,
}

/// The height that this share of the glyphs does not reach.
fn height_of(glyphs: &[Glyph], q: f64) -> f64 {
    let mut heights: Vec<f64> = glyphs.iter().map(|g| (g.bottom - g.top) as f64).collect();
    sort::numbers(&mut heights);
    heights[(q * (heights.len() - 1) as f64) as usize]
}

fn measure(s: &Sheet, f: &Frame, scale: f64, level: f64, level_box: bool, words: Option<Words>) -> Option<Measures> {
    let mut strip = Strip::cut(s, *f, scale, level);
    let mut glyphs = glyphs_of(&strip);
    if glyphs.is_empty() {
        return None;
    }
    let mut tallest = height_of(&glyphs, 1.0);
    let cjk = words.and_then(|w| w.cjk).unwrap_or_else(|| looks_cjk(&strip, &glyphs, tallest));
    let most = (if level_box { 0.08 } else { 0.03f64 }).min((1.2 * f.h) / f.w);
    // (Latin letters stand on one baseline: where it is level, the rows are sharpest)
    let mut k = 0.0;
    if cjk {
        k = tilt_of_glyphs(&strip, &glyphs, tallest, most);
    } else if f.w > 2.2 * f.h {
        k = strip.shear(true, -most, most, 0.7 / strip.w as f64, 1.01);
    }
    if k.abs() > most {
        k = 0.0;
    }
    if k.abs() * f.w > 0.02 * f.h {
        // (a level box around a tilted line is higher than the line)
        let lift = if level_box { k.abs() * f.w } else { 0.0 };
        let ([c, n], length) = (f.along, (1.0 + k * k).sqrt());
        let along = [(c - n * k) / length, (n + c * k) / length];
        strip = Strip::cut(s, Frame { angle: f.angle + libm::atan(k), along, h: (0.5 * f.h).max(f.h - lift), ..*f }, scale, level);
        glyphs = glyphs_of(&strip);
        if glyphs.is_empty() {
            return None;
        }
        tallest = height_of(&glyphs, 1.0);
    }
    let (w, y0, y1) = (strip.w, strip.y0, strip.y1);
    let lean = strip.shear(false, libm::tan(-0.2), libm::tan(0.42), 0.0175, 1.08);
    let base = s.base as f64;
    let upright = cuts_across(&strip, true, round(0.1 * tallest).max(2.0), 0.4 * tallest, lean);
    let bar = bar_of(&strip, upright, (250.0 - base) / (level - base).max(1.0));
    let mut lying: Vec<f64> =
        cuts_across(&strip, false, round(0.05 * tallest).max(1.0), 0.4 * tallest, 0.0).iter().map(|c| c.sum).collect();
    sort::numbers(&mut lying);
    let full = bar.as_ref().map_or(1.0, |b| b.full).max(1.0);
    let (mut along, mut all) = (0.0, 0.0);
    for y in y0 + 1..y1 - 1 {
        for i in y * w + 1..y * w + w - 1 {
            let gx = strip.at(i + 1) - strip.at(i - 1);
            let gy = strip.at(i + w) - strip.at(i - w) - gx * lean; // letters set upright
            if gx * gx + gy * gy < 0.0399 {
                continue;
            }
            let m = hypot(gx, gy);
            if m < 0.2 {
                continue;
            }
            all += m;
            if gx.abs().min(gy.abs()) < 0.13 * m {
                along += m;
            }
        }
    }
    // (in a line of both, ideographs are what counts: digits are lower and stand higher)
    let mut whole: Vec<Glyph> = glyphs.iter().copied().filter(|g| !cjk || g.is_square(tallest)).collect();
    if whole.is_empty() {
        whole = glyphs.iter().copied().filter(|g| g.height() > 0.85 * tallest).collect(); // (月 may have come apart)
    }
    let ground = crowd(&whole.iter().map(|g| (g.bottom as f64, g.width())).collect::<Vec<_>>(), 0.05 * tallest);
    let tall = height_of(&whole, if cjk { 0.6 } else { 0.85 });
    let is_digit = |g: &&Glyph| {
        let (high, bottom) = (g.height() / tall, g.bottom as f64);
        high > 0.6 && high < 0.88 && g.width() < 0.7 * tall && bottom < ground + 0.03 * tall && bottom > ground - 0.22 * tall
    };
    let digits: Vec<f64> =
        if cjk && words.is_some_and(|w| w.digits) { glyphs.iter().filter(is_digit).map(|g| g.bottom as f64).collect() } else { Vec::new() };
    let stands = |g: &&Glyph| (g.bottom as f64 - ground).abs() < 0.09 * tallest;
    let standing: Vec<f64> = glyphs.iter().filter(stands).map(|g| ground - g.top as f64).collect();
    let top = standing.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let cap = median(&standing.iter().copied().filter(|&v| v > 0.87 * top).collect::<Vec<_>>());
    let straight = libm::cos(libm::atan(lean));
    Some(Measures {
        cjk,
        stem: bar.as_ref().map(|b| b.width * straight),
        hair: (lying.len() > 5).then(|| lying[((if cjk { 0.3 } else { 0.1 }) * lying.len() as f64) as usize] / full),
        sigma: bar.as_ref().map(|b| b.sigma * straight),
        full,
        axis: along / all.max(1e-6),
        lean,
        base: ground,
        digits: (digits.len() > 1).then(|| median(&digits)),
        cap,
        small: standing.iter().any(|&v| v > 0.5 * top && v < 0.83 * top),
        below: glyphs.iter().any(|g| g.bottom as f64 > ground + 0.12 * tallest && g.height() > 0.6 * tallest),
        tall,
        mono: !cjk && pitch_of(&glyphs, cap) < 0.055,
        strip,
        glyphs,
    })
}

/// Weight from stroke width over letter height, by the faces that phones have.
type Weights = [(f64, f64); 7];
const SANS: Weights = [(0.05, 100.0), (0.092, 300.0), (0.127, 400.0), (0.153, 500.0), (0.175, 600.0), (0.2, 700.0), (0.255, 900.0)];
const SERIF: Weights = [(0.06, 100.0), (0.09, 300.0), (0.125, 400.0), (0.16, 500.0), (0.185, 600.0), (0.21, 700.0), (0.27, 900.0)];
const MONO: Weights = [(0.05, 100.0), (0.07, 300.0), (0.09, 400.0), (0.135, 400.0), (0.145, 600.0), (0.165, 700.0), (0.26, 900.0)];
const CJK_SANS: Weights = [(0.03, 100.0), (0.053, 300.0), (0.07, 400.0), (0.088, 500.0), (0.108, 600.0), (0.128, 700.0), (0.16, 900.0)];
const CJK_SERIF: Weights = [(0.03, 200.0), (0.045, 300.0), (0.066, 400.0), (0.08, 500.0), (0.09, 600.0), (0.1, 700.0), (0.14, 900.0)];

fn weight_of(ratio: f64, table: &Weights) -> f64 {
    if !ratio.is_finite() {
        return 400.0;
    }
    let mut k = 1;
    while k < table.len() - 1 && ratio > table[k].0 {
        k += 1;
    }
    let ((a, u), (b, v)) = (table[k - 1], table[k]);
    clamp(100.0 * round((u + ((ratio - a) / (b - a)) * (v - u)) / 100.0), 100.0, 900.0)
}

/// Capital height over font size in the usual system faces; ink height of an ideograph over size.
const CAP: f64 = 0.714;
const IDEOGRAPH: f64 = 0.905;

fn style_of(page: Whole, f: &Frame, level_box: bool, words: Option<Words>) -> Option<TextStyle> {
    let s = Sheet::of(page, f.bounds(0.6 * f.h + 4.0, page.img), None);
    let level = ink_level(&s, f);
    if level < s.level + 8.0 {
        return None;
    }
    let scale = clamp(60.0 / f.h, 1.0, 3.0); // small text is measured enlarged
    let m = measure(&s, f, scale, level, level_box, words)?;
    let (strip, cjk) = (&m.strip, m.cjk);
    let px = 1.0 / scale;
    // (the glyph boxes reach out to 35 % ink, which is a little outside; and round letters are taller)
    let rim = 0.385 * m.sigma.unwrap_or(1.0);
    let mut cap = 0.985 * (m.cap - 2.0 * rim);
    let tall = 0.985 * (m.tall - 2.0 * rim);
    if cjk {
        cap = (tall * CAP) / IDEOGRAPH;
    } else {
        // small letters only: x-height. (The dot of an i and accents are as high as a capital, a t nearly.)
        let low = words.is_some_and(|w| w.low);
        if low || (words.is_none() && !m.small && m.below) {
            cap /= if low && words.is_some_and(|w| w.with_t) { 0.9 } else { 0.73 };
        }
    }
    let contrast = m.stem.zip(m.hair).map(|(stem, hair)| stem / hair);
    let family = if m.mono {
        Typeface::Mono
    } else if m.axis < if cjk { 0.24 } else { 0.265 } {
        Typeface::Handwriting
    } else if contrast.is_some_and(|c| c > if cjk { 2.0 } else { 1.63 }) {
        Typeface::Serif
    } else {
        Typeface::Sans
    };
    let size = cap / CAP;
    let table = match (cjk, family) {
        (true, Typeface::Serif) => &CJK_SERIF,
        (true, _) => &CJK_SANS,
        (false, Typeface::Serif) => &SERIF,
        (false, Typeface::Mono) => &MONO,
        _ => &SANS,
    };
    let slant = (libm::atan(m.lean) * 180.0) / PI;
    // from strip to page
    let [c, n] = strip.frame.along;
    let x0 = m.glyphs.iter().map(|g| g.x0).min()? as f64;
    let x1 = m.glyphs.iter().map(|g| g.x1).max()? as f64;
    let u = (x0 - strip.w as f64 / 2.0) * px;
    // ideographs reach a little below the baseline of their font; digits stand on it
    let foot = m.digits.unwrap_or(m.base - if cjk { 0.075 * tall } else { 0.0 });
    let v = (foot - rim - strip.h as f64 / 2.0) * px;
    let tones = tones_of(&s, &strip.frame, s.base as f64 + (level - s.base as f64) * m.full);
    let sigma = m.sigma.unwrap_or(0.6) * px;
    Some(TextStyle {
        family,
        cjk,
        size: size * px,
        cap_height: cap * px,
        weight: weight_of(m.stem.map_or(f64::NAN, |stem| stem / if cjk { size } else { cap }), table),
        stroke: m.stem.unwrap_or(0.13 * cap) * px,
        slant,
        italic: slant >= 5.0 && family != Typeface::Handwriting,
        baseline: Point { x: strip.frame.cx + u * c - v * n, y: strip.frame.cy + u * n + v * c },
        angle: (strip.frame.angle * 180.0) / PI,
        width: (x1 - x0) * px,
        // (without the pixel's own width)
        blur: if tones.bilevel { 0.0 } else { (sigma * sigma - 1.0 / 12.0).max(0.0).sqrt() },
        tones,
    })
}

/// How often each level of a channel occurs, for its median.
#[derive(Clone)]
struct Levels([u32; 256]);

impl Levels {
    fn len(&self) -> u32 {
        self.0.iter().sum()
    }

    /// 255 when there is nothing.
    fn median(&self) -> f64 {
        let n = self.len();
        let at = |k: u32| {
            let mut acc = 0;
            let reached = |v: &u32| {
                acc += v;
                acc > k
            };
            self.0.iter().position(reached).unwrap_or(255) as f64
        };
        match n {
            0 => 255.0,
            n if n % 2 == 1 => at(n / 2),
            n => 0.5 * (at(n / 2 - 1) + at(n / 2)),
        }
    }
}

/// `solid`: darkness of solid ink.
fn tones_of(s: &Sheet, f: &Frame, solid: f64) -> Tones {
    let (w, h, base, level) = (s.w, s.h, s.base as f64, s.ink());
    let (px, width) = (&s.img.px, s.img.width);
    let from = s.level.max(base + 0.2 * (solid - base));
    // the paper piece by piece along the line, as the light may change
    let pieces = round(f.w / (1.5 * f.h)).max(1.0) as usize;
    let mut blank = vec![[const { Levels([0; 256]) }; 3]; pieces];
    let mut ink: Vec<(u32, usize, bool)> = Vec::new(); // colour, piece, whether it is the core of a stroke
    let (mut extreme, mut seen, mut calm, mut rough) = (0, 0, 0, 0.0);
    for y in 2..h.saturating_sub(2) {
        for x in 2..w.saturating_sub(2) {
            let (along, across) = f.place((x + s.frame.x0) as f64 + 0.5, (y + s.frame.y0) as f64 + 0.5);
            let u = along / (1.1 * f.w) + 0.5;
            if !(0.0..1.0).contains(&u) || across.abs() > 0.75 * f.h {
                continue;
            }
            let i = y * w + x;
            let at = (y + s.frame.y0) * width + x + s.frame.x0;
            let g = green(px[at]);
            let piece = (u * pieces as f64) as usize;
            seen += 1;
            extreme += usize::from(!(6..=249).contains(&g));
            let is_blank = |i: usize| s.dark[i] < level;
            if s.dark[i] as f64 >= from {
                ink.push((px[at], piece, s.dark[i] as f64 - base > 0.5 * (solid - base)));
            } else if is_blank(i) && is_blank(i - 2) && is_blank(i + 2) && is_blank(i - 2 * w) && is_blank(i + 2 * w) {
                let own = [red(px[at]), g, blue(px[at])];
                blank[piece].iter_mut().zip(own).for_each(|(levels, v)| levels.0[v as usize] += 1);
                // grain: against the mean of the pixels around
                let (up, down) = (at - width, at + width);
                let around = [at - 2, at + 2, at - 2 * width, at + 2 * width, up - 1, up + 1, down - 1, down + 1];
                let off = g as f64 - around.iter().map(|&i| green(px[i])).sum::<u32>() as f64 / 8.0;
                rough += (off * off) / 1.125;
                calm += 1;
            }
        }
    }
    let ground: [f64; 3] = std::array::from_fn(|k| {
        let mut all = Levels([0; 256]);
        for piece in &blank {
            all.0.iter_mut().zip(&piece[k].0).for_each(|(a, v)| *a += v);
        }
        all.median()
    });
    let local: Vec<[f64; 3]> = blank.iter().map(|p| if p[0].len() > 20 { [0, 1, 2].map(|k| p[k].median()) } else { ground }).collect();
    // The hue: how much of the light each channel loses. Over whole strokes, not only their darkest pixels: JPEG spreads colour beyond the
    // stroke. Other inks (a seal across the text) don't count.
    let loss = |p: u32, piece: usize| -> [f64; 3] {
        let own = [red(p), green(p), blue(p)];
        std::array::from_fn(|k| 1.0 - own[k] as f64 / local[piece][k].max(1.0))
    };
    let share = |l: [f64; 3]| l.map(|v| v / l[0].max(l[1]).max(l[2]).max(0.02));
    let cores: Vec<[f64; 3]> = ink.iter().filter(|i| i.2).map(|&(p, piece, _)| share(loss(p, piece))).collect();
    let usual: [f64; 3] =
        std::array::from_fn(|k| if cores.is_empty() { 1.0 } else { median(&cores.iter().map(|l| l[k]).collect::<Vec<_>>()) });
    let mut lost = [0f64; 3];
    for &(p, piece, _) in &ink {
        let l = loss(p, piece);
        if share(l).iter().zip(usual).any(|(v, usual)| (v - usual).abs() > 0.45) {
            continue;
        }
        lost = [lost[0] + l[0], lost[1] + l[1], lost[2] + l[2]];
    }
    let most = lost[0].max(lost[1]).max(lost[2]);
    let tone = if lost[0] + lost[1] + lost[2] > 0.0 { share(lost.map(|v| v / most)) } else { [1.0; 3] };
    Tones {
        colour: std::array::from_fn(|k| round(ground[k] * clamp(1.0 - (tone[k] * (solid - base)) / (255.0 - base), 0.0, 1.0))),
        paper: ground,
        noise: (rough / f64::from(calm.max(1))).sqrt(),
        bilevel: extreme as f64 > 0.985 * seen as f64,
    }
}

/// How new text goes into the page.
#[derive(Clone, Copy)]
pub struct Blend {
    /// Softness of its edges (σ).
    pub blur: f64,
    /// Colour of the paper that it was drawn for.
    pub paper: [f64; 3],
    /// Hard edges: the page is black and white only.
    pub bilevel: bool,
}

/// Sets new text into the page: `layer` is what the app has drawn on a transparent canvas, with its upper left corner at (`left`, `top`). The
/// letters become as soft as the ones around them, take the light of the paper they stand on, and their ink gets the grain of the scan.
pub fn blend_text(img: &Image, layer: &Image, left: i32, top: i32, o: &Blend) -> Image {
    let mut out = img.clone();
    // the drawn part of the layer that lies on the page, with room for the blur
    let mut drawn = Bounds::none(layer.width, layer.height);
    for (y, row) in layer.px.chunks_exact(layer.width).enumerate() {
        if let (Some(a), Some(b)) = (row.iter().position(|p| p >> 24 != 0), row.iter().rposition(|p| p >> 24 != 0)) {
            drawn.add(y, a, b + 1);
        }
    }
    if drawn.x1 == 0 {
        return out;
    }
    let sigma = if o.bilevel { 0.0 } else { o.blur };
    let r = if sigma > 0.15 { (3.0 * sigma).ceil() as i32 } else { 0 };
    let x0 = (drawn.x0 as i32 - r).max(-left);
    let y0 = (drawn.y0 as i32 - r).max(-top);
    let w = (drawn.x1 as i32 + r).min(img.width as i32 - left) - x0;
    let h = (drawn.y1 as i32 + r).min(img.height as i32 - top) - y0;
    if w <= 0 || h <= 0 {
        return out;
    }
    let (w, h) = (w as usize, h as usize);
    // what the ink takes from the paper, by channel: a share of it, so that shadows go on under the text
    let mut taken: [Vec<f32>; 3] = std::array::from_fn(|_| vec![0f32; w * h]);
    for i in 0..w * h {
        let (u, v) = ((i % w) as i32 + x0, (i / w) as i32 + y0);
        if u < 0 || v < 0 || u >= layer.width as i32 || v >= layer.height as i32 {
            continue;
        }
        let p = layer.px[v as usize * layer.width + u as usize];
        let mut a = f64::from(p >> 24) / 255.0;
        if o.bilevel {
            a = if a >= 0.5 { 1.0 } else { 0.0 };
        }
        if a != 0.0 {
            for ((plane, own), paper) in taken.iter_mut().zip([red(p), green(p), blue(p)]).zip(o.paper) {
                plane[i] = (a * (1.0 - own as f64 / paper.max(1.0))) as f32;
            }
        }
    }
    if r > 0 {
        taken.iter_mut().for_each(|plane| gauss(plane, w, h, sigma));
    }
    for i in (0..w * h).filter(|&i| taken.iter().any(|plane| plane[i] != 0.0)) {
        let (x, y) = (((i % w) as i32 + x0 + left) as usize, ((i / w) as i32 + y0 + top) as usize);
        let at = y * img.width + x;
        // dark ink would hide the grain of the paper: photographed ink has grain of its own
        let (mut sum, mut n) = ([0u32; 3], 0);
        for b in y.saturating_sub(1)..=(y + 1).min(img.height - 1) {
            for &p in &img.px[b * img.width + x.saturating_sub(1)..=b * img.width + (x + 1).min(img.width - 1)] {
                sum = [sum[0] + red(p), sum[1] + green(p), sum[2] + blue(p)];
                n += 1;
            }
        }
        let mix = |k: usize, v: u32| {
            let (t, v) = (taken[k][i] as f64, v as f64);
            if t < 0.0 {
                return byte(v - t * o.paper[k]) as u32; // lighter than the ground
            }
            let grain = if o.bilevel { 0.0 } else { 0.8 * t * (v - sum[k] as f64 / n as f64) };
            byte(v * (1.0 - t) + grain) as u32
        };
        let p = img.px[at];
        out.px[at] = pack(p, mix(0, red(p)), mix(1, green(p)), mix(2, blue(p)));
    }
    out
}

/// Gaussian blur of a plane in place; there is nothing around it.
fn gauss(p: &mut [f32], w: usize, h: usize, sigma: f64) {
    let r = (3.0 * sigma).ceil() as usize;
    let mut g: Vec<f64> = (0..=r).map(|k| libm::exp((-(k as f64) * k as f64) / (2.0 * sigma * sigma))).collect();
    let sum = g.iter().fold(0.0, |a, b| a + b) * 2.0 - 1.0;
    g.iter_mut().for_each(|v| *v /= sum);
    let mut line = vec![0f32; w.max(h) + 2 * r];
    let mut pass = |at: usize, step: usize, n: usize| {
        line.fill(0.0);
        for i in 0..n {
            line[i + r] = p[at + i * step];
        }
        for i in 0..n {
            let around = &line[i..=i + 2 * r];
            let mut v = g[0] * around[r] as f64;
            for k in 1..=r {
                v += g[k] * (around[r - k] as f64 + around[r + k] as f64);
            }
            p[at + i * step] = v as f32;
        }
    };
    (0..h).for_each(|y| pass(y * w, 1, w));
    (0..w).for_each(|x| pass(x, w, h));
}
