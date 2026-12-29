//! The paper under a finger: what lies right beside it goes on there, with its grain. And the shadow that the finger throws on the paper
//! around it is lifted, along a hard edge as well as a soft one; print in it keeps its contrast.
use crate::channel::box_blur;
use crate::fingers::{Fingers, PaperAround, Rect, detect_fingers, finger_side, opened};
use crate::image::Image;
use crate::morph::{dilate, erode};
use crate::num::{blue, byte, clamp, green, luma, luma_of, median, pack, red, round};
use crate::paper::PaperModel;
use crate::plane::floats;
use crate::pullpush::fill_unknown;
use crate::resample::{channel, fast_downscale};

/// Shadows are lifted this far around a finger (share of the longer side) …
const SHADOW: f64 = 0.04;
/// … where the paper beyond is up to this many times as light. What is darker than that is print.
const DARKEST: f64 = 1.6;
/// Ink is darker than this share of the paper around it.
const INK: f64 = 0.88;
/// Strokes of print are no thicker than twice this (pixels of the reduced page).
const STROKE: usize = 3;

/// A reduced page: its size, and what one pixel of the page is to one of its own.
#[derive(Clone, Copy)]
pub struct Reduced {
    pub w: usize,
    pub h: usize,
    pub sx: f64,
    pub sy: f64,
}

impl Reduced {
    /// Where a pixel of the page lies on it.
    fn place(&self, x: usize, y: usize) -> (f64, f64) {
        let at = |v: usize, s: f64, n: usize| ((v as f64 + 0.5) * s - 0.5).max(0.0).min(n as f64 - 1.0);
        (at(x, self.sx, self.w), at(y, self.sy, self.h))
    }
}

/// What the four cells around a pixel of the page have there.
struct Cells {
    at: [usize; 4],
    fx: f64,
    fy: f64,
}

impl Cells {
    fn new(by: Reduced, x: usize, y: usize) -> Self {
        let (u, v) = by.place(x, y);
        let (x0, y0) = (u as usize, v as usize);
        let right = usize::from(x0 + 1 < by.w);
        let below = if y0 + 1 < by.h { by.w } else { 0 };
        let a = y0 * by.w + x0;
        Self { at: [a, a + right, a + below, a + below + right], fx: u - x0 as f64, fy: v - y0 as f64 }
    }

    fn blend(&self, of: impl Fn(usize) -> f32) -> f32 {
        let [a, b, c, d] = self.at.map(|i| of(i) as f64);
        let (fx, fy) = (self.fx, self.fy);
        ((a * (1.0 - fx) + b * fx) * (1.0 - fy) + (c * (1.0 - fx) + d * fx) * fy) as f32
    }

    fn colour(&self, plane: &[[f32; 3]]) -> [f32; 3] {
        std::array::from_fn(|c| self.blend(|i| plane[i][c]))
    }
}

/// What a plane over the reduced page has at the pixel (x, y) of the page.
pub fn between(plane: &[f32], by: Reduced, x: usize, y: usize) -> f32 {
    Cells::new(by, x, y).blend(|i| plane[i])
}

fn luma_at(c: [f32; 3]) -> f64 {
    luma(c[0] as f64, c[1] as f64, c[2] as f64)
}

/// Every channel closed over what is not hidden: strokes are gone, the edge of a shadow stays where it is.
fn light_on(small: &Image, hidden: &[u8]) -> Vec<[f32; 3]> {
    let w = small.width;
    let planes: [Vec<u8>; 3] = std::array::from_fn(|c| {
        let mut plane = channel(small, c);
        plane.iter_mut().zip(hidden).filter(|(_, h)| **h != 0).for_each(|(v, _)| *v = 0);
        let mut wide = dilate(&plane, w, STROKE, STROKE);
        wide.iter_mut().filter(|v| **v == 0).for_each(|v| *v = 255); // where all is hidden, nothing is known
        erode(&wide, w, STROKE, STROKE)
    });
    (0..hidden.len()).map(|i| planes.each_ref().map(|plane| plane[i] as f32)).collect()
}

