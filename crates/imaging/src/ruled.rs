//! Notes on ruled paper: the lines fade, the handwriting on them stays.
use crate::background::estimate_background;
use crate::channel::{histogram, percentile};
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{blue, byte, clamp, green, luma, luma_of, red, round};

/// Long thin runs of ink along the rows (and, when `vertical`, the columns) are lines; `strength` of them (0 … 1) goes. Ink much darker than the
/// usual line is writing that crosses one and stays. None: the page has no lines.
pub fn fade_ruled_lines(img: &Image, strength: f64, vertical: bool) -> Option<Image> {
    let (w, h) = (img.width, img.height);
    let paper = estimate_background(img, 0.4);
    let mut rows = paper.rows(w, h);
    // darkness against the paper
    let mut dark = Vec::with_capacity(w * h);
    for (y, row) in img.px.chunks_exact(w).enumerate() {
        rows.load(y);
        let [r, g, b] = &rows.rgb;
        dark.extend(row.iter().enumerate().map(|(x, &p)| {
            let around = luma(r[x] as f64, g[x] as f64, b[x] as f64);
            clamp(255.0 * (1.0 - luma_of(p) / around.max(1.0)), 0.0, 255.0) as u8
        }));
    }
    let ink: Vec<u8> = dark.iter().map(|&d| u8::from(d > 22)).collect();
    // a pixel of tilt and gaps of two pixels are allowed
    let mut line = vec![0u8; w * h];
    let least = round(0.12 * w as f64).max(40.0) as usize;
    for (to, band) in line.chunks_exact_mut(w).zip(dilate(&ink, w, 2, 1).chunks_exact(w)) {
        let mut x = 0;
        while let Some(from) = band[x..].iter().position(|v| *v != 0).map(|k| x + k) {
            x = band[from..].iter().position(|v| *v == 0).map_or(w, |k| from + k);
            if x - from >= least {
                to[from..x].fill(1);
            }
        }
    }
    if vertical {
        let least = round(0.12 * h as f64).max(40.0) as usize;
        let band = dilate(&ink, w, 1, 2);
        let mut run = vec![0usize; w]; // how long that in each column is so far
        for y in 0..=h {
            for (x, run) in run.iter_mut().enumerate() {
                if y < h && band[y * w + x] != 0 {
                    *run += 1;
                    continue;
                }
                if *run >= least {
                    (y - *run..y).for_each(|y| line[y * w + x] = 1);
                }
                *run = 0;
            }
        }
    }
    line.iter_mut().zip(&ink).for_each(|(l, i)| *l &= i);
    if !line.contains(&1) {
        return None;
    }
    let usual = percentile(&histogram(&dark, Some(&line)), 0.5) as f64;
    let writing = (usual * 1.6 + 20.0).min(250.0);
    // (with the soft edge of a line, one pixel)
    let edge = dilate(&line, w, 0, 1);
    let keep = 1.0 - strength;
    let mut px = img.px.clone();
    for (y, row) in px.chunks_exact_mut(w).enumerate() {
        let at = y * w;
        if !edge[at..at + w].contains(&1) {
            continue;
        }
        rows.load(y);
        let [r, g, b] = &rows.rgb;
        for (x, p) in row.iter_mut().enumerate() {
            let d = dark[at + x];
            if edge[at + x] == 0 || d as f64 > writing || (line[at + x] == 0 && d < 4) {
                continue;
            }
            let mixed = |v: u32, paper: f32| byte(paper as f64 + (v as f64 - paper as f64) * keep) as u32;
            *p = (*p & 0xff00_0000) | mixed(blue(*p), b[x]) << 16 | mixed(green(*p), g[x]) << 8 | mixed(red(*p), r[x]);
        }
    }
    Some(Image::new(w, h, px))
}
