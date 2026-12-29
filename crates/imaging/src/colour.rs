//! Brightness and colour apart, and put together again: cleaning and sharpening work on the brightness, the colour follows it.
use crate::channel::box_blur;
use crate::dct::{Coefficients, shrink};
use crate::image::Image;
use crate::num::{blue, byte, clamp, green, pack, red, smoothstep};
use crate::plane::floats;

/// Colour differences, at the size of the picture or `half` of it, with the brightness there.
pub struct Colour {
    pub blue: Vec<u8>,
    pub red: Vec<u8>,
    pub guide: Vec<u8>,
    pub w: usize,
    pub h: usize,
    pub half: bool,
}

/// As it is. `luma`: the brightness of the picture.
pub fn colour_of(img: &Image, luma: &[u8]) -> Colour {
    let of = |channel: fn(u32) -> u32, scale: f64| -> Vec<u8> {
        img.px.iter().zip(luma).map(|(&p, &y)| (256.0 * (channel(p) as f64 - y as f64) / scale + 128.5) as u8).collect()
    };
    // 454 / 256 = 1.773, 359 / 256 = 1.402
    Colour { blue: of(blue, 454.0), red: of(red, 359.0), guide: luma.to_vec(), w: img.width, h: img.height, half: false }
}

/// At half the size, without its grain and blocks: what is smaller than `limits` says of a plane (`true`: the red one). `clean`: the
/// brightness without them.
pub fn clean_colour(img: &Image, luma: &[u8], clean: &[u8], limits: impl Fn(&[u8], usize, usize, bool) -> Coefficients) -> Colour {
    let (wide, high) = (img.width, img.height);
    let (w, h) = (wide.div_ceil(2), high.div_ceil(2));
    let (mut b, mut r, mut guide) = (Vec::with_capacity(w * h), Vec::with_capacity(w * h), Vec::with_capacity(w * h));
    for y in 0..h {
        let (top, low) = (2 * y * wide, (2 * y + 1).min(high - 1) * wide);
        let rows = |v: usize| v..v + wide;
        let (p, q) = (&img.px[rows(top)], &img.px[rows(low)]);
        let (yp, yq) = (&luma[rows(top)], &luma[rows(low)]);
        let (cp, cq) = (&clean[rows(top)], &clean[rows(low)]);
        for x in 0..w {
            let (u, v) = (2 * x, (2 * x + 1).min(wide - 1));
            let four = [p[u], p[v], q[u], q[v]];
            let l = 64 * (yp[u] as i32 + yp[v] as i32 + yq[u] as i32 + yq[v] as i32);
            let of = |channel: fn(u32) -> u32| 64 * four.iter().map(|&p| channel(p)).sum::<u32>() as i32 - l;
            b.push((of(blue) as f64 / 454.0 + 128.5) as u8);
            r.push((of(red) as f64 / 359.0 + 128.5) as u8);
            guide.push(((cp[u] as u32 + cp[v] as u32 + cq[u] as u32 + cq[v] as u32 + 2) >> 2) as u8);
        }
    }
    let less = |plane: &[u8], is_red: bool| shrink(plane, w, h, &limits(plane, w, h, is_red), None, 1.0);
    Colour { blue: less(&b, false), red: less(&r, true), guide, w, h, half: true }
}

/// Mean and variance of the brightness in 5 × 5 samples.
struct Around {
    mean: Vec<f32>,
    vary: Vec<f32>,
}

/// The colour is known at a lower resolution only (JPEG stores it at half, and blurred), where print and paper are mixed: a red letter
/// would come out brown with a pink fringe. But colour changes together with brightness there, and that tells what it is on either side of
/// an edge. Where such a line explains the colours it is taken as it is; where it doesn't (or the samples are not `worn`), it only adds
/// to the sample. The two planes that come back: colour = the first + the second · brightness, around each sample.
fn lines_of(c: &[u8], guide: &[u8], g: &Around, w: usize, h: usize, worn: bool) -> [Vec<f32>; 2] {
    let around = |v: &[f32]| box_blur(v, w, h, 2);
    let mean = around(&floats(c));
    let square = around(&c.iter().map(|&c| c as f32 * c as f32).collect::<Vec<_>>());
    let cross = around(&c.iter().zip(guide).map(|(&c, &g)| c as f32 * g as f32).collect::<Vec<_>>());
    let n = w * h;
    let (mut at, mut slope) = (vec![0f32; n], vec![0f32; n]);
    for i in 0..n {
        let (m, l, vary) = (mean[i] as f64, g.mean[i] as f64, g.vary[i] as f64);
        let (own, light) = (c[i] as f64, guide[i] as f64);
        let both = cross[i] as f64 - m * l;
        let a = clamp(both / (vary + 40.0), -0.8, 0.8);
        let fits = if worn { smoothstep(0.25, 0.65, (both * both) / ((vary + 40.0) * (square[i] as f64 - m * m + 1.0))) } else { 0.0 };
        slope[i] = a as f32;
        at[i] = (own - a * light + fits * (m - own - a * (l - light)) - 128.0) as f32;
    }
    if worn { [box_blur(&at, w, h, 1), box_blur(&slope, w, h, 1)] } else { [at, slope] }
}

