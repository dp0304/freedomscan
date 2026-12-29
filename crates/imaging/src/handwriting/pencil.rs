//! Light strokes: pencil, or print that is small, thin or gray. A stroke doesn't tell which, its line does.
use std::collections::HashMap;

use super::strokes::{Evenness, Strokes};
use super::{Class, Tone};
use crate::num::{luma, median};
use crate::paper::PaperModel;

/// How dark print is around every stroke: `print`, less where glare lies on the paper.
pub(super) fn local_levels(paper: &PaperModel, strokes: &Strokes, tones: &[Tone], printed: &[usize], print: f64) -> Vec<f32> {
    let (w, h) = (strokes.w, strokes.h);
    let mut level = vec![print as f32; strokes.count + 1];
    let light = |rgb: [f32; 3]| luma(rgb[0] as f64, rgb[1] as f64, rgb[2] as f64);
    let [r, g, b] = &paper.rgb;
    let usual = median(&(0..r.len()).map(|k| light([r[k], g[k], b[k]])).collect::<Vec<_>>()).max(1.0);
    let cell = (w.max(h) as f64 / 16.0).max(24.0);
    let (gw, gh) = ((w as f64 / cell).ceil() as usize, (h as f64 / cell).ceil() as usize);
    let at = |v: f64, n: usize| ((v / cell).floor() as usize).min(n - 1);
    let mut grid: Vec<Vec<f64>> = vec![Vec::new(); gw * gh];
    for &l in printed.iter().filter(|&&l| strokes.all[l].area >= 30.0) {
        let (x, y) = tones[l].centre;
        grid[at(y, gh) * gw + at(x, gw)].push(tones[l].p90 as f64);
    }
    let mut seen = vec![0f32; gw * gh];
    for l in 1..=strokes.count {
        let (x, y) = tones[l].centre;
        let light = light(paper.at(x, y, w, h)) / usual;
        if light < 1.03 {
            continue;
        }
        let (cx, cy) = (at(x, gw), at(y, gh));
        let around = &mut seen[cy * gw + cx];
        if *around == 0.0 {
            let mut v = Vec::new();
            for b in cy.saturating_sub(1)..=(cy + 1).min(gh - 1) {
                for a in cx.saturating_sub(1)..=(cx + 1).min(gw - 1) {
                    v.extend(&grid[b * gw + a]);
                }
            }
            v.sort_unstable_by(f64::total_cmp);
            *around = if v.len() >= 6 { v[(0.75 * (v.len() - 1) as f64) as usize] as f32 } else { 1.0 };
        }
        // Light that lies on ink and paper alike (in linear terms, print reflecting 4 % of the paper's light).
        let veil = libm::pow(light, 2.2) - 1.0;
        let least = (1.0 - libm::pow((0.04 + veil) / (1.0 + veil), 1.0 / 2.2)) / (1.0 - libm::pow(0.04, 1.0 / 2.2));
        level[l] = (print * least.max((*around as f64 / print).min(1.0))) as f32;
    }
    level
}

/// How dark the print of a page is, from the strokes of character size: their median. But on a page filled in with pencil most strokes
/// are pencil: then they fall into two groups, and the darker one is print.
pub(super) fn print_darkness(levels: &[f64]) -> f64 {
    let mut v = levels.to_vec();
    v.sort_unstable_by(f64::total_cmp);
    let n = v.len();
    let mid = v[n / 2];
    let total = v.iter().fold(0.0, |s, x| s + x);
    let (mut low, mut best, mut cut) = (0.0, 0.0, 0);
    for k in 1..n {
        low += v[k - 1];
        let d = (total - low) / (n - k) as f64 - low / k as f64;
        let score = (k * (n - k)) as f64 * d * d;
        if score > best {
            (best, cut) = (score, k);
        }
    }
    let few = 0.08 * n as f64;
    if (cut as f64) < few || ((n - cut) as f64) < few.max(6.0) {
        return mid;
    }
    let dark = v[(cut + n) / 2];
    if dark >= 1.6 * v[cut / 2] && dark > mid { dark } else { mid }
}

/// What is known about the strokes of a page, for `settle_light`.
pub(super) struct Lights<'a> {
    /// Darkness of the print around each.
    pub level: &'a [f32],
    pub tones: &'a [Tone],
    /// Height of the text.
    pub text: f64,
}

