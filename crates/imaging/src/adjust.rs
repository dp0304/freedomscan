//! Changes made by hand with sliders: brightness, contrast, saturation, sharpness.
use std::array::from_fn;

use crate::image::Image;
use crate::num::{blue, clamp, green, pack, red, round};
use crate::sharpen::{Unsharp, sharpen};

/// From −1 to 1 each, 0 leaves things as they are; sharpness from 0 to 1.
#[derive(Clone, Copy, Debug, Default)]
pub struct Sliders {
    /// A gamma curve: black and white stay, the tones between them move.
    pub brightness: f64,
    /// A curve in the shape of an S around the middle grey; what is less than 0 flattens.
    pub contrast: f64,
    /// −1 is grey, 1 twice the colour.
    pub saturation: f64,
    pub sharpness: f64,
}

/// What brightness and contrast make of each value.
pub fn adjustment_curve(brightness: f64, contrast: f64) -> [u8; 256] {
    let c = clamp(contrast, -1.0, 1.0);
    let gamma = libm::pow(2.0, -clamp(brightness, -1.0, 1.0));
    let k = 2.0 + 10.0 * c;
    let logistic = |x: f64| 1.0 / (1.0 + libm::exp(x));
    let (s0, s1) = (logistic(k * 0.5), logistic(-k * 0.5));
    from_fn(|v| {
        let mut t = libm::pow(v as f64 / 255.0, gamma);
        if c > 0.0 {
            let s = (logistic(-k * (t - 0.5)) - s0) / (s1 - s0);
            t += (s - t) * (c * 1.5).min(1.0);
        } else if c < 0.0 {
            t = 0.5 + (t - 0.5) * (1.0 + 0.75 * c);
        }
        round(clamp(t, 0.0, 1.0) * 255.0) as u8
    })
}

pub fn adjust(img: &Image, o: &Sliders) -> Image {
    let saturation = clamp(o.saturation, -1.0, 1.0);
    let sharpness = clamp(o.sharpness, 0.0, 1.0);
    let mut out = img.clone();
    if o.brightness != 0.0 || o.contrast != 0.0 || saturation != 0.0 {
        let lut = adjustment_curve(o.brightness, o.contrast).map(i32::from);
        let k = round((1.0 + saturation) * 256.0) as i32;
        for p in &mut out.px {
            let [r, g, b] = [red(*p), green(*p), blue(*p)].map(|v| lut[v as usize]);
            let y = (77 * r + 150 * g + 29 * b + 128) >> 8;
            let far = |v: i32| (y + (((v - y) * k + 128) >> 8)).clamp(0, 255) as u32;
            *p = pack(*p, far(r), far(g), far(b));
        }
    }
    if sharpness > 0.0 {
        let radius = clamp(0.55 + 0.25 * (img.long_side() as f64 / 1000.0), 0.8, 1.6);
        out = sharpen(&out, &Unsharp { amount: 1.6 * sharpness, radius, threshold: 2.0, overshoot: 2.0 + 4.0 * sharpness, window: None });
    }
    out
}
