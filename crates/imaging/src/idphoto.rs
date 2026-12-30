//! Photos for identity papers: where the person is in front of a plain wall, another colour behind them, and what is measured of a
//! finished photo. The person themself is never changed.
use std::array::from_fn;

use crate::channel::{box_blur, gaussian_blur};
use crate::components::label_components;
use crate::image::Image;
use crate::morph::{closing, dilate, erode, opening};
use crate::num::{blue, byte, clamp, green, luma, median, red, round};
use crate::paper::PaperRows;
use crate::plane::floats;
use crate::resample::{fast_downscale, resample_plane, upsample_plane};

/// Brightness and the two colours of a pixel (YCbCr around 0).
fn ycc([r, g, b]: [f64; 3]) -> [f64; 3] {
    [luma(r, g, b), -0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b]
}

fn rgb(p: u32) -> [f64; 3] {
    [red(p), green(p), blue(p)].map(f64::from)
}

/// v ≈ a + b·x + c·y.
type Slope = [f64; 3];

fn on(s: &Slope, x: f64, y: f64) -> f64 {
    s[0] + s[1] * x + s[2] * y
}

/// The slope nearest to all the samples (x, y, v).
fn slope(samples: &[[f64; 3]]) -> Slope {
    let n = samples.len() as f64;
    let sum = |f: fn(&[f64; 3]) -> f64| samples.iter().fold(0.0, |s, v| s + f(v));
    let (sx, sy, sv) = (sum(|s| s[0]), sum(|s| s[1]), sum(|s| s[2]));
    let (sxx, syy, sxy) = (sum(|s| s[0] * s[0]), sum(|s| s[1] * s[1]), sum(|s| s[0] * s[1]));
    let (sxv, syv) = (sum(|s| s[0] * s[2]), sum(|s| s[1] * s[2]));
    let m = [n, sx, sy, sx, sxx, sxy, sy, sxy, syy];
    let right = [sv, sxv, syv];
    let det = |a: [f64; 9]| a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
    let whole = det(m);
    if samples.is_empty() || whole.abs() < 1e-9 * (n * n * n).max(1.0) {
        return [if samples.is_empty() { 0.0 } else { sv / n }, 0.0, 0.0];
    }
    from_fn(|c| det(from_fn(|i| if i % 3 == c { right[i / 3] } else { m[i] })) / whole)
}

/// The slope most samples agree on, and how far they usually are from it (NaN without any).
fn usual_slope(samples: &[[f64; 3]]) -> (Slope, f64) {
    let off = |s: &Slope, all: &[[f64; 3]]| all.iter().map(|v| (v[2] - on(s, v[0], v[1])).abs()).collect::<Vec<_>>();
    let first = slope(samples);
    let far = off(&first, samples);
    let usual = median(&far);
    let least = (2.5 * 1.4826 * usual).max(3.0);
    let near: Vec<[f64; 3]> = samples.iter().zip(&far).filter(|(_, f)| **f <= least).map(|(s, _)| *s).collect();
    if near.len() < 8 {
        return (first, 1.4826 * usual);
    }
    let again = slope(&near);
    (again, 1.4826 * median(&off(&again, &near)))
}

