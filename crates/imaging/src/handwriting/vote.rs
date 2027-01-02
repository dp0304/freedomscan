//! From the opinion of a network about every pixel to a decision about every stroke.
//!
//! The network gives two probabilities per pixel, writing and print. Cutting along their 50 % line would leave crumbs of strokes and
//! bite into letters, and one letter alone is often hard to tell. So the page is taken apart into regions of ink with one opinion and
//! one colour; every region says how likely it is writing (`evidence`), and the evidence is pooled along words and lines, because what
//! stands together comes from the same hand or the same press. Only at the seams, where a pen crosses print, the opinion about the
//! single pixel decides.
use std::collections::HashMap;

use crate::channel::box_blur;
use crate::components::{Runs, regions};
use crate::num::{clamp, hypot, round};
use crate::sort;

/// What the network says, at the size of the page: probabilities 0..255; and the darkness relative to the paper.
pub(super) struct Opinion<'a> {
    pub w: usize,
    pub h: usize,
    pub dark: &'a [u8],
    pub hand: &'a [u8],
    pub print: &'a [u8],
}

/// The colour of the ink, per pixel.
pub(super) struct InkColour {
    /// Inks that cannot come from one pen have different numbers (`PLATE`, `SEAL`: not from a pen at all), 0 = no colour.
    pub kind: Vec<u8>,
    /// Colour relative to the paper and the darkness that belongs to it: of every pixel, for the edges of strokes too.
    pub cb: Vec<i8>,
    pub cr: Vec<i8>,
    pub dark: Vec<u8>,
    /// What the gray of ink without a colour says: added to writing − print, −255..255.
    pub lean: Vec<i16>,
}

/// `InkColour::kind` of what the ink analysis takes for the colour of a form or a letterhead …
pub(super) const PLATE: u8 = 3;
/// … and of a stamp, which it knows by its frame.
pub(super) const SEAL: u8 = 4;
/// What that says for print, unless the network finds the ink to be writing nearly everywhere …
const PRESSED: f64 = 180.0;
/// … and where the ink itself is gray: black letters in a frame of that colour, but pencil on such lines, too.
const ON_PLATE: f64 = 60.0;

/// What a pixel is, after the vote.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u8)]
pub(super) enum Vote {
    #[default]
    Paper,
    Hand,
    Print,
}

/// Both probabilities above this: a crossing. The ink there belongs to the print, or the line would get a gap.
pub(super) const BOTH: u8 = 128;
/// Fewer pixels than this (on a page 1600 pixels long) are no letter, and too few for an opinion.
const CRUMB: f64 = 14.0;
/// A stroke gets fainter towards its ends than ink has to be to count: there the network has to be sure.
pub(super) const FAINT: u8 = 7;
/// Where both probabilities together stay below this the network sees no stroke: a shaded cell of a table, a photo.
const NOTHING: f64 = 12.0;

// The numbers of the vote, found by search on pages with fonts and hands that the network never saw
// (packages/vision/train/handwriting). Lengths are for a page 1600 pixels long.

/// What the network says of writing where it means none (0..255).
const FLOOR: u8 = 16;
/// Share of writing from which a spot starts a region of its own.
const CUT: f64 = 0.45;
/// log(writing ÷ print) at which both are equally likely: the network has been taught to spare print.
const ZERO: f64 = -1.8;
const SLOPE: f64 = 0.94;
/// Most that one region says for itself, and to its neighbours.
const MOST: f64 = 4.4;
/// Regions smaller than this say less.
const FULL: f64 = 75.0;
/// Print this sure stays, whoever stands next to it.
const SURE: f64 = -1.8;
/// The same for ink in a colour, unless most ink of its hue is writing.
const SURE_COLOUR: f64 = -3.0;
/// How much of its neighbours' evidence a region takes over.
const SHARE: f64 = 0.24;
const TOUCHING: f64 = 4.9;
/// Distance at which two letters have a third of the say in each other, in letter heights.
const GAP: f64 = 0.65;
/// Weight of how dark sure writing and sure print are on this page (pencil is paler), and the most it says.
const TONE: f64 = 1.0;
const TONE_MOST: f64 = 4.9;
/// Steps of darkness (of 32) by which two strokes in one place have a third of the say in each other.
const UNLIKE: f64 = 14.0;
/// Evidence it takes to remove something: print lost is worse than a trace of a pen. For a page with 5 % writing …
const COST: f64 = 1.84;
/// … and how much more where there is less of it: a page that is all print gives nothing away.
const RARE: f64 = 0.13;
/// The same for ink in a colour, which is a pen more often than not (`ink_leans` has its say in the evidence).
const COLOURED: f64 = -1.5;
/// How far print reaches into a pen that crosses it.
const SEAM: f64 = 5.0;
/// Print from which a patch inside a stroke stays: under the stroke, and where the network sees no writing at all.
const UNDER: u8 = 130;
const ALONE: u8 = 190;
/// The least of such a patch: a few pixels are the network's doubt, a minus sign is ten.
const PATCH: f64 = 10.0;

