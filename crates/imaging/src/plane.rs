//! Planes of bytes: smoothing, other sizes.
use crate::channel::box_blur;
use crate::image::Image;
use crate::morph::{dilate, erode};
use crate::num::{blue, green, red, round};

/// Luma in whole numbers (77, 150 and 29 of 256).
#[inline(always)]
pub fn luma8(p: u32) -> u8 {
    ((77 * red(p) + 150 * green(p) + 29 * blue(p) + 128) >> 8) as u8
}

pub fn luma_plane(img: &Image) -> Vec<u8> {
    img.px.iter().map(|&p| luma8(p)).collect()
}

/// The cell that covers pixel `at` when `cells` of them cover `size` pixels.
#[inline(always)]
pub fn cell_at(at: usize, cells: usize, size: usize) -> usize {
    ((((at as f64 + 0.5) * cells as f64) / size as f64) as usize).min(cells - 1)
}

pub fn floats(src: &[u8]) -> Vec<f32> {
    src.iter().map(|&v| v as f32).collect()
}

/// Three box blurs that come close to a Gaussian, whatever its size.
pub fn gauss_from_boxes(src: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    let mut lower = ((12.0 * sigma * sigma) / 3.0 + 1.0).sqrt().floor();
    if lower % 2.0 == 0.0 {
        lower -= 1.0;
    }
    let small = round((12.0 * sigma * sigma - 3.0 * lower * lower - 12.0 * lower - 9.0) / (-4.0 * lower - 4.0));
    let radius = |i: usize| (((if (i as f64) < small { lower } else { lower + 2.0 }) - 1.0) / 2.0) as usize;
    let a = box_blur(src, w, h, radius(0));
    let b = box_blur(&a, w, h, radius(1));
    box_blur(&b, w, h, radius(2))
}

/// Whole-numbered Gaussian kernel (radius ⌈2.5σ⌉) with a sum of exactly 2^bits.
fn whole_kernel(sigma: f64, bits: u32) -> Vec<i32> {
    let r = ((sigma * 2.5).ceil() as i32).max(1);
    let one = 1 << bits;
    let k: Vec<f64> = (-r..=r).map(|j| libm::exp((-(j * j)) as f64 / (2.0 * sigma * sigma))).collect();
    let sum = k.iter().fold(0.0, |a, v| a + v);
    let mut out: Vec<i32> = k.iter().map(|v| round((v / sum) * one as f64) as i32).collect();
    out[r as usize] += one - out.iter().sum::<i32>();
    out
}

/// A row with its ends repeated r times.
fn padded(row: &[u8], r: usize, out: &mut Vec<i32>) {
    out.clear();
    out.extend(std::iter::repeat_n(row[0] as i32, r));
    out.extend(row.iter().map(|&v| v as i32));
    out.extend(std::iter::repeat_n(row[row.len() - 1] as i32, r));
}

/// Gaussian blur of bytes, edges repeated. σ > 3 runs as three box blurs.
pub fn blur8(src: &[u8], w: usize, h: usize, sigma: f64) -> Vec<u8> {
    if sigma <= 0.05 {
        return src.to_vec();
    }
    if sigma > 3.0 {
        return gauss_from_boxes(&floats(src), w, h, sigma).iter().map(|&v| (v as f64 + 0.5) as u8).collect();
    }
    let (across, down) = (whole_kernel(sigma, 16), whole_kernel(sigma, 12));
    let r = across.len() / 2;
    let mut tmp = vec![0u16; w * h]; // value × 256
    let mut row = Vec::with_capacity(w + 2 * r);
    let mut acc = vec![0i32; w];
    for (from, to) in src.chunks_exact(w).zip(tmp.chunks_exact_mut(w)) {
        padded(from, r, &mut row);
        acc.fill(128);
        for (j, k) in across.iter().enumerate() {
            for (a, v) in acc.iter_mut().zip(&row[j..j + w]) {
                *a += k * v;
            }
        }
        for (t, a) in to.iter_mut().zip(&acc) {
            *t = (a >> 8) as u16;
        }
    }
    let mut out = vec![0u8; w * h];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        acc.fill(524288);
        for (j, k) in down.iter().enumerate() {
            let v = (y + j).saturating_sub(r).min(h - 1);
            for (a, t) in acc.iter_mut().zip(&tmp[v * w..(v + 1) * w]) {
                *a = a.wrapping_add(k * *t as i32);
            }
        }
        for (o, a) in to.iter_mut().zip(&acc) {
            *o = (a >> 20) as u8;
        }
    }
    out
}

