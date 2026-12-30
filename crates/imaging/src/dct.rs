//! The 8×8 cosine transform, which JPEG works in, and what it is good for here: measuring the grain of a picture for each frequency,
//! finding the block grid and the quality it was saved with, and cleaning. Noise, block edges and the ripple around print are many
//! small coefficients, edges are few large ones: dropping the small ones over many shifted blocks takes away only the former.
use std::f64::consts::{FRAC_1_SQRT_2, SQRT_2};

use crate::num::{clamp, int, median, round};
use crate::sort;

/// cos 6π/16, cos 2π/16 − cos 6π/16, cos 2π/16 + cos 6π/16.
const C6: f64 = 0.382_683_432_365_089_84;
const C2M6: f64 = 0.541_196_100_146_196_9;
const C2P6: f64 = 1.306_562_964_876_376_6;
/// 1, then √2 · cos kπ/16.
const SCALE: [f64; 8] = [
    1.0,
    1.387_039_845_322_147_5,
    1.306_562_964_876_376_6,
    1.175_875_602_419_358_8,
    1.000_000_000_000_000_2,
    0.785_694_958_387_102_3,
    0.541_196_100_146_197_1,
    0.275_899_379_282_943_1,
];

/// `forward` both ways gives each coefficient times this; divided by it they are the values JPEG uses.
const COEF_SCALE: [f64; 64] = {
    let mut out = [0.0; 64];
    let mut k = 0;
    while k < 64 {
        out[k] = 8.0 * SCALE[k >> 3] * SCALE[k & 7];
        k += 1;
    }
    out
};

/// One number per coefficient, as JPEG counts them: row (vertical frequency) by row.
pub type Coefficients = [f64; 64];
/// Eight times eight values: transforms run down the first index, in eight lanes side by side.
type Lanes = [[f64; 8]; 8];

/// Forward transform (Arai, Agui, Nakajima): frequency u comes out times √8 · SCALE[u].
#[inline(always)]
fn forward(v: &mut Lanes) {
    for i in 0..8 {
        let a0 = v[0][i] + v[7][i];
        let a7 = v[0][i] - v[7][i];
        let a1 = v[1][i] + v[6][i];
        let a6 = v[1][i] - v[6][i];
        let a2 = v[2][i] + v[5][i];
        let a5 = v[2][i] - v[5][i];
        let a3 = v[3][i] + v[4][i];
        let a4 = v[3][i] - v[4][i];
        let b0 = a0 + a3;
        let b3 = a0 - a3;
        let b1 = a1 + a2;
        let b2 = a1 - a2;
        v[0][i] = b0 + b1;
        v[4][i] = b0 - b1;
        let z1 = (b2 + b3) * FRAC_1_SQRT_2;
        v[2][i] = b3 + z1;
        v[6][i] = b3 - z1;
        let c0 = a4 + a5;
        let c1 = a5 + a6;
        let c2 = a6 + a7;
        let z5 = (c0 - c2) * C6;
        let z2 = C2M6 * c0 + z5;
        let z4 = C2P6 * c2 + z5;
        let z3 = c1 * FRAC_1_SQRT_2;
        let z11 = a7 + z3;
        let z13 = a7 - z3;
        v[5][i] = z13 + z2;
        v[3][i] = z13 - z2;
        v[1][i] = z11 + z4;
        v[7][i] = z11 - z4;
    }
}

