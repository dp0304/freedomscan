//! Watermarks: large pale letters or a logo across the page, or a small line repeated all over it, printed behind the text or laid over
//! it by an app. They have one thing in common: a single light tone, the same everywhere. So the tone is found first (a peak in the
//! darkness of strokes that is neither paper nor print), then the strokes that have it are judged by what no part of a form or a text
//! does: they are much broader than print, run at an angle, or print runs across them. Only then is anything changed, and only there:
//! the mark's tone is mapped back to the paper's, the print over it to the tone of the print elsewhere.
use std::f64::consts::PI;

use crate::components::{Bounds, connected_runs};
use crate::divide::{Divider, Gain};
use crate::image::Image;
use crate::looks::large_pictures;
use crate::morph::{closing, dilate, dilate_pixels, erode, erode_pixels};
use crate::num::{blue, clamp, green, hypot, median, red, round, smoothstep};
use crate::paper::PaperModel;
use crate::plane::{Upsampler, gauss_from_boxes};
use crate::pullpush::fill_unknown;
use crate::resample::fast_downscale;
use crate::sort;

type Rgb = [f64; 3];

/// Longest side of the image the mark is looked for in.
const WORK: usize = 1600;
/// Darkest tone that still is a watermark rather than print.
const DARKEST: f64 = 112.0;

/// The page at working size, relative to its paper.
struct View {
    w: usize,
    h: usize,
    gain: Gain,
    /// Colours relative to the paper (packed, paper ≈ 255).
    rel: Vec<u32>,
    /// Darkness by the darkest channel.
    dark: Vec<u8>,
    /// Darkness of blank paper per channel, and how much it varies.
    base: Rgb,
    noise: f64,
    /// Pictures: above 0 there is nothing to look for.
    picture: Option<Vec<u8>>,
    /// Shaded cells (the head of a table): their darkness has been taken off `rel` and `dark`.
    cells: Vec<Cell>,
}

/// A shaded cell at working size and its darkness per channel.
#[derive(Clone, Copy)]
struct Cell {
    at: Bounds,
    tone: Rgb,
}

pub struct Mark {
    pub found: bool,
    /// 0 … 1: how sure it is one.
    pub confidence: f64,
    view: View,
    /// Darkness of the mark per channel, relative to the paper (base taken off).
    tone: Rgb,
    /// 1 = the mark's strokes.
    strokes: Vec<u8>,
    /// 1 = print and other things on the page, with their soft edges.
    print: Vec<u8>,
}

/// Darkness of a pixel in each channel, above that of blank paper.
#[inline(always)]
fn above(p: u32, base: &Rgb) -> Rgb {
    [255.0 - red(p) as f64 - base[0], 255.0 - green(p) as f64 - base[1], 255.0 - blue(p) as f64 - base[2]]
}

fn most(v: &Rgb) -> f64 {
    v[0].max(v[1]).max(v[2])
}

