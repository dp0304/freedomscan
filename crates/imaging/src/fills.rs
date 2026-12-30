//! What is printed as an area and not as a stroke: the shaded head of a table, the bar behind a title, a coloured box, the bars of a
//! chart, a picture. To whoever looks for strokes an area is ground like the paper: ink is what is darker than the colour right
//! around it, and where a stroke is taken off, the colour of the area comes back.
//!
//! Areas are found by what strokes cannot be: even in colour and broader than any pen. From these cores they grow through the gaps
//! between the letters that stand on them, up to their edges. A highlighter leaves an area, too, but somebody drew it: it does not
//! count here.
use std::cell::OnceCell;

use crate::components::{Bounds, connected_runs};
use crate::divide::{Divider, paper_gain};
use crate::image::Image;
use crate::morph::{closing, dilate, dilate_pixels, erode_pixels, opening};
use crate::num::{blue, green, hypot, int, luma, luma_of, red, round};
use crate::paper::PaperModel;
use crate::plane::{cell_at, luma8};
use crate::resample::fast_downscale;
use crate::sort;

/// What a pixel of the page stands on.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind {
    /// Paper, and what is as solid as an area but may be a thick stroke.
    #[default]
    None,
    /// Where the ground of a box, a band or part of a picture has one light colour all over and nothing lighter on it (a darker one
    /// in a bar with black letters).
    Tint,
    /// A bar with light letters on it.
    Reversed,
    /// Any other area of one colour.
    Plain,
    /// A picture.
    Picture,
}

impl Kind {
    pub fn is_bar(self) -> bool {
        matches!(self, Kind::Reversed | Kind::Plain)
    }
    /// A bar or a picture.
    pub fn is_solid(self) -> bool {
        self.is_bar() || self == Kind::Picture
    }
}

/// The areas of a page on planes of w × h that cover it.
#[derive(Clone, Debug, Default)]
pub struct Fills {
    pub w: usize,
    pub h: usize,
    /// Colour of the ground relative to the paper, packed like a pixel (white = as the paper).
    pub ground: Vec<u32>,
    pub kind: Vec<Kind>,
    /// The colours of the tints, and those of the bars; the same wherever they are the same to the eye.
    pub tints: Vec<u32>,
    pub bars: Vec<u32>,
    /// Which of them a pixel of a tint or of a bar has.
    pub tint: Vec<u8>,
    /// Areas of a strong colour, a logo for example.
    pub coloured: Vec<Strong>,
    /// The parts of the planes that have areas.
    windows: Vec<Window>,
    least: OnceCell<Vec<u32>>,
}

/// An area of a strong colour: its box in shares of the page, and its Cb and Cr relative to the paper.
#[derive(Clone, Copy, Debug)]
pub struct Strong {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    pub cb: f64,
    pub cr: f64,
}

impl Fills {
    /// `ground`, with every area grown by the blur of its edges: ink is darker than this.
    pub fn least(&self) -> &[u32] {
        self.least.get_or_init(|| {
            let r = round(EDGE * self.w.max(self.h) as f64 / SIDE as f64).max(1.0) as usize;
            let mut out = vec![u32::MAX; self.ground.len()];
            for at in &self.windows {
                let rows = (at.y0..at.y0 + at.h).map(|y| y * self.w + at.x0..y * self.w + at.x0 + at.w);
                let part: Vec<u32> = rows.clone().flat_map(|row| &self.ground[row]).copied().collect();
                let grown = erode_pixels(&part, at.w, r);
                rows.zip(grown.chunks_exact(at.w)).for_each(|(row, from)| out[row].copy_from_slice(from));
            }
            out
        })
    }

    /// The colour of the ground under a pixel of the page (w × h), as shares of the paper's.
    pub fn at(&self, x: usize, y: usize, w: usize, h: usize) -> [f32; 3] {
        let p = self.ground[cell_at(y, self.h, h) * self.w + cell_at(x, self.w, w)];
        [red(p), green(p), blue(p)].map(|v| (v as f64 / 255.0) as f32)
    }
}

/// A colour (relative to the paper) that stands on another ground, as it would be on paper: divided by that ground as far as it is
/// light, and what the ground takes from the paper added back as far as it is dark.
pub fn on_paper(rgb: [f32; 3], ground: u32) -> [f32; 3] {
    let own = rgb.map(f64::from);
    let under = [red(ground), green(ground), blue(ground)].map(|g| f64::from(g.max(1)));
    let over: [f64; 3] = std::array::from_fn(|c| (own[c] * 255.0 / under[c]).min(255.0));
    let l = luma(over[0], over[1], over[2]);
    let before = luma(own[0], own[1], own[2]);
    let t = l / 255.0;
    std::array::from_fn(|c| (l + t * (over[c] - l) + (1.0 - t) * (own[c] - before)) as f32)
}

