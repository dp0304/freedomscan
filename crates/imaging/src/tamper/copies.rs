//! Pieces of a picture that occur twice (copy and paste, clone stamp). Print repeats itself all the time, but the grain of a photo never
//! does: two places with the same grain are one and its copy (`copies`). Where saving has wiped out the grain, copied print is still more
//! alike than the same words ever are that were printed twice and photographed (`copied_print`).
use std::collections::BTreeMap;

use super::Rect;
use super::lattice::Plane;
use crate::channel::box_blur;
use crate::components::label_components;
use crate::dct::Grain;
use crate::num::{middle, round};
use crate::sort;

pub struct Copied {
    /// The two places (which is the original can't be told from this).
    pub a: Rect,
    pub b: Rect,
    /// Blocks of 8×8 pixels that are the same.
    pub blocks: f64,
}

/// Half the side of the patches of print that are compared.
const REACH: usize = 7;
const SIDE: usize = 2 * REACH + 1;
const AREA: f64 = (SIDE * SIDE) as f64;

/// Places with much detail in both directions, the clearest ones: corners and crossings of strokes.
fn landmarks(p: &Plane, most: usize) -> Vec<usize> {
    let (w, h, px) = (p.w, p.h, &p.px);
    let mut slopes = [0; 3].map(|_| vec![0f32; w * h]);
    for y in 1..h - 1 {
        for i in y * w + 1..(y + 1) * w - 1 {
            let a = px[i + 1] as f64 - px[i - 1] as f64;
            let b = px[i + w] as f64 - px[i - w] as f64;
            for (plane, v) in slopes.iter_mut().zip([a * a, b * b, a * b]) {
                plane[i] = v as f32;
            }
        }
    }
    let [mut a, b, c] = slopes.map(|plane| box_blur(&plane, w, h, 2));
    for (a, (&b, &c)) in a.iter_mut().zip(b.iter().zip(&c)) {
        let (x, b, c) = (*a as f64, b as f64, c as f64);
        *a = ((x * b - c * c) / (x + b + 1.0)) as f32;
    }
    let mut found = Vec::new();
    for y in REACH + 1..h - REACH - 1 {
        for i in y * w + REACH + 1..(y + 1) * w - REACH - 1 {
            let v = a[i];
            if v < 250.0 || v < a[i - 1] || v < a[i + 1] || v < a[i - w] || v < a[i + w] {
                continue;
            }
            if (0..7).all(|q| a[i + q * w - 3 * w - 3..][..7].iter().all(|&o| o <= v)) {
                found.push(i);
            }
        }
    }
    if found.len() > most {
        sort::down_by(&mut found, |&i| f64::from(a[i]));
        found.truncate(most);
    }
    found
}

/// The rows of the patch around a place.
fn patch(p: &Plane, i: usize) -> impl Iterator<Item = &[f32; SIDE]> {
    let from = i - REACH * p.w - REACH;
    (0..SIDE).filter_map(move |v| p.px[from + v * p.w..].first_chunk())
}

