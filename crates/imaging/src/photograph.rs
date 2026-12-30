//! Page or photograph? What is light and smooth passes for paper (`paper`), and a photo has that too: a sky, an egg, a white dress.
//! Whoever divides by that "paper" bleaches it. So the paper model says when it is a photograph:
//!
//!  - A print with a blank border, or a poster: the rim lies under one even light, and most of what it frames is something else, and
//!    no rows of print. That light falls on all of it, and can be taken off.
//!  - A picture that goes to the edge: hardly anything is printed on blank ground, and what passed for paper does not lie under one
//!    light. What is light and what is picture nobody can tell. (A creased receipt with pale print, and a page with a lamp on one
//!    corner, are like that, too: there the rows of print tell.)
//!
//! In doubt it is a page.
use std::sync::LazyLock;

use crate::num::{blue, green, luma_of, middle, red, round};
use crate::paper::{PaperModel, Photo};
use crate::sort;

/// Light that changes evenly across a picture: the logarithm of red, green and blue over 1, x, y, xy, x², y², with x and y from −½ to ½.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Light(pub [[f64; 6]; 3]);

impl Light {
    /// Logarithm of a channel at a place.
    fn at(&self, c: usize, x: f64, y: f64) -> f64 {
        let k = &self.0[c];
        k[0] + k[1] * x + k[2] * y + k[3] * x * y + k[4] * x * x + k[5] * y * y
    }
}

/// A place in a picture and the logarithm of the colour there.
#[derive(Clone, Copy)]
struct Sample {
    x: f64,
    y: f64,
    log: [f64; 3],
}

static LOG: LazyLock<[f64; 256]> = LazyLock::new(|| std::array::from_fn(|v| libm::log((v as f64).max(1.0))));

fn logs(p: u32) -> [f64; 3] {
    [LOG[red(p) as usize], LOG[green(p) as usize], LOG[blue(p) as usize]]
}

/// Least squares over the samples in use; the curved terms are held back a little, where only a part of the rim tells them.
fn fit(s: &[Sample], used: &[bool]) -> Option<Light> {
    let mut m = [[0f64; 9]; 6];
    let mut count = 0;
    for (s, _) in s.iter().zip(used).filter(|(_, used)| **used) {
        let f = [1.0, s.x, s.y, s.x * s.y, s.x * s.x, s.y * s.y];
        for a in 0..6 {
            for b in a..6 {
                m[a][b] += f[a] * f[b];
            }
            for c in 0..3 {
                m[a][6 + c] += f[a] * s.log[c];
            }
        }
        count += 1;
    }
    if count < 24 {
        return None;
    }
    for a in 0..6 {
        for b in 0..a {
            m[a][b] = m[b][a];
        }
        m[a][a] += count as f64 * if a < 3 { 1e-6 } else { 3e-4 };
    }
    // Gauss and Jordan (the matrix is positive definite: no pivots needed)
    for a in 0..6 {
        let d = m[a][a];
        if d < 1e-12 {
            return None;
        }
        for b in a..9 {
            m[a][b] /= d;
        }
        for c in 0..6 {
            let k = m[c][a];
            if c != a && k != 0.0 {
                for b in a..9 {
                    m[c][b] -= k * m[a][b];
                }
            }
        }
    }
    Some(Light([0, 1, 2].map(|c| std::array::from_fn(|a| m[a][6 + c]))))
}

/// How far a sample is from the light: its luma (green stands for it), and the spread of its channels.
fn luma_off(k: &Light, s: &Sample) -> f64 {
    (s.log[1] - k.at(1, s.x, s.y)).abs()
}
fn hue_off(k: &Light, s: &Sample) -> f64 {
    let [r, g, b] = [0, 1, 2].map(|c| s.log[c] - k.at(c, s.x, s.y));
    r.max(g).max(b) - r.min(g).min(b)
}

