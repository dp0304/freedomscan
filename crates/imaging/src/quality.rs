//! What a photo should be taken again for: too dark, glare, blurred, a finger on the page, the page partly out of view.
//!
//! Brightness, glare and fingers are judged on a small copy, blur on edges at up to 1600 pixels: what matters at the size the app
//! keeps vanishes in a small one.
use crate::channel::{box_blur, histogram, percentile};
use crate::components::connected_runs;
use crate::detect::outline::centre;
use crate::geometry::{dist, polygon_mask, some};
use crate::image::{Image, Point, Quad};
use crate::morph::{dilate, erode};
use crate::num::{blue, green, hypot, is_skin, luma_of, order, red, round};
use crate::plane::floats;
use crate::resample::fast_downscale;
use crate::waves::luma256;

/// The page in the photo.
#[derive(Clone, Copy, Debug)]
pub enum Page {
    /// Nobody has looked for it: the whole picture is judged.
    Unknown,
    /// Somebody has, and there is none.
    Missing,
    At(Quad),
}

/// The longer sides of the copies that are looked at: for light and fingers, for sharpness, for the width of edges.
#[derive(Clone, Copy, Debug)]
pub struct Sides {
    pub light: usize,
    pub blur: usize,
    pub edges: usize,
}

impl Default for Sides {
    fn default() -> Self {
        Self { light: 512, blur: 1024, edges: 1600 }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Quality {
    /// Mean luma of the page, 0 … 255.
    pub brightness: f64,
    /// Variance of the Laplacian; lower is more blurred.
    pub sharpness: f64,
    /// The share of the page under highlights.
    pub glare: f64,
    /// The same after a small blur, against before: sharp text 0.1 … 0.3, blurred above 0.5. None for a page with nothing on it.
    pub blur_ratio: Option<f64>,
    /// Spread σ of the edges on the page, in pixels: 0.4 is perfectly sharp, soft print begins at 0.7. None for too few edges.
    pub blur_sigma: Option<f64>,
    /// The same across the outline of the page. None when it does not stand out.
    pub outline_sigma: Option<f64>,
    /// Page missing; out of view left, right, at the top, at the bottom; too dark; glare; blurred; finger.
    pub hints: [bool; 9],
}

/// Pixels of the page, and how many; of the whole picture when there is next to nothing of the page.
fn region_of(page: Page, w: usize, h: usize, kx: f64, ky: f64) -> (Vec<u8>, usize) {
    if let Page::At(q) = page {
        let mask = polygon_mask(&scaled(&q, kx, ky), w, h);
        let area = mask.iter().map(|&m| m as usize).sum();
        if area >= 16 {
            return (mask, area);
        }
    }
    (vec![1; w * h], w * h)
}

fn scaled(q: &Quad, kx: f64, ky: f64) -> Quad {
    q.map(|p| Point { x: p.x * kx, y: p.y * ky })
}

fn luma_of_all(img: &Image) -> Vec<u8> {
    img.px.iter().map(|&p| ((luma256(p) + 128) >> 8) as u8).collect()
}

/// The copy that is looked at, and its size against the picture's.
fn copy(img: &Image, side: usize) -> (Image, f64, f64) {
    let small = fast_downscale(img, side);
    let (kx, ky) = (small.width as f64 / img.width as f64, small.height as f64 / img.height as f64);
    (small, kx, ky)
}

pub fn assess(img: &Image, page: Page, sides: Sides) -> Quality {
    let (small, kx, ky) = copy(img, sides.light);
    let (w, h) = (small.width, small.height);
    let (region, area) = region_of(page, w, h, kx, ky);
    let area = area as f64;
    let luma = luma_of_all(&small);

    let hist = histogram(&luma, Some(&region));
    let brightness = hist.iter().enumerate().fold(0.0, |s, (v, &n)| s + v as f64 * n as f64) / area;
    let too_dark = percentile(&hist, 0.9) < 100 || brightness < 60.0;

    let quad = if let Page::At(q) = page { Some(q) } else { None };
    let (sharpness, blur_ratio) = sharpness_of(img, quad, sides.blur);
    let spread = spread_of(img, quad, sides.edges);
    // A sheet's edge is sharp whatever is on it: then what looks soft is soft itself (a painting), and the photo is not.
    let sharp = spread.is_some_and(|s| s.outline.is_some_and(|o| o < SHARP_OUTLINE));
    let blurred = !sharp && (blur_ratio.is_some_and(|r| r > 0.5) || spread.is_some_and(|s| s.blurred));

    // glare: nearly white spots without colour, clearly lighter than what is around them
    let mean = box_blur(&floats(&luma), w, h, round(w.max(h) as f64 / 20.0).max(4.0) as usize);
    let glare: Vec<u8> = (0..w * h)
        .map(|i| {
            let (r, g, b) = (red(small.px[i]), green(small.px[i]), blue(small.px[i]));
            let grey = r.max(g).max(b) - r.min(g).min(b) <= 30;
            u8::from(region[i] != 0 && luma[i] >= 245 && grey && luma[i] as f64 >= mean[i] as f64 + 8.0)
        })
        .collect();
    let runs = connected_runs(&glare, w, h, true);
    let mut sizes = vec![0usize; runs.count + 1];
    runs.iter().for_each(|(c, _, a, b)| sizes[c] += b - a);
    let spot = (0.0015 * area).max(6.0);
    let glare = sizes[1..].iter().filter(|&&s| s as f64 >= spot).sum::<usize>() as f64 / area;

    let mut hints = [false; 9];
    match page {
        Page::Unknown => {}
        Page::Missing => hints[0] = true,
        Page::At(q) => {
            let (wide, high) = (img.width as f64, img.height as f64);
            let (mx, my) = (0.006 * wide, 0.006 * high);
            hints[1] = q.iter().any(|p| p.x <= mx);
            hints[2] = q.iter().any(|p| p.x >= wide - mx);
            hints[3] = q.iter().any(|p| p.y <= my);
            hints[4] = q.iter().any(|p| p.y >= high - my);
        }
    }
    hints[5] = too_dark;
    hints[6] = glare >= 0.003;
    hints[7] = blurred;
    hints[8] = has_finger(&small, &region, area);
    let rounded = |v: f64, k: f64| round(v * k) / k;
    Quality {
        brightness: rounded(brightness, 10.0),
        sharpness: rounded(sharpness, 10.0),
        glare: rounded(glare, 10000.0),
        blur_ratio: blur_ratio.map(|v| rounded(v, 1000.0)),
        blur_sigma: spread.map(|s| rounded(s.sigma, 100.0)),
        outline_sigma: spread.and_then(|s| s.outline).map(|v| rounded(v, 100.0)),
        hints,
    }
}

/// A finger: a spot of the colour of skin that crosses the border of the page. It reaches in from there (the fingertip that holds
/// it) and goes on outside, or into the border of the picture. What is printed (a face, a red stamp) stays inside, a table of that
/// colour only touches the page from outside, and a coloured band along the edge is long and shallow.
fn has_finger(small: &Image, region: &[u8], area: f64) -> bool {
    let (w, h) = (small.width, small.height);
    let k = round(0.025 * w.max(h) as f64).max(2.0) as usize;
    let grown = dilate(region, w, k, k);
    // Two pixels away from the outline (one that is a little too large must not turn a table into a strip of skin on the page);
    // the next three are where a finger comes in.
    let core = erode(region, w, 2, 2);
    let deep = erode(region, w, 5, 5);
    let skin: Vec<u8> = small.px.iter().zip(&grown).map(|(&p, &g)| u8::from(g != 0 && is_skin(p))).collect();
    let inner: Vec<u8> = skin.iter().zip(&core).map(|(&s, &c)| u8::from(s != 0 && c != 0)).collect();
    if (inner.iter().map(|&v| v as usize).sum::<usize>() as f64) < 0.002 * area {
        return false;
    }
    let runs = connected_runs(&inner, w, h, true);
    #[derive(Clone, Copy)]
    struct Spot {
        area: usize,
        /// Pixels where a finger comes in, and at the border of the picture.
        rim: usize,
        border: usize,
        around: crate::components::Bounds,
    }
    let mut spots = vec![Spot { area: 0, rim: 0, border: 0, around: crate::components::Bounds::none(w, h) }; runs.count + 1];
    for (c, y, a, b) in runs.iter() {
        let s = &mut spots[c];
        s.area += b - a;
        s.around.add(y, a, b);
        s.rim += deep[y * w + a..y * w + b].iter().filter(|&&d| d == 0).count();
        s.border += (a..b).filter(|&x| x <= 1 || y <= 1 || x + 2 >= w || y + 2 >= h).count();
    }
    let side = area.sqrt();
    spots[1..].iter().any(|s| {
        let size = s.area as f64;
        let len = s.rim as f64 / 3.0;
        // too small, too large, not at the outline, a band along it, too shallow, strokes (a marker, the ink of a stamp)
        if size < (0.002 * area).max(12.0)
            || size > 0.1 * area
            || len < 2.0
            || len > 0.35 * side
            || size < 4.0 * len
            || size < 0.25 * s.around.width() as f64 * s.around.height() as f64
        {
            return false;
        }
        if s.border > 0 {
            return true;
        }
        let rows = s.around.y0.saturating_sub(k + 3)..(s.around.y1 + k + 3).min(h);
        let columns = s.around.x0.saturating_sub(k + 3)..(s.around.x1 + k + 3).min(w);
        let outside: usize = rows
            .map(|y| {
                let row = y * w + columns.start..y * w + columns.end;
                skin[row.clone()].iter().zip(&region[row]).filter(|(s, r)| **s != 0 && **r == 0).count()
            })
            .sum();
        outside as f64 >= 0.3 * k as f64 * len
    })
}

/// Variance of the Laplacian on the page, and what is left of it after a small blur.
fn sharpness_of(img: &Image, quad: Option<Quad>, side: usize) -> (f64, Option<f64>) {
    let (small, kx, ky) = copy(img, side);
    let (w, h) = (small.width, small.height);
    let luma = luma_of_all(&small);
    let inner = match quad {
        Some(q) => {
            let r = round(w.max(h) as f64 / 100.0).max(2.0) as usize;
            erode(&polygon_mask(&scaled(&q, kx, ky), w, h), w, r, r)
        }
        None => vec![1; w * h],
    };
    let variance = |src: &[f32]| {
        let (mut sum, mut squares, mut n) = (0f64, 0f64, 0f64);
        for y in 1..h.max(1) - 1 {
            let row = |v: usize| &src[v * w..(v + 1) * w];
            let (up, own, down, inner) = (row(y - 1), row(y), row(y + 1), &inner[y * w..(y + 1) * w]);
            for x in 1..w.max(1) - 1 {
                if inner[x] != 0 {
                    let l = own[x - 1] as f64 + own[x + 1] as f64 + up[x] as f64 + down[x] as f64 - 4.0 * own[x] as f64;
                    sum += l;
                    squares += l * l;
                    n += 1.0;
                }
            }
        }
        if n == 0.0 {
            return 0.0;
        }
        let mean = sum / n;
        squares / n - mean * mean
    };
    let luma = floats(&luma);
    let sharpness = variance(&luma);
    if sharpness <= 4.0 {
        return (sharpness, None);
    }
    (sharpness, Some((variance(&box_blur(&luma, w, h, 1)) / sharpness).min(1.0)))
}

/// From this spread of its edges on a page is blurred, and in one direction where it is that much wider than in the other.
const BLURRED: f64 = 0.7;
const SMEARED: f64 = 1.25;
/// Up to this spread of its outline a page is sharp in the photo. Simulated photos in good and in ordinary light: 0.48 … 0.59, with
/// a shaky hand 0.65 … 1.05 (documents, photo prints, posters, cards).
const SHARP_OUTLINE: f64 = 0.6;

#[derive(Clone, Copy)]
struct Spread {
    sigma: f64,
    outline: Option<f64>,
    blurred: bool,
}

/// Brightness as a surface that can be read between the pixels.
struct Surface {
    w: usize,
    h: usize,
    v: Vec<f32>,
}

impl Surface {
    /// For 0 ≤ x < w − 1 and 0 ≤ y < h − 1.
    fn at(&self, x: f64, y: f64) -> f64 {
        let (x0, y0) = (x as usize, y as usize);
        let (fx, fy) = (x - x0 as f64, y - y0 as f64);
        let i = y0 * self.w + x0;
        let v = |i: usize| self.v[i] as f64;
        let a = v(i) + (v(i + 1) - v(i)) * fx;
        let b = v(i + self.w) + (v(i + self.w + 1) - v(i + self.w)) * fx;
        a + (b - a) * fy
    }

    /// Sobel.
    fn gradient(&self, i: usize) -> (f64, f64) {
        let w = self.w;
        let v = |i: usize| self.v[i] as f64;
        let gx = v(i - w + 1) + 2.0 * v(i + 1) + v(i + w + 1) - v(i - w - 1) - 2.0 * v(i - 1) - v(i + w - 1);
        let gy = v(i + w - 1) + 2.0 * v(i + w) + v(i + w + 1) - v(i - w - 1) - 2.0 * v(i - w) - v(i - w + 1);
        (gx, gy)
    }

    /// Spread σ of the edge through (x, y) in the direction (ux, uy), from what is found up to `r` pixels away, in steps of half a
    /// pixel: across a blurred step of height C the steepest slope is C / (σ · √(2π)). None when the step is too low or, for one
    /// that has to be `centred`, steepest somewhere else.
    fn spread(&self, (x, y): (f64, f64), (ux, uy): (f64, f64), r: i32, least: f64, centred: bool) -> Option<f64> {
        let (right, bottom) = (self.w as f64 - 1.0, self.h as f64 - 1.0);
        let (mut most, mut low) = (f64::NEG_INFINITY, f64::INFINITY);
        let (mut steepest, mut there, mut before) = (0.0, 0, 0.0);
        for k in -2 * r..=2 * r {
            let (px, py) = (x + ux * k as f64 * 0.5, y + uy * k as f64 * 0.5);
            if px < 0.0 || py < 0.0 || px >= right || py >= bottom {
                return None;
            }
            let v = self.at(px, py);
            if v > most {
                most = v;
            }
            if v < low {
                low = v;
            }
            if k > -2 * r && (v - before).abs() > steepest {
                steepest = (v - before).abs();
                there = k;
            }
            before = v;
        }
        if most - low < least || steepest <= 0.0 || (centred && (there as f64 - 0.5).abs() > 1.0) {
            return None;
        }
        Some((most - low) / (2.5066 * 2.0 * steepest)).filter(|&s| s > 0.0)
    }
}

/// The value that a fifth of a list stays below: its sharpest edges. It gets sorted.
fn sharpest(v: &mut [f64]) -> f64 {
    v.sort_unstable_by(|a, b| order(*a, *b));
    v[(0.2 * v.len() as f64) as usize]
}

/// How wide edges are: those of the print on the page, and its own outline, which is a step whatever is on it. In each direction
/// apart as well, because a shaken photo is blurred in one only.
fn spread_of(img: &Image, quad: Option<Quad>, side: usize) -> Option<Spread> {
    let (small, kx, ky) = copy(img, side);
    let (w, h) = (small.width, small.height);
    let light = Surface { w, h, v: small.px.iter().map(|&p| luma_of(p) as f32).collect() };
    let quad = quad.map(|q| scaled(&q, kx, ky));
    // the inside, away from the outline: on this side of four lines
    let margin = round(w.max(h) as f64 / 100.0).max(3.0);
    let planes = quad.map(|q| {
        let c = centre(&q);
        std::array::from_fn::<_, 4, _>(|i| {
            let (a, b) = (q[i], q[(i + 1) % 4]);
            let len = some(hypot(b.x - a.x, b.y - a.y));
            let (mut nx, mut ny) = (-(b.y - a.y) / len, (b.x - a.x) / len);
            if (c.x - a.x) * nx + (c.y - a.y) * ny < 0.0 {
                (nx, ny) = (-nx, -ny);
            }
            (nx, ny, nx * a.x + ny * a.y + margin)
        })
    });
    let inside = |x: f64, y: f64| planes.is_none_or(|p| p.iter().all(|(nx, ny, c)| nx * x + ny * y >= *c));
    // strong edges (8 levels a pixel) on the page, of every other pixel; at most 25,000 of them, evenly spread
    let mut strong: Vec<u32> = Vec::new();
    for y in (6..h.saturating_sub(6)).step_by(2) {
        for x in (6..w.saturating_sub(6)).step_by(2) {
            let (gx, gy) = light.gradient(y * w + x);
            if gx * gx + gy * gy >= 4096.0 && inside(x as f64, y as f64) {
                strong.push((y * w + x) as u32);
            }
        }
    }
    let step = (strong.len() as f64 / 25000.0).max(1.0);
    let mut bins: [Vec<f64>; 8] = Default::default();
    let mut all: Vec<f64> = Vec::new();
    let mut c = 0.0;
    while c < strong.len() as f64 {
        let i = strong[c as usize] as usize;
        c += step;
        let (gx, gy) = light.gradient(i);
        let g = (gx * gx + gy * gy).sqrt();
        let (ux, uy) = (gx / g, gy / g);
        if let Some(s) = light.spread(((i % w) as f64, (i / w) as f64), (ux, uy), 4, 60.0, true) {
            use std::f64::consts::PI;
            all.push(s);
            bins[((((libm::atan2(uy, ux) + PI) % PI) / (PI / 8.0)) as usize).min(7)].push(s);
        }
    }
    // the outline: the upper and the lower edge apart from the left and the right one
    let mut border: Vec<f64> = Vec::new();
    let mut pairs: [Vec<f64>; 2] = Default::default();
    if let Some(q) = quad {
        let c = centre(&q);
        for i in 0..4 {
            let (a, b) = (q[i], q[(i + 1) % 4]);
            let len = dist(b, a);
            if len < 20.0 {
                continue;
            }
            let (mut nx, mut ny) = (-(b.y - a.y) / len, (b.x - a.x) / len);
            if (a.x - c.x) * nx + (a.y - c.y) * ny < 0.0 {
                (nx, ny) = (-nx, -ny);
            }
            let mut t = 0.05;
            while t <= 0.95 {
                if let Some(s) = light.spread((a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t), (nx, ny), 6, 25.0, false) {
                    border.push(s);
                    pairs[i % 2].push(s);
                }
                t += 2.0 / len;
            }
        }
    }
    let content = (all.len() >= 300).then(|| sharpest(&mut all));
    let outline = (border.len() >= 150).then(|| sharpest(&mut border));
    let sigma = match (content, outline) {
        (Some(a), Some(b)) => (a + b) / 2.0,
        (a, b) => a.or(b)?,
    };
    let (mut lo, mut hi) = (f64::INFINITY, 0.0);
    for b in bins.iter_mut().filter(|b| b.len() >= 200) {
        let v = sharpest(b);
        if v < lo {
            lo = v;
        }
        if v > hi {
            hi = v;
        }
    }
    let shaken = hi >= BLURRED && hi >= SMEARED * lo;
    let outline = pairs.iter().all(|v| v.len() >= 75).then(|| {
        let [a, b] = &mut pairs;
        sharpest(a).max(sharpest(b))
    });
    Some(Spread { sigma: if shaken { sigma.max(hi) } else { sigma }, outline, blurred: sigma >= BLURRED || shaken })
}
