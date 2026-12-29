//! An outline of four corners: how well the edges of a picture support it, and lines fitted to the edges near its sides.
use super::edges::{Edges, between};
use crate::geometry::{
    Line, dist, fit_line, interior_angles, intersect_lines, is_convex, line_through, order_quad, pixel_at, polygon_area,
};
use crate::image::{Point, Quad};
use crate::num::{clamp, hypot, order, round};

#[derive(Clone, Debug)]
pub struct Scored {
    pub quad: Quad,
    pub rank: f64,
    /// 0 … 1.
    pub confidence: f64,
    /// Per side, the share of it with an edge under it.
    pub support: [f64; 4],
    /// All sides were fitted to edges with the lighter side inside, as those of a page.
    pub bright: bool,
}

impl Scored {
    /// The support of the side that has least of it.
    pub fn least(&self) -> f64 {
        least(&self.support)
    }
}

pub fn least(v: &[f64]) -> f64 {
    v.iter().fold(f64::INFINITY, |a, &b| if b < a { b } else { a })
}

pub fn centre(q: &Quad) -> Point {
    Point { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4.0, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4.0 }
}

/// Length of the shortest side.
pub fn shortest(q: &Quad) -> f64 {
    (0..4).fold(f64::INFINITY, |s, i| s.min(dist(q[i], q[(i + 1) % 4])))
}

/// Does the side a → b run along the border of the picture?
pub fn on_border(a: Point, b: Point, w: usize, h: usize) -> bool {
    let (right, bottom) = (w as f64 - 2.5, h as f64 - 2.5);
    (a.x <= 1.5 && b.x <= 1.5) || (a.y <= 1.5 && b.y <= 1.5) || (a.x >= right && b.x >= right) || (a.y >= bottom && b.y >= bottom)
}

/// The share of a side with an edge along it, at most two pixels away.
fn side_support(e: &Edges, a: Point, b: Point) -> f64 {
    let g = e.g;
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = hypot(dx, dy);
    if len < 1.0 {
        return 0.0;
    }
    let (nx, ny) = (-dy / len, dx / len);
    let samples = round(len / 2.0).max(16.0);
    let mut hits = 0;
    for s in 0..samples as usize {
        let t = 0.05 + 0.9 * (s as f64 + 0.5) / samples;
        let (x, y) = (a.x + dx * t, a.y + dy * t);
        let hit = [0.0, -1.0, 1.0, -2.0, 2.0].iter().any(|off| {
            pixel_at(x + nx * off, y + ny * off, g.w, g.h)
                .is_some_and(|i| e.mask[i] != 0 && (g.x[i] as f64 * nx + g.y[i] as f64 * ny).abs() >= 0.8 * g.size[i] as f64)
        });
        hits += usize::from(hit);
    }
    hits as f64 / samples
}

/// Inside minus outside, of brightness and colour: medians along the side a → b. The outline of a page always shows some
/// step (even white on white, 7 to 15 levels); a ruled line, or a line of text whose letters are closed, shows none.
pub fn side_step(e: &Edges, a: Point, b: Point, middle: Point) -> (f64, f64) {
    let g = e.g;
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = hypot(dx, dy);
    if len < 1.0 {
        return (0.0, 0.0);
    }
    let (mut nx, mut ny) = (-dy / len, dx / len);
    if (a.x - middle.x) * nx + (a.y - middle.y) * ny < 0.0 {
        (nx, ny) = (-nx, -ny);
    }
    let off = clamp(round(g.w.max(g.h) as f64 / 160.0), 2.0, 6.0);
    let mut steps = [[0f32; 15]; 2];
    for k in 0..15 {
        let t = 0.05 + 0.9 * (k as f64 + 0.5) / 15.0;
        let (x, y) = (a.x + dx * t, a.y + dy * t);
        for (plane, to) in [&g.luma, &g.chroma].into_iter().zip(&mut steps) {
            let inside = between(plane, g.w, g.h, x - nx * off, y - ny * off);
            let outside = between(plane, g.w, g.h, x + nx * off, y + ny * off);
            to[k] = (inside - outside) as f32;
        }
    }
    let [luma, chroma] = steps.map(|mut s| {
        s.sort_unstable_by(f32::total_cmp);
        s[7] as f64
    });
    (luma, chroma)
}

