//! The sides of a passport's page (`customs.ts`). The lines at its foot tell where they should be; here each of them is moved onto the
//! edge or the fold that is found close by.
use std::f64::consts::PI;

use crate::image::{Image, Point, Quad};
use crate::num::{hypot, luma_of, median, round};
use crate::resample::fast_downscale;
use crate::sort;
use crate::trig::tan;

/// Places along a side.
const PLACES: usize = 48;
/// Pixels that are looked at beside the outermost place of an edge.
const PAD: i32 = 3;
/// More of them are not tried for a side.
const MOST: usize = 8;

/// A line that may be a side: how far outwards its two ends lie, in pixels of the copy, and how strong an edge it is.
#[derive(Clone, Copy, Default)]
struct Side {
    from: i32,
    to: i32,
    score: f64,
}

/// A side of the estimate, the way outwards from it, and what lies near.
struct Band {
    a: Point,
    b: Point,
    out: Point,
    sides: Vec<Side>,
}

/// A plane, read between its pixels; NaN outside.
struct Light {
    px: Vec<f32>,
    w: usize,
    h: usize,
}

impl Light {
    fn at(&self, x: f64, y: f64) -> f64 {
        let (w, h) = (self.w as f64, self.h as f64);
        if !(x >= 0.0 && y >= 0.0 && x <= w - 1.0 && y <= h - 1.0) {
            return f64::NAN;
        }
        let (x0, y0) = (x.floor().min(w - 2.0), y.floor().min(h - 2.0));
        let (fx, fy) = (x - x0, y - y0);
        let i = y0 * w + x0;
        let v = |i: f64| if i < 0.0 { f64::NAN } else { self.px.get(i as usize).map_or(f64::NAN, |v| f64::from(*v)) };
        (1.0 - fy) * ((1.0 - fx) * v(i) + fx * v(i + 1.0)) + fy * ((1.0 - fx) * v(i + w) + fx * v(i + w + 1.0))
    }
}

