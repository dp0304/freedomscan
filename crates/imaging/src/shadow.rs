//! Nothing grows across the hard edge of a shadow (the phone over the page, in the sun): for the paper model it is as good as the
//! edge of a printed box. But a shadow comes in from the rim of the page, and
//!
//!  - its edge is soft. Neither the sun nor a lamp is a point, and what is a hand's breadth above the page throws an edge of a
//!    millimetre; that of a printed area is as sharp as the print beside it.
//!  - there is one paper in it, under one light, which takes the same share of red, green and blue everywhere. A photograph has
//!    many colours.
//!  - the page goes on in it: black print is darker in it by as much as the paper is, and runs through its edge. In a printed box it
//!    is as black as anywhere, and keeps its distance from the edge.
//!
//! What light is left has the colour of the page, or lies between that of a window (blue) and that of a lamp (orange). A shadow with a
//! colour of its own has to have a soft edge. In doubt it is printed: rather a shadow that stays than a coloured box that vanishes.
use std::collections::BTreeSet;

use crate::image::Image;
use crate::num::{blue, green, hypot, luma_of, middle, red, round};
use crate::paper::{CANDIDATE, Growth, NOT, PAPER};
use crate::photograph::{ROWS, in_rows};
use crate::sort;

/// It covers so much of the page, and reaches its rim along so many cells.
const SIZE: f64 = 0.015;
const RIM: f64 = 0.04;
/// Of a page that lies in the shadow at least so much is in the light; more than this, and there need not be rows of print.
const LEAST_LIT: f64 = 0.05;
const MOSTLY_LIT: f64 = 0.35;
/// Light of the page's own colour: at least so much of it is left, at least that when no print tells, and at most that; its colour
/// differs by no more than GREY, and there is so much print, but no more than in other places.
const GREY_LIGHT: [f64; 3] = [0.12, 0.25, 0.92];
const GREY: f64 = 0.08;
const INK: [f64; 2] = [0.004, 0.2];
/// Light with a colour of its own: so much of it is left; blue is to red at most so many times what it is beside it, or red to blue
/// (more, and it is a finger); green lies between them, or that near.
const OWN_LIGHT: [f64; 2] = [0.15, 0.8];
const BLUISH: f64 = 1.65;
const WARM: f64 = 1.2;
const BETWEEN: f64 = 0.05;
/// One paper under one light: what has the luma that most of it has (from, to) and its blue ÷ red, or that near. At least so much of
/// what is dark there is like that; of a photograph it is less.
const ALIKE: [f64; 2] = [0.72, 1.25];
const SAME_HUE: f64 = 0.1;
const ONE: f64 = 0.7;
/// The edge is so many times as wide as those of the print: that of a shadow; that of a shadow if print runs through it; less, that
/// of a printed area (from 0.7 to 1.5 in pictures of 1000 pixels and more).
const SOFT: f64 = 1.8;
const SOFTER: f64 = 1.6;
const SHARP: f64 = 1.5;
/// With fewer pixels to a cell that cannot be told.
const PIXELS: f64 = 1.4;
/// Print runs through the edge in at least so many places.
const THROUGH: usize = 3;
/// It may be a printed box if so much of its outline runs along the upright box around it.
const BOXED: f64 = 0.5;
/// So many cells to both sides of the edge there may be to the full light and the full shadow.
const REACH: usize = 16;

