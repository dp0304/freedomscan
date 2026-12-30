//! The history a JPEG leaves in the pixels. Saving rounds the coefficients of every 8×8 block to multiples of a step, and decoded pixels
//! still show it, even after the picture was saved again with finer steps. A piece that was pasted or drawn later doesn't fit: its values lie
//! anywhere.
use std::f64::consts::PI;

use crate::dct::{Coefficients, block_at};
use crate::image::Image;
use crate::num::{clamp, luma_of, median, round};
use crate::sort;
use crate::trig;

/// Coefficients looked at: the coarse ones, which are seldom rounded to nothing.
const LOW: [usize; 20] = [1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40];
const N: usize = LOW.len();

/// Brightness as JPEG computes it, not rounded: rounding would blur the lattice.
pub struct Plane {
    pub w: usize,
    pub h: usize,
    pub px: Vec<f32>,
}

impl Plane {
    pub fn of(img: &Image) -> Self {
        Self { w: img.width, h: img.height, px: img.px.iter().map(|&p| luma_of(p) as f32).collect() }
    }

    /// The coefficients in `LOW` of all blocks of a grid that begins at (x, y), or of every `every`-th in both directions.
    fn coefficients(&self, x: usize, y: usize, every: usize) -> Vec<[f32; N]> {
        let (cols, rows) = ((self.w - x) / 8, (self.h - y) / 8);
        let places = (0..rows).step_by(every).flat_map(|r| (0..cols).step_by(every).map(move |c| (r, c)));
        let low = |(r, c)| {
            let b = block_at(&self.px, self.w, x + 8 * c, y + 8 * r);
            LOW.map(|k| b[k] as f32)
        };
        places.map(low).collect()
    }

    /// Every how many blocks in both directions there are about this many.
    fn every(&self, blocks: f64) -> usize {
        (((self.w * self.h) as f64 / 64.0 / blocks).sqrt() as usize).max(1)
    }
}

pub struct Lattice {
    /// Where the blocks begin: 0 … 7.
    pub x: usize,
    pub y: usize,
    /// Steps per coefficient (row by row), 0 where unknown or too fine to tell.
    pub steps: Coefficients,
    /// How sure: mean fit of the known steps, 0.35 … 1.
    pub fit: f64,
}

/// One turn of the cosine in 256 steps.
struct Wave([f64; 256]);

impl Wave {
    fn new() -> Self {
        Self(std::array::from_fn(|i| trig::cos((i as f64 * PI) / 128.0)))
    }

    /// At so many 256ths of a turn.
    fn at(&self, v: f64) -> f64 {
        self.0[((v + 0.5) as i32 & 255) as usize]
    }
}

/// Each value once, in the order they come.
fn distinct(values: impl Iterator<Item = f32>) -> Vec<f64> {
    let mut all: Vec<(f64, u32)> = values.map(f64::from).zip(0..).collect();
    sort::ranked(&mut all);
    all.dedup_by_key(|v| v.0);
    sort::by(&mut all, |v| f64::from(v.1));
    all.into_iter().map(|v| v.0).collect()
}

/// The largest step whose multiples these values are, and how well they fit, judged by the mean of cos(2π · v / step): 1 on the multiples, 0
/// when there is no relation. Values below 0.4 steps say nothing about it.
fn step_of(v: &[[f32; N]], k: usize, wave: &Wave) -> Option<(f64, f64)> {
    // (a computer draws the same thing many times: any few values would look like a rule. Once each)
    let some = distinct(v.iter().map(|b| b[k].abs()).filter(|&a| a as f64 > 0.9));
    if some.len() < 60 {
        return None;
    }
    let fits = (2..=60).filter_map(|q| {
        let q = q as f64;
        let turn = 256.0 / q;
        let (mut sum, mut n) = (0.0, 0u32);
        for &a in some.iter().filter(|a| **a >= 0.4 * q) {
            sum += wave.at(a * turn);
            n += 1;
        }
        let fit = if n > 0 { sum / n as f64 } else { 0.0 };
        (n >= 40 && fit > 0.35 && fit * ((2 * n) as f64).sqrt() > 9.0).then_some((q, fit))
    });
    let all: Vec<(f64, f64)> = fits.collect();
    let top = all.iter().fold(0.0f64, |m, a| m.max(a.1));
    all.into_iter().rfind(|a| a.1 >= 0.75 * top) // (divisors of the step fit as well)
}

fn lattice_at(v: &[[f32; N]], x: usize, y: usize, first: usize, wave: &Wave) -> Option<Lattice> {
    let mut steps = [0.0; 64];
    let (mut fit, mut known) = (0.0, 0);
    for (k, &low) in LOW.iter().enumerate().take(first) {
        if let Some(s) = step_of(v, k, wave) {
            steps[low] = s.0;
            fit += s.1;
            known += 1;
        }
    }
    (known >= 4.min(first - 1)).then_some(Lattice { x, y, steps, fit: fit / known as f64 })
}

