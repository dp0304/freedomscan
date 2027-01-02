//! One curved page laid flat (彎曲矯正): a book page that dives into the spine, a receipt that rolls up, a letter that still has its folds,
//! a sheet bent both ways.
//!
//! Paper bends in one direction at a time, and each direction leaves its own trace. Curved from left to right, the text lines bow: that is
//! `dewarp`. Curved from top to bottom, the lines stay straight, but what comes closer to the camera gets wider: text margins, the sides of
//! the page and upright table lines bow, and the rows are squeezed where the paper turns away. It is the same model seen from the side, so
//! the same solver takes it, on what stands upright instead of on text lines. Both corrections are put together and the page is resampled
//! once, from the original pixels.
//!
//! It runs on every photographed page, before anybody knows which way is up, and most pages are flat. So the page may lie on its side, and
//! what both directions need (even light, text lines) is found once, on a small copy.
use std::array::from_fn;

use crate::dewarp::{Bend, Curl, Frame, Line, Mark, Text, by_place, edges_in, lines_in, place, plan, trimmed};
use crate::divide::{Divider, paper_gain};
use crate::image::Image;
use crate::num::{byte, clamp, round};
use crate::paper::estimate_paper;
use crate::resample::fast_downscale;
use crate::rules::{Search, strip_for, transposed, vertical_rules};
use crate::sort;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Cut off what is not the page: desk that shows beside a narrower part.
    pub crop: bool,
    /// Bends smaller than this stay, in pixels. None: 0.15 % of the longer side, at least 2.
    pub least: Option<f64>,
    /// Focal length of the camera in pixels. None: the longer side of the page.
    pub focal: Option<f64>,
}

/// A page that was bent.
pub struct Flat {
    pub image: Image,
    /// How far lines were bent at most (pixels): lines of text, and margins and sides of the page.
    pub bow: f64,
    pub side_bow: f64,
    pub bend: PageBend,
}

/// What made a bent page flat, free of its size. The page can be laid flat in the same way at another one; measured twice, a bend comes out a
/// little different each time, and what was found on one flat page does not lie in the same place on the other.
pub struct PageBend {
    /// The lines ran from top to bottom: x and y change places in all that follows.
    pub lying: bool,
    /// What was left of the flat page (`trimmed`).
    pub part: Option<[f64; 4]>,
    /// Bent from left to right, and (after that is put right) from top to bottom.
    pub across: Option<BendWay>,
    pub sides: Option<BendWay>,
}

/// One way in which a page was bent. What lies at p along the flat page comes from `at`, and what lies at q across it from a + b · q; all are
/// shares of the page, told for `NODES` places p from one end to the other.
#[derive(Clone, Copy)]
#[repr(C)]
pub struct BendWay {
    /// How far lines were bent at most, as a share of the longer side.
    pub bow: f64,
    /// The flat page, along and across, as shares of the bent one.
    pub long: f64,
    pub wide: f64,
    pub at: [f64; NODES],
    pub a: [f64; NODES],
    pub b: [f64; NODES],
}

/// Places at which a bend is told. Paper bends softly: a line from one to the next is off by less than a tenth of a pixel.
pub const NODES: usize = 65;

/// Size of the copy that is looked at.
const VIEW: usize = 1000;

/// The page as the checks see it: small, evenly lit, paper at 255.
struct Sheet {
    w: usize,
    h: usize,
    luma: Vec<u8>,
    /// The same as darkness: paper at 0.
    dark: Vec<u8>,
    text: Text,
    /// Size of the page itself in pixels.
    width: usize,
    height: usize,
}

impl Sheet {
    fn new(luma: Vec<u8>, w: usize, h: usize, width: usize, height: usize) -> Self {
        let dark: Vec<u8> = luma.iter().map(|v| 255 - v).collect();
        let text = lines_in(&dark, w, h);
        Self { w, h, luma, dark, text, width, height }
    }
}

