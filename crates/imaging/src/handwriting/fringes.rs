//! Coloured fringes: a lens shows red and blue at slightly other sizes than green, so black print gets a red and a blue edge, enough
//! for whoever looks at colours to call it a blue pen. Straightening the page makes a nearly affine map of it, so the shift of red
//! and of blue against green is modelled as an affine field, found from strong edges in green by Gauss–Newton steps with Tukey's
//! weights: coloured ink, where the channels differ for good, has no say.
use crate::image::Image;
use crate::num::{hypot, median, red};
use crate::paper::PaperModel;

/// Where a channel lies relative to green: at pixel (x, y) it is shifted by (c0 + c1·X + c2·Y, c3 + c4·X + c5·Y), with X and Y from
/// the middle of the page in halves of its long side.
type Field = [f64; 6];

/// The shifts of red and of blue.
pub(super) struct Shift(Option<[Field; 2]>);

/// Largest shift that is none, and the largest that comes from a lens: more is a coloured page.
const NONE: f64 = 0.15;
const MOST: f64 = 4.0;
/// Fewer edges say nothing; more are thinned out.
const LEAST: usize = 400;
const ENOUGH: usize = 60000;
/// Steepness of an edge.
const STEEP: f64 = 24.0;

/// A place on an edge, from the middle of the page in halves of its long side, and in pixels; the slope of green there and its
/// value; what the paper has of red and of blue for each unit of green.
struct Edge {
    x: f64,
    y: f64,
    slope: [f64; 2],
    green: f64,
    gain: [f64; 2],
}

/// Between four pixels of channel `c`.
#[inline(always)]
fn sample(img: &Image, x: f64, y: f64, c: u32) -> f64 {
    let (w, h) = (img.width, img.height);
    let keep = |v: f64, size: usize| if v < 0.0 { 0.0 } else { v.min(size as f64 - 1.001) };
    let (x, y) = (keep(x, w), keep(y, h));
    let (x0, y0) = (x as usize, y as usize);
    let (fx, fy) = (x - x0 as f64, y - y0 as f64);
    let at = |i: usize| red(img.px[i] >> (8 * c)) as f64;
    let i = y0 * w + x0;
    let top = at(i) + (at(i + 1) - at(i)) * fx;
    let below = at(i + w) + (at(i + w + 1) - at(i + w)) * fx;
    top + (below - top) * fy
}

impl Shift {
    /// Nothing when there are too few edges or when they do not agree.
    pub fn of(img: &Image, paper: &PaperModel) -> Self {
        let (w, h) = (img.width, img.height);
        if w < 32 || h < 32 {
            return Self(None);
        }
        let half = w.max(h) as f64 / 2.0;
        let step = ((w * h) as f64 / 400_000.0).sqrt().floor().max(1.0) as usize;
        let green = |i: usize| ((img.px[i] >> 8) & 255) as i32;
        let mut found = Vec::new();
        for y in (2..h - 2).step_by(step) {
            for x in (2..w - 2).step_by(step) {
                let i = y * w + x;
                let (gx, gy) = (green(i + 1) - green(i - 1), green(i + w) - green(i - w));
                if gx * gx + gy * gy >= 4 * (STEEP * STEEP) as i32 {
                    found.push((x, y, [gx as f64 / 2.0, gy as f64 / 2.0]));
                }
            }
        }
        if found.len() < LEAST {
            return Self(None);
        }
        let thinned = found.iter().step_by(found.len().div_ceil(ENOUGH));
        let edges: Vec<Edge> = thinned
            .map(|&(x, y, slope)| {
                let [r, g, b] = paper.at(x as f64, y as f64, w, h).map(f64::from);
                Edge { x: x as f64, y: y as f64, slope, green: green(y * w + x) as f64, gain: [r / g.max(1.0), b / g.max(1.0)] }
            })
            .collect();
        let place = |e: &Edge| ((e.x - w as f64 / 2.0) / half, (e.y - h as f64 / 2.0) / half);
        let Some(r) = fit(img, &edges, 0, place) else { return Self(None) };
        let Some(b) = fit(img, &edges, 1, place) else { return Self(None) };
        let (hx, hy) = (w as f64 / 2.0 / half, h as f64 / 2.0 / half);
        let corners = [(-hx, -hy), (hx, -hy), (-hx, hy), (hx, hy), (0.0, 0.0)];
        let far =
            |c: &Field| corners.iter().fold(0.0f64, |m, &(x, y)| m.max(hypot(c[0] + c[1] * x + c[2] * y, c[3] + c[4] * x + c[5] * y)));
        let most = far(&r).max(far(&b));
        Self((NONE..=MOST).contains(&most).then_some([r, b]))
    }

