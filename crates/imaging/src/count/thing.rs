//! What was tapped: size and shape of the thing at a point, from its outline. The outline is the closed line around the point along which
//! the picture changes most evenly (`outline`); things whose outline shows only a part of them are looked at as a whole against a plain
//! ground (`piece`).
use std::f64::consts::PI;

use super::outline::{Ellipse, Line, Outline, Patches, Rays, line_in};
use super::piece::{PLAIN, Piece, Search, Thing, piece_at};
use crate::image::{Image, Point};
use crate::num::{clamp, hypot, length};
use crate::resample::fast_downscale;
use crate::trig::{cos, sin};

/// One of the things to be counted: a point on it, or a box around it (x, y, width, height).
#[derive(Clone, Copy, Debug)]
pub enum Example {
    At(Point),
    In([f64; 4]),
}

/// Outlines worth less than this are looked for from beside the tap too, this many pixels away.
const UNCLEAR: f64 = 0.35;
const BESIDE: [f64; 2] = [8.0, 16.0];
/// Change of colour (all three together) below which there is no outline, just the grain of a bare surface.
const FAINT: f64 = 14.0;

pub fn thing_at(img: &Image, example: Example) -> Option<Thing> {
    let small = fast_downscale(img, 1000);
    let k = small.width as f64 / img.width as f64;
    let back = |t: Thing| Thing { x: t.x / k, y: t.y / k, radius: t.radius / k, ..t };
    let (x, y) = match example {
        Example::At(p) => (p.x * k, p.y * k),
        Example::In([x, y, w, h]) => {
            if !(w >= 3.0 && h >= 3.0) {
                return None;
            }
            // how the thing lies in the box shows if the ground around it is plain; else it fills the box
            let (bw, bh) = (w * k, h * k);
            let ground = |u: f64, v: f64| u.abs() > 0.46 * bw || v.abs() > 0.46 * bh;
            let search = Search { rx: bw / 2.0 + 2.0, ry: bh / 2.0 + 2.0, ground: &ground };
            let t = piece_at(&small, (x + w / 2.0) * k, (y + h / 2.0) * k, &search).and_then(|p| p.whole);
            if let Some(t) = t.filter(|t| t.radius > 0.25 * (bw * bh).sqrt()) {
                return Some(back(t));
            }
            let side = (w * h).sqrt();
            let angle = if w >= h { 0.0 } else { PI / 2.0 };
            return Some(Thing { x: x + w / 2.0, y: y + h / 2.0, radius: side / 2.0, narrow: w.min(h) / side, angle, clear: 1.0 });
        }
    };
    let patches = Patches::of(&small, 1000, false);
    let line = from_middle(&patches, outline_at(&patches, x, y));
    if let Some(whole) = line.and_then(|line| whole_at(&small, &patches, x, y, &line)) {
        return Some(back(whole));
    }
    if let Some(l) = line.filter(|l| l.thing.clear >= UNCLEAR && l.strong >= FAINT && is_on(&l.thing, x, y)) {
        return Some(back(l.thing));
    }
    // near an edge or on a pattern: perhaps it is seen better from beside the tap
    let mut beside: Vec<Closed> = line.into_iter().collect();
    for d in BESIDE {
        for a in 0..6 {
            let turn = (a as f64 * PI) / 3.0;
            let l = outline_at(&patches, x + d * cos(turn), y + d * sin(turn));
            beside.extend(l.filter(|l| hypot(l.thing.x - x, l.thing.y - y) < 0.7 * l.thing.radius));
        }
    }
    let better = from_middle(&patches, nearest_good(&beside))?;
    let all = whole_at(&small, &patches, x, y, &better);
    (all.is_some() || (better.strong >= FAINT && is_on(&better.thing, x, y))).then(|| back(all.unwrap_or(better.thing)))
}

/// The outline once more from its middle: it is seen best from there, and the same wherever the tap was.
fn from_middle(p: &Patches, line: Option<Closed>) -> Option<Closed> {
    let line = line?;
    let again = lines_at(p, line.thing.x, line.thing.y);
    let same: Vec<Closed> = again.into_iter().filter(|l| libm::log(l.thing.radius / line.thing.radius).abs() < 0.4).collect();
    nearest_good(&same).or(Some(line))
}

/// An outline may enclose just a part (the thread of a screw, the cap of a bottle): what stands out from a plain ground as a whole at
/// (x, y), looked for farther and farther out.
fn whole_at(img: &Image, p: &Patches, x: f64, y: f64, part: &Closed) -> Option<Thing> {
    let part = &part.thing;
    let with = |t: &Thing, piece: &Piece| Some(Thing { clear: t.clear.max(piece.clear), ..*t });
    let most = 0.3 * img.width.min(img.height) as f64;
    let (mut r, mut far) = (part.radius, 0.0);
    while far < most && r <= 4.0 * part.radius {
        far = most.min(12.0 * r);
        let ground = |u: f64, v: f64| {
            let d = u * u + v * v;
            d > 6.0 * r * r && d < 30.0 * r * r
        };
        let piece = piece_at(img, x, y, &Search { rx: far, ry: far, ground: &ground });
        r *= 2.0;
        let Some(piece) = piece.filter(|piece| piece.area >= 2.0 * (part.radius * part.radius)) else { continue };
        // it is not a part if there is ground on most sides of it: at the most it touches others
        if stands(&piece, img, part) {
            return with(part, &piece);
        }
        if piece.alone.is_some() {
            return piece.alone;
        }
        let Some(whole) = piece.whole else { continue };
        if piece.full > PLAIN {
            return Some(whole);
        }
        // not quite as full as a plain shape: it may be several that touch. Is one of them outlined, or alone somewhere else?
        let good = |l: &Closed| {
            let t = &l.thing;
            t.clear > UNCLEAR && t.radius > part.radius && t.radius < 0.85 * whole.radius && stands(&piece, img, t)
        };
        let lines: Vec<Closed> = lines_at(p, x, y).into_iter().chain(lines_at(p, part.x, part.y)).filter(good).collect();
        if let Some(one) = nearest_good(&lines) {
            return with(&one.thing, &piece);
        }
        let everywhere = Search { rx: img.width as f64, ry: img.height as f64, ground: &|_, _| true };
        return piece_at(img, x, y, &everywhere).and_then(|p| p.alone).or(Some(whole));
    }
    None
}

