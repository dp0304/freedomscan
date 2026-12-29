//! What speaks for an outline and what against it: a list of numbers, most of them 0 … 1. `judge` weighs them.
use super::Kind;
use super::parts::proportion;
use super::side::{Side, follow, sides_of};
use super::tones::Tones;
use super::whole_page::Print;
use crate::geometry::{dist, interior_angles, polygon_area};
use crate::image::Quad;
use crate::num::{hypot, length};

#[derive(Clone, Copy, Debug)]
pub struct Evidence {
    /// The share of the sides with an edge under them (sides may bow), and its square.
    pub cover: f64,
    pub cover_sq: f64,
    /// The side with the least edge within a pixel of the straight line.
    pub least_tight: f64,
    /// One, two, three, four sides lie along the border of the picture.
    pub cut: [f64; 4],
    /// The difference of colour across the sides; the share of sides that are lighter inside.
    pub colour: f64,
    pub light: f64,
    /// How far the sides bow, and how they zigzag.
    pub bow: f64,
    pub rough: f64,
    /// The same surface inside and outside.
    pub on: f64,
    /// Edges that go on beyond the corners: a shadow, a table's edge, a line of the page.
    pub over: f64,
    /// The worst side of all: both of its neighbours go on beyond it, on the same surface (`same`), or one of them does on a
    /// surface of the same colour (`shadow`). It cuts the page in two.
    pub same: f64,
    pub shadow: f64,
    pub size: f64,
    /// Corners far from square, an outline far from the middle, one with the wrong shape for a card.
    pub skew: f64,
    pub centre: f64,
    pub shape: f64,
    /// Lights and darks inside.
    pub spread: f64,
    /// Print outside, print inside, print right at a side: a page has a margin.
    pub print_out: f64,
    pub print_in: f64,
    pub crowd: f64,
    pub lines: Lines,
}

/// What the larger picture adds: the outline is the one that was found by its straight edges; how well those support it, at
/// full size: strong ones, and faint ones.
#[derive(Clone, Copy, Debug)]
pub struct Lines {
    pub first: f64,
    pub strong: f64,
    pub fine: f64,
}

/// The outline is looked into at so many places across and down.
const GRID: usize = 18;

/// How clearly the edge under a side goes on beyond its start and beyond its end, and at how many places that was seen.
fn beyond(t: &Tones, s: &Side) -> ([f64; 2], f64) {
    let (ux, uy) = ((s.b.x - s.a.x) / s.len, (s.b.y - s.a.y) / s.len);
    let (near, far) = ((0.03 * s.len).max(4.0), (0.15 * s.len).max(12.0));
    let mut seen = 0.0;
    let on = [(s.a, -1.0), (s.b, 1.0)].map(|(corner, way)| {
        let (mut sum, mut n) = (0.0, 0.0);
        for k in 0..=12 {
            let d = way * (near + (far - near) * k as f64 / 12.0);
            let (x, y) = (corner.x + ux * d, corner.y + uy * d);
            let mut clear = -1f64;
            for o in -2..=2 {
                let at = |o: f64| t.pixel(x + s.ox * o, y + s.oy * o);
                if let (Some(p), Some(q)) = (at(o as f64 - 2.0), at(o as f64 + 2.0)) {
                    clear = clear.max(t.edge(p, q));
                }
            }
            if clear >= 0.0 {
                sum += clear;
                n += 1.0;
            }
        }
        seen += n;
        if n >= 4.0 { sum / n } else { 0.0 }
    });
    (on, seen)
}

/// The value in the middle of a list, 0 of none.
fn middle(v: &mut [f32]) -> f64 {
    v.sort_unstable_by(f32::total_cmp);
    v.get(v.len() / 2).map_or(0.0, |&v| v as f64)
}

/// A side that does not run along the border of the picture.
struct Open {
    cover: f64,
    tight: f64,
    colour: f64,
    light: f64,
    bow: f64,
    rough: f64,
}

