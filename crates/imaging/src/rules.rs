//! Rules: the long thin straight lines of forms, tables and ruled paper. Unlike "long runs of ink" they are traced: strip by strip,
//! each with its own position (a scan is never perfectly square, a photographed page is slightly curved), through noise, through
//! text that touches them, and across what covers the page to where they come out again.
use crate::num::{clamp, middle, round};
use crate::sort;

/// "Along" and "across" are x and y, or y and x.
#[derive(Clone, Debug)]
pub struct Rule {
    /// Runs along x (else along y).
    pub horizontal: bool,
    /// First and last pixel along the line. One that was drawn on to another line may end beyond the plane.
    pub from: i32,
    pub to: i32,
    /// Centre across the line, at the middle of strip k: along = first + k · step.
    pub first: f64,
    pub step: f64,
    pub centre: Vec<f32>,
    /// Thickness in pixels (median).
    pub thick: f64,
    /// Darkness at its centre where nothing touches it (median).
    pub dark: u8,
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

impl Rule {
    /// The pixels along it on a plane of this length.
    pub fn within(&self, length: usize) -> std::ops::Range<usize> {
        self.from.max(0) as usize..(self.to + 1).clamp(0, length as i32) as usize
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

/// Something that may lie over the page.
#[derive(Clone, Copy)]
pub struct Veil<'a> {
    /// ≠ 0 where it may be: a line may be hidden there.
    pub mask: &'a [u8],
    /// What is seen there says nothing about the page itself: a hole, not ink on paper.
    pub blind: bool,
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
pub fn find_rules(dark: &[u8], w: usize, h: usize, o: Search, veil: Option<Veil>) -> Vec<Rule> {
    let mut rules = trace(dark, w, h, o, veil, true);
    let turned = veil.map(|v| transposed(v.mask, w, h));
    let veil = veil.zip(turned.as_deref()).map(|(v, mask)| Veil { mask, ..v });
    rules.extend(trace(&transposed(dark, w, h), h, w, o, veil, false));
    rules
}

/// Those that run along y.
pub fn vertical_rules(dark: &[u8], w: usize, h: usize, o: Search) -> Vec<Rule> {
    trace(&transposed(dark, w, h), h, w, o, None, false)
}

/// A thin band of rows with ink in nearly every column of a strip, and lighter around.
#[derive(Clone, Copy)]
struct Piece {
    strip: usize,
    y: f64,
    thick: f64,
}

fn trace(dark: &[u8], w: usize, h: usize, o: Search, veil: Option<Veil>, horizontal: bool) -> Vec<Rule> {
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
    // … and the columns that may be covered
    let hidden: Option<Vec<u32>> = veil.map(|v| {
        let rows = v.mask.chunks_exact(w).flat_map(|row| row.chunks_exact(s).take(strips));
        rows.map(|part| part.iter().filter(|&&c| c != 0).count() as u32).collect()
    });
    let blind = hidden.as_deref().filter(|_| veil.is_some_and(|v| v.blind));
    // (columns in a hole do not count)
    let seen = |i: usize| blind.map_or(size, |hidden| size - hidden[i] as f64);
    let mut pieces: Vec<Vec<(Piece, bool)>> = vec![Vec::new(); strips]; // with whether it is used
    for (k, found) in pieces.iter_mut().enumerate() {
        let is_full = |y: usize| {
            let i = y * strips + k;
            seen(i) >= 0.4 * size && near[i] as f64 >= 0.88 * seen(i)
        };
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
                found.push((Piece { strip: k, y: sum / m, thick: (m / seen(a * strips + k)).max(1.0) }, false));
            }
        }
    }
    // how much of strip k shows paper where a line should be (row y ± 1)
    let bare = |k: usize, y: f64| {
        let r = round(y);
        if r < 0.0 || r >= h as f64 { 1.0 } else { 1.0 - near[r as usize * strips + k] as f64 / size }
    };
    let veiled = |k: usize, y: f64| {
        let r = clamp(round(y), 0.0, h as f64 - 1.0) as usize;
        hidden.as_ref().is_some_and(|hidden| hidden[r * strips + k] as f64 >= 0.1 * size)
    };
    let hole = veil.filter(|v| v.blind).map(|v| v.mask);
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
                    continue;
                }
                // a strip without the line: one may fail (noise), a hidden stretch may be long
                if veiled(k, y) && (hole.is_some() || bare(k, y) < 0.3) {
                    continue;
                }
                if gap > 1.0 || bare(k, y) > 0.5 {
                    break;
                }
            }
            if chain.len() < 3 {
                continue;
            }
            let own: Vec<Piece> = chain.iter().map(|&at| piece(at)).collect();
            let mut rule = to_rule(&own, s, &ink, w, h, horizontal, hole);
            let Some(tone) = tone_of(&rule, dark, &ink, w, h) else { continue };
            rule.dark = tone;
            for (k, i) in chain {
                pieces[k][i].1 = true;
            }
            rules.push(rule);
        }
    }
    rules
}

