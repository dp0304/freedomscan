//! Filling by example (photos, patterned backgrounds): every 7 × 7 patch that touches the hole looks for its best match among the known
//! patches (PatchMatch: random guesses, good ones spread to the neighbours), the matches vote for the hole's pixels, and again, from a
//! coarse version of the picture, where structures are settled, to a fine one. The matches of the finest level then copy pixels of the
//! picture itself, so the filling is as sharp and as grainy as its surroundings; a smooth correction takes out what is left of a
//! brightness step along the edge.
use crate::components::{Bounds, connected_runs};
use crate::image::Image;
use crate::morph::{dilate, erode};
use crate::num::{blue, clamp, green, pack, red, round};
use crate::pullpush::fill_unknown;
use crate::sheet::Sheet;
use crate::sort;

/// Radius and side of a patch.
const R: usize = 3;
const P: usize = 2 * R + 1;
/// Pixels of the hole that the matching works on, per part and altogether; larger holes are matched at a lower resolution.
const WORK: f64 = 14000.0;
const WORK_ALL: f64 = 32000.0;
/// Patches compared for the first filling, all parts of the hole together.
const EFFORT: f64 = 4e6;
/// Largest charge for the position, for a patch: as much as 6 levels of difference everywhere.
const FAR: f64 = (3 * P * P * 36) as f64;

/// What is known about a pixel.
const KNOWN: u8 = 0;
const OPEN: u8 = 1;
/// Known, but no example.
const BARRED: u8 = 2;

/// `within` (≠ 0: yes): where examples may come from, for instance the photo but not the page around it.
pub fn patch_fill(s: &Sheet, hole: &[u8], out: &mut [u32], within: Option<&[u8]>) {
    let (w, h, frame, img) = (s.w, s.h, s.frame, s.img);
    // neighbouring parts are filled together
    let (_, parts) = connected_runs(&dilate(hole, w, 4, 4), w, h, true).measured(w, h);
    let all = hole.iter().filter(|&&v| v != 0).count();
    let least = (all as f64 / WORK_ALL).sqrt();
    let limits = if within.is_some() { frame } else { Bounds { x0: 0, y0: 0, x1: img.width, y1: img.height } };
    for b in &parts[1..] {
        let m = clamp(round(1.2 * b.width().max(b.height()) as f64), 48.0, 420.0) as usize;
        let crop = Bounds {
            x0: (frame.x0 + b.x0).saturating_sub(m).max(limits.x0),
            y0: (frame.y0 + b.y0).saturating_sub(m).max(limits.y0),
            x1: (frame.x0 + b.x1 + m).min(limits.x1),
            y1: (frame.y0 + b.y1 + m).min(limits.y1),
        };
        // the whole hole counts as unknown, this part of it is to be filled
        let mut unknown = Vec::with_capacity(crop.width() * crop.height());
        let mut mine = Vec::with_capacity(crop.width() * crop.height());
        for y in crop.y0..crop.y1 {
            for x in crop.x0..crop.x1 {
                let at =
                    if x >= frame.x0 && x < frame.x1 && y >= frame.y0 && y < frame.y1 { Some((x - frame.x0, y - frame.y0)) } else { None };
                let state = match at {
                    Some((x, y)) if hole[y * w + x] != 0 => OPEN,
                    Some((x, y)) if within.is_some_and(|within| within[y * w + x] == 0) => BARRED,
                    _ => KNOWN,
                };
                let own = state == OPEN && at.is_some_and(|(x, y)| x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1);
                unknown.push(state);
                mine.push(u8::from(own));
            }
        }
        fill_part(img, crop, &unknown, &mine, least, EFFORT / (parts.len() - 1) as f64, out);
    }
}

/// The surroundings of the hole at one size.
struct Level {
    w: usize,
    h: usize,
    rgb: Vec<[f32; 3]>,
    unknown: Vec<u8>,
}