/// Longest side of the planes: 4 pixels per millimetre of an A4 page.
const SIDE: usize = 1200;
/// Darkness (of the darkest channel) from which even ground is not the paper any more, and where the model of the paper has seen the
/// edges of something printed.
const SHADE: f64 = 14.0;
const PALER: f64 = 7.0;
/// Most that an even area changes from one pixel to the next but one, and from its own mean.
const EVEN: i32 = 10;
const GRAIN: i32 = 26;
/// Half the breadth that no stroke has, in pixels of a page SIDE long (with the soft edges ≈ 3 mm).
const CORE: f64 = 4.4;
/// Fewer black pixels are no area but a square of a QR code, a bullet, a filled bubble of an answer sheet: 4 × 4 mm.
const LEAST: f64 = 250.0;
/// Difference of the channels up to which an area is grey or black.
const DULL: u32 = 14;
/// Chroma from which a colour is strong: more than a tint has.
const STRONG: f64 = 35.0;
/// Half the breadth for a solid mark with letters in it (a number in a disc): more than the bubbles of an answer sheet.
const DISC: f64 = 6.5;
/// Darkness of a solid mark, breadth of the letters in it, and how much of it they leave.
const SOLID: u32 = 60;
const LETTER: f64 = 4.0;
const LEFT: f64 = 0.68;
/// Share of such a mark that is one piece of ground. A QR code or a line of bold letters is as dark, but in many pieces.
const PIECE: f64 = 0.2;
/// The colour of an area still counts this far from it, between letters that hide it.
const REACH: f64 = 12.0;
/// What is further from any area, in cells of the paper model, has no say in it.
const MARGIN: usize = 15;
/// Blur of an edge.
const EDGE: f64 = 2.0;
/// Luma and chroma that every highlighter has at least: printed tints are paler.
const DRAWN: f64 = 165.0;
const NEON: f64 = 27.0;
/// Nothing that is printed is as light and as yellow …
const YELLOW: (f64, f64) = (225.0, 35.0);
/// … other colours are, but the edges of an area that is printed do not waver (in pixels, over a centimetre).
const WAVER: f64 = 0.6;
/// Least luma of a tint, and of a bar with black letters on it (where white ones would be as easy to read) …
const LIGHT: f64 = 128.0;
const DIM: f64 = 75.0;
/// … most that it is off its own mean, and share of it that has to keep to that: of an area in a colour of its own, and in one that
/// is known.
const FLAT: f64 = 8.0;
const SAME: f64 = 0.8;
const HALF: f64 = 0.5;
/// So much lighter (white letters, white lines) or darker than the ground, and share of an area that is.
const LIGHTER: f64 = 30.0;
const LETTERS: f64 = 0.012;
/// Half the breadth of the thickest light letters on a bar (3 mm: a title). What is broader is a box or a window.
const THICK: f64 = 6.0;
/// A bar with letters on it, and not a piece of a photograph with something light in it: letters are most of what is light on it, and
/// it is the larger part of itself; it has one colour, and fills its rectangle (or the rows between its ends, when there is a white
/// box in it), or it is long and as straight as nothing else.
mod bar {
    pub const LETTERS: f64 = 0.7;
    pub const MOST: f64 = 0.55;
    pub const FLAT: f64 = 0.75;
    pub const FULL: f64 = 0.88;
    pub const EVEN: f64 = 0.95;
    pub const STRAIGHT: f64 = 0.97;
    pub const LONG: f64 = 4.0;
}
/// Colours that differ less than this were meant to be the same.
const ALIKE: f64 = 7.0;
/// The smallest box in pixels, and steps to its edge from which any shape is one. Otherwise its breadth, how much of its rectangle it
/// fills, and with light letters on it how long it is (two bold letters that touch are not) or how well it fills it: the cell of a
/// chart. A small one is a window in a picture (whole, and nothing in it) or round.
mod shape {
    pub const PIXELS: f64 = 600.0;
    pub const DEEP: f64 = 11.0;
    pub const BREADTH: f64 = 14.0;
    pub const FULL: f64 = 0.8;
    pub const LONG: f64 = 2.5;
    pub const SMALL: f64 = 300.0;
    pub const WHOLE: f64 = 0.97;
    pub const CLEAR: f64 = 7.0;
    pub const ROUND: f64 = 1.03;
    pub const CELL: f64 = 0.95;
}
/// Radius of the surroundings that a pale stroke on a tint is compared with, and how much darker it is.
const TINT_REACH: f64 = 9.0;
const STROKE_ON_TINT: f64 = 6.0;

/// A part of the page: w × h cells or pixels from (x0, y0) on.
#[derive(Clone, Copy, Debug)]
struct Window {
    x0: usize,
    y0: usize,
    w: usize,
    h: usize,
}

/// An area, or the pieces of one: the cells of a table row, what letters and pen strokes have left in one.
#[derive(Clone, Default)]
struct Look {
    /// Mean colour of its even pixels, relative to the paper, and their number.
    rgb: [f64; 3],
    size: usize,
    /// All its pixels, the sums of their x, y, x², y² and xy, and the most steps from an even pixel to its edge (or to a letter in it).
    pixels: usize,
    sums: [f64; 5],
    deep: u8,
    /// Pixels between the first and the last one of its rows.
    rows: usize,
    /// How many even pixels keep to the mean, how many pixels are darker than it, how many lighter than an area with black letters on
    /// it can be, and how many of these are strokes of letters.
    flat: usize,
    darker: usize,
    lighter: usize,
    letters: usize,
}

/// The areas 1 … in a window.
struct Part {
    at: Window,
    /// Smoothed colours (relative to the paper).
    mean: Vec<u32>,
    /// Per pixel: its area (0: none, −1: paper) and the pixel whose colour it has.
    area: Vec<i32>,
    like: Vec<u32>,
    /// By area: the one that stands for it and the pieces beside it that have the same colour, and what they look like together.
    lead: Vec<usize>,
    looks: Vec<Look>,
    /// Those of a strong colour, one by one: boxes in pixels of the window.
    coloured: Vec<(Bounds, [f64; 2])>,
}

/// How much darker than the paper a colour is (relative to it) in the darkest channel.
#[inline(always)]
fn darkness(p: u32) -> u32 {
    255 - red(p).min(green(p)).min(blue(p))
}

/// Largest difference of a channel.
#[inline(always)]
fn far(p: u32, q: u32) -> i32 {
    let off = |a: u32, b: u32| (a as i32 - b as i32).abs();
    off(red(p), red(q)).max(off(green(p), green(q))).max(off(blue(p), blue(q)))
}

/// The areas of a page; None when it has none.
pub fn find_fills(img: &Image, model: &PaperModel) -> Option<Fills> {
    let windows = windows_of(model);
    if windows.is_empty() {
        return None;
    }
    let (gw, gh) = (model.gw, model.gh);
    let small = fast_downscale(img, SIDE);
    let (w, h) = (small.width, small.height);
    let side = w.max(h);
    let scale = side as f64 / SIDE as f64;
    let gain = paper_gain(model, 1.0);
    let mut divider = Divider::new(&small, &gain);
    // (the colours in the paper of a photographed screen are no print)
    let [shade, paler] = [SHADE, PALER].map(|v| int(v + model.pattern) as u8);
    let mut parts = Vec::new();
    for cells in windows {
        let (x0, y0) = (cells.x0 * w / gw, cells.y0 * h / gh);
        let at = Window { x0, y0, w: ((cells.x0 + cells.w) * w).div_ceil(gw) - x0, h: ((cells.y0 + cells.h) * h).div_ceil(gh) - y0 };
        let mut page = vec![0u32; at.w * at.h];
        let mut floor = vec![shade; at.w * at.h];
        for (y, row) in page.chunks_exact_mut(at.w).enumerate() {
            if y == 0 || (y0 + y) % divider.group == 0 {
                divider.prepare(y0 + y, x0, x0 + at.w);
            }
            divider.pixels(y0 + y, x0, row);
            let Some(pale) = &model.tints else { continue };
            let pale = &pale[cell_at(y0 + y, gh, h) * gw..][..gw];
            for (x, f) in floor[y * at.w..(y + 1) * at.w].iter_mut().enumerate() {
                if pale[cell_at(x0 + x, gw, w)] != 0 {
                    *f = paler;
                }
            }
        }
        parts.extend(areas_in(&page, at, &floor, scale, side));
    }
    if parts.is_empty() {
        return None;
    }
    let (mut tints, mut bars) = (Palette::default(), Palette::default());
    let kinds = kinds_of(&parts, scale, &mut tints, &mut bars);
    let n = w * h;
    let mut fills = Fills {
        w,
        h,
        ground: vec![u32::MAX; n],
        kind: vec![Kind::None; n],
        tints: tints.colours(),
        bars: bars.colours(),
        tint: vec![0; n],
        coloured: Vec::new(),
        windows: parts.iter().map(|p| p.at).collect(),
        least: OnceCell::new(),
    };
    for (part, kinds) in parts.iter().zip(&kinds) {
        put(part, kinds, &mut fills);
    }
    Some(fills)
}

