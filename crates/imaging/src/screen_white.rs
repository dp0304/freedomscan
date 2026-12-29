//! The white of a photographed screen. Its red, green and blue dots lie side by side, and so do the places where a photo of it is
//! lightest in red, in green and in blue: a fine coloured pattern, a few cells of the paper model wide. The closing behind the model
//! follows the lightest of every channel by itself, up to a white that the paper has nowhere, and divided by it the paper comes out
//! pale green: half of a camera's pixels are green, so green swings least.
//!
//! `usual_white` gives the model the colour most of the paper has and leaves its light (looks reckon with that). What is printed as
//! finely, the pattern of a certificate or squared paper, has to keep its colour. It gives itself away: ink takes light from all
//! channels in the same place, while the pattern of a screen moves on from red to blue.
use crate::channel::box_blur;
use crate::num::{int, luma, luma_of};
use crate::resample::upsample_plane;

/// The page is looked at in so many places across and down; it takes so many cells of bare paper to tell what is usual in one.
const PLACES: usize = 20;
const CELLS: u32 = 100;
/// Bare paper has at least so much of the light of the model: ink and its soft rims have less.
const BARE: f64 = 0.85;
/// Its ratios to the model are counted in so many classes, from 0.7 to 1.3.
const CLASSES: usize = 200;
const CLASS: f64 = 0.6 / CLASSES as f64;
/// So much (of the light) the channels of the usual paper differ from each other where the model has a wrong colour; of less, nothing is taken off up to the first.
const TINTED: [f64; 2] = [4.0 / 255.0, 6.0 / 255.0];
/// … and so much green is ahead of the others.
const GREEN: f64 = 2.0 / 255.0;
/// A screen: the share of such places, the share of the page that is paper (a card with a fine pattern is mostly printed), and how far red and blue lie apart there.
const MANY: f64 = 0.25;
const PAGE: f64 = 0.75;
const APART: f64 = 0.006;
/// Most that a channel of the model is moved.
const MOST: f64 = 0.12;

