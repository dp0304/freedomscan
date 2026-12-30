//! Outlines: the closed line around a point along which the colour changes most. The picture is read along rays, so that such a line
//! runs from the first ray to the last, and the best way through is found step by step (dynamic programming).
use std::f64::consts::PI;

use crate::image::Image;
use crate::num::{blue, clamp, green, red, round};
use crate::resample::fast_downscale;
use crate::sort;
use crate::trig::{cos, sin};

/// Where something lies: its middle, half axes and direction.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ellipse {
    pub x: f64,
    pub y: f64,
    pub long: f64,
    pub across: f64,
    pub angle: f64,
}

/// A picture prepared for reading means of small patches.
pub struct Patches {
    pub w: usize,
    pub h: usize,
    /// Pixels per pixel of the photo it was made from.
    pub scale: f64,
    /// Red, green and blue summed over everything above and left of each pixel, w + 1 to a row.
    sums: Vec<[u32; 4]>,
}

impl Patches {
    /// `even`: what lies in shadow counts nearly as much as what lies in light.
    pub fn of(img: &Image, side: usize, even: bool) -> Self {
        let small = fast_downscale(img, side);
        let (w, h) = (small.width, small.height);
        let tone: [u32; 256] = std::array::from_fn(|v| if even { round(16.0 * (v as f64).sqrt()) as u32 } else { v as u32 });
        let mut sums = vec![[0u32; 4]; (w + 1) * (h + 1)];
        for (y, row) in small.px.chunks_exact(w).enumerate() {
            let (above, to) = sums[y * (w + 1)..(y + 2) * (w + 1)].split_at_mut(w + 1);
            let mut s = [0u32; 4];
            for ((&p, above), to) in row.iter().zip(&above[1..]).zip(&mut to[1..]) {
                let c = [tone[red(p) as usize], tone[green(p) as usize], tone[blue(p) as usize], 0];
                for i in 0..4 {
                    s[i] += c[i];
                    to[i] = above[i] + s[i];
                }
            }
        }
        Self { w, h, scale: w as f64 / img.width as f64, sums }
    }

    pub fn holds(&self, x: f64, y: f64) -> bool {
        x >= 0.0 && y >= 0.0 && x < self.w as f64 && y < self.h as f64
    }

    /// Mean colour of the patch of radius r around (x, y).
    #[inline(always)]
    fn mean(&self, x: f64, y: f64, r: i32) -> [f32; 3] {
        let (w, h) = (self.w as i32, self.h as i32);
        let (x, y) = (round(x) as i32, round(y) as i32);
        let x0 = (x - r).max(0).min(w - 1);
        let y0 = (y - r).max(0).min(h - 1);
        let x1 = (x + r + 1).min(w).max(x0 + 1);
        let y1 = (y + r + 1).min(h).max(y0 + 1);
        let (above, below) = ((y0 * (w + 1)) as usize, (y1 * (w + 1)) as usize);
        let (x0, x1) = (x0 as usize, x1 as usize);
        let k = 1.0 / ((x1 - x0) as i32 * (y1 - y0)) as f64;
        let [a, b, c, d] = [&self.sums[below + x1], &self.sums[above + x1], &self.sums[below + x0], &self.sums[above + x0]];
        std::array::from_fn(|i| (a[i].wrapping_sub(b[i]).wrapping_sub(c[i]).wrapping_add(d[i]) as f64 * k) as f32)
    }
}

/// A closed line and how good it is.
#[derive(Clone, Copy, Debug)]
pub struct Outline {
    /// Centre of the area inside, and the half axes and direction of the ellipse that is spread alike.
    pub at: Ellipse,
    /// Share of it that lies on a clear change of colour, 0…1.
    pub closed: f64,
    /// How far it strays from the ellipse (RMS of the logarithm): 0 for discs, 0.1 for boxes.
    pub off: f64,
    /// Mean change of colour from the inside to the outside, and the usual size of the change.
    pub change: [f64; 3],
    pub strong: f64,
    /// Its weak parts compared with its strong ones: 0.6 to 0.9 around things, less if a part of it is no edge at all.
    pub even: f64,
}

/// The colours along rays from a point: `turns` rays, `count` distances on each.
pub struct Rays {
    at: Ellipse,
    pub turns: usize,
    pub count: usize,
    /// Nearest distance, and the factor from one to the next.
    from: f64,
    grow: f64,
    /// Direction of each ray; its length is the distance 1.
    dir: Vec<[f64; 2]>,
    /// Whether the photo reaches that far.
    inside: Vec<bool>,
    /// How much the colour changes at each place, going outwards, and in which direction.
    step: Vec<f32>,
    change: Vec<[f32; 3]>,
}

