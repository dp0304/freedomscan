//! Strokes by the network, colours by the ink analysis: which pixels are writing that goes.
use super::analysis::Analysis;
use super::lines::{Rule, covered_rules, thin_lines};
use super::seals::OWN;
use super::vote::{BOTH, FAINT, InkColour, Opinion, PLATE, SEAL, Vote, vote_strokes};
use super::{Class, Segmentation};
use crate::components::connected_runs;
use crate::num::{clamp, round};
use crate::plane::{cell_at, floats};
use crate::resample::{resample_plane, upsample_plane};

/// Most that the gray of a pencil says for writing, and how much ink of it is enough to know.
const PENCIL_LEAN: f64 = 110.0;
const PENCIL_INK: f64 = 100.0 * 100.0 * 500.0;

/// A plane of the network at the size of the page.
fn at_page_size(plane: &[u8], seen: &Segmentation, w: usize, h: usize) -> Vec<u8> {
    if (seen.width, seen.height) == (w, h) {
        return plane.to_vec();
    }
    upsample_plane(&floats(plane), seen.width, seen.height, w, h).into_iter().map(|v| v as u8).collect()
}

/// Fills `remove` with 1 where writing is, and brings the classes in line (coloured ink that is print after all, a form in brown, becomes
/// `Letterhead`). Returns the pixels where writing covers a printed line. `red`, `plain`: whether marks in red go, and ink without a colour.
pub(super) fn decide(a: &mut Analysis, seen: &Segmentation, red: bool, plain: bool, remove: &mut [u8]) -> Vec<Rule> {
    let (w, h) = (a.planes.w, a.planes.h);
    let n = w * h;
    let hand = at_page_size(seen.hand, seen, w, h);
    let print = seen.print.map_or_else(|| hand.iter().map(|v| 255 - v).collect(), |p| at_page_size(p, seen, w, h));
    let marks = seen.grading.map(|p| at_page_size(p, seen, w, h));
    // (a signature across a stamp: two inks, two decisions)
    let kind_of = |(i, k): (usize, &Class)| match k {
        Class::Pen => 1,
        Class::Red => 2,
        Class::Letterhead if a.seal.as_ref().is_some_and(|s| s[i] == OWN) => SEAL,
        Class::Letterhead => PLATE,
        _ => 0,
    };
    let kind: Vec<u8> = a.classes.iter().enumerate().map(kind_of).collect();
    let side = w.max(h) as f64;
    let gray = if plain { pencil_lean(a, &hand, &print, side) } else { 0.0 };
    let vote = vote_on_page(a, seen, &hand, &kind, gray);
    // Lines run on under the pen.
    let (mut line, mut over) = (vec![0u8; n], vec![0u8; n]);
    for i in 0..n {
        over[i] = u8::from(vote[i] == Vote::Hand || (vote[i] == Vote::Print && hand[i] >= BOTH));
        line[i] = u8::from(vote[i] == Vote::Print) & (1 - over[i]);
    }
    let mut rules = covered_rules(&line, &over, w, round(0.028 * side) as usize, round(0.045 * side) as usize);
    // The pale lines of a notebook are no highlighter: that is ten times as broad. (Now and then a piece of them is dark enough for ink, and
    // they run on under what somebody wrote.)
    let pale: Vec<u8> = a.classes.iter().map(|k| u8::from(*k == Class::Highlighter)).collect();
    let is_pale = pale.contains(&1);
    let lines = is_pale.then(|| {
        let mask: Vec<u8> = pale.iter().zip(&vote).map(|(p, v)| p | u8::from(*v != Vote::Paper)).collect();
        thin_lines(&mask, w, (0.003 * side).max(4.0), 0.015 * side)
    });
    let printed = is_pale.then(|| printed_pale(&pale, &vote, w, h));
    let on = |mask: &Option<Vec<u8>>, i: usize| mask.as_ref().is_some_and(|m| m[i] != 0);
    for i in 0..n {
        let k = a.classes[i];
        if k == Class::Highlighter {
            if (on(&lines, i) || on(&printed, i)) && vote[i] != Vote::Hand {
                a.classes[i] = Class::Letterhead;
            } else {
                remove[i] = 1;
            }
            continue;
        }
        let is_mark = marks.as_ref().map_or(k == Class::Red, |m| m[i] >= 128);
        let stays = (is_mark && !red) || (!is_mark && k != Class::Pen && !plain);
        if vote[i] == Vote::Hand && !stays {
            if !matches!(k, Class::Pen | Class::Red) {
                a.classes[i] = Class::Handwriting;
            }
            if rules[i] != Rule::None {
                a.classes[i] = Class::Dark;
            } else {
                remove[i] = 1;
            }
            continue;
        }
        if stays {
            rules[i] = Rule::None;
        }
        if vote[i] == Vote::Print {
            a.classes[i] = if kind[i] != 0 { Class::Letterhead } else { Class::Dark };
        } else if plain && matches!(k, Class::Dark | Class::Pencil) && vote[i] == Vote::Paper && hand[i] > print[i] {
            // (the faint edge of a stroke: free for the mask to grow over)
            a.classes[i] = Class::Paper;
        }
    }
    pencil_or_ink(a);
    rules
}

