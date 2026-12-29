//! EXPERIMENTAL: black-ink handwriting, precision first. It looks like print to a colour test; it is told apart by where it sits and,
//! off the printed lines, by its look:
//! - answer slots: on a blank's underline (a thin line ≥ 2.5 em, inline with print, not a table row) or inside a roomy pair of
//!   parentheses that ends its line (a choice answer);
//! - elsewhere, rows of glyphs that lean (shear of the structure tensor), are bigger or heavier than the body print, are not aligned to
//!   the pixel with upright print on their row (a table header cell), and do not sit on a printed line; heavier strokes need more
//!   evidence.
//!
//! Printed lines (protected): most glyphs like the body print, upright characters sharing one top and height or one centre line (CJK
//! print centres glyphs in the em box), a title centred on the page and indented from the text block, or a form row with blanks (its
//! labels). Bold strokes (≥ 1.55 × the body's) and strokes of figures are never taken. Upright or print-sized handwriting is missed.
use std::collections::HashMap;

use super::strokes::{Sets, Stroke, Strokes};
use super::{A4, Class, Tone};
use crate::num::{clamp, median, round};

/// Printed rules, along the rows and along the columns (1 on them).
pub(super) struct Rules<'a> {
    pub x: &'a [u8],
    pub y: &'a [u8],
}

/// A piece of a horizontal rule: its first and last row, its first column and the one after its last.
struct Segment {
    y0: usize,
    y: usize,
    x0: usize,
    x1: usize,
}

struct Black<'a> {
    cls: &'a [Class],
    strokes: &'a Strokes,
    tones: &'a [Tone],
    rules: &'a Rules<'a>,
    /// Height and stroke width of the print, and the height of its CJK characters.
    text: f64,
    breadth: f64,
    body: f64,
    /// Strokes of the size of a character, and by rows of half their height.
    chars: Vec<usize>,
    is_char: Vec<bool>,
    rows: HashMap<i64, Vec<usize>>,
    /// Structure tensor of each: xx, yy, xy.
    slant: Vec<[f64; 3]>,
    segments: Vec<Segment>,
    /// Which of them are blanks to write on.
    blank: Vec<bool>,
}

/// Height of the bands in which strokes are looked up.
fn band(text: f64) -> f64 {
    (text / 2.0).max(2.0)
}
fn shear([xx, yy, xy]: [f64; 3]) -> f64 {
    (2.0 * xy) / (xx + yy).max(1.0)
}

/// Marks what is written in black among the dark strokes. `dark`: darkness of every pixel.
pub(super) fn mark_black_ink(cls: &mut [Class], strokes: &Strokes, tones: &[Tone], rules: &Rules, dark: &[u8]) {
    let Some(page) = Black::of(cls, strokes, tones, rules, dark) else { return };
    let found = page.find();
    for l in found {
        cls[l] = Class::Handwriting;
    }
}