/// The way back, from values of `forward`; the result is 8 times too large (64 after both ways).
#[inline(always)]
#[allow(clippy::excessive_precision, reason = "as the TypeScript has them")]
fn backward(v: &mut Lanes) {
    for i in 0..8 {
        let (p0, p1, p2, p3) = (v[0][i], v[2][i], v[4][i], v[6][i]);
        let t10 = p0 + p2;
        let t11 = p0 - p2;
        let t13 = p1 + p3;
        let t12 = (p1 - p3) * SQRT_2 - t13;
        let e0 = t10 + t13;
        let e3 = t10 - t13;
        let e1 = t11 + t12;
        let e2 = t11 - t12;
        let (q1, q3, q5, q7) = (v[1][i], v[3][i], v[5][i], v[7][i]);
        let z13 = q5 + q3;
        let z10 = q5 - q3;
        let z11 = q1 + q7;
        let z12 = q1 - q7;
        let o7 = z11 + z13;
        let z5 = (z10 + z12) * 1.8477590650225735;
        let o6 = z5 - 2.613125929752753 * z10 - o7;
        let o5 = (z11 - z13) * SQRT_2 - o6;
        let o4 = z5 - 1.0823922002923938 * z12 - o5;
        v[0][i] = e0 + o7;
        v[7][i] = e0 - o7;
        v[1][i] = e1 + o6;
        v[6][i] = e1 - o6;
        v[2][i] = e2 + o5;
        v[5][i] = e2 - o5;
        v[3][i] = e3 + o4;
        v[4][i] = e3 - o4;
    }
}

/// Coefficients of a block; `value`: what is in a row and column of it.
#[inline(always)]
pub fn block(value: impl Fn(usize, usize) -> f64) -> Coefficients {
    let mut across: Lanes = std::array::from_fn(|c| std::array::from_fn(|r| value(r, c)));
    forward(&mut across);
    let mut down: Lanes = std::array::from_fn(|r| std::array::from_fn(|c| across[c][r]));
    forward(&mut down);
    std::array::from_fn(|k| down[k >> 3][k & 7] / COEF_SCALE[k])
}

/// The block at (x, y) of a plane.
#[inline(always)]
pub fn block_at<T: Copy + Into<f64>>(plane: &[T], w: usize, x: usize, y: usize) -> Coefficients {
    let rows: [&[T]; 8] = std::array::from_fn(|r| &plane[(y + r) * w + x..][..8]);
    block(|r, c| rows[r][c].into())
}

/// Row + column of a coefficient: how fine it is.
#[inline(always)]
pub const fn frequency(k: usize) -> usize {
    (k >> 3) + (k & 7)
}

/// Energy of the coarse (1 … 3) and of the fine frequencies (4 … 8, 33 of them); the rest a photo has mostly lost.
pub fn energies(b: &Coefficients) -> (f64, f64) {
    let (mut coarse, mut fine) = (0.0, 0.0);
    for k in 1..64 {
        match frequency(k) {
            ..4 => coarse += b[k] * b[k],
            4..9 => fine += b[k] * b[k],
            _ => {}
        }
    }
    (coarse, fine)
}

/// Even parts can still have a gradient: the coarsest coefficients are not trusted beyond the next.
pub fn without_slopes(sigma: &mut Coefficients) {
    for (k, by) in [(1, 9), (8, 9), (2, 10), (16, 17), (9, 18)] {
        sigma[k] = sigma[k].min(1.6 * sigma[by].max(sigma[18]));
    }
}

/// Noise of a picture.
#[derive(Clone, Debug)]
pub struct Grain {
    /// Standard deviation in each coefficient.
    pub sigma: Coefficients,
    /// The same as one number: standard deviation per pixel (0 … 255).
    pub level: f64,
    /// Factor on `sigma` by brightness: dark parts of a photo are noisier.
    pub gain: [f32; 256],
}

impl Grain {
    /// Standard deviation per pixel at a brightness.
    pub fn at(&self, light: f64) -> f64 {
        self.level * self.gain[(light as usize).min(255)] as f64
    }
}