/// How dark a line is; None for a row of dense text: in a good part of the columns of a line there is nothing else, and paper just
/// above and below it.
fn tone_of(r: &Rule, dark: &[u8], ink: &[u8], w: usize, h: usize) -> Option<u8> {
    let d = (r.thick / 2.0 + 2.0).ceil() as isize;
    let (mut bare, mut seen) = (0usize, 0usize);
    let mut hist = [0usize; 256];
    for t in r.from as usize..=r.to as usize {
        let y = round(r.at(t as f64)) as isize;
        if y - d - 1 < 0 || y + d + 1 >= h as isize {
            continue;
        }
        let place = |v: isize| (y + v) as usize * w + t;
        let at = |v: isize| ink[place(v)] != 0;
        if !(at(0) || at(-1) || at(1)) {
            continue; // hidden or missing here
        }
        seen += 1;
        if at(-d) || at(-d - 1) || at(d) || at(d + 1) {
            continue;
        }
        bare += 1;
        hist[dark[place(0)].max(dark[place(-1)]).max(dark[place(1)]) as usize] += 1;
    }
    let mut tone = 0u8;
    let mut n = hist[0];
    while (n as f64) < bare as f64 / 2.0 && tone < 255 {
        tone += 1;
        n += hist[tone as usize];
    }
    (bare as f64 >= 0.4 * seen as f64).then_some(tone)
}

