//! Carbon-copy forms (報關單, declaration copies, multi-part receipts): coloured paper becomes white, print stays black, faint carbon writing
//! gets dark, red stamps keep their colour.
//!
//! Darkness against the paper, and its 3 × 3 mean → the level of the paper and its noise σ in each cell (robust quantiles, so shading that the
//! estimate of the paper missed and the higher noise of shaded parts are measured, not guessed) → candidate pieces from 1.6 σ on, judged in
//! units of the local σ: kept with a peak of 4.5 σ and a mean of 2.9 σ, or when long at such a mean; weaker pieces only within 1 mm of kept
//! ink; the smallest need a peak of 10 σ, and small pieces far from other ink are dropped unless very dark → tones: the rules of tables, with
//! their soft edges, against the level of the print; writing against its own depth, part by part (a part stands 4 σ clear of the paper, so
//! that a faint word is not measured by the dark label or frame its haze runs into).
use std::array::from_fn;

use crate::background::estimate_background;
use crate::components::{Runs, connected_runs, label_components};
use crate::image::Image;
use crate::morph::dilate;
use crate::num::{blue, byte, clamp, green, luma, median, red, round};

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Red and magenta stamps and seals stay in colour; else everything gets grey.
    pub stamps: bool,
    /// Faint writing is stretched against its own depth instead of that of the print: pale words come out as dark as the print.
    pub boost: bool,
}

/// Level of the paper and its noise in the sums of 3 × 3 darknesses (so 9 times as large), in cells of about 1/72 of the page: the estimate of
/// the paper leaves some shading (soft edges of shadows, light that falls off), and noise grows where the page is darker (it was divided by
/// less).
struct Field {
    /// For each column the cells it lies between, and the share of the second.
    columns: Vec<(usize, usize, f32)>,
    gw: usize,
    gh: usize,
    cell: usize,
    base: Vec<f32>,
    noise: Vec<f32>,
}

/// The lowest value of the histograms, and the width of their bins.
const LOW: f64 = -192.0;
const BIN: f64 = 3.0;
/// Shading stays well below 40 levels; darker cells are fills, photos or solid ink.
const SHADE: f32 = 9.0 * 40.0;

/// The values in each cell.
struct Counts {
    hist: Vec<u32>,
    count: Vec<u32>,
}

impl Counts {
    fn quantile(&self, c: usize, share: f64) -> f64 {
        let target = share * self.count[c] as f64;
        let mut before = 0.0;
        for (b, &n) in self.hist[c * 256..][..256].iter().enumerate() {
            let n = n as f64;
            if n > 0.0 && before + n >= target {
                return LOW + (b as f64 + (target - before) / n) * BIN;
            }
            before += n;
        }
        LOW + 256.0 * BIN
    }
}

