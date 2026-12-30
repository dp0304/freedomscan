//! Everything in a photo that looks like one given thing.
//!
//! Three witnesses are heard at every place: the rings around it (`ringfield`), a small picture of the thing laid on it (`stencil`), and
//! its outline (`outline`). At first they only know the example, which is also special in some ways: the light on it, what lies beside
//! it. The surest finds then serve as further examples, twice, so that what all have in common decides in the end. What is usual in size
//! is learned too, as something that changes evenly over the photo.
use std::f64::consts::PI;

use super::outline::{Ellipse, Line, Outline, Rays, line_in};
use super::piece::Thing;
use super::ringfield::{DIMS, Field, Judge, Kind, Peak, Rings, SIZES, Stats, peaks, solve};
use super::stencil::{Layer, Stencil, dot, lift, places_of};
use crate::num::{clamp, hypot, length, median, smoothstep};
use crate::sort;
use crate::trig::{cos, sin};

/// A find, in cells.
#[derive(Clone, Copy, Debug)]
pub struct Pose {
    pub at: Ellipse,
    /// Compared with the example.
    pub size: f64,
    /// How well the picture of the thing fits there, and how much its outline is like that of the example, up to 1.
    pub fit: f64,
    pub rim: f64,
    /// All witnesses together: about 1 for a thing like the others, less for anything else.
    pub score: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Found {
    pub sure: Vec<Pose>,
    pub unsure: Vec<Pose>,
    /// How clearly the things stand out from everything else, 0…1.
    pub clear: f64,
}

/// What is known about the things: from the example alone at first, then from the surest finds.
struct Idea {
    judge: Judge,
    kind: Kind,
    stencil: Stencil,
    usual: Usual,
    /// What it costs to differ from the usual size.
    strict: f64,
    /// Which of the `SIZES` are looked at.
    sizes: (usize, usize),
}

/// Sizes looked at at first: 0.7 to 1.4 times the example.
const COMMON: (usize, usize) = (2, 6);
/// Most places where things are looked for by their outline alone.
const GRID: f64 = 12000.0;

/// Most places that are looked at closely: at first the best ones will do, in the end all that may be a find.
const FEW: usize = 600;
const MANY: usize = 2500;

/// `inside` says where (in cells) things are looked for; what lies elsewhere isn't learned from either.
pub fn alike(f: &Field, example: &Thing, inside: &dyn Fn(f64, f64) -> bool) -> Found {
    // what this picture is like: places all over
    let (w, h) = (f.w as f64, f.h as f64);
    let steps = |step: f64, end: f64| std::iter::successors(Some(step / 2.0), move |v| Some(v + step)).take_while(move |&v| v < end);
    let spread = |step: f64, all: bool| -> Vec<[f64; 2]> {
        steps(step, h).flat_map(|y| steps(step, w).map(move |x| [x, y])).filter(|&[x, y]| all || inside(x, y)).collect()
    };
    let step = ((w * h) / 4000.0).sqrt().max(1.0);
    let mut places = spread(step, false);
    if places.len() < 2000 {
        places = spread((step * (places.len() as f64 / 4000.0).sqrt()).max(1.0), false);
    }
    if places.len() < 400 {
        places = spread(step, true);
    }
    let seen = f.describe(1.0, places.iter().copied());
    let rest = Stats::of(&seen);

    let own = OwnLook::of(f, example);
    let mut idea = Idea {
        judge: Judge::new(&own.rings, &rest.mean, &rest.cov, 0.05),
        kind: Kind::new(own.rings, &rest.cov),
        stencil: own.stencil.clone(),
        usual: Usual::ONE,
        strict: 0.8,
        sizes: COMMON,
    };
    let rim = Rim::of(f, example, &places);
    // a spot on a bare table or wall: no outline there that any other place wouldn't have too, or just the edge of something beside it
    if example.clear < 0.6 && (rim.trust < 0.08 || rim.even < 0.22) {
        return Found::default();
    }
    let flat = example.narrow > 0.6; // round, or round and seen from the side
    // things with a clear outline are also found by it alone
    let mut outlined = if flat && rim.trust > 0.2 { by_outline(f, example, &rim) } else { Vec::new() };
    outlined.retain(|p| inside(p.x, p.y));
    let gap = 0.6 * example.narrow.max(0.5);
    let look = |idea: &Idea, least: f64, most: usize| -> (Vec<Pose>, bool) {
        let mut all = peaks(f, &idea.judge, least, gap, idea.sizes);
        all.retain(|p| inside(p.x, p.y));
        all.truncate(most);
        all.extend(outlined.iter().map(|p| Peak { score: f.answer(&idea.judge, p.x, p.y, p.size), ..*p }));
        weighed(f, example, idea, &rim, &all, own.any_way, smoothstep(3.0, 10.0, outlined.len() as f64))
    };
    // the ground close to a thing has an outline only where that thing begins, and so has all that is like it
    let bare = |some: &[Pose]| {
        let part = some.iter().step_by(some.len().div_ceil(80).max(1));
        example.clear < 0.5 && median(&part.map(|p| rim.at(&p.at, FINE).even).collect::<Vec<_>>()) < 0.42
    };

    let (mut finds, mut lined) = look(&idea, 0.3, FEW);
    for most in [FEW, MANY] {
        let good = pick(&finds, lined);
        if good.len() < 3 {
            break;
        }
        if bare(&good) {
            return Found::default();
        }
        idea = learned(f, &own, &good, &places, &rest, flat);
        (finds, lined) = look(&idea, 0.2, most);
    }
    finds.retain(|p| inside(p.at.x, p.at.y)); // (they may have moved a little)
    let cut = Cut::of(&finds);
    // without a clean cut better a few too few, which are shown as unsure, than many that have to be taken away
    let limit = cut.limit + 0.25 * (cut.bulk - cut.limit) * smoothstep(0.02, 0.4, cut.blur);
    let sure: Vec<Pose> = finds.iter().copied().filter(|p| p.score >= limit).collect();
    // an unevenness of a bare surface, and thousands of others like it: for the rings they are hardly different from the rest, and
    // neither do they all have the same picture inside the same outline
    let fits = || median(&sure.iter().map(|p| p.fit).collect::<Vec<_>>()) > 0.7;
    if example.clear < 0.5 && apart(f, &idea.judge, &sure, &seen) < 3.5 && !(rim.trust > 0.4 && fits()) {
        return Found::default();
    }
    if bare(&sure) {
        return Found::default();
    }
    let mut unsure: Vec<Pose> = finds.into_iter().filter(|p| p.score < limit && p.score > limit - 0.25).collect();
    unsure.truncate((sure.len() >> 3).max(40));
    Found { sure, unsure, clear: clamp(1.0 - cut.blur, 0.0, 1.0) }
}

/// How far the finds are from the rest of the picture for the rings, in units of how much the rest differs.
fn apart(f: &Field, g: &Judge, finds: &[Pose], seen: &[Rings]) -> f64 {
    let rest: Vec<f64> = seen.iter().map(|v| g.of(v)).collect();
    let usual = median(&rest);
    let differs = 1.48 * median(&rest.iter().map(|v| (v - usual).abs()).collect::<Vec<_>>());
    let own: Vec<f64> = finds.iter().take(200).map(|p| f.answer(g, p.at.x, p.at.y, p.size)).collect();
    (median(&own) - usual) / (differs + 1e-6)
}

/// The example as the rings see it, and a picture of it.
struct OwnLook {
    rings: [f64; DIMS],
    stencil: Stencil,
    /// It looks the same however it is turned.
    any_way: bool,
}

impl OwnLook {
    fn of(f: &Field, example: &Thing) -> Self {
        let (x, y) = (example.x * f.scale - 0.5, example.y * f.scale - 0.5);
        // also a little beside, larger and smaller, so that not every cell counts
        let mut rings = [0.0; DIMS];
        for s in [0.93, 1.0, 1.07] {
            let near = (-1..=1).flat_map(|v| (-1..=1).map(move |u| [x + u as f64, y + v as f64]));
            for of in f.describe(s, near) {
                for (sum, v) in rings.iter_mut().zip(of) {
                    *sum += v as f64 / 27.0;
                }
            }
        }
        let places = places_of(f.radius / example.narrow, f.radius * example.narrow, f.radius);
        let values = lift(f, &places, x, y, 1.0, example.angle);
        let turned = |k: i32| lift(f, &places, x, y, 1.0, example.angle + (k as f64 * PI) / 6.0);
        let any_way = (1..12).all(|k| dot(&turned(k), &values) > 0.72);
        Self { rings, any_way, stencil: Stencil { places, values } }
    }
}

/// What the surest finds have in common, together with the example.
fn learned(f: &Field, own: &OwnLook, good: &[Pose], places: &[[f64; 2]], rest: &Stats, flat: bool) -> Idea {
    let n = good.len() as f64;
    let of: Vec<Rings> = good.iter().flat_map(|p| f.describe(p.size, [[p.at.x, p.at.y]])).collect();
    let things = Stats::of(&of);
    // the rest: what is not near any of them
    let near = |p: &Pose, [x, y]: [f64; 2]| {
        let (dx, dy, far) = (p.at.x - x, p.at.y - y, 0.35 * f.radius * p.size);
        dx.abs() < far && dy.abs() < far && hypot(dx, dy) < far
    };
    let away: Vec<[f64; 2]> = places.iter().copied().filter(|&at| !good.iter().any(|p| near(p, at))).collect();
    let others = (away.len() > 200).then(|| Stats::of(&f.describe(1.0, away)));
    let other = others.as_ref().unwrap_or(rest);
    // (few examples say little about how much things differ: that is taken from the rest then)
    let share = (0.5 * n) / (n + 12.0);
    let cov: Vec<f64> = other.cov.iter().zip(&things.cov).map(|(c, t)| c * (1.0 - share) + t * share).collect();
    let mean: [f64; DIMS] = std::array::from_fn(|k| (things.mean[k] * n + own.rings[k] * 2.0) / (n + 2.0));
    let inside = 0.9 - 6.0 / (n + 12.0);
    let spread: Vec<f64> = things.cov.iter().zip(&other.cov).map(|(c, o)| inside * c + (1.0 - inside) * o).collect();

    let Stencil { places: frame, values } = &own.stencil;
    let mut sum: Vec<[f32; 3]> = values.iter().map(|v| v.map(|q| 2.0 * q)).collect();
    for p in good {
        for (sum, one) in sum.iter_mut().zip(lift(f, frame, p.at.x, p.at.y, p.size, p.at.angle)) {
            for (s, q) in sum.iter_mut().zip(one) {
                *s += q;
            }
        }
    }
    let square = dot(&sum, &sum);
    let k = 1.0 / (if square == 0.0 { 1.0 } else { square }).sqrt();
    let values = sum.iter().map(|v| v.map(|q| (q as f64 * k) as f32)).collect();

    let (usual, differ) = Usual::of(f, good);
    let (w, h) = (f.w as f64, f.h as f64);
    let corners = [usual.at(0.0, 0.0), usual.at(w, 0.0), usual.at(0.0, h), usual.at(w, h)];
    let more = libm::exp(1.2 * differ.sqrt());
    let least = corners.iter().fold(f64::INFINITY, |a, &b| a.min(b)) / more;
    let most = corners.iter().fold(f64::NEG_INFINITY, |a, &b| a.max(b)) * more;
    Idea {
        judge: Judge::new(&mean, &other.mean, &cov, 0.03),
        kind: Kind::new(things.mean, &spread),
        stencil: Stencil { places: frame.clone(), values },
        usual,
        strict: 0.05 / (differ + 0.06),
        sizes: (if least < 0.8 && flat { 0 } else { COMMON.0 }, if most > 1.25 && flat { SIZES.len() - 1 } else { COMMON.1 }),
    }
}

/// The peaks as finds, each thing once, with what all witnesses say about them, and whether the outline is one of these. `outlined`: how
/// sure it is that the things have one.
fn weighed(f: &Field, example: &Thing, idea: &Idea, rim: &Rim, peaks: &[Peak], any_way: bool, outlined: f64) -> (Vec<Pose>, bool) {
    let layer = Layer::new(f, &idea.stencil);
    let pose = |p: &Peak| {
        let q = layer.lay(p.x, p.y, p.size, any_way.then_some(example.angle));
        let (long, across) = ((f.radius / example.narrow) * q.size, f.radius * example.narrow * q.size);
        Pose { at: Ellipse { x: q.x, y: q.y, long, across, angle: q.angle }, size: q.size, fit: q.fit, rim: 0.0, score: p.score }
    };
    let poses: Vec<Pose> = peaks.iter().map(pose).collect();
    let half = (poses.len() >> 1).max(1).min(poses.len());
    let fit = median(&poses[..half].iter().map(|p| p.fit).collect::<Vec<_>>()).max(0.5);
    let strange: Vec<f64> = poses.iter().map(|p| idea.kind.strangeness(&f.describe(p.size, [[p.at.x, p.at.y]])[0])).collect();
    let common = median(&strange[..half]).max(0.1);
    let looks: Vec<f64> = poses
        .iter()
        .zip(&strange)
        .map(|(p, strange)| {
            0.25 * clamp(p.score, 0.0, 1.1)
                + 0.25 * clamp(p.fit / fit, 0.0, 1.1)
                + 0.5 * clamp(1.0 - 0.35 * libm::log(strange / common), 0.0, 1.1)
        })
        .collect();
    let by_size = |x: f64, y: f64, size: f64| {
        let off = libm::log(size / idea.usual.at(x, y));
        idea.strict * (off * off)
    };
    let of_size = |p: &Pose| by_size(p.at.x, p.at.y, p.size);
    let plain = once_each(f, poses.iter().zip(&looks).map(|(p, look)| Pose { score: look - of_size(p), ..*p }).collect());
    if rim.trust == 0.0 || plain.len() < 3 {
        return (plain, false);
    }

    // Has what looks most like the example also an outline like it? Then others need one too.
    let top = &plain[..plain.len().div_ceil(3).clamp(5, 60).min(plain.len())];
    let share = top.iter().fold(0.0, |q, p| q + smoothstep(0.2, 0.7, rim.at(&p.at, FINE).alike) / top.len() as f64).max(0.65 * outlined);
    let weight = rim.trust * smoothstep(0.3, 0.8, share);
    if weight < 0.05 {
        return (plain, false);
    }
    let mixed = |(p, &look): (&Pose, &f64)| {
        let o = rim.at(&p.at, FINE);
        let good = smoothstep(0.2, 0.7, o.alike);
        // (round things may look oval from the side: the outline knows)
        let size = (o.at.long * o.at.across).sqrt() / f.radius;
        let moved = hypot(o.at.x - p.at.x, o.at.y - p.at.y) / (f.radius * p.size);
        let knows = example.narrow > 0.6 && o.alike > 0.6 && moved < 0.4 && libm::log(size / p.size).abs() < 0.35;
        let (at, size) = if knows { (o.at, size) } else { (p.at, p.size) };
        let score = look + weight * (good * (1.0 - look).max(0.0) + good - 1.0) - by_size(at.x, at.y, size);
        Pose { at, size, fit: p.fit, rim: o.alike, score }
    };
    (once_each(f, poses.iter().zip(&looks).map(mixed).collect()), weight > 0.2)
}

// ---------------------------------------------------------------------------------------------
// Outlines
// ---------------------------------------------------------------------------------------------

/// Number of rays, and of distances on them.
#[derive(Clone, Copy)]
struct Finely {
    turns: usize,
    grow: f64,
    count: usize,
}
const FINE: Finely = Finely { turns: 40, grow: 1.055, count: 20 };
const ROUGH: Finely = Finely { turns: 20, grow: 1.08, count: 14 };

/// What the outline at a place says: how much it is like that of the example, and where it lies.
struct Rim<'a> {
    f: &'a Field,
    /// Pixels of the patches per cell.
    k: f64,
    /// Change of colour that counts in full; 0 as long as nothing is known.
    strong: f64,
    toward: Option<[f64; 3]>,
    /// That of the example.
    own: Option<Outline>,
    /// Most that a missing outline costs: the more, the better it tells the example from other places.
    trust: f64,
    /// How even the outline of the example is (see `Outline`).
    even: f64,
}

