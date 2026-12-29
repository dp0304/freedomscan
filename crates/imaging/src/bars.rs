//! Coloured bars and boxes in black and white. A threshold knows ink and paper; a bar in between with white letters on it is neither,
//! and its letters drown in it or run together. Here such a bar is solid ink and its letters are what is lighter than its own ground,
//! however light that is itself; and a tint that carries black letters is paper, with a line around it where the shade alone told the
//! box from the page (the bars of a chart, the slices of a pie).
use crate::curves::Curve;
use crate::fills::{Fills, Kind};
use crate::morph::{dilate, erode};
use crate::num::{luma_of, round};
use crate::plane::cell_at;

/// Blur of the edge of a bar in pixels of the planes, with the pale line that some have around them: it would be ink by itself.
const EDGE: usize = 3;
/// Luma that the ground of a bar gets, and least luma of a letter on it: noise stays below.
const BAR_INK: f64 = 20.0;
const LETTER: i32 = 60;

const BLACK: u32 = 0xff00_0000;

/// The bars of a page, on the planes of its `Fills`.
pub struct Bars {
    pub w: usize,
    pub h: usize,
    /// Luma of the ground of a bar, a little beyond its edge, too; 0 where there is none.
    pub level: Vec<u8>,
}

impl Bars {
    /// Those whose colour is `wanted`; None when there are none.
    pub fn of(fills: &Fills, wanted: impl Fn(u32) -> bool) -> Option<Self> {
        let take: Vec<bool> = fills.bars.iter().map(|&c| wanted(c)).collect();
        if !take.contains(&true) {
            return None;
        }
        let (w, h) = (fills.w, fills.h);
        let mut level: Vec<u8> = (0..w * h)
            .map(|i| if fills.kind[i].is_bar() && take[fills.tint[i] as usize] { luma_of(fills.ground[i]).max(1.0) as u8 } else { 0 })
            .collect();
        let wide = dilate(&level, w, EDGE, EDGE);
        for ((l, &v), kind) in level.iter_mut().zip(&wide).zip(&fills.kind) {
            if *kind == Kind::None {
                *l = v;
            }
        }
        Some(Self { w, h, level })
    }
}

/// Makes the ground of bars black and their letters white, row by row.
pub struct BarRows<'a> {
    bars: &'a Bars,
    height: usize,
    paper: f64,
    /// Column of the planes for each column of the page.
    xs: Vec<u32>,
    /// Whether there are bars in a row of the planes.
    used: Vec<bool>,
    tables: Vec<Option<Box<Curve>>>,
}

impl<'a> BarRows<'a> {
    /// For a page of w × h.
    pub fn new(bars: &'a Bars, w: usize, h: usize, paper: f64) -> Self {
        Self {
            bars,
            height: h,
            paper,
            xs: (0..w).map(|x| cell_at(x, bars.w, w) as u32).collect(),
            used: bars.level.chunks_exact(bars.w).map(|row| row.iter().any(|&v| v > 0)).collect(),
            tables: vec![None; 256],
        }
    }

    /// The bars in row y of the page; None when there are none.
    fn at(&self, y: usize) -> Option<&'a [u8]> {
        let row = cell_at(y, self.bars.h, self.height);
        self.used[row].then(|| &self.bars.level[row * self.bars.w..(row + 1) * self.bars.w])
    }

    /// Per column of row y whether it belongs to a bar; false when there is none in this row.
    pub fn row(&self, y: usize, out: &mut [u8]) -> bool {
        let Some(level) = self.at(y) else { return false };
        out.iter_mut().zip(&self.xs).for_each(|(o, &x)| *o = level[x as usize]);
        true
    }

    /// The luma of columns from `a` on of row y, in place.
    pub fn stretch(&mut self, y: usize, a: usize, luma: &mut [u8]) {
        let Some(level) = self.at(y) else { return };
        for (l, &x) in luma.iter_mut().zip(&self.xs[a..]) {
            let ground = level[x as usize];
            if ground == 0 {
                continue;
            }
            let (g, paper) = (ground as f64, self.paper);
            let table = self.tables[ground as usize].get_or_insert_with(|| {
                Box::new(std::array::from_fn(|v| {
                    let v = v as f64;
                    let light = BAR_INK + ((v - g) * (paper - BAR_INK)) / (paper - g).max(1.0);
                    (if v <= g { (v * BAR_INK) / g } else { light.min(paper) }) as u8
                }))
            });
            *l = table[*l as usize];
        }
    }
}

/// Which areas of a page are meant.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Which {
    Tints,
    Bars,
}