/// Corrects the model (w × h) of a photographed screen. Returns how much darker than white, of 255, the pattern makes its paper in one
/// channel or another; 0 when it is no screen, and then nothing has changed.
pub fn usual_white(
    px: &[u32],
    paper: &[u8],
    tints: Option<&[u8]>,
    paper_fraction: f64,
    rgb: &mut [Vec<f32>; 3],
    w: usize,
    h: usize,
) -> f64 {
    if paper_fraction < PAGE {
        return 0.0;
    }
    const N: usize = PLACES * PLACES;
    let bare = |i: usize, rgb: &[Vec<f32>; 3]| {
        paper[i] != 0
            && tints.is_none_or(|t| t[i] == 0)
            && luma_of(px[i]) >= BARE * luma(rgb[0][i] as f64, rgb[1][i] as f64, rgb[2][i] as f64)
    };
    let mut hist = vec![[[0u32; CLASSES]; 3]; N];
    let mut cells = vec![0u32; N];
    for y in 0..h {
        let row = y * PLACES / h * PLACES;
        for x in 0..w {
            let i = y * w + x;
            if !bare(i, rgb) {
                continue;
            }
            let k = row + x * PLACES / w;
            cells[k] += 1;
            for c in 0..3 {
                let ratio = ((px[i] >> (8 * c)) & 255) as f64 / rgb[c][i] as f64;
                let q = int((ratio - 0.7) / CLASS);
                if q >= 0 && (q as usize) < CLASSES {
                    hist[k][c][q as usize] += 1;
                }
            }
        }
    }
    let mut factors = [vec![1f32; N], vec![1f32; N], vec![1f32; N]];
    let mut green = Vec::new();
    let mut depths = Vec::new();
    for k in 0..N {
        if cells[k] < CELLS {
            continue;
        }
        let usual = [0, 1, 2].map(|c| median(&hist[k][c]));
        let most = usual[0].max(usual[1]).max(usual[2]);
        let least = usual[0].min(usual[1]).min(usual[2]);
        depths.push(255.0 * (1.0 - least));
        if most - least <= TINTED[0] {
            continue;
        }
        if usual[1] - usual[0].max(usual[2]) >= GREEN {
            green.push(k);
        }
        let light = luma(usual[0], usual[1], usual[2]);
        let share = ((most - least - TINTED[0]) / (TINTED[1] - TINTED[0])).min(1.0);
        for c in 0..3 {
            factors[c][k] = (1.0 + share * (usual[c] / light - 1.0).clamp(-MOST, MOST)) as f32;
        }
    }
    if (green.len() as f64) < MANY * depths.len() as f64 || depths.is_empty() {
        return 0.0;
    }
    // (0: not bare)
    let mut red_blue = vec![[0f32; 2]; w * h];
    for (i, v) in red_blue.iter_mut().enumerate() {
        if bare(i, rgb) {
            *v = [((px[i] & 255) as f64 / rgb[0][i] as f64) as f32, (((px[i] >> 16) & 255) as f64 / rgb[2][i] as f64) as f32];
        }
    }
    let mut shifts: Vec<f64> = green
        .iter()
        .map(|&k| {
            let (x, y) = (k % PLACES, k / PLACES);
            let cols = ((x * w).div_ceil(PLACES).max(1), ((x + 1) * w).div_ceil(PLACES).min(w - 1));
            let rows = ((y * h).div_ceil(PLACES).max(1), ((y + 1) * h).div_ceil(PLACES).min(h - 1));
            apart(&red_blue, w, cols, rows)
        })
        .collect();
    if shifts.is_empty() || crate::num::middle(&mut shifts) < APART {
        return 0.0;
    }

    // (a place that cannot tell is like those around it)
    let say: Vec<f32> = cells.iter().map(|&c| if c < CELLS { 0.0 } else { c as f32 }).collect();
    let around = box_blur(&say, PLACES, PLACES, 1);
    for (f, plane) in factors.iter().zip(rgb) {
        let own: Vec<f32> = f.iter().zip(&say).map(|(v, s)| ((*v as f64 - 1.0) * *s as f64) as f32).collect();
        let sum = box_blur(&own, PLACES, PLACES, 1);
        let share: Vec<f32> = sum.iter().zip(&around).map(|(v, a)| (1.0 + *v as f64 / (*a as f64).max(1.0)) as f32).collect();
        let by = upsample_plane(&share, PLACES, PLACES, w, h);
        plane.iter_mut().zip(&by).for_each(|(p, b)| *p = (*p as f64 * *b as f64) as f32);
    }
    crate::num::middle(&mut depths).min(255.0 * MOST)
}

/// Median of the ratios counted.
fn median(hist: &[u32; CLASSES]) -> f64 {
    let all = hist.iter().sum::<u32>() as f64;
    let mut q = 0;
    let mut below = 0.0;
    while q < CLASSES - 1 && below + (hist[q] as f64) < all / 2.0 {
        below += hist[q] as f64;
        q += 1;
    }
    0.7 + CLASS * (q as f64 + (all / 2.0 - below) / (hist[q] as f64).max(1.0))
}

/// How far apart the patterns of red and blue lie in some cells: the correlation of red with the rise of blue from the cell before to
/// the cell after, squared, across and down together, less what chance makes of so few cells. Where both are dark in the same cells
/// blue rises as much before as after them: 0.
fn apart(red_blue: &[[f32; 2]], w: usize, (x0, x1): (usize, usize), (y0, y1): (usize, usize)) -> f64 {
    let mut sum = 0.0;
    for step in [1, w] {
        let [mut n, mut v, mut vv, mut e, mut ee, mut ve] = [0f64; 6];
        for y in y0..y1 {
            for i in y * w + x0..(y * w + x1).max(y * w + x0) {
                let red = red_blue[i][0] as f64;
                let bare = red > 0.0 && red_blue[i - step][0] > 0.0 && red_blue[i + step][0] > 0.0;
                if !bare {
                    continue;
                }
                let rise = red_blue[i + step][1] as f64 - red_blue[i - step][1] as f64;
                n += 1.0;
                v += red;
                vv += red * red;
                e += rise;
                ee += rise * rise;
                ve += red * rise;
            }
        }
        if n < 2.0 {
            continue;
        }
        let both = ve - (v * e) / n;
        sum += (both * both) / ((vv - (v * v) / n) * (ee - (e * e) / n)).max(1e-9) - 1.0 / n;
    }
    sum
}
