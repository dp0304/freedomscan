//! Unsharp masking of the brightness: edges get steeper without halos and without coloured fringes.
use crate::image::Image;
use crate::num::{blue, green, pack, red, round, smoothstep};
use crate::plane::{luma_plane, min_max, smooth8};

#[derive(Clone, Copy, Debug)]
pub struct Unsharp {
    /// How much of the detail (brightness − blurred brightness) is added.
    pub amount: f64,
    /// σ of the blur, in px.
    pub radius: f64,
    /// Detail smaller than this (levels) is noise and stays as it is; from twice as much on it is sharpened in full.
    pub threshold: f64,
    /// So many levels beyond the darkest and lightest around are allowed.
    pub overshoot: f64,
    /// "Around": within so many pixels; None: the radius, rounded up.
    pub window: Option<usize>,
}

pub fn unsharp_luma(y: &[u8], w: usize, h: usize, o: &Unsharp) -> Vec<u8> {
    if o.amount <= 0.0 || o.radius <= 0.05 {
        return y.to_vec();
    }
    let soft = smooth8(y, w, h, o.radius);
    let t = o.threshold.max(0.0);
    let over = round(o.overshoot.max(0.0)) as i32;
    let window = o.window.unwrap_or(o.radius.ceil() as usize).clamp(1, 4);
    // what detail of −255 … 255 adds
    let core: [i16; 512] = std::array::from_fn(|i| {
        let d = i as f64 - 255.0;
        let g = if t > 0.0 { smoothstep(t, 2.0 * t, d.abs()) } else { 1.0 };
        round(d * g * o.amount) as i16
    });
    let (dark, light) = min_max(y, w, window);
    let around = dark.iter().zip(&light);
    y.iter()
        .zip(&soft)
        .zip(around)
        .map(|((&y, &soft), (&dark, &light))| {
            let v = y as i32 + core[(y as i32 - soft as i32 + 255) as usize & 511] as i32;
            v.max(dark as i32 - over).min(light as i32 + over).clamp(0, 255) as u8
        })
        .collect()
}

pub fn sharpen(img: &Image, o: &Unsharp) -> Image {
    let own = luma_plane(img);
    let sharp = unsharp_luma(&own, img.width, img.height, o);
    // the same change for red, green and blue: the colour stays
    let px = img.px.iter().zip(&own).zip(&sharp).map(|((&p, &own), &sharp)| {
        let d = sharp as i32 - own as i32;
        let add = |v: u32| (v as i32 + d).clamp(0, 255) as u32;
        pack(p, add(red(p)), add(green(p)), add(blue(p)))
    });
    Image::new(img.width, img.height, px.collect())
}
