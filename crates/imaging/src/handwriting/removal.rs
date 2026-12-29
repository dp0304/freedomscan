//! Taking strokes off a page: paper as it is right around them, highlighter divided out of the print.
use std::sync::Arc;

use super::analysis::{Analysis, analyze};
use super::decision::decide;
use super::lines::Rule;
use super::zones::Zones;
use super::{Class, Options, Segmentation};
use crate::channel::box_blur;
use crate::fills::Fills;
use crate::filters::Page;
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{blue, byte, clamp, green, length, pack, red, round};
use crate::paper::PaperRows;
use crate::plane::{cell_at, floats};
use crate::resample::{fast_downscale, upsample_plane};

/// Longest side the page is looked at with; larger ones are looked at in small.
const SIDE: usize = 2400;

/// What goes from a page, and what there is on it.
pub struct Plan {
    /// 255 where something is to be taken off, else 0.
    pub remove: Vec<u8>,
    pub classes: Vec<Class>,
    /// Darkness relative to the ground, 0..255.
    pub darkness: Vec<u8>,
    /// Darkness of the print, typically.
    pub print: f64,
    fills: Option<Arc<Fills>>,
    zones: Option<Zones>,
    /// Printed lines under removed writing: drawn on from both sides.
    rules: Option<Vec<Rule>>,
}

impl Plan {
    pub fn of(page: &Page, o: &Options, seen: Option<&Segmentation>) -> Self {
        let img = &page.img;
        let (w, h) = (img.width, img.height);
        if img.long_side() <= SIDE {
            return Self::at_this_size(page, o, seen);
        }
        // Looked at in small; the mask comes back bilinear (≥ 50 %), the classes from the nearest pixel.
        let small = Page::new(fast_downscale(img, SIDE));
        let (sw, sh) = (small.img.width, small.img.height);
        let plan = Self::at_this_size(&small, o, seen);
        let remove = upsample_plane(&floats(&plan.remove), sw, sh, w, h).into_iter().map(|v| if v >= 128.0 { 255 } else { 0 }).collect();
        let columns: Vec<usize> = (0..w).map(|x| cell_at(x, sw, w)).collect();
        let scale = (sw as f64 / w as f64, sh as f64 / h as f64);
        fn large<T: Copy>(plane: &[T], columns: &[usize], sw: usize, sh: usize, h: usize) -> Vec<T> {
            let mut out = Vec::with_capacity(columns.len() * h);
            for y in 0..h {
                let row = &plane[cell_at(y, sh, h) * sw..][..sw];
                out.extend(columns.iter().map(|&x| row[x]));
            }
            out
        }
        Self {
            remove,
            classes: large(&plan.classes, &columns, sw, sh, h),
            darkness: large(&plan.darkness, &columns, sw, sh, h),
            print: plan.print,
            fills: plan.fills,
            zones: plan.zones.map(|z| z.scaled(scale.0, scale.1)),
            rules: plan.rules.map(|r| large(&r, &columns, sw, sh, h)),
        }
    }

    fn at_this_size(page: &Page, o: &Options, seen: Option<&Segmentation>) -> Self {
        let (w, h) = (page.img.width, page.img.height);
        let mut a = analyze(page, o.plain, o.black && seen.is_none());
        let mut remove = vec![0u8; w * h];
        let rules = seen.map(|seen| decide(&mut a, seen, o.red, o.plain, &mut remove));
        if rules.is_none() {
            for (o_, k) in remove.iter_mut().zip(&a.classes) {
                *o_ = u8::from(match k {
                    Class::Pen | Class::Highlighter | Class::Pencil | Class::Handwriting => true,
                    Class::Red => o.red,
                    _ => false,
                });
            }
        }
        // Grown over soft edges and halos, never into print (or into red marks that stay).
        let r = round(w.min(h) as f64 / 800.0).max(1.0) as usize;
        let mut mask = dilate(&remove, w, r, r);
        for (((m, own), k), d) in mask.iter_mut().zip(&remove).zip(&a.classes).zip(&a.planes.dark) {
            let grows = match k {
                Class::Dark | Class::Letterhead => false,
                Class::Red => o.red,
                Class::Paper => *d > 6,
                _ => true,
            };
            *m = if *m != 0 && (*own != 0 || grows) { 255 } else { 0 };
        }
        if let Some(fills) = page.fills() {
            grow_along_edges(&mut mask, page, &a, fills);
        }
        let Analysis { classes, planes, zones, print, .. } = a;
        Self { remove: mask, classes, darkness: planes.dark, print, fills: page.fills().cloned(), zones, rules }
    }