/// Marks the cells of shadows as paper, and returns them (without the frame), shadow by shadow.
pub fn under_shadow(g: &mut Growth, img: &Image) -> Vec<Vec<usize>> {
    let (w, h) = (g.w, g.h);
    let area = (w * h) as f64;
    let paper: Vec<usize> = (0..h).flat_map(|y| g.row(y)..g.row(y) + w).filter(|&j| g.state[j] == PAPER).collect();
    // Dark on hardly any paper is a picture, unless there are rows of print all over it.
    let few = (paper.len() as f64) < MOSTLY_LIT * area;
    if few && ((paper.len() as f64) < LEAST_LIT * area || in_rows(g.px, g.closed, w, h) < ROWS) {
        return Vec::new();
    }
    let mut found = Vec::new();
    let mut take = |g: &mut Growth, r: Region| {
        for &j in &r.cells {
            g.state[j] = PAPER;
        }
        found.push(r.cells.iter().map(|&j| g.bare(j)).collect());
    };
    // By its soft edge, whatever the colour of its light.
    if img.width as f64 >= PIXELS * w as f64 {
        for dark in regions(g, &own_light(g)) {
            for r in one_paper(g, &dark) {
                let Some(edge) = edge_of(g, &r) else { continue };
                let [red, green, blue] = edge.left;
                if edge.light < OWN_LIGHT[0] || edge.light > OWN_LIGHT[1] || !of_a_light(red, green, blue, BETWEEN) {
                    continue;
                }
                let runs = edge.through >= THROUGH;
                if !runs && boxed(g, &r) {
                    continue;
                }
                if !softness(g, img, &r, &edge).is_some_and(|s| s >= if runs { SOFTER } else { SOFT }) {
                    continue;
                }
                // (its edge is paper, too)
                for way in &edge.ways {
                    let mut j = way.dark.wrapping_add_signed(way.step);
                    while j != way.lit {
                        if g.l[j] >= g.l[way.dark] && g.l[j] <= g.l[way.lit] {
                            g.state[j] = PAPER;
                        }
                        j = j.wrapping_add_signed(way.step);
                    }
                }
                take(g, r);
            }
        }
    }
    // By the print in it, if its light has the colour of the page.
    let mut outside = None;
    let looks_like_paper: Vec<u8> = g.state.iter().map(|&s| u8::from(s == CANDIDATE)).collect();
    for r in regions(g, &looks_like_paper) {
        let Some(light) = grey_light(g, &r) else { continue };
        let inside = print_in(g, &r.cells);
        if inside.share > INK[1] {
            continue;
        }
        let outside = outside.get_or_insert_with(|| print_in(g, &paper));
        let tells = inside.share.min(outside.share) >= INK[0];
        let in_a_box = boxed(g, &r);
        if if tells { inside.black as f64 > (light + 0.1) * outside.black as f64 } else { few || light < GREY_LIGHT[1] || in_a_box } {
            continue;
        }
        // An edge as sharp as print is that of a printed area; of a shadow only if print runs through it, no paler inside against its ground.
        if let Some(edge) = edge_of(g, &r) {
            let sharp = softness(g, img, &r, &edge).is_some_and(|s| s < SHARP);
            if sharp && (in_a_box || edge.through < THROUGH || darkest(g, &r.cells) > PALER * darkest(g, &paper)) {
                continue;
            }
        }
        take(g, r);
    }
    found
}

struct Region {
    cells: Vec<usize>,
    own: Vec<bool>,
}

impl Region {
    /// Do all four neighbours of a cell belong to it, too?
    fn within(&self, j: usize, stride: usize) -> bool {
        self.own[j - 1] && self.own[j + 1] && self.own[j - stride] && self.own[j + stride]
    }
    fn has(&self, j: usize) -> bool {
        self.own.get(j).is_some_and(|v| *v)
    }
}

/// The paper in a dark region: without the printed boxes that lie in the same shadow, and those in the light that touch it. None in
/// a photograph, where no colour is that of most of it.
fn one_paper(g: &Growth, dark: &Region) -> Vec<Region> {
    let hue = |j: usize| blue(g.c[j]) as f64 / red(g.c[j]).max(1) as f64;
    let class = |v: f64| round(libm::log(v) / 0.06);
    // The most frequent luma and hue, counted in classes of 6 % (100 × 60, from 1 and from 1/6).
    let mut classes = vec![0u32; 6000];
    for &j in &dark.cells {
        let l = class(g.l[j] as f64).clamp(1.0, 98.0) as usize;
        let c = (30.0 + class(hue(j))).clamp(1.0, 58.0) as usize;
        classes[60 * l + c] += 1;
    }
    let (mut most, mut peak) = (0, 0);
    for k in 61..5939 {
        let sum: u32 = [k - 60, k, k + 60].iter().map(|&q| classes[q - 1] + classes[q] + classes[q + 1]).sum();
        if sum > most {
            (most, peak) = (sum, k);
        }
    }
    let luma = libm::exp(0.06 * (peak / 60) as f64);
    let tone = libm::exp(0.06 * ((peak % 60) as f64 - 30.0));
    let mut like = vec![0u8; g.l.len()];
    let (mut alike, mut count) = (0usize, 0usize);
    for &j in &dark.cells {
        let l = g.l[j] as f64;
        if l > ALIKE[1] * luma {
            continue;
        }
        count += 1;
        if l >= ALIKE[0] * luma && (hue(j) / tone - 1.0).abs() <= SAME_HUE {
            like[j] = 1;
            alike += 1;
        }
    }
    if alike as f64 >= ONE * count as f64 { regions(g, &like) } else { Vec::new() }
}

