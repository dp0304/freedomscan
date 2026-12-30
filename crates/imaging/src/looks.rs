//! What looks know about a page beyond "ink on white paper": brighter or free of shadows while the paper keeps its colour, where faint
//! text has to be brought to full contrast, where the pictures are, how soft its edges are, and pages turned inside out.
use std::sync::LazyLock;

use crate::components::{Bounds, Runs, connected_runs};
use crate::curves::{Curve, through};
use crate::divide::{Divider, Gain};
use crate::image::Image;
use crate::look::Rgb;
use crate::morph::{dilate, erode, opening};
use crate::num::{blue, clamp, green, luma, luma_of, middle, pack, red, round, smoothstep};
use crate::paper::PaperModel;
use crate::plane::gauss_from_boxes;
use crate::rules::{Search, find_rules, strip_for};
use crate::sparse::SparsePage;

/// The paper's own colour relative to its luma. White paper takes the tint of the lamp (all channels within ≈ 10 %, along the
/// warm–cool axis): that is light and goes. Coloured paper — yellow slips, pink copies — is further out or off that axis, and stays.
pub fn paper_tint(level: Rgb) -> Rgb {
    let y = luma(level[0], level[1], level[2]).max(1.0);
    let [r, g, b] = level.map(|v| v / y);
    let cast = (r - 1.0).abs().max((g - 1.0).abs()).max((b - 1.0).abs());
    let off_axis = (r - 1.0 + 0.5 * (b - 1.0)).abs();
    let own = smoothstep(0.11, 0.2, cast).max(smoothstep(0.04, 0.08, off_axis));
    [r, g, b].map(|v| 1.0 + (v - 1.0) * own)
}

fn largest(v: Rgb) -> f64 {
    v[0].max(v[1]).max(v[2])
}

/// The page under even light.
struct Relit<'a> {
    /// Luma and colour of the paper.
    level: f64,
    tint: Rgb,
    /// Share of the shading that goes (0 … 1).
    even: f64,
    /// Then luma is taken through `curve` at constant hue, and `saturation` applied.
    curve: &'a Curve,
    saturation: f64,
}

fn relit(p: &SparsePage, o: &Relit) -> Image {
    let (img, model) = (&p.img, &p.model);
    let (w, h) = (img.width, img.height);
    let base = luma(model.level[0], model.level[1], model.level[2]).max(1.0);
    let n = model.gw * model.gh;
    let mut gain = Gain { gw: model.gw, gh: model.gh, rgb: std::array::from_fn(|_| vec![0f32; n]) };
    for i in 0..n {
        let own = [0, 1, 2].map(|c| model.rgb[c][i] as f64);
        let light = luma(own[0], own[1], own[2]).max(1.0);
        let target = 4096.0 * o.level * libm::pow(light / base, 1.0 - o.even);
        for c in 0..3 {
            gain.rgb[c][i] = ((target * o.tint[c]) / own[c].max(1.0)) as f32;
        }
    }
    let mut divider = Divider::new(img, &gain);
    let mut out = vec![0u32; w * h];
    let mut lumas = vec![0u8; w];
    let s = round(256.0 * o.saturation) as i32;
    for (y, row) in out.chunks_exact_mut(w).enumerate() {
        if y % divider.group == 0 {
            divider.prepare(y, 0, w);
        }
        divider.row(y, 0, row, &mut lumas);
        curve_row(row, &lumas, o.curve, s);
    }
    Image::new(w, h, out)
}

/// 65536 / y, at most 3 · 65536 / 255 above the slope of a black pixel (dark noise stays calm).
static GAIN: LazyLock<[i32; 256]> = LazyLock::new(|| std::array::from_fn(|y| round(65536.0 / y.max(24) as f64) as i32));

/// Luma through `curve`, colour differences scaled with it and by the saturation (8 fractional bits): hue stays.
fn curve_row(px: &mut [u32], lumas: &[u8], curve: &Curve, saturation: i32) {
    let gain = &*GAIN;
    for (p, &l) in px.iter_mut().zip(lumas) {
        let (y, t) = (l as i32, curve[l as usize] as i32);
        let k = saturation.wrapping_mul(gain[l as usize] * t + 128) >> 16; // saturation · t / y
        let of = |v: u32| level(t + ((v as i32 - y).wrapping_mul(k) >> 8));
        *p = pack(*p, of(red(*p)), of(green(*p)), of(blue(*p)));
    }
}

