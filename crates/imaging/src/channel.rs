//! One-channel planes: blur, histograms, thresholds. O(pixels), or O(pixels · kernel).
use crate::num::round;

/// Box blur over (2r + 1)² values, edges repeated.
pub fn box_blur(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    if r == 0 {
        return src.to_vec();
    }
    let n = w * h;
    let mut tmp = vec![0f32; n];
    let inv = 1.0 / (2 * r + 1) as f64;
    // four rows side by side: every sum waits for the one before it
    let mut y = 0;
    while y + 4 <= h {
        let (from, to) = (&src[y * w..(y + 4) * w], &mut tmp[y * w..(y + 4) * w]);
        blur_rows::<4>(from, to, w, r, inv);
        y += 4;
    }
    for y in y..h {
        blur_rows::<1>(&src[y * w..(y + 1) * w], &mut tmp[y * w..(y + 1) * w], w, r, inv);
    }
    let mut out = vec![0f32; n];
    let mut acc = vec![0f64; w];
    for k in -(r as isize)..=r as isize {
        let y = k.clamp(0, h as isize - 1) as usize;
        for (a, t) in acc.iter_mut().zip(&tmp[y * w..(y + 1) * w]) {
            *a += *t as f64;
        }
    }
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        let add = &tmp[(y + r + 1).min(h - 1) * w..][..w];
        let sub = &tmp[y.saturating_sub(r) * w..][..w];
        for ((o, a), (p, m)) in to.iter_mut().zip(&mut acc).zip(add.iter().zip(sub)) {
            *o = (*a * inv) as f32;
            *a += *p as f64 - *m as f64;
        }
    }
    out
}

#[inline(always)]
fn blur_rows<const N: usize>(src: &[f32], out: &mut [f32], w: usize, r: usize, inv: f64) {
    assert!(src.len() == N * w && out.len() == N * w && w > 0);
    let at = |x: isize| -> [f64; N] {
        let x = x.clamp(0, w as isize - 1) as usize;
        std::array::from_fn(|k| src[k * w + x] as f64)
    };
    let mut acc = [0f64; N];
    for x in -(r as isize)..=r as isize {
        let v = at(x);
        for k in 0..N {
            acc[k] += v[k];
        }
    }
    let mut step = |x: usize, add: usize, sub: usize| {
        for k in 0..N {
            out[k * w + x] = (acc[k] * inv) as f32;
        }
        for k in 0..N {
            acc[k] += src[k * w + add] as f64 - src[k * w + sub] as f64;
        }
    };
    let last = w - 1;
    let inner = r.min(w)..w.saturating_sub(r + 1).max(r.min(w));
    for x in 0..inner.start {
        step(x, (x + r + 1).min(last), 0);
    }
    for x in inner.clone() {
        step(x, x + r + 1, x - r);
    }
    for x in inner.end..w {
        step(x, (x + r + 1).min(last), x.saturating_sub(r));
    }
}

/// Gaussian blur (kernel radius ⌈2.5σ⌉), edges repeated.
pub fn gaussian_blur(src: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    if sigma <= 0.01 {
        return src.to_vec();
    }
    let r = ((sigma * 2.5).ceil() as usize).max(1);
    let mut kernel: Vec<f32> = Vec::with_capacity(2 * r + 1);
    let mut sum = 0.0;
    for j in 0..=2 * r {
        let t = j as f64 - r as f64;
        kernel.push(libm::exp((-t * t) / (2.0 * sigma * sigma)) as f32);
        sum += kernel[j] as f64;
    }
    for k in &mut kernel {
        *k = (*k as f64 / sum) as f32;
    }
    let mut tmp = vec![0f32; w * h];
    let mut line = vec![0f32; w + 2 * r];
    let mut acc = vec![0f64; w];
    for (from, to) in src.chunks_exact(w).zip(tmp.chunks_exact_mut(w)) {
        line[..r].fill(from[0]);
        line[r..r + w].copy_from_slice(from);
        line[r + w..].fill(from[w - 1]);
        acc.fill(0.0);
        for (j, k) in kernel.iter().enumerate() {
            for (a, v) in acc.iter_mut().zip(&line[j..j + w]) {
                *a += *k as f64 * *v as f64;
            }
        }
        for (t, a) in to.iter_mut().zip(&acc) {
            *t = *a as f32;
        }
    }
    let mut out = vec![0f32; w * h];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        for (j, k) in kernel.iter().enumerate() {
            let v = (y + j).saturating_sub(r).min(h - 1);
            for (o, t) in to.iter_mut().zip(&tmp[v * w..(v + 1) * w]) {
                *o = (*o as f64 + *k as f64 * *t as f64) as f32;
            }
        }
    }
    out
}

/// Three box blurs that come close to a Gaussian of any size at the same cost.
pub fn fast_gaussian_blur(src: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    if sigma < 0.8 {
        return gaussian_blur(src, w, h, sigma);
    }
    let ideal = ((12.0 * sigma * sigma) / 3.0 + 1.0).sqrt();
    let mut lower = ideal.floor();
    if lower % 2.0 == 0.0 {
        lower -= 1.0;
    }
    let small = round((12.0 * sigma * sigma - 3.0 * lower * lower - 12.0 * lower - 9.0) / (-4.0 * lower - 4.0));
    let radius = |i: usize| (((if (i as f64) < small { lower } else { lower + 2.0 }) - 1.0) / 2.0) as usize;
    let a = box_blur(src, w, h, radius(0));
    let b = box_blur(&a, w, h, radius(1));
    box_blur(&b, w, h, radius(2))
}

pub type Histogram = [u32; 256];

/// How often each value occurs where `mask` is set.
pub fn histogram(src: &[u8], mask: Option<&[u8]>) -> Histogram {
    let mut hist = [0; 256];
    match mask {
        Some(mask) => src.iter().zip(mask).filter(|(_, m)| **m != 0).for_each(|(v, _)| hist[*v as usize] += 1),
        None => src.iter().for_each(|v| hist[*v as usize] += 1),
    }
    hist
}

/// Value at the cumulative share `p` (0 … 1).
pub fn percentile(hist: &Histogram, p: f64) -> usize {
    let total: u64 = hist.iter().map(|&n| n as u64).sum();
    if total == 0 {
        return 0;
    }
    let target = p * total as f64;
    let mut acc = 0u64;
    for (v, &n) in hist.iter().enumerate() {
        acc += n as u64;
        if acc as f64 >= target {
            return v;
        }
    }
    255
}

/// Otsu's threshold: values up to it are the dark class.
pub fn otsu(hist: &Histogram) -> usize {
    let total: f64 = hist.iter().map(|&n| n as f64).sum();
    let sum: f64 = hist.iter().enumerate().map(|(v, &n)| v as f64 * n as f64).sum();
    let (mut below, mut dark, mut best, mut t) = (0.0, 0.0, -1.0, 127);
    for (v, &n) in hist.iter().enumerate() {
        below += n as f64;
        if below == 0.0 {
            continue;
        }
        let above = total - below;
        if above == 0.0 {
            break;
        }
        dark += v as f64 * n as f64;
        let apart = dark / below - (sum - dark) / above;
        let spread = below * above * apart * apart;
        if spread > best {
            (best, t) = (spread, v);
        }
    }
    t
}