/// Who stands before a plain background, 0 … 255 per pixel, without a network: the colour of the wall is taken from the borders and
/// followed inwards. `face`: [x, y, width, height] of the face, if it is known; `side`: longest side of the copy that is looked at.
pub fn foreground_mask(img: &Image, face: Option<[f64; 4]>, side: usize) -> Vec<u8> {
    let small = fast_downscale(img, side);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let (sx, sy) = (w as f64 / img.width as f64, h as f64 / img.height as f64);
    let own: [Vec<f32>; 3] = {
        let mut planes: [Vec<f32>; 3] = from_fn(|_| Vec::with_capacity(n));
        for &p in &small.px {
            planes.iter_mut().zip(ycc(rgb(p))).for_each(|(plane, v)| plane.push(v as f32));
        }
        planes.map(|plane| gaussian_blur(&plane, w, h, 0.8))
    };
    // what belongs to the person for certain: the face, and what is under it
    let face = face.map(|[x, y, fw, fh]| [x * sx, y * sy, fw * sx, fh * sy]);
    let mut sure = vec![0u8; n];
    if let Some([fx, fy, fw, fh]) = face {
        let within = |from: f64, to: f64, most: usize| (from.floor().max(0.0) as usize, (to.ceil().max(0.0) as usize).min(most));
        let mut fill = |y: usize, from: usize, to: usize| {
            if from < to {
                sure[y * w + from..y * w + to].fill(1);
            }
        };
        let (x0, x1) = within(fx + 0.12 * fw, fx + 0.88 * fw, w);
        let (y0, y1) = within(fy + 0.1 * fh, fy + fh, h);
        for y in y0..y1 {
            // the lower half of a face is half an ellipse: beside the chin there is background
            let t = ((y as f64 + 0.5 - (fy + 0.55 * fh)) / (0.45 * fh)).max(0.0);
            let half = 0.38 * fw * (1.0 - t * t).max(0.0).sqrt();
            let middle = fx + fw / 2.0;
            let (from, to) = within(middle - half, middle + half, w);
            fill(y, from.max(x0), to.min(x1));
        }
        let (x0, x1) = within(fx + 0.3 * fw, fx + 0.7 * fw, w);
        (y1..h).for_each(|y| fill(y, x0, x1));
    }
    // it starts in a band along the top, and along the sides down to the chin (shoulders mostly reach the sides)
    let band_h = round(0.03 * h as f64).max(2.0) as usize;
    let band_w = round(0.03 * w as f64).max(2.0) as usize;
    let down_to = face.map_or(round(0.55 * h as f64), |f| round(f[1] + f[3]).min(h as f64));
    let is_seed = |x: usize, y: usize| y < band_h || ((x < band_w || x + band_w >= w) && (y as f64) < down_to);
    let step = round(((2 * band_h * w) as f64 / 3000.0).sqrt()).max(1.0) as usize;
    let mut samples: [Vec<[f64; 3]>; 3] = Default::default();
    for y in (0..h).step_by(step) {
        for x in (0..w).step_by(step) {
            let i = y * w + x;
            if is_seed(x, y) && sure[i] == 0 {
                samples.iter_mut().zip(&own).for_each(|(to, plane)| to.push([x as f64, y as f64, plane[i] as f64]));
            }
        }
    }
    let wall = samples.each_ref().map(|s| usual_slope(s));
    let seen = !samples[0].is_empty();
    let (own_y, own_c) = (wall[0].1.max(4.0), wall[1].1.max(wall[2].1).max(2.5));
    let is_wall = |i: usize, x: usize, y: usize| {
        let far = |c: usize, s: f64| (own[c][i] as f64 - on(&wall[c].0, x as f64, y as f64)) / s;
        let (dy, dcb, dcr) = (far(0, own_y), far(1, own_c), far(2, own_c));
        (0.5 * dy * dy + dcb * dcb + dcr * dcr).sqrt() < 4.0
    };
    let mut bare = vec![false; n];
    let mut open = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if seen && is_seed(x, y) && sure[i] == 0 && is_wall(i, x, y) {
                bare[i] = true;
                open.push(i);
            }
        }
    }
    let like = |i: usize, j: usize| {
        let apart = |c: usize| (own[c][j] as f64 - own[c][i] as f64).abs();
        apart(0) <= 12.0 && apart(1) + apart(2) <= 9.0
    };
    while let Some(i) = open.pop() {
        let (x, y) = (i % w, i / w);
        for (there, nx, ny) in [(x > 0, x.wrapping_sub(1), y), (x + 1 < w, x + 1, y), (y > 0, x, y.wrapping_sub(1)), (y + 1 < h, x, y + 1)]
        {
            if there {
                let j = ny * w + nx;
                if !bare[j] && sure[j] == 0 && like(i, j) && is_wall(j, nx, ny) {
                    bare[j] = true;
                    open.push(j);
                }
            }
        }
    }
    // the rest, without small gaps, specks and thin spurs: the parts that hold the face, or the largest
    let rest: Vec<u8> = bare.iter().map(|&b| u8::from(!b)).collect();
    let rest = opening(&closing(&rest, w, 1), w, 1);
    let parts = label_components(&rest, w, h, true);
    let mut keep = vec![false; parts.count + 1];
    sure.iter().zip(&parts.labels).filter(|(s, l)| **s != 0 && **l != 0).for_each(|(_, l)| keep[*l as usize] = true);
    if !keep.contains(&true) {
        let largest = (1..=parts.count).reduce(|best, l| if parts.area[l] > parts.area[best] { l } else { best });
        largest.into_iter().for_each(|l| keep[l] = true);
    }
    let person: Vec<u8> = parts.labels.iter().map(|&l| u8::from(keep[l as usize])).collect();
    // soft edges: in between, a pixel is told by where its colour lies between that of the wall and that of the person nearby
    let soft: Vec<f32> = person.iter().map(|&p| p as f32 * 255.0).collect();
    let covers = upsample_plane(&box_blur(&soft, w, h, 1), w, h, img.width, img.height);
    let near = near_means(&small, &erode(&person, w, 1, 1), round(w.max(h) as f64 / 60.0).max(2.0) as usize);
    let own: [Vec<f32>; 3] = from_fn(|c| {
        let mean = |i: usize| near.1[c][i] as f64 * if near.0[i] as f64 > 1e-3 { 1.0 / near.0[i] as f64 } else { 0.0 };
        (0..n).map(|i| mean(i) as f32).collect()
    });
    let mut rows = PaperRows::of(&own, w, h, img.width, img.height);
    let mut out = Vec::with_capacity(img.px.len());
    for (y, row) in img.px.chunks_exact(img.width).enumerate() {
        rows.load(y);
        let v = (y as f64 + 0.5) * sy - 0.5;
        for (x, &p) in row.iter().enumerate() {
            let covered = covers[y * img.width + x] as f64 / 255.0;
            if covered <= 0.004 || covered >= 0.996 {
                out.push(if covered >= 0.5 { 255 } else { 0 });
                continue;
            }
            let u = (x as f64 + 0.5) * sx - 0.5;
            let [wy, cb, cr] = wall.each_ref().map(|s| on(&s.0, u, v));
            let behind = [wy + 1.402 * cr, wy - 0.344136 * cb - 0.714136 * cr, wy + 1.772 * cb];
            let to: [f64; 3] = from_fn(|c| rows.rgb[c][x] as f64 - behind[c]);
            let whole = to[0] * to[0] + to[1] * to[1] + to[2] * to[2];
            let mut share = covered;
            if whole > 900.0 {
                let p = rgb(p);
                let part = ((p[0] - behind[0]) * to[0] + (p[1] - behind[1]) * to[1] + (p[2] - behind[2]) * to[2]) / whole;
                share = clamp(part, (covered - 0.5).max(0.0), (covered + 0.5).min(1.0));
            }
            out.push(round(clamp(share, 0.0, 1.0) * 255.0) as u8);
        }
    }
    out
}

