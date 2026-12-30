//! Smart eraser: somebody brushes over something, draws a box or taps, and it is gone, the ink itself, not a patch of the page. Table lines and
//! rules that run through stay, neighbouring print is not nibbled at, and what comes to light is the page's own paper (light, shadow,
//! grain) or, in a photo, more of the photo (see `inpaint`).
use crate::components::{Bounds, Runs, connected_runs};
use crate::image::{Image, Point};
use crate::inpaint::{fill_hole, grown};
use crate::morph::dilate;
use crate::num::{blue, clamp, green, hypot, luma_of, red, round};
use crate::rules::{Rule, Search, Veil, find_dividers, find_rules, strip_for};
use crate::sheet::{Sheet, Whole};
use crate::sort;

/// A way of the brush.
pub struct Stroke {
    pub radius: f64,
    pub points: Vec<Point>,
}

/// What to erase, in pixels of the page.
#[derive(Default)]
pub struct Target<'a> {
    pub strokes: Vec<Stroke>,
    /// Everything inside goes: x, y, width, height.
    pub boxes: Vec<[f64; 4]>,
    /// A brush mask of the size of the page (≥ 128 = brushed).
    pub mask: Option<&'a [u8]>,
    /// The word, stamp, line or drawing under the finger.
    pub tap: Option<Point>,
}

#[derive(Clone, Copy)]
pub struct Options {
    /// The brush means the ink under it; else exactly the brushed area is filled, whatever it shows (lines still run on).
    pub snap: bool,
    /// What goes is a line of text. In a small cut-out of a page the borders of a cell can look like a picture; where most of the line stands
    /// on paper, all of it does.
    pub text: bool,
}

/// What goes, and what comes in its place.
pub struct Plan<'a> {
    pub sheet: Sheet<'a>,
    /// 255 = goes.
    pub hole: Vec<u8>,
    /// Rules that stay and are drawn through the hole.
    rules: Vec<Rule>,
    /// 1 where the hole lies in a picture.
    photo: Option<Vec<u8>>,
}

impl Plan<'_> {
    /// Fills the hole in; `out`: the pixels of the whole page.
    pub fn fill(&self, out: &mut [u32]) {
        fill_hole(&self.sheet, &self.hole, &self.rules, self.photo.as_deref(), out);
    }

    /// Writes the hole into a mask of the whole page.
    pub fn mark(&self, mask: &mut [u8]) {
        let (s, w) = (&self.sheet, self.sheet.img.width);
        for (row, y) in self.hole.chunks_exact(s.w).zip(s.frame.y0..) {
            mask[y * w + s.frame.x0..][..s.w].copy_from_slice(row);
        }
    }

    /// Bounds of the hole on the page.
    pub fn bounds(&self) -> Option<Bounds> {
        let (s, f) = (&self.sheet, self.sheet.frame);
        let mut b = Bounds::none(s.w, s.h);
        for (y, row) in self.hole.chunks_exact(s.w).enumerate() {
            if let (Some(from), Some(to)) = (row.iter().position(|&v| v != 0), row.iter().rposition(|&v| v != 0)) {
                b.add(y, from, to + 1);
            }
        }
        (b.x1 > 0).then_some(Bounds { x0: b.x0 + f.x0, y0: b.y0 + f.y0, x1: b.x1 + f.x0, y1: b.y1 + f.y0 })
    }
}

/// The page without what the target means, and what that was. None when there is nothing to erase.
pub fn erase<'a>(page: Whole<'a>, t: &Target, o: Options) -> Option<(Image, Plan<'a>)> {
    let plan = select(page, t, o)?;
    let mut out = page.img.clone();
    plan.fill(&mut out.px);
    Some((out, plan))
}

