//! Points, lines, polygons and projective maps. Corners run clockwise on the screen (y points down).
use crate::image::{Point, Quad};
use crate::num::{hypot, round};
use crate::sort;

pub fn dist(a: Point, b: Point) -> f64 {
    hypot(a.x - b.x, a.y - b.y)
}

/// Signed area, positive when the corners run clockwise.
pub fn polygon_area(p: &[Point]) -> f64 {
    let mut s = 0.0;
    for (i, a) in p.iter().enumerate() {
        let b = p[(i + 1) % p.len()];
        s += a.x * b.y - b.x * a.y;
    }
    s / 2.0
}

/// Convex hull (Andrew's monotone chain), clockwise.
pub fn convex_hull(mut points: Vec<Point>) -> Vec<Point> {
    sort::by(&mut points, |p| p.y);
    sort::by(&mut points, |p| p.x);
    if points.len() < 3 {
        return points;
    }
    let mut hull: Vec<Point> = Vec::with_capacity(32);
    let mut chain = |from: usize, p: Point| {
        while let [.., o, a] = hull[from..] {
            if (a.x - o.x) * (p.y - o.y) - (a.y - o.y) * (p.x - o.x) > 0.0 {
                break;
            }
            hull.pop();
        }
        hull.push(p);
        hull.len()
    };
    let mut len = 0;
    for &p in &points {
        len = chain(0, p);
    }
    // (the last of the one chain is the first of the other)
    let half = len - 1;
    for &p in points.iter().rev().skip(1) {
        chain(half, p);
    }
    hull.pop();
    if polygon_area(&hull) < 0.0 {
        hull.reverse();
    }
    hull
}

pub fn is_convex(p: &[Point]) -> bool {
    let n = p.len();
    let mut sign = 0.0;
    for i in 0..n {
        let (a, b, c) = (p[i], p[(i + 1) % n], p[(i + 2) % n]);
        let z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if z.abs() < 1e-9 {
            return false;
        }
        let s = if z > 0.0 { 1.0 } else { -1.0 };
        if sign == 0.0 {
            sign = s;
        } else if s != sign {
            return false;
        }
    }
    true
}

/// The angles at the corners, in degrees.
pub fn interior_angles(p: &Quad) -> [f64; 4] {
    std::array::from_fn(|i| {
        let (before, at, after) = (p[(i + 3) % 4], p[i], p[(i + 1) % 4]);
        let (ax, ay) = (before.x - at.x, before.y - at.y);
        let (bx, by) = (after.x - at.x, after.y - at.y);
        let c = (ax * bx + ay * by) / some(hypot(ax, ay) * hypot(bx, by));
        libm::acos(c.clamp(-1.0, 1.0)) * 180.0 / std::f64::consts::PI
    })
}

/// Drops the corner that spans the smallest triangle with its neighbours until `k` are left (Visvalingam–Whyatt).
pub fn reduce_polygon(poly: &[Point], k: usize) -> Option<Vec<Point>> {
    if poly.len() < k {
        return None;
    }
    let mut p = poly.to_vec();
    let span = |p: &[Point], i: usize| {
        let n = p.len();
        let (a, b, c) = (p[(i + n - 1) % n], p[i], p[(i + 1) % n]);
        ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)).abs()
    };
    let mut spans: Vec<f64> = (0..p.len()).map(|i| span(&p, i)).collect();
    while p.len() > k {
        let (mut least, mut at) = (f64::INFINITY, 0);
        for (i, &s) in spans.iter().enumerate() {
            if s < least {
                (least, at) = (s, i);
            }
        }
        p.remove(at);
        spans.remove(at);
        let n = p.len();
        for i in [(at + n - 1) % n, at % n] {
            spans[i] = span(&p, i);
        }
    }
    Some(p)
}

/// Four corners of a convex outline, in any order, as top left, top right, bottom right, bottom left; the top left one is
/// that with the smallest x + y.
pub fn order_quad(p: &[Point]) -> Quad {
    let cx = (p[0].x + p[1].x + p[2].x + p[3].x) / 4.0;
    let cy = (p[0].y + p[1].y + p[2].y + p[3].y) / 4.0;
    let mut round: [(f64, Point); 4] = std::array::from_fn(|i| (libm::atan2(p[i].y - cy, p[i].x - cx), p[i]));
    sort::few_by(&mut round, |r| r.0);
    let (mut start, mut best) = (0, f64::INFINITY);
    for (i, (_, p)) in round.iter().enumerate() {
        if p.x + p.y < best {
            (start, best) = (i, p.x + p.y);
        }
    }
    std::array::from_fn(|i| round[(start + i) % 4].1)
}