struct Seen {
    at: Ellipse,
    alike: f64,
    even: f64,
}

impl<'a> Rim<'a> {
    fn of(f: &'a Field, example: &Thing, places: &[[f64; 2]]) -> Self {
        let mut rim = Self { f, k: f.patches.scale / f.scale, strong: 0.0, toward: None, own: None, trust: 0.0, even: 0.0 };
        let at =
            |x: f64, y: f64| Ellipse { x, y, long: f.radius / example.narrow, across: f.radius * example.narrow, angle: example.angle };
        let here = at(example.x * f.scale - 0.5, example.y * f.scale - 0.5);
        let Some(own) = rim.look(&here, FINE) else { return rim };
        // if the colour changes the same way all around, only such lines count: the wall of a pipe has two sides
        let size = length(own.change);
        if size > 0.4 * own.strong {
            rim.toward = Some(own.change.map(|v| v / size));
        }
        rim.strong = 0.7 * own.strong;
        let own = rim.look(&here, FINE).unwrap_or(own);
        rim.own = Some(own);
        rim.even = own.even;
        // (some of the places lie on further things: the lower part says what the rest is like)
        let some = places.iter().step_by((2 * places.len()).div_ceil(400));
        let mut any: Vec<f64> = some.map(|&[x, y]| rim.at(&at(x, y), FINE).alike).collect();
        sort::numbers(&mut any);
        any.truncate((0.7 * any.len() as f64).ceil() as usize);
        let n = any.len() as f64;
        let mean = any.iter().fold(0.0, |s, v| s + v) / n;
        let sd = (any.iter().fold(0.0, |s, v| s + (v - mean) * (v - mean)) / n).sqrt();
        rim.trust = 0.5 * smoothstep(1.5, 5.0, (rim.at(&here, FINE).alike - mean) / (sd + 0.05));
        rim
    }

