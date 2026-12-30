//! A part of a page at full resolution, seen relative to its paper, and new paper for the holes in it: the local colour of the paper
//! (light and shadows go on), its grain, and the rules that cross.
use std::borrow::Cow;

use crate::components::{Bounds, connected_runs};
use crate::divide::{Divider, Gain, paper_gain};
use crate::image::Image;
use crate::looks::large_pictures;
use crate::morph::{dilate, dilate_pixels, erode_pixels, opening};
use crate::num::{blue, clamp, green, pack, red, round};
use crate::paper::PaperModel;
use crate::pullpush::fill_unknown;
use crate::rules::Rule;
use crate::sort;

/// What counts as background: the paper, and inside fills and large pictures their own local colour.
#[derive(Clone, Debug)]
pub struct Backdrop {
    pub gain: Gain,
    /// Large pictures and fills, on the grid of the paper model (255 = inside).
    pub fills: Vec<u8>,
}

impl Backdrop {
    pub fn of(model: &PaperModel) -> Self {
        let (gw, gh) = (model.gw, model.gh);
        let fills = large_pictures(&model.paper, gw, gh);
        let mut gain = paper_gain(model, 1.0);
        // light fills of any size (table headers, highlighted cells) are background, too; dark ones that are not large may just as well be
        // thick strokes
        let other: Vec<u8> = model.paper.iter().map(|&p| if p == 0 { 255 } else { 0 }).collect();
        let local = dilate(&opening(&other, gw, 2), gw, 1, 1);
        if local.contains(&255) {
            let r = round(gw.max(gh) as f64 / 110.0).max(2.0) as usize;
            let closed = erode_pixels(&dilate_pixels(&model.small.px, gw, r), gw, r);
            let light = 0.5 * (model.level[0] + 2.0 * model.level[1] + model.level[2]);
            for (i, &c) in closed.iter().enumerate() {
                if fills[i] != 0 || (local[i] != 0 && f64::from(red(c) + 2 * green(c) + blue(c)) >= light) {
                    for (plane, own) in gain.rgb.iter_mut().zip([red(c), green(c), blue(c)]) {
                        plane[i] = ((4096.0 * 255.0) / f64::from(own.max(1))) as f32;
                    }
                }
            }
        }
        Self { gain, fills }
    }

    /// Without the fills that lie mostly under what is to go (`area`, ≠ 0, a byte per pixel of `frame`).
    fn uncovered(&self, img: &Image, model: &PaperModel, frame: Bounds, area: &[u8]) -> Cow<'_, Self> {
        let (gw, gh) = (model.gw, model.gh);
        let other: Vec<u8> = model.paper.iter().map(|&p| u8::from(p == 0)).collect();
        let runs = connected_runs(&opening(&other, gw, 1), gw, gh, false);
        let (w, h) = (frame.width() as f64, frame.height() as f64);
        let touched = |x: usize, y: usize| {
            let at = |v: usize, size: usize, cells: usize| (((v as f64 + 0.5) * size as f64) / cells as f64).floor();
            let (x, y) = (at(x, img.width, gw) - frame.x0 as f64, at(y, img.height, gh) - frame.y0 as f64);
            x >= 0.0 && y >= 0.0 && x < w && y < h && area[y as usize * frame.width() + x as usize] != 0
        };
        let (mut total, mut under) = (vec![0usize; runs.count + 1], vec![0usize; runs.count + 1]);
        for (c, y, from, to) in runs.iter() {
            total[c] += to - from;
            under[c] += (from..to).filter(|&x| touched(x, y)).count();
        }
        let is_gone = |c: usize| under[c] as f64 > 0.6 * total[c] as f64;
        if !(1..=runs.count).any(is_gone) {
            return Cow::Borrowed(self);
        }
        let mut gone = vec![0u8; gw * gh];
        for (_, y, from, to) in runs.iter().filter(|r| is_gone(r.0)) {
            gone[y * gw + from..y * gw + to].fill(1);
        }
        let plain = paper_gain(model, 1.0);
        let mut out = self.clone();
        for i in (0..gw * gh).zip(dilate(&gone, gw, 2, 2)).filter(|(_, wide)| *wide != 0).map(|(i, _)| i) {
            out.fills[i] = 0;
            for (own, plain) in out.gain.rgb.iter_mut().zip(&plain.rgb) {
                own[i] = plain[i];
            }
        }
        Cow::Owned(out)
    }
}

/// A page, the model of its paper, and what counts as its background.
#[derive(Clone, Copy)]
pub struct Whole<'a> {
    pub img: &'a Image,
    pub model: &'a PaperModel,
    pub backdrop: &'a Backdrop,
}