/// Bounds of the target in whole pixels; None when it is empty or outside the page.
fn reach_of(img: &Image, t: &Target) -> Option<Bounds> {
    let (w, h) = (img.width, img.height);
    let mut b = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    let mut add = |x0: f64, y0: f64, x1: f64, y1: f64| b = [b[0].min(x0), b[1].min(y0), b[2].max(x1), b[3].max(y1)];
    for s in &t.strokes {
        for p in &s.points {
            add(p.x - s.radius, p.y - s.radius, p.x + s.radius, p.y + s.radius);
        }
    }
    for [x, y, w, h] in &t.boxes {
        add(*x, *y, x + w, y + h);
    }
    for (y, row) in t.mask.iter().flat_map(|mask| mask.chunks_exact(w)).enumerate() {
        if let (Some(from), Some(to)) = (row.iter().position(|&v| v >= 128), row.iter().rposition(|&v| v >= 128)) {
            add(from as f64, y as f64, to as f64 + 1.0, y as f64 + 1.0);
        }
    }
    let [x0, y0] = [b[0], b[1]].map(|v| v.floor().max(0.0));
    let (x1, y1) = (b[2].ceil().min(w as f64), b[3].ceil().min(h as f64));
    (x1 > x0 && y1 > y0).then_some(Bounds { x0: x0 as usize, y0: y0 as usize, x1: x1 as usize, y1: y1 as usize })
}

const BRUSHED: u8 = 1;
const BOXED: u8 = 2;

/// The target painted into a mask of the frame.
fn paint(img: &Image, frame: Bounds, t: &Target) -> Vec<u8> {
    let (w, h) = (frame.width(), frame.height());
    let (left, top) = (frame.x0 as f64, frame.y0 as f64);
    let mut area = vec![0u8; w * h];
    for s in &t.strokes {
        for (k, b) in s.points.iter().enumerate() {
            let a = &s.points[k.saturating_sub(1)];
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let length = dx * dx + dy * dy;
            let span = |a: f64, b: f64, start: f64, n: usize| {
                let from = ((a.min(b) - s.radius).floor() - start).max(0.0);
                let to = (n as f64 - 1.0).min((a.max(b) + s.radius).ceil() - start);
                if to >= from { from as usize..to as usize + 1 } else { 0..0 }
            };
            for y in span(a.y, b.y, top, h) {
                let py = y as f64 + top + 0.5 - a.y;
                for x in span(a.x, b.x, left, w) {
                    let px = x as f64 + left + 0.5 - a.x;
                    let u = if length > 0.0 { clamp((px * dx + py * dy) / length, 0.0, 1.0) } else { 0.0 };
                    let (ex, ey) = (px - u * dx, py - u * dy);
                    if ex * ex + ey * ey <= s.radius * s.radius {
                        area[y * w + x] = BRUSHED;
                    }
                }
            }
        }
    }
    for [x, y, bw, bh] in &t.boxes {
        let place = |v: f64, start: f64, n: usize| clamp(round(v) - start, 0.0, n as f64) as usize;
        let (x0, x1) = (place(*x, left, w), place(x + bw, left, w));
        for y in place(*y, top, h)..place(y + bh, top, h) {
            if x1 > x0 {
                area[y * w + x0..y * w + x1].fill(BOXED);
            }
        }
    }
    if let Some(mask) = t.mask {
        for (row, y) in area.chunks_exact_mut(w).zip(frame.y0..) {
            for (a, _) in row.iter_mut().zip(&mask[y * img.width + frame.x0..]).filter(|(_, m)| **m >= 128) {
                *a = BRUSHED;
            }
        }
    }
    area
}

pub fn select<'a>(page: Whole<'a>, t: &Target, o: Options) -> Option<Plan<'a>> {
    let img = page.img;
    let strip = strip_for(img.long_side());
    if let Some(tap) = t.tap.filter(|_| t.strokes.is_empty() && t.boxes.is_empty() && t.mask.is_none()) {
        return tapped(page, tap, strip);
    }
    // enough around it to follow lines out of the target and to find blank paper
    let frame = grown(reach_of(img, t)?, (9 * strip).max(64), img.width, img.height);
    let mut area = paint(img, frame, t);
    let s = Sheet::of(page, frame, Some(&area));
    if let Some(plan) = t.tap.and_then(|tap| tapped(page, tap, strip)) {
        merge(&mut area, &s, &plan);
    }
    let photo = picture_under(&s, &area, if o.text { 0.5 } else { 0.0 });
    let all = rules_of(&s, strip, Some(&area));
    let (keep, drop) = sort_rules(all, &area, &s, strip);
    let hole = if o.snap {
        pick_ink(&s, &area, photo.as_deref(), &keep, &drop)
    } else {
        area.iter().map(|&a| if a != 0 { 255 } else { 0 }).collect()
    };
    hole.contains(&255).then_some(Plan { sheet: s, hole, rules: keep, photo })
}

