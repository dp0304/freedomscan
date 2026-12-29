//! Photo HD: an old, small, noisy or much forwarded photo made as good as its own pixels allow. Grain and JPEG blocks are cleaned away
//! (`dct`), soft edges are made steeper without halos, and small pictures are doubled in size with clean edges (`upscale`).
//!
//! Everything is measured first and only what is there is treated: a clean, sharp photo comes back nearly as it was. Nothing is made up:
//! faces, letters and textures that the picture doesn't hold don't appear.
use crate::colour::{clean_colour, colour_of, compose};
use crate::dct::{Coefficients, Grain, JpegGrid, grain_of, jpeg_grid, jpeg_quality, jpeg_steps, shrink};
use crate::image::Image;
use crate::num::{clamp, hypot, round, smoothstep};
use crate::plane::{luma_plane, smooth8};
use crate::sharpen::{Unsharp, unsharp_luma};
use crate::upscale::twice;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Width and height times two; None: for pictures up to 2.5 megapixels.
    pub double: Option<bool>,
    /// Strength of cleaning, 0 (off) … 2; 1: as much as was measured.
    pub denoise: f64,
    /// Strength of sharpening, 0 (off) … 2.
    pub sharpen: f64,
}

impl Default for Options {
    fn default() -> Self {
        Self { double: None, denoise: 1.0, sharpen: 1.0 }
    }
}

pub struct Better {
    pub image: Image,
    /// What was done, in this order.
    pub deblocked: bool,
    pub denoised: bool,
    pub doubled: bool,
    pub sharpened: bool,
    /// Grain: standard deviation of the brightness in even parts (0 … 255). From about 2 one sees it.
    pub noise: f64,
    /// Quality the picture was once saved with as a JPEG; None if there is no trace of it.
    pub quality: Option<u32>,
    /// Softness: standard deviation (px) of the blur of its edges; about 0.5 is sharp, 0: no edges.
    pub blur: f64,
}

/// Grain below the first is left alone (it is hardly seen, and fur or sand looks the same to the measure); from the second on all of it goes.
const NOISE: [f64; 2] = [2.5, 6.0];
/// JPEGs saved better than this show no blocks.
const GOOD_JPEG: u32 = 88;
/// How many standard deviations of the noise, and how much of a JPEG step, are taken for damage.
const PER_NOISE: f64 = 2.3;
const PER_STEP: f64 = 0.42;

pub fn photo_hd(img: &Image, o: &Options) -> Better {
    let (w, h) = (img.width, img.height);
    let double = o.double.unwrap_or((w * h) as f64 <= 2.5e6);
    let scale = if double { 2.0 } else { 1.0 };
    let clean = clamp(o.denoise, 0.0, 2.0);
    let crisp = clamp(o.sharpen, 0.0, 2.0);
    let own = luma_plane(img);
    let grain = grain_of(&own, w, h);
    let grid = jpeg_grid(&own, w, h);
    let quality = jpeg_quality(&own, w, h, if grid.strength > 0.0 { grid } else { JpegGrid { x: 0, y: 0, strength: 0.0 } });
    let worn_by = quality.filter(|&q| clean > 0.0 && q < GOOD_JPEG);
    let part = clean * smoothstep(NOISE[0], NOISE[1], grain.level);
    let denoise = part > 0.05;
    let rounding = worn_by.map(|q| jpeg_steps(q, false));
    let worn = rounding.map_or(0.0, |r| r[9]); // (ripples that remain near print are not sharpened)
    let mut luma = own.clone();
    let mut colour = None;
    if rounding.is_some() || denoise {
        luma = shrink(&own, w, h, &limits(denoise.then_some(&grain), part, rounding, clean), denoise.then_some(&grain.gain), 1.0);
        let worst = worn_by.map(|q| jpeg_steps(q, true));
        // (the grain of the colours is coarser than that of the brightness)
        colour = Some(clean_colour(img, &own, &luma, |plane, w, h, _| {
            let grain = denoise.then(|| grain_of(plane, w, h));
            limits(grain.as_ref(), 1.3 * if denoise { part } else { 0.0 }, worst, 1.3 * clean)
        }));
    } else if double {
        colour = Some(colour_of(img, &own));
    }
    // (what cleaning leaves of the grain is not worth sharpening either)
    let left = grain.level * (1.0 - 0.75 * part.min(1.0));
    let blur = edge_blur(&luma, w, h, left);
    let (mut wide, mut high) = (w, h);
    if double {
        luma = twice(&luma, w, h, left);
        (wide, high) = (2 * w, 2 * h);
    }
    let need = crisp * if double { 1.0 } else { smoothstep(0.7, 1.0, blur) };
    let sharpened = need > 0.05;
    if sharpened {
        // (halos are clamped, so the amount may be large; measured best at a radius a little above the blur)
        let s = 1.2 * scale * blur.max(0.6);
        let unsharp = Unsharp {
            amount: need * clamp(0.7 + 1.5 * (blur - 0.5), 0.7, 2.2),
            radius: clamp(s, 0.9, 8.0),
            threshold: (1.5 * left).max(1.5).max(0.25 * worn),
            overshoot: 2.0,
            window: Some(round(clamp(s, 1.0, 4.0)) as usize),
        };
        luma = unsharp_luma(&luma, wide, high, &unsharp);
    }
    Better {
        image: compose(img, &own, &luma, wide, high, colour.as_ref()),
        deblocked: rounding.is_some(),
        denoised: denoise,
        doubled: double,
        sharpened,
        noise: grain.level,
        quality,
        blur,
    }
}

