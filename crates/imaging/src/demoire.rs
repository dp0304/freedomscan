//! Moiré (`moire`) off a page.
//!
//! A pattern that covers the page with one frequency: each strong peak is removed by local demodulation (a spatial notch): the picture is
//! multiplied by the carrier e^{−i2πf·x}, low-passed (σ ≈ 1.2 periods) to get the local amplitude and phase of that one sinusoid, which is
//! then subtracted — only the pattern goes, text and edges (broadband) stay sharp (frequencies re-measured at the picture's own resolution).
//!
//! A photographed screen (colour texture): its bands are curved, several at once, and strong (± 15 % of the paper's brightness, ± 40 levels of
//! colour), on the letters as well as between them. Over 64 px they are a few plane waves all the same, and their colour tells them from the
//! strokes of text: they are taken out window by window (`notch_screen`, `screen`). Waves broader than that are divided out of the whole page
//! before (`waves::Factors`). What is left of them on blank paper is then flattened. Which pixels are paper is decided on a page-scale copy,
//! as in the analysis (the same page gets the same treatment at any size), from how far the rest still swings locally: text is what lies
//! below the paper by much more than that. Every paper pixel is replaced by the average of the paper around it (σ ≈ 1.2 % of the page for
//! luma, 2.5 × that for colour); text and marks keep theirs. Then the chroma is guided-filtered by the cleaned luma over ≈ 2 band periods
//! (colour edges stay), and a tint too weak to be the text's own goes. All of this takes a pale printed area for one more band, so tints and
//! pictures are found beforehand and get their own pixels back (`keeptints`).
//!
//! Halftone print (the pattern only in some tiles, the pictures): the screened areas are found by coherent demodulation at the screen
//! frequencies (plus fine texture inside pictures of the paper model) and descreened with a blur at the screen scale; text is not touched.
use std::borrow::Cow;
use std::f64::consts::PI;

use crate::channel::box_blur;
use crate::components::connected_runs;
use crate::image::Image;
use crate::keeptints::{BLOCK, Tints, printed_tints};
use crate::looks::picture_grid;
use crate::moire::{Analysis, MEASURE_SIDE, Peak, SCREEN_TEXTURE, analyze, analyze_detail, measuring_copy};
use crate::morph::{dilate, erode};
use crate::num::{blue, byte, clamp, green, hypot, luma, luma_of, pack, red, round};
use crate::paper::{PaperModel, estimate_paper};
use crate::plane::{binomial_blur8, cell_at, gauss_from_boxes, upsample8};
use crate::resample::{Between, place_between, upsample_plane};
use crate::screen::{Pattern, What, screen_pattern, without_grain};
use crate::waves::Factors;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Fraction of the pattern that is removed, 0 … 1.
    pub strength: f64,
    /// Peaks below this prominence are left alone (ordinary pages stay below ≈ 12).
    pub least: f64,
    /// The pattern was found at another size of the picture: where this one is a close case, it is a screen.
    pub known: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { strength: 1.0, least: 16.0, known: false }
    }
}

/// Planes of a small copy at full size, bilinear (pixel centres aligned), row by row.
struct Large<'a, const P: usize> {
    planes: [&'a [f32]; P],
    sw: usize,
    sh: usize,
    columns: Vec<Between>,
    sy: f64,
    row: Vec<f32>,
    out: [Vec<f32>; P],
}