/// Noise from the even parts of a picture. Which parts are even is judged by the coarse coefficients for the noise in the fine ones, and
/// the other way round: noise in one says nothing about noise in the other, so picking the quietest blocks doesn't make it look smaller
/// than it is.
pub fn grain_of(plane: &[u8], w: usize, h: usize) -> Grain {
    let mut out = Grain { sigma: [0.0; 64], level: 0.0, gain: [1.0; 256] };
    let step = 8 * ((((w * h) as f64 / 64.0 / 9000.0).sqrt().ceil()) as usize).max(1);
    if w < 40 || h < 40 {
        return out;
    }
    let (mut coef, mut low, mut high, mut mean) = (Vec::<[f32; 64]>::new(), Vec::<f32>::new(), Vec::<f32>::new(), Vec::<f32>::new());
    // (off the grid of JPEG blocks at 0, 8, 16 …: on it, rounded coefficients look free of noise)
    for y in (3..=h - 8).step_by(step) {
        for x in (5..=w - 8).step_by(step) {
            let clipped = (0..8)
                .step_by(2)
                .flat_map(|r| (0..8).step_by(2).map(move |c| (r, c)))
                .filter(|(r, c)| plane[(y + r) * w + x + c].wrapping_add(3) < 7)
                .count();
            if clipped > 1 {
                continue;
            }
            let b = block_at(plane, w, x, y);
            let (coarse, fine) = energies(&b);
            coef.push(b.map(|v| v as f32));
            low.push(coarse as f32);
            high.push(fine as f32);
            mean.push((b[0] / 8.0) as f32);
        }
    }
    let n = coef.len();
    if n < 24 {
        return out;
    }
    let quietest = |by: &[f32], from: &[usize], share: f64, least: usize| -> Vec<usize> {
        let mut o = from.to_vec();
        sort::by(&mut o, |&q| f64::from(by[q]));
        let most = (round(share * o.len() as f64) as usize).max(least);
        o.truncate(most);
        o
    };
    let all: Vec<usize> = (0..n).collect();
    let for_fine = quietest(&low, &all, 0.06, 40);
    let for_coarse = quietest(&high, &all, 0.06, 40);
    let spread =
        |blocks: &[usize], k: usize| -> f64 { median(&blocks.iter().map(|&q| coef[q][k].abs() as f64).collect::<Vec<_>>()) / 0.6745 };
    let sigma = &mut out.sigma;
    let mut sum = 0.0;
    for k in 1..64 {
        sigma[k] = spread(if frequency(k) < 4 { &for_coarse } else { &for_fine }, k);
        sum += sigma[k] * sigma[k];
    }
    without_slopes(sigma);
    // Fur and leaves are everywhere the same and pass for noise, but not in the calmest corner: a block of noise never has less than half
    // of its mean energy (33 coefficients, one block in fifty).
    let mut calmest = high.clone();
    sort::floats(&mut calmest);
    let calm = calmest[(0.02 * n as f64) as usize] as f64 / (33.0 * 0.5);
    let fine = (1..64).filter(|&k| (4..9).contains(&frequency(k))).fold(0.0, |f, k| f + sigma[k] * sigma[k] / 33.0);
    let less = if fine > 1.2 * calm { ((1.2 * calm) / fine).sqrt() } else { 1.0 };
    for s in &mut sigma[1..] {
        *s *= less;
    }
    out.level = less * (sum / 63.0).sqrt();
    if out.level < 0.05 {
        return out;
    }
    // by brightness: the same measure within eight steps of it
    let mut known: Vec<(f64, f64)> = Vec::new();
    for q in 0..8 {
        let (from, to) = (32.0 * q as f64, 32.0 * (q + 1) as f64);
        let here: Vec<usize> = all.iter().copied().filter(|&i| mean[i] as f64 >= from && (mean[i] as f64) < to).collect();
        if here.len() < 60 {
            continue;
        }
        let even = quietest(&low, &here, 0.1, 24);
        let ratio: Vec<f64> =
            (1..64).filter(|&k| (4..9).contains(&frequency(k)) && sigma[k] > 0.0).map(|k| spread(&even, k) / sigma[k]).collect();
        let g = median(&ratio);
        // (more is print or the like, not noise)
        if g < 1.8 {
            known.push((from + 16.0, g.max(0.5)));
        }
    }
    if known.len() > 1 {
        let mut k = 0;
        for (v, gain) in out.gain.iter_mut().enumerate() {
            let v = v as f64;
            while k + 2 < known.len() && v > known[k + 1].0 {
                k += 1;
            }
            let ((at, g), (next, more)) = (known[k], known[k + 1]);
            *gain = (g + (more - g) * clamp((v - at) / (next - at), 0.0, 1.0)) as f32;
        }
    }
    out
}