const TONES: usize = 32;
/// Ink with less colour than this has none (`Region::cb`, `cr`; a blue pen has 0.3).
const GRAY: f64 = 0.06;
/// Two inks that JPEG does not make alike: the red of a tick, the blue of the line it crosses.
const OTHER: f64 = 0.4;

/// Ink of one opinion and one colour.
#[derive(Clone, Default)]
struct Region {
    area: f64,
    /// Sums over the pixels.
    hand: f64,
    print: f64,
    lean: f64,
    kind: u8,
    /// Colour of the ink: its Cb and Cr in relation to what it takes away from the paper. However thin and blurred a stroke is, the sums
    /// over it have this relation, and print and pen have their own.
    cb: f32,
    cr: f32,
    taken: f64,
    /// Where the network is sure, writing − print times the darkness, summed for each side.
    for_hand: f64,
    for_print: f64,
    /// Darkness of the darkest sixth, in 32 steps.
    tone: u8,
    /// First and last column and row.
    x0: i32,
    y0: i32,
    x1: i32,
    y1: i32,
    /// A ruled line, a box, a table, a large figure: has nothing to do with what stands beside it, in it or on it.
    large: bool,
}

impl Region {
    fn w(&self) -> i32 {
        self.x1 - self.x0 + 1
    }
    fn h(&self) -> i32 {
        self.y1 - self.y0 + 1
    }
    fn hue(&self) -> f64 {
        libm::atan2(self.cr as f64, self.cb as f64)
    }
    /// How much more writing than print the network sees (as a logarithm).
    fn says(&self) -> f64 {
        libm::log((self.hand + 200.0) / (self.print + 200.0))
    }
}

/// The regions 1 … of a page, and the one of every pixel (0: paper).
struct Regions {
    all: Vec<Region>,
    at: Vec<u32>,
    runs: Runs,
}

/// The edge of a coloured stroke is too pale to show a colour, and JPEG blurs what there is. It belongs to the stroke beside it: ink without
/// a colour takes that of clearly darker ink next to it, unless it has quite another one after all.
fn grow_edges(colour: &mut InkColour, dark: &[u8], w: usize, reach: usize) {
    let InkColour { kind, cb, cr, dark: depth, .. } = colour;
    let n = kind.len();
    let (cb, cr, depth) = (&*cb, &*cr, &*depth);
    let share = |i: usize| {
        let (b, r) = (cb[i] as f64, cr[i] as f64);
        let taken = (depth[i] as f64 - 0.476 * b - 0.2293 * r).max(6.0);
        (b / taken, r / taken)
    };
    let mut front: Vec<usize> = (0..n).filter(|&i| kind[i] != 0).collect();
    for _ in 0..reach {
        let mut next = Vec::new();
        for &i in &front {
            let x = i % w;
            let beside = [(x > 0).then(|| i - 1), (x + 1 < w).then_some(i + 1), i.checked_sub(w), (i + w < n).then_some(i + w)];
            for j in beside.into_iter().flatten() {
                if kind[j] != 0 || dark[j] < FAINT || dark[j] as f64 > 0.8 * dark[i] as f64 {
                    continue;
                }
                let ((b0, r0), (b1, r1)) = (share(i), share(j));
                if hypot(b0 - b1, r0 - r1) <= OTHER {
                    kind[j] = kind[i];
                    next.push(j);
                }
            }
        }
        front = next;
    }
}

