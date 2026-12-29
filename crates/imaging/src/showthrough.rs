//! Print on the back of thin paper that shows through as faint, blurred, usually mirrored marks: found, and lifted to the paper.
//!
//! What separates it from marks of the front is not darkness (faint pencil is as light as a ghost) but sharpness: light scattered through
//! the paper blurs the back print, so its edges are shallow for its depth. On a copy of at most 1800 px:
//!
//!  1. Dark detail T = closing(Y) − Y; marks start at 4.5 × the median detail (the paper's noise).
//!  2. Edge steepness R = max₅ₓ₅ |∇Y| / max₅ₓ₅ T, relative to the page's own text: the median R at the peaks of its dark marks, per cell of
//!     a 6 × 6 grid (blur varies across a photo). The camera's blur cancels. A page without dark marks has nothing to compare with.
//!  3. Marks (connected light detail above the noise, away from deep ink) are judged as a whole: far less steep than the text, light, the
//!     paper's own colour, not in a picture, no longer than a line of text and no bigger than body text → ghost.
//!  4. The back of a page is one ink behind one paper, so its ghosts are about equally deep all over it. A second look takes that depth as
//!     the limit: what is deeper is ink of the front, whatever its edges look like.
//!  5. Ghosts are lifted to the local background colour, so paper, tints and light stay exactly as they were.
use crate::components::{Runs, connected_runs};
use crate::image::Image;
use crate::looks::pictures_beside;
use crate::morph::{dilate, erode};
use crate::num::{blue, byte, clamp, green, int, luma, pack, red, round};
use crate::paper::PaperModel;
use crate::plane::{Upsampler, binomial_blur8, box_down, luma8, upsample8};
use crate::resample::{channel, fast_downscale};

#[derive(Clone, Copy, Debug)]
pub struct Analysis {
    /// 0 … 1: how much show-through the page has (≥ 0.5: worth removing).
    pub score: f64,
    /// Fraction of the page covered by its marks.
    pub ghosts: f64,
    /// Median edge steepness of the page's text: max |∇| ÷ depth at the peaks of its dark marks, ≈ 0.75 – 0.85 on a crisp photo at any
    /// resolution, ≤ 0.6 with motion or focus blur.
    pub sharpness: f64,
    /// Peaks behind `sharpness`. With too few of them (`least_text`) it is a default, 0.62, and nothing is taken for a ghost.
    pub marks: f64,
}

/// Where the ghosts of a page are.
pub struct GhostMap {
    /// The copy it was measured on.
    small: Image,
    /// Weight of the ghost in each of its pixels.
    ghosts: Vec<u8>,
    /// Radius of the closing.
    r: usize,
    pub analysis: Analysis,
}

const WORK_SIDE: usize = 1800;
/// Cells per long side of the local reference for the steepness of text.
const REF_GRID: f64 = 6.0;
/// Cell size (working px) of the local paper colour.
const PAPER_CELL: usize = 32;
/// How much deeper than the page's typical ghost another one can be (bold print on the back, a thin stroke).
const GHOST_RANGE: f64 = 1.8;
/// And how deep it is at most: a share of the light on the paper (ink takes more than half of it, print of the other side hardly ever a
/// third). Where the paper has less than this share of its usual light, black print is no deeper than a ghost elsewhere, and as soft:
/// nothing is taken for a ghost there.
const GHOST_MOST: f64 = 0.45;
const DARK: f64 = 0.4;
/// Share of the contrast that is left to a ghost in the brightest spot of a reflection.
const VEILED: f64 = 0.4;
/// How deep the marks of the text are that the others are compared with, and those that tell more, on paper of this light and brighter;
/// less light, less depth.
const TEXT_DEPTH: f64 = 40.0;
const DEEP_TEXT: f64 = 100.0;
const BRIGHT: f64 = 180.0;
/// So near the edge (share of the side) nothing counts as text: what is dark there is mostly a rest of the table.
const RIM: f64 = 0.03;

/// Fewer peaks are no text to compare with: a crease, a stain, a stroke of a pen. A line of print has more.
fn least_text(side: usize) -> f64 {
    0.1 * side as f64
}

