//! Fills a hole with what the surroundings suggest. On paper: the paper's local colour and grain, with rules, table borders and form lines
//! running on (`sheet`). In pictures: by example, patch by patch and from coarse to fine (`patchfill`).
use crate::components::Bounds;
use crate::image::Image;
use crate::num::{clamp, round};
use crate::paper::PAGE_PAPER;
use crate::patchfill::patch_fill;
use crate::rules::{Rule, Search, Veil, find_rules, strip_for};
use crate::sheet::{Sheet, Whole, fill_with_paper};

/// What the hole lies in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Ground {
    /// The page tells.
    Unknown,
    /// Paper and lines.
    Document,
    Photo,
}

/// The page with the masked pixels (≥ 128) filled in; the rest stays as it is.
pub fn inpaint(page: Whole, mask: &[u8], ground: Ground) -> Image {
    let (w, h) = (page.img.width, page.img.height);
    let mut out = page.img.clone();
    let mut reach = Bounds::none(w, h);
    for (y, row) in mask.chunks_exact(w).enumerate() {
        if let (Some(a), Some(b)) = (row.iter().position(|&v| v >= 128), row.iter().rposition(|&v| v >= 128)) {
            reach.add(y, a, b + 1);
        }
    }
    if reach.x1 <= reach.x0 {
        return out;
    }
    let side = page.img.long_side();
    let strip = strip_for(side);
    let frame = grown(reach, (9 * strip).max(64), w, h);
    let hole = cut(mask, w, frame, |v| if v >= 128 { 255 } else { 0 });
    let mut s = Sheet::of(page, frame, Some(&hole));
    let photo = if ground == Ground::Document { None } else { picture_of(&s, ground == Ground::Photo) };
    // what is under the hole says nothing: lines are bridged from side to side
    s.dark.iter_mut().zip(&hole).filter(|(_, hole)| **hole != 0).for_each(|(d, _)| *d = 0);
    let mut rules = Vec::new();
    if ground != Ground::Photo {
        let level = (0.75 * s.level).max(s.base as f64 + 5.0).ceil() as u8;
        let search = Search { level, strip, most: clamp(side as f64 / 260.0, 3.0, 14.0) };
        rules = find_rules(&s.dark, s.w, s.h, search, Some(Veil { mask: &hole, blind: true }));
        join_corners(&mut rules, &hole, s.w, s.h);
    }
    fill_hole(&s, &hole, &rules, photo.as_deref(), &mut out.px);
    out
}

/// A rectangle with `m` more pixels on each side, as far as there are any.
pub fn grown(b: Bounds, m: usize, w: usize, h: usize) -> Bounds {
    Bounds { x0: b.x0.saturating_sub(m), y0: b.y0.saturating_sub(m), x1: (b.x1 + m).min(w), y1: (b.y1 + m).min(h) }
}

/// A part of a plane that is `w` wide.
pub fn cut(plane: &[u8], w: usize, part: Bounds, of: impl Fn(u8) -> u8) -> Vec<u8> {
    (part.y0..part.y1).flat_map(|y| &plane[y * w + part.x0..y * w + part.x1]).map(|&v| of(v)).collect()
}

/// 1 where the page has a picture (everywhere when it is all one), None when nowhere.
fn picture_of(s: &Sheet, all: bool) -> Option<Vec<u8>> {
    let is_photo = s.model.paper_fraction < PAGE_PAPER;
    if all || is_photo {
        return Some(vec![1; s.w * s.h]);
    }
    if !s.fills.contains(&255) {
        return None;
    }
    let (rows, cols) = s.cells();
    Some(rows.iter().flat_map(|y| cols.iter().map(move |x| u8::from(s.fills[y * s.model.gw + x] != 0))).collect())
}

/// Lines that end at the hole run on to the line they meet in it (corners and T-junctions).
fn join_corners(rules: &mut [Rule], hole: &[u8], w: usize, h: usize) {
    let in_hole = |r: &Rule, t: f64| {
        let c = round(r.at(t));
        let (x, y) = if r.horizontal { (t, c) } else { (c, t) };
        x >= 0.0 && y >= 0.0 && x < w as f64 && y < h as f64 && hole[y as usize * w + x as usize] > 0
    };
    // each end next to the hole: of which rule, in which direction it goes on, and where it is
    let mut ends: Vec<(usize, f64, f64)> = Vec::new();
    for (k, r) in rules.iter().enumerate() {
        for (d, at) in [(1.0, r.to as f64), (-1.0, r.from as f64)] {
            if (1..=6).any(|k| in_hole(r, at + d * k as f64)) {
                ends.push((k, d, at));
            }
        }
    }
    let mut reach: Vec<(usize, f64, f64)> = Vec::new();
    for &(k, d, at) in &ends {
        let own = &rules[k];
        let mut best = f64::INFINITY;
        for (j, other) in rules.iter().enumerate().filter(|(_, o)| o.horizontal != own.horizontal) {
            // where the two meet
            let mid = other.at(own.at(at));
            let cross = own.at(mid);
            let dist = (mid - at) * d;
            if dist <= 0.0 || dist >= best {
                continue;
            }
            let (from, to) = (other.from as f64, other.to as f64);
            let goes_on = |&(k, d, _): &(usize, f64, f64)| k == j && if d > 0.0 { cross >= to } else { cross <= from };
            let covers = (cross >= from - 2.0 && cross <= to + 2.0) || ends.iter().any(goes_on);
            if covers && in_hole(own, round(at + d * (dist / 2.0))) {
                best = dist;
            }
        }
        if best < f64::INFINITY {
            reach.push((k, d, round(at + d * best)));
        }
    }
    for (k, d, at) in reach {
        *(if d > 0.0 { &mut rules[k].to } else { &mut rules[k].from }) = at as i32;
    }
}

/// Fills a hole (255) of a sheet: `photo` marks where to continue a picture rather than paper.
pub fn fill_hole(s: &Sheet, hole: &[u8], rules: &[Rule], photo: Option<&[u8]>, out: &mut [u32]) {
    let Some(photo) = photo else {
        if !fill_with_paper(s, hole, rules, out) {
            patch_fill(s, hole, out, None);
        }
        return;
    };
    let part = |of: bool| -> Vec<u8> { hole.iter().zip(photo).map(|(&hole, &photo)| if (photo != 0) == of { hole } else { 0 }).collect() };
    let (paper, mut picture) = (part(false), part(true));
    if paper.contains(&255) && !fill_with_paper(s, &paper, rules, out) {
        picture.copy_from_slice(hole);
    }
    if picture.contains(&255) {
        patch_fill(s, &picture, out, Some(photo));
    }
}