pub struct Sheet<'a> {
    pub img: &'a Image,
    pub model: &'a PaperModel,
    /// The part of the page.
    pub frame: Bounds,
    pub w: usize,
    pub h: usize,
    /// Pixels relative to the background (background = 255).
    pub rel: Vec<u32>,
    /// Darkness relative to the background, by the darkest channel.
    pub dark: Vec<u8>,
    /// Median darkness of the blank background, and the darkness from which a pixel is ink.
    pub base: u8,
    pub level: f64,
    /// Longest side of the whole page.
    pub side: f64,
    /// `Backdrop::fills`
    pub fills: Vec<u8>,
}

impl<'a> Sheet<'a> {
    /// `area` (≠ 0 inside what is to go, one byte per pixel of the frame): a dark patch that it covers, a blot, a sticker, a black box, is not
    /// background, however large it is.
    pub fn of(page: Whole<'a>, frame: Bounds, area: Option<&[u8]>) -> Self {
        let Whole { img, model, backdrop } = page;
        let (w, h) = (frame.width(), frame.height());
        let back = area.map_or(Cow::Borrowed(backdrop), |area| backdrop.uncovered(img, model, frame, area));
        let mut rel = vec![0u32; w * h];
        let mut divider = Divider::new(img, &back.gain);
        for (k, row) in rel.chunks_exact_mut(w).enumerate() {
            let y = k + frame.y0;
            if k == 0 || y.is_multiple_of(divider.group) {
                divider.prepare(y, frame.x0, frame.x1);
            }
            divider.pixels(y, frame.x0, row);
        }
        let dark: Vec<u8> = rel.iter().map(|&p| 255 - red(p).min(green(p)).min(blue(p)) as u8).collect();
        let mut hist = [0usize; 256];
        for &d in &dark {
            hist[d as usize] += 1;
        }
        // blank background: the peak of light values; its spread upwards is noise
        let blank: usize = hist[..48].iter().sum();
        let at = |q: f64| {
            let mut acc = 0;
            let reached = |n: &usize| {
                acc += n;
                acc as f64 >= q * blank as f64
            };
            hist[..48].iter().position(reached).unwrap_or(0) as f64
        };
        let base = at(0.5);
        let level = clamp(base + (3.5 * (at(0.8) - base)).max(9.0), 10.0, 48.0);
        let fills = match back {
            Cow::Borrowed(back) => back.fills.clone(),
            Cow::Owned(back) => back.fills,
        };
        Self { img, model, frame, w, h, rel, dark, base: base as u8, level, side: img.long_side() as f64, fills }
    }

    /// The level as whole number: a pixel is ink when it is at least that dark.
    pub fn ink(&self) -> u8 {
        self.level.ceil() as u8
    }

    /// The colour of a pixel of the page.
    fn pixel(&self, x: usize, y: usize) -> u32 {
        self.img.px[(y + self.frame.y0) * self.img.width + x + self.frame.x0]
    }

    /// Row and column of the paper model's cell that each row and column of the sheet lies in.
    pub fn cells(&self) -> (Vec<usize>, Vec<usize>) {
        let of = |n: usize, start: usize, cells: usize, size: usize| {
            (0..n).map(|v| ((((v + start) as f64 + 0.5) * cells as f64) / size as f64).floor().min(cells as f64 - 1.0) as usize).collect()
        };
        (of(self.h, self.frame.y0, self.model.gh, self.img.height), of(self.w, self.frame.x0, self.model.gw, self.img.width))
    }

    /// Blank pixels (1): no ink within `r` pixels and outside `hole`.
    fn blank(&self, hole: &[u8], r: usize) -> Vec<u8> {
        let level = self.ink();
        let ink: Vec<u8> = self.dark.iter().map(|&d| u8::from(d >= level)).collect();
        dilate(&ink, self.w, r, r).iter().zip(hole).map(|(&near, &hole)| u8::from(near == 0 && hole == 0)).collect()
    }
}

/// The colour of blank background everywhere on the sheet, on a grid of 4-pixel cells.
struct Ground {
    gw: usize,
    gh: usize,
    rgb: Vec<[f32; 3]>,
}

const CELL: usize = 4;