fn take_apart(o: &Opinion, ink: f64, scale: f64, colour: &InkColour) -> Regions {
    let (w, h) = (o.w, o.h);
    let n = w * h;
    let ink = ink.ceil() as u8;
    let (mut hand, mut print) = (vec![0f32; n], vec![0f32; n]);
    let mut is_ink = vec![false; n];
    for i in 0..n {
        let (d, a, b) = (o.dark[i], o.hand[i], o.print[i]);
        is_ink[i] = d >= ink || (d >= FAINT && a >= BOTH);
        // (a crossing speaks for both sides, so for none)
        if is_ink[i] && !(a >= BOTH && b >= BOTH) {
            hand[i] = a.saturating_sub(FLOOR) as f32;
            print[i] = b as f32;
        }
    }
    let r = round(2.0 * scale).max(1.0) as usize;
    let (hands, prints) = (box_blur(&hand, w, h, r), box_blur(&print, w, h, r));
    let mut split = vec![0u8; n];
    for i in (0..n).filter(|&i| is_ink[i]) {
        let (a, b) = (hands[i] as f64, prints[i] as f64);
        if !((o.hand[i] as f64 + o.print[i] as f64) < NOTHING && a + b < NOTHING) {
            split[i] = 1 + u8::from(a >= CUT * (a + b)) + 2 * colour.kind[i];
        }
    }
    let runs = regions(&split, w, h);
    let mut at = vec![0u32; n];
    let none = Region { x0: w as i32, y0: h as i32, x1: -1, y1: -1, ..Region::default() };
    let mut all = vec![none; runs.count + 1];
    let mut steps = vec![[0u32; TONES]; runs.count + 1];
    // Pixels in long straight runs: the sides of boxes and tables.
    let long = 40.0 * scale;
    let is_run = |length: usize| length as f64 >= 0.6 * long;
    let mut straight = vec![0f64; runs.count + 1];
    for (k, y, a, b) in runs.iter() {
        at[y * w + a..y * w + b].fill(k as u32);
        let (o_, step) = (&mut all[k], &mut steps[k]);
        o_.area += (b - a) as f64;
        o_.kind = colour.kind[y * w + a];
        (o_.x0, o_.x1) = (o_.x0.min(a as i32), o_.x1.max(b as i32 - 1));
        (o_.y0, o_.y1) = (o_.y0.min(y as i32), o_.y1.max(y as i32));
        if is_run(b - a) {
            straight[k] += (b - a) as f64;
        }
        for i in y * w + a..y * w + b {
            o_.hand += hand[i] as f64;
            o_.print += print[i] as f64;
            step[(o.dark[i] >> 3) as usize] += 1;
            if colour.kind[i] == 0 {
                o_.lean += colour.lean[i] as f64;
            }
            let (cb, cr, d) = (colour.cb[i] as f64, colour.cr[i] as f64, colour.dark[i] as f64);
            o_.cb += cb as f32;
            o_.cr += cr as f32;
            // (255 − the mean of red, green and blue)
            o_.taken += d - 0.476 * cb - 0.2293 * cr;
            let e = o.hand[i] as i32 - o.print[i] as i32;
            if e > 32 {
                o_.for_hand += e as f64 * d;
            } else if e < -32 {
                o_.for_print -= e as f64 * d;
            }
        }
    }
    for o in &mut all[1..] {
        let taken = o.taken.max(1.0);
        (o.cb, o.cr) = ((o.cb as f64 / taken) as f32, (o.cr as f64 / taken) as f32);
        // (pencil that touches a blue line is no blue ink)
        if o.kind == 0 || o.area < CRUMB * scale * scale || hypot(o.cb as f64, o.cr as f64) >= GRAY {
            continue;
        }
        if o.kind >= PLATE {
            o.lean = -ON_PLATE * o.area;
        }
        o.kind = 0;
    }
    stretches_of_regions(&at, w, |k, length| {
        if is_run(length) {
            straight[k] += length as f64;
        }
    });
    for (k, o) in all.iter_mut().enumerate().skip(1) {
        let mut above = 0;
        let mut v = TONES - 1;
        while v > 0 && ((above + steps[k][v]) as f64) < 0.15 * o.area {
            above += steps[k][v];
            v -= 1;
        }
        o.tone = v as u8;
        let (wide, high) = (o.w() as f64, o.h() as f64);
        let (longer, shorter) = (wide.max(high), wide.min(high));
        // (thick digits that run into each other have long rows, too, but fill their box)
        let is_box = longer > long && straight[k] > 0.5 * o.area && o.area < 0.5 * wide * high;
        // (the side of one cell in the pale colour of its table: short, but no written 1 is as straight, and the network sees print)
        let piece = o.kind != 0 && longer >= long / 2.0 && shorter <= 1.0 + 0.12 * longer && o.print + 200.0 > 8.0 * (o.hand + 200.0);
        o.large = (wide > long && high < 0.08 * wide)
            || (high > long && wide < 0.08 * high)
            || wide > 0.2 * w as f64
            || high > 0.15 * h as f64
            || is_box
            || piece;
    }
    Regions { all, at, runs }
}