/// How good an outline is; None for one that cannot be a page.
pub fn evaluate(q: &[Point], e: &Edges, min_area: f64) -> Option<Scored> {
    if q.len() != 4 || !q.iter().all(|p| p.x.is_finite() && p.y.is_finite()) {
        return None;
    }
    let quad = order_quad(q);
    let (w, h) = (e.g.w as f64, e.g.h as f64);
    // corners may lie outside the picture (a page partly out of view), but not far
    let (mx, my) = (0.15 * w, 0.15 * h);
    if quad.iter().any(|p| p.x < -mx || p.y < -my || p.x > w - 1.0 + mx || p.y > h - 1.0 + my) || !is_convex(&quad) {
        return None;
    }
    let area = polygon_area(&quad);
    if area < min_area {
        return None;
    }
    let short = 0.06 * w.min(h);
    if (0..4).any(|i| dist(quad[i], quad[(i + 1) % 4]) < short) {
        return None;
    }
    let mut square = 1f64;
    for a in interior_angles(&quad) {
        if !(25.0..=155.0).contains(&a) {
            return None;
        }
        let off = (a - 90.0).abs();
        if off > 35.0 {
            square = square.min(clamp(1.0 - (off - 35.0) / 30.0, 0.3, 1.0));
        }
    }
    let middle = centre(&quad);
    let mut support = [0f64; 4];
    // sides along the border of the picture: the page goes on out there
    let mut border = [false; 4];
    for i in 0..4 {
        let (a, b) = (quad[i], quad[(i + 1) % 4]);
        border[i] = on_border(a, b, e.g.w, e.g.h);
        let mut s = side_support(e, a, b);
        // an edge with the same surface on both sides (a line on the page) is no outline
        if s > 0.0 {
            let (luma, chroma) = side_step(e, a, b, middle);
            s *= clamp(luma.abs().max(chroma.abs()) / 4.0, 0.1, 1.0);
        }
        support[i] = s;
    }
    let total = |s: [f64; 4]| 0.55 * ((s[0] + s[1] + s[2] + s[3]) / 4.0) + 0.45 * least(&s).min(1.0);
    let all = total(support);
    // For the rank only, one or two sides that are cut off count as half supported: a page that runs out of the picture beats
    // the part of it that ends at a line of text. The confidence keeps to the evidence.
    let cut = border.iter().filter(|&&b| b).count();
    let ranked =
        if (1..=2).contains(&cut) { total(std::array::from_fn(|i| if border[i] { support[i].max(0.4) } else { support[i] })) } else { all };
    let share = area / (w * h);
    let large = (share / 0.1).sqrt().min(1.0);
    // what runs out of the picture ranks below what is in full view
    let whole = if cut_off(&quad, e.g.w, e.g.h) { 0.85 } else { 1.0 };
    let rank = ranked * (0.6 + 0.4 * (share / 0.5).sqrt().min(1.0)) * square * whole;
    Some(Scored { quad, rank, confidence: clamp(all * large * square, 0.0, 1.0), support, bright: false })
}

/// Is a corner out of the picture, by more than 1 % of its size?
pub fn cut_off(q: &Quad, w: usize, h: usize) -> bool {
    let m = 0.01 * w.max(h) as f64;
    q.iter().any(|p| p.x < -m || p.y < -m || p.x > w as f64 - 1.0 + m || p.y > h as f64 - 1.0 + m)
}

/// How far the points `some` lie from a line, and the one in the middle of these.
fn residuals(e: &Edges, line: Line, some: &[u32]) -> (Vec<f32>, f64) {
    let off: Vec<f32> =
        some.iter().map(|&i| (line.nx * e.x[i as usize] as f64 + line.ny * e.y[i as usize] as f64 - line.c).abs() as f32).collect();
    let mut sorted = off.clone();
    let half = sorted.len() / 2;
    let middle = *sorted.select_nth_unstable_by(half, f32::total_cmp).1;
    (off, middle as f64)
}

/// The line through the points `some`, twice fitted again without the strays: those farther off than `reach`, or 2.5 times
/// the median, as long as there are `enough`.
fn fit_trimmed(e: &Edges, mut some: Vec<u32>, reach: f64, enough: f64) -> Option<Line> {
    let mut line = fit_line(&e.x, &e.y, &e.weight, &some)?;
    for _ in 0..2 {
        let (off, middle) = residuals(e, line, &some);
        let limit = reach.max(2.5 * middle);
        let near: Vec<u32> = some.iter().zip(&off).filter(|(_, d)| **d as f64 <= limit).map(|(&i, _)| i).collect();
        if (near.len() as f64) < enough {
            break;
        }
        some = near;
        match fit_line(&e.x, &e.y, &e.weight, &some) {
            Some(next) => line = next,
            None => break,
        }
    }
    Some(line)
}