/// A picture of `width` × `height` with that brightness (`clean`) and the colour of `img` (`luma`: the brightness this has). Without a
/// colour of its own, which needs the same size, each pixel changes by the difference.
pub fn compose(img: &Image, luma: &[u8], clean: &[u8], width: usize, height: usize, colour: Option<&Colour>) -> Image {
    let Some(c) = colour else {
        let less = |v: u32, d: i32| (v as i32 + d).clamp(0, 255) as u32;
        let px = img.px.iter().zip(luma).zip(clean).map(|((&p, &y), &l)| {
            let d = l as i32 - y as i32;
            pack(p, less(red(p), d), less(green(p), d), less(blue(p), d))
        });
        return Image::new(width, height, px.collect());
    };
    let (w, h) = (c.w, c.h);
    let light = floats(&c.guide);
    let mut g = Around { mean: box_blur(&light, w, h, 2), vary: box_blur(&light.iter().map(|v| v * v).collect::<Vec<_>>(), w, h, 2) };
    // (the line holds for the brightness seen around, not for any other)
    let (mut least, mut most) = (vec![0f32; w * h], vec![0f32; w * h]);
    for i in 0..w * h {
        let m = g.mean[i] as f64;
        g.vary[i] = (g.vary[i] as f64 - m * m).max(0.0) as f32;
        let reach = 1.7 * (g.vary[i] as f64).sqrt() + 5.0;
        least[i] = (m - reach) as f32;
        most[i] = (m + reach) as f32;
    }
    let [b0, b1] = lines_of(&c.blue, &c.guide, &g, w, h, c.half);
    let [r0, r1] = lines_of(&c.red, &c.guide, &g, w, h, c.half);
    let planes = [b0, b1, r0, r1, least, most];
    // pixels per sample of the picture, and of the colour
    let s = width / img.width;
    let k = if c.half { 2.0 * s as f64 } else { s as f64 };
    let at: Vec<(usize, f32)> = (0..width)
        .map(|x| {
            let u = clamp((x as f64 + 0.5) / k - 0.5, 0.0, w as f64 - 1.0);
            (u as usize, (u - u.floor()) as f32)
        })
        .collect();
    // the six planes between two rows of samples, side by side: each sample, and the way to the next
    let mut row = vec![[[0f64; 2]; 6]; w];
    let mut line = vec![0f32; w + 1];
    let mut px = Vec::with_capacity(width * height);
    for (y, clean) in clean.chunks_exact(width).enumerate() {
        let v = clamp((y as f64 + 0.5) / k - 0.5, 0.0, h as f64 - 1.0);
        let top = v as usize;
        let low = (top + 1).min(h - 1);
        let f = v - top as f64;
        for (q, plane) in planes.iter().enumerate() {
            for ((to, a), b) in line.iter_mut().zip(&plane[top * w..(top + 1) * w]).zip(&plane[low * w..(low + 1) * w]) {
                *to = (*a as f64 + (*b as f64 - *a as f64) * f) as f32;
            }
            line[w] = line[w - 1];
            for (to, pair) in row.iter_mut().zip(line.windows(2)) {
                to[q] = [pair[0] as f64, pair[1] as f64 - pair[0] as f64];
            }
        }
        let own = &img.px[(y / s).min(img.height - 1) * img.width..][..img.width];
        for (x, (&l, &(a, t))) in clean.iter().zip(&at).enumerate() {
            let t = t as f64;
            let [b0, b1, r0, r1, least, most] = row[a].map(|[v, d]| v + d * t);
            let l = l as f64;
            let m = clamp(l, least, most);
            let cb = b0 + m * b1;
            let cr = r0 + m * r1;
            // (`luma8` weighs 77 : 150 : 29)
            let rgb = [l + 1.402 * cr, l - 0.3432 * cb - 0.7197 * cr, l + 1.7734 * cb].map(|v| byte(v) as u32);
            px.push(pack(own[x / s], rgb[0], rgb[1], rgb[2]));
        }
    }
    Image::new(width, height, px)
}
