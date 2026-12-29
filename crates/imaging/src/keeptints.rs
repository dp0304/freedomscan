//! Pale printed tints (the pink heads of a table, an orange frame, a highlighter's line) on a photographed screen.
//!
//! What takes a screen's pattern off a page works on a small window at a time and sees no difference between a broad band of the pattern and a
//! pale tint: it spreads and weakens both, and the paper is evened out over them. So the tints are looked for on the page as it was.
//!
//! In 4 × 4 px blocks of the measuring copy: a tint is an area whose colour, averaged over the pattern, differs from the paper around it by
//! more than the paper does from itself. Its edge lies where the colour is half of that.
use std::f64::consts::PI;

use crate::components::{Bounds, connected_runs};
use crate::image::Image;
use crate::morph::{dilate, erode};
use crate::num::{blue, clamp, hypot, middle, red};
use crate::plane::gauss_from_boxes;
use crate::waves::luma256;

pub const BLOCK: usize = 4;
/// Only pixels at least this bright against the brightest around tell of a tint: print is darker.
const LIGHT: f64 = 0.7;
/// The paper around, in blocks.
const AROUND: f64 = 24.0;
/// A tint differs from the paper by at least this many levels of colour.
const LEAST: f64 = 6.0;
/// Stripes and dots of a pattern lie at most twice as many blocks apart.
const GAP: usize = 3;
/// No side of an area shorter than this many blocks.
const SPOT: usize = 9;

pub struct Tints {
    /// Blocks across and down.
    pub w: usize,
    pub h: usize,
    /// How much of each block is tinted, 0 … 1.
    pub share: Vec<f32>,
}

/// Sums over the blocks: pixels, and how much red and blue they have beyond their brightness.
struct Sums([Vec<f32>; 3]);

fn smooth(t: f64) -> f64 {
    let c = clamp(t, 0.0, 1.0);
    c * c * (3.0 - 2.0 * c)
}

/// The brightest pixels around each block.
fn light_of(img: &Image, w: usize, h: usize) -> Vec<u8> {
    let mut top = vec![0u8; w * h];
    for (y, row) in img.px.chunks_exact(img.width).enumerate() {
        let top = &mut top[y / BLOCK * w..][..w];
        for (px, top) in row.chunks(BLOCK).zip(top) {
            *top = px.iter().fold(*top, |t, &p| t.max((luma256(p) >> 8) as u8));
        }
    }
    erode(&dilate(&top, w, 8, 8), w, 8, 8)
}

impl Sums {
    /// Of `img`, for paper at full white; only where `page` is light.
    fn of(page: &Image, light: &[u8], img: &Image, w: usize) -> Self {
        let mut sums = [0, 1, 2].map(|_| vec![0f32; light.len()]);
        let rows = page.px.chunks_exact(page.width).zip(img.px.chunks_exact(page.width));
        for (y, (own, other)) in rows.enumerate() {
            let o = y / BLOCK * w;
            for (i, (own, other)) in (o..).zip(own.chunks(BLOCK).zip(other.chunks(BLOCK))) {
                if light[i] <= 40 {
                    continue;
                }
                let least = LIGHT * 256.0 * light[i] as f64;
                for (&p, &e) in own.iter().zip(other) {
                    if luma256(p) as f64 <= least {
                        continue;
                    }
                    let l = luma256(e) as f64 / 256.0;
                    sums[0][i] += 1.0;
                    sums[1][i] = (sums[1][i] as f64 + (red(e) as f64 - l)) as f32;
                    sums[2][i] = (sums[2][i] as f64 + (blue(e) as f64 - l)) as f32;
                }
            }
        }
        for i in 0..light.len() {
            if sums[0][i] < 3.0 {
                // (print, or its edges)
                sums.iter_mut().for_each(|s| s[i] = 0.0);
                continue;
            }
            let k = 255.0 / light[i] as f64;
            for s in &mut sums[1..] {
                s[i] = (s[i] as f64 * k) as f32;
            }
        }
        Self(sums)
    }

