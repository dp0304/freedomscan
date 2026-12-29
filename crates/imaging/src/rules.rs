//! Rules: the long thin straight lines of forms, tables and ruled paper. Unlike "long runs of ink" they are traced: strip by strip,
//! each with its own position (a scan is never perfectly square, a photographed page is slightly curved), through noise and through
//! text that touches them.
use crate::num::{clamp, middle, round};

/// "Along" and "across" are x and y, or y and x.
pub struct Rule {
    /// Runs along x (else along y).
    pub horizontal: bool,
    /// First and last pixel along the line.
    pub from: usize,
    pub to: usize,
    /// Centre across the line, at the middle of strip k: along = first + k · step.
    pub first: f64,
    pub step: f64,
    pub centre: Vec<f32>,
    /// Thickness in pixels (median).
    pub thick: f64,
}

impl Rule {
    /// Its centre (across) at a place along it; beyond the ends straight on.
    pub fn at(&self, t: f64) -> f64 {
        let c = |k: usize| self.centre[k] as f64;
        let last = self.centre.len() - 1;
        if last == 0 {
            return c(0);
        }
        if t < self.first {
            return c(0) + ((c(1) - c(0)) * (t - self.first)) / self.step;
        }
        let end = self.first + last as f64 * self.step;
        if t > end {
            return c(last) + ((c(last) - c(last - 1)) * (t - end)) / self.step;
        }
        let u = clamp((t - self.first) / self.step, 0.0, last as f64);
        let k = u as usize;
        c(k) + (c((k + 1).min(last)) - c(k)) * (u - k as f64)
    }
}

/// What is looked for.
#[derive(Clone, Copy)]
pub struct Search {
    /// Darkness from which a pixel counts as ink.
    pub level: u8,
    /// Length of the strips the lines are traced in (see `strip_for`).
    pub strip: usize,
    /// Thickest line.
    pub most: f64,
}

/// Strip length for a page of this size: ≈ 3.5 mm on A4, so three strips are no stroke of a letter.
pub fn strip_for(side: usize) -> usize {
    clamp(round(side as f64 / 85.0), 12.0, 48.0) as usize
}

/// Rows and columns swapped, block by block (kind to the cache).
pub fn transposed(src: &[u8], w: usize, h: usize) -> Vec<u8> {
    const TILE: usize = 32;
    let mut out = vec![0u8; w * h];
    for top in (0..h).step_by(TILE) {
        for left in (0..w).step_by(TILE) {
            for y in top..(top + TILE).min(h) {
                for x in left..(left + TILE).min(w) {
                    out[x * h + y] = src[y * w + x];
                }
            }
        }
    }
    out
}

/// All rules of a darkness plane (0 = paper), horizontal and vertical ones.
pub fn find_rules(dark: &[u8], w: usize, h: usize, o: Search) -> Vec<Rule> {
    let mut rules = trace(dark, w, h, o, true);
    rules.extend(vertical_rules(dark, w, h, o));
    rules
}

/// Those that run along y.
pub fn vertical_rules(dark: &[u8], w: usize, h: usize, o: Search) -> Vec<Rule> {
    trace(&transposed(dark, w, h), h, w, o, false)
}

/// A thin band of rows with ink in nearly every column of a strip, and lighter around.
#[derive(Clone, Copy)]
struct Piece {
    strip: usize,
    y: f64,
    thick: f64,
}

