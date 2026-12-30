//! Long receipts photographed in parts → one picture.
//!
//! Every shot is straightened on its own, so neighbouring strips differ by a few per cent in scale, by shear (the edge of the frame that cuts
//! a strip is not a printed row) and by some perspective. For each seam:
//!
//! 1. A coarse search, 64 px wide on evenly lit luma: overlap × vertical scale × shear by normalized cross-correlation; the few best overlaps
//!    stay candidates.
//! 2. Blocks are matched (about 256 px wide) inside each candidate overlap, and a homography between the strips is fitted by RANSAC; the
//!    candidate that most blocks support wins.
//! 3. The confidence drops when few blocks agree or another overlap fits almost as well (receipts repeat similar lines).
//!
//! Strips are joined at a quiet row (between lines of text) near the middle of the overlap; the lower strip is aligned with the upper one at
//! the seam and eased back to its own geometry below it. Two strips without a reliable match are put one below the other.
use std::cell::OnceCell;
use std::f64::consts::SQRT_2;

use crate::channel::box_blur;
use crate::image::Image;
use crate::num::{byte, clamp, hypot, round, smoothstep};
use crate::plane::{floats, luma_plane};
use crate::resample::resample_plane;
use crate::sort;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Smallest and largest overlap tried, as a fraction of the shorter segment.
    pub least: f64,
    pub most: f64,
    /// Matches whose blocks correlate below this on average don't count.
    pub correlation: f64,
    /// Largest relative difference in vertical scale between consecutive shots.
    pub scale: f64,
}

pub struct Seam {
    /// Overlap in rows of the result (0 = no reliable match).
    pub overlap: f64,
    /// Correlation of the match; 0 without one.
    pub score: f64,
    /// 0 … 1: how many matched blocks agree, and how clearly this overlap beats every other one.
    pub confidence: f64,
    /// Vertical scale of the lower segment relative to the upper one (both at the width of the result).
    pub scale: f64,
}

/// Where the pixels of a segment ended up.
pub struct Placement {
    /// Rows top … top + rows − 1 of the result come from this segment.
    pub top: usize,
    pub rows: usize,
    /// Point (x, y) of the result shows the segment's point (x · step_x, from + (y − top) · step), but for the first `blend` rows: they ease
    /// from `align` into that.
    pub from: f64,
    pub step: f64,
    pub step_x: f64,
    pub blend: usize,
    /// What lines this segment up with the previous one at the seam.
    pub align: Option<Mat>,
}

pub struct Stitched {
    pub image: Image,
    pub seams: Vec<Seam>,
    pub placements: Vec<Placement>,
}

/// 3 × 3, row by row.
pub type Mat = [f64; 9];

const COARSE: usize = 64;
const FINE: usize = 256;
/// Largest shear searched (rows of B per column), about 5.7°.
const MAX_SHEAR: f64 = 0.1;

#[derive(Clone)]
struct Plane {
    px: Vec<f32>,
    w: usize,
    h: usize,
    /// Pixels of the plane per pixel of the picture, across and down.
    kx: f64,
    ky: f64,
}

impl Plane {
    fn of(luma: &[f32], img: &Image, width: usize) -> Self {
        let w = img.width.min(width).max(2);
        let h = round((img.height * w) as f64 / img.width as f64).max(2.0) as usize;
        let px = resample_plane(luma, img.width, img.height, w, h);
        Self { px, w, h, kx: w as f64 / img.width as f64, ky: h as f64 / img.height as f64 }
    }

    /// Luma minus its local mean: lighting and exposure drop out.
    fn even(self) -> Self {
        let mean = box_blur(&self.px, self.w, self.h, round(self.w as f64 / 8.0).max(2.0) as usize);
        Self { px: self.px.iter().zip(&mean).map(|(v, m)| v - m).collect(), ..self }
    }

    /// Smeared along the rows, so that the drift from side to side between shots (perspective, about ±3 % of the width) does not break the
    /// match.
    fn smeared(&self) -> Self {
        let r = round(self.w as f64 / 24.0).max(1.0) as usize;
        let mean = |row: &[f32], x: usize| {
            let near = &row[x.saturating_sub(r)..(x + r + 1).min(self.w)];
            (near.iter().fold(0.0, |s, &v| s + v as f64) / near.len() as f64) as f32
        };
        let px = self.px.chunks_exact(self.w).flat_map(|row| (0..self.w).map(move |x| mean(row, x))).collect();
        Self { px, ..*self }
    }

    /// Row r of this plane at a scale and shear (`Candidate`), into `out`.
    fn sheared(&self, r: usize, s: f64, g: f64, out: &mut [f32]) {
        let w = self.w;
        let middle = w as f64 / 2.0;
        for (x, out) in out.iter_mut().enumerate() {
            let y = clamp(r as f64 / s + g * (x as f64 + 0.5 - middle), 0.0, self.h as f64 - 1.0);
            let y0 = (y as usize).min(self.h - 2);
            let f = y - y0 as f64;
            *out = (self.px[y0 * w + x] as f64 * (1.0 - f) + self.px[(y0 + 1) * w + x] as f64 * f) as f32;
        }
    }

    /// Strength of its edges: |dx| + |dy|.
    fn energy(&self) -> Vec<f32> {
        let (w, px) = (self.w, &self.px);
        let mut out = vec![0f32; px.len()];
        for y in 0..self.h - 1 {
            for i in y * w..(y + 1) * w - 1 {
                let v = px[i] as f64;
                out[i] = ((px[i + 1] as f64 - v).abs() + (px[i + w] as f64 - v).abs()) as f32;
            }
        }
        out
    }
}