#[inline(always)]
fn level(v: i32) -> u32 {
    v.clamp(0, 255) as u32
}

/// Brighter: the light is evened out for the most part and lifted until the paper glows, mid tones come along, blacks stay. Nothing is
/// bleached: the paper keeps its tint.
pub fn brighten_page(p: &SparsePage) -> Image {
    let own = p.model.level;
    let y = luma(own[0], own[1], own[2]).max(1.0);
    // a quarter of the lamp's tint stays: warm, not yellow
    let mut tint = paper_tint(own);
    for (t, v) in tint.iter_mut().zip(own) {
        *t = 0.75 * *t + (0.25 * v) / y;
    }
    let curve = through(&[(0.0, 0.0), (70.0, 72.0), (150.0, 178.0), (225.0, 247.0), (255.0, 255.0)]);
    relit(p, &Relit { level: (251.0 / largest(tint)).min(248.0), tint, even: 0.85, curve: &curve, saturation: 1.08 })
}

/// No shadows: shading, shadows and the lamp's tint gone, everything else as photographed.
pub fn shadow_free_page(p: &SparsePage) -> Image {
    let tint = paper_tint(p.model.level);
    let same = std::array::from_fn(|v| v as u8);
    relit(p, &Relit { level: (252.0 / largest(tint)).min(246.0), tint, even: 1.0, curve: &same, saturation: 1.0 })
}

/// Exposure curve of a photo (see `photograph::photo_model`): its bright areas become white, faded blacks black again, and the darker it is the more
/// the shadows are lifted; less so when its border tells how light it was printed. With it comes how much brighter its mid tones get.
pub fn exposure(p: &SparsePage) -> (Curve, f64) {
    let mut hist = [0u32; 256];
    let mut n = 0;
    for (&l, _) in p.luma.iter().zip(&p.model.paper).filter(|(_, paper)| **paper == 0) {
        hist[l as usize] += 1;
        n += 1;
    }
    let at = |q: f64| {
        let mut v = 0;
        let mut acc = hist[0];
        while (acc as f64) < q * n as f64 && v < 255 {
            v += 1;
            acc += hist[v];
        }
        v as f64
    };
    let known = p.model.photo.as_ref().is_some_and(|q| q.light.is_some());
    let white = clamp(at(0.985), if known { 205.0 } else { 90.0 }, 250.0);
    let black = clamp(0.9 * (at(0.005) - 5.0), 0.0, (0.3 * white).min(48.0));
    let mid = clamp(at(0.5), black + 8.0, (white - 4.0).min(200.0).max(black + 8.0));
    let gamma = libm::log(0.5) / libm::log((mid - black) / (white - black));
    let gamma = clamp(gamma, if known { 0.85 } else { 0.62 }, if known { 1.0 } else { 0.92 });
    let tone: Curve = std::array::from_fn(|v| {
        let v = v as f64;
        let top = if v > white { (5.0 * (v - white)) / (256.0 - white) } else { 0.0 };
        (clamp(250.0 * libm::pow(clamp((v - black) / (white - black), 0.0, 1.0), gamma) + top, 0.0, 255.0) + 0.5) as u8
    });
    let m = mid.max(30.0);
    let faded = if black > 0.0 { 230.0 / (white - black) } else { 0.0 };
    (tone, clamp((tone[m as usize] as f64 / m).max(faded), 1.0, 2.2))
}