/// Pencil gray is a colour like others: on a page where the network finds most of the ink that the ink analysis calls pencil to be writing,
/// the rest is that pencil too, however neat. On a page where it does not, the gray is print, and says nothing.
fn pencil_lean(a: &Analysis, hand: &[u8], print: &[u8], side: f64) -> f64 {
    let (mut for_hand, mut for_print) = (0i64, 0i64);
    for (((k, &d), &p), &q) in a.classes.iter().zip(&a.planes.dark).zip(hand).zip(print) {
        let e = p as i64 - q as i64;
        if *k == Class::Pencil && e > 32 {
            for_hand += e * d as i64;
        } else if *k == Class::Pencil && e < -32 {
            for_print -= e * d as i64;
        }
    }
    let (for_hand, for_print) = (for_hand as f64, for_print as f64);
    let share = for_hand / (for_hand + for_print).max(1.0);
    let size = side / 1600.0;
    let known = ((for_hand + for_print) / (PENCIL_INK * (size * size))).min(1.0);
    known * clamp(44.0 * (libm::log((share + 0.02) / (1.02 - share)) + 1.7), 0.0, PENCIL_LEAN)
}

/// The vote over strokes for every pixel of the picture, taken on the network's own picture of the page. `kind`: which pixels of `a` have a
/// colour (`InkColour::kind`); `gray`: the lean of its pencil.
fn vote_on_page(a: &Analysis, seen: &Segmentation, hand: &[u8], kind: &[u8], gray: f64) -> Vec<Vote> {
    let (w, h) = (seen.width, seen.height);
    let p = &a.planes;
    let own;
    let dark = match seen.ink {
        Some(ink) => ink,
        None if (w, h) == (p.w, p.h) => &p.dark,
        None => {
            own = resample_plane(&floats(&p.dark), p.w, p.h, w, h).into_iter().map(|v| v as u8).collect::<Vec<_>>();
            &own
        }
    };
    let rest;
    let print = match seen.print {
        Some(print) => print,
        None => {
            rest = seen.hand.iter().map(|v| 255 - v).collect::<Vec<_>>();
            &rest
        }
    };
    // The darkness of the print, by the network alone: it must not depend on the size either.
    let mut levels = [0u32; 256];
    for (&d, _) in dark.iter().zip(print).filter(|&(&d, &p)| p >= 200 && d >= 40) {
        levels[d as usize] += 1;
    }
    let sum: u32 = levels.iter().sum();
    let mut level = 200;
    if sum > 500 {
        let mut below = 0;
        let middle = levels.iter().position(|v| {
            below += v;
            below as f64 > sum as f64 / 2.0
        });
        level = middle.unwrap_or(255);
    }
    let ink = clamp(0.09 * level as f64, 9.0, 20.0);
    let colour = colour_of_spots(a, kind, gray, w, h);
    let mut wide = vote_strokes(&Opinion { w, h, dark, hand: seen.hand, print }, ink, colour);
    // The soft edge of a stroke was paper there, and is ink in a larger picture: it goes with the stroke.
    let vote = wide.clone();
    for y in 1..h.saturating_sub(1) {
        for j in y * w + 1..(y + 1) * w - 1 {
            if vote[j] != Vote::Paper {
                continue;
            }
            let mut best = 0;
            for k in [j - 1, j + 1, j - w, j + w, j - w - 1, j - w + 1, j + w - 1, j + w + 1] {
                if vote[k] != Vote::Paper && dark[k] > best {
                    best = dark[k];
                    wide[j] = vote[k];
                }
            }
        }
    }
    let columns: Vec<usize> = (0..p.w).map(|x| cell_at(x, w, p.w)).collect();
    let mut out = vec![Vote::Paper; p.w * p.h];
    let least = ink.ceil() as u8;
    for y in 0..p.h {
        let row = &wide[cell_at(y, h, p.h) * w..][..w];
        for (x, i) in (0..p.w).zip(y * p.w..) {
            if p.dark[i] >= least || (p.dark[i] >= FAINT && hand[i] >= BOTH) {
                out[i] = row[columns[x]];
            }
        }
    }
    out
}

