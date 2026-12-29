//! Broad colour waves of a photographed screen: where the camera's pixels nearly keep step with the screen's, their beat is too slow for the
//! tiles of `moire` (periods of 2 … 12 % of the page instead of 0.2 … 2 %). The paper is then green here and pink there, all over the page.
//!
//! Measured on the paper alone, in 4 × 4 px blocks of the measuring copy: its colour against the average of the paper around. Light that
//! changes over the page, a shadow in another light and pictures swing once or twice on the way across; printed stripes and boxes swing as
//! often as a screen, but with hard edges or along one axis only. Where the beat stands nearly still the waves fade, so they may cover a
//! part of the page only: there they are asked for more — many of them, even ones, and not between two colours but around in a circle, as no
//! printed tint goes.
//!
//! The beat lies over everything that is shown, paper, print and pictures alike, so it is divided out again: the colour of the paper here
//! against its colour around gives the factors (`Factors`), and the page keeps its own colours.
use std::f64::consts::{PI, SQRT_2};

use crate::image::Image;
use crate::looks::picture_grid;
use crate::morph::{dilate, erode};
use crate::num::{blue, clamp, green, hypot, luma, red};
use crate::paper::PaperModel;
use crate::plane::{floats, gauss_from_boxes};
use crate::resample::upsample_plane;

/// Blocks are averages of this many pixels in each direction …
const BLOCK: usize = 4;
/// … on a page of this many blocks (the measuring copy); on a smaller one they are larger parts of it.
const LONG: f64 = 350.0;
/// Paper: at least this share of the brightest around it (print and its blurred edges are darker).
const LIGHT: f64 = 0.82;
/// Blocks at the page's edge don't count.
const RIM: usize = 6;
/// Waves smaller than this (levels) are not seen; they are not looked into any further.
const SEEN: f64 = 1.6;
const SIDES: f64 = 0.15;

struct Waves {
    /// Median distance (grey levels of colour, on white paper) of the paper from the average around it.
    size: f64,
    /// Share of the paper more than 1.5 levels to the one side and to the other: the smaller of the two.
    sides: f64,
    /// Changes of side on the way across a page and down a page (3.5 blocks count as 1 % of its long side): the larger and the smaller.
    most: f64,
    least: f64,
    /// The colour's typical excursions to the two sides against each other (≥ 1): 1 for a wave, more for lines on paper.
    skew: f64,
    /// Steepest changes from block to block against those of a sine that swings as often: 1 … 2 for a wave, more for hard edges and noise.
    steep: f64,
    /// The smaller against the larger axis of the colour's way: 0 between two colours, 1 for a circle through red, green and blue.
    round: f64,
    /// Share of the paper these were measured on.
    part: f64,
}

/// Changes of side per block, along lines of `n` blocks `step` apart, with a hysteresis of ± `t`; blocks without paper are passed over.
fn swings(s: &[f32], ok: &[bool], lines: usize, n: usize, line: usize, step: usize, t: f64) -> f64 {
    let (mut changes, mut blocks) = (0usize, 0usize);
    for l in 0..lines {
        let mut side = 0;
        for i in (0..n).map(|k| l * line + k * step).filter(|&i| ok[i]) {
            blocks += 1;
            let v = s[i] as f64;
            let now = if v > t {
                1
            } else if v < -t {
                -1
            } else {
                0
            };
            if now == 0 || now == side {
                continue;
            }
            if side != 0 {
                changes += 1;
            }
            side = now;
        }
    }
    if blocks > 0 { changes as f64 / blocks as f64 } else { 0.0 }
}

/// Quantiles of a plane where `ok`, by a histogram of 1/20 levels from −51.2 to 51.2.
fn quantiles<const P: usize>(v: &[f32], ok: &[bool], count: usize, ps: [f64; P]) -> [f64; P] {
    let mut bins = vec![0u32; 2048];
    for (&v, _) in v.iter().zip(ok).filter(|(_, ok)| **ok) {
        let v = v as f64;
        let bin = if v <= -51.2 {
            0
        } else if v >= 51.15 {
            2047
        } else {
            ((v + 51.2) * 20.0) as usize
        };
        bins[bin] += 1;
    }
    ps.map(|p| {
        let (mut b, mut sum) = (0, bins[0]);
        while b < 2047 && sum as f64 <= p * count as f64 {
            b += 1;
            sum += bins[b];
        }
        (b as f64 + 0.5) / 20.0 - 51.2
    })
}

