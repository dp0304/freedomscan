//! The ink of a page, stroke by stroke and pixel by pixel: print, a pen, a pencil, a highlighter …
use super::black::{Rules, mark_black_ink};
use super::letterhead::{FormColour, form_colour, keep_letterhead, same_hue};
use super::lines::{Straight, along_columns, along_rows, stretches_in_columns};
use super::pencil::{Lights, follow_neighbours, local_levels, print_darkness, settle_light};
use super::planes::Planes;
use super::seals::{ACROSS, OWN, find_seals, seal_ink};
use super::strokes::Strokes;
use super::zones::Zones;
use super::{A4, Class, Tone, is_coloured, is_red};
use crate::filters::Page;
use crate::num::{clamp, hypot, length, median, round};

pub(super) struct Analysis {
    pub classes: Vec<Class>,
    /// Darkness, and like it relative to the ground, the colour of every pixel.
    pub planes: Planes,
    pub zones: Option<Zones>,
    /// Darkness that a tenth of the pixels of a printed stroke exceed, typically.
    pub print: f64,
    /// Pixels of stamps: `OWN` their ink, `ACROSS` a pen across it.
    pub seal: Option<Vec<u8>>,
}

/// What a pixel of the ink mask can be besides ink (1) and nothing (0): part of a printed rule, and its soft edge.
const RULE: u8 = 1;
const EDGE: u8 = 2;

