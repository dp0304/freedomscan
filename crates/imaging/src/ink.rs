//! Black-and-white rendering: which pixels of a page are ink, and which are coloured ink (stamps, seals, signatures). Like the tone
//! looks it only works where the page has marks (`sparse`): the luma plane is filled with the paper level and computed in the other
//! cells only.
use std::borrow::Cow;

use crate::bars::{BarRows, Bars, is_bar_ink};
use crate::chroma::{Chroma, ramp};
use crate::curves::Curve;
use crate::divide::Divider;
use crate::look::Rgb;
use crate::morph::opening;
use crate::num::{blue, clamp, green, luma, red, round};
use crate::plane::box_down;
use crate::rows::{PAD, Spans, darkest, lightest};
use crate::sparse::{SparsePage, Work, find_work};

/// Cells without anything darker than this cannot hold ink: the threshold lies at ≤ 0.8 × the paper level in text, and a faint stroke
/// needs a depth of 22 levels.
const MAYBE_INK: i32 = 236;

/// Coloured ink: opacity 0 … 255 per pixel, zero outside `spans` (per row of model cells).
pub struct ColourInk {
    alpha: Vec<u8>,
    spans: Spans,
}

/// The luma of a page, prepared for `mask`.
pub struct InkPage<'a> {
    pub page: &'a SparsePage,
    /// Luma of the normalized page where there are marks, the paper level everywhere else.
    pub luma: Vec<u8>,
    paper: u8,
    /// Everything outside these spans is blank.
    pub active: Spans,
    /// The spans in which the luma was computed.
    known: Spans,
    colour: Option<&'a ColourInk>,
    /// Bars that are ink with letters of paper on them (their luma is stretched from one to the other).
    bars: Option<BarRows<'a>>,
}

/// Radius of the window for the local ink and paper level.
fn range_radius(side: usize) -> usize {
    round(side as f64 / 900.0).max(2.0) as usize
}

impl<'a> InkPage<'a> {
    /// Under `colour` ink the luma is lifted towards the brightest channel: to the threshold a stamp is then as light as paper, and only
    /// text printed below it stays dark.
    pub fn new(page: &'a SparsePage, colour: Option<&'a ColourInk>, bars: Option<&'a Bars>) -> Self {
        let img = &page.img;
        let (w, h) = (img.width, img.height);
        let level = round(page.stats().paper);
        let mut bars = bars.map(|b| BarRows::new(b, w, h, level));
        let Work { active, need: known, .. } = find_work(page, MAYBE_INK, range_radius(w.max(h)) + 2);
        let mut lumas = vec![level as u8; w * h];
        let mut px = vec![0u32; w];
        let mut divider = Divider::new(img, &page.gain);
        let mut y0 = 0;
        for (cy, &y1) in page.model.cells.row_end.iter().enumerate() {
            for y in y0..y1 {
                for &(a, b) in known.of(cy) {
                    if y == y0 || y % divider.group == 0 {
                        divider.prepare(y, a, b);
                    }
                    let (px, line) = (&mut px[..b - a], &mut lumas[y * w + a..y * w + b]);
                    divider.row(y, a, px, line);
                    if let Some(bars) = &mut bars {
                        bars.stretch(y, a, line);
                    }
                    if let Some(c) = colour {
                        // (coloured cells are marks, so their pixels are all here)
                        for ((l, &p), &k) in line.iter_mut().zip(px.iter()).zip(&c.alpha[y * w + a..y * w + b]) {
                            let top = red(p).max(green(p)).max(blue(p)) as i32;
                            let own = *l as i32;
                            *l = (own + (((top - own) * k as i32 * 257 + 32768) >> 16)) as u8;
                        }
                    }
                }
            }
            y0 = y1;
        }
        Self { page, luma: lumas, paper: level as u8, active, known, colour, bars }
    }
}

