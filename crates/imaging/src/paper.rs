//! The paper of a page and the light on it, on a grid of about 640 cells. All looks and fixes start from it.
//!
//! The picture is *closed* channel by channel (lightest, then darkest of a small window): ink narrower than the window is
//! filled, while smooth ramps, shading and the soft edge of a shadow, stay as they are. Paper is grown from blank places
//! through gradual changes only; photos, fills and dark blocks are filled in from the paper around them. Where little light
//! makes the photo grainy the closing follows the lightest grains (`settle` takes that off again), and on a photographed
//! screen it makes a white of its own from the lightest red, green and blue (`screen_white::usual_white` takes that back).
use std::sync::Arc;

use crate::image::Image;
use crate::morph::{dilate, dilate_pixels, erode, erode_pixels};
use crate::num::{blue, green, int, luma, luma_of, pack, red, round};
use crate::photograph::{Light, no_paper, rim_light};
use crate::pullpush::fill_from_paper;
use crate::resample::{Between, Cells, between, downscale_with_cells, place_between};
use crate::screen_white::usual_white;
use crate::shadow::under_shadow;
use crate::tints::drop_tints;

/// A photograph, not a page: the "paper" is part of the picture. The light on its blank border, if it has one.
#[derive(Clone, Debug)]
pub struct Photo {
    pub light: Option<Light>,
}

#[derive(Clone, Debug)]
pub struct PaperModel {
    /// Cells of the grid.
    pub gw: usize,
    pub gh: usize,
    /// Colour of the paper in each cell, under the light that falls there.
    pub rgb: [Vec<f32>; 3],
    /// The colour of the brightest paper.
    pub level: [f64; 3],
    /// 1 = paper (blank or with some ink), 0 = filled in from the paper around.
    pub paper: Vec<u8>,
    /// Cells as light and even as paper, but printed on it: pale boxes and bands (1); None when there are none.
    pub tints: Option<Vec<u8>>,
    /// Share of the cells that are paper, with these boxes and bands.
    pub paper_fraction: f64,
    /// The small picture (gw × gh) all this was told from.
    pub small: Arc<Image>,
    /// What each cell covers, and the darkest green in it.
    pub cells: Arc<Cells>,
    /// Set for a photograph; `photo_model` makes the model to work with.
    pub photo: Option<Photo>,
    /// How much darker than white (of 255) the pattern of a photographed screen makes its paper in one channel or another; 0 when it is none.
    pub pattern: f64,
}

impl PaperModel {
    /// The colour of the paper in the middle of a pixel of the page (w × h), between the cells.
    pub fn at(&self, x: f64, y: f64, w: usize, h: usize) -> [f32; 3] {
        let place = |at: f64, cells: usize, size: usize| {
            let v = ((at + 0.5) * (cells as f64 / size as f64) - 0.5).max(0.0).min(cells as f64 - 1.0);
            let a = v as usize;
            (a, (a + 1).min(cells - 1), v - a as f64)
        };
        let ((x0, x1, fx), (y0, y1, fy)) = (place(x, self.gw, w), place(y, self.gh, h));
        std::array::from_fn(|c| {
            let at = |x: usize, y: usize| self.rgb[c][y * self.gw + x] as f64;
            let top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * fx;
            let below = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * fx;
            (top + (below - top) * fy) as f32
        })
    }
}

/// The colour of the paper under every pixel, row by row, between the cells of its model.
pub struct PaperRows<'a> {
    planes: &'a [Vec<f32>; 3],
    gw: usize,
    gh: usize,
    height: usize,
    columns: Vec<Between>,
    cells: Vec<f32>,
    /// Red, green and blue under the row that was loaded last.
    pub rgb: [Vec<f32>; 3],
}

impl<'a> PaperRows<'a> {
    /// `w` × `h`: the size of the page.
    pub fn new(model: &'a PaperModel, w: usize, h: usize) -> Self {
        Self::of(&model.rgb, model.gw, model.gh, w, h)
    }

    /// Of planes with `gw` × `gh` cells.
    pub fn of(planes: &'a [Vec<f32>; 3], gw: usize, gh: usize, w: usize, h: usize) -> Self {
        Self { planes, gw, gh, height: h, columns: between(gw, w), cells: vec![0.0; gw], rgb: std::array::from_fn(|_| vec![0.0; w]) }
    }