    pub fn is_none(&self) -> bool {
        self.0.is_none()
    }

    /// Red and blue of a row where they belong.
    pub fn row(&self, img: &Image, y: usize, [red, blue]: [&mut [f32]; 2]) {
        let Some(fields) = &self.0 else { return };
        let (w, h) = (img.width as f64, img.height as f64);
        let half = w.max(h) / 2.0;
        let y = y as f64;
        let down = (y - h / 2.0) / half;
        for ((out, c), channel) in [red, blue].into_iter().zip(fields).zip([0, 2]) {
            for (x, o) in out.iter_mut().enumerate() {
                let x = x as f64;
                let along = (x - w / 2.0) / half;
                *o = sample(img, x + c[0] + c[1] * along + c[2] * down, y + c[3] + c[4] * along + c[5] * down, channel) as f32;
            }
        }
    }
}

/// The field of red (0) or blue (1); None when too few edges agree on one.
fn fit(img: &Image, edges: &[Edge], which: usize, place: impl Fn(&Edge) -> (f64, f64)) -> Option<Field> {
    let mut field = [0.0; 6];
    let mut off = vec![0.0; edges.len()];
    for _ in 0..6 {
        for (off, e) in off.iter_mut().zip(edges) {
            let (x, y) = place(e);
            let u = field[0] + field[1] * x + field[2] * y;
            let v = field[3] + field[4] * x + field[5] * y;
            *off = sample(img, e.x + u, e.y + v, 2 * which as u32) / e.gain[which] - e.green;
        }
        let sizes: Vec<f64> = off.iter().map(|v| v.abs()).collect();
        let cut = 4.685 * (1.4826 * median(&sizes)).max(2.0);
        // Normal equations: the lower half of a matrix (rows padded to an even length), and the right side.
        let (mut a, mut b) = ([[0.0; 6]; 6], [0.0; 6]);
        let mut all = 0.0;
        for (&off, e) in off.iter().zip(edges) {
            let r = off / cut;
            let t = 1.0 - r * r;
            let weight = t * t;
            if r.abs() >= 1.0 || weight == 0.0 {
                continue;
            }
            all += weight;
            let (x, y) = place(e);
            let [gx, gy] = e.slope;
            let j = [gx, gx * x, gx * y, gy, gy * x, gy * y];
            for i in 0..6 {
                let w = weight * j[i];
                b[i] -= w * off;
                for k in 0..(i + 2) & !1 {
                    a[i][k] += w * j[k];
                }
            }
        }
        if all < 200.0 {
            return None;
        }
        let step = solve(&a, &b)?;
        for (f, s) in field.iter_mut().zip(step) {
            *f += s;
        }
        if step.iter().fold(0.0f64, |m, s| m.max(s.abs())) < 0.01 {
            break;
        }
    }
    Some(field)
}

/// Solves a symmetric system, given by its lower half, after Cholesky; None when it is ill-conditioned.
fn solve(a: &[[f64; 6]; 6], b: &Field) -> Option<Field> {
    let mut l = [[0.0; 6]; 6];
    for i in 0..6 {
        for j in 0..=i {
            let s = (0..j).fold(a[i][j], |s, k| s - l[i][k] * l[j][k]);
            if i != j {
                l[i][j] = s / l[j][j];
            } else if s <= 1e-9 * a[i][i].max(1.0) {
                return None;
            } else {
                l[i][i] = s.sqrt();
            }
        }
    }
    let mut y = [0.0; 6];
    for i in 0..6 {
        y[i] = (0..i).fold(b[i], |s, k| s - l[i][k] * y[k]) / l[i][i];
    }
    let mut x = [0.0; 6];
    for i in (0..6).rev() {
        x[i] = (i + 1..6).fold(y[i], |s, k| s - l[k][i] * x[k]) / l[i][i];
    }
    Some(x)
}