/// Local minimum and maximum luma around pixels: exact for a radius of 2, else in 2 × 2 blocks.
struct LocalRange<'a> {
    /// The results of column x are at x >> shift.
    shift: usize,
    low: Vec<u8>,
    high: Vec<u8>,
    /// Extremes of the blocks, w × h of them.
    min: Cow<'a, [u8]>,
    max: Cow<'a, [u8]>,
    w: usize,
    h: usize,
    r: usize,
    /// A row of blocks with `PAD` more on each side, and the next step of it.
    lines: [Vec<u8>; 4],
}

impl<'a> LocalRange<'a> {
    fn new(p: &'a InkPage, r: usize) -> Self {
        let (width, height) = (p.page.img.width, p.page.img.height);
        let shift = usize::from(r > 2);
        let (w, h) = ((width + shift) >> shift, (height + shift) >> shift);
        let (min, max) = if shift == 0 {
            (Cow::Borrowed(&p.luma[..]), Cow::Borrowed(&p.luma[..]))
        } else {
            let (min, max) = Self::blocks(p, w, h);
            (Cow::Owned(min), Cow::Owned(max))
        };
        let line = || vec![0u8; w + 2 * PAD];
        Self { shift, low: vec![0; w], high: vec![0; w], min, max, w, h, r: (r + shift) >> shift, lines: [line(), line(), line(), line()] }
    }

    /// Extremes of the 2 × 2 blocks.
    fn blocks(p: &InkPage, w: usize, h: usize) -> (Vec<u8>, Vec<u8>) {
        let (width, height) = (p.page.img.width, p.page.img.height);
        let (mut min, mut max) = (vec![p.paper; w * h], vec![p.paper; w * h]);
        let mut y0 = 0;
        for (cy, &y1) in p.page.model.cells.row_end.iter().enumerate() {
            for by in y0 / 2..y1.div_ceil(2) {
                let row = |y: usize| &p.luma[y * width..(y + 1) * width];
                let (top, low) = (row(2 * by), row((2 * by + 1).min(height - 1)));
                for &(a, b) in p.known.of(cy) {
                    for bx in a / 2..b.div_ceil(2) {
                        let (x0, x1) = (2 * bx, (2 * bx + 1).min(width - 1));
                        let v = [top[x0], top[x1], low[x0], low[x1]];
                        min[by * w + bx] = v[0].min(v[1]).min(v[2].min(v[3]));
                        max[by * w + bx] = v[0].max(v[1]).max(v[2].max(v[3]));
                    }
                }
            }
            y0 = y1;
        }
        (min, max)
    }

    /// Whether pixel row y has the same result as row y − 1.
    fn repeats(&self, y: usize) -> bool {
        self.shift == 1 && y % 2 == 1
    }

