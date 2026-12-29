//! Outlines worth a look: the largest light or dark area, long edges and what several of them enclose, pairs of straight
//! lines that face each other.
use super::edges::Edges;
use super::outline::evaluate;
use crate::channel::{histogram, otsu};
use crate::components::{Bounds, Runs, connected_runs};
use crate::geometry::{Line, across, convex_hull, fit_line, intersect_lines, order_quad, reduce_polygon};
use crate::image::{Point, Quad};
use crate::morph::{dilate, erode};
use crate::num::{hypot, order, round};

/// Per row the first and the last pixel of a component: all that its hull needs.
fn rims(runs: &Runs, wanted: &[usize]) -> Vec<Vec<Point>> {
    let mut slot = vec![usize::MAX; runs.count + 1];
    for (i, &c) in wanted.iter().enumerate() {
        slot[c] = i;
    }
    let mut out = vec![Vec::new(); wanted.len()];
    let mut row = vec![(0usize, 0usize); wanted.len()];
    for y in 0..runs.start.len() - 1 {
        row.fill((usize::MAX, 0));
        for k in runs.start[y]..runs.start[y + 1] {
            let s = slot[runs.component[k] as usize];
            if s != usize::MAX {
                let r = &mut row[s];
                r.0 = r.0.min(runs.from[k] as usize);
                r.1 = runs.to[k] as usize - 1;
            }
        }
        for (points, &(from, to)) in out.iter_mut().zip(&row) {
            if from != usize::MAX {
                points.push(Point { x: from as f64, y: y as f64 });
                if to != from {
                    points.push(Point { x: to as f64, y: y as f64 });
                }
            }
        }
    }
    out
}

/// Area and bounds of every component (index 0: nothing).
fn measure(runs: &Runs, w: usize, h: usize) -> Vec<(usize, Bounds)> {
    let mut all = vec![(0, Bounds::none(w, h)); runs.count + 1];
    for (c, y, a, b) in runs.iter() {
        all[c].0 += b - a;
        all[c].1.add(y, a, b);
    }
    all
}

fn four_corners(points: &[Point]) -> Option<Quad> {
    if points.len() < 4 {
        return None;
    }
    reduce_polygon(&convex_hull(points.to_vec()), 4).map(|q| order_quad(&q))
}

/// The largest light area, and the largest dark one that does not touch the border.
pub fn areas(luma: &[f32], w: usize, h: usize, min_area: f64, out: &mut Vec<Quad>) {
    let n = w * h;
    let grey: Vec<u8> = luma.iter().map(|&v| v as u8).collect();
    let hist = histogram(&grey, None);
    let t = otsu(&hist);
    let mean = |range: std::ops::Range<usize>| {
        let (mut sum, mut count) = (0.0, 0.0);
        for v in range {
            sum += v as f64 * hist[v] as f64;
            count += hist[v] as f64;
        }
        (count > 0.0).then_some(sum / count)
    };
    let (Some(dark), Some(light)) = (mean(0..t + 1), mean(t + 1..256)) else { return };
    if light - dark < 25.0 {
        return;
    }
    let bright: Vec<u8> = grey.iter().map(|&v| u8::from(v as usize > t)).collect();
    let r = round(w.max(h) as f64 / 320.0).max(1.0) as usize;
    let opened = dilate(&erode(&bright, w, r, r), w, r, r);
    let closed: Vec<u8> = opened.iter().map(|&v| 1 - v).collect();
    for (mask, light) in [(&opened, true), (&closed, false)] {
        let runs = connected_runs(mask, w, h, false);
        let mut best: Option<(usize, usize)> = None;
        for (c, (area, b)) in measure(&runs, w, h).into_iter().enumerate().skip(1) {
            let inside = light || (b.x0 > 0 && b.y0 > 0 && b.x1 < w && b.y1 < h);
            if inside && best.is_none_or(|(_, most)| area > most) {
                best = Some((c, area));
            }
        }
        if let Some((c, area)) = best
            && area as f64 >= min_area
            && (!light || (area as f64) < 0.97 * n as f64)
        {
            out.extend(four_corners(&rims(&runs, &[c])[0]));
        }
    }
}

