//! The table that shows at the edges of a page cut out of a photo (去除桌面邊). An outline has four straight sides, but paper curls, bows and
//! gets torn: beside it wedges of table stay, and they are the first thing one sees on a white scan. `page_edges` finds them, `cover_edges`
//! carries the paper on over them.
//!
//! Something dark at the edge of a page may as well be printed there: the band of colour across a letterhead, a picture that runs off the
//! page. So the photo is asked. It is table only if it looks like what lies outside the outline, all along, and if it ends at paper.
use std::array::from_fn;

use crate::geometry::{Map, UNIT, apply, homography};
use crate::image::{Image, Point, Quad};
use crate::num::{blue, byte, clamp, green, luma, luma_of, pack, red, round};
use crate::resample::{fast_downscale, fit};
use crate::sort;

/// How deep the table reaches into the page, side by side: top, right, bottom, left. Each side has its depths at points evenly spread along
/// it (from the left, or from the top), in thousandths of the page's size across the side; None where no table shows.
pub type PageEdges = [Option<Vec<f64>>; 4];

/// Longer side of the copy that is looked at, px.
const VIEW: usize = 800;
/// The deepest wedge, as a share of the shorter side of the page.
const REACH: f64 = 0.1;
/// Points along a side in the result.
pub const POINTS: usize = 160;
/// Along a side it is looked every so many pixels of the copy.
const STEP: usize = 2;
/// What one pixel up or down from one point to the next costs, and how many it may be.
const TURN: f64 = 0.4;
const STEEP: isize = 3;
/// What it costs to say that there is table at all, per point.
const ANY: f64 = 0.6;
/// What an edge is worth there, per point: paper ends at once, a shadow on it does not.
const SHARP: f64 = 2.5;

type Colour = [f64; 3];