/// A line fitted to the edge points close to the side a → b that run the same way.
fn fit_side(e: &Edges, a: Point, b: Point) -> Option<Line> {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = hypot(dx, dy);
    if len < 4.0 {
        return None;
    }
    let (ux, uy) = (dx / len, dy / len);
    let (nx, ny) = (-uy, ux);
    let reach = (0.03 * len).max(2.5);
    let mut some = Vec::new();
    for i in e.among(a.y.min(b.y) - reach, a.y.max(b.y) + reach) {
        let (rx, ry) = (e.x[i] as f64 - a.x, e.y[i] as f64 - a.y);
        let d = rx * nx + ry * ny;
        if d > reach || d < -reach {
            continue;
        }
        let t = (rx * ux + ry * uy) / len;
        if t < 0.04 || t > 0.96 || (e.nx[i] as f64 * nx + e.ny[i] as f64 * ny).abs() < 0.9 {
            continue;
        }
        some.push(i as u32);
    }
    if (some.len() as f64) < (0.2 * len).max(8.0) {
        return None;
    }
    fit_trimmed(e, some, 1.0, (0.15 * len).max(6.0))
}

/// The outline with each side moved to the edge next to it; None when there is no edge at all.
pub fn refine(q: &Quad, e: &Edges) -> Option<Quad> {
    let fitted: [Option<Line>; 4] = std::array::from_fn(|i| fit_side(e, q[i], q[(i + 1) % 4]));
    if fitted.iter().all(Option::is_none) {
        return None;
    }
    meet(q, std::array::from_fn(|i| fitted[i].unwrap_or_else(|| line_through(q[i], q[(i + 1) % 4]))))
}

/// Corners where the lines of neighbouring sides cross; None when one of them jumps too far.
fn meet(q: &Quad, lines: [Line; 4]) -> Option<Quad> {
    let mut out = *q;
    for i in 0..4 {
        let p = intersect_lines(lines[(i + 3) % 4], lines[i])?;
        if dist(p, q[i]) > 0.25 * dist(q[i], q[(i + 1) % 4]).min(dist(q[i], q[(i + 3) % 4])) {
            return None;
        }
        out[i] = p;
    }
    Some(out)
}

/// Where to look for a side: so far inside and outside of the guess (pixels, outward positive), and for what.
struct Search {
    from: f64,
    to: f64,
    /// The innermost of the well supported lines instead of the nearest one.
    innermost: bool,
    /// Only edges that are lighter inside.
    inward: bool,
    /// Only lines with a clearly lighter inside: a page against what it lies on.
    bright: bool,
}

/// Angles that are tried: 13 of them, half a degree apart.
const ANGLES: usize = 13;