/// What the marks of a page are judged by, at working resolution.
struct Detail<'a> {
    w: usize,
    h: usize,
    px: &'a [u32],
    /// Dark detail and gradient, and their 5 × 5 maxima.
    t: Vec<u8>,
    tm: Vec<u8>,
    g: Vec<u8>,
    gm: Vec<u8>,
    /// Dark detail above the paper's noise.
    least: i32,
    /// Marks less steep than this share of the text's are taken for ghosts.
    cut: f64,
    /// Steepness of the page's text, by cells of `cs` px, `gw` in a row.
    steepness: Vec<f64>,
    cs: usize,
    gw: usize,
    /// The local paper colour and its luma, by cells of `PAPER_CELL` px, `pw` in a row; its usual luma.
    paper: Vec<[f64; 3]>,
    light: Vec<f64>,
    usual: f64,
    pw: usize,
    /// Weights of its pictures, on a grid of w × h.
    pictures: (Vec<u8>, usize, usize),
}

/// One look at the light marks of a page: what it says of each component of `runs`.
struct LookAt {
    runs: Runs,
    /// 0 … 1: how surely the mark comes from the back.
    ghost: Vec<f32>,
    /// Its deepest pixel.
    depth: Vec<u8>,
    count: Vec<f64>,
    /// Paper cell of its centre.
    cell: Vec<usize>,
    /// Area of the ghosts (px).
    area: f64,
}

/// The bin in the middle of a histogram with that sum.
fn median_bin(hist: &[f64], total: f64) -> usize {
    let mut acc = 0.0;
    for (v, n) in hist.iter().enumerate() {
        acc += n;
        if acc >= total / 2.0 {
            return v;
        }
    }
    255
}

/// Luma smoothed by [1 2 1]² (σ ≈ 0.7): enough to quiet sensor noise, light enough to keep pencil sharp.
fn smooth_luma(img: &Image) -> Vec<u8> {
    let (w, h) = (img.width, img.height);
    let mut line = vec![0u16; w + 2];
    let mut across = vec![0u16; w * h];
    for (from, to) in img.px.chunks_exact(w).zip(across.chunks_exact_mut(w)) {
        for (l, &p) in line[1..].iter_mut().zip(from) {
            *l = luma8(p) as u16;
        }
        line[0] = line[1];
        line[w + 1] = line[w];
        for (t, v) in to.iter_mut().zip(line.windows(3)) {
            *t = v[0] + 2 * v[1] + v[2];
        }
    }
    let mut out = Vec::with_capacity(w * h);
    let row = |y: usize| &across[y * w..(y + 1) * w];
    for y in 0..h {
        let (a, b, c) = (row(y.saturating_sub(1)), row(y), row((y + 1).min(h - 1)));
        out.extend(a.iter().zip(b).zip(c).map(|((a, b), c)| ((a + 2 * b + c + 8) >> 4) as u8));
    }
    out
}

/// A plane's smooth local background level: its closing (radius r) at half the resolution, and that size.
fn close_half(src: &[u8], w: usize, h: usize, r: usize) -> (Vec<u8>, usize, usize) {
    let (half, sw, sh) = box_down(src, w, h, 2);
    let r = (round(r as f64 / 2.0) as usize).max(1);
    (erode(&dilate(&half, sw, r, r), sw, r, r), sw, sh)
}

/// Dark detail: how far each value lies below the closing, which is enlarged bilinearly.
fn dark_detail(luma: &[u8], w: usize, h: usize, r: usize) -> Vec<u8> {
    let (closed, sw, sh) = close_half(luma, w, h, r);
    let mut out = vec![0u8; w * h];
    // the two nearest rows, weighted 3 : 1
    let mut row = vec![0u16; sw + 2];
    for (y, (to, own)) in out.chunks_exact_mut(w).zip(luma.chunks_exact(w)).enumerate() {
        let near = y >> 1;
        let far = if y & 1 == 1 { (near + 1).min(sh - 1) } else { near.saturating_sub(1) };
        for ((t, &a), &b) in row[1..].iter_mut().zip(&closed[near * sw..(near + 1) * sw]).zip(&closed[far * sw..]) {
            *t = 3 * a as u16 + b as u16;
        }
        row[0] = row[1];
        row[sw + 1] = row[sw];
        for ((to, own), v) in to.chunks_mut(2).zip(own.chunks(2)).zip(row.windows(3)) {
            for (k, (to, &own)) in to.iter_mut().zip(own).enumerate() {
                *to = (((3 * v[1] + v[2 * k] + 8) >> 4) as u8).saturating_sub(own);
            }
        }
    }
    out
}