impl<'a> Black<'a> {
    fn of(cls: &'a [Class], strokes: &'a Strokes, tones: &'a [Tone], rules: &'a Rules<'a>, dark: &[u8]) -> Option<Self> {
        let (w, h) = (strokes.w, strokes.h);
        let all = &strokes.all;
        let scale = (w.max(h) as f64 / A4).max(0.45);
        // Print text height and stroke width (character-sized achromatic components).
        let sized = strokes.each(cls, Class::Dark).filter(|&l| {
            let s = &all[l];
            // (Noise specks of a dim photo are no text.)
            !(s.h() < 6.0 * scale || s.h() > h as f64 / 20.0 || s.w() > 4.0 * s.h() || s.area < 20.0 * scale * scale)
        });
        let heights: Vec<f64> = sized.map(|l| all[l].h()).collect();
        if heights.len() < 20 {
            return None;
        }
        let text = median(&heights);
        let printed = strokes.each(cls, Class::Dark).filter(|&l| {
            let s = &all[l];
            !(s.h() < 0.5 * text || s.h() > 1.5 * text || s.w() > 4.0 * s.h())
        });
        let breadth = median(&printed.map(|l| tones[l].width()).collect::<Vec<_>>()).max(0.5);
        let mut is_char = vec![false; strokes.count + 1];
        let mut chars = Vec::new();
        for l in 1..=strokes.count {
            let s = &all[l];
            if !matches!(cls[l], Class::Dark | Class::Pen | Class::Pencil)
                || s.h() < 0.3 * text
                || s.h() > 4.0 * text
                || s.w() > 12.0 * text
                || s.area < 0.04 * text * text
            {
                continue;
            }
            is_char[l] = true;
            chars.push(l);
        }
        // CJK body height: area-weighted median height of print-sized glyphs (a CJK glyph holds more ink than a digit); steadier than
        // the plain median, which digits and radicals pull down.
        let body = {
            let mut glyphs: Vec<&Stroke> = chars.iter().filter(|&&l| cls[l] == Class::Dark).map(|&l| &all[l]).collect();
            glyphs.retain(|s| !(s.h() < 0.6 * text || s.h() > 1.8 * text));
            let total = glyphs.iter().fold(0.0, |t, s| t + s.area);
            glyphs.sort_by(|a, b| a.h().total_cmp(&b.h()));
            let mut sum = 0.0;
            let middle = glyphs.iter().find(|s| {
                sum += s.area;
                sum >= total / 2.0
            });
            middle.map_or(text, |s| s.h().max(text))
        };
        // Orientation of the strokes (structure tensor over the component and its 1-px rim): handwriting leans, with forward-slanted
        // downstrokes and horizontals rising to the right (左低右高); both give a positive gx·gy. Print strokes are axis-aligned and
        // its diagonals cancel.
        let mut slant = vec![[0i64; 3]; strokes.count + 1];
        let lab = &strokes.labels;
        for y in 1..h.saturating_sub(1) {
            for i in y * w + 1..(y + 1) * w - 1 {
                let near = [lab[i], lab[i - 1], lab[i + 1], lab[i - w], lab[i + w]];
                let Some(&l) = near.iter().find(|l| **l != 0) else { continue };
                if !is_char[l as usize] {
                    continue;
                }
                let at = |i: usize| dark[i] as i64;
                let gx = 2 * (at(i + 1) - at(i - 1)) + at(i + 1 - w) - at(i - 1 - w) + at(i + 1 + w) - at(i - 1 + w);
                let gy = 2 * (at(i + w) - at(i - w)) + at(i + w - 1) - at(i - w - 1) + at(i + w + 1) - at(i - w + 1);
                let s = &mut slant[l as usize];
                *s = [s[0] + gx * gx, s[1] + gy * gy, s[2] + gx * gy];
            }
        }
        let slant = slant.into_iter().map(|s| s.map(|v| v as f64)).collect();
        let mut rows: HashMap<i64, Vec<usize>> = HashMap::new();
        for &l in &chars {
            rows.entry((all[l].middle() / 2.0 / band(text)).floor() as i64).or_default().push(l);
        }
        let mut page = Self {
            cls,
            strokes,
            tones,
            rules,
            text,
            breadth,
            body,
            chars,
            is_char,
            rows,
            slant,
            segments: segments(rules.x, w),
            blank: Vec::new(),
        };
        page.blank = page.blanks();
        Some(page)
    }

    fn s(&self, l: usize) -> &Stroke {
        &self.strokes.all[l]
    }
    fn is_dark(&self, l: usize) -> bool {
        self.cls[l] == Class::Dark
    }

