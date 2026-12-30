//! Pieces that lie on plain ground. The ground is a colour that changes smoothly (`Shade`); what differs from it falls into connected
//! pieces, and the one at a tapped point is looked at as a whole. Where things touch, the piece holds several of them: then one of the
//! same kind that stands alone shows what a single one is like.
use std::f64::consts::PI;

use super::outline::Ellipse;
use super::ringfield::solve;
use crate::components::label_components;
use crate::image::Image;
use crate::num::{blue, clamp, green, hypot, length, median, red, round};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Thing {
    pub x: f64,
    pub y: f64,
    /// Radius of the circle with the same area.
    pub radius: f64,
    /// Half the width across its narrow side, as part of `radius` (1 for round things).
    pub narrow: f64,
    /// Direction of its long side.
    pub angle: f64,
    /// How well it stands out, 0…1; 1 for what somebody drew a box around.
    pub clear: f64,
}

impl Thing {
    /// Things that are nearly round are taken for round: seen a little from the side, say.
    pub fn of(e: &Ellipse, clear: f64) -> Self {
        let radius = (e.long * e.across).sqrt();
        let narrow = clamp(e.across / radius, 0.25, 1.0);
        let round = narrow > 0.85;
        Self { x: e.x, y: e.y, radius, narrow: if round { 1.0 } else { narrow }, angle: if round { 0.0 } else { e.angle }, clear }
    }
}

/// Where the ground is looked at, relative to the point: a rectangle is searched, `ground` says which parts of it.
pub struct Search<'a> {
    pub rx: f64,
    pub ry: f64,
    pub ground: &'a dyn Fn(f64, f64) -> bool,
}

pub struct Piece {
    /// The whole piece as one thing, if it can be one.
    pub whole: Option<Thing>,
    /// If it can't be: the nearest single one like it.
    pub alone: Option<Thing>,
    /// Its area as part of that of the ellipse spread alike: 1 for discs, 0.95 for bars, less for what is bent or has arms.
    pub full: f64,
    /// How much it stands out from the ground, 0…1, and its area in pixels.
    pub clear: f64,
    pub area: f64,
    label: u32,
    labels: Vec<u32>,
    x0: i32,
    y0: i32,
    w: i32,
    h: i32,
}

impl Piece {
    /// Whether it is at a place.
    pub fn covers(&self, x: f64, y: f64) -> bool {
        let (u, v) = (round(x) as i32 - self.x0, round(y) as i32 - self.y0);
        u >= 0 && v >= 0 && u < self.w && v < self.h && self.labels[(v * self.w + u) as usize] == self.label
    }
}

/// Discs, bars and boxes are fuller than this (see `full`), two or three of them that touch are not.
pub const PLAIN: f64 = 0.93;

/// Area, mean and spread of a piece in the searched rectangle, and its colour.
#[derive(Clone, Copy, Default)]
struct Shape {
    label: usize,
    area: f64,
    x: f64,
    y: f64,
    xx: f64,
    yy: f64,
    xy: f64,
    colour: [f64; 3],
    /// Its mean distance from the ground; 1 just isn't ground any more.
    strange: f64,
    full: f64,
    /// Cut by the edge of the rectangle.
    cut: bool,
}