/// Binomial blur with 5, 7 or 9 samples along each axis (σ = 1, 1.22, 1.41), edges repeated.
pub fn binomial_blur8(src: &[u8], w: usize, h: usize, taps: usize) -> Vec<u8> {
    let kernel: &[u32] = match taps {
        5 => &[1, 4, 6, 4, 1],
        7 => &[1, 6, 15, 20, 15, 6, 1],
        9 => &[1, 8, 28, 56, 70, 56, 28, 8, 1],
        _ => panic!("5, 7 or 9 samples"),
    };
    match taps {
        5 => binomial::<5>(src, w, h, kernel.try_into().unwrap()),
        7 => binomial::<7>(src, w, h, kernel.try_into().unwrap()),
        _ => binomial::<9>(src, w, h, kernel.try_into().unwrap()),
    }
}

fn binomial<const N: usize>(src: &[u8], w: usize, h: usize, kernel: [u32; N]) -> Vec<u8> {
    let r = N / 2;
    let mut tmp = vec![0u16; w * h];
    let mut row = vec![0u8; w + 2 * r];
    for (from, to) in src.chunks_exact(w).zip(tmp.chunks_exact_mut(w)) {
        row[..r].fill(from[0]);
        row[r..r + w].copy_from_slice(from);
        row[r + w..].fill(from[w - 1]);
        let part: [&[u8]; N] = std::array::from_fn(|j| &row[j..j + w]);
        for (x, t) in to.iter_mut().enumerate() {
            let mut sum = 0u16;
            for j in 0..N {
                sum += kernel[j] as u16 * part[j][x] as u16;
            }
            *t = sum;
        }
    }
    let shift = 2 * (N - 1);
    let mut out = vec![0u8; w * h];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        let part: [&[u16]; N] = std::array::from_fn(|j| {
            let v = (y + j).saturating_sub(r).min(h - 1);
            &tmp[v * w..(v + 1) * w]
        });
        for (x, o) in to.iter_mut().enumerate() {
            let mut sum = 1u32 << (shift - 1);
            for j in 0..N {
                sum += kernel[j] * part[j][x] as u32;
            }
            *o = (sum >> shift) as u8;
        }
    }
    out
}

/// Gaussian-like blur: the fast binomial one where σ is close to 1, 1.22 or 1.41.
pub fn smooth8(src: &[u8], w: usize, h: usize, sigma: f64) -> Vec<u8> {
    if (0.85..1.11).contains(&sigma) {
        binomial_blur8(src, w, h, 5)
    } else if (1.11..1.32).contains(&sigma) {
        binomial_blur8(src, w, h, 7)
    } else if (1.32..1.75).contains(&sigma) {
        binomial_blur8(src, w, h, 9)
    } else {
        blur8(src, w, h, sigma)
    }
}

/// Darkest and lightest of (2r + 1)² around each value.
pub fn min_max(src: &[u8], w: usize, r: usize) -> (Vec<u8>, Vec<u8>) {
    (erode(src, w, r, r), dilate(src, w, r, r))
}