fn luma3(c: Colour) -> f64 {
    luma(c[0], c[1], c[2])
}
fn apart(a: Colour, b: Colour) -> f64 {
    ((a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()) / 3.0
}

/// One side of the page as rows of pixels going in from the edge.
struct Strip {
    /// Points along the side, and pixels across.
    n: usize,
    deep: usize,
    /// Size of the page across the side, px of the copy.
    across: usize,
    /// The colour of the point i at depth j: i · deep + j.
    rgb: Vec<[f32; 3]>,
}

impl Strip {
    fn new(img: &Image, side: usize, deep: usize) -> Self {
        let (w, h) = (img.width, img.height);
        let lying = side % 2 == 0;
        let long = if lying { w } else { h };
        let (n, across) = side_of(w, h, side);
        let mut rgb = vec![[0f32; 3]; n * deep];
        for i in 0..n {
            for j in 0..deep {
                let inwards = j.min(across - 1);
                let v = if side == 0 || side == 3 { inwards } else { across - 1 - inwards };
                let o = &mut rgb[i * deep + j];
                for k in 0..STEP {
                    let u = (i * STEP + k).min(long - 1);
                    let p = img.px[if lying { v * w + u } else { u * w + v }];
                    for (o, v) in o.iter_mut().zip([red(p), green(p), blue(p)]) {
                        *o += v as f32 / STEP as f32;
                    }
                }
            }
        }
        Self { n, deep, across, rgb }
    }

    /// The same, but only so deep.
    fn upper(&self, deep: usize) -> Self {
        let rgb = self.rgb.chunks_exact(self.deep).flat_map(|point| &point[..deep]).copied().collect();
        Self { deep, rgb, ..*self }
    }

    /// The paper beside each point: the lighter part of what lies in `rows` pixels from a depth on, evened out over `window` points along
    /// the side.
    fn paper_beside(&self, from: impl Fn(usize) -> usize, rows: usize, window: usize) -> Vec<Colour> {
        let own: Vec<(f64, Colour)> = (0..self.n)
            .map(|i| {
                let a = from(i).min(self.deep - 3);
                let point = &self.rgb[i * self.deep..][..self.deep];
                let mut some: Vec<(f64, Colour)> = point[a..(a + rows).min(self.deep)]
                    .iter()
                    .map(|c| {
                        let c = c.map(f64::from);
                        (luma3(c), c)
                    })
                    .collect();
                sort::by(&mut some, |c| c.0);
                // (ink lies below, and what glares above)
                let lo = (0.55 * some.len() as f64) as usize;
                let hi = ((0.92 * some.len() as f64) as usize).max(lo + 1);
                let mut c = [0.0; 3];
                for (_, own) in &some[lo..hi] {
                    for q in 0..3 {
                        c[q] += own[q] / (hi - lo) as f64;
                    }
                }
                (luma3(c), c)
            })
            .collect();
        (0..self.n)
            .map(|i| {
                let mut near = own[i.saturating_sub(window)..(i + window + 1).min(self.n)].to_vec();
                sort::by(&mut near, |c| c.0);
                near[near.len() / 2].1
            })
            .collect()
    }
}

/// Whether a pixel belongs to the table: 1 yes, 0 rather not, −3 paper. The table is what lies outside the outline, and anything still
/// further from the paper than that (the page throws a shadow). Paper in the shade lies in between, so a pixel has to be much nearer to the
/// table than to the paper. And paper weighs most: behind a margin, however narrow, dark things are printed.
fn tableness(c: [f32; 3], paper: Colour, table: Colour, between: f64) -> f64 {
    let (mut to_paper, mut to_table) = (0.0, 0.0);
    for q in 0..3 {
        to_paper += (c[q] as f64 - paper[q]).abs() / 3.0;
        to_table += (c[q] as f64 - table[q]).abs() / 3.0;
    }
    clamp(2.0 * ((to_paper - to_table) / between - 0.5), -3.0, 1.0)
}

/// How sharply the table ends at depth d of one point: 4 at once … 0 not at all.
fn step_at(point: &[f32], d: usize) -> f64 {
    let c = |j: usize| point.get(j).map_or(-3.0, |&v| v as f64);
    (if d > 1 { (c(d - 1) + c(d - 2)) / 2.0 } else { c(0) }) - (c(d + 1) + c(d + 2)) / 2.0
}

/// The depth at each point down to which the side is table: the best line that turns slowly and runs along an edge.
fn depths(cost: &[f32], n: usize, deep: usize) -> Vec<usize> {
    let width = deep + 1;
    let mut best = vec![0f64; n * width];
    let mut came = vec![0i8; n * width];
    for (i, point) in cost.chunks_exact(deep).enumerate() {
        let (done, own) = best.split_at_mut(i * width);
        let mut sum = 0.0;
        for d in 0..=deep {
            if d > 0 {
                sum += point[d - 1] as f64;
            }
            let mut before = 0.0;
            if i > 0 {
                let last = &done[(i - 1) * width..];
                before = f64::NEG_INFINITY;
                for k in -STEEP..=STEEP {
                    let Some(e) = d.checked_add_signed(k).filter(|&e| e <= deep) else { continue };
                    let v = last[e] - TURN * k.abs() as f64;
                    if v > before {
                        before = v;
                        came[i * width + d] = k as i8;
                    }
                }
            }
            own[d] = before + if d > 0 { sum - ANY + SHARP * (clamp(step_at(point, d) / 2.0, 0.0, 2.0) - 1.0) } else { 0.0 };
        }
    }
    let last = &best[(n - 1) * width..];
    let mut d = 0;
    for k in 1..=deep {
        if last[k] > last[d] {
            d = k;
        }
    }
    let mut out = vec![0; n];
    for i in (0..n).rev() {
        out[i] = d;
        d = d.wrapping_add_signed(came[i * width + d] as isize);
    }
    out
}

/// What lies outside the outline beside a point: its colour, and how much it changes across.
#[derive(Clone, Copy)]
pub struct Outside {
    pub c: Colour,
    pub rough: f64,
}

/// That beside every point of the four sides (top, right, bottom, left); None where the photo ends.
pub type Around = [Vec<Option<Outside>>; 4];

/// Points along a side of a copy of `w` × `h` pixels, and its size across that side.
fn side_of(w: usize, h: usize, side: usize) -> (usize, usize) {
    let (long, across) = if side % 2 == 0 { (w, h) } else { (h, w) }; // (top, bottom)
    ((long / STEP).max(1), across)
}

/// The points of the four sides of a page of this size.
pub fn points(width: usize, height: usize) -> [usize; 4] {
    let (w, h) = fit(width, height, VIEW);
    from_fn(|side| side_of(w, h, side).0)
}

/// Asks the photo what lies around a page of `width` × `height` pixels that was cut out of it along `quad`. None: its corners lie on a line.
pub fn around(photo: &Image, quad: Quad, width: usize, height: usize) -> Option<Around> {
    let map = homography(UNIT, quad)?;
    let (w, h) = fit(width, height, VIEW);
    Some(from_fn(|side| {
        let (n, across) = side_of(w, h, side);
        outside(photo, &map, side, n, across, w.max(h))
    }))
}

fn outside(photo: &Image, map: &Map, side: usize, n: usize, across: usize, long: usize) -> Vec<Option<Outside>> {
    let own: Vec<Option<Outside>> = (0..n)
        .map(|i| {
            let t = (i as f64 + 0.5) / n as f64;
            let mut c = [0.0; 3];
            let (mut seen, mut sum, mut sq) = (0.0, 0.0, 0.0);
            for k in 0..8 {
                let o = ((0.006 + 0.0026 * k as f64) * long as f64) / across as f64;
                let place = [Point { x: t, y: -o }, Point { x: 1.0 + o, y: t }, Point { x: t, y: 1.0 + o }, Point { x: -o, y: t }][side];
                let at = apply(map, place);
                let (x, y) = (round(at.x), round(at.y));
                if !(x >= 0.0 && y >= 0.0 && x < photo.width as f64 && y < photo.height as f64) {
                    continue;
                }
                let p = photo.px[y as usize * photo.width + x as usize];
                for (c, v) in c.iter_mut().zip([red(p), green(p), blue(p)]) {
                    *c += v as f64;
                }
                let l = luma_of(p);
                seen += 1.0;
                sum += l;
                sq += l * l;
            }
            let mean = sum / seen;
            (seen >= 4.0).then(|| Outside { c: c.map(|v| v / seen), rough: (sq / seen - mean * mean).max(0.0).sqrt() })
        })
        .collect();
    // (over a few points: a table has grain)
    (0..n)
        .map(|i| {
            own[i]?;
            let near: Vec<Outside> = own[i.saturating_sub(6)..(i + 7).min(n)].iter().flatten().copied().collect();
            let mean = |of: &dyn Fn(&Outside) -> f64| near.iter().fold(0.0, |s, o| s + of(o)) / near.len() as f64;
            Some(Outside { c: from_fn(|q| mean(&|o| o.c[q])), rough: mean(&|o| o.rough) })
        })
        .collect()
}

/// Whether a place has the colour of the table: that very colour, or it in the shadow of the page.
fn is_like(c: Colour, table: Colour, between: f64) -> bool {
    if apart(c, table) <= 0.35 * between {
        return true;
    }
    let own = (table[0] * table[0] + table[1] * table[1] + table[2] * table[2]).max(1.0);
    let shade = (c[0] * table[0] + c[1] * table[1] + c[2] * table[2]) / own;
    shade > 0.7 && shade < 1.0 && apart(c, table.map(|v| shade * v)) <= 0.12 * between
}

/// Whether the part of a side from point a up to b, exclusive, is table indeed: it looks like it as a whole, and it ends at paper.
fn is_table(s: &Strip, d: &[usize], cost: &[f32], paper: &[Colour], ring: &[Option<Outside>], a: usize, b: usize) -> bool {
    let (mut weight, mut same) = (0usize, 0usize);
    let (mut inside, mut solid, mut beyond, mut clean, mut full) = (0usize, 0usize, 0usize, 0usize, 0usize);
    let (mut points, mut sharp, mut border, mut rough) = (0usize, 0usize, 0usize, 0.0);
    for i in a..b {
        let Some(table) = ring[i].filter(|_| d[i] > 0) else { continue };
        let point = &cost[i * s.deep..][..s.deep];
        let (mut here, mut n) = ([0.0; 3], 0usize);
        for k in a.max(i.saturating_sub(4))..b.min(i + 5) {
            let count = if d[k] > 0 { (d[k] - 1).max(1) } else { 0 };
            for c in &s.rgb[k * s.deep..][..count] {
                for q in 0..3 {
                    here[q] += c[q] as f64;
                }
            }
            n += count;
        }
        weight += d[i];
        if n > 0 && is_like(here.map(|v| v / n as f64), table.c, apart(paper[i], table.c)) {
            same += d[i];
        }
        rough += table.rough;
        points += 1;
        sharp += usize::from(step_at(point, d[i]) > 1.4);
        border += usize::from(point[0] > 0.0);
        inside += d[i] - 1;
        solid += point[..d[i] - 1].iter().filter(|c| **c as f64 > -0.2).count();
        let after = &point[(d[i] + 2).min(s.deep)..(d[i] + 9).min(s.deep)];
        beyond += after.len();
        clean += after.iter().filter(|c| **c < 0.0).count();
        full += usize::from(d[i] >= s.deep - 1);
    }
    let least = |part: usize, share: f64, whole: usize| part as f64 >= share * whole as f64;
    if weight == 0 || !least(same, 0.7, weight) || !least(sharp, 0.65, points) || !least(border, 0.65, points) {
        return false;
    }
    if !least(solid, 0.8, inside) || !least(clean, 0.6, beyond) || full as f64 > 0.1 * (b - a) as f64 {
        return false;
    }
    // An even band as deep everywhere, from corner to corner, on a table as even: rather print of the same colour.
    if (b - a) as f64 > 0.85 * s.n as f64 {
        let mut sorted: Vec<f64> = d[a..b].iter().map(|v| *v as f64).collect();
        sort::numbers(&mut sorted);
        let [low, mid, high] = [0.1, 0.5, 0.9].map(|q| sorted[(q * (sorted.len() - 1) as f64) as usize]);
        if mid > 0.015 * s.across as f64 && high - low <= (0.2 * mid).max(1.5) && rough < 5.0 * (b - a) as f64 {
            return false;
        }
    }
    true
}

/// Finds the table at the edges of a page cut out of a photo (any size, straightened, nothing else done to it but for fingers taken off).
/// None: none shows.
pub fn page_edges(page: &Image, around: &Around) -> Option<PageEdges> {
    let small = fast_downscale(page, VIEW);
    let (w, h) = (small.width, small.height);
    let deep = round(REACH * w.min(h) as f64) as usize;
    if deep < 6 {
        return None;
    }
    let mut area = 0.0;
    let found: PageEdges = from_fn(|side| {
        let s = Strip::new(&small, side, 2 * deep);
        let ring = &around[side];
        if (ring.iter().flatten().count() as f64) < 0.1 * s.n as f64 {
            return None; // (the page runs out of the picture here)
        }
        // The paper is first looked for behind the deepest wedge, then right behind the one that was found.
        let mut paper = s.paper_beside(|_| deep, deep, 12);
        let near = s.upper(deep);
        let mut cost = vec![0f32; s.n * deep];
        let mut d = Vec::new();
        for round in 0..2 {
            if round > 0 {
                paper = s.paper_beside(|i| d[i] + 3, (deep / 2).max(8), 8);
            }
            for (i, point) in cost.chunks_exact_mut(deep).enumerate() {
                let light = luma3(paper[i]);
                // No photo there, no paper, a table that can't be told from it or is lighter (then this is a coloured box, and out there is
                // the page's own margin), or not one thing out there but two: the page goes on beyond the outline.
                let table = ring[i].filter(|table| {
                    let between = apart(paper[i], table.c);
                    let blind =
                        light < 50.0 || between < (0.14 * light).max(10.0) || luma3(table.c) > 0.98 * light || table.rough > 0.7 * between;
                    !blind
                });
                match table {
                    Some(table) => {
                        let between = apart(paper[i], table.c);
                        for (o, &c) in point.iter_mut().zip(&near.rgb[i * deep..]) {
                            *o = tableness(c, paper[i], table.c, between) as f32;
                        }
                    }
                    None => point.fill(-3.0),
                }
            }
            d = depths(&cost, s.n, deep);
            if d.iter().all(|v| *v <= 1) {
                return None;
            }
        }
        // one stretch after the other
        let mut kept = vec![0usize; s.n];
        let mut any = false;
        let mut a = 0;
        while a < s.n {
            if d[a] == 0 {
                a += 1;
                continue;
            }
            let mut b = a + 1;
            let (mut gap, mut k) = (0, b);
            while k < s.n && gap <= 3 {
                if d[k] > 0 {
                    (b, gap) = (k + 1, 0);
                } else {
                    gap += 1;
                }
                k += 1;
            }
            let top = d[a..b].iter().copied().max().unwrap_or(0);
            // (a word cut off at the edge is short and shallow, too)
            if top >= 2 && b - a >= if top > 3 { 6 } else { 15 } && is_table(&near, &d, &cost, &paper, ring, a, b) {
                for i in a..b {
                    // the edge itself is blurred and has a line of shadow
                    let mut e = d[i];
                    while e > 0 && e < deep.min(d[i] + 3) && cost[i * deep + e] as f64 > -1.2 {
                        e += 1;
                    }
                    kept[i] = e;
                    area += (e * STEP) as f64 / (w * h) as f64;
                }
                // where a wedge runs out, a hairline of it is left right at the edge, half a pixel wide in the end
                let mut hairline = |i: usize| {
                    let point = &cost[i * deep..][..deep];
                    if point[0] as f64 <= -2.4 {
                        return false;
                    }
                    let mut e = 1;
                    while e < 3 && point[e] as f64 > -1.2 {
                        e += 1;
                    }
                    kept[i] = kept[i].max(e);
                    true
                };
                (0..a).rev().take_while(|&i| hairline(i)).for_each(drop);
                (b..s.n).take_while(|&i| hairline(i)).for_each(drop);
                any = true;
            }
            a = b;
        }
        any.then(|| {
            (0..POINTS)
                .map(|p| {
                    let from = (p * s.n) / POINTS;
                    let to = ((p + 1) * s.n).div_ceil(POINTS).max(from + 1);
                    let most = kept[from.min(s.n)..to.min(s.n)].iter().copied().max().unwrap_or(0);
                    round((10_000 * most) as f64 / s.across as f64) / 10.0
                })
                .collect()
        })
    });
    (found.iter().any(Option::is_some) && area < 0.12).then_some(found)
}

/// The value at the share `v` of a row of them, in between two.
fn at(v: f64, of: &[f64]) -> f64 {
    let n = of.len();
    if n < 2 {
        return of[0];
    }
    let x = clamp(v * n as f64 - 0.5, 0.0, n as f64 - 1.0);
    let i = (x as usize).min(n - 2);
    of[i] + (of[i + 1] - of[i]) * (x - i as f64)
}

/// Carries the paper on over the table at the edges of a page: `edges` as `page_edges` found them, on the page at any size.
pub fn cover_edges(page: &Image, edges: &PageEdges) -> Image {
    let (width, height) = (page.width, page.height);
    let small = fast_downscale(page, VIEW);
    let mut out = page.clone();
    let rim = 1.0 + 0.0012 * width.max(height) as f64;
    for (side, depth) in edges.iter().enumerate() {
        let Some(depth) = depth.as_ref().filter(|d| !d.is_empty()) else { continue };
        let lying = side % 2 == 0;
        let (long, across) = if lying { (width, height) } else { (height, width) };
        let deep = round(1.6 * REACH * small.width.min(small.height) as f64).max(12.0) as usize;
        let s = Strip::new(&small, side, deep);
        let paper = s.paper_beside(|i| ((at((i as f64 + 0.5) / s.n as f64, depth) / 1000.0) * s.across as f64).ceil() as usize + 2, 10, 5);
        // (evened out: from one point to the next the paper has one colour)
        let tones: [Vec<f64>; 3] = from_fn(|q| {
            (0..s.n)
                .map(|i| {
                    let near = &paper[i.saturating_sub(6)..(i + 7).min(s.n)];
                    near.iter().fold(0.0, |s, c| s + c[q]) / near.len() as f64
                })
                .collect()
        });
        for u in 0..long {
            let t = (u as f64 + 0.5) / long as f64;
            let table = (at(t, depth) / 1000.0) * across as f64;
            if table <= 0.0 {
                continue;
            }
            let end = (table + rim * (table / rim).min(1.0)).min(across as f64);
            let tone = tones.each_ref().map(|v| at(t, v));
            for j in (0..across).take_while(|&j| (j as f64) < end) {
                let v = if side == 0 || side == 3 { j } else { across - 1 - j };
                let p = &mut out.px[if lying { v * width + u } else { u * width + v }];
                let a = ((end - j as f64) / 2.0).min(1.0);
                let own = [red(*p), green(*p), blue(*p)].map(|v| v as f64);
                let [r, g, b]: [u32; 3] = from_fn(|q| byte(own[q] + a * (tone[q] - own[q])) as u32);
                *p = pack(*p, r, g, b);
            }
        }
    }
    out
}