impl Field {
    /// First roughly, with up to about half of a cell covered by ink: σ = (p30 − p10) / 0.757, paper = p30 + 0.524 σ. Then from what is paper by
    /// that (below 2 σ): paper = median, σ = (median − p25) / 0.674, which writing beside it does not shift. Cells far darker than any shading,
    /// clearly above their neighbours (covered with ink) or with too little paper take what their neighbours have.
    fn new(sums: &[i16], w: usize, h: usize) -> Self {
        let cell = round(w.max(h) as f64 / 72.0).max(12.0) as usize;
        let (gw, gh) = (w.div_ceil(cell), h.div_ceil(cell));
        let columns = (0..w)
            .map(|x| {
                let u = clamp((x as f64 + 0.5) / cell as f64 - 0.5, 0.0, gw as f64 - 1.0);
                let a = (u as usize).min(gw.saturating_sub(2));
                (a, (a + 1).min(gw - 1), if gw > 1 { (u - a as f64) as f32 } else { 0.0 })
            })
            .collect();
        let n = gw * gh;
        let mut field = Self { columns, gw, gh, cell, base: vec![0.0; n], noise: vec![0.0; n] };
        let all = field.collect(sums, w, false);
        let mut ok = vec![0u8; n];
        for c in 0..n {
            let (p10, p30) = (all.quantile(c, 0.1), all.quantile(c, 0.3));
            field.noise[c] = ((p30 - p10) / 0.7572).max(0.0) as f32;
            field.base[c] = (p30 + 0.5244 * field.noise[c] as f64) as f32;
            ok[c] = u8::from(field.base[c] <= SHADE);
        }
        field.settle(ok, 1);
        let paper = field.collect(sums, w, true);
        let mut ok = vec![0u8; n];
        for c in 0..n {
            let (gx, gy) = (c % gw, c / gw);
            let area = (w.min((gx + 1) * cell) - gx * cell) * (h.min((gy + 1) * cell) - gy * cell);
            (field.base[c], field.noise[c]) = (0.0, 0.0);
            if (paper.count[c] as f64) < 0.3 * area as f64 {
                continue;
            }
            let p50 = paper.quantile(c, 0.5);
            field.noise[c] = ((p50 - paper.quantile(c, 0.25)) / 0.6745).max(0.0) as f32;
            field.base[c] = p50 as f32;
            ok[c] = u8::from(field.base[c] <= SHADE);
        }
        field.settle(ok, 0);
        field
    }

    /// Between the cells along row y.
    fn row(&self, of: &[f32], y: usize, out: &mut [f32]) {
        let gh = self.gh;
        let u = clamp((y as f64 + 0.5) / self.cell as f64 - 0.5, 0.0, gh as f64 - 1.0);
        let y0 = (u as usize).min(gh.saturating_sub(2));
        let fy = if gh > 1 { u - y0 as f64 } else { 0.0 };
        let (upper, lower) = (&of[y0 * self.gw..][..self.gw], &of[(y0 + 1).min(gh - 1) * self.gw..][..self.gw]);
        // (columns between the same two cells)
        let mut x = 0;
        while x < out.len() {
            let (a, b, _) = self.columns[x];
            let same = self.columns[x..].iter().take_while(|c| c.0 == a).count();
            let [p, q, r, s] = [upper[a], upper[b], lower[a], lower[b]].map(f64::from);
            for (o, &(_, _, f)) in out[x..x + same].iter_mut().zip(&self.columns[x..]) {
                let f = f as f64;
                let top = p * (1.0 - f) + q * f;
                let below = r * (1.0 - f) + s * f;
                *o = (top * (1.0 - fy) + below * fy) as f32;
            }
            x += same;
        }
    }

    /// The level of the paper and its noise along row y.
    fn load(&self, y: usize, base: &mut [f32], noise: &mut [f32]) {
        self.row(&self.base, y, base);
        self.row(&self.noise, y, noise);
    }

    /// The sums in each cell; `paper`: only those less than 2 σ above the paper.
    fn collect(&self, sums: &[i16], w: usize, paper: bool) -> Counts {
        let n = self.gw * self.gh;
        let mut counts = Counts { hist: vec![0; 256 * n], count: vec![0; n] };
        let (mut base, mut noise) = (vec![0f32; w], vec![0f32; w]);
        for (y, row) in sums.chunks_exact(w).enumerate() {
            if paper {
                self.load(y, &mut base, &mut noise);
            }
            let first = y / self.cell * self.gw;
            for (x, &v) in row.iter().enumerate() {
                if paper && v as f64 >= base[x] as f64 + 2.0 * (noise[x] as f64).max(9.0) {
                    continue;
                }
                let c = first + x / self.cell;
                counts.hist[c * 256 + ((v as i32 - LOW as i32).div_euclid(BIN as i32)).clamp(0, 255) as usize] += 1;
                counts.count[c] += 1;
            }
        }
        counts
    }

