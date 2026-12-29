//! Which of many outlines is the sheet? The first rules were made for simulated photos: straight sides, strong edges,
//! a page in full view. On real ones (receipts in a hand, a curling page on a pale desk, half of it in the shade) they took a
//! part of the page or its shadow in a third of all cases, and said they were sure. So of a photo that has been taken
//!
//!  1. many outlines are collected: those that the straight edges give, the pieces of even tone (`regions`), the picture's
//!     own frame, and around the best of them every other place where one of the sides could be (`other_sides`);
//!  2. each gets its numbers (`evidence`), and a weighted sum of them says how much it looks like a sheet;
//!  3. of the outlines near the winner the most precise one is taken, and where the sides bow the corners are looked up at
//!     their ends;
//!  4. how far the winner is ahead, and what it looks like, tells how sure the answer is.
//!
//! The weights of 2 and 4 were fitted on 755 real photos and 45 scenes of the bench, those of 4 also on 394 pictures of tables
//! with no page on them, and tested on 372 and 151 others (docs/qa/real-photos.md).
use super::Kind;
use super::bowed::corners_of_bowed;
use super::evidence::{Evidence, Lines, evidence_of};
use super::outline::least;
use super::parts::beyond;
use super::regions::sheets_among;
use super::tones::Tones;
use super::whole_page::Print;
use crate::geometry::{UNIT, apply, clip_to_frame, dist, homography, is_convex, order_quad, polygon_area};
use crate::image::{Point, Quad};
use crate::num::order;

/// How much each number counts.
fn score(e: &Evidence) -> f64 {
    let [c1, c2, c3, c4] = e.cut;
    [
        (3.04, e.cover),
        (4.68, e.cover_sq),
        (-1.92, e.least_tight),
        (-0.942, c1),
        (-2.0, c2),
        (-5.19, c3),
        (-7.37, c4),
        (1.54, e.colour),
        (2.15, e.light),
        (-5.72, e.bow),
        (-14.89, e.rough),
        (-5.87, e.on),
        (-2.84, e.over),
        (-5.75, e.same),
        (-2.27, e.shadow),
        (3.92, e.size),
        (-3.98, e.skew),
        (-7.38, e.centre),
        (-6.72, e.shape),
        (-0.821, e.spread),
        (-3.94, e.print_out),
        (0.606, e.print_in),
        (-1.21, e.crowd),
        (1.28, e.lines.first),
        (2.18, e.lines.strong),
        (4.93, e.lines.fine),
    ]
    .iter()
    .fold(0.0, |sum, (weight, v)| sum + weight * v)
}

/// One outline that was looked at (corners in pixels of the tones).
pub struct Candidate {
    quad: Quad,
    e: Evidence,
    support: [f64; 4],
    score: f64,
    /// Its corners come from the ends of bowed sides.
    bowed: bool,
}

pub struct Verdict {
    pub quad: Quad,
    pub support: [f64; 4],
    /// How likely it is right (all corners within 4 % of the page's diagonal), 0 … 1.
    pub sure: f64,
}

/// The farthest corner between two outlines, however they are named.
fn apart(a: &Quad, b: &Quad) -> f64 {
    (0..4).fold(f64::INFINITY, |m, turn| m.min((0..4).fold(f64::NEG_INFINITY, |m, i| m.max(dist(a[i], b[(i + turn) % 4])))))
}

fn diagonal(q: &Quad) -> f64 {
    (dist(q[0], q[2]) + dist(q[1], q[3])) / 2.0
}

/// How much of a line has an edge under it, or −1 when most of it is out of the picture.
fn cover(t: &Tones, [a, b]: [Point; 2]) -> f64 {
    let len = dist(a, b);
    if len <= 6.0 || len.is_nan() || len > 4.0 * (t.w + t.h) as f64 {
        return -1.0;
    }
    let (nx, ny) = ((a.y - b.y) / len, (b.x - a.x) / len);
    let (mut sum, mut seen) = (0.0, 0.0);
    for k in 0..24 {
        let p = Point { x: a.x + (b.x - a.x) * (k as f64 + 0.5) / 24.0, y: a.y + (b.y - a.y) * (k as f64 + 0.5) / 24.0 };
        if !inside(t, p) {
            continue;
        }
        seen += 1.0;
        let mut clear = 0f64;
        for o in -1..=1 {
            let at = |o: f64| t.pixel(p.x + nx * o, p.y + ny * o);
            if let (Some(i), Some(j)) = (at(o as f64 - 2.0), at(o as f64 + 2.0)) {
                clear = clear.max(t.edge(i, j));
            }
        }
        sum += clear;
    }
    if seen < 12.0 { -1.0 } else { sum / seen }
}