/// Averages of f × f values (what there is of them at the right and lower edge), and the size of the result.
pub fn box_down(src: &[u8], w: usize, h: usize, f: usize) -> (Vec<u8>, usize, usize) {
    let (sw, sh) = (w.div_ceil(f), h.div_ceil(f));
    let mut out = Vec::with_capacity(sw * sh);
    let mut acc = vec![0u32; sw];
    for rows in src.chunks(f * w) {
        acc.fill(0);
        for row in rows.chunks_exact(w) {
            if f == 2 {
                let (pairs, last) = row.as_chunks::<2>();
                for (a, p) in acc.iter_mut().zip(pairs) {
                    *a += p[0] as u32 + p[1] as u32;
                }
                if let Some(&v) = last.first() {
                    acc[sw - 1] += v as u32;
                }
            } else {
                for (a, part) in acc.iter_mut().zip(row.chunks(f)) {
                    *a += part.iter().map(|&v| v as u32).sum::<u32>();
                }
            }
        }
        let count = rows.len() / w;
        out.extend(acc.iter().enumerate().map(|(x, a)| {
            let n = (count * ((x + 1) * f).min(w).wrapping_sub(x * f)) as u32;
            ((a + (n >> 1)) / n) as u8
        }));
    }
    (out, sw, sh)
}

/// Bilinear enlarging of a small plane of bytes, row by row, in whole numbers: soft masks from an analysis of a small copy.
pub struct Upsampler<'a> {
    small: &'a [u8],
    sw: usize,
    sh: usize,
    sy: f64,
    /// Cells on both sides of each column, and the share of the second (of 256).
    cols: Vec<(u32, u32, i32)>,
    line: Vec<i32>,
}

impl<'a> Upsampler<'a> {
    /// sw × sh cells that cover w × h pixels.
    pub fn new(small: &'a [u8], sw: usize, sh: usize, w: usize, h: usize) -> Self {
        Self::scaled(small, sw, sh, w, sw as f64 / w as f64, sh as f64 / h as f64)
    }

    /// Cells of 1 / sx × 1 / sy pixels.
    pub fn scaled(small: &'a [u8], sw: usize, sh: usize, w: usize, sx: f64, sy: f64) -> Self {
        Self { small, sw, sh, sy, cols: columns(sw, w, sx), line: vec![0; sw] }
    }

    /// Columns from `a` on of row y to `out`; false when they are all 0.
    pub fn row(&mut self, y: usize, a: usize, out: &mut [u8]) -> bool {
        if out.is_empty() {
            return false;
        }
        let v = ((y as f64 + 0.5) * self.sy - 0.5).max(0.0).min(self.sh as f64 - 1.0);
        let j = v as usize;
        let f = round((v - j as f64) * 256.0) as i32;
        let cols = &self.cols[a..a + out.len()];
        let (first, last) = (cols[0].0 as usize, cols[cols.len() - 1].1 as usize);
        let top = &self.small[j * self.sw + first..=j * self.sw + last];
        let k = (j + 1).min(self.sh - 1);
        let low = &self.small[k * self.sw + first..=k * self.sw + last];
        let line = &mut self.line[first..=last];
        let mut any = 0;
        for ((l, t), b) in line.iter_mut().zip(top).zip(low) {
            *l = *t as i32 * (256 - f) + *b as i32 * f;
            any |= *l;
        }
        if any == 0 {
            out.fill(0);
            return false;
        }
        for (o, &(p, q, f)) in out.iter_mut().zip(cols) {
            let l = self.line[p as usize];
            *o = ((l * 256 + (self.line[q as usize] - l) * f + 32768) >> 16) as u8;
        }
        true
    }
}

/// For each of w columns the two of n cells it lies between, and the share of the second (of 256).
pub fn columns(n: usize, w: usize, scale: f64) -> Vec<(u32, u32, i32)> {
    (0..w)
        .map(|x| {
            let u = ((x as f64 + 0.5) * scale - 0.5).max(0.0).min(n as f64 - 1.0);
            let i = u as usize;
            (i as u32, (i + 1).min(n - 1) as u32, round((u - i as f64) * 256.0) as i32)
        })
        .collect()
}

/// The whole plane enlarged (see `Upsampler`).
pub fn upsample8(small: &[u8], sw: usize, sh: usize, w: usize, h: usize) -> Vec<u8> {
    let mut up = Upsampler::new(small, sw, sh, w, h);
    let mut out = vec![0u8; w * h];
    for (y, row) in out.chunks_exact_mut(w).enumerate() {
        up.row(y, 0, row);
    }
    out
}
