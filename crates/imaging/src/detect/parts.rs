//! Things on a page that have an outline of their own: a photograph, a framed block, a picture that fills one end of the page.
//! Their outline can be stronger than that of the page itself (a white page on a white table), and then a part of the page
//! has been found. Two ways to tell:
//!
//!  - two opposite sides go on beyond the third one, in line (`grown`): a picture that runs to the edges of the page cuts its
//!    outline in two;
//!  - a larger outline holds the one that was found and lies the same way round, and between the two there is print on paper.
use super::edges::Edges;
use super::outline::Scored;
use super::whole_page::Print;
use crate::geometry::{Map, UNIT, apply, dist, homography, invert, pixel_at, point_in_convex, polygon_area};
use crate::image::{Point, Quad};
use crate::num::round;
use crate::warp::page_size;

/// The two lines that meet a side, `t` sides further out (in the plane of the page).
pub fn beyond(side: usize, t: f64) -> [Point; 2] {
    let p = |x: f64, y: f64| Point { x, y };
    match side {
        0 => [p(0.0, -t), p(1.0, -t)],
        1 => [p(1.0 + t, 0.0), p(1.0 + t, 1.0)],
        2 => [p(1.0, 1.0 + t), p(0.0, 1.0 + t)],
        _ => [p(-t, 1.0), p(-t, 0.0)],
    }
}

/// The share of a line that has to show an edge for the page to go on along it.
const GOES_ON: f64 = 0.85;

/// Is there an edge along (nx, ny) within `reach` pixels of `p`?
fn edge_at(e: &Edges, p: Point, nx: f64, ny: f64, reach: i32) -> bool {
    let g = e.g;
    (0..=2 * reach).any(|o| {
        let off = f64::from(if o & 1 != 0 { (o + 1) >> 1 } else { -(o >> 1) });
        pixel_at(p.x + nx * off, p.y + ny * off, g.w, g.h)
            .is_some_and(|i| e.mask[i] != 0 && (g.x[i] as f64 * nx + g.y[i] as f64 * ny).abs() >= 0.8 * g.size[i] as f64)
    })
}

/// The outlines one gets by following two opposite sides of `q` beyond a third one, as far as there is an edge under both.
pub fn grown(q: &Quad, e: &Edges) -> Vec<Quad> {
    let Some(m) = homography(UNIT, *q) else { return vec![] };
    (0..4).filter_map(|side| grown_side(q, e, &m, side)).collect()
}

fn grown_side(q: &Quad, e: &Edges, m: &Map, side: usize) -> Option<Quad> {
    // the two lines run a → b and c → d, and cross the side at b and d
    let [a, b, d, c] = [3, 0, 1, 2].map(|i| q[(side + i) % 4]);
    let (l1, l2) = (dist(a, b), dist(c, d));
    let least = (0.06 * l1.min(l2)).max(10.0);
    let step = 1.0 / l1.min(l2).max(1.0);
    let (n1x, n1y, n2x, n2y) = (-(b.y - a.y) / l1, (b.x - a.x) / l1, -(d.y - c.y) / l2, (d.x - c.x) / l2);
    let (mut hit1, mut hit2, mut end) = (0, 0, 0);
    let (mut last1, mut last2) = (b, d);
    let (right, bottom) = (e.g.w as f64 - 2.0, e.g.h as f64 - 2.0);
    let seen = |p: Point| p.x >= 1.0 && p.y >= 1.0 && p.x <= right && p.y <= bottom;
    let mut k = 1;
    while k as f64 * step <= 4.0 {
        let [p1, p2] = beyond(side, k as f64 * step).map(|p| apply(m, p));
        // out of the picture, or past the horizon
        if !seen(p1) || !seen(p2) || dist(p1, last1) > 12.0 || dist(p2, last2) > 12.0 {
            break;
        }
        (last1, last2) = (p1, p2);
        let (s1, s2) = (dist(p1, b), dist(p2, d));
        let reach = |s: f64| (2.0 + (0.01 * s).floor()).min(4.0) as i32;
        let on1 = edge_at(e, p1, n1x, n1y, reach(s1));
        let on2 = edge_at(e, p2, n2x, n2y, reach(s2));
        hit1 += i32::from(on1);
        hit2 += i32::from(on2);
        let most = GOES_ON * k as f64;
        if on1 && on2 && hit1 as f64 >= most && hit2 as f64 >= most && s1.min(s2) >= least {
            end = k;
        }
        if k > 12 && (hit1.min(hit2) as f64) < 0.5 * k as f64 {
            break;
        }
        k += 1;
    }
    if end == 0 {
        return None;
    }
    let mut next = *q;
    [next[side], next[(side + 1) % 4]] = beyond(side, end as f64 * step).map(|p| apply(m, p));
    Some(next)
}