fn rules_of(s: &Sheet, strip: usize, veil: Option<&[u8]>) -> Vec<Rule> {
    // Faint printed rules count from lower contrast on than other ink: their length confirms them.
    let level = round(0.75 * s.level).max(s.base as f64 + 5.0) as u8;
    let search = Search { level, strip, most: clamp(round(s.side / 260.0), 3.0, 14.0) };
    let mut rules = find_rules(&s.dark, s.w, s.h, search, veil.map(|mask| Veil { mask, blind: false }));
    rules.extend(find_dividers(&s.dark, s.w, s.h, &rules, search));
    rules
}

/// 1 where the page has a large picture or fill that is not plain; None when the target touches none, or less of it than `share` of the
/// target.
fn picture_under(s: &Sheet, area: &[u8], share: f64) -> Option<Vec<u8>> {
    if !s.fills.contains(&255) {
        return None;
    }
    let (w, h) = (s.w, s.h);
    let m = round(s.side / 40.0) as usize;
    let ring = dilate(&area.iter().map(|&a| u8::from(a != 0)).collect::<Vec<_>>(), w, m, m);
    let mut out = vec![0u8; w * h];
    let (rows, cols) = s.cells();
    // Is the fill plain around the target? How much of it is darker than its surroundings, and how far the light parts are from a plane
    // (a + b x + c y).
    let whole = area.iter().filter(|&&a| a != 0).count();
    let (mut inside, mut rough, mut seen) = (0, 0, 0);
    let mut plane = Plane::default();
    for (y, row) in rows.iter().enumerate() {
        for (x, col) in cols.iter().enumerate() {
            let (i, c) = (y * w + x, row * s.model.gw + col);
            if s.fills[c] == 0 {
                continue;
            }
            out[i] = 1;
            inside += usize::from(area[i] != 0);
            if ring[i] == 0 {
                continue;
            }
            seen += 1;
            if s.dark[i] as f64 > s.level + 8.0 {
                rough += 1;
                continue;
            }
            let p = s.model.small.px[c];
            let v = 0.3 * red(p) as f64 + 0.6 * green(p) as f64 + 0.1 * blue(p) as f64;
            plane.add((x as f64 - w as f64 / 2.0) / 100.0, (y as f64 - h as f64 / 2.0) / 100.0, v);
        }
    }
    if inside == 0 || (inside as f64) < share * whole as f64 {
        return None;
    }
    (rough as f64 > 0.3 * seen as f64 || plane.error() > 0.045).then_some(out)
}

/// Sums for the plane that fits best.
#[derive(Default)]
struct Plane([f64; 10]);

impl Plane {
    fn add(&mut self, a: f64, b: f64, v: f64) {
        for (sum, t) in self.0.iter_mut().zip([1.0, a, b, a * a, a * b, b * b, v, a * v, b * v, v * v]) {
            *sum += t;
        }
    }

    /// RMS distance from it, relative to the mean.
    fn error(&self) -> f64 {
        let [n, a, b, aa, ab, bb, v, av, bv, vv] = self.0;
        if n < 10.0 {
            return 0.0;
        }
        let (ma, mb, mv) = (a / n, b / n, v / n);
        let (caa, cab, cbb) = (aa / n - ma * ma, ab / n - ma * mb, bb / n - mb * mb);
        let (cav, cbv, cvv) = (av / n - ma * mv, bv / n - mb * mv, vv / n - mv * mv);
        let det = caa * cbb - cab * cab;
        let (ka, kb) = if det > 1e-9 { ((cav * cbb - cbv * cab) / det, (cbv * caa - cav * cab) / det) } else { (0.0, 0.0) };
        (cvv - ka * cav - kb * cbv).max(0.0).sqrt() / mv.max(1.0)
    }
}