impl Ground {
    /// From the pixels where `blank` is 1, interpolated smoothly elsewhere. None when there are none.
    fn under(s: &Sheet, blank: &[u8]) -> Option<Self> {
        let (gw, gh) = (s.w.div_ceil(CELL), s.h.div_ceil(CELL));
        let mut rgb = vec![[0f32; 3]; gw * gh];
        let mut count = vec![0u8; gw * gh];
        for y in 0..s.h {
            for (x, _) in blank[y * s.w..(y + 1) * s.w].iter().enumerate().filter(|(_, b)| **b != 0) {
                let c = y / CELL * gw + x / CELL;
                let p = s.pixel(x, y);
                for (sum, v) in rgb[c].iter_mut().zip([red(p), green(p), blue(p)]) {
                    *sum += v as f32;
                }
                count[c] += 1;
            }
        }
        for (sum, n) in rgb.iter_mut().zip(&mut count) {
            if *n < 5 {
                *n = 0;
                continue;
            }
            *sum = sum.map(|v| (v as f64 / *n as f64) as f32);
            *n = 1;
        }
        if !fill_unknown(&mut rgb, &count, gw, gh) {
            return None;
        }
        // a few pixels per cell are still noisy: smooth (1 2 1)², twice where the colour is made up
        let once = smooth(&rgb, gw, gh);
        let rgb = if count.contains(&0) {
            let twice = smooth(&once, gw, gh);
            once.iter().zip(&twice).zip(&count).map(|((a, b), known)| if *known == 0 { *b } else { *a }).collect()
        } else {
            once
        };
        Some(Self { gw, gh, rgb })
    }

    /// At pixel (x, y) of the sheet.
    fn at(&self, x: usize, y: usize) -> [f32; 3] {
        let place = |v: usize, n: usize| {
            let u = clamp((v as f64 + 0.5) / CELL as f64 - 0.5, 0.0, n as f64 - 1.0);
            let a = u as usize;
            (a, (a + 1).min(n - 1), u - a as f64)
        };
        let ((x0, x1, fx), (y0, y1, fy)) = (place(x, self.gw), place(y, self.gh));
        let [a, b, c, d] = [(y0, x0), (y0, x1), (y1, x0), (y1, x1)].map(|(y, x)| self.rgb[y * self.gw + x]);
        std::array::from_fn(|k| {
            let [a, b, c, d] = [a[k], b[k], c[k], d[k]].map(f64::from);
            let (t, u) = (a + (b - a) * fx, c + (d - c) * fx);
            (t + (u - t) * fy) as f32
        })
    }
}

fn smooth(p: &[[f32; 3]], w: usize, h: usize) -> Vec<[f32; 3]> {
    let mean = |a: [f32; 3], b: [f32; 3], c: [f32; 3]| -> [f32; 3] {
        std::array::from_fn(|k| (0.25 * (a[k] as f64 + 2.0 * b[k] as f64 + c[k] as f64)) as f32)
    };
    let mut t = Vec::with_capacity(p.len());
    for row in p.chunks_exact(w) {
        t.extend((0..w).map(|x| mean(row[x.saturating_sub(1)], row[x], row[(x + 1).min(w - 1)])));
    }
    let mut out = Vec::with_capacity(p.len());
    for y in 0..h {
        let row = |y: usize| &t[y * w..(y + 1) * w];
        let (up, own, down) = (row(y.saturating_sub(1)), row(y), row((y + 1).min(h - 1)));
        out.extend((0..w).map(|x| mean(up[x], own[x], down[x])));
    }
    out
}

/// Grain: what the camera, the paper and JPEG add to the smooth background, taken from the blank blocks closest to the hole and dealt out
/// in small randomly placed pieces, so that nothing repeats.
struct Grain {
    blocks: Vec<Vec<i16>>,
}

/// Side of these blocks.
const BLOCK: usize = 24;