/// The larger of |dx| and |dy| over 2 px (0 on the border).
fn gradient(luma: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    if w < 3 {
        return out;
    }
    for y in 1..h.max(1) - 1 {
        let row = |y: usize| &luma[y * w..(y + 1) * w];
        let (up, here, low) = (row(y - 1), row(y), row(y + 1));
        let to = &mut out[y * w + 1..(y + 1) * w - 1];
        for ((((o, l), r), u), d) in to.iter_mut().zip(here).zip(&here[2..]).zip(&up[1..]).zip(&low[1..]) {
            *o = l.abs_diff(*r).max(u.abs_diff(*d));
        }
    }
    out
}

/// Median of a plane.
fn median_of(plane: &[u8]) -> f64 {
    let hist = crate::channel::histogram(plane, None);
    let mut acc = 0.0;
    for (k, &n) in hist.iter().enumerate() {
        acc += n as f64;
        if acc >= 0.5 * plane.len() as f64 {
            return k as f64;
        }
    }
    255.0
}

/// One look at the marks: connected light detail (T ≥ `least`, away from ink as deep as `limit`, given per paper cell). Decided as a whole:
/// one blurred ghost stroke is shallow everywhere, a pencil character has steep strokes even where its core blurs together; decided pixel
/// by pixel it would be nibbled at. The soft rims of real (deep) text are cut away first (deep ink within 3 px): otherwise a ghost line
/// touching a text line joins its sharp rims and is judged as text. Pictures are not touched either. The second look knows the first one
/// and how deep the ghosts of this page are (`typical`, as a share of the light).
fn look_at(page: &Detail, limit: &[u8], first: Option<(&LookAt, f64)>) -> LookAt {
    let &Detail { w, h, px, ref t, ref tm, ref g, ref gm, pw, .. } = page;
    let n = w * h;
    let side = w.max(h) as f64;
    let least_size = round((n as f64 / 4e6) * 30.0).max(12.0);
    let mut mark = vec![0u8; n];
    for (y, (to, t)) in mark.chunks_exact_mut(w).zip(t.chunks_exact(w)).enumerate() {
        let limits = &limit[y / PAPER_CELL * pw..];
        for ((to, t), &limit) in to.chunks_mut(PAPER_CELL).zip(t.chunks(PAPER_CELL)).zip(limits) {
            for (o, &t) in to.iter_mut().zip(t) {
                *o = u8::from(t as i32 >= limit as i32);
            }
        }
    }
    let near = dilate(&mark, w, 3, 3);
    let (weights, pictures_w, pictures_h) = &page.pictures;
    let mut pictures = Upsampler::new(weights, *pictures_w, *pictures_h, w, h);
    let mut weights = vec![0u8; w];
    for (y, row) in mark.chunks_exact_mut(w).enumerate() {
        for ((o, &t), &near) in row.iter_mut().zip(&t[y * w..]).zip(&near[y * w..]) {
            *o = u8::from(t as i32 >= page.least) & (near ^ 1);
        }
        if pictures.row(y, 0, &mut weights) {
            for (o, &p) in row.iter_mut().zip(&weights) {
                *o &= u8::from(p < 128);
            }
        }
    }
    let runs = connected_runs(&mark, w, h, true);
    #[derive(Clone)]
    struct Mark {
        count: f64,
        steep: f64,
        weight: f64,
        /// Depth-weighted colour.
        rgb: [f64; 3],
        deepest: u8,
        /// First and last column and row.
        from: [i32; 2],
        to: [i32; 2],
        centre: [f64; 2],
    }
    let none =
        Mark { count: 0.0, steep: 0.0, weight: 0.0, rgb: [0.0; 3], deepest: 0, from: [w as i32, h as i32], to: [-1, -1], centre: [0.0; 2] };
    let mut marks = vec![none; runs.count + 1];
    for (k, y, x0, x1) in runs.iter() {
        let m = &mut marks[k];
        let (above, below) = (y.saturating_sub(2), (y + 2).min(h - 1));
        let (mut steep, mut weight) = (0.0, 0.0);
        let mut rgb = [0u64; 3];
        for x in x0..x1 {
            // depth-weighted: a ghost's body outweighs faint rim pixels it may touch
            let i = y * w + x;
            let own = t[i];
            let (mut edge, mut deep) = (gm[i], tm[i]);
            // deep ink nearby: what `near` cuts away is left out of the 5 × 5 maxima (its 7 × 7 squares cannot meet the window without
            // covering one of its corners)
            let (l, r) = (x.saturating_sub(2), (x + 2).min(w - 1));
            if near[above * w + l] | near[above * w + r] | near[below * w + l] | near[below * w + r] != 0 {
                (edge, deep) = (0, 0);
                for v in above..=below {
                    for q in v * w + l..=v * w + r {
                        if near[q] == 0 {
                            edge = edge.max(g[q]);
                            deep = deep.max(t[q]);
                        }
                    }
                }
            }
            steep += (edge as f64 / (deep as f64 + 4.0)).min(1.5) * own as f64;
            weight += own as f64;
            m.deepest = m.deepest.max(own);
            for (sum, of) in rgb.iter_mut().zip([red, green, blue]) {
                *sum += own as u64 * of(px[i]) as u64;
            }
        }
        let len = (x1 - x0) as f64;
        m.count += len;
        m.steep += steep;
        m.weight += weight;
        for (sum, v) in m.rgb.iter_mut().zip(rgb) {
            *sum += v as f64;
        }
        m.centre[0] += (len * (x0 + x1 - 1) as f64) / 2.0;
        m.centre[1] += len * y as f64;
        m.from = [m.from[0].min(x0 as i32), m.from[1].min(y as i32)];
        m.to = [m.to[0].max(x1 as i32 - 1), y as i32];
    }
    let count: Vec<f64> = marks.iter().map(|m| m.count).collect();
    let pale = first.map(|(first, _)| pale_print(first, &runs, &count, least_size));
    let mut ghost = vec![0f32; runs.count + 1];
    let mut cell = vec![0usize; runs.count + 1];
    let mut unsure = Vec::new();
    let mut area = 0.0;
    for (k, m) in marks.iter().enumerate().skip(1) {
        if m.count < least_size || m.weight <= 0.0 {
            continue;
        }
        let [wide, high] = [0, 1].map(|c| (m.to[c] - m.from[c] + 1) as f64);
        let long = wide.max(high);
        // long bands (a book's gutter, shading along an edge) and big glyphs (headings, print washed out by glare) are not show-through: a
        // ghost of body text is a line high at most
        if long > 0.4 * side || wide.min(high) > 0.03 * side {
            continue;
        }
        let [cx, cy] = m.centre.map(|c| c / m.count);
        // colour relative to the local paper: the part of (mark − paper) off the paper's own direction
        cell[k] = (cy / PAPER_CELL as f64) as usize * pw + (cx / PAPER_CELL as f64) as usize;
        let [pr, pg, pb] = page.paper[cell[k]];
        let [dr, dg, db] = [m.rgb[0] / m.weight - pr, m.rgb[1] / m.weight - pg, m.rgb[2] / m.weight - pb];
        let pp = pr * pr + pg * pg + pb * pb + 1e-6;
        let a = (dr * pr + dg * pg + db * pb) / pp;
        let (er, eg, eb) = (dr - a * pr, dg - a * pg, db - a * pb);
        let coloured = (er * er + eg * eg + eb * eb).sqrt() / (a.abs() * pp.sqrt() + 1e-6);
        let deepest = m.deepest as f64;
        let compact = long * long <= 12.0 * m.count;
        let text = page.steepness[(cy / page.cs as f64) as usize * page.gw + (cx / page.cs as f64) as usize];
        let steep = m.steep / m.weight;
        let (mut cut, mut ramp) = (page.cut, 0.15);
        if pale.as_ref().is_some_and(|p| p[k]) {
            // a piece of pale print, as the first look saw it whole: only what is clearly shallow goes
            cut -= 0.1;
            ramp = 0.1;
        } else if compact && coloured < 0.06 {
            // A very light, neutral, compact mark is judged more leniently: at low resolution the extra blur of the paper is under a pixel,
            // so its steepness alone hardly differs from the text's.
            cut += 0.1 * (1.0 - clamp((deepest - 35.0) / 25.0, 0.0, 1.0));
        }
        // a mark this steep (on average) is front print, this shallow is show-through
        let (front, back) = (cut * text, (cut - ramp) * text);
        if let Some((_, typical)) = first
            && compact
            && coloured < 0.08
            && steep < 1.1 * text
            && deepest <= 1.25 * typical * page.light[cell[k]].min(page.usual)
        {
            unsure.push(k);
        }
        if steep >= front {
            continue;
        }
        let f = clamp((front - steep) / (front - back), 0.0, 1.0);
        let mut f = f * f * (3.0 - 2.0 * f);
        // light marks only (fade out 60 … 100): the second look knows better what is too deep
        if first.is_none() && deepest > 60.0 {
            f *= (1.0 - (deepest - 60.0) / 40.0).max(0.0);
        }
        // coloured marks (stamps, highlighter, coloured pens, carbon copies) are front ink
        if coloured > 0.12 {
            f *= (1.0 - (coloured - 0.12) / 0.13).max(0.0);
        }
        if f > 0.0 {
            ghost[k] = f as f32;
            area += f * m.count;
        }
    }
    let boxes: Vec<([i32; 2], [i32; 2])> = marks.iter().map(|m| (m.from, m.to)).collect();
    for k in among_ghosts(&unsure, &ghost, &count, &boxes, least_size) {
        area += (1.0 - ghost[k] as f64) * count[k];
        ghost[k] = 1.0;
    }
    LookAt { runs, ghost, depth: marks.iter().map(|m| m.deepest).collect(), count, cell, area }
}