/// Where areas can be, on the grid of the model, with all that has a say in them: a look at the small picture of the page tells. Most
/// pages have none.
fn windows_of(model: &PaperModel) -> Vec<Window> {
    let (gw, gh) = (model.gw, model.gh);
    let px = &model.small.px;
    let closed = erode_pixels(&dilate_pixels(px, gw, 3), gw, 3);
    let [r, g, b] = &model.rgb;
    let dark = |p: u32, i: usize| {
        let of = |v: u32, paper: f32| v as f64 / (paper as f64).max(1.0);
        255.0 * (1.0 - of(red(p), r[i]).min(of(green(p), g[i])).min(of(blue(p), b[i])))
    };
    let pale = |i: usize| model.tints.as_ref().is_some_and(|t| t[i] != 0);
    let shade: Vec<u8> = (0..gw * gh).map(|i| u8::from(pale(i) || dark(closed[i], i) >= 0.7 * SHADE + model.pattern)).collect();
    let solid: Vec<u8> = (0..gw * gh).map(|i| u8::from(dark(px[i], i) >= 0.7 * SOLID as f64)).collect();
    // (letters in a disc hide it from the first of them)
    let mut areas = opening(&shade, gw, 1);
    let marks = opening(&closing(&solid, gw, 2), gw, 2);
    areas.iter_mut().zip(&marks).for_each(|(a, m)| *a |= m);
    if !areas.contains(&1) {
        return Vec::new();
    }
    let all = dilate(&areas, gw, MARGIN, MARGIN);
    // Cut along free rows, then along free columns, then rows again …
    fn cut(all: &[u8], gw: usize, at: Window, rows: bool, whole: bool, out: &mut Vec<Window>) {
        let pieces = stretches(all, gw, at, rows);
        let single = pieces.len() == 1;
        for piece in pieces {
            if whole && single {
                out.push(piece);
            } else {
                cut(all, gw, piece, !rows, single, out);
            }
        }
    }
    let mut windows = Vec::new();
    cut(&all, gw, Window { x0: 0, y0: 0, w: gw, h: gh }, true, false, &mut windows);
    windows
}

/// The pieces of a window between its rows (or columns) without anything.
fn stretches(mask: &[u8], width: usize, Window { x0, y0, w, h }: Window, rows: bool) -> Vec<Window> {
    let mut used = vec![false; if rows { h } else { w }];
    for y in 0..h {
        let row = &mask[(y0 + y) * width + x0..][..w];
        if rows {
            used[y] = row.contains(&1);
        } else {
            used.iter_mut().zip(row).for_each(|(u, &m)| *u |= m != 0);
        }
    }
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(a) = used[at..].iter().position(|&u| u).map(|k| at + k) {
        let e = used[a..].iter().position(|&u| !u).map_or(used.len(), |k| a + k);
        out.push(if rows { Window { x0, y0: y0 + a, w, h: e - a } } else { Window { x0: x0 + a, y0, w: e - a, h } });
        at = e;
    }
    out
}

/// 3 × 3 means per channel (without alpha).
fn soften(p: &[u32], w: usize, h: usize) -> Vec<u32> {
    // red and blue in one word, green in another
    let (mut rb, mut gs) = (vec![0u32; w * h], vec![0u32; w * h]);
    for y in 0..h {
        let row = &p[y * w..(y + 1) * w];
        for x in 0..w {
            let (a, c, d) = (row[x.saturating_sub(1)], row[x], row[(x + 1).min(w - 1)]);
            rb[y * w + x] = (a & 0xff00ff) + (c & 0xff00ff) + (d & 0xff00ff);
            gs[y * w + x] = green(a) + green(c) + green(d);
        }
    }
    let mut out = Vec::with_capacity(w * h);
    for y in 0..h {
        let rows = [y.saturating_sub(1), y, (y + 1).min(h - 1)];
        let [a, b, c] = rows.map(|v| &rb[v * w..(v + 1) * w]);
        let [d, e, f] = rows.map(|v| &gs[v * w..(v + 1) * w]);
        let ninth = |v: u32| (v * 7282 + 32768) >> 16;
        out.extend((0..w).map(|x| {
            let l = a[x] + b[x] + c[x];
            ninth(l & 0xffff) | (ninth(d[x] + e[x] + f[x]) << 8) | (ninth(l >> 16) << 16)
        }));
    }
    out
}

/// Steps (diagonal ones too) from every pixel of a mask to the next one outside it, at most 255.
fn depth(mask: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut d = vec![0u8; mask.len()];
    if w < 3 || h < 3 {
        return d;
    }
    for y in 1..h - 1 {
        for i in y * w + 1..(y + 1) * w - 1 {
            if mask[i] != 0 {
                d[i] = 254.min(d[i - 1]).min(d[i - w - 1]).min(d[i - w]).min(d[i - w + 1]) + 1;
            }
        }
    }
    for y in (1..h - 1).rev() {
        for i in (y * w + 1..(y + 1) * w - 1).rev() {
            if mask[i] != 0 {
                d[i] = d[i].min(254.min(d[i + 1]).min(d[i + w - 1]).min(d[i + w]).min(d[i + w + 1]) + 1);
            }
        }
    }
    d
}

/// Even ground of one colour: how many of its pixels are deep inside it, all of them, and the deepest one.
#[derive(Clone, Copy, Default)]
struct Ground {
    cores: usize,
    size: usize,
    deepest: u8,
    heart: usize,
}