    /// Cells that are not `ok` get what is around them, and all of them are evened out: the level over `r` cells, the noise over 2.
    fn settle(&mut self, mut ok: Vec<u8>, r: usize) {
        self.outliers(&mut ok);
        self.fill(ok.iter().map(|v| *v == 1 || *v == 3).collect(), 0.0, false);
        self.fill(ok.iter().map(|v| *v == 1).collect(), 9.0, true);
        if r > 0 {
            self.base = self.even(&self.base, r);
        }
        self.noise = self.even(&self.noise, 2);
    }

    /// The cells around c, itself included.
    fn around(&self, c: usize, r: usize) -> impl Iterator<Item = usize> + use<> {
        let (gw, gh) = (self.gw, self.gh);
        let (gx, gy) = (c % gw, c / gw);
        (gy.saturating_sub(r)..(gy + r + 1).min(gh))
            .flat_map(move |y| (gx.saturating_sub(r)..(gx + r + 1).min(gw)).map(move |x| y * gw + x))
    }

    /// Marks cells clearly darker than their good neighbours (2) or much noisier (3).
    fn outliers(&self, ok: &mut [u8]) {
        let flags: Vec<u8> = (0..ok.len())
            .map(|c| {
                if ok[c] != 1 {
                    return 0;
                }
                let near: Vec<usize> = self.around(c, 1).filter(|&i| i != c && ok[i] == 1).collect();
                if near.len() < 3 {
                    return 0;
                }
                let middle = |of: &[f32]| median(&near.iter().map(|&i| of[i] as f64).collect::<Vec<_>>());
                let noise = middle(&self.noise);
                if self.base[c] as f64 - middle(&self.base) > (3.0 * noise).max(27.0) {
                    2
                } else if self.noise[c] as f64 > 2.0 * noise + 9.0 {
                    3
                } else {
                    0
                }
            })
            .collect();
        ok.iter_mut().zip(flags).filter(|(_, f)| *f != 0).for_each(|(o, f)| *o = f);
    }

    /// Unknown cells of the level (or of the noise) take the mean of the known ones around them, ring by ring; `none`: when all are unknown.
    fn fill(&mut self, mut known: Vec<bool>, none: f32, noise: bool) {
        let mut v = std::mem::take(if noise { &mut self.noise } else { &mut self.base });
        if known.iter().all(|k| !k) {
            v.fill(none);
        }
        for _ in 0..self.gw + self.gh {
            let mut more = Vec::new();
            for c in (0..v.len()).filter(|&c| !known[c]) {
                let (mut sum, mut n) = (0.0, 0.0);
                for i in self.around(c, 1).filter(|&i| known[i]) {
                    sum += v[i] as f64;
                    n += 1.0;
                }
                if n > 0.0 {
                    more.push((c, (sum / n) as f32));
                }
            }
            if more.is_empty() {
                break;
            }
            for (c, value) in more {
                (v[c], known[c]) = (value, true);
            }
        }
        *(if noise { &mut self.noise } else { &mut self.base }) = v;
    }

    /// Means over the cells within r.
    fn even(&self, v: &[f32], r: usize) -> Vec<f32> {
        (0..v.len())
            .map(|c| {
                let (mut sum, mut n) = (0.0, 0.0);
                for i in self.around(c, r) {
                    sum += v[i] as f64;
                    n += 1.0;
                }
                (sum / n) as f32
            })
            .collect()
    }
}

/// Sums over 3 × 3 values, edges repeated.
fn sums3(src: &[i16], w: usize, h: usize) -> Vec<i16> {
    let mut rows = vec![0i16; w * h];
    for (to, from) in rows.chunks_exact_mut(w).zip(src.chunks_exact(w)) {
        for x in 0..w {
            to[x] = from[x.saturating_sub(1)] + from[x] + from[(x + 1).min(w - 1)];
        }
    }
    let row = |y: usize| &rows[y * w..(y + 1) * w];
    let mut out = Vec::with_capacity(w * h);
    for y in 0..h {
        let (up, own, down) = (row(y.saturating_sub(1)), row(y), row((y + 1).min(h - 1)));
        out.extend(up.iter().zip(own).zip(down).map(|((a, b), c)| a + b + c));
    }
    out
}