pub(super) fn analyze(page: &Page, pencil: bool, black: bool) -> Analysis {
    let mut planes = Planes::of(page);
    let (w, h) = (planes.w, planes.h);
    let n = w * h;
    let side = w.max(h) as f64;
    // Levels: darkness of the core of the print (here only for the look of highlighters) and noise of the paper.
    let level = core_level(&planes.dark);
    let light = 0.5 * level;
    let mut zones = Zones::take_out(&mut planes, light);
    let smooth = planes.smooth();
    let strong = planes.strong_colours(zones.as_ref());
    // Seals are taken out first: letters that touch their frame would be taken for coloured ink too.
    let seals = find_seals(&strong, &planes.cb, &planes.cr, w, h);
    if let Some(zones) = zones.as_mut().filter(|_| !seals.is_empty()) {
        zones.put_back(&seals, &mut planes);
    }
    let seal = (!seals.is_empty()).then(|| seal_ink(&seals, &planes.dark, &planes.cb, &planes.cr, w, h));
    let least = clamp(round(3.5 * noise(&smooth, w) + 10.0), 20.0, 0.33 * level);
    let (rule, rules_x, rules_y) = rules(&planes.dark, &smooth, &strong, w, h, least, level);
    let from = least.ceil() as u8;
    let mut ink = vec![0u8; n];
    for (((o, r), s), c) in ink.iter_mut().zip(&rule).zip(&smooth).zip(&strong) {
        *o = u8::from(*r == 0) & (u8::from(*s >= from) | *c);
    }
    if let Some(seal) = &seal {
        ink.iter_mut().zip(seal).for_each(|(o, s)| *o &= u8::from(*s != OWN));
    }
    let strokes = Strokes::of(&ink, w, h);
    let all = &strokes.all;
    let (mut tones, tints) = tones_of(&strokes, &planes, &ink, &strong, light);

    // Print reference: a smooth field of the tint that print has.
    let printed: Vec<usize> = (1..=strokes.count)
        .filter(|&l| {
            let (t, [cb, cr]) = (&tones[l], tints[l]);
            !(all[l].area < 12.0 || (t.pen + t.red + t.light) as f64 > 0.1 * all[l].area) && cb * cb + cr * cr <= 24.0 * 24.0
        })
        .collect();
    let spread = relate_tints(&mut tones, &tints, &printed, &strokes);
    // Darkness of the print, from strokes of character size.
    let sized: Vec<f64> = printed.iter().filter(|&&l| all[l].area >= 30.0).map(|&l| tones[l].p90 as f64).collect();
    let print = if sized.len() >= 8 { print_darkness(&sized) } else { level };
    let clear = (3.5 * spread).max(4.5);
    let blue = (2.0 * spread).max(4.0);
    let unit = (side / A4).max(1.0);
    let scale = (side / A4).max(0.45);
    // Pencil: achromatic and clearly lighter than the print. Thin print strokes are light too (blur spreads them), so lightness counts
    // more the thinner the stroke: ≤ 76 % of the print's darkness for wide strokes (≥ 2.8 px at ≥ 200 dpi), ≤ 62 % down to 2 px at 200 dpi
    // in true page units. At 1600 pixels an A4 page has ≈ 110 dpi, and a pencil stroke is only ≈ 2 px wide.
    let is_pencil = |rel: f64, width: f64| (rel < 0.76 && width >= 2.8 * unit) || (rel < 0.62 && width >= 2.0 * scale);
    // Glare washes ink out. Print around a stroke says how far, as long as the paper is brighter there and that explains it: a corner with
    // nothing but pencil in it is no glare.
    let levels = if pencil { local_levels(page.paper(), &strokes, &tones, &printed, print) } else { vec![print as f32; strokes.count + 1] };
    let mut text = 24.0 * scale;
    // Character-sized bars (Song 一 二 三, minus signs, "|"): light only because they are thin at phone resolution, like pencil, but strongly
    // anisotropic (pixel-weighted run lengths along x and y differ ≥ 2×). Longer bars (a pencil construction line) can still be pencil.
    let mut stretches = Vec::new();
    if pencil {
        stretches = stretches_of(&strokes, &ink);
        let sized = all[1..]
            .iter()
            .filter(|s| s.area >= 20.0 * scale * scale && s.h() >= 6.0 * scale && s.h() <= h as f64 / 20.0 && s.w() <= 4.0 * s.h());
        let heights: Vec<f64> = sized.map(|s| s.h()).collect();
        if heights.len() >= 20 {
            text = median(&heights);
        }
    }
    let is_bar = |l: usize| {
        let ([x, y], s) = (stretches.get(l).copied().unwrap_or_default(), &all[l]);
        x.max(y) >= 2.0 * x.min(y) && (s.x1 - s.x0).max(s.y1 - s.y0) + 1.0 <= 1.3 * text
    };
    // A small stroke's tint is mostly its edges: fringes and chroma at half size leave thin print strokes, dots and bars with a few units of
    // false tint. More is demanded below ≈ 300 px at 200 dpi (∝ 1 / √area).
    let tinted = 300.0 * (scale * scale);

    let mut cls = vec![Class::Paper; strokes.count + 1];
    for l in 1..=strokes.count {
        let (t, area) = (&tones[l], all[l].area);
        let much = hypot(t.cb as f64, t.cr as f64);
        let rel = t.p90 as f64 / print;
        let hue = t.hue() * 180.0 / std::f64::consts::PI;
        // Under a highlighter its colour is only approximately divided out: demand a clear tint.
        let under = zones.as_ref().is_some_and(|z| z.is_at(round(t.centre.0) as usize, round(t.centre.1) as usize));
        let enough = if under { (3.0 * clear).max(20.0) } else { clear * (tinted / area).sqrt().max(1.0) };
        cls[l] = if t.light as f64 >= 0.5 * area && rel < 0.6 {
            Class::Highlighter
        } else if t.red as f64 >= 0.25 * area {
            Class::Red
        } else if t.pen as f64 >= 0.25 * area {
            Class::Pen
        } else if much >= enough && area >= 6.0 {
            if is_red(t.cb as f64, t.cr as f64) { Class::Red } else { Class::Pen }
        } else if !under && much >= blue && area >= 20.0 && (-65.0..=35.0).contains(&hue) {
            // Dark, low-chroma blue or blue-black ballpoint: a weaker tint, but in the blue sector.
            Class::Pen
        } else if pencil && area >= 6.0 && !is_bar(l) && is_pencil(t.p90 as f64 / levels[l] as f64, t.width()) {
            Class::Pencil
        } else {
            Class::Dark
        };
    }
    let areas = page.fills().map_or(&[][..], |f| &f.coloured);
    if keep_letterhead(&mut cls, &strokes, &tones, |l| tones[l].width(), &seals, areas, unit)
        && let Some(zones) = &mut zones
    {
        // (its light edges are no highlighter)
        for (_, y, a, b) in strokes.runs.iter().filter(|r| cls[r.0] == Class::Letterhead) {
            (a..b).for_each(|x| zones.drop_at(x, y));
        }
    }
    let form = form_colour(&cls, &strokes, &tones, &planes.cb, &planes.cr, text);
    if let Some(form) = &form {
        for l in 1..=strokes.count {
            if form.lines.contains(&l) || (is_coloured(cls[l]) && same_hue(tones[l].hue(), form.hue)) {
                cls[l] = Class::Letterhead;
            }
        }
    }
    // Pencil must also be clearly lighter than the print around it (small or gray print in a footer is light too, but so is its whole line).
    let loose = if pencil { settle_light(&mut cls, &strokes, &Lights { level: &levels, tones: &tones, text }, is_bar) } else { Vec::new() };
    if black {
        mark_black_ink(&mut cls, &strokes, &tones, &Rules { x: &rules_x, y: &rules_y }, &planes.dark);
    }
    follow_neighbours(&mut cls, &strokes, &loose, text);
    // What is left on a seal in a shade of its colour is black print that shines through its ink, or a signature that touches it.
    for l in (1..=strokes.count).filter(|_| !seals.is_empty()) {
        let t = &tones[l];
        if !matches!(cls[l], Class::Dark | Class::Pen) && seals.iter().any(|s| s.is_at(t.centre.0, t.centre.1)) {
            cls[l] = if t.pen as f64 > 0.1 * all[l].area {
                Class::Pen
            } else if t.p90 as f64 > 0.45 * print {
                Class::Dark
            } else {
                Class::Letterhead
            };
        }
    }

    // Classes of the pixels: that of their stroke, with strong colours inside print by themselves.
    let mut classes = vec![Class::Paper; n];
    let own = |i: usize, l: usize, planes: &Planes| {
        let c = cls[l];
        let far = |f: &FormColour| !same_hue(libm::atan2(planes.cr[i] as f64, planes.cb[i] as f64), f.hue);
        if strong[i] == 0 {
            return c;
        }
        match (&form, c) {
            (_, Class::Dark) => match colour_of_pixel(i, l, planes, &strokes, light) {
                None => c,
                Some(own) => {
                    if form.as_ref().is_some_and(|f| !far(f)) {
                        Class::Letterhead
                    } else {
                        own
                    }
                }
            },
            // (a pen that crosses it)
            (Some(f), Class::Letterhead) if far(f) => colour_of_pixel(i, l, planes, &strokes, light).unwrap_or(c),
            _ => c,
        }
    };
    if seal.is_none() && zones.is_none() {
        for (o, r) in classes.iter_mut().zip(&rule) {
            *o = if *r != 0 { Class::Dark } else { Class::Paper };
        }
        for (l, y, a, b) in strokes.runs.iter() {
            for i in y * w + a..y * w + b {
                classes[i] = own(i, l, &planes);
            }
        }
    } else {
        for i in 0..n {
            let l = strokes.labels[i] as usize;
            let on = seal.as_ref().map_or(0, |s| s[i]);
            classes[i] = if on == ACROSS {
                Class::Pen
            } else if on == OWN {
                // (its pale parts are no highlighter)
                if let Some(zones) = &mut zones {
                    zones.drop_at(i % w, i / w);
                }
                Class::Letterhead
            } else if l > 0 {
                own(i, l, &planes)
            } else if rule[i] != 0 {
                Class::Dark
            } else if zones.as_ref().is_some_and(|z| z.is_at(i % w, i / w)) {
                Class::Highlighter
            } else {
                Class::Paper
            };
        }
    }
    Analysis { classes, planes, zones, print, seal }
}