/// Black and white, or sepia: whatever is equally bright has the same colour.
pub fn is_mono(p: &SparsePage) -> bool {
    // per step of brightness: how many, red and blue without the luma, their squares
    let mut sum = [[0f64; 5]; 16];
    let mut n = 0;
    for ((&c, &l), _) in p.mean.iter().zip(&p.luma).zip(&p.model.paper).filter(|(_, paper)| **paper == 0) {
        let (r, b) = (red(c) as f64 - l as f64, blue(c) as f64 - l as f64);
        for (s, v) in sum[l as usize >> 4].iter_mut().zip([1.0, r, b, r * r, b * b]) {
            *s += v;
        }
        n += 1;
    }
    let own = sum.iter().filter(|s| s[0] > 0.0).fold(0.0, |own, &[k, r, b, rr, bb]| own + (rr - (r * r) / k + bb - (b * b) / k));
    own < (7 * 7 * n) as f64
}

/// Areas the paper model did not classify as paper — photos, colour fills, dark blocks — as weights 0 … 255 on the model grid (soft
/// edges). `print`: cells that are paper all the same.
pub fn picture_grid(model: &PaperModel, print: Option<&[u8]>) -> Vec<u8> {
    match print {
        None => pictures_beside(&model.paper, model.gw, model.gh),
        Some(print) => {
            let own: Vec<u8> = model.paper.iter().zip(print).map(|(a, b)| a | b).collect();
            pictures_beside(&own, model.gw, model.gh)
        }
    }
}

/// The same, told from which of `gw` × `gh` cells are paper (not 0).
pub fn pictures_beside(paper: &[u8], gw: usize, gh: usize) -> Vec<u8> {
    let other: Vec<u8> = paper.iter().map(|&p| if p != 0 { 0 } else { 255 }).collect();
    // Drop isolated non-paper cells, then grow by the closing radius: thin parts of a picture (tapering edges, which the closing treated
    // like ink) belong to it too.
    let solid = opening(&other, gw, 1);
    if !solid.contains(&255) {
        return vec![0; gw * gh];
    }
    let r = round(gw.max(gh) as f64 / 100.0).max(2.0) as usize;
    let grown: Vec<f32> = dilate(&solid, gw, r, r).iter().map(|&v| v as f32).collect();
    gauss_from_boxes(&grown, gw, gh, r as f64 / 2.0).iter().map(|&v| (v as f64 + 0.5) as u8).collect()
}

/// Size and place of every component of a mask of cells; what `light` says of a cell is counted, too.
struct Shape {
    area: usize,
    light: usize,
    bounds: Bounds,
}

fn shapes(runs: &Runs, gw: usize, gh: usize, light: impl Fn(usize) -> bool) -> Vec<Shape> {
    let mut out: Vec<Shape> = (0..=runs.count).map(|_| Shape { area: 0, light: 0, bounds: Bounds::none(gw, gh) }).collect();
    for (c, y, from, to) in runs.iter() {
        let s = &mut out[c];
        s.area += to - from;
        s.light += (y * gw + from..y * gw + to).filter(|&i| light(i)).count();
        s.bounds.add(y, from, to);
    }
    out
}

/// Pictures worth keeping apart from the page (photos, filled boxes, title bars), as weights 0 … 255 on the model grid: areas without
/// `paper` at least 4 % of the page high and wide and mostly filled — not thick strokes, tables or seals.
pub fn large_pictures(paper: &[u8], gw: usize, gh: usize) -> Vec<u8> {
    let other: Vec<u8> = paper.iter().map(|&v| u8::from(v == 0)).collect();
    let runs = connected_runs(&opening(&other, gw, 2), gw, gh, false);
    let least = 0.04 * gw.max(gh) as f64;
    let keep: Vec<bool> = shapes(&runs, gw, gh, |_| false)
        .iter()
        .map(|s| {
            s.area > 0 && {
                let (w, h) = (s.bounds.width() as f64, s.bounds.height() as f64);
                w >= least && h >= least && s.area as f64 >= 0.45 * w * h
            }
        })
        .collect();
    let mut out = vec![0u8; gw * gh];
    for (_, y, from, to) in runs.iter().filter(|r| keep[r.0]) {
        out[y * gw + from..y * gw + to].fill(255);
    }
    // holes (bright parts of a photo that passed for paper) belong to it: whatever is not connected to the edge of the page
    let mut closed = erode(&dilate(&out, gw, 2, 2), gw, 2, 2);
    let rest = connected_runs(&closed.iter().map(|&v| u8::from(v == 0)).collect::<Vec<_>>(), gw, gh, false);
    let mut open = vec![false; rest.count + 1];
    for (c, y, from, to) in rest.iter() {
        open[c] |= y == 0 || y == gh - 1 || from == 0 || to == gw;
    }
    for (_, y, from, to) in rest.iter().filter(|r| !open[r.0]) {
        closed[y * gw + from..y * gw + to].fill(255);
    }
    closed
}