/// The share of the way from a to b that has an edge along it.
fn edge_along(e: &Edges, a: Point, b: Point) -> f64 {
    let len = dist(a, b);
    let n = round(len).max(1.0);
    let hits = (0..n as usize).filter(|&i| {
        let t = (i as f64 + 0.5) / n;
        edge_at(e, Point { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, -(b.y - a.y) / len, (b.x - a.x) / len, 2)
    });
    hits.count() as f64 / n
}

/// Do the two share three sides, and does `page` go on beyond the fourth one of `part`, with an edge under both of its lines?
fn goes_on(part: &Quad, page: &Quad, e: &Edges) -> bool {
    let near = (0.01 * e.g.w.max(e.g.h) as f64).max(4.0);
    // the corners are named by where they lie on the screen: those of a part may start at another one
    (0..4).any(|turn| {
        let at = |i: usize| page[(i + turn) % 4];
        (0..4).any(|side| {
            let [i, j, k, l] = [0, 1, 2, 3].map(|n| (side + n) % 4);
            if dist(part[k], at(k)) > near || dist(part[l], at(l)) > near {
                return false;
            }
            let beyond = |corner: Point, end: Point, start: Point| {
                let len = dist(start, end);
                let (ux, uy) = ((end.x - start.x) / len, (end.y - start.y) / len);
                let (rx, ry) = (corner.x - start.x, corner.y - start.y);
                (rx * uy - ry * ux).abs() <= near / 2.0 && len - (rx * ux + ry * uy) >= 10.0 && edge_along(e, corner, end) >= 0.6
            };
            beyond(part[i], at(i), at(l)) && beyond(part[j], at(j), at(k))
        })
    })
}

/// Sheets of paper have few shapes: ISO (and JIS), Letter, Legal.
const SHAPES: [f64; 3] = [std::f64::consts::SQRT_2, 11.0 / 8.5, 14.0 / 8.5];

/// Longer side by shorter side of the page in an outline.
pub fn proportion(q: &Quad, w: usize, h: usize) -> f64 {
    let aspect = page_size(*q, w, h).0;
    if aspect >= 1.0 { aspect } else { 1.0 / aspect }
}

/// Has the outline the shape of a whole sheet of paper?
pub fn is_sheet(q: &Quad, w: usize, h: usize) -> bool {
    let p = proportion(q, w, h);
    SHAPES.iter().any(|s| libm::log(p / s).abs() < 0.03)
}

/// Does `inner` lie the same way round as `outer`, seen in the plane of the page? What is printed on a page does; what
/// somebody put down on it rarely does.
fn lies_straight(inner: &Quad, outer: &Quad, w: usize, h: usize) -> bool {
    let aspect = page_size(*outer, w, h).0;
    let Some(back) = homography(UNIT, *outer).and_then(|m| invert(&m)) else { return false };
    let p = inner.map(|c| {
        let c = apply(&back, c);
        Point { x: c.x * aspect, y: c.y }
    });
    let most = libm::tan(2.0 * std::f64::consts::PI / 180.0);
    (0..4).all(|i| {
        let (a, b) = (p[i], p[(i + 1) % 4]);
        let (dx, dy) = ((b.x - a.x).abs(), (b.y - a.y).abs());
        dx.min(dy) <= most * dx.max(dy)
    })
}

/// So many letters outside the outline, and it is a part of the page. A desk has none, a pen or a stamp is one or two.
pub const PRINT: usize = 24;

/// The page that `part` belongs to, of the outlines `all` (best first).
pub fn page_around<'a>(part: &Quad, all: &'a [Scored], print: &Print, e: &Edges) -> Option<&'a Scored> {
    let (w, h) = (e.g.w, e.g.h);
    let area = polygon_area(part);
    let slack = -0.01 * w.max(h) as f64;
    all.iter().find(|c| {
        c.confidence >= 0.6
            && c.least() >= 0.5
            && polygon_area(&c.quad) >= 1.06 * area
            && part.iter().all(|p| point_in_convex(*p, &c.quad, slack))
            && (goes_on(part, &c.quad, e) || (print.outside(Some(part), Some(&c.quad)) >= PRINT && lies_straight(part, &c.quad, w, h)))
    })
}