/// Lays a page flat; None when it is (or is no page). `drawn`: the same page, pixel for pixel, as it is to be drawn: the bend is told from
/// the page as it was photographed, where the sides of the paper stand out against the table.
pub fn flatten_page(img: &Image, drawn: &Image, o: &Options) -> Option<Flat> {
    let (width, height) = (img.width, img.height);
    let least = o.least.unwrap_or_else(|| (0.0015 * img.long_side() as f64).max(2.0));
    let bend = Bend { least, focal: o.focal, below: None, arc: true, crop: o.crop };
    // judged on an evenly lit copy: the edge of a shadow is not the side of the page
    let copy = fast_downscale(img, VIEW);
    let paper = estimate_paper(&copy);
    if paper.paper_fraction < 0.15 {
        return None; // (a picture, no page)
    }
    let (w, h) = (copy.width, copy.height);
    let mut luma = vec![0u8; w * h];
    Divider::new(&copy, &paper_gain(&paper, 1.0)).page(Some(&mut luma));
    // A page may lie on its side (nobody has said yet which way is up), and Chinese and Japanese may run from top to bottom. Then x and y
    // change places, here and when the page is resampled.
    let lying = lines_run_down(&luma, w, h);
    let page = if lying { Sheet::new(transposed(&luma, w, h), h, w, height, width) } else { Sheet::new(luma, w, h, width, height) };
    let across = row_curl(&page, &bend);
    let sides = match &across {
        Some(curl) => side_curl(&straightened(&page, curl), &bend),
        None => side_curl(&page, &bend),
    };
    if across.is_none() && sides.is_none() {
        return None;
    }
    let mut image = resampled(drawn, across.as_ref().map(FlatMap::from), sides.as_ref().map(FlatMap::from), lying);
    let mut part = None;
    if o.crop {
        let (left, of) = trimmed(image, None);
        image = left;
        part = Some(of.map(short));
    }
    let bow = |curl: &Option<Curl>| curl.as_ref().map_or(0.0, |c| c.bow);
    let (long, wide) = if lying { (height, width) } else { (width, height) };
    let (rows, columns) = across.as_ref().map_or((wide, long), |c| (c.height, c.width));
    let bend = PageBend {
        lying,
        part,
        across: across.as_ref().map(|c| BendWay::of(c, long, wide, img.long_side())),
        sides: sides.as_ref().map(|c| BendWay::of(c, rows, columns, img.long_side())),
    };
    Some(Flat { image, bow: bow(&across), side_bow: bow(&sides), bend })
}

/// A page whose bend is known, laid flat.
pub fn lay_flat(img: &Image, bend: &PageBend) -> Image {
    let (long, wide) = if bend.lying { (img.height, img.width) } else { (img.width, img.height) };
    let across = bend.across.as_ref().map(|way| way.curl(long, wide));
    let (rows, columns) = across.as_ref().map_or((wide, long), |c| (c.height, c.width));
    let sides = bend.sides.as_ref().map(|way| way.curl(rows, columns));
    let image = resampled(img, across.as_ref().map(FlatMap::from), sides.as_ref().map(FlatMap::from), bend.lying);
    if bend.part.is_some() { trimmed(image, bend.part).0 } else { image }
}

fn short(v: f64) -> f64 {
    round(v * 1e5) / 1e5
}

impl BendWay {
    /// A curl of a page `long` × `wide` pixels (along and across), as shares of it.
    fn of(c: &Curl, long: usize, wide: usize, side: usize) -> Self {
        // (between two columns, and half a column on beyond the first and the last)
        let there = |v: &[f32], k: usize| {
            let q = (k as f64 / (NODES - 1) as f64) * c.width as f64 - 0.5;
            let i = clamp(q.floor(), 0.0, c.width.saturating_sub(2) as f64) as usize;
            let j = (i + 1).min(c.width - 1);
            v[i] as f64 + (v[j] as f64 - v[i] as f64) * (q - i as f64)
        };
        let (along, across) = (long as f64, wide as f64);
        Self {
            bow: short(c.bow / side as f64),
            long: short(c.width as f64 / along),
            wide: short(c.height as f64 / across),
            at: from_fn(|k| short(there(&c.x, k) / along)),
            a: from_fn(|k| short(there(&c.a, k) / across)),
            b: from_fn(|k| short((there(&c.b, k) * c.height as f64) / across)),
        }
    }