    pub fn load(&mut self, y: usize) {
        let gw = self.gw;
        let (a, b, f) = place_between(y, self.gh, self.gh as f64 / self.height as f64);
        for (plane, out) in self.planes.iter().zip(&mut self.rgb) {
            for ((cell, p), q) in self.cells.iter_mut().zip(&plane[a * gw..]).zip(&plane[b * gw..]) {
                *cell = (*p as f64 * (1.0 - f) + *q as f64 * f) as f32;
            }
            for (o, c) in out.iter_mut().zip(&self.columns) {
                let (p, q) = (self.cells[c.a] as f64, self.cells[c.b] as f64);
                *o = (p + (q - p) * c.f as f64) as f32;
            }
        }
    }
}

/// Below this share of paper an image is a photo, not a page: its light is part of the picture.
pub const PAGE_PAPER: f64 = 0.35;
/// Working resolution (longer side).
const SIDE: usize = 640;

/// The growth of the paper compares the colour of a cell with that LEG to 2 · LEG cells back; more than this is an edge.
const LEG: u8 = 12;
const EDGE_COLOUR: f64 = 0.1;
/// Most that the light (share of the paper's) and the colour change from one cell of paper to the next.
const MAX_STEP: f64 = 0.03;
const MAX_COLOUR_STEP: f64 = 0.035;
/// Where luma or colour changes this much from one side of the way to the other, it goes along an edge.
const ACROSS: f64 = 0.08;
/// Paper has the colour of the brightest paper, give or take this much …
const TINT: f64 = 0.25;
/// … or, between a window and a lamp, this much of the colour that the light has there; from which drift across the page on.
const NEAR_LIGHT: f64 = 0.14;
const DRIFT: f64 = 0.12;
/// Paper gets at least this much of the light that its brightest part gets: a page lit by a flashlight or a table lamp only.
const DARKEST: f64 = 0.12;
/// … and no more than this of its light is gained or lost from one cell to the next (counts where it is dark, `MAX_STEP` elsewhere).
const DIM_STEP: f64 = 0.1;
/// Whether it is a page at all is told by the paper that gets more light than that: the dark parts of a photograph are as smooth as paper.
const TELLING: f64 = 0.3;

pub const NOT: u8 = 0;
pub const PAPER: u8 = 1;
pub const CANDIDATE: u8 = 2;

/// The model while the paper grows: planes with a frame of one cell around w × h cells, so that nothing needs a test for borders.
pub struct Growth<'a> {
    pub w: usize,
    pub h: usize,
    /// The picture closed over its print, and the luma of that.
    pub c: Vec<u32>,
    pub l: Vec<f32>,
    /// `NOT`, `PAPER`, or `CANDIDATE`: looks like paper, but nothing has grown there.
    pub state: Vec<u8>,
    /// The rest without the frame. At most half of the surroundings is print; the picture and the closed one; what a cell covers of the photo.
    pub sparse: Vec<u8>,
    pub px: &'a [u32],
    pub closed: &'a [u32],
    pub cells: &'a Cells,
    /// Colour of the paper, and the luma from which on something may be paper.
    pub level: [f64; 3],
    pub least: f64,
}

impl Growth<'_> {
    pub fn stride(&self) -> usize {
        self.w + 2
    }
    /// The first cell of row y inside the frame.
    pub fn row(&self, y: usize) -> usize {
        (y + 1) * (self.w + 2) + 1
    }
    /// The index without the frame.
    pub fn bare(&self, j: usize) -> usize {
        (j / self.stride() - 1) * self.w + j % self.stride() - 1
    }
}