/// Connected cells for which `is` holds, of the size of a shadow and at the rim of the page.
fn regions(g: &Growth, is: &[u8]) -> Vec<Region> {
    let (w, h, stride) = (g.w, g.h, g.stride());
    let mut seen = vec![false; is.len()];
    let mut out = Vec::new();
    for y0 in 0..h {
        for first in g.row(y0)..g.row(y0) + w {
            if is[first] == 0 || seen[first] {
                continue;
            }
            let mut cells = vec![first];
            seen[first] = true;
            let mut rim = 0usize;
            let mut k = 0;
            while k < cells.len() {
                let j = cells[k];
                k += 1;
                let (x, y) = (j % stride, j / stride);
                rim += usize::from(x == 4 || y == 4 || x + 3 == w || y + 3 == h);
                for n in [j - 1, j + 1, j - stride, j + stride] {
                    if is[n] != 0 && !seen[n] {
                        seen[n] = true;
                        cells.push(n);
                    }
                }
            }
            if (cells.len() as f64) < SIZE * (w * h) as f64 || (rim as f64) < RIM * (w + h) as f64 {
                continue;
            }
            let mut own = vec![false; is.len()];
            for &j in &cells {
                own[j] = true;
            }
            out.push(Region { cells, own });
        }
    }
    out
}

/// What is left of the light in a region, from five cells inside its edge to the first paper outside; None if it has another colour there.
fn grey_light(g: &Growth, r: &Region) -> Option<f64> {
    let (w, h, stride) = (g.w, g.h, g.stride());
    let mut lights = Vec::new();
    let mut hues = Vec::new();
    for &j in &r.cells {
        if r.within(j, stride) {
            continue;
        }
        let (x, y) = (j % stride, j / stride);
        for (d, room) in [(-1, x - 1), (1, w - x), (-(stride as isize), y - 1), (stride as isize, h - y)] {
            if room < 9 || r.own[j.wrapping_add_signed(d)] {
                continue;
            }
            let out = (2..=9).map(|k| j.wrapping_add_signed(k * d)).find(|&o| g.state[o] == PAPER);
            let inn = j.wrapping_add_signed(-5 * d);
            let (Some(out), true) = (out, r.has(inn)) else { continue };
            let (a, b, li, lo) = (g.c[inn], g.c[out], g.l[inn] as f64, g.l[out] as f64);
            lights.push(li / lo);
            hues.push(hypot(red(a) as f64 / li - red(b) as f64 / lo, blue(a) as f64 / li - blue(b) as f64 / lo));
        }
    }
    if lights.len() < 24 {
        return None;
    }
    let light = middle(&mut lights);
    ((GREY_LIGHT[0]..=GREY_LIGHT[2]).contains(&light) && middle(&mut hues) <= GREY).then_some(light)
}

struct Print {
    black: usize,
    share: f64,
}

