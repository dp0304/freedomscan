//! The edges of a picture (Canny): gradients of brightness and colour, thinned to lines, each point finer than a pixel.
use crate::channel::fast_gaussian_blur;
use crate::num::clamp;
use crate::plane::floats;

/// Smoothed planes of brightness and colour, and at every pixel the stronger of their two gradients.
pub struct Gradient {
    pub w: usize,
    pub h: usize,
    pub luma: Vec<f32>,
    pub chroma: Vec<f32>,
    pub x: Vec<f32>,
    pub y: Vec<f32>,
    pub size: Vec<f32>,
    most: f64,
    /// How often each size occurs, in steps of `step`.
    bins: [u32; 1024],
    step: f64,
}

/// Blur before the gradient is taken.
pub fn smooth(plane: &[u8], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    if (sigma - std::f64::consts::SQRT_2).abs() < 0.1 { blur27(plane, w, h) } else { fast_gaussian_blur(&floats(plane), w, h, sigma) }
}

/// Three 3 × 3 box blurs (σ = √2) of a byte plane in one go: weights 1 3 6 7 6 3 1 along each axis.
fn blur27(src: &[u8], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    let mut sum = vec![0i32; w + 6];
    let row = |y: isize| &src[y.clamp(0, h as isize - 1) as usize * w..][..w];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        let r: [&[u8]; 7] = std::array::from_fn(|k| row(y as isize + k as isize - 3));
        for (x, s) in sum[3..w + 3].iter_mut().enumerate() {
            let v = |k: usize| r[k][x] as i32;
            *s = v(0) + v(6) + 3 * (v(1) + v(5)) + 6 * (v(2) + v(4)) + 7 * v(3);
        }
        let (first, last) = (sum[3], sum[w + 2]);
        sum[..3].fill(first);
        sum[w + 3..].fill(last);
        for (o, s) in to.iter_mut().zip(sum.array_windows::<7>()) {
            let all = s[0] + s[6] + 3 * (s[1] + s[5]) + 6 * (s[2] + s[4]) + 7 * s[3];
            *o = all as f32 / 729.0;
        }
    }
    out
}

/// Sobel over three rows of the two planes. Returns the square of the greatest size.
fn sobel(luma: [&[f32]; 3], chroma: [&[f32]; 3], [gx, gy, size]: [&mut [f32]; 3]) -> f64 {
    let w = gx.len();
    assert!(gy.len() == w && size.len() == w && luma.iter().chain(&chroma).all(|r| r.len() == w));
    let mut most = 0f64;
    for x in 1..w - 1 {
        let of = |[a, b, c]: [&[f32]; 3]| {
            let v = |r: &[f32], i: usize| r[i] as f64;
            let dx = v(a, x + 1) + 2.0 * v(b, x + 1) + v(c, x + 1) - v(a, x - 1) - 2.0 * v(b, x - 1) - v(c, x - 1);
            let dy = v(c, x - 1) + 2.0 * v(c, x) + v(c, x + 1) - v(a, x - 1) - 2.0 * v(a, x) - v(a, x + 1);
            (dx, dy, dx * dx + dy * dy)
        };
        let (l, c) = (of(luma), of(chroma));
        let (dx, dy, square) = if c.2 > l.2 { c } else { l };
        gx[x] = dx as f32;
        gy[x] = dy as f32;
        size[x] = square.sqrt() as f32;
        if square > most {
            most = square;
        }
    }
    most
}

impl Gradient {
    pub fn of(luma: Vec<f32>, chroma: Vec<f32>, w: usize, h: usize) -> Self {
        let [mut x, mut y, mut size] = std::array::from_fn(|_| vec![0f32; w * h]);
        let mut most = 0f64;
        for v in 1..h - 1 {
            let three = |p: &'_ [f32]| -> [std::ops::Range<usize>; 3] {
                debug_assert!(p.len() == w * h);
                std::array::from_fn(|k| (v + k - 1) * w..(v + k) * w)
            };
            let row = v * w..(v + 1) * w;
            let square = sobel(
                three(&luma).map(|r| &luma[r]),
                three(&chroma).map(|r| &chroma[r]),
                [&mut x[row.clone()], &mut y[row.clone()], &mut size[row]],
            );
            most = most.max(square);
        }
        let most = most.sqrt();
        let mut bins = [0u32; 1024];
        let step = most.max(1.0) / 1023.0;
        for &s in &size {
            bins[(s as f64 / step) as usize] += 1;
        }
        Self { w, h, luma, chroma, x, y, size, most, bins, step }
    }

    /// The size that the share `p` of all pixels stay below.
    fn percentile(&self, p: f64) -> f64 {
        let n = (self.w * self.h) as f64;
        let mut sum = 0.0;
        for (b, &k) in self.bins.iter().enumerate() {
            sum += k as f64;
            if sum >= p * n {
                return (b as f64 + 0.5) * self.step;
            }
        }
        self.most
    }
}

/// `Strong`: against the strongest edges of the picture. `Fine`: against its grain, which keeps faint outlines on plain
/// grounds and drops the texture of busy ones; never stricter than `Strong`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
    Strong,
    Fine,
}