pub fn estimate_paper(img: &Image) -> PaperModel {
    let (small, cells) = downscale_with_cells(img, SIDE);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let r = round(w.max(h) as f64 / 100.0).max(2.0) as usize;
    let px = &small.px[..];
    let mut closed = without_colour(px, erode_pixels(&dilate_pixels(px, w, r), w, r), w, h, r);

    let stride = w + 2;
    let framed = stride * (h + 2);
    let mut l = vec![0f32; framed];
    let mut c = vec![0u32; framed];
    let mut near = vec![0u8; n]; // about as bright as the paper around: not ink
    let mut hist = [0usize; 256];
    for y in 0..h {
        let (i, j) = (y * w, (y + 1) * stride + 1);
        c[j..j + w].copy_from_slice(&closed[i..i + w]);
        for x in 0..w {
            let v = luma_of(closed[i + x]);
            l[j + x] = v as f32;
            hist[v as usize] += 1;
            near[i + x] = u8::from(luma_of(px[i + x]) >= 0.75 * v);
        }
    }
    let sparse = mostly_set(&near, w, h, r + 1); // at most half of the surroundings is ink

    // the colour of the paper: the middle one among the brightest cells
    let mut p90 = 0;
    let mut acc = hist[0];
    while (acc as f64) < 0.9 * n as f64 && p90 < 255 {
        p90 += 1;
        acc += hist[p90];
    }
    let mut tone = [[0u32; 256]; 3];
    let mut bright = 0;
    for i in (0..n).step_by((n / 20000).max(1)) {
        if l[(i / w + 1) * stride + 1 + i % w] < p90 as f32 {
            continue;
        }
        let p = closed[i];
        tone[0][red(p) as usize] += 1;
        tone[1][green(p) as usize] += 1;
        tone[2][blue(p) as usize] += 1;
        bright += 1;
    }
    let level = tone.map(|t| if bright > 0 { counted_median(&t, bright).max(1.0) } else { 255.0 });
    let light = luma(level[0], level[1], level[2]);
    // colour relative to the luma, (R − Y) / Y and (B − Y) / Y: independent of brightness
    let pr = level[0] / light.max(1.0);
    let pb = level[2] / light.max(1.0);

    let mut state = vec![NOT; framed];
    for y in 0..h {
        for x in 0..w {
            let j = (y + 1) * stride + 1 + x;
            let v = l[j] as f64;
            let tint = (blue(c[j]) as f64 - v * pb).abs() + (red(c[j]) as f64 - v * pr).abs();
            state[j] = if sparse[y * w + x] == 0 || v < DARKEST * light || tint > TINT * v {
                NOT
            } else if v >= 0.95 * light {
                PAPER
            } else {
                CANDIDATE
            };
        }
    }
    // (frame: luma repeated, so that the two-cell test of the growth passes where there is no second cell)
    for y in 1..=h {
        l[y * stride] = l[y * stride + 1];
        l[y * stride + w + 1] = l[y * stride + w];
    }
    l.copy_within(stride..2 * stride, 0);
    l.copy_within(h * stride..(h + 1) * stride, (h + 1) * stride);

    let mut g = Growth { w, h, c, l, state, sparse, px, closed: &closed, cells: &cells, level, least: DARKEST * light };
    grow(&mut g, light);
    let shadows = under_shadow(&mut g, img);

    let mut paper = vec![0u8; n];
    let mut telling = vec![0u8; n];
    let mut count = 0usize;
    for y in 0..h {
        let j = g.row(y);
        for x in 0..w {
            let own = g.state[j + x] & 1;
            paper[y * w + x] = own;
            count += own as usize;
            telling[y * w + x] = if g.l[j + x] as f64 >= TELLING * light { own } else { 0 };
        }
    }
    let paper_fraction = count as f64 / n as f64;
    let rim = rim_light(px, &closed, w, h);
    let tints = drop_tints(&closed, &mut paper, w, h, level, &shadows);
    if let Some(t) = &tints {
        count -= t.iter().map(|&v| v as usize).sum::<usize>();
    }
    let mut rgb = if count == 0 {
        level.map(|v| binomial7(&vec![round(v) as u8; n], w, h))
    } else {
        if count < n {
            fill_from_paper(&mut closed, &paper, w, h);
        }
        [0, 1, 2].map(|c| {
            let floor = round(level[c] * DARKEST) as u8;
            let plane: Vec<u8> = closed.iter().map(|p| ((p >> (8 * c)) as u8).max(floor)).collect();
            binomial7(&plane, w, h)
        })
    };
    let photo =
        (rim.is_some() || (paper_fraction >= PAGE_PAPER && no_paper(px, &closed, &telling, &rgb, w, h))).then_some(Photo { light: rim });
    settle(px, &near, &paper, tints.as_deref(), &mut rgb, w);
    if !shadows.is_empty() {
        edges_of(&shadows, &mut rgb, w, h);
    }
    let pattern = if photo.is_some() { 0.0 } else { usual_white(px, &paper, tints.as_deref(), paper_fraction, &mut rgb, w, h) };
    PaperModel { gw: w, gh: h, rgb, level, paper, tints, paper_fraction, small: Arc::new(small), cells: Arc::new(cells), photo, pattern }
}