/// A segment with the planes that are matched.
struct Shot<'a> {
    img: &'a Image,
    /// Evenly lit coarse luma, and the same smeared along the rows (for the search of the overlap).
    even: Plane,
    coarse: Plane,
    fine: Plane,
    energy: OnceCell<Vec<f32>>,
}

impl<'a> Shot<'a> {
    fn of(img: &'a Image, narrowest: usize) -> Self {
        let luma = floats(&luma_plane(img));
        let even = Plane::of(&luma, img, COARSE.min(narrowest)).even();
        Self { img, coarse: even.smeared(), even, fine: Plane::of(&luma, img, FINE.min(narrowest)), energy: OnceCell::new() }
    }

    /// Strength of the edges at a point of the picture.
    fn ink(&self, x: f64, y: f64) -> f64 {
        let p = &self.fine;
        let e = self.energy.get_or_init(|| p.energy());
        let at = |v: f64, n: usize| clamp(v.floor(), 0.0, n as f64 - 1.0) as usize;
        e[at(y * p.ky, p.h) * p.w + at(x * p.kx, p.w)] as f64
    }
}

fn apply(m: &Mat, x: f64, y: f64) -> (f64, f64) {
    let w = m[6] * x + m[7] * y + m[8];
    ((m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w)
}

fn mul(a: &Mat, b: &Mat) -> Mat {
    std::array::from_fn(|k| (0..3).fold(0.0, |s, q| s + a[k / 3 * 3 + q] * b[q * 3 + k % 3]))
}

fn invert(&[a, b, c, d, e, f, g, h, i]: &Mat) -> Option<Mat> {
    let (p, q, r) = (e * i - f * h, -(d * i - f * g), d * h - e * g);
    let det = a * p + b * q + c * r;
    let all = [p, -(b * i - c * h), b * f - c * e, q, a * i - c * g, -(a * f - c * d), r, -(a * h - b * g), a * e - b * d];
    (det.abs() >= 1e-12).then(|| all.map(|v| v / det))
}

/// Solves a · x = v by elimination; None when it is singular.
fn solve<const N: usize>(mut a: [[f64; N]; N], mut v: [f64; N]) -> Option<[f64; N]> {
    for c in 0..N {
        let p = (c + 1..N).fold(c, |p, r| if a[r][c].abs() > a[p][c].abs() { r } else { p });
        if a[p][c].abs() < 1e-10 {
            return None;
        }
        a.swap(c, p);
        v.swap(c, p);
        for r in c + 1..N {
            let f = a[r][c] / a[c][c];
            if f != 0.0 {
                for k in c..N {
                    a[r][k] -= f * a[c][k];
                }
                v[r] -= f * v[c];
            }
        }
    }
    let mut x = [0.0; N];
    for r in (0..N).rev() {
        let s = (r + 1..N).fold(v[r], |s, k| s - a[r][k] * x[k]);
        x[r] = s / a[r][r];
    }
    Some(x)
}

/// An overlap that may be the right one, in pixels of the coarse planes.
#[derive(Clone, Copy)]
struct Candidate {
    /// Rows of A.
    rows: usize,
    /// Row of B = (row of A − (height of A − rows)) / s + g · (x − w / 2).
    s: f64,
    g: f64,
    score: f64,
}

/// The place of the peak between equally spaced values around the largest one (−0.5 … 0.5).
fn peak(before: f64, own: f64, after: f64) -> f64 {
    let d = before - 2.0 * own + after;
    if d < 0.0 { clamp((0.5 * (before - after)) / d, -0.5, 0.5) } else { 0.0 }
}

/// How far B lies to the side of A (coarse pixels) in a candidate, from the planes that are not smeared: shots turned against each other also
/// shift sideways in the overlap.
fn aside(a: &Plane, b: &Plane, c: &Candidate) -> f64 {
    let f = a.w;
    let reach = round(0.1 * f as f64).max(1.0) as i32;
    let rows = c.rows.min(((b.h as f64 - 1.0) * c.s) as usize);
    if rows < 2 {
        return 0.0;
    }
    let mut bs = vec![0f32; rows * f];
    for (r, row) in bs.chunks_exact_mut(f).enumerate() {
        b.sheared(r, c.s, c.g, row);
    }
    let above = &a.px[(a.h - c.rows) * f..];
    let score = |t: i32| {
        let (mut sa, mut sb, mut saa, mut sbb, mut sab) = (0.0, 0.0, 0.0, 0.0, 0.0);
        let (from, to) = ((-t).max(0) as usize, (f as i32).min(f as i32 - t) as usize);
        for (a, b) in above.chunks_exact(f).zip(bs.chunks_exact(f)) {
            let b = &b[(from as i32 + t) as usize..];
            for (&a, &b) in a[from..to].iter().zip(b) {
                let (a, b) = (a as f64, b as f64);
                sa += a;
                sb += b;
                saa += a * a;
                sbb += b * b;
                sab += a * b;
            }
        }
        let n = (rows * (to - from)) as f64;
        let d = (saa - (sa * sa) / n) * (sbb - (sb * sb) / n);
        (if d > 0.0 { (sab - (sa * sb) / n) / d.sqrt() } else { -2.0 }) as f32 as f64
    };
    let v: Vec<f64> = (-reach..=reach).map(score).collect();
    let middle = reach as usize;
    let best = (0..v.len()).fold(middle, |best, k| if v[k] > v[best] { k } else { best });
    if v[best] < v[middle] + 0.02 {
        return 0.0;
    }
    let sub = if best > 0 && best < 2 * middle { peak(v[best - 1], v[best], v[best + 1]) } else { 0.0 };
    best as f64 - middle as f64 + sub
}

fn coarse_search(a: &Plane, b: &Plane, o: &Options) -> Vec<Candidate> {
    let f = a.w;
    let shorter = a.h.min(b.h) as f64;
    let lo = round(o.least * shorter).max(2.0) as usize;
    let hi = ((o.most * shorter) as usize).max(lo);
    // sums over the last rows of A
    let sums = |px: &mut dyn Iterator<Item = &[f32]>| {
        let mut all = vec![(0.0, 0.0)];
        for row in px {
            let own = row.iter().fold((0.0, 0.0), |(s, q), &v| (s + v as f64, q + v as f64 * v as f64));
            let last = all[all.len() - 1];
            all.push((last.0 + own.0, last.1 + own.1));
        }
        all
    };
    let of_a = sums(&mut a.px.rchunks_exact(f));
    let mut best = vec![(-2f32, 0f32, 0f32); hi + 1];
    let scales = round(o.scale / 0.02) as i32;
    let shears = round((MAX_SHEAR * f as f64) / 2.0).max(1.0) as i32;
    let mut bs = vec![0f32; f * (((b.h as f64 - 1.0) * (1.0 + o.scale)) as usize + 2)];
    for si in -scales..=scales {
        let s = if scales > 0 { 1.0 + (si as f64 * o.scale) / scales as f64 } else { 1.0 };
        let rows = ((b.h as f64 - 1.0) * s) as usize + 1;
        let top = hi.min(rows);
        if top < lo {
            continue;
        }
        for gi in -shears..=shears {
            let g = (2 * gi) as f64 / f as f64;
            for (r, row) in bs.chunks_exact_mut(f).take(top).enumerate() {
                b.sheared(r, s, g, row);
            }
            let of_b = sums(&mut bs.chunks_exact(f).take(top));
            for rows in lo..=top {
                let n = (rows * f) as f64;
                let ((a1, a2), (b1, b2)) = (of_a[rows], of_b[rows]);
                let va = a2 - (a1 * a1) / n;
                let vb = b2 - (b1 * b1) / n;
                // there must be something in both (standard deviation of 2 levels), else any offset "matches"
                if va < 4.0 * n || vb < 4.0 * n {
                    continue;
                }
                let sab = a.px[(a.h - rows) * f..].iter().zip(&bs).fold(0.0, |s, (&a, &b)| s + a as f64 * b as f64);
                let v = (sab - (a1 * b1) / n) / (va * vb).sqrt();
                if v > best[rows].0 as f64 {
                    best[rows] = (v as f32, s as f32, g as f32);
                }
            }
        }
    }
    // local maxima over the overlap, strongest first, apart by at least 8 % of the overlap
    let is_peak = |&rows: &usize| {
        let v = best[rows].0;
        v > -2.0 && !(rows > lo && best[rows - 1].0 > v) && !(rows < hi && best[rows + 1].0 >= v)
    };
    let candidate = |rows: usize| {
        let (score, s, g) = best[rows];
        Candidate { rows, s: s as f64, g: g as f64, score: score as f64 }
    };
    let mut peaks: Vec<Candidate> = (lo..=hi).filter(is_peak).map(candidate).collect();
    sort::down_by(&mut peaks, |p| p.score);
    let mut out: Vec<Candidate> = Vec::new();
    for p in peaks {
        if out.iter().all(|q| q.rows.abs_diff(p.rows) as f64 > (0.08 * q.rows as f64).max(2.0)) {
            out.push(p);
        }
        if out.len() == 3 {
            break;
        }
    }
    out
}

/// A block of A and where it was found in B.
#[derive(Clone, Copy)]
struct Pair {
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    ncc: f64,
}

/// Blocks on a grid over A's part of the overlap (from row `top` of the fine plane on). Each is compared with B resampled around the
/// position `predict` gives, through the local Jacobian of `predict` (so that shear, rotation and scale inside a block do not blur the
/// correlation), at whole pixels up to ±`reach`, refined to less than one. Also how many blocks had something in them.
fn match_blocks(a: &Plane, b: &Plane, top: f64, predict: &dyn Fn(f64, f64) -> (f64, f64), reach: usize, rows: usize) -> (Vec<Pair>, i32) {
    let foot = a.h as f64;
    let span = foot - top;
    let size = clamp(round(a.w as f64 / 8.0), 8.0, 32.0);
    // (B starts at the top of the overlap: leave room to search above and below)
    let bh = size.min(span.floor() - 10.0);
    if bh < 8.0 {
        return (Vec::new(), 0);
    }
    let rows = clamp(((span - bh) / (bh / 2.0)).floor() + 1.0, 1.0, rows as f64);
    // thin overlaps get more, narrower blocks per row
    let cols = clamp(round(24.0 / rows), 6.0, 10.0);
    let bw = size.min((a.w as f64 / cols).floor() - 2.0).max(8.0);
    let n = bw * bh;
    let (bw, bh) = (bw as usize, bh as usize);
    let (half_w, half_h) = (bw as f64 / 2.0, bh as f64 / 2.0);
    let (pw, ph) = (bw + 2 * reach, bh + 2 * reach);
    let side = 2 * reach + 1;
    let mut own = vec![0f32; bw * bh];
    let mut patch = vec![0f32; pw * ph];
    // sums and sums of squares over the patch, from its corner
    let mut sums = vec![(0.0f64, 0.0f64); (pw + 1) * (ph + 1)];
    let mut tried = 0;
    let mut out = Vec::new();
    for ry in 0..rows as usize {
        let cy = if rows == 1.0 { (top + foot) / 2.0 } else { top + 1.0 + half_h + ((span - 2.0 - bh as f64) * ry as f64) / (rows - 1.0) };
        for cx in 0..cols as usize {
            let ccx = ((cx as f64 + 0.5) * a.w as f64) / cols;
            let (x0, y0) = (round(ccx - half_w), round(cy - half_h));
            if x0 < 0.0 || y0 < 0.0 || x0 as usize + bw > a.w || y0 as usize + bh > a.h {
                continue;
            }
            let block = || (0..bh).flat_map(|y| &a.px[(y0 as usize + y) * a.w + x0 as usize..][..bw]);
            let (sa, saa) = block().fold((0.0, 0.0), |(s, q), &v| (s + v as f64, q + v as f64 * v as f64));
            let va = saa - (sa * sa) / n;
            if va < 36.0 * n {
                continue; // flat paper: standard deviation below 6 levels
            }
            tried += 1;
            let mean = sa / n;
            for (own, &v) in own.iter_mut().zip(block()) {
                *own = (v as f64 - mean) as f32;
            }
            // B around the predicted centre, through the local Jacobian
            let (ax, ay) = (x0 + half_w, y0 + half_h);
            let (px, py) = predict(ax, ay);
            let (qx, qy) = predict(ax + 1.0, ay);
            let (rx, ry) = predict(ax, ay + 1.0);
            let (ja, jc, jb, jd) = (qx - px, qy - py, rx - px, ry - py);
            let place = |u: f64, v: f64| (px + ja * u + jb * v, py + jc * u + jd * v);
            let in_b = |u: f64, v: f64| {
                let (x, y) = place(u, v);
                x >= 0.0 && y >= 0.0 && x <= b.w as f64 && y <= b.h as f64
            };
            for (j, row) in patch.chunks_exact_mut(pw).enumerate() {
                let v = j as f64 + 0.5 - ph as f64 / 2.0;
                for (i, out) in row.iter_mut().enumerate() {
                    let u = i as f64 + 0.5 - pw as f64 / 2.0;
                    let (x, y) = place(u, v);
                    let (x, y) = (clamp(x - 0.5, 0.0, b.w as f64 - 1.0), clamp(y - 0.5, 0.0, b.h as f64 - 1.0));
                    let (x0, y0) = ((x as usize).min(b.w - 2), (y as usize).min(b.h - 2));
                    let (fx, fy) = (x - x0 as f64, y - y0 as f64);
                    let k = y0 * b.w + x0;
                    let [p, q, r, s] = [b.px[k], b.px[k + 1], b.px[k + b.w], b.px[k + b.w + 1]].map(f64::from);
                    let t = p + (q - p) * fx;
                    let foot = r + (s - r) * fx;
                    *out = (t + (foot - t) * fy) as f32;
                }
            }
            for (j, row) in patch.chunks_exact(pw).enumerate() {
                let (above, to) = sums[j * (pw + 1)..].split_at_mut(pw + 1);
                let (mut s, mut q) = (0.0, 0.0);
                for (i, &v) in row.iter().enumerate() {
                    s += v as f64;
                    q += v as f64 * v as f64;
                    to[i + 1] = (above[i + 1].0 + s, above[i + 1].1 + q);
                }
            }
            // by how far it is moved down and across
            let mut scores = vec![-2f32; side * side];
            let (mut best, mut at) = (-2.0, (reach, reach));
            for (dy, dx) in (0..side).flat_map(|dy| (0..side).map(move |dx| (dy, dx))) {
                // the block at this offset must lie inside B
                let (u, v) = (dx as f64 - reach as f64 - half_w, dy as f64 - reach as f64 - half_h);
                if ![(u, v), (u + bw as f64, v), (u, v + bh as f64), (u + bw as f64, v + bh as f64)].iter().all(|&(u, v)| in_b(u, v)) {
                    continue;
                }
                let corner = |x: usize, y: usize| sums[(dy + y) * (pw + 1) + dx + x];
                let (all, right, left, none) = (corner(bw, bh), corner(bw, 0), corner(0, bh), corner(0, 0));
                let sb = all.0 - right.0 - left.0 + none.0;
                let vb = all.1 - right.1 - left.1 + none.1 - (sb * sb) / n;
                if vb < 4.0 * n {
                    continue;
                }
                let mut cross = 0.0;
                for (own, row) in own.chunks_exact(bw).zip(patch.chunks_exact(pw).skip(dy)) {
                    cross = own.iter().zip(&row[dx..]).fold(cross, |s, (&a, &b)| s + a as f64 * b as f64);
                }
                let v = cross / (va * vb).sqrt();
                scores[dy * side + dx] = v as f32;
                if v > best {
                    (best, at) = (v, (dx, dy));
                }
            }
            if best < 0.5 {
                continue;
            }
            let (dx, dy) = at;
            // a clear peak: the best score away from it must be lower (random texture and repeated letters give many similar ones)
            let far = |k: usize| (k % side).abs_diff(dx) > 2 || (k / side).abs_diff(dy) > 2;
            let away = scores.iter().enumerate().filter(|(k, _)| far(*k)).fold(-2f32, |m, (_, &v)| m.max(v));
            if best - (away as f64) < 0.05 {
                continue;
            }
            // the peak must be interior: at the edge of the window or of B it may lie beyond
            let inner = dx > 0 && dy > 0 && dx + 1 < side && dy + 1 < side;
            let beside = |k: usize| scores[k] as f64;
            let k = dy * side + dx;
            let around = inner.then(|| [beside(k - 1), beside(k + 1), beside(k - side), beside(k + side)]);
            let Some([l, r, t, f]) = around.filter(|v| v.iter().all(|v| *v > -2.0)) else {
                tried -= 1;
                continue;
            };
            let (u, v) = (dx as f64 - reach as f64 + peak(l, best, r), dy as f64 - reach as f64 + peak(t, best, f));
            let (bx, by) = place(u, v);
            out.push(Pair { ax, ay, bx, by, ncc: best });
        }
    }
    (out, tried)
}

/// Models of how B lies to A, from the simplest on.
#[derive(Clone, Copy)]
enum Model {
    Shift,
    /// A shift and a vertical shear: x' = x + tx, y' = y + g x + ty.
    Shear,
    Affine,
    Homography,
}

fn fit(model: Model, p: &[Pair], some: &[usize]) -> Option<Mat> {
    let n = some.len() as f64;
    let mean = |of: &dyn Fn(&Pair) -> f64| some.iter().fold(0.0, |s, &i| s + of(&p[i])) / n;
    match model {
        Model::Shift => Some([1.0, 0.0, mean(&|p| p.bx - p.ax), 0.0, 1.0, mean(&|p| p.by - p.ay), 0.0, 0.0, 1.0]),
        Model::Shear => {
            let (mx, tx, dy) = (mean(&|p| p.ax), mean(&|p| p.bx - p.ax), mean(&|p| p.by - p.ay));
            let (mut sxx, mut sxy) = (0.0, 0.0);
            for p in some.iter().map(|&i| &p[i]) {
                let d = p.ax - mx;
                sxx += d * d;
                sxy += d * (p.by - p.ay - dy);
            }
            let g = if sxx > 1e-6 { sxy / sxx } else { 0.0 };
            Some([1.0, 0.0, tx, g, 1.0, dy - g * mx, 0.0, 0.0, 1.0])
        }
        Model::Affine => {
            if some.len() < 3 {
                return None;
            }
            let (mut m, mut vx, mut vy) = ([[0.0; 3]; 3], [0.0; 3], [0.0; 3]);
            for p in some.iter().map(|&i| &p[i]) {
                let row = [p.ax, p.ay, 1.0];
                for r in 0..3 {
                    for c in 0..3 {
                        m[r][c] += row[r] * row[c];
                    }
                    vx[r] += row[r] * p.bx;
                    vy[r] += row[r] * p.by;
                }
            }
            let ([a, b, c], [d, e, f]) = (solve(m, vx)?, solve(m, vy)?);
            Some([a, b, c, d, e, f, 0.0, 0.0, 1.0])
        }
        Model::Homography => homography(p, some),
    }
}

/// Least squares on normalized points (h33 = 1); None when they are degenerate.
fn homography(p: &[Pair], some: &[usize]) -> Option<Mat> {
    if some.len() < 4 {
        return None;
    }
    let n = some.len() as f64;
    let some = || some.iter().map(|&i| &p[i]);
    let sums = some().fold([0.0; 4], |[a, b, c, d], p| [a + p.ax, b + p.ay, c + p.bx, d + p.by]);
    let [max, may, mbx, mby] = sums.map(|s| s / n);
    let (da, db) = some().fold((0.0, 0.0), |(a, b), p| (a + hypot(p.ax - max, p.ay - may), b + hypot(p.bx - mbx, p.by - mby)));
    let scale = |d: f64| if d > 1e-9 { (SQRT_2 * n) / d } else { 1.0 };
    let (sa, sb) = (scale(da), scale(db));
    let (mut m, mut v) = ([[0.0; 8]; 8], [0.0; 8]);
    let mut add = |row: [f64; 8], rhs: f64| {
        for r in 0..8 {
            if row[r] == 0.0 {
                continue;
            }
            for c in 0..8 {
                m[r][c] += row[r] * row[c];
            }
            v[r] += row[r] * rhs;
        }
    };
    for p in some() {
        let (x, y) = ((p.ax - max) * sa, (p.ay - may) * sa);
        let (u, w) = ((p.bx - mbx) * sb, (p.by - mby) * sb);
        add([x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y], u);
        add([0.0, 0.0, 0.0, x, y, 1.0, -w * x, -w * y], w);
    }
    let h = solve(m, v).filter(|h| h.iter().all(|v| v.is_finite()))?;
    let own = std::array::from_fn(|k| h.get(k).copied().unwrap_or(1.0));
    let to_a = [sa, 0.0, -sa * max, 0.0, sa, -sa * may, 0.0, 0.0, 1.0];
    let from_b = [1.0 / sb, 0.0, mbx, 0.0, 1.0 / sb, mby, 0.0, 0.0, 1.0];
    let all = mul(&from_b, &mul(&own, &to_a));
    Some(all.map(|v| v / all[8]))
}

/// The part of A that B covers.
struct Region {
    w: f64,
    top: f64,
    foot: f64,
}

/// Whether a map between neighbouring shots can be: all over the overlap columns map about 1 : 1, rows scale within the searched range, the
/// shear stays small and the projective denominator varies by less than ±20 %.
fn plausible(m: &Mat, r: &Region, o: &Options) -> bool {
    for x in [0.0, r.w / 2.0, r.w] {
        for y in [r.top, (r.top + r.foot) / 2.0, r.foot] {
            let den = m[6] * x + m[7] * y + m[8];
            if !(0.8..=1.25).contains(&den) && !den.is_nan() {
                return false;
            }
            let ((u0, v0), (u1, v1), (u2, v2)) = (apply(m, x, y), apply(m, x + 1.0, y), apply(m, x, y + 1.0));
            if (u1 - u0 - 1.0).abs() > 0.12 || (v2 - v0 - 1.0).abs() > 1.5 * o.scale + 0.02 {
                return false;
            }
            if (v1 - v0).abs() > 1.5 * MAX_SHEAR || (u2 - u0).abs() > 1.5 * MAX_SHEAR {
                return false;
            }
        }
    }
    true
}

/// RANSAC over pairs of blocks, then the simplest model that explains the inliers about as well: a shift, an affine map, or (with at least 12
/// inliers spread over the overlap) a homography. The map, and which pairs keep to it within `far` pixels.
fn robust_fit(p: &[Pair], far: f64, region: &Region, o: &Options) -> Option<(Mat, Vec<usize>)> {
    if p.len() < 4 {
        return None;
    }
    let (first, last) = p.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), p| (a.min(p.ay), b.max(p.ay)));
    // blocks in one thin band cannot tell scale (or perspective): shift and shear only
    let thin = last - first < 0.12 * region.w;
    let off = |m: &Mat, p: &Pair| {
        let (x, y) = apply(m, p.ax, p.ay);
        (x - p.bx, y - p.by)
    };
    let inliers = |m: &Mat| -> Vec<usize> {
        let near = |i: &usize| {
            let (x, y) = off(m, &p[*i]);
            hypot(x, y) <= far
        };
        (0..p.len()).filter(near).collect()
    };
    let mut seed = 0x2545_f491u32;
    let mut best: Vec<usize> = Vec::new();
    let (model, k) = if thin { (Model::Shear, 2) } else { (Model::Homography, 4) };
    for _ in 0..150 {
        if best.len() >= p.len() {
            break;
        }
        let mut pick: Vec<usize> = Vec::with_capacity(k);
        while pick.len() < k {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let one = seed as usize % p.len();
            if !pick.contains(&one) {
                pick.push(one);
            }
        }
        let Some(m) = fit(model, p, &pick).filter(|m| plausible(m, region, o)) else { continue };
        let own = inliers(&m);
        if own.len() > best.len() {
            best = own;
        }
    }
    if best.len() < 4 {
        return None;
    }
    let all = [Model::Shift, Model::Shear, Model::Affine, Model::Homography];
    let models = &all[..if thin {
        2
    } else if best.len() >= 12 {
        4
    } else {
        3
    }];
    let mut result = None;
    for _ in 0..3 {
        let fits: Vec<(f64, Mat)> = models
            .iter()
            .filter_map(|&model| fit(model, p, &best).filter(|m| plausible(m, region, o)))
            .map(|m| {
                let squares = best.iter().fold(0.0, |s, &i| {
                    let (x, y) = off(&m, &p[i]);
                    s + (x * x + y * y)
                });
                ((squares / best.len() as f64).sqrt(), m)
            })
            .collect();
        let least = fits.iter().fold(f64::INFINITY, |m, f| if f.0 < m || f.0.is_nan() { f.0 } else { m });
        if !least.is_finite() {
            return result;
        }
        let Some(&(_, m)) = fits.iter().find(|f| f.0 <= least + 0.25) else { return result };
        let own = inliers(&m);
        if own.len() < 4 {
            return result;
        }
        let settled = own == best;
        result = Some((m, own.clone()));
        if settled {
            break;
        }
        best = own;
    }
    result
}

