//! Grain on a page: what a camera adds where there is little light. On the photo one hardly sees it, ± 4 levels on paper of 70. But a look
//! makes this paper white and takes the grain along: ± 15 then, and the page is full of specks. Worse, the light on the paper is told
//! from its bright places, and in grain they lie above it: the dark corner keeps a grey veil.
//!
//! So it is measured on blank paper, for each brightness and each part of the page by itself, and taken off (`dct`) only where it would
//! show once the paper is white. A well lit page, or the well lit part of one, stays as it is to the pixel; print is made of few large
//! coefficients and keeps its edges.
use crate::colour::{clean_colour, compose};
use crate::dct::{Coefficients, block, energies, frequency, shrink, without_slopes};
use crate::image::Image;
use crate::num::{blue, byte, clamp, green, luma, luma_of, median, pack, red, round, smoothstep};
use crate::paper::PaperModel;
use crate::plane::{Upsampler, luma_plane, luma8};

/// Grain (levels on white paper) that is left alone, because the looks make it white with the paper, and from which on all of it goes.
const SHOWS: [f64; 2] = [3.0, 5.0];
/// What is smaller than so many standard deviations of the grain is taken for grain; where there is print, only this share of it: thin
/// strokes hardly differ from grain.
const PER_GRAIN: f64 = 2.5;
const PER_COLOUR: f64 = 3.0;
const AT_PRINT: f64 = 0.6;
/// Blocks looked at, at most; and how many of one brightness (of 16) it takes to tell.
const BLOCKS: f64 = 3000.0;
const ENOUGH: usize = 24;
/// Paper is blank where it is no darker than this share of its light.
const BLANK: f64 = 0.75;
/// The corners of a photo get less light through the lens. The camera brightens them, and their grain with them: at the same brightness it
/// is up to twice as strong there. So many parts along the longer side of the page, blocks it takes to tell of a part, least and greatest
/// factor.
const PARTS: usize = 8;
const TELL: usize = 6;
const FACTOR: [f64; 2] = [0.85, 2.0];
/// Pages are worked on in tiles of at most so many pixels, with a margin that is thrown away.
const TILE: usize = 384;
const MARGIN: usize = 16;

/// The grain that shows on a page.
pub struct Grain {
    /// Standard deviation of the grain as it will be on white paper (0 … 255), where it is strong: a tenth of the paper has more. From about
    /// 4 on it shows.
    pub level: f64,
    /// Share of the paper where it shows.
    pub share: f64,
    /// Per pixel, by the light on the paper.
    by_light: [f32; 256],
    /// How much of it is to go, by the light on the paper (0 … 1).
    strength: [f32; 256],
    parts: Parts,
    /// Standard deviation of the coefficients where that of the pixels is 1: brightness, and both colours at half the size.
    sigma: Coefficients,
    blue: Coefficients,
    red: Coefficients,
}

/// How much stronger than usual at its brightness it is in each part of the page: a grid of w × h.
struct Parts {
    w: usize,
    h: usize,
    factor: Vec<f32>,
}

/// How much of a grain of that deviation, on paper of brightness `v`, is to go (0 … 1).
fn shown(deviation: f64, v: f64) -> f64 {
    smoothstep(SHOWS[0], SHOWS[1], on_white(deviation, v))
}
/// The same grain once this paper is white.
fn on_white(deviation: f64, v: f64) -> f64 {
    (255.0 * deviation) / v.max(16.0)
}

/// A block of the page that has nothing printed on it.
struct Blank {
    x: usize,
    y: usize,
    /// The light there.
    on: usize,
    coarse: f64,
    fine: f64,
}