/// The areas in a window: `page` = its pixels relative to the paper, `floor` = darkness from which even ground there is not the paper
/// any more, `side` = the longest side of the page.
fn areas_in(page: &[u32], at: Window, floor: &[u8], scale: f64, side: usize) -> Option<Part> {
    let Window { w, h, .. } = at;
    let n = w * h;
    let mean = soften(page, w, h);
    // Even ground that is not paper.
    let mut even = vec![0u8; n];
    for y in 1..h.saturating_sub(1) {
        for i in y * w + 1..(y + 1) * w - 1 {
            let p = mean[i];
            if darkness(p) >= floor[i] as u32
                && far(mean[i + 1], mean[i - 1]) <= EVEN
                && far(mean[i + w], mean[i - w]) <= EVEN
                && far(page[i], p) <= GRAIN
            {
                even[i] = 1;
            }
        }
    }
    // Areas have a core that no stroke has.
    let deep = depth(&even, w, h);
    let runs = connected_runs(&even, w, h, false);
    let core = round(CORE * scale).max(2.0) as u8;
    let mut grounds = vec![Ground::default(); runs.count + 1];
    for (k, y, a, b) in runs.iter() {
        let o = &mut grounds[k];
        o.size += b - a;
        for (i, &d) in (y * w + a..).zip(&deep[y * w + a..y * w + b]) {
            o.cores += usize::from(d >= core);
            if d > o.deepest {
                (o.deepest, o.heart) = (d, i);
            }
        }
    }
    for o in &mut grounds {
        if o.cores == 0 || o.size as f64 >= LEAST * scale * scale {
            continue;
        }
        let p = mean[o.heart];
        let most = red(p).max(green(p)).max(blue(p));
        if 255 - most >= SOLID && most - (255 - darkness(p)) <= DULL {
            o.cores = 0;
        }
    }
    if let Some(marks) = solid_marks(page, w, h, scale) {
        // by ground: how much of it lies in a mark, and in which one
        let mut inside = vec![(0usize, 0usize); grounds.len()];
        for (k, y, a, b) in runs.iter() {
            for &m in marks.at[y * w + a..y * w + b].iter().filter(|m| **m != 0) {
                inside[k] = (inside[k].0 + 1, m as usize);
            }
        }
        for (o, (part, mark)) in grounds.iter_mut().zip(inside) {
            if 2 * part > o.size && part as f64 >= PIECE * marks.size[mark] as f64 {
                o.cores += part;
            }
        }
    }
    if !grounds.iter().any(|o| o.cores >= 4) {
        return None;
    }
    let mut area = vec![0i32; n];
    let mut like = vec![0u32; n];
    let mut front = Vec::new();
    for (k, y, a, b) in runs.iter().filter(|r| grounds[r.0].cores >= 4) {
        for i in y * w + a..y * w + b {
            area[i] = k as i32;
            like[i] = i as u32;
            front.push(i as u32);
        }
    }
    blank(page, floor, &mut area, w, h, core, scale);
    grow(&mut front, page, &mean, &mut area, &mut like, w);
    // A pen stroke can cut off a corner that is too small to be an area by itself.
    let reach = round(REACH * scale) as usize;
    if even.iter().zip(&area).any(|(&v, &k)| v != 0 && k == 0) {
        let (mut over, mut source) = (area.clone(), like.clone());
        nearest(&mut over, &mut source, w, h, reach);
        for i in 0..n {
            if area[i] == 0 && even[i] != 0 && over[i] > 0 && far(mean[i], mean[source[i] as usize]) <= EVEN {
                area[i] = over[i];
                like[i] = source[i];
                front.push(i as u32);
            }
        }
        grow(&mut front, page, &mean, &mut area, &mut like, w);
    }
    strokes_on_tints(&mean, &mut area, runs.count, w, h, round(TINT_REACH * scale) as usize);
    drawn(page, &mean, &mut area, &grounds, w, h, reach, side);
    if !area.iter().any(|&k| k > 0) {
        return None;
    }
    straight(&mut area, &mut like, w, 2 * reach);
    let open: Vec<u8> = area.iter().map(|&k| u8::from(k == 0)).collect();
    nearest(&mut area, &mut like, w, h, reach);
    thick_letters(page, &mean, &mut area, &mut like, open, w, h);
    let (lead, looks, coloured) = looks_of(page, &mean, &even, &area, &grounds, w, h, scale);
    Some(Part { at, mean, area, like, lead, looks, coloured })
}

/// The paper has a core as well: what is white and thin may be a letter on a dark bar (as thick as those of a title, too, when the bar
/// goes on above and below it).
fn blank(page: &[u32], floor: &[u8], area: &mut [i32], w: usize, h: usize, core: u8, scale: f64) {
    let light: Vec<u8> = (0..area.len()).map(|i| u8::from(area[i] == 0 && darkness(page[i]) < floor[i] as u32)).collect();
    let wide = depth(&light, w, h);
    let spots = connected_runs(&light, w, h, false);
    let mut broad = vec![(0u8, Bounds::none(w, h)); spots.count + 1];
    for (k, y, a, b) in spots.iter() {
        let (deep, bounds) = &mut broad[k];
        bounds.add(y, a, b);
        *deep = wide[y * w + a..y * w + b].iter().fold(*deep, |m, &v| m.max(v));
    }
    let gap = round((EDGE + 3.0) * scale).max(2.0) as isize;
    let within = |b: &Bounds| {
        [b.y0 as isize - gap, b.y1 as isize - 1 + gap].iter().all(|&y| {
            (0..h as isize).contains(&y) && {
                let bar = area[y as usize * w + b.x0..y as usize * w + b.x1].iter().filter(|k| **k > 0).count();
                bar as f64 >= 0.8 * b.width() as f64
            }
        })
    };
    let paper: Vec<bool> = broad.iter().map(|(v, b)| *v >= core && !(*v as f64 <= THICK * scale && within(b))).collect();
    for (_, y, a, b) in spots.iter().filter(|r| paper[r.0]) {
        area[y * w + a..y * w + b].fill(-1);
    }
}

/// Through the gaps between letters, as long as the colour is the same.
fn grow(front: &mut Vec<u32>, page: &[u32], mean: &[u32], area: &mut [i32], like: &mut [u32], w: usize) {
    let n = area.len();
    let mut q = 0;
    while q < front.len() {
        let i = front[q] as usize;
        q += 1;
        let (own, source) = (area[i], like[i]);
        let c = mean[source as usize];
        let mut take = |j: usize| {
            if area[j] == 0 && far(page[j], c) <= EVEN {
                area[j] = own;
                like[j] = source;
                front.push(j as u32);
            }
        };
        let x = i % w;
        if x > 0 {
            take(i - 1);
        }
        if x + 1 < w {
            take(i + 1);
        }
        if i >= w {
            take(i - w);
        }
        if i + w < n {
            take(i + w);
        }
    }
    front.clear();
}

/// The middle of a thick letter on a bar is too far from the ground for `nearest`: spots of pixels that were `open` before it (neither
/// area nor paper), mostly lighter than the ground, with nothing but areas around them.
fn thick_letters(page: &[u32], mean: &[u32], area: &mut [i32], like: &mut [u32], mut open: Vec<u8>, w: usize, h: usize) {
    open.iter_mut().zip(area.iter()).filter(|(_, k)| **k > 0).for_each(|(o, _)| *o = 0);
    let runs = connected_runs(&open, w, h, false);
    // lighter pixels (None: not one of them), and all
    let mut spots = vec![(Some(0usize), 0usize); runs.count + 1];
    for (k, y, a, b) in runs.iter() {
        let (lit, size) = &mut spots[k];
        let Some(count) = *lit else { continue };
        let (from, to) = (y * w + a, y * w + b);
        if y == 0 || y == h - 1 || a == 0 || b == w || area[from - 1] <= 0 || area[to] <= 0 {
            *lit = None;
        } else {
            let ground = luma_of(mean[like[from - 1] as usize]) + LIGHTER / 3.0;
            let closed = (from..to).all(|i| (area[i - w] > 0 || open[i - w] != 0) && (area[i + w] > 0 || open[i + w] != 0));
            *lit = closed.then(|| count + page[from..to].iter().filter(|p| luma_of(**p) > ground).count());
        }
        *size += b - a;
    }
    for (k, y, a, b) in runs.iter() {
        if let (Some(lit), size) = spots[k]
            && 2 * lit > size
        {
            let (from, to) = (y * w + a, y * w + b);
            let (own, source) = (area[from - 1], like[from - 1]);
            area[from..to].fill(own);
            like[from..to].fill(source);
        }
    }
}