fn inside(t: &Tones, p: Point) -> bool {
    p.x >= 0.0 && p.y >= 0.0 && p.x <= t.w as f64 - 1.0 && p.y <= t.h as f64 - 1.0
}

/// Other places for one side: wherever, in the plane of the sheet, an edge runs from the one neighbour to the other, and
/// where the two leave the picture.
fn other_sides(t: &Tones, q: &Quad, side: usize) -> Vec<Quad> {
    let Some(m) = homography(UNIT, *q) else { return vec![] };
    let [start, end, near, far] = [0, 1, 2, 3].map(|k| (side + k) % 4);
    let step = 1.5 / dist(q[far], q[start]).min(dist(q[end], q[near])).max(1.0);
    let mut places: Vec<(f64, [Point; 2], f64)> = Vec::new();
    let mut at = -0.45;
    while at <= 3.0 {
        let ends = beyond(side, at).map(|p| apply(&m, p));
        if at > 0.0 && !inside(t, ends[0]) && !inside(t, ends[1]) {
            break;
        }
        places.push((at, ends, cover(t, ends)));
        at += step;
    }
    let peaks: Vec<&(f64, [Point; 2], f64)> = places
        .iter()
        .enumerate()
        .filter(|(i, p)| {
            let around = &places[i.saturating_sub(3)..(i + 4).min(places.len())];
            p.2 >= 0.35 && p.0.abs() >= 3.0 * step && around.iter().all(|o| o.2 < p.2 || (o.2 == p.2 && o.0 >= p.0))
        })
        .map(|(_, p)| p)
        .collect();
    let mut out: Vec<[Point; 2]> = Vec::new();
    for way in [-1.0, 1.0] {
        let mut some: Vec<_> = peaks.iter().filter(|p| p.0 * way > 0.0).collect();
        some.sort_by(|a, b| order(b.2, a.2));
        out.extend(some.iter().take(2).map(|p| p.1));
    }
    // as far as both neighbours are seen: a receipt that runs out of the picture
    let exit = |from: Point, to: Point| {
        let (dx, dy) = (to.x - from.x, to.y - from.y);
        let way = |d: f64, from: f64, size: usize| {
            if d > 0.0 {
                (size as f64 - 1.0 - from) / d
            } else if d < 0.0 {
                -from / d
            } else {
                f64::INFINITY
            }
        };
        let (across, down) = (way(dx, from.x, t.w), way(dy, from.y, t.h));
        let k = across.min(down);
        let border = match (across < down, dx > 0.0, dy > 0.0) {
            (true, true, _) => 1,
            (true, false, _) => 3,
            (false, _, true) => 2,
            (false, _, false) => 0,
        };
        (k > 1.02 && k < f64::INFINITY).then_some((Point { x: from.x + dx * k, y: from.y + dy * k }, border))
    };
    if let (Some(one), Some(other)) = (exit(q[far], q[start]), exit(q[near], q[end]))
        && one.1 == other.1
    {
        out.push([one.0, other.0]);
    }
    out.into_iter()
        .map(|[a, b]| {
            let mut next = *q;
            (next[start], next[end]) = (a, b);
            next
        })
        .filter(|q| is_convex(q))
        .map(|q| order_quad(&q))
        .collect()
}

/// So many pieces of even tone are looked at; so many outlines are developed further in each of two rounds.
const PIECES: usize = 24;
const ROUNDS: usize = 2;
const WIDTH: usize = 3;