/// How B lies to A.
struct Match {
    /// Pixels of A → pixels of B.
    map: Mat,
    score: f64,
}

/// Coarse candidates → what blocks support → the best homography between A and B, with its confidence.
fn match_pair(a: &Shot, b: &Shot, o: &Options) -> Option<(Match, f64)> {
    let (ca, cb, fa, fb) = (&a.coarse, &b.coarse, &a.fine, &b.fine);
    let candidates = coarse_search(ca, cb, o);
    let reach = round(fb.w as f64 / 32.0).max(4.0);
    const FAR: f64 = 1.5; // pixels of the fine plane
    struct Fit {
        map: Mat,
        inliers: f64,
        blocks: f64,
        ncc: f64,
        support: f64,
    }
    let mut fits: Vec<Fit> = Vec::new();
    let (ra, rb, rx) = (fa.ky / ca.ky, fb.ky / cb.ky, fa.kx / ca.kx);
    // Pairs are fitted in pixels of the picture × width of the fine plane / width on both axes, where two shots of the same scale differ by a
    // pure shift (the rows of fine planes are rounded for each shot).
    let (na, nb) = (fa.kx / fa.ky, fb.kx / fb.ky);
    let even = |(mut p, tried): (Vec<Pair>, i32)| {
        for p in &mut p {
            (p.ay, p.by) = (p.ay * na, p.by * nb);
        }
        (p, tried)
    };
    for c in candidates.iter().filter(|c| c.score >= 0.5 * o.correlation) {
        // the coarse model in units of the fine plane
        let tx = aside(&a.even, &b.even, c);
        let above = (ca.h - c.rows) as f64;
        let first = |x: f64, y: f64| {
            let row = (y / ra - above) / c.s + c.g * (x / rx - ca.w as f64 / 2.0);
            (x + tx * rx, row * rb)
        };
        let top = (above * ra).max(0.0);
        let region = Region { w: fa.w as f64, top: top * na, foot: fa.h as f64 * na };
        // a few rows of blocks with a wide search screen the candidate, then a full grid with a narrow one
        let (pairs, _) = even(match_blocks(fa, fb, top, &first, reach as usize, 4));
        let Some((m, _)) = robust_fit(&pairs, FAR, &region, o) else { continue };
        let second = |x: f64, y: f64| {
            let (u, v) = apply(&m, x, y * na);
            (u, v / nb)
        };
        let (pairs, tried) = even(match_blocks(fa, fb, top, &second, round(reach / 3.0).max(2.0) as usize, 10));
        let Some((m, inliers)) = robust_fit(&pairs, FAR, &region, o) else { continue };
        let n = inliers.len() as f64;
        let ncc = inliers.iter().fold(0.0, |s, &i| s + pairs[i].ncc) / n;
        let to_a = [fa.kx, 0.0, 0.0, 0.0, fa.kx, 0.0, 0.0, 0.0, 1.0];
        let from_b = [1.0 / fb.kx, 0.0, 0.0, 0.0, 1.0 / fb.kx, 0.0, 0.0, 0.0, 1.0];
        fits.push(Fit { map: mul(&from_b, &mul(&m, &to_a)), inliers: n, blocks: tried as f64, ncc, support: ncc * n });
    }
    // most blocks of a true overlap agree; chance matches convince only a few
    let good = |f: &Fit| f.inliers >= 6.0 && f.inliers >= 0.5 * f.blocks && f.ncc >= o.correlation;
    let best = (0..fits.len()).filter(|&k| good(&fits[k])).reduce(|a, b| if fits[b].support > fits[a].support { b } else { a })?;
    let second = fits.iter().enumerate().filter(|(k, _)| *k != best).fold(0.0f64, |m, (_, f)| m.max(f.support));
    let best = &fits[best];
    let confidence = clamp((best.inliers - 3.0) / 8.0, 0.0, 1.0)
        * clamp((best.inliers / best.blocks - 0.4) / 0.4, 0.0, 1.0)
        * clamp((best.ncc - o.correlation) / 0.2, 0.0, 1.0)
        * clamp((1.0 - second / best.support) / 0.3, 0.0, 1.0);
    Some((Match { map: best.map, score: best.ncc }, confidence))
}