/// The outlines of the longest edges, and of the ones that make the best outline together (a page's is often broken up).
pub fn edges(e: &Edges, min_area: f64, most: usize, out: &mut Vec<Quad>) {
    let (w, h) = (e.g.w, e.g.h);
    let runs = connected_runs(&e.mask, w, h, true);
    let size = measure(&runs, w, h);
    let extent = 0.15 * w.min(h) as f64;
    let mut ids: Vec<usize> = (1..=runs.count).filter(|&c| (size[c].1.width().max(size[c].1.height()) as f64) - 1.0 >= extent).collect();
    ids.sort_by_key(|&c| std::cmp::Reverse(size[c].0));
    ids.truncate(most);
    if ids.is_empty() {
        return;
    }
    let hulls: Vec<Vec<Point>> = rims(&runs, &ids).into_iter().map(convex_hull).collect();
    let quick = |hull: &[Point]| evaluate(&four_corners(hull)?, e, min_area).map(|s| (s.quad, s.rank));
    let mut best: Option<(usize, f64)> = None;
    for (i, hull) in hulls.iter().enumerate() {
        if let Some((quad, rank)) = quick(hull) {
            out.push(quad);
            if rank > best.map_or(-1.0, |b| b.1) {
                best = Some((i, rank));
            }
        }
    }
    let (seed, mut score) = best.unwrap_or((0, -1.0));
    let mut taken = vec![false; hulls.len()];
    taken[seed] = true;
    let mut union = hulls[seed].clone();
    let mut grown = false;
    for _ in 0..hulls.len() {
        let mut pick: Option<(usize, Vec<Point>)> = None;
        let mut least = score + 0.02;
        for (j, hull) in hulls.iter().enumerate().filter(|(j, _)| !taken[*j]) {
            let merged = convex_hull([&union[..], hull].concat());
            if let Some((_, rank)) = quick(&merged)
                && rank > least
            {
                least = rank;
                pick = Some((j, merged));
            }
        }
        let Some((j, merged)) = pick else { break };
        (taken[j], union, score, grown) = (true, merged, least, true);
    }
    if grown {
        out.extend(four_corners(&union));
    }
}

/// A straight piece of an edge.
#[derive(Clone, Copy, Debug)]
struct Segment {
    /// Across it, from dark to light.
    line: Line,
    a: Point,
    b: Point,
    len: f64,
    /// Moments of its points (for fitting again when two are joined): count, x, y, xx, xy, yy.
    sum: [f64; 6],
    /// The directions of its points, summed.
    toward: Point,
}

impl Segment {
    /// The line that fits all its points; it reaches from the first to the last of `ends` along it.
    fn fit(sum: [f64; 6], toward: Point, ends: &[Point]) -> Self {
        let [n, x, y, xx, xy, yy] = sum;
        let (mx, my) = (x / n, y / n);
        let (cxx, cxy, cyy) = (xx / n - mx * mx, xy / n - mx * my, yy / n - my * my);
        let (mut nx, mut ny) = across(cxx, cxy, cyy);
        if nx * toward.x + ny * toward.y < 0.0 {
            (nx, ny) = (-nx, -ny);
        }
        let c = nx * mx + ny * my;
        let (mut from, mut to) = (f64::INFINITY, f64::NEG_INFINITY);
        for p in ends {
            let t = -ny * p.x + nx * p.y;
            if t < from {
                from = t;
            }
            if t > to {
                to = t;
            }
        }
        let at = |t: f64| Point { x: nx * c - ny * t, y: ny * c + nx * t };
        Self { line: Line { nx, ny, c }, a: at(from), b: at(to), len: to - from, sum, toward }
    }