/// Brightness table of the JPEG standard (row by row), which nearly all encoders scale.
const TABLE: [f64; 64] = [
    16., 11., 10., 16., 24., 40., 51., 61., 12., 12., 14., 19., 26., 58., 60., 55., 14., 13., 16., 24., 40., 57., 69., 56., 14., 17., 22.,
    29., 51., 87., 80., 62., 18., 22., 37., 56., 68., 109., 103., 77., 24., 35., 55., 64., 81., 104., 113., 92., 49., 64., 78., 87., 103.,
    121., 120., 101., 72., 92., 95., 98., 112., 100., 103., 99.,
];
/// The one for colour.
const COLOUR_TABLE: [f64; 64] = {
    let first = [
        17., 18., 24., 47., 99., 99., 99., 99., 18., 21., 26., 66., 99., 99., 99., 99., 24., 26., 56., 99., 99., 99., 99., 99., 47., 66.,
        99., 99., 99., 99., 99., 99.,
    ];
    let mut out = [99.; 64];
    let mut k = 0;
    while k < 32 {
        out[k] = first[k];
        k += 1;
    }
    out
};

/// Steps the coefficients of the brightness (or colour) are rounded to at a quality of 1 … 100.
pub fn jpeg_steps(quality: u32, colour: bool) -> Coefficients {
    let q = quality as f64;
    let s = if q < 50.0 { 5000.0 / q } else { 200.0 - 2.0 * q };
    (if colour { COLOUR_TABLE } else { TABLE }).map(|t| clamp(((t * s + 50.0) / 100.0).floor(), 1.0, 255.0))
}

/// The grid of 8×8 blocks a picture was saved in.
#[derive(Clone, Copy, Debug)]
pub struct JpegGrid {
    /// Where the blocks begin: 0 … 7.
    pub x: usize,
    pub y: usize,
    /// How much larger the steps at block edges are than elsewhere: 0 there is no sign of a grid, 0.1 visible, 1 twice.
    pub strength: f64,
}

pub fn jpeg_grid(plane: &[u8], w: usize, h: usize) -> JpegGrid {
    // A step is counted by how much it exceeds the slopes on both sides, and only up to a few levels: edges of the picture itself are much
    // larger and lie anywhere.
    let along = |n: usize, m: usize, d: usize, e: usize| -> (usize, f64) {
        let (mut sum, mut count) = ([0f64; 8], [0f64; 8]);
        for j in (1..m - 1).step_by((m / 700).max(1)) {
            let mut p = j * e + 2 * d;
            for i in 2..n - 1 {
                let [before, last, here, next] = [p - 2 * d, p - d, p, p + d].map(|q| plane[q] as f64);
                let s = (here - last).abs() - 0.5 * ((last - before).abs() + (next - here).abs());
                sum[i & 7] += clamp(s, -6.0, 6.0);
                count[i & 7] += 1.0;
                p += d;
            }
        }
        let mut at = 0;
        for q in 0..8 {
            sum[q] /= if count[q] > 0.0 { count[q] } else { 1.0 };
            if sum[q] > sum[at] {
                at = q;
            }
        }
        let rest: Vec<f64> = (0..8).filter(|&q| q != at).map(|q| sum[q]).collect();
        let mid = median(&rest);
        let vary = median(&rest.iter().map(|v| (v - mid).abs()).collect::<Vec<_>>());
        let over = sum[at] - mid;
        (at, if over > 0.03 && over > 6.0 * vary { over } else { 0.0 })
    };
    if w < 48 || h < 48 {
        return JpegGrid { x: 0, y: 0, strength: 0.0 };
    }
    let (x, across) = along(w, h, 1, w);
    let (y, down) = along(h, w, w, 1);
    JpegGrid { x, y, strength: across.min(down) }
}