/// The row of A from `lo` to `hi` where a seam crosses the least ink in A and in B.
fn quiet_row(a: &Shot, b: &Shot, map: &Mat, lo: f64, hi: f64, middle: f64) -> f64 {
    let step = 1.0 / a.fine.ky;
    let (mut best, mut least) = (middle, f64::INFINITY);
    let mut y = lo;
    while y <= hi {
        let mut cost = 0.0;
        for i in (0..a.fine.w).step_by(2) {
            let x = (i as f64 + 0.5) / a.fine.kx;
            cost += a.ink(x, y) + a.ink(x, y - step) + a.ink(x, y + step);
            let (bx, by) = apply(map, x, y);
            cost += b.ink(bx, by);
        }
        cost *= 1.0 + (0.5 * (y - middle).abs()) / (hi - lo).max(1.0);
        if cost < least {
            (least, best) = (cost, y);
        }
        y += step;
    }
    best
}

/// A pure shift by whole rows when the map is one within 0.3 px (at the same width): nothing is blurred by resampling then.
fn snapped(m: Mat, a: &Image, b: &Image, from: f64) -> Mat {
    if a.width != b.width {
        return m;
    }
    let (w, h) = (a.width as f64, a.height as f64);
    let middle = (from + h) / 2.0;
    let ty = round(apply(&m, w / 2.0, middle).1 - middle);
    let off = |&(x, y): &(f64, f64)| {
        let (bx, by) = apply(&m, x, y);
        (bx - x).abs() > 0.3 || (by - (y + ty)).abs() > 0.3
    };
    if [(0.0, from), (w, from), (0.0, h), (w, h)].iter().any(off) { m } else { [1.0, 0.0, 0.0, 0.0, 1.0, ty, 0.0, 0.0, 1.0] }
}