/// Marks of the second look that are pieces of pale front print: most of their pixels lie in a mark that the first look, seeing it whole
/// and clear of dark ink, took for print.
fn pale_print(first: &LookAt, runs: &Runs, count: &[f64], least_size: f64) -> Vec<bool> {
    let was = &first.runs;
    let mut inside = vec![0f64; runs.count + 1];
    for y in 0..runs.start.len() - 1 {
        let (mut q, end) = (was.start[y], was.start[y + 1]);
        for j in runs.start[y]..runs.start[y + 1] {
            while q < end && was.to[q] <= runs.from[j] {
                q += 1;
            }
            let mut z = q;
            while z < end && was.from[z] < runs.to[j] {
                let c = was.component[z] as usize;
                if first.ghost[c] == 0.0 && first.depth[c] < 60 && first.count[c] >= least_size {
                    inside[runs.component[j] as usize] += (runs.to[j].min(was.to[z]) - runs.from[j].max(was.from[z])) as f64;
                }
                z += 1;
            }
        }
    }
    inside.iter().zip(count).map(|(inside, count)| *inside > 0.5 * count).collect()
}

/// A dense glyph of the back can look as steep as print. Those of `unsure` (no deeper than the page's ghosts are) whose neighbours on the
/// line are ghosts, with hardly any light print among them, are ghosts too.
fn among_ghosts(unsure: &[usize], ghost: &[f32], count: &[f64], boxes: &[([i32; 2], [i32; 2])], least_size: f64) -> Vec<usize> {
    let mut open = vec![false; ghost.len()];
    for &k in unsure {
        open[k] = (ghost[k] as f64) < 0.9;
    }
    let is_ghost = |&k: &usize| -> bool {
        if !open[k] {
            return false;
        }
        let ([x0, y0], [x1, y1]) = (boxes[k].0.map(f64::from), boxes[k].1.map(f64::from));
        let tall = (y1 - y0 + 1.0).max(10.0);
        let (x0, x1) = (x0 - 4.0 * tall, x1 + 4.0 * tall);
        let (y0, y1) = (y0 - 0.5 * tall, y1 + 0.5 * tall);
        let (mut ghosts, mut alike, mut print) = (0.0, 0.0, 0.0);
        for i in 1..ghost.len() {
            let ([u0, v0], [u1, v1]) = (boxes[i].0.map(f64::from), boxes[i].1.map(f64::from));
            let wide = x1.min(u1) - x0.max(u0) + 1.0;
            let high = y1.min(v1) - y0.max(v0) + 1.0;
            if wide <= 0.0 || high <= 0.0 || count[i] < least_size {
                continue;
            }
            let part = (count[i] * wide * high) / ((u1 - u0 + 1.0) * (v1 - v0 + 1.0));
            if open[i] {
                alike += part;
            } else if ghost[i] >= 0.5 {
                ghosts += part;
            } else {
                print += part;
            }
        }
        ghosts >= 1.5 * alike && print <= 0.35 * ghosts
    };
    unsure.iter().copied().filter(is_ghost).collect()
}