/// The colours of the page at the size of the network's picture. A spot has the colour of its ink when most of it is coloured.
fn colour_of_spots(a: &Analysis, kind: &[u8], gray: f64, w: usize, h: usize) -> InkColour {
    let p = &a.planes;
    let n = w * h;
    let mut out = InkColour { kind: vec![0; n], cb: vec![0; n], cr: vec![0; n], dark: vec![0; n], lean: vec![0; n] };
    // pixels of the page from (at · size / cells) on
    let part = |at: usize, cells: usize, size: usize| {
        let from = ((at * size) as f64 / cells as f64) as usize;
        from..((((at + 1) * size) as f64 / cells as f64) as usize).max(from + 1)
    };
    let columns: Vec<_> = (0..w).map(|x| part(x, w, p.w)).collect();
    for y in 0..h {
        let rows = part(y, h, p.h);
        for (x, columns) in columns.iter().enumerate() {
            let j = y * w + x;
            let (mut coloured, mut plain, mut pencil) = (0, 0, 0);
            let mut from: Option<usize> = None;
            let (mut cb, mut cr, mut dark) = (0, 0, 0);
            for v in rows.clone() {
                for i in v * p.w + columns.start..v * p.w + columns.end {
                    cb += p.cb[i] as i32;
                    cr += p.cr[i] as i32;
                    dark += p.dark[i] as i32;
                    if kind[i] != 0 {
                        coloured += 1;
                        if from.is_none_or(|from| p.dark[i] > p.dark[from]) {
                            from = Some(i);
                        }
                    } else if a.classes[i] != Class::Paper {
                        plain += 1;
                        pencil += i32::from(a.classes[i] == Class::Pencil);
                    }
                }
            }
            let all = (rows.len() * columns.len()) as i32;
            out.cb[j] = (cb / all) as i8;
            out.cr[j] = (cr / all) as i8;
            out.dark[j] = (dark / all) as u8;
            match from {
                Some(from) if coloured >= plain => out.kind[j] = kind[from],
                _ if 2 * pencil > plain => out.lean[j] = gray as i16,
                _ => {}
            }
        }
    }
    out
}

/// Pale coloured strokes that are print to the network (the double lines of a grid): of a highlighter it sees nothing but the letters under it.
fn printed_pale(pale: &[u8], vote: &[Vote], w: usize, h: usize) -> Vec<u8> {
    let runs = connected_runs(pale, w, h, true);
    let mut sums = vec![(0usize, 0usize); runs.count + 1];
    for (l, y, a, b) in runs.iter() {
        sums[l].0 += b - a;
        sums[l].1 += vote[y * w + a..y * w + b].iter().filter(|v| **v == Vote::Print).count();
    }
    let mut out = vec![0; w * h];
    for (_, y, a, b) in runs.iter().filter(|r| sums[r.0].1 as f64 > 0.6 * sums[r.0].0 as f64) {
        out[y * w + a..y * w + b].fill(1);
    }
    out
}

/// Writing without a colour: pencil where a stroke is clearly lighter than the print, black pen otherwise.
fn pencil_or_ink(a: &mut Analysis) {
    let (w, h) = (a.planes.w, a.planes.h);
    let plain: Vec<u8> = a.classes.iter().map(|k| u8::from(*k == Class::Handwriting)).collect();
    let runs = connected_runs(&plain, w, h, true);
    let mut steps = vec![(0u32, [0u32; 32]); runs.count + 1];
    for (l, y, a_, b) in runs.iter() {
        let (area, steps) = &mut steps[l];
        *area += (b - a_) as u32;
        a.planes.dark[y * w + a_..y * w + b].iter().for_each(|d| steps[(d >> 3) as usize] += 1);
    }
    let is_pencil: Vec<bool> = steps
        .iter()
        .map(|(area, steps)| {
            let mut above = 0;
            let mut v = 31;
            while v > 0 && ((above + steps[v]) as f64) < 0.15 * *area as f64 {
                above += steps[v];
                v -= 1;
            }
            ((v * 8 + 4) as f64) < 0.7 * a.print
        })
        .collect();
    for (_, y, from, to) in runs.iter().filter(|r| is_pencil[r.0]) {
        a.classes[y * w + from..y * w + to].fill(Class::Pencil);
    }
}