/// A segment in the result.
struct Part<'a> {
    img: &'a Image,
    /// Pixels of the segment per pixel of the result, across.
    fx: f64,
    top: f64,
    rows: f64,
    from: f64,
    step: f64,
    /// Result → segment at the seam above, where there is a match.
    seam: Option<Mat>,
    /// Rows below the seam over which that eases into the segment's own map, and over which the two shots fade into each other (they rarely
    /// share the exposure).
    ease: f64,
    fade: f64,
}

impl Part<'_> {
    /// Row of the segment that row y of the result shows, by its own map.
    fn row(&self, y: f64) -> f64 {
        self.from + (y - self.top) * self.step
    }

    fn map(&self) -> Mat {
        [self.fx, 0.0, 0.0, 0.0, self.step, self.from - self.top * self.step, 0.0, 0.0, 1.0]
    }

    fn point(&self, x: f64, y: f64) -> (f64, f64) {
        let own = (x * self.fx, self.row(y));
        let r = y - self.top;
        let Some(m) = self.seam.as_ref().filter(|_| r < self.ease) else { return own };
        let (hx, hy) = apply(m, x, y);
        let w = if r <= 0.0 { 0.0 } else { smoothstep(0.0, 1.0, r / self.ease) };
        (hx + (own.0 - hx) * w, hy + (own.1 - hy) * w)
    }

    /// Adds `share` of what it shows at a point (bilinear, its edges go on beyond it).
    fn add(&self, (x, y): (f64, f64), share: f64, to: &mut [f32; 4]) {
        let (w, h, px) = (self.img.width, self.img.height, &self.img.px);
        let (fx, fy) = (clamp(x - 0.5, 0.0, w as f64 - 1.0), clamp(y - 0.5, 0.0, h as f64 - 1.0));
        let (x0, y0) = (fx as usize, fy as usize);
        let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
        let (ax, ay) = (fx - x0 as f64, fy - y0 as f64);
        let four = [px[y0 * w + x0], px[y0 * w + x1], px[y1 * w + x0], px[y1 * w + x1]].map(u32::to_le_bytes);
        for (c, to) in to.iter_mut().enumerate() {
            let [p, q, r, s] = four.map(|p| p[c] as f64);
            let t = p + (q - p) * ax;
            let b = r + (s - r) * ax;
            *to = (*to as f64 + (t + (b - t) * ay) * share) as f32;
        }
    }
}