fn fill_part(img: &Image, crop: Bounds, unknown: &[u8], mine: &[u8], least: f64, effort: f64, out: &mut [u32]) {
    let count = mine.iter().filter(|&&v| v != 0).count();
    if count == 0 {
        return;
    }
    let most = ((crop.width().min(crop.height()) / 24) as f64).max(1.0);
    let f = clamp(least.max((count as f64 / WORK).sqrt()).ceil(), 1.0, most) as usize;
    let mut base = shrink(img, crop, unknown, f);
    if base.unknown.contains(&BARRED) {
        // beyond its border the picture is imagined to go on, else holes near the border match nothing
        let known: Vec<u8> = base.unknown.iter().map(|&v| u8::from(v == KNOWN)).collect();
        let mut inside = base.rgb.clone();
        if fill_unknown(&mut inside, &known, base.w, base.h) {
            for ((own, inside), _) in base.rgb.iter_mut().zip(inside).zip(&base.unknown).filter(|(_, v)| **v == BARRED) {
                *own = inside;
            }
        }
    }
    let mut levels = vec![base];
    // coarser until the hole is hardly wider than a patch
    while levels.len() < 7 {
        let l = &levels[levels.len() - 1];
        if l.w.min(l.h) < 6 * P || !is_thick(l, 6) {
            break;
        }
        let next = halve(l);
        levels.push(next);
    }
    let mut field: Option<Field> = None;
    let mut chance = Chance(0x9e37_79b9);
    for (k, l) in levels.iter_mut().enumerate().rev() {
        let Some(mut next) = Field::start(l, field.as_ref(), &mut chance) else {
            // no complete example anywhere: a smooth filling is all there is
            field = None;
            let known: Vec<u8> = l.unknown.iter().map(|&v| u8::from(v != OPEN)).collect();
            fill_unknown(&mut l.rgb, &known, l.w, l.h);
            continue;
        };
        if field.is_some() {
            next.vote(l);
        } else {
            grow_inwards(l, &mut next, effort);
        }
        let (rounds, tries) = if k > 0 { (3, 3) } else { (2, 2) };
        for _ in 0..rounds {
            next.improve(l, &mut chance, tries);
            next.vote(l);
        }
        field = Some(next);
    }
    copy_pixels(img, crop, &levels[0], field.as_ref(), f, unknown, mine, out);
}

/// Is there an unknown pixel with only unknown ones within r?
fn is_thick(l: &Level, r: usize) -> bool {
    erode(&open_of(l), l.w, r, r).contains(&1)
}

/// The pixels to be filled (1).
fn open_of(l: &Level) -> Vec<u8> {
    l.unknown.iter().map(|&v| u8::from(v == OPEN)).collect()
}

/// The crop at 1 / f of its size; a cell with an unknown pixel is unknown.
fn shrink(img: &Image, crop: Bounds, unknown: &[u8], f: usize) -> Level {
    let (w, h) = (crop.width() / f, crop.height() / f);
    let mut rgb = vec![[0f32; 3]; w * h];
    let mut state = vec![KNOWN; w * h];
    for (i, (rgb, state)) in rgb.iter_mut().zip(&mut state).enumerate() {
        let (x, y) = (i % w * f, i / w * f);
        let (mut sum, mut n) = ([0u32; 3], 0);
        for v in y..y + f {
            for u in x..x + f {
                match unknown[v * crop.width() + u] {
                    OPEN => {
                        *state = OPEN;
                        continue;
                    }
                    BARRED if *state == KNOWN => *state = BARRED,
                    _ => {}
                }
                let p = img.px[(crop.y0 + v) * img.width + crop.x0 + u];
                sum = [sum[0] + red(p), sum[1] + green(p), sum[2] + blue(p)];
                n += 1;
            }
        }
        if n > 0 {
            *rgb = sum.map(|s| (s as f64 / n as f64) as f32);
        }
    }
    Level { w, h, rgb, unknown: state }
}

fn halve(l: &Level) -> Level {
    let (w, h) = (l.w / 2, l.h / 2);
    let mut rgb = vec![[0f32; 3]; w * h];
    let mut unknown = vec![KNOWN; w * h];
    for (i, (rgb, state)) in rgb.iter_mut().zip(&mut unknown).enumerate() {
        let q = 2 * (i / w * l.w + i % w);
        let (mut n, mut barred) = (0, false);
        for q in [q, q + 1, q + l.w, q + l.w + 1] {
            if l.unknown[q] == OPEN {
                continue;
            }
            barred |= l.unknown[q] == BARRED;
            for (sum, v) in rgb.iter_mut().zip(l.rgb[q]) {
                *sum += v;
            }
            n += 1;
        }
        *state = if n < 4 {
            OPEN
        } else if barred {
            BARRED
        } else {
            KNOWN
        };
        if n > 0 {
            *rgb = rgb.map(|v| (v as f64 / n as f64) as f32);
        }
    }
    Level { w, h, rgb, unknown }
}