/// A line for a side of which the guess is rough: all edge points in a band around it that run about the same way vote for
/// an angle and an offset; of the lines with at least 60 % of the most votes the nearest one wins. (A guess that cuts a round
/// corner lies inside the outline and has no edge of its own; one that lies on an edge must not jump to a parallel one.)
/// Points on the arc of a round corner drop out as strays.
fn fit_far(e: &Edges, a: Point, b: Point, middle: Point, search: &Search) -> Option<Line> {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = hypot(dx, dy);
    if len < 8.0 {
        return None;
    }
    let (ux, uy) = (dx / len, dy / len);
    let (mut nx, mut ny) = (-uy, ux);
    if (a.x - middle.x) * nx + (a.y - middle.y) * ny < 0.0 {
        (nx, ny) = (-nx, -ny);
    }
    let (mx, my) = ((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
    let far = search.from.abs().max(search.to.abs());
    let mut some: Vec<u32> = Vec::new();
    // along the side from its middle, and outward
    let mut places: Vec<(f64, f64)> = Vec::new();
    for i in e.among(a.y.min(b.y) - far, a.y.max(b.y) + far) {
        let (rx, ry) = (e.x[i] as f64 - mx, e.y[i] as f64 - my);
        let d = rx * nx + ry * ny;
        if d > search.to || d < search.from {
            continue;
        }
        let s = rx * ux + ry * uy;
        if s < -0.44 * len || s > 0.44 * len {
            continue;
        }
        let same = e.nx[i] as f64 * nx + e.ny[i] as f64 * ny;
        if same.abs() < 0.94 || (search.inward && same > 0.0) {
            continue;
        }
        some.push(i as u32);
        places.push((s, d));
    }
    if (some.len() as f64) < (0.12 * len).max(8.0) {
        return None;
    }
    let shift = len / 2.0 * libm::tan(3.0 * std::f64::consts::PI / 180.0);
    let first = search.from - shift - 2.0;
    let offsets = (search.to - search.from + 2.0 * (shift + 2.0)).ceil() as usize + 1;
    let slopes: [f64; ANGLES] = std::array::from_fn(|a| libm::tan((a as f64 - 6.0) * 0.5 * std::f64::consts::PI / 180.0));
    let mut votes = vec![0f32; ANGLES * offsets];
    for (slope, votes) in slopes.iter().zip(votes.chunks_exact_mut(offsets)) {
        for (s, d) in &places {
            let off = d - s * slope - first;
            let b = off.floor();
            let share = off - b;
            if b >= 0.0 && b + 1.0 < offsets as f64 {
                let two = &mut votes[b as usize..][..2];
                two[0] = (two[0] as f64 + (1.0 - share)) as f32;
                two[1] = (two[1] as f64 + share) as f32;
            }
        }
    }
    let mut smooth = vec![0f32; ANGLES * offsets];
    let mut most = 0f64;
    for (from, to) in votes.chunks_exact(offsets).zip(smooth.chunks_exact_mut(offsets)) {
        for (v, o) in from.array_windows::<3>().zip(&mut to[1..]) {
            let v = 0.25 * v[0] as f64 + 0.5 * v[1] as f64 + 0.25 * v[2] as f64;
            *o = v as f32;
            most = most.max(v);
        }
    }
    if most <= 0.0 {
        return None;
    }
    // how much lighter it is inside of a line, the median along it
    let step = |a: usize, b: usize| {
        let mut v: [f64; 9] = std::array::from_fn(|k| {
            let s = ((k + 1) as f64 / 10.0 - 0.5) * 0.88 * len;
            let d = b as f64 + first + s * slopes[a];
            let (x, y) = (mx + ux * s, my + uy * s);
            let at = |d: f64| between(&e.g.luma, e.g.w, e.g.h, x + nx * d, y + ny * d);
            at(d - 3.0) - at(d + 3.0)
        });
        v.sort_unstable_by(f64::total_cmp);
        v[4]
    };
    let mut found: Option<(f64, usize, usize)> = None;
    for b in 1..offsets - 1 {
        for a in 0..ANGLES {
            let v = smooth[a * offsets + b];
            if (v as f64) < 0.6 * most {
                continue;
            }
            let top = (a.saturating_sub(1)..=(a + 1).min(ANGLES - 1))
                .all(|a| smooth[a * offsets + b.saturating_sub(2)..=a * offsets + (b + 2).min(offsets - 1)].iter().all(|o| *o <= v));
            if !top || (search.bright && step(a, b) < 10.0) {
                continue;
            }
            let off = b as f64 + first;
            let off = if search.innermost { off } else { off.abs() };
            if found.is_none_or(|f| off < f.0) {
                found = Some((off, a, b));
            }
        }
    }
    let (_, a, b) = found?;
    let (slope, off) = (slopes[a], b as f64 + first);
    let near: Vec<u32> = some.iter().zip(&places).filter(|(_, (s, d))| (d - s * slope - off).abs() <= 1.5).map(|(&i, _)| i).collect();
    let enough = (0.1 * len).max(6.0);
    if (near.len() as f64) < enough {
        return None;
    }
    fit_trimmed(e, near, 0.75, enough)
}

/// `refine` with a wider reach, for a guess that is rough. `bright`: only when all four sides are lighter inside.
pub fn refine_far(q: &Quad, e: &Edges, bright: bool) -> Option<Quad> {
    let middle = centre(q);
    let band = clamp(0.06 * shortest(q), 4.0, 18.0);
    let search = Search { from: -band, to: band, innermost: false, inward: false, bright };
    let mut lines = [Line { nx: 0.0, ny: 0.0, c: 0.0 }; 4];
    let mut fitted = 0;
    for i in 0..4 {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        lines[i] = match fit_far(e, a, b, middle, &search) {
            Some(line) => {
                fitted += 1;
                line
            }
            None if bright => return None,
            None => line_through(a, b),
        };
    }
    if fitted == 0 { None } else { meet(q, lines) }
}

/// The outline just inside `q` on all four sides (a screen in its bezel, a whiteboard in its frame, the pages in a cover):
/// the innermost parallel edge, lighter inside, within 15 % of the shorter side.
pub fn peel(q: &Quad, e: &Edges) -> Option<Quad> {
    let middle = centre(q);
    let search = Search { from: -0.15 * shortest(q), to: -2.0, innermost: true, inward: true, bright: false };
    let mut lines = [Line { nx: 0.0, ny: 0.0, c: 0.0 }; 4];
    for i in 0..4 {
        lines[i] = fit_far(e, q[i], q[(i + 1) % 4], middle, &search)?;
    }
    let mut out = *q;
    for i in 0..4 {
        out[i] = intersect_lines(lines[(i + 3) % 4], lines[i])?;
    }
    Some(out)
}

/// The best first; equal ones stay in order.
pub fn best_first(list: &mut [Scored]) {
    list.sort_by(|a, b| order(b.rank, a.rank));
}