/// The piece at (x, y); None without plain ground around it, or if there is none.
pub fn piece_at(img: &Image, x: f64, y: f64, o: &Search) -> Option<Piece> {
    let x0 = ((x - o.rx).floor() as i32).max(0);
    let y0 = ((y - o.ry).floor() as i32).max(0);
    let wide = (img.width as i32).min((x + o.rx).ceil() as i32 + 1) - x0;
    let high = (img.height as i32).min((y + o.ry).ceil() as i32 + 1) - y0;
    if wide < 5 || high < 5 {
        return None;
    }
    let (w, h) = (wide as usize, high as usize);
    let pixels = |v: usize| &img.px[(y0 as usize + v) * img.width + x0 as usize..][..w];
    let of = |p: u32| [red(p) as f64, green(p) as f64, blue(p) as f64];
    let step = (((w * h) as f64 / 6000.0).sqrt() as usize).max(1);
    let mut bare: Vec<(usize, usize)> = Vec::new();
    for v in (0..h).step_by(step) {
        let there = |&u: &usize| (o.ground)((x0 as usize + u) as f64 - x, (y0 as usize + v) as f64 - y);
        bare.extend((0..w).step_by(step).filter(there).map(|u| (u, v)));
    }
    if bare.len() < 20 {
        return None;
    }
    let relative = |k: usize, n: usize| k as f64 / n as f64 - 0.5;
    let places: Vec<[f64; 2]> = bare.iter().map(|&(u, v)| [relative(u, w), relative(v, h)]).collect();
    let shades = [0, 1, 2].map(|c| Shade::of(&places, &bare.iter().map(|&(u, v)| of(pixels(v)[u])[c]).collect::<Vec<_>>()));
    if shades.iter().any(|s| s.differs > 60.0) {
        return None;
    }
    let mut other = vec![0u8; w * h];
    let mut strange = vec![0f32; w * h];
    for v in 0..h {
        let (at, row) = (relative(v, h), v * w..(v + 1) * w);
        for (u, ((&p, other), strange)) in pixels(v).iter().zip(&mut other[row.clone()]).zip(&mut strange[row]).enumerate() {
            let (c, u) = (of(p), relative(u, w));
            let d = (0..3).fold(0.0, |d, k| {
                let off = (c[k] - shades[k].at(u, at)) / shades[k].differs;
                d + off * off
            });
            if d > 1.0 {
                *other = 1;
                *strange = d.sqrt().min(3.0) as f32;
            }
        }
    }
    let plain = bare.iter().filter(|(u, v)| other[v * w + u] == 0).count();
    if (plain as f64) < 0.5 * bare.len() as f64 {
        return None;
    }

    let found = label_components(&other, w, h, true);
    let (cx, cy) = (round(x) as i32 - x0, round(y) as i32 - y0);
    let label_at = |u: i32, v: i32| found.labels[((cy + v).clamp(0, high - 1) * wide + (cx + u).clamp(0, wide - 1)) as usize];
    let label = (-2..=2).flat_map(|v| (-2..=2).map(move |u| (u, v))).map(|(u, v)| label_at(u, v)).find(|&l| l > 0)?;
    let mut all = vec![Shape::default(); found.count + 1];
    for v in 0..h {
        let row = v * w..(v + 1) * w;
        for (u, ((&p, &label), &strange)) in pixels(v).iter().zip(&found.labels[row.clone()]).zip(&strange[row]).enumerate() {
            if label > 0 {
                all[label as usize].add(u as f64, v as f64, of(p), strange as f64);
                all[label as usize].cut |= u == 0 || v == 0 || u == w - 1 || v == h - 1;
            }
        }
    }
    let shapes: Vec<Shape> = all.into_iter().enumerate().filter(|(_, s)| s.area >= 12.0).map(|(label, s)| s.done(label)).collect();
    let own = shapes.iter().find(|s| s.label == label as usize)?;
    if own.strange < 1.25 {
        return None; // (just a darker spot of the ground)
    }
    let single = own.full > 0.8 && !own.cut;
    let alone = alone_like(&shapes, own, single, x - x0 as f64, y - y0 as f64);
    let thing = |s: &Shape| {
        let radius = (s.area / PI).sqrt();
        let half = (s.xx - s.yy) / 2.0;
        let least = (s.xx + s.yy) / 2.0 - (half * half + s.xy * s.xy).sqrt();
        let across = (2.0 * least.max(0.0).sqrt()).max(0.25 * radius);
        let at = Ellipse {
            x: x0 as f64 + s.x,
            y: y0 as f64 + s.y,
            long: (radius * radius) / across,
            across,
            angle: 0.5 * libm::atan2(2.0 * s.xy, s.xx - s.yy),
        };
        Thing::of(&at, clamp(s.strange - 1.0, 0.0, 1.0))
    };
    Some(Piece {
        whole: (single && alone.is_none()).then(|| thing(own)),
        alone: alone.map(thing),
        full: own.full,
        clear: clamp(own.strange - 1.0, 0.0, 1.0),
        area: own.area,
        label,
        labels: found.labels,
        x0,
        y0,
        w: wide,
        h: high,
    })
}