    /// The page without the strokes; `keep`: only the highlighter and what crosses printed lines are taken off it.
    pub fn apply(&self, page: &Page, keep: bool) -> Image {
        let img = &page.img;
        let (w, h) = (img.width, img.height);
        let nothing;
        let remove = if keep {
            nothing = vec![0u8; w * h];
            &nothing
        } else {
            &self.remove
        };
        let mut px = img.px.clone();
        let any = remove.contains(&255);
        if !any && self.zones.is_none() {
            return Image::new(w, h, px);
        }
        if let Some(rules) = &self.rules {
            self.draw_rules_on(&mut px, rules, remove, w, h);
        }
        let near = any.then(|| self.clear_paper(img, remove));
        let mut paper = PaperRows::new(page.paper(), w, h);
        for (y, (row, remove)) in px.chunks_exact_mut(w).zip(remove.chunks_exact(w)).enumerate() {
            if let Some(near) = near.as_ref().filter(|_| remove.contains(&255)) {
                paper.load(y);
                for x in (0..w).filter(|&x| remove[x] != 0) {
                    let ground = self.fills.as_ref().map_or([1.0; 3], |f| f.at(x, y, w, h));
                    let rgb = near.at(x, y, std::array::from_fn(|c| paper.rgb[c][x]));
                    let [r, g, b] = std::array::from_fn(|c| byte(rgb[c] * ground[c] as f64) as u32);
                    row[x] = pack(row[x], r, g, b);
                }
            }
            let Some(zones) = &self.zones else { continue };
            for x in (0..w).filter(|&x| remove[x] == 0) {
                if let Some(own) = zones.colour_at(x, y) {
                    let p = row[x];
                    let [r, g, b] =
                        [(red(p), own[0]), (green(p), own[1]), (blue(p), own[2])].map(|(v, own)| byte(v as f64 * 255.0 / own) as u32);
                    row[x] = pack(p, r, g, b);
                }
            }
        }
        Image::new(w, h, px)
    }

    /// Paper colour around every spot of the page, from pixels that nothing was written or printed on (on a printed area without its colour).
    fn clear_paper(&self, img: &Image, remove: &[u8]) -> ClearPaper {
        let (w, h) = (img.width, img.height);
        let (gw, gh) = (w.div_ceil(CELL), h.div_ceil(CELL));
        let mut taken = vec![false; gw * gh];
        for (y, (remove, classes)) in remove.chunks_exact(w).zip(self.classes.chunks_exact(w)).enumerate() {
            let to = &mut taken[y / CELL * gw..][..gw];
            for ((t, r), k) in to.iter_mut().zip(remove.chunks(CELL)).zip(classes.chunks(CELL)) {
                *t |= r.iter().any(|r| *r != 0) | k.iter().any(|k| *k != Class::Paper);
            }
        }
        let mut sums: [Vec<f32>; 4] = std::array::from_fn(|_| vec![0.0; gw * gh]);
        for (y, row) in img.px.chunks_exact(w).enumerate() {
            let from = y / CELL * gw;
            for (cx, row) in row.chunks(CELL).enumerate().filter(|(cx, _)| !taken[from + cx]) {
                let c = from + cx;
                for (k, &p) in row.iter().enumerate() {
                    let ground = self.fills.as_ref().map_or([1.0; 3], |f| f.at(cx * CELL + k, y, w, h));
                    // (a dark ground says little about the light on the page)
                    if ground[0].min(ground[1]).min(ground[2]) < 0.5 {
                        continue;
                    }
                    for (c_, v) in [red(p), green(p), blue(p)].into_iter().enumerate() {
                        sums[c_][c] = (sums[c_][c] as f64 + v as f64 / ground[c_] as f64) as f32;
                    }
                    sums[3][c] += 1.0;
                }
            }
        }
        let r = round(w.max(h) as f64 / 800.0).max(2.0) as usize;
        ClearPaper { sums: sums.map(|v| box_blur(&box_blur(&v, gw, gh, r), gw, gh, r)), gw, gh }
    }

    /// Printed lines where a stroke crossed them: in the colour they have on both sides of it.
    fn draw_rules_on(&self, px: &mut [u32], rules: &[Rule], remove: &[u8], w: usize, h: usize) {
        // Mean colour of the line in the few pixels before (after) a gap, `room` pixels from the edge of the page.
        let look = |px: &[u32], from: usize, step: usize, back: bool, room: usize| -> Option<[f64; 3]> {
            let mut sum = [0.0; 3];
            let mut n = 0;
            for k in 0..room.min(9) {
                let i = if back { from - k * step } else { from + k * step };
                if n == 5 {
                    break;
                }
                if rules[i] != Rule::None || remove[i] != 0 || self.classes[i] == Class::Paper {
                    continue;
                }
                let p = px[i];
                sum.iter_mut().zip([red(p), green(p), blue(p)]).for_each(|(s, v)| *s += v as f64);
                n += 1;
            }
            (n > 0).then(|| sum.map(|v| v / n as f64))
        };
        for (outer, inner, first, step, value) in [(h, w, w, 1, Rule::AlongX), (w, h, 1, w, Rule::AlongY)] {
            for o in 0..outer {
                let at = |k: usize| o * first + k * step;
                let mut k = 0;
                while k < inner {
                    if rules[at(k)] != value {
                        k += 1;
                        continue;
                    }
                    let mut e = k;
                    while e < inner && rules[at(e)] == value {
                        e += 1;
                    }
                    let before = if k > 0 { look(px, at(k - 1), step, true, k) } else { None };
                    let after = if e < inner { look(px, at(e), step, false, inner - e) } else { None };
                    if before.is_some() || after.is_some() {
                        for t in k..e {
                            let u = match (&before, &after) {
                                (None, _) => 1.0,
                                (_, None) => 0.0,
                                _ => (t - k + 1) as f64 / (e - k + 1) as f64,
                            };
                            let (a, b) = (before.unwrap_or_default(), after.unwrap_or_default());
                            let [r, g, b] = std::array::from_fn(|c| byte(a[c] * (1.0 - u) + b[c] * u) as u32);
                            px[at(t)] = pack(px[at(t)], r, g, b);
                        }
                    }
                    // (the pixel after a gap is none)
                    k = e + 1;
                }
            }
        }
    }
}

