//! Printed tints in the looks: the shaded head of a table, every other row, a coloured box. To a tone curve that turns paper white a
//! tint is either faint ink, and goes, here more and there less, or a picture, and the text on it stays as pale as in the photo. Here
//! a tint is what it is, coloured paper: the page is divided by it, what stands on it comes out as it does on white, and then it is
//! printed again, in one even colour from edge to edge.
use std::sync::Arc;

use crate::bars::first_columns;
use crate::fills::{Fills, Kind};
use crate::image::Image;
use crate::look::Rgb;
use crate::morph::erode_pixels;
use crate::num::{blue, green, luma_of, red, round};
use crate::paper::PaperModel;
use crate::plane::cell_at;
use crate::resample::downscale_with_cells;
use crate::sparse::SparsePage;

/// Lighter than the tint by this much is no grain: white lines and boxes on it stay white.
const LIGHTER: f64 = 14.0;
/// Blur of an edge in pixels of the planes: the paper beside a tint has a little of its colour.
const EDGE: usize = 2;
/// A tint reflects less than this of a colour (of 255): what a photo still has of it is noise, and the ink goes by the other two.
const WEAK: f64 = 64.0;
/// Solid areas darker than this may be black print as well.
const BLACK: f64 = 80.0;

/// A page with something on it that is printed as an area.
pub struct TintedPage {
    pub fills: Fills,
    /// The page as if its tints were white paper; coloured bars and pictures are no paper at all.
    pub page: SparsePage,
    /// Cells of its model in such bars and pictures: no letters of a headline, however light their gaps are.
    pub solid: Vec<u8>,
}

impl TintedPage {
    /// `fills`: what was found on the page; None when nothing on it is printed as an area.
    pub fn of(p: &SparsePage, fills: Option<&Fills>) -> Option<Self> {
        if fills.is_none() && p.model.tints.is_none() {
            return None;
        }
        let fills = fills.cloned().unwrap_or_default();
        let model = &p.model;
        let mut paper = model.paper.clone();
        // (what the model of the paper took for a tint may have been the pattern of a banknote around a word)
        if let Some(tints) = &model.tints {
            paper.iter_mut().zip(tints).for_each(|(p, t)| *p |= t);
        }
        // (a cell with a bit of both is no paper)
        mark_cells(&mut paper, model, &fills, |kind, _| kind == Kind::Tint, 1);
        mark_cells(&mut paper, model, &fills, |kind, _| kind.is_solid(), 0);
        let mut solid = vec![0u8; paper.len()];
        mark_cells(&mut solid, model, &fills, |kind, ground| kind.is_solid() && luma_of(ground) >= BLACK, 1);
        let (img, small, cells) = if fills.tints.is_empty() {
            (p.img.clone(), model.small.clone(), model.cells.clone())
        } else {
            let img = without_tints(&p.img, &fills);
            let (small, cells) = downscale_with_cells(&img, model.gw.max(model.gh));
            (Arc::new(img), Arc::new(small), Arc::new(cells))
        };
        let page = SparsePage::new(img, Arc::new(PaperModel { paper, small, cells, ..PaperModel::clone(model) }));
        Some(Self { fills, page, solid })
    }

    /// Prints the tints of a page `p` on what a look has made of `page` (in place); `tone` = the look of a colour.
    pub fn print(&self, p: &SparsePage, out: &mut Image, tone: impl Fn(Rgb) -> Rgb) {
        let Fills { w, h, kind, tint, tints, .. } = &self.fills;
        let (w, h) = (*w, *h);
        if tints.is_empty() {
            return;
        }
        let (width, height) = (out.width, out.height);
        let gain = &p.gain;
        // Per tint: its colour in the look, and how light it is on the page.
        let look: Vec<Rgb> = tints.iter().map(|&c| tone([red(c) as f64, green(c) as f64, blue(c) as f64])).collect();
        let lumas: Vec<f64> = tints.iter().map(|&c| luma_of(c)).collect();
        // Where the tints of a row of the plane begin and end.
        let ends: Vec<Option<(usize, usize)>> = kind
            .chunks_exact(w)
            .map(|row| {
                let first = row.iter().position(|k| *k == Kind::Tint)?;
                Some((first, row.iter().rposition(|k| *k == Kind::Tint)? + 1))
            })
            .collect();
        // Which two columns of the plane a pixel lies between, the share of the second, and its cell of the model.
        let cols: Vec<(usize, f32, usize)> = (0..width)
            .map(|x| {
                let u = (((x as f64 + 0.5) * w as f64) / width as f64 - 0.5).max(0.0);
                let i = (u as usize).min(w - 1);
                (i, (u - i as f64).min(1.0) as f32, cell_at(x, gain.gw, width))
            })
            .collect();
        // The colours of two rows of the plane, one row in between them, and how light it is there.
        let mut lines = vec![[0f32; 4]; w + 1];
        for y in 0..height {
            let v = (((y as f64 + 0.5) * h as f64) / height as f64 - 0.5).max(0.0);
            let j = (v as usize).min(h - 1);
            let k = (j + 1).min(h - 1);
            let f = (v - j as f64).min(1.0);
            let (a, b) = match (ends[j], ends[k]) {
                (Some(p), Some(q)) => (p.0.min(q.0), p.1.max(q.1)),
                (Some(p), None) | (None, Some(p)) => p,
                (None, None) => continue,
            };
            let (lo, hi) = (a.saturating_sub(1), (b + 1).min(w));
            let tint_at = |i: usize| (kind[i] == Kind::Tint).then(|| tint[i] as usize);
            for u in lo..hi {
                let (s, t) = (tint_at(j * w + u), tint_at(k * w + u));
                for c in 0..3 {
                    let above = s.map_or(1.0 - f, |s| ((1.0 - f) * look[s][c]) / 255.0);
                    let below = t.map_or(f, |t| (f * look[t][c]) / 255.0);
                    lines[u][c] = (above + below) as f32;
                }
                let light = |t: Option<usize>| t.map_or(255.0, |t| lumas[t]);
                lines[u][3] = light(s).min(light(t)) as f32;
            }
            lines[hi] = if hi == w { lines[w - 1] } else { [1.0, 1.0, 1.0, 255.0] };
            let row = cell_at(y, gain.gh, height) * gain.gw;
            let first = lo * width / w;
            let end = (hi * width).div_ceil(w).min(width);
            for x in first..end {
                let (u, t, cell) = cols[x];
                if u < lo || u >= hi {
                    continue;
                }
                let (p0, p1) = (lines[u], lines[u + 1]);
                let mut rgb = [0, 1, 2].map(|c| p0[c] as f64 + (p1[c] as f64 - p0[c] as f64) * t as f64);
                if rgb[0] + rgb[1] + rgb[2] >= 2.9999 {
                    continue;
                }
                let q = &mut out.px[y * width + x];
                if red(*q) + green(*q) + blue(*q) > 740 {
                    let s = p.img.px[y * width + x];
                    let i = row + cell;
                    let own = if p0[3] < 255.0 { p0[3] } else { p1[3] } as f64;
                    let [r, g, b] = &gain.rgb;
                    let there = (0.299 * red(s) as f64 * r[i] as f64
                        + 0.587 * green(s) as f64 * g[i] as f64
                        + 0.114 * blue(s) as f64 * b[i] as f64)
                        / 4096.0;
                    let over = there - own - LIGHTER;
                    if over > 0.0 {
                        let share = (over / (240.0 - own - LIGHTER).max(4.0)).min(1.0);
                        rgb = rgb.map(|v| v + (1.0 - v) * share);
                    }
                }
                let of = |v: u32, k: f64| (v as f64 * k + 0.5) as u32;
                *q = (*q & 0xff00_0000) | (of(blue(*q), rgb[2]) << 16) | (of(green(*q), rgb[1]) << 8) | of(red(*q), rgb[0]);
            }
        }
    }
}