/// Paper grows from blank places. It is limited from cell to cell and over two cells (a sharp printed edge that straddles two
/// cells shows up as two half steps; the soft edge of a shadow spreads over many). And no paper changes its colour within a few
/// cells, as at the outline of a face: the closing smears such an edge where something narrow and dark runs along it, hair for example.
fn grow(g: &mut Growth, light: f64) {
    let (w, h, stride) = (g.w, g.h, g.stride());
    let max_step = MAX_STEP * light;
    let framed = g.state.len();
    // where the growth came from: a cell up to LEG steps back, the one LEG before it, and the steps since
    let mut from = vec![0u32; framed];
    let mut before = vec![0u32; framed];
    let mut steps = vec![0u8; framed];
    let mut queue: Vec<u32> = Vec::with_capacity(w * h);
    let mut round = 0;
    loop {
        queue.clear();
        for y in 0..h {
            let first = g.row(y);
            for j in first..first + w {
                // only the rim of the paper can grow
                if g.state[j] == PAPER && [j - 1, j + 1, j - stride, j + stride].into_iter().any(|k| g.state[k] == CANDIDATE) {
                    if from[j] == 0 {
                        from[j] = j as u32;
                        before[j] = j as u32;
                    }
                    queue.push(j as u32);
                }
            }
        }
        let mut at = 0;
        while at < queue.len() {
            let i = queue[at] as usize;
            at += 1;
            for d in [-1, 1, -(stride as isize), stride as isize] {
                let j = i.wrapping_add_signed(d);
                if g.state[j] != CANDIDATE {
                    continue;
                }
                let (c, l) = (&g.c, &g.l);
                let v = l[j] as f64;
                let most = max_step.min(DIM_STEP * v);
                if (v - l[i] as f64).abs() > most || (v - l[i.wrapping_add_signed(-d)] as f64).abs() > 1.33 * most {
                    continue;
                }
                let step = |a: usize, b: usize| {
                    let s = 1.0 / (l[a] as f64).max(1.0);
                    let t = 1.0 / (l[b] as f64).max(1.0);
                    (blue(c[b]) as f64 * t - blue(c[a]) as f64 * s).abs() + (red(c[b]) as f64 * t - red(c[a]) as f64 * s).abs()
                };
                if step(i, j) > MAX_COLOUR_STEP || step(before[i] as usize, j) > EDGE_COLOUR {
                    continue;
                }
                g.state[j] = PAPER;
                // (the edge of a dark bar that is not quite level is a ramp for who walks along it)
                let e = if d == 1 || d == -1 { stride } else { 1 };
                if (l[j - e] as f64 - l[j + e] as f64).abs() > ACROSS * light
                    || (c[j - e] != 0 && c[j + e] != 0 && step(j - e, j + e) > ACROSS)
                {
                    continue;
                }
                if steps[i] < LEG {
                    (from[j], before[j], steps[j]) = (from[i], before[i], steps[i] + 1);
                } else {
                    (from[j], before[j], steps[j]) = (i as u32, from[i], 1);
                }
                queue.push(j as u32);
            }
        }
        // Between a window and a lamp the paper goes from blue to orange, farther than any tint is trusted to be paper. But then
        // its colour changes evenly across the page, and what has the colour to expect there may be paper.
        if round >= 3 || !light_across(g).is_some_and(|k| expect(&k, g)) {
            return;
        }
        round += 1;
    }
}

/// Coloured ink: one channel nearly as light as the paper, another one much darker. With so little of it (share of the page) nothing changes.
const INK: [f64; 2] = [0.9, 0.7];
const SPOT: f64 = 2e-4;
/// Side of the squares, in cells, for which the colour of the paper is told by what is as light as paper in them and around them.
const SQUARE: usize = 16;
/// Ink and its soft rims are what differs so much from that colour (red and blue compared to green, on the mean of 3 × 3 pixels).
const COLOURED: f64 = 0.06;
/// What is left without them has at least so much of the light: it is paper, and not the gap between two printed areas.
const SAME_PAPER: f64 = 0.93;

