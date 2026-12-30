//! A small picture of a thing, laid on places of the photo: how well it fits there, and how the thing lies. Compared are brightness and
//! colours after taking away their mean, so a shadow doesn't matter.
use std::f64::consts::PI;

use super::ringfield::Field;
use crate::num::{clamp, round};
use crate::sort;
use crate::trig::{cos, sin};

/// A picture of the thing: places in its own frame (along, across, in cells) and what is there.
#[derive(Clone)]
pub struct Stencil {
    pub places: Vec<[f32; 2]>,
    pub values: Vec<[f32; 3]>,
}

/// The stencil laid on a place: where, how large, how turned, and how well it fits (up to 1).
#[derive(Clone, Copy, Debug)]
pub struct Lay {
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub angle: f64,
    pub fit: f64,
}

/// Places within the thing and a little around it, for half axes given in cells.
pub fn places_of(long: f64, narrow: f64, radius: f64) -> Vec<[f32; 2]> {
    let step = (radius / 5.0).max(1.0);
    let (a, b) = (long + 0.3 * radius, narrow + 0.3 * radius);
    let mut out = Vec::new();
    let (wide, high) = ((a / step) as i32, (b / step) as i32);
    for v in -high..=high {
        for u in -wide..=wide {
            let (u, v) = (u as f64 * step, v as f64 * step);
            if (u / a) * (u / a) + (v / b) * (v / b) <= 1.0 {
                out.push([u as f32, v as f32]);
            }
        }
    }
    out
}

/// The cell under a place of the stencil that is laid on (x, y), turned and sized by (c, s).
#[inline(always)]
fn under(f: &Field, [u, v]: [f32; 2], x: f64, y: f64, c: f64, s: f64) -> usize {
    let (u, v) = (u as f64, v as f64);
    let row = (round(y + u * s + v * c) as i32).max(0).min(f.h as i32 - 1);
    let col = (round(x + u * c - v * s) as i32).max(0).min(f.w as i32 - 1);
    row as usize * f.w + col as usize
}

/// What lies under the stencil, brightness and colours each around 0, together of length 1.
pub fn lift(f: &Field, places: &[[f32; 2]], x: f64, y: f64, size: f64, angle: f64) -> Vec<[f32; 3]> {
    let (c, s) = (cos(angle) * size, sin(angle) * size);
    let n = places.len() as f64;
    let mut mean = [0.0; 3];
    let mut out: Vec<[f32; 3]> = places.iter().map(|&p| f.cells[under(f, p, x, y, c, s)]).collect();
    for cell in &out {
        for (m, &v) in mean.iter_mut().zip(cell) {
            *m += v as f64;
        }
    }
    let mut q = 1e-3;
    for cell in &mut out {
        let d: [f64; 3] = std::array::from_fn(|c| cell[c] as f64 - mean[c] / n);
        *cell = d.map(|v| v as f32);
        q += d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    }
    let k = 1.0 / q.sqrt();
    for v in out.as_flattened_mut() {
        *v = (*v as f64 * k) as f32;
    }
    out
}

pub fn dot(a: &[[f32; 3]], b: &[[f32; 3]]) -> f64 {
    a.as_flattened().iter().zip(b.as_flattened()).fold(0.0, |s, (&a, &b)| s + a as f64 * b as f64)
}

/// A stencil prepared for being laid on many places: every place of it, or every third, and its colours summed up.
struct Ready<'a> {
    f: &'a Field,
    of: Vec<([f32; 2], [f64; 3])>,
    sum: [f64; 3],
}

impl<'a> Ready<'a> {
    fn new(f: &'a Field, st: &Stencil, every: usize) -> Self {
        let of: Vec<_> = st.places.iter().zip(&st.values).step_by(every).map(|(&p, v)| (p, v.map(|v| v as f64))).collect();
        let mut sum = [0.0; 3];
        for (_, v) in &of {
            for (s, v) in sum.iter_mut().zip(v) {
                *s += v;
            }
        }
        Self { f, of, sum }
    }

    /// How well it fits on a place, up to 1: `dot` with what `lift` finds there, in one go.
    fn laid(&self, x: f64, y: f64, size: f64, angle: f64) -> Lay {
        let (c, s) = (cos(angle) * size, sin(angle) * size);
        let mut m = [0.0f64; 3];
        let (mut both, mut all) = (0.0f64, 1e-3f64);
        for (place, q) in &self.of {
            let p = self.f.cells[under(self.f, *place, x, y, c, s)].map(|v| v as f64);
            both += p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
            all += p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
            for (m, p) in m.iter_mut().zip(p) {
                *m += p;
            }
        }
        let n = self.of.len() as f64;
        let v = self.sum;
        let fit = (both - (m[0] * v[0] + m[1] * v[1] + m[2] * v[2]) / n) / (all - (m[0] * m[0] + m[1] * m[1] + m[2] * m[2]) / n).sqrt();
        Lay { x, y, size, angle, fit }
    }
}

/// Lays a stencil on things as well as it goes.
pub struct Layer<'a> {
    fine: Ready<'a>,
    /// Every third place of it is enough to compare directions.
    rough: Ready<'a>,
}

impl<'a> Layer<'a> {
    pub fn new(f: &'a Field, st: &Stencil) -> Self {
        Self { fine: Ready::new(f, st, 1), rough: Ready::new(f, st, 3) }
    }

    /// The best way to lay it on a thing at about this place; `angle`: how the thing lies, if that is known.
    pub fn lay(&self, x: f64, y: f64, size: f64, angle: Option<f64>) -> Lay {
        let step = PI / 12.0;
        let mut first: Vec<Lay> = match angle {
            None => (0..24).map(|k| self.rough.laid(x, y, size, k as f64 * step)).collect(),
            Some(angle) => vec![self.fine.laid(x, y, size, angle)],
        };
        sort::down_by(&mut first, |l| l.fit);
        let mut best: Option<Lay> = None;
        for start in first.iter().take(2) {
            let mut now = if angle.is_none() { self.fine.laid(start.x, start.y, start.size, start.angle) } else { *start };
            let (mut d, mut turn) = (0.22 * self.fine.f.radius, step / 2.0);
            while turn > step / 9.0 {
                let grown = 1.0 + turn / 2.0;
                let ways = [
                    [d, 0.0, 1.0, 0.0],
                    [-d, 0.0, 1.0, 0.0],
                    [0.0, d, 1.0, 0.0],
                    [0.0, -d, 1.0, 0.0],
                    [0.0, 0.0, grown, 0.0],
                    [0.0, 0.0, 1.0 / grown, 0.0],
                    [0.0, 0.0, 1.0, turn],
                    [0.0, 0.0, 1.0, -turn],
                ];
                for _ in 0..5 {
                    let mut more = false;
                    for [u, v, z, t] in ways {
                        if t != 0.0 && angle.is_some() {
                            continue;
                        }
                        let size = clamp(now.size * z, 0.87 * size, 1.15 * size);
                        let q = self.fine.laid(now.x + u, now.y + v, size, now.angle + t);
                        if q.fit > now.fit {
                            now = q;
                            more = true;
                        }
                    }
                    if !more {
                        break;
                    }
                }
                d /= 2.0;
                turn /= 2.0;
            }
            if best.is_none_or(|b| now.fit > b.fit) {
                best = Some(now);
            }
        }
        best.expect("there is a first one")
    }
}