/// Darkness that a tenth of the ink exceeds.
fn core_level(dark: &[u8]) -> f64 {
    let hist = crate::channel::histogram(dark, None);
    let ink: u32 = hist[40..].iter().sum();
    let mut level = 160;
    if ink > 50 {
        let mut sum = 0;
        for v in 40..256 {
            sum += hist[v];
            if sum as f64 >= 0.9 * ink as f64 {
                level = v;
                break;
            }
        }
    }
    (level as f64).max(80.0)
}

/// Noise of the paper (σ), from neighbours three pixels apart.
fn noise(plane: &[u8], w: usize) -> f64 {
    const LAG: usize = 3;
    const BELOW: u8 = 48;
    let mut hist = [0usize; BELOW as usize];
    let mut count = 0;
    for i in (0..plane.len().saturating_sub(LAG)).step_by((plane.len() / 60000).max(1)) {
        let (a, b) = (plane[i], plane[i + LAG]);
        if i % w + LAG < w && a < BELOW && b < BELOW {
            hist[a.abs_diff(b) as usize] += 1;
            count += 1;
        }
    }
    if count < 100 {
        return 2.0;
    }
    let nth = |k: usize| {
        let mut sum = 0;
        hist.iter()
            .position(|v| {
                sum += v;
                sum > k
            })
            .unwrap_or(0) as f64
    };
    let middle = if count % 2 == 1 { nth(count / 2) } else { 0.5 * (nth(count / 2 - 1) + nth(count / 2)) };
    1.4826 * middle / std::f64::consts::SQRT_2
}

