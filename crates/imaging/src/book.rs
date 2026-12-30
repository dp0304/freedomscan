//! Books: the fold between two pages, and the shadow in it.
use std::array::from_fn;

use crate::channel::box_blur;
use crate::image::Image;
use crate::num::{blue, byte, clamp, green, luma, luma_of, median, red, round};
use crate::resample::fast_downscale;
use crate::sort;

/// The column between two pages, and how clearly it was found (0 … 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Gutter {
    pub x: f64,
    pub confidence: f64,
}

/// The gutter of an open book: the column between 30 % and 70 % of the width that is darkest (shadow) and emptiest (no text), rather in the
/// middle.
pub fn find_gutter(img: &Image) -> Gutter {
    let small = fast_downscale(img, 600);
    let (w, h) = (small.width, small.height);
    if w < 3 {
        return Gutter { x: round(img.width as f64 / 2.0), confidence: 0.0 };
    }
    let first = (h as f64 * 0.05).floor() as usize;
    let last = ((h as f64 * 0.95).ceil() as usize).max(first + 1);
    let lumas: Vec<f32> = small.px.iter().map(|&p| luma_of(p) as f32).collect();
    let (mut light, mut ink) = (vec![0f32; w], vec![0f32; w]);
    for row in lumas.chunks_exact(w).take(last).skip(first) {
        for x in 1..w - 1 {
            light[x] = (light[x] as f64 + row[x] as f64) as f32;
            ink[x] = (ink[x] as f64 + (row[x + 1] as f64 - row[x - 1] as f64).abs()) as f32;
        }
    }
    let rows = (last - first) as f64;
    light.iter_mut().chain(&mut ink).for_each(|v| *v = (*v as f64 / rows) as f32);
    light[0] = light[1];
    light[w - 1] = light[w - 2];
    let width = w as f64;
    let light = box_blur(&light, w, 1, round(width * 0.01).max(1.0) as usize);
    let ink = box_blur(&ink, w, 1, round(width * 0.02).max(2.0) as usize);
    let (a, b) = ((width * 0.3).floor() as usize, (width * 0.7).ceil() as usize);
    let (mut least, mut most, mut full) = (f64::INFINITY, f64::NEG_INFINITY, 1e-6f64);
    for x in a..b {
        least = least.min(light[x] as f64);
        most = most.max(light[x] as f64);
        full = full.max(ink[x] as f64);
    }
    let range = (most - least).max(1e-6);
    let (mut best, mut most_so_far) = ((a + b) / 2, f64::NEG_INFINITY);
    for x in a..b {
        let shadow = (most - light[x] as f64) / range;
        let empty = 1.0 - ink[x] as f64 / full;
        let middle = 1.0 - (x as f64 - width / 2.0).abs() / (0.2 * width);
        let score = 0.5 * shadow + 0.35 * empty + 0.15 * middle;
        if score > most_so_far {
            (best, most_so_far) = (x, score);
        }
    }
    // (a valley 30 levels deep is a clear one)
    let depth = (range / 30.0).min(1.0);
    let empty = 1.0 - ink[best] as f64 / full;
    let confidence = (0.6 * depth + 0.4 * empty).clamp(0.0, 1.0);
    Gutter { x: round((best as f64 + 0.5) / (width / img.width as f64)), confidence }
}

/// Lifts the shadow in the fold, and other shading that runs down the page, to the tone of the paper: in each column the paper is the 85th
/// percentile of the rows (text covers far less than 15 % of a column), and darker columns get a gain of up to `most`. Cream paper stays cream.
/// Columns much darker than paper (the table beside the book) stay as they are. None: there is nothing to lift.
pub fn without_gutter_shadow(img: &Image, most: f64) -> Option<Image> {
    let small = fast_downscale(img, 640);
    let (w, h) = (small.width, small.height);
    let first = (h as f64 * 0.04).floor() as usize;
    let last = ((h as f64 * 0.96).ceil() as usize).max(first + 1);
    let target = ((last - first) as f64 * 0.85).floor() as u32;
    let mut hist = vec![[[0u32; 256]; 3]; w];
    for row in small.px.chunks_exact(w).take(last).skip(first) {
        for (hist, &p) in hist.iter_mut().zip(row) {
            hist[0][red(p) as usize] += 1;
            hist[1][green(p) as usize] += 1;
            hist[2][blue(p) as usize] += 1;
        }
    }
    let level = |hist: &[u32; 256]| {
        let mut sum = 0;
        hist.iter()
            .position(|n| {
                sum += n;
                sum > target
            })
            .unwrap_or(255) as f32
    };
    let r = round(w as f64 / 300.0).max(1.0) as usize;
    let paper: [Vec<f32>; 3] = from_fn(|c| box_blur(&hist.iter().map(|h| level(&h[c])).collect::<Vec<_>>(), w, 1, r));
    let lumas: Vec<f32> = (0..w).map(|x| luma(paper[0][x] as f64, paper[1][x] as f64, paper[2][x] as f64) as f32).collect();
    let mut sorted = lumas.clone();
    sort::floats(&mut sorted);
    let bright = sorted[(w as f64 * 0.9).floor() as usize] as f64;
    let own: [f64; 3] = from_fn(|c| {
        let v: Vec<f64> = (0..w).filter(|&x| lumas[x] as f64 >= bright * 0.97).map(|x| paper[c][x] as f64).collect();
        if v.is_empty() { 255.0 } else { median(&v) }
    });
    let mut any = false;
    let gains: [Vec<f32>; 3] = from_fn(|c| {
        let gain =
            |x: usize| if lumas[x] as f64 >= 0.3 * bright { most.min((own[c] / (paper[c][x] as f64).max(1.0)).max(1.0)) } else { 1.0 };
        let gains = (0..w).map(gain).inspect(|g| any |= *g > 1.02).map(|g| g as f32).collect::<Vec<_>>();
        // (a soft change to what lies beside the book)
        let soft = box_blur(&gains, w, 1, 1);
        (0..img.width)
            .map(|x| {
                let u = clamp(((x as f64 + 0.5) * w as f64) / img.width as f64 - 0.5, 0.0, w as f64 - 1.0);
                let i = u as usize;
                let (a, b) = (soft[i] as f64, soft[(i + 1).min(w - 1)] as f64);
                (a + (b - a) * (u - i as f64)) as f32
            })
            .collect()
    });
    if !any {
        return None;
    }
    let [r, g, b] = &gains;
    let mut px = Vec::with_capacity(img.px.len());
    for row in img.px.chunks_exact(img.width) {
        px.extend(row.iter().zip(r).zip(g).zip(b).map(|(((&p, &r), &g), &b)| {
            let lit = |v: u32, gain: f32| byte(v as f64 * gain as f64) as u32;
            (p & 0xff00_0000) | lit(blue(p), b) << 16 | lit(green(p), g) << 8 | lit(red(p), r)
        }));
    }
    Some(Image::new(img.width, img.height, px))
}
