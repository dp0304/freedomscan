//! Counting equal things in one photo: bars, pipes, logs, coins, pills, screws, boxes, bottles, animals. One of them is shown, and the
//! others are found.
//!
//!  1. The outline of the shown thing gives its size and shape (`thing`), unless a box was drawn.
//!  2. The photo is brought to a scale at which that thing has a radius of a few cells, and every place is described by the rings around
//!     it (`ringfield`).
//!  3. What looks alike is found, and serves as further examples (`alike`). The gap between sure finds and everything else decides where
//!     to stop; what is just below it is given back as `unsure`.
use std::f64::consts::PI;

pub use self::thing::Example;
use crate::channel::box_blur;
use crate::image::{Image, Point};
use crate::num::{blue, clamp, green, hypot, red, round};
use crate::resample::fast_downscale;
use crate::sort;
use alike::{Found, Pose, alike};
use outline::Patches;
use piece::Thing;
use ringfield::Field;
use thing::{outline_at, thing_at};

pub mod alike;
pub mod outline;
pub mod piece;
pub mod ringfield;
pub mod stencil;
pub mod thing;

/// Where things are counted by their middles.
#[derive(Clone, Debug, Default)]
pub enum Region {
    #[default]
    Everywhere,
    /// x, y, width, height
    Box([f64; 4]),
    /// The corners of any other shape.
    Shape(Vec<Point>),
}