/// The quality a picture was saved with, told from its coefficients, which are still near multiples of the steps they were rounded to.
/// None when they are not (never a JPEG, scaled since, or so good that nothing shows).
pub fn jpeg_quality(plane: &[u8], w: usize, h: usize, grid: JpegGrid) -> Option<u32> {
    const LOW: [usize; 14] = [1, 8, 2, 9, 16, 3, 10, 17, 24, 11, 18, 25, 4, 32];
    let step = 8 * ((((w * h) as f64 / 64.0 / 6000.0).sqrt().ceil()) as usize).max(1);
    let mut values: [Vec<f64>; 14] = Default::default();
    for y in (grid.y..(h + 1).saturating_sub(8)).step_by(step) {
        for x in (grid.x..(w + 1).saturating_sub(8)).step_by(step) {
            // (cut off at black or white after rounding)
            if (0..8).any(|r| plane[(y + r) * w + x..][..8].iter().any(|&v| v.wrapping_add(1) < 2)) {
                continue;
            }
            let b = block_at(plane, w, x, y);
            for (own, &k) in values.iter_mut().zip(&LOW) {
                if b[k].abs() > 1.6 {
                    own.push(b[k]);
                }
            }
        }
    }
    // distance to the nearest multiple, in steps: 0.25 on average when there is no relation
    let off = |k: usize, q: f64| -> f64 {
        let own = &values[k];
        let (mut s, mut n) = (0.0, 0);
        for v in own {
            let t = v.abs() / q;
            // (small ones fit any large step)
            if t >= 0.5 {
                s += (t - round(t)).abs();
                n += 1;
            }
        }
        // values that vanish between two multiples count against a step as well
        let lost = (own.len() - n) as f64;
        if own.len() < 40 { f64::NAN } else { (s + 0.25 * lost) / own.len() as f64 }
    };
    let mut told: Vec<Option<f64>> = vec![None; LOW.len() * 256];
    let (mut best, mut score) = (0, f64::INFINITY);
    for quality in 10..=95 {
        let steps = jpeg_steps(quality, false);
        let (mut s, mut n) = (0.0, 0);
        for (k, &c) in LOW.iter().enumerate() {
            let q = steps[c];
            let o = if q >= 3.0 { *told[256 * k + q as usize].get_or_insert_with(|| off(k, q)) } else { f64::NAN };
            if !o.is_nan() {
                // rounding the pixels alone puts coefficients 0.3 off: what a fitting step of this size shows
                s += o - 0.24 / q;
                n += 1;
            }
        }
        if n >= 4 && s / (n as f64) < score {
            (best, score) = (quality, s / n as f64);
        }
    }
    (score < 0.09).then_some(best)
}