/// Sets the cells of a model that have a pixel of the wanted kind to `value`.
pub fn mark_cells(cells: &mut [u8], model: &PaperModel, fills: &Fills, wanted: impl Fn(Kind, u32) -> bool, value: u8) {
    if fills.w == 0 {
        return;
    }
    let xs: Vec<usize> = (0..fills.w).map(|x| cell_at(x, model.gw, fills.w)).collect();
    for (y, (kinds, grounds)) in fills.kind.chunks_exact(fills.w).zip(fills.ground.chunks_exact(fills.w)).enumerate() {
        let row = cell_at(y, model.gh, fills.h) * model.gw;
        for ((&kind, &ground), x) in kinds.iter().zip(grounds).zip(&xs) {
            if wanted(kind, ground) {
                cells[row + x] = value;
            }
        }
    }
}

/// The photo divided by its tints.
fn without_tints(img: &Image, fills: &Fills) -> Image {
    let (w, h) = (fills.w, fills.h);
    // Up to the end of the blur of their edges: what is divided too much is white, what is not would be a line.
    let mut colour: Vec<u32> =
        fills.kind.iter().zip(&fills.tint).map(|(k, &t)| if *k == Kind::Tint { fills.tints[t as usize] } else { u32::MAX }).collect();
    let wide = erode_pixels(&colour, w, EDGE);
    for ((c, &v), k) in colour.iter_mut().zip(&wide).zip(&fills.kind) {
        if *k == Kind::None {
            *c = v;
        }
    }
    let (width, height) = (img.width, img.height);
    let mut px = img.px.clone();
    let at = first_columns(w, width);
    let mut division = Division::of(u32::MAX);
    for (y, to) in px.chunks_exact_mut(width).enumerate() {
        let row = &colour[cell_at(y, h, height) * w..][..w];
        let mut x = 0;
        while x < w {
            let c = row[x];
            let a = x;
            while x < w && row[x] == c {
                x += 1;
            }
            if c == u32::MAX {
                continue;
            }
            if c != division.colour {
                division = Division::of(c);
            }
            to[at[a]..at[x]].iter_mut().for_each(|q| *q = division.apply(*q));
        }
    }
    Image::new(width, height, px)
}

/// What dividing by a colour makes of every value of a channel.
struct Division {
    colour: u32,
    table: [[u8; 256]; 3],
    /// How much a channel has to say (of 256), and all together.
    say: [i32; 3],
    all: i32,
}

impl Division {
    fn of(colour: u32) -> Self {
        let own = [red(colour), green(colour), blue(colour)].map(|v| v as f64);
        let table = own.map(|own| {
            let over = 255.0 / own.max(1.0);
            std::array::from_fn(|v| (v as f64 * over + 0.5).min(255.0) as u8)
        });
        let say = own.map(|own| (own * (256.0 / WEAK)).min(256.0) as i32);
        Self { colour, table, say, all: say.iter().sum() }
    }

    #[inline(always)]
    fn apply(&self, q: u32) -> u32 {
        let v = [red(q), green(q), blue(q)];
        let mut rgb: [i32; 3] = std::array::from_fn(|c| self.table[c][v[c] as usize] as i32);
        if self.all < 768 {
            let m = round((0..3).map(|c| rgb[c] * self.say[c]).sum::<i32>() as f64 / self.all as f64) as i32;
            rgb = std::array::from_fn(|c| m + (((rgb[c] - m) * self.say[c]) >> 8));
        }
        (q & 0xff00_0000) | ((rgb[2] as u32) << 16) | ((rgb[1] as u32) << 8) | rgb[0] as u32
    }
}