/// The segments in order, one below the other.
pub fn stitch(images: &[&Image], o: &Options) -> Stitched {
    let width = images[0].width;
    let w = width as f64;
    let narrowest = images.iter().map(|img| img.width).min().unwrap_or(width);
    let shots: Vec<Shot> = images.iter().map(|img| Shot::of(img, narrowest)).collect();
    let part = |i: usize| {
        let (img, fx) = (images[i], images[i].width as f64 / w);
        Part { img, fx, top: 0.0, rows: 0.0, from: 0.0, step: fx, seam: None, ease: 0.0, fade: 0.0 }
    };
    let rest = |p: &Part| ((p.img.height as f64 - p.from) / p.step + 1e-6).floor().max(0.0);
    let mut parts: Vec<Part> = vec![part(0)];
    let mut seams = Vec::new();
    for (i, pair) in shots.windows(2).enumerate() {
        let (a, b) = (pair[0].img, pair[1].img);
        let above = &mut parts[i];
        let mut next = part(i + 1);
        let height = a.height as f64;
        // the row of A that the first row of B covers (in the middle)
        let matched = match_pair(&pair[0], &pair[1], o).and_then(|(m, confidence)| {
            let from = invert(&m.map).map_or(height, |back| apply(&back, (w / 2.0) * next.fx, 0.0).1);
            (from > 0.0 && from < height - 1.0).then_some((m, confidence, from))
        });
        let Some((m, confidence, from)) = matched else {
            above.rows = rest(above);
            next.top = above.top + above.rows;
            seams.push(Seam { overlap: 0.0, score: 0.0, confidence: 0.0, scale: 1.0 });
            parts.push(next);
            continue;
        };
        let map = snapped(m.map, a, b, from);
        let overlap = height - from;
        let middle = from + overlap / 2.0;
        let cut = quiet_row(&pair[0], &pair[1], &map, middle - overlap / 4.0, middle + overlap / 4.0, middle);
        next.top = round(above.top + (cut - above.from) / above.step).max(above.top + 1.0);
        above.rows = next.top - above.top;
        let (x, y) = ((w / 2.0) * above.fx, above.row(next.top));
        let (yb, yb2) = (apply(&map, x, y).1, apply(&map, x, y + above.step).1);
        (next.from, next.step) = (yb, yb2 - yb);
        // result → A (its own map) → B: where its pixels must come from at the seam
        next.seam = Some(mul(&map, &above.map()));
        seams.push(Seam {
            overlap: round(overlap / above.step),
            score: m.score,
            confidence: round(confidence * 1000.0) / 1000.0,
            scale: round(((yb2 - yb) / above.step) * (above.fx / next.fx) * 10000.0) / 10000.0,
        });
        parts.push(next);
    }
    let n = parts.len();
    parts[n - 1].rows = rest(&parts[n - 1]);
    for i in 1..n {
        let (above, own) = (&parts[i - 1], &parts[i]);
        let Some(m) = &own.seam else { continue };
        // (nothing to ease when the map at the seam is the segment's own)
        let same = m.iter().zip(own.map()).all(|(v, own)| (v - own).abs() < 1e-9);
        let ease = if same { 0.0 } else { round((0.5 * own.rows).min((0.5 * w).max(32.0))) };
        let room = [0.0, w / 2.0, w].iter().fold(f64::INFINITY, |least, &x| least.min(apply(m, x, own.top).1 / own.step));
        let below = (above.img.height as f64 - above.row(own.top)) / above.step;
        let fade = clamp(0.04 * w, 4.0, 40.0).min(room - 2.0).min(below - 2.0).min(above.rows / 2.0).min(own.rows / 2.0);
        (parts[i].ease, parts[i].fade) = (ease, fade.floor().max(0.0));
    }
    let height = (parts[n - 1].top + parts[n - 1].rows) as usize;
    let mut px = Vec::with_capacity(width * height);
    for (i, p) in parts.iter().enumerate() {
        let whole = p.fx == 1.0 && p.step == 1.0 && p.from.fract() == 0.0;
        for r in 0..p.rows as usize {
            let r = r as f64;
            let y = p.top + r + 0.5;
            // the neighbour to fade into, and its share
            let next = parts.get(i + 1).filter(|next| next.fade > 0.0 && p.rows - r <= next.fade);
            let other = if p.fade > 0.0 && r < p.fade {
                Some((&parts[i - 1], 0.5 - (r + 0.5) / (2.0 * p.fade)))
            } else {
                next.map(|next| (next, 0.5 - (p.rows - r - 0.5) / (2.0 * next.fade)))
            };
            if other.is_none() && whole && (p.seam.is_none() || r >= p.ease) {
                let row = clamp(p.row(y).floor(), 0.0, p.img.height as f64 - 1.0) as usize;
                px.extend_from_slice(&p.img.px[row * width..][..width]);
                continue;
            }
            px.extend((0..width).map(|x| {
                let x = x as f64 + 0.5;
                let mut sum = [0f32; 4];
                p.add(p.point(x, y), 1.0 - other.map_or(0.0, |o| o.1), &mut sum);
                if let Some((o, share)) = other {
                    o.add(o.point(x, y), share, &mut sum);
                }
                u32::from_le_bytes(sum.map(|v| byte(v as f64)))
            }));
        }
    }
    let placement = |p: &Part| Placement {
        top: p.top as usize,
        rows: p.rows as usize,
        from: p.from,
        step: p.step,
        step_x: p.fx,
        blend: p.ease as usize,
        align: p.seam.map(|m| m.map(|v| v / m[8])),
    };
    Stitched { image: Image::new(width, height, px), seams, placements: parts.iter().map(placement).collect() }
}