/// The light that most of the samples agree on, starting with the light ones, and their share.
fn agreed(s: &[Sample], start: f64, fits: impl Fn(&Light, &Sample) -> bool) -> Option<(Light, f64)> {
    let mut sorted: Vec<f64> = s.iter().map(|s| s.log[1]).collect();
    sort::numbers(&mut sorted);
    let least = sorted[((start * s.len() as f64) as usize).min(s.len() - 1)] - 0.16;
    let mut used: Vec<bool> = s.iter().map(|s| s.log[1] > least).collect();
    let mut found = None;
    for _ in 0..7 {
        let light = fit(s, &used)?;
        let now: Vec<bool> = s.iter().map(|s| fits(&light, s)).collect();
        found = Some((light, now.iter().filter(|v| **v).count() as f64 / s.len() as f64));
        if now == used {
            break;
        }
        used = now;
    }
    found
}

const RIM_SAMPLES: usize = 160;
/// So much of the rim has to lie under one light …
const RIM_EVEN: f64 = 0.6;
/// … so much of the picture has to be anything but the rim's paper …
const RIM_SOLID: f64 = 0.6;
/// … and hardly any of it lighter: nothing is, on a print, but a lamp's reflection. A dark frame is no blank border.
const RIM_LIGHTER: f64 = 0.06;
/// A page with a shadow over most of it is framed like that, too, but has rows of print in more of its blocks (a comic 17 %, receipts 21 … 30 %).
const RIM_ROWS: f64 = 0.19;
/// Blank paper in a light: so much darker or lighter (logarithm of the luma), so far off in colour.
const DARKER: f64 = -0.105;
const LIGHTER: f64 = 0.11;
const COLOURED: f64 = 0.08;

/// The light on a blank border around something that is no page; None when there is none. `px`: the picture, `closed`: without its fine ink.
pub fn rim_light(px: &[u32], closed: &[u32], w: usize, h: usize) -> Option<Light> {
    let long = w.max(h) as f64;
    let off = round(0.004 * long).max(1.0) as usize;
    let deep = round(0.008 * long).max(3.0) as usize;
    if w.min(h) < 4 * (off + deep) {
        return None;
    }
    let around = (2 * (w + h)) as f64;
    let mut list = [vec![0f64; deep], vec![0f64; deep], vec![0f64; deep]];
    let samples: Vec<Sample> = (0..RIM_SAMPLES)
        .map(|i| {
            let mut p = ((i as f64 + 0.5) / RIM_SAMPLES as f64) * around;
            // along the upper, right, lower, left edge, and inwards from there
            let side = [w, w + h, 2 * w + h].iter().filter(|&&e| p >= e as f64).count();
            p -= [0, w, w + h, 2 * w + h][side] as f64;
            let along = (p.floor() as usize).max(off).min((if side % 2 == 1 { h } else { w }) - 1 - off);
            for d in 0..deep {
                let q = off + d;
                let c = closed[match side {
                    0 => q * w + along,
                    1 => along * w + w - 1 - q,
                    2 => (h - 1 - q) * w + along,
                    _ => along * w + q,
                }];
                for k in 0..3 {
                    list[k][d] = ((c >> (8 * k)) & 255) as f64;
                }
            }
            let q = off as f64 + deep as f64 / 2.0;
            let a = along as f64;
            let (x, y) = [(a, q), (w as f64 - q, a), (a, h as f64 - q), (q, a)][side];
            Sample { x: x / w as f64 - 0.5, y: y / h as f64 - 0.5, log: [0, 1, 2].map(|k| LOG[middle(&mut list[k]) as usize]) }
        })
        .collect();
    let (light, share) = agreed(&samples, 0.67, |k, s| luma_off(k, s) < 0.05 && hue_off(k, s) < 0.06)?;
    (share >= RIM_EVEN && framed(closed, w, h, &light) && in_rows(px, closed, w, h) < RIM_ROWS).then_some(light)
}