impl Grain {
    /// None when there is none to speak of, or no blank paper to tell by.
    pub fn of(img: &Image, model: &PaperModel) -> Option<Self> {
        let (w, h) = (img.width, img.height);
        let (gw, gh) = (model.gw, model.gh);
        if w.min(h) < 64 {
            return None;
        }
        let light: Vec<u8> = light_on(model).map(|l| (l + 0.5) as u8).collect();
        let blank: Vec<bool> = (0..gw * gh)
            .map(|i| {
                model.paper[i] != 0
                    && model.tints.as_ref().is_none_or(|t| t[i] == 0)
                    && luma_of(model.small.px[i]) >= BLANK * light[i] as f64
            })
            .collect();
        let (kx, ky) = (gw as f64 / w as f64, gh as f64 / h as f64);
        // whether nothing is printed on the block at (x, y)
        let is_blank = |x: usize, y: usize| -> bool {
            let last = |v: usize, k: f64, cells: usize| (((v + 7) as f64 * k) as usize).min(cells - 1);
            let first = |v: usize, k: f64| (v as f64 * k) as usize;
            (first(y, ky)..=last(y, ky, gh)).all(|j| blank[j * gw..][first(x, kx)..=last(x, kx, gw)].iter().all(|&b| b))
        };
        let read = |x: usize, y: usize| block(|r, c| luma8(img.px[(y + r) * w + x + c]) as f64);
        // (off the grid of JPEG blocks at 0, 8, 16 …, on which rounded coefficients look free of grain)
        let step = 8 * (((w * h) as f64 / 64.0 / BLOCKS).sqrt().ceil() as usize).max(1);
        let mut found: Vec<Blank> = Vec::new();
        for y in (3..=h - 8).step_by(step) {
            for x in (5..=w - 8).step_by(step) {
                if is_blank(x, y) {
                    let (coarse, fine) = energies(&read(x, y));
                    let cell = |v: usize, k: f64, cells: usize| (((v + 4) as f64 * k) as usize).min(cells - 1);
                    found.push(Blank { x, y, on: light[cell(y, ky, gh) * gw + cell(x, kx, gw)] as usize, coarse, fine });
                }
            }
        }
        // The calmer half of some blocks: no print that was missed. Judged by the coarse coefficients for the fine ones, and the other way
        // round, so that grain isn't taken for smaller than it is.
        let calm = |blocks: &[usize], by: fn(&Blank) -> f64| -> Vec<usize> {
            let mut order = blocks.to_vec();
            order.sort_by(|&p, &q| by(&found[p]).total_cmp(&by(&found[q])));
            order.truncate((blocks.len() >> 1).max(ENOUGH));
            order
        };
        let deviation = |q: usize| (found[q].fine / 33.0).sqrt();
        let mut classes: [Vec<usize>; 16] = Default::default();
        for (q, b) in found.iter().enumerate() {
            classes[b.on >> 4].push(q);
        }
        let known: Vec<(f64, f64)> = classes
            .iter()
            .filter(|blocks| blocks.len() >= ENOUGH)
            .map(|blocks| {
                let light: Vec<f64> = blocks.iter().map(|&q| found[q].on as f64).collect();
                let grain: Vec<f64> = calm(blocks, |b| b.coarse).into_iter().map(deviation).collect();
                (median(&light), median(&grain))
            })
            .collect();
        if known.is_empty() {
            return None;
        }
        let (mut by_light, mut strength) = ([0f32; 256], [0f32; 256]);
        let mut k = 0;
        for v in 0..256 {
            let at = v as f64;
            while k + 2 < known.len() && at > known[k + 1].0 {
                k += 1;
            }
            let ((from, p), (to, q)) = (known[k], known[(k + 1).min(known.len() - 1)]);
            let t = if to == from { 0.0 } else { clamp(round((256.0 * (at - from)) / (to - from)), 0.0, 256.0) / 256.0 };
            by_light[v] = (p + (q - p) * t) as f32;
            strength[v] = shown(by_light[v] as f64, at) as f32;
        }
        let noisy: Vec<usize> = (0..found.len()).filter(|&q| strength[found[q].on] as f64 > 0.1).collect();
        if noisy.is_empty() {
            return None;
        }
        let parts = Parts::of(w, h, noisy.iter().map(|&q| (&found[q], deviation(q) / by_light[found[q].on] as f64)));
        let mut levels: Vec<f32> = found.iter().map(|b| on_white(by_light[b.on] as f64, b.on as f64) as f32).collect();
        levels.sort_by(f32::total_cmp);
        let (mut shows, mut all) = (0.0, 0.0);
        for (&l, &p) in light.iter().zip(&model.paper) {
            if p != 0 {
                all += 1.0;
                shows += if strength[l as usize] > 0.5 { 1.0 } else { 0.0 };
            }
        }

        // How it is spread over the frequencies, from the blocks it shows in: fine where they are calm in the coarse ones, and the other way round.
        let few = |blocks: Vec<usize>| -> Vec<usize> {
            let every = blocks.len().div_ceil(400).max(1);
            blocks.into_iter().step_by(every).collect()
        };
        let for_fine = few(calm(&noisy, |b| b.coarse));
        let for_coarse = few(calm(&noisy, |b| b.fine));
        let sigma_of = |load: &dyn Fn(&Blank) -> Coefficients| -> Coefficients {
            let spread = |blocks: &[usize]| -> Vec<Vec<f64>> {
                let mut seen = vec![Vec::new(); 64];
                for &q in blocks {
                    let b = load(&found[q]);
                    let own = (by_light[found[q].on] as f64).max(0.05);
                    for (seen, v) in seen.iter_mut().zip(b) {
                        seen.push((v.abs() / own) as f32 as f64);
                    }
                }
                seen
            };
            let (fine, coarse) = (spread(&for_fine), spread(&for_coarse));
            let mut sigma: Coefficients =
                std::array::from_fn(|k| if k == 0 { 0.0 } else { median(if frequency(k) < 4 { &coarse[k] } else { &fine[k] }) / 0.6745 });
            // the light can still change across a block: its slope is no grain
            without_slopes(&mut sigma);
            sigma
        };
        // colour difference (red or blue against the brightness) at half the size, as `clean_colour` makes it
        let colour = |channel: fn(u32) -> u32, scale: f64| {
            move |b: &Blank| {
                let (x0, y0) = (b.x.saturating_sub(4).min(w - 16), b.y.saturating_sub(4).min(h - 16));
                block(|r, c| {
                    let s = [0, 1, 2, 3].iter().fold(0, |s, d| {
                        let p = img.px[(y0 + 2 * r + (d >> 1)) * w + x0 + 2 * c + (d & 1)];
                        s + channel(p) as i32 - luma8(p) as i32
                    });
                    s as f64 / 4.0 / scale
                })
            }
        };
        Some(Self {
            level: levels[(0.9 * (levels.len() - 1) as f64) as usize] as f64,
            share: shows / f64::max(1.0, all),
            sigma: sigma_of(&|b| read(b.x, b.y)),
            red: sigma_of(&colour(red, 1.402)),
            blue: sigma_of(&colour(blue, 1.773)),
            by_light,
            strength,
            parts,
        })
    }

