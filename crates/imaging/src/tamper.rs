//! Signs that a picture of a document was changed after it was taken. Editing leaves traces that the eye doesn't see, and several kinds
//! are looked for, each with its own reason:
//!
//! - `Compression`: a JPEG rounds every 8×8 block in the same way; what was pasted or drawn later doesn't fit in (`lattice`), lacks the
//!   ripples it leaves around print, or was rounded once while everything else was rounded twice (`twice`). The strongest sign.
//! - `Copied`: the same grain or the very same print at two places (`copies`). Only in photos: a computer draws the same digit in exactly
//!   the same way every time.
//! - `Painted`: an area without any grain in a picture that has it everywhere else.
//! - `Text`: writing that is blacker and sharper than all other print on the page: typed in later. Only in photos too: around a photo on a
//!   screen all writing is sharper than in it.
//!
//! These are hints and no proof, and finding nothing proves nothing: saving a picture once more with stronger compression, taking a photo
//! of a print or resizing it wipes most traces out. (What the file says about itself is read in TypeScript.)
mod copies;
mod lattice;
mod twice;

use std::borrow::Cow;

use crate::components::connected_runs;
use crate::dct::{Coefficients, Grain, grain_of};
use crate::detect::{self, detect};
use crate::dewarp::{Text, darkness, lines_in};
use crate::divide::{Divider, paper_gain};
use crate::image::Image;
use crate::moire;
use crate::num::{blue, clamp, green, red, round};
use crate::paper::estimate_paper;
use crate::plane::{luma_plane, luma8};
use crate::resample::fast_downscale;
use crate::sort;
use crate::warp::{page_size, warp_perspective};

use self::copies::{copied_print, copies};
use self::lattice::{Grid, Lattice, Place, Plane, agreement, find_lattice, place_of};
use self::twice::{Kind, Said, largest_sum, saved_twice};

/// In the order in which `REASONS` of the TypeScript has them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Reason {
    Compression,
    Copied,
    Painted,
    Text,
}

/// A place in a picture, in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    fn moved(self, dx: i32, dy: i32) -> Self {
        Self { x: self.x + dx, y: self.y + dy, ..self }
    }

    /// Closer to each other than 8 pixels.
    fn meets(&self, o: &Self) -> bool {
        self.x < o.x + o.w + 8 && o.x < self.x + self.w + 8 && self.y < o.y + o.h + 8 && o.y < self.y + self.h + 8
    }

    fn with(&self, o: &Self) -> Self {
        let (x, y) = (self.x.min(o.x), self.y.min(o.y));
        Self { x, y, w: (self.x + self.w).max(o.x + o.w) - x, h: (self.y + self.h).max(o.y + o.h) - y }
    }
}

/// A sign at a place, before they are put together.
struct Sign {
    at: Rect,
    reason: Reason,
    score: f64,
    twin: Option<Rect>,
}

pub struct Region {
    pub at: Rect,
    /// The strongest first.
    pub reasons: Vec<Reason>,
    /// How strong the signs are, 0 … 1.
    pub score: f64,
    /// For `Copied`: the place with the same content. Which of the two came first is not known.
    pub twin: Option<Rect>,
}

pub struct Traces {
    /// Places to look at, strongest first.
    pub regions: Vec<Region>,
    /// Strength of the signs over the picture (0 … 255), one value per 8×8 pixels.
    pub map: Vec<u8>,
    /// Saved as a JPEG twice.
    pub twice: bool,
    /// The steps that are seen in the pixels, if any (`Lattice::steps`).
    pub steps: Option<Coefficients>,
}

/// Strength of the signs, as in `Traces::map`.
struct Map {
    cols: usize,
    rows: usize,
    at: Vec<u8>,
}