    /// Computes pixel columns a … b − 1 of pixel row y.
    fn row(&mut self, y: usize, a: usize, b: usize) {
        let (w, h, r) = (self.w, self.h, self.r);
        let (from, to) = (a >> self.shift, ((b - 1) >> self.shift) + 1);
        let (x0, x1) = (from.saturating_sub(r), (to + r).min(w));
        let at = |d: isize| ((y >> self.shift).saturating_add_signed(d)).min(h - 1) * w;
        let [low, high, next_low, next_high] = &mut self.lines;
        {
            let (low, high) = (&mut low[PAD + x0..PAD + x1], &mut high[PAD + x0..PAD + x1]);
            let rows = [-2, -1, 0, 1, 2].map(|d| at(d) + x0..at(d) + x1);
            darkest(rows.clone().map(|q| &self.min[q]), low);
            lightest(rows.map(|q| &self.max[q]), high);
            for d in 3..=r as isize {
                for o in [at(-d), at(d)] {
                    low.iter_mut().zip(&self.min[o + x0..o + x1]).for_each(|(l, &v)| *l = v.min(*l));
                    high.iter_mut().zip(&self.max[o + x0..o + x1]).for_each(|(l, &v)| *l = v.max(*l));
                }
            }
        }
        if x0 == 0 {
            let (l, t) = (low[PAD], high[PAD]);
            low[..PAD].fill(l);
            high[..PAD].fill(t);
        }
        if x1 == w {
            let (l, t) = (low[PAD + w - 1], high[PAD + w - 1]);
            low[PAD + w..].fill(l);
            high[PAD + w..].fill(t);
        }
        // along the row: windows that start at a column and double in width up to 2r + 1
        let lead = PAD + from - r;
        let mut width = 1;
        while width < 2 * r + 1 {
            let step = width.min(2 * r + 1 - width);
            let n = to - from + 2 * r + 1 - width - step;
            for ((o, &a), &b) in next_low[lead..lead + n].iter_mut().zip(&low[lead..]).zip(&low[lead + step..]) {
                *o = a.min(b);
            }
            for ((o, &a), &b) in next_high[lead..lead + n].iter_mut().zip(&high[lead..]).zip(&high[lead + step..]) {
                *o = a.max(b);
            }
            std::mem::swap(low, next_low);
            std::mem::swap(high, next_high);
            width += step;
        }
        // the window around a column is the one that starts r before it
        self.low[from..to].copy_from_slice(&low[lead..lead + to - from]);
        self.high[from..to].copy_from_slice(&high[lead..lead + to - from]);
    }
}

/// How ink is told from paper.
#[derive(Clone, Copy, Default)]
pub struct Threshold {
    /// Sauvola window in pixels (default ≈ longest side / 40, 15 … 151).
    pub window: Option<f64>,
    /// Sauvola k (default 0.25).
    pub k: Option<f64>,
    /// Pixels darker than this are ink even inside large uniform areas — a local threshold alone hollows solid blocks out to their
    /// outline. Within ±16 levels of it the 5 × 5 mean decides (one clean contour where a photo's gradient crosses it). 0 = off.
    pub solid_below: f64,
}

/// Mean of the 5 × 5 neighbourhood (clipped at the borders).
fn mean5(luma: &[u8], w: usize, h: usize, x: usize, y: usize) -> f64 {
    let (x0, x1) = (x.saturating_sub(2), (x + 3).min(w));
    let (y0, y1) = (y.saturating_sub(2), (y + 3).min(h));
    let sum: u32 = (y0..y1).map(|y| luma[y * w + x0..y * w + x1].iter().map(|&v| v as u32).sum::<u32>()).sum();
    sum as f64 / ((x1 - x0) * (y1 - y0)) as f64
}

/// Sauvola's threshold on a grid of blocks.
struct Sauvola {
    grid: Vec<f32>,
    block: usize,
    gw: usize,
    gh: usize,
}