impl Region {
    fn holds(&self, x: f64, y: f64) -> bool {
        match self {
            Self::Everywhere => true,
            Self::Box([left, top, w, h]) => x >= *left && y >= *top && x < left + w && y < top + h,
            Self::Shape(corners) => {
                let before = corners.iter().cycle().skip(corners.len().max(1) - 1);
                corners
                    .iter()
                    .zip(before)
                    .fold(false, |odd, (a, b)| odd ^ ((a.y > y) != (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x))
            }
        }
    }
}

/// Centre and mean radius in pixels; half the length and width and the direction of what is not round; how sure, 0…1.
#[derive(Clone, Copy, Debug)]
pub struct Counted {
    pub x: f64,
    pub y: f64,
    pub radius: f64,
    pub long: f64,
    pub across: f64,
    pub angle: f64,
    pub score: f64,
}

#[derive(Clone, Debug)]
pub struct Count {
    pub objects: Vec<Counted>,
    /// Places that may be one too, surest first.
    pub unsure: Vec<Counted>,
    /// How clearly the things stand out from everything else in the photo, 0…1.
    pub clear: f64,
    /// The example as it was understood: its middle and radius.
    pub example: [f64; 3],
}

/// None if there is nothing at the shown place, or nothing was found to start from.
pub fn count_objects(img: &Image, example: Option<Example>, region: &Region) -> Option<Count> {
    // without an example the repeated round things that explain most are taken
    let things = match example {
        Some(e) => thing_at(img, e).into_iter().collect(),
        None => guesses(img),
    };
    let mut best: Option<(Thing, Field, Found)> = None;
    for t in things {
        let f = Field::of(img, t.radius);
        let found = alike(&f, &t, &|x, y| region.holds((x + 0.5) / f.scale, (y + 0.5) / f.scale));
        if best.as_ref().is_none_or(|(_, field, other)| worth(&found, &f) > worth(other, field)) {
            best = Some((t, f, found));
        }
    }
    let (example, f, found) = best.filter(|(_, _, found)| !found.sure.is_empty())?;
    let back = |p: &Pose| Counted {
        x: (p.at.x + 0.5) / f.scale,
        y: (p.at.y + 0.5) / f.scale,
        radius: (p.size * f.radius) / f.scale,
        long: p.at.long / f.scale,
        across: p.at.across / f.scale,
        angle: p.at.angle,
        score: clamp(p.score, 0.0, 1.0),
    };
    Some(Count {
        objects: found.sure.iter().map(back).collect(),
        unsure: found.unsure.iter().map(back).collect(),
        clear: found.clear,
        example: [example.x, example.y, example.radius],
    })
}

/// How much of the picture a result explains.
fn worth(r: &Found, f: &Field) -> f64 {
    let sum = r.sure.iter().fold(0.0, |s, p| {
        let v = p.score * p.size;
        s + v * v
    });
    let size = f.radius / f.scale;
    sum * (size * size) * if r.sure.len() > 3 { 1.0 } else { 0.2 }
}

/// A place many points of outlines agree on: they would lie on a circle around it.
#[derive(Clone, Copy)]
struct Middle {
    x: usize,
    y: usize,
    /// Share of the full circle.
    v: f64,
}

/// Things to start from when none was shown. Along the slope of brightness at a round outline lies its middle: places that many outline
/// points agree on, for the sizes with most of them.
fn guesses(img: &Image) -> Vec<Thing> {
    let small = fast_downscale(img, 640);
    let (w, h) = (small.width, small.height);
    let k = w as f64 / img.width as f64;
    let light: Vec<f32> = small.px.iter().map(|&p| (0.3 * red(p) as f64 + 0.59 * green(p) as f64 + 0.11 * blue(p) as f64) as f32).collect();
    let light = box_blur(&light, w, h, 1);
    // points on outlines: where, the direction of the slope and how steep it is
    let mut slopes: Vec<([f64; 2], [f64; 2], f64)> = Vec::new();
    for y in 1..h.max(1) - 1 {
        for x in 1..w.max(1) - 1 {
            let i = y * w + x;
            let (a, b) = (light[i + 1] as f64 - light[i - 1] as f64, light[i + w] as f64 - light[i - w] as f64);
            if a.abs() + b.abs() < 9.9 {
                continue;
            }
            let m = hypot(a, b);
            if m >= 10.0 {
                slopes.push(([x as f64, y as f64], [a / m, b / m], m));
            }
        }
    }
    if slopes.len() < 100 {
        return Vec::new();
    }
    let mut steep: Vec<f64> = slopes.iter().map(|s| s.2).collect();
    let limit = (0.35 * steep.len() as f64) as usize;
    let limit = *steep.select_nth_unstable_by(limit, f64::total_cmp).1;
    slopes.retain(|s| s.2 >= limit);
    let mut found: Vec<(f64, Thing)> = Vec::new();
    let mut votes = vec![0f32; w * h];
    let mut r = 5.5;
    while r < 0.16 * w.min(h) as f64 {
        for side in [1.0, -1.0] {
            votes.fill(0.0);
            for ([x, y], [a, b], _) in &slopes {
                let (x, y) = (round(x + side * r * a), round(y + side * r * b));
                if x >= 0.0 && y >= 0.0 && x < w as f64 && y < h as f64 {
                    votes[y as usize * w + x as usize] += 1.0;
                }
            }
            let peaks = middles(&votes, w, h, r);
            if peaks.len() < 3 {
                continue;
            }
            // (small circles come about by chance)
            let value = peaks.iter().fold(0.0, |s, p| s + (p.v - 0.3) * (p.v - 0.3)) * r;
            let far = |p: &Middle| hypot(p.x as f64 - w as f64 / 2.0, p.y as f64 - h as f64 / 2.0);
            let good = &peaks[..peaks.len().div_ceil(4)];
            let best = good[1..].iter().fold(good[0], |best, p| if far(p) < far(&best) { *p } else { best });
            found.push((value, Thing { x: best.x as f64, y: best.y as f64, radius: r, narrow: 1.0, angle: 0.0, clear: best.v }));
        }
        r *= 1.24;
    }
    sort::down_by(&mut found, |f| f.0);
    let patches = Patches::of(&small, 640, false);
    let mut out: Vec<Thing> = Vec::new();
    for (_, t) in found {
        if out.len() > 1 || out.iter().any(|o| libm::log(o.radius / t.radius).abs() < 0.25) {
            continue;
        }
        let line = outline_at(&patches, t.x, t.y).map(|l| l.thing);
        out.push(line.filter(|l| l.radius > 0.75 * t.radius && l.radius < 1.35 * t.radius).unwrap_or(t));
    }
    out.into_iter().map(|t| Thing { x: (t.x + 0.5) / k, y: (t.y + 0.5) / k, radius: t.radius / k, ..t }).collect()
}

/// The middles of circles of radius r, from votes for each place; the best first.
fn middles(votes: &[f32], w: usize, h: usize, r: f64) -> Vec<Middle> {
    // the share of a full circle that points here
    let reach = round(0.18 * r).max(1.0) as usize;
    let map = box_blur(votes, w, h, reach);
    let side = (2 * reach + 1) as f64;
    let full = (2.0 * PI * r * 1.6) / (side * side);
    let q = round(0.8 * r).max(2.0) as usize;
    let mut peaks = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let v = map[y * w + x];
            if (v as f64) < 0.4 * full {
                continue;
            }
            // (of equal ones the first)
            let columns = x.saturating_sub(q)..(x + q + 1).min(w);
            let beaten = (y.saturating_sub(q)..(y + q + 1).min(h)).any(|b| {
                let first = b * w + columns.start;
                map[b * w..][columns.clone()].iter().enumerate().any(|(a, &o)| o > v || (o == v && first + a < y * w + x))
            });
            if !beaten {
                peaks.push(Middle { x, y, v: (v as f64 / full).min(1.0) });
            }
        }
    }
    sort::down_by(&mut peaks, |p| p.v);
    peaks
}