/// The last in a chain of areas that belong together.
fn top(lead: &mut [usize], mut k: usize) -> usize {
    while lead[k] != k {
        lead[k] = lead[lead[k]];
        k = lead[k];
    }
    k
}

/// What the areas look like together with the neighbours that have the same colour, and which ones are coloured (see `Part`).
#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn looks_of(
    page: &[u32],
    mean: &[u32],
    even: &[u8],
    area: &[i32],
    grounds: &[Ground],
    w: usize,
    h: usize,
    scale: f64,
) -> (Vec<usize>, Vec<Look>, Vec<(Bounds, [f64; 2])>) {
    let count = grounds.len() - 1;
    let mut looks: Vec<Look> = grounds.iter().map(|o| Look { deep: o.deepest, ..Look::default() }).collect();
    let mut boxes = vec![Bounds::none(w, h); count + 1];
    for y in 0..h {
        let mut x = 0;
        while x < w {
            let k = area[y * w + x];
            if k <= 0 {
                x += 1;
                continue;
            }
            let o = &mut looks[k as usize];
            let a = x;
            while x < w && area[y * w + x] == k {
                if even[y * w + x] != 0 {
                    let p = mean[y * w + x];
                    o.rgb[0] += red(p) as f64;
                    o.rgb[1] += green(p) as f64;
                    o.rgb[2] += blue(p) as f64;
                    o.size += 1;
                }
                x += 1;
            }
            boxes[k as usize].add(y, a, x);
            let (n, y) = ((x - a) as f64, y as f64);
            let middle = (a + x - 1) as f64 / 2.0;
            o.pixels += x - a;
            o.sums[0] += n * middle;
            o.sums[1] += n * y;
            o.sums[2] += n * (middle * middle + (n * n - 1.0) / 12.0);
            o.sums[3] += n * y * y;
            o.sums[4] += n * middle * y;
        }
    }
    for o in looks.iter_mut().filter(|o| o.size > 0) {
        o.rgb = o.rgb.map(|v| v / o.size as f64);
    }
    let large = looks.iter().zip(boxes).filter(|(o, _)| o.size as f64 >= LEAST * scale * scale);
    let tinted = large.map(|(o, at)| {
        let [r, g, b] = o.rgb;
        (at, [-0.1687 * r - 0.3313 * g + 0.5 * b, 0.5 * r - 0.4187 * g - 0.0813 * b])
    });
    let coloured = tinted.filter(|(_, [cb, cr])| hypot(*cb, *cr) >= STRONG).collect();
    // Neighbours of nearly the same colour belong together.
    let mut lead: Vec<usize> = (0..=count).collect();
    let mut meet = |a: i32, b: i32| {
        if a <= 0 || a == b {
            return;
        }
        let (a, b) = (a as usize, b as usize);
        let (p, q) = (top(&mut lead, a), top(&mut lead, b));
        let off = |c: usize| (looks[a].rgb[c] - looks[b].rgb[c]).abs();
        if p != q && off(0).max(off(1)).max(off(2)) < ALIKE {
            lead[q] = p;
        }
    };
    for i in (0..w * h).filter(|&i| area[i] > 0) {
        if i % w > 0 {
            meet(area[i - 1], area[i]);
        }
        if i >= w {
            meet(area[i - w], area[i]);
        }
    }
    let single = looks.clone();
    for (k, o) in single.iter().enumerate().skip(1) {
        lead[k] = top(&mut lead, k);
        if lead[k] == k || o.pixels == 0 {
            continue;
        }
        let t = &mut looks[lead[k]];
        let n = (t.size + o.size).max(1) as f64;
        for c in 0..3 {
            t.rgb[c] += ((o.rgb[c] - t.rgb[c]) * o.size as f64) / n;
        }
        t.size += o.size;
        t.pixels += o.pixels;
        t.deep = t.deep.max(o.deep);
        t.sums.iter_mut().zip(o.sums).for_each(|(t, s)| *t += s);
    }
    // What is lighter than the ground of an area, well inside of it (its edge is blurred), and the rows of an area with all that is in them.
    const DEEP: usize = 4;
    let mut bright = vec![0u8; w * h];
    // by area: the row it was seen in last, its first and last pixel there
    let mut rows: Vec<Option<(usize, usize, usize)>> = vec![None; count + 1];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if area[i] <= 0 {
                continue;
            }
            let t = lead[area[i] as usize];
            let o = &mut looks[t];
            match &mut rows[t] {
                Some((row, _, last)) if *row == y => *last = x,
                seen => {
                    if let Some((_, from, last)) = *seen {
                        o.rows += last - from + 1;
                    }
                    *seen = Some((y, x, x));
                }
            }
            if even[i] != 0 {
                let p = mean[i];
                let off = |v: u32, c: usize| (v as f64 - o.rgb[c]).abs();
                o.flat += usize::from(off(red(p), 0).max(off(green(p), 1)).max(off(blue(p), 2)) <= FLAT);
                continue;
            }
            let p = page[i];
            let d = luma(red(p) as f64 - o.rgb[0], green(p) as f64 - o.rgb[1], blue(p) as f64 - o.rgb[2]);
            if (-LIGHTER..=LIGHTER).contains(&d) || x < DEEP || x + DEEP >= w || y < DEEP || y + DEEP >= h {
                continue;
            }
            if area[i - DEEP] <= 0 || area[i + DEEP] <= 0 || area[i - DEEP * w] <= 0 || area[i + DEEP * w] <= 0 {
                continue;
            }
            if d < 0.0 {
                o.darker += 1;
            } else {
                o.lighter += 1;
                bright[i] = 1;
            }
        }
    }
    for (o, seen) in looks.iter_mut().zip(&rows) {
        if let Some((_, from, last)) = seen {
            o.rows += last - from + 1;
        }
    }
    if bright.contains(&1) {
        let wide = depth(&bright, w, h);
        let marks = connected_runs(&bright, w, h, true);
        let mut broad = vec![0u8; marks.count + 1];
        for (k, y, a, b) in marks.iter() {
            broad[k] = wide[y * w + a..y * w + b].iter().fold(broad[k], |m, &v| m.max(v));
        }
        for (_, y, a, b) in marks.iter().filter(|r| broad[r.0] as f64 <= THICK * scale) {
            looks[lead[area[y * w + a] as usize]].letters += b - a;
        }
    }
    (lead, looks, coloured)
}

/// The rectangle that is spread as wide as an area, at any slope: its length, its breadth, and how full it is. A disc has a little more
/// in it, everything with bays and holes less.
fn rectangle(o: &Look) -> (f64, f64, f64) {
    let n = o.pixels as f64;
    let [x, y, xx, yy, xy] = o.sums.map(|v| v / n);
    let (a, b, c) = (xx - x * x, yy - y * y, xy - x * y);
    let root = hypot((a - b) / 2.0, c);
    let length = (12.0 * ((a + b) / 2.0 + root)).sqrt();
    let breadth = (12.0 * ((a + b) / 2.0 - root).max(0.0)).sqrt();
    (length, breadth, n / (length * breadth))
}