/// m · (1 + k (s / 128 − 1)) over windows of ≈ `window` pixels.
fn sauvola(p: &InkPage, window: f64, k: f64) -> Sauvola {
    let (w, h) = (p.page.img.width, p.page.img.height);
    let paper = p.paper as f64;
    let block = (window / 8.0).max(1.0) as usize;
    let (gw, gh) = (w.div_ceil(block), h.div_ceil(block));
    // integral images of the block sums (value, value², count): blank paper first, then the marks
    let across = gw + 1;
    let mut sums = vec![[0f64; 3]; across * (gh + 1)];
    for by in 0..gh {
        let rows = h.min((by + 1) * block) - by * block;
        for bx in 0..gw {
            let c = (rows * (w.min((bx + 1) * block) - bx * block)) as f64;
            sums[(by + 1) * across + 1 + bx] = [c * paper, c * paper * paper, c];
        }
    }
    let mut barred = vec![0u8; if p.bars.is_some() { w } else { 0 }];
    let mut y0 = 0;
    for (cy, &y1) in p.page.model.cells.row_end.iter().enumerate() {
        for y in y0..y1 {
            if p.active.of(cy).is_empty() {
                break;
            }
            // (a bar is no ink of the text beside it)
            let some = p.bars.as_ref().is_some_and(|b| b.row(y, &mut barred));
            let line = &p.luma[y * w..(y + 1) * w];
            let sums = &mut sums[(y / block + 1) * across + 1..][..gw];
            for &(a, b) in p.active.of(cy) {
                let mut x = a;
                while x < b {
                    let bx = x / block;
                    let e = b.min((bx + 1) * block);
                    let (mut s1, mut s2) = (0u32, 0u32);
                    let mut add = |v: u8| {
                        s1 += v as u32;
                        s2 += v as u32 * v as u32;
                    };
                    if some {
                        (x..e).for_each(|x| add(if barred[x] != 0 { p.paper } else { line[x] }));
                    } else {
                        line[x..e].iter().for_each(|&v| add(v));
                    }
                    let c = (e - x) as f64;
                    sums[bx][0] += s1 as f64 - c * paper;
                    sums[bx][1] += s2 as f64 - c * paper * paper;
                    x = e;
                }
            }
        }
        y0 = y1;
    }
    for by in 1..=gh {
        let mut acc = [0f64; 3];
        for i in by * across + 1..(by + 1) * across {
            for c in 0..3 {
                acc[c] += sums[i][c];
                sums[i][c] = sums[i - across][c] + acc[c];
            }
        }
    }
    let r = round(window / (2 * block) as f64).max(1.0) as usize;
    let mut grid = vec![0f32; gw * gh];
    for by in 0..gh {
        let (y0, y1) = (by.saturating_sub(r) * across, gh.min(by + r + 1) * across);
        for bx in 0..gw {
            let (x0, x1) = (bx.saturating_sub(r), gw.min(bx + r + 1));
            let area = |c: usize| sums[y1 + x1][c] - sums[y0 + x1][c] - sums[y1 + x0][c] + sums[y0 + x0][c];
            let n = area(2);
            let m = area(0) / n;
            let v = area(1) / n - m * m;
            grid[by * gw + bx] = (m * (1.0 + k * (v.max(0.0).sqrt() / 128.0 - 1.0))) as f32;
        }
    }
    Sauvola { grid, block, gw, gh }
}

/// Mask values: ink, and ink that was found as a faint ridge (odd: both are ink).
const INK: u8 = 1;
const RESCUED: u8 = 3;

