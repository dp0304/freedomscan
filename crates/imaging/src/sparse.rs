//! A page seen through its paper model: which cells of the grid (2 to 5 pixels) are blank paper, and where the others are. Four
//! fifths of a typical page are blank, and the model's small picture already knows the darkest pixel and the mean colour of every
//! cell, so the renderers (`look`, `ink`) find out for free where they have to work.
use std::cell::OnceCell;
use std::sync::Arc;

use crate::divide::{Divider, Gain, paper_gain};
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{blue, green, luma, red, round};
use crate::paper::PaperModel;
use crate::rows::{Spans, find_spans};

#[derive(Clone, Copy, Debug)]
pub struct ToneStats {
    /// Typical paper luma after dividing by the paper (≈ 245 … 255).
    pub paper: f64,
    /// Typical luma of the cores of ink (median of clearly dark pixels); None when there is none.
    pub ink: Option<f64>,
    /// 0.5th percentile of the luma of the whole page.
    pub dark: f64,
    /// Share of pixels clearly darker than paper (< 0.55 · paper).
    pub ink_fraction: f64,
}

/// Tone statistics from a histogram of the luma of a page divided by its paper.
pub fn stats_of(hist: &[f64; 256]) -> ToneStats {
    let total = |lo: usize, hi: usize| hist[lo..=hi].iter().fold(0.0, |a, v| a + v);
    let part = |p: f64, lo: usize, hi: usize| {
        let t = total(lo, hi);
        if t == 0.0 {
            return None;
        }
        let mut acc = 0.0;
        for (i, v) in hist.iter().enumerate().take(hi + 1).skip(lo) {
            acc += v;
            if acc >= p * t {
                return Some(i as f64);
            }
        }
        Some(hi as f64)
    };
    let n = total(0, 255);
    let paper = part(0.5, 128, 255).unwrap_or(250.0).max(160.0);
    let ink_to = (0.55 * paper) as usize;
    let ink = total(0, ink_to);
    ToneStats {
        paper,
        ink: if ink >= 0.0005 * n { part(0.5, 0, ink_to) } else { None },
        dark: part(0.005, 0, 255).unwrap_or(f64::NAN),
        ink_fraction: ink / n,
    }
}

/// Tint (|R − Y| + |B − Y| of a cell's mean) from which a cell counts as coloured.
const TINT: u8 = 5;

/// A page with its paper model, summarized per cell of the model. All values are relative to the paper.
pub struct SparsePage {
    pub img: Arc<Image>,
    pub model: Arc<PaperModel>,
    pub gain: Gain,
    /// Mean colour of each cell, and its luma.
    pub mean: Vec<u32>,
    pub luma: Vec<u8>,
    /// Darkest green of each cell; 0 for cells that are not paper (or not opaque).
    pub darkest: Vec<u8>,
    /// Tint of each cell's mean colour.
    pub tint: Vec<u8>,
    stats: OnceCell<ToneStats>,
}

impl SparsePage {
    pub fn new(img: Arc<Image>, model: Arc<PaperModel>) -> Self {
        let gain = paper_gain(&model, 1.0);
        let n = model.gw * model.gh;
        let (mut mean, mut lumas, mut darkest, mut tint) = (vec![0u32; n], vec![0u8; n], vec![0u8; n], vec![0u8; n]);
        for i in 0..n {
            let p = model.small.px[i];
            let of = |v: u32, c: usize| ((v as f64 * gain.rgb[c][i] as f64) / 4096.0).min(255.0);
            let (r, g, b) = (of(red(p), 0), of(green(p), 1), of(blue(p), 2));
            let y = luma(r, g, b);
            mean[i] = (p & 0xff00_0000) | (((b + 0.5) as u32) << 16) | (((g + 0.5) as u32) << 8) | (r + 0.5) as u32;
            lumas[i] = (y + 0.5) as u8;
            tint[i] = ((r - y).abs() + (b - y).abs()).min(255.0) as u8;
            if model.paper[i] != 0 && p >> 24 == 255 {
                darkest[i] = of(model.cells.darkest[i] as u32, 1) as u8;
            }
        }
        Self { img, model, gain, mean, luma: lumas, darkest, tint, stats: OnceCell::new() }
    }

    /// Tone statistics of the page in its full size.
    pub fn stats(&self) -> &ToneStats {
        self.stats.get_or_init(|| stats_of(&self.histogram()))
    }