/// The lengths of the stretches of regions along the columns.
fn stretches_of_regions(at: &[u32], w: usize, mut each: impl FnMut(usize, usize)) {
    // the region that goes on in each column, and its rows so far
    let mut open = vec![(0u32, 0u32); w];
    for row in at.chunks_exact(w) {
        for (o, &k) in open.iter_mut().zip(row) {
            if o.0 == k {
                o.1 += 1;
                continue;
            }
            if o.0 != 0 {
                each(o.0 as usize, o.1 as usize);
            }
            *o = (k, 1);
        }
    }
    open.iter().filter(|o| o.0 != 0).for_each(|o| each(o.0 as usize, o.1 as usize));
}

/// Lean of coloured ink nobody knows more about.
const PEN: f64 = 70.0;
/// Most that a colour says.
const PENS: f64 = 120.0;
/// Lean of a colour that is a pen's: to the network three fifths of its ink are writing.
const MOSTLY: f64 = 100.0;
/// Colours nearer than this are one ink; strokes of a few pixels cannot tell so exactly.
const INK: f64 = 0.035;
const INK_OF_FEW: f64 = 0.06;
/// The same for two strokes that stand together.
const NEXT: f64 = 0.1;

/// The plane of colours in which inks are told apart: SIDE × SIDE cells of BIN, from LEAST on.
const BIN: f64 = 0.025;
const LEAST: f64 = -1.6;
const SIDE: usize = 112;

/// What the colour of coloured ink says about it (`lean` of its regions). All ink of one colour comes from the same pen or the same printing
/// plate, so the network's opinions about it are pooled over the page: a blue that is mostly writing is a pen, also where it is set as neatly
/// as print; a brown that is hardly ever writing is the ink of the form, and so is the other blue, of the headings. A colour with only a few
/// characters on the page is a pen until the network is sure of the contrary.
fn ink_leans(all: &mut [Region], scale: f64) {
    if all[1..].iter().all(|r| r.kind == 0) {
        return;
    }
    let cell = |v: f32| clamp((v as f64 - LEAST) / BIN, 0.0, SIDE as f64 - 1.001);
    let of: [fn(&Region) -> f64; 2] = [|r| r.for_hand, |r| r.for_print];
    let sides = of.map(|says| {
        let mut map = vec![0f32; SIDE * SIDE];
        for r in all[1..].iter().filter(|r| r.kind != 0) {
            let o = &mut map[round(cell(r.cr)) as usize * SIDE + round(cell(r.cb)) as usize];
            *o = (*o as f64 + says(r)) as f32;
        }
        [INK, INK_OF_FEW].map(|s| gathered(&map, s / BIN))
    });
    let look = |map: &[f32], r: &Region| {
        let (x, y) = (cell(r.cb), cell(r.cr));
        let i = y as usize * SIDE + x as usize;
        let (u, v) = (x - x.floor(), y - y.floor());
        let at = |i: usize| map[i] as f64;
        (at(i) * (1.0 - u) + at(i + 1) * u) * (1.0 - v) + (at(i + SIDE) * (1.0 - u) + at(i + SIDE + 1) * u) * v
    };
    // Less ink than a few characters proves little.
    let enough = 255.0 * 100.0 * 500.0 * scale * scale;
    // The colour of the form and that of its stamps.
    let own = [PLATE, SEAL].map(|kind| {
        let of = all[1..].iter().filter(|r| r.kind == kind);
        let (cb, cr) = of.fold((0.0, 0.0), |(b, c), r| (b + r.area * r.cb as f64, c + r.area * r.cr as f64));
        libm::atan2(cr, cb)
    });
    for r in all[1..].iter_mut().filter(|r| r.kind != 0) {
        let exact = (r.area / (150.0 * scale * scale)).min(1.0);
        let [h, p] = [&sides[0], &sides[1]].map(|[one, few]| exact * look(one, r) + (1.0 - exact) * look(few, r));
        // the odds that this ink is writing (the same doubt about the network as in `evidence`)
        let share = h / (h + p).max(1.0);
        let say = clamp(48.0 * (libm::log((share + 0.02) / (1.02 - share)) - ZERO), -PENS, PENS);
        let known = ((h + p) / enough).min(1.0);
        let lean = say * known + PEN * (1.0 - known);
        // (what the ink analysis takes for a printing colour)
        r.lean = r.area * lean;
        if r.kind < PLATE {
            continue;
        }
        // (a blue pen across a red stamp has the hue of neither)
        let alike =
            clamp((libm::cos(r.hue() - own[(r.kind - PLATE) as usize]) - 0.7) / 0.2, 0.0, 1.0) * clamp((0.97 - share) / 0.08, 0.0, 1.0);
        r.lean = r.area * (lean + alike * (lean.min(0.0) - PRESSED - lean));
    }
}

