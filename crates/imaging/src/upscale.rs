//! Twice the size with clean edges. Interpolating along rows and columns turns every slanted edge into a staircase. Where the picture has a
//! clear direction, the new pixels are therefore taken from a kernel turned with it: smooth along the edge, sharp across.
use std::f64::consts::PI;

use crate::num::{round, smoothstep};
use crate::plane::min_max;

const ONE: i32 = 1 << 14;

/// Whole-numbered weights with exactly the sum `ONE`.
fn weights<const N: usize>(w: [f64; N]) -> [i32; N] {
    let total = w.iter().fold(0.0, |a, b| a + b);
    let mut out = w.map(|v| round((v * ONE as f64) / total) as i32);
    let top = (1..N).fold(0, |top, i| if out[i] > out[top] { i } else { top });
    out[top] += ONE - out.iter().sum::<i32>();
    out
}

fn sinc(t: f64) -> f64 {
    if t.abs() < 1e-9 { 1.0 } else { libm::sin(PI * t) / (PI * t) }
}
fn lanczos(t: f64, n: f64) -> f64 {
    if t.abs() < n { sinc(t) * sinc(t / n) } else { 0.0 }
}

/// How clear a direction has to be for the longer kernel (0 … 1).
const SURE: f64 = 0.97;
const TURNS: usize = 32;
const REACH: usize = 3;
const SIDE: usize = 2 * REACH + 1;
type Kernel = [i32; SIDE * SIDE];

/// Kernels per direction and corner of the pixel; the direction is that of the gradient. The second set reaches further along the edge, for
/// long ones: across the bar of a small "e" it would fill the letter in.
fn turned(reach: f64) -> Vec<[Kernel; 4]> {
    (0..TURNS)
        .map(|t| {
            let angle = (t as f64 * PI) / TURNS as f64;
            let (c, s) = (libm::cos(angle), libm::sin(angle));
            std::array::from_fn(|q| {
                let (px, py) = (if q & 1 != 0 { 0.25 } else { -0.25 }, if q & 2 != 0 { 0.25 } else { -0.25 });
                weights(std::array::from_fn(|k| {
                    let (x, y) = ((k % SIDE) as f64 - REACH as f64, (k / SIDE) as f64 - REACH as f64);
                    let across = (x - px) * c + (y - py) * s;
                    let along = (y - py) * c - (x - px) * s;
                    lanczos(across, 2.0) * libm::exp(-(along * along) / (2.0 * reach * reach))
                }))
            })
        })
        .collect()
}

/// Squares and product of the slopes (differences over two pixels): how strong the edges around each pixel are, and in which direction.
struct Slopes {
    xx: Vec<f32>,
    xy: Vec<f32>,
    yy: Vec<f32>,
}

impl Slopes {
    fn of(y: &[u8], w: usize, h: usize) -> Self {
        let n = w * h;
        let (mut xx, mut xy, mut yy) = (vec![0i32; n], vec![0i32; n], vec![0i32; n]);
        for v in 0..h {
            let row = |v: usize| &y[v * w..][..w];
            let (up, own, down) = (row(v.saturating_sub(1)), row(v), row((v + 1).min(h - 1)));
            let o = v * w;
            let out = xx[o..][..w].iter_mut().zip(&mut xy[o..][..w]).zip(&mut yy[o..][..w]);
            for (x, ((xx, xy), yy)) in out.enumerate() {
                let (l, r) = (x.saturating_sub(1), (x + 1).min(w - 1));
                let [ul, u, ur, ol, or, dl, d, dr] = [up[l], up[x], up[r], own[l], own[r], down[l], down[x], down[r]].map(|v| v as i32);
                let gx = 2 * (or - ol) + (ur - ul) + (dr - dl);
                let gy = 2 * (d - u) + (dl - ul) + (dr - ur);
                *xx = gx * gx;
                *xy = gx * gy;
                *yy = gy * gy;
            }
        }
        let [xx, xy, yy] = [xx, xy, yy].map(|t| smooth5(t, w, h));
        Self { xx, xy, yy }
    }
}

/// Weights 1 4 6 4 1 both ways (borders repeat), of whole numbers up to 2²⁰.
fn smooth5(mut t: Vec<i32>, w: usize, h: usize) -> Vec<f32> {
    let mut line = vec![0i32; w + 4];
    let five = |a: i32, b: i32, c: i32, d: i32, e: i32| a + e + 4 * (b + d) + 6 * c;
    for row in t.chunks_exact_mut(w) {
        line[2..w + 2].copy_from_slice(row);
        line[..2].fill(row[0]);
        line[w + 2..].fill(row[w - 1]);
        for (o, v) in row.iter_mut().zip(line.windows(5)) {
            *o = five(v[0], v[1], v[2], v[3], v[4]);
        }
    }
    let mut out = Vec::with_capacity(w * h);
    for y in 0..h {
        let row = |v: usize| &t[v.min(h - 1) * w..][..w];
        let (a, b, c, d, e) = (row(y.saturating_sub(2)), row(y.saturating_sub(1)), row(y), row(y + 1), row(y + 2));
        out.extend((0..w).map(|x| five(a[x], b[x], c[x], d[x], e[x]) as f32 / 256.0));
    }
    out
}