/// `hole`: where nobody can see where it ends.
fn to_rule(chain: &[Piece], s: usize, ink: &[u8], w: usize, h: usize, horizontal: bool, hole: Option<&[u8]>) -> Rule {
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
        from: (first * s) as i32,
        to: ((first + n) * s) as i32 - 1,
        first: (first as f64 + 0.5) * s as f64 - 0.5,
        step: s as f64,
        centre,
        thick,
        dark: 0,
    };
    // the ends, to the pixel
    let on = |rule: &Rule, x: usize| {
        let y = round(rule.at(x as f64));
        if y < 1.0 || y >= h as f64 - 1.0 {
            return false;
        }
        let i = y as usize * w + x;
        ink[i] | ink[i - w] | ink[i + w] == 1 && hole.is_none_or(|hole| hole[i] == 0)
    };
    let mut miss = 0;
    for x in (0..rule.from as usize).rev() {
        if on(&rule, x) {
            rule.from = x as i32;
            miss = 0;
        } else {
            miss += 1;
            if miss == 3 {
                break;
            }
        }
    }
    miss = 0;
    for x in rule.to as usize + 1..w {
        if on(&rule, x) {
            rule.to = x as i32;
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

/// Short dividers: straight strokes that run exactly from one rule to the next, like the cell borders within one row of a form. Too short
/// to be told from a letter by themselves, but no letter fills the row from line to line.
pub fn find_dividers(dark: &[u8], w: usize, h: usize, rules: &[Rule], o: Search) -> Vec<Rule> {
    let mut out = Vec::new();
    for horizontal in [false, true] {
        let between: Vec<&Rule> = rules.iter().filter(|r| r.horizontal != horizontal).collect();
        if between.len() < 2 {
            continue;
        }
        let lying = Lying {
            dark,
            level: o.level,
            along: if horizontal { 1 } else { w },
            across: if horizontal { w } else { 1 },
            breadth: if horizontal { h } else { w },
        };
        let length = if horizontal { w } else { h } as f64;
        let known: Vec<&Rule> = rules.iter().filter(|r| r.horizontal == horizontal).collect();
        let mut close = |g: &Stroke| {
            let (middle, mid) = ((g.a + g.b) as f64 / 2.0, (g.from + g.to) as f64 / 2.0);
            let thick = g.to as f64 - g.from as f64 - 1.0; // (columns next to it count, too)
            let is_known = |r: &&Rule| {
                let strip = o.strip as f64;
                (r.at(middle) - mid).abs() < o.most && g.a as f64 >= r.from as f64 - strip && g.b as f64 <= r.to as f64 + strip
            };
            if thick >= 1.0 && thick <= o.most && !known.iter().any(is_known) {
                out.push(lying.divider(g, thick, horizontal));
            }
        };
        let mut open: Vec<Stroke> = Vec::new();
        for c in 1..lying.breadth - 1 {
            let place = c as f64;
            let mut crossed: Vec<(f64, f64)> = between
                .iter()
                .filter(|r| place >= r.from as f64 - 2.0 && place <= r.to as f64 + 2.0)
                .map(|r| (r.at(place), r.thick / 2.0 + 1.0))
                .collect();
            sort::by(&mut crossed, |c| c.0);
            let mut next: Vec<Stroke> = Vec::new();
            let mut goes_on = vec![false; open.len()];
            for pair in crossed.windows(2) {
                let (a, b) = ((pair[0].0 + pair[0].1).ceil(), (pair[1].0 - pair[1].1).floor());
                if b - a < 12.0 || a < 0.0 || b > length {
                    continue;
                }
                let (a, b) = (a as usize, b as usize);
                let gap = b - a;
                // a few looks first: nearly every column fails here
                if ![a + gap / 2, a + gap / 4, b - gap / 4, a + 1, b - 2].iter().all(|&t| lying.on(c, t)) {
                    continue;
                }
                if ((a..b).filter(|&t| lying.on(c, t)).count() as f64) < 0.95 * gap as f64 {
                    continue;
                }
                let same = |q: &Stroke| q.a.abs_diff(a) <= 2 && q.b.abs_diff(b) <= 2;
                match (0..open.len()).find(|&i| !goes_on[i] && same(&open[i])) {
                    Some(i) => {
                        goes_on[i] = true;
                        next.push(Stroke { to: c, ..open[i] });
                    }
                    None => next.push(Stroke { a, b, from: c, to: c, end: pair[0].1.min(pair[1].1).ceil() as i32 }),
                }
            }
            open.iter().zip(&goes_on).filter(|(_, on)| !**on).for_each(|(g, _)| close(g));
            open = next;
        }
        open.iter().for_each(&mut close);
    }
    out
}

/// A stroke from line to line: its ends (`a` … `b` − 1), its first and last column, and half the thickness of the lines at its ends.
#[derive(Clone, Copy)]
struct Stroke {
    a: usize,
    b: usize,
    from: usize,
    to: usize,
    end: i32,
}

/// A plane seen along the dividers that are looked for.
struct Lying<'a> {
    dark: &'a [u8],
    level: u8,
    along: usize,
    across: usize,
    breadth: usize,
}

impl Lying<'_> {
    /// Ink at (c ± 1, t)?
    fn on(&self, c: usize, t: usize) -> bool {
        let i = c * self.across + t * self.along;
        [i, i - self.across, i + self.across].iter().any(|&i| self.dark[i] >= self.level)
    }

    fn divider(&self, g: &Stroke, thick: f64, horizontal: bool) -> Rule {
        // its centre near both ends, and how dark it is
        let third = round((g.b - g.a) as f64 / 3.0).max(1.0) as usize;
        let mut hist = [0usize; 256];
        let centre = [g.a, g.b - third].map(|start| {
            let (mut sum, mut n) = (0.0, 0.0);
            for t in start..start + third {
                let mut most = 0;
                for c in g.from.saturating_sub(1)..=(g.to + 1).min(self.breadth - 1) {
                    let d = self.dark[c * self.across + t * self.along];
                    most = most.max(d);
                    if d >= self.level {
                        sum += d as f64 * c as f64;
                        n += d as f64;
                    }
                }
                hist[most as usize] += 1;
            }
            (if n > 0.0 { sum / n } else { (g.from + g.to) as f64 / 2.0 }) as f32
        });
        let mut dark = 0u8;
        let mut n = hist[0];
        while n < third && dark < 255 {
            dark += 1;
            n += hist[dark as usize];
        }
        Rule {
            horizontal,
            // (on to the middle of the rules it hangs between, so that no gap is left)
            from: g.a as i32 - g.end,
            to: g.b as i32 - 1 + g.end,
            first: g.a as f64 + third as f64 / 2.0,
            step: (g.b - g.a) as f64 - third as f64,
            centre: centre.to_vec(),
            thick,
            dark,
        }
    }
}