    /// The outline at a place; in pixels of the patches.
    fn look(&self, p: &Ellipse, Finely { turns, grow, count }: Finely) -> Option<Outline> {
        let k = self.k;
        let at = Ellipse { x: (p.x + 0.5) * k - 0.5, y: (p.y + 0.5) * k - 0.5, long: p.long * k, across: p.across * k, angle: p.angle };
        if !self.f.patches.holds(at.x, at.y) {
            return None;
        }
        let rays = Rays::from(&self.f.patches, &at, turns, 0.58, grow, count);
        let first = self.strong == 0.0;
        let cost = |d: f64| {
            let off = d / (count as f64 / 2.0) - 1.0;
            0.1 * (off * off)
        };
        let line = Line {
            strong: if first { rays.strong() } else { self.strong },
            reach: 4,
            cost: &cost,
            toward: self.toward,
            only: None,
            least: if first { 0.0 } else { 0.25 },
        };
        line_in(&rays, &line)
    }

    /// Closed, as even as that of the example, and with the same change of colour from inside to outside.
    fn at(&self, p: &Ellipse, how: Finely) -> Seen {
        let nothing = Seen { at: *p, alike: 0.0, even: 0.0 };
        let Some(own) = &self.own else { return nothing };
        let Some(o) = self.look(p, how) else { return nothing };
        let (a, b, k) = (&own.change, &o.change, self.k);
        let all = a[0] * a[0] + a[1] * a[1] + a[2] * a[2] + 1.0;
        let same = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / all;
        let alike = o.closed * libm::exp(-(o.off - own.off).max(0.0) / 0.08) * clamp(1.5 * same, 0.0, 1.0);
        let back = Ellipse {
            x: (o.at.x + 0.5) / k - 0.5,
            y: (o.at.y + 0.5) / k - 0.5,
            long: o.at.long / k,
            across: o.at.across / k,
            angle: o.at.angle,
        };
        Seen { at: back, alike, even: o.even }
    }
}