impl Map {
    fn mark(&mut self, b: &Rect, v: f64) {
        let span = |from: i32, size: i32, n: usize| (from >> 3).max(0) as usize..(((from + size + 7) >> 3).max(0) as usize).min(n);
        for y in span(b.y, b.h, self.rows) {
            for x in span(b.x, b.w, self.cols) {
                let at = &mut self.at[y * self.cols + x];
                if (*at as f64) < v {
                    *at = v as u8;
                }
            }
        }
    }
}

/// `steps`: the first ones of the table for brightness in the file (row by row), if it is a JPEG.
pub fn traces(img: &Image, steps: Option<&Coefficients>) -> Traces {
    let (w, h) = (img.width, img.height);
    let plane = Plane::of(img);
    let grain = grain_of(&luma_plane(img), w, h);
    let mut signs = Vec::new();
    let (cols, rows) = (w.div_ceil(8), h.div_ceil(8));
    let mut map = Map { cols, rows, at: vec![0; cols * rows] };

    let lattice = find_lattice(&plane);
    if let Some(l) = &lattice {
        signs.extend(strangers(&plane, img, l, &mut map));
    }
    let last = steps.and_then(|steps| place_of(&plane, steps));
    let mut twice = false;
    if let Some(last) = &last {
        let between = changed_between(&plane, img, last, &mut map);
        signs.extend(between.0);
        twice = between.1;
    }
    let small = fast_downscale(img, 1000);
    let text = lines_in(&darkness(&small), small.width, small.height);
    let lines = Lines { text, kx: w as f64, ky: h as f64, w: small.width as f64, h: small.height as f64 };
    signs.extend(too_clean(&plane, &lines, &mut map));
    if !is_drawn(img) {
        let grainy = grain.level >= 0.8;
        let mut by_grain = if grainy { painted(&plane, &grain) } else { Vec::new() };
        let mut pieces = copied_print(&plane);
        if grainy {
            pieces.extend(copies(&plane, &grain));
        }
        for c in pieces {
            let score = clamp(0.5 + c.blocks / 80.0, 0.0, 0.92);
            by_grain.push(Sign { at: c.a, reason: Reason::Copied, score, twin: Some(c.b) });
            by_grain.push(Sign { at: c.b, reason: Reason::Copied, score, twin: Some(c.a) });
        }
        let written = added_text(img, &lines);
        if by_grain.is_empty() || of_screen(img) {
            by_grain.clear();
        }
        for s in by_grain.into_iter().chain(written) {
            map.mark(&s.at, 255.0 * s.score);
            signs.push(s);
        }
    }
    Traces { regions: joined(signs), map: map.at, twice, steps: lattice.map(|l| l.steps) }
}

/// A photo of a screen: its pixels make a pattern that repeats itself and hides the real grain. Only the page is asked, because the wood of
/// a table is a pattern too.
fn of_screen(img: &Image) -> bool {
    let page = detect(img, &detect::Options { side: 640, least: 0.1, area: 0.06, expect: detect::Kind::Page, whole: true });
    let page = page.filter(|p| !p.whole).map_or(Cow::Borrowed(img), |p| {
        let (_, w, h) = page_size(p.quad, img.width, img.height);
        warp_perspective(img, p.quad, w, h, false).map_or(Cow::Borrowed(img), Cow::Owned)
    });
    moire::analyze(&page, &moire::measuring_copy(&page), 8, &|| estimate_paper(&page).photo.is_some()).score >= 0.5
}

/// A group of cells: its box (in cells), and how many there are.
struct Group {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    n: usize,
}