    /// Other strokes within two bands of the middle of `l`.
    fn near(&self, l: usize) -> impl Iterator<Item = usize> + '_ {
        let r = (self.s(l).middle() / 2.0 / band(self.text)).floor() as i64;
        (r - 2..=r + 2).filter_map(|r| self.rows.get(&r)).flatten().copied().filter(move |&o| o != l)
    }

    /// Blanks: a thin line ≥ 2.5 em long (not the bar of 一 / 二, a fraction, or the bottom strokes of a bold heading run together),
    /// inline with printed text, not part of a table (no ruled row just above it, no vertical rule crossing it).
    fn blanks(&self) -> Vec<bool> {
        let (w, h, text) = (self.strokes.w, self.strokes.h, self.text);
        let is_inline = |sg: &Segment| {
            self.chars.iter().any(|&c| {
                let s = self.s(c);
                if !self.is_dark(c) || (s.y1 - sg.y as f64).abs() > 0.6 * text || s.h() > 1.6 * text {
                    return false;
                }
                let left = sg.x0 as f64 - s.x1;
                let right = s.x0 - sg.x1 as f64;
                (left >= -2.0 && left <= 2.0 * text) || (right >= -2.0 && right <= 2.0 * text)
            })
        };
        let inline: Vec<bool> = self.segments.iter().map(is_inline).collect();
        let is_blank = |(g, sg): (usize, &Segment)| {
            let length = (sg.x1 - sg.x0) as f64;
            if !inline[g]
                || length > 0.6 * w as f64
                || length < 2.5 * text
                || (sg.y - sg.y0 + 1) as f64 > (0.15 * text).max(2.0)
                || !self.is_free_above(sg)
            {
                return false;
            }
            let in_table = self.segments.iter().zip(&inline).enumerate().any(|(k, (o, &inline))| {
                let overlap = o.x1.min(sg.x1) as f64 - o.x0.max(sg.x0) as f64;
                k != g && !inline && o.y + 2 < sg.y && (sg.y - o.y) as f64 <= 3.0 * text && overlap > 0.5 * length
            });
            let crossed = |y: usize| self.rules.y[y * w + sg.x0..y * w + sg.x1].iter().any(|r| *r != 0);
            !in_table && !crossed(sg.y) && !(sg.y > 1 && crossed(sg.y - 2)) && !(sg.y + 2 < h && crossed(sg.y + 2))
        };
        self.segments.iter().enumerate().map(is_blank).collect()
    }

    /// Paper above part of a segment: an underline extends beyond what is written on it; the bottom strokes of a bold heading run
    /// together have their glyphs above them all along.
    fn is_free_above(&self, sg: &Segment) -> bool {
        let w = self.strokes.w;
        let top = round(sg.y0 as f64 - 0.6 * self.text).max(0.0) as usize;
        let (mut run, mut best) = (0, 0);
        for x in sg.x0..sg.x1 {
            let ink = (top..(sg.y0 + 1).saturating_sub(2)).any(|y| self.strokes.labels[y * w + x] != 0);
            run = if ink { 0 } else { run + 1 };
            best = best.max(run);
        }
        best as f64 >= 0.5 * self.text
    }

    fn is_on_blank(&self, l: usize) -> bool {
        let s = self.s(l);
        self.segments.iter().zip(&self.blank).any(|(sg, &blank)| {
            let y = sg.y as f64;
            blank
                && !(y < s.y1 - 0.35 * s.h() || y > s.y1 + 0.6 * self.text)
                && (sg.x1 as f64).min(s.x1) - (sg.x0 as f64).max(s.x0) > 0.5 * s.w()
        })
    }

    /// Hand-like by its own look: bigger than the print, heavier strokes, slanted.
    fn hand_score(&self, h: f64, breadth: f64, shear: f64) -> f64 {
        1.2 * clamp((h / self.body - 0.95) / 0.2, -1.0, 1.6)
            + 0.8 * clamp((breadth / self.breadth - 1.05) / 0.3, -1.0, 1.0)
            + clamp((shear - 0.06) / 0.06, -1.0, 1.5)
    }
    fn own_score(&self, l: usize) -> f64 {
        self.hand_score(self.s(l).h(), self.tones[l].width(), shear(self.slant[l]))
    }

    /// A glyph of the body print: Latin or digit to CJK height, upright (bold print has heavier strokes but no lean).
    fn is_like_print(&self, l: usize) -> bool {
        let h = self.s(l).h();
        h >= 0.65 * self.body && h <= 1.2 * self.body && shear(self.slant[l]).abs() <= 0.06
    }

    fn is_parenthesis(&self, l: usize) -> bool {
        let s = self.s(l);
        let (w, h) = (s.w(), s.h());
        self.is_dark(l) && w <= 0.45 * h && w >= 0.14 * h && h >= 0.8 * self.text && h <= 1.8 * self.text
    }

    /// Which way a parenthesis opens: "(" bulges to the left (−1: its middle third lies left of its ends), a bar to neither side (0).
    fn bulge(&self, l: usize) -> i32 {
        let s = self.s(l);
        let w = self.strokes.w;
        let (mut middle, mut ends) = ((0usize, 0usize), (0usize, 0usize));
        for y in s.y0 as usize..=s.y1 as usize {
            let t = (y as f64 - s.y0) / s.h();
            let part = if (1.0 / 3.0..2.0 / 3.0).contains(&t) { &mut middle } else { &mut ends };
            for x in (s.x0 as usize..=s.x1 as usize).filter(|x| self.strokes.labels[y * w + x] as usize == l) {
                *part = (part.0 + x, part.1 + 1);
            }
        }
        if middle.1 == 0 || ends.1 == 0 {
            return 0;
        }
        let d = middle.0 as f64 / middle.1 as f64 - ends.0 as f64 / ends.1 as f64;
        if d.abs() < 0.15 * s.w() {
            0
        } else if d < 0.0 {
            -1
        } else {
            1
        }
    }

    /// Choice slots: a pair of parentheses (curved: a bar | is no parenthesis) ≥ 2.2 em apart with nothing printed between them; the
    /// content short (≤ 3.5 em).
    fn is_in_parentheses(&self, l: usize) -> bool {
        let (s, text) = (self.s(l), self.text);
        let middle = s.middle() / 2.0;
        let centred = |o: usize| (self.s(o).middle() / 2.0 - middle).abs() <= 0.5 * text;
        let (mut left, mut right) = ((-1.0, 0), (self.strokes.w as f64, 0));
        for o in self.near(l).filter(|&o| self.is_parenthesis(o) && centred(o)) {
            let p = self.s(o);
            if p.x1 < s.x0 && s.x0 - p.x1 <= 5.0 * text && p.x1 > left.0 {
                left = (p.x1, o);
            }
            if p.x0 > s.x1 && p.x0 - s.x1 <= 5.0 * text && p.x0 < right.0 {
                right = (p.x0, o);
            }
        }
        let (from, to) = (left.0, right.0);
        if left.1 == 0 || right.1 == 0 || to - from < 2.2 * text || to - from > 6.0 * text || s.x1 - s.x0 > 3.5 * text {
            return false;
        }
        if self.bulge(left.1) != -1 || self.bulge(right.1) != 1 {
            return false;
        }
        // A slot is roomy: what is written fills ≤ 60 % of it ("（样本）" in a title fills it).
        let (mut x0, mut x1) = (s.x0, s.x1);
        for o in self.near(l).filter(|&o| o != left.1 && o != right.1 && centred(o) && self.cls[o] != Class::Red) {
            let p = self.s(o);
            if p.x0 > from && p.x1 < to {
                (x0, x1) = (x0.min(p.x0), x1.max(p.x1));
            }
        }
        if x1 - x0 + 1.0 > 0.6 * (to - from - 1.0) {
            return false;
        }
        // An answer slot ends its line (or the sentence: punctuation follows); "(10分)如图" does not.
        let end = self.s(right.1).x1;
        let goes_on = self.near(l).any(|o| {
            let p = self.s(o);
            self.is_dark(o) && centred(o) && p.x0 > end && p.x0 - end <= 1.2 * text && p.h() >= 0.5 * text
        });
        let printed = |o: usize| {
            let p = self.s(o);
            self.is_dark(o) && !self.is_parenthesis(o) && centred(o) && p.x0 > from && p.x1 < to && self.own_score(o) < 1.5
        };
        !goes_on && !self.near(l).any(printed)
    }

    /// Sets of dark characters on one row with small gaps, of one lettering.
    fn runs(&self, dark: &[usize]) -> Vec<Vec<usize>> {
        let mut sets = Sets::new(dark.len());
        for i in 0..dark.len() {
            let a = self.s(dark[i]);
            for j in i + 1..dark.len() {
                let b = self.s(dark[j]);
                let gap = b.x0 - a.x1;
                if gap > 4.0 * self.text {
                    break;
                }
                let (hi, lo) = (a.h().max(b.h()), a.h().min(b.h()));
                if gap > 0.7 * hi.max(self.text) || a.y1.min(b.y1) - a.y0.max(b.y0) + 1.0 < 0.5 * lo {
                    continue;
                }
                // Same lettering: similar heights (punctuation and small marks join anything).
                if lo >= 0.6 * self.text && hi > 1.3 * lo {
                    continue;
                }
                sets.join(i, j);
            }
        }
        sets.groups(dark)
    }

    /// Printed lines: components on one row (gaps ≤ 1.5 em, no rule between them). A line is printed when a good share of its glyphs
    /// look like the body print, when its characters share one top and height (a title or heading in a bigger or bolder face), or when
    /// it holds a blank (the labels of a form row). Answers in its slots are found by themselves; nothing else on it is handwriting.
    /// Returns which strokes are on one.
    fn printed(&self, dark: &[usize]) -> Vec<bool> {
        let (w, text) = (self.strokes.w, self.text);
        // Bars (一, —, =, −) join the glyphs on either side; they are no characters themselves.
        let mut members: Vec<usize> = (1..=self.strokes.count)
            .filter(|&l| {
                let s = self.s(l);
                self.is_dark(l)
                    && !(s.h() > 4.0 * text || s.w() > 12.0 * text)
                    && (self.is_char[l] || (s.w() >= 0.3 * text && s.w() <= 3.0 * text && s.h() <= 0.3 * text))
            })
            .collect();
        members.sort_by(|&a, &b| self.s(a).x0.total_cmp(&self.s(b).x0));
        // A dash or bar long enough to count as a rule (no component then) bridges a wider gap.
        let bridged = |a: &Stroke, b: &Stroke| {
            let (x0, x1) = (a.x1 as usize + 1, b.x0 as usize);
            let rows = a.y0.max(b.y0) as usize..=a.y1.min(b.y1).max(0.0) as usize;
            a.y1.min(b.y1) >= a.y0.max(b.y0)
                && rows.into_iter().any(|y| {
                    let on = (x0..x1).filter(|x| self.rules.x[y * w + x] != 0).count();
                    on as f64 >= 0.6 * (b.x0 - a.x1 - 1.0)
                })
        };
        let rule_between = |a: &Stroke, b: &Stroke| {
            let y = round((a.y0.max(b.y0) + a.y1.min(b.y1)) / 2.0) as usize;
            (a.x1 as usize + 1..b.x0 as usize).any(|x| self.rules.y[y * w + x] != 0)
        };
        let mut sets = Sets::new(members.len());
        for i in 0..members.len() {
            let a = self.s(members[i]);
            for j in i + 1..members.len() {
                let b = self.s(members[j]);
                let gap = b.x0 - a.x1;
                if gap > 4.0 * text {
                    break;
                }
                if gap > 1.5 * text && !bridged(a, b) {
                    continue;
                }
                let flat = !self.is_char[members[i]] || !self.is_char[members[j]];
                let off = if flat {
                    (a.middle() / 2.0 - b.middle() / 2.0).abs() > 0.5 * text
                } else {
                    a.y1.min(b.y1) - a.y0.max(b.y0) + 1.0 < 0.5 * a.h().min(b.h())
                };
                if off || sets.of(i) == sets.of(j) || rule_between(a, b) {
                    continue;
                }
                sets.join(i, j);
            }
        }
        // The text block's left edge (2nd percentile of where the glyphs start).
        let mut starts: Vec<f64> = dark.iter().map(|&l| self.s(l).x0).collect();
        starts.sort_unstable_by(f64::total_cmp);
        let left = if starts.is_empty() { 0.0 } else { starts[(0.02 * (starts.len() - 1) as f64) as usize] };
        let mut out = vec![false; self.strokes.count + 1];
        for line in sets.groups(&members) {
            // (all dark characters are members: those of the line in the same order)
            let line: Vec<usize> = line.into_iter().filter(|&l| self.is_char[l]).collect();
            if !line.is_empty() && self.is_printed(&line, &members, left) {
                line.iter().for_each(|&l| out[l] = true);
            }
        }
        out
    }

    fn is_printed(&self, line: &[usize], members: &[usize], left: f64) -> bool {
        let (w, text) = (self.strokes.w as f64, self.text);
        let tall: Vec<usize> = line.iter().copied().filter(|&l| self.s(l).h() >= 0.75 * text).collect();
        let n = tall.len() as f64;
        let like = tall.iter().filter(|&&l| self.is_like_print(l)).count();
        let aligned = tall.len() >= 4 && self.aligned(&tall, |a| (0.05 * a.h()).max(1.0)) >= 0.6;
        let (mut x0, mut x1, mut y0, mut y1) = (w, 0.0f64, self.strokes.h as f64, 0.0f64);
        for s in line.iter().map(|&l| self.s(l)) {
            (x0, x1, y0, y1) = (x0.min(s.x0), x1.max(s.x1), y0.min(s.y0), y1.max(s.y1));
        }
        let blank = self.segments.iter().zip(&self.blank).any(|(sg, &blank)| {
            let y = sg.y as f64;
            blank && y >= y0 && y <= y1 + 0.6 * text && sg.x1 as f64 >= x0 - 3.0 * text && sg.x0 as f64 <= x1 + 3.0 * text
        });
        // CJK print centres every glyph in its em box: the glyph centres of a printed line agree to the pixel even where heights
        // differ (a bold title broken into pieces at low resolution).
        let centred = tall.len() >= 5 && {
            let centres: Vec<f64> = tall.iter().map(|&l| self.s(l).middle()).collect();
            let middle = median(&centres);
            let off = median(&centres.iter().map(|v| (v - middle).abs()).collect::<Vec<_>>()) / 2.0;
            off <= 0.015 * median(&tall.iter().map(|&l| self.s(l).h()).collect::<Vec<_>>())
        };
        // A title or heading centred on the page: the row (everything beside this line at its height) spans ≥ 30 % of the width,
        // centred to 3 %, and starts indented from the left edge of the text block (a question line with notes in the right margin can
        // be centred too).
        let title = tall.len() >= 3 && {
            let (mut from, mut to) = (x0, x1);
            for s in members.iter().map(|&l| self.s(l)) {
                if s.y1.min(y1) - s.y0.max(y0) + 1.0 >= 0.5 * s.h().min(y1 - y0 + 1.0) {
                    (from, to) = (from.min(s.x0), to.max(s.x1));
                }
            }
            to - from >= 0.3 * w && ((from + to) / 2.0 - w / 2.0).abs() <= 0.03 * w && from - left >= 0.05 * w
        };
        // Shared top line and height, or shared centres, only count for an upright line: handwriting written evenly can line up as well
        // (at ~110 dpi a pixel is 5 % of a glyph), but it leans.
        let upright = shear(self.slant_of(&tall)) < 0.14;
        (like >= 2 && like as f64 >= 0.34 * n) || (upright && (aligned || centred)) || title || blank
    }

    fn slant_of(&self, ls: &[usize]) -> [f64; 3] {
        ls.iter().fold([0.0; 3], |t, &l| std::array::from_fn(|c| t[c] + self.slant[l][c]))
    }

    /// The largest share of strokes that have one top and one height, as exactly as `near` says for the one they are compared with.
    fn aligned(&self, ls: &[usize], near: impl Fn(&Stroke) -> f64) -> f64 {
        let like = |a: &usize| {
            let a = self.s(*a);
            let near = near(a);
            ls.iter().map(|&b| self.s(b)).filter(|b| (b.y0 - a.y0).abs() <= near && (b.h() - a.h()).abs() <= near).count()
        };
        ls.iter().map(like).max().unwrap_or(0) as f64 / ls.len() as f64
    }

    /// The strokes that are written in black.
    fn find(&self) -> Vec<usize> {
        let text = self.text;
        let mut dark: Vec<usize> = self.chars.iter().copied().filter(|&l| self.is_dark(l)).collect();
        dark.sort_by(|&a, &b| self.s(a).x0.total_cmp(&self.s(b).x0));
        let runs = self.runs(&dark);
        // Slots first (per component): printed text never sits on a blank's underline or inside an answer slot; still keep a glyph that
        // is plainly part of a printed row there (≥ 2 neighbours of the same height and top).
        let mut out: Vec<usize> = dark.iter().copied().filter(|&l| self.is_answer(l)).collect();
        // Runs anywhere else (answer areas, table cells, margins): judged by their look as a whole. They must lean (print is upright;
        // bold or large print is upright too) and be bigger or heavier than the body print, and not share one top line and height like a
        // printed row.
        let printed = self.printed(&dark);
        let mut run_of = vec![usize::MAX; self.strokes.count + 1];
        for (k, run) in runs.iter().enumerate() {
            run.iter().for_each(|&l| run_of[l] = k);
        }
        for (k, run) in runs.iter().enumerate().filter(|(_, run)| !run.iter().any(|&l| printed[l])) {
            let high = run.iter().fold(0.0f64, |m, &l| m.max(self.s(l).h()));
            let area = run.iter().fold(0.0, |t, &l| t + self.s(l).area);
            // (A curve or line of a figure is no lettering.)
            if area < 0.25 * text * text || high > 2.2 * self.body {
                continue;
            }
            let breadth = run.iter().fold(0.0, |t, &l| t + self.tones[l].width() * self.s(l).area) / area;
            let lean = shear(self.slant_of(run));
            let tall: Vec<usize> = run.iter().copied().filter(|&l| self.s(l).h() >= 0.6 * high).collect();
            let mut score = self.hand_score(median(&tall.iter().map(|&l| self.s(l).h()).collect::<Vec<_>>()), breadth, lean);
            if tall.len() >= 4 {
                // Print glyphs share one top line and height (to the pixel); handwriting jitters.
                let share = self.aligned(&tall, |_| (0.04 * high).max(1.0));
                if share >= 0.6 {
                    score -= 2.0;
                } else if share <= 0.4 {
                    score += 0.5;
                }
            }
            // The same across the row, past table rules: a printed cell (a bold header) shares centre line and height with the (upright)
            // print in the other cells to the pixel.
            let matched = tall.iter().filter(|&&l| {
                let a = self.s(l);
                let near = (0.04 * a.h()).max(1.0);
                let same = self.near(l).filter(|&o| {
                    let b = self.s(o);
                    self.is_dark(o)
                        && run_of[o] != k
                        && (b.middle() - a.middle()).abs() <= 2.0 * near
                        && (b.h() - a.h()).abs() <= near
                        && shear(self.slant[o]).abs() <= 0.06
                });
                same.take(2).count() >= 2
            });
            if matched.count() as f64 >= (0.5 * tall.len() as f64).max(1.0) {
                score -= 2.0;
            }
            // Heavy strokes (bold print, a broad pen, or a pen stroke run into a printed label) need more evidence the heavier they are;
            // bold strokes (≥ 1.55 × the body print) are no pen.
            let heavy = breadth / self.breadth;
            if !(lean < 0.08 || heavy > 1.55 || score - 4.0 * (heavy - 1.25).max(0.0) < 2.2) {
                out.extend(run.iter().filter(|&&l| !self.is_like_print(l)));
            }
        }
        out
    }

    /// Whether a stroke is an answer in a slot.
    fn is_answer(&self, l: usize) -> bool {
        let s = self.s(l);
        if s.h() < 0.5 * self.text || s.w() < 0.12 * self.text {
            return false;
        }
        let blank = self.is_on_blank(l);
        if !blank && !self.is_in_parentheses(l) {
            return false;
        }
        if self.is_like_print(l) || (!blank && self.own_score(l) < 1.0) {
            return false;
        }
        let h = s.h();
        let regular = self.near(l).filter(|&o| {
            let b = self.s(o);
            self.is_dark(o)
                && !self.is_parenthesis(o)
                && (b.x0 - s.x1).max(s.x0 - b.x1) <= 1.5 * h.max(b.h())
                && (b.h() - h).abs() <= 0.15 * h
                && (b.y0 - s.y0).abs() <= 0.12 * h
                && (b.y1 - s.y1).abs() <= 0.12 * h
                && self.is_on_blank(o) == blank
        });
        regular.take(2).count() < 2 || (blank && self.own_score(l) >= 1.5)
    }
}