/// Which rules stay, and which go. Those that go on outside the target stay, and so do those that hang on such a rule: the dividers of a table
/// whose cells are cleared. One that is covered from end to end goes when it stands alone in a box, or when the brush followed it: when
/// there is little else under the brush.
fn sort_rules(rules: Vec<Rule>, area: &[u8], s: &Sheet, strip: usize) -> (Vec<Rule>, Vec<Rule>) {
    let (w, h) = (s.w, s.h);
    /// A rule that is covered, how much ink that is, and whether a box did it.
    struct Covered {
        at: usize,
        ink: f64,
        boxed: bool,
    }
    let mut keep: Vec<usize> = Vec::new();
    let mut covered: Vec<Covered> = Vec::new();
    for (at, r) in rules.iter().enumerate() {
        let (mut under, mut boxed) = (0, 0);
        for t in r.from..=r.to {
            let c = clamp(round(r.at(t as f64)), 0.0, if r.horizontal { h } else { w } as f64 - 1.0) as isize;
            let i = if r.horizontal { c * w as isize + t as isize } else { t as isize * w as isize + c };
            let a = area.get(i as usize).copied().unwrap_or(0); // (its end may lie beyond the frame)
            under += i32::from(a != 0);
            boxed += i32::from(a == BOXED);
        }
        let outside = r.to - r.from + 1 - under;
        if under > 0 && (outside as f64) < (0.5 * strip as f64).max(0.15 * under as f64) {
            covered.push(Covered { at, ink: under as f64 * r.thick, boxed: boxed == under });
        } else {
            keep.push(at);
        }
    }
    let mut gone = vec![false; rules.len()];
    if !covered.is_empty() {
        let mut band = vec![0u8; w * h];
        mark(&rules, w, h, 1, &mut band);
        let level = s.ink();
        let other = band.iter().zip(area).zip(&s.dark).filter(|((band, area), dark)| **area != 0 && **band == 0 && **dark >= level).count();
        let lines = covered.iter().fold(0.0, |a, c| a + c.ink);
        if (other as f64) < 0.4 * lines {
            covered.iter().for_each(|c| gone[c.at] = true);
        } else {
            // the grid: from the rules that stay to those that end on them, and on
            let mut loose = covered;
            loop {
                let (hang, rest): (Vec<Covered>, Vec<Covered>) =
                    loose.into_iter().partition(|c| keep.iter().any(|&k| meet(&rules[c.at], &rules[k])));
                loose = rest;
                if hang.is_empty() {
                    break;
                }
                keep.extend(hang.iter().map(|c| c.at));
            }
            loose.iter().filter(|c| c.boxed).for_each(|c| gone[c.at] = true);
        }
    }
    let mut gone = gone.into_iter();
    let (drop, keep) = rules.into_iter().partition(|_| gone.next() == Some(true));
    (keep, drop)
}

/// Do two rules cross or touch?
fn meet(a: &Rule, b: &Rule) -> bool {
    if a.horizontal == b.horizontal {
        return false;
    }
    let t = b.at(a.at((a.from as f64 + a.to as f64) / 2.0)); // where b is, along a
    let u = a.at(t); // and a, along b
    let slack = 4.0 + a.thick + b.thick;
    let on = |v: f64, r: &Rule| v >= r.from as f64 - slack && v <= r.to as f64 + slack;
    on(t, a) && on(u, b)
}

/// Every pixel of the band of a rule.
fn band(r: &Rule, w: usize, h: usize, mut each: impl FnMut(usize)) {
    let half = r.thick / 2.0 + 1.0;
    let (along, across, length, breadth) = if r.horizontal { (1, w, w, h) } else { (w, 1, h, w) };
    for t in r.within(length) {
        let c = r.at(t as f64);
        let (first, last) = (round(c - half).max(0.0), round(c + half).min(breadth as f64 - 1.0));
        if last >= first {
            (first as usize..=last as usize).for_each(|y| each(y * across + t * along));
        }
    }
}

fn mark(rules: &[Rule], w: usize, h: usize, value: u8, out: &mut [u8]) {
    for r in rules {
        band(r, w, h, |i| out[i] = value);
    }
}