/// Is most of the picture darker or of another colour than blank paper in this light, and hardly any of it lighter?
fn framed(closed: &[u32], w: usize, h: usize, k: &Light) -> bool {
    let (mut solid, mut lighter, mut n) = (0usize, 0usize, 0usize);
    for y in (1..h).step_by(3) {
        let v = y as f64 / h as f64 - 0.5;
        for x in (1..w).step_by(3) {
            let u = x as f64 / w as f64 - 0.5;
            let own = logs(closed[y * w + x]);
            let [r, g, b] = [0, 1, 2].map(|c| own[c] - k.at(c, u, v));
            let most = r.max(g).max(b);
            lighter += usize::from(most > LIGHTER);
            solid += usize::from(0.3 * r + 0.59 * g + 0.11 * b < DARKER || most > LIGHTER || most - r.min(g).min(b) > COLOURED);
            n += 1;
        }
    }
    solid as f64 >= RIM_SOLID * n as f64 && lighter as f64 <= RIM_LIGHTER * n as f64
}

/// Sides of the squares print is looked for in, in cells.
const SQUARE: usize = 16;
/// A page is blank for the most part, or has print on blank ground in so many of its squares …
const MOSTLY_BLANK: f64 = 0.86;
const PRINTED: f64 = 0.05;
/// … (in more, when not even half of its "paper" has one colour) …
const PRINTED_MORE: f64 = 0.1;
const MOTLEY: f64 = 0.5;
/// … or so much of its paper lies under one light.
const ONE_LIGHT: f64 = 0.9;
/// With next to no print to vouch for it that is not enough: the sky over dark hills is as even. Then more of it has to, and paper
/// goes all around what is on it: it takes up so much of each edge.
const BARE: f64 = 0.025;
const ONE_LIGHT_BARE: f64 = 0.95;
const EDGE: f64 = 0.3;
/// Under many lights it is a page all the same when rows of print cover so much of it (real pages 12 % and more, photographs up to 6 %).
pub const ROWS: f64 = 0.09;
/// Rows are looked for in blocks of so many cells: dark strokes in so much of a row, in none of the rows beside it, and no row higher than this.
const BLOCK: usize = 48;
const STROKE: f64 = 0.85;
const INKED: f64 = 0.12;
const CLEAR: f64 = 0.05;
const ROW: usize = 16;
/// Strokes lie more unevenly from row to row than by chance, by this factor: the grain of a picture taken at dusk has dark cells anywhere.
const UNEVEN: f64 = 2.5;

