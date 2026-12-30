//! The corners of a sheet whose sides bow: a page from a pad, a receipt off the roll, a letter that was folded. One straight
//! line per side runs through the middle of the bow and misses the corner by a finger's width. Where a side bows, only the
//! end of it that meets the corner counts.
use super::side::{Side, follow, sides_of};
use super::tones::Tones;
use crate::geometry::{Line, dist, fit_line, intersect_lines, is_convex};
use crate::image::Quad;
use crate::num::{middle, round};
use crate::sort;

/// So far (as a share of its length) a side may stray from the straight line.
const REACH: f64 = 0.05;
/// The share of a bowed side that tells where its corner is.
const END: f64 = 0.22;
/// A side is straight when nine tenths of its points are so near one line (in pixels, for a side of a third of the picture).
const STRAIGHT: f64 = 0.8;

/// The edge along a side, point by point, and how clear it is there.
struct Trace {
    x: Vec<f32>,
    y: Vec<f32>,
    clear: Vec<f32>,
}

fn trace(t: &Tones, s: &Side) -> Trace {
    let steps = follow(t, s, 160, REACH, usize::MAX);
    let n = steps.len() as f64;
    let place = |a: f64, b: f64, out: f64| {
        steps.iter().enumerate().map(|(i, p)| (a + (b - a) * ((i as f64 + 0.5) / n) + out * p.off as f64) as f32).collect()
    };
    Trace { x: place(s.a.x, s.b.x, s.ox), y: place(s.a.y, s.b.y, s.oy), clear: steps.iter().map(|p| p.clear).collect() }
}

impl Trace {
    fn len(&self) -> usize {
        self.x.len()
    }

    fn off(&self, line: Line, i: usize) -> f64 {
        (line.nx * self.x[i] as f64 + line.ny * self.y[i] as f64 - line.c).abs()
    }

    /// The straight line through the clear points from … to, strays dropped; None when there are too few.
    fn line(&self, from: usize, to: usize) -> Option<Line> {
        let all = to as f64 - from as f64;
        let mut some: Vec<u32> = (from..to).filter(|&i| self.clear[i] as f64 > 0.25).map(|i| i as u32).collect();
        if (some.len() as f64) < (0.45 * all).max(4.0) {
            return None;
        }
        let mut line = None;
        for _ in 0..3 {
            let l = fit_line(&self.x, &self.y, &self.clear, &some)?;
            line = Some(l);
            let off: Vec<f64> = some.iter().map(|&i| self.off(l, i as usize)).collect();
            let most = (2.5 * middle(&mut off.clone())).max(0.8);
            let near: Vec<u32> = some.iter().zip(&off).filter(|(_, d)| **d <= most).map(|(&i, _)| i).collect();
            if near.len() == some.len() || (near.len() as f64) < (0.35 * all).max(4.0) {
                break;
            }
            some = near;
        }
        line
    }

    /// The whole side as one line, if it is straight.
    fn straight(&self) -> Option<Line> {
        let n = self.len();
        let skip = round(0.04 * n as f64).max(1.0) as usize;
        let line = self.line(skip, n - skip)?;
        let mut off: Vec<f64> = (skip..n - skip).filter(|&i| self.clear[i] as f64 > 0.25).map(|i| self.off(line, i)).collect();
        sort::numbers(&mut off);
        (off[(0.9 * off.len() as f64) as usize] <= STRAIGHT * (n as f64 / 110.0).max(1.0)).then_some(line)
    }
}

/// `q` with its corners where the sides really meet; None when all four sides are straight (a straight fit on the larger
/// picture is finer then).
pub fn corners_of_bowed(t: &Tones, q: &Quad) -> Option<Quad> {
    let traces = sides_of(q).map(|s| trace(t, &s));
    let straight = traces.each_ref().map(Trace::straight);
    if straight.iter().all(Option::is_some) {
        return None;
    }
    let out: Quad = std::array::from_fn(|i| {
        let k = (i + 3) % 4;
        let (before, after) = (&traces[k], &traces[i]);
        let one = straight[k].or_else(|| before.line((before.len() as f64 * (1.0 - END)).floor() as usize, before.len() - 1));
        let other = straight[i].or_else(|| after.line(1, (after.len() as f64 * END).ceil() as usize));
        let near = 0.12 * dist(q[i], q[(i + 1) % 4]).min(dist(q[i], q[k]));
        // farther than that, and one of the two has followed something else
        one.zip(other).and_then(|(a, b)| intersect_lines(a, b)).filter(|p| dist(*p, q[i]) <= near).unwrap_or(q[i])
    });
    is_convex(&out).then_some(out)
}