impl InkPage<'_> {
    /// Stroke-preserving binarization → mask (non-zero = ink).
    ///  1. Sauvola (bilinear threshold surface) decides ink vs paper.
    ///  2. Edge pixels are ink only up to the local midpoint between ink and paper (true stroke width instead of Sauvola's bold edges on
    ///     soft camera captures).
    ///  3. Thin, faint but *sharp* strokes (pencil, hairlines) are rescued along ridges (local minima across the stroke); blurry ridges
    ///     — show-through from the back side — and coloured ink are not.
    ///  4. Isolated specks are dropped.
    ///
    /// In a bar with light letters everything is ink up to halfway to the letters.
    pub fn mask(&self, o: Threshold) -> Vec<u8> {
        let (w, h) = (self.page.img.width, self.page.img.height);
        let luma = &self.luma[..];
        let row_end = &self.page.model.cells.row_end;
        let side = w.max(h);
        let Sauvola { grid, block, gw, gh } =
            sauvola(self, o.window.unwrap_or_else(|| round(side as f64 / 40.0).clamp(15.0, 151.0)), o.k.unwrap_or(0.25));
        let solid = o.solid_below;
        let solid_near = if solid > 0.0 { solid + 16.0 } else { 0.0 };
        let (solid_sure, solid_edge) = (solid - 16.0, solid + 48.0);
        let mut range = LocalRange::new(self, range_radius(side));
        let shift = range.shift;
        let step = if side > 2700 { 2 } else { 1 };
        let below = step * w;
        let columns: Vec<(u32, u32, f32)> = (0..w)
            .map(|x| {
                let u = clamp((x as f64 + 0.5) / block as f64 - 0.5, 0.0, gw as f64 - 1.0);
                let i = u as usize;
                (i as u32, (i + 1).min(gw - 1) as u32, (u - i as f64) as f32)
            })
            .collect();
        let mut line = vec![0f32; gw];
        let mut mask = vec![0u8; w * h];
        let mut barred = vec![0u8; w]; // (stays 0 without bars)
        let mut y0 = 0;
        for (cy, &y1) in row_end.iter().enumerate() {
            for y in y0..y1 {
                if self.active.of(cy).is_empty() {
                    break;
                }
                let v = clamp((y as f64 + 0.5) / block as f64 - 0.5, 0.0, gh as f64 - 1.0);
                let j = v as usize;
                let f = v - j as f64;
                let (above, under) = (&grid[j * gw..(j + 1) * gw], &grid[(j + 1).min(gh - 1) * gw..][..gw]);
                for ((t, &p), &q) in line.iter_mut().zip(above).zip(under) {
                    *t = (p as f64 * (1.0 - f) + q as f64 * f) as f32;
                }
                let inside = y >= step && y + step < h;
                let again = y > y0 && range.repeats(y);
                let some = self.bars.as_ref().is_some_and(|b| b.row(y, &mut barred));
                for &(a, b) in self.active.of(cy) {
                    if !again {
                        range.row(y, a, b);
                    }
                    let first = y * w;
                    let row = &luma[first..first + w];
                    let out = &mut mask[first..first + w];
                    for x in a..b {
                        let own = row[x];
                        let top = range.high[x >> shift];
                        if some && barred[x] != 0 {
                            if is_bar_ink(own, top) {
                                out[x] = INK;
                            }
                            continue;
                        }
                        // Solid dark areas: clearly darker → ink; near the limit the 5 × 5 mean decides, so a smooth gradient crossing it
                        // (photos) gets one clean contour instead of a band of noise specks. (Stroke edges next to bright paper are left to
                        // the local threshold below.)
                        let v = own as f64;
                        if v < solid_near && (v < solid_sure || ((top as f64) < solid_edge && mean5(luma, w, h, x, y) < solid)) {
                            out[x] = INK;
                            continue;
                        }
                        let depth = top as i32 - own as i32;
                        if depth < 12 {
                            continue; // nothing darker than its surroundings here
                        }
                        let (i, j, f) = columns[x];
                        let f = f as f64;
                        let threshold = line[i as usize] as f64 * (1.0 - f) + line[j as usize] as f64 * f;
                        if v <= threshold {
                            let low = range.low[x >> shift] as i32;
                            let c = top as i32 - low;
                            if c < 24 || own as i32 <= ((top as i32 + low) >> 1) + (c >> 3).max(4) {
                                out[x] = INK;
                            }
                            continue;
                        }
                        // ridge rescue: a faint stroke darker than both neighbours across it, with a sharp profile
                        if depth < 22 || !inside || x < step || x + step >= w {
                            continue;
                        }
                        let i = first + x;
                        let pair = |d: usize| luma[i - d].min(luma[i + d]);
                        let best = pair(step).max(pair(below)).max(pair(below + step)).max(pair(below - step)) as i32 - own as i32;
                        if best < 7 || (best as f64) < 0.22 * depth as f64 {
                            continue;
                        }
                        if self.colour.map_or_else(|| self.is_coloured(x, y), |c| c.alpha[i] != 0) {
                            continue;
                        }
                        out[x] = RESCUED;
                    }
                }
            }
            y0 = y1;
        }
        self.without_specks(&mut mask, &mut barred);
        mask
    }

    /// Drops isolated pixels (and rescued pixels with a single neighbour; light ones in a bar, too).
    fn without_specks(&self, mask: &mut [u8], barred: &mut [u8]) {
        let (w, h) = (self.page.img.width, self.page.img.height);
        let mut y0 = 0;
        for (cy, &y1) in self.page.model.cells.row_end.iter().enumerate() {
            for y in y0.max(1)..y1.min(h - 1) {
                if self.active.of(cy).is_empty() {
                    break;
                }
                let some = self.bars.as_ref().is_some_and(|b| b.row(y, barred));
                for &(a, b) in self.active.of(cy) {
                    for x in a.max(1)..b.min(w - 1) {
                        let i = y * w + x;
                        let own = mask[i];
                        if own == 0 && !(some && barred[x] != 0) {
                            continue;
                        }
                        let ink = |i: usize| mask[i - 1] & 1;
                        let row = |i: usize| ink(i) + ink(i + 1) + ink(i + 2);
                        let around = row(i - w) + ink(i) + ink(i + 2) + row(i + w);
                        if own == 0 {
                            if around >= 7 {
                                mask[i] = INK;
                            }
                        } else if around == 0 || (around == 1 && own == RESCUED) {
                            mask[i] = 0;
                        }
                    }
                }
            }
            y0 = y1;
        }
    }

    /// A clearly coloured pixel (brightest − darkest channel ≥ 40 on the normalized page).
    fn is_coloured(&self, x: usize, y: usize) -> bool {
        let p = self.page.img.px[y * self.page.img.width + x];
        let c = self.page.cell_of(x, y);
        let [r, g, b] = &self.page.gain.rgb;
        let of = |v: u32, gain: &[f32]| ((v as f64 * gain[c] as f64) / 4096.0).min(255.0);
        let (r, g, b) = (of(red(p), r), of(green(p), g), of(blue(p), b));
        r.max(g).max(b) - r.min(g).min(b) >= 40.0
    }

    /// Black on white: the pixels of a mask.
    pub fn print(&self, mask: &[u8]) -> Vec<u32> {
        let w = self.page.img.width;
        let mut out = vec![u32::MAX; mask.len()];
        let mut y0 = 0;
        for (cy, &y1) in self.page.model.cells.row_end.iter().enumerate() {
            for y in y0..y1 {
                for &(a, b) in self.active.of(cy) {
                    let part = y * w + a..y * w + b;
                    out[part.clone()].iter_mut().zip(&mask[part]).for_each(|(o, &m)| *o = if m & 1 != 0 { BLACK } else { u32::MAX });
                }
            }
            y0 = y1;
        }
        out
    }

    /// Solid dark areas (photos, filled blocks, large black shapes) — anything thicker than text strokes — as 0 / 255 on a grid of f × f
    /// pixels (≈ 800 px): a morphological opening. A cell has to be dark all over: on average, small dense characters (服, 限, 遵) are as
    /// dark as a grey fill.
    pub fn solid_grid(&self, below: u8) -> SolidGrid {
        let (w, h) = (self.page.img.width, self.page.img.height);
        let f = w.max(h).div_ceil(800).max(1);
        let (mut grid, sw, sh) = box_down(&self.luma, w, h, f);
        let specks = (f as f64 * f as f64 * 0.12) as usize;
        for gy in 0..sh {
            for gx in 0..sw {
                let own = &mut grid[gy * sw + gx];
                let light = |y: usize| self.luma[y * w + gx * f..y * w + ((gx + 1) * f).min(w)].iter().filter(|v| **v >= below).count();
                let dark = *own < below && (gy * f..((gy + 1) * f).min(h)).map(light).sum::<usize>() <= specks;
                *own = if dark { 255 } else { 0 };
            }
        }
        let r = round((0.006 * sw.max(sh) as f64) / 2.0).max(2.0) as usize;
        SolidGrid { grid: opening(&grid, sw, r), sw, sh, f }
    }
}