/// How black the print is: the darkest tenth of what is clearly darker than its surroundings; and how much of it there is.
fn print_in(g: &Growth, cells: &[usize]) -> Print {
    let mut hist = [0usize; 256];
    let mut ink = 0usize;
    for &j in cells {
        let l = luma_of(g.px[g.bare(j)]);
        if l >= 0.7 * g.l[j] as f64 {
            continue;
        }
        ink += 1;
        hist[l as usize] += 1;
    }
    let mut black = 0;
    let mut sum = hist[0];
    while (sum as f64) < 0.1 * ink as f64 && black < 255 {
        black += 1;
        sum += hist[black];
    }
    Print { black, share: ink as f64 / cells.len().max(1) as f64 }
}

/// Does the outline of a region, away from the rim of the page, run along the upright box around it?
fn boxed(g: &Growth, r: &Region) -> bool {
    let (w, h, stride) = (g.w, g.h, g.stride());
    let (mut left, mut right, mut top, mut bottom) = (w, 1, h, 1);
    for &j in &r.cells {
        let (x, y) = (j % stride, j / stride);
        left = left.min(x);
        right = right.max(x);
        top = top.min(y);
        bottom = bottom.max(y);
    }
    let (mut along, mut all) = (0usize, 0usize);
    for &j in &r.cells {
        let (x, y) = (j % stride, j / stride);
        if x < 5 || y < 5 || x + 4 > w || y + 4 > h || r.within(j, stride) {
            continue;
        }
        all += 1;
        along += usize::from(x <= left + 2 || x + 2 >= right || y <= top + 2 || y + 2 >= bottom);
    }
    along as f64 >= BOXED * all as f64
}

/// What may lie in a light with a colour of its own: what looks like paper, and what differs from it by no more than such a light makes.
fn own_light(g: &Growth) -> Vec<u8> {
    let mut out = vec![0u8; g.state.len()];
    for y in 0..g.h {
        for x in 0..g.w {
            let j = g.row(y) + x;
            let c = g.c[j];
            out[j] = u8::from(match g.state[j] {
                CANDIDATE => true,
                NOT => {
                    g.sparse[y * g.w + x] != 0
                        && g.l[j] as f64 >= g.least
                        && of_a_light(red(c) as f64 / g.level[0], green(c) as f64 / g.level[1], blue(c) as f64 / g.level[2], 2.0 * BETWEEN)
                }
                _ => false,
            });
        }
    }
    out
}

/// Could the light of a window or a lamp leave so much of red, green and blue? `more`: give or take that.
fn of_a_light(r: f64, green: f64, b: f64, more: f64) -> bool {
    b <= BLUISH * (1.0 + more) * r && r <= WARM * (1.0 + more) * b && green >= r.min(b) * (1.0 - more) && green <= r.max(b) * (1.0 + more)
}

/// A straight way across an edge (`step` apart), from a cell in the full shadow to one in the full light.
struct Way {
    dark: usize,
    lit: usize,
    step: isize,
}

struct Edge {
    ways: Vec<Way>,
    /// What is left of the light, and of red, green and blue.
    light: f64,
    left: [f64; 3],
    /// Places along it (10 × 10 cells) with print close to both ends of the way.
    through: usize,
}

/// Darkest pixel of a cell compared to the paper there: well below 1 on print.
fn print(g: &Growth, j: usize) -> f64 {
    g.cells.darkest[g.bare(j)] as f64 / green(g.c[j]).max(1) as f64
}
const PRINT: f64 = 0.62;
/// Black on a dark ground is this much closer to it than to white.
const PALER: f64 = 1.2;

/// … on the darkest tenth of the print in some cells.
fn darkest(g: &Growth, cells: &[usize]) -> f64 {
    let mut v: Vec<f64> = cells.iter().map(|&j| print(g, j)).filter(|q| *q < PRINT).collect();
    sort::numbers(&mut v);
    if v.is_empty() { f64::NAN } else { v[(0.1 * v.len() as f64) as usize] }
}