/// Print that the paper model took for pictures, as a mask of model cells: the big letters of a small card or a headline, whose gaps
/// are too narrow to pass for paper, and dense spots within small characters. Letters are at most 7 % of the page high, do not fill
/// their box and have gaps nearly as bright as the paper; photos are larger, filled bars and logos have no gaps. And no picture is
/// smaller than a line of text.
pub fn big_print(p: &SparsePage) -> Vec<u8> {
    let (gw, gh) = (p.model.gw, p.model.gh);
    let mut out = vec![0u8; gw * gh];
    let other: Vec<u8> = p.model.paper.iter().map(|&v| u8::from(v == 0)).collect();
    let runs = connected_runs(&other, gw, gh, true);
    let (high, tiny) = (0.07 * gw.max(gh) as f64, 0.025 * gw.max(gh) as f64);
    let print: Vec<bool> = shapes(&runs, gw, gh, |i| p.luma[i] >= 225)
        .iter()
        .map(|s| {
            s.area > 0 && {
                let (w, h, area) = (s.bounds.width() as f64, s.bounds.height() as f64, s.area as f64);
                w.max(h) <= tiny || (w.min(h) <= high && s.light as f64 >= 0.1 * area && area <= 0.93 * w * h)
            }
        })
        .collect();
    for (_, y, from, to) in runs.iter().filter(|r| print[r.0]) {
        out[y * gw + from..y * gw + to].fill(1);
    }
    out
}

/// From this level on nothing on the page counts as ink (paper noise and texture stay below it).
const FAINTEST: u8 = 212;
/// … where a lamp all but washes the paper out, noise and texture go with it, and so does the print: what is left of it is much
/// fainter, but can still be told.
const FAINTEST_WASHED: f64 = 240.0;
/// How washed out the paper is (0 … 1), by the light on it.
fn washed(light: f32) -> f64 {
    clamp((light as f64 - 226.0) / 18.0, 0.0, 1.0)
}
/// Ink of this darkness speaks for itself, coloured ink (pens, stamps, carbon copies) a little sooner.
const PLAIN_INK: usize = 90;
const PLAIN_COLOUR: usize = 77;
/// Tint (see `SparsePage`) from which a cell's ink is coloured.
const COLOURED: u8 = 14;
/// Side of the blocks (in cells) ink is looked at in.
const BLOCK: usize = 4;
/// Largest contrast (value as in `ink_contrast`: × 6.5), except on paper that is all but washed out: × 9.
const MOST: f64 = 176.0;
/// Darkness that stays as it is, by contrast value: paper noise, less where the paper is washed out.
pub static STILL: LazyLock<Curve> =
    LazyLock::new(|| std::array::from_fn(|b| round(20.0 - 13.0 * clamp((b as f64 - MOST) / (255.0 - MOST), 0.0, 1.0)) as u8));
/// Contrast value that takes ink of this darkness to that of good print (as far as it goes).
static RAISE: LazyLock<Curve> = LazyLock::new(|| {
    std::array::from_fn(|d| {
        let still = |b: usize| STILL[b] as f64;
        let mut b = 0;
        while b < 255 && still(b) + ((d as f64 - still(b)) * (32 + b) as f64) / 32.0 < 255.0 - 42.0 {
            b += 1;
        }
        b as u8
    })
});