/// Is what passed for paper part of a picture? `px`: the page, `closed`: without its fine ink, `paper`: its paper cells, `rgb`: the
/// colour of the paper all over it.
pub fn no_paper(px: &[u32], closed: &[u32], paper: &[u8], rgb: &[Vec<f32>; 3], w: usize, h: usize) -> bool {
    let n = w * h;
    let [r, g, b] = rgb;
    // (0 = no paper)
    let mut luma = vec![0u8; n];
    let mut hist = [0usize; 256];
    for i in 0..n {
        if paper[i] == 0 {
            continue;
        }
        let p = px[i];
        let y = 255.0
            * ((0.299 * red(p) as f64) / r[i] as f64 + (0.587 * green(p) as f64) / g[i] as f64 + (0.114 * blue(p) as f64) / b[i] as f64);
        let v = if y < 1.0 { 1 } else { y as u8 };
        luma[i] = v;
        hist[v as usize] += 1;
    }
    // (most of the paper is a little darker than the model, which follows its lightest places)
    let mut usual = 255;
    for v in (201..=255).rev() {
        if hist[v] > hist[usual] {
            usual = v;
        }
    }
    if hist[usual - 9..].iter().sum::<usize>() as f64 >= MOSTLY_BLANK * n as f64 {
        return false;
    }
    let (mut printed, mut squares) = (0usize, 0usize);
    for y0 in (0..(h + 1).saturating_sub(SQUARE)).step_by(SQUARE) {
        for x0 in (0..(w + 1).saturating_sub(SQUARE)).step_by(SQUARE) {
            let (mut light, mut ink, mut between) = (0usize, 0usize, 0usize);
            for y in y0..y0 + SQUARE {
                for &v in &luma[y * w + x0..y * w + x0 + SQUARE] {
                    if v == 0 {
                        continue;
                    }
                    if v as usize >= usual - 9 {
                        light += 1;
                    } else if (v as f64) < 0.8 * usual as f64 {
                        ink += 1;
                    } else {
                        between += 1;
                    }
                }
            }
            if ink >= 5 && light as f64 >= 0.3 * (SQUARE * SQUARE) as f64 && (light + ink) as f64 >= 1.6 * between as f64 {
                printed += 1;
            }
            squares += 1;
        }
    }
    let (printed, squares) = (printed as f64, squares as f64);
    if printed >= PRINTED_MORE * squares {
        return false;
    }
    let mut samples = Vec::with_capacity(w.div_ceil(5) * h.div_ceil(5));
    for y in (2..h).step_by(5) {
        for x in (2..w).step_by(5) {
            let i = y * w + x;
            if paper[i] != 0 {
                let log = [r[i], g[i], b[i]].map(|v| libm::log(v as f64));
                samples.push(Sample { x: x as f64 / w as f64 - 0.5, y: y as f64 / h as f64 - 0.5, log });
            }
        }
    }
    if samples.len() <= 60 {
        return false;
    }
    let Some((light, share)) = agreed(&samples, 0.65, |k, s| luma_off(k, s) < 0.06) else { return false };
    let hue = samples.iter().filter(|s| hue_off(&light, s) < 0.05).count() as f64;
    let one = share.min(hue / samples.len() as f64);
    let page = if printed >= PRINTED * squares {
        hue >= MOTLEY * samples.len() as f64
    } else if printed < BARE * squares {
        one >= ONE_LIGHT_BARE && all_around(paper, w, h)
    } else {
        one >= ONE_LIGHT
    };
    !page && in_rows(px, closed, w, h) < ROWS
}

/// The share of the picture in which dark strokes come in rows, with blank ones between them, across or down.
pub fn in_rows(px: &[u32], closed: &[u32], w: usize, h: usize) -> f64 {
    let ink: Vec<u8> = px.iter().zip(closed).map(|(&p, &c)| u8::from(luma_of(p) < STROKE * luma_of(c))).collect();
    let count = |wide: usize, high: usize, along: usize, down: usize| {
        let (mut blocks, mut rows) = (0usize, 0usize);
        for y0 in (0..(high + 1).saturating_sub(BLOCK)).step_by(BLOCK / 2) {
            for x0 in (0..(wide + 1).saturating_sub(BLOCK)).step_by(BLOCK / 2) {
                blocks += 1;
                let mut found = 0;
                let mut height = 0; // of the row that has begun
                let (mut sum, mut squares) = (0usize, 0usize);
                for y in y0..y0 + BLOCK {
                    if height > ROW {
                        break;
                    }
                    let dark: usize = (0..BLOCK).map(|k| ink[y * down + (x0 + k) * along] as usize).sum();
                    sum += dark;
                    squares += dark * dark;
                    if dark as f64 >= INKED * BLOCK as f64 {
                        height += 1;
                    } else if dark as f64 <= CLEAR * BLOCK as f64 && height > 0 {
                        found += 1;
                        height = 0;
                    }
                }
                if found < 2 || height > ROW {
                    continue;
                }
                let mean = sum as f64 / BLOCK as f64;
                if squares as f64 / BLOCK as f64 - mean * mean >= UNEVEN * mean * (1.0 - mean / BLOCK as f64) {
                    rows += 1;
                }
            }
        }
        if blocks > 0 { rows as f64 / blocks as f64 } else { 0.0 }
    };
    count(w, h, 1, w).max(count(h, w, w, 1))
}