/// The same numbers every time (xorshift).
struct Chance(u32);

impl Chance {
    /// 0 … 1
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as f64 / 4294967296.0
    }
}

/// The matches: for every patch centre near the hole the centre of its best known patch.
struct Field {
    /// Each centre, row by row.
    centre: Vec<u32>,
    /// Place of a pixel in `centre`, or `NONE`.
    index: Vec<u32>,
    matched: Vec<u32>,
    cost: Vec<f32>,
    /// Patches that are known completely (centres), and the same as a mask.
    source: Vec<u32>,
    is_source: Vec<bool>,
}
const NONE: u32 = u32::MAX;

impl Field {
    fn start(l: &Level, coarse: Option<&Self>, chance: &mut Chance) -> Option<Self> {
        let (w, h) = (l.w, l.h);
        let near = dilate(&l.unknown, w, R, R);
        let near_hole = dilate(&open_of(l), w, R, R);
        let mut is_source = vec![false; w * h];
        let mut index = vec![NONE; w * h];
        let (mut source, mut centre) = (Vec::new(), Vec::new());
        for y in R..h.saturating_sub(R) {
            for i in y * w + R..(y * w + w).saturating_sub(R) {
                if near_hole[i] != 0 {
                    index[i] = centre.len() as u32;
                    centre.push(i as u32);
                } else if near[i] == 0 {
                    is_source[i] = true;
                    source.push(i as u32);
                }
            }
        }
        if source.len() < 16 || centre.is_empty() {
            return None;
        }
        let half = w / 2; // width of the coarser level
        let matched = centre
            .iter()
            .map(|&i| {
                let (x, y) = (i as usize % w, i as usize / w);
                let from_coarse = coarse.and_then(|coarse| {
                    let c = coarse.index[(h / 2 - 1).min(y / 2) * half + (half - 1).min(x / 2)];
                    let q = *coarse.matched.get(c as usize)? as usize;
                    let j = (2 * (q / half) + (y & 1)) * w + 2 * (q % half) + (x & 1);
                    is_source.get(j).is_some_and(|&s| s).then_some(j as u32)
                });
                from_coarse.unwrap_or_else(|| source[(chance.next() * source.len() as f64) as usize])
            })
            .collect();
        // (to be measured when it comes from a coarser level)
        let cost = vec![if coarse.is_some() { f32::NAN } else { f32::INFINITY }; centre.len()];
        Some(Self { centre, index, matched, cost, source, is_source })
    }

    /// PatchMatch: every centre tries its neighbours' matches (shifted) and random ones nearby.
    fn improve(&mut self, l: &Level, chance: &mut Chance, times: usize) {
        let (w, h) = (l.w, l.h);
        let n = self.centre.len();
        for k in 0..n {
            self.cost[k] = distance(l, self.centre[k] as usize, self.matched[k] as usize, f64::INFINITY) as f32;
        }
        for t in 0..times {
            let forward = t % 2 == 0;
            for k in 0..n {
                let k = if forward { k } else { n - 1 - k };
                let i = self.centre[k] as usize;
                let mut best = self.matched[k] as usize;
                let mut d = self.cost[k] as f64;
                let mut attempt = |m: usize, best: &mut usize| {
                    if self.is_source.get(m).is_some_and(|&s| s) && m != *best {
                        let e = distance(l, i, m, d);
                        if e < d {
                            (d, *best) = (e, m);
                        }
                    }
                };
                for step in [1, w] {
                    // (what the neighbour found, moved by as much; before the first pixel there is nothing)
                    let j = self.index[if forward { i - step } else { i + step }];
                    if j != NONE {
                        let m = self.matched[j as usize] as usize;
                        attempt(if forward { m + step } else { m.wrapping_sub(step) }, &mut best);
                    }
                }
                let mut r = w.max(h) as f64;
                while r >= 1.0 {
                    let (bx, by) = ((best % w) as f64, (best / w) as f64);
                    let x = round(bx + (2.0 * chance.next() - 1.0) * r);
                    let y = round(by + (2.0 * chance.next() - 1.0) * r);
                    r *= 0.45;
                    let edge = R as f64;
                    if x >= edge && y >= edge && x < w as f64 - edge && y < h as f64 - edge {
                        attempt(y as usize * w + x as usize, &mut best);
                    }
                }
                self.matched[k] = best as u32;
                self.cost[k] = d as f32;
            }
        }
    }