/// Every outline worth a look, best first. `seeds` come from the straight edges; `lines` says how well those support an outline.
pub fn candidates(t: &Tones, seeds: &[Quad], print: &Print, expect: Kind, lines: impl Fn(&Quad) -> Lines) -> Vec<Candidate> {
    let (w, h) = (t.w as f64, t.h as f64);
    let mut all: Vec<Candidate> = Vec::new();
    let add = |all: &mut Vec<Candidate>, quad: Quad, bowed: bool| {
        if !quad.iter().all(|p| p.x > -0.6 * w && p.y > -0.6 * h && p.x < 1.6 * w && p.y < 1.6 * h)
            || !is_convex(&quad)
            || polygon_area(&clip_to_frame(&quad, t.w, t.h)).abs() < 0.045 * w * h
            || all.iter().any(|c| c.quad.iter().zip(&quad).all(|(p, q)| (p.x - q.x).abs() < 1.2 && (p.y - q.y).abs() < 1.2))
        {
            return;
        }
        let (e, support) = evidence_of(t, &quad, expect, print, lines(&quad));
        all.push(Candidate { quad, score: score(&e), e, support, bowed });
    };
    for q in seeds {
        add(&mut all, *q, false);
    }
    add(&mut all, UNIT.map(|p| Point { x: p.x * (w - 1.0), y: p.y * (h - 1.0) }), false);
    for q in sheets_among(t, PIECES) {
        add(&mut all, q, false);
    }
    let mut done: Vec<Quad> = Vec::new();
    for _ in 0..ROUNDS {
        let mut best: Vec<&Candidate> = all.iter().collect();
        best.sort_by(|a, b| order(b.score, a.score));
        let old = done.len();
        for c in best {
            if done.len() - old >= WIDTH {
                break;
            }
            if !done.iter().any(|d| apart(d, &c.quad) < 0.03 * diagonal(&c.quad)) {
                done.push(c.quad);
            }
        }
        for q in &done[old..] {
            if let Some(bowed) = corners_of_bowed(t, q) {
                add(&mut all, bowed, true);
            }
            for side in 0..4 {
                for other in other_sides(t, q, side) {
                    add(&mut all, other, false);
                }
            }
        }
    }
    all.sort_by(|a, b| order(b.score, a.score));
    all
}

/// The sheet among `all` (best first), or None when there is nothing.
pub fn verdict(all: &[Candidate], expect: Kind) -> Option<Verdict> {
    let top = all.first()?;
    let reach = diagonal(&top.quad);
    // the same sheet, drawn more finely
    let mut best = top;
    for c in all {
        if c.e.straight() + 0.1 * c.score > best.e.straight() + 0.1 * best.score && apart(&c.quad, &top.quad) <= 0.06 * reach {
            best = c;
        }
    }
    // Cards don't bow. (They have round corners, which look a little like it.) The sides of an open book do, twice each, and
    // straight lines fit them better.
    if expect == Kind::Page && best.e.straight() < 0.8 {
        let near = |c: &&Candidate| c.bowed && c.score >= top.score - 3.0 && apart(&c.quad, &top.quad) <= 0.08 * reach;
        best = all.iter().find(near).unwrap_or(best);
    }
    // the share of all the belief that goes to this sheet, and how far behind the next one is
    let (mut here, mut sum, mut next) = (0.0, 0.0, f64::NEG_INFINITY);
    for c in all {
        let belief = libm::exp(c.score - top.score);
        sum += belief;
        if apart(&c.quad, &best.quad) <= 0.06 * diagonal(&best.quad) {
            here += belief;
        } else {
            next = next.max(c.score);
        }
    }
    let e = &best.e;
    let cuts = e.cuts();
    let logit = [
        (-1.95, 1.0),
        (0.347, libm::log((here / sum).max(1e-4) / (1.0 - here / sum).max(1e-3))),
        (-0.051, (top.score - next).min(10.0)),
        (0.537, e.cover),
        (-0.691, least(&best.support)),
        (1.86, e.straight()),
        (-1.07, e.on),
        (-35.58, e.same),
        (0.145, cuts),
        (-0.065, e.over),
        (-4.93, e.shape),
        (1.41, best.score / 10.0),
        (0.599, e.lines.first),
        (-1.88, e.print_out),
        (1.44, e.size),
        (-2.0, e.rough),
        (-1.15, e.spread),
        // a smooth surface that runs out of the picture: the table itself
        (-1.38, cuts * (1.0 - e.print_in.max(e.spread))),
    ]
    .iter()
    .fold(0.0, |sum, (weight, v)| sum + weight * v);
    Some(Verdict { quad: best.quad, support: best.support, sure: 1.0 / (1.0 + libm::exp(-logit)) })
}