    /// The page without it.
    pub fn off(&self, img: &Image, model: &PaperModel) -> Image {
        let (wide, high) = (img.width, img.height);
        let (gw, gh) = (model.gw, model.gh);
        let mut out = img.clone();
        let mut share = Vec::with_capacity(gw * gh);
        for (i, l) in light_on(model).enumerate() {
            let v = round(l).min(255.0);
            let factor = self.parts.at(((i % gw) as f64 + 0.5) / gw as f64, ((i / gw) as f64 + 0.5) / gh as f64);
            share.push((255.0 * shown(self.by_light[v as usize] as f64 * factor, v) + 0.5) as u8);
        }
        let mut rows = Upsampler::new(&share, gw, gh, wide, high);
        let mut weight = vec![0u8; wide];
        let of_light = self.sigma.map(|s| PER_GRAIN * s);
        let typical = median(&(0..256).filter(|&v| self.strength[v] > 0.0).map(|v| self.by_light[v] as f64).collect::<Vec<_>>());
        let of_blue = self.blue.map(|s| PER_COLOUR * typical * s);
        let of_red = self.red.map(|s| PER_COLOUR * typical * s);
        let size = (8 * wide.max(high).div_ceil(8 * PARTS)).clamp(96, TILE);
        for y0 in (0..high).step_by(size) {
            let y1 = (y0 + size).min(high);
            for x0 in (0..wide).step_by(size) {
                let x1 = (x0 + size).min(wide);
                let cells = |from: usize, to: usize, cells: usize, pixels: usize| {
                    from * cells / pixels..((to * cells).div_ceil(pixels) + 1).min(cells)
                };
                let columns = cells(x0, x1, gw, wide);
                if cells(y0, y1, gh, high).all(|j| share[j * gw..][columns.clone()].iter().all(|&s| s == 0)) {
                    continue;
                }
                let (left, top) = (x0.saturating_sub(MARGIN), y0.saturating_sub(MARGIN));
                let (right, bottom) = ((x1 + MARGIN).min(wide), (y1 + MARGIN).min(high));
                let (w, h) = (right - left, bottom - top);
                let tile = Image::new(w, h, (top..bottom).flat_map(|y| &img.px[y * wide + left..y * wide + right]).copied().collect());
                let luma = luma_plane(&tile);
                let f = self.parts.at((x0 + x1) as f64 / 2.0 / wide as f64, (y0 + y1) as f64 / 2.0 / high as f64);
                let clean = shrink(&luma, w, h, &of_light, Some(&self.by_light.map(|v| (v as f64 * f) as f32)), AT_PRINT);
                let colour = clean_colour(&tile, &luma, &clean, |_, _, _, is_red| (if is_red { of_red } else { of_blue }).map(|v| v * f));
                let clean = compose(&tile, &luma, &clean, w, h, Some(&colour));
                for y in y0..y1 {
                    let weight = &mut weight[x0..x1];
                    if !rows.row(y, x0, weight) {
                        continue;
                    }
                    let from = &clean.px[(y - top) * w + x0 - left..];
                    for ((o, &c), &k) in out.px[y * wide + x0..y * wide + x1].iter_mut().zip(from).zip(&*weight) {
                        if k != 0 {
                            let p = *o;
                            let mix = |of: fn(u32) -> u32| {
                                let v = of(p) as f64;
                                byte(v + ((of(c) as f64 - v) * k as f64) / 255.0) as u32
                            };
                            *o = pack(p, mix(red), mix(green), mix(blue));
                        }
                    }
                }
            }
        }
        out
    }
}