/// Copied words and digits: at least three landmarks that moved together and are far more alike than print is by nature.
pub fn copied_print(p: &Plane) -> Vec<Copied> {
    let (w, h) = (p.w, p.h);
    if w < 2 * REACH + 3 || h < 2 * REACH + 3 {
        return Vec::new();
    }
    let spots = landmarks(p, 7000);
    let n = spots.len();
    if n < 200 {
        return Vec::new();
    }
    let looks = spots.iter().map(|&i| {
        let (mut s, mut q) = (0.0, 0.0);
        for &v in patch(p, i).flatten() {
            s += v as f64;
            q += v as f64 * v as f64;
        }
        let mean = (s / AREA) as f32 as f64;
        (mean, (q / AREA - mean * mean).max(0.0).sqrt() as f32 as f64)
    });
    let (mean, spread): (Vec<f64>, Vec<f64>) = looks.unzip();
    let mut order: Vec<usize> = (0..n).collect();
    sort::by(&mut order, |&k| mean[k]);
    // the most similar other place of each
    let mut least = vec![(60.0 * 60.0 * AREA) as f32; n];
    let mut mate = vec![usize::MAX; n];
    for (at, &k) in order.iter().enumerate() {
        let i = spots[k];
        for &o in order[at + 1..].iter().take_while(|&&o| mean[o] - mean[k] < 3.0) {
            if (spread[o] - spread[k]).abs() > 4.0 {
                continue;
            }
            let j = spots[o];
            if (j / w).abs_diff(i / w) < 16 && (j % w).abs_diff(i % w) < 16 {
                continue;
            }
            let limit = least[k].max(least[o]) as f64;
            let mut s = 0.0;
            for (a, b) in patch(p, i).zip(patch(p, j)) {
                for (&a, &b) in a.iter().zip(b) {
                    let d = a as f64 - b as f64;
                    s += d * d;
                }
                if s >= limit {
                    break;
                }
            }
            for (k, o) in [(k, o), (o, k)] {
                if s < least[k] as f64 {
                    (least[k], mate[k]) = (s as f32, o);
                }
            }
        }
    }
    let far: Vec<f64> = least.iter().map(|&s| (s as f64 / AREA).sqrt() as f32 as f64).collect();
    // what moved by how much, in the order it is met
    let mut index = BTreeMap::new();
    let mut moved: Vec<((i32, i32), Vec<usize>)> = Vec::new();
    for k in 0..n {
        let o = mate[k];
        if o == usize::MAX || (mate[o] == k && o < k) {
            continue; // (each pair once)
        }
        let (i, j) = (spots[k].min(spots[o]), spots[k].max(spots[o]));
        let by = ((j % w) as i32 - (i % w) as i32, (j / w - i / w) as i32);
        let at = *index.entry(by).or_insert_with(|| {
            moved.push((by, Vec::new()));
            moved.len() - 1
        });
        moved[at].1.push(k);
    }
    let mut sorted = far.clone();
    sort::numbers(&mut sorted);
    let mut out = Vec::new();
    for ((dx, dy), list) in moved.into_iter().filter(|m| m.1.len() >= 3) {
        let many = list.len();
        let mut alike: Vec<f64> = list.iter().map(|&k| far[k]).collect();
        let alike = middle(&mut alike);
        // what print on this page is like that was not copied
        let usual = sorted[(n - 1).min((0.01 * n as f64) as usize + 2 * many)];
        let in_step = dx % 8 == 0 && dy % 8 == 0; // (strong compression makes equal print equal there)
        let share = if many < 5 { 0.5 } else { 0.6 };
        if alike > share * usual || (in_step && (many < 8 || alike > 0.4 * usual)) {
            continue;
        }
        let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
        for &k in &list {
            let i = spots[k].min(spots[mate[k]]);
            (x0, x1, y0, y1) = (x0.min(i % w), x1.max(i % w), y0.min(i / w), y1.max(i / w));
        }
        let (across, down) = (x1 - x0, y1 - y0);
        if across as f64 > 0.6 * w as f64 || down as f64 > 0.4 * h as f64 || across * down > 9000 * many {
            continue;
        }
        let a = Rect { x: (x0 - REACH) as i32, y: (y0 - REACH) as i32, w: (across + SIDE) as i32, h: (down + SIDE) as i32 };
        out.push(Copied { a, b: a.moved(dx, dy), blocks: (5 * many) as f64 });
    }
    if out.len() > 4 { Vec::new() } else { out } // (made on a computer: equal letters are equal everywhere)
}

const BITS: usize = 22;

/// Pairs of places within 12×12 pixels (x and y of each); which is brighter gives one bit each.
fn pairs() -> [[usize; 4]; BITS] {
    let mut s = 12345u32;
    let mut next = || {
        s = s.wrapping_mul(1_103_515_245).wrapping_add(12345) & 0x7fff_ffff;
        (s >> 16) as usize % 12
    };
    std::array::from_fn(|_| {
        loop {
            let pair = [0; 4].map(|_| next());
            if pair[0].abs_diff(pair[2]) + pair[1].abs_diff(pair[3]) >= 3 {
                return pair;
            }
        }
    })
}