/// To a camera red ink can be redder than the white paper it is on, in warm light above all: it sends back more of the one channel
/// than the paper does. The closing takes the lightest of every channel, so between the strokes of a stamp the paper would count as
/// reddish and come out cyan. There it gets the colour that the picture has when it is closed without its coloured ink.
fn without_colour(px: &[u32], mut closed: Vec<u32>, w: usize, h: usize, r: usize) -> Vec<u32> {
    let mut ink = vec![0u8; w * h];
    let mut inked = 0usize;
    for ((o, &p), &c) in ink.iter_mut().zip(px).zip(&closed) {
        let share = |a: u32, b: u32| a as f64 / b.max(1) as f64;
        let (r, g, b) = (share(red(p), red(c)), share(green(p), green(c)), share(blue(p), blue(c)));
        if (r >= INK[0] || g >= INK[0] || b >= INK[0]) && (r <= INK[1] || g <= INK[1] || b <= INK[1]) {
            *o = 1;
            inked += 1;
        }
    }
    if (inked as f64) < SPOT * (w * h) as f64 {
        return closed;
    }
    let plain = erode_pixels(&dilate_pixels(&grey_ink(px, &closed, w, h), w, r), w, r);
    let near = dilate(&ink, w, 2 * r, 2 * r);
    for ((c, &p), &near) in closed.iter_mut().zip(&plain).zip(&near) {
        if near == 0 || (luma_packed(p) as f64) < SAME_PAPER * luma_packed(*c) as f64 {
            continue;
        }
        // (as light as it was in the channel that the ink has least of)
        let share = |a: u32, b: u32| a as f64 / b as f64;
        let ratios = [share(red(*c), red(p)), share(green(*c), green(p)), share(blue(*c), blue(p))];
        let light = if ratios.iter().any(|v| v.is_nan()) { f64::NAN } else { ratios[0].min(ratios[1]).min(ratios[2]) };
        let to = |v: u32| least_255(v as f64 * light + 0.5);
        *c = pack(*c, to(red(p)), to(green(p)), to(blue(p)));
    }
    closed
}

/// The whole part, at most 255 (0 for what is no number).
fn least_255(v: f64) -> u32 {
    if v > 255.0 { if v.is_finite() { 255 } else { 0 } } else { v as u32 }
}

fn luma_packed(p: u32) -> u32 {
    77 * red(p) + 150 * green(p) + 29 * blue(p)
}

/// The picture with black in place of everything that has not the colour of the paper around it.
fn grey_ink(px: &[u32], closed: &[u32], w: usize, h: usize) -> Vec<u32> {
    let (gw, gh) = (w.div_ceil(SQUARE), h.div_ceil(SQUARE));
    // red and blue of a hundred parts of green, counted by squares
    let mut bins = vec![[[0u32; 256]; 2]; gw * gh];
    for y in 0..h {
        for x in 0..w {
            let p = px[y * w + x];
            if (luma_packed(p) as f64) < 0.9 * luma_packed(closed[y * w + x]) as f64 {
                continue;
            }
            let own = &mut bins[(y / SQUARE) * gw + x / SQUARE];
            let over = 100.0 / green(p).max(1) as f64;
            own[0][((red(p) as f64 * over) as usize).min(255)] += 1;
            own[1][((blue(p) as f64 * over) as usize).min(255)] += 1;
        }
    }
    let usual: Vec<[f32; 2]> = (0..gw * gh)
        .map(|k| {
            let (x, y) = (k % gw, k / gw);
            let mut sum = [[0u32; 256]; 2];
            for v in y.saturating_sub(1)..=(y + 1).min(gh - 1) {
                for u in x.saturating_sub(1)..=(x + 1).min(gw - 1) {
                    for (sum, own) in sum.iter_mut().zip(&bins[v * gw + u]) {
                        sum.iter_mut().zip(own).for_each(|(s, b)| *s += b);
                    }
                }
            }
            sum.map(|s| ((counted_median(&s, s.iter().sum::<u32>() as i64) + 0.5) / 100.0) as f32)
        })
        .collect();
    let mut out = px.to_vec();
    let mut sums = vec![[0u32; 3]; w + 2]; // of three rows, by column, with a column at each side
    for y in 0..h {
        let rows = [y.saturating_sub(1), y, (y + 1).min(h - 1)].map(|v| &px[v * w..(v + 1) * w]);
        for (x, s) in sums[1..=w].iter_mut().enumerate() {
            let p = rows.map(|r| r[x]);
            *s = [0, 8, 16].map(|k| p.iter().map(|p| (p >> k) & 255).sum());
        }
        sums[0] = sums[1];
        sums[w + 1] = sums[w];
        for x in 0..w {
            let [red_of, blue_of] = usual[(y / SQUARE) * gw + x / SQUARE];
            let [r, g, b] = [0, 1, 2].map(|c| (sums[x][c] + sums[x + 1][c] + sums[x + 2][c]) as f64);
            if (r - red_of as f64 * g).abs() + (b - blue_of as f64 * g).abs() > COLOURED * g {
                out[y * w + x] = 0;
            }
        }
    }
    out
}