    /// The same bend on a page `long` × `wide` pixels.
    fn curl(&self, long: usize, wide: usize) -> Known {
        let (along, across) = (long as f64, wide as f64);
        let (width, height) = (round(self.long * along).max(1.0) as usize, round(self.wide * across).max(1.0) as usize);
        let (mut x, mut a, mut b) = (Vec::with_capacity(width), Vec::with_capacity(width), Vec::with_capacity(width));
        for i in 0..width {
            let q = ((i as f64 + 0.5) / width as f64) * (NODES - 1) as f64;
            let k = (q as usize).min(NODES - 2);
            let there = |v: &[f64; NODES]| v[k] + (v[k + 1] - v[k]) * (q - k as f64);
            x.push((there(&self.at) * along) as f32);
            a.push((there(&self.a) * across) as f32);
            b.push(((there(&self.b) * across) / height as f64) as f32);
        }
        Known { width, height, x, a, b }
    }
}

/// A bend at the size of a page.
struct Known {
    width: usize,
    height: usize,
    x: Vec<f32>,
    a: Vec<f32>,
    b: Vec<f32>,
}

/// Where each column of a flat page comes from (see `Curl`), and its size.
#[derive(Clone, Copy)]
struct FlatMap<'a> {
    width: usize,
    height: usize,
    x: &'a [f32],
    a: &'a [f32],
    b: &'a [f32],
}

impl<'a> From<&'a Curl> for FlatMap<'a> {
    fn from(c: &'a Curl) -> Self {
        Self { width: c.width, height: c.height, x: &c.x, a: &c.a, b: &c.b }
    }
}

impl<'a> From<&'a Known> for FlatMap<'a> {
    fn from(c: &'a Known) -> Self {
        Self { width: c.width, height: c.height, x: &c.x, a: &c.a, b: &c.b }
    }
}

/// Parts of the page in which the direction of the writing is judged: 4 cells of 25 pixels, one every cell.
const CELL: usize = 25;
const PART: usize = 4;

/// Whether lines of writing run from top to bottom. Across the lines ink and gaps take turns, along them it is even: so in most parts of
/// the page either the sums over its rows change more, or those over its columns.
fn lines_run_down(luma: &[u8], w: usize, h: usize) -> bool {
    let (cols, rows) = (w / CELL, h / CELL);
    // the ink in each row from the left up to each cell, in each column from the top, and in each cell
    let mut left = vec![0i32; h * (cols + 1)];
    let mut above = vec![0i32; (rows + 1) * w];
    let mut cells = vec![0i32; rows * cols];
    for y in 0..rows * CELL {
        let r = y / CELL;
        let line = &luma[y * w..][..cols * CELL];
        let sums = &mut left[y * (cols + 1)..][..cols + 1];
        let columns = &mut above[(r + 1) * w..][..cols * CELL];
        for (q, (part, columns)) in line.as_chunks::<CELL>().0.iter().zip(columns.as_chunks_mut::<CELL>().0).enumerate() {
            let mut s = 0;
            for (&v, column) in part.iter().zip(columns) {
                let ink = if v > 165 { 255 - v as i32 } else { 90 }; // (a picture or a bar counts no more than text)
                s += ink;
                *column += ink;
            }
            sums[q + 1] = sums[q] + s;
            cells[r * cols + q] += s;
        }
    }
    for i in w..above.len() {
        above[i] += above[i - w];
    }
    // ink is compared over the distance from a line of writing to the gap beside it
    let lag = round(0.008 * w.max(h) as f64).max(2.0) as usize;
    let (mut votes, mut parts) = (0.0, 0.0);
    for r in 0..(rows + 1).saturating_sub(PART) {
        for q in 0..(cols + 1).saturating_sub(PART) {
            let ink: i32 = (r..r + PART).map(|v| cells[v * cols + q..][..PART].iter().sum::<i32>()).sum();
            let ink = ink as f64 / (PART * CELL * PART * CELL) as f64;
            if !(2.5..=55.0).contains(&ink) {
                continue; // (blank, or a picture)
            }
            let at = r * CELL * (cols + 1) + q;
            let across = changes(&left, at, at + PART, cols + 1, lag);
            let down = changes(&above, r * w + q * CELL, (r + PART) * w + q * CELL, 1, lag);
            votes += (across - down) / (across + down + 1.0);
            parts += 1.0;
        }
    }
    parts > 0.0 && votes < -0.05 * parts
}