/// The colour of the paper by cells of `PAPER_CELL` px, `pw` in a row: a ghost darkens the paper's own colour, while carbon copies, coloured
/// pens and stamps move away from it. With its luma, and the page's usual one; more than that is a lamp's reflection.
fn paper_colours(small: &Image, t: &[u8], tm: &[u8], least: i32) -> (Vec<[f64; 3]>, Vec<f64>, f64) {
    let (w, h) = (small.width, small.height);
    let (pw, ph) = (w.div_ceil(PAPER_CELL), h.div_ceil(PAPER_CELL));
    let mut cells = vec![[0f64; 4]; pw * ph];
    for y in (0..h).step_by(2) {
        for x in (0..w).step_by(2) {
            let i = y * w + x;
            if (t[i] as i32) < least && tm[i] as i32 <= 2 * least {
                let p = small.px[i];
                let c = &mut cells[y / PAPER_CELL * pw + x / PAPER_CELL];
                for (sum, v) in c.iter_mut().zip([red(p), green(p), blue(p), 1]) {
                    *sum += v as f64;
                }
            }
        }
    }
    let all = cells.iter().fold([0f64; 4], |all, c| std::array::from_fn(|k| all[k] + c[k]));
    let of = |s: &[f64; 4]| [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    let colours: Vec<[f64; 3]> = cells
        .iter()
        .map(|c| {
            if c[3] >= 8.0 {
                of(c)
            } else if all[3] > 0.0 {
                of(&all)
            } else {
                [255.0; 3]
            }
        })
        .collect();
    let light: Vec<f64> = colours.iter().map(|&[r, g, b]| luma(r, g, b).max(1.0)).collect();
    let mut hist = [0f64; 256];
    let mut lit = 0.0;
    for (&l, c) in light.iter().zip(&cells) {
        if c[3] >= 8.0 {
            hist[round(l).min(255.0) as usize] += 1.0;
            lit += 1.0;
        }
    }
    let usual = if lit > 0.0 { median_bin(&hist, lit).max(1) as f64 } else { 255.0 };
    (colours, light, usual)
}

/// Steepness of the text: the median of max₅ₓ₅ |∇| / max₅ₓ₅ T at the peaks of the page's dark marks (its text; ghosts are never this deep),
/// all over the page and by cells of a coarse grid, as blur varies across a photo (depth of field, motion).
struct Text {
    sharpness: f64,
    marks: f64,
    /// Whether there is enough of it.
    told: bool,
    cells: Vec<f64>,
    cs: usize,
    gw: usize,
}

fn text_of(w: usize, h: usize, t: &[u8], tm: &[u8], gm: &[u8], least: i32, usual: f64) -> Text {
    let side = w.max(h);
    let cs = (side as f64 / REF_GRID).ceil() as usize;
    let (gw, gh) = (w.div_ceil(cs), h.div_ceil(cs));
    let dim = (usual / BRIGHT).min(1.0);
    let (least, deep) = ((least as f64).max(TEXT_DEPTH * dim), DEEP_TEXT * dim);
    // peaks from `least` and from `deep` on, by cell
    let mut hist = [vec![[0f64; 256]; gw * gh], vec![[0f64; 256]; gw * gh]];
    let (rx, ry) = ((RIM * w as f64).ceil() as usize, (RIM * h as f64).ceil() as usize);
    for y in ry..h.saturating_sub(ry) {
        for x in rx..w.saturating_sub(rx) {
            let i = y * w + x;
            let top = tm[i] as f64;
            if t[i] != tm[i] || top < least {
                continue;
            }
            let bin = round((gm[i] as f64 / (top + 4.0)) * 100.0).min(255.0) as usize;
            let cell = y / cs * gw + x / cs;
            hist[0][cell][bin] += 1.0;
            if top >= deep {
                hist[1][cell][bin] += 1.0;
            }
        }
    }
    // the deep peaks when there are enough of them
    let total = |hist: &[[f64; 256]]| hist.iter().flatten().sum::<f64>();
    let hist = &hist[usize::from(total(&hist[1]) >= 200.0)];
    let marks = total(hist);
    let told = marks > least_text(side);
    let mut sharpness = 0.62;
    if told {
        let all: [f64; 256] = std::array::from_fn(|v| hist.iter().map(|h| h[v]).sum());
        sharpness = median_bin(&all, marks) as f64 / 100.0;
    }
    let sharpness = clamp(sharpness, 0.3, 1.2);
    let own: Vec<Option<f64>> = hist
        .iter()
        .map(|h| {
            let total = h.iter().sum::<f64>();
            (total >= 30.0).then(|| median_bin(h, total) as f64 / 100.0)
        })
        .collect();
    let mut cells = vec![sharpness; gw * gh];
    for cy in 0..gh {
        for cx in 0..gw {
            let (mut sum, mut all) = (0.0, 0.0);
            for y in cy.saturating_sub(1)..=(cy + 1).min(gh - 1) {
                for x in cx.saturating_sub(1)..=(cx + 1).min(gw - 1) {
                    if let Some(v) = own[y * gw + x] {
                        let k = if x == cx && y == cy { 2.0 } else { 1.0 };
                        sum += k * v;
                        all += k;
                    }
                }
            }
            if all > 0.0 {
                cells[cy * gw + cx] = clamp(sum / all, 0.3, 1.2);
            }
        }
    }
    Text { sharpness, marks, told, cells, cs, gw }
}

/// Which of `gw` × `gh` cells of a page are paper (not 0).
#[derive(Clone, Copy)]
pub struct Cells<'a> {
    pub gw: usize,
    pub gh: usize,
    pub paper: &'a [u8],
}