/// The paper in 4 × 4 px blocks: how many of the pixels are paper, and the sums of their colours, the brightest paper around being 255.
struct Blocks {
    w: usize,
    h: usize,
    count: Vec<f32>,
    rgb: [Vec<f32>; 3],
}

/// Luma × 256.
#[inline(always)]
pub fn luma256(p: u32) -> u32 {
    77 * red(p) + 150 * green(p) + 29 * blue(p)
}

fn paper_blocks(page: &Image) -> Option<Blocks> {
    let (w, h) = (page.width / BLOCK, page.height / BLOCK);
    if w < 40 || h < 40 {
        return None;
    }
    // the pixels of a row of blocks, each block's 16 together
    let block = |x: usize, y: usize| -> [u32; BLOCK * BLOCK] {
        std::array::from_fn(|i| page.px[(y * BLOCK + i / BLOCK) * page.width + x * BLOCK + i % BLOCK])
    };
    let blocks = || (0..h).flat_map(|y| (0..w).map(move |x| (x, y)));
    let top: Vec<u8> = blocks().map(|(x, y)| (block(x, y).map(luma256).into_iter().fold(0, u32::max) >> 8) as u8).collect();
    let light = erode(&dilate(&top, w, 8, 8), w, 8, 8);
    let mut count = vec![0f32; w * h];
    let mut rgb = [0, 1, 2].map(|_| vec![0f32; w * h]);
    for (i, (x, y)) in blocks().enumerate() {
        if light[i] <= 40 {
            continue;
        }
        let least = LIGHT * 256.0 * light[i] as f64;
        let mut sums = [0u32; 4];
        for p in block(x, y) {
            if luma256(p) as f64 > least {
                sums = [sums[0] + 1, sums[1] + red(p), sums[2] + green(p), sums[3] + blue(p)];
            }
        }
        let k = 255.0 / light[i] as f64;
        count[i] = sums[0] as f32;
        for c in 0..3 {
            rgb[c][i] = (k * sums[c + 1] as f64) as f32;
        }
    }
    Some(Blocks { w, h, count, rgb })
}

/// Colour differences (blue, red) of sums of red, green and blue.
fn colours([r, g, b]: &[Vec<f32>; 3]) -> [Vec<f32>; 2] {
    let of = |plane: &[f32], k: f64| {
        (0..plane.len()).map(|i| (k * (plane[i] as f64 - luma(r[i] as f64, g[i] as f64, b[i] as f64))) as f32).collect()
    };
    [of(b, 0.564), of(r, 0.713)]
}

/// The colour of the paper against the paper around, block by block.
struct Colours {
    w: usize,
    h: usize,
    /// Blocks that are paper, and how many.
    ok: Vec<bool>,
    blocks: usize,
    /// How far they are more blue and more red.
    blue: Vec<f32>,
    red: Vec<f32>,
}

fn colours_of(page: &Image) -> Option<Colours> {
    let Blocks { w, h, count, rgb } = paper_blocks(page)?;
    let n = w * h;
    let [sb, sr] = colours(&rgb);
    let [n1, mut blue, mut red] = [&count, &sb, &sr].map(|v| gauss_from_boxes(v, w, h, 1.2));
    let [n2, b2, r2] = [&count, &sb, &sr].map(|v| gauss_from_boxes(v, w, h, 16.0));
    let mut ok = vec![false; n];
    let mut blocks = 0;
    for y in RIM..h - RIM {
        for i in y * w + RIM..y * w + w - RIM {
            if count[i] < 6.0 {
                continue;
            }
            ok[i] = true;
            blocks += 1;
            for (own, around) in [(&mut blue, &b2), (&mut red, &r2)] {
                own[i] = (own[i] as f64 / n1[i] as f64 - around[i] as f64 / n2[i] as f64) as f32;
            }
        }
    }
    (blocks as f64 >= 0.2 * n as f64).then_some(Colours { w, h, ok, blocks, blue, red })
}

/// Colours further from the paper around than this (levels) are printed.
const PRINTED: f64 = 12.0;