fn all_around(paper: &[u8], w: usize, h: usize) -> bool {
    let along =
        |from: usize, step: usize, n: usize| (0..n).map(|k| paper[from + k * step] as usize).sum::<usize>() as f64 >= EDGE * n as f64;
    along(2 * w, 1, w) && along((h - 3) * w, 1, w) && along(2, w, h) && along(w - 3, w, h)
}

/// The model of a photograph to work with: the light on its border is the light on all of it, and only that border is paper; without
/// one nothing is divided out and nothing is paper. A page stays what it is. `known`: somebody has decided already whether it is a photograph.
pub fn photo_model(page: PaperModel, known: Option<bool>) -> PaperModel {
    match (known.unwrap_or(page.photo.is_some()), &page.photo) {
        (false, None) => page,
        (false, Some(_)) => PaperModel { photo: None, ..page },
        (true, photo) => {
            let light = photo.as_ref().and_then(|p| p.light);
            lit(page, light)
        }
    }
}

fn lit(page: PaperModel, light: Option<Light>) -> PaperModel {
    let (w, h) = (page.gw, page.gh);
    let n = w * h;
    let photo = Some(Photo { light });
    let Some(light) = light else {
        let white = || vec![255f32; n];
        return PaperModel {
            rgb: [white(), white(), white()],
            level: [255.0; 3],
            paper: vec![0; n],
            tints: None,
            paper_fraction: 0.0,
            photo,
            pattern: 0.0,
            ..page
        };
    };
    let rgb = [0, 1, 2].map(|c| {
        // e^(a + bx + cx²) along a row: from one cell to the next times a factor that grows by a factor itself
        let k = &light.0[c];
        let more = libm::exp((2.0 * k[4]) / (w * w) as f64);
        let mut plane = Vec::with_capacity(n);
        for y in 0..h {
            let v = (y as f64 + 0.5) / h as f64 - 0.5;
            let u = 0.5 / w as f64 - 0.5;
            let mut value = libm::exp(light.at(c, u, v));
            let mut step = libm::exp((k[1] + k[3] * v + k[4] * (2.0 * u + 1.0 / w as f64)) / w as f64);
            for _ in 0..w {
                plane.push(if value < 1.0 { 1.0 } else { value as f32 });
                value *= step;
                step *= more;
            }
        }
        plane
    });
    // blank and connected with the rim: white places in the picture belong to it
    let blank = |i: usize| {
        let own = logs(page.small.px[i]);
        let [r, g, b] = [0, 1, 2].map(|c: usize| own[c] - libm::log(rgb[c][i] as f64));
        0.3 * r + 0.59 * g + 0.11 * b >= DARKER && r.max(g).max(b) - r.min(g).min(b) <= COLOURED
    };
    let mut paper = vec![0u8; n];
    let mut queue = Vec::new();
    let mut visit = |i: usize, queue: &mut Vec<usize>| {
        if paper[i] == 0 && blank(i) {
            paper[i] = 1;
            queue.push(i);
        }
    };
    for x in 0..w {
        visit(x, &mut queue);
        visit(n - w + x, &mut queue);
    }
    for y in 0..h {
        visit(y * w, &mut queue);
        visit(y * w + w - 1, &mut queue);
    }
    let mut count = 0;
    while count < queue.len() {
        let i = queue[count];
        count += 1;
        let x = i % w;
        if x > 0 {
            visit(i - 1, &mut queue);
        }
        if x + 1 < w {
            visit(i + 1, &mut queue);
        }
        if i >= w {
            visit(i - w, &mut queue);
        }
        if i + w < n {
            visit(i + w, &mut queue);
        }
    }
    let level = [0, 1, 2].map(|c| libm::exp(light.0[c][0]));
    PaperModel { rgb, level, paper, tints: None, paper_fraction: count as f64 / n as f64, photo, pattern: 0.0, ..page }
}