impl<'a> From<&'a PaperModel> for Cells<'a> {
    fn from(m: &'a PaperModel) -> Self {
        Self { gw: m.gw, gh: m.gh, paper: &m.paper }
    }
}

/// Where a page shows its back. `cut`: marks whose edges are less steep than this share of the text's are taken for it (usually 0.75).
/// `cells`: the paper of the page, if it is known already; it only tells where its pictures are, which are left alone.
pub fn ghost_map(img: &Image, cut: f64, cells: Option<Cells>) -> GhostMap {
    let small = fast_downscale(img, WORK_SIDE);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let luma = smooth_luma(&small);
    let r = round(w.max(h) as f64 / 160.0).max(3.0) as usize;
    let t = dark_detail(&luma, w, h, r);
    let g = gradient(&luma, w, h);
    let gm = dilate(&g, w, 2, 2);
    let tm = dilate(&t, w, 2, 2);
    // depth floor above the residual noise: most pixels are blank paper, so the median detail is its noise (a 75th percentile is pulled up by
    // the marks themselves on dense or ghosted pages)
    let least = round(4.5 * median_of(&t).max(1.0)).max(8.0) as i32;
    let (paper, light, usual) = paper_colours(&small, &t, &tm, least);
    let text = text_of(w, h, &t, &tm, &gm, least, usual);
    let own;
    let cells = match cells {
        Some(cells) => cells,
        None => {
            own = crate::paper::estimate_paper(&small);
            (&own).into()
        }
    };
    let pictures = (pictures_beside(cells.paper, cells.gw, cells.gh), cells.gw, cells.gh);
    let pw = w.div_ceil(PAPER_CELL);
    // (1: no mark at all is looked at)
    let most: Vec<u8> = light.iter().map(|&l| if !text.told || l < DARK * usual { 1 } else { (GHOST_MOST * l).min(90.0) as u8 }).collect();
    let page = Detail {
        w,
        h,
        px: &small.px,
        t,
        tm,
        g,
        gm,
        least,
        cut,
        steepness: text.cells,
        cs: text.cs,
        gw: text.gw,
        paper,
        light,
        usual,
        pw,
        pictures,
    };
    let mut look = look_at(&page, &most, None);
    if look.area > 0.002 * n as f64 {
        let mut hist = [0f64; 256];
        let mut total = 0.0;
        for k in 1..=look.runs.count {
            let light = page.light[look.cell[k]];
            if (look.ghost[k] as f64) < 0.9 || light > 1.1 * usual {
                continue;
            }
            hist[round((400.0 * look.depth[k] as f64) / light).min(255.0) as usize] += look.count[k];
            total += look.count[k];
        }
        if total > 0.001 * n as f64 {
            let typical = median_bin(&hist, total) as f64 / 400.0;
            let floor = least as f64 + 6.0;
            let limit: Vec<u8> = page
                .light
                .iter()
                .zip(&most)
                .map(|(&l, &most)| {
                    // a reflection lies over the page like a veil: it adds light, and near white it takes contrast
                    let veil = if l > usual { clamp((262.0 - l) / (262.0 - usual), VEILED, 1.0) } else { 1.0 };
                    let deepest = clamp(round(GHOST_RANGE * typical * l.min(usual) * veil), floor, floor.max(most as f64));
                    if most == 1 { 1 } else { int(deepest) as u8 }
                })
                .collect();
            look = look_at(&page, &limit, Some((&look, typical)));
        }
    }
    let mut ghosts = vec![0u8; n];
    if look.area > 0.0 {
        for (c, y, a, b) in look.runs.iter() {
            ghosts[y * w + a..y * w + b].fill((look.ghost[c] as f64 * 255.0 + 0.5) as u8);
        }
    }
    let share = look.area / n as f64;
    let analysis = Analysis { score: clamp((share - 0.002) / 0.01, 0.0, 1.0), ghosts: share, sharpness: text.sharpness, marks: text.marks };
    GhostMap { small, ghosts, r, analysis }
}