pub struct SolidGrid {
    pub grid: Vec<u8>,
    pub sw: usize,
    pub sh: usize,
    /// Pixels to a cell.
    pub f: usize,
}

const BLACK: u32 = 0xff00_0000;

impl ColourInk {
    /// Coloured ink of a page (None when there is none): real colour, no fringes, no noise.
    pub fn of(page: &SparsePage) -> Option<Self> {
        let img = &page.img;
        let (w, h) = (img.width, img.height);
        let row_end = &page.model.cells.row_end;
        let Work { coloured, colour_need, .. } = find_work(page, 0, 1);
        if coloured.is_empty() {
            return None;
        }
        let mut divider = Divider::new(img, &page.gain);
        let mut chroma = Chroma::new(4, w, h);
        let opacity = ramp(14.0, 34.0, 255.0);
        let (mut px, mut line) = (vec![0u32; w], vec![0u8; w]);
        let mut strong = vec![0u8; w * h];
        let mut any = 0;
        let (mut loaded, mut cell) = (0, 0);
        let mut y0 = 0;
        for (cy, &y1) in row_end.iter().enumerate() {
            for y in y0..y1 {
                while loaded < h && loaded <= y + 1 {
                    let fresh = loaded == row_end[cell];
                    cell += usize::from(fresh);
                    for &(a, b) in colour_need.of(cell) {
                        if fresh || loaded % divider.group == 0 {
                            divider.prepare(loaded, a, b);
                        }
                        let (px, line) = (&mut px[..b - a], &mut line[..b - a]);
                        divider.row(loaded, a, px, line);
                        chroma.load(loaded, a as isize, b as isize, px, line);
                        chroma.pad(loaded, a, b);
                    }
                    loaded += 1;
                }
                for &(a, b) in coloured.of(cy) {
                    let out = &mut strong[y * w + a..y * w + b];
                    chroma.strength(y, a, b, &opacity, out);
                    any |= out.iter().fold(0, |a, v| a | v);
                }
            }
            y0 = y1;
        }
        if any == 0 {
            return None;
        }
        // isolated coloured pixels (noise, residual fringes) are not ink: < 3 strong ones in 3 × 3
        let mut ink = vec![0u8; w * h];
        let mut near = vec![0u8; w + 2];
        let mut y0 = 0;
        for (cy, &y1) in row_end.iter().enumerate() {
            for y in y0..y1 {
                let row = |y: usize| &strong[y * w..(y + 1) * w];
                let (up, own, down) = (row(y.saturating_sub(1)), row(y), row((y + 1).min(h - 1)));
                for &(a, b) in coloured.of(cy) {
                    let count = |x: usize| (up[x] >> 7) + (own[x] >> 7) + (down[x] >> 7);
                    near[a] = count(a.saturating_sub(1));
                    near[b + 1] = count(b.min(w - 1));
                    for x in a..b {
                        near[x + 1] = count(x);
                    }
                    for x in a..b {
                        if near[x] + near[x + 1] + near[x + 2] >= 3 {
                            ink[y * w + x] = own[x];
                        }
                    }
                }
            }
            y0 = y1;
        }
        // close pinholes of the stamp texture so the seal reads as one solid colour
        let grown = extreme3::<false>(&ink, w, h, &colour_need, row_end);
        Some(Self { alpha: extreme3::<true>(&grown, w, h, &coloured, row_end), spans: coloured })
    }