/// Is `p` inside the convex `q`, at least `margin` pixels from every side?
pub fn point_in_convex(p: Point, q: &Quad, margin: f64) -> bool {
    (0..4).all(|i| {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        let len = some(dist(a, b));
        ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len >= margin
    })
}

/// 1 for a length of nothing, so that it can be divided by.
pub fn some(len: f64) -> f64 {
    if len == 0.0 || len.is_nan() { 1.0 } else { len }
}

/// The part of a convex polygon inside the picture (pixel centres 0 … w − 1, 0 … h − 1).
pub fn clip_to_frame(poly: &[Point], w: usize, h: usize) -> Vec<Point> {
    let mut p = poly.to_vec();
    for (nx, ny, c) in [(1.0, 0.0, 0.0), (-1.0, 0.0, 1.0 - w as f64), (0.0, 1.0, 0.0), (0.0, -1.0, 1.0 - h as f64)] {
        let mut kept = Vec::with_capacity(p.len() + 1);
        for (i, &a) in p.iter().enumerate() {
            let b = p[(i + 1) % p.len()];
            let (da, db) = (nx * a.x + ny * a.y - c, nx * b.x + ny * b.y - c);
            if da >= 0.0 {
                kept.push(a);
            }
            if da * db < 0.0 {
                kept.push(Point { x: a.x + (b.x - a.x) * da / (da - db), y: a.y + (b.y - a.y) * da / (da - db) });
            }
        }
        p = kept;
    }
    p
}

/// The line nx · x + ny · y = c, with a normal of length 1.
#[derive(Clone, Copy, Debug)]
pub struct Line {
    pub nx: f64,
    pub ny: f64,
    pub c: f64,
}

pub fn line_through(a: Point, b: Point) -> Line {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = some(hypot(dx, dy));
    let (nx, ny) = (-dy / len, dx / len);
    Line { nx, ny, c: nx * a.x + ny * a.y }
}

pub fn intersect_lines(a: Line, b: Line) -> Option<Point> {
    let det = a.nx * b.ny - a.ny * b.nx;
    (det.abs() >= 1e-9).then_some(Point { x: (a.c * b.ny - a.ny * b.c) / det, y: (a.nx * b.c - a.c * b.nx) / det })
}

/// The line with the smallest weighted sum of squared distances to the points `some` of a list.
pub fn fit_line(xs: &[f32], ys: &[f32], weights: &[f32], some: &[u32]) -> Option<Line> {
    let n = xs.len().min(ys.len()).min(weights.len());
    let at = |i: u32| {
        let i = i as usize;
        assert!(i < n);
        (xs[i] as f64, ys[i] as f64, weights[i] as f64)
    };
    let (mut sum, mut mx, mut my) = (0.0, 0.0, 0.0);
    for &i in some {
        let (x, y, w) = at(i);
        sum += w;
        mx += w * x;
        my += w * y;
    }
    if sum <= 0.0 {
        return None;
    }
    (mx, my) = (mx / sum, my / sum);
    let (mut xx, mut yy, mut xy) = (0.0, 0.0, 0.0);
    for &i in some {
        let (x, y, w) = at(i);
        let (dx, dy) = (x - mx, y - my);
        xx += w * dx * dx;
        yy += w * dy * dy;
        xy += w * dx * dy;
    }
    let (nx, ny) = across(xx, xy, yy);
    Some(Line { nx, ny, c: nx * mx + ny * my })
}

/// The direction in which points with these second moments vary least.
pub fn across(xx: f64, xy: f64, yy: f64) -> (f64, f64) {
    let along = 0.5 * libm::atan2(2.0 * xy, xx - yy);
    (-libm::sin(along), libm::cos(along))
}

/// 1 for the pixels whose centre is inside.
pub fn polygon_mask(poly: &Quad, w: usize, h: usize) -> Vec<u8> {
    let mut mask = vec![0u8; w * h];
    let top = poly.iter().fold(f64::INFINITY, |v, p| v.min(p.y));
    let bottom = poly.iter().fold(f64::NEG_INFINITY, |v, p| v.max(p.y));
    let first = (top - 0.5).floor().max(0.0) as usize;
    let last = bottom.ceil().min(h as f64 - 1.0);
    let mut cuts: Vec<f64> = Vec::with_capacity(4);
    for y in first..(last + 1.0).max(0.0) as usize {
        let yc = y as f64 + 0.5;
        cuts.clear();
        for (i, a) in poly.iter().enumerate() {
            let b = poly[(i + 1) % 4];
            if (a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc) {
                cuts.push(a.x + (yc - a.y) * (b.x - a.x) / (b.y - a.y));
            }
        }
        sort::numbers(&mut cuts);
        for [a, b] in cuts.as_chunks().0 {
            let from = (a - 0.5).ceil().max(0.0);
            let to = ((b - 0.5).ceil() - 1.0).min(w as f64 - 1.0);
            if to >= from {
                mask[y * w + from as usize..=y * w + to as usize].fill(1);
            }
        }
    }
    mask
}