/// Printed rules: long, thin, dark, achromatic runs, on darkness smoothed along the run, so a 1-px rule keeps its contrast. Returns which
/// pixels are on one (`RULE`, and the soft edges `EDGE`), and those of the lines along the rows and along the columns.
fn rules(dark: &[u8], smooth: &[u8], strong: &[u8], w: usize, h: usize, least: f64, level: f64) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let n = w * h;
    let side = w.max(h) as f64;
    let deep = least.max(0.4 * level);
    let (one, three) = (deep.ceil() as u8, (3.0 * deep).ceil() as u16);
    // Dark enough along the row and along the column; and coloured ink, which may cross a rule.
    let (mut x3, mut y3, mut over) = (vec![0u8; n], vec![0u8; n], vec![0u8; n]);
    for y in 0..h {
        let at = y * w..(y + 1) * w;
        let (row, up, down) = (&dark[at.clone()], &dark[y.saturating_sub(1) * w..][..w], &dark[(y + 1).min(h - 1) * w..][..w]);
        let (x3, y3, over, strong) = (&mut x3[at.clone()], &mut y3[at.clone()], &mut over[at.clone()], &strong[at]);
        for x in 0..w {
            let sum = up[x] as u16 + row[x] as u16 + down[x] as u16;
            y3[x] = u8::from(sum >= three) & (1 - strong[x]);
            over[x] = u8::from(row[x] >= one) & strong[x];
        }
        for ((o, v), s) in x3[1.min(w - 1)..].iter_mut().zip(row.windows(3)).zip(&strong[1.min(w - 1)..]) {
            *o = u8::from(v[0] as u16 + v[1] as u16 + v[2] as u16 >= three) & (1 - s);
        }
        for x in [0, w - 1] {
            let sum = row[x.saturating_sub(1)] as u16 + row[x] as u16 + row[(x + 1).min(w - 1)] as u16;
            x3[x] = u8::from(sum >= three) & (1 - strong[x]);
        }
    }
    // Gaps of up to 2 plain pixels, or of coloured ink that crosses the rule, don't break it; those pixels are on it too, so it stays whole
    // when a pen stroke is removed.
    let o =
        Straight { least: round(0.028 * side).max(24.0) as usize, plain: 2, gap: round(24.0 * (side / A4).max(1.0)) as usize, share: 0.6 };
    let (mut along_x, mut along_y) = (vec![0u8; n], vec![0u8; n]);
    along_rows(&x3, &over, w, o, |y, a, b| (y * w + a..=y * w + b).for_each(|i| along_x[i] = x3[i] | over[i]));
    along_columns(&y3, &over, w, o, |x, a, b| (a..=b).map(|y| y * w + x).for_each(|i| along_y[i] = y3[i] | over[i]));
    let mut rule: Vec<u8> = along_x.iter().zip(&along_y).map(|(a, b)| a | b).collect();
    // A rule's soft or fringed edges (≤ 2 px of ink, then paper) belong to it; a stroke that merely touches the rule continues further and
    // stays separate.
    let paper = least.ceil() as u8;
    let edge = |rule: &mut [u8], i: usize, step: usize, back: bool, room: usize| {
        for k in 1..=room.min(3) {
            let j = if back { i - k * step } else { i + k * step };
            if rule[j] != 0 {
                return;
            }
            if smooth[j] < paper {
                (1..k).for_each(|t| rule[if back { i - t * step } else { i + t * step }] = EDGE);
                return;
            }
        }
    };
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if rule[i] != RULE {
                continue;
            }
            if along_x[i] != 0 {
                edge(&mut rule, i, w, true, y);
                edge(&mut rule, i, w, false, h - 1 - y);
            }
            if along_y[i] != 0 {
                edge(&mut rule, i, 1, true, x);
                edge(&mut rule, i, 1, false, w - 1 - x);
            }
        }
    }
    (rule, along_x, along_y)
}