    /// Where a point lies along the line.
    fn along(&self, p: Point) -> f64 {
        -self.line.ny * p.x + self.line.nx * p.y
    }
    fn away(&self, p: Point) -> f64 {
        (self.line.nx * p.x + self.line.ny * p.y - self.line.c).abs()
    }
}

/// cos 22.5° and cos 3°.
const TURN: f64 = 0.9238795325112867;
const ALIKE: f64 = 0.9986295347545738;

/// Straight edges, longest first: points grown together from the strongest ones on while their directions agree, fitted with
/// a line; pieces of one line (something lies across it, or the contrast fades for a while) are joined.
fn segments(e: &Edges, min_len: f64) -> Vec<Segment> {
    let (w, h) = (e.g.w, e.g.h);
    let mut at = vec![u32::MAX; w * h];
    for (i, &p) in e.at.iter().enumerate() {
        at[p as usize] = i as u32;
    }
    let mut strongest: Vec<u32> = (0..e.len() as u32).collect();
    strongest.sort_by(|&a, &b| order(e.weight[b as usize] as f64, e.weight[a as usize] as f64));
    let mut used = vec![false; e.len()];
    let mut pieces: Vec<Segment> = Vec::new();
    let mut region: Vec<u32> = Vec::new();
    for &first in &strongest {
        if used[first as usize] {
            continue;
        }
        used[first as usize] = true;
        region.clear();
        region.push(first);
        let mut toward = Point { x: e.nx[first as usize] as f64, y: e.ny[first as usize] as f64 };
        let mut next = 0;
        while let Some(&i) = region.get(next) {
            next += 1;
            let p = e.at[i as usize] as usize;
            for q in [p - w - 1, p - w, p - w + 1, p - 1, p + 1, p + w - 1, p + w, p + w + 1] {
                let f = at[q] as usize;
                if f == u32::MAX as usize || used[f] {
                    continue;
                }
                let (nx, ny) = (e.nx[f] as f64, e.ny[f] as f64);
                if nx * toward.x + ny * toward.y < TURN * hypot(toward.x, toward.y) {
                    continue;
                }
                used[f] = true;
                region.push(f as u32);
                toward = Point { x: toward.x + nx, y: toward.y + ny };
            }
        }
        let all = region.len() as f64;
        if all < min_len {
            continue;
        }
        // fitted, and again to the points within 1.5 pixels: texture that joined the region drops out
        let mut line: Option<Line> = None;
        for _ in 0..3 {
            if (region.len() as f64) < min_len {
                break;
            }
            line = fit_line(&e.x, &e.y, &e.weight, &region);
            let Some(l) = line else { break };
            let before = region.len();
            region.retain(|&i| (l.nx * e.x[i as usize] as f64 + l.ny * e.y[i as usize] as f64 - l.c).abs() <= 1.5);
            if region.len() == before {
                break;
            }
        }
        let count = region.len() as f64;
        let Some(line) = line.filter(|_| count >= min_len && count >= 0.6 * all) else { continue }; // (a curve is no side)
        let mut sum = [0f64; 6];
        let (mut from, mut to) = ((f64::INFINITY, 0), (f64::NEG_INFINITY, 0));
        for &i in &region {
            let (x, y) = (e.x[i as usize] as f64, e.y[i as usize] as f64);
            for (s, v) in sum.iter_mut().zip([1.0, x, y, x * x, x * y, y * y]) {
                *s += v;
            }
            let t = -line.ny * x + line.nx * y;
            if t < from.0 {
                from = (t, i as usize);
            }
            if t > to.0 {
                to = (t, i as usize);
            }
        }
        let place = |i: usize| Point { x: e.x[i] as f64, y: e.y[i] as f64 };
        let piece = Segment::fit(sum, toward, &[place(from.1), place(to.1)]);
        if piece.len >= min_len {
            pieces.push(piece);
        }
    }
    pieces.sort_by(|a, b| order(b.len, a.len));
    let far = 0.5 * w.min(h) as f64;
    let mut out: Vec<Segment> = Vec::new();
    for p in pieces {
        let home = out.iter_mut().find(|g| {
            if g.line.nx * p.line.nx + g.line.ny * p.line.ny < ALIKE {
                return false;
            }
            let (ta, tb, from, to) = (g.along(p.a), g.along(p.b), g.along(g.a), g.along(g.b));
            let gap = (ta.min(tb) - to).max(from - ta.max(tb)).max(0.0);
            let reach = 2.0 + 0.0175 * gap;
            gap <= far && g.away(p.a) <= reach && g.away(p.b) <= reach
        });
        match home {
            Some(g) => {
                let sum = std::array::from_fn(|i| g.sum[i] + p.sum[i]);
                let toward = Point { x: g.toward.x + p.toward.x, y: g.toward.y + p.toward.y };
                *g = Segment::fit(sum, toward, &[g.a, g.b, p.a, p.b]);
            }
            None => out.push(p),
        }
    }
    out.sort_by(|a, b| order(b.len, a.len));
    out
}