/// The lattice of the greater part of a picture; none for pictures without one.
pub fn find_lattice(p: &Plane) -> Option<Lattice> {
    if p.w < 80 || p.h < 80 {
        return None;
    }
    let wave = Wave::new();
    let whole = |x: usize, y: usize| lattice_at(&p.coefficients(x, y, p.every(6000.0)), x, y, N, &wave);
    if let Some(here) = whole(0, 0) {
        return Some(here);
    }
    // cut to size since: the blocks begin somewhere else. The four coarsest coefficients tell where
    let places = (1..64).filter_map(|g| lattice_at(&p.coefficients(g & 7, g >> 3, p.every(1200.0)), g & 7, g >> 3, 4, &wave));
    let best = places.reduce(|a, b| if b.fit > a.fit { b } else { a })?;
    whole(best.x, best.y)
}

/// Where the blocks of the file's own table begin in a picture, and the table as it lies there.
pub struct Place {
    pub x: usize,
    pub y: usize,
    pub steps: Coefficients,
}

/// (A picture turned by its Exif orientation has rows and columns swapped, or begins with what was left over at the other end.) None if
/// these are not the pixels of the file.
pub fn place_of(p: &Plane, table: &Coefficients) -> Option<Place> {
    let wave = Wave::new();
    let every = p.every(2500.0);
    let tables = [*table, std::array::from_fn(|k| table[8 * (k & 7) + (k >> 3)])];
    let mut found = None;
    // (white grounds cut the ripples off, and little of the rule is left: 0.2. By chance it is 0.05)
    let mut best = 0.17;
    for (x, y) in [(0, 0), (p.w & 7, p.h & 7), (p.w & 7, 0), (0, p.h & 7)] {
        if best > 0.6 {
            break;
        }
        let v = p.coefficients(x, y, every);
        for steps in &tables {
            let (mut fit, mut most) = (0.0, 0.0);
            for (k, &low) in LOW.iter().enumerate() {
                let q = steps[low];
                if q < 2.0 {
                    continue;
                }
                let (mut sum, mut n) = (0.0, 0u32);
                for a in v.iter().map(|b| b[k].abs() as f64).filter(|&a| a >= 0.5 * q) {
                    sum += wave.at((a * 256.0) / q);
                    n += 1;
                }
                if n < 30 {
                    continue;
                }
                fit += sum / n as f64;
                most += libm::exp(-1.7 / (q * q)); // (as close as pixels rounded to whole numbers can come)
            }
            if most < 1.0 || fit <= best * most {
                continue;
            }
            best = fit / most;
            found = Some(Place { x, y, steps: *steps });
        }
    }
    found
}

/// Values for the blocks of a picture, or other cells of a grid.
pub struct Grid<T> {
    pub cols: usize,
    pub rows: usize,
    pub at: Vec<T>,
}

/// Per block: evidence that it shares the history (> 0) or not (< 0); 0 if nothing can be said.
pub fn agreement(p: &Plane, img: &Image, l: &Lattice) -> Grid<f32> {
    let (cols, rows) = ((p.w - l.x) / 8, (p.h - l.y) / 8);
    let v = p.coefficients(l.x, l.y, 1);
    let mut score = vec![0f32; cols * rows];
    for (k, &low) in LOW.iter().enumerate() {
        let q = l.steps[low];
        if q < 2.0 {
            continue;
        }
        let mut often = [0u32; 64 * 32]; // (how far off, in 64ths; steps go up to 60)
        let mut some = 0;
        let off = v.iter().map(|b| {
            let a = b[k].abs() as f64;
            let off = (a - q * round(a / q)).abs() as f32;
            if a > 0.5 * q {
                often[(64.0 * off as f64) as usize] += 1;
                some += 1;
            }
            off
        });
        let off: Vec<f32> = off.collect();
        // how closely the picture as a whole keeps to the multiples; the rest may lie anywhere
        let typical = if some > 40 {
            let mut left = some >> 1;
            let mid = often.iter().position(|&n| {
                left -= n as i32;
                left <= 0
            });
            (mid.unwrap_or(0) as f64 + 0.5) / 64.0
        } else {
            median(&off.iter().map(|&v| v as f64).collect::<Vec<_>>())
        };
        let s = (1.4826 * typical).max(0.22);
        let peak = (0.97 * q) / (s * (2.0 * PI).sqrt());
        for (score, &off) in score.iter_mut().zip(&off) {
            let away = off as f64 / s;
            *score = (*score as f64 + clamp(libm::log(peak * libm::exp(-0.5 * (away * away)) + 0.03), -3.4, 2.0)) as f32;
        }
    }
    let cut = cut_off(img, l, cols, rows);
    for (score, _) in score.iter_mut().zip(cut).filter(|(_, cut)| *cut) {
        *score = score.max(0.0);
    }
    Grid { cols, rows, at: score }
}

/// Blocks with colours cut off at 0 or 255: what the JPEG said there is lost.
fn cut_off(img: &Image, l: &Lattice, cols: usize, rows: usize) -> Vec<bool> {
    let mut out = vec![false; cols * rows];
    for (y, row) in img.px.chunks_exact(img.width).skip(l.y).take(8 * rows).enumerate() {
        for (cut, block) in out[(y >> 3) * cols..][..cols].iter_mut().zip(row[l.x..].as_chunks::<8>().0) {
            *cut |= block.iter().fold(false, |any, p| {
                let [r, g, b, _] = p.to_le_bytes().map(|v| v.wrapping_add(1) < 2);
                any | r | g | b
            });
        }
    }
    out
}