/// So many cells to both sides of the edge of a shadow, …
const EDGE: usize = 3;

/// … the smoothed model is lighter than the paper on the dark side, and a thin grey line would stay there. It gets the least light
/// of the cells around.
fn edges_of(shadows: &[Vec<usize>], rgb: &mut [Vec<f32>; 3], w: usize, h: usize) {
    let mut under = vec![0u8; w * h];
    for &i in shadows.iter().flatten() {
        under[i] = 1;
    }
    let (some, all) = (dilate(&under, w, EDGE, EDGE), erode(&under, w, EDGE, EDGE));
    for plane in rgb {
        let soft = plane.clone();
        for y in 1..h.saturating_sub(1) {
            for x in 1..w.saturating_sub(1) {
                let i = y * w + x;
                if some[i] == all[i] {
                    continue;
                }
                for k in [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1] {
                    if soft[k] < plane[i] {
                        plane[i] = soft[k];
                    }
                }
            }
        }
    }
}

/// The light in so many classes; cells of one it takes to tell; the ratios of paper to model (0.7 … 1.3) in so many; what is no more than usual.
const LIGHTS: usize = 16;
const TELLS: u32 = 200;
const RATIOS: usize = 200;
const USUAL: f64 = 0.985;
/// Light that changes by so much of itself over four cells, across and down together, is the edge of a shadow.
const STEEP: f64 = 0.2;

/// Where there is little light the grain of a photo is stronger, compared to it, than elsewhere, and the closing follows its
/// lightest grains: the model lies above the paper, the farther the darker it is, and a dark corner would keep a grey veil.
/// Takes off what it lies above it more than in the lightest places. (Not all of it: the pattern of a photographed screen lifts
/// the model everywhere, and looks reckon with that.)
fn settle(px: &[u32], near: &[u8], paper: &[u8], tints: Option<&[u8]>, rgb: &mut [Vec<f32>; 3], w: usize) {
    let n = px.len();
    let step = 256.0 / LIGHTS as f64;
    let mut hist = vec![[[0u32; RATIOS]; 3]; LIGHTS];
    let mut cells = [0u32; LIGHTS];
    {
        let [r, g, b] = &*rgb;
        for i in 0..n {
            if paper[i] == 0 || near[i] == 0 || tints.is_some_and(|t| t[i] != 0) {
                continue;
            }
            // (there the model is too smooth to tell anything)
            if i >= 2 * w && i + 2 * w < n && i >= 2 && i + 2 < n {
                let slope = (g[i + 2] as f64 - g[i - 2] as f64).abs() + (g[i + 2 * w] as f64 - g[i - 2 * w] as f64).abs();
                if slope > STEEP * g[i] as f64 {
                    continue;
                }
            }
            let own = [r[i] as f64, g[i] as f64, b[i] as f64];
            let v = (int(luma(own[0], own[1], own[2]) / step) as usize).min(LIGHTS - 1);
            cells[v] += 1;
            for (c, hist) in hist[v].iter_mut().enumerate() {
                let ratio = ((px[i] >> (8 * c)) & 255) as f64 / own[c];
                let q = int((ratio - 0.7) * (RATIOS as f64 / 0.6));
                if q >= 0 && (q as usize) < RATIOS {
                    hist[q as usize] += 1;
                }
            }
        }
    }
    // Where most of the paper lies, by light and channel; and, from the lightest class down, what it lies lower than in the best one.
    let mut factor = [[1f64; 3]; LIGHTS];
    let mut any = false;
    for c in 0..3 {
        let mut best = 0f64;
        for v in (0..LIGHTS).rev().filter(|&v| cells[v] >= TELLS) {
            let usual = peak_of(&hist[v][c]);
            best = best.max(usual);
            if usual < USUAL * best {
                factor[v][c] = usual / best;
                any = true;
            }
        }
    }
    if !any {
        return;
    }
    // (a class with too few cells to tell is like the nearest one that has enough)
    let known: Vec<usize> = (0..LIGHTS).filter(|&v| cells[v] >= TELLS).collect();
    for v in 0..LIGHTS {
        if cells[v] < TELLS {
            let like = known.iter().copied().reduce(|a, k| if k.abs_diff(v) < a.abs_diff(v) { k } else { a }).unwrap();
            factor[v] = factor[like];
        }
    }
    let [r, g, b] = rgb;
    for ((r, g), b) in r.iter_mut().zip(g).zip(b) {
        let t = (luma(*r as f64, *g as f64, *b as f64) / step - 0.5).max(0.0).min(LIGHTS as f64 - 1.0);
        let v = (t as usize).min(LIGHTS - 2);
        let f = t - v as f64;
        for (c, p) in [r, g, b].into_iter().enumerate() {
            *p = (*p as f64 * (factor[v][c] + (factor[v + 1][c] - factor[v][c]) * f)) as f32;
        }
    }
}