/// The ink the target means. Pieces of ink that lie mostly under the brush go entirely, those only grazed stay, large ones (a drawing, a
/// stamp, a word crossed by a pen) lose what is covered.
fn pick_ink(s: &Sheet, area: &[u8], photo: Option<&[u8]>, keep: &[Rule], drop: &[Rule]) -> Vec<u8> {
    let (w, h, level) = (s.w, s.h, s.ink());
    let n = w * h;
    let mut hole = vec![0u8; n];
    let mut rule = vec![0u8; n];
    mark(keep, w, h, 1, &mut rule);
    let is_photo = |i: usize| photo.is_some_and(|photo| photo[i] != 0);
    let ink: Vec<u8> = (0..n).map(|i| u8::from(s.dark[i] >= level && rule[i] == 0 && !is_photo(i))).collect();
    let runs = connected_runs(&ink, w, h, true);
    let (total, boxes) = runs.measured(w, h);
    let mut under = vec![0u32; runs.count + 1];
    for (c, y, a, b) in runs.iter() {
        under[c] += area[y * w + a..y * w + b].iter().filter(|&&v| v != 0).count() as u32;
    }
    #[derive(Clone, Copy, PartialEq)]
    enum Fate {
        Stays,
        Goes,
        /// What is covered goes.
        Partly,
    }
    const GRAZED: f64 = 0.25;
    const MEANT: f64 = 0.6;
    let small = s.side / 40.0; // a letter
    let mut fate: Vec<Fate> = (0..=runs.count)
        .map(|c| {
            if under[c] == 0 {
                return Fate::Stays;
            }
            let f = under[c] as f64 / total[c] as f64;
            let size = boxes[c].width().max(boxes[c].height()) as f64;
            if f >= MEANT && (size <= 3.0 * small || f > 0.92) {
                Fate::Goes
            } else if f > GRAZED || size > 1.6 * small {
                Fate::Partly
            } else {
                Fate::Stays
            }
        })
        .collect();
    // a stroke of the same letter that sticks out of the brush: small, touched, and closer to what goes than letters or lines are to each
    // other
    let mut heights: Vec<f64> =
        (1..=runs.count).filter(|&c| fate[c] == Fate::Goes && total[c] >= 12).map(|c| boxes[c].height() as f64).collect();
    if !heights.is_empty() {
        sort::numbers(&mut heights);
        let height = small.min(heights[(0.75 * (heights.len() - 1) as f64) as usize]);
        let mut gone = vec![0u8; n];
        for (_, y, a, b) in runs.iter().filter(|r| fate[r.0] == Fate::Goes) {
            gone[y * w + a..y * w + b].fill(1);
        }
        let r = round(0.12 * height).max(1.0) as usize;
        let near = dilate(&gone, w, r, r);
        for (c, y, a, b) in runs.iter() {
            let fits = boxes[c].height() as f64 <= 0.6 * height && boxes[c].width() as f64 <= height;
            if fate[c] == Fate::Stays && under[c] != 0 && fits && near[y * w + a..y * w + b].iter().any(|&v| v != 0) {
                fate[c] = Fate::Goes;
            }
        }
    }
    for (c, y, a, b) in runs.iter() {
        match fate[c] {
            Fate::Goes => hole[y * w + a..y * w + b].fill(255),
            Fate::Partly => (y * w + a..y * w + b).filter(|&i| area[i] != 0).for_each(|i| hole[i] = 255),
            Fate::Stays => {}
        }
    }
    for r in drop {
        band(r, w, h, |i| {
            if s.dark[i] as f64 >= s.base as f64 + 3.0 {
                hole[i] = 255;
            }
        });
    }
    if photo.is_some() {
        (0..n).filter(|&i| is_photo(i) && area[i] != 0).for_each(|i| hole[i] = 255);
    }
    // ink that lies on a rule that stays: where the band is darker than the rule itself
    for r in keep {
        let over = r.dark as f64 + (2.0 * (s.level - s.base as f64)).max(14.0);
        if over < 250.0 {
            band(r, w, h, |i| {
                if area[i] != 0 && s.dark[i] as f64 > over {
                    hole[i] = 255;
                }
            });
        }
    }
    soft_edge(s, &mut hole, &ink, &rule);
    hole
}