    /// Takes the colour of bars out: they are printed in black and white.
    pub fn without(&mut self, bars: &Bars, w: usize, h: usize) {
        let rows = BarRows::new(bars, w, h, 255.0);
        let mut at = vec![0u8; w];
        for (y, line) in self.alpha.chunks_exact_mut(w).enumerate() {
            if rows.row(y, &mut at) {
                line.iter_mut().zip(&at).filter(|(_, b)| **b != 0).for_each(|(a, _)| *a = 0);
            }
        }
    }
}

/// 3 × 3 maximum (or minimum) in spans; 0 elsewhere.
fn extreme3<const ERODE: bool>(src: &[u8], w: usize, h: usize, spans: &Spans, row_end: &[usize]) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let mut line = vec![0u8; w + 2];
    let mut y0 = 0;
    for (cy, &y1) in row_end.iter().enumerate() {
        for y in y0..y1 {
            for &(a, b) in spans.of(cy) {
                // columns a − 1 … b, the ones at the edge repeated
                let (from, to) = (a.saturating_sub(1), (b + 1).min(w));
                let line = &mut line[..b - a + 2];
                let rows = [y.saturating_sub(1), y, (y + 1).min(h - 1)].map(|y| &src[y * w + from..y * w + to]);
                let part = &mut line[from + 1 - a..to + 1 - a];
                if ERODE {
                    darkest(rows, part)
                } else {
                    lightest(rows, part)
                }
                if a == 0 {
                    line[0] = line[1];
                }
                if b == w {
                    line[b - a + 1] = line[b - a];
                }
                for (x, o) in out[y * w + a..y * w + b].iter_mut().enumerate() {
                    let v = [line[x], line[x + 1], line[x + 2]];
                    *o = if ERODE { v[0].min(v[1]).min(v[2]) } else { v[0].max(v[1]).max(v[2]) };
                }
            }
        }
        y0 = y1;
    }
    out
}