fn trace(dark: &[u8], w: usize, h: usize, o: Search, horizontal: bool) -> Vec<Rule> {
    let s = o.strip;
    let strips = w / s;
    if strips < 3 || h < 5 {
        return Vec::new();
    }
    let ink: Vec<u8> = dark.iter().map(|&d| u8::from(d >= o.level)).collect();
    // per row and strip: columns with ink in this row, with ink in this row or a neighbour
    let (mut here, mut near) = (vec![0u32; strips * h], vec![0u32; strips * h]);
    for y in 0..h {
        let row = |y: usize| &ink[y * w..(y + 1) * w];
        let (up, own, down) = (row(y.saturating_sub(1)), row(y), row((y + 1).min(h - 1)));
        for k in 0..strips {
            let part = k * s..(k + 1) * s;
            here[y * strips + k] = own[part.clone()].iter().map(|&v| v as u32).sum();
            near[y * strips + k] = part.map(|x| (up[x] | own[x] | down[x]) as u32).sum();
        }
    }
    let size = s as f64;
    let mut pieces: Vec<Vec<(Piece, bool)>> = vec![Vec::new(); strips]; // with whether it is used
    for (k, found) in pieces.iter_mut().enumerate() {
        let is_full = |y: usize| near[y * strips + k] as f64 >= 0.88 * size;
        let mut y = 0;
        while y < h {
            if !is_full(y) {
                y += 1;
                continue;
            }
            let a = y;
            while y + 1 < h && is_full(y + 1) {
                y += 1;
            }
            let b = y;
            y += 1;
            // (the neighbours' rows count, too)
            if b as f64 - a as f64 - 1.0 > o.most {
                continue;
            }
            let above = if a >= 2 { near[(a - 2) * strips + k] } else { 0 };
            let below = if b + 2 < h { near[(b + 2) * strips + k] } else { 0 };
            if above.min(below) as f64 > 0.7 * size {
                continue;
            }
            let (mut sum, mut m) = (0.0, 0.0);
            for j in a..=b {
                let c = here[j * strips + k] as f64;
                sum += c * j as f64;
                m += c;
            }
            if m > 0.0 {
                found.push((Piece { strip: k, y: sum / m, thick: (m / size).max(1.0) }, false));
            }
        }
    }
    // how much of strip k shows paper where a line should be (row y ± 1)
    let bare = |k: usize, y: f64| {
        let r = round(y);
        if r < 0.0 || r >= h as f64 { 1.0 } else { 1.0 - near[r as usize * strips + k] as f64 / size }
    };
    let mut rules = Vec::new();
    for k0 in 0..strips {
        for start in 0..pieces[k0].len() {
            if pieces[k0][start].1 {
                continue;
            }
            let mut chain = vec![(k0, start)];
            let mut slope = 0.0;
            let piece = |(k, i): (usize, usize)| pieces[k][i].0;
            for k in k0 + 1..strips {
                let last = piece(chain[chain.len() - 1]);
                let gap = (k - last.strip) as f64;
                let y = last.y + slope * gap;
                let reach = 1.1 + 0.03 * size * gap.min(3.0) * if chain.len() > 2 { 0.5 } else { 1.0 };
                let mut best: Option<(usize, f64)> = None;
                for (i, (p, used)) in pieces[k].iter().enumerate() {
                    let off = (p.y - y).abs();
                    if *used || off > reach || (p.thick - last.thick).abs() > (0.7 * last.thick).max(1.6) {
                        continue;
                    }
                    if best.is_none_or(|(_, least)| off < least) {
                        best = Some((i, off));
                    }
                }
                if let Some((i, _)) = best {
                    chain.push((k, i));
                    // slope over the last (up to) six strips
                    let (from, to) = (piece(chain[chain.len().saturating_sub(7)]), piece((k, i)));
                    slope = clamp((to.y - from.y) / (to.strip - from.strip) as f64, -0.05 * size, 0.05 * size);
                } else if gap > 1.0 || bare(k, y) > 0.5 {
                    // a strip without the line: one may fail (noise)
                    break;
                }
            }
            if chain.len() < 3 {
                continue;
            }
            let own: Vec<Piece> = chain.iter().map(|&at| piece(at)).collect();
            let rule = to_rule(&own, s, &ink, w, h, horizontal);
            if !is_bare(&rule, &ink, w, h) {
                continue;
            }
            for (k, i) in chain {
                pieces[k][i].1 = true;
            }
            rules.push(rule);
        }
    }
    rules
}

/// A line, not a row of dense text: in a good part of its columns there is nothing but the line (paper just above and below it).
fn is_bare(r: &Rule, ink: &[u8], w: usize, h: usize) -> bool {
    let d = (r.thick / 2.0 + 2.0).ceil() as isize;
    let (mut bare, mut seen) = (0usize, 0usize);
    for t in r.from..=r.to {
        let y = round(r.at(t as f64)) as isize;
        if y - d - 1 < 0 || y + d + 1 >= h as isize {
            continue;
        }
        let at = |v: isize| ink[(y + v) as usize * w + t] != 0;
        if !(at(0) || at(-1) || at(1)) {
            continue; // missing here
        }
        seen += 1;
        bare += usize::from(!(at(-d) || at(-d - 1) || at(d) || at(d + 1)));
    }
    bare as f64 >= 0.4 * seen as f64
}

fn to_rule(chain: &[Piece], s: usize, ink: &[u8], w: usize, h: usize, horizontal: bool) -> Rule {
    let first = chain[0].strip;
    let n = chain[chain.len() - 1].strip - first + 1;
    let mut centre = vec![0f32; n];
    for (i, p) in chain.iter().enumerate() {
        let q = chain[(i + 1).min(chain.len() - 1)];
        for k in p.strip..=q.strip {
            let y = if q.strip > p.strip { p.y + ((q.y - p.y) * (k - p.strip) as f64) / (q.strip - p.strip) as f64 } else { p.y };
            centre[k - first] = y as f32;
        }
    }
    let thick = middle(&mut chain.iter().map(|p| p.thick).collect::<Vec<_>>());
    let mut rule = Rule {
        horizontal,
        from: first * s,
        to: (first + n) * s - 1,
        first: (first as f64 + 0.5) * s as f64 - 0.5,
        step: s as f64,
        centre,
        thick,
    };
    // the ends, to the pixel
    let on = |rule: &Rule, x: usize| {
        let y = round(rule.at(x as f64));
        if y < 1.0 || y >= h as f64 - 1.0 {
            return false;
        }
        let i = y as usize * w + x;
        ink[i] | ink[i - w] | ink[i + w] == 1
    };
    let mut miss = 0;
    for x in (0..rule.from).rev() {
        if on(&rule, x) {
            rule.from = x;
            miss = 0;
        } else {
            miss += 1;
            if miss == 3 {
                break;
            }
        }
    }
    miss = 0;
    for x in rule.to + 1..w {
        if on(&rule, x) {
            rule.to = x;
            miss = 0;
        } else {
            miss += 1;
            if miss == 3 {
                break;
            }
        }
    }
    rule
}
