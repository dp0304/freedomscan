//! The colour of the paper all over a page, told in the short way: on a small copy a max filter takes the ink away, what looks like the
//! paper grows from the blank cells through gradual changes, and the rest is filled in from around. (`paper` looks closer: at print on
//! coloured ground, at pictures, at the light. This one is for steps that only need even light.)
use std::array::from_fn;

use crate::channel::{box_blur, gaussian_blur, percentile};
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{luma, luma_of, median, round};
use crate::paper::PaperRows;
use crate::resample::{channel, fast_downscale};

pub struct Background {
    pub gw: usize,
    pub gh: usize,
    pub rgb: [Vec<f32>; 3],
    /// The colour of the brightest paper.
    pub level: [f64; 3],
}

impl Background {
    /// The paper under every pixel of a page of this size, row by row.
    pub fn rows(&self, w: usize, h: usize) -> PaperRows<'_> {
        PaperRows::of(&self.rgb, self.gw, self.gh, w, h)
    }
}

/// `least`: nothing is darker than this share of the paper's colour, so that large black areas do not turn white (0.4 for a page).
pub fn estimate_background(img: &Image, least: f64) -> Background {
    let small = fast_downscale(img, 320);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let side = w.max(h) as f64;
    let radius = round(side / 100.0).max(2.0);
    let r = radius as usize;
    let light: [Vec<u8>; 3] = from_fn(|c| dilate(&channel(&small, c), w, r, r));
    let mut lumas = vec![0f32; n];
    let mut near = vec![0f32; n];
    for i in 0..n {
        let l = luma(light[0][i] as f64, light[1][i] as f64, light[2][i] as f64);
        lumas[i] = l as f32;
        near[i] = f32::from(u8::from(luma_of(small.px[i]) >= 0.75 * l));
    }
    let bare = box_blur(&near, w, h, r + 1);
    // the paper of the page: the median colour of its brightest cells
    let mut hist = [0u32; 256];
    lumas.iter().for_each(|&l| hist[l as usize] += 1);
    let bright = percentile(&hist, 0.9) as f64;
    let some: Vec<usize> = (0..n).step_by((n / 20_000).max(1)).filter(|&i| lumas[i] as f64 >= bright).collect();
    let level = light
        .each_ref()
        .map(|plane| if some.is_empty() { 255.0 } else { median(&some.iter().map(|&i| plane[i] as f64).collect::<Vec<_>>()).max(1.0) });
    let whole = luma(level[0], level[1], level[2]);
    let colour = |r: f64, b: f64, y: f64| {
        let k = 1.0 / y.max(1.0);
        ((b - y) * k, (r - y) * k)
    };
    let own = colour(level[0], level[2], whole);
    let like: Vec<bool> = (0..n)
        .map(|i| {
            let l = lumas[i] as f64;
            if (bare[i] as f64) < 0.5 || l < 0.45 * whole {
                return false;
            }
            let (cb, cr) = colour(light[0][i] as f64, light[2][i] as f64, l);
            (cb - own.0).abs() + (cr - own.1).abs() <= 0.12
        })
        .collect();
    // light changes slowly; the border of a photo or of a coloured field is a step
    let mut paper = vec![0f32; n];
    let mut open: Vec<usize> = (0..n).filter(|&i| like[i] && lumas[i] as f64 >= 0.97 * whole).collect();
    open.iter().for_each(|&i| paper[i] = 1.0);
    let step = 0.03 * whole;
    while let Some(i) = open.pop() {
        let x = i % w;
        for (there, j) in [(x > 0, i.wrapping_sub(1)), (x + 1 < w, i + 1), (i >= w, i.wrapping_sub(w)), (i + w < n, i + w)] {
            if there && paper[j] == 0.0 && like[j] && (lumas[j] as f64 - lumas[i] as f64).abs() <= step {
                paper[j] = 1.0;
                open.push(j);
            }
        }
    }
    let all = paper.iter().all(|&p| p != 0.0);
    let reach = (3 * r).max(round(side / 8.0) as usize);
    let spread = |plane: &[f32]| box_blur(&box_blur(plane, w, h, reach), w, h, reach);
    let share = if all { Vec::new() } else { spread(&paper) };
    let rgb = from_fn(|c| {
        let (src, level) = (&light[c], level[c]);
        let mut plane: Vec<f32> = src.iter().map(|&v| v as f32).collect();
        if !all {
            let sum = spread(&plane.iter().zip(&paper).map(|(v, p)| v * p).collect::<Vec<_>>());
            for i in 0..n {
                if paper[i] == 0.0 {
                    let near = share[i] as f64;
                    // little paper around: that of the whole page
                    let t = if near > 0.02 { 1.0 } else { near / 0.02 };
                    plane[i] = ((if near > 1e-6 { sum[i] as f64 / near } else { level }) * t + level * (1.0 - t)) as f32;
                }
            }
        }
        let floor = level * least;
        plane.iter_mut().filter(|v| (**v as f64) < floor).for_each(|v| *v = floor as f32);
        gaussian_blur(&plane, w, h, (0.75 * radius).max(1.0))
    });
    Background { gw: w, gh: h, rgb, level }
}