impl<'a, const P: usize> Large<'a, P> {
    /// `sx`, `sy`: pixels of the copy per pixel of a page `w` wide.
    fn new(planes: [&'a [f32]; P], sw: usize, sh: usize, w: usize, sx: f64, sy: f64) -> Self {
        let columns = (0..w)
            .map(|x| {
                let (a, b, f) = place_between(x, sw, sx);
                Between { a, b, f: f as f32 }
            })
            .collect();
        Self { planes, sw, sh, columns, sy, row: vec![0.0; sw], out: std::array::from_fn(|_| vec![0.0; w]) }
    }

    fn row(&mut self, y: usize) -> [&[f32]; P] {
        let (a, b, f) = place_between(y, self.sh, self.sy);
        for (plane, out) in self.planes.iter().zip(&mut self.out) {
            let (above, below) = (&plane[a * self.sw..][..self.sw], &plane[b * self.sw..][..self.sw]);
            for ((r, &a), &b) in self.row.iter_mut().zip(above).zip(below) {
                *r = (a as f64 + (b as f64 - a as f64) * f) as f32;
            }
            for (o, c) in out.iter_mut().zip(&self.columns) {
                let (a, b) = (self.row[c.a] as f64, self.row[c.b] as f64);
                *o = (a + (b - a) * c.f as f64) as f32;
            }
        }
        std::array::from_fn(|k| &self.out[k][..])
    }
}

/// Averages of 2 × 2 px (partial blocks: of what there is).
fn half(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(w.div_ceil(2) * h.div_ceil(2));
    let mean = |a: f32, b: f32, c: f32, d: f32| (0.25 * (a as f64 + b as f64 + c as f64 + d as f64)) as f32;
    for y in (0..h).step_by(2) {
        let (above, below) = (&src[y * w..][..w], &src[(y + 1).min(h - 1) * w..][..w]);
        let ((a, rest), (b, _)) = (above.as_chunks::<2>(), below.as_chunks::<2>());
        out.extend(a.iter().zip(b).map(|(a, b)| mean(a[0], a[1], b[0], b[1])));
        if let [last] = rest {
            out.push(mean(*last, *last, below[w - 1], below[w - 1]));
        }
    }
    out
}

/// p-th quantile of values that are not negative (by a histogram).
fn quantile(v: &[f32], p: f64) -> f64 {
    const BINS: usize = 4096;
    let max = v.iter().copied().fold(0.0, f32::max) as f64;
    if max <= 0.0 {
        return 0.0;
    }
    let k = (BINS - 1) as f64 / max;
    let mut hist = vec![0u32; BINS];
    for &v in v {
        hist[(v as f64 * k) as usize & (BINS - 1)] += 1;
    }
    let target = p * v.len() as f64;
    let mut sum = 0;
    for (b, n) in hist.iter().enumerate() {
        sum += n;
        if sum as f64 >= target {
            return (b as f64 + 0.5) / k;
        }
    }
    max
}

/// Cosine and sine of a frequency along a line.
fn carrier(f: f64, n: usize) -> Vec<[f32; 2]> {
    (0..n).map(|x| 2.0 * PI * f * x as f64).map(|a| [libm::cos(a) as f32, libm::sin(a) as f32]).collect()
}

fn longest(peaks: &[Peak]) -> f64 {
    peaks.iter().fold(f64::NEG_INFINITY, |m, p| m.max(p.period))
}

/// Removes one sinusoid from plane `p` by local demodulation: the detail plane `d` (`p` minus its local mean) is shifted to DC by the carrier,
/// low-passed at half resolution (σ ≈ 1.2 periods → ± ≈ 15 % bandwidth, so a slightly chirped pattern is followed) and the recovered sinusoid
/// is subtracted. Its amplitude is capped at 1.5 × the page's typical pattern amplitude: next to strong edges the estimate would include some
/// of the edge.
fn notch(p: &mut [f32], d: &[f32], w: usize, h: usize, peak: &Peak, strength: f64) {
    let period = 1.0 / hypot(peak.fx, peak.fy);
    let (hw, hh) = (w.div_ceil(2), h.div_ceil(2));
    let (across, down) = (carrier(peak.fx, w + 1), carrier(peak.fy, h));
    let turned = |x: usize, [c1, s1]: [f64; 2]| {
        let [cx, sx] = across[x].map(|v| v as f64);
        (cx * c1 - sx * s1, sx * c1 + cx * s1)
    };
    // demodulate, summing 2 × 2 blocks (the 2f term is suppressed by the block sum + low-pass)
    let (mut re, mut im) = (vec![0f32; hw * hh], vec![0f32; hw * hh]);
    for (y, row) in d.chunks_exact(w).enumerate() {
        let at = down[y].map(|v| v as f64);
        let o = (y >> 1) * hw;
        for (j, px) in row.chunks(2).enumerate() {
            let (v0, v1) = (px[0] as f64, px.get(1).map_or(0.0, |&v| v as f64));
            let ((c0, s0), (c1, s1)) = (turned(2 * j, at), turned(2 * j + 1, at));
            re[o + j] = (re[o + j] as f64 + (v0 * c0 + v1 * c1)) as f32;
            im[o + j] = (im[o + j] as f64 - (v0 * s0 + v1 * s1)) as f32;
        }
    }
    let sigma = 0.6 * period; // 1.2 periods at full resolution
    let mut amplitude = re;
    let (mut re, mut im) = (gauss_from_boxes(&amplitude, hw, hh, sigma), gauss_from_boxes(&im, hw, hh, sigma));
    // block sums → means (× ¼), then × 2 for the one-sided demodulation; amplitude cap
    for ((a, r), i) in amplitude.iter_mut().zip(&mut re).zip(&mut im) {
        *r *= 0.5;
        *i *= 0.5;
        *a = hypot(*r as f64, *i as f64) as f32;
    }
    let cap = 1.5 * quantile(&amplitude, 0.75) + 1e-6;
    for ((&a, r), i) in amplitude.iter().zip(&mut re).zip(&mut im) {
        if a as f64 > cap {
            let k = cap / a as f64;
            *r = (*r as f64 * k) as f32;
            *i = (*i as f64 * k) as f32;
        }
    }
    // remodulate and subtract
    let mut rows = Large::new([&re, &im], hw, hh, w, 0.5, 0.5);
    for (y, row) in p.chunks_exact_mut(w).enumerate() {
        let at = down[y].map(|v| v as f64);
        let [re, im] = rows.row(y);
        for (x, p) in row.iter_mut().enumerate() {
            let (c, s) = turned(x, at);
            *p = (*p as f64 - strength * (re[x] as f64 * c - im[x] as f64 * s)) as f32;
        }
    }
}

/// Guided filter (He et al.) of the chroma planes with the luma as guide: in flat luma regions the chroma becomes its local mean (colour moiré
/// of any frequency is gone), across luma edges it follows the edge (colour boundaries stay where they are). The "fast" variant: the linear
/// coefficients are computed at half resolution (box filters) and applied at full resolution to the full-resolution guide. Returns the
/// coefficients a and b of one plane.
struct Guide<'a> {
    luma: &'a [f32],
    w: usize,
    h: usize,
    r: usize,
    mean: Vec<f32>,
    variance: Vec<f32>,
}

/// Luma variance below (12 levels)² counts as flat.
const FLAT: f64 = 144.0;

impl<'a> Guide<'a> {
    fn new(luma: &'a [f32], w: usize, h: usize, r: usize) -> Self {
        let mean = box_blur(luma, w, h, r);
        let mut variance = box_blur(&luma.iter().map(|v| v * v).collect::<Vec<_>>(), w, h, r);
        for (v, &m) in variance.iter_mut().zip(&mean) {
            *v = (*v as f64 - m as f64 * m as f64) as f32;
        }
        Self { luma, w, h, r, mean, variance }
    }

    fn coefficients(&self, p: &[f32]) -> [Vec<f32>; 2] {
        let blur = |v: &[f32]| box_blur(v, self.w, self.h, self.r);
        let mut b = blur(p);
        let mut a = blur(&self.luma.iter().zip(p).map(|(l, p)| l * p).collect::<Vec<_>>());
        for ((a, b), (&mean, &variance)) in a.iter_mut().zip(&mut b).zip(self.mean.iter().zip(&self.variance)) {
            let (own, mean) = (*b as f64, mean as f64);
            let k = (*a as f64 - mean * own) / (variance as f64 + FLAT);
            *a = k as f32;
            *b = (own - k * mean) as f32;
        }
        [blur(&a), blur(&b)]
    }
}

/// The strongest peaks, at most `max`, skipping any within 12 % of the frequency of a stronger one (luma and chroma may report the same
/// pattern; a notch follows ± ≈ 15 % around its frequency, so it already takes those out).
fn distinct(peaks: &[Peak], max: usize) -> Vec<Peak> {
    let mut out: Vec<Peak> = Vec::new();
    for p in peaks {
        if out.len() >= max {
            break;
        }
        let near = |q: &Peak| {
            let within = 0.12 * hypot(q.fx, q.fy);
            hypot(q.fx - p.fx, q.fy - p.fy) < within || hypot(q.fx + p.fx, q.fy + p.fy) < within
        };
        if !out.iter().any(near) {
            out.push(*p);
        }
    }
    out
}

