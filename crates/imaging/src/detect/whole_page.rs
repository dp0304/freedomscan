//! Is the picture the page already: a screenshot, a scan from another app, a page somebody cut before? Then the outline that
//! was found is a thing on the page (a table, a portrait, a framed block), and cutting along it would throw the rest away.
//!
//! Told by three signs together: the rim of the picture is paper all the way round, there is print outside the outline, and
//! the outline is faint or has no perspective. A page on a plain white table has the first sign, and rarely another.
use crate::channel::histogram;
use crate::components::connected_runs;
use crate::geometry::{dist, interior_angles, point_in_convex};
use crate::image::{Point, Quad};
use crate::morph::dilate;
use crate::num::round;

/// Pieces of the rim that are looked at, on every side.
const PIECES: usize = 14;

/// Is the rim of the picture smooth, light and of one tone, all the way round? `closed`: luma without letters and lines.
pub fn is_paper_rim(closed: &[u8], chroma: &[u8], w: usize, h: usize) -> bool {
    let deep = round(0.02 * w.min(h) as f64).max(4.0) as usize;
    let mut tones: Vec<i32> = Vec::with_capacity(4 * PIECES);
    let mut colours: Vec<i32> = Vec::with_capacity(4 * PIECES);
    let mut smooth = 0;
    let mut piece = |x0: usize, y0: usize, x1: usize, y1: usize| {
        let (mut bins, mut hue) = ([0u32; 256], [0u32; 256]);
        for y in y0..y1 {
            for i in y * w + x0..y * w + x1 {
                bins[closed[i] as usize] += 1;
                hue[chroma[i] as usize] += 1;
            }
        }
        let n = ((y1 - y0) * (x1 - x0)) as u32;
        let middle = |bins: &[u32; 256]| {
            let (mut v, mut seen) = (0, bins[0]);
            while seen * 2 < n && v < 255 {
                v += 1;
                seen += bins[v];
            }
            v
        };
        let m = middle(&bins);
        let near: u32 = bins[m.saturating_sub(9)..=(m + 9).min(255)].iter().sum();
        smooth += i32::from(near as f64 >= 0.92 * n as f64);
        tones.push(m as i32);
        colours.push(middle(&hue) as i32);
    };
    // clockwise: neighbours in the list are neighbours in the picture
    let at = |i: usize, size: usize| round(1.0 + (size as f64 - 2.0) * i as f64 / PIECES as f64) as usize;
    for i in 0..PIECES {
        piece(at(i, w), 1, at(i + 1, w), 1 + deep);
    }
    for i in 0..PIECES {
        piece(w - 1 - deep, at(i, h), w - 1, at(i + 1, h));
    }
    for i in (0..PIECES).rev() {
        piece(at(i, w), h - 1 - deep, at(i + 1, w), h - 1);
    }
    for i in (0..PIECES).rev() {
        piece(1, at(i, h), 1 + deep, at(i + 1, h));
    }
    let all = tones.len();
    let steps = (0..all).filter(|&i| (tones[i] - tones[(i + 1) % all]).abs() > 10).count();
    let span = |v: &[i32]| v.iter().fold((i32::MAX, i32::MIN), |(lo, hi), &v| (lo.min(v), hi.max(v)));
    let ((lo, hi), (cool, warm)) = (span(&tones), span(&colours));
    // the two pieces at every corner may show what lies behind the round corner of a card
    smooth >= all as i32 - 10 && steps as f64 <= 0.08 * all as f64 && lo >= 110 && lo as f64 >= 0.62 * hi as f64 && warm - cool <= 26
}

/// Paper is at least so light, against the lightest part of the picture. A shadow on it may be darker.
const PAPER: f64 = 0.62;

/// The level that a tenth of the picture reaches.
fn lightest(closed: &[u8]) -> usize {
    let bins = histogram(closed, None);
    let (mut v, mut seen) = (255, bins[255] as usize);
    while seen * 10 < closed.len() && v > 0 {
        v -= 1;
        seen += bins[v] as usize;
    }
    v
}