impl Grain {
    /// `cx`, `cy`: the middle of the hole.
    fn of(s: &Sheet, ground: &Ground, blank: &[u8], cx: f64, cy: f64) -> Self {
        let (w, h) = (s.w, s.h);
        // blank blocks on a lattice of 8 pixels, by how many of the rows that end there are blank all along
        let mut spots: Vec<(f64, usize, usize)> = Vec::new();
        for y in (0..(h + 1).saturating_sub(BLOCK)).step_by(8) {
            for x in (0..(w + 1).saturating_sub(BLOCK)).step_by(8) {
                if (y..y + BLOCK).all(|y| blank[y * w + x..][..BLOCK].iter().fold(1, |a, b| a & b) != 0) {
                    let half = BLOCK as f64 / 2.0;
                    spots.push(((x as f64 + half - cx).abs() + (y as f64 + half - cy).abs(), x, y));
                }
            }
        }
        sort::by(&mut spots, |s| s.0);
        let mut taken: Vec<(usize, usize)> = Vec::new();
        for (_, x, y) in spots {
            if taken.len() >= 12 {
                break;
            }
            if !taken.iter().any(|(a, b)| a.abs_diff(x) < BLOCK && b.abs_diff(y) < BLOCK) {
                taken.push((x, y));
            }
        }
        let block = |(x0, y0): (usize, usize)| {
            let mut block = Vec::with_capacity(3 * BLOCK * BLOCK); // 4 fractional bits
            let mut mean = [0.0; 3];
            for y in y0..y0 + BLOCK {
                for x in x0..x0 + BLOCK {
                    let p = s.pixel(x, y);
                    for ((mean, v), g) in mean.iter_mut().zip([red(p), green(p), blue(p)]).zip(ground.at(x, y)) {
                        let d = 16.0 * (v as f64 - g as f64);
                        block.push(clamp(d, -640.0, 640.0) as i16);
                        *mean += d / (BLOCK * BLOCK) as f64;
                    }
                }
            }
            for (k, v) in block.iter_mut().enumerate() {
                *v = (*v as f64 - mean[k % 3]) as i16;
            }
            block
        };
        Self { blocks: taken.into_iter().map(block).collect() }
    }

    /// Adds the grain of pixel (x, y).
    fn add(&self, x: usize, y: usize, rgb: &mut [f32; 3]) {
        if self.blocks.is_empty() {
            return;
        }
        // 12-pixel pieces, each from a random place (and mirrored at random) in one of the blocks
        let mut r = ((x / 12) as u32).wrapping_mul(0x2545_f491) ^ ((y / 12) as u32).wrapping_mul(0x6c8e_9cf5);
        r = (r ^ (r >> 15)).wrapping_mul(0x2c1b_3c6d);
        r ^= r >> 13;
        let block = &self.blocks[(r >> 4) as usize % self.blocks.len()];
        let place = |v: usize, shift: u32, mirrored: bool| {
            let u = v % 12 + (r >> shift) as usize % (BLOCK - 11);
            if mirrored { BLOCK - 1 - u } else { u }
        };
        let k = 3 * (place(y, 18, r & 2 != 0) * BLOCK + place(x, 12, r & 1 != 0));
        for (v, g) in rgb.iter_mut().zip(&block[k..k + 3]) {
            *v = (*v as f64 + *g as f64 / 16.0) as f32;
        }
    }
}

/// Pixels on each side of a rule's centre that belong to it (with its soft edge).
fn reach_of(r: &Rule) -> usize {
    (r.thick / 2.0 + 1.5).ceil() as usize
}

/// Colours across a rule relative to the paper, in quarter pixels from `reach` before its centre on: what it looks like where nothing
/// touches it.
fn profile_of(s: &Sheet, rule: &Rule, hole: &[u8]) -> Vec<[f32; 3]> {
    let reach = reach_of(rule) as isize;
    let bins = 8 * reach as usize + 1;
    let mut sum = vec![[0f64; 3]; bins];
    let mut count = vec![0usize; bins];
    let level = s.ink();
    let (along, across, breadth) = if rule.horizontal { (1, s.w as isize, s.h) } else { (s.w as isize, 1, s.w) };
    // (a rule that was drawn on may end outside)
    let in_hole = |i: isize| hole.get(i as usize).is_some_and(|&h| h != 0);
    let is_light = |i: isize| s.dark.get(i as usize).is_some_and(|&d| d < level);
    let mut take = |strict: bool| {
        for t in rule.from..=rule.to {
            let c = rule.at(t as f64);
            let m = round(c) as isize;
            if m - reach - 1 < 0 || m + reach + 1 >= breadth as isize {
                continue;
            }
            let i = m * across + t as isize * along;
            let is_free = |d: isize| [i - d * across, i + d * across].iter().all(|&i| is_light(i) && !in_hole(i));
            if in_hole(i) || (strict && !(is_free(reach) && is_free(reach + 1))) {
                continue;
            }
            for d in -reach..=reach {
                let q = round(4.0 * ((m + d) as f64 - c)) + 4.0 * reach as f64;
                if q < 0.0 || q >= bins as f64 {
                    continue;
                }
                let (q, p) = (q as usize, s.rel.get((i + d * across) as usize).copied().unwrap_or(0));
                sum[q] = [sum[q][0] + red(p) as f64, sum[q][1] + green(p) as f64, sum[q][2] + blue(p) as f64];
                count[q] += 1;
            }
        }
        count.iter().sum::<usize>()
    };
    if (take(true) as f64) < 12.0 * bins as f64 * 0.25 {
        take(false);
    }
    let known: Vec<usize> = (0..bins).filter(|&q| count[q] > 0).collect();
    let (Some(&first), Some(&last)) = (known.first(), known.last()) else { return vec![[255.0; 3]; bins] };
    let of = |q: usize, c: usize| sum[q][c] / count[q] as f64;
    (0..bins)
        .map(|q| {
            // nearest measured bins on both sides
            let a = known.iter().rev().copied().find(|&k| k <= q).unwrap_or(first);
            let b = known.iter().copied().find(|&k| k >= q).unwrap_or(last);
            let f = if b > a { clamp((q as f64 - a as f64) / (b - a) as f64, 0.0, 1.0) } else { 0.0 };
            std::array::from_fn(|c| (of(a, c) * (1.0 - f) + of(b, c) * f) as f32)
        })
        .collect()
}

