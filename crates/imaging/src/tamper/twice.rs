//! What saving a picture as JPEG twice leaves in it. The first time every coefficient of a block is rounded to multiples of a step, the second
//! time to multiples of another one: 0, 5, 10, 15 become 0, 6, 9, 15 when the steps are 5 and 3, and 3 or 12 hardly ever occur. What was drawn
//! or pasted in between was rounded only once, and there all values are as frequent as their neighbours.
//!
//! Which values are rare is seen in the picture itself, so the first steps need not be known (nor how many times it was saved before).
use super::lattice::{Grid, Place, Plane};
use crate::dct::block_at;
use crate::num::{clamp, int};

/// Values (in steps) that are looked at; larger ones are rare.
const MOST: usize = 40;
/// Share of values that don't keep to the rule, for whatever reason.
const ODD: f64 = 0.04;

/// How frequent the values 1 … most would be if they were rounded only once: a smooth curve with the same number of values in every stretch
/// (Poisson regression with a price on bends; close to 0, where the many even places are, it may bend).
fn usual_of(often: &[f64], most: usize) -> Vec<f64> {
    let mut g: Vec<f64> = (0..most)
        .map(|i| {
            let around = i.saturating_sub(2)..=(i + 2).min(most - 1);
            let n = around.clone().count() as f64;
            libm::log(around.fold(0.5, |s, j| s + often[j + 1]) / n)
        })
        .collect();
    // (row i: its entry on the diagonal and the two before it)
    let mut a = vec![[0.0f64; 3]; most];
    for _ in 0..8 {
        a.fill([0.0; 3]);
        for i in 0..most {
            let mean = libm::exp(g[i]);
            let weight = mean / (1.0 + 0.02 * mean); // (no curve is exact: thousands count as much as fifty)
            a[i][0] += weight;
            g[i] = weight * (g[i] + clamp((often[i + 1] - mean) / mean, -1.0, 4.0));
            if i + 2 >= most {
                continue;
            }
            let price = [3.0, 30.0].get(i).copied().unwrap_or(300.0);
            a[i][0] += price;
            a[i + 1][0] += 4.0 * price;
            a[i + 1][1] -= 2.0 * price;
            a[i + 2][0] += price;
            a[i + 2][1] -= 2.0 * price;
            a[i + 2][2] += price;
        }
        for i in 0..most {
            if i > 1 {
                a[i][2] /= a[i - 2][0];
            }
            if i > 0 {
                a[i][1] = (a[i][1] - if i > 1 { a[i][2] * a[i - 1][1] } else { 0.0 }) / a[i - 1][0];
            }
            let [own, one, two] = a[i];
            let less = own - if i > 0 { one * one } else { 0.0 } - if i > 1 { two * two } else { 0.0 };
            a[i][0] = less.max(1e-12).sqrt();
            g[i] = (g[i] - if i > 0 { one * g[i - 1] } else { 0.0 } - if i > 1 { two * g[i - 2] } else { 0.0 }) / a[i][0];
        }
        for i in (0..most).rev() {
            let one = if i + 1 < most { a[i + 1][1] * g[i + 1] } else { 0.0 };
            let two = if i + 2 < most { a[i + 2][2] * g[i + 2] } else { 0.0 };
            g[i] = (g[i] - one - two) / a[i][0];
        }
    }
    // small values are always more frequent than larger ones
    for i in (0..6.min(most - 1)).rev() {
        g[i] = g[i].max(g[i + 1]);
    }
    g.into_iter().map(f64::exp).collect()
}

/// Kinds of blocks. Each has its own idea of what is usual.
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    LeftOut,
    Open,
    /// With white or black at the end of the scale, where the ripples were cut off: they keep to the rule less exactly.
    Cut,
    /// The same with colours next to the white or black: still less exactly.
    CutColour,
}
const KINDS: usize = 4;

/// What a block says.
#[derive(Clone, Copy, Default)]
pub struct Said {
    /// Above 0 if it was rounded twice like the rest, below 0 if only once (logarithms of how much more likely).
    pub score: f32,
    /// What `score` would be on average if it had been rounded only once (below 0; 0: says nothing, or the same as a block before it).
    pub once: f32,
}