    /// Averages of the colour over σ = `sigma` blocks: sums of weights, red and blue.
    fn mean(&self, share: Option<&[f32]>, sigma: f64, w: usize, h: usize) -> [Vec<f32>; 3] {
        let [c, mut r, mut b] = [0, 1, 2].map(|k: usize| match share {
            Some(share) => gauss_from_boxes(&self.0[k].iter().zip(share).map(|(v, s)| v * s).collect::<Vec<_>>(), w, h, sigma),
            None => gauss_from_boxes(&self.0[k], w, h, sigma),
        });
        for (i, &c) in c.iter().enumerate() {
            let k = if c as f64 > 1e-2 { 1.0 / c as f64 } else { 0.0 };
            r[i] = (r[i] as f64 * k) as f32;
            b[i] = (b[i] as f64 * k) as f32;
        }
        [c, r, b]
    }
}

/// The tints of a page (its measuring copy) that lies under a pattern of the given period (px); None without any.
pub fn printed_tints(page: &Image, period: f64) -> Option<Tints> {
    let (w, h) = (page.width.div_ceil(BLOCK), page.height.div_ceil(BLOCK));
    if w < 40 || h < 40 {
        return None;
    }
    let n = w * h;
    let sums = Sums::of(page, &light_of(page, w, h), page, w);
    // broad enough for the pattern to cancel out, and as fine as it may be
    let wide = clamp(period / 8.0, 2.0, 5.0);
    let [bw, br, bb] = sums.mean(None, wide, w, h);
    let [fw, fr, fb] = sums.mean(None, f64::max(0.8, wide / 3.0), w, h);
    let mut paper = vec![1f32; n];
    let mut far = vec![0f32; n];
    let (mut pr, mut pb) = (Vec::new(), Vec::new());
    let mut limit = LEAST;
    for _ in 0..3 {
        [_, pr, pb] = sums.mean(Some(&paper), AROUND, w, h);
        let mut typical: Vec<f64> = Vec::new();
        for i in 0..n {
            let away = || hypot(br[i] as f64 - pr[i] as f64, bb[i] as f64 - pb[i] as f64) as f32;
            far[i] = if bw[i] > 0.5 { away() } else { 0.0 };
            if sums.0[0][i] >= 8.0 && paper[i] > 0.5 && i % 7 == 0 {
                typical.push(far[i] as f64);
            }
        }
        if typical.len() < 50 {
            return None;
        }
        limit = f64::max(LEAST, 3.0 * middle(&mut typical));
        for (p, &far) in paper.iter_mut().zip(&far) {
            *p = (1.0 - smooth((far as f64 - 0.6 * limit) / (0.4 * limit))) as f32;
        }
    }
    let r = wide.ceil() as usize;
    let strongest = dilate(&far.iter().map(|&v| v.min(255.0) as u8).collect::<Vec<_>>(), w, r, r);
    let known = |i: usize| fw[i] as f64 >= 1e-2;
    let fine = |own: &[f32], paper: &[f32]| -> Vec<f32> { (0..n).map(|i| if known(i) { own[i] - paper[i] } else { 0.0 }).collect() };
    let broad = |own: &[f32], paper: &[f32]| -> Vec<f32> { own.iter().zip(paper).map(|(v, p)| v - p).collect() };
    let other = opposite([&fine(&fr, &pr), &fine(&fb, &pb)], [&broad(&br, &pr), &broad(&bb, &pb)], w, h);
    let mut share = vec![0f32; n];
    for i in 0..n {
        let m = strongest[i] as f64;
        if m < limit || far[i] == 0.0 || !known(i) {
            continue;
        }
        let [fr, fb, br, bb, pr, pb] = [&fr, &fb, &br, &bb, &pr, &pb].map(|v| v[i] as f64);
        let along = ((fr - pr) * (br - pr) + (fb - pb) * (bb - pb)) / far[i] as f64;
        share[i] = (smooth((m - limit) / (0.3 * limit)) * smooth((along / m - 0.35) / 0.3) * smooth((0.2 - other[i] as f64) / 0.12)) as f32;
    }
    only_areas(&mut share, &sums.0[0], w, h).then_some(Tints { w, h, share })
}