/// The rules of tables: long runs of ink along rows and columns (1), and the soft edge beside them (2): whatever falls off there. Taken for
/// writing it would be boosted into a row of dots. A run through the middle of small, soft writing can be as long; there the rows a millimetre
/// above and below hold ink too.
fn rules_on(ink: &[u8], sums: &[i16], w: usize, h: usize) -> Vec<u8> {
    let side = w.max(h) as f64;
    let least = round(side / 25.0).max(40.0) as usize;
    let off = round(side / 297.0).max(5.0) as usize;
    let mut rule = vec![0u8; w * h];
    // `len` pixels of ink from `from` on, `step` apart: how many of those `across` them on both sides are free
    let lone = |from: usize, step: usize, len: usize, across: usize, before: bool, after: bool| {
        let clear: usize = (0..len)
            .map(|k| {
                let i = from + k * step;
                usize::from(!(before && ink[i - across] != 0)) + usize::from(!(after && ink[i + across] != 0))
            })
            .sum();
        clear as f64 >= 1.44 * len as f64
    };
    for y in 0..h {
        let row = &ink[y * w..][..w];
        let mut x = 0;
        while x < w {
            let Some(from) = row[x..].iter().position(|v| *v != 0).map(|k| x + k) else { break };
            let to = row[from..].iter().position(|v| *v == 0).map_or(w, |k| from + k);
            if to - from >= least && lone(y * w + from, 1, to - from, off * w, y >= off, y + off < h) {
                rule[y * w + from..y * w + to].fill(1);
            }
            x = to;
        }
    }
    let mut since = vec![usize::MAX; w]; // where the run in each column began
    for y in 0..=h {
        for (x, from) in since.iter_mut().enumerate() {
            let on = y < h && ink[y * w + x] != 0;
            if on && *from == usize::MAX {
                *from = y;
            } else if !on && *from != usize::MAX {
                let a = std::mem::replace(from, usize::MAX);
                if y - a >= least && lone(a * w + x, w, y - a, off, x >= off, x + off < w) {
                    (a..y).for_each(|v| rule[v * w + x] = 1);
                }
            }
        }
    }
    let reach = round(side / 800.0).max(2.0) as usize;
    for i in 0..w * h {
        if rule[i] != 1 {
            continue;
        }
        let (x, y) = (i % w, i / w);
        for (step, room) in [(1isize, w - 1 - x), (-1, x), (w as isize, h - 1 - y), (-(w as isize), y)] {
            let mut j = i;
            for _ in 0..reach.min(room) {
                let next = j.wrapping_add_signed(step);
                if ink[next] == 0 || rule[next] == 1 || sums[next] >= sums[j] {
                    break;
                }
                rule[next] = 2;
                j = next;
            }
        }
    }
    rule
}

/// What a piece of ink is like, against the paper there.
#[derive(Clone, Copy, Default)]
struct Piece {
    /// Its deepest place (levels), and where faint ink begins there.
    peak: f32,
    from: f32,
    /// The largest and all of its distances from the paper, in σ.
    most: f32,
    all: f32,
    /// Darkness of the means over 3 × 3 and 9 × 9 pixels: about the same for a broad ridge (the edge of a shadow, a smudge), a third to a half
    /// for strokes of a pen.
    near: f32,
    wide: f32,
}