    /// Every unknown pixel becomes the weighted mean of what the patches over it suggest.
    fn vote(&self, l: &mut Level) {
        let w = l.w;
        let mut sum = vec![[0f32; 4]; l.rgb.len()];
        // good matches count more: relative to the typical one
        let mut known: Vec<f32> = self.cost.iter().copied().filter(|c| c.is_finite()).collect();
        sort::floats(&mut known);
        let typical =
            if known.is_empty() { 0.0 } else { (known[(0.6 * (known.len() - 1) as f64) as usize] as f64).max((P * P * 6) as f64) };
        let near = spatial();
        for ((&at, &from), &cost) in self.centre.iter().zip(&self.matched).zip(&self.cost) {
            let g = if typical > 0.0 && cost.is_finite() { libm::exp(-cost as f64 / (2.0 * typical)) + 1e-4 } else { 1.0 };
            for (y, near) in near.iter().enumerate() {
                let (i, j) = (at as usize + y * w - R * w - R, from as usize + y * w - R * w - R);
                let to = sum[i..i + P].iter_mut().zip(&l.unknown[i..i + P]);
                for (((sum, &state), rgb), &near) in to.zip(&l.rgb[j..j + P]).zip(near) {
                    if state == OPEN {
                        let v = g * near as f64;
                        let own = [rgb[0], rgb[1], rgb[2], 1.0];
                        *sum = std::array::from_fn(|c| (sum[c] as f64 + v * own[c] as f64) as f32);
                    }
                }
            }
        }
        for ((rgb, sum), _) in l.rgb.iter_mut().zip(&sum).zip(&l.unknown).filter(|(_, v)| **v == OPEN) {
            if sum[3] != 0.0 {
                *rgb = [0, 1, 2].map(|c| (sum[c] as f64 / sum[3] as f64) as f32);
            }
        }
    }
}

/// A patch knows best what is at its centre: averaging far votes only blurs.
fn spatial() -> [[f32; P]; P] {
    let r = R as f64;
    std::array::from_fn(|y| {
        std::array::from_fn(|x| {
            let (x, y) = (x as f64 - r, y as f64 - r);
            libm::exp(-(x * x + y * y) / 3.5) as f32
        })
    })
}

/// How far apart two pixels are, 0 … 1.25. Examples from far above or below cost a little: skies, horizons, walls and floors change with the
/// height in a photo, much less from side to side.
fn apart(a: usize, b: usize, w: usize) -> f64 {
    ((a / w).abs_diff(b / w) as f64 * 0.05).min(1.0) + 0.25 * ((a % w).abs_diff(b % w) as f64 * 0.02).min(1.0)
}

/// Squared difference of the patches around pixels a and b with the charge for their distance; given up beyond `limit`.
fn distance(l: &Level, a: usize, b: usize, limit: f64) -> f64 {
    let w = l.w;
    let mut sum = FAR * apart(a, b, w);
    let start = R * w + R;
    for y in 0..P {
        let row = |at: usize| l.rgb[at - start + y * w..][..P].as_flattened();
        for (p, q) in row(a).iter().zip(row(b)) {
            let d = *p as f64 - *q as f64;
            sum += d * d;
        }
        if sum >= limit {
            return sum;
        }
    }
    sum
}