    /// Luma of a pixel relative to the paper.
    pub fn luma_at(&self, x: usize, y: usize) -> f64 {
        let c = self.cell_of(x, y);
        let p = self.img.px[y * self.img.width + x];
        let [r, g, b] = &self.gain.rgb;
        (0.299 * red(p) as f64 * r[c] as f64 + 0.587 * green(p) as f64 * g[c] as f64 + 0.114 * blue(p) as f64 * b[c] as f64) / 4096.0
    }

    /// The cell a pixel lies in.
    pub fn cell_of(&self, x: usize, y: usize) -> usize {
        let (gw, gh) = (self.model.gw, self.model.gh);
        (y * gh / self.img.height).min(gh - 1) * gw + (x * gw / self.img.width).min(gw - 1)
    }

    /// Luma histogram of the page divided by its paper: blank cells through their mean, the pixels of all other cells one by one
    /// (on every second or third row of a large page).
    fn histogram(&self) -> [f64; 256] {
        let (gw, gh) = (self.model.gw, self.model.gh);
        let (col_end, row_end) = (&self.model.cells.col_end, &self.model.cells.row_end);
        let mut hist = [0f64; 256];
        let mut marks = vec![0u8; gw * gh];
        let mut y0 = 0;
        for cy in 0..gh {
            let mut x0 = 0;
            for cx in 0..gw {
                let i = cy * gw + cx;
                if self.darkest[i] >= STATS_BLANK {
                    hist[self.luma[i] as usize] += ((row_end[cy] - y0) * (col_end[cx] - x0)) as f64;
                } else {
                    marks[i] = 1;
                }
                x0 = col_end[cx];
            }
            y0 = row_end[cy];
        }
        let step = round(self.img.height as f64 / gh as f64 / 2.0).max(1.0) as usize;
        let spans = find_spans(&marks, gw, col_end, 0);
        let mut divider = Divider::new(&self.img, &self.gain);
        let mut px = vec![0u32; self.img.width];
        let mut lumas = vec![0u8; self.img.width];
        let mut count = [0u32; 256];
        let mut y = 0;
        for cy in 0..gh {
            while y < row_end[cy] {
                for &(a, b) in spans.of(cy) {
                    divider.prepare(y, a, b);
                    let lumas = &mut lumas[..b - a];
                    divider.row(y, a, &mut px[..b - a], lumas);
                    for &v in lumas.iter() {
                        count[v as usize] += 1;
                    }
                }
                y += step;
            }
        }
        for (h, c) in hist.iter_mut().zip(count) {
            *h += (step * c as usize) as f64;
        }
        hist
    }
}

/// Luma this close to the paper cannot change any of the statistics but the paper's own median.
const STATS_BLANK: u8 = 225;

/// Where a renderer has to work.
pub struct Work {
    /// Cells that are not blank paper.
    pub active: Spans,
    /// The same with the surroundings its filters read.
    pub need: Spans,
    /// Cells with colour (stamps, coloured ink, photos …) and their rims.
    pub coloured: Spans,
    /// The same with one more pixel on each side.
    pub colour_need: Spans,
}

/// Cells whose darkest pixel is at least `white` and that have no tint are blank. `reach` = radius of the renderer's filters in pixels.
pub fn find_work(p: &SparsePage, white: i32, reach: usize) -> Work {
    let (gw, gh) = (p.model.gw, p.model.gh);
    let col_end = &p.model.cells.col_end;
    if gw == p.img.width {
        // a small image, analysed pixel by pixel: just do all of it
        let all = find_spans(&vec![1; gw * gh], gw, col_end, 0);
        return Work { active: all.clone(), need: all.clone(), coloured: all.clone(), colour_need: all };
    }
    let tinted: Vec<u8> = p.tint.iter().map(|&t| u8::from(t >= TINT)).collect();
    let marks: Vec<u8> = tinted.iter().zip(&p.darkest).map(|(&t, &d)| t | u8::from((d as i32) < white)).collect();
    let mut colour = dilate(&tinted, gw, 1, 1);
    colour.iter_mut().zip(&marks).for_each(|(c, m)| *c &= m);
    let cell = (p.img.width as f64 / gw as f64).min(p.img.height as f64 / gh as f64);
    let grown = |m: &[u8], px: usize| {
        let r = ((px + 1) as f64 / cell).ceil() as usize;
        find_spans(&dilate(m, gw, r, r), gw, col_end, 12)
    };
    Work {
        active: find_spans(&marks, gw, col_end, 12),
        need: grown(&marks, reach),
        coloured: find_spans(&colour, gw, col_end, 6),
        colour_need: grown(&colour, 1),
    }
}