/// The edges of a picture: a mask, and the points of it with the direction across the edge (dark to bright).
pub struct Edges<'a> {
    pub g: &'a Gradient,
    pub mask: Vec<u8>,
    pub x: Vec<f32>,
    pub y: Vec<f32>,
    pub nx: Vec<f32>,
    pub ny: Vec<f32>,
    pub weight: Vec<f32>,
    /// The pixel of each point.
    pub at: Vec<u32>,
    /// Row y has the points rows[y] … rows[y + 1] − 1.
    rows: Vec<u32>,
}

/// Value between four pixels; places outside are those of the border.
pub fn between(p: &[f32], w: usize, h: usize, x: f64, y: f64) -> f64 {
    let x = if x < 0.0 { 0.0 } else { x.min(w as f64 - 1.0) };
    let y = if y < 0.0 { 0.0 } else { y.min(h as f64 - 1.0) };
    let (x0, y0) = (x as usize, y as usize);
    let (x1, y1) = (if x0 + 1 < w { x0 + 1 } else { x0 }, if y0 + 1 < h { y0 + 1 } else { y0 });
    let (fx, fy) = (x - x0 as f64, y - y0 as f64);
    let at = |x: usize, y: usize| p[y * w + x] as f64;
    let a = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * fx;
    let b = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * fx;
    a + (b - a) * fy
}

impl<'a> Edges<'a> {
    pub fn len(&self) -> usize {
        self.at.len()
    }
    pub fn is_empty(&self) -> bool {
        self.at.is_empty()
    }

    /// The points between two heights (and a few around them).
    pub fn among(&self, top: f64, bottom: f64) -> std::ops::Range<usize> {
        let h = self.g.h;
        let first = clamp((top - 1.0).floor(), 0.0, h as f64) as usize;
        let last = clamp((bottom + 2.0).ceil(), first as f64, h as f64) as usize;
        self.rows[first] as usize..self.rows[last] as usize
    }

    pub fn find(g: &'a Gradient, mode: Edge) -> Self {
        let (w, h) = (g.w, g.h);
        let mut e = Self {
            g,
            mask: vec![0u8; w * h],
            x: vec![],
            y: vec![],
            nx: vec![],
            ny: vec![],
            weight: vec![],
            at: vec![],
            rows: vec![0; h + 1],
        };
        if g.most < 1.0 {
            return e;
        }
        let strict = (0.3 * g.percentile(0.995)).max(20.0);
        let high = match mode {
            Edge::Strong => strict,
            Edge::Fine => strict.min((6.0 * g.percentile(0.5)).max(2.2 * g.percentile(0.8)).max(8.0)),
        };
        let ridges = ridges(g, 0.4 * high, high);
        // strong ones, and what hangs on them
        let mut stack: Vec<u32> = Vec::with_capacity(4096);
        for (i, (&r, m)) in ridges.iter().zip(&mut e.mask).enumerate() {
            if r == 2 {
                *m = 1;
                stack.push(i as u32);
            }
        }
        while let Some(i) = stack.pop() {
            let i = i as usize;
            for j in [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1] {
                if ridges[j] != 0 && e.mask[j] == 0 {
                    e.mask[j] = 1;
                    stack.push(j as u32);
                }
            }
        }
        e.points();
        e
    }

    /// Where exactly the gradient is greatest on the way across, for every pixel of the mask.
    fn points(&mut self) {
        let Gradient { w, h, x: gx, y: gy, size, .. } = self.g;
        let (w, h) = (*w, *h);
        let count = self.mask.iter().map(|&m| m as usize).sum();
        for list in [&mut self.x, &mut self.y, &mut self.nx, &mut self.ny, &mut self.weight] {
            list.reserve_exact(count);
        }
        self.at.reserve_exact(count);
        for y in 0..h {
            self.rows[y] = self.at.len() as u32;
            for x in 0..w {
                let i = y * w + x;
                if self.mask[i] == 0 {
                    continue;
                }
                let here = size[i] as f64;
                let (dx, dy) = (gx[i] as f64 / here, gy[i] as f64 / here);
                let (fx, fy) = (x as f64, y as f64);
                let before = between(size, w, h, fx - dx, fy - dy);
                let after = between(size, w, h, fx + dx, fy + dy);
                let bend = before - 2.0 * here + after;
                let off = clamp(if bend < 0.0 { 0.5 * (before - after) / bend } else { 0.0 }, -0.5, 0.5);
                self.x.push((fx + off * dx) as f32);
                self.y.push((fy + off * dy) as f32);
                self.nx.push(dx as f32);
                self.ny.push(dy as f32);
                self.weight.push(here as f32);
                self.at.push(i as u32);
            }
        }
        self.rows[h] = self.at.len() as u32;
    }
}

/// Pixels whose gradient is greater than that of both neighbours across the edge: 1 from `low` on, 2 from `high` on.
fn ridges(g: &Gradient, low: f64, high: f64) -> Vec<u8> {
    let (w, h) = (g.w, g.h);
    let mut out = vec![0u8; w * h];
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let i = y * w + x;
            let here = g.size[i];
            if (here as f64) < low {
                continue;
            }
            let (gx, gy) = (g.x[i], g.y[i]);
            let (ax, ay) = (gx.abs() as f64, gy.abs() as f64);
            let away = if ay <= ax * 0.41421356 {
                1
            } else if ay >= ax * 2.41421356 {
                w
            } else if (gx > 0.0) == (gy > 0.0) {
                w + 1
            } else {
                w - 1
            };
            if here > g.size[i - away] && here >= g.size[i + away] {
                out[i] = if here as f64 >= high { 2 } else { 1 };
            }
        }
    }
    out
}