/// Pixels of a cell in which the paper is looked at.
const CELL: usize = 4;

/// Sums of the colours of clear paper around every cell, and how many pixels there are.
struct ClearPaper {
    sums: [Vec<f32>; 4],
    gw: usize,
    gh: usize,
}

impl ClearPaper {
    /// The paper under a pixel; `far`: that of the whole area, which has to do where nothing is free nearby.
    fn at(&self, x: usize, y: usize, far: [f32; 3]) -> [f64; 3] {
        let place = |at: usize, cells: usize| {
            let f = clamp((at as f64 + 0.5) / CELL as f64 - 0.5, 0.0, cells as f64 - 1.0);
            let a = (f as usize).min(cells - 1);
            (a, (a + 1).min(cells - 1), f - a as f64)
        };
        let ((x0, x1, u), (y0, y1, v)) = (place(x, self.gw), place(y, self.gh));
        let look = |s: &[f32]| {
            let at = |x: usize, y: usize| s[y * self.gw + x] as f64;
            (at(x0, y0) * (1.0 - u) + at(x1, y0) * u) * (1.0 - v) + (at(x0, y1) * (1.0 - u) + at(x1, y1) * u) * v
        };
        let n = look(&self.sums[3]);
        let near = clamp(n, 0.0, 0.5) * 2.0;
        let far = far.map(f64::from);
        std::array::from_fn(|c| if near != 0.0 { (look(&self.sums[c]) / n) * near + far[c] * (1.0 - near) } else { far[c] })
    }
}

/// Distance from every mix of the two grounds that is still the soft edge between them.
const MIXED: f64 = 14.0;

/// At the edge of a printed area ink has to be darker than the darker side to count: there a pencil stroke that runs into the head of a table
/// ends too early. What is left of it is no mix of the two colours that meet, and goes with the stroke.
fn grow_along_edges(mask: &mut [u8], page: &Page, a: &Analysis, fills: &Fills) {
    let img = &page.img;
    let (w, h) = (img.width, img.height);
    let columns: Vec<usize> = (0..w).map(|x| cell_at(x, fills.w, w)).collect();
    let mut odd = vec![false; w * h];
    let mut any = false;
    let mut paper = PaperRows::new(page.paper(), w, h);
    let rgb = |p: u32| [red(p), green(p), blue(p)].map(|v| v as f64);
    for y in 0..h {
        let row = cell_at(y, fills.h, h) * fills.w;
        let (own, least) = (&fills.ground[row..][..fills.w], &fills.least()[row..][..fills.w]);
        if own == least {
            continue;
        }
        paper.load(y);
        for (x, i) in (0..w).zip(y * w..) {
            let (own, least) = (own[columns[x]], least[columns[x]]);
            if own == least || mask[i] != 0 || a.classes[i] != Class::Paper {
                continue;
            }
            let v = rgb(img.px[i]);
            let p: [f64; 3] = std::array::from_fn(|c| (v[c] * 255.0) / (paper.rgb[c][x] as f64).max(1.0));
            let (u, v) = (rgb(own), rgb(least));
            if p[0] + 2.0 * p[1] + p[2] > u[0] + 2.0 * u[1] + u[2] - 4.0 * MIXED {
                continue;
            }
            let along = (0..3).fold(0.0, |s, c| s + (p[c] - u[c]) * (v[c] - u[c]));
            let size = (0..3).fold(0.0, |s, c| s + (v[c] - u[c]) * (v[c] - u[c]));
            let t = clamp(along / size.max(1.0), 0.0, 1.0);
            if length::<3>(std::array::from_fn(|c| p[c] - u[c] - t * (v[c] - u[c]))) >= MIXED {
                odd[i] = true;
                any = true;
            }
        }
    }
    if !any {
        return;
    }
    let beside = |i: usize| [i - 1, i + 1, i - w, i + w];
    let mut front: Vec<usize> = (w..mask.len() - w).filter(|&i| mask[i] != 0 && beside(i).into_iter().any(|j| odd[j])).collect();
    for _ in 0..((5 * w.max(h)) as f64 / 1200.0).ceil() as usize {
        let mut next = Vec::new();
        for &i in &front {
            for j in [i.checked_sub(1), Some(i + 1), i.checked_sub(w), Some(i + w)].into_iter().flatten() {
                if odd.get(j) == Some(&true) {
                    odd[j] = false;
                    mask[j] = 255;
                    next.push(j);
                }
            }
        }
        front = next;
    }
}