/// Local contrast for smart HD, per model cell: faint text (pencil, carbon copies, soft focus, thin print, print under the glare of a
/// lamp) is stretched until its darkest strokes are as dark as good print. Value b: darkness beyond `STILL[b]` × (1 + b / 32).
///
/// Not everything faint is text to be saved. Print shining through from the back, the pattern of a certificate, watermarks, creases and
/// the pale rules of notebooks are meant to be faint. Glare gives itself away: it adds light, so the paper gets brighter while the step
/// from paper to ink — in the photo, before the page is evened out — stays what it is in the print around it.
///
/// `pictures`: weight per cell of photos and filled areas; nothing happens there. `print`: cells of big letters (`big_print`).
pub fn ink_contrast(p: &SparsePage, pictures: &[u8], print: &[u8]) -> Vec<u8> {
    let model = &p.model;
    let (gw, gh) = (model.gw, model.gh);
    let n = gw * gh;
    let light = &model.rgb[1];
    let mut ink = vec![255u8; n];
    for i in 0..n {
        let v = if model.paper[i] != 0 {
            p.darkest[i] as f64
        } else if print[i] != 0 {
            ((model.cells.darkest[i] as f64 * p.gain.rgb[1][i] as f64) / 4096.0).min(255.0)
        } else {
            continue;
        };
        if v < FAINTEST as f64 + (FAINTEST_WASHED - FAINTEST as f64) * washed(light[i]) {
            ink[i] = v as u8;
        }
    }
    without_rules(p, &mut ink);
    let (bw, bh) = (gw.div_ceil(BLOCK), gh.div_ceil(BLOCK));
    let Some(text) = text_blocks(p, &ink, bw, bh) else { return vec![0; n] };
    let size = gw.max(gh) as f64 / 90.0;
    let local = darkest_near(&ink, &text, bw, gw, gh, round(size * 0.6).max(2.0) as usize);
    // Smoothed as the share of the contrast that is left (1 / factor): faint ink beside good print must not make the print bolder.
    // Blank paper has no say.
    let mut any = false;
    let (mut left, mut say) = (vec![0f32; n], vec![0f32; n]);
    for i in 0..n {
        let near = local[i];
        let mut share = 1.0;
        if near != 0 {
            let raise = (RAISE[(near >> 8) as usize] as f64).min(MOST + (255.0 - MOST) * washed(light[i])) * (near & 255) as f64;
            share = 32.0 / (32.0 + raise / 255.0);
        }
        any |= share < 1.0;
        say[i] = if near != 0 { 1.0 } else { 0.05 };
        left[i] = (say[i] as f64 * share) as f32;
    }
    if !any {
        return vec![0; n];
    }
    let sum = gauss_from_boxes(&left, gw, gh, size * 0.5);
    let of = gauss_from_boxes(&say, gw, gh, size * 0.5);
    (0..n).map(|i| ((32.0 * (of[i] as f64 / sum[i] as f64 - 1.0) * (255 - pictures[i]) as f64) / 255.0 + 0.5) as u8).collect()
}

/// The darkest ink within `r` cells and how sure it is that it is text: darkness << 8 | weight of its block; 0 = none.
fn darkest_near(ink: &[u8], text: &[u8], bw: usize, gw: usize, gh: usize, r: usize) -> Vec<u16> {
    let (mut across, mut out) = (vec![0u16; gw * gh], vec![0u16; gw * gh]);
    for y in 0..gh {
        let row = &mut across[y * gw..(y + 1) * gw];
        for (x, &k) in ink[y * gw..(y + 1) * gw].iter().enumerate().filter(|(_, k)| **k != 255) {
            let v = ((255 - k) as u16) << 8 | text[y / BLOCK * bw + x / BLOCK] as u16;
            row[x.saturating_sub(r)..(x + r + 1).min(gw)].iter_mut().for_each(|o| *o = v.max(*o));
        }
    }
    for y in 0..gh {
        let row = &across[y * gw..(y + 1) * gw];
        for v in y.saturating_sub(r)..(y + r + 1).min(gh) {
            out[v * gw..(v + 1) * gw].iter_mut().zip(row).for_each(|(o, &a)| *o = a.max(*o));
        }
    }
    out
}