/// Around every cell the share of cells that are set, and the sums of their colours, as means over the window.
fn near_means(small: &Image, set: &[u8], r: usize) -> (Vec<f32>, [Vec<f32>; 3]) {
    let (w, h) = (small.width, small.height);
    let share = box_blur(&floats(set), w, h, r);
    let planes = from_fn(|c| {
        let plane: Vec<f32> = small.px.iter().zip(set).map(|(p, s)| if *s != 0 { p.to_le_bytes()[c] as f32 } else { 0.0 }).collect();
        box_blur(&plane, w, h, r)
    });
    (share, planes)
}

/// The person (`mask`: 0 … 255 per pixel) on another colour. What the old background gave to their edges is taken out first.
pub fn replace_background(img: &Image, mask: &[u8], colour: [f64; 3]) -> Image {
    let (w, h) = (img.width, img.height);
    let small = fast_downscale(img, 256);
    let (gw, gh) = (small.width, small.height);
    let behind = old_background(&small, &resample_plane(&floats(mask), w, h, gw, gh));
    let mut rows = PaperRows::of(&behind, gw, gh, w, h);
    let mut px = Vec::with_capacity(w * h);
    let plain = {
        let [r, g, b] = colour.map(byte);
        u32::from_le_bytes([r, g, b, 255])
    };
    for (y, (row, cover)) in img.px.chunks_exact(w).zip(mask.chunks_exact(w)).enumerate() {
        rows.load(y);
        for (x, (&p, &m)) in row.iter().zip(cover).enumerate() {
            let a = m as f64 / 255.0;
            px.push(if a <= 0.02 {
                plain
            } else if a >= 0.98 {
                p | 0xff00_0000
            } else {
                let (inverse, p) = (1.0 / a, rgb(p));
                let [r, g, b] = from_fn(|c| {
                    let own = clamp((p[c] - (1.0 - a) * rows.rgb[c][x] as f64) * inverse, 0.0, 255.0);
                    byte(a * own + (1.0 - a) * colour[c])
                });
                u32::from_le_bytes([r, g, b, 255])
            });
        }
    }
    Image::new(w, h, px)
}

/// The colour behind the person around every cell of a small copy.
fn old_background(small: &Image, mask: &[f32]) -> [Vec<f32>; 3] {
    let (w, h) = (small.width, small.height);
    let bare: Vec<u8> = mask.iter().map(|&m| u8::from(m < 16.0)).collect();
    let mean = |some: &mut dyn Iterator<Item = u32>| {
        let (mut sum, mut seen) = ([0.0; 3], 0.0);
        for p in some {
            let p = rgb(p);
            (0..3).for_each(|c| sum[c] += p[c]);
            seen += 1.0;
        }
        (seen > 0.0).then(|| sum.map(|s| s / seen))
    };
    let whole = mean(&mut small.px.iter().zip(&bare).filter(|(_, b)| **b != 0).map(|(p, _)| *p))
        // (nothing is bare: the top and bottom row)
        .or_else(|| mean(&mut (0..w).flat_map(|x| [small.px[x], small.px[(h - 1) * w + x]])))
        .unwrap_or([255.0; 3]);
    let (share, sums) = near_means(small, &bare, round(w.max(h) as f64 / 24.0).max(3.0) as usize);
    from_fn(|c| {
        let own = whole[c];
        let near = |k: f64, sum: f64| {
            // where little of it is near, that of the whole picture
            let t = (k / 0.15).min(1.0);
            if k > 1e-4 { (sum / k) * t + own * (1.0 - t) } else { own }
        };
        share.iter().zip(&sums[c]).map(|(&k, &s)| near(k as f64, s as f64) as f32).collect()
    })
}