/// A shaded row or column of a table is no shadow: where one comes into the ring around a finger (even for `reach` pixels before it), `lit`
/// gets its colour there, as far as nothing lighter lies in between.
fn fields_go_on(lit: &mut [[f32; 3]], light: &[[f32; 3]], ring: &[u8], hidden: &[u8], w: usize, h: usize, reach: usize) {
    let lumas: Vec<f32> = light.iter().map(|&c| luma_at(c) as f32).collect();
    let mut field = lit.to_vec();
    let mut found = vec![0u8; w * h];
    // Along a line of `length` pixels, `step` apart, from `at` on. `from` lies outside of the ring, the next one in it.
    let mut along = |at: usize, step: isize, length: usize| {
        let place = |k: usize| (at as isize + k as isize * step) as usize;
        for from in reach - 1..length.saturating_sub(1) {
            if ring[place(from)] != 0 || ring[place(from + 1)] == 0 {
                continue;
            }
            let (mut low, mut high, mut mean) = (f64::INFINITY, 0f64, [0.0; 3]);
            for k in from + 1 - reach..=from {
                let i = place(k);
                let l = lumas[i] as f64;
                low = if ring[i] != 0 { 0.0 } else { low.min(l) };
                high = high.max(l);
                for (m, v) in mean.iter_mut().zip(light[i]) {
                    *m += v as f64 / reach as f64;
                }
            }
            if high > 1.04 * low {
                continue;
            }
            let level = luma(mean[0], mean[1], mean[2]);
            for i in (from + 1..length).map(place) {
                if ring[i] == 0 || hidden[i] != 0 || lumas[i] as f64 > 1.04 * level {
                    break;
                }
                if level >= 0.97 * luma_at(lit[i]) || level >= luma_at(field[i]) {
                    continue;
                }
                found[i] = 1;
                field[i] = mean.map(|v| v as f32);
            }
        }
    };
    for y in 0..h {
        along(y * w, 1, w);
        along(y * w + w - 1, -1, w);
    }
    for x in 0..w {
        along(x, w as isize, h);
        along((h - 1) * w + x, -(w as isize), h);
    }
    // What is only a line or two wide is a part of a long shadow that happens to be even.
    for (i, _) in opened(&found, w, h, 2).iter().enumerate().filter(|(_, v)| **v != 0) {
        lit[i] = field[i];
    }
}

/// What lies around the fingers, in the reduced picture of the page.
struct Around {
    by: Reduced,
    /// How much lighter the page has to be made …
    gain: Vec<[f32; 3]>,
    light: Vec<[f32; 3]>,
    /// … and whether that is the same all around.
    even: Vec<bool>,
    /// The colour of the paper, also where a finger is.
    fill: Vec<[f32; 3]>,
    /// 1 on a finger and right beside it, where its blurred edge is mixed into the paper; falling to 0.
    soft: Vec<f32>,
    /// So far from a finger its shadow is lifted.
    reach: usize,
}