/// Brightness of the paper, cell by cell.
fn light_on(model: &PaperModel) -> impl Iterator<Item = f64> {
    let [r, g, b] = &model.rgb;
    r.iter().zip(g).zip(b).map(|((&r, &g), &b)| luma(r as f64, g as f64, b as f64))
}

impl Parts {
    /// `told`: blocks, and how much stronger than usual at their brightness the grain is there.
    fn of<'a>(wide: usize, high: usize, told: impl Iterator<Item = (&'a Blank, f64)>) -> Self {
        let side = wide.max(high) as f64 / PARTS as f64;
        let [w, h] = [wide, high].map(|v| round(v as f64 / side).max(1.0) as usize);
        let mut by_part: Vec<Vec<f64>> = vec![Vec::new(); w * h];
        for (b, ratio) in told {
            if ratio > 0.0 {
                by_part[b.y * h / high * w + b.x * w / wide].push(ratio);
            }
        }
        // (a little below the middle: some blocks have print that was missed)
        let own: Vec<f64> = by_part
            .into_iter()
            .map(|mut v| {
                if v.len() < TELL {
                    return 0.0;
                }
                v.sort_by(f64::total_cmp);
                clamp(v[(0.4 * v.len() as f64) as usize], FACTOR[0], FACTOR[1])
            })
            .collect();
        let mut factor = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                // (where nothing tells it is as usual)
                let (mut sum, mut all) = (0.5, 0.5);
                for v in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                    for u in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                        let f = own[v * w + u];
                        let k = if u == x { 2.0 } else { 1.0 } * if v == y { 2.0 } else { 1.0 };
                        if f != 0.0 {
                            sum += k * f;
                            all += k;
                        }
                    }
                }
                factor.push((sum / all) as f32);
            }
        }
        Self { w, h, factor }
    }

    /// The factor at a place (x and y as shares of the page), between the middles of the parts.
    fn at(&self, x: f64, y: f64) -> f64 {
        let along = |v: f64, n: usize| {
            let v = (v * n as f64 - 0.5).max(0.0).min(n as f64 - 1.0);
            let i = (v as usize).min(n.saturating_sub(2));
            (i, v - i as f64)
        };
        let ((i, s), (j, t)) = (along(x, self.w), along(y, self.h));
        let (right, down) = (usize::from(self.w > 1), if self.h > 1 { self.w } else { 0 });
        let o = j * self.w + i;
        let f = |k: usize| self.factor[o + k] as f64;
        (f(0) * (1.0 - s) + f(right) * s) * (1.0 - t) + (f(down) * (1.0 - s) + f(down + right) * s) * t
    }
}