pub fn copies(p: &Plane, grain: &Grain) -> Vec<Copied> {
    let (w, h, px) = (p.w, p.h, &p.px);
    let (cols, rows) = (w >> 3, h >> 3);
    if cols < 8 || rows < 8 {
        return Vec::new();
    }
    // even blocks with grain in them: print has structure of its own, painted areas have none
    let is_even = |k: usize| {
        let from = k / cols * 8 * w + k % cols * 8;
        let (mut lo, mut hi, mut sum, mut fine) = (255f32, 0f32, 0.0, 0.0);
        for y in 0..8 {
            let row = &px[from + y * w..][..8];
            for &v in row {
                (lo, hi) = (lo.min(v), hi.max(v));
                sum += v as f64;
            }
            if y > 0 {
                let up = &px[from + y * w - w..][..8];
                for x in 1..8 {
                    fine += (row[x] as f64 - row[x - 1] as f64 - up[x] as f64 + up[x - 1] as f64).abs();
                }
            }
        }
        let s = grain.at(sum / 64.0);
        // (mean of |second difference| is 1.6 standard deviations for fine noise, less for coarse)
        (hi as f64 - lo as f64) < 9.0 * s + 2.0 && fine / 49.0 > 0.35 * s && lo > 4.0 && hi < 251.0
    };
    let even: Vec<bool> = (0..cols * rows).map(is_even).collect();
    let usable = even.iter().filter(|v| **v).count();
    if usable < 60 {
        return Vec::new();
    }
    let places = Places::of(p, &even, usable);
    // equal rules and letters are no copies: the place itself has to have grain, and much of it
    let grainy = |a: &Rect| {
        let (across, down) = (a.x as usize >> 3..(a.x + a.w) as usize >> 3, a.y as usize >> 3..(a.y + a.h) as usize >> 3);
        let all = across.len() * down.len();
        let n = down.flat_map(|r| across.clone().map(move |c| r * cols + c)).filter(|&k| even[k]).count();
        n >= 6 && n as f64 > 0.25 * all as f64
    };
    let peaks = places.shifts();
    if peaks.len() > 40 {
        return Vec::new(); // (a printed pattern that repeats)
    }
    let found = peaks.iter().take(8).flat_map(|&(_, dx, dy)| same_at(p, dx, dy, grain)).filter(|c| c.blocks >= 10.0 && grainy(&c.a));
    let out: Vec<Copied> = found.collect();
    if out.len() > 6 { Vec::new() } else { out } // (screens and woven paper repeat all over)
}

/// The even places of a picture, each with a key: what is brighter than what around it.
struct Places {
    w: usize,
    /// Place and key, row by row.
    all: Vec<(u32, u32)>,
    /// Those with key k are `list[start[k] … start[k + 1] − 1]`, row by row.
    start: Vec<u32>,
    list: Vec<u32>,
}

impl Places {
    fn of(p: &Plane, even: &[bool], usable: usize) -> Self {
        let (w, px) = (p.w, &p.px);
        let (cols, rows) = (w >> 3, p.h >> 3);
        let across = 8 * cols - 12;
        let some = pairs();
        let mut all: Vec<(u32, u32)> = Vec::with_capacity(64 * usable);
        // (one entry further on than in the end: the list is filled in from there)
        let mut start = vec![0u32; (1 << BITS) + 2];
        let mut keys = vec![0u32; across];
        for y in 0..8 * rows - 12 {
            let (top, foot) = (&even[(y >> 3) * cols..][..cols], &even[((y + 11) >> 3) * cols..][..cols]);
            if !top.contains(&true) || !foot.contains(&true) {
                continue;
            }
            keys.fill(0);
            for [x0, y0, x1, y1] in some {
                let (a, b) = (&px[(y + y0) * w + x0..][..across], &px[(y + y1) * w + x1..][..across]);
                for (key, (a, b)) in keys.iter_mut().zip(a.iter().zip(b)) {
                    *key = *key << 1 | u32::from(a > b);
                }
            }
            for (x, &key) in keys.iter().enumerate().filter(|(x, _)| top[x >> 3] && foot[(x + 11) >> 3]) {
                all.push(((y * w + x) as u32, key));
                start[key as usize + 2] += 1;
            }
        }
        let mut sum = 0;
        for v in &mut start {
            sum += *v;
            *v = sum;
        }
        let mut list = vec![0u32; all.len()];
        for &(place, key) in &all {
            let to = &mut start[key as usize + 1];
            list[*to as usize] = place;
            *to += 1;
        }
        Self { w, all, start, list }
    }