fn pieces_of(parts: &Runs, sums: &[i16], field: &Field, w: usize, h: usize) -> Vec<Piece> {
    let mut pieces = vec![Piece::default(); parts.count + 1];
    let (mut base, mut noise) = (vec![0f32; w], vec![0f32; w]);
    let mut loaded = usize::MAX;
    for (l, y, from, to) in parts.iter() {
        if y != loaded {
            field.load(y, &mut base, &mut noise);
            loaded = y;
        }
        let piece = &mut pieces[l];
        for x in from..to {
            let i = y * w + x;
            let e = (sums[i] as f64 - base[x] as f64) / 9.0;
            if y >= 3 && y + 3 < h && x >= 3 && x + 3 < w {
                let nine: i32 = [i - 3 * w, i, i + 3 * w].iter().flat_map(|&r| [r - 3, r, r + 3]).map(|k| sums[k] as i32).sum();
                piece.near = (piece.near as f64 + e) as f32;
                piece.wide = (piece.wide as f64 + (nine as f64 - 9.0 * base[x] as f64) / 81.0) as f32;
            }
            let z = e / (noise[x] as f64 / 9.0).max(1.0);
            piece.all = (piece.all as f64 + z) as f32;
            if e > piece.peak as f64 {
                piece.peak = e as f32;
                piece.from = ((2.5 * noise[x] as f64) / 9.0).max(3.0) as f32;
            }
            if z > piece.most as f64 {
                piece.most = z as f32;
            }
        }
    }
    pieces
}

/// The ink of the kept pieces, cut apart where it is only haze: parts that stand clear of the paper, each with the darkness that is to become
/// full ink. The paler pixels of a piece go with the nearest part.
struct Parts {
    /// Part of each pixel, 0 where a piece has none.
    of: Vec<u32>,
    area: Vec<u32>,
    depth: Vec<f32>,
}

impl Parts {
    fn new(sums: &[i16], labels: &[u32], keep: &[bool], field: &Field, w: usize, h: usize) -> Self {
        let n = w * h;
        let (mut base, mut noise) = (vec![0f32; w], vec![0f32; w]);
        let mut clear = vec![0u8; n];
        for y in 0..h {
            field.load(y, &mut base, &mut noise);
            for x in 0..w {
                let i = y * w + x;
                let ink = keep[labels[i] as usize] && sums[i] as f64 - base[x] as f64 >= (4.0 * noise[x] as f64).max(63.0);
                clear[i] = u8::from(ink);
            }
        }
        let parts = label_components(&clear, w, h, true);
        let mut of = parts.labels;
        let (mut peak, mut sum, mut squares) = (vec![0f64; parts.count + 1], vec![0f64; parts.count + 1], vec![0f64; parts.count + 1]);
        let mut queue = Vec::new();
        for y in 0..h {
            field.row(&field.base, y, &mut base);
            for x in 0..w {
                let i = y * w + x;
                let l = of[i] as usize;
                if l == 0 {
                    continue;
                }
                queue.push(i);
                let e = (sums[i] as f64 - base[x] as f64) / 9.0;
                sum[l] += e;
                squares[l] += e * e;
                peak[l] = peak[l].max(e);
            }
        }
        let mut depth = vec![0f32; parts.count + 1];
        for l in 1..=parts.count {
            depth[l] = (1.25 * peak[l]).min((2.1 * squares[l]) / sum[l]) as f32;
        }
        let mut head = 0;
        while head < queue.len() {
            let i = queue[head];
            head += 1;
            let x = i % w;
            for (there, j) in [(x + 1 < w, i + 1), (x > 0, i.wrapping_sub(1)), (i + w < n, i + w), (i >= w, i.wrapping_sub(w))] {
                if there && of[j] == 0 && labels[j] == labels[i] {
                    of[j] = of[i];
                    queue.push(j);
                }
            }
        }
        Self { of, area: parts.area, depth }
    }
}