/// Whether an area is a box, a disc, a band, a bar or part of a picture, and no thick stroke of a marker, no letter as large as a hand
/// and no character that has run together: broader than any stroke, or straight and filled.
fn is_box(o: &Look, scale: f64) -> bool {
    let n = o.pixels as f64 / (scale * scale);
    let deep = o.deep as f64;
    if n < shape::SMALL {
        return false;
    }
    if n >= shape::PIXELS && deep >= shape::DEEP * scale {
        return true;
    }
    let (length, breadth, full) = rectangle(o);
    if n < shape::PIXELS {
        return full >= if deep >= shape::CLEAR * scale { shape::WHOLE } else { shape::ROUND };
    }
    if breadth < shape::BREADTH * scale || full < shape::FULL {
        return false;
    }
    !o.has_light() || length >= shape::LONG * breadth || (full >= shape::CELL && o.is_flat(SAME))
}

impl Look {
    /// Whether that much of its even ground keeps to its mean colour.
    fn is_flat(&self, share: f64) -> bool {
        self.flat as f64 >= share * self.size as f64
    }
    /// Whether there is something lighter on it.
    fn has_light(&self) -> bool {
        self.lighter as f64 > LETTERS * self.pixels as f64
    }
    /// Whether it is a bar with light letters on it (see `bar`).
    fn is_reversed(&self) -> bool {
        let (pixels, lighter, letters) = (self.pixels as f64, self.lighter as f64, self.letters as f64);
        if letters < LETTERS * pixels || letters < bar::LETTERS * lighter || lighter > bar::MOST * pixels {
            return false;
        }
        let (length, breadth, full) = rectangle(self);
        (self.is_flat(bar::FLAT) && full >= bar::FULL)
            || (self.is_flat(bar::EVEN) && self.rows as f64 >= bar::FULL * length * breadth)
            || (full >= bar::STRAIGHT && length >= bar::LONG * breadth)
    }
    /// Whether it is as light as a tint, or a bar that has black letters on it.
    fn is_light(&self) -> bool {
        let [r, g, b] = self.rgb;
        let y = luma(r, g, b);
        y >= LIGHT
            || (y >= DIM && self.darker as f64 >= LETTERS * self.pixels as f64 && self.is_flat(bar::EVEN) && rectangle(self).2 >= bar::FULL)
    }
}

/// Colours that are the same to the eye count as one.
#[derive(Default)]
struct Palette(Vec<([f64; 3], f64)>);

impl Palette {
    /// The number of the colour of an area; None when it is a new one and there is no room for it (or it is not to be `added`).
    fn add(&mut self, o: &Look, added: bool) -> Option<u8> {
        let mut best = None;
        let mut off = ALIKE;
        for (t, (rgb, _)) in self.0.iter().enumerate() {
            let d = rgb.iter().zip(o.rgb).fold(0.0, |m: f64, (a, b)| m.max((a - b).abs()));
            if d < off {
                (off, best) = (d, Some(t));
            }
        }
        if !added || (best.is_none() && self.0.len() == 255) {
            return best.map(|t| t as u8);
        }
        let t = best.unwrap_or_else(|| {
            self.0.push((o.rgb, 0.0));
            self.0.len() - 1
        });
        let (rgb, n) = &mut self.0[t];
        *n += o.size as f64;
        rgb.iter_mut().zip(o.rgb).for_each(|(f, v)| *f += ((v - *f) * o.size as f64) / *n);
        Some(t as u8)
    }

    fn colours(&self) -> Vec<u32> {
        self.0.iter().map(|(c, _)| 0xff00_0000 | ((round(c[2]) as u32) << 16) | ((round(c[1]) as u32) << 8) | round(c[0]) as u32).collect()
    }
}

/// What the areas of every part are, with the number of their colour, by the area that stands for them: tints are light, of one colour,
/// with nothing lighter on them. (What is missing is paper, or may be a thick stroke.)
fn kinds_of(parts: &[Part], scale: f64, tints: &mut Palette, bars: &mut Palette) -> Vec<Vec<(Kind, u8)>> {
    let mut kinds: Vec<Vec<(Kind, u8)>> = parts.iter().map(|p| vec![(Kind::None, 0); p.looks.len()]).collect();
    // Big ones first: the small ones of nearly the same colour take theirs, also when something in them hides that they are even.
    let mut boxes = Vec::new();
    for (p, part) in parts.iter().enumerate() {
        let mut seen = vec![false; part.looks.len()];
        for &t in &part.lead {
            let o = &part.looks[t];
            if !std::mem::replace(&mut seen[t], true) && o.size > 0 && is_box(o, scale) {
                boxes.push((p, t, o));
            }
        }
    }
    sort::down_by(&mut boxes, |(_, _, o)| o.size as f64);
    let light: Vec<_> = boxes.iter().filter(|(_, _, o)| !o.has_light() && o.is_light()).collect();
    for least in [SAME, HALF] {
        for &&(p, t, o) in &light {
            if kinds[p][t].0 == Kind::None
                && o.is_flat(least)
                && let Some(tint) = tints.add(o, least == SAME)
            {
                kinds[p][t] = (Kind::Tint, tint);
            }
        }
    }
    for (p, t, o) in boxes {
        if kinds[p][t].0 != Kind::None {
            continue;
        }
        let kind = if o.is_reversed() {
            Kind::Reversed
        } else if !o.has_light() && o.is_flat(bar::EVEN) {
            Kind::Plain
        } else {
            Kind::Picture
        };
        kinds[p][t] = match kind.is_bar().then(|| bars.add(o, true)).flatten() {
            Some(tint) => (kind, tint),
            None => (Kind::Picture, 0),
        };
    }
    kinds
}

/// Enters a window in the planes of the page.
fn put(part: &Part, kinds: &[(Kind, u8)], fills: &mut Fills) {
    let at = part.at;
    for (i, (&k, &source)) in part.area.iter().zip(&part.like).enumerate() {
        let o = (at.y0 + i / at.w) * fills.w + at.x0 + i % at.w;
        if k <= 0 {
            fills.ground[o] = u32::MAX;
            continue;
        }
        fills.ground[o] = part.mean[source as usize] | 0xff00_0000;
        (fills.kind[o], fills.tint[o]) = kinds[part.lead[k as usize]];
    }
    for &(b, [cb, cr]) in &part.coloured {
        let (x, y) = (|x: usize| (at.x0 + x) as f64 / fills.w as f64, |y: usize| (at.y0 + y) as f64 / fills.h as f64);
        fills.coloured.push(Strong { x0: x(b.x0), y0: y(b.y0), x1: x(b.x1), y1: y(b.y1), cb, cr });
    }
}

/// Dark marks that stay solid when the light letters in them are left out: bars, discs with a number.
struct Marks {
    /// Which one a pixel belongs to (0: none).
    at: Vec<u32>,
    size: Vec<usize>,
}