/// Per cell (`cs` px, among pixels ≥ 100 — lighter than half the paper): the median of `src` and its spread up to the 85th percentile; then
/// the median over each cell's 3 × 3 neighbourhood (a cell with too little such paper takes its neighbours').
fn band_stats(src: &[u8], w: usize, h: usize, cs: usize) -> [Vec<f32>; 2] {
    let (cw, ch) = (w.div_ceil(cs), h.div_ceil(cs));
    let mut own: Vec<Option<[f64; 2]>> = Vec::with_capacity(cw * ch);
    for y0 in (0..h).step_by(cs) {
        for x0 in (0..w).step_by(cs) {
            let (x1, y1) = ((x0 + cs).min(w), (y0 + cs).min(h));
            let mut hist = [0u32; 256];
            for y in y0..y1 {
                src[y * w + x0..y * w + x1].iter().for_each(|&v| hist[v as usize] += 1);
            }
            let count = hist[100..].iter().sum::<u32>() as f64;
            if count < 0.3 * (x1 - x0) as f64 * (y1 - y0) as f64 {
                own.push(None);
                continue;
            }
            let (mut v, mut sum) = (100, hist[100]);
            let mut up_to = |share: f64| {
                while (sum as f64) < share * count && v < 255 {
                    v += 1;
                    sum += hist[v];
                }
                v as f64
            };
            let middle = up_to(0.5);
            own.push(Some([middle, up_to(0.85) - middle]));
        }
    }
    [0, 1].map(|k: usize| {
        let mut out = Vec::with_capacity(cw * ch);
        for y in 0..ch {
            for x in 0..cw {
                let rows = y.saturating_sub(1)..=(y + 1).min(ch - 1);
                let mut near: Vec<f64> = rows
                    .flat_map(|j| &own[j * cw + x.saturating_sub(1)..=j * cw + (x + 1).min(cw - 1)])
                    .filter_map(|c| c.map(|c| c[k]))
                    .collect();
                near.sort_unstable_by(f64::total_cmp);
                out.push(near.get(near.len() / 2).copied().unwrap_or(if k == 0 { 200.0 } else { 0.0 }) as f32);
            }
        }
        out
    })
}

/// Colour offsets and luma back to a pixel.
#[inline(always)]
fn pixel(like: u32, y: f64, r: f64, b: f64) -> u32 {
    pack(like, byte(y + r) as u32, byte(y - (0.299 * r + 0.114 * b) / 0.587) as u32, byte(y + b) as u32)
}

/// How surely a place of a small copy of the ground (luma, chroma offsets, share of bare ground) is the page's paper, 0 … 1: not much darker
/// than the paper around it, nor of another colour. The rest are pictures and coloured areas.
fn paper_share([y, r, b, g]: [&[f32]; 4], w: usize, h: usize) -> Vec<f32> {
    let own = |i: usize| [y[i], r[i], b[i]].map(|v| v as f64);
    let px = (0..w * h)
        .map(|i| {
            let [y, r, b] = own(i);
            if g[i] == 0.0 { 0xff00_0000 } else { pixel(0xff00_0000, y, r, b) } // (0: print)
        })
        .collect();
    // the paper's light changes from place to place, its colour does not: what the model tells of that is the colour of the light side of the
    // bands
    let model = estimate_paper(&Image::new(w, h, px));
    let (gw, gh) = (model.gw, model.gh);
    let light = light_of(&model);
    let usual = |c: usize| {
        let mut v: Vec<f32> = model.rgb[c].iter().zip(&light).map(|(&v, &l)| (v as f64 / l as f64 - 1.0) as f32).collect();
        v.sort_unstable_by(f32::total_cmp);
        v[light.len() / 2] as f64
    };
    let (pr, pb) = (usual(0), usual(2));
    let unit = w.max(h) as f64 / 600.0;
    let mean = |p: &[f32]| gauss_from_boxes(&p.iter().zip(g).map(|(p, g)| p * g).collect::<Vec<_>>(), w, h, 2.5 * unit);
    let (ay, ar, ab, ag) = (mean(y), mean(r), mean(b), gauss_from_boxes(g, w, h, 2.5 * unit));
    let step = |v: f64| {
        let c = clamp(v, 0.0, 1.0);
        c * c * (3.0 - 2.0 * c)
    };
    let columns: Vec<usize> = (0..w).map(|u| cell_at(u, gw, w)).collect();
    let mut other = Vec::with_capacity(w * h);
    for v in 0..h {
        let light = &light[cell_at(v, gh, h) * gw..][..gw];
        for u in 0..w {
            let i = v * w + u;
            let l = light[columns[u]] as f64;
            let k = 1.0 / f64::max(1e-3, ag[i] as f64);
            let away = hypot(ar[i] as f64 * k - pr * l, ab[i] as f64 * k - pb * l);
            let dark = step(((ay[i] as f64 * k) / l - 0.65) / 0.13);
            other.push((255.0 * (1.0 - dark * (1.0 - step((away - 45.0) / 17.0)))) as u8);
        }
    }
    // specks are the darkest places of a band; a light spot in a picture belongs to the picture
    let r = |r: f64| round(r * unit).max(1.0) as usize;
    let area = erode(&dilate(&erode(&other, w, r(2.0), r(2.0)), w, r(8.0), r(8.0)), w, r(4.0), r(4.0));
    area.iter().map(|&v| (1.0 - v as f64 / 255.0) as f32).collect()
}

/// Brightness of the paper, cell by cell.
fn light_of(model: &PaperModel) -> Vec<f32> {
    let [r, g, b] = &model.rgb;
    (0..r.len()).map(|i| f64::max(1.0, luma(r[i] as f64, g[i] as f64, b[i] as f64)) as f32).collect()
}

/// Luma of a page and its chroma offsets, red − luma and blue − luma.
struct Planes {
    y: Vec<f32>,
    r: Vec<f32>,
    b: Vec<f32>,
}

