//! Seals and stamps in coloured ink (印章): a round or square frame full of print in the same colour. Marks made by hand (a circle
//! around an answer, a score in a ring) have an empty or nearly empty space between the frame and the middle.
use std::f64::consts::PI;

use super::{A4, is_red};
use crate::components::connected_runs;
use crate::morph::closing;
use crate::num::{hypot, round};

pub(super) struct Seal {
    /// Middle and half the size, in pixels.
    pub x: f64,
    pub y: f64,
    pub rx: f64,
    pub ry: f64,
    round: bool,
    /// Direction of its colour in the plane of Cb and Cr (length 1).
    pub cb: f64,
    pub cr: f64,
}

/// Whose ink a pixel of a seal is.
pub(super) const OWN: u8 = 1;
/// Clearly another colour: a signature across the seal.
pub(super) const ACROSS: u8 = 2;

/// Directions in which a round seal is looked at.
const STEPS: usize = 72;

/// `coloured`: pixels with a clear colour; `cb`, `cr`: the colour relative to the paper.
pub(super) fn find_seals(coloured: &[u8], cb: &[i8], cr: &[i8], w: usize, h: usize) -> Vec<Seal> {
    let unit = w.max(h) as f64 / A4;
    let cell = round(4.0 * unit).max(2.0) as usize;
    let (gw, gh) = (w.div_ceil(cell), h.div_ceil(cell));
    let mut out = Vec::new();
    // By cell: coloured pixels and the sums of their colours; red ones first, the others after them.
    let mut cells = vec![(0u32, 0i32, 0i32); 2 * gw * gh];
    for (y, row) in coloured.chunks_exact(w).enumerate() {
        let from = y / cell * gw;
        for (x, i) in (0..w).zip(y * w..).filter(|&(x, _)| row[x] != 0) {
            let (b, r) = (cb[i], cr[i]);
            let c = &mut cells[if is_red(b as f64, r as f64) { 0 } else { gw * gh } + from + x / cell];
            *c = (c.0 + 1, c.1 + b as i32, c.2 + r as i32);
        }
    }
    for (other, cells) in cells.chunks_exact(gw * gh).enumerate() {
        let mask: Vec<u8> = cells.iter().map(|c| u8::from(c.0 >= 2)).collect();
        if mask.iter().filter(|m| **m != 0).count() < 60 {
            continue;
        }
        // print and frame of a seal are less than 3 mm apart, and worn frames have gaps
        let runs = connected_runs(&closing(&mask, gw, 3), gw, gh, true);
        let mut boxes = vec![crate::components::Bounds::none(gw, gh); runs.count + 1];
        runs.iter().for_each(|(k, y, a, b)| boxes[k].add(y, a, b));
        for at in &boxes[1..] {
            let (w, h) = (at.width(), at.height());
            let (long, short) = ((w.max(h) * cell) as f64, (w.min(h) * cell) as f64);
            if short < 64.0 * unit || long > 620.0 * unit || long > 3.6 * short {
                continue;
            }
            let (wide, high) = (w as f64, h as f64);
            let (mx, my) = (at.x0 as f64 + (wide - 1.0) / 2.0, at.y0 as f64 + (high - 1.0) / 2.0);
            let has = |x: usize, y: usize| mask[y * gw + x] != 0;
            // round: the frame closed nearly all the way, and print inside it in most directions
            let is_round = long < 1.3 * short && {
                let (mut frame, mut print) = (0, 0);
                for k in 0..STEPS {
                    let angle = 2.0 * PI * k as f64 / STEPS as f64;
                    let (c, s) = (libm::cos(angle), libm::sin(angle));
                    let meets = |from: f64, to: f64| {
                        let mut t = from;
                        while t <= to {
                            let (x, y) = (round(mx + (t * c * wide) / 2.0), round(my + (t * s * high) / 2.0));
                            if x >= 0.0 && y >= 0.0 && x < gw as f64 && y < gh as f64 && has(x as usize, y as usize) {
                                return true;
                            }
                            t += 1.5 / wide.max(high);
                        }
                        false
                    };
                    frame += usize::from(meets(0.88, 1.02));
                    print += usize::from(meets(0.5, 0.84));
                }
                let least = if other == 1 { 0.75 } else { 0.62 };
                frame as f64 >= least * STEPS as f64 && print as f64 >= 0.42 * STEPS as f64
            };
            if !is_round {
                // square: all four sides, and print inside
                let edge = round(0.07 * wide.min(high)).max(1.0) as usize;
                let within = |x: usize, y: usize| x < gw && y < gh && has(x, y);
                let side = |n: usize, at: &dyn Fn(usize, usize) -> bool| {
                    (0..n).filter(|&k| (0..=edge).any(|d| at(k, d))).count() as f64 / n as f64
                };
                let least = side(w, &|k, d| within(at.x0 + k, at.y0 + d))
                    .min(side(w, &|k, d| at.y0 + h > d && within(at.x0 + k, at.y0 + h - 1 - d)))
                    .min(side(h, &|k, d| within(at.x0 + d, at.y0 + k)))
                    .min(side(h, &|k, d| at.x0 + w > d && within(at.x0 + w - 1 - d, at.y0 + k)));
                let (mut inside, mut all) = (0, 0);
                for y in at.y0 + 2 * edge..(at.y0 + h).saturating_sub(2 * edge) {
                    for x in at.x0 + 2 * edge..(at.x0 + w).saturating_sub(2 * edge) {
                        all += 1;
                        inside += usize::from(has(x, y));
                    }
                }
                if least < 0.75 || (inside as f64) < 0.2 * all as f64 {
                    continue;
                }
            }
            let (mut b, mut r) = (0, 0);
            for y in at.y0..at.y1 {
                for c in &cells[y * gw + at.x0..y * gw + at.x1] {
                    (b, r) = (b + c.1, r + c.2);
                }
            }
            let (b, r) = (b as f64, r as f64);
            let length = Some(hypot(b, r)).filter(|l| *l > 0.0).unwrap_or(1.0);
            out.push(Seal {
                x: (mx + 0.5) * cell as f64,
                y: (my + 0.5) * cell as f64,
                rx: (w * cell) as f64 / 2.0,
                ry: (h * cell) as f64 / 2.0,
                round: is_round,
                cb: b / length,
                cr: r / length,
            });
        }
    }
    out
}