/// The ratio most cells have: the mean around the peak of the histogram.
fn peak_of(hist: &[u32; RATIOS]) -> f64 {
    let (mut most, mut peak, mut sum) = (-1i64, 0isize, 0i64);
    for q in 0..RATIOS {
        sum += hist[q] as i64 - if q >= 9 { hist[q - 9] as i64 } else { 0 };
        if sum > most {
            (most, peak) = (sum, q as isize - 4);
        }
    }
    let (mut mean, mut all) = (0u64, 0u64);
    for q in (peak - 14).max(0)..=(peak + 14).min(RATIOS as isize - 1) {
        mean += hist[q as usize] as u64 * q as u64;
        all += hist[q as usize] as u64;
    }
    0.7 + (0.6 / RATIOS as f64) * (mean as f64 / all.max(1) as f64 + 0.5)
}

/// How the colour of the paper found so far changes across the page when two lights of different colour fall on it: red ÷ luma and
/// blue ÷ luma as planes over the cells, [r0, rx, ry, b0, bx, by]. None when the light has one colour, or when it changes in
/// another way than from bluish to orange.
fn light_across(g: &Growth) -> Option<[f64; 6]> {
    let (w, h) = (g.w, g.h);
    let (cx, cy) = (w as f64 / 2.0, h as f64 / 2.0);
    let each = |visit: &mut dyn FnMut(f64, f64, f64, f64)| {
        for y in (2..h).step_by(4) {
            for x in (2..w).step_by(4) {
                let j = g.row(y) + x;
                if g.state[j] == PAPER {
                    visit(x as f64 - cx, y as f64 - cy, red(g.c[j]) as f64 / g.l[j] as f64, blue(g.c[j]) as f64 / g.l[j] as f64);
                }
            }
        }
    };
    // sums of 1, x, y, xx, xy, yy, and of red and blue with 1, x, y (x and y from the middle of the page)
    let mut m = [0f64; 6];
    let mut v = [0f64; 6];
    each(&mut |x, y, r, b| {
        for (s, add) in m.iter_mut().zip([1.0, x, y, x * x, x * y, y * y]) {
            *s += add;
        }
        for (s, add) in v.iter_mut().zip([r, r * x, r * y, b, b * x, b * y]) {
            *s += add;
        }
    });
    let [one, x1, y1, xx, xy, yy] = m;
    if one < 100.0 {
        return None;
    }
    let det = one * (xx * yy - xy * xy) - x1 * (x1 * yy - xy * y1) + y1 * (x1 * xy - xx * y1);
    if det.abs() < 1e-6 * one * one * one {
        return None;
    }
    let solve = |a: f64, b: f64, c: f64| {
        [
            (a * (xx * yy - xy * xy) - x1 * (b * yy - xy * c) + y1 * (b * xy - xx * c)) / det,
            (one * (b * yy - c * xy) - a * (x1 * yy - xy * y1) + y1 * (x1 * c - b * y1)) / det,
            (one * (xx * c - xy * b) - x1 * (x1 * c - b * y1) + a * (x1 * xy - xx * y1)) / det,
        ]
    };
    let [r0, rx, ry] = solve(v[0], v[1], v[2]);
    let [b0, bx, by] = solve(v[3], v[4], v[5]);
    // from one corner of the page to the other
    let across = |gx: f64, gy: f64| gx.abs() * w as f64 + gy.abs() * h as f64;
    if across(rx, ry) + across(bx, by) < DRIFT || rx * bx + ry * by >= 0.0 {
        return None;
    }
    let mut squares = 0.0;
    each(&mut |x, y, r, b| {
        let (r, b) = (r - r0 - rx * x - ry * y, b - b0 - bx * x - by * y);
        squares += r * r + b * b;
    });
    if (squares / one).sqrt() > 0.25 * (across(rx, ry) + across(bx, by)) {
        return None;
    }
    Some([r0 - rx * cx - ry * cy, rx, ry, b0 - bx * cx - by * cy, bx, by])
}

