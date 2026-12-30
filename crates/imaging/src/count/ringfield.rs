//! Places of a photo described by rings: the colours, the edges and the unevenness in seven rings around a point, relative to the size
//! of the thing looked for. That doesn't change when a thing is turned, and with running sums it is cheap enough for every place at
//! several sizes. A linear classifier over these numbers says how much a place looks like the things rather than like the rest of the
//! photo (`Judge`, `peaks`); `Kind::strangeness` says how far it is from what they have in common.
use std::collections::HashMap;

use super::outline::Patches;
use crate::channel::box_blur;
use crate::image::Image;
use crate::num::{blue, clamp, green, hypot, red, round};
use crate::resample::fast_downscale;
use crate::sort;

/// Radius of the example in cells.
const R0: f64 = 7.0;
/// Outer edges of the rings, as parts of the radius.
const RINGS: [f64; 7] = [0.3, 0.55, 0.78, 0.96, 1.14, 1.42, 1.85];
const CHANNELS: usize = 5;
pub const DIMS: usize = RINGS.len() * CHANNELS;
/// Sizes looked for, compared with the example; the outer ones only if things turn out to differ much.
pub const SIZES: [f64; 9] = [0.5, 0.6, 0.71, 0.84, 1.0, 1.19, 1.41, 1.68, 2.0];

/// What the rings say about a place.
pub type Rings = [f32; DIMS];
type Square = Vec<f64>;

pub struct Field {
    /// Size in cells, without the margin.
    pub w: usize,
    pub h: usize,
    margin: usize,
    /// Cells per pixel of the photo.
    pub scale: f64,
    /// Radius of the example in cells.
    pub radius: f64,
    /// Per row the running sums of the channels: brightness against the surroundings, two colours, edges, brightness².
    sums: Vec<[f32; CHANNELS]>,
    stride: usize,
    /// The first three channels per cell, slightly smoothed.
    pub cells: Vec<[f32; 3]>,
    /// The photo for outlines, finer than the cells.
    pub patches: Patches,
}

impl Field {
    pub fn of(img: &Image, radius: f64) -> Self {
        let side = img.long_side() as f64;
        let small = fast_downscale(img, round(side.min((side * R0) / radius).min(1500.0)) as usize);
        let (w, h) = (small.width, small.height);
        let scale = w as f64 / img.width as f64;
        let r = radius * scale;
        let light: Vec<f32> =
            small.px.iter().map(|&p| (0.3 * red(p) as f64 + 0.59 * green(p) as f64 + 0.11 * blue(p) as f64) as f32).collect();
        let around = box_blur(&light, w, h, round(6.0 * r).max(3.0) as usize);
        let margin = (RINGS[RINGS.len() - 1] * SIZES[SIZES.len() - 1] * r).ceil() as usize + 2;
        let stride = w + 2 * margin + 1;
        let mut sums = vec![[0f32; CHANNELS]; stride * (h + 2 * margin)];
        let mut row = vec![[0f64; 6]; w];
        for (k, sums) in sums.chunks_exact_mut(stride).enumerate() {
            let y = k.saturating_sub(margin).min(h - 1);
            let within = k >= margin && k < h + margin;
            let i = y * w;
            let up = if within && y > 0 { w } else { 0 };
            let down = if within && y < h - 1 { w } else { 0 };
            for (x, to) in row.iter_mut().enumerate() {
                let i = i + x;
                let v = light[i] as f64 - around[i] as f64;
                let dx = light[if x < w - 1 { i + 1 } else { i }] as f64 - light[if x > 0 { i - 1 } else { i }] as f64;
                let dy = light[i + down] as f64 - light[i - up] as f64;
                let p = small.px[i];
                let (r, g, b) = (red(p) as f64, green(p) as f64, blue(p) as f64);
                *to = [v, r, g, b, (dx * dx + dy * dy).sqrt(), (v * v) / 16.0];
            }
            let mut s = [0f32; CHANNELS];
            for (x, to) in sums[1..].iter_mut().enumerate() {
                let [v, r, g, b, edge, square] = row[x.saturating_sub(margin).min(w - 1)];
                s[0] = (s[0] as f64 + v) as f32;
                s[1] = (s[1] as f64 + r - g) as f32;
                s[2] = (s[2] as f64 + 0.5 * (r + g) - b) as f32;
                s[3] = (s[3] as f64 + edge) as f32;
                s[4] = (s[4] as f64 + square) as f32;
                *to = s;
            }
        }
        let mut cells = Vec::with_capacity(w * h);
        for y in 0..h {
            let line = |y: usize| &sums[(y + margin) * stride + margin - 1..][..w + 3];
            let (a, m, b) = (line(y.saturating_sub(1)), line(y), line((y + 1).min(h - 1)));
            cells.extend((0..w).map(|x| -> [f32; 3] {
                std::array::from_fn(|c| {
                    let at = |row: &[[f32; CHANNELS]], x: usize| row[x][c] as f64;
                    ((at(a, x + 3) - at(a, x) + at(m, x + 3) - at(m, x) + at(b, x + 3) - at(b, x)) / 9.0) as f32
                })
            }));
        }
        let patches = Patches::of(img, round(side.min((side * 22.0) / radius).min(1600.0)) as usize, true);
        Self { w, h, margin, scale, radius: r, sums, stride, cells, patches }
    }