fn times(a: &Rgb, b: &Rgb) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Paper without anything on it, broad strokes included: lightest colours around, over 1/20 of the page. (The usual paper model takes
/// broad pale strokes for shading.)
fn wide_ground(model: &PaperModel) -> Gain {
    let (gw, gh) = (model.gw, model.gh);
    let r = round(gw.max(gh) as f64 / 40.0).max(3.0);
    let closed = erode_pixels(&dilate_pixels(&model.small.px, gw, r as usize), gw, r as usize);
    let planes = [0, 8, 16].map(|shift| {
        let channel: Vec<f32> = closed.iter().map(|p| ((p >> shift) & 255) as f32).collect();
        gauss_from_boxes(&channel, gw, gh, r / 2.5)
    });
    Gain::of(gw, gh, [&planes[0], &planes[1], &planes[2]], 1.0)
}

impl View {
    fn of(img: &Image, model: &PaperModel) -> Self {
        let small = fast_downscale(img, WORK);
        let (w, h) = (small.width, small.height);
        let gain = wide_ground(model);
        let mut rel = vec![0u32; w * h];
        let mut dark = vec![0u8; w * h];
        let mut hist = [[0u32; 256]; 4];
        let mut divider = Divider::new(&small, &gain);
        for (y, (rel, dark)) in rel.chunks_exact_mut(w).zip(dark.chunks_exact_mut(w)).enumerate() {
            if y % divider.group == 0 {
                divider.prepare(y, 0, w);
            }
            divider.pixels(y, 0, rel);
            for (&p, dark) in rel.iter().zip(dark) {
                let (r, g, b) = (255 - red(p), 255 - green(p), 255 - blue(p));
                let d = r.max(g).max(b);
                *dark = d as u8;
                for (hist, v) in hist.iter_mut().zip([r, g, b, d]) {
                    hist[v as usize] += 1;
                }
            }
        }
        let at = |t: &[u32; 256], q: f64| {
            let n: u32 = t[..40].iter().sum();
            let mut sum = 0;
            let found = t[..40].iter().position(|v| {
                sum += v;
                sum as f64 >= q * n as f64
            });
            found.unwrap_or(0) as f64
        };
        let base = [at(&hist[0], 0.5), at(&hist[1], 0.5), at(&hist[2], 0.5)];
        let noise = at(&hist[3], 0.8) - at(&hist[3], 0.5);
        Self { w, h, gain, rel, dark, base, noise, picture: pictures_of(model, w, h), cells: Vec::new() }
    }

    /// The same view with the shading of some cells taken off: they are paper of another colour.
    fn unshaded(mut self, cells: Vec<Cell>) -> Self {
        for Cell { at, tone } in &cells {
            for y in at.y0..at.y1 {
                let row = y * self.w + at.x0..y * self.w + at.x1;
                for (p, dark) in self.rel[row.clone()].iter_mut().zip(&mut self.dark[row]) {
                    let r = (red(*p) as f64 + tone[0]).min(255.0);
                    let g = (green(*p) as f64 + tone[1]).min(255.0);
                    let b = (blue(*p) as f64 + tone[2]).min(255.0);
                    *p = (*p & 0xff00_0000) | (b as u32) << 16 | (g as u32) << 8 | r as u32;
                    *dark = (255.0 - r.min(g).min(b)) as u8;
                }
            }
        }
        Self { cells, ..self }
    }
}

/// Large pictures; pale areas are none (a broad letter of the mark may look like one).
fn pictures_of(model: &PaperModel, w: usize, h: usize) -> Option<Vec<u8>> {
    let (gw, gh) = (model.gw, model.gh);
    let large = large_pictures(&model.paper, gw, gh);
    if !large.contains(&255) {
        return None;
    }
    let runs = connected_runs(&large, gw, gh, false);
    let (area, _) = runs.measured(gw, gh);
    let mut strong = vec![0u32; runs.count + 1];
    let [r, g, b] = model.level.map(|v| 0.5 * v);
    let is_strong = |&&p: &&u32| (red(p) as f64) < r || (green(p) as f64) < g || (blue(p) as f64) < b;
    for (c, y, from, to) in runs.iter() {
        strong[c] += model.small.px[y * gw + from..y * gw + to].iter().filter(is_strong).count() as u32;
    }
    let mut grid = vec![0u8; gw * gh];
    let mut any = false;
    for (c, y, from, to) in runs.iter() {
        if strong[c] as f64 >= 0.05 * area[c] as f64 {
            grid[y * gw + from..y * gw + to].fill(255);
            any = true;
        }
    }
    any.then(|| {
        let wide = dilate(&grid, gw, 3, 3);
        let mut out = vec![0u8; w * h];
        let mut up = Upsampler::new(&wide, gw, gh, w, h);
        for (y, row) in out.chunks_exact_mut(w).enumerate() {
            up.row(y, 0, row);
        }
        out
    })
}

/// Colours of strokes are counted in bins of 4 levels.
const BINS: usize = 32;

/// Tones that many strokes share: peaks in the colours of ridge pixels, which are as dark as their neighbours along the stroke and no
/// lighter than those across it (soft edges of print are).
fn tones_of(v: &View) -> Vec<Rgb> {
    let View { w, h, rel, dark, base, noise, picture, .. } = v;
    let (w, h) = (*w, *h);
    let near = (4.0 + 1.5 * noise) as i32;
    let range = (most(base) + (2.0 * noise).max(6.0)) as i32..=DARKEST as i32 + 12;
    let mut count = vec![0u32; BINS * BINS * BINS];
    let across = [(1, w), (w, 1), (w + 1, w - 1), (w - 1, w + 1)];
    let bin = |d: f64| {
        if d < 0.0 {
            0
        } else if d > 127.0 {
            BINS - 1
        } else {
            d as usize >> 2
        }
    };
    for y in 1..h - 1 {
        for i in y * w + 1..(y + 1) * w - 1 {
            let d = dark[i] as i32;
            if !range.contains(&d) || picture.as_ref().is_some_and(|p| p[i] > 0) {
                continue;
            }
            let at = |i: usize| dark[i] as i32;
            let like = |i: usize| (d - at(i)).abs() <= near;
            let ridge = |&(e, f): &(usize, usize)| like(i - e) && like(i + e) && at(i - f) <= d + near && at(i + f) <= d + near;
            if across.iter().any(ridge) {
                let [r, g, b] = above(rel[i], base).map(bin);
                count[(r * BINS + g) * BINS + b] += 1;
            }
        }
    }
    let sum = boxed(&count);
    let mut peaks: Vec<(u32, Rgb)> = Vec::new();
    let least = 0.0025 * w as f64 * h as f64;
    let around = |k: usize, reach: usize| k.saturating_sub(reach)..(k + reach + 1).min(BINS);
    for i in 0..sum.len() {
        let (r, g, b) = (i / (BINS * BINS), i / BINS % BINS, i % BINS);
        let deepest = r.max(g).max(b);
        if (sum[i] as f64) < least || 0.299 * r as f64 + 0.587 * g as f64 + 0.114 * (b as f64) < 1.5 {
            continue;
        }
        if deepest < 3 || deepest as f64 > DARKEST / 4.0 {
            continue;
        }
        let cells = |reach: usize| {
            around(r, reach).flat_map(move |u| {
                around(g, reach).flat_map(move |e| around(b, reach).map(move |z| ((u * BINS + e) * BINS + z, [u, e, z])))
            })
        };
        // nothing larger within two bins (ties: the first one)
        if cells(2).any(|(j, _)| sum[j] > sum[i] || (sum[j] == sum[i] && j < i)) {
            continue;
        }
        // the mean of what is around the peak
        let mut s = [0.0; 3];
        let mut n = 0.0;
        for (j, at) in cells(1) {
            let c = count[j] as f64;
            n += c;
            for (s, k) in s.iter_mut().zip(at) {
                *s += c * (4 * k + if k > 0 { 2 } else { 0 }) as f64;
            }
        }
        peaks.push((sum[i], s.map(|s| s / n)));
    }
    sort::down_by(&mut peaks, |p| f64::from(p.0));
    peaks.into_iter().take(4).map(|p| p.1).collect()
}

/// Sums over 3 × 3 × 3 bins.
fn boxed(count: &[u32]) -> Vec<u32> {
    let mut cur = count.to_vec();
    for step in [1, BINS, BINS * BINS] {
        let next = (0..cur.len()).map(|i| {
            let k = i / step % BINS;
            cur[i] + if k > 0 { cur[i - step] } else { 0 } + if k < BINS - 1 { cur[i + step] } else { 0 }
        });
        cur = next.collect();
    }
    cur
}

/// Kinds of shapes with the mark's tone.
#[derive(Clone, Copy, PartialEq)]
enum Shape {
    None,
    Letter,
    /// Filled: a straight stroke, or a cell or a highlighted line of the page.
    Bar,
    /// Too small to tell.
    Scrap,
}

/// What speaks for a tone being a watermark.
struct Evidence {
    strokes: Vec<u8>,
    print: Vec<u8>,
    /// Area of its strokes, and of what has the tone but another shape, as a share of the page.
    area: f64,
    other: f64,
    /// Share of the area in strokes broader than 9 pixels (1.7 mm on A4: no print but the largest).
    broad: f64,
    /// Print that runs across its strokes, relative to their area.
    crossed: f64,
    /// How far its letters are turned (−45 … 45°), and how well its edges agree on that (0 … 1).
    angle: f64,
    lines: f64,
    /// Darkness of the tone.
    depth: f64,
    /// Shaded cells and highlighted lines that have this tone.
    cells: Vec<Cell>,
}

fn judge(v: &View, tone: Rgb) -> Evidence {
    let View { w, h, rel, dark, base, noise, picture, .. } = v;
    let (w, h) = (*w, *h);
    let n = (w * h) as f64;
    let power = times(&tone, &tone);
    let depth = most(&tone);
    let upper = 1.0 + ((3.0 * noise) / depth).max(0.3);
    let off = (9.0 + noise).max(0.4 * depth);
    let lo = 0.6 * depth + 10.0;
    // 1: about the mark's tone, 2: closely; print is darker, or has another colour
    let mut like = vec![0u8; w * h];
    let mut print = vec![0u8; w * h];
    for ((&p, &dark), (like, print)) in rel.iter().zip(dark).zip(like.iter_mut().zip(&mut print)) {
        let c = above(p, base);
        let t = times(&c, &tone) / power;
        let e2 = times(&c, &c) - t * t * power;
        let (within, close) = (t < upper, e2 < off * off);
        let it_is = (t > 0.4) & within & close;
        *like = u8::from(it_is) + u8::from(it_is & (t > 0.75));
        *print = u8::from(!(within & close) & (dark as f64 > lo));
    }
    let soft = dilate(&print, w, 2, 2);
    let mut mask: Vec<u8> = like.iter().zip(&soft).map(|(&like, &soft)| u8::from(like > 0) & (soft ^ 1)).collect();
    if let Some(picture) = picture {
        for (m, &p) in mask.iter_mut().zip(picture) {
            *m &= u8::from(p == 0);
        }
    }
    // shapes are judged as if the print over them were not there: it is closed over
    let side = w.max(h) as f64;
    let gap = round(side / 320.0).max(2.0) as usize;
    let mut shape = closing(&mask, w, gap);
    for ((s, &m), &soft) in shape.iter_mut().zip(&mask).zip(&soft) {
        *s = m | (*s & soft);
    }
    let runs = connected_runs(&shape, w, h, true);
    let size = runs.count + 1;
    let (full, boxes) = runs.measured(w, h);
    let (mut area, mut core, mut over) = (vec![0u32; size], vec![0u32; size], vec![0u32; size]);
    for (c, y, a, b) in runs.iter() {
        let row = y * w + a..y * w + b;
        for ((&m, &print), &like) in mask[row.clone()].iter().zip(&print[row.clone()]).zip(&like[row]) {
            area[c] += m as u32;
            over[c] += print as u32;
            core[c] += u32::from(print == 0 && m > 0 && like == 2);
        }
    }
    let blank = Summed::of(w, h, |i| shape[i] | soft[i] == 0);
    let mut own = vec![Shape::None; size];
    let mut cells = Vec::new();
    let (mut covered, mut largest) = (0u32, 0u32);
    let (mut all, mut other, mut crossed) = (0.0, 0.0, 0.0);
    for c in 1..size {
        let toned = core[c] as f64 > 0.5 * area[c] as f64;
        if area[c] < 6 {
            if toned {
                own[c] = Shape::Scrap;
            }
            continue;
        }
        let (bw, bh) = (boxes[c].width(), boxes[c].height());
        let thin = bw.min(bh);
        if thin <= 5 && bw.max(bh) >= 4 * thin {
            if toned && (bw.max(bh) as f64) < 0.03 * side {
                own[c] = Shape::Scrap;
            }
            continue; // a rule
        }
        // a filled cell, a highlighted line: hardly any blank paper within its bounds
        let solid = thin >= 10 && (blank.within(&boxes[c]) as f64) < 0.12 * bw as f64 * bh as f64;
        if solid || (core[c] as f64) < 0.3 * area[c] as f64 {
            other += area[c] as f64 / n;
            if toned {
                own[c] = Shape::Bar; // or a straight stroke of a letter?
                if solid && (bw * bh) as f64 > 0.0004 * n {
                    cells.push(Cell { at: boxes[c], tone });
                }
            }
            continue;
        }
        own[c] = Shape::Letter;
        largest = largest.max(area[c]);
        all += area[c] as f64 / n;
        crossed += over[c] as f64;
        covered += full[c];
    }
    if all < 0.001 {
        return Evidence { strokes: mask, print: soft, area: all, other, broad: 0.0, crossed, angle: 0.0, lines: 0.0, depth, cells };
    }
    let covered = covered as f64;
    let letters = |own: &[Shape]| {
        let mut shape = vec![0u8; w * h];
        for (c, y, a, b) in runs.iter() {
            if own[c] == Shape::Letter {
                shape[y * w + a..y * w + b].fill(1);
            }
        }
        shape
    };
    let mut shape = letters(&own);
    let half = round(side / 400.0).max(2.0) as usize;
    let eroded = erode(&shape, w, half, half);
    let mut inner = vec![0u32; size];
    for (c, y, a, b) in runs.iter() {
        inner[c] += eroded[y * w + a..y * w + b].iter().map(|&v| v as u32).sum::<u32>();
    }
    let broad = inner.iter().sum::<u32>() as f64 / covered;
    if broad > 0.15 {
        // a mark of broad letters: small thin ones (print washed out by glare has the same tone) are none of it unless they hang on those
        for c in 1..size {
            let thin = own[c] == Shape::Letter && (inner[c] as f64) < 0.4 * broad * full[c] as f64;
            if thin && (boxes[c].width().min(boxes[c].height()) as f64) < side / 50.0 {
                own[c] = Shape::Scrap;
            }
        }
        shape = letters(&own);
    }
    // bars and scraps are part of it when letters are next to them
    let reach = round(side / 14.0) as i32;
    let beside = dilate(&shape, w, 8, 8);
    let mut close = vec![false; size];
    // (a bar has exactly the mark's tone: the fill of a table's head has one of its own)
    let mut mean = vec![[0.0f64; 4]; size];
    for (c, y, a, b) in runs.iter() {
        let row = y * w + a..y * w + b;
        match own[c] {
            Shape::Scrap => close[c] |= beside[row].iter().any(|&v| v > 0),
            Shape::Bar => {
                for i in row.filter(|&i| like[i] == 2 && mask[i] > 0) {
                    let [r, g, b] = above(rel[i], base);
                    for (sum, v) in mean[c].iter_mut().zip([r, g, b, 1.0]) {
                        *sum += v;
                    }
                }
            }
            _ => {}
        }
    }
    let apart = |a: &Bounds, b: &Bounds| {
        let between = |a0: usize, a1: usize, b0: usize, b1: usize| (a0 as i32 - b1 as i32).max(b0 as i32 - a1 as i32);
        between(a.x0, a.x1, b.x0, b.x1).max(between(a.y0, a.y1, b.y0, b.y1))
    };
    for c in 1..size {
        let differs = |q: usize| (mean[c][q] / mean[c][3] - tone[q]).abs() > (0.15 * depth).max(4.0);
        if own[c] != Shape::Bar || area[c] > 2 * largest || (0..3).any(differs) {
            continue;
        }
        let near = |o: usize| own[o] == Shape::Letter && area[o] as f64 >= 0.2 * area[c] as f64 && apart(&boxes[o], &boxes[c]) < reach;
        if (1..size).any(near) {
            close[c] = true;
            other -= area[c] as f64 / n;
        }
    }
    for (c, y, a, b) in runs.iter() {
        if own[c] != Shape::Letter && !close[c] {
            mask[y * w + a..y * w + b].fill(0);
        }
    }
    let (angle, lines) = turn_of(dark, &mask, &soft, w, h);
    Evidence { strokes: mask, print: soft, area: all, other, broad, crossed: crossed / covered, angle, lines, depth, cells }
}

/// How many pixels of any box are of a kind (summed area table).
struct Summed {
    row: usize,
    sums: Vec<u32>,
}

impl Summed {
    fn of(w: usize, h: usize, is: impl Fn(usize) -> bool) -> Self {
        let row = w + 1;
        let mut sums = vec![0u32; row * (h + 1)];
        for y in 0..h {
            let (above, to) = sums[y * row..(y + 2) * row].split_at_mut(row);
            let mut sum = 0;
            for x in 0..w {
                sum += u32::from(is(y * w + x));
                to[x + 1] = above[x + 1] + sum;
            }
        }
        Self { row, sums }
    }

    fn within(&self, b: &Bounds) -> u32 {
        let at = |x: usize, y: usize| self.sums[y * self.row + x];
        at(b.x1, b.y1) + at(b.x0, b.y0) - at(b.x1, b.y0) - at(b.x0, b.y1)
    }
}

/// How far the strokes are turned, −45 … 45°: letters consist mostly of strokes along and across the line of writing, so the directions
/// of their edges, taken modulo 90°, point there; and how well they agree (0 … 1). Works on any scrap of a letter, however little the
/// print leaves of it.
fn turn_of(dark: &[u8], mask: &[u8], soft: &[u8], w: usize, h: usize) -> (f64, f64) {
    let (mut c, mut s, mut sum) = (0.0, 0.0, 0.0);
    for y in 1..h - 1 {
        for i in y * w + 1..(y + 1) * w - 1 {
            if mask[i] == 0 || soft[i - 1] | soft[i + 1] | soft[i - w] | soft[i + w] > 0 {
                continue;
            }
            let at = |i: usize| dark[i] as f64;
            let gx = at(i + 1) - at(i - 1) + 0.5 * (at(i + 1 - w) + at(i + 1 + w) - at(i - 1 - w) - at(i - 1 + w));
            let gy = at(i + w) - at(i - w) + 0.5 * (at(i + w - 1) + at(i + w + 1) - at(i - w - 1) - at(i - w + 1));
            let m2 = gx * gx + gy * gy;
            if m2 < 64.0 {
                continue;
            }
            // |g| · e^(4iθ)
            let a = gx * gx - gy * gy;
            let b = 2.0 * gx * gy;
            let m = m2.sqrt();
            let k = 1.0 / (m2 * m);
            c += (a * a - b * b) * k;
            s += 2.0 * a * b * k;
            sum += m;
        }
    }
    if sum == 0.0 {
        return (0.0, 0.0);
    }
    ((-libm::atan2(s, c) * 45.0) / PI, hypot(c, s) / sum)
}

impl Evidence {
    fn confidence(&self) -> f64 {
        if self.area < 0.003 {
            return 0.0;
        }
        let turned = smoothstep(5.0, 9.0, self.angle.abs()) * smoothstep(0.12, 0.25, self.lines);
        let signs = 0.55 * smoothstep(0.12, 0.3, self.broad) + 0.4 * smoothstep(0.008, 0.03, self.crossed) + 0.6 * turned;
        // strokes of one tone, not odds and ends; and the paler, the less likely print
        let pure = smoothstep(0.3, 0.6, self.area / (self.area + self.other));
        clamp(signs, 0.0, 1.0) * pure * (1.0 - 0.6 * smoothstep(70.0, DARKEST, self.depth))
    }
}

/// Darkness of the mark and of the blank paper around it, on a grid of `CELL`-pixel cells.
struct Tones {
    gw: usize,
    gh: usize,
    mark: Vec<[f32; 3]>,
    paper: Vec<[f32; 3]>,
}
const CELL: usize = 24;

/// How print on the mark compares with print beside it.
struct Print {
    /// 1 / contrast per channel.
    gain: Rgb,
    /// The colour (darkness per channel) of coloured print, if there is any.
    ink: Option<Rgb>,
}

/// Splits a colour into mark and ink: `share` · v = share of the mark, `rest` · v = what neither explains.
struct Unmixer {
    share: Rgb,
    rest: Rgb,
}

impl Unmixer {
    /// None when the two are too much alike.
    fn new(tone: &Rgb, ink: &Rgb) -> Option<Self> {
        let cross = |a: &Rgb, b: &Rgb| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let n = cross(tone, ink);
        let nn = times(&n, &n);
        if nn < 0.12 * times(tone, tone) * times(ink, ink) {
            return None; // (sin² of the angle between them)
        }
        // at right angles to the ink, 1 for the tone, in the plane of the two: (ink × n) / nn
        let l = nn.sqrt();
        Some(Self { share: cross(ink, &n).map(|x| x / nn), rest: n.map(|x| x / l) })
    }
}

impl Mark {
    /// `least`: confidence to act on. None where there is nothing like one.
    pub fn find(img: &Image, model: &PaperModel, least: f64) -> Option<Self> {
        if img.long_side() < 300 || img.width.min(img.height) < 3 {
            return None;
        }
        let mut view = View::of(img, model);
        let judged: Vec<(Rgb, Evidence, f64)> = tones_of(&view)
            .into_iter()
            .map(|tone| {
                let evidence = judge(&view, tone);
                let confidence = evidence.confidence();
                (tone, evidence, confidence)
            })
            .collect();
        let best = (0..judged.len()).reduce(|a, b| if judged[b].2 > judged[a].2 { b } else { a })?;
        let found = judged[best].2 >= least;
        let others = judged.iter().enumerate().filter(|(k, _)| *k != best);
        let cells: Vec<Cell> = others.flat_map(|(_, (_, e, _))| e.cells.iter().copied()).collect();
        let (tone, evidence, confidence) = judged.into_iter().nth(best)?;
        let (mut strokes, mut print) = (evidence.strokes, evidence.print);
        if found && !cells.is_empty() {
            // the mark may run across shaded cells: look again with their shading off
            view = view.unshaded(cells);
            Evidence { strokes, print, .. } = judge(&view, tone);
        }
        Some(Self { found, confidence, view, tone, strokes, print })
    }

    /// The mark's tone from place to place: light and printer are not quite the same everywhere.
    fn local_tones(&self, inside: &[u8]) -> Tones {
        let View { w, h, rel, dark, base, noise, .. } = &self.view;
        let (gw, gh) = (w.div_ceil(CELL), h.div_ceil(CELL));
        let near = dilate(&self.strokes, *w, 3, 3);
        let blank = most(base) + 0.5 * (12.0 + noise).min(most(&self.tone));
        let mut planes = [0, 1].map(|_| (vec![[0f32; 3]; gw * gh], vec![0u32; gw * gh]));
        for y in 0..*h {
            for x in 0..*w {
                let i = y * w + x;
                let k = if inside[i] > 0 {
                    0
                } else if near[i] > 0 || self.print[i] > 0 || dark[i] as f64 > blank {
                    continue;
                } else {
                    1
                };
                let c = y / CELL * gw + x / CELL;
                let (sum, n) = &mut planes[k];
                for (s, v) in sum[c].iter_mut().zip([red(rel[i]), green(rel[i]), blue(rel[i])]) {
                    *s += (255 - v) as f32;
                }
                n[c] += 1;
            }
        }
        let even = |(mut sum, n): (Vec<[f32; 3]>, Vec<u32>), typical: Rgb| {
            let known: Vec<u8> = n.iter().map(|&n| u8::from(n >= 24)).collect();
            for (sum, &n) in sum.iter_mut().zip(&n).filter(|(_, n)| **n >= 24) {
                *sum = sum.map(|s| (s as f64 / n as f64) as f32);
            }
            if !fill_unknown(&mut sum, &known, gw, gh) {
                sum.fill(typical.map(|v| v as f32));
            }
            // nothing far from the typical tone: that would be something else
            for (s, t) in sum.iter_mut().flat_map(|s| s.iter_mut().zip(typical)) {
                *s = clamp(*s as f64, t - 10.0, t + 10.0) as f32;
            }
            sum
        };
        let [mark, paper] = planes;
        let tone = std::array::from_fn(|q| self.tone[q] + base[q]);
        Tones { gw, gh, mark: even(mark, tone), paper: even(paper, *base) }
    }

    /// A mark laid over the page veils the print, one behind it does not; either way the print is to be equally dark inside and outside.
    /// Compared within small areas, where the print is most likely of one kind.
    fn print_gain(&self, cover: &[u8]) -> Print {
        const T: usize = 80;
        let View { w, h, rel, dark, base, .. } = &self.view;
        let (w, h) = (*w, *h);
        let beside = dilate(&self.strokes, w, 24, 24);
        let tw = w.div_ceil(T);
        // beside the mark and on it: red, green, blue, how many
        let mut sums = vec![[[0.0f64; 4]; 2]; tw * h.div_ceil(T)];
        let (mut plain, mut coloured) = (0u32, 0u32);
        let mut ink = [0.0; 3];
        let black = Unmixer::new(&self.tone, &[1.0; 3]);
        let mut shares: Vec<f64> = Vec::new();
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let i = y * w + x;
                let d = dark[i];
                // centres of strokes
                if d < 110 || beside[i] == 0 || dark[i - 1] > d || dark[i + 1] > d || dark[i - w] > d || dark[i + w] > d {
                    continue;
                }
                let v = above(rel[i], base);
                let least = v[0].min(v[1]).min(v[2]);
                if let Some(black) = black.as_ref().filter(|_| cover[i] > 100 && least > 130.0) {
                    shares.push(times(&black.share, &v));
                }
                let side = match (cover[i - 1], cover[i], cover[i + 1]) {
                    (_, 0, _) => 0,
                    (255, 255, 255) => 1,
                    _ => continue,
                };
                let spread = most(&v) - least;
                if side == 0 {
                    if spread > 45.0 {
                        coloured += 1;
                        for (ink, v) in ink.iter_mut().zip(v) {
                            *ink += v;
                        }
                        continue;
                    }
                    plain += 1;
                } else if spread > 45.0 + most(&self.tone) {
                    continue;
                }
                for (sum, v) in sums[y / T * tw + x / T][side].iter_mut().zip([v[0], v[1], v[2], 1.0]) {
                    *sum += v;
                }
            }
        }
        // A veil dims all channels alike, and more than its darkness on paper tells (its ink is not black). It is one when a coloured
        // mark shows its colour even on black print.
        let depth = most(&self.tone);
        sort::down_by(&mut shares, |s| *s);
        let veil = shares.len() >= 12 && shares[(0.3 * shares.len() as f64) as usize] > 0.5; // (some are not covered after all)
        let limit = 510.0 / (255.0 - depth) - 1.0;
        let gain = std::array::from_fn(|q| {
            let t = self.tone[q];
            let both = sums.iter().filter(|[beside, on]| beside[3] >= 12.0 && on[3] >= 12.0);
            let ratios: Vec<f64> = both.map(|[beside, on]| beside[q] / beside[3] / (on[q] / on[3] - t).max(40.0)).collect();
            let least = 255.0 / (255.0 - if veil { depth } else { t });
            if ratios.len() >= 4 {
                clamp(median(&ratios), least, limit)
            } else if veil {
                195.0 / (195.0 - depth).max(120.0)
            } else {
                least
            }
        });
        let ink = (coloured as f64 > 0.1 * (coloured + plain) as f64).then(|| ink.map(|v| v / coloured as f64));
        Print { gain, ink }
    }

    /// Share of the mark at every pixel (0 … 255): seen beside the print, inferred under it. Close to print, two kinds of pixels still
    /// tell: paper-white ones (ink of either kind only darkens), and flat ones that have the mark's tone (the soft edges of letters are
    /// steep).
    fn coverage(&self) -> Vec<u8> {
        const HIDDEN: u8 = 2;
        let View { w, h, rel, dark, base, noise, .. } = &self.view;
        let (w, h) = (*w, *h);
        let power = times(&self.tone, &self.tone);
        let near = 3.0 + 1.2 * noise;
        let around = dilate(&self.strokes, w, 10, 10);
        // 0 = blank paper, 1 = mark, 2 = hidden by print
        let mut seen = self.strokes.clone();
        for (i, seen) in seen.iter_mut().enumerate().filter(|(i, _)| self.print[*i] > 0) {
            *seen = HIDDEN;
            if around[i] == 0 || i < w || i >= w * h - w {
                continue;
            }
            let c = above(rel[i], base);
            let t = times(&c, &self.tone) / power;
            if t < 0.25 {
                *seen = 0;
            } else if t > 0.7 && t < 1.3 && times(&c, &c) - t * t * power < 0.06 * power + 60.0 {
                let flat = |j: usize| (dark[i] as f64 - dark[j] as f64).abs() <= near;
                if flat(i - 1) && flat(i + 1) && flat(i - w) && flat(i + w) {
                    *seen = 1;
                }
            }
        }
        let marked = Summed::of(w, h, |i| seen[i] == 1);
        let hidden = Summed::of(w, h, |i| seen[i] == HIDDEN);
        let mut out = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if seen[i] < HIDDEN {
                    out[i] = 255 * seen[i];
                    continue;
                }
                if around[i] == 0 {
                    continue;
                }
                for r in [1, 2, 3, 5, 8, 13] {
                    let b = Bounds { x0: x.saturating_sub(r), y0: y.saturating_sub(r), x1: (x + r + 1).min(w), y1: (y + r + 1).min(h) };
                    let all = b.width() * b.height();
                    let known = all as f64 - hidden.within(&b) as f64;
                    if known < (0.2 * all as f64).max(3.0) && r < 13 {
                        continue;
                    }
                    // (the border of the mark is sharp: decide rather than blur)
                    if known > 0.0 {
                        out[i] = (255.0 * smoothstep(0.3, 0.7, marked.within(&b) as f64 / known) + 0.5) as u8;
                    }
                    break;
                }
            }
        }
        out
    }

    /// The page without the mark.
    pub fn lift(&self, img: &Image) -> Image {
        let (wide, high) = (img.width, img.height);
        let View { w, h, gain, cells, .. } = &self.view;
        let (w, h) = (*w, *h);
        let depth = most(&self.tone);
        let cover = self.coverage();
        let mut inside = erode(&self.strokes, w, 1, 1);
        let tones = self.local_tones(&inside);
        let Print { gain: over, ink } = self.print_gain(&cover);
        // where to look at all, what of it is print, what is well inside
        let mut zone = dilate(&cover, w, 2, 2);
        let around = dilate(&self.strokes, w, 10, 10);
        for ((zone, &around), &print) in zone.iter_mut().zip(&around).zip(&self.print) {
            if around > 0 && print > 0 {
                *zone = 255;
            }
        }
        for v in &mut inside {
            *v *= 255;
        }
        let print: Vec<u8> = self.print.iter().map(|&v| if v > 0 { 255 } else { 0 }).collect();
        let mut planes = [&zone, &cover, &print, &inside].map(|p| Upsampler::new(p, w, h, wide, high));
        let mut rows = [0; 4].map(|_| vec![0u8; wide]);
        // the colour of a coloured mark shows how much of it there is even on print
        let inks: Vec<Unmixer> = std::iter::once([1.0; 3]).chain(ink).filter_map(|k| Unmixer::new(&self.tone, &k)).collect();
        let mut divider = Divider::new(img, gain);
        let mut rel = vec![0u32; wide];
        let scaled = |v: usize, to: usize, from: usize| round((v * to) as f64 / from as f64) as usize;
        let cells: Vec<Cell> = cells
            .iter()
            .map(|c| {
                let at = Bounds {
                    x0: scaled(c.at.x0, wide, w),
                    x1: scaled(c.at.x1, wide, w),
                    y0: scaled(c.at.y0, high, h),
                    y1: scaled(c.at.y1, high, h),
                };
                Cell { at, tone: c.tone }
            })
            .collect();
        // between the middles of two cells of the grid of tones, and how far
        let between = |k: usize, of: usize, small: usize, n: usize| {
            let g = clamp(((k as f64 + 0.5) * small as f64) / (of * CELL) as f64 - 0.5, 0.0, n as f64 - 1.0);
            let a = g as usize;
            (a, (a + 1).min(n - 1), g - a as f64)
        };
        let columns: Vec<(usize, usize, f64)> = (0..wide).map(|x| between(x, wide, w, tones.gw)).collect();
        let mut group = usize::MAX;
        let mut out = img.clone();
        for (y, out) in out.px.chunks_exact_mut(wide).enumerate() {
            if !planes[0].row(y, 0, &mut rows[0]) {
                continue;
            }
            for (plane, row) in planes.iter_mut().zip(&mut rows).skip(1) {
                plane.row(y, 0, row);
            }
            if y / divider.group != group {
                group = y / divider.group;
                divider.prepare(y, 0, wide);
            }
            divider.pixels(y, 0, &mut rel);
            let shaded: Vec<&Cell> = cells.iter().filter(|c| (c.at.y0..c.at.y1).contains(&y)).collect();
            let (j0, j1, fy) = between(y, high, h, tones.gh);
            let [zone, cover, print, inside] = &rows;
            for x in (0..wide).filter(|&x| zone[x] > 0) {
                let (p, q) = (out[x], rel[x]);
                let (i0, i1, fx) = columns[x];
                let mix = |g: &[[f32; 3]], c: usize| {
                    let at = |j: usize, i: usize| g[j * tones.gw + i][c] as f64;
                    let (a, b, d, e) = (at(j0, i0), at(j0, i1), at(j1, i0), at(j1, i1));
                    ((a + (b - a) * fx) * (1.0 - fy) + (d + (e - d) * fx) * fy) as f32
                };
                let cell = shaded.iter().find(|c| (c.at.x0..c.at.x1).contains(&x));
                let paper: [f32; 3] = std::array::from_fn(|c| mix(&tones.paper, c));
                let tone: [f64; 3] = std::array::from_fn(|c| {
                    let at = |j: usize, i: usize| tones.mark[j * tones.gw + i][c] as f64;
                    let (a, b, d, e) = (at(j0, i0), at(j0, i1), at(j1, i0), at(j1, i1));
                    ((a + (b - a) * fx) * (1.0 - fy) + (d + (e - d) * fx) * fy - paper[c] as f64) as f32 as f64
                });
                let shown: [f64; 3] = [red(q) as f64, green(q) as f64, blue(q) as f64];
                let v: [f64; 3] =
                    std::array::from_fn(|c| (255.0 - shown[c] - paper[c] as f64 - cell.map_or(0.0, |cell| cell.tone[c])) as f32 as f64);
                let t = clamp(times(&v, &tone) / times(&tone, &tone).max(1.0), 0.0, 1.6);
                // on blank paper as much is taken off as is there, inside a stroke all of it (and the grain stays); print is mapped so
                // that it comes out as dark as elsewhere
                let own = t + (1.0 - t) * smoothstep(180.0, 250.0, inside[x] as f64);
                let s = print[x] as f64 / 255.0;
                // (no more of the mark than the pixel is dark, in any channel)
                let mut share = cover[x] as f64 / 255.0;
                if s > 0.0 && !inks.is_empty() {
                    let fit = 12.0 + 0.1 * (v[0] + v[1] + v[2]);
                    let mut fit = fit * fit;
                    for u in &inks {
                        let (part, rest) = (times(&u.share, &v), times(&u.rest, &v));
                        if rest * rest < fit && part <= 1.4 {
                            fit = rest * rest;
                            share = clamp(part, 0.0, 1.0);
                        }
                    }
                }
                for c in 0..3 {
                    if tone[c] > 0.4 * depth {
                        share = share.min(v[c].max(0.0) / tone[c]);
                    }
                }
                let mut px = p & 0xff00_0000;
                for c in 0..3 {
                    let plain = own * tone[c];
                    let printed = share * (v[c] - (v[c] - tone[c]) * over[c]);
                    let less = plain + (printed - plain) * s;
                    let value = ((p >> (8 * c)) & 255) as f64;
                    let lifted = round((value * (shown[c] + less)) / shown[c].max(1.0));
                    px |= (clamp(lifted, 0.0, 255.0) as u32) << (8 * c);
                }
                out[x] = px;
            }
        }
        out
    }
}