/// Light strokes are pencil, or print: print of one line stands on it and reaches the same height, writing rarely does both. Returns
/// the strokes that are too few to say: they go with what is around them. `bar`: whether a stroke is a small bar.
pub(super) fn settle_light(cls: &mut [Class], strokes: &Strokes, s: &Lights, bar: impl Fn(usize) -> bool) -> Vec<usize> {
    let text = s.text;
    let all = &strokes.all;
    let rel = |l: usize| s.tones[l].p90 as f64 / s.level[l] as f64;
    // Light strokes, the bars among them too, and the print they may belong to.
    let (mut light, mut print) = (Vec::new(), Vec::new());
    let mut pencils = 0;
    for l in 1..=strokes.count {
        if cls[l] == Class::Pencil {
            pencils += 1;
            light.push(l);
        } else if cls[l] == Class::Dark {
            if rel(l) < 0.7 && bar(l) {
                light.push(l);
            } else if all[l].h() >= 0.45 * text && all[l].h() <= 3.0 * text {
                print.push(l);
            }
        }
    }
    if pencils == 0 {
        return Vec::new();
    }
    // A sign in a line of print ("=", "∠", "°", a thin "1") is light because it is thin.
    let cell = (2.0 * text).max(8.0);
    let mut rows: HashMap<i64, Vec<usize>> = HashMap::new();
    let between = |from: f64, to: f64| (from / cell).floor() as i64..=(to / cell).floor() as i64;
    for &l in &print {
        between(all[l].y0, all[l].y1).for_each(|r| rows.entry(r).or_default().push(l));
    }
    let beside_print = |l: usize| {
        let a = &all[l];
        let near = between(a.y0 - text, a.y1 + text).filter_map(|r| rows.get(&r)).flatten().filter(|&&d| {
            let d = &all[d];
            let gap = (d.x0 - a.x1).max(a.x0 - d.x1);
            gap <= 0.9 * text && gap > -0.5 * text && (a.middle() - d.y0 - d.y1).abs() / 2.0 <= 0.75 * text.max(d.h())
        });
        near.take(2).count() > 1
    };
    let mut free = Vec::new();
    for l in light {
        if rel(l) >= 0.5 && all[l].h() <= 1.3 * text && all[l].w() <= 1.6 * text && beside_print(l) {
            cls[l] = Class::Dark;
        } else {
            free.push(l);
        }
    }
    let mut loose = Vec::new();
    for ls in strokes.lines_of(strokes.runs_of(&free, text), text, rel) {
        let Evenness { high, pairs, even } = strokes.evenness(&ls);
        let dark = median(&ls.iter().map(|&l| rel(l)).collect::<Vec<_>>());
        // Dotted lines to write on, hairlines that fell to pieces, the tint of a table's head.
        let print = if (ls.len() >= 6 && high <= 0.5 * text) || dark < 0.2 {
            true
        } else if pairs >= 3 {
            even + 1.9 * dark - 0.95 * (high / text).min(2.0) > 0.05
        } else {
            // Too few strokes for a line: specks and signs are print, and what is nearly as dark as print.
            loose.extend(&ls);
            high < 0.7 * text || (dark >= 0.5 && high < 1.4 * text)
        };
        ls.iter().for_each(|&l| cls[l] = if print { Class::Dark } else { Class::Pencil });
    }
    loose
}

/// Dots, and `loose` strokes, that have nothing but handwriting around them are part of it.
pub(super) fn follow_neighbours(cls: &mut [Class], strokes: &Strokes, loose: &[usize], text: f64) {
    let all = &strokes.all;
    let reach = 0.8 * text;
    let cell = (4.0 * text).max(8.0);
    let between = |from: f64, to: f64| (from / cell).floor() as i64..=(to / cell).floor() as i64;
    let mut unsure = vec![false; cls.len()];
    loose.iter().for_each(|&l| unsure[l] = true);
    let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    let mut todo = Vec::new();
    for l in 1..cls.len() {
        let s = &all[l];
        if cls[l] == Class::Dark && (s.x1 - s.x0).max(s.y1 - s.y0) + 1.0 <= 0.5 * text {
            unsure[l] = true;
        }
        if unsure[l] {
            todo.push(l);
        }
        for y in between(s.y0, s.y1) {
            between(s.x0, s.x1).for_each(|x| grid.entry((y, x)).or_default().push(l));
        }
    }
    'strokes: for l in todo {
        let s = &all[l];
        let mut nearest = f64::INFINITY;
        let mut hand = None;
        for y in between(s.y0 - reach, s.y1 + reach) {
            for x in between(s.x0 - reach, s.x1 + reach) {
                for &q in grid.get(&(y, x)).into_iter().flatten() {
                    if q == l || unsure[q] {
                        continue;
                    }
                    let o = &all[q];
                    let gap = (o.x0 - s.x1).max(s.x0 - o.x1).max(o.y0 - s.y1).max(s.y0 - o.y1);
                    if gap > reach {
                        continue;
                    }
                    if matches!(cls[q], Class::Dark | Class::Letterhead) {
                        continue 'strokes;
                    }
                    if gap < nearest {
                        (nearest, hand) = (gap, Some(cls[q]));
                    }
                }
            }
        }
        if let Some(hand) = hand.filter(|c| *c != Class::Highlighter) {
            cls[l] = hand;
        }
    }
}