/// Outlines between two long straight edges that face each other, closed at each end by an edge that crosses both, or by a cut
/// where the longer one ends. It works on busy grounds, where the outline runs into texture or into things that touch the page.
pub fn pairs(e: &Edges, min_area: f64, out: &mut Vec<Quad>) {
    let short = e.g.w.min(e.g.h) as f64;
    let all = segments(e, 0.06 * short);
    let long = all.iter().take_while(|s| s.len >= 0.12 * short).count().min(40);
    let caps = &all[..all.len().min(60)];
    let mut found: Vec<(Quad, f64)> = Vec::new();
    let mut ends: [Vec<Line>; 2] = [vec![], vec![]];
    for i in 0..long {
        for j in i + 1..long {
            let (a, b) = (&all[i], &all[j]);
            let (la, lb) = (a.line, b.line);
            // against each other, up to 30°
            if la.nx * lb.nx + la.ny * lb.ny > -0.866 {
                continue;
            }
            let (dx, dy) = (-la.ny, la.nx);
            let along = |p: Point| p.x * dx + p.y * dy;
            let t = [a.a, a.b, b.a, b.b].map(along);
            let (from, to) = (t.iter().fold(f64::INFINITY, |m, &v| m.min(v)), t.iter().fold(f64::NEG_INFINITY, |m, &v| m.max(v)));
            let near = 0.15 * (to - from);
            for (list, c) in ends.iter_mut().zip([from, to]) {
                list.clear();
                list.push(Line { nx: dx, ny: dy, c });
            }
            for (k, cap) in caps.iter().enumerate() {
                let l = cap.line;
                if k == i || k == j || (l.nx * la.nx + l.ny * la.ny).abs() > 0.866 {
                    continue;
                }
                let (Some(pa), Some(pb)) = (intersect_lines(la, l), intersect_lines(lb, l)) else { continue };
                let (ta, tb) = (along(pa), along(pb));
                if (ta - from).abs() < near && (tb - from).abs() < near {
                    ends[0].push(l);
                } else if (ta - to).abs() < near && (tb - to).abs() < near {
                    ends[1].push(l);
                }
            }
            let mut best: Option<(Quad, f64)> = None;
            let mut look = |points: &[Point]| {
                if let Some(s) = evaluate(points, e, min_area)
                    && best.is_none_or(|b| s.rank > b.1)
                {
                    best = Some((s.quad, s.rank));
                }
            };
            look(&convex_hull(vec![a.a, a.b, b.a, b.b]));
            for &t in &ends[0] {
                for &u in &ends[1] {
                    let corners = [intersect_lines(la, t), intersect_lines(lb, t), intersect_lines(lb, u), intersect_lines(la, u)];
                    if let [Some(p), Some(q), Some(r), Some(s)] = corners {
                        look(&[p, q, r, s]);
                    }
                }
            }
            found.extend(best);
        }
    }
    found.sort_by(|a, b| order(b.1, a.1));
    out.extend(found.iter().take(6).map(|f| f.0));
}