pub fn clean_carbon_form(img: &Image, o: &Options) -> Image {
    let (w, h) = (img.width, img.height);
    let n = w * h;
    let paper = estimate_background(img, 0.4);
    // Darkness against the paper, below 0 where it is lighter than that (so the noise has no bias), and the pixels of red and magenta stamps.
    let mut dark = Vec::with_capacity(n);
    let mut stamp = vec![false; if o.stamps { n } else { 0 }];
    let mut rows = paper.rows(w, h);
    for (y, row) in img.px.chunks_exact(w).enumerate() {
        rows.load(y);
        for (x, &p) in row.iter().enumerate() {
            let rgb = against(p, &rows.rgb, x);
            dark.push(round(255.0 - luma(rgb[0], rgb[1], rgb[2])).max(-1000.0) as i16);
            if o.stamps {
                let [r, g, b] = rgb.map(|v| v.min(255.0));
                let d = 255.0 - luma(r, g, b);
                let cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
                let cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
                stamp[y * w + x] = cr >= 18.0 && cr >= 0.25 * d && cr > cb.abs() * 0.8;
            }
        }
    }
    let sums = sums3(&dark, w, h);
    let field = Field::new(&sums, w, h);
    let (mut base, mut noise) = (vec![0f32; w], vec![0f32; w]);
    // What may be ink. Little is asked for, so that a faint stroke stays in one piece; each piece is judged as a whole below.
    let mut ink = Vec::with_capacity(n);
    for (y, row) in sums.chunks_exact(w).enumerate() {
        field.load(y, &mut base, &mut noise);
        ink.extend(
            row.iter().zip(base.iter().zip(&noise)).map(|(&s, (&b, &q))| u8::from(s as f64 - b as f64 >= (1.6 * q as f64).max(27.0))),
        );
    }
    // The rules of tables get the tone of print and are no part of the strokes, so that writing that touches one is boosted by itself.
    let rule = rules_on(&ink, &sums, w, h);
    ink.iter_mut().zip(&rule).filter(|(_, r)| **r != 0).for_each(|(v, _)| *v = 0);
    let parts = connected_runs(&ink, w, h, true);
    let (area, _) = parts.measured(w, h);
    let pieces = pieces_of(&parts, &sums, &field, w, h);
    // The form is taken to fill the picture (as large as A4). 0.3 mm² is about the smallest mark somebody makes (a full stop).
    let mm = w.max(h) as f64 / 297.0;
    let least = round(0.3 * mm * mm).max(8.0) as u32;
    let count = parts.count + 1;
    let (mut keep, mut weak) = (vec![false; count], vec![false; count]);
    for l in 1..count {
        let (a, p) = (area[l], &pieces[l]);
        let (most, peak) = (p.most as f64, p.peak as f64);
        // Faint and broad: shading, no writing.
        if a < 3 || peak < 6.0 || (most < 8.0 && p.wide as f64 > 0.8 * (p.near as f64).max(1e-6)) {
            continue;
        }
        let mean = p.all as f64 / a as f64;
        // It has a pixel far off the paper and enough of them for its size (specks of noise grow around one), or it is long, and well above the
        // noise all along.
        let strong = (most >= 4.5 && (mean >= 2.9 || most >= 8.0)) || (a >= 4 * least && mean >= 2.9);
        if strong && (a >= least || (most >= 10.0 && peak >= 12.0)) {
            keep[l] = true;
        } else if most >= 4.0 && mean >= 2.6 {
            weak[l] = true;
        }
    }
    // which pieces lie within some millimetres of those (and of rules)
    let near = |those: &dyn Fn(usize) -> bool, distance: f64, rules: bool| {
        let mut m = vec![0u8; n];
        if rules {
            m.iter_mut().zip(&rule).for_each(|(m, r)| *m = u8::from(*r != 0));
        }
        parts.iter().filter(|p| those(p.0)).for_each(|(_, y, from, to)| m[y * w + from..y * w + to].fill(1));
        let r = round(distance * mm).max(2.0) as usize;
        let m = dilate(&m, w, r, r);
        let mut hit = vec![false; count];
        parts.iter().for_each(|(l, y, from, to)| hit[l] |= m[y * w + from..y * w + to].contains(&1));
        hit
    };
    // Weaker pieces of the same writing: a faint stroke breaks up in noise.
    let linked = near(&|l| keep[l], 1.0, false);
    for l in 1..count {
        keep[l] |= weak[l] && linked[l];
    }
    // Small pieces with nothing larger beside them have to be clearly dark.
    let touches = near(&|l| keep[l] && area[l] >= 4 * least, 1.5, true);
    for l in 1..count {
        if !touches[l] && area[l] < 4 * least && (pieces[l].most < 14.0 || pieces[l].peak < 24.0) {
            keep[l] = false;
        }
    }
    let mut labels = vec![0u32; n];
    parts.iter().for_each(|(l, y, from, to)| labels[y * w + from..y * w + to].fill(l as u32));
    // the level of the print: all but the darkest 2 % of the kept ink are lighter
    let mut hist = [0u64; 256];
    for y in 0..h {
        field.row(&field.base, y, &mut base);
        for (x, i) in (y * w..(y + 1) * w).enumerate() {
            if rule[i] != 0 || keep[labels[i] as usize] {
                hist[clamp(round(dark[i] as f64 - base[x] as f64 / 9.0), 0.0, 255.0) as usize] += 1;
            }
        }
    }
    let kept: u64 = hist.iter().sum();
    let mut above = 0;
    let print = (0..256).rev().find(|&v| {
        above += hist[v];
        above as f64 >= 0.02 * kept as f64
    });
    let print = (print.unwrap_or(255) as f64).max(46.0);
    // The darkness that becomes (nearly) full ink: that of the print, or for faint writing twice its usual depth (deep places count more, so
    // soft rims count little), never more than its deepest place.
    let own = o.boost.then(|| Parts::new(&sums, &labels, &keep, &field, w, h));
    let full = |deep: f64, from: f32| deep.max(from as f64 + 30.0).min(print);
    let depth: Vec<f32> = (0..count)
        .map(|l| {
            let p = &pieces[l];
            match (keep[l], &own) {
                (false, _) => 0.0,
                (true, Some(_)) => full(1.25 * p.peak as f64, p.from) as f32,
                (true, None) => print as f32,
            }
        })
        .collect();
    let mut px = vec![u32::MAX; n];
    for (y, out) in px.chunks_exact_mut(w).enumerate() {
        rows.load(y);
        field.load(y, &mut base, &mut noise);
        for (x, out) in out.iter_mut().enumerate() {
            let i = y * w + x;
            let l = labels[i] as usize;
            let mut deep = if rule[i] != 0 { print } else { depth[l] as f64 };
            if deep == 0.0 {
                continue;
            }
            if let (Some(own), 0) = (&own, rule[i]) {
                let part = own.of[i] as usize;
                if part != 0 && own.area[part] >= least {
                    deep = full(own.depth[part] as f64, pieces[l].from);
                }
            }
            let paper = base[x] as f64 / 9.0;
            let from = ((2.5 * noise[x] as f64) / 9.0).max(3.0);
            let v = 0.5 * ((dark[i] as f64 - paper).max(0.0) + (sums[i] as f64 / 9.0 - paper).max(0.0));
            let t = clamp((v - from) / (deep - from).max(1.0), 0.0, 1.0);
            let d = 255.0 * if o.boost { libm::pow(t, 0.75) } else { t };
            let rgb = if o.stamps && stamp[i] {
                // a stamp: its colour against the paper, as dark as that
                let own = against(img.px[i], &rows.rgb, x).map(|v| v.min(255.0));
                let f = d / (255.0 - luma(own[0], own[1], own[2])).max(1.0);
                own.map(|v| byte(255.0 - (255.0 - v) * f))
            } else {
                [byte(255.0 - d); 3]
            };
            *out = u32::from_le_bytes([rgb[0], rgb[1], rgb[2], 255]);
        }
    }
    Image::new(w, h, px)
}

/// A pixel against the paper there (255: as light), which is no less than 1.
fn against(p: u32, paper: &[Vec<f32>; 3], x: usize) -> [f64; 3] {
    let own = [red(p), green(p), blue(p)];
    from_fn(|c| (own[c] as f64 * 255.0) / (paper[c][x] as f64).max(1.0))
}