    /// Every third place both ways looks for others like it; copies agree in how far apart they are: how many do, and how far across and
    /// down.
    fn shifts(&self) -> Vec<(usize, i32, i32)> {
        let w = self.w as i32;
        let most = (4 * self.all.len() + 16).min(4_000_000);
        let mut shifts: Vec<u32> = Vec::new();
        for &(i, key) in &self.all {
            let (x, y) = (i as i32 % w, i as i32 / w);
            if x % 3 > 0 || y % 3 > 0 {
                continue;
            }
            let like = self.start[key as usize] as usize..self.start[key as usize + 1] as usize;
            if like.len() > 24 {
                continue; // (a pattern, not grain)
            }
            for &o in self.list[like].iter().filter(|o| **o > i) {
                let (dx, dy) = (o as i32 % w - x, o as i32 / w - y);
                if dx.abs() + dy > 16 && shifts.len() < most {
                    shifts.push((dy * 65536 + dx + 32768) as u32);
                }
            }
        }
        sort::integers(&mut shifts);
        let agree = shifts.chunk_by(|a, b| a == b).filter(|same| same.len() >= 6);
        let mut peaks: Vec<_> = agree.map(|same| (same.len(), (same[0] % 65536) as i32 - 32768, (same[0] / 65536) as i32)).collect();
        sort::down_by(&mut peaks, |p| p.0 as f64);
        peaks
    }
}

/// Areas that equal those (dx, dy) further on, but for less than a third of the grain.
fn same_at(p: &Plane, dx: i32, dy: i32, grain: &Grain) -> Vec<Copied> {
    let (w, h) = (p.w as i32, p.h as i32);
    let x0 = (-dx).max(0);
    let (cols, rows) = ((w.min(w - dx) - x0) >> 2, (h - dy) >> 2);
    if cols < 4 || rows < 4 {
        return Vec::new();
    }
    let (cols, rows) = (cols as usize, rows as usize);
    // sums over 4×4 pixels, then joined to 8×8: of the differences, their squares, the brightness and its squares
    let mut sums = vec![[0f32; 4]; cols * rows];
    for (r, sums) in sums.chunks_exact_mut(cols).enumerate() {
        for y in 4 * r..4 * r + 4 {
            let a = &p.px[y * p.w + x0 as usize..][..4 * cols];
            let b = &p.px[(y + dy as usize) * p.w + (x0 + dx) as usize..][..4 * cols];
            for (sums, (a, b)) in sums.iter_mut().zip(a.as_chunks::<4>().0.iter().zip(b.as_chunks::<4>().0)) {
                for (&a, &b) in a.iter().zip(b) {
                    let (a, d) = (a as f64, a as f64 - b as f64);
                    for (sum, v) in sums.iter_mut().zip([d, d * d, a, a * a]) {
                        *sum = (*sum as f64 + v) as f32;
                    }
                }
            }
        }
    }
    let mut same = vec![0u8; cols * rows];
    for r in 0..rows - 1 {
        for k in r * cols..(r + 1) * cols - 1 {
            let [off, squares, light, own]: [f64; 4] = std::array::from_fn(|q| {
                (sums[k][q] as f64 + sums[k + 1][q] as f64 + sums[k + cols][q] as f64 + sums[k + cols + 1][q] as f64) / 64.0
            });
            let vary = squares - off * off;
            let s = grain.at(light);
            let there = own - light * light; // (nothing there to compare: painted)
            if vary < 0.3 * 2.0 * s * s && there > 0.3 * s * s {
                for k in [k, k + 1, k + cols, k + cols + 1] {
                    same[k] = 1;
                }
            }
        }
    }
    let parts = label_components(&same, cols, rows, true);
    let piece = |l: usize| {
        let (b, area) = (&parts.boxes[l], parts.area[l]);
        let a = Rect { x: x0 + 4 * b.x0 as i32, y: 4 * b.y0 as i32, w: 4 * b.width() as i32, h: 4 * b.height() as i32 };
        // (six blocks of 8×8)
        let enough = area >= 24 && (area * 16) as f64 >= 0.4 * a.w as f64 * a.h as f64;
        enough.then(|| Copied { a, b: a.moved(dx, dy), blocks: round(area as f64 / 4.0) })
    };
    (1..=parts.count).filter_map(piece).collect()
}