impl Shape {
    #[inline(always)]
    fn add(&mut self, u: f64, v: f64, colour: [f64; 3], strange: f64) {
        self.area += 1.0;
        self.x += u;
        self.y += v;
        self.xx += u * u;
        self.yy += v * v;
        self.xy += u * v;
        for (sum, c) in self.colour.iter_mut().zip(colour) {
            *sum += c;
        }
        self.strange += strange;
    }

    /// Sums to means.
    fn done(self, label: usize) -> Self {
        let n = self.area;
        let (x, y) = (self.x / n, self.y / n);
        let (xx, yy, xy) = (self.xx / n - x * x, self.yy / n - y * y, self.xy / n - x * y);
        let full = n / (4.0 * PI * (xx * yy - xy * xy).max(1e-6).sqrt());
        Self { label, area: n, x, y, xx, yy, xy, colour: self.colour.map(|c| c / n), strange: self.strange / n, full, cut: self.cut }
    }
}

/// Is the piece several things that touch? Then there are smaller ones of the same colour, whole and of equal size, and one of those is
/// what was meant. (If it looks like one thing itself, they have to be a half or a third of it, or it just is a larger one.)
fn alone_like<'a>(shapes: &'a [Shape], own: &Shape, single: bool, x: f64, y: f64) -> Option<&'a Shape> {
    if single && own.full > PLAIN {
        return None;
    }
    let near: Vec<&Shape> = shapes
        .iter()
        .filter(|s| s.full > 0.8 && !s.cut && s.area > own.area / 8.0 && s.area < own.area / 1.4)
        .filter(|s| length::<3>(std::array::from_fn(|c| s.colour[c] - own.colour[c])) < 45.0)
        .collect();
    let usual = median(&near.iter().map(|s| s.area).collect::<Vec<_>>());
    let kin: Vec<&Shape> = near.iter().copied().filter(|s| libm::log(s.area / usual).abs() < 0.3).collect();
    if kin.len() < 3 || (kin.len() as f64) < 0.5 * near.len() as f64 {
        return None;
    }
    let times = own.area / usual;
    if single && (times - 2.0).abs() > 0.35 && (times - 3.0).abs() > 0.4 {
        return None;
    }
    let far = |s: &Shape| hypot(s.x - x, s.y - y);
    kin.into_iter().reduce(|a, b| if far(b) < far(a) { b } else { a })
}

/// Light that changes smoothly over a piece of ground (a polynomial), and how far from it still is ground.
struct Shade {
    terms: [f64; 6],
    differs: f64,
}

impl Shade {
    #[inline(always)]
    fn at(&self, u: f64, v: f64) -> f64 {
        let t = &self.terms;
        t[0] + u * (t[1] + t[3] * u + t[4] * v) + v * (t[2] + t[5] * v)
    }

    /// The shade most of the places agree on; what lies on the ground doesn't count.
    fn of(places: &[[f64; 2]], values: &[f64]) -> Self {
        let n = places.len() as f64;
        let mut shade = Self { terms: [median(values), 0.0, 0.0, 0.0, 0.0, 0.0], differs: 0.0 };
        let mut turn = 0;
        loop {
            let off: Vec<f64> = places.iter().zip(values).map(|(&[u, v], value)| (value - shade.at(u, v)).abs()).collect();
            let usual = median(&off);
            shade.differs = (5.0 * usual).max(16.0);
            if turn == 6 {
                return shade;
            }
            turn += 1;
            let s = (2.0 * usual).max(2.0);
            // (a small pull to "level": a few places on one side say little about the slope)
            let mut a = [0.0; 36];
            let mut b = [0.0; 6];
            for k in 1..6 {
                a[7 * k] = 0.003 * n;
            }
            a[0] = 1e-6;
            for ((&[u, v], value), off) in places.iter().zip(values).zip(&off) {
                let row = [1.0, u, v, u * u, u * v, v * v];
                let far = off / s;
                let near = 1.0 + far * far;
                let weight = 1.0 / (near * near);
                for r in 0..6 {
                    let part = weight * row[r];
                    b[r] += part * value;
                    for c in 0..=r {
                        a[6 * r + c] += part * row[c];
                    }
                }
            }
            shade.terms = solve(&mut a, b);
        }
    }
}