/// Groups of cells that are close together, of at least `least`.
fn groups(hot: &Grid<bool>, least: usize) -> Vec<Group> {
    let (cols, rows) = (hot.cols, hot.rows);
    // cells with company, joined over gaps of one
    let mut near = vec![0u8; cols * rows];
    for i in (0..cols * rows).filter(|&i| hot.at[i]) {
        let (x, y) = (i % cols, i / cols);
        let (across, down) = (x.saturating_sub(1)..(x + 2).min(cols), y.saturating_sub(1)..(y + 2).min(rows));
        let n: usize = down.clone().map(|v| hot.at[v * cols..][across.clone()].iter().filter(|v| **v).count()).sum();
        if n >= 3 {
            down.for_each(|v| near[v * cols..][across.clone()].fill(1));
        }
    }
    let parts = connected_runs(&near, cols, rows, true);
    let mut boxes = vec![[cols, rows, 0, 0, 0]; parts.count + 1];
    for (l, y, from, to) in parts.iter() {
        for x in (from..to).filter(|x| hot.at[y * cols + x]) {
            let [x0, y0, x1, y1, n] = boxes[l];
            boxes[l] = [x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1), n + 1];
        }
    }
    let group = |&[x, y, u, v, n]: &[usize; 5]| {
        let enough = n >= least && n as f64 >= 0.25 * (u - x) as f64 * (v - y) as f64;
        enough.then(|| Group { x, y, w: u - x, h: v - y, n })
    };
    boxes[1..].iter().filter_map(group).collect()
}

/// Made by a computer (a screenshot, a rendered page), or cleaned to white: a good part of the blocks is exactly one of two colours. In
/// photos next to none are, whatever they show.
fn is_drawn(img: &Image) -> bool {
    let w = img.width;
    let (cols, rows) = (w >> 3, img.height >> 3);
    let plain = |k: usize| {
        let from = 8 * (k / cols * w + k % cols);
        let v = img.px[from];
        (0..8).all(|y| img.px[from + y * w..][..8].iter().all(|&p| p == v)).then_some(v)
    };
    let mut plain: Vec<u32> = (0..cols * rows).filter_map(plain).collect();
    sort::integers(&mut plain);
    let mut often: Vec<u32> = plain.chunk_by(|a, b| a == b).map(|same| same.len() as u32).collect();
    sort::integers(&mut often);
    f64::from(often.iter().rev().take(2).sum::<u32>()) > 0.13 * cols as f64 * rows as f64
}

/// Places that were rounded only once in a picture that was saved as a JPEG twice: changed in between, as when a photo is opened in an editor
/// and saved again. This shows if the second saving was about as fine as the first or finer; a coarser one wipes it out. Also whether it was
/// saved twice at all.
fn changed_between(p: &Plane, img: &Image, last: &Place, map: &mut Map) -> (Vec<Sign>, bool) {
    let kind = kinds(img, last);
    let said = saved_twice(p, last, &kind);
    let (cols, rows) = (kind.cols, kind.rows);
    let (mut telling, mut all) = (0u32, 0.0);
    let odd = said.iter().map(|s| {
        // (every block has its price, so that a patch keeps to where the signs are)
        if s.once >= 0.0 {
            return -0.02;
        }
        telling += 1;
        all += s.score as f64;
        (-s.score as f64 - 0.4) as f32
    });
    let odd: Vec<f32> = odd.collect();
    let mut odd = Grid { cols, rows, at: odd };
    let twice = telling >= 300 && all > telling as f64;
    let mut signs = Vec::new();
    for _ in 0..6 {
        if telling < 150 {
            break;
        }
        let patch = largest_sum(&odd, 40);
        if patch.sum < 40.0 {
            break;
        }
        let (mut n, mut sum, mut usual) = (0u32, 0.0, 0.0);
        for y in patch.y..patch.y + patch.h {
            for i in y * cols + patch.x..y * cols + patch.x + patch.w {
                let Said { score, once } = said[i];
                if once < 0.0 {
                    n += 1;
                    sum += score as f64;
                    usual += once as f64;
                }
                odd.at[i] = -1.0;
            }
        }
        // chance adds up over large areas, but not to what blocks rounded once are really like
        let share = if patch.sum > 1000.0 { 0.6 } else { 0.8 };
        if patch.h < 2 || n < 8 || usual > -0.4 * n as f64 || sum < 3.2 * usual || sum > share * usual {
            continue;
        }
        let at = cells(last.x, last.y, patch.x, patch.y, patch.w, patch.h);
        signs.push(Sign { at, reason: Reason::Compression, score: clamp(0.5 + patch.sum / 400.0, 0.0, 0.95), twin: None });
    }
    if signs.is_empty() {
        return (signs, twice);
    }
    // In a picture that was only saved twice the rule holds everywhere alike. Where it comes and goes, the picture was worked on as a whole
    // (shadows evened out, say), and no single place stands out
    const SIDE: usize = 12;
    let mut tiles = Vec::new();
    for r in (0..rows).step_by(SIDE) {
        for c in (0..cols).step_by(SIDE) {
            let (mut n, mut sum, mut usual) = (0, 0.0, 0.0);
            for y in r..(r + SIDE).min(rows) {
                for i in y * cols + c..y * cols + (c + SIDE).min(cols) {
                    if said[i].once >= 0.0 || odd.at[i] == -1.0 {
                        continue;
                    }
                    n += 1;
                    sum += said[i].score as f64;
                    usual -= said[i].once as f64;
                }
            }
            if n >= 40 {
                tiles.push(sum / usual);
            }
        }
    }
    sort::numbers(&mut tiles);
    if tiles.len() >= 40 && tiles[tiles.len() / 20] < 0.42 * tiles[tiles.len() >> 1] {
        return (Vec::new(), false);
    }
    for s in &signs {
        map.mark(&s.at, 255.0 * s.score);
    }
    (signs, twice)
}