/// The edge of a region against the paper beside it; None where there is hardly any.
fn edge_of(g: &Growth, r: &Region) -> Option<Edge> {
    let (w, h, stride) = (g.w, g.h, g.stride());
    let mut ways = Vec::new();
    let mut places = BTreeSet::new();
    let mut lights = Vec::new();
    let mut left = [Vec::new(), Vec::new(), Vec::new()];
    let l = |j: usize| g.l[j] as f64;
    for &j in &r.cells {
        if r.within(j, stride) {
            continue;
        }
        let (x, y) = (j % stride, j / stride);
        for (d, behind, ahead) in
            [(-1, w - x, x - 1), (1, x - 1, w - x), (-(stride as isize), h - y, y - 1), (stride as isize, y - 1, h - y)]
        {
            let from = |j: usize, k: usize| j.wrapping_add_signed(k as isize * d);
            let back = |j: usize, k: usize| j.wrapping_add_signed(-(k as isize) * d);
            if ahead < 4 || r.own[from(j, 1)] {
                continue;
            }
            let Some(k) = (1..=REACH.min(ahead)).find(|&k| g.state[from(j, k)] == PAPER) else { continue };
            let out = from(j, k);
            let (mut low, mut high, mut deep, mut far) = (l(j), l(out), 0, 0);
            for i in 1..=REACH.min(behind) {
                if !r.own[back(j, i)] {
                    break;
                }
                deep = i;
                low = low.min(l(back(j, i)));
            }
            for i in 1..=REACH.min(ahead - k) {
                if g.state[from(out, i)] != PAPER {
                    break;
                }
                far = i;
                high = high.max(l(from(out, i)));
            }
            if deep < 3 || far < 2 || low > 0.95 * high {
                continue;
            }
            let tenth = 0.1 * (high - low);
            let a = (0..deep).find(|&a| l(back(j, a)) <= low + tenth).unwrap_or(deep);
            let b = (0..far).find(|&b| l(from(out, b)) >= high - tenth).unwrap_or(far);
            let (dark, lit) = (back(j, a), from(out, b));
            ways.push(Way { dark, lit, step: d });
            lights.push(l(dark) / l(lit));
            for (c, left) in left.iter_mut().enumerate() {
                let of = |j: usize| (g.c[j] >> (8 * c)) & 255;
                left.push(of(dark) as f64 / of(lit).max(1) as f64);
            }
            let here = (0..4).any(|i| r.has(back(dark, i)) && print(g, back(dark, i)) < PRINT);
            let there = (0..4).any(|i| g.state.get(from(lit, i)) == Some(&PAPER) && print(g, from(lit, i)) < PRINT);
            if here && there {
                places.insert((y / 10, x / 10));
            }
        }
    }
    (ways.len() >= 24).then(|| Edge { light: middle(&mut lights), left: left.map(|mut v| middle(&mut v)), through: places.len(), ways })
}