fn solid_marks(page: &[u32], w: usize, h: usize, scale: f64) -> Option<Marks> {
    let dark: Vec<u8> = page.iter().map(|&p| u8::from(darkness(p) >= SOLID)).collect();
    let whole = closing(&dark, w, round(LETTER * scale).max(1.0) as usize);
    let deep = depth(&whole, w, h);
    let runs = connected_runs(&whole, w, h, false);
    let mut size = vec![0usize; runs.count + 1];
    let (mut left, mut deepest) = (size.clone(), vec![0u8; runs.count + 1]);
    for (k, y, a, b) in runs.iter() {
        let at = y * w + a..y * w + b;
        size[k] += b - a;
        left[k] += dark[at.clone()].iter().filter(|d| **d != 0).count();
        deepest[k] = deep[at].iter().fold(deepest[k], |m, &v| m.max(v));
    }
    let mut at = vec![0u32; page.len()];
    let mut any = false;
    for (k, y, a, b) in runs.iter() {
        if deepest[k] as f64 >= DISC * scale && left[k] as f64 >= LEFT * size[k] as f64 {
            at[y * w + a..y * w + b].fill(k as u32);
            any = true;
        }
    }
    any.then_some(Marks { at, size })
}

/// Pencil on a tint can be so soft that it passes for even ground. In an area of one colour what is darker than its surroundings is a
/// stroke; a picture may have as many shades as it likes.
fn strokes_on_tints(mean: &[u32], area: &mut [i32], count: usize, w: usize, h: usize, r: usize) {
    // The surroundings in blocks of 4 × 4 pixels.
    let (bw, bh) = (w.div_ceil(4), h.div_ceil(4));
    let mut light = vec![0u8; area.len()];
    let (mut sum, mut num) = (vec![0i32; bw * bh], vec![0i32; bw * bh]);
    let block = |i: usize| i / w / 4 * bw + i % w / 4;
    for i in (0..area.len()).filter(|&i| area[i] > 0) {
        light[i] = luma8(mean[i]);
        sum[block(i)] += light[i] as i32;
        num[block(i)] += 1;
    }
    let m = round((2 * r + 1) as f64 / 8.0 - 0.5).max(1.0) as usize;
    let (sum, num) = (block_sums(&sum, bw, bh, m), block_sums(&num, bw, bh, m));
    let mut darker = vec![false; area.len()];
    let mut all = vec![(0usize, 0usize); count + 1]; // pixels, and those as light as their surroundings
    for i in (0..area.len()).filter(|&i| area[i] > 0) {
        let d = sum[block(i)] as f64 / num[block(i)] as f64 - light[i] as f64;
        let (total, alike) = &mut all[area[i] as usize];
        *total += 1;
        if d >= STROKE_ON_TINT {
            darker[i] = true;
        } else if d > -STROKE_ON_TINT {
            *alike += 1;
        }
    }
    for (k, _) in area.iter_mut().zip(&darker).filter(|(_, d)| **d) {
        let (total, alike) = all[*k as usize];
        if alike as f64 > 0.8 * total as f64 {
            *k = 0;
        }
    }
}

/// Sums over (2r + 1)² cells; there is nothing outside.
fn block_sums(v: &[i32], w: usize, h: usize, r: usize) -> Vec<i32> {
    let mut rows = vec![0i32; w * h];
    for (from, to) in v.chunks_exact(w).zip(rows.chunks_exact_mut(w)) {
        let mut s: i32 = from[..r.min(w)].iter().sum();
        for x in 0..w {
            if x + r < w {
                s += from[x + r];
            }
            if x > r {
                s -= from[x - r - 1];
            }
            to[x] = s;
        }
    }
    let mut out = vec![0i32; w * h];
    let mut s = vec![0i32; w];
    let row = |y: usize| &rows[y * w..(y + 1) * w];
    for y in 0..r.min(h) {
        s.iter_mut().zip(row(y)).for_each(|(s, v)| *s += v);
    }
    for (y, to) in out.chunks_exact_mut(w).enumerate() {
        if y + r < h {
            s.iter_mut().zip(row(y + r)).for_each(|(s, v)| *s += v);
        }
        if y > r {
            s.iter_mut().zip(row(y - r - 1)).for_each(|(s, v)| *s -= v);
        }
        to.copy_from_slice(&s);
    }
    out
}

/// Takes out what a highlighter drew: light, of a colour that prints rarely, no broader than its tip, along a line of text, on paper all
/// around.
#[allow(clippy::too_many_arguments)]
fn drawn(page: &[u32], mean: &[u32], area: &mut [i32], grounds: &[Ground], w: usize, h: usize, reach: usize, side: usize) {
    // red, green, blue, pixels
    let mut sum = vec![[0f64; 4]; grounds.len()];
    for (&k, &p) in area.iter().zip(mean).filter(|(k, _)| **k > 0) {
        let s = &mut sum[k as usize];
        s[0] += red(p) as f64;
        s[1] += green(p) as f64;
        s[2] += blue(p) as f64;
        s[3] += 1.0;
    }
    // luma and chroma
    let colour_of = |s: &[f64; 4]| {
        let [r, g, b] = [0, 1, 2].map(|c| s[c] / s[3]);
        (luma(r, g, b), hypot(0.5 * r - 0.4187 * g - 0.0813 * b, -0.1687 * r - 0.3313 * g + 0.5 * b))
    };
    let even = EVEN as f64;
    let may = |s: &[f64; 4]| {
        let (light, chroma) = colour_of(s);
        s[3] > 0.0 && light >= DRAWN - even && chroma >= NEON - even
    };
    if !sum.iter().any(may) {
        return;
    }
    // Letters may have cut it into pieces, one behind the other.
    let mut whole: Vec<usize> = (0..sum.len()).collect();
    for row in area.chunks_exact(w) {
        let mut before: Option<(usize, usize)> = None;
        for (x, &k) in row.iter().enumerate().filter(|(_, k)| **k > 0) {
            let k = k as usize;
            if let Some((b, at)) = before
                && b != k
                && x - at <= reach
                && top(&mut whole, b) != top(&mut whole, k)
                && (0..3).all(|c| (sum[k][c] / sum[k][3] - sum[b][c] / sum[b][3]).abs() <= even)
            {
                let (p, q) = (top(&mut whole, k), top(&mut whole, b));
                whole[p] = q;
            }
            before = Some((k, x));
        }
    }
    let mut most = vec![0u8; sum.len()];
    for k in 1..sum.len() {
        let t = top(&mut whole, k);
        whole[k] = t;
        most[t] = most[t].max(grounds[k].deepest);
        if t != k {
            let own = sum[k];
            sum[t].iter_mut().zip(own).for_each(|(s, v)| *s += v);
        }
    }
    // (breadth and height, and how much of each row between its ends is covered by letters)
    let mut boxes = vec![Bounds::none(w, h); sum.len()];
    let mut gaps = vec![0usize; sum.len()];
    let mut last: Vec<Option<usize>> = vec![None; sum.len()];
    for i in (0..area.len()).filter(|&i| area[i] > 0) {
        let k = whole[area[i] as usize];
        let (x, y) = (i % w, i / w);
        if let Some(l) = last[k].filter(|&l| l >= y * w) {
            gaps[k] += i - l - 1;
        }
        last[k] = Some(i);
        boxes[k].add(y, x, x + 1);
    }
    let tip = (0.045 * side as f64) / 2.0;
    let steady = (WAVER * side as f64) / SIDE as f64;
    let mut neon: Vec<bool> = (0..sum.len())
        .map(|k| {
            let n = sum[k][3];
            if k == 0 || n == 0.0 || whole[k] != k {
                return false;
            }
            let (light, chroma) = colour_of(&sum[k]);
            let b = &boxes[k];
            if light < DRAWN || chroma < NEON || most[k] as f64 > tip || b.width() <= b.height() || gaps[k] as f64 <= 0.02 * n {
                return false;
            }
            (light >= YELLOW.0 && chroma >= YELLOW.1) || wavering(area, &whole, k, b, w) >= steady
        })
        .collect();
    if !neon.contains(&true) {
        return;
    }
    // What comes after its edge: paper, or a printed line, or another area?
    let (mut free, mut all) = (vec![0usize; sum.len()], vec![0usize; sum.len()]);
    let mut look = |k: usize, i: usize, step: isize, room: usize| {
        let mut lined = false;
        let own = luma(sum[k][0], sum[k][1], sum[k][2]);
        for s in 1..=room.min(5) {
            let j = i.wrapping_add_signed(step * s as isize);
            if area[j] == -1 {
                all[k] += 1;
                free[k] += usize::from(!lined);
                return;
            }
            if area[j] > 0 {
                all[k] += usize::from(whole[area[j] as usize] != k);
                return; // (or a letter on it)
            }
            lined |= luma_of(page[j]) < own / sum[k][3] - 30.0;
        }
    };
    let down = w as isize;
    for i in (0..area.len()).filter(|&i| area[i] > 0) {
        let k = whole[area[i] as usize];
        if !neon[k] {
            continue;
        }
        let (x, y) = (i % w, i / w);
        if x > 0 && area[i - 1] != area[i] {
            look(k, i, -1, x);
        }
        if x + 1 < w && area[i + 1] != area[i] {
            look(k, i, 1, w - 1 - x);
        }
        if y > 0 && area[i - w] != area[i] {
            look(k, i, -down, y);
        }
        if y + 1 < h && area[i + w] != area[i] {
            look(k, i, down, h - 1 - y);
        }
    }
    // (nothing but lines around it: the filled part of a drawing)
    for (k, n) in neon.iter_mut().enumerate() {
        *n &= all[k] > 0 && free[k] as f64 >= 0.6 * all[k] as f64;
    }
    area.iter_mut().filter(|k| **k > 0 && neon[whole[**k as usize]]).for_each(|k| *k = -1);
}

