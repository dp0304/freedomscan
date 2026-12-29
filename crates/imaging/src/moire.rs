//! Moiré: photographing a screen, or a halftone print, samples a fine periodic pattern with the camera's own pixel grid; the beat shows up
//! as stripes or rosettes in luma and, through the colour filter array, as rainbow bands. This is how it is found; `demoire` takes it off.
//!
//! Hann-windowed 128² Fourier tiles across the page (luma and chroma), spectra averaged (each tile normalized to unit power, so busy tiles
//! don't dominate); a periodic pattern is a sharp off-axis peak far above the radial median of the spectrum. Text-line / column rhythm (on
//! the axes) and natural 1/f content have no such peaks. A peak counts when its pattern covers the page (a screen) or, where present,
//! carries a large share of the local detail (a halftone print, a screen's pixel beat) — a document's own fine lines (guilloche, security
//! print) and resampling residue spread theirs over many frequencies. The rainbow bands of a photographed screen are often curved (the beat
//! drifts across the frame), which smears any peak: they are measured directly as the page's typical colour texture at periods 3 … 24 px
//! (median over the tiles; printed pages, even guilloche cards, stay ≤ ≈ 2.5 levels). Where the camera nearly keeps step with the screen,
//! the bands are broader than a tile can tell: waves of colour over the whole paper (`waves`).
//!
//! Everything is measured on the page resampled to a fixed size (long side 1400 px, ≈ 120 dpi on A4), i.e. relative to the document, not to
//! the photo's pixels: a 1400 px preview and the full photo of the same page get the same answer.
use std::borrow::Cow;
use std::f64::consts::PI;

use crate::fourier::{Fourier, Tile, tile, transpose};
use crate::image::Image;
use crate::num::{blue, clamp, green, hypot, luma, middle, red, round};
use crate::resample::{fast_downscale, resample_rect};
use crate::waves::screen_waves;