/// First filling of the coarsest level, from the edge inwards (after Criminisi et al.): the patch with the most known pixels and the
/// strongest edge running into the hole goes first, so that horizons, borders and outlines are carried across before the areas between
/// them are filled.
fn grow_inwards(l: &mut Level, f: &mut Field, effort: f64) {
    let (w, h) = (l.w, l.h);
    let mut open = open_of(l);
    let mut left = open.iter().filter(|&&v| v != 0).count();
    let mut front = Front { w, h, trust: open.iter().map(|&v| 1.0 - v as f32).collect(), priority: vec![-1.0; w * h] };
    let mut origin = vec![NONE; w * h];
    let mut uses = vec![0u8; w * h]; // repeating one example again and again looks like a pattern
    // examples come from a window around the patch when the picture has more than can be compared
    let compared = clamp((effort * 25.0) / left.max(1) as f64, 2500.0, 40000.0);
    let fits = (w * h) as f64 <= compared;
    let reach_x = if fits { w as f64 } else { round((compared * 1.6).sqrt() / 2.0).max(24.0) };
    let reach_y = if fits { h as f64 } else { round(compared / (4.0 * reach_x)).max(16.0) };
    let (reach_x, reach_y) = (reach_x as usize, reach_y as usize);
    front.rate(l, &open, [R, R, w - R - 1, h - R - 1]);
    while left > 0 {
        let Some(at) = front.first() else {
            // only pixels at the border of the crop are left
            fill_unknown(&mut l.rgb, &open.iter().map(|&v| 1 - v).collect::<Vec<_>>(), w, h);
            break;
        };
        let (ax, ay) = (at % w, at / w);
        let patch = Patch::of(l, &open, at);
        let mut best: Option<(usize, f64)> = None;
        let compare = |m: usize, best: &mut Option<(usize, f64)>| {
            let cost = best.map_or(f64::INFINITY, |b| b.1);
            let d = patch.distance(l, m, FAR * (2.0 * apart(at, m, w) + 0.6 * uses[m] as f64), cost);
            if d < cost {
                *best = Some((m, d));
            }
        };
        for y in ay.saturating_sub(reach_y).max(R)..=(ay + reach_y).min(h - R - 1) {
            for m in y * w + ax.saturating_sub(reach_x).max(R)..=y * w + (ax + reach_x).min(w - R - 1) {
                if f.is_source[m] {
                    compare(m, &mut best);
                }
            }
        }
        if best.is_none() {
            // in the middle of a wide hole nothing is near: a sample of everything
            let step = ((f.source.len() as f64 / compared).floor() as usize).max(1);
            f.source.iter().step_by(step).for_each(|&m| compare(m as usize, &mut best));
        }
        let Some((best, _)) = best else { break };
        for v in 0..5 {
            for n in &mut uses[best + v * w - 2 * w - 2..][..5] {
                *n = n.wrapping_add(1);
            }
        }
        let trust = front.known_around(at) / (P * P) as f64;
        for v in 0..P {
            for u in 0..P {
                let (i, j) = (at + v * w + u - R * w - R, best + v * w + u - R * w - R);
                if open[i] == 0 {
                    continue;
                }
                l.rgb[i] = l.rgb[j];
                open[i] = 0;
                front.trust[i] = trust as f32;
                origin[i] = j as u32;
                left -= 1;
            }
        }
        let m = 2 * R + 1;
        front.rate(l, &open, [ax.saturating_sub(m), ay.saturating_sub(m), ax + m, ay + m]);
    }
    for (&from, &k) in origin.iter().zip(&f.index) {
        if from != NONE && k != NONE && f.is_source[from as usize] {
            f.matched[k as usize] = from;
        }
    }
}

/// The edge of what is still open.
struct Front {
    w: usize,
    h: usize,
    /// How sure each pixel is: 1 for the known ones, 0 for the open ones.
    trust: Vec<f32>,
    /// How soon the patch around it is filled; −1 for all but the open pixels at the edge.
    priority: Vec<f32>,
}

impl Front {
    fn known_around(&self, i: usize) -> f64 {
        let start = i - R * self.w - R;
        (0..P).flat_map(|v| &self.trust[start + v * self.w..][..P]).fold(0.0, |a, &t| a + t as f64)
    }