/// Grows the selected ink over its soft edge, but not into other ink.
fn soft_edge(s: &Sheet, hole: &mut [u8], ink: &[u8], rule: &[u8]) {
    let r = clamp(round(s.side / 900.0), 1.0, 4.0) as usize;
    let near = dilate(hole, s.w, r + 1, r + 1);
    let core = dilate(hole, s.w, r, r);
    let edge = s.base as i32 + 3;
    for (i, hole) in hole.iter_mut().enumerate() {
        let is_other = ink[i] != 0 && rule[i] == 0;
        if *hole == 0 && near[i] != 0 && !is_other && (core[i] != 0 || s.dark[i] as i32 > edge) {
            *hole = 255;
        }
    }
}

/// Adds a tapped selection to the area of another sheet.
fn merge(area: &mut [u8], s: &Sheet, plan: &Plan) {
    let own = &plan.sheet;
    for (i, _) in plan.hole.iter().enumerate().filter(|(_, v)| **v != 0) {
        let (x, y) = (i % own.w + own.frame.x0, i / own.w + own.frame.y0);
        if x >= s.frame.x0 && x < s.frame.x1 && y >= s.frame.y0 && y < s.frame.y1 {
            area[(y - s.frame.y0) * s.w + x - s.frame.x0] = BRUSHED;
        }
    }
}

/// Colour of ink relative to the paper: red − luma and blue − luma at full darkness.
#[derive(Clone, Copy)]
struct Tone {
    r: f64,
    b: f64,
    chroma: f64,
}
/// Chroma from which ink counts as coloured.
const TINTED: f64 = 45.0;

/// Tone of the ink closest to (tx, ty), from the pixels around the closest one.
fn ink_tone(s: &Sheet, ink: &[u8], tx: usize, ty: usize, finger: f64) -> Option<Tone> {
    let (w, h) = (s.w, s.h);
    let around = |v: usize, r: usize, n: usize| v.saturating_sub(r)..=(v + r).min(n - 1);
    let reach = finger.ceil() as usize;
    let mut best: Option<(usize, usize, usize)> = None;
    for y in around(ty, reach, h) {
        for x in around(tx, reach, w) {
            let d = x.abs_diff(tx).pow(2) + y.abs_diff(ty).pow(2);
            if ink[y * w + x] != 0 && best.is_none_or(|b| d < b.0) {
                best = Some((d, x, y));
            }
        }
    }
    let (_, bx, by) = best?;
    let (mut r, mut b, mut n) = (0.0, 0.0, 0.0);
    let q = round(finger / 4.0).max(2.0) as usize;
    for y in around(by, q, h) {
        for i in around(bx, q, w).map(|x| y * w + x).filter(|&i| ink[i] != 0) {
            let p = s.rel[i];
            let light = luma_of(p);
            r += red(p) as f64 - light;
            b += blue(p) as f64 - light;
            n += s.dark[i] as f64;
        }
    }
    let (r, b) = ((255.0 * r) / n, (255.0 * b) / n);
    Some(Tone { r, b, chroma: hypot(r, b) })
}

/// The ink pixels of the same colour (coloured ink: the same hue; black and grey: no colour).
fn same_ink(s: &Sheet, ink: &[u8], tone: Tone) -> Vec<u8> {
    let is_same = |i: usize| {
        let p = s.rel[i];
        let light = luma_of(p);
        let k = 255.0 / s.dark[i] as f64;
        let (r, b) = (k * (red(p) as f64 - light), k * (blue(p) as f64 - light));
        let c = hypot(r, b);
        if tone.chroma > TINTED { c > 0.4 * tone.chroma && (r * tone.r + b * tone.b) / (c * tone.chroma) > 0.8 } else { c < 1.6 * TINTED }
    };
    ink.iter().enumerate().map(|(i, &v)| u8::from(v != 0 && is_same(i))).collect()
}