/// Makes candidates of the cells that have the colour of the paper in that light; false when there are hardly any.
fn expect(k: &[f64; 6], g: &mut Growth) -> bool {
    let mut found = 0;
    for y in 0..g.h {
        for x in 0..g.w {
            let j = g.row(y) + x;
            let l = g.l[j] as f64;
            if g.state[j] != NOT || g.sparse[y * g.w + x] == 0 || l < g.least {
                continue;
            }
            let r = k[0] + k[1] * x as f64 + k[2] * y as f64;
            let b = k[3] + k[4] * x as f64 + k[5] * y as f64;
            if (red(g.c[j]) as f64 - l * r).abs() + (blue(g.c[j]) as f64 - l * b).abs() > NEAR_LIGHT * l {
                continue;
            }
            g.state[j] = CANDIDATE;
            found += 1;
        }
    }
    found as f64 > 0.002 * (g.w * g.h) as f64
}

/// Median of counted values (the mean of the two middle ones for an even number).
fn counted_median(bins: &[u32; 256], total: i64) -> f64 {
    let mut low = None;
    let mut acc = 0i64;
    for (v, &n) in bins.iter().enumerate() {
        acc += n as i64;
        if low.is_none() && acc > (total - 1) >> 1 {
            low = Some(v);
        }
        if acc > total >> 1 {
            return (low.map_or(-1.0, |l| l as f64) + v as f64) / 2.0;
        }
    }
    255.0
}

/// 1 where more than half of the (2r + 1)² around a cell of a mask is set (edges repeated).
fn mostly_set(m: &[u8], w: usize, h: usize, r: usize) -> Vec<u8> {
    let mut rows = vec![0u8; w * h]; // sums over ± r along the rows
    for (from, to) in m.chunks_exact(w).zip(rows.chunks_exact_mut(w)) {
        let mut acc = (r + 1) as i32 * from[0] as i32;
        for j in 1..=r {
            acc += from[j.min(w - 1)] as i32;
        }
        for x in 0..w {
            to[x] = acc as u8;
            acc += from[(x + r + 1).min(w - 1)] as i32 - from[x.saturating_sub(r)] as i32;
        }
    }
    let mut acc = vec![0i32; w];
    for j in -(r as isize)..=r as isize {
        let y = j.clamp(0, h as isize - 1) as usize;
        acc.iter_mut().zip(&rows[y * w..]).for_each(|(a, v)| *a += *v as i32);
    }
    let half = (((2 * r + 1) * (2 * r + 1)) >> 1) as i32;
    let mut out = vec![0u8; w * h];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        let add = &rows[(y + r + 1).min(h - 1) * w..][..w];
        let sub = &rows[y.saturating_sub(r) * w..][..w];
        for x in 0..w {
            to[x] = u8::from(acc[x] > half);
            acc[x] += add[x] as i32 - sub[x] as i32;
        }
    }
    out
}

/// Binomial blur over seven cells (σ ≈ 1.22), edges repeated. Two fractional bits survive the first pass, eight the second.
fn binomial7(src: &[u8], w: usize, h: usize) -> Vec<f32> {
    let mut tmp = vec![0u16; w * h];
    let mut row = vec![0u8; w + 6];
    for (from, to) in src.chunks_exact(w).zip(tmp.chunks_exact_mut(w)) {
        row[..3].fill(from[0]);
        row[3..w + 3].copy_from_slice(from);
        row[w + 3..].fill(from[w - 1]);
        let p: [&[u8]; 7] = std::array::from_fn(|k| &row[k..k + w]);
        for (x, t) in to.iter_mut().enumerate() {
            let at = |k: usize| p[k][x] as u16;
            *t = (at(0) + at(6) + 6 * (at(1) + at(5)) + 15 * (at(2) + at(4)) + 20 * at(3) + 8) >> 4;
        }
    }
    let mut out = vec![0f32; w * h];
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        let p: [&[u16]; 7] = std::array::from_fn(|k| {
            let v = (y + k).saturating_sub(3).min(h - 1);
            &tmp[v * w..(v + 1) * w]
        });
        for (x, o) in to.iter_mut().enumerate() {
            let at = |k: usize| p[k][x] as u32;
            *o = (at(0) + at(6) + 6 * (at(1) + at(5)) + 15 * (at(2) + at(4)) + 20 * at(3)) as f32 * 0.003_906_25;
        }
    }
    out
}