impl Rays {
    /// Distances are parts of the radius `at` has in each direction.
    pub fn from(p: &Patches, at: &Ellipse, turns: usize, from: f64, grow: f64, count: usize) -> Self {
        let (along, aside) = (cos(at.angle), sin(at.angle));
        // (no powers in here: they differ in the last digit from one engine to the next, and so would the direction of a round outline)
        let nearest = from / (grow * grow.sqrt());
        let mut read = vec![[0f32; 3]; count + 3];
        let (mut dir, mut inside) = (Vec::with_capacity(turns), Vec::with_capacity(turns));
        let (mut step, mut change) = (Vec::with_capacity(turns * count), Vec::with_capacity(turns * count));
        for t in 0..turns {
            let turn = (2.0 * PI * t as f64) / turns as f64;
            let (u, v) = (at.long * cos(turn), at.across * sin(turn));
            let (ex, ey) = (u * along - v * aside, u * aside + v * along);
            dir.push([ex, ey]);
            inside.push(p.holds(at.x + ex, at.y + ey));
            let len = (ex * ex + ey * ey).sqrt();
            let mut d = nearest;
            for to in &mut read {
                *to = p.mean(at.x + d * ex, at.y + d * ey, round(0.035 * d * len) as i32);
                d *= grow;
            }
            for r in read.windows(4) {
                let d: [f64; 3] = std::array::from_fn(|c| (r[2][c] as f64 + r[3][c] as f64 - r[0][c] as f64 - r[1][c] as f64) / 2.0);
                change.push(d.map(|v| v as f32));
                step.push((d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt() as f32);
            }
        }
        Self { at: *at, turns, count, from, grow, dir, inside, step, change }
    }

    /// A change of colour that few places on the rays reach.
    pub fn strong(&self) -> f64 {
        let mut all = self.step.clone();
        let k = (0.93 * all.len() as f64) as usize;
        let (_, &mut v, _) = all.select_nth_unstable_by(k, f32::total_cmp);
        (v as f64).max(12.0)
    }
}

/// What line to look for.
pub struct Line<'a> {
    /// Change of colour that counts in full.
    pub strong: f64,
    /// Largest jump from one ray to the next, in distances.
    pub reach: usize,
    /// What a line costs that lies at distance number k.
    pub cost: &'a dyn Fn(f64) -> f64,
    /// Direction of the change of colour from inside to outside (length 1), if only that counts.
    pub toward: Option<[f64; 3]>,
    /// Only the distances from … to (exclusive).
    pub only: Option<(usize, usize)>,
    /// Gives up when even the best line has less change per ray than this part of `strong`.
    pub least: f64,
}