    /// Description of single places.
    pub fn describe(&self, size: f64, places: impl IntoIterator<Item = [f64; 2]>) -> Vec<Rings> {
        let d = Discs::of(size * self.radius);
        let (wide, high) = ((self.w + 2 * self.margin) as i32, (self.h + 2 * self.margin) as i32);
        let of = |[x, y]: [f64; 2]| {
            let (x, y) = (round(x) as i32 + self.margin as i32, round(y) as i32 + self.margin as i32);
            let mut disc = [[0f64; CHANNELS]; RINGS.len()];
            for q in &d.rows {
                let row = (y + q.dy).max(0).min(high - 1) as usize * self.stride;
                let from = &self.sums[row + (x - q.half).max(0).min(wide) as usize];
                let to = &self.sums[row + (x + q.half + 1).max(0).min(wide) as usize];
                for ((sum, &a), &b) in disc[q.ring].iter_mut().zip(from).zip(to) {
                    *sum += b as f64 - a as f64;
                }
            }
            rings_of(&disc, &d.area)
        };
        places.into_iter().map(of).collect()
    }

    /// The answer of a classifier at one place.
    pub fn answer(&self, g: &Judge, x: f64, y: f64, size: f64) -> f64 {
        g.of(&self.describe(size, [[x, y]])[0])
    }
}

/// The rows of the discs for one size: from `x − half` to `x + half`.
struct Discs {
    rows: Vec<Row>,
    /// Cells per disc.
    area: [f64; RINGS.len()],
}

struct Row {
    ring: usize,
    dy: i32,
    half: i32,
}

impl Discs {
    fn of(radius: f64) -> Self {
        let mut rows = Vec::new();
        let mut area = [0.0; RINGS.len()];
        for (ring, k) in RINGS.iter().enumerate() {
            let r = k * radius;
            for dy in -(r as i32)..=r as i32 {
                let half = round((r * r - (dy * dy) as f64).sqrt() - 0.2);
                if half >= 0.0 {
                    rows.push(Row { ring, dy, half: half as i32 });
                    area[ring] += 2.0 * half + 1.0;
                }
            }
        }
        Self { rows, area }
    }
}

/// Sums over discs to means over rings; the last channel becomes the spread of the brightness.
fn rings_of(disc: &[[f64; CHANNELS]; RINGS.len()], area: &[f64; RINGS.len()]) -> Rings {
    let mut out = [0f32; DIMS];
    for k in 0..RINGS.len() {
        let (inner, less) = if k > 0 { (disc[k - 1], area[k - 1]) } else { ([0.0; CHANNELS], 0.0) };
        let n = (area[k] - less).max(1.0);
        let of: [f32; CHANNELS] = std::array::from_fn(|c| ((disc[k][c] - inner[c]) / n) as f32);
        let m = of[0] as f64;
        let to = &mut out[k * CHANNELS..][..CHANNELS];
        to.copy_from_slice(&of);
        to[4] = (16.0 * of[4] as f64 - m * m).max(0.0).sqrt() as f32;
    }
    out
}

#[derive(Clone, Copy, Debug)]
pub struct Peak {
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub score: f64,
}

pub struct Stats {
    pub mean: [f64; DIMS],
    pub cov: Square,
}

impl Stats {
    pub fn of(v: &[Rings]) -> Self {
        let n = v.len() as f64;
        let mut mean = [0.0; DIMS];
        for v in v {
            for (m, &v) in mean.iter_mut().zip(v) {
                *m += v as f64 / n;
            }
        }
        let mut cov = vec![0.0; DIMS * DIMS];
        for v in v {
            let off: [f64; DIMS] = std::array::from_fn(|k| v[k] as f64 - mean[k]);
            for (a, row) in cov.as_chunks_mut::<DIMS>().0.iter_mut().enumerate() {
                let p = off[a];
                for (c, q) in row[..=a].iter_mut().zip(&off) {
                    *c += (p * q) / n;
                }
            }
        }
        for a in 0..DIMS {
            for b in 0..a {
                cov[b * DIMS + a] = cov[a * DIMS + b];
            }
        }
        Self { mean, cov }
    }
}