/// How sure it is, 0 … 255, that the ink of a block is text of the page (see `ink_contrast`); None when there is none.
fn text_blocks(p: &SparsePage, ink: &[u8], bw: usize, bh: usize) -> Option<Vec<u8>> {
    let gw = p.model.gw;
    let light = &p.model.rgb[1];
    let n = bw * bh;
    // darkness of the darkest ink of a block, the paper there, and the strongest tint
    let (mut depth, mut bright, mut tint) = (vec![0u8; n], vec![0f32; n], vec![0u8; n]);
    for (i, &k) in ink.iter().enumerate().filter(|(_, k)| **k != 255) {
        let b = i / gw / BLOCK * bw + i % gw / BLOCK;
        if 255 - k > depth[b] {
            depth[b] = 255 - k;
            bright[b] = light[i];
        }
        tint[b] = tint[b].max(p.tint[i]);
    }
    let mut hist = [0u32; 256];
    let mut inked = 0;
    for &d in depth.iter().filter(|d| **d > 255 - FAINTEST) {
        hist[d as usize] += 1;
        inked += 1;
    }
    if inked == 0 {
        return None;
    }
    // (on a page where hardly anything is plain ink, the darker third of it has to do)
    let mut plain = PLAIN_INK;
    if (hist[PLAIN_INK..].iter().sum::<u32>() as f64) < 0.1 * inked as f64 {
        let mut acc = 0;
        plain = 255;
        while (acc as f64) < 0.33 * inked as f64 && plain > 65 {
            acc += hist[plain];
            plain -= 1;
        }
    }

    // A line in grey or pencil is not equally dark everywhere: its blocks are judged by what they and the ink like them make together,
    // or part of the line would come out black and the rest grey.
    let (typical, company) = ink_around(&depth, bw, bh);
    let beside = dilate(&depth, bw, 6, 6);
    let mut sure = vec![0u8; n];
    // (a crossing of two pale lines is no text)
    for i in (0..n).filter(|&i| company[i] >= 4) {
        let enough = if tint[i] >= COLOURED {
            plain.min(PLAIN_COLOUR)
        } else if beside[i] as u32 > 2 * depth[i] as u32 {
            plain + 10
        } else {
            plain
        } as f64;
        sure[i] = (255.0 * smoothstep(enough - 30.0, enough + 20.0, typical[i] as f64) + 0.5) as u8;
    }
    if !sure.iter().any(|&s| s >= 128) {
        return None;
    }

    // The step from paper to ink that such ink makes in the photo (where the paper is nearly as bright as the photo can show, part of
    // it is lost), carried on over the page (a little less with the distance); fainter ink that still makes half of it is the same print
    // under glare, and so is what stands beside it. Where the paper is brighter than there, a camera shows bright tones closer together:
    // less will do.
    let (mut reach, mut lit) = (vec![0f32; n], vec![0f32; n]);
    for i in (0..n).filter(|&i| sure[i] >= 128) {
        reach[i] = (typical[i] as f64 * bright[i] as f64) as f32;
        lit[i] = bright[i];
    }
    const FAR: f64 = 0.995;
    let mut carry = |from: usize, to: usize| {
        let v = FAR * reach[from] as f64;
        if v > reach[to] as f64 {
            reach[to] = v as f32;
            lit[to] = lit[from];
        }
    };
    for i in 0..n {
        if i % bw > 0 {
            carry(i - 1, i);
        }
        if i >= bw {
            carry(i - bw, i);
        }
    }
    for i in (0..n).rev() {
        if i % bw < bw - 1 {
            carry(i + 1, i);
        }
        if i + bw < n {
            carry(i + bw, i);
        }
    }
    let mut glare = vec![0u8; n];
    for i in (0..n).filter(|&i| depth[i] != 0 && sure[i] != 255) {
        let bright = bright[i] as f64;
        let half = (0.5 - 0.3 * clamp((bright - 235.0) / 15.0, 0.0, 1.0)) * clamp(lit[i] as f64 / bright, 0.7, 1.0);
        glare[i] = (255.0 * smoothstep(0.85, 1.05, (typical[i] as f64 * bright) / (half * reach[i] as f64)) + 0.5) as u8;
    }
    let around = dilate(&glare, bw, 2, 2);
    sure.iter_mut().zip(&around).for_each(|(s, &a)| *s = a.max(*s));
    Some(sure)
}