impl Colours {
    /// The part of the paper where its colour swings at least half as far as where it swings most; None where that is hardly to be seen.
    fn wavy_part(&self) -> Option<Vec<bool>> {
        let (w, h) = (self.w, self.h);
        let mut power = vec![0f32; w * h];
        let mut part = vec![false; w * h];
        let mut blocks = 0;
        for i in 0..w * h {
            let (b, r) = (self.blue[i] as f64, self.red[i] as f64);
            let p = b * b + r * r;
            if self.ok[i] && p <= PRINTED * PRINTED {
                part[i] = true;
                blocks += 1;
                power[i] = p as f32;
            }
        }
        let sum = gauss_from_boxes(&power, w, h, 12.0);
        let all = gauss_from_boxes(&part.iter().map(|&p| f32::from(p)).collect::<Vec<_>>(), w, h, 12.0);
        for i in 0..w * h {
            power[i] = if part[i] { (sum[i] as f64 / f64::max(1e-3, all[i] as f64)).sqrt() as f32 } else { 0.0 };
        }
        let [top] = quantiles(&power, &part, blocks, [0.95]);
        if top < 2.0 {
            return None;
        }
        let least = f64::max(2.0, top / 2.0);
        for (part, &power) in part.iter_mut().zip(&power) {
            *part &= power as f64 >= least;
        }
        Some(part)
    }

    /// The waves on some of the paper; None without any that can be seen.
    fn waves(&self, ok: &[bool]) -> Option<Waves> {
        let (w, h) = (self.w, self.h);
        let n = w * h;
        let (b1, r1) = (&self.blue, &self.red);
        let (mut blocks, mut bb, mut rr, mut br) = (0usize, 0.0, 0.0, 0.0);
        for i in (0..n).filter(|&i| ok[i]) {
            let (b, r) = (b1[i] as f64, r1[i] as f64);
            blocks += 1;
            bb += b * b;
            rr += r * r;
            br += b * r;
        }
        if blocks == 0 {
            return None;
        }
        let count = blocks as f64;
        // the colour in which the paper changes most
        let angle = 0.5 * libm::atan2(2.0 * br, bb - rr);
        let axis = hypot((bb - rr) / 2.0, br);
        let (cos, sin) = (libm::cos(angle), libm::sin(angle));
        let (mut s, mut far) = (vec![0f32; n], vec![0f32; n]);
        let (mut plus, mut minus, mut sum) = (0usize, 0usize, 0.0);
        for i in (0..n).filter(|&i| ok[i]) {
            let (b, r) = (b1[i] as f64, r1[i] as f64);
            let v = cos * b + sin * r;
            s[i] = v as f32;
            far[i] = (b * b + r * r).sqrt() as f32;
            sum += v * v;
            plus += usize::from(v > 1.5);
            minus += usize::from(v < -1.5);
        }
        let [size] = quantiles(&far, ok, blocks, [0.5]);
        let sides = plus.min(minus) as f64 / count;
        if size < SEEN || sides < SIDES {
            return None;
        }
        let t = f64::max(1.0, 0.5 * size);
        let across = swings(&s, ok, h, w, w, 1, t);
        let down = swings(&s, ok, w, h, 1, w, t);
        let most = across.max(down);
        // steps from block to block in the direction in which it changes more often
        let next = if across > down { 1 } else { w };
        let mut steps = vec![0f32; n];
        let mut both = vec![false; n];
        let mut pairs = 0;
        for i in 0..n - next {
            if ok[i] && ok[i + next] {
                both[i] = true;
                steps[i] = (s[i + next] as f64 - s[i] as f64).abs() as f32;
                pairs += 1;
            }
        }
        let [step] = quantiles(&steps, &both, pairs, [0.95]);
        let sine = 2.0 * SQRT_2 * libm::sin((PI / 2.0) * most) * (sum / count).sqrt();
        let [low, high] = quantiles(&s, ok, blocks, [0.1, 0.9]).map(f64::abs);
        let page100 = (100.0 * w.max(h) as f64) / LONG;
        Some(Waves {
            size,
            sides,
            most: page100 * most,
            least: page100 * across.min(down),
            skew: low.max(high) / f64::max(0.1, low.min(high)),
            steep: if sine > 0.0 { step / sine } else { 0.0 },
            round: (f64::max(0.0, (bb + rr) / 2.0 - axis) / ((bb + rr) / 2.0 + axis)).sqrt(),
            part: count / self.blocks as f64,
        })
    }
}

/// Size of the waves a screen's beat leaves on the paper of a page (its measuring copy); 0 when there are none, or something else makes them.
pub fn screen_waves(page: &Image) -> f64 {
    let Some(colour) = colours_of(page) else { return 0.0 };
    if (colour.blocks as f64) < 0.6 * colour.w as f64 * colour.h as f64 {
        return 0.0;
    }
    if let Some(v) = colour.waves(&colour.ok)
        && v.most >= 5.5
        && v.least >= 1.8
        && v.skew <= 1.6
        && v.steep <= 1.9
    {
        return v.size;
    }
    match colour.wavy_part().and_then(|part| colour.waves(&part)) {
        Some(p) if p.part >= 0.2 && p.sides >= 0.3 && p.most >= 9.0 && p.skew <= 1.25 && p.steep <= 1.65 && p.round >= 0.25 => p.size,
        _ => 0.0,
    }
}