/// Sums of a square map over the surroundings of every cell, weighted with a bell of breadth σ that is 1 in the middle.
fn gathered(map: &[f32], sigma: f64) -> Vec<f32> {
    let reach = (2.5 * sigma).ceil() as usize;
    let bell: Vec<f64> = (0..=2 * reach)
        .map(|d| {
            let d = d as f64 - reach as f64;
            libm::exp(-(d * d) / (2.0 * sigma * sigma))
        })
        .collect();
    let mut from = map.to_vec();
    for step in [1, SIDE] {
        let mut to = vec![0f32; map.len()];
        for (i, &v) in from.iter().enumerate().filter(|(_, v)| **v != 0.0) {
            let at = if step == 1 { i % SIDE } else { i / SIDE };
            // (d: from −reach to reach, as far as the map goes)
            for d in reach.saturating_sub(at)..=(reach + SIDE - 1 - at).min(2 * reach) {
                let o = &mut to[i + d * step - reach * step];
                *o = (*o as f64 + v as f64 * bell[d]) as f32;
            }
        }
        from = to;
    }
    from
}

/// log(likelihood of writing ÷ of print) of every region by itself, and what it takes to remove one without a colour.
fn evidence(all: &[Region], scale: f64) -> (Vec<f64>, f64) {
    let mut own = vec![0.0; all.len()];
    let mut by_tone = [[0.0; TONES]; 2];
    let mut mass = [0.0; 2];
    let full = FULL * scale * scale;
    for (own, r) in own.iter_mut().zip(all).skip(1) {
        // (the lines of a notebook are often as blue as the pen on them)
        let lean = if r.large { r.lean.min(0.0) } else { r.lean };
        *own = clamp(SLOPE * (r.says() - ZERO), -MOST, MOST) * (0.3 + r.area / full).min(1.0) + lean / r.area / 32.0;
        // (what the page says of a gray must not teach what is known about grays)
        let alone = if r.kind != 0 { *own } else { *own - lean / r.area / 32.0 };
        let side = if alone > 3.5 { 0 } else { 1 };
        // (pale rules and boxes say nothing about how dark the letters of the press are)
        if (-2.5..=3.5).contains(&alone) || r.kind != 0 || r.large {
            continue;
        }
        by_tone[side][r.tone as usize] += r.area;
        mass[side] += r.area;
    }
    // How dark sure writing and sure print are on this page tells the others apart.
    let spread = |side: usize| -> [f64; TONES] {
        let few = 3000.0 + mass[side];
        std::array::from_fn(|v| {
            let s = (-3i32..=3).fold(0.0, |s, d| {
                let near = usize::try_from(v as i32 + d).ok().and_then(|v| by_tone[side].get(v)).unwrap_or(&0.0);
                s + near * (1.0 - d.abs() as f64 / 4.0)
            });
            (s / 4.0 + 0.01 * few) / (mass[side] + 0.32 * few)
        })
    };
    let (writing, print) = (spread(0), spread(1));
    let known = TONE * (mass[0] / (4000.0 * scale * scale)).min(1.0);
    // (how dark a crumb is says nothing)
    for (own, r) in own.iter_mut().zip(all).skip(1).filter(|(_, r)| r.kind == 0) {
        // (and a pale rule is no pencil)
        let most = if r.large { 0.0 } else { TONE_MOST };
        let tone = r.tone as usize;
        *own += known * (r.area / full).min(1.0) * clamp(libm::log(writing[tone] / print[tone]), -TONE_MOST, most);
    }
    let part = clamp(mass[0] / (mass[0] + mass[1]).max(1.0), 0.002, 0.4);
    (own, COST + RARE * (libm::log((1.0 - part) / part) - 2.9))
}