/// Blocks (to each side) over which ink that is about equally dark is looked at together.
const AROUND: usize = 12;
/// Ink from this darkness on needs no second look: whatever it is taken together with is dark, too.
const BLACK: u8 = 150;
/// Say of ink by the difference in darkness (64 × the difference of the logarithms).
static ALIKE: LazyLock<[f32; 48]> = LazyLock::new(|| {
    std::array::from_fn(|i| {
        let d = i as f64 / 64.0 / 0.2;
        libm::exp(-(d * d) / 2.0) as f32
    })
});
static LOG: LazyLock<[f32; 256]> = LazyLock::new(|| std::array::from_fn(|d| (64.0 * libm::log(d.max(1) as f64)) as f32));

/// Per block with ink: how dark ink like it is around it, and how many blocks with such ink are right beside it (with itself).
fn ink_around(depth: &[u8], bw: usize, bh: usize) -> (Vec<f32>, Vec<u8>) {
    let (alike, log) = (&*ALIKE, &*LOG);
    let mut typical: Vec<f32> = depth.iter().map(|&d| d as f32).collect();
    let mut company = vec![0u8; bw * bh];
    let near = dilate(depth, bw, 2, 2);
    // the blocks that carry their line, not the rim of darker ones, row by row
    let mut own: Vec<(usize, u8)> = Vec::new();
    let mut start = vec![0];
    for y in 0..bh {
        for x in 0..bw {
            let d = depth[y * bw + x];
            if d > 255 - FAINTEST && d as f64 >= 0.8 * near[y * bw + x] as f64 {
                own.push((x, d));
            }
        }
        start.push(own.len());
    }
    let mut first = vec![0; bh];
    for y in 0..bh {
        let rows = y.saturating_sub(AROUND)..(y + AROUND + 1).min(bh);
        first[rows.clone()].copy_from_slice(&start[rows.clone()]);
        for x in 0..bw {
            let i = y * bw + x;
            let d = depth[i];
            if d <= 255 - FAINTEST {
                continue;
            }
            for v in y.saturating_sub(2)..(y + 3).min(bh) {
                let row = &depth[v * bw + x.saturating_sub(2)..v * bw + (x + 3).min(bw)];
                company[i] += row.iter().filter(|e| **e as f64 >= 0.6 * d as f64).count() as u8;
            }
            if d >= BLACK {
                continue;
            }
            let (mut sum, mut of) = (0.0, 0.0);
            for v in rows.clone() {
                let end = start[v + 1];
                while first[v] < end && own[first[v]].0 + AROUND < x {
                    first[v] += 1;
                }
                for &(_, other) in own[first[v]..end].iter().take_while(|o| o.0 <= x + AROUND) {
                    let unlike = (log[other as usize] as f64 - log[d as usize] as f64).abs();
                    if unlike < 48.0 {
                        let say = alike[unlike as usize] as f64;
                        sum += say * other as f64;
                        of += say;
                    }
                }
            }
            if of > 0.0 {
                typical[i] = (sum / of) as f32;
            }
        }
    }
    (typical, company)
}

/// Takes the long lines out of an ink map (255 = none): rules of notebooks, forms and tables, bars.
fn without_rules(p: &SparsePage, ink: &mut [u8]) {
    let (gw, gh) = (p.model.gw, p.model.gh);
    let level = 255 - FAINTEST;
    let dark: Vec<u8> = ink.iter().map(|&v| if v == 255 { 0 } else { (255 - v).max(level) }).collect();
    for rule in find_rules(&dark, gw, gh, Search { level, strip: strip_for(gw.max(gh)), most: 6.0 }, None) {
        let (along, across, breadth) = if rule.horizontal { (1, gw, gh as i32) } else { (gw, 1, gw as i32) };
        let half = (rule.thick / 2.0).ceil() as i32;
        // On this grid a row of small or soft print looks like a line, too. But all along a line there is the same amount of ink; a thin
        // one that writing crosses is at least equally dark.
        let (mut depth, mut amount) = (Vec::new(), Vec::new());
        let (from, to) = (rule.from as usize, rule.to as usize);
        for t in from..=to {
            let c = (round(rule.at(t as f64)) as i32).clamp(0, breadth - 1);
            let near = (c - half - 1).max(0)..=(c + half + 1).min(breadth - 1);
            amount.push(near.map(|v| (250 - p.luma[v as usize * across + t * along] as i32).max(0)).sum::<i32>() as f64);
            depth.push(dark[c as usize * across + t * along] as f64);
        }
        if share_alike(&amount, 0.3, 8.0) < 0.85 && (rule.thick > 2.0 || share_alike(&depth, 0.0, 30.0) < 0.65) {
            continue;
        }
        for t in from..=to {
            let c = round(rule.at(t as f64)) as i32;
            for v in (c - half).max(0)..=(c + half).min(breadth - 1) {
                ink[v as usize * across + t * along] = 255;
            }
        }
    }
}