/// What the ink of every stroke is like, but for its tint against the print's; and its tint: the mean Cb and Cr, dark pixels counting more.
fn tones_of(strokes: &Strokes, p: &Planes, ink: &[u8], strong: &[u8], light: f64) -> (Vec<Tone>, Vec<[f64; 2]>) {
    #[derive(Clone, Default)]
    struct Sums {
        weight: i64,
        cb: i64,
        cr: i64,
        x: i64,
        y: i64,
        steps: [u32; 32],
    }
    let (w, h) = (strokes.w, strokes.h);
    let count = strokes.count + 1;
    let mut sums = vec![Sums::default(); count];
    let mut tones = vec![Tone::default(); count];
    let light = light.ceil() as u8;
    for (l, y, a, b) in strokes.runs.iter() {
        let (s, t) = (&mut sums[l], &mut tones[l]);
        s.x += ((a + b - 1) * (b - a) / 2) as i64;
        s.y += (y * (b - a)) as i64;
        for i in y * w + a..y * w + b {
            let (d, cb, cr) = (p.dark[i], p.cb[i], p.cr[i]);
            let weight = d as i64 * d as i64 + 1;
            s.weight += weight;
            s.cb += weight * cb as i64;
            s.cr += weight * cr as i64;
            s.steps[d as usize >> 3] += 1;
            if strong[i] != 0 {
                let which = if d < light {
                    &mut t.light
                } else if is_red(cb as f64, cr as f64) {
                    &mut t.red
                } else {
                    &mut t.pen
                };
                *which += 1;
            }
        }
        // Pixels with something else beside, above or below them.
        t.rim += if y == 0 || y == h - 1 || b - a <= 2 {
            (b - a) as u32
        } else {
            let inner = y * w + a + 1..y * w + b - 1;
            2 + ink[inner.start - w..inner.end - w]
                .iter()
                .zip(&ink[inner.start + w..inner.end + w])
                .map(|(a, b)| u32::from(1 - (a & b)))
                .sum::<u32>()
        };
    }
    for ((t, s), stroke) in tones.iter_mut().zip(&sums).zip(&strokes.all).skip(1) {
        t.centre = (s.x as f64 / stroke.area, s.y as f64 / stroke.area);
        let target = 0.9 * stroke.area;
        let mut sum = 0.0;
        t.p90 = 255.0;
        for (k, &c) in s.steps.iter().enumerate() {
            if sum + c as f64 >= target {
                t.p90 = ((k * 8) as f64 + 8.0 * ((target - sum) / c.max(1) as f64)) as f32;
                break;
            }
            sum += c as f64;
        }
    }
    // Width at half the darkness (thin print lines are light only because they are thin; pencil is light and wide).
    let half: Vec<u8> = tones.iter().map(|t| (0.5 * t.p90 as f64).ceil() as u8).collect();
    for (l, y, a, b) in strokes.runs.iter() {
        tones[l].half += p.dark[y * w + a..y * w + b].iter().map(|&d| u32::from(d >= half[l])).sum::<u32>();
    }
    let tints = sums.iter().map(|s| [s.cb as f64 / s.weight as f64, s.cr as f64 / s.weight as f64]).collect();
    (tones, tints)
}

/// Sums of the squared lengths of the stretches of every stroke along the rows and along the columns.
fn stretches_of(strokes: &Strokes, ink: &[u8]) -> Vec<[f64; 2]> {
    let mut out = vec![[0.0; 2]; strokes.count + 1];
    let squared = |n: usize| (n * n) as f64;
    for (l, _, a, b) in strokes.runs.iter() {
        out[l][0] += squared(b - a);
    }
    stretches_in_columns(ink, strokes.w, |x, a, b| out[strokes.labels[a * strokes.w + x] as usize][1] += squared(b + 1 - a));
    out
}

fn basis(x: f64, y: f64) -> [f64; 6] {
    [1.0, x, y, x * y, x * x, y * y]
}