/// Around a block, in blocks: what its colour is measured on, and what it is compared with.
const HERE: f64 = 1.0;
const AROUND: f64 = 16.0;

/// What to multiply red, green and blue with to take the waves off a page: planes of w × h factors.
pub struct Factors {
    pub w: usize,
    pub h: usize,
    pub rgb: [Vec<f32>; 3],
}

impl Factors {
    /// For waves of the given size (`screen_waves`) on a page (its measuring copy, and the model of that). The paper's brightness stays.
    /// Printed tints and pictures tell nothing about the waves; there the factors are those of the paper next to them, and 1 further away.
    pub fn of(page: &Image, model: &PaperModel, size: f64) -> Option<Self> {
        let Blocks { w, h, count, rgb } = paper_blocks(page)?;
        let n = w * h;
        let pictures = upsample_plane(&floats(&picture_grid(model, None)), model.gw, model.gh, w, h);
        let mut share: Vec<f32> = pictures.iter().map(|&v| (1.0 - v as f64 / 255.0) as f32).collect();
        let [cb, cr] = colours(&rgb);
        let weighted = |v: &[f32], share: &[f32]| -> Vec<f32> { v.iter().zip(share).map(|(v, s)| v * s).collect() };
        // printed tints: further from the paper around than the waves swing
        let limit = f64::max(9.0, 3.5 * size);
        for _ in 0..2 {
            let [aw, ab, ar] = [&count, &cb, &cr].map(|v| gauss_from_boxes(&weighted(v, &share), w, h, AROUND));
            for i in 0..n {
                if count[i] == 0.0 || (aw[i] as f64) < 1e-3 {
                    continue;
                }
                let (count, around) = (count[i] as f64, aw[i] as f64);
                let far = hypot(cb[i] as f64 / count - ab[i] as f64 / around, cr[i] as f64 / count - ar[i] as f64 / around);
                let t = clamp((1.25 * limit - far) / (0.5 * limit), 0.0, 1.0);
                share[i] = ((1.0 - pictures[i] as f64 / 255.0) * t * t * (3.0 - 2.0 * t)) as f32;
            }
        }
        let weight = weighted(&count, &share);
        let mut sums = rgb.map(|v| weighted(&v, &share));
        let mut gains = [0, 1, 2].map(|_| vec![1f32; n]);
        let here = gauss_from_boxes(&weight, w, h, HERE);
        let around = gauss_from_boxes(&weight, w, h, AROUND);
        let sure: Vec<f32> = here.iter().map(|&v| f64::min(1.0, v as f64 / 3.0) as f32).collect();
        let near = gauss_from_boxes(&sure, w, h, 3.0);
        // (twice: averages over a block and its neighbours miss some of the shortest waves)
        for _ in 0..2 {
            let f = [0, 1, 2].map(|c: usize| gauss_from_boxes(&sums[c], w, h, HERE));
            let a = [0, 1, 2].map(|c: usize| gauss_from_boxes(&sums[c], w, h, AROUND));
            let mut step = [0, 1, 2].map(|_| vec![1f32; n]);
            for i in 0..n {
                if (here[i] as f64) < 1e-3 || (around[i] as f64) < 1e-3 {
                    continue;
                }
                let light = |v: &[Vec<f32>; 3]| luma(v[0][i] as f64, v[1][i] as f64, v[2][i] as f64);
                let (lf, la) = (light(&f), light(&a));
                for c in 0..3 {
                    step[c][i] = clamp((a[c][i] as f64 * lf) / f64::max(1e-3, f[c][i] as f64 * la), 0.75, 1.33) as f32;
                }
            }
            for c in 0..3 {
                let own: Vec<f32> = step[c].iter().zip(&sure).map(|(&g, &sure)| ((g as f64 - 1.0) * sure as f64) as f32).collect();
                let beside = gauss_from_boxes(&own, w, h, 3.0);
                for i in 0..n {
                    let sure = sure[i] as f64;
                    let g = 1.0 + sure * (step[c][i] as f64 - 1.0) + (1.0 - sure) * (beside[i] as f64 / f64::max(0.15, near[i] as f64));
                    gains[c][i] = (gains[c][i] as f64 * g) as f32;
                    sums[c][i] = (sums[c][i] as f64 * g) as f32;
                }
            }
        }
        Some(Self { w, h, rgb: gains })
    }
}