/// How much the sums between a and b (both moving on by `step`) change from one to the `lag`th next, over the width of a part.
fn changes(sums: &[i32], a: usize, b: usize, step: usize, lag: usize) -> f64 {
    let far = lag * step;
    let mut s = 0i64;
    for k in 0..(CELL * PART).saturating_sub(lag) {
        let (a, b) = (a + k * step, b + k * step);
        let d = (sums[b + far] - sums[a + far] - sums[b] + sums[a]) as i64;
        s += d * d;
    }
    s as f64
}

/// Bend from left to right, from the lines of text and the upper and lower side of the page.
fn row_curl(sheet: &Sheet, o: &Bend) -> Option<Curl> {
    let &Sheet { w, h, width, height, ref luma, ref text, .. } = sheet;
    if text.lines.len() < 3 {
        return None;
    }
    let edges = edges_in(luma, w, h, text.size);
    let frame = Frame { width, height, w, h, sx: w as f64 / width as f64, sy: h as f64 / height as f64, size: text.size };
    let curl = plan(&text.lines, edges.as_ref(), &frame, 3, o);
    if curl.flat || curl.sure < 0.35 {
        return None;
    }
    // Handwriting wanders and a photo has edges of all kinds, and the model would follow them. On bent paper neighbours bend alike: the odd
    // lines by themselves have to tell the same bend as the even ones.
    let mut all: Vec<&Line> = text.lines.iter().chain(edges.iter().flatten()).collect();
    by_place(&mut all);
    let told = [0, 1].map(|odd| {
        let some: Vec<Line> = all.iter().skip(odd).step_by(2).map(|line| (*line).clone()).collect();
        plan(&some, None, &frame, 2, &Bend { least: 0.0, ..*o })
    });
    let (mut alike, mut size) = (0.0, 0.0);
    for line in all {
        let [a, b] = told.each_ref().map(|curl| moved(line, curl, &frame));
        for (a, b) in a.iter().zip(&b) {
            alike += 2.0 * a * b;
            size += a * a + b * b;
        }
    }
    (alike > 0.72 * size).then_some(curl)
}

/// The small page after the first correction.
fn straightened(page: &Sheet, curl: &Curl) -> Sheet {
    let (sx, sy) = (page.w as f64 / page.width as f64, page.h as f64 / page.height as f64);
    let (cw, ch) = (curl.width as f64, curl.height as f64);
    let k = (VIEW as f64 / cw.max(ch)).min(1.0);
    let (w, h) = (round(cw * k).max(8.0) as usize, round(ch * k).max(8.0) as usize);
    let columns: Vec<(usize, f64, f64)> = (0..w)
        .map(|x| {
            let i = ((((x as f64 + 0.5) * cw) / w as f64) as usize).min(curl.width - 1);
            (clamp((curl.x[i] as f64 * sx).floor(), 0.0, page.w as f64 - 1.0) as usize, curl.a[i] as f64, curl.b[i] as f64)
        })
        .collect();
    let mut out = Vec::with_capacity(w * h);
    for y in 0..h {
        let at = ((y as f64 + 0.5) * ch) / h as f64;
        out.extend(columns.iter().map(|&(u, a, b)| {
            let v = clamp(((a + b * at) * sy).floor(), 0.0, page.h as f64 - 1.0) as usize;
            page.luma[v * page.w + u]
        }));
    }
    Sheet::new(out, w, h, curl.width, curl.height)
}

/// Points one above the other, e.g. the beginnings of lines at one margin.
#[derive(Clone, Copy)]
struct Spot {
    x: f64,
    y: f64,
    /// Number of the word it belongs to.
    word: usize,
}