/// The print's own tint (fringes, white balance) is a smooth quadratic field, fitted robustly to print-like strokes; the tint relative to it
/// separates dark, low-chroma blue ballpoint (≈ 9 units) from black print (≈ 1.5). Enters it, and returns the spread of the print's.
fn relate_tints(tones: &mut [Tone], tints: &[[f64; 2]], printed: &[usize], strokes: &Strokes) -> f64 {
    let (w, h) = (strokes.w as f64, strokes.h as f64);
    let places: Vec<[f64; 6]> = tones.iter().map(|t| basis(t.centre.0 / w - 0.5, t.centre.1 / h - 0.5)).collect();
    let mut fields = [[0.0; 6]; 2];
    let off = |fields: &[[f64; 6]; 2], l: usize| -> [f64; 2] {
        std::array::from_fn(|c| (0..6).fold(tints[l][c], |e, r| e - fields[c][r] * places[l][r]))
    };
    let mut spread = 2.0;
    if printed.len() >= 12 {
        let mut weights = vec![1.0f64; printed.len()];
        for _ in 0..4 {
            for (c, field) in fields.iter_mut().enumerate() {
                let (mut a, mut b) = ([[0.0; 6]; 6], [0.0; 6]);
                for (&l, weight) in printed.iter().zip(&weights) {
                    let weight = weight * strokes.all[l].area.min(400.0);
                    if weight <= 0.0 {
                        continue;
                    }
                    let (f, t) = (&places[l], tints[l][c]);
                    for r in 0..6 {
                        b[r] += weight * f[r] * t;
                        for k in 0..6 {
                            a[r][k] += weight * f[r] * f[k];
                        }
                    }
                }
                (0..6).for_each(|r| a[r][r] += 1e-6);
                *field = solve(a, b);
            }
            let sizes: Vec<f64> = printed.iter().map(|&l| length(off(&fields, l))).collect();
            spread = (1.4826 * median(&sizes)).max(0.8);
            for (weight, size) in weights.iter_mut().zip(sizes) {
                let u = size / (4.685 * spread);
                let t = 1.0 - u * u;
                *weight = if u >= 1.0 { 0.0 } else { t * t };
            }
        }
    }
    for l in 1..tones.len() {
        [tones[l].cb, tones[l].cr] = off(&fields, l).map(|v| v as f32);
    }
    spread
}

/// Solves six equations (Gaussian elimination with partial pivoting).
fn solve(mut a: [[f64; 6]; 6], mut b: [f64; 6]) -> [f64; 6] {
    for i in 0..6 {
        let mut p = i;
        for r in i + 1..6 {
            if a[r][i].abs() > a[p][i].abs() {
                p = r;
            }
        }
        a.swap(i, p);
        b.swap(i, p);
        let pivot = a[i][i];
        if pivot.abs() < 1e-12 {
            continue;
        }
        for r in i + 1..6 {
            let f = a[r][i] / pivot;
            if f == 0.0 {
                continue;
            }
            for j in i..6 {
                a[r][j] -= f * a[i][j];
            }
            b[r] -= f * b[i];
        }
    }
    let mut x = [0.0; 6];
    for i in (0..6).rev() {
        let s = (i + 1..6).fold(b[i], |s, j| s - a[i][j] * x[j]);
        x[i] = if a[i][i].abs() < 1e-12 { 0.0 } else { s / a[i][i] };
    }
    x
}

/// A strongly coloured pixel inside a print stroke (pen crossing print, tick over a word, highlighter over text): coloured if the mean colour
/// of its 5 × 5 neighbourhood (same stroke) is still clearly chromatic. The fringes of a black stroke cancel over its cross-section.
fn colour_of_pixel(i: usize, l: usize, p: &Planes, strokes: &Strokes, light: f64) -> Option<Class> {
    let (w, h) = (p.w, p.h);
    let (x, y) = (i % w, i / w);
    let (mut count, mut dark, mut cb, mut cr) = (0, 0, 0, 0);
    for y in y.saturating_sub(2)..(y + 3).min(h) {
        for j in y * w + x.saturating_sub(2)..y * w + (x + 3).min(w) {
            if strokes.labels[j] as usize == l {
                count += 1;
                dark += p.dark[j] as i32;
                cb += p.cb[j] as i32;
                cr += p.cr[j] as i32;
            }
        }
    }
    let (cb, cr) = (cb as f64, cr as f64);
    let c = hypot(cb, cr);
    if c < (10 * count) as f64 || c < 0.15 * dark as f64 {
        return None;
    }
    Some(if (p.dark[i] as f64) < light {
        Class::Highlighter
    } else if is_red(cb, cr) {
        Class::Red
    } else {
        Class::Pen
    })
}