/// Letters and other small print of the picture: the middle of each.
pub struct Print {
    pub at: Vec<Point>,
}

/// Print is so much darker than its ground, and than the grain of it: granite and coarse cloth are full of dark specks.
const INK: f64 = 28.0;
const GRAIN: f64 = 2.5;
const BLOCK: usize = 24;

/// What is dark on paper, which is about as light as the lightest part of the picture: the grain of a wooden desk is no print.
fn ink_of(luma: &[u8], closed: &[u8], w: usize, h: usize) -> Vec<u8> {
    let ground = PAPER * lightest(closed) as f64;
    let (across, down) = (w.div_ceil(BLOCK), h.div_ceil(BLOCK));
    // the grain of a place: how much darker than the lightest spots around it the middle one of its pixels is
    let mut grain = vec![0u8; across * down];
    for v in 0..down {
        for u in 0..across {
            let mut bins = [0u32; 256];
            let mut n = 0;
            for y in v * BLOCK..((v + 1) * BLOCK).min(h) {
                let row = y * w + u * BLOCK..y * w + ((u + 1) * BLOCK).min(w);
                for (c, l) in closed[row.clone()].iter().zip(&luma[row]) {
                    bins[(c - l) as usize] += 1;
                    n += 1;
                }
            }
            let (mut g, mut seen) = (0, bins[0]);
            while seen * 2 < n {
                g += 1;
                seen += bins[g];
            }
            grain[v * across + u] = g as u8;
        }
    }
    // a place at the edge of a page is half desk: the coarsest of its neighbours counts
    let coarse = dilate(&grain, across, 1, 1);
    let mut ink = vec![0u8; w * h];
    for y in 0..h {
        for u in 0..across {
            let least = (GRAIN * coarse[y / BLOCK * across + u] as f64).max(INK);
            for i in y * w + u * BLOCK..y * w + ((u + 1) * BLOCK).min(w) {
                ink[i] = u8::from(closed[i] as f64 >= ground && (closed[i] - luma[i]) as f64 >= least);
            }
        }
    }
    ink
}

/// The small print of a picture.
pub fn print_of(luma: &[u8], closed: &[u8], w: usize, h: usize) -> Print {
    let runs = connected_runs(&ink_of(luma, closed, w, h), w, h, true);
    let mut size = vec![0usize; runs.count + 1];
    let mut boxes = vec![crate::components::Bounds::none(w, h); runs.count + 1];
    for (c, y, a, b) in runs.iter() {
        size[c] += b - a;
        boxes[c].add(y, a, b);
    }
    let most = 0.09 * w.max(h) as f64;
    let at = size
        .iter()
        .zip(&boxes)
        .skip(1)
        .filter(|(size, b)| **size >= 4 && b.height() >= 2 && b.height() as f64 <= most && b.width() as f64 <= 3.0 * most)
        .map(|(_, b)| Point { x: (b.x0 + b.x1 - 1) as f64 / 2.0, y: (b.y0 + b.y1 - 1) as f64 / 2.0 })
        .collect();
    Print { at }
}

impl Print {
    /// How much of the print lies outside `q`, and inside `within` when that is given.
    pub fn outside(&self, q: Option<&Quad>, within: Option<&Quad>) -> usize {
        let count =
            |p: &&Point| q.is_none_or(|q| !point_in_convex(**p, q, 0.0)) && within.is_none_or(|within| point_in_convex(**p, within, 0.0));
        self.at.iter().filter(count).count()
    }
}

/// No perspective and square corners, up to what a scanner's feed or a hand with scissors does.
pub fn is_square(q: &Quad) -> bool {
    let [top, right, bottom, left] = std::array::from_fn(|i| dist(q[i], q[(i + 1) % 4]));
    let near = |a: f64, b: f64| (a - b).abs() <= 2.5 + 0.012 * a.max(b);
    near(top, bottom) && near(left, right) && interior_angles(q).iter().all(|a| (a - 90.0).abs() <= 1.6)
}