/// Round things found by their outline alone, in photos of a few large ones: there the rings have little to learn from, and the outline
/// tells most. (In photos of many small ones it is the other way round, and there would be too many places to try.) Their score is how
/// much their outline is like that of the example.
fn by_outline(f: &Field, example: &Thing, rim: &Rim) -> Vec<Peak> {
    let step = 0.45 * f.radius;
    let sizes = [0.5, 0.71, 1.0, 1.41, 2.0];
    let (w, h) = (f.w as f64, f.h as f64);
    if (w * h * sizes.len() as f64) / (step * step) > GRID {
        return Vec::new();
    }
    let mut all: Vec<Peak> = Vec::new();
    for s in sizes {
        let mut y = step / 2.0;
        while y < h {
            let mut x = step / 2.0;
            while x < w {
                let long = (s * f.radius) / example.narrow;
                let at = Ellipse { x, y, long, across: s * f.radius * example.narrow, angle: example.angle };
                let o = rim.at(&at, ROUGH);
                if o.alike >= 0.4 {
                    let o = rim.at(&o.at, FINE); // (once more, from its middle)
                    if o.alike > 0.6 {
                        all.push(Peak { x: o.at.x, y: o.at.y, size: (o.at.long * o.at.across).sqrt() / f.radius, score: o.alike });
                    }
                }
                x += step * s;
            }
            y += step * s;
        }
    }
    sort::down_by(&mut all, |p| p.score);
    let mut out: Vec<Peak> = Vec::new();
    for p in all {
        let same = |o: &Peak| hypot(o.x - p.x, o.y - p.y) < 0.5 * f.radius * o.size.min(p.size) && libm::log(o.size / p.size).abs() < 0.3;
        if !out.iter().any(same) {
            out.push(p);
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Choosing
// ---------------------------------------------------------------------------------------------

/// The surest finds first, each with ground of its own: what shares much of it with a surer one is the same thing seen again, and what
/// shares a little is less sure.
fn once_each(f: &Field, mut poses: Vec<Pose>) -> Vec<Pose> {
    sort::down_by(&mut poses, |p| p.score);
    // which find has a cell (0: none), and for each how many cells it covers and how many of them the one at hand does too
    let mut owner = vec![0u32; f.w * f.h];
    let mut size = vec![0usize];
    let mut shared = vec![0usize];
    let (mut under, mut touched) = (Vec::new(), Vec::new());
    let mut out: Vec<Pose> = Vec::new();
    for mut p in poses {
        let e = p.at;
        let (c, s) = (cos(e.angle), sin(e.angle));
        let (a, b) = (0.95 * e.long, 0.95 * e.across);
        let ry = ((a * s) * (a * s) + (b * c) * (b * c)).sqrt();
        let rx = ((a * c) * (a * c) + (b * s) * (b * s)).sqrt();
        under.clear();
        let mut used = 0;
        let last = |v: f64, n: usize| v.floor().min(n as f64 - 1.0) as i32;
        for y in (e.y - ry).ceil().max(0.0) as i32..=last(e.y + ry, f.h) {
            for x in (e.x - rx).ceil().max(0.0) as i32..=last(e.x + rx, f.w) {
                let (u, v) = (x as f64 - e.x, y as f64 - e.y);
                let (along, across) = ((u * c + v * s) / a, (v * c - u * s) / b);
                if along * along + across * across > 1.0 {
                    continue;
                }
                let at = y as usize * f.w + x as usize;
                let o = owner[at] as usize;
                if o > 0 {
                    used += 1;
                    if shared[o] == 0 {
                        touched.push(o);
                    }
                    shared[o] += 1;
                } else {
                    under.push(at);
                }
            }
        }
        let all = under.len() + used;
        let same = touched.iter().any(|&o| shared[o] as f64 > 0.35 * all.min(size[o]) as f64);
        for o in touched.drain(..) {
            shared[o] = 0;
        }
        if all == 0 || used as f64 > 0.45 * all as f64 || same {
            continue;
        }
        for &at in &under {
            owner[at] = size.len() as u32;
        }
        size.push(all);
        shared.push(0);
        p.score *= 1.0 - 1.5 * (used as f64 / all as f64 - 0.05).max(0.0);
        out.push(p);
    }
    sort::down_by(&mut out, |p| p.score);
    out
}

/// The size that is usual at each place: seen at an angle things get smaller evenly in one direction, so it is a plane of logarithms.
struct Usual {
    plane: [f64; 3],
    w: f64,
    h: f64,
}

impl Usual {
    /// That of the example, everywhere.
    const ONE: Self = Self { plane: [0.0; 3], w: 1.0, h: 1.0 };

    fn at(&self, x: f64, y: f64) -> f64 {
        let [a, b, c] = self.plane;
        libm::exp(clamp(a + b * (x / self.w - 0.5) + c * (y / self.h - 0.5), -0.9, 0.9))
    }

    /// Fitted so that a few wrong finds don't count; and how much things differ from it (variance of the logarithm).
    fn of(f: &Field, finds: &[Pose]) -> (Self, f64) {
        let (w, h) = (f.w as f64, f.h as f64);
        let n = finds.len();
        let all: Vec<[f64; 3]> = finds.iter().map(|p| [libm::log(p.size), p.at.x / w - 0.5, p.at.y / h - 0.5]).collect();
        let mut plane = [median(&all.iter().map(|v| v[0]).collect::<Vec<_>>()), 0.0, 0.0];
        let off = |plane: &[f64; 3], [v, x, y]: &[f64; 3]| v - plane[0] - plane[1] * x - plane[2] * y;
        for _ in 0..if n >= 8 { 8 } else { 0 } {
            let rest: Vec<f64> = all.iter().map(|v| off(&plane, v).abs()).collect();
            let s = (2.5 * median(&rest)).max(0.04);
            // (a small pull to "all alike", so that few finds don't bend it)
            let mut a = [1e-6, 0.0, 0.0, 0.0, 0.3, 0.0, 0.0, 0.0, 0.3];
            let mut b = [0.0; 3];
            for (&[v, x, y], rest) in all.iter().zip(&rest) {
                let far = rest / s;
                let weight = 1.0 / (1.0 + far * far);
                let row = [1.0, x, y];
                for r in 0..3 {
                    b[r] += weight * row[r] * v;
                    for c in 0..3 {
                        a[3 * r + c] += weight * row[r] * row[c];
                    }
                }
            }
            plane = solve(&mut a, b);
        }
        let spread = all.iter().fold(0.0, |s, v| {
            let d = off(&plane, v);
            s + d * d / n as f64
        });
        (Self { plane, w, h }, spread)
    }
}

/// Finds to learn from: the better part of those above the limit, with an outline if that counts. When there is no clean cut, only the
/// very best: a few wrong ones among them would bring in more of their kind in the next round.
fn pick(finds: &[Pose], lined: bool) -> Vec<Pose> {
    let cut = Cut::of(finds);
    let mut above: Vec<Pose> = finds.iter().copied().filter(|p| p.score >= cut.limit.max(0.5) && (!lined || p.rim > 0.5)).collect();
    let part = 0.7 - 0.35 * smoothstep(0.02, 0.3, cut.blur);
    let share = (above.len() as f64 * part).ceil() as usize;
    above.truncate(share.min(if cut.blur > 0.15 { 30 } else { 400 }).max(above.len().min(12)));
    above
}

/// Where to stop: at the emptiest place below the bulk of the finds, not far from where it usually is. `blur` says how empty that place
/// is compared with the bulk: 0 is a clean cut, near 1 none at all.
struct Cut {
    limit: f64,
    bulk: f64,
    blur: f64,
}

impl Cut {
    fn of(finds: &[Pose]) -> Self {
        let near = |t: f64| {
            finds.iter().filter(|p| p.score > 0.25).fold(0.0, |s, p| {
                let d = (p.score - t) / 0.045;
                s + libm::exp(-(d * d))
            })
        };
        let (mut bulk, mut most, mut t) = (0.5, 0.0, 0.5);
        while t < 1.1 {
            let v = near(t) * t * t;
            if v > most {
                (most, bulk) = (v, t);
            }
            t += 0.02;
        }
        let (mut limit, mut least, mut t) = (0.5, f64::INFINITY, 0.34);
        while t <= bulk - 0.06 {
            let off = (t - 0.58) / 0.18;
            let cost = (near(t) + 0.3) * (1.0 + off * off);
            if cost < least {
                (least, limit) = (cost, t);
            }
            t += 0.01;
        }
        Self { limit, bulk, blur: near(limit) / near(bulk).max(1.0) }
    }
}