/// Share of the values within ± (`part` × median + `off`) of their median.
fn share_alike(values: &[f64], part: f64, off: f64) -> f64 {
    let m = middle(&mut values.to_vec());
    values.iter().filter(|v| (**v - m).abs() <= part * m + off).count() as f64 / values.len() as f64
}

/// Steepness of the page's edges: median over strong edges of (largest step between neighbours) / (range over 9 pixels). ≈ 0.45–0.7 in
/// focus, below 0.35 when soft; None without edges. Reads every 8th row and column of cells with ink.
pub fn edge_steepness(p: &SparsePage) -> Option<f64> {
    let (w, h) = (p.img.width, p.img.height);
    let gw = p.model.gw;
    let (col_end, row_end) = (&p.model.cells.col_end, &p.model.cells.row_end);
    let mut hist = [0u32; 101];
    let mut count = 0;
    let mut edge = |at: usize, step: usize| {
        let v: [i32; 9] = std::array::from_fn(|k| green(p.img.px[at + k * step]) as i32);
        let range = v.iter().fold(0, |a, v| a.max(*v)) - v.iter().fold(255, |a, v| a.min(*v));
        if range >= 60 {
            let steep = (1..9).map(|k| (v[k] - v[k - 1]).abs()).fold(0, i32::max);
            hist[round((100 * steep) as f64 / range as f64) as usize] += 1;
            count += 1;
        }
    };
    for cy in (1..p.model.gh.saturating_sub(1)).step_by(2) {
        for cx in 1..gw.saturating_sub(1) {
            let dark = p.darkest[cy * gw + cx];
            if dark >= 170 || dark == 0 {
                continue;
            }
            let x = (col_end[cx - 1] + col_end[cx]) >> 1;
            let y = (row_end[cy - 1] + row_end[cy]) >> 1;
            if x >= 4 && x + 5 < w {
                edge(y * w + x - 4, 1);
            }
            if y >= 4 && y + 5 < h {
                edge((y - 4) * w + x, w);
            }
        }
    }
    if count < 40 {
        return None;
    }
    let mut acc = 0;
    let half = hist.iter().position(|&n| {
        acc += n;
        acc as f64 >= count as f64 / 2.0
    })?;
    Some(half as f64 / 100.0)
}

/// Light and dark swapped at constant hue: red stays red.
pub fn flip_luma(img: &Image) -> Image {
    let flip = |&p: &u32| {
        let (r, g, b) = (red(p) as i32, green(p) as i32, blue(p) as i32);
        let k = 255 - 2 * ((77 * r + 150 * g + 29 * b + 128) >> 8);
        pack(p, level(r + k), level(g + k), level(b + k))
    };
    Image::new(img.width, img.height, img.px.iter().map(flip).collect())
}

/// Turns a picture into its photographic negative.
pub fn negate(img: &mut Image) {
    img.px.iter_mut().for_each(|p| *p ^= 0xff_ffff);
}

/// Mostly dark (blackboard, blueprint, a screen in dark mode)?
pub fn is_dark(model: &PaperModel) -> bool {
    let px = &model.small.px;
    let dark = px.iter().filter(|p| ((luma_of(**p) + 0.5) as u8) < 110).count();
    dark as f64 >= 0.7 * px.len() as f64
}