/// Which of the `POWERS` a luma gets: the stronger the lighter the ink is.
fn power_of(y: f64, white: f64) -> f64 {
    clamp(round((1.6 * (y / white) - 0.1) / 0.2), 0.0, 7.0)
}

/// An even colour as `paint_colour_ink` paints it.
pub fn vivid_ink(rgb: Rgb, white: f64) -> Rgb {
    let power = 1.3 + 0.2 * power_of(luma(rgb[0], rgb[1], rgb[2]), white);
    rgb.map(|v| 255.0 * libm::pow((v / white).min(1.0), power))
}

/// Paints coloured ink over a black-and-white page: vivid on white, black where dark print lies under or next to it (darker than
/// `dark` in every channel). Vivid = transmittance raised to a power, like a denser layer of the same ink (Beer–Lambert), stronger for
/// light ink: a pale seal turns solid red, a dark pen stays its blue.
pub fn paint_colour_ink(out: &mut [u32], mask: &[u8], page: &SparsePage, colour: &ColourInk, white: f64, dark: f64) {
    let w = page.img.width;
    // power curves for γ = 1.3 … 2.7, and the one for each luma: γ ≈ 1.2 + 1.6 · (Y / white)
    let powers: Vec<Curve> = (0..8)
        .map(|g| std::array::from_fn(|v| (255.0 * libm::pow((v as f64 / white).min(1.0), 1.3 + g as f64 * 0.2) + 0.5) as u8))
        .collect();
    let curves: Vec<&Curve> = (0..256).map(|v| &powers[power_of(v as f64, white) as usize]).collect();
    let mut divider = Divider::new(&page.img, &page.gain);
    let (mut px, mut line) = (vec![0u32; w], vec![0u8; w]);
    let mut y0 = 0;
    for (cy, &y1) in page.model.cells.row_end.iter().enumerate() {
        for y in y0..y1 {
            for &(a, b) in colour.spans.of(cy) {
                if y == y0 || y % divider.group == 0 {
                    divider.prepare(y, a, b);
                }
                divider.row(y, a, &mut px[a..b], &mut line[a..b]);
                for x in a..b {
                    let i = y * w + x;
                    let f = colour.alpha[i] as i32;
                    if f == 0 {
                        continue;
                    }
                    let v = [red(px[x]), green(px[x]), blue(px[x])];
                    if if f >= 64 { v[0].max(v[1]).max(v[2]) as f64 <= dark } else { mask[i] != 0 } {
                        out[i] = BLACK;
                        continue;
                    }
                    let curve = curves[line[x] as usize];
                    let [r, g, b] = v.map(|v| (255 + (((curve[v as usize] as i32 - 255) * f * 257 + 32768) >> 16)) as u32);
                    out[i] = BLACK | (b << 16) | (g << 8) | r;
                }
            }
        }
        y0 = y1;
    }
}