/// Answer of the classifier: weights · description − offset; about 1 on the things, 0 elsewhere.
pub struct Judge {
    weights: [f64; DIMS],
    offset: f64,
}

impl Judge {
    /// Linear discriminant between the mean of the things and that of the rest, for the given spread.
    pub fn new(things: &[f64; DIMS], rest: &[f64; DIMS], cov: &[f64], ridge: f64) -> Self {
        let mut a = cov.to_vec();
        for k in 0..DIMS {
            a[k * DIMS + k] = a[k * DIMS + k] * (1.0 + ridge) + 0.5;
        }
        let d: [f64; DIMS] = std::array::from_fn(|k| things[k] - rest[k]);
        let mut weights: [f64; DIMS] = solve(&mut a, d);
        let gap = weights.iter().zip(&d).fold(0.0, |gap, (w, d)| gap + w * d);
        let mut offset = 0.0;
        for (w, r) in weights.iter_mut().zip(rest) {
            *w /= gap;
            offset += *w * r;
        }
        Self { weights, offset }
    }

    pub fn of(&self, v: &Rings) -> f64 {
        self.weights.iter().zip(v).fold(-self.offset, |s, (w, &v)| s + w * v as f64)
    }
}

/// The Cholesky factor of a symmetric positive matrix of n rows, in place (lower half).
fn factor(a: &mut [f64], n: usize) {
    for j in 0..n {
        for k in 0..j {
            a[j * n + j] -= a[j * n + k] * a[j * n + k];
        }
        a[j * n + j] = a[j * n + j].max(1e-9).sqrt();
        for i in j + 1..n {
            for k in 0..j {
                a[i * n + j] -= a[i * n + k] * a[j * n + k];
            }
            a[i * n + j] /= a[j * n + j];
        }
    }
}

/// First half of solving with a factor.
fn halfway<const N: usize>(l: &[f64], x: &mut [f64; N]) {
    for i in 0..N {
        let row = &l[i * N..][..=i];
        let v = row[..i].iter().zip(&*x).fold(x[i], |v, (l, x)| v - l * x);
        x[i] = v / row[i];
    }
}

/// Solves a · x = b for a symmetric positive a, which is lost.
pub fn solve<const N: usize>(a: &mut [f64], b: [f64; N]) -> [f64; N] {
    factor(a, N);
    let mut x = b;
    halfway(a, &mut x);
    for i in (0..N).rev() {
        for k in i + 1..N {
            x[i] -= a[k * N + i] * x[k];
        }
        x[i] /= a[i * N + i];
    }
    x
}

/// What the things have in common: their mean description, and the factor of how they differ.
pub struct Kind {
    mean: [f64; DIMS],
    l: Square,
}

impl Kind {
    pub fn new(mean: [f64; DIMS], cov: &[f64]) -> Self {
        let mut l = cov.to_vec();
        for k in 0..DIMS {
            l[k * DIMS + k] += 0.5;
        }
        factor(&mut l, DIMS);
        Self { mean, l }
    }

    /// How far a description is from that of the things, measured by how they differ among themselves.
    pub fn strangeness(&self, v: &Rings) -> f64 {
        let mut d: [f64; DIMS] = std::array::from_fn(|k| v[k] as f64 - self.mean[k]);
        halfway(&self.l, &mut d);
        d.iter().fold(0.0, |s, d| s + d * d) / DIMS as f64
    }
}

/// The answer at every second place for one size.
fn scan(f: &Field, size: f64, g: &Judge) -> Vec<f32> {
    let d = Discs::of(size * f.radius);
    let (cols, rows) = (f.w.div_ceil(2), f.h.div_ceil(2));
    let mut out = vec![-g.offset as f32; cols * rows];
    let mut discs = vec![[0f32; CHANNELS]; cols * RINGS.len()];
    for (r, out) in out.chunks_exact_mut(cols).enumerate() {
        discs.fill([0.0; CHANNELS]);
        for q in &d.rows {
            let from = ((2 * r + f.margin) as i32 + q.dy) as usize * f.stride + f.margin - q.half as usize;
            add_row(&mut discs[q.ring * cols..][..cols], &f.sums[from..], 2 * q.half as usize + 1);
        }
        for k in 0..RINGS.len() {
            let (before, disc) = discs.split_at(k * cols);
            let weights = &g.weights[k * CHANNELS..][..CHANNELS];
            if k > 0 {
                add_ring(out, &disc[..cols], before[(k - 1) * cols..].iter().copied(), d.area[k] - d.area[k - 1], weights);
            } else {
                add_ring(out, &disc[..cols], std::iter::repeat([0.0; CHANNELS]), d.area[k], weights);
            }
        }
    }
    out
}