/// The pixel a place lies in, None outside the picture (pixel centres are at whole numbers).
#[inline(always)]
pub fn pixel_at(x: f64, y: f64, w: usize, h: usize) -> Option<usize> {
    let (x, y) = (round(x), round(y));
    (x >= 0.0 && y >= 0.0 && x < w as f64 && y < h as f64).then(|| y as usize * w + x as usize)
}

/// Row by row, last value 1.
pub type Map = [f64; 9];

/// Where a projective map takes a point.
pub fn apply(m: &Map, p: Point) -> Point {
    let z = m[6] * p.x + m[7] * p.y + m[8];
    Point { x: (m[0] * p.x + m[1] * p.y + m[2]) / z, y: (m[3] * p.x + m[4] * p.y + m[5]) / z }
}

pub fn invert(&[a, b, c, d, e, f, g, h, i]: &Map) -> Option<Map> {
    let (p, q, r) = (e * i - f * h, -(d * i - f * g), d * h - e * g);
    let det = a * p + b * q + c * r;
    if det.abs() < 1e-14 {
        return None;
    }
    let inv = [p, -(b * i - c * h), b * f - c * e, q, a * i - c * g, -(a * f - c * d), r, -(a * h - b * g), a * e - b * d];
    Some(inv.map(|v| v / det))
}

/// The corners of the unit square.
pub const UNIT: Quad = [Point { x: 0.0, y: 0.0 }, Point { x: 1.0, y: 0.0 }, Point { x: 1.0, y: 1.0 }, Point { x: 0.0, y: 1.0 }];

/// The projective map that takes each `src` to its `dst`; normalised as Hartley does it.
pub fn homography(src: Quad, dst: Quad) -> Option<Map> {
    let (ss, sx, sy) = normal(src);
    let (ds, dx, dy) = normal(dst);
    let mut m = [[0f64; 9]; 8];
    for i in 0..4 {
        let (x, y) = ((src[i].x - sx) * ss, (src[i].y - sy) * ss);
        let (u, v) = ((dst[i].x - dx) * ds, (dst[i].y - dy) * ds);
        m[2 * i] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y, u];
        m[2 * i + 1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y, v];
    }
    let h = solve(m)?;
    let own = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0];
    let to = [ss, 0.0, -ss * sx, 0.0, ss, -ss * sy, 0.0, 0.0, 1.0];
    let back = [1.0 / ds, 0.0, dx, 0.0, 1.0 / ds, dy, 0.0, 0.0, 1.0];
    let whole = product(back, product(own, to));
    let k = whole[8];
    if !k.is_finite() || k.abs() < 1e-14 {
        return None;
    }
    let whole = whole.map(|v| v / k);
    whole.iter().all(|v| v.is_finite()).then_some(whole)
}

/// Scale and centre that bring points to a mean distance of √2 from the origin.
fn normal(p: Quad) -> (f64, f64, f64) {
    let (mut cx, mut cy) = (0.0, 0.0);
    for q in p {
        cx += q.x;
        cy += q.y;
    }
    (cx, cy) = (cx / 4.0, cy / 4.0);
    let mut d = 0.0;
    for q in p {
        d += hypot(q.x - cx, q.y - cy);
    }
    d /= 4.0;
    (if d > 0.0 { std::f64::consts::SQRT_2 / d } else { 1.0 }, cx, cy)
}

/// Gaussian elimination with partial pivoting; the last column is the right side.
fn solve(mut m: [[f64; 9]; 8]) -> Option<[f64; 8]> {
    for col in 0..8 {
        let mut pivot = col;
        for r in col + 1..8 {
            if m[r][col].abs() > m[pivot][col].abs() {
                pivot = r;
            }
        }
        if m[pivot][col].abs() < 1e-12 {
            return None;
        }
        m.swap(pivot, col);
        for r in col + 1..8 {
            let f = m[r][col] / m[col][col];
            if f != 0.0 {
                for c in col..9 {
                    m[r][c] -= f * m[col][c];
                }
            }
        }
    }
    let mut x = [0f64; 8];
    for r in (0..8).rev() {
        let mut s = m[r][8];
        for c in r + 1..8 {
            s -= m[r][c] * x[c];
        }
        x[r] = s / m[r][r];
    }
    Some(x)
}

fn product(a: Map, b: Map) -> Map {
    std::array::from_fn(|i| {
        let (r, c) = (i / 3, i % 3);
        a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]
    })
}