/// The longest row of spots that stand above each other, as the starts of lines at a margin do; other lines (indented, centred, continued
/// after a gap) are left out. None if there is none worth it.
fn margin_of(spots: &[Spot], size: f64, h: f64) -> Option<Vec<Spot>> {
    if spots.len() < 6 {
        return None;
    }
    let mut p = spots.to_vec();
    sort::by(&mut p, |p| p.y);
    let mut score = vec![1.0; p.len()];
    let mut back = vec![usize::MAX; p.len()];
    let mut end = 0;
    for i in 0..p.len() {
        for j in (0..i).rev() {
            let dy = p[i].y - p[j].y;
            if dy > 0.2 * h {
                break;
            }
            let dx = (p[i].x - p[j].x).abs();
            if dy < 0.4 * size || dx > 0.3 * size + 0.05 * dy.min(5.0 * size) {
                continue;
            }
            let s = score[j] + 1.0 - (0.6 * dx) / size - (0.5 * dy) / h;
            if s > score[i] {
                (score[i], back[i]) = (s, j);
            }
        }
        if score[i] > score[end] {
            end = i;
        }
    }
    let mut row = Vec::new();
    while end != usize::MAX {
        row.push(p[end]);
        end = back[end];
    }
    row.reverse();
    // the ends decide about the bend: a centred last line that begins near the margin is not part of it
    for _ in 0..2 {
        let mut from = 0;
        while row.len() - from > 5 {
            let [a, b, c, d] = [row[from], row[from + 1], row[from + 2], row[from + 3]];
            let dy = (b.y + c.y) / 2.0 - d.y;
            let slope = clamp(((b.x + c.x) / 2.0 - d.x) / if dy == 0.0 { 1.0 } else { dy }, -0.06, 0.06);
            if (a.x - b.x - slope * (a.y - b.y)).abs() < 0.35 * size + 0.02 * (a.y - b.y).abs() {
                break;
            }
            from += 1;
        }
        row.drain(..from);
        row.reverse();
    }
    let n = row.len();
    let span = row[n - 1].y - row[0].y;
    if n < 6 || span < 0.45 * h || span / (n as f64 - 1.0) > 0.07 * h {
        return None;
    }
    // ragged: words that happen to begin near each other
    let rough = row.windows(3).fold(0.0, |s, p| s + (p[1].x - (p[0].x + p[2].x) / 2.0).abs());
    (rough / (n as f64 - 2.0) < 0.14 * size).then_some(row)
}

/// Bend from top to bottom, as a transposed curl; None when there is none or it can't be told.
fn side_curl(sheet: &Sheet, o: &Bend) -> Option<Curl> {
    let &Sheet { w, h, width, height, ref luma, ref dark, ref text } = sheet;
    let (fw, fh) = (w as f64, h as f64);
    let size = if text.size == 0.0 { 10.0 } else { text.size };
    // upright lines, for a solver that works along x
    let mut lines: Vec<Line> = Vec::new();
    for right in [false, true] {
        let mut spots: Vec<Spot> =
            text.words.iter().enumerate().map(|(word, o)| Spot { x: if right { o.right } else { o.left }, y: o.y, word }).collect();
        for _ in 0..2 {
            let Some(margin) = margin_of(&spots, size, fh) else { break };
            spots.retain(|s| margin.iter().all(|m| m.word != s.word));
            // (few points, each worth more than one of an edge)
            lines.push(margin.iter().map(|s| Mark { x: s.y, y: s.x, weight: 2.0 }).collect());
        }
    }
    for r in vertical_rules(dark, w, h, Search { level: 40, strip: strip_for(VIEW), most: 6.0 }) {
        if ((r.to - r.from) as f64) < 0.3 * fh || r.centre.len() < 6 {
            continue;
        }
        let at = r.centre[r.centre.len() / 2] as f64;
        if at < 0.03 * fw || at > 0.97 * fw {
            continue; // (desk along the side of the page)
        }
        lines.push(
            r.centre.iter().enumerate().map(|(k, &x)| Mark { x: r.first + k as f64 * r.step, y: x as f64 + 0.5, weight: 1.5 }).collect(),
        );
    }
    // the sides of the page against the desk
    let edges = edges_in(&transposed(luma, w, h), h, w, size);
    let all: Vec<&Line> = lines.iter().chain(edges.iter().flatten()).collect();
    if all.len() < 2 {
        return None;
    }
    // two margins side by side say little about how the width changes
    let places = || all.iter().map(|line| place(line));
    if places().fold(f64::NEG_INFINITY, f64::max) - places().fold(f64::INFINITY, f64::min) < 0.3 * fw {
        return None;
    }
    let frame = Frame { width: height, height: width, w: h, h: w, sx: fh / height as f64, sy: fw / width as f64, size };
    let curl = plan(&lines, edges.as_ref(), &frame, 2, o);
    if curl.flat || curl.bow < o.least {
        return None;
    }
    // It has to do what it is for: take most of the bend out of these lines, and not of one alone, which may simply be a ragged margin.
    let (mut before, mut after, mut better) = (0.0, 0.0, 0);
    for line in &all {
        let (was, is) = bends(line, &curl, &frame);
        let span = line[line.len() - 1].x - line[0].x;
        before += span * was;
        after += span * is;
        better += usize::from(is < 0.6 * was);
    }
    (better > 1 && after < 0.6 * before).then_some(curl)
}

