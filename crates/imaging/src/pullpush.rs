//! Push–pull interpolation: holes in an image or grid are filled from what is known around them, at
//! the coarsest scale that is needed and no coarser. O(pixels), smooth, and exact at the known ones.
use crate::num::{blue, green, pack, red};

/// One level of the pyramid: the colours, and which cells are known.
struct Level {
    w: usize,
    h: usize,
    known: Vec<u8>,
    rgb: Vec<[f32; 3]>,
}

/// Pixels that are not `known` (0 / 1) get a smooth, local interpolation of the known ones around them.
pub fn fill_from_paper(px: &mut [u32], known: &[u8], w: usize, h: usize) {
    let mut levels = vec![pull_pixels(px, known, w, h)];
    while let Some(l) = levels.last().filter(|l| l.known.contains(&0) && (l.w > 1 || l.h > 1)) {
        let next = pull(&l.known, &l.rgb, l.w, l.h);
        levels.push(next);
    }
    settle(&mut levels);
    push(&levels[0], known, w, h, |i, [r, g, b]| {
        px[i] = pack(px[i], (r + 0.5) as u32, (g + 0.5) as u32, (b + 0.5) as u32);
    });
}

/// From the coarsest level down: what a level does not know comes from the one above it.
fn settle(levels: &mut [Level]) {
    for k in (0..levels.len().saturating_sub(1)).rev() {
        let (fine, coarse) = levels.split_at_mut(k + 1);
        let Level { w, h, known, rgb } = &mut fine[k];
        push(&coarse[0], known, *w, *h, |i, c| rgb[i] = c.map(|v| v as f32));
    }
}

/// Mean of the known pixels of each 2 × 2 block.
fn pull_pixels(px: &[u32], m: &[u8], w: usize, h: usize) -> Level {
    let (cols, rows) = (w.div_ceil(2), h.div_ceil(2));
    let mut known = vec![0u8; cols * rows];
    let mut rgb = vec![[0f32; 3]; cols * rows];
    for y in 0..rows {
        for x in 0..cols {
            let (mut n, mut sum) = (0, [0u32; 3]);
            for v in 2 * y..(2 * y + 2).min(h) {
                for i in v * w + 2 * x..v * w + (2 * x + 2).min(w) {
                    if m[i] != 0 {
                        n += 1;
                        let p = px[i];
                        sum = [sum[0] + red(p), sum[1] + green(p), sum[2] + blue(p)];
                    }
                }
            }
            if n > 0 {
                known[y * cols + x] = 1;
                rgb[y * cols + x] = sum.map(|s| (s as f64 / n as f64) as f32);
            }
        }
    }
    Level { w: cols, h: rows, known, rgb }
}

/// The next coarser level.
fn pull(m: &[u8], p: &[[f32; 3]], w: usize, h: usize) -> Level {
    let (cols, rows) = (w.div_ceil(2), h.div_ceil(2));
    let mut known = vec![0u8; cols * rows];
    let mut rgb = vec![[0f32; 3]; cols * rows];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if m[i] != 0 {
                let o = (y / 2) * cols + x / 2;
                known[o] += 1;
                for c in 0..3 {
                    rgb[o][c] += p[i][c];
                }
            }
        }
    }
    for (k, c) in known.iter_mut().zip(&mut rgb) {
        if *k != 0 {
            *c = c.map(|v| (v as f64 / *k as f64) as f32);
            *k = 1;
        }
    }
    Level { w: cols, h: rows, known, rgb }
}

/// Bilinear interpolation of a level at the unknown cells of the next finer one (w × h).
fn push(from: &Level, known: &[u8], w: usize, h: usize, mut set: impl FnMut(usize, [f64; 3])) {
    let place = |v: usize, n: usize| -> (usize, usize, f64) {
        let at = (v as f64 / 2.0 - 0.25).max(0.0).min(n as f64 - 1.0);
        let a = at as usize;
        (a, (a + 1).min(n - 1), at - a as f64)
    };
    for y in 0..h {
        let (y0, y1, fy) = place(y, from.h);
        for x in 0..w {
            let i = y * w + x;
            if known[i] != 0 {
                continue;
            }
            let (x0, x1, fx) = place(x, from.w);
            let [a, b, c, d] = [y0 * from.w + x0, y0 * from.w + x1, y1 * from.w + x0, y1 * from.w + x1].map(|k| from.rgb[k].map(f64::from));
            let w11 = fx * fy;
            let w10 = fy - w11;
            let w01 = fx - w11;
            let w00 = 1.0 - fx - w10;
            set(i, std::array::from_fn(|k| a[k] * w00 + b[k] * w01 + c[k] * w10 + d[k] * w11));
        }
    }
}

/// The same for colours as numbers: cells that are not `known` are filled in place. False when nothing is known at all.
pub fn fill_unknown(rgb: &mut Vec<[f32; 3]>, known: &[u8], w: usize, h: usize) -> bool {
    if !known.contains(&1) {
        return false;
    }
    if !known.contains(&0) {
        return true;
    }
    let mut levels = vec![Level { w, h, known: known.to_vec(), rgb: std::mem::take(rgb) }];
    while let Some(l) = levels.last().filter(|l| l.known.contains(&0)) {
        let next = pull(&l.known, &l.rgb, l.w, l.h);
        levels.push(next);
    }
    settle(&mut levels);
    *rgb = levels.swap_remove(0).rgb;
    true
}