/// Whether there is ground on most sides of an outline, just outside of it.
fn stands(piece: &Piece, img: &Image, t: &Thing) -> bool {
    let (mut free, mut seen) = (0, 0);
    for k in 0..24 {
        let (u, v) = on_rim(t, 1.15, (k as f64 * PI) / 12.0);
        if u < 0.0 || v < 0.0 || u >= img.width as f64 || v >= img.height as f64 {
            continue;
        }
        seen += 1;
        if !piece.covers(u, v) {
            free += 1;
        }
    }
    free as f64 > 0.6 * seen.max(14) as f64
}

/// Whether the point lies on the thing, or it is clear enough to be what was meant all the same.
fn is_on(t: &Thing, x: f64, y: f64) -> bool {
    let (c, s) = (cos(t.angle), sin(t.angle));
    let along = ((x - t.x) * c + (y - t.y) * s) * (t.narrow / t.radius);
    let across = ((y - t.y) * c - (x - t.x) * s) / (t.radius * t.narrow);
    t.clear >= 0.5 || hypot(along, across) < 1.05
}

/// A point on the ellipse of a thing, or `times` as far out.
fn on_rim(t: &Thing, times: f64, turn: f64) -> (f64, f64) {
    let u = ((times * t.radius) / t.narrow) * cos(turn);
    let v = times * t.radius * t.narrow * sin(turn);
    (t.x + u * cos(t.angle) - v * sin(t.angle), t.y + u * sin(t.angle) + v * cos(t.angle))
}

/// Distances from the tapped point: 3 pixels, and by this factor more each time.
const GROW: f64 = 1.075;

/// The picture along rays from a tapped point, up to a third of its size away; None if it is too small for that.
fn rays_at(p: &Patches, x: f64, y: f64) -> Option<Rays> {
    let count = (libm::log((0.32 * p.w.min(p.h) as f64) / 3.0) / libm::log(GROW)).floor();
    (count > 0.0).then(|| Rays::from(p, &Ellipse { x, y, long: 3.0, across: 3.0, angle: 0.0 }, 64, 1.0, GROW, count as usize))
}

/// A closed line around a point: the thing it makes, and how much the colour changes there.
#[derive(Clone, Copy, Debug)]
pub struct Closed {
    pub thing: Thing,
    pub strong: f64,
}

/// Closed lines of strong change around (x, y) at all distances. Good ones run evenly, and the colour changes the same way all around:
/// from the thing to what is beside it. Along a pattern on the thing (the head on a coin) it goes to and fro, along a group of things
/// too.
fn lines_at(p: &Patches, x: f64, y: f64) -> Vec<Closed> {
    if !p.holds(x, y) {
        return Vec::new();
    }
    let Some(rays) = rays_at(p, x, y) else { return Vec::new() };
    let strong = rays.strong();
    let closed = |o: Outline| {
        let same = clamp(length(o.change) / o.strong.max(1.0), 0.0, 1.0);
        Closed { thing: Thing::of(&o.at, o.closed * libm::exp(-o.off / 0.15) * same), strong: o.strong }
    };
    let near = Line { strong, reach: 6, cost: &|_| 0.0, toward: None, only: None, least: 0.0 };
    let windows = (0..).step_by(4).take_while(|k| k + 14 <= rays.count);
    let mut lines: Vec<Closed> = windows.filter_map(|k| line_in(&rays, &Line { only: Some((k, k + 14)), ..near })).map(closed).collect();
    // (long thin things: the distance grows quickly towards their ends)
    for small in [0.02, 0.006] {
        lines.extend(line_in(&rays, &Line { reach: 10, cost: &|k| small * k, ..near }).map(closed));
    }
    lines
}

/// The nearest of the good lines: what lies farther out may go around several things.
fn nearest_good(lines: &[Closed]) -> Option<Closed> {
    let best = lines.iter().fold(0.0, |best: f64, l| best.max(l.thing.clear));
    let good = lines.iter().filter(|l| l.thing.clear >= 0.85 * best);
    good.copied().reduce(|a, b| if b.thing.radius < a.thing.radius { b } else { a })
}

/// The outline of the thing at (x, y).
pub fn outline_at(p: &Patches, x: f64, y: f64) -> Option<Closed> {
    nearest_good(&lines_at(p, x, y))
}