impl GhostMap {
    /// The page with its ghosts lifted to the background, as far as `strength` says (0 … 1). `img`: the page it was made of.
    pub fn lift(&self, img: &Image, strength: f64) -> Image {
        let (wide, high) = (img.width, img.height);
        let mut out = img.clone();
        if self.analysis.ghosts <= 0.0 {
            return out;
        }
        let (w, h) = (self.small.width, self.small.height);
        // cover the soft rims (2 px more, soft edge); deep marks are protected at full resolution
        let ghosts = binomial_blur8(&dilate(&self.ghosts, w, 2, 2), w, h, 5);
        let ghosts = upsample8(&ghosts, w, h, wide, high);
        let background = [0, 1, 2].map(|c| close_half(&channel(&self.small, c), w, h, self.r).0);
        // bilinear lookup of the background colour (half of the working resolution), only where there are ghosts
        let (sw, sh) = (w.div_ceil(2), h.div_ceil(2));
        let (sx, sy) = (w as f64 / 2.0 / wide as f64, h as f64 / 2.0 / high as f64);
        let place = |at: usize, scale: f64, cells: usize| -> (usize, usize, f64) {
            let v = ((at as f64 + 0.5) * scale - 0.5).max(0.0).min(cells as f64 - 1.0);
            (v as usize, (v as usize + 1).min(cells - 1), v - v.floor())
        };
        let columns: Vec<(usize, usize, f32)> = (0..wide)
            .map(|x| {
                let (a, b, f) = place(x, sx, sw);
                (a, b, f as f32)
            })
            .collect();
        let mut row = vec![[0f32; 3]; sw];
        for (y, (to, ghosts)) in out.px.chunks_exact_mut(wide).zip(ghosts.chunks_exact(wide)).enumerate() {
            if ghosts.iter().all(|&g| g == 0) {
                continue;
            }
            let (j0, j1, fy) = place(y, sy, sh);
            for (c, plane) in background.iter().enumerate() {
                for ((to, &a), &b) in row.iter_mut().zip(&plane[j0 * sw..]).zip(&plane[j1 * sw..]) {
                    to[c] = (a as f64 * (1.0 - fy) + b as f64 * fy) as f32;
                }
            }
            for ((o, &g), &(a, b, f)) in to.iter_mut().zip(ghosts).zip(&columns) {
                if g == 0 {
                    continue;
                }
                let k = g as f64 * (strength / 255.0);
                let f = f as f64;
                let p = *o;
                let lifted = |c: usize, v: u32| -> u32 {
                    let v = v as f64;
                    let depth = row[a][c] as f64 * (1.0 - f) + row[b][c] as f64 * f - v;
                    // ghosts are never deep: ink more than ≈ 60 levels below the background is front print
                    let k = if depth <= 55.0 {
                        k
                    } else if depth >= 85.0 {
                        0.0
                    } else {
                        (k * (85.0 - depth)) / 30.0
                    };
                    byte(if depth > 0.0 { v + depth * k } else { v }) as u32
                };
                *o = pack(p, lifted(0, red(p)), lifted(1, green(p)), lifted(2, blue(p)));
            }
        }
        out
    }
}