/// How far the upper and the lower edge of an area are from straight, over a centimetre: the median, in pixels.
fn wavering(area: &[i32], whole: &[usize], k: usize, b: &Bounds, w: usize) -> f64 {
    let n = b.width();
    // by column: first and last row
    let mut edges = [vec![-1f64; n], vec![-1f64; n]];
    for y in b.y0..b.y1 {
        for (x, &a) in area[y * w + b.x0..y * w + b.x1].iter().enumerate() {
            if a > 0 && whole[a as usize] == k {
                if edges[0][x] < 0.0 {
                    edges[0][x] = y as f64;
                }
                edges[1][x] = y as f64;
            }
        }
    }
    let lag = (n / 3).min(40);
    let mut off = Vec::new();
    for e in &edges {
        for x in lag..n.saturating_sub(lag) {
            let (a, c, d) = (e[x - lag], e[x], e[x + lag]);
            if a >= 0.0 && c >= 0.0 && d >= 0.0 {
                off.push((c - (a + d) / 2.0).abs());
            }
        }
    }
    if off.is_empty() { 0.0 } else { crate::num::middle(&mut off) }
}

/// A stroke across the edge of a box leaves the edge straight: what has the same area on both sides, up and down or left and right, has
/// it, too.
fn straight(area: &mut [i32], like: &mut [u32], w: usize, most: usize) {
    // the narrowest gap a pixel lies in, and the pixel at its nearer end
    let mut gap = vec![(0u8, 0u32); area.len()];
    // `size` pixels after a, `step` apart, without an area between two of the same
    let mut close = |a: usize, step: usize, size: usize| {
        let b = a + (size + 1) * step;
        for s in 0..size {
            let g = &mut gap[a + (s + 1) * step];
            if g.0 == 0 || size < g.0 as usize {
                *g = (size as u8, if 2 * s < size { a } else { b } as u32);
            }
        }
    };
    let mut above: Vec<Option<usize>> = vec![None; w];
    let mut left: Option<usize> = None;
    for (i, &k) in area.iter().enumerate() {
        let x = i % w;
        if x == 0 {
            left = None;
        }
        if k == 0 {
            continue;
        }
        if let Some(l) = left
            && i - l > 1
            && i - l - 1 <= most
            && area[l] == k
        {
            close(l, 1, i - l - 1);
        }
        left = Some(i);
        if let Some(a) = above[x]
            && i - a > w
            && i - a <= (most + 1) * w
            && area[a] == k
        {
            close(a, w, (i - a) / w - 1);
        }
        above[x] = Some(i);
    }
    for (i, &(size, from)) in gap.iter().enumerate() {
        if size > 0 {
            area[i] = area[from as usize];
            like[i] = like[from as usize];
        }
    }
}

/// Gives every pixel without an area the area (and colour) of the nearest pixel that has one, within `reach`.
fn nearest(area: &mut [i32], like: &mut [u32], w: usize, h: usize, reach: usize) {
    let mut d: Vec<u32> = area.iter().map(|&k| if k != 0 { 0 } else { 1 << 20 }).collect();
    let mut take = |d: &mut [u32], area: &mut [i32], i: usize, j: usize, step: u32| {
        if d[j] + step < d[i] {
            d[i] = d[j] + step;
            area[i] = area[j];
            like[i] = like[j];
        }
    };
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if d[i] == 0 {
                continue;
            }
            if x > 0 {
                take(&mut d, area, i, i - 1, 3);
            }
            if y > 0 {
                take(&mut d, area, i, i - w, 3);
                if x > 0 {
                    take(&mut d, area, i, i - w - 1, 4);
                }
                if x + 1 < w {
                    take(&mut d, area, i, i - w + 1, 4);
                }
            }
        }
    }
    for y in (0..h).rev() {
        for x in (0..w).rev() {
            let i = y * w + x;
            if d[i] == 0 {
                continue;
            }
            if x + 1 < w {
                take(&mut d, area, i, i + 1, 3);
            }
            if y + 1 < h {
                take(&mut d, area, i, i + w, 3);
                if x + 1 < w {
                    take(&mut d, area, i, i + w + 1, 4);
                }
                if x > 0 {
                    take(&mut d, area, i, i + w - 1, 4);
                }
            }
            if d[i] as usize > 3 * reach {
                area[i] = -1;
            }
        }
    }
}