/// A photographed screen's pattern (in place): found on the bare ground, taken off everything by its light (`screen_pattern`). The fine one of
/// the luma at full size; the slow bands, and the pattern of the colour, on small copies of the ground, print left out, and on the paper
/// alone: the step to a picture or a coloured area would pass for a band. (What is left of the fine pattern of the colour is below the reach
/// of those copies: the guided filter that follows smooths it.)
fn notch_screen(img: &Image, page: &mut Planes, strength: f64) {
    let (w, h) = (img.width, img.height);
    let of = |p: u32| (0.25 * red(p) as f64 + 0.5 * green(p) as f64 - 0.75 * blue(p) as f64) as f32;
    let tone: Vec<f32> = img.px.iter().map(|&p| of(p)).collect();
    let Pattern { a: fine, bare, light, .. } = screen_pattern(&page.y, &tone, w, h, What::Fine, None);
    // how much of it a pixel shows: all on the ground, however dark a trough of the pattern is; none where a pixel is dark with the pattern
    // taken off, too
    let (mut share, mut calm) = (light, fine);
    for ((s, c), &y) in share.iter_mut().zip(&mut calm).zip(&page.y) {
        let (y, fine) = (y as f64, *c as f64);
        let t = clamp(((y - fine) / f64::max(1.0, *s as f64) - 0.4) / 0.4, 0.0, 1.0);
        *s = (t * t * (3.0 - 2.0 * t)) as f32;
        *c = (y - fine * *s as f64) as f32;
    }
    without_grain(&mut calm, w, h);
    let (hw, hh) = (w.div_ceil(2), h.div_ceil(2));
    let (qw, qh) = (hw.div_ceil(2), hh.div_ceil(2));
    // (blurred on the way: the fine pattern must not come back as a slow one)
    let quarter = |p: &[f32]| half(&gauss_from_boxes(&half(p, w, h), hw, hh, 1.2), hw, hh);
    let mut g = quarter(&bare);
    let ground = |p: &[f32]| -> Vec<f32> {
        let mut q = quarter(&p.iter().zip(&bare).map(|(p, b)| p * b).collect::<Vec<_>>());
        q.iter_mut().zip(&g).for_each(|(q, &g)| *q = if g as f64 > 0.02 { (*q as f64 / g as f64) as f32 } else { 0.0 });
        q
    };
    let (qy, qt, qr, qb) = (ground(&calm), ground(&tone), ground(&page.r), ground(&page.b));
    drop((bare, tone));
    g.iter_mut().filter(|g| **g as f64 <= 0.02).for_each(|g| *g = 0.0);
    let paper = paper_share([&qy, &qr, &qb, &g], qw, qh);
    g.iter_mut().zip(&paper).for_each(|(g, p)| *g *= p);
    let mut slow = screen_pattern(&qy, &qt, qw, qh, What::Slow, Some(&g)).a;
    let Pattern { a: mut r, mut b, .. } = screen_pattern(&qr, &qb, qw, qh, What::Colour, Some(&g));
    for plane in [&mut slow, &mut r, &mut b] {
        plane.iter_mut().zip(&paper).for_each(|(v, p)| *v *= p);
    }
    let mut rows = Large::new([&slow, &r, &b], qw, qh, w, 0.25, 0.25);
    for y in 0..h {
        let [slow, r, b] = rows.row(y);
        let line = y * w..(y + 1) * w;
        let own = page.y[line.clone()].iter_mut().zip(&mut page.r[line.clone()]).zip(&mut page.b[line.clone()]);
        for (x, ((((y, pr), pb), &calm), &k)) in own.zip(&calm[line.clone()]).zip(&share[line]).enumerate() {
            let k = k as f64;
            *y = (*y as f64 + (calm as f64 - slow[x] as f64 * k - *y as f64) * strength) as f32;
            *pr = (*pr as f64 - r[x] as f64 * k * strength) as f32;
            *pb = (*pb as f64 - b[x] as f64 * k * strength) as f32;
        }
    }
}

/// The paper's own colour (chroma offsets) and how far from it the print around is on average, in blocks of the measuring copy: a coloured word
/// is all of one colour, the tints that a screen leaves on black letters change from one to the next and cancel out.
struct Tone {
    w: usize,
    h: usize,
    planes: [Vec<f32>; 4],
}