/// Two regions that belong together, and how much.
struct Link {
    a: usize,
    b: usize,
    weight: f64,
}

/// Whether two regions of coloured ink can come from one pen (1) or hardly (0.2).
fn one_ink(k: &Region, l: &Region) -> f64 {
    if k.kind == 0 || l.kind == 0 {
        return 1.0;
    }
    let (b, r) = (k.cb as f64 - l.cb as f64, k.cr as f64 - l.cr as f64);
    0.2 + 0.8 * libm::exp(-(b * b + r * r) / (2.0 * (NEXT * NEXT)))
}

/// The pairs that belong together, and those that touch.
fn links(r: &Regions, w: usize, scale: f64) -> (Vec<Link>, Vec<(usize, usize)>) {
    let all = &r.all;
    let mut out = Vec::new();
    // Touching: the seam between them, beside the size of the smaller one.
    let mut known: HashMap<(u32, u32), usize> = HashMap::new();
    let mut seams: Vec<((u32, u32), u32)> = Vec::new();
    let mut touch = |k: u32, l: u32| {
        let pair = (k.min(l), k.max(l));
        let i = *known.entry(pair).or_insert_with(|| {
            seams.push((pair, 0));
            seams.len() - 1
        });
        seams[i].1 += 1;
    };
    for (k, y, a, b) in r.runs.iter() {
        let k = k as u32;
        let i = y * w;
        let below = r.at.get(i + w..i + 2 * w);
        for x in a..b {
            if x + 1 == b && b < w && r.at[i + b] != 0 {
                touch(k, r.at[i + b]);
            }
            if let Some(below) = below.map(|row| row[x]).filter(|&l| l != 0 && l != k) {
                touch(k, below);
            }
        }
    }
    let alike = |k: &Region, l: &Region| libm::exp(-(k.tone as f64 - l.tone as f64).abs() / UNLIKE);
    for &((a, b), length) in &seams {
        let (a, b) = (a as usize, b as usize);
        let (k, l) = (&all[a], &all[b]);
        if k.large || l.large {
            continue;
        }
        let small = k.area.min(l.area);
        // (how dark a crumb is says nothing)
        let same = if k.kind != l.kind { 0.2 } else { (if small < FULL * scale * scale { 1.0 } else { alike(k, l) }) * one_ink(k, l) };
        out.push(Link { a, b, weight: TOUCHING * ((0.8 * length as f64) / small.sqrt()).min(1.0) * same });
    }
    // Side by side on a line, or one part of a character above the other.
    let mut order: Vec<usize> = (1..all.len()).filter(|&k| all[k].area >= 4.0 && !all[k].large).collect();
    sort::by(&mut order, |&k| f64::from(all[k].x0));
    let least = 8.0 * scale;
    for (i, &a) in order.iter().enumerate() {
        let k = &all[a];
        let high = k.h() as f64;
        let size = high.max(least);
        for &b in &order[i + 1..] {
            let l = &all[b];
            let gap = (l.x0 - k.x1) as f64;
            if gap > 3.2 * size {
                break;
            }
            if k.kind != l.kind {
                continue;
            }
            let other_high = l.h() as f64;
            let other = other_high.max(least);
            let letter = size.max(other).min(2.0 * size.min(other));
            if gap > 1.6 * letter {
                continue;
            }
            let over = (k.y1.min(l.y1) - k.y0.max(l.y0) + 1) as f64;
            let shorter = high.min(other_high);
            let away = if gap > 0.0 {
                if over < 0.25 * shorter {
                    continue;
                }
                gap
            } else {
                // A frame and what stands in it have nothing to do with each other, nor have lines of text.
                let inside = over >= shorter && (l.x1 <= k.x1 || l.x0 == k.x0);
                let together = (k.y1.max(l.y1) - k.y0.min(l.y0) + 1) as f64;
                let wide = (k.x1.max(l.x1) - k.x0 + 1) as f64;
                if inside || -over > 0.25 * letter || (over < 0.25 * shorter && together > 1.5 * wide.max(high).max(other_high)) {
                    continue;
                }
                (-over).max(0.0)
            };
            let same = (alike(k, l) * one_ink(k, l) * size.min(other)) / size.max(other);
            out.push(Link { a, b, weight: libm::exp(-away / (GAP * letter)) * (0.2 + 0.8 * same) });
        }
    }
    (out, seams.into_iter().map(|((a, b), _)| (a as usize, b as usize)).collect())
}