/// Smallest coefficient worth keeping, from the noise and from what JPEG rounding does.
fn limits(grain: Option<&Grain>, of_noise: f64, rounding: Option<Coefficients>, of_steps: f64) -> Coefficients {
    std::array::from_fn(|k| {
        hypot(grain.map_or(0.0, |g| of_noise * PER_NOISE * g.sigma[k]), rounding.map_or(0.0, |r| of_steps * PER_STEP * r[k]))
    })
}

/// Blur of the edges as the standard deviation of a Gaussian, in pixels: blurring once more (by a known amount) flattens a sharp edge a lot
/// and a soft one hardly.
pub fn edge_blur(y: &[u8], w: usize, h: usize, noise: f64) -> f64 {
    let soft = smooth8(y, w, h, 1.0);
    let least = f64::max(14.0, 7.0 * noise);
    let step = (((w * h) as f64 / 6e5).sqrt().floor() as usize).max(1);
    let mut hist = [0u32; 64];
    let mut n = 0u32;
    let at = |plane: &[u8], i: usize| plane[i] as i32;
    for v in (2..h.saturating_sub(2)).step_by(step) {
        for i in v * w + 2..(v * w + w).saturating_sub(2) {
            // across the steeper direction, at the steepest place of an edge that rises all the way
            let gx = at(y, i + 1) - at(y, i - 1);
            let gy = at(y, i + w) - at(y, i - w);
            let (d, g) = if gx.abs() > gy.abs() { (1, gx) } else { (w, gy) };
            if (g as f64) < least && g as f64 > -least {
                continue;
            }
            let up = if g > 0 { 1 } else { -1 };
            let [a, b, own, c, e] = [i - 2 * d, i - d, i, i + d, i + 2 * d].map(|i| up * at(y, i));
            if b < a || e < c || own - a > up * g || e - own > up * g {
                continue;
            }
            let slope = (up * (at(&soft, i + d) - at(&soft, i - d))).max(1);
            let r = g as f64 / slope as f64;
            let r = r * r;
            // (the difference over two pixels blurs too, by about 0.45 px² for edges this sharp)
            let s = if r > 1.02 { 1.1 * (1.0 / (r - 1.0) - 0.45).max(0.0).sqrt() } else { 7.0 };
            hist[((16.0 * s) as usize).min(63)] += 1;
            n += 1;
        }
    }
    if n < 60 {
        return 0.0;
    }
    let mut sum = 0;
    for (k, count) in hist.iter().enumerate() {
        sum += count;
        if sum as f64 > 0.5 * n as f64 {
            return (k as f64 + 0.5) / 16.0;
        }
    }
    4.0
}