/// How bent a line is before and after the correction.
fn bends(line: &Line, curl: &Curl, frame: &Frame) -> (f64, f64) {
    let flat: Vec<(f64, f64)> = line
        .iter()
        .map(|p| {
            let (x, y) = flat_place(curl, p.x / frame.sx, p.y / frame.sy);
            (x * frame.sx, y * frame.sy)
        })
        .collect();
    let own: Vec<(f64, f64)> = line.iter().map(|p| (p.x, p.y)).collect();
    let far = |points: &[(f64, f64)]| {
        let rest = straight_rest(points);
        (rest.iter().fold(0.0, |s, q| s + q * q) / rest.len() as f64).sqrt()
    };
    (far(&own), far(&flat))
}

/// What the correction does to each point of a line, but for moving and turning it as a whole.
fn moved(line: &Line, curl: &Curl, frame: &Frame) -> Vec<f64> {
    let by: Vec<(f64, f64)> = line.iter().map(|p| (p.x, flat_place(curl, p.x / frame.sx, p.y / frame.sy).1 * frame.sy - p.y)).collect();
    straight_rest(&by)
}

/// Distances of points from the straight line through them.
fn straight_rest(points: &[(f64, f64)]) -> Vec<f64> {
    let n = points.len() as f64;
    let mx = points.iter().fold(0.0, |s, p| s + p.0) / n;
    let my = points.iter().fold(0.0, |s, p| s + p.1) / n;
    let (mut xx, mut xy) = (0.0, 0.0);
    for (x, y) in points {
        xx += (x - mx) * (x - mx);
        xy += (x - mx) * (y - my);
    }
    let slope = if xx > 0.0 { xy / xx } else { 0.0 };
    points.iter().map(|(x, y)| y - my - slope * (x - mx)).collect()
}

/// Where a point of the bent page comes to lie: along the map and across it.
fn flat_place(c: &Curl, at: f64, across: f64) -> (f64, f64) {
    let (mut lo, mut hi) = (0, c.x.len() - 1);
    while hi - lo > 1 {
        let m = (lo + hi) / 2;
        if c.x[m] as f64 <= at { lo = m } else { hi = m }
    }
    let between = |v: &[f32], t: f64| v[lo] as f64 + (v[hi] as f64 - v[lo] as f64) * t;
    let t = clamp((at - c.x[lo] as f64) / (c.x[hi] as f64 - c.x[lo] as f64).max(1e-6), 0.0, 1.0);
    (lo as f64 + t + 0.5, (across - between(&c.a, t)) / between(&c.b, t))
}