/// The straight edges near a side: a step from the page to what lies around it, or a dark fold, along most of the side, with the brightness
/// of the page inside. `k`: which side of the page, from the top on clockwise; `mm`: pixels.
fn band(light: &Light, k: usize, a: Point, b: Point, mm: f64) -> Band {
    let long = hypot(b.x - a.x, b.y - a.y);
    let out = Point { x: (b.y - a.y) / long, y: -((b.x - a.x) / long) };
    // next to the lines at the foot the estimate is good, further off perspective tells
    let far = if k == 0 { 12.0 } else { 18.0 };
    let near = [k == 2 || k == 3, k == 1 || k == 2];
    let pixels = |v: f64| round(v * mm) as i32;
    let inside = near.map(|near| {
        pixels(if !near {
            far
        } else if k == 2 {
            5.0
        } else {
            3.5
        })
    });
    let outside = near.map(|near| pixels(if near { 3.0 } else { far }));
    let tilt = tan([8.0, 12.0, 4.0, 12.0][k] * PI / 180.0) * long;
    let low = inside[0].max(inside[1]) + PAD;
    let wide = (low + outside[0].max(outside[1]) + PAD + 1) as usize;
    // brightness across the side at each of the places
    let along: [f64; PLACES] = std::array::from_fn(|j| 0.1 + (0.8 * j as f64) / (PLACES - 1) as f64);
    let mut across = Vec::with_capacity(PLACES * wide);
    for t in along {
        let (x, y) = (a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
        across.extend((0..wide).map(|o| {
            let o = f64::from(o as i32 - low);
            light.at(x + o * out.x, y + o * out.y) as f32
        }));
    }
    let along = along.map(|t| f64::from(t as f32));
    let inner = across.chunks_exact(wide).flat_map(|c| &c[..PAD as usize + 2]).filter(|v| !v.is_nan());
    let inner: Vec<f64> = inner.map(|v| f64::from(*v)).collect();
    if inner.len() < PLACES {
        return Band { a, b, out, sides: vec![] };
    }
    let page = median(&inner);
    let at = |j: usize, off: f64| {
        let o = off + f64::from(low);
        let o0 = o.floor();
        let [a, b] = [o0 as usize, (o0 as usize + 1).min(wide - 1)].map(|o| f64::from(across[j * wide + o]));
        a + (b - a) * (o - o0)
    };
    let mut found = vec![];
    for from in -inside[0]..=outside[0] {
        let least = (f64::from(from) - tilt).ceil().max(f64::from(-inside[1])) as i32;
        let most = (f64::from(from) + tilt).min(f64::from(outside[1])).floor() as i32;
        for to in least..=most {
            // at each place: the step, and how dark a line there is
            let mut told = [(0.0f32, 0.0f32); PLACES];
            let (mut n, mut step, mut fold, mut inner) = (0, 0.0, 0.0, 0.0);
            for (j, t) in along.iter().enumerate() {
                let off = f64::from(from) + f64::from(to - from) * t;
                let s = at(j, off - 2.0) - at(j, off + 2.0);
                let before = at(j, off - 3.0);
                let f = (before + at(j, off + 3.0)) / 2.0 - at(j, off);
                if s.is_nan() || f.is_nan() {
                    continue;
                }
                told[n] = (s as f32, f as f32);
                step += s;
                fold += f;
                inner += before;
                n += 1;
            }
            let count = n as f64;
            if count < 0.6 * PLACES as f64 {
                continue;
            }
            (step, fold) = (step / count, fold / count);
            let strong = step.abs().max(fold);
            // (inside must be the page: not the border of a cover, nor the table)
            if strong < 5.0 || (inner / count - page).abs() > (0.3 * strong).max(8.0) {
                continue;
            }
            let way = if step < 0.0 { -1.0 } else { 1.0 };
            let most_of = |yes: &dyn Fn(&(f32, f32)) -> bool| told[..n].iter().filter(|t| yes(t)).count() as f64 >= 0.6 * count;
            let edge = if most_of(&|t| way * f64::from(t.0) >= 0.4 * step.abs()) { step.abs() } else { 0.0 };
            let line = if fold > 0.0 && most_of(&|t| f64::from(t.1) >= 0.4 * fold) { fold } else { 0.0 };
            let score = edge.max(line);
            if score >= 5.0 {
                found.push(Side { from, to, score });
            }
        }
    }
    // the strongest first, and each edge once
    sort::down_by(&mut found, |s| s.score);
    let mut sides: Vec<Side> = vec![];
    for s in found {
        if sides.len() >= MOST {
            break;
        }
        if sides.iter().all(|o| f64::from((o.from + o.to - s.from - s.to).abs()) > 3.0 * mm) {
            sides.push(s);
        }
    }
    Band { a, b, out, sides }
}

/// Moves the sides of an estimate (`quad`: from the top left on clockwise, as the page is read) onto the outline of the page. Left and
/// right are chosen together: they are as far from each other as they should be. `scale`: pixels in a millimetre; `line`: how far down
/// the lines at the foot lie, 0 … 1. A side without an edge stays where it is, and so does all of it when a corner would go far.
pub fn page_sides(img: &Image, quad: Quad, scale: f64, line: f64) -> Quad {
    // six pixels in a millimetre are enough
    let f = (6.0 / scale).min(1.0);
    let small = fast_downscale(img, round(img.long_side() as f64 * f).max(64.0) as usize);
    let (sx, sy) = (small.width as f64 / img.width as f64, small.height as f64 / img.height as f64);
    let light = Light { px: small.px.iter().map(|&p| luma_of(p) as f32).collect(), w: small.width, h: small.height };
    let q = quad.map(|p| Point { x: p.x * sx, y: p.y * sy });
    let mm = scale * (sx * sy).sqrt();
    let bands: [Band; 4] = std::array::from_fn(|k| band(&light, k, q[k], q[(k + 1) % 4], mm));
    let mut pick: [Side; 4] = std::array::from_fn(|k| bands[k].sides.first().copied().unwrap_or_default());
    let stay = [Side::default()];
    let mut best = -1.0;
    for a in stay.iter().chain(&bands[3].sides) {
        for b in stay.iter().chain(&bands[1].sides) {
            let left = f64::from(a.from) + f64::from(a.to - a.from) * (1.0 - line);
            let right = f64::from(b.from) + f64::from(b.to - b.from) * line;
            if (left + right).abs() <= 2.0 * mm && a.score + b.score > best {
                best = a.score + b.score;
                (pick[3], pick[1]) = (*a, *b);
            }
        }
    }
    // a point of each side and its direction
    let lines: [(Point, Point); 4] = std::array::from_fn(|k| {
        let (Band { a, b, out, .. }, side) = (&bands[k], pick[k]);
        let [a, b] = [(a, side.from), (b, side.to)].map(|(p, t)| Point { x: p.x + f64::from(t) * out.x, y: p.y + f64::from(t) * out.y });
        let long = hypot(b.x - a.x, b.y - a.y);
        (a, Point { x: (b.x - a.x) / long, y: (b.y - a.y) / long })
    });
    let mut corners = quad;
    for k in 0..4 {
        let ((a, u), (b, v)) = (lines[(k + 3) % 4], lines[k]);
        let den = u.x * v.y - u.y * v.x;
        if den.abs() < 1e-6 {
            return quad;
        }
        let t = ((b.x - a.x) * v.y - (b.y - a.y) * v.x) / den;
        let p = Point { x: a.x + t * u.x, y: a.y + t * u.y };
        // (that far off it is some other edge)
        if hypot(p.x - q[k].x, p.y - q[k].y) > 20.0 * mm {
            return quad;
        }
        corners[k] = Point { x: p.x / sx, y: p.y / sy };
    }
    corners
}