/// The tints or the bars of a page by their colour (1 …; 0 = elsewhere, and where it is not `wanted`), for `outline`; None when there
/// are none.
pub fn areas_of(fills: &Fills, which: Which, wanted: impl Fn(u32) -> bool) -> Option<Vec<u8>> {
    let colours = if which == Which::Tints { &fills.tints } else { &fills.bars };
    let take: Vec<bool> = colours.iter().map(|&c| wanted(c)).collect();
    if !take.contains(&true) {
        return None;
    }
    let one = |(&kind, &tint): (&Kind, &u8)| {
        let own = if which == Which::Tints { kind == Kind::Tint } else { kind.is_bar() };
        if own && take[tint as usize] { tint + 1 } else { 0 }
    };
    Some(fills.kind.iter().zip(&fills.tint).map(one).collect())
}

/// Whether a pixel of a bar (stretched) is ink: up to halfway to the lightest one around it, the core of a letter.
#[inline(always)]
pub fn is_bar_ink(y: u8, lightest: u8) -> bool {
    (y as i32) < LETTER.max((BAR_INK as i32 + lightest as i32) >> 1)
}

/// The areas of `areas_of` pixel by pixel: near an edge `inside` (pixel, column, row, area) tells whether a pixel is as dark as the
/// area, so that it runs where the photo has it.
pub fn pixels_of(areas: &[u8], fills: &Fills, width: usize, height: usize, inside: impl Fn(usize, usize, usize, u8) -> bool) -> Vec<u8> {
    let (w, h) = (fills.w, fills.h);
    let (most, least) = (dilate(areas, w, 2, 2), erode(areas, w, 2, 2));
    let at = first_columns(w, width);
    let mut out = vec![0u8; width * height];
    for (y, to) in out.chunks_exact_mut(width).enumerate() {
        let row = cell_at(y, h, height) * w;
        for x in 0..w {
            let j = row + x;
            if most[j] == 0 {
                continue;
            }
            if least[j] != 0 {
                to[at[x]..at[x + 1]].fill(areas[j]);
                continue;
            }
            let k = if areas[j] != 0 { areas[j] } else { most[j] };
            for (x, o) in to[at[x]..at[x + 1]].iter_mut().enumerate().map(|(d, o)| (at[x] + d, o)) {
                if inside(y * width + x, x, y, k) {
                    *o = k;
                }
            }
        }
    }
    out
}

/// The first column of a page that each of `cells` columns covers, and the one after its last.
pub fn first_columns(cells: usize, width: usize) -> Vec<usize> {
    (0..=cells).map(|x| ((x * width) as f64 / cells as f64 - 0.5).ceil() as usize).collect()
}

/// Draws a line along the inner edges of areas (`pixels_of`); `between`: only where two of them meet.
pub fn outline(out: &mut [u32], w: usize, h: usize, area: &[u8], colour: u32, between: bool) {
    let thick = round(w.max(h) as f64 / 1200.0).max(2.0) as usize;
    let near = if between { dilate(area, w, thick, thick) } else { erode(area, w, thick, thick) };
    for ((o, &a), &n) in out.iter_mut().zip(area).zip(&near) {
        if a != 0 && if between { n > a } else { n < a } {
            *o = colour;
        }
    }
}

/// A page in black and white: its pixels, which of them are ink, and its luma with the bars stretched.
pub struct Print<'a> {
    pub px: &'a mut [u32],
    pub mask: &'a [u8],
    pub luma: &'a [u8],
    pub width: usize,
}

/// Bars to save ink: pale ground, black letters. `area` = the pixels of the bars, `pale` = the grey that a luma becomes.
pub fn pale_bars(page: Print, area: &[u8], bars: &Bars, fills: &Fills, pale: &Curve) {
    let Print { px, mask, luma, width } = page;
    let height = px.len() / width;
    let grounds: Vec<f64> = fills.bars.iter().map(|&c| luma_of(c)).collect();
    let xs: Vec<usize> = (0..width).map(|x| cell_at(x, fills.w, width)).collect();
    for y in 0..height {
        let level = &bars.level[cell_at(y, fills.h, height) * fills.w..][..fills.w];
        for (x, &cell) in xs.iter().enumerate() {
            let i = y * width + x;
            let k = area[i] as usize;
            if k == 0 && level[cell] == 0 {
                continue;
            }
            // (dark letters are darker than the ground)
            let dark = (luma[i] as f64) < BAR_INK * 0.6;
            let ground = if k > 0 { grounds[k - 1] } else { 255.0 };
            px[i] = if (k > 0 && mask[i] == 0) || (dark && (k == 0 || ground >= 75.0)) {
                BLACK
            } else if k > 0 {
                BLACK | (pale[round(ground) as usize] as u32 * 0x01_0101)
            } else {
                u32::MAX
            };
        }
    }
}