/// What `notch_screen` left of a photographed screen's bands on the paper (in place; `copy`: the measuring copy of the page as it is now).
///
/// Decided at the page scale (long side ≤ 1400, as the analysis — a full-size photo resolves the bands' troughs as sharply as text strokes, and
/// the same page must get the same treatment at any size). The paper's local level and how far the bands swing: the median of the brightness
/// relative to the paper model (q, paper = 200) and its spread up to the 85th percentile, in cells of 1/16 of the page (`band_stats` — the
/// bright side of the bands is all bands, text only adds to the dark side). Also on a slightly blurred copy (σ = 1 px: the bands' fine troughs
/// fade more than the text's strokes). A dim capture or glare lifts text and bands alike; a strong band region raises the bar for text.
///
/// Text: cores below the paper by more than 2.2 × the swing (blurred copy), grown by up to 3 px through pixels below it by more than the swing —
/// the light strokes and blurred edges of the same glyphs; a band's troughs can be as dark, but they don't touch the text — then widened by a
/// pixel. Paper weight m: 1 down to 1.4 × the swing below the paper, 0 at the cores and for marks lighter than the paper by more than 2 × the
/// swing.
///
/// Every paper pixel is replaced by the average of the paper around it — a normalized convolution with the weights m (in 4 × 4 blocks: the
/// averages are smooth): luma over σ = `sigma` px, colour over 2.5 σ (the paper's own colour changes slowly, a screen's colour bands are broad).
/// Where too little paper is near (large dark areas) nothing changes, nor inside pictures, whose light parts are no paper, nor in printed
/// `tints`. A full-size page also keeps, near text, whatever is darker than the bands could make it (a glyph's thin strokes can be lighter than
/// the bands at the page scale).
fn flatten_paper(copy: &Image, page: &mut Planes, wide: usize, high: usize, sigma: f64, strength: f64, tints: Option<&Tints>) -> Tone {
    let (w, h) = (copy.width, copy.height);
    let n = w * h;
    let full = w != wide || h != high;
    // brightness relative to the paper model, × 200 (255 = 1.275 and above)
    let model = estimate_paper(copy);
    let light = light_of(&model);
    let columns: Vec<usize> = (0..w).map(|x| cell_at(x, model.gw, w)).collect();
    let mut q = Vec::with_capacity(n);
    for (y, row) in copy.px.chunks_exact(w).enumerate() {
        let light = &light[cell_at(y, model.gh, h) * model.gw..][..model.gw];
        q.extend(row.iter().zip(&columns).map(|(&p, &c)| ((200.0 * luma_of(p)) / light[c] as f64) as u8));
    }
    let blurred = binomial_blur8(&q, w, h, 5);
    let cs = round(w.max(h) as f64 / 16.0).max(16.0) as usize;
    let (cw, ch) = (w.div_ceil(cs), h.div_ceil(cs));
    let large = |v: &[f32]| upsample_plane(v, cw, ch, w, h);
    let [middle, spread] = band_stats(&q, w, h, cs).map(|v| large(&v));
    let [mut core, core_spread] = band_stats(&blurred, w, h, cs);
    core.iter_mut().zip(core_spread).for_each(|(c, s)| *c = (*c as f64 - f64::max(6.0, 2.2 * s as f64 + 2.0)) as f32);
    let core = large(&core);
    // text: cores, grown by up to 3 px through darker pixels
    let mut text: Vec<u8> = blurred.iter().zip(&core).map(|(&b, &c)| if (b as f64) < c as f64 { 255 } else { 0 }).collect();
    let darker: Vec<u8> =
        (0..n).map(|i| if (q[i] as f64) < middle[i] as f64 - f64::max(4.0, spread[i] as f64 + 2.0) { 255 } else { 0 }).collect();
    for _ in 0..3 {
        let grown = dilate(&text, w, 1, 1);
        text.iter_mut().zip(grown).zip(&darker).for_each(|((t, g), d)| *t |= g & d);
    }
    // near text (within 4 px) a full-size page keeps whatever is darker than the bands could make it
    let keep: Vec<f32> = if full {
        let near = dilate(&text, w, 4, 4);
        near.iter().zip(&spread).map(|(&near, &s)| if near != 0 { (1.6 * s as f64 + 3.0) as f32 } else { 1e9 }).collect()
    } else {
        Vec::new()
    };
    let text = dilate(&text, w, 1, 1);
    // paper weight, and its weighted sums in 4 × 4 blocks (the averages are smooth: σ ≥ 1.2 % of the page), blurred; averages = blurred sums ÷
    // blurred weights
    let mut m = vec![0f32; n];
    let pictures = upsample8(&picture_grid(&model, None), model.gw, model.gh, w, h);
    let (bw, bh) = (w.div_ceil(BLOCK), h.div_ceil(BLOCK));
    let mut sums = [0, 1, 2, 3].map(|_| vec![0f32; bw * bh]);
    for i in 0..n {
        let below = middle[i] as f64 - q[i] as f64;
        let s = spread[i] as f64;
        if text[i] != 0 || -below > f64::max(25.0, 2.0 * s + 10.0) {
            continue;
        }
        let core = f64::max(6.0, 2.2 * s + 2.0);
        let full_at = (core - 2.0).min(f64::max(4.0, 1.4 * s + 2.0));
        let t = clamp((core - below) / (core - full_at), 0.0, 1.0);
        let own = t * t * (3.0 - 2.0 * t) * (1.0 - pictures[i] as f64 / 255.0);
        if own == 0.0 {
            continue;
        }
        m[i] = own as f32;
        let p = copy.px[i];
        let y = luma_of(p);
        let j = i / w / BLOCK * bw + i % w / BLOCK;
        for (sum, v) in sums.iter_mut().zip([1.0, y, red(p) as f64 - y, blue(p) as f64 - y]) {
            sum[j] = (sum[j] as f64 + own * v) as f32;
        }
    }
    let s = (sigma * w as f64) / wide as f64 / 4.0;
    if let Some(tints) = tints {
        for sum in &mut sums {
            sum.iter_mut().zip(&tints.share).for_each(|(v, &t)| *v = (*v as f64 * (1.0 - t as f64)) as f32);
        }
    }
    let blur = |v: &[f32], s: f64| gauss_from_boxes(v, bw, bh, s);
    let (mut near, mut ay) = (blur(&sums[0], s), blur(&sums[1], s));
    let (far, mut ar, mut ab) = (blur(&sums[0], 2.5 * s), blur(&sums[2], 2.5 * s), blur(&sums[3], 2.5 * s));
    for i in 0..bw * bh {
        let mean = |v: f32, weight: f32| if weight as f64 > 1e-3 { (v as f64 / weight as f64) as f32 } else { 0.0 };
        ay[i] = mean(ay[i], near[i]);
        ar[i] = mean(ar[i], far[i]);
        ab[i] = mean(ab[i], far[i]);
        // reliable with ≥ 15 % paper around (a block holds 16 pixels)
        near[i] = (f64::min(1.0, near[i] as f64 / 2.4) * tints.map_or(1.0, |t| 1.0 - t.share[i] as f64)) as f32;
    }
    // the colour of the print around, against the paper's: the darker or the more coloured a pixel, the more it counts
    let mut print = [0, 1, 2].map(|_| vec![0f32; bw * bh]);
    for (y, row) in copy.px.chunks_exact(w).enumerate() {
        for (px, j) in row.chunks(BLOCK).zip(y / BLOCK * bw..) {
            if far[j] == 0.0 {
                continue;
            }
            let [ay, ar, ab] = [ay[j], ar[j], ab[j]].map(|v| v as f64);
            for &p in px {
                let y = luma_of(p);
                let (er, eb) = (red(p) as f64 - y - ar, blue(p) as f64 - y - ab);
                let k = f64::min(1.0, f64::max(0.0, ay - y - 20.0) / 40.0 + f64::max(0.0, er.abs() + eb.abs() - 8.0) / 30.0);
                for (sum, v) in print.iter_mut().zip([k, k * er, k * eb]) {
                    sum[j] = (sum[j] as f64 + v) as f32;
                }
            }
        }
    }
    let [weight, mut print_r, mut print_b] = print.map(|v| blur(&v, 2.0 * s));
    for (i, &w) in weight.iter().enumerate() {
        let k = if w as f64 > 1e-2 { 1.0 / w as f64 } else { 0.0 };
        print_r[i] = (print_r[i] as f64 * k) as f32;
        print_b[i] = (print_b[i] as f64 * k) as f32;
    }
    let (kx, ky) = (w as f64 / wide as f64, h as f64 / high as f64);
    let mut weights = Large::new([&m], w, h, wide, kx, ky);
    let mut keeps = full.then(|| Large::new([&keep], w, h, wide, kx, ky));
    let mut means = Large::new([&near, &ay, &ar, &ab], bw, bh, wide, kx / 4.0, ky / 4.0);
    for y in 0..high {
        let [m] = weights.row(y);
        let keep = keeps.as_mut().map(|k| k.row(y)[0]);
        let [sure, py, pr, pb] = means.row(y);
        for (x, i) in (0..wide).zip(y * wide..) {
            let t = m[x] as f64 * sure[x] as f64 * strength;
            if t <= 0.0 {
                continue;
            }
            let (own, paper) = (page.y[i] as f64, py[x] as f64);
            if keep.is_some_and(|k| 200.0 * (paper - own) > k[x] as f64 * paper) {
                continue;
            }
            page.y[i] = (own + (paper - own) * t) as f32;
            page.r[i] = (page.r[i] as f64 + (pr[x] as f64 - page.r[i] as f64) * t) as f32;
            page.b[i] = (page.b[i] as f64 + (pb[x] as f64 - page.b[i] as f64) * t) as f32;
        }
    }
    Tone { w: bw, h: bh, planes: [ar, ab, print_r, print_b] }
}