/// A plane at twice the size. `noise`: its grain (0 … 255); weaker directions are not followed.
pub fn twice(y: &[u8], w: usize, h: usize, noise: f64) -> Vec<u8> {
    let wide = 2 * w;
    let mut out = vec![0u8; 4 * w * h];
    let (dark, light) = min_max(y, w, 1);
    let slopes = Slopes::of(y, w, h);
    // Six taps for the new pixel a quarter to the left (−2 … 3 → its own pixel is the third).
    let quarter: [i32; 6] = weights([-3.0, -2.0, -1.0, 0.0, 1.0, 2.0].map(|i| lanczos(i + 0.25, 3.0)));
    let [a, b, c, d, e, f] = quarter;
    // rows of the plain interpolation, widened, for six rows in turn
    let mut rows: [Vec<i32>; 6] = std::array::from_fn(|_| vec![0; wide]);
    let mut line = vec![0i32; w + 6];
    let mut load = |rows: &mut [Vec<i32>; 6], v: isize| {
        let row = &y[v.clamp(0, h as isize - 1) as usize * w..][..w];
        line.iter_mut().skip(3).zip(row).for_each(|(l, &v)| *l = v as i32);
        line[..3].fill(row[0] as i32);
        line[w + 3..].fill(row[w - 1] as i32);
        let to = &mut rows[v.rem_euclid(6) as usize];
        for (to, v) in to.as_chunks_mut::<2>().0.iter_mut().zip(line.array_windows::<7>()) {
            let [p, q, r, s, t, u, v] = *v;
            to[0] = (a * p + b * q + c * r + d * s + e * t + f * u) >> 6;
            to[1] = (a * v + b * u + c * t + d * s + e * r + f * q) >> 6;
        }
    };
    for v in -3..3 {
        load(&mut rows, v);
    }
    let kernels = [turned(0.7), turned(1.3)];
    let least = 40.0 * 40.0 + 220.0 * noise * noise; // (of slopes 8 times a step, weights 256)
    for v in 0..h {
        for lower in [false, true] {
            // the upper of the two new rows takes more from above, the lower from below
            if lower {
                load(&mut rows, v as isize + 3);
            }
            let near: [&[i32]; 6] = std::array::from_fn(|k| {
                let k = k as isize;
                &rows[(v as isize + if lower { 3 - k } else { k - 3 }).rem_euclid(6) as usize][..wide]
            });
            let to = &mut out[(2 * v + usize::from(lower)) * wide..][..wide];
            for (x, to) in to.iter_mut().enumerate() {
                let sum = near.iter().zip(quarter).fold(1 << 21, |s, (row, k)| s + k * row[x]);
                let i = v * w + x / 2;
                *to = (sum >> 22).max(dark[i] as i32).min(light[i] as i32) as u8;
            }
        }
        if v < REACH || v >= h - REACH {
            continue;
        }
        for x in REACH..w.saturating_sub(REACH) {
            let i = v * w + x;
            let (xx, yy) = (slopes.xx[i] as f64, slopes.yy[i] as f64);
            let sum = xx + yy;
            if sum < least {
                continue;
            }
            let (diff, xy) = (xx - yy, slopes.xy[i] as f64);
            let sure = (diff * diff + 4.0 * xy * xy).sqrt() / sum;
            let m = smoothstep(0.3, 0.6, sure) * smoothstep(least, 4.0 * least, sum);
            if m <= 0.0 {
                continue;
            }
            let turn = round((libm::atan2(2.0 * xy, diff) * TURNS as f64) / (2.0 * PI)) as isize;
            let own = &kernels[usize::from(sure > SURE)][turn.rem_euclid(TURNS as isize) as usize];
            let around: [&[u8; SIDE]; SIDE] =
                std::array::from_fn(|r| y[i + r * w - REACH * w - REACH..].first_chunk().expect("inside the picture"));
            for (q, kernel) in own.iter().enumerate() {
                let rows = kernel.as_chunks::<SIDE>().0.iter().zip(around);
                let sum = rows.fold(ONE >> 1, |s, (k, y)| s + k.iter().zip(y).map(|(k, &y)| k * y as i32).sum::<i32>());
                let new = (sum >> 14).max(dark[i] as i32).min(light[i] as i32);
                let to = &mut out[(2 * v + (q >> 1)) * wide + 2 * x + (q & 1)];
                *to = (*to as f64 + (new - *to as i32) as f64 * m + 0.5) as u8;
            }
        }
    }
    out
}