    /// Priorities within a rectangle (first and last column and row).
    fn rate(&mut self, l: &Level, open: &[u8], [x0, y0, x1, y1]: [usize; 4]) {
        let (w, h) = (self.w, self.h);
        let lum = |i: usize| {
            let [r, g, b] = l.rgb[i].map(f64::from);
            0.3 * r + 0.6 * g + 0.1 * b
        };
        for y in y0.max(R)..=y1.min(h - R - 1) {
            for x in x0.max(R)..=x1.min(w - R - 1) {
                let i = y * w + x;
                self.priority[i] = -1.0;
                if open[i] == 0 || open[i - 1] & open[i + 1] & open[i - w] & open[i + w] != 0 {
                    continue;
                }
                // inward direction of the hole, trust, and the strongest edge among the known pixels
                let nx = open[i + 1] as f64 - open[i - 1] as f64;
                let ny = open[i + w] as f64 - open[i - w] as f64;
                let mut edge = 0f64;
                for v in y + 1 - R..y + R {
                    for j in v * w + x + 1 - R..v * w + x + R {
                        if open[j] | open[j + 1] | open[j - 1] | open[j + w] | open[j - w] != 0 {
                            continue;
                        }
                        let (gx, gy) = (lum(j + 1) - lum(j - 1), lum(j + w) - lum(j - w));
                        edge = edge.max((gx * ny - gy * nx).abs());
                    }
                }
                self.priority[i] = ((self.known_around(i) / (P * P) as f64) * (edge / 255.0 + 0.02)) as f32;
            }
        }
    }

    /// The pixel whose patch is next.
    fn first(&self) -> Option<usize> {
        let rows = &self.priority[R * self.w..(self.h - R) * self.w];
        let top = rows.iter().fold(-1f32, |a, &b| if b > a { b } else { a });
        if top == -1.0 { None } else { rows.iter().position(|&p| p == top).map(|i| i + R * self.w) }
    }
}

/// The known pixels of a patch that is to be filled: where they are, from its first pixel on, and their colours.
struct Patch {
    rows: Vec<Vec<(usize, [f32; 3])>>,
}

impl Patch {
    fn of(l: &Level, open: &[u8], at: usize) -> Self {
        let start = at - R * l.w - R;
        let known = |v: usize| (v * l.w..v * l.w + P).filter(|&o| open[start + o] == 0).map(|o| (o, l.rgb[start + o])).collect();
        Self { rows: (0..P).map(known).collect() }
    }

    /// `charge` with the squared differences to the patch around `m`; given up beyond `limit`.
    fn distance(&self, l: &Level, m: usize, charge: f64, limit: f64) -> f64 {
        let example = &l.rgb[m - R * l.w - R..];
        let mut d = charge;
        for row in &self.rows {
            if d >= limit {
                break;
            }
            for (o, own) in row {
                let [r, g, b] = std::array::from_fn(|c| own[c] as f64 - example[*o][c] as f64);
                d += r * r + g * g + b * b;
            }
        }
        d
    }
}