/// Fills the hole (≠ 0) with paper: colour, grain and the rules that run through; written to `out` (the whole page). A soft seam of one
/// pixel hides the edge. False when no blank paper is left to take it from.
pub fn fill_with_paper(s: &Sheet, hole: &[u8], rules: &[Rule], out: &mut [u32]) -> bool {
    let (w, h) = (s.w, s.h);
    let blank = s.blank(hole, clamp(round(s.side / 1200.0), 1.0, 3.0) as usize);
    let Some(ground) = Ground::under(s, &blank) else { return false };
    let (mut sx, mut sy, mut m) = (0, 0, 0);
    for (i, _) in hole.iter().enumerate().filter(|(_, v)| **v != 0) {
        (sx, sy, m) = (sx + i % w, sy + i / w, m + 1);
    }
    if m == 0 {
        return true;
    }
    let grain = Grain::of(s, &ground, &blank, sx as f64 / m as f64, sy as f64 / m as f64);
    // rules: which one (if any) decides the colour of a pixel, by darkness
    let seam = dilate(hole, w, 1, 1);
    let mut lines: Vec<(usize, [f64; 3])> = Vec::new();
    for rule in rules {
        let mut profile = None;
        let (along, across, length, breadth) = if rule.horizontal { (1, w, w, h) } else { (w, 1, h, w) };
        let reach = reach_of(rule) as f64;
        for t in rule.within(length) {
            let c = rule.at(t as f64);
            let (first, last) = ((c - reach).ceil().max(0.0), (breadth as f64 - 1.0).min((c + reach).floor()));
            let mut y = first;
            while y <= last {
                let i = y as usize * across + t * along;
                if seam[i] != 0 {
                    let profile: &Vec<[f32; 3]> = profile.get_or_insert_with(|| profile_of(s, rule, hole));
                    let u = clamp(4.0 * (y - c) + 4.0 * reach, 0.0, 8.0 * reach);
                    let a = u as usize;
                    let b = (a + 1).min(8 * reach as usize);
                    let of = |k: usize| {
                        let (a, b) = (profile[a][k] as f64, profile[b][k] as f64);
                        a + (b - a) * (u - u.floor())
                    };
                    lines.push((i, [of(0), of(1), of(2)]));
                }
                y += 1.0;
            }
        }
    }
    sort::by(&mut lines, |l| l.0 as f64);
    let mut lines = lines.into_iter().peekable();
    // (the profile is relative to the paper *model*; the ground measured here differs by its offset)
    let white = 255.0 - s.base as f64;
    for (i, _) in seam.iter().enumerate().filter(|(_, v)| **v != 0) {
        let (x, y) = (i % w, i / w);
        let mut rgb = ground.at(x, y);
        let mut line = [f64::INFINITY; 3];
        while let Some((_, own)) = lines.next_if(|l| l.0 == i) {
            line = [line[0].min(own[0]), line[1].min(own[1]), line[2].min(own[2])];
        }
        if line[0].is_finite() {
            for (v, l) in rgb.iter_mut().zip(line) {
                *v = (*v as f64 * (l / white).min(1.0)) as f32;
            }
        }
        grain.add(x, y, &mut rgb);
        let p = s.pixel(x, y);
        let f = if hole[i] != 0 { 1.0 } else { 0.5 };
        let mix = |own: u32, new: f32| clamp(round(own as f64 + (new as f64 - own as f64) * f), 0.0, 255.0) as u32;
        out[(y + s.frame.y0) * s.img.width + x + s.frame.x0] = pack(p, mix(red(p), rgb[0]), mix(green(p), rgb[1]), mix(blue(p), rgb[2]));
    }
    true
}