/// A rectangle of cells of a grid that begins at (x0, y0).
fn cells(x0: usize, y0: usize, x: usize, y: usize, w: usize, h: usize) -> Rect {
    Rect { x: (x0 + 8 * x) as i32, y: (y0 + 8 * y) as i32, w: 8 * w as i32, h: 8 * h as i32 }
}

/// What each block of the last saving can tell.
fn kinds(img: &Image, last: &Place) -> Grid<Kind> {
    let w = img.width;
    let (cols, rows) = ((w - last.x) >> 3, (img.height - last.y) >> 3);
    let kind_of = |k: usize| {
        let from = (last.y + k / cols * 8) * w + last.x + k % cols * 8;
        let colours = (0..8).flat_map(|y| &img.px[from + y * w..][..8]).map(|&p| {
            let (r, g, b) = (red(p), green(p), blue(p));
            (r.max(g).max(b), r.min(g).min(b))
        });
        if colours.clone().all(|(hi, lo)| hi <= 252 && lo >= 3) {
            return Kind::Open;
        }
        // white and black only lose their ripples; what a cut off colour was before is not known
        let lost = |(hi, lo): (u32, u32)| if hi > 252 { lo < 200 } else { lo < 3 && hi > 60 };
        if colours.clone().any(lost) {
            Kind::LeftOut
        } else if colours.map(|(hi, lo)| hi - lo).max() > Some(24) {
            Kind::CutColour
        } else {
            Kind::Cut
        }
    };
    let first: Vec<Kind> = (0..cols * rows).map(kind_of).collect();
    // (colour is stored at half the resolution and runs over into the blocks around)
    let spread = |k: usize| {
        let (c, r) = (k % cols, k / cols);
        let across = c.saturating_sub(2)..(c + 3).min(cols);
        let beside = || (r.saturating_sub(2)..(r + 3).min(rows)).any(|v| first[v * cols..][across.clone()].contains(&Kind::LeftOut));
        if matches!(first[k], Kind::Cut | Kind::CutColour) && beside() { Kind::LeftOut } else { first[k] }
    };
    Grid { cols, rows, at: (0..cols * rows).map(spread).collect() }
}