/// What lies under a tap: the piece of ink next to the finger and everything that belongs to it (letters of the word, parts of the stamp,
/// strokes of the drawing) by distance and colour. A tap on a rule takes the rule.
fn tapped<'a>(page: Whole<'a>, tap: Point, strip: usize) -> Option<Plan<'a>> {
    let (width, height) = (page.img.width, page.img.height);
    if !(tap.x >= 0.0 && tap.y >= 0.0 && tap.x < width as f64 && tap.y < height as f64) {
        return None;
    }
    let side = page.img.long_side() as f64;
    let (px, py) = (tap.x as usize, tap.y as usize);
    let frame = grown(Bounds { x0: px, y0: py, x1: px + 1, y1: py + 1 }, round(side / 5.0) as usize, width, height);
    let s = Sheet::of(page, frame, None);
    let (w, h, level) = (s.w, s.h, s.ink());
    let mut rules = rules_of(&s, strip, None);
    let n = w * h;
    let mut rule = vec![0u8; n];
    mark(&rules, w, h, 1, &mut rule);
    let ink: Vec<u8> = s.dark.iter().zip(&rule).map(|(&d, &r)| u8::from(d >= level && r == 0)).collect();
    let (tx, ty) = (px - frame.x0, py - frame.y0);
    let finger = side / 90.0;
    let tone = ink_tone(&s, &ink, tx, ty, finger);
    // only ink of that kind: a seal and the text under it, a signature on a line of print are one connected thing otherwise
    let alike = tone.map(|tone| same_ink(&s, &ink, tone));
    let runs = connected_runs(alike.as_deref().unwrap_or(&ink), w, h, true);
    let (area, boxes) = runs.measured(w, h);
    let gap = gaps(&runs, tx, ty);
    let mut first = 0;
    for c in 1..=runs.count {
        if area[c] >= 4 && (first == 0 || gap[c] < gap[first]) {
            first = c;
        }
    }
    // a rule, when it is closer than any ink
    let mut on_rule: Option<(usize, f64)> = None;
    for (k, r) in rules.iter().enumerate() {
        let (t, own) = if r.horizontal { (tx, ty) } else { (ty, tx) };
        if (t as i32) < r.from || t as i32 > r.to {
            continue;
        }
        let d = (own as f64 - r.at(t as f64)).abs();
        if on_rule.is_none_or(|(_, least)| d < least) {
            on_rule = Some((k, d));
        }
    }
    let mut hole = vec![0u8; n];
    if let Some((k, _)) = on_rule.filter(|&(_, off)| off <= finger && (first == 0 || off * off < gap[first] as f64)) {
        mark(&rules[k..=k], w, h, 255, &mut hole);
        rules.remove(k);
        soft_edge(&s, &mut hole, &ink, &rule);
        return Some(Plan { sheet: s, hole, rules, photo: None });
    }
    if first == 0 || gap[first] as f64 > finger * finger {
        return None;
    }
    // Grow the group: near enough for its size. A stamp's parts lie within its ring, letters of a word within half a letter.
    let tinted = tone.is_some_and(|t| t.chroma > TINTED);
    let size_of = |c: usize| boxes[c].width().max(boxes[c].height()) as f64;
    let mut in_group = vec![false; runs.count + 1];
    in_group[first] = true;
    let mut queue = vec![first];
    let mut size = size_of(first);
    while let Some(q) = queue.pop() {
        for c in 1..=runs.count {
            if in_group[c] {
                continue;
            }
            let (a, b) = (boxes[c], boxes[q]);
            let dx = a.x0.saturating_sub(b.x1).max(b.x0.saturating_sub(a.x1)) as f64;
            let dy = a.y0.saturating_sub(b.y1).max(b.y0.saturating_sub(a.y1)) as f64;
            let scale = size.min(side / 12.0);
            let near = if tinted { dx <= 0.45 * scale && dy <= 0.45 * scale } else { dx <= 0.32 * scale && dy <= 0.22 * scale };
            if near {
                in_group[c] = true;
                size = size.max(if tinted { size_of(c) } else { size_of(c).min(1.6 * size) });
                queue.push(c);
            }
        }
    }
    for (_, y, a, b) in runs.iter().filter(|r| in_group[r.0]) {
        hole[y * w + a..y * w + b].fill(255);
    }
    soft_edge(&s, &mut hole, &ink, &rule);
    Some(Plan { sheet: s, hole, rules, photo: None })
}

/// Squared distance from a pixel to each piece of ink.
fn gaps(runs: &Runs, x: usize, y: usize) -> Vec<usize> {
    let mut gap = vec![usize::MAX; runs.count + 1];
    for (c, row, a, b) in runs.iter() {
        let dx = if x < a { a - x } else { (x + 1).saturating_sub(b) };
        gap[c] = gap[c].min(dx * dx + row.abs_diff(y).pow(2));
    }
    gap
}