#[derive(Clone, Copy, Debug)]
pub struct Peak {
    /// Frequency in cycles / px of the picture (fx: horizontal, fy: vertical).
    pub fx: f64,
    pub fy: f64,
    /// Period in px of the picture.
    pub period: f64,
    /// Peak power ÷ radial median of the spectrum.
    pub prominence: f64,
    /// In the colour, not in the luma.
    pub chroma: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Analysis {
    /// 0 … 1: strength of the pattern (≥ 0.5: clearly visible; worth reducing).
    pub score: f64,
    /// Strongest periodic peaks (most prominent first; at most 10).
    pub peaks: Vec<Peak>,
    /// Greatest prominence in luma / chroma (≈ 1 … 4 on ordinary pages).
    pub luma_prominence: f64,
    pub chroma_prominence: f64,
    /// Fraction of analysed tiles in which the main pattern is present.
    pub coverage: f64,
    /// RMS amplitude (grey levels, averaged over the analysed tiles) of the periodic content at the main luma / chroma peaks: a pattern of
    /// ≲ 1 level is invisible however regular it is.
    pub luma_amplitude: f64,
    pub chroma_amplitude: f64,
    /// Median over the page's tiles of the chroma RMS (grey levels) at periods 3 … 24 px: the rainbow bands of a photographed screen (≥ 4),
    /// even where they are too curved for a spectral peak. Printed pages, guilloche cards included, stay ≤ ≈ 2.5.
    pub texture: f64,
    /// Typical period of that colour texture, in px of the picture (power-weighted over the tiles; 0 without texture): the scale of a
    /// screen's bands.
    pub texture_period: f64,
    /// Size (grey levels) of the broad colour waves a screen's slow beat leaves on blank paper; 0 without.
    pub waves: f64,
    /// Median share (0 … 1) of a pattern tile's detail power in its strongest bin at the main peaks: a print screen or a screen's pixel beat
    /// concentrates it (≥ 2 %), a document's own fine lines (guilloche, security print) spread it (≤ 1 %).
    pub concentration: f64,
}

/// Colour texture from which a page counts as a photographed screen.
pub const SCREEN_TEXTURE: f64 = 4.0;
/// Long side of the page copy the measurement is made on (≈ 120 dpi on A4, the editor's preview size): decisions do not depend on the
/// resolution the page is handed in at.
pub const MEASURE_SIDE: usize = 1400;
/// Long side of the copy the exact frequencies for notching / descreening are measured on.
const DETAIL_SIDE: usize = 2400;

const N: usize = 128;
const MID: usize = N / 2;
/// Bins of the half spectrum v = 0 … N / 2 (the spectrum of a real tile is point-symmetric).
const HALF: usize = (MID + 1) * N;

struct Tables {
    fourier: Fourier<N>,
    hann: [f64; N],
    /// Mean of the 2-D Hann window squared (power loss of a windowed tile).
    hann2: f64,
    /// Bins of the half spectrum (off the axes) at periods 3 … 24 px: the band of the colour texture; and their radius in bins
    /// (power-weighted, the texture's typical frequency).
    texture: Vec<(usize, f32)>,
}

impl Tables {
    fn new() -> Self {
        let hann: [f64; N] = std::array::from_fn(|i| 0.5 - 0.5 * libm::cos((2.0 * PI * (i as f64 + 0.5)) / N as f64));
        let mean = hann.iter().fold(0.0, |a, v| a + v * v) / N as f64;
        let mut texture = Vec::new();
        for v in 2..MID as i32 {
            for u in (1 - MID as i32..MID as i32).filter(|u| u.abs() >= 2) {
                let r = hypot(u as f64, v as f64);
                if r >= N as f64 / 24.0 && r <= N as f64 / 3.0 {
                    texture.push((v as usize * N + wrapped(u), r as f32));
                }
            }
        }
        Self { fourier: Fourier::default(), hann, hann2: mean * mean, texture }
    }
}

/// A frequency as a column or row of the full plane.
#[inline(always)]
fn wrapped(k: i32) -> usize {
    k.rem_euclid(N as i32) as usize
}

/// Power spectra (half plane, bin (u, v) at v · N + u) of a tile, each normalized to unit power over the full plane, and the mean power per
/// bin before that.
struct Spectra {
    luma: Vec<f64>,
    chroma: Vec<f64>,
    power: [f64; 2],
}

/// Both spectra of the tile at (x0, y0): both planes are real, so a single complex transform of Z = Y + i·C yields both
/// (Y_k = (Z_k + conj Z_−k) / 2, C_k = (Z_k − conj Z_−k) / 2i). Means removed.
fn tile_spectra(img: &Image, x0: usize, y0: usize, t: &Tables, re: &mut Tile<N>, im: &mut Tile<N>, out: &mut Spectra) {
    let (mut sy, mut sc) = (0.0, 0.0);
    for y in 0..N {
        for (x, &p) in img.px[(y0 + y) * img.width + x0..][..N].iter().enumerate() {
            let [r, g, b] = [red(p) as f64, green(p) as f64, blue(p) as f64];
            // one chroma axis is enough to see colour moiré; a mix of both (R − Y and B − Y)
            let (yv, cv) = (luma(r, g, b), 0.25 * r + 0.5 * g - 0.75 * b);
            // (columns and rows swapped: along x first)
            re[x][y] = yv;
            im[x][y] = cv;
            sy += yv;
            sc += cv;
        }
    }
    let (my, mc) = (sy / (N * N) as f64, sc / (N * N) as f64);
    for x in 0..N {
        let wx = t.hann[x];
        for (y, (a, b)) in re[x].iter_mut().zip(&mut im[x]).enumerate() {
            let w = t.hann[y] * wx;
            *a = (*a - my) * w;
            *b = (*b - mc) * w;
        }
    }
    t.fourier.forward(re, im);
    transpose(re);
    transpose(im);
    t.fourier.forward(re, im);
    let row = &t.fourier.row;
    let (mut ty, mut tc) = (0.0, 0.0);
    for v in 0..=MID {
        let (rp, ip) = (&re[row[v]], &im[row[v]]);
        let (rm, im) = (&re[row[(N - v) & (N - 1)]], &im[row[(N - v) & (N - 1)]]);
        let (own_y, own_c) = (&mut out.luma[v * N..][..N], &mut out.chroma[v * N..][..N]);
        let (mut row_y, mut row_c) = (0.0, 0.0);
        for u in 0..N {
            let (i, m) = (row[u] & (N - 1), row[(N - u) & (N - 1)] & (N - 1));
            let (ar, ai) = (rp[i] + rm[m], ip[i] - im[m]);
            let (br, bi) = (ip[i] + im[m], rp[i] - rm[m]);
            let (py, pc) = (0.25 * (ar * ar + ai * ai), 0.25 * (br * br + bi * bi));
            own_y[u] = py;
            own_c[u] = pc;
            row_y += py;
            row_c += pc;
        }
        let twice = if v == 0 || v == MID { 1.0 } else { 2.0 }; // the other rows stand for their mirror, too
        ty += twice * row_y;
        tc += twice * row_c;
    }
    for (total, spectrum) in [(ty, &mut out.luma), (tc, &mut out.chroma)] {
        if total > 0.0 {
            let k = 1.0 / total;
            spectrum.iter_mut().for_each(|v| *v *= k);
        }
    }
    out.power = [ty / (N * N) as f64, tc / (N * N) as f64];
}

/// Full plane from the half spectrum (point symmetry).
fn mirrored(half: &[f64]) -> Vec<f64> {
    let mut full = half.to_vec();
    for v in MID + 1..N {
        full.extend((0..N).map(|u| half[(N - v) * N + ((N - u) & (N - 1))]));
    }
    full
}

/// A local maximum of a spectrum.
#[derive(Clone, Copy)]
struct Spot {
    u: i32,
    v: i32,
    prominence: f64,
}

/// Peaks of an averaged spectrum: local maxima (3 × 3) in the half plane, off the axes (|u|, |v| ≥ `axis` bins: text lines, columns, page
/// edges), radius 4 … `most` bins (period 32 … N / most px), ranked by power ÷ the median power of all off-axis bins at the same radius.
fn spectrum_peaks(p: &[f64], most: i32, axis: i32) -> Vec<Spot> {
    const LEAST: i32 = 4;
    let at = |u: i32, v: i32| p[wrapped(v) * N + wrapped(u)];
    let mid = MID as i32;
    // radial medians of off-axis bins
    let mut by_radius: Vec<Vec<f64>> = vec![Vec::new(); most as usize + 3];
    for v in 2..=mid {
        for u in (1 - mid..mid).filter(|u| u.abs() >= 2) {
            let r = round(hypot(u as f64, v as f64)) as i32;
            if (LEAST - 1..=most + 1).contains(&r) {
                by_radius[r as usize].push(at(u, v));
            }
        }
    }
    let medians: Vec<f64> = by_radius.iter_mut().map(|v| if v.is_empty() { 0.0 } else { middle(v) }).collect();
    const AROUND: [(i32, i32); 8] = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)];
    let mut peaks = Vec::new();
    for v in axis.max(0)..=mid {
        for u in (1 - mid..mid).filter(|u| u.abs() >= axis) {
            if v == 0 && u < 0 {
                continue;
            }
            let r = round(hypot(u as f64, v as f64)) as i32;
            if !(LEAST..=most).contains(&r) {
                continue;
            }
            let own = at(u, v);
            if AROUND.iter().any(|&(du, dv)| at(u + du, v + dv) > own) {
                continue;
            }
            let median = if medians[r as usize] > 0.0 { medians[r as usize] } else { 1e-12 };
            // include the leakage into the neighbours (a peak between bins splits its power)
            let sum = AROUND.iter().fold(own, |s, &(du, dv)| s + 0.5 * at(u + du, v + dv));
            peaks.push(Spot { u, v, prominence: sum / (5.0 * median) });
        }
    }
    peaks.sort_by(|a, b| b.prominence.total_cmp(&a.prominence));
    peaks.truncate(12);
    peaks
}