/// Blocks that were not there when the picture was saved as a JPEG.
fn strangers(p: &Plane, img: &Image, lattice: &Lattice, map: &mut Map) -> Vec<Sign> {
    let score = agreement(p, img, lattice);
    let hot = Grid { cols: score.cols, rows: score.rows, at: score.at.iter().map(|&s| s < -2.0).collect::<Vec<bool>>() };
    let (n, all) = (hot.at.iter().filter(|v| **v).count(), hot.at.len());
    if n as f64 > 0.4 * all as f64 {
        return Vec::new(); // (put together from several pictures: no "rest" to compare with)
    }
    let sign = |g: Group| {
        // among chance hits all over the picture a group has to be larger to mean something
        let usual = (n - g.n) as f64 / all as f64;
        let score = clamp((g.n as f64 - 5.0) / 14.0, 0.1, 0.95) * clamp(1.2 - 40.0 * usual, 0.3, 1.0);
        for y in g.y..g.y + g.h {
            for x in (g.x..g.x + g.w).filter(|x| hot.at[y * hot.cols + x]) {
                map.mark(&cells(lattice.x, lattice.y, x, y, 1, 1), 255.0 * score);
            }
        }
        Sign { at: cells(lattice.x, lattice.y, g.x, g.y, g.w, g.h), reason: Reason::Compression, score, twin: None }
    };
    groups(&hot, 7).into_iter().map(sign).collect()
}

/// The text of a picture on a copy of w × h; kx × ky: the size of the picture itself.
struct Lines {
    text: Text,
    kx: f64,
    ky: f64,
    w: f64,
    h: f64,
}

/// Print on white paper without the ripples that saving as JPEG leaves around all the other print. (On pure white the values are cut off at
/// 255, so the lattice above can't be used there.) Judged on short stretches of the text lines; straight edges of tables and codes have few
/// ripples anyway.
fn too_clean(p: &Plane, lines: &Lines, map: &mut Map) -> Vec<Sign> {
    let (w, px) = (p.w, &p.px);
    let (cols, rows) = (w >> 3, p.h >> 3);
    let mut ripple = vec![-1f32; cols * rows];
    let mut print = vec![false; cols * rows];
    let mut some = Vec::new();
    for r in 1..rows.saturating_sub(1) {
        for c in 1..cols.saturating_sub(1) {
            let (mut edge, mut white, mut sum) = (0, 0, 0.0);
            for y in 8 * r..8 * r + 8 {
                for i in y * w + 8 * c..y * w + 8 * c + 8 {
                    let [m, l, q, u, d] = [px[i], px[i - 1], px[i + 1], px[i - w], px[i + w]].map(f64::from);
                    if (q - l).abs() > 60.0 || (d - u).abs() > 60.0 {
                        edge += 1;
                        continue;
                    }
                    let lo = m.min(l).min(q).min(u).min(d);
                    if lo < 215.0 {
                        continue;
                    }
                    white += 1;
                    sum += m.max(l).max(q).max(u).max(d) - lo;
                }
            }
            print[r * cols + c] = edge >= 4;
            if edge >= 10 && white >= 8 {
                let mean = sum / white as f64;
                ripple[r * cols + c] = mean as f32;
                some.push(mean);
            }
        }
    }
    if some.len() < 400 {
        return Vec::new();
    }
    sort::numbers(&mut some);
    let (low, usual) = (some[some.len() / 10], some[some.len() >> 1]);
    if low < 1.0 {
        return Vec::new(); // (never saved as a JPEG, or hardly compressed)
    }
    let half = (0.75 * lines.text.size * lines.ky) / lines.h / 8.0;
    let span = (round(5.0 * half) as i32).max(10);
    let mut out = Vec::new();
    for o in &lines.text.words {
        let from = (((o.left * lines.kx) / lines.w / 8.0).floor() as i32).max(0);
        let to = (((o.right * lines.kx) / lines.w / 8.0).ceil() as i32).min(cols as i32);
        let mid = (o.y * lines.ky) / lines.h / 8.0;
        let top = ((mid - half).floor() as i32).max(1);
        let end = ((mid + half).ceil() as i32).min(rows as i32 - 1);
        let mut a = from;
        while a == from || a + span <= to + 1 {
            let (at, b) = (a, to.min(a + span));
            a += 3;
            let across = at as usize..b.max(at) as usize;
            let (mut n, mut few, mut sum) = (0u32, 0u32, 0.0);
            for r in top..end {
                for &v in ripple[r as usize * cols..][across.clone()].iter().filter(|v| **v >= 0.0) {
                    n += 1;
                    sum += v as f64;
                    few += u32::from((v as f64) < low);
                }
            }
            let (n, few, size) = (n as f64, few as f64, (b - at) as f64);
            // (print above and below without a gap: no line of text but a code or a picture)
            let gapless = |r: i32| print[r as usize * cols..][across.clone()].iter().filter(|v| **v).count() as f64 > 0.4 * size;
            if n < 22.0 || few < 0.62 * n || sum > 0.57 * usual * n || (gapless(top - 1) && gapless(end)) {
                continue;
            }
            if b - at < span && (few < 0.85 * n || sum > 0.35 * usual * n) {
                continue; // (short: a symbol of straight lines has few as well)
            }
            let score = clamp(0.45 + 0.7 * (few / n - 0.62) + 0.6 * (0.57 - sum / n / usual), 0.0, 0.85);
            let at = Rect { x: 8 * at, y: 8 * top, w: 8 * (b - at), h: 8 * (end - top) };
            map.mark(&at, 255.0 * score);
            out.push(Sign { at, reason: Reason::Compression, score, twin: None });
        }
    }
    out
}