/// The best line on the rays.
pub fn line_in(rays: &Rays, o: &Line) -> Option<Outline> {
    let Rays { turns, count, .. } = *rays;
    let (first, end) = o.only.unwrap_or((0, count));
    let n = end - first;
    let mut gain = Vec::with_capacity(turns * n);
    for t in 0..turns {
        let row = t * count + first..t * count + end;
        match o.toward {
            Some(d) => gain.extend(rays.change[row].iter().map(|c| {
                let s = d[0] * c[0] as f64 + d[1] * c[1] as f64 + d[2] * c[2] as f64;
                clamp(s / o.strong, 0.0, 1.0) as f32
            })),
            None => gain.extend(rays.step[row].iter().map(|&s| clamp(s as f64 / o.strong, 0.0, 1.0) as f32)),
        }
    }
    let cost: Vec<f32> = (first..end).map(|k| (o.cost)(k as f64) as f32).collect();
    let way = way_round(&gain, turns, &cost, o.reach.min(n - 1), o.least)?;
    // area, middle and spread of what it encloses
    let far: Vec<f64> = std::iter::successors(Some(rays.from), |d| Some(d * rays.grow)).take(end).skip(first).collect();
    let on = |t: usize| {
        let (d, [ex, ey]) = (far[way[t]], rays.dir[t]);
        (d * ex, d * ey)
    };
    let [mut area, mut mx, mut my, mut xx, mut yy, mut xy] = [0.0; 6];
    for t in 0..turns {
        let ((ax, ay), (bx, by)) = (on(t), on(if t + 1 < turns { t + 1 } else { 0 }));
        let c = ax * by - bx * ay;
        area += c / 2.0;
        mx += ((ax + bx) * c) / 6.0;
        my += ((ay + by) * c) / 6.0;
        xx += ((ax * ax + ax * bx + bx * bx) * c) / 12.0;
        yy += ((ay * ay + ay * by + by * by) * c) / 12.0;
        xy += ((ax * by + 2.0 * ax * ay + 2.0 * bx * by + bx * ay) * c) / 24.0;
    }
    if area.is_nan() || area <= 12.0 {
        return None;
    }
    mx /= area;
    my /= area;
    xx = xx / area - mx * mx;
    yy = yy / area - my * my;
    xy = xy / area - mx * my;
    let det = 4.0 * (xx * yy - xy * xy).max(1e-6);
    let seen = rays.inside.iter().filter(|&&v| v).count();
    let mut change = [0.0; 3];
    let mut sizes: Vec<f64> = Vec::with_capacity(seen);
    let (mut closed, mut off) = (0.0, 0.0);
    for t in 0..turns {
        let (x, y) = on(t);
        let (u, v) = (x - mx, y - my);
        let log = libm::log(((yy * u * u - 2.0 * xy * u * v + xx * v * v) / det).max(1e-3));
        off += log * log / (4 * turns) as f64;
        if !rays.inside[t] {
            continue; // (what the edge of the photo cuts off is not known)
        }
        if gain[t * n + way[t]] as f64 > 0.4 {
            closed += 1.0 / (seen as f64).max(0.6 * turns as f64);
        }
        let i = t * count + first + way[t];
        sizes.push(rays.step[i] as f64);
        for (to, &c) in change.iter_mut().zip(&rays.change[i]) {
            *to += c as f64 / seen as f64;
        }
    }
    let radius = (area / PI).sqrt();
    let half = (xx - yy) / 2.0;
    let least = (xx + yy) / 2.0 - (half * half + xy * xy).sqrt();
    sort::numbers(&mut sizes);
    let across = clamp(2.0 * least.max(0.0).sqrt(), 0.25 * radius, radius);
    let part = |share: f64| sizes[(share * seen as f64) as usize];
    Some(Outline {
        at: Ellipse {
            x: rays.at.x + mx,
            y: rays.at.y + my,
            long: (radius * radius) / across,
            across,
            angle: 0.5 * libm::atan2(2.0 * xy, xx - yy),
        },
        closed,
        off: off.sqrt(),
        change,
        strong: if seen > 0 { sizes[seen >> 1] } else { 0.0 },
        even: if seen > 0 { part(0.3) / (part(0.8) + 1e-3) } else { 0.0 },
    })
}

/// Cost of moving by one distance from one ray to the next.
const BEND: f64 = 0.05;
/// Nothing leads through here.
const WALL: f32 = -1e9;

/// The closed way with the most gain through `turns` rows of places; None if that is less than `least` per row.
fn way_round(gain: &[f32], turns: usize, cost: &[f32], reach: usize, least: f64) -> Option<Vec<usize>> {
    let n = cost.len();
    // three times round; the middle one has forgotten where it began and doesn't know yet where it ends
    let mut from = vec![0i8; 3 * turns * n];
    // (with room on both sides that no way leads through)
    let mut last = vec![WALL; n + 2 * reach];
    last[reach..reach + n].fill(0.0);
    let (mut best, mut by) = (vec![0f64; n], vec![0i64; n]);
    for (t, from) in from.chunks_exact_mut(n).enumerate() {
        for (b, &v) in best.iter_mut().zip(&last[reach..]) {
            *b = v as f64;
        }
        by.fill(0);
        for d in 1..=reach {
            let bend = BEND * d as f64;
            let sides = last[reach - d..].iter().zip(&last[reach + d..]);
            for ((b, by), (&nearer, &farther)) in best.iter_mut().zip(&mut by).zip(sides) {
                let nearer = nearer as f64 - bend;
                *by = if nearer > *b { -(d as i64) } else { *by };
                *b = if nearer > *b { nearer } else { *b };
                let farther = farther as f64 - bend;
                *by = if farther > *b { d as i64 } else { *by };
                *b = if farther > *b { farther } else { *b };
            }
        }
        let row = &gain[(t % turns) * n..][..n];
        for ((b, to), (&g, &c)) in best.iter_mut().zip(&mut last[reach..]).zip(row.iter().zip(cost)) {
            *b += g as f64 - c as f64;
            *to = *b as f32;
        }
        for (to, &by) in from.iter_mut().zip(&by) {
            *to = by as i8;
        }
        if t == turns - 1 && best.iter().fold(0.0, |top, &b| if b > top { b } else { top }) < least * turns as f64 {
            return None;
        }
    }
    let ends = &last[reach..reach + n];
    let mut k = (1..n).fold(0, |k, q| if ends[q] > ends[k] { q } else { k });
    let mut way = vec![0; turns];
    for t in (turns..3 * turns).rev() {
        if t < 2 * turns {
            way[t - turns] = k;
        }
        k = (k as i32 + from[t * n + k] as i32).clamp(0, n as i32 - 1) as usize;
    }
    Some(way)
}