/// Gray is told from the black of the press letter by letter, and small letters are too few pixels to tell. What stands together was written
/// with one pencil, or printed: every region takes the mean gray of itself and its neighbours.
fn even_grays(all: &mut [Region], links: &[Link]) {
    for _ in 0..2 {
        let mut sums: Vec<(f64, f64)> = all.iter().map(|r| (r.lean, r.area)).collect();
        for &Link { a, b, weight } in links.iter().filter(|e| all[e.a].kind == 0 && all[e.b].kind == 0) {
            let (k, l) = (&all[a], &all[b]);
            sums[a] = (sums[a].0 + weight * l.lean, sums[a].1 + weight * l.area);
            sums[b] = (sums[b].0 + weight * k.lean, sums[b].1 + weight * k.area);
        }
        for (r, (sum, mass)) in all.iter_mut().zip(sums).skip(1).filter(|(r, _)| r.kind == 0 && !r.large) {
            r.lean = (r.area * sum) / mass;
        }
    }
}

/// Every region's own evidence plus a share of the mean of its neighbours', which have theirs from their neighbours.
fn pooled(own: &[f64], all: &[Region], links: &[Link], scale: f64) -> Vec<f64> {
    let says: Vec<f64> = all.iter().map(|r| (0.15 + r.area / (60.0 * scale * scale)).min(1.0)).collect();
    // (weight × say: what `b` has in `a`, and the other way round)
    let shares: Vec<(usize, usize, f64, f64)> = links.iter().map(|e| (e.a, e.b, e.weight * says[e.b], e.weight * says[e.a])).collect();
    let mut total = vec![0.0; own.len()];
    for &(a, b, to_a, to_b) in &shares {
        total[a] += to_a;
        total[b] += to_b;
    }
    let mut field = own.to_vec();
    for _ in 0..14 {
        let mut sum = vec![0.0; own.len()];
        let heard: Vec<f64> = field.iter().map(|&f| clamp(f, -MOST, MOST)).collect();
        for &(a, b, to_a, to_b) in &shares {
            sum[a] += to_a * heard[b];
            sum[b] += to_b * heard[a];
        }
        for k in 1..own.len() {
            field[k] = own[k] + (SHARE * sum[k]) / total[k].max(1.0);
        }
    }
    field
}