/// Drops what is no printed area (in place): stripes and dots close to each other, and single spots. Whether anything is left.
fn only_areas(share: &mut [f32], count: &[f32], w: usize, h: usize) -> bool {
    let tinted = |v: f32| v as f64 > 0.4;
    let mask: Vec<u8> = share.iter().map(|&v| if tinted(v) { 255 } else { 0 }).collect();
    let closed = erode(&dilate(&mask, w, GAP, GAP), w, GAP, GAP);
    // (print tells nothing)
    let told = |m: &[u8]| -> Vec<f32> { m.iter().zip(count).map(|(&m, &c)| if m != 0 && c != 0.0 { 1.0 } else { 0.0 }).collect() };
    let [a, b] = [&mask, &closed].map(|m| gauss_from_boxes(&told(m), w, h, GAP as f64));
    for (i, s) in share.iter_mut().enumerate() {
        let k = if b[i] as f64 > 1e-3 { smooth((a[i] as f64 / b[i] as f64 - 0.65) / 0.15) } else { 0.0 };
        *s = (*s as f64 * k) as f32;
    }
    let grown = dilate(&share.iter().map(|&v| u8::from(tinted(v))).collect::<Vec<_>>(), w, 1, 1);
    let runs = connected_runs(&grown, w, h, true);
    let mut bounds: Vec<Bounds> = (0..=runs.count).map(|_| Bounds::none(w, h)).collect();
    for (c, y, from, to) in runs.iter() {
        bounds[c].add(y, from, to);
    }
    let mut keep = vec![false; w * h];
    let mut some = false;
    for (c, y, from, to) in runs.iter() {
        if bounds[c].width().max(bounds[c].height()) > SPOT {
            keep[y * w + from..y * w + to].fill(true);
            some = true;
        }
    }
    share.iter_mut().zip(keep).filter(|(_, keep)| !keep).for_each(|(s, _)| *s = 0.0);
    some
}

/// How much of the colour around a block is the opposite of its own (`own`, red and blue: differences from the paper; `broad`: averaged, for
/// the direction), against what is like it: next to 0 around a tint on paper, 1 among a pattern's bands.
fn opposite(own: [&[f32]; 2], broad: [&[f32]; 2], w: usize, h: usize) -> Vec<f32> {
    const AXES: usize = 4;
    let n = w * h;
    let mut out = vec![0f32; n];
    let steep = libm::tan(PI / (2.0 * AXES as f64));
    for k in 0..AXES {
        let angle = (PI * k as f64) / AXES as f64;
        let (cos, sin) = (libm::cos(angle), libm::sin(angle));
        let (mut plus, mut minus) = (vec![0f32; n], vec![0f32; n]);
        for i in 0..n {
            let v = cos * own[0][i] as f64 + sin * own[1][i] as f64;
            (if v > 0.0 { &mut plus } else { &mut minus })[i] = (v * v) as f32;
        }
        let [p, m] = [&plus, &minus].map(|v| gauss_from_boxes(v, w, h, 6.0));
        for i in 0..n {
            let (r, b) = (broad[0][i] as f64, broad[1][i] as f64);
            let (along, across) = (cos * r + sin * b, cos * b - sin * r);
            if across.abs() > along.abs() * steep + 1e-6 {
                continue;
            }
            let (p, m) = (p[i] as f64, m[i] as f64);
            out[i] = if along > 0.0 { m / f64::max(1e-3, p) } else { p / f64::max(1e-3, m) } as f32;
        }
    }
    out
}

impl Tints {
    /// What the tints lost on the way from `before` to `after` (measuring copies) against the paper around them: planes to add to red − luma
    /// and blue − luma where a pixel is as bright as paper, by the tints' share.
    pub fn lost_colour(&self, before: &Image, after: &Image) -> [Vec<f32>; 2] {
        let Self { w, h, share } = self;
        let light = light_of(before, *w, *h);
        let paper: Vec<f32> = share.iter().map(|&v| 1.0 - v).collect();
        let [was, is] = [before, after].map(|img| {
            let sums = Sums::of(before, &light, img, *w);
            let [_, pr, pb] = sums.mean(Some(&paper), AROUND, *w, *h);
            let [_, r, b] = sums.mean(Some(share), 2.0, *w, *h);
            [(r, pr), (b, pb)]
                .map(|(own, paper)| own.iter().zip(&paper).map(|(&v, &p)| if v != 0.0 { v - p } else { 0.0 }).collect::<Vec<f32>>())
        });
        [0, 1].map(|c: usize| (0..share.len()).map(|i| (share[i] as f64 * (was[c][i] as f64 - is[c][i] as f64)) as f32).collect())
    }
}