/// Light and colour of a part of a photo.
#[derive(Clone, Copy, Debug)]
pub struct Part {
    pub cells: f64,
    /// Mean brightness, how much it differs, and how much the colours do.
    pub light: f64,
    pub uneven: f64,
    pub coloured: f64,
    pub rgb: [f64; 3],
}

/// What the checks of a finished photo look at. All of the background is None where too little of it shows.
#[derive(Clone, Copy, Debug)]
pub struct Measured {
    /// Cells of the copy that was looked at.
    pub cells: f64,
    pub background: Option<Part>,
    /// Its left and right half, its upper and lower one.
    pub halves: [Option<Part>; 4],
    /// The left and the right half of the face.
    pub face: [Option<Part>; 2],
    /// The background just beside the person and farther away, and the left and the right part of what is beside them.
    pub beside: [Option<Part>; 4],
}

/// `face`: [x, y, width, height].
pub fn measure(img: &Image, mask: &[u8], face: Option<[f64; 4]>) -> Measured {
    let small = fast_downscale(img, 256);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let cover = resample_plane(&floats(mask), img.width, img.height, w, h);
    let bare: Vec<bool> = cover.iter().map(|&m| m < 32.0).collect();
    let part = |is: &dyn Fn(usize, usize, usize) -> bool| {
        let (mut seen, mut sums, mut squares, mut colours) = (0.0, [0.0; 3], [0.0; 3], [0.0; 3]);
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if is(i, x, y) {
                    let p = rgb(small.px[i]);
                    let v = ycc(p);
                    seen += 1.0;
                    for c in 0..3 {
                        sums[c] += v[c];
                        squares[c] += v[c] * v[c];
                        colours[c] += p[c];
                    }
                }
            }
        }
        if seen == 0.0 {
            return None;
        }
        let spread = |c: usize| {
            let mean = sums[c] / seen;
            (squares[c] / seen - mean * mean).max(0.0)
        };
        Some(Part {
            cells: seen,
            light: sums[0] / seen,
            uneven: spread(0).sqrt(),
            coloured: (spread(1) + spread(2)).sqrt(),
            rgb: colours.map(|v| v / seen),
        })
    };
    let halves_of_face = face.map_or([None; 2], |[fx, fy, fw, fh]| {
        let (kx, ky) = (w as f64 / img.width as f64, h as f64 / img.height as f64);
        let within = |from: f64, to: f64, most: usize| (from.floor().max(0.0) as usize, (to.ceil().max(0.0) as usize).min(most));
        let (x0, x1) = within((fx + 0.2 * fw) * kx, (fx + 0.8 * fw) * kx, w);
        let (y0, y1) = within((fy + 0.25 * fh) * ky, (fy + 0.9 * fh) * ky, h);
        let rows = y0..y1;
        [part(&|_, x, y| x >= x0 && 2 * x < x0 + x1 && rows.contains(&y)), part(&|_, x, y| 2 * x >= x0 + x1 && x < x1 && rows.contains(&y))]
    });
    let shows = bare.iter().filter(|b| **b).count() as f64 >= 0.02 * n as f64;
    if !shows {
        return Measured { cells: n as f64, background: None, halves: [None; 4], face: halves_of_face, beside: [None; 4] };
    }
    let person: Vec<u8> = cover.iter().map(|&m| u8::from(m >= 128.0)).collect();
    let r = round(0.02 * w as f64).max(1.0);
    let (inner, outer) = (r as usize, round(0.1 * w as f64).max(r + 2.0) as usize);
    let (close, near) = (dilate(&person, w, inner, inner), dilate(&person, w, outer, outer));
    let beside = |i: usize| bare[i] && near[i] == 1 && close[i] == 0;
    Measured {
        cells: n as f64,
        background: part(&|i, _, _| bare[i]),
        halves: [
            part(&|i, x, _| bare[i] && 2 * x < w),
            part(&|i, x, _| bare[i] && 2 * x >= w),
            part(&|i, _, y| bare[i] && 2 * y < h),
            part(&|i, _, y| bare[i] && 2 * y >= h),
        ],
        face: halves_of_face,
        beside: [
            part(&|i, _, _| beside(i)),
            part(&|i, _, _| bare[i] && near[i] == 0),
            part(&|i, x, _| beside(i) && 2 * x < w),
            part(&|i, x, _| beside(i) && 2 * x >= w),
        ],
    }
}