/// Decides stroke by stroke. `ink`: darkness from which a pixel is ink.
pub(super) fn vote_strokes(o: &Opinion, ink: f64, mut colour: InkColour) -> Vec<Vote> {
    let (w, h) = (o.w, o.h);
    let n = w * h;
    // (larger than that only when the letters were too small before: `withReadableLetters`)
    let scale = (w.max(h) as f64 / 1600.0).min(1.0);
    grow_edges(&mut colour, o.dark, w, round(2.0 * scale) as usize);
    let mut r = take_apart(o, ink, scale, &colour);
    ink_leans(&mut r.all, scale);
    let (together, seams) = links(&r, w, scale);
    even_grays(&mut r.all, &together);
    let (own, cost) = evidence(&r.all, scale);
    let field = pooled(&own, &r.all, &together, scale);
    let all = &r.all;
    let mut verdict: Vec<Vote> = all
        .iter()
        .zip(&field)
        .map(|(r, &field)| {
            let penned = r.lean >= MOSTLY * r.area;
            // (headings in blue stay beside a blue pen, but on a page where most of the blue is writing the network may be wrong about neat
            // letters)
            let sure = r.says() < (if r.kind != 0 { SURE_COLOUR } else { SURE }) && !penned;
            // (coloured lines and boxes are as likely printed as black ones, unless a pen on this page has their colour)
            let least = match (r.kind != 0, r.large) {
                (false, _) => cost,
                (true, false) => COLOURED,
                (true, true) => {
                    if penned {
                        0.0
                    } else {
                        cost
                    }
                }
            };
            if !sure && field > least { Vote::Hand } else { Vote::Print }
        })
        .collect();
    verdict[0] = Vote::Paper;
    // The tip of a stroke, where the network is less sure, is no print of its own: crumbs go with what they touch.
    let crumb = CRUMB * scale * scale;
    // (by region: whether it touches writing, and whether it touches print)
    let mut beside = vec![(false, false); all.len()];
    for (k, l) in seams {
        for (a, b) in [(k, l), (l, k)] {
            if all[a].area < crumb && all[b].area >= crumb {
                beside[a].0 |= verdict[b] == Vote::Hand;
                beside[a].1 |= verdict[b] == Vote::Print;
            }
        }
    }
    for (v, beside) in verdict.iter_mut().zip(beside) {
        match beside {
            (true, false) => *v = Vote::Hand,
            (false, true) => *v = Vote::Print,
            _ => {}
        }
    }
    let mut out: Vec<Vote> = r.at.iter().map(|&k| verdict[k as usize]).collect();
    // A sign that lies whole under a stroke touches no print that could take it back (below): what the network is sure of stays. Not where
    // the ink has a colour, or the gray of this page's pencil, which know better.
    let mut under = vec![0u8; n];
    for (_, y, a, b) in r.runs.iter().filter(|run| verdict[run.0] == Vote::Hand && all[run.0].kind == 0 && all[run.0].lean <= 0.0) {
        for i in y * w + a..y * w + b {
            under[i] = u8::from(o.print[i] >= if o.hand[i] >= BOTH { UNDER } else { ALONE });
        }
    }
    let patches = regions(&under, w, h);
    let mut size = vec![0usize; patches.count + 1];
    for (k, _, a, b) in patches.iter() {
        size[k] += b - a;
    }
    for (_, y, a, b) in patches.iter().filter(|run| size[run.0] as f64 >= PATCH * scale * scale) {
        out[y * w + a..y * w + b].fill(Vote::Print);
    }
    // Where a pen touches print, print takes back what the network calls print, a few pixels deep, and all that is much darker than the rest of
    // the stroke: black letters under a pencil. But not ink in another colour than its own: a blue pen across a red stamp is darkest there, and
    // still the pen.
    let around =
        |i: usize| [i.checked_sub(1), (i + 1 < n).then_some(i + 1), i.checked_sub(w), (i + w < n).then_some(i + w)].into_iter().flatten();
    // Colour of the print that a pixel fell to.
    let mut taker = vec![0u8; n];
    let mut front = Vec::new();
    for i in (0..n).filter(|&i| out[i] == Vote::Print) {
        if around(i).any(|j| out[j] == Vote::Hand) {
            taker[i] = all[r.at[i] as usize].kind;
            front.push(i);
        }
    }
    let mut depth = round(SEAM * scale);
    while !front.is_empty() {
        let mut next = Vec::new();
        for &i in &front {
            for j in around(i) {
                if out[j] != Vote::Hand {
                    continue;
                }
                let own = &all[r.at[j] as usize];
                if own.kind != 0 && taker[i] != 0 && own.kind != taker[i] {
                    continue;
                }
                // (never for a pen as black as print: there darkness says nothing)
                let darker = o.dark[j] as u32 >= 8 * own.tone as u32 + 70;
                if !darker && (depth <= 0.0 || (o.print[j] <= o.hand[j] && o.print[j] < BOTH)) {
                    continue;
                }
                out[j] = Vote::Print;
                taker[j] = taker[i];
                next.push(j);
            }
        }
        front = next;
        depth -= 1.0;
    }
    out
}