/// The picture's own pixels, moved to the hole by the matches; steps along the edge evened out.
#[allow(clippy::too_many_arguments, reason = "a crop, what is known in it, and what was found out about it")]
fn copy_pixels(img: &Image, crop: Bounds, l: &Level, field: Option<&Field>, f: usize, unknown: &[u8], mine: &[u8], out: &mut [u32]) {
    let (cw, ch) = (crop.width(), crop.height());
    // only this part of the hole and the pixels around it
    let part = bounds_with(mine, cw, ch, 3);
    let (bw, bh) = (part.width(), part.height());
    let pixel = |x: usize, y: usize| img.px[(crop.y0 + y) * img.width + crop.x0 + x];
    let cut = |plane: &[u8], of: u8| -> Vec<u8> {
        (part.y0..part.y1).flat_map(|y| &plane[y * cw + part.x0..y * cw + part.x1]).map(|&v| u8::from(v == of)).collect()
    };
    let open = cut(unknown, OPEN);
    let near = dilate(&open, bw, 2, 2);
    let mut fill = vec![[0f32; 3]; bw * bh];
    for (i, fill) in fill.iter_mut().enumerate().filter(|(i, _)| near[*i] != 0) {
        *fill = suggested(l, field, f, (i % bw + part.x0, i / bw + part.y0), |x, y| {
            (x >= 0 && y >= 0 && x < cw as i64 && y < ch as i64 && unknown[y as usize * cw + x as usize] == KNOWN)
                .then(|| pixel(x as usize, y as usize))
        });
    }
    // difference to the original just outside the hole, carried smoothly into it
    let mut step = vec![[0f32; 3]; bw * bh];
    let mut at = vec![0u8; bw * bh];
    for i in (0..bw * bh).filter(|&i| near[i] != 0 && open[i] == 0) {
        let p = pixel(i % bw + part.x0, i / bw + part.y0);
        let own = [red(p), green(p), blue(p)];
        step[i] = std::array::from_fn(|c| clamp(own[c] as f64 - fill[i][c] as f64, -20.0, 20.0) as f32);
        at[i] = 1;
    }
    fill_unknown(&mut step, &at, bw, bh);
    let own = cut(mine, 1);
    let rim = dilate(&own, bw, 1, 1);
    for i in (0..bw * bh).filter(|&i| rim[i] != 0 && (open[i] == 0 || own[i] != 0)) {
        let (x, y) = (i % bw + part.x0, i / bw + part.y0);
        let p = pixel(x, y);
        let t = if own[i] != 0 { 1.0 } else { 0.35 };
        let mix = |old: u32, c: usize| {
            let old = old as f64;
            clamp(round(old + (fill[i][c] as f64 + step[i][c] as f64 - old) * t), 0.0, 255.0) as u32
        };
        out[(crop.y0 + y) * img.width + crop.x0 + x] = pack(p, mix(red(p), 0), mix(green(p), 1), mix(blue(p), 2));
    }
}

/// What the matches suggest for a pixel of the crop; `known`: the colour of one, if it is known.
fn suggested(l: &Level, field: Option<&Field>, f: usize, (x, y): (usize, usize), known: impl Fn(i64, i64) -> Option<u32>) -> [f32; 3] {
    let (w, h) = (l.w, l.h);
    let place = |v: usize, n: usize| clamp((v as f64 + 0.5) / f as f64 - 0.5, 0.0, n as f64 - 1.0);
    let (u, v) = (place(x, w), place(y, h));
    let (x0, y0) = (u as usize, v as usize);
    let (fx, fy) = (u - x0 as f64, v - y0 as f64);
    let (mut n, mut sum) = (0.0, [0.0; 3]);
    for k in 0..if field.is_some() { 4 } else { 0 } {
        let Some(field) = field else { break };
        let (right, below) = (k & 1, k >> 1);
        let (cx, cy) = ((x0 + right).min(w - 1), (y0 + below).min(h - 1));
        let t = (if right == 1 { fx } else { 1.0 - u + x0 as f64 }) * (if below == 1 { fy } else { 1.0 - v + y0 as f64 });
        let j = field.index[cy * w + cx];
        if t < 0.02 || j == NONE {
            continue;
        }
        let m = field.matched[j as usize] as usize;
        let from = |at: usize, m: usize, c: usize| at as i64 + f as i64 * (m as i64 - c as i64);
        let Some(p) = known(from(x, m % w, cx), from(y, m / w, cy)) else { continue };
        let q = t * t;
        sum = [sum[0] + q * red(p) as f64, sum[1] + q * green(p) as f64, sum[2] + q * blue(p) as f64];
        n += q;
    }
    if n > 0.0 {
        return sum.map(|s| (s / n) as f32);
    }
    l.rgb[round(v).min(h as f64 - 1.0) as usize * w + round(u).min(w as f64 - 1.0) as usize]
}

/// Bounds of the set pixels, `m` pixels wider.
fn bounds_with(mask: &[u8], w: usize, h: usize, m: usize) -> Bounds {
    let mut b = Bounds::none(w, h);
    for (i, _) in mask.iter().enumerate().filter(|(_, v)| **v != 0) {
        b.add(i / w, i % w, i % w + 1);
    }
    Bounds { x0: b.x0.saturating_sub(m), y0: b.y0.saturating_sub(m), x1: (b.x1 + m).min(w), y1: (b.y1 + m).min(h) }
}