#[cfg(test)]
mod tests {
    use super::{Example, Region, count_objects};
    use crate::image::{Image, Point};

    /// Bright discs on a dark table, in rows.
    fn discs() -> (Image, Vec<Point>) {
        let (w, h) = (600, 420);
        let middles: Vec<Point> = (0..15).map(|k| Point { x: 80.0 + 110.0 * (k % 5) as f64, y: 80.0 + 130.0 * (k / 5) as f64 }).collect();
        let px = (0..w * h).map(|i| {
            let (x, y) = ((i % w) as f64 + 0.5, (i / w) as f64 + 0.5);
            let on = middles.iter().any(|m| (m.x - x).hypot(m.y - y) < 26.0);
            let v = if on { 190 } else { 60 } + (i * 7919 % 13) as u32;
            0xff00_0000 | v | v << 8 | (v - 9) << 16
        });
        (Image::new(w, h, px.collect()), middles)
    }

    #[test]
    fn finds_all_that_are_like_the_shown_one() {
        let (img, middles) = discs();
        for example in [Some(Example::At(middles[7])), Some(Example::In([52.0, 52.0, 56.0, 56.0])), None] {
            let count = count_objects(&img, example, &Region::Everywhere).expect("there are some");
            assert_eq!(count.objects.len(), middles.len(), "{example:?}");
            for m in &middles {
                assert!(count.objects.iter().any(|o| (o.x - m.x).hypot(o.y - m.y) < 4.0 && (o.radius - 26.0).abs() < 4.0));
            }
        }
    }

    #[test]
    fn counts_only_where_it_should() {
        let (img, middles) = discs();
        let left = Region::Box([0.0, 0.0, 250.0, 420.0]);
        assert_eq!(count_objects(&img, Some(Example::At(middles[0])), &left).map(|c| c.objects.len()), Some(6));
        let corner = Region::Shape(vec![Point { x: 0.0, y: 0.0 }, Point { x: 600.0, y: 0.0 }, Point { x: 0.0, y: 420.0 }]);
        assert!(corner.holds(100.0, 100.0) && !corner.holds(500.0, 300.0));
        assert!(count_objects(&img, Some(Example::At(Point { x: 135.0, y: 145.0 })), &Region::Everywhere).is_none());
    }
}