impl Around {
    fn look(img: &Image, mask: &[u8], page: &PaperModel, side: usize) -> Self {
        let small = fast_downscale(img, side);
        let (w, h) = (small.width, small.height);
        let by = Reduced { w, h, sx: w as f64 / img.width as f64, sy: h as f64 / img.height as f64 };
        let n = w * h;
        let mut hidden = Vec::with_capacity(n);
        let columns: Vec<usize> = (0..w).map(|x| (((x as f64 + 0.5) / by.sx) as usize).min(img.width - 1)).collect();
        for y in 0..h {
            let row = &mask[(((y as f64 + 0.5) / by.sy) as usize).min(img.height - 1) * img.width..][..img.width];
            hidden.extend(columns.iter().map(|&x| u8::from(row[x] != 0)));
        }
        let reach = round(SHADOW * w.max(h) as f64).max(3.0) as usize;
        let ring = dilate(&hidden, w, reach, reach);
        let mut light = light_on(&small, &hidden);
        let around = PaperAround::new(page, img.width, img.height);
        let mut paper: Vec<u8> = (0..n)
            .map(|i| {
                let p = small.px[i];
                let bare = hidden[i] == 0 && luma_of(p) >= INK * luma_at(light[i]);
                u8::from(bare && around.is_like((i % w) as f64 / by.sx, (i / w) as f64 / by.sy, p))
            })
            .collect();
        let beyond: Vec<u8> = paper.iter().zip(&ring).map(|(&p, &r)| u8::from(p != 0 && r == 0)).collect();
        let mut lit = light.clone(); // the paper beyond the shadow, going on into it
        fill_unknown(&mut lit, &beyond, w, h);
        fields_go_on(&mut lit, &light, &ring, &hidden, w, h, reach);
        fill_unknown(&mut light, &hidden.iter().map(|v| 1 - v).collect::<Vec<_>>(), w, h);

        let mut gain = vec![[1f32; 3]; n];
        let near = box_blur(&floats(&paper), w, h, 4);
        let mut steps = vec![0u8; n];
        for i in (0..n).filter(|&i| ring[i] != 0) {
            let k = luma_at(lit[i]) / luma_at(light[i]).max(1.0);
            if k > DARKEST {
                paper[i] = 0;
            }
            // Where no paper is near (a coloured field), nothing tells.
            let t = clamp((k - 1.005) / 0.015, 0.0, 1.0).min(((DARKEST + 0.1 - k) / 0.1).max(0.0)) * (near[i] as f64 / 0.15).min(1.0);
            gain[i] = std::array::from_fn(|c| {
                (1.0 + t * (clamp(lit[i][c] as f64 / (light[i][c] as f64).max(1.0), 1.0, DARKEST + 0.1) - 1.0)) as f32
            });
            steps[i] = (100.0 * (gain[i][1] as f64 - 1.0)) as u8;
        }
        let (most, least) = (dilate(&steps, w, 1, 1), erode(&steps, w, 1, 1));
        let even = most.iter().zip(&least).map(|(a, b)| a - b <= 1).collect();

        // The paper right beside the finger, less its shadow: further off it can have another colour.
        let rim = dilate(&hidden, w, 2, 2);
        paper.iter_mut().zip(&rim).filter(|(_, r)| **r != 0).for_each(|(p, _)| *p = 0);
        let mut fill = vec![[0f32; 3]; n];
        let share = box_blur(&floats(&paper), w, h, 1);
        for c in 0..3 {
            let own: Vec<f32> =
                (0..n).map(|i| (paper[i] as f64 * ((small.px[i] >> (8 * c)) & 255) as f64 * gain[i][c] as f64) as f32).collect();
            let sum = box_blur(&own, w, h, 1);
            for i in (0..n).filter(|&i| paper[i] != 0) {
                fill[i][c] = (sum[i] as f64 / share[i] as f64) as f32;
            }
        }
        if !fill_unknown(&mut fill, &paper, w, h) {
            fill.copy_from_slice(&lit);
        }
        Self { by, gain, light, even, fill, soft: box_blur(&floats(&rim), w, h, 2), reach }
    }

    /// The gain for a pixel of the page. It jumps at the edge of a hard shadow, where the reduced page has a pixel that is half of each: there
    /// it is that of the pixels around that are as light as this one.
    fn lift(&self, x: usize, y: usize, luma: f64) -> [f32; 3] {
        let Reduced { w, h, .. } = self.by;
        let (u, v) = self.by.place(x, y);
        let (cx, cy) = (round(u) as usize, round(v) as usize);
        if self.even[cy * w + cx] {
            return Cells::new(self.by, x, y).colour(&self.gain);
        }
        let (mut sum, mut all) = (0.0, [0.0; 3]);
        for j in cy.saturating_sub(1)..(cy + 2).min(h) {
            for i in cx.saturating_sub(1)..(cx + 2).min(w) {
                let p = j * w + i;
                let l = luma_at(self.light[p]).max(1.0);
                let off = (luma - l) / (0.04 * l);
                let alike = 1.0 / (1.0 + off * off);
                let k = (1.6 - (u - i as f64).abs()) * (1.6 - (v - j as f64).abs()) * alike * alike;
                sum += k;
                for (a, g) in all.iter_mut().zip(self.gain[p]) {
                    *a += k * g as f64;
                }
            }
        }
        all.map(|a| (a / sum) as f32)
    }