/// The page at the measuring size: exactly what `resize_to_fit(img, 1400)` makes.
pub fn measuring_copy(img: &Image) -> Cow<'_, Image> {
    let m = img.long_side();
    if m <= MEASURE_SIDE {
        return Cow::Borrowed(img);
    }
    let k = MEASURE_SIDE as f64 / m as f64;
    let side = |n: usize| round(n as f64 * k).max(1.0) as usize;
    Cow::Owned(resample_rect(img, [0.0, 0.0, img.width as f64, img.height as f64], side(img.width), side(img.height)))
}

/// Analysis of a picture on its measuring copy `page`, with `grid` × `grid` tiles (8: the full analysis). `photo`: whether it is a
/// photograph (what is light in one is no paper on which a screen's waves would show); asked only when it matters.
pub fn analyze(img: &Image, page: &Image, grid: usize, photo: impl FnOnce() -> bool) -> Analysis {
    measure(img, page, grid, Some(photo))
}

/// The same on a copy of at most 2400 px, without the waves: the exact frequencies of fine patterns, for removing them at that resolution.
/// (A page up to 10 % larger is analysed as it is.)
pub fn analyze_detail(img: &Image, grid: usize) -> Analysis {
    let none = None::<fn() -> bool>;
    if img.long_side() as f64 <= DETAIL_SIDE as f64 * 1.1 {
        measure(img, img, grid, none)
    } else {
        measure(img, &fast_downscale(img, DETAIL_SIDE), grid, none)
    }
}