/// How wide the edge of a region is, from a quarter to three quarters of its height, compared to the edges of the print on the page
/// (≈ 1 for a printed area). None when there is no print, or no place on the edge without any.
fn softness(g: &Growth, img: &Image, r: &Region, edge: &Edge) -> Option<f64> {
    let (w, h, stride) = (g.w as isize, g.h as isize, g.stride() as isize);
    let (width, height) = (img.width as isize, img.height as isize);
    let (col_end, row_end) = (&g.cells.col_end, &g.cells.row_end);
    // (NaN outside the picture)
    let green_at = |x: isize, y: isize| img.px.get((y * width + x) as usize).map_or(f64::NAN, |p| green(*p) as f64);
    let first = |ends: &[usize], k: usize| if k > 0 { ends[k - 1] } else { 0 };
    // the pixel in the middle of a cell
    let pixel = |j: isize| {
        let x = (j % stride - 1).clamp(0, w - 1) as usize;
        let y = (j / stride - 1).clamp(0, h - 1) as usize;
        (((first(col_end, x) + col_end[x]) >> 1) as isize, ((first(row_end, y) + row_end[y]) >> 1) as isize)
    };
    // pixels from a quarter to three quarters of the way up along `v`; None when it never gets there
    let rise = |v: &[f64], low: f64, high: f64| {
        let three = low + 0.75 * (high - low);
        let one = low + 0.25 * (high - low);
        #[expect(clippy::neg_cmp_op_on_partial_ord, reason = "NaN ends the way up, too")]
        let k = v.iter().position(|v| !(*v < three))?;
        if k == 0 {
            return None;
        }
        let mut i = k - 1;
        while i > 0 && v[i] >= one {
            i -= 1;
        }
        let wide = k as f64 - (v[k] - three) / (v[k] - v[k - 1]).max(1e-6) - i as f64 - (one - v[i]) / (v[i + 1] - v[i]).max(1e-6);
        (wide > 0.0).then_some(wide)
    };

    let mut edges = Vec::new();
    for way in edge.ways.iter().step_by((edge.ways.len() / 400).max(1)) {
        let (dark, lit, step) = (way.dark as isize, way.lit as isize, way.step);
        let mid = dark + (((lit - dark) / step) >> 1) * step;
        let (x, y) = (mid % stride, mid / stride);
        if x < 6 || y < 6 || x > w - 5 || y > h - 5 {
            continue;
        }
        // (the way is longer than the edge is wide unless it goes straight across)
        let l = |j: isize| g.l[j as usize] as f64;
        let (gx, gy) = (l(mid + 5) - l(mid - 5), l(mid + 5 * stride) - l(mid - 5 * stride));
        let straight = (if step.abs() == 1 { gx } else { gy }).abs() / hypot(gx, gy).max(1e-6);
        let (low, high) = (green(g.c[way.dark]) as f64, green(g.c[way.lit]) as f64);
        if straight < 0.6 || high - low < 20.0 {
            continue;
        }
        let ((x0, y0), (x1, y1)) = (pixel(dark - 2 * step), pixel(lit + 2 * step));
        let (sx, sy) = ((x1 - x0).signum(), (y1 - y0).signum());
        if x0.min(x1) < 1 || y0.min(y1) < 1 || x0.max(x1) > width - 2 || y0.max(y1) > height - 2 {
            continue;
        }
        let mut line: Vec<f64> = Vec::new();
        let (mut top, mut clean) = (0f64, true);
        for k in 0..=(x1 - x0).abs() + (y1 - y0).abs() {
            let (u, v) = (x0 + k * sx, y0 + k * sy);
            let own = (green_at(u, v) + green_at(u + sy, v + sx) + green_at(u - sy, v - sx)) / 3.0;
            line.push(own);
            top = top.max(own);
            clean = own > 0.75 * low && own > top - 0.3 * (high - low); // no print on the way
            if !clean {
                break;
            }
        }
        if let Some(wide) = clean.then(|| rise(&line, low, high)).flatten() {
            edges.push(wide * straight);
        }
    }
    if edges.len() < 12 {
        return None;
    }

    // The print: from the darkest pixel of a cell to the paper, the shortest way.
    let inked: Vec<usize> =
        (0..g.h).flat_map(|y| g.row(y)..g.row(y) + g.w).filter(|&j| (g.state[j] == PAPER || r.own[j]) && print(g, j) < 0.5).collect();
    let mut strokes = Vec::new();
    for &j in inked.iter().step_by((inked.len() / 600).max(1)) {
        let (x, y) = (j % g.stride() - 1, j / g.stride() - 1);
        let (mut bx, mut by, mut black) = (0, 0, 256.0);
        for v in first(row_end, y)..row_end[y] {
            for u in first(col_end, x)..col_end[x] {
                let own = green_at(u as isize, v as isize);
                if own < black {
                    (bx, by, black) = (u as isize, v as isize, own);
                }
            }
        }
        let white = green(g.c[j]) as f64;
        let mut best = f64::INFINITY;
        for (sx, sy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let mut line = vec![black];
            for k in 1..=12 {
                let (u, v) = (bx + k * sx, by + k * sy);
                if u < 0 || v < 0 || u >= width || v >= height || green_at(u, v) < line[line.len() - 1] - 0.15 * (white - black) {
                    break;
                }
                line.push(green_at(u, v));
            }
            if let Some(wide) = rise(&line, black, white) {
                best = best.min(wide);
            }
        }
        if best < f64::INFINITY {
            strokes.push(best);
        }
    }
    (strokes.len() >= 30).then(|| middle(&mut edges) / middle(&mut strokes).max(0.5))
}