/// Cubic (Catmull-Rom) weights for 64 positions between two pixels, as shares of 2^19: text stays as sharp as it was.
const CUBIC: [[i32; 4]; 65] = {
    let mut out = [[0; 4]; 65];
    let mut k = 0;
    while k <= 64 {
        let (k1, k2, k3) = (k as i32, (k * k) as i32, (k * k * k) as i32);
        out[k] = [-k3 + 128 * k2 - 4096 * k1, 3 * k3 - 320 * k2 + (1 << 19), -3 * k3 + 256 * k2 + 4096 * k1, k3 - 64 * k2];
        k += 1;
    }
    out
};

/// Beside the narrow part of a rolled page there is nothing: its paper is carried on from just inside. The outermost pixel is no good for
/// that, it is half table, and would be drawn out into a line.
const BESIDE: f64 = 3.0;
fn within(v: f64, last: f64) -> f64 {
    if v < 0.0 {
        BESIDE.min(last)
    } else if v > last {
        (last - BESIDE).max(0.0)
    } else {
        v
    }
}

/// The page through both maps: rows first (`sides`), then columns (`across`). `lying`: the maps have x and y changed.
fn resampled(img: &Image, across: Option<FlatMap>, sides: Option<FlatMap>, lying: bool) -> Image {
    let (width, height) = (img.width, img.height);
    let (out_w, out_h) = match (sides, across) {
        (Some(s), _) => (s.height, s.width),
        (None, Some(a)) => (a.width, a.height),
        (None, None) => return img.clone(),
    };
    // where the pixel (u, v) of the flat page comes from
    let from = |u: usize, v: usize| {
        let (mut x, mut y) = (u as f64 + 0.5, v as f64 + 0.5);
        if let Some(s) = sides {
            x = s.a[v] as f64 + s.b[v] as f64 * x;
            y = s.x[v] as f64;
        }
        if let Some(c) = across {
            let q = clamp(x - 0.5, 0.0, c.width as f64 - 1.001);
            let i = q as usize;
            let j = (i + 1).min(c.width - 1);
            let f = q - i as f64;
            let between = |v: &[f32]| v[i] as f64 + (v[j] as f64 - v[i] as f64) * f;
            x = between(c.x);
            y = between(c.a) + between(c.b) * y;
        }
        if lying { (y, x) } else { (x, y) }
    };
    let (last_x, last_y) = (width as f64 - 1.0, height as f64 - 1.0);
    let (columns, rows) = if lying { (out_h, out_w) } else { (out_w, out_h) };
    let mut px = Vec::with_capacity(columns * rows);
    for row in 0..rows {
        px.extend((0..columns).map(|column| {
            let (x, y) = if lying { from(row, column) } else { from(column, row) };
            let (x, y) = (within(x - 0.5, last_x), within(y - 0.5, last_y));
            let (x0, y0) = (x as usize, y as usize);
            let kx = &CUBIC[round((x - x0 as f64) * 64.0) as usize];
            let ky = &CUBIC[round((y - y0 as f64) * 64.0) as usize];
            let mut sum = [0.0; 4];
            for (k, ky) in ky.iter().enumerate() {
                let line = &img.px[(y0 + k).saturating_sub(1).min(height - 1) * width..][..width];
                let four = if x0 > 0 && x0 + 2 < width {
                    [line[x0 - 1], line[x0], line[x0 + 1], line[x0 + 2]]
                } else {
                    [line[x0.saturating_sub(1)], line[x0], line[(x0 + 1).min(width - 1)], line[(x0 + 2).min(width - 1)]]
                };
                let mut along = [0i32; 4];
                for (p, kx) in four.iter().zip(kx) {
                    for (s, v) in along.iter_mut().zip(p.to_le_bytes()) {
                        *s += kx * v as i32;
                    }
                }
                for (s, v) in sum.iter_mut().zip(along) {
                    *s += *ky as f64 * v as f64;
                }
            }
            // (whole numbers up to here: nothing is lost, in whatever order)
            let [r, g, b, _] = sum.map(|v| byte(v / (1u64 << 38) as f64));
            u32::from_le_bytes([r, g, b, 255])
        }));
    }
    Image::new(columns, rows, px)
}