/// Areas as smooth as only a brush makes them, in a picture that has grain everywhere else.
fn painted(p: &Plane, grain: &Grain) -> Vec<Sign> {
    let (w, px) = (p.w, &p.px);
    let (cols, rows) = (w >> 3, p.h >> 3);
    let (mut even, mut n) = (0u32, 0u32);
    let hot = (0..cols * rows).map(|k| {
        let from = 8 * (k / cols * w + k % cols);
        let (mut fine, mut sum, mut most) = (0.0, 0.0, 0.0f64);
        for i in (1..8).flat_map(|y| from + y * w + 1..from + y * w + 8) {
            let d = (px[i] as f64 - px[i - 1] as f64 - px[i - w] as f64 + px[i - w - 1] as f64).abs();
            fine += d;
            most = most.max(d);
            sum += px[i] as f64;
        }
        let mean = sum / 49.0;
        let s = grain.at(mean);
        if !(8.0..=247.0).contains(&mean) || most > 10.0 * s + 4.0 {
            return false; // (burnt out, black, or print)
        }
        even += 1;
        let smooth = fine / 49.0 < 0.12 * s;
        n += u32::from(smooth);
        smooth
    });
    let hot = Grid { cols, rows, at: hot.collect() };
    if even < 200 || n as f64 > 0.02 * even as f64 {
        return Vec::new(); // (smooth places are nothing unusual here)
    }
    let solid = |g: &Group| g.w >= 3 && g.h >= 3 && g.n as f64 >= 0.55 * g.w as f64 * g.h as f64;
    let sign = |g: Group| {
        let score = clamp(0.35 + g.n as f64 / 120.0, 0.0, 0.75);
        Sign { at: cells(0, 0, g.x, g.y, g.w, g.h), reason: Reason::Painted, score, twin: None }
    };
    groups(&hot, 16).into_iter().filter(solid).map(sign).collect()
}