impl Seal {
    /// Whether a pixel lies on it (with a little room around it).
    pub fn is_at(&self, x: f64, y: f64) -> bool {
        let u = (x - self.x) / (1.04 * self.rx + 3.0);
        let v = (y - self.y) / (1.04 * self.ry + 3.0);
        if self.round { u * u + v * v <= 1.0 } else { u.abs() <= 1.0 && v.abs() <= 1.0 }
    }
}

/// The pixels of the seals' own ink: `OWN` (pale edges as well, or a rim of them would be left over), and `ACROSS`. The rest, black
/// print too: 0.
pub(super) fn seal_ink(seals: &[Seal], dark: &[u8], cb: &[i8], cr: &[i8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0; w * h];
    for s in seals {
        let (rx, ry) = (1.04 * s.rx + 3.0, 1.04 * s.ry + 3.0);
        for y in (s.y - ry).floor().max(0.0) as usize..h.min((s.y + ry).ceil() as usize) {
            let v = (y as f64 - s.y) / ry;
            let reach = if s.round { rx * (1.0 - v * v).max(0.0).sqrt() } else { rx };
            for x in (s.x - reach).floor().max(0.0) as usize..w.min((s.x + reach).ceil() as usize) {
                let i = y * w + x;
                let (b, r, d) = (cb[i] as f64, cr[i] as f64, dark[i] as f64);
                let along = b * s.cb + r * s.cr;
                let aside = (b * s.cr - r * s.cb).abs();
                // (black print under a seal is tinted, but by far less than it is dark)
                if along >= 5.0 && along >= 0.2 * d && aside < 0.9 * along {
                    out[i] = OWN;
                } else if aside > 12.0 && aside > 1.2 * along && aside >= 0.14 * d {
                    out[i] = ACROSS;
                }
            }
        }
    }
    out
}
