//! Print in a colour, which is no pen: a logo and what belongs to it, and the lines and labels of a form.
use std::collections::HashSet;

use super::seals::Seal;
use super::strokes::Strokes;
use super::{Class, Tone, is_coloured};
use crate::fills::Strong;

fn cos_between(a: f64, b: f64) -> f64 {
    libm::cos(a - b)
}
pub(super) fn same_hue(a: f64, b: f64) -> bool {
    cos_between(a, b) > 0.9
}

/// What a letterhead is found by.
enum Logo {
    Seal,
    /// A printed area: ground already.
    Area,
    Stroke(usize),
}

/// A coloured logo is no pen: a solid area far wider than any stroke, near the upper or lower edge. What is printed beside it in its
/// colour (the name of the firm, the line below) belongs to it. `width`: breadth of a stroke; `unit`: pixels of the page for each one
/// at 200 dpi.
pub(super) fn keep_letterhead(
    cls: &mut [Class],
    strokes: &Strokes,
    tones: &[Tone],
    width: impl Fn(usize) -> f64,
    seals: &[Seal],
    areas: &[Strong],
    unit: f64,
) -> bool {
    let (w, h) = (strokes.w as f64, strokes.h as f64);
    let all = &strokes.all;
    let mut logos: Vec<(Logo, [f64; 4], f64)> =
        seals.iter().map(|s| (Logo::Seal, [s.x - s.rx, s.x + s.rx, s.y - s.ry, s.y + s.ry], libm::atan2(s.cr, s.cb))).collect();
    logos.extend(areas.iter().map(|f| (Logo::Area, [f.x0 * w, f.x1 * w, f.y0 * h, f.y1 * h], libm::atan2(f.cr, f.cb))));
    for l in 1..=strokes.count {
        let s = &all[l];
        if is_coloured(cls[l]) && s.area >= 900.0 * unit * unit && width(l) >= 13.0 * unit {
            logos.push((Logo::Stroke(l), [s.x0, s.x1, s.y0, s.y1], tones[l].hue()));
        }
    }
    let mut any = false;
    for (logo, [x0, x1, y0, y1], hue) in logos {
        let mid = (y0 + y1) / 2.0;
        // (at the foot of a page a stamp stands next to signatures, not to a firm's name)
        if mid > 0.22 * h && (matches!(logo, Logo::Seal) || mid < 0.9 * h) {
            continue;
        }
        let high = y1 - y0 + 1.0;
        for q in 1..=strokes.count {
            let s = &all[q];
            if cls[q] == Class::Pencil && s.y0 >= y0 - 0.1 * high && s.y1 <= y1 + 0.1 * high {
                cls[q] = Class::Dark; // (small grey print)
            }
            if matches!(logo, Logo::Stroke(l) if l == q) || !is_coloured(cls[q]) || s.y1 < y0 - 0.4 * high || s.y0 > y1 + 0.6 * high {
                continue;
            }
            let inside = s.x0 >= x0 - 0.2 * high && s.x1 <= x1 + 0.2 * high;
            if inside || cos_between(tones[q].hue(), hue) > 0.75 {
                cls[q] = Class::Letterhead;
            }
        }
        if let Logo::Stroke(l) = logo {
            cls[l] = Class::Letterhead;
        }
        any = true;
    }
    any
}

/// The colour a form is printed in, and its lines.
pub(super) struct FormColour {
    pub hue: f64,
    pub lines: HashSet<usize>,
}

/// Forms are printed in a colour of their own (brown, green or blue lines and labels), and that is no pen: the hue of the page's long
/// straight lines and the strokes they are part of, or None when it has none in a colour. `text`: height of the text.
pub(super) fn form_colour(cls: &[Class], strokes: &Strokes, tones: &[Tone], cb: &[i8], cr: &[i8], text: f64) -> Option<FormColour> {
    struct Line {
        l: usize,
        hue: f64,
        length: f64,
    }
    let (w, h) = (strokes.w, strokes.h);
    let long = crate::num::round(0.07 * w.max(h) as f64);
    // Straight pieces of coloured strokes, `long` and longer; rows of one line count once.
    let mut lines: Vec<Line> = Vec::new();
    for l in (1..=strokes.count).filter(|&l| is_coloured(cls[l])) {
        let s = &strokes.all[l];
        for up in [false, true] {
            let [u0, u1, v0, v1] = if up { [s.y0, s.y1, s.x0, s.x1] } else { [s.x0, s.x1, s.y0, s.y1] };
            if u1 - u0 + 1.0 < long {
                continue;
            }
            let (u0, u1, v0, v1) = (u0 as usize, u1 as usize, v0 as usize, v1 as usize);
            let at = |u: usize, v: usize| if up { u * w + v } else { v * w + u };
            // the row of the last piece, its first pixel and the one after its last
            let mut last: Option<(usize, usize, usize)> = None;
            for v in v0..=v1 {
                let mut u = u0;
                while u <= u1 {
                    if strokes.labels[at(u, v)] as usize != l {
                        u += 1;
                        continue;
                    }
                    let from = u;
                    while u <= u1 && strokes.labels[at(u, v)] as usize == l {
                        u += 1;
                    }
                    if ((u - from) as f64) < long {
                        continue;
                    }
                    // (else the next row of the line above it)
                    if !last.is_some_and(|(row, a, b)| v - row <= 3 && from < b && u > a) {
                        // Its own colour: a pen that crosses it belongs to the same stroke.
                        let sum = |of: &[i8]| (from..u).map(|t| of[at(t, v)] as i32).sum::<i32>() as f64;
                        lines.push(Line { l, hue: libm::atan2(sum(cr), sum(cb)), length: (u - from) as f64 });
                    }
                    last = Some((v, from, u));
                }
            }
        }
    }
    let mut best: Option<(f64, f64)> = None;
    for a in &lines {
        let same: Vec<&Line> = lines.iter().filter(|b| same_hue(a.hue, b.hue)).collect();
        let length = same.iter().fold(0.0, |t, b| t + b.length);
        if same.len() < 4 || length < 1.5 * w as f64 || best.is_some_and(|b| b.1 >= length) {
            continue;
        }
        let sum = |of: fn(f64) -> f64| same.iter().fold(0.0, |t, b| t + b.length * of(b.hue));
        best = Some((libm::atan2(sum(libm::sin), sum(libm::cos)), length));
    }
    let hue = best?.0;
    // Is print in that colour too, or is it ruled paper with writing on it?
    let written: Vec<usize> = (1..=strokes.count)
        .filter(|&l| {
            let s = &strokes.all[l];
            is_coloured(cls[l]) && s.h() >= 0.4 * text && s.h() <= 3.0 * text && s.x1 - s.x0 < 12.0 * text && same_hue(tones[l].hue(), hue)
        })
        .collect();
    let (mut print, mut all) = (0.0, 0.0);
    for run in strokes.runs_of(&written, text) {
        let e = strokes.evenness(&run);
        if e.pairs >= 6 {
            all += run.len() as f64;
            print += run.len() as f64 * e.even;
        }
    }
    if all < 5.0 || print < 0.4 * all {
        return None;
    }
    Some(FormColour { hue, lines: lines.iter().filter(|a| same_hue(a.hue, hue)).map(|a| a.l).collect() })
}