/// Words that are blacker and sharper than the camera made any other print on the page.
fn added_text(img: &Image, lines: &Lines) -> Vec<Sign> {
    let (w, h) = (img.width, img.height);
    let model = estimate_paper(img);
    if model.paper_fraction < 0.3 {
        return Vec::new();
    }
    let gain = paper_gain(&model, 1.0);
    let mut divider = Divider::new(img, &gain);
    let mut row = vec![0u32; w];
    let mut light = Vec::with_capacity(w * h);
    for y in 0..h {
        if y % divider.group == 0 {
            divider.prepare(y, 0, w);
        }
        divider.pixels(y, 0, &mut row);
        light.extend(row.iter().map(|&p| luma8(p)));
    }
    let (kx, ky) = (lines.kx / lines.w, lines.ky / lines.h);
    let half = 0.75 * lines.text.size * ky;
    struct Print {
        at: Rect,
        tone: f64,
        edge: f64,
    }
    let mut words: Vec<Print> = Vec::new();
    for o in &lines.text.words {
        let x0 = (round(o.left * kx) as i32).max(1);
        let x1 = (round(o.right * kx) as i32).min(w as i32 - 2);
        let y0 = (round(o.y * ky - half) as i32).max(1);
        let y1 = (round(o.y * ky + half) as i32).min(h as i32 - 2);
        let (mut dark, mut steep) = ([0u32; 256], [0u32; 256]);
        let mut n = 0u32;
        for y in y0..y1 {
            for i in (y as usize * w + x0 as usize)..(y as usize * w).saturating_add_signed(x1.max(x0) as isize) {
                let d = 255 - light[i];
                if d < 50 {
                    continue;
                }
                dark[d as usize] += 1;
                steep[light[i + 1].abs_diff(light[i - 1]).max(light[i + w].abs_diff(light[i - w])) as usize] += 1;
                n += 1;
            }
        }
        if n < 80 {
            continue;
        }
        let top = |hist: &[u32; 256]| {
            let mut left = 0.1 * n as f64;
            let above = hist[1..].iter().rev().take_while(|n| {
                left -= **n as f64;
                left > 0.0
            });
            255.0 - above.count() as f64
        };
        let tone = top(&dark);
        words.push(Print { at: Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, tone, edge: top(&steep) / 2.0 / tone });
    }
    if words.len() < 12 {
        return Vec::new();
    }
    let sorted = |of: fn(&Print) -> f64| {
        let mut all: Vec<f64> = words.iter().map(of).collect();
        sort::numbers(&mut all);
        all
    };
    let (tones, edges) = (sorted(|o| o.tone), sorted(|o| o.edge));
    // among the others
    let at = |all: &[f64], own: f64, q: f64| {
        let i = (q * (all.len() - 2) as f64) as usize;
        all[if all[i] < own { i } else { i + 1 }]
    };
    let mut out = Vec::new();
    let mut other = 0;
    for o in &words {
        let high = at(&edges, o.edge, 0.95);
        let more = (o.edge - high) / (high - at(&edges, o.edge, 0.5) + 0.012);
        if o.edge < 0.46 || more < 0.45 || o.tone < at(&tones, o.tone, 0.97) {
            continue;
        }
        let darkest = at(&tones, o.tone, 0.95);
        let darker = (o.tone - darkest) / (darkest - at(&tones, o.tone, 0.5) + 8.0);
        other += 1;
        let score = (0.25 + 0.2 * more + 0.2 * darker).min(0.7);
        if score >= 0.45 {
            out.push(Sign { at: o.at, reason: Reason::Text, score, twin: None }); // (print of one page differs that much by itself)
        }
    }
    if other as f64 > 0.15 * words.len() as f64 { Vec::new() } else { out } // (two kinds of print, as in a form filled in by machine)
}

/// Signs at the same place support each other.
fn joined(mut signs: Vec<Sign>) -> Vec<Region> {
    sort::down_by(&mut signs, |s| s.score);
    let mut out: Vec<Region> = Vec::new();
    for s in signs {
        let Some(hit) = out.iter_mut().find(|r| r.at.meets(&s.at)) else {
            out.push(Region { at: s.at, reasons: vec![s.reason], score: s.score, twin: s.twin });
            continue;
        };
        hit.at = hit.at.with(&s.at);
        if !hit.reasons.contains(&s.reason) {
            hit.reasons.push(s.reason);
            hit.score = 1.0 - (1.0 - hit.score) * (1.0 - 0.7 * s.score);
        }
        hit.twin = hit.twin.or(s.twin);
    }
    sort::down_by(&mut out, |r| r.score);
    out
}