/// A row of a disc for every second place: what lies between two running sums that are `wide` apart.
fn add_row(into: &mut [[f32; CHANNELS]], sums: &[[f32; CHANNELS]], wide: usize) {
    for ((to, a), b) in into.iter_mut().zip(sums.iter().step_by(2)).zip(sums[wide..].iter().step_by(2)) {
        for c in 0..CHANNELS {
            to[c] = (to[c] as f64 + (b[c] as f64 - a[c] as f64)) as f32;
        }
    }
}

fn add_ring(out: &mut [f32], disc: &[[f32; CHANNELS]], inner: impl Iterator<Item = [f32; CHANNELS]>, area: f64, w: &[f64]) {
    let n = 1.0 / area.max(1.0);
    for ((out, disc), inner) in out.iter_mut().zip(disc).zip(inner) {
        let d: [f64; CHANNELS] = std::array::from_fn(|c| disc[c] as f64 - inner[c] as f64);
        let l = d[0] * n;
        let q = d[4] * n * 16.0 - l * l;
        let spread = if q > 0.0 { q.sqrt() } else { 0.0 };
        *out = (*out as f64 + (w[0] * l + w[1] * d[1] * n + w[2] * d[2] * n + w[3] * d[3] * n + w[4] * spread)) as f32;
    }
}

/// Peaks over place and size, strongest first; nothing closer to a stronger one than `apart` radii. `sizes`: which of the `SIZES`, from …
/// to (inclusive).
pub fn peaks(f: &Field, g: &Judge, least: f64, apart: f64, sizes: (usize, usize)) -> Vec<Peak> {
    let sizes = &SIZES[sizes.0..=sizes.1];
    let next = libm::log(1.19); // (from one size to the next)
    let maps: Vec<Vec<f32>> = sizes.iter().map(|&s| scan(f, s, g)).collect();
    let (cols, rows) = (f.w.div_ceil(2), f.h.div_ceil(2));
    let mut all = Vec::new();
    for s in 0..sizes.len() {
        let near = &maps[s.saturating_sub(1)..(s + 2).min(sizes.len())];
        for y in 0..rows {
            let lines = y.saturating_sub(1)..(y + 2).min(rows);
            for x in 0..cols {
                let i = y * cols + x;
                let v = maps[s][i];
                if (v as f64) < least {
                    continue;
                }
                let places = x.saturating_sub(1)..(x + 2).min(cols);
                if near.iter().any(|m| lines.clone().any(|q| m[q * cols..][places.clone()].iter().any(|&o| o > v))) {
                    continue;
                }
                // (between the places and sizes looked at: the top of a parabola)
                let at = |s: usize, i: usize| maps[s][i] as f64;
                let top = |a: f64, b: f64| {
                    let bent = 2.0 * (a + b - 2.0 * v as f64);
                    clamp((a - b) / if bent == 0.0 { -1.0 } else { bent }, -0.5, 0.5)
                };
                let dx = if x > 0 && x < cols - 1 { top(at(s, i - 1), at(s, i + 1)) } else { 0.0 };
                let dy = if y > 0 && y < rows - 1 { top(at(s, i - cols), at(s, i + cols)) } else { 0.0 };
                let ds = if s > 0 && s < sizes.len() - 1 { top(at(s - 1, i), at(s + 1, i)) } else { 0.0 };
                all.push(Peak {
                    x: 2.0 * (x as f64 + dx),
                    y: 2.0 * (y as f64 + dy),
                    size: sizes[s] * libm::exp(ds * next),
                    score: v as f64,
                });
            }
        }
    }
    sort::down_by(&mut all, |p| p.score);
    // greedy, with a grid for the neighbours
    let cell = (apart * f.radius * sizes[sizes.len() - 1]).max(1.0);
    let mut grid: HashMap<(i32, i32), Vec<Peak>> = HashMap::new();
    all.retain(|p| {
        let (cx, cy) = ((p.x / cell).floor() as i32, (p.y / cell).floor() as i32);
        let close = |o: &Peak| hypot(o.x - p.x, o.y - p.y) < (apart * f.radius * (o.size + p.size)) / 2.0;
        let mut cells = (cy - 1..=cy + 1).flat_map(|v| (cx - 1..=cx + 1).map(move |u| (u, v)));
        let free = !cells.any(|c| grid.get(&c).is_some_and(|near| near.iter().any(close)));
        if free {
            grid.entry((cx, cy)).or_default().push(*p);
        }
        free
    });
    all
}