/// A plane without the coefficients smaller than `limit` (times `gain` by brightness), averaged over blocks at every second column and
/// fourth row. Blocks that need fewer coefficients count more, which keeps ripples off even areas next to an edge. `print`: the limit is
/// multiplied by this in blocks with a coefficient of twice the limit, which is a stroke: next to it a thinner one may lie.
///
/// Neighbouring blocks share their columns, so the vertical transforms are done once per column and strip of rows, both ways; only the
/// horizontal ones are done per block.
pub fn shrink(plane: &[u8], w: usize, h: usize, limit: &Coefficients, gain: Option<&[f32; 256]>, print: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    // eight columns beyond both edges
    let wide = (w + 16).next_multiple_of(8);
    let mut line = vec![0f64; 8 * wide];
    // vertical coefficients of each column, and what comes back
    let mut strip = vec![[0f64; 8]; wide];
    let mut back = vec![[0f64; 8]; wide];
    let mut weight = vec![0f64; wide];
    // rings of eight rows
    let mut sum = vec![0f64; 8 * w];
    let mut norm = vec![0f64; 8 * w];
    // squares, by horizontal, then vertical frequency
    let squares: Lanes = std::array::from_fn(|u| {
        std::array::from_fn(|v| {
            let l = limit[8 * v + u] * COEF_SCALE[8 * v + u];
            l * l
        })
    });
    for y0 in (-4..h as isize).step_by(4) {
        for (r, to) in line.chunks_exact_mut(wide).enumerate() {
            let y = (y0 + r as isize).clamp(0, h as isize - 1) as usize;
            let row = &plane[y * w..(y + 1) * w];
            to[..8].fill(row[0] as f64);
            for (t, &v) in to[8..].iter_mut().zip(row) {
                *t = v as f64;
            }
            to[8 + w..].fill(row[w - 1] as f64);
        }
        for (c, columns) in strip.as_chunks_mut::<8>().0.iter_mut().enumerate() {
            let mut v: Lanes = std::array::from_fn(|r| line[r * wide + 8 * c..][..8].try_into().unwrap());
            forward(&mut v);
            *columns = std::array::from_fn(|x| std::array::from_fn(|r| v[r][x]));
        }
        back.fill([0.0; 8]);
        weight.fill(0.0);
        for x0 in (2..w + 8).step_by(2) {
            let mut b: Lanes = *strip[x0..].first_chunk().unwrap();
            forward(&mut b);
            let mut g = 1.0;
            if let Some(gain) = gain {
                let k = gain[int(b[0][0] / 64.0).clamp(0, 255) as usize] as f64;
                g = k * k;
            }
            if print < 1.0 && stroke_in(&b, &squares, 4.0 * g) {
                g *= print * print;
            }
            let kept = drop_small(&mut b, &squares, g);
            let m = 1.0 / kept;
            for v in &mut weight[x0..x0 + 8] {
                *v += m;
            }
            let to: &mut Lanes = back[x0..].first_chunk_mut().unwrap();
            if kept == 1.0 {
                let c = b[0][0] * m;
                for t in to {
                    t[0] += c;
                }
                continue;
            }
            backward(&mut b);
            for (t, b) in to.iter_mut().zip(&b) {
                for (t, b) in t.iter_mut().zip(b) {
                    *t += m * b;
                }
            }
        }
        for x in (0..w).step_by(8) {
            let from: &Lanes = back[x + 8..].first_chunk().unwrap();
            let mut v: Lanes = std::array::from_fn(|r| std::array::from_fn(|i| from[i][r]));
            backward(&mut v);
            let end = (x + 8).min(w);
            for (r, v) in v.iter().enumerate() {
                let q = ((y0 + r as isize) & 7) as usize * w;
                for (s, v) in sum[q + x..q + end].iter_mut().zip(v) {
                    *s += v;
                }
                for (n, k) in norm[q + x..q + end].iter_mut().zip(&weight[x + 8..]) {
                    *n += k;
                }
            }
        }
        for y in y0..y0 + 4 {
            let q = (y & 7) as usize * w;
            let (sum, norm) = (&mut sum[q..q + w], &mut norm[q..q + w]);
            if (0..h as isize).contains(&y) {
                let y = y as usize;
                for ((o, s), n) in out[y * w..(y + 1) * w].iter_mut().zip(&*sum).zip(&*norm) {
                    *o = (s / (64.0 * n) + 0.5) as u8;
                }
            }
            sum.fill(0.0);
            norm.fill(0.0);
        }
    }
    out
}

/// Whether one of a block's coefficients is greater than its limit (both squared).
#[inline(always)]
fn stroke_in(b: &Lanes, squares: &Lanes, times: f64) -> bool {
    let mut any = false;
    for u in 0..8 {
        let mut over = [false; 8];
        for v in 0..8 {
            over[v] = b[u][v] * b[u][v] > times * squares[u][v];
        }
        over[0] &= u > 0;
        any |= over.iter().fold(false, |a, o| a | o);
    }
    any
}

/// Sets all but the first to 0 that are not greater than their limit; how many are left.
#[inline(always)]
fn drop_small(b: &mut Lanes, squares: &Lanes, g: f64) -> f64 {
    let first = b[0][0];
    let mut left = [0f64; 8];
    for u in 0..8 {
        for v in 0..8 {
            let keep = b[u][v] * b[u][v] > squares[u][v] * g;
            left[v] += if keep { 1.0 } else { 0.0 };
            b[u][v] = if keep { b[u][v] } else { 0.0 };
        }
    }
    let kept: f64 = left.iter().sum();
    if first * first > squares[0][0] * g {
        return kept;
    }
    b[0][0] = first;
    kept + 1.0
}