/// `last`: the last saving.
pub fn saved_twice(p: &Plane, last: &Place, kind: &Grid<Kind>) -> Vec<Said> {
    const SPAN: usize = MOST + 1;
    let n = kind.at.len();
    let mut values = vec![[0u8; 64]; n];
    let mut often = vec![0.0f64; KINDS * 64 * SPAN];
    let part = last.steps.map(|q| 1.0 / q);
    // what a computer drew comes back many times, always with the same values: it counts once
    let mut known = vec![0i32; 1 << 16];
    let mut counts = vec![false; n];
    for (i, values) in values.iter_mut().enumerate() {
        if kind.at[i] == Kind::LeftOut {
            continue;
        }
        let c = block_at(&p.px, p.w, last.x + 8 * (i % kind.cols), last.y + 8 * (i / kind.cols));
        let mut mix = 17i32;
        for k in 1..64 {
            let v = int(c[k].abs() * part[k] + 0.5);
            if v == 0 {
                continue;
            }
            mix = (mix ^ ((k as i32) << 8) ^ v).wrapping_mul(0x0100_0193);
            if v <= MOST as i32 {
                values[k] = v as u8;
            }
        }
        let slot = ((mix ^ ((mix as u32) >> 15) as i32) & 0xffff) as usize;
        if known[slot] == mix {
            continue;
        }
        known[slot] = mix;
        counts[i] = true;
        let table = kind.at[i] as usize * 64 * SPAN;
        for (k, &v) in values.iter().enumerate().skip(1).filter(|(_, v)| **v > 0) {
            often[table + k * SPAN + v as usize] += 1.0;
        }
    }
    let mut says = vec![0f32; KINDS * 64 * SPAN];
    let mut usually = [0f32; KINDS * 64];
    for at in (64..KINDS * 64).filter(|at| at % 64 > 0) {
        let here = &often[at * SPAN..][..SPAN];
        let mut most = MOST;
        let mut tail = 0.0;
        while most > 5 {
            tail += here[most];
            if tail >= 15.0 {
                break;
            }
            most -= 1;
        }
        let all: f64 = here[1..=most].iter().sum();
        if all < 150.0 {
            continue;
        }
        let usual = usual_of(here, most);
        let sum = usual.iter().fold(0.0, |s, v| s + v);
        for (v, &usual) in (1..=most).zip(&usual) {
            let s = libm::log((1.0 - ODD) * (((here[v] + 3.0) * sum) / ((usual + 3.0) * all)) + ODD);
            says[at * SPAN + v] = s as f32;
            usually[at] = (usually[at] as f64 + (s * usual) / sum) as f32;
        }
    }
    let said = |i: usize| {
        if !counts[i] {
            return Said::default();
        }
        let table = 64 * kind.at[i] as usize;
        let (mut score, mut once) = (0.0, 0.0);
        for (k, &v) in values[i].iter().enumerate().skip(1).filter(|(_, v)| **v > 0) {
            score += says[(table + k) * SPAN + v as usize] as f64;
            once += usually[table + k] as f64;
        }
        Said { score: score as f32, once: once as f32 }
    };
    (0..n).map(said).collect()
}

/// A rectangle of cells.
#[derive(Clone, Copy, Default)]
pub struct Patch {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
    pub sum: f64,
}

/// The rectangle whose values together are largest, at most `tallest` cells high (the best run of every set of rows).
pub fn largest_sum(v: &Grid<f32>, tallest: usize) -> Patch {
    let mut best = Patch::default();
    let mut add = vec![0f32; v.cols];
    for top in 0..v.rows {
        add.fill(0.0);
        for (r, row) in v.at.chunks_exact(v.cols).enumerate().skip(top).take(tallest) {
            let (mut sum, mut from) = (0.0, 0);
            for (c, (add, v)) in add.iter_mut().zip(row).enumerate() {
                *add += v;
                if sum <= 0.0 {
                    (sum, from) = (0.0, c);
                }
                sum += *add as f64;
                if sum > best.sum {
                    best = Patch { x: from, y: top, w: c - from + 1, h: r - top + 1, sum };
                }
            }
        }
    }
    best
}