/// The numbers for `q` (corners in pixels of `t`), and how much of each side has an edge under it.
pub fn evidence_of(t: &Tones, q: &Quad, expect: Kind, print: &Print, lines: Lines) -> (Evidence, [f64; 4]) {
    let (w, h) = (t.w, t.h);
    let luma = &t.planes[0];
    let sides = sides_of(q);
    let mut open: Vec<Open> = Vec::with_capacity(4);
    let support = sides.each_ref().map(|s| {
        let path = follow(t, s, 110, 0.07, 2);
        let n = path.len() as f64;
        let (mut clear, mut tight, mut cut, mut far, mut turns) = (0.0, 0.0, 0.0, 0f64, 0.0);
        let (mut colours, mut steps) = (Vec::with_capacity(path.len()), Vec::with_capacity(path.len()));
        for (i, p) in path.iter().enumerate() {
            if p.cut {
                cut += 1.0;
            } else {
                clear += p.clear as f64;
                tight += p.straight as f64;
            }
            let off = p.off as f64;
            far = far.max(off.abs());
            if i > 0 && (off - path[i - 1].off as f64).abs() >= 0.5 {
                turns += 1.0;
            }
            let k = (i as f64 + 0.5) / n;
            let (x, y) = (s.a.x + (s.b.x - s.a.x) * k + s.ox * off, s.a.y + (s.b.y - s.a.y) * k + s.oy * off);
            let sides = (t.pixel(x - 4.0 * s.ox, y - 4.0 * s.oy), t.pixel(x + 4.0 * s.ox, y + 4.0 * s.oy));
            if let (Some(a), Some(b)) = sides {
                let (a, b) = (t.at(a), t.at(b));
                colours.push(hypot(a[1] - b[1], a[2] - b[2]) as f32);
                steps.push((a[0] - b[0]) as f32);
            }
        }
        if cut < 0.6 * n {
            let seen = n - cut;
            let share = |v: f64| if seen > 0.15 * n { v / seen } else { 0.0 };
            open.push(Open {
                cover: share(clear),
                tight: share(tight),
                colour: middle(&mut colours),
                light: f64::from(middle(&mut steps) > 3.0),
                bow: far / s.len,
                rough: turns / n,
            });
        }
        clear / n
    });
    let mean = |f: fn(&Open) -> f64| if open.is_empty() { 0.0 } else { open.iter().fold(0.0, |s, o| s + f(o)) / open.len() as f64 };
    let cover = mean(|s| s.cover);
    // beyond the corners
    let ends = sides.each_ref().map(|s| beyond(t, s));
    let seen = ends.iter().fold(0.0, |s, e| s + e.1);
    let over = ends.iter().fold(0.0, |s, (on, n)| s + (on[0] + on[1]) / 2.0 * n) / f64::max(1.0, seen);
    // inside, on a grid in the plane of the picture
    let at = |u: f64, v: f64| {
        let mix = |a: f64, b: f64, c: f64, d: f64| (1.0 - v) * ((1.0 - u) * a + u * b) + v * ((1.0 - u) * d + u * c);
        t.pixel(mix(q[0].x, q[1].x, q[2].x, q[3].x), mix(q[0].y, q[1].y, q[2].y, q[3].y))
    };
    let mut levels: Vec<f32> = Vec::with_capacity(GRID * GRID);
    for r in 0..GRID {
        for c in 0..GRID {
            levels.extend(at((c as f64 + 0.5) / GRID as f64, (r as f64 + 0.5) / GRID as f64).map(|i| luma[i]));
        }
    }
    levels.sort_unstable_by(f32::total_cmp);
    // just inside against just outside, side by side
    let (mut on, mut all, mut same, mut shadow) = (0.0, 0.0, 0f64, 0f64);
    for side in 0..4 {
        let (mut alike, mut n) = (0.0, 0.0);
        let mut tone = [[0f64; 3]; 2];
        for k in 0..10 {
            for d in [0.05, 0.1] {
                let along = (k as f64 + 0.5) / 10.0;
                let place = |e: f64| match side {
                    0 => at(along, -e),
                    1 => at(1.0 + e, along),
                    2 => at(along, 1.0 + e),
                    _ => at(-e, along),
                };
                let (Some(out), Some(inn)) = (place(d), place(-d)) else { continue };
                let (out, inn) = (t.at(out), t.at(inn));
                n += 1.0;
                if length(std::array::from_fn::<f64, 3, _>(|i| out[i] - inn[i])) < 7.0 {
                    alike += 1.0;
                }
                for i in 0..3 {
                    tone[0][i] += inn[i];
                    tone[1][i] += out[i];
                }
            }
        }
        on += alike;
        all += n;
        if n < 6.0 {
            continue;
        }
        let (before, after) = (ends[(side + 3) % 4].0[1], ends[(side + 1) % 4].0[0]);
        let [a, b] = tone.map(|t| f64::max(8.0 * n, t[0]));
        let hue = (5.0 * hypot(tone[0][1] / a - tone[1][1] / b, tone[0][2] / a - tone[1][2] / b)).min(1.0);
        same = same.max(alike / n * f64::min(before, after));
        shadow = shadow.max((1.0 - hue) * f64::max(before, after));
    }
    // print
    let area = polygon_area(q).abs();
    let diagonal = (dist(q[0], q[2]) + dist(q[1], q[3])) / 2.0;
    let margin = 0.022 * diagonal;
    let mut within = 0.0;
    let mut near = [0f64; 4];
    for p in &print.at {
        let (mut close, mut which) = (f64::INFINITY, 0);
        for (k, s) in sides.iter().enumerate() {
            let d = (s.a.x - p.x) * s.ox + (s.a.y - p.y) * s.oy;
            if d < close {
                (close, which) = (d, k);
            }
        }
        if close >= 0.0 {
            within += 1.0;
            if close < margin {
                near[which] += 1.0;
            }
        }
    }
    let count = print.at.len() as f64;
    let dense = f64::max(within, 8.0) / area.max(1.0);
    let crowd = if count < 12.0 {
        0.0
    } else {
        let most = (0..4).fold(f64::NEG_INFINITY, |m, k| m.max((near[k] / (2.0 * dense * margin * sides[k].len)).min(1.0)));
        ((within + 4.0) / 40.0).min(1.0) * most
    };
    let target = expect.proportion();
    let cuts = 4 - open.len();
    let level = |share: f64| levels[(share * levels.len() as f64) as usize] as f64;
    let (fw, fh) = (w as f64, h as f64);
    let evidence = Evidence {
        cover,
        cover_sq: cover * cover,
        least_tight: if open.is_empty() { 0.0 } else { open.iter().fold(f64::INFINITY, |m, s| m.min(s.tight)) },
        cut: std::array::from_fn(|k| f64::from(cuts == k + 1)),
        colour: mean(|s| (s.colour / 20.0).min(1.0)),
        light: mean(|s| s.light),
        bow: 10.0 * mean(|s| s.bow),
        rough: mean(|s| s.rough),
        on: if all > 0.0 { on / all } else { 0.0 },
        over,
        same,
        shadow,
        size: (area / (fw * fh)).sqrt(),
        skew: interior_angles(q).iter().fold(f64::NEG_INFINITY, |m, a| m.max((a - 90.0).abs())) / 45.0,
        centre: 2.0 * hypot((q[0].x + q[1].x + q[2].x + q[3].x) / (4.0 * fw) - 0.5, (q[0].y + q[1].y + q[2].y + q[3].y) / (4.0 * fh) - 0.5),
        shape: target.map_or(0.0, |target| libm::log(proportion(q, w, h) / target).abs().min(1.0)),
        spread: if levels.is_empty() { 0.0 } else { ((level(0.9) - level(0.1)) / 120.0).min(1.0) },
        // a card may lie on a page of text, and has little of its own
        print_out: if target.is_some() || count == 0.0 { 0.0 } else { (count / 60.0).min(1.0) * (1.0 - within / count) },
        print_in: if target.is_some() { 0.0 } else { (within / 60.0).min(1.0) },
        crowd: if target.is_some() { 0.0 } else { crowd },
        lines,
    };
    (evidence, support)
}

impl Evidence {
    /// Sides along the border of the picture.
    pub fn cuts(&self) -> f64 {
        self.cut[0] + 2.0 * self.cut[1] + 3.0 * self.cut[2] + 4.0 * self.cut[3]
    }
    /// How well straight edges support the outline, at full size.
    pub fn straight(&self) -> f64 {
        self.lines.strong.max(0.85 * self.lines.fine)
    }
}