    /// What the paper around a finger has beyond its smooth colour, in square tiles without print. As tiles, because pixel by pixel it would
    /// be finer than the grain of a photo is.
    fn grain(&self, img: &Image, area: &Rect, tile: usize) -> Vec<Vec<[f32; 3]>> {
        let (width, height) = (img.width, img.height);
        let pad = round(SHADOW * img.long_side() as f64).max(6.0);
        let clean = |x0: usize, y0: usize| {
            let mut one = Vec::with_capacity(tile * tile);
            for k in 0..tile * tile {
                let (x, y) = (x0 + k % tile, y0 + k / tile);
                let cells = Cells::new(self.by, x, y);
                if cells.blend(|i| self.soft[i]) > 0.0 {
                    return None;
                }
                let p = img.px[y * width + x];
                let (fill, gain) = (cells.colour(&self.fill), self.lift(x, y, luma_of(p)));
                let mut own = [0f32; 3];
                for (c, (own, v)) in own.iter_mut().zip([red(p), green(p), blue(p)]).enumerate() {
                    let v = v as f64 * gain[c] as f64 - fill[c] as f64;
                    if v.abs() > 14.0 {
                        return None; // more than that is ink
                    }
                    *own = v as f32;
                }
                one.push(own);
            }
            Some(one)
        };
        let from = |at: f64| (at - pad).floor().max(0.0) as usize;
        let to = |at: f64, size: usize| (at + pad).min(size as f64);
        let (right, bottom) = (to(area.x + area.width, width), to(area.y + area.height, height));
        let mut tiles = Vec::new();
        for y in (from(area.y)..).step_by(tile / 2).take_while(|&y| (y + tile) as f64 <= bottom) {
            tiles.extend((from(area.x)..).step_by(tile / 2).take_while(|&x| (x + tile) as f64 <= right).filter_map(|x| clean(x, y)));
        }
        // The quieter half: pale print can lie in the others.
        let power: Vec<f64> = tiles.iter().map(|t| t.iter().flatten().fold(0.0, |s, &q| s + q as f64 * q as f64)).collect();
        let middle = median(&power);
        tiles.into_iter().zip(power).filter(|(_, p)| *p <= middle).map(|(t, _)| t).collect()
    }
}

/// An even mix of numbers, always the same one for a place.
fn scatter(x: usize, y: usize) -> usize {
    let v = (x as u32 + 1).wrapping_mul(0x9e37_79b1) ^ (y as u32 + 1).wrapping_mul(0x85eb_ca77);
    ((v ^ (v >> 15)).wrapping_mul(0x2c1b_3c6d) >> 8) as usize
}

/// A page without the fingers that hold it at the edges; None when there are none. The paper right beside a finger goes on in its place, with
/// its grain, and the shadow it throws on the paper around it is lifted; print in the shadow keeps its contrast, shaded rows and columns of a
/// table stay shaded. What is under the finger cannot be recovered.
pub fn remove_fingers(img: &Image, page: &PaperModel) -> Option<Image> {
    detect_fingers(img, page).map(|fingers| uncover(img, &fingers, page))
}

/// The page without these fingers.
pub fn uncover(img: &Image, fingers: &Fingers, page: &PaperModel) -> Image {
    let (width, height) = (img.width, img.height);
    let around = Around::look(img, &fingers.mask, page, round(1.28 * finger_side(width, height)) as usize);
    let mut out = img.clone();
    let mut done = vec![false; width * height];
    let pad = ((around.reach + 1) as f64 / around.by.sx.min(around.by.sy)).ceil();
    for area in &fingers.boxes {
        let mut tile = 16;
        let mut grain = around.grain(img, area, tile);
        if grain.len() < 6 {
            tile = 8;
            grain = around.grain(img, area, tile);
        }
        let from = |at: f64| (at - pad).floor().max(0.0) as usize;
        let to = |at: f64, size: usize| ((at + pad).ceil() as usize).min(size);
        for y in from(area.y)..to(area.y + area.height, height) {
            for x in from(area.x)..to(area.x + area.width, width) {
                let i = y * width + x;
                if std::mem::replace(&mut done[i], true) {
                    continue;
                }
                let p = img.px[i];
                let gain = around.lift(x, y, luma_of(p));
                let own = [red(p) as f64 * gain[0] as f64, green(p) as f64 * gain[1] as f64, blue(p) as f64 * gain[2] as f64];
                let cells = Cells::new(around.by, x, y);
                let soft = cells.blend(|i| around.soft[i]);
                let mut rgb = own;
                if soft > 0.0 {
                    let fill = cells.colour(&around.fill);
                    // Right beside the finger the paper is filled in as well, but not the print.
                    let pale = clamp((luma(own[0], own[1], own[2]) / luma_at(fill).max(1.0) - 0.8) / 0.06, 0.0, 1.0);
                    let a = (fingers.mask[i] as f64 / 255.0).max((soft as f64).min(1.0) * pale);
                    let at = (!grain.is_empty()).then(|| {
                        let tiles = &grain[scatter(x / tile, y / tile) % grain.len()];
                        tiles[(y % tile) * tile + x % tile]
                    });
                    rgb = std::array::from_fn(|c| own[c] * (1.0 - a) + (fill[c] as f64 + at.map_or(0.0, |g| g[c] as f64)) * a);
                }
                let [r, g, b] = rgb.map(|v| byte(v) as u32);
                out.px[i] = pack(p, r, g, b);
            }
        }
    }
    out
}