fn measure(img: &Image, s: &Image, grid: usize, photo: Option<impl FnOnce() -> bool>) -> Analysis {
    let (w, h) = (s.width, s.height);
    // px of the copy → px of the picture
    let scale = img.width as f64 / w as f64;
    if w < N || h < N {
        return Analysis::default();
    }
    let n2 = (N * N) as f64;
    let t = Tables::new();
    let (mut re, mut im) = (tile::<N>(), tile::<N>());
    let mut own = Spectra { luma: vec![0.0; HALF], chroma: vec![0.0; HALF], power: [0.0; 2] };
    // sums over the tiles that aren't blank (paper and flat fills carry no information): spectra, their number, their power
    struct Sum {
        spectrum: Vec<f64>,
        used: f64,
        power: f64,
    }
    let mut sums = [0, 1].map(|_| Sum { spectrum: vec![0.0; HALF], used: 0.0, power: 0.0 });
    // the spectra of these, kept for the coverage test
    let mut tiles: Vec<[Option<Vec<f32>>; 2]> = Vec::new();
    let mut textures: Vec<f64> = Vec::new();
    // power-weighted radius of the colour texture (Σ power · radius, Σ power over the tiles)
    let (mut tex_pr, mut tex_p) = (0.0, 0.0);
    // up to grid × grid positions, evenly spread (they may overlap)
    let places = |size: usize| -> Vec<usize> {
        let n = grid.min((size / N).max(1));
        (0..n).map(|k| if n == 1 { (size - N) >> 1 } else { round((k * (size - N)) as f64 / (n - 1) as f64) as usize }).collect()
    };
    for &y0 in &places(h) {
        for &x0 in &places(w) {
            tile_spectra(s, x0, y0, &t, &mut re, &mut im, &mut own);
            let [pow_y, pow_c] = own.power;
            // colour texture: chroma RMS in the 3 … 24 px band (unit-power spectrum × tile power)
            let (mut band, mut band_r) = (0.0, 0.0);
            for &(k, r) in &t.texture {
                let q = 2.0 * own.chroma[k];
                band += q;
                band_r += q * r as f64;
            }
            textures.push(((band * pow_c) / (n2 * t.hann2)).sqrt());
            tex_pr += band_r * pow_c;
            tex_p += band * pow_c;
            let keep = |sum: &mut Sum, spectrum: &[f64], power: f64| {
                (power > 4.0).then(|| {
                    sum.spectrum.iter_mut().zip(spectrum).for_each(|(s, v)| *s += v);
                    sum.used += 1.0;
                    sum.power += power;
                    spectrum.iter().map(|&v| v as f32).collect::<Vec<f32>>()
                })
            };
            let [sum_y, sum_c] = &mut sums;
            tiles.push([keep(sum_y, &own.luma, pow_y), keep(sum_c, &own.chroma, pow_c)]);
        }
    }
    let [sum_y, sum_c] = sums;
    if sum_y.used == 0.0 && sum_c.used == 0.0 {
        return Analysis::default();
    }
    let (avg_y, avg_c) = (mirrored(&sum_y.spectrum), mirrored(&sum_c.spectrum));
    let peak_of = |p: Spot, chroma: bool| {
        let (fx, fy) = (p.u as f64 / N as f64 / scale, p.v as f64 / N as f64 / scale);
        Peak { fx, fy, period: 1.0 / hypot(fx, fy), prominence: p.prominence, chroma }
    };
    // luma: periods ≥ 2.6 px of the copy — closer to Nyquist are resampling / JPEG residue (a warped page beats with its source grid) and,
    // however regular, too fine to see as stripes
    let mut in_luma = Vec::new();
    if sum_y.used > 0.0 {
        in_luma = spectrum_peaks(&avg_y, 49, 2).into_iter().map(|p| peak_of(p, false)).collect();
    }
    // chroma: periods ≥ 3.3 px only — finer colour patterns are demosaicing / JPEG residue that every camera image has (near Nyquist, on the
    // axes), not moiré … and fine chroma patterns aligned with the sensor axes (within 8°) are the same residue. Text is neutral, so chroma
    // may come closer to the axes (screen stripes a few ° off vertical), but one bin from an axis a peak needs 4 × the evidence (coloured
    // rules, frames, page edges).
    let mut in_chroma = Vec::new();
    if sum_c.used > 0.0 {
        let mut spots = spectrum_peaks(&avg_c, 38, 1);
        spots.retain(|p| {
            let a = (libm::atan2(p.v as f64, p.u as f64) * 180.0) / PI;
            let m = ((a % 90.0) + 90.0) % 90.0;
            m.min(90.0 - m) >= 8.0 || N as f64 / hypot(p.u as f64, p.v as f64) >= 6.0
        });
        for p in spots.iter_mut().filter(|p| p.u.abs().min(p.v.abs()) < 2) {
            p.prominence /= 4.0;
        }
        spots.sort_by(|a, b| b.prominence.total_cmp(&a.prominence));
        in_chroma = spots.into_iter().map(|p| peak_of(p, true)).collect();
    }
    let strongest_of = |peaks: &[Peak]| peaks.first().map_or(0.0, |p| p.prominence);
    let (luma_prominence, chroma_prominence) = (strongest_of(&in_luma), strongest_of(&in_chroma));
    let mut peaks = [&in_luma[..], &in_chroma[..]].concat();
    peaks.sort_by(|a, b| b.prominence.total_cmp(&a.prominence));
    peaks.truncate(10);
    let bin = |p: &Peak| [round(p.fx * scale * N as f64) as i32, round(p.fy * scale * N as f64) as i32];
    // coverage: in how many (non-blank) tiles is the pattern itself present — a strong single bin within 3 bins of one of the main peaks, in
    // luma or chroma (the pattern drifts in frequency across a photographed screen; text has strong peaks too, but elsewhere: its glyph
    // lattice). Screens: nearly all tiles; halftone: the pictures only.
    let bins_of = |peaks: &[Peak]| -> Vec<[i32; 2]> { peaks.iter().filter(|p| p.prominence >= 12.0).take(6).map(bin).collect() };
    let bins = [bins_of(&in_luma), bins_of(&in_chroma)];
    let mut coverage = 0.0;
    let mut shares: Vec<f64> = Vec::new();
    if bins.iter().any(|b| !b.is_empty()) {
        let mut used = 0;
        for own in tiles.iter().filter(|t| t.iter().any(|s| s.is_some())) {
            used += 1;
            let q = own.iter().zip(&bins).fold(0.0, |q, (s, bins)| f64::max(q, s.as_ref().map_or(0.0, |s| strongest(s, bins))));
            // single-bin power relative to the mean bin power (unit AC power → 1 / N²)
            if q * N as f64 * N as f64 > 60.0 {
                shares.push(q);
            }
        }
        coverage = if used > 0 { shares.len() as f64 / used as f64 } else { 0.0 };
    }
    // ordinary pages stay ≤ ≈ 12 (luma ≤ 3); screen moiré is in the hundreds, halftone ≈ 40+
    let top = luma_prominence.max(chroma_prominence);
    let peak_score = clamp(libm::log2(f64::max(1.0, top) / 12.0) / 2.0, 0.0, 1.0);
    // a pattern across the page (a screen), or one that dominates the detail where it is (a print screen, a screen's pixel beat); a
    // document's own fine lines spread their power (the back of an ID card is covered with them, too: ≈ 0.6 %; a screen has ≥ 1.7 %)
    let middle_of = |v: &mut Vec<f64>| if v.is_empty() { 0.0 } else { middle(v) };
    let concentration = middle_of(&mut shares);
    let periodic =
        peak_score * clamp(if coverage >= 0.6 { (concentration - 0.008) / 0.004 } else { (concentration - 0.01) / 0.01 }, 0.0, 1.0);
    let texture = middle_of(&mut textures);
    // (less is rounding, on a page without colour)
    let texture_period = if tex_p > 1e-6 { (N as f64 / (tex_pr / tex_p)) * scale } else { 0.0 };
    let mut score = periodic.max(clamp((texture - SCREEN_TEXTURE + 1.0) / 2.0, 0.0, 1.0));
    let waves = if photo.is_some_and(|photo| !photo()) { screen_waves(s) } else { 0.0 };
    if waves != 0.0 {
        score = score.max(clamp(waves / 4.0, 0.5, 1.0));
    }
    // amplitude of the periodic content: the power within ±1 bin of the main peaks (prominence ≥ 4, at most 6; ×2 for the mirrored half of
    // the spectrum) of the mean normalized spectrum, times the mean tile power, undoing the window's power loss → grey levels RMS
    let amplitude = |avg: &[f64], sum: &Sum, peaks: &[Peak]| -> f64 {
        if sum.used == 0.0 {
            return 0.0;
        }
        let mut seen = vec![false; N * N];
        let mut share = 0.0;
        for [bu, bv] in peaks.iter().filter(|p| p.prominence >= 4.0).take(6).map(bin) {
            for v in bv - 1..=bv + 1 {
                for u in bu - 1..=bu + 1 {
                    let k = wrapped(v) * N + wrapped(u);
                    if !std::mem::replace(&mut seen[k], true) {
                        share += avg[k];
                    }
                }
            }
        }
        ((((2.0 * share) / sum.used) * (sum.power / sum.used)) / (n2 * t.hann2)).sqrt()
    };
    Analysis {
        score,
        luma_amplitude: amplitude(&avg_y, &sum_y, &in_luma),
        chroma_amplitude: amplitude(&avg_c, &sum_c, &in_chroma),
        peaks,
        luma_prominence,
        chroma_prominence,
        coverage,
        texture,
        texture_period,
        waves,
        concentration,
    }
}

/// The strongest single bin (share of the tile's power) within 3 bins of the main peaks.
fn strongest(spectrum: &[f32], bins: &[[i32; 2]]) -> f64 {
    let mut best = 0f32;
    for &[bu, bv] in bins {
        for v in bv - 3..=bv + 3 {
            for u in bu - 3..=bu + 3 {
                if u == 0 || v == 0 {
                    continue;
                }
                // point symmetry for the lower half plane
                let q = if v > 0 { spectrum[v as usize * N + wrapped(u)] } else { spectrum[(-v) as usize * N + wrapped(-u)] };
                best = best.max(q);
            }
        }
    }
    best as f64
}