/// Broad waves out, everything else as it was.
fn without_waves(img: &Image, page: &Image, size: f64, strength: f64) -> Image {
    let mut out = img.clone();
    if let Some(Factors { w, h, rgb: [r, g, b] }) = Factors::of(page, &estimate_paper(page), size) {
        let (kx, ky) = (page.width as f64 / img.width as f64 / 4.0, page.height as f64 / img.height as f64 / 4.0);
        let mut rows = Large::new([&r, &g, &b], w, h, img.width, kx, ky);
        for (y, row) in out.px.chunks_exact_mut(img.width).enumerate() {
            let [r, g, b] = rows.row(y);
            for (x, p) in row.iter_mut().enumerate() {
                let times = |v: u32, f: f32| byte(v as f64 * (1.0 + strength * (f as f64 - 1.0))) as u32;
                *p = pack(*p, times(red(*p), r[x]), times(green(*p), g[x]), times(blue(*p), b[x]));
            }
        }
    }
    out
}

/// Pixels of the measuring copy per pixel of a page of this size.
fn measuring_scale(img: &Image) -> f64 {
    f64::min(1.0, MEASURE_SIDE as f64 / img.long_side() as f64)
}

/// The page without its pattern. A page without a strong peak or a screen's colour texture comes back unchanged. `analysis` and `page` (the
/// measuring copy): if they are known already.
pub fn without_moire(img: &Image, o: &Options, analysis: Option<Analysis>, page: Option<&Image>) -> Image {
    let strength = clamp(o.strength, 0.0, 1.0);
    let mut img = Cow::Borrowed(img);
    let mut page = page.map_or_else(|| Cow::Owned(measuring_copy(&img).into_owned()), Cow::Borrowed);
    let mut a = analysis.unwrap_or_else(|| analyze(&img, &page, 8, || estimate_paper(&img).photo.is_some()));
    let strong = |p: &Peak| p.prominence >= o.least && p.period >= 2.2;
    let close_case = || o.known && a.texture < SCREEN_TEXTURE && !a.peaks.iter().any(strong);
    let waves = if a.waves == 0.0 && close_case() { 2.0 } else { a.waves };
    if waves != 0.0 && strength > 0.0 {
        let calm = without_waves(&img, &page, waves, strength);
        page = Cow::Owned(measuring_copy(&calm).into_owned());
        a = analyze(&calm, &page, 8, || true);
        img = Cow::Owned(calm);
    }
    let (w, h) = (img.width, img.height);
    // rainbow bands across the page (a screen), with or without spectral peaks
    let bands = a.texture >= SCREEN_TEXTURE || waves > 0.0;
    if (!a.peaks.iter().any(strong) && !bands) || strength == 0.0 {
        return img.into_owned();
    }
    // notch and descreen need the exact frequencies at this resolution: a large page was measured on a smaller copy, which cannot see (or
    // aliases) its finest patterns
    let exact = (a.coverage >= 0.6 || !bands) && img.long_side() > MEASURE_SIDE;
    let mut peaks = if exact { analyze_detail(&img, 8).peaks } else { a.peaks.clone() };
    peaks.retain(strong);
    let mut y: Vec<f32> = img.px.iter().map(|&p| luma_of(p) as f32).collect();
    // Halftone (a print screen: the pattern is only inside pictures, not across the page): descreen the screened areas with a blur at the
    // screen scale — text on paper is not touched. (Peaks near Nyquist are aliased harmonics of the screen; the fundamentals set the blur.)
    if a.coverage < 0.6 && !bands {
        let screen: Vec<Peak> = peaks.iter().filter(|p| p.period >= 2.5 && p.period <= 8.0).copied().collect();
        if !screen.is_empty() {
            return descreen(&img, y, &screen, strength);
        }
    }
    // luma: notch the strongest distinct patterns — a chroma pattern has a luma component too (green / magenta stripes differ in brightness),
    // and the guided chroma filter below can only flatten colour where the luma is flat. Only a pattern that covers the page has one frequency
    // to notch: a screen's curved bands drift, `notch_screen` follows them from window to window.
    let in_luma = if a.coverage >= 0.6 && !bands { distinct(&peaks, 6) } else { Vec::new() };
    if !in_luma.is_empty() {
        // local mean removed at the longest period (a shorter base would keep part of the longer patterns in the mean, and they would only be
        // partly notched)
        let mut detail = gauss_from_boxes(&y, w, h, 0.7 * longest(&in_luma));
        detail.iter_mut().zip(&y).for_each(|(d, &y)| *d = y - *d);
        for p in &in_luma {
            notch(&mut y, &detail, w, h, p, strength);
        }
    }
    // chroma offsets from the original luma
    let offsets = |of: fn(u32) -> u32| img.px.iter().map(|&p| (of(p) as f64 - luma_of(p)) as f32).collect();
    let mut planes = Planes { y, r: offsets(red), b: offsets(blue) };
    let mut out = Image { width: w, height: h, px: Vec::with_capacity(w * h) };
    // a screen: its pattern out, then the paper flattened (σ ≈ 1.2 % of the page, ≥ 2 band periods)
    let band = if bands { a.texture_period } else { 0.0 };
    let mut tone = None;
    let mut tints = None;
    if bands {
        tints = printed_tints(&page, band * measuring_scale(&img));
        notch_screen(&img, &mut planes, strength);
        let own = planes.y.iter().zip(&planes.r).zip(&planes.b);
        out.px.extend(img.px.iter().zip(own).map(|(&p, ((&y, &r), &b))| pixel(p, y as f64, r as f64, b as f64)));
        let sigma = f64::max(0.012 * w.max(h) as f64, 2.0 * band);
        tone = Some(flatten_paper(&measuring_copy(&out), &mut planes, w, h, sigma, strength, tints.as_ref()));
        out.px.clear();
    }
    // chroma: guided filter over ≈ 2 periods (half resolution: window 4r + 2 px) of the screen's bands (its texture period), else of the
    // longest pattern
    let long = if peaks.is_empty() { 16.0 } else { longest(&peaks) };
    let r = if band > 0.0 { clamp(round(band / 2.0), 2.0, 16.0) } else { clamp(round(long / 2.0), 2.0, 8.0) } as usize;
    let (hw, hh) = (w.div_ceil(2), h.div_ceil(2));
    let guide = half(&planes.y, w, h);
    let guide = Guide::new(&guide, hw, hh, r);
    let [ar, br] = guide.coefficients(&half(&planes.r, w, h));
    let [ab, bb] = guide.coefficients(&half(&planes.b, w, h));
    let mut rows = Large::new([&ar, &br, &ab, &bb], hw, hh, w, 0.5, 0.5);
    let (kx, ky) = (page.width as f64 / w as f64 / 4.0, page.height as f64 / h as f64 / 4.0);
    let mut tones = tone.as_ref().map(|t| Large::new(t.planes.each_ref().map(|p| &p[..]), t.w, t.h, w, kx, ky));
    // what is left of a screen's colours on the letters: a tint weaker than this (against the paper) goes, and so does a stronger one that the
    // print around does not have; one seven times as strong is the text's own in any case
    let tint = 8.0 + 0.2 * f64::min(25.0, a.texture);
    let ramp = |v: f64| {
        let t = clamp(v - 1.0, 0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    };
    for y in 0..h {
        let [ar, br, ab, bb] = rows.row(y);
        let tone = tones.as_mut().map(|t| t.row(y));
        for (x, i) in (0..w).zip(y * w..) {
            let [yv, r0, b0] = [planes.y[i], planes.r[i], planes.b[i]].map(|v| v as f64);
            let mut dr = r0 + (ar[x] as f64 * yv + br[x] as f64 - r0) * strength;
            let mut db = b0 + (ab[x] as f64 * yv + bb[x] as f64 - b0) * strength;
            if let Some(tone) = &tone {
                let [t0, t1, t2, t3] = tone.map(|t| t[x] as f64);
                let (er, eb) = (dr - t0, db - t1);
                // (less than half a tint: all of it goes)
                let mut own = 1.0 - strength;
                if er * er + eb * eb > 0.24 * tint * tint {
                    let e = hypot(er, eb) / tint;
                    let shared = ramp(e + 0.5) * ramp(hypot(t2, t3) / (0.5 * tint));
                    own = 1.0 - strength * (1.0 - shared.max(ramp(e / 3.5)));
                }
                dr = t0 + er * own;
                db = t1 + eb * own;
            }
            out.px.push(pixel(img.px[i], yv, dr, db));
        }
    }
    if waves != 0.0 {
        keep_coloured(&img, &page, tints.as_ref(), &mut out);
    } else if let Some(tints) = &tints {
        give_back(tints, tints.lost_colour(&page, &measuring_copy(&out)), &mut out, strength);
    }
    out
}

/// A page that has little of a screen's fine pattern keeps its pictures and tints as they are (`img`, the broad waves taken off; `page`: its
/// measuring copy): smoothed, a grey wall in a picture passes for paper in the shade. (What is paper all over once the pattern is off was no
/// picture: letters close together with a wave across.)
fn keep_coloured(img: &Image, page: &Image, tints: Option<&Tints>, repaired: &mut Image) {
    let (w, h) = (page.width.div_ceil(BLOCK), page.height.div_ceil(BLOCK));
    let model = estimate_paper(page);
    let (gw, gh) = (model.gw, model.gh);
    let pictures = picture_grid(&model, None);
    let now = estimate_paper(&measuring_copy(repaired)).paper;
    let areas = connected_runs(&pictures.iter().map(|&v| u8::from(v > 127)).collect::<Vec<_>>(), gw, gh, true);
    let mut cells = vec![(0usize, 0usize); areas.count + 1];
    for (c, y, from, to) in areas.iter() {
        cells[c].0 += to - from;
        cells[c].1 += now[y * gw + from..y * gw + to].iter().filter(|&&p| p == 0).count();
    }
    // 255: such letters
    let (mut none, mut area) = (vec![0u8; gw * gh], vec![false; gw * gh]);
    for (c, y, from, to) in areas.iter() {
        let run = y * gw + from..y * gw + to;
        area[run.clone()].fill(true);
        if (cells[c].1 as f64) < 0.25 * cells[c].0 as f64 {
            none[run].fill(255);
        }
    }
    let beside = dilate(&none, gw, 3, 3);
    let keep: Vec<f32> = (0..gw * gh)
        .map(|i| if none[i] != 0 || (!area[i] && beside[i] != 0) { 0.0 } else { (pictures[i] as f64 / 255.0) as f32 })
        .collect();
    let mut keep = upsample_plane(&keep, gw, gh, w, h);
    if let Some(tints) = tints {
        keep.iter_mut().zip(&tints.share).for_each(|(k, &t)| *k = k.max(t));
    }
    let scale = measuring_scale(img) / 4.0;
    let mut rows = Large::new([&keep], w, h, img.width, scale, scale);
    for (y, (row, own)) in repaired.px.chunks_exact_mut(img.width).zip(img.px.chunks_exact(img.width)).enumerate() {
        let [keep] = rows.row(y);
        for ((p, &own), &k) in row.iter_mut().zip(own).zip(keep) {
            if k > 0.0 {
                let mix = |of: fn(u32) -> u32| {
                    let v = of(*p) as f64;
                    byte(v + (of(own) as f64 - v) * k as f64) as u32
                };
                *p = pack(*p, mix(red), mix(green), mix(blue));
            }
        }
    }
}

/// Colour (`Tints::lost_colour`) added to what is printed in tints.
fn give_back(tints: &Tints, [red_lost, blue_lost]: [Vec<f32>; 2], img: &mut Image, strength: f64) {
    let scale = measuring_scale(img) / 4.0;
    let mut rows = Large::new([&red_lost, &blue_lost], tints.w, tints.h, img.width, scale, scale);
    for (y, row) in img.px.chunks_exact_mut(img.width).enumerate() {
        let [lost_r, lost_b] = rows.row(y);
        for (x, p) in row.iter_mut().enumerate() {
            if lost_r[x] == 0.0 && lost_b[x] == 0.0 {
                continue;
            }
            let k = (strength * luma_of(*p)) / 255.0;
            let (r, b) = (k * lost_r[x] as f64, k * lost_b[x] as f64);
            let add = |v: u32, d: f64| byte(v as f64 + d) as u32;
            *p = pack(*p, add(red(*p), r), add(green(*p), -((0.299 * r + 0.114 * b) / 0.587)), add(blue(*p), b));
        }
    }
}

/// Where is the halftone? A print screen is periodic with a constant phase over many periods, so demodulating at its frequencies and averaging
/// *coherently* over ≈ 3 periods recovers most of the local detail energy; text and photo edges are broadband — only a small share of their
/// energy falls at those frequencies. Weight = share of the local detail energy in the screen frequencies (0.3 … 0.5 → 0 … 1); inside pictures
/// (`pic`, non-paper in the paper model) any fine texture also counts. Half resolution, smoothed so the blend has no seam.
fn halftone_weights(y: &[f32], w: usize, h: usize, peaks: &[Peak], pic: &[u8]) -> Vec<f32> {
    let (hw, hh) = (w.div_ceil(2), h.div_ceil(2));
    let long = longest(peaks);
    let mut detail = gauss_from_boxes(y, w, h, 0.7 * long);
    let mut e = vec![0f32; hw * hh];
    for (i, (d, &y)) in detail.iter_mut().zip(y).enumerate() {
        let v = y as f64 - *d as f64;
        *d = v as f32;
        let sum = &mut e[(i / w) / 2 * hw + (i % w) / 2];
        *sum = (*sum as f64 + v * v) as f32;
    }
    let e = gauss_from_boxes(&e, hw, hh, 1.5 * long);
    let mut screen = vec![0f32; hw * hh];
    for p in peaks {
        let (mut re, mut im) = (vec![0f32; hw * hh], vec![0f32; hw * hh]);
        let across = carrier(p.fx, w);
        for (y, row) in detail.chunks_exact(w).enumerate() {
            let angle = 2.0 * PI * p.fy * y as f64;
            let (c1, s1) = (libm::cos(angle), libm::sin(angle));
            let o = (y >> 1) * hw;
            for (x, (&v, turn)) in row.iter().zip(&across).enumerate() {
                let (v, [cx, sx]) = (v as f64, turn.map(|v| v as f64));
                let j = o + (x >> 1);
                re[j] = (re[j] as f64 + v * (cx * c1 - sx * s1)) as f32;
                im[j] = (im[j] as f64 - v * (sx * c1 + cx * s1)) as f32;
            }
        }
        // 3 periods coherent average (half resolution: σ = 1.5 periods); block sums (× ¼) and the one-sided demodulation (× 2) → amplitude A of
        // the sinusoid; its mean energy is A² / 2
        let [re, im] = [re, im].map(|v| gauss_from_boxes(&v, hw, hh, 1.5 * p.period));
        for ((s, &r), &i) in screen.iter_mut().zip(&re).zip(&im) {
            *s = (*s as f64 + 0.125 * (r as f64 * r as f64 + i as f64 * i as f64)) as f32;
        }
    }
    let mut weights = Vec::with_capacity(hw * hh);
    for hy in 0..hh {
        let pic = &pic[(2 * hy + 1).min(h - 1) * w..][..w];
        for hx in 0..hw {
            let j = hy * hw + hx;
            // e: block sums of D² → mean × 4; + paper / sensor noise floor (σ ≈ 2 levels)
            let e2 = 0.25 * e[j] as f64;
            let t = clamp((screen[j] as f64 / (e2 + 4.0) - 0.3) / 0.2, 0.0, 1.0);
            // inside pictures (non-paper in the paper model) any fine texture counts: dark and multi-ink areas spread their energy over screens
            // at more angles than are tested
            let busy = clamp((e2.sqrt() - 4.0) / 4.0, 0.0, 1.0) * (pic[(2 * hx + 1).min(w - 1)] as f64 / 255.0);
            weights.push(t.max(busy) as f32);
        }
    }
    // close small gaps (dark / light areas of a picture where the dots merge) and soften the seam
    let mut smooth = gauss_from_boxes(&weights, hw, hh, 2.0 * long);
    smooth.iter_mut().for_each(|v| *v = f64::min(1.0, 1.6 * *v as f64) as f32);
    smooth
}

/// Descreens halftone areas: Gaussian blur at the screen period (σ ≈ 0.5 · period: the rosette goes, edges soften by about that much) blended
/// in where the screen is (`halftone_weights`). Paper and text outside the screened areas keep every pixel.
fn descreen(img: &Image, y: Vec<f32>, peaks: &[Peak], strength: f64) -> Image {
    let (w, h) = (img.width, img.height);
    let model = estimate_paper(img);
    let pic = upsample8(&picture_grid(&model, None), model.gw, model.gh, w, h);
    // each ink has its own screen (angle, ruling): test the strongest distinct frequencies
    let mut weights = halftone_weights(&y, w, h, &distinct(peaks, 6), &pic);
    weights.iter_mut().for_each(|v| *v = (*v as f64 * strength) as f32);
    let sigma = 0.5 * longest(peaks);
    let mut out = img.clone();
    let mut plane = y;
    for c in [0, 8, 16] {
        plane.iter_mut().zip(&img.px).for_each(|(v, &p)| *v = ((p >> c) & 255) as f32);
        let blurred = gauss_from_boxes(&plane, w, h, sigma);
        let mut rows = Large::new([&weights], w.div_ceil(2), h.div_ceil(2), w, 0.5, 0.5);
        for (y, row) in out.px.chunks_exact_mut(w).enumerate() {
            let [k] = rows.row(y);
            for ((p, &soft), &k) in row.iter_mut().zip(&blurred[y * w..]).zip(k) {
                if k as f64 > 0.004 {
                    let v = ((*p >> c) & 255) as f64;
                    *p = *p & !(255 << c) | (byte(v + (soft as f64 - v) * k as f64) as u32) << c;
                }
            }
        }
    }
    out
}
