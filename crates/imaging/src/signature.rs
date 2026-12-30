//! The photo of a signature on paper → its ink on a transparent ground, in one colour, with soft edges and without the specks of the
//! paper.
use std::array::from_fn;

use crate::background::estimate_background;
use crate::channel::{Histogram, histogram, otsu};
use crate::components::{components_of, connected_runs};
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{blue, byte, green, luma, luma_of, median, red, round};

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    /// The brightness, as a share (0 … 255) of the paper's, up to which it is ink; None: it is looked for.
    pub threshold: Option<u8>,
    /// Colour of the ink; None: its own, made darker if it is faded.
    pub ink: Option<[f64; 3]>,
    /// Cut to the signature and so many pixels around it.
    pub trim: Option<usize>,
}

/// The value in the middle of those from `lo` to `hi`.
fn middle_of(hist: &Histogram, lo: usize, hi: usize) -> f64 {
    let some = hist.get(lo..=hi).unwrap_or(&[]);
    let total: u64 = some.iter().map(|&n| n as u64).sum();
    if total == 0 {
        return (lo + hi) as f64 / 2.0;
    }
    let mut sum = 0u64;
    let at = some.iter().position(|&n| {
        sum += n as u64;
        2 * sum >= total
    });
    (lo + at.unwrap_or(hi - lo)) as f64
}

pub fn signature(img: &Image, o: &Options) -> Image {
    let (w, h) = (img.width, img.height);
    let n = w * h;
    let paper = estimate_background(img, 0.4);
    let mut own = Vec::with_capacity(n);
    let mut rows = paper.rows(w, h);
    for (y, row) in img.px.chunks_exact(w).enumerate() {
        rows.load(y);
        let [r, g, b] = &rows.rgb;
        own.extend(row.iter().enumerate().map(|(x, &p)| {
            let light = luma(r[x] as f64, g[x] as f64, b[x] as f64);
            ((255.0 * luma_of(p)) / light.max(1.0)) as u8
        }));
    }
    let hist = histogram(&own, None);
    let cut = o.threshold.map_or_else(|| otsu(&hist), usize::from);
    let (ink, blank) = (middle_of(&hist, 0, cut), middle_of(&hist, (cut + 1).min(255), 255));
    let lo = (ink + cut as f64) / 2.0;
    let hi = (cut as f64 + (blank - cut as f64) * 0.6).max(lo + 1.0);
    let covers: [f64; 256] = from_fn(|v| {
        let v = v as f64;
        if v <= lo {
            1.0
        } else if v >= hi {
            0.0
        } else {
            (hi - v) / (hi - lo)
        }
    });
    let covered = |i: usize| covers[own[i] as usize] as f32 as f64;
    // specks go; what is large enough stays, and two pixels around it
    let core: Vec<u8> = own.iter().map(|&v| u8::from(covers[v as usize] >= 0.5)).collect();
    let marks = components_of(&connected_runs(&core, w, h, true), w, h);
    let least = round(1e-5 * n as f64).max(4.0);
    let kept: Vec<u8> = marks.labels.iter().map(|&l| u8::from(l > 0 && marks.area[l as usize] as f64 >= least)).collect();
    let near = dilate(&kept, w, 2, 2);
    let colour = o.ink.unwrap_or_else(|| {
        let mut seen: [Vec<f64>; 3] = Default::default();
        let step = (n / 400_000).max(1);
        for y in 0..h {
            rows.load(y);
            for x in (0..w).step_by(step) {
                let i = y * w + x;
                if kept[i] == 0 || covered(i) < 0.9 {
                    continue;
                }
                let p = img.px[i];
                for (c, v) in [red(p), green(p), blue(p)].into_iter().enumerate() {
                    seen[c].push(((v as f64 * 255.0) / (rows.rgb[c][x] as f64).max(1.0)).min(255.0));
                }
            }
        }
        if seen[0].is_empty() {
            return [20.0, 20.0, 25.0];
        }
        let c = seen.map(|v| median(&v));
        let l = luma(c[0], c[1], c[2]);
        if l > 80.0 { c.map(|v| (v * 80.0) / l) } else { c }
    });
    let [r, g, b] = colour.map(byte);
    let px = (0..n).map(|i| u32::from_le_bytes([r, g, b, if near[i] != 0 { byte(covered(i) * 255.0) } else { 0 }]));
    let result = Image::new(w, h, px.collect());
    match o.trim {
        Some(padding) => trim_transparent(result, padding),
        None => result,
    }
}

/// Without the rows and columns around it that nothing is in, but for `padding` pixels.
pub fn trim_transparent(img: Image, padding: usize) -> Image {
    let (w, h) = (img.width, img.height);
    let seen = |p: &u32| p >> 24 != 0;
    let (mut x0, mut x1) = (w, 0);
    let (mut y0, mut y1) = (h, 0);
    for (y, row) in img.px.chunks_exact(w).enumerate() {
        if let Some(first) = row.iter().position(seen) {
            x0 = x0.min(first);
            x1 = x1.max(row.iter().rposition(seen).unwrap_or(first) + 1);
            y0 = y0.min(y);
            y1 = y + 1;
        }
    }
    if x1 == 0 {
        return img;
    }
    let (x0, y0) = (x0.saturating_sub(padding), y0.saturating_sub(padding));
    let (x1, y1) = ((x1 + padding).min(w), (y1 + padding).min(h));
    Image::new(x1 - x0, y1 - y0, (y0..y1).flat_map(|y| &img.px[y * w + x0..y * w + x1]).copied().collect())
}