/// Rows of the mask of horizontal rules (gaps ≤ 2 px), each merged with the overlapping one in the row above.
fn segments(rules: &[u8], w: usize) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for (y, row) in rules.chunks_exact(w).enumerate() {
        let mut next: Vec<usize> = Vec::new();
        let mut x = 0;
        while let Some(start) = row[x..].iter().position(|r| *r != 0).map(|k| x + k) {
            // the last pixel before a gap of three or more
            let mut last = start;
            x = start + 1;
            while x < w && x - last <= 3 {
                if row[x] != 0 {
                    last = x;
                }
                x += 1;
            }
            let (x0, x1) = (start, last + 1);
            let hit = open.iter().rev().copied().find(|&g| {
                let s = &out[g];
                s.x1.min(x1) as f64 - s.x0.max(x0) as f64 >= 0.5 * (s.x1 - s.x0).min(x1 - x0) as f64
            });
            match hit {
                Some(g) => {
                    let s = &mut out[g];
                    (s.y, s.x0, s.x1) = (y, s.x0.min(x0), s.x1.max(x1));
                    if !next.contains(&g) {
                        next.push(g);
                    }
                }
                None => {
                    out.push(Segment { y0: y, y, x0, x1 });
                    next.push(out.len() - 1);
                }
            }
        }
        open = next;
    }
    out
}
