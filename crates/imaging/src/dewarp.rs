//! Page curl (書本攤平): a page of an open book is a cylinder, curved across and straight along the spine, seen from above. Each column
//! of the picture then shows one straight line of the paper, and a line of text that is straight there (ordinate Y) appears at
//!
//! ```text
//! y(x) = a(x) + b(x) · Y
//! ```
//!
//! with b, how much the paper is magnified (higher paper is closer to the camera), and a, how far it is shifted. Both are smooth cubic
//! B-splines, fitted to points of the text lines (and of the page's upper and lower edge, where they show) by robust least squares.
//! Columns go back to the paper by arc length: the height follows from the magnification, z = f · (1 − least b ÷ b), so that text near
//! the spine, where the paper turns away from the camera, gets its width back.
//!
//! All of it is told from a copy of about 1000 px, and the page is resampled once.
use crate::background::estimate_background;
use crate::channel::{histogram, percentile};
use crate::components::connected_runs;
use crate::image::Image;
use crate::morph::{dilate, erode, opening};
use crate::num::{byte, clamp, hypot, luma, luma_of, median, pack, round};
use crate::resample::fast_downscale;
use crate::sort;

/// A point of a line, in pixels of the small copy: its place along the line and across it, and what it counts.
#[derive(Clone, Copy, Debug)]
pub struct Mark {
    pub x: f64,
    pub y: f64,
    pub weight: f64,
}
/// Points along a line of text, or along the edge of the page.
pub type Line = Vec<Mark>;

/// A word or a part of a line: its ends, and the middle of its height.
#[derive(Clone, Copy, Debug)]
pub struct Word {
    pub left: f64,
    pub right: f64,
    pub y: f64,
}

/// What is written on a page.
#[derive(Clone, Debug, Default)]
pub struct Text {
    pub lines: Vec<Line>,
    pub words: Vec<Word>,
    /// How high its characters are; 0 when there are too few to tell.
    pub size: f64,
}

/// The lines on a plane of darkness (0 = paper).
pub fn lines_in(dark: &[u8], w: usize, h: usize) -> Text {
    let deepest = percentile(&histogram(dark, None), 0.995) as f64;
    let level = clamp(0.33 * deepest, 24.0, 80.0).ceil() as u8;
    let ink: Vec<u8> = dark.iter().map(|&d| u8::from(d >= level)).collect();
    let runs = connected_runs(&ink, w, h, true);
    let (area, boxes) = runs.measured(w, h);
    let sizes = |b: &crate::components::Bounds| (b.width() as f64, b.height() as f64);
    // the size of the characters: upper quartile of the heights of small, compact things
    let mut heights: Vec<f64> = (1..=runs.count)
        .filter(|&c| {
            let (cw, ch) = sizes(&boxes[c]);
            !(area[c] < 3 || ch < 3.0 || ch > h as f64 / 12.0 || cw > 4.0 * ch + 4.0)
        })
        .map(|c| boxes[c].height() as f64)
        .collect();
    if heights.len() < 12 {
        return Text::default();
    }
    sort::numbers(&mut heights);
    let size = heights[(heights.len() as f64 * 0.75) as usize].max(3.0);
    // things as large as characters; no rules, frames, photos, borders of the page
    let letter: Vec<bool> = (0..=runs.count)
        .map(|c| {
            let (cw, ch) = sizes(&boxes[c]);
            c > 0 && area[c] >= 2 && ch <= 2.0 * size && cw <= 5.0 * size && ch >= 0.2 * size
        })
        .collect();
    let mut text = vec![0u8; w * h];
    for (c, y, from, to) in runs.iter() {
        if letter[c] {
            text[y * w + from..y * w + to].fill(1);
        }
    }
    // characters and words run together into lines
    let gap = round(0.7 * size).max(2.0) as usize;
    let blobs = connected_runs(&erode(&dilate(&text, w, gap, 0), w, gap, 0), w, h, true);
    let (_, boxes) = blobs.measured(w, h);
    let step = round(0.5 * size).max(2.0) as usize;

    /// The text of a line within `step` columns: sum of its rows, how many pixels, and where the line begins and ends.
    #[derive(Clone, Copy)]
    struct Part {
        sum: u64,
        count: u32,
        top: usize,
        bottom: usize,
    }
    let mut words = Vec::new();
    let mut first = vec![usize::MAX; blobs.count + 1]; // the first part of each line
    let mut parts: Vec<Part> = Vec::new();
    for c in 1..=blobs.count {
        let b = &boxes[c];
        let (bw, bh) = sizes(b);
        if bw > size && bh > 0.5 * size && bh < 1.8 * size {
            words.push(Word { left: b.x0 as f64, right: b.x1 as f64, y: (b.y0 + b.y1) as f64 / 2.0 });
        }
        if !(bw < 3.0 * size || bh > 3.0 * size + 0.25 * bw) {
            first[c] = parts.len();
            parts.resize(parts.len() + b.width().div_ceil(step), Part { sum: 0, count: 0, top: usize::MAX, bottom: 0 });
        }
    }
    for (c, y, from, to) in blobs.iter() {
        if first[c] == usize::MAX {
            continue;
        }
        let x0 = boxes[c].x0;
        for k in (from - x0) / step..=(to - 1 - x0) / step {
            let (a, b) = (from.max(x0 + k * step), to.min(x0 + (k + 1) * step));
            let count: u32 = text[y * w + a..y * w + b].iter().map(|&t| t as u32).sum();
            let part = &mut parts[first[c] + k];
            part.sum += count as u64 * y as u64;
            part.count += count;
            part.top = part.top.min(y);
            part.bottom = part.bottom.max(y);
        }
    }
    let mut lines = Vec::new();
    for c in (1..=blobs.count).filter(|&c| first[c] != usize::MAX) {
        let b = &boxes[c];
        let mut line = Line::new();
        let (mut thick, mut seen) = (0.0, 0.0f64);
        for (k, part) in parts[first[c]..][..b.width().div_ceil(step)].iter().enumerate() {
            if part.count < 3 {
                continue;
            }
            let extent = (part.bottom + 1 - part.top) as f64;
            thick += extent;
            seen += 1.0;
            if extent > 2.2 * size {
                continue; // two lines touch here
            }
            let from = b.x0 + k * step;
            line.push(Mark {
                x: (from + b.x1.min(from + step)) as f64 / 2.0,
                y: part.sum as f64 / part.count as f64 + 0.5,
                weight: (part.count as f64).min(2.0 * size * step as f64) / (size * step as f64),
            });
        }
        if line.len() >= 4 && thick / seen.max(1.0) <= 1.8 * size {
            lines.push(line);
        }
    }
    Text { lines, words, size }
}

/// The upper and the lower edge of the page on a plane of brightness: the first and the last row of light paper in each column, where the
/// page lies on something clearly darker. None when most columns show none. `size`: of the characters.
pub fn edges_in<T: Copy + Into<f64>>(light: &[T], w: usize, h: usize, size: f64) -> Option<[Line; 2]> {
    let (fw, fh) = (w as f64, h as f64);
    // the paper: the lighter part of what lies in the middle
    let mut some: Vec<f64> = Vec::new();
    for y in ((fh * 0.3) as usize..).step_by(4).take_while(|&y| (y as f64) < fh * 0.7) {
        some.extend(((fw * 0.2) as usize..).step_by(4).take_while(|&x| (x as f64) < fw * 0.8).map(|x| light[y * w + x].into()));
    }
    sort::numbers(&mut some);
    let level = 0.6 * some.get((some.len() as f64 * 0.75) as usize).copied().unwrap_or(0.0);
    let run = round(size * 0.6).max(3.0) as isize;
    let step = round(size * 0.5).max(2.0) as usize;
    let at = |x: usize, y: isize| {
        let i = y as usize * w + x;
        (light[i - 1].into() + light[i].into() + light[i + 1].into()) / 3.0
    };
    // the first row from `y` on, going by `way`, where a run of paper begins, before `end`
    let edge = |x: usize, mut y: isize, way: isize, end: isize| {
        // (what lies beside the page is clearly darker)
        if at(x, y - way) >= 0.9 * level {
            return None;
        }
        let mut n = 0;
        while way * (end - y) > 0 && y >= 0 && y < h as isize {
            n = if at(x, y) >= level { n + 1 } else { 0 };
            if n == run {
                return Some(y - way * (run - 1));
            }
            y += way;
        }
        None
    };
    let (mut top, mut bottom) = (Line::new(), Line::new());
    let mut x = step;
    while x + step < w {
        if let Some(y) = edge(x, 1, 1, (fh * 0.4).ceil() as isize + run - 1) {
            top.push(Mark { x: x as f64 + 0.5, y: y as f64, weight: 2.0 });
        }
        if let Some(y) = edge(x, h as isize - 2, -1, (fh * 0.6).floor() as isize - run + 1) {
            bottom.push(Mark { x: x as f64 + 0.5, y: (y + 1) as f64, weight: 2.0 });
        }
        x += step;
    }
    let enough = 6f64.max(0.5 * ((fw - 2.0 * step as f64) / step as f64));
    (top.len() as f64 >= enough && bottom.len() as f64 >= enough).then_some([top, bottom])
}

/// a and b as splines of `segments` pieces over the width, and the ordinate Y of every line.
struct Fit {
    segments: usize,
    width: f64,
    a: Vec<f64>,
    b: Vec<f64>,
    y: Vec<f64>,
    /// How far points lie off it.
    rest: f64,
    used: Vec<bool>,
}

/// The first of the four coefficients that count at `t` (in segments), and the shares of the four.
fn spline(t: f64, segments: usize) -> (usize, [f64; 4]) {
    let j = clamp(t.floor(), 0.0, segments as f64 - 1.0);
    let f = t - j;
    let f2 = f * f;
    let f3 = f2 * f;
    (
        j as usize,
        [(1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0, (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0, f3 / 6.0],
    )
}

fn blend(coefficients: &[f64], j: usize, s: &[f64; 4]) -> f64 {
    let c = &coefficients[j..j + 4];
    c[0] * s[0] + c[1] * s[1] + c[2] * s[2] + c[3] * s[3]
}

impl Fit {
    fn at(&self, x: f64) -> (f64, f64) {
        let (j, s) = spline((x / self.width) * self.segments as f64, self.segments);
        (blend(&self.a, j, &s), blend(&self.b, j, &s))
    }
}

/// Solves the symmetric positive-definite system m · x = v (Cholesky).
fn solve(mut m: Vec<f64>, v: &[f64]) -> Option<Vec<f64>> {
    let n = v.len();
    for j in 0..n {
        let mut s = m[j * n + j];
        for k in 0..j {
            s -= m[j * n + k] * m[j * n + k];
        }
        if s.is_nan() || s <= 1e-12 {
            return None;
        }
        let d = s.sqrt();
        m[j * n + j] = d;
        for i in j + 1..n {
            let mut t = m[i * n + j];
            for k in 0..j {
                t -= m[i * n + k] * m[j * n + k];
            }
            m[i * n + j] = t / d;
        }
    }
    let mut x = vec![0.0; n];
    for i in 0..n {
        let mut s = v[i];
        for k in 0..i {
            s -= m[i * n + k] * x[k];
        }
        x[i] = s / m[i * n + i];
    }
    for i in (0..n).rev() {
        let mut s = x[i];
        for k in i + 1..n {
            s -= m[k * n + i] * x[k];
        }
        x[i] = s / m[i * n + i];
    }
    Some(x)
}

/// By turns: the splines for the ordinates that the lines have, the ordinates for these splines, and what every point counts by how far it
/// lies off.
fn fit(lines: &[&Line], width: usize, height: usize, size: f64) -> Option<Fit> {
    let segments = clamp(round(width as f64 / (3.0 * size).max(8.0)), 6.0, 18.0) as usize;
    let width = width as f64;
    let count = segments + 3;
    let n = 2 * count;
    let mut total = 0.0;
    let mut y: Vec<f64> = Vec::with_capacity(lines.len());
    for line in lines {
        let (mut s, mut sw) = (0.0, 0.0);
        for p in line.iter() {
            s += p.y * p.weight;
            sw += p.weight;
        }
        y.push(s / sw);
        total += sw;
    }
    let mut used = vec![true; lines.len()];
    let mut shares: Vec<Vec<f64>> = lines.iter().map(|line| vec![1.0; line.len()]).collect();
    let places: Vec<Vec<(usize, [f64; 4])>> =
        lines.iter().map(|line| line.iter().map(|p| spline((p.x / width) * segments as f64, segments)).collect()).collect();
    let (mut a, mut b) = (vec![0.0; count], vec![1.0; count]);
    let smooth_a = (0.02 * total) / count as f64;
    let half = (height as f64 / 2.0).max(1.0);
    let smooth_b = smooth_a * half * half;
    let mut rest = 0.0;
    for turn in 0..14 {
        let mut m = vec![0.0; n * n];
        let mut v = vec![0.0; n];
        for (l, line) in lines.iter().enumerate().filter(|&(l, _)| used[l]) {
            for ((p, share), &(j, s)) in line.iter().zip(&shares[l]).zip(&places[l]) {
                let weight = p.weight * share;
                if weight <= 0.0 {
                    continue;
                }
                let at = [j, j + 1, j + 2, j + 3, count + j, count + j + 1, count + j + 2, count + j + 3];
                let own = [s[0], s[1], s[2], s[3], s[0] * y[l], s[1] * y[l], s[2] * y[l], s[3] * y[l]];
                for r in 0..8 {
                    let k = own[r] * weight;
                    v[at[r]] += k * p.y;
                    let row = &mut m[at[r] * n..][..n];
                    for c in 0..8 {
                        row[at[c]] += k * own[c];
                    }
                }
            }
        }
        // smooth: second differences of a and b (straight ones are free)
        for (from, smooth, old) in [(0, smooth_a, &a), (count, smooth_b, &b)] {
            for k in 1..count - 1 {
                let own = [1.0, -2.0, 1.0];
                for r in 0..3 {
                    for c in 0..3 {
                        m[(from + k - 1 + r) * n + from + k - 1 + c] += smooth * own[r] * own[c];
                    }
                }
            }
            // a tiny pull towards what they were holds those that no line reaches
            for k in 0..count {
                m[(from + k) * n + from + k] += 1e-6 * smooth;
                v[from + k] += 1e-6 * smooth * old[k];
            }
        }
        let found = solve(m, &v)?;
        a.copy_from_slice(&found[..count]);
        b.copy_from_slice(&found[count..]);
        for (l, line) in lines.iter().enumerate() {
            let (mut num, mut den) = (0.0, 0.0);
            for ((p, share), (j, s)) in line.iter().zip(&shares[l]).zip(&places[l]) {
                let (pa, pb) = (blend(&a, *j, s), blend(&b, *j, s));
                let weight = p.weight * share;
                num += weight * pb * (p.y - pa);
                den += weight * pb * pb;
            }
            if den > 0.0 {
                y[l] = num / den;
            }
        }
        // the mean of b is 1
        let mut mean = 0.0;
        b.iter().for_each(|v| mean += v);
        mean /= count as f64;
        if mean.is_nan() || mean <= 1e-6 {
            return None;
        }
        b.iter_mut().for_each(|v| *v /= mean);
        y.iter_mut().for_each(|v| *v *= mean);
        // points that lie off count less, and lines that do as a whole not at all
        let mut all = Vec::new();
        let mut off = Vec::with_capacity(lines.len());
        for (l, line) in lines.iter().enumerate() {
            let mut squares = 0.0;
            for ((p, share), (j, s)) in line.iter().zip(&mut shares[l]).zip(&places[l]) {
                let r = p.y - blend(&a, *j, s) - blend(&b, *j, s) * y[l];
                *share = r;
                squares += r * r;
                if used[l] {
                    all.push(r.abs());
                }
            }
            off.push((squares / (line.len() as f64).max(1.0)).sqrt());
        }
        let sigma = (1.4826 * median(&all)).max(0.35);
        rest = sigma;
        let usual = median(&off.iter().zip(&used).filter(|(_, u)| **u).map(|(o, _)| *o).collect::<Vec<_>>());
        for l in 0..lines.len() {
            for share in &mut shares[l] {
                let r = *share / (2.5 * sigma);
                *share = 1.0 / (1.0 + r * r);
            }
            if turn >= 3 {
                used[l] = off[l] <= (3.0 * usual).max(0.25 * size);
            }
        }
    }
    Some(Fit { segments, width, a, b, y, rest, used })
}

/// Sizes of the page (`width` × `height`) and of its small copy (`w` × `h`; `sx`, `sy`: a pixel of the page in pixels of the copy), and of
/// the characters there.
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub width: usize,
    pub height: usize,
    pub w: usize,
    pub h: usize,
    pub sx: f64,
    pub sy: f64,
    pub size: f64,
}

/// How a page is laid flat.
#[derive(Clone, Copy, Debug)]
pub struct Bend {
    /// Bends smaller than this stay (pixels of the page).
    pub least: f64,
    /// Focal length of the camera in pixels of the page; None: the longer side of the page.
    pub focal: Option<f64>,
    /// The column of the page right below the camera; None: its middle.
    pub below: Option<f64>,
    /// Columns that are seen at a slant get their width back.
    pub arc: bool,
    /// Down to the page itself: to its edges where they were found, and without the desk that shows beside it.
    pub crop: bool,
}

/// What makes a bent page flat.
pub struct Curl {
    /// Nothing to be done.
    pub flat: bool,
    /// 0 … 1: how many lines tell the same, how much of the page they cover, how well they fit.
    pub sure: f64,
    /// How far a line is off a straight one at most, in pixels of the page.
    pub bow: f64,
    pub width: usize,
    pub height: usize,
    /// For each column of the flat page the column of the bent one; its row y + ½ comes from row a + b · (y + ½) there.
    pub x: Vec<f32>,
    pub a: Vec<f32>,
    pub b: Vec<f32>,
}

/// The way to make these lines (and the upper and lower edge of the page, if given) straight; flat when fewer than `least` of them tell the
/// same bend. Works along x: for the other direction everything comes in transposed.
pub fn plan(text: &[Line], edges: Option<&[Line; 2]>, frame: &Frame, least: usize, o: &Bend) -> Curl {
    let &Frame { width, height, w, h, sx, sy, size } = frame;
    let flat = |sure: f64, bow: f64| Curl {
        flat: true,
        sure,
        bow,
        width,
        height,
        x: (0..width).map(|i| (i as f64 + 0.5) as f32).collect(),
        a: vec![0.0; width],
        b: vec![1.0; width],
    };
    let lines: Vec<&Line> = text.iter().chain(edges.into_iter().flatten()).collect();
    if lines.len() < least || (least > 2 && text.len() < least) {
        return flat(0.0, 0.0);
    }
    let Some(fit) = fit(&lines, w, h, size) else { return flat(0.0, 0.0) };
    let used = || lines.iter().zip(&fit.used).zip(&fit.y).filter(|((_, used), _)| **used).map(|((line, _), y)| (line, *y));
    let used_text = fit.used[..text.len()].iter().filter(|u| **u).count();
    let used_all = if least > 2 { used_text } else { used().count() };
    // what the lines cover
    let (mut from, mut to, mut above, mut below) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for (line, y) in used() {
        from = from.min(line[0].x);
        to = to.max(line[line.len() - 1].x);
        above = above.min(y);
        below = below.max(y);
    }
    if from > to {
        return flat(0.0, 0.0);
    }
    // the model in every column of the copy; it is not carried on far beyond the lines, and b stays within reason
    let fw = w as f64;
    let (a, mut b): (Vec<f64>, Vec<f64>) = (0..w).map(|x| fit.at(clamp(x as f64 + 0.5, from - 0.15 * fw, to + 0.15 * fw))).unzip();
    let (x0, x1) = (from.floor().max(0.0) as usize, (to.ceil() as usize).min(w - 1));
    let usual = median(&b[x0..(to.ceil() as usize).min(w)]);
    b.iter_mut().for_each(|v| *v = clamp(*v, 0.75 * usual, 1.33 * usual));
    // how far each line, and the upper and lower end of the text, is off the straight line between its ends
    let mut bow = 0f64;
    for y in [above, below].into_iter().chain(used().map(|(_, y)| y)) {
        let (ya, yb) = (a[x0] + b[x0] * y, a[x1] + b[x1] * y);
        for x in x0..=x1 {
            let t = if x1 > x0 { (x - x0) as f64 / (x1 - x0) as f64 } else { 0.0 };
            bow = bow.max((a[x] + b[x] * y - (ya + (yb - ya) * t)).abs());
        }
    }
    let bow = bow / sy;
    let covered = clamp((below - above) / (0.6 * h as f64), 0.0, 1.0);
    let good = clamp(1.0 - (fit.rest / size.max(1.0) - 0.06) * 4.0, 0.0, 1.0);
    let sure = clamp((used_text as f64 / 8.0).min(1.0) * covered.sqrt() * good, 0.0, 1.0);
    if used_all < least || bow < o.least {
        return flat(sure, bow);
    }

    // the rows of the flat page are ordinates at the usual magnification
    b.iter_mut().for_each(|v| *v /= usual);
    let (mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY);
    for x in x0..=x1 {
        y0 = y0.min((0.0 - a[x]) / b[x]);
        y1 = y1.max((h as f64 - a[x]) / b[x]);
    }
    if let (Some(_), true, [.., true, true]) = (edges, o.crop, &fit.used[..]) {
        let n = fit.y.len();
        (y0, y1) = (fit.y[n - 2] * usual, fit.y[n - 1] * usual);
    }
    // across: along the arc of the paper
    let mut arc = vec![0.0; w + 1]; // where the left side of each column lies on it
    if o.arc {
        let least = b.iter().fold(f64::INFINITY, |m, v| m.min(*v));
        let focal = o.focal.unwrap_or(width.max(height) as f64) * sx;
        let nadir = o.below.unwrap_or(width as f64 / 2.0) * sx;
        let (mut last_x, mut last_z) = (0.0, 0.0);
        for x in 0..=w {
            let own = if x == 0 {
                b[0]
            } else if x == w {
                b[w - 1]
            } else {
                0.5 * (b[x - 1] + b[x])
            };
            let k = own / least;
            let (px, pz) = (nadir + (x as f64 - nadir) / k, focal * (1.0 - 1.0 / k));
            if x > 0 {
                arc[x] = arc[x - 1] + hypot(px - last_x, pz - last_z) / least;
            }
            (last_x, last_z) = (px, pz);
        }
    } else {
        arc.iter_mut().enumerate().for_each(|(x, v)| *v = x as f64);
    }
    let out_w = round(arc[w] / sx).max(1.0) as usize;
    let out_h = round((y1 - y0) / sy).max(1.0) as usize;
    let mut curl =
        Curl { flat: false, sure, bow, width: out_w, height: out_h, x: vec![0.0; out_w], a: vec![0.0; out_w], b: vec![0.0; out_w] };
    let mut seg = 0;
    for i in 0..out_w {
        let target = ((i as f64 + 0.5) / out_w as f64) * arc[w];
        while seg < w - 1 && arc[seg + 1] < target {
            seg += 1;
        }
        let span = arc[seg + 1] - arc[seg];
        let u = seg as f64 + if span > 1e-9 { (target - arc[seg]) / span } else { 0.5 };
        let at = clamp(u - 0.5, 0.0, fw - 1.0);
        let p = at as usize;
        let q = (p + 1).min(w - 1);
        let t = at - p as f64;
        let (pa, pb) = (a[p] + (a[q] - a[p]) * t, b[p] + (b[q] - b[p]) * t);
        curl.x[i] = (u / sx) as f32;
        // (row (a + b · (y0 + y · sy)) ÷ sy)
        curl.a[i] = ((pa + pb * y0) / sy) as f32;
        curl.b[i] = pb as f32;
    }
    curl
}

/// How dark each pixel of a small picture is against its paper.
pub fn darkness(small: &Image) -> Vec<u8> {
    let (w, h) = (small.width, small.height);
    let paper = estimate_background(small, 0.4);
    let mut rows = paper.rows(w, h);
    let mut dark = Vec::with_capacity(w * h);
    for (y, row) in small.px.chunks_exact(w).enumerate() {
        rows.load(y);
        dark.extend(row.iter().enumerate().map(|(x, &p)| {
            let c: [f64; 3] =
                std::array::from_fn(|c| ((((p >> (8 * c)) & 255) as f64 * 255.0) / (rows.rgb[c][x] as f64).max(1.0)).min(255.0));
            (255.0 - luma(c[0], c[1], c[2])) as u8
        }));
    }
    dark
}

/// How a page is bent from left to right, told from its text and its edges on a copy of `side` pixels.
pub fn estimate_curl(img: &Image, side: usize, o: &Bend) -> Curl {
    let small = fast_downscale(img, side);
    let (w, h) = (small.width, small.height);
    let text = lines_in(&darkness(&small), w, h);
    let edges = if text.lines.len() < 3 { None } else { edges_in(&lumas(&small), w, h, text.size) };
    let (sx, sy) = (w as f64 / img.width as f64, h as f64 / img.height as f64);
    let frame = Frame { width: img.width, height: img.height, w, h, sx, sy, size: text.size };
    plan(&text.lines, edges.as_ref(), &frame, 3, o)
}

fn lumas(img: &Image) -> Vec<f32> {
    img.px.iter().map(|&p| luma_of(p) as f32).collect()
}

/// The page as `curl` has it, between the pixels (bilinear).
fn unrolled(img: &Image, curl: &Curl) -> Image {
    let (w, h) = (img.width, img.height);
    // for each column the two it lies between, and the share of the second
    let columns: Vec<(usize, usize, f64)> = curl
        .x
        .iter()
        .map(|&x| {
            let x = clamp(x as f64 - 0.5, 0.0, w as f64 - 1.0);
            let i = x as usize;
            (i, (i + 1).min(w - 1), (x - i as f64) as f32 as f64)
        })
        .collect();
    let mut px = Vec::with_capacity(curl.width * curl.height);
    for y in 0..curl.height {
        let at = y as f64 + 0.5;
        px.extend(columns.iter().zip(curl.a.iter().zip(&curl.b)).map(|(&(xa, xb, fx), (&a, &b))| {
            let v = clamp(a as f64 + b as f64 * at - 0.5, 0.0, h as f64 - 1.0);
            let y0 = v as usize;
            let y1 = (y0 + 1).min(h - 1);
            let fy = v - y0 as f64;
            let four = [img.px[y0 * w + xa], img.px[y0 * w + xb], img.px[y1 * w + xa], img.px[y1 * w + xb]].map(u32::to_le_bytes);
            let k = [(1.0 - fx) * (1.0 - fy), fx * (1.0 - fy), (1.0 - fx) * fy, fx * fy];
            u32::from_le_bytes(std::array::from_fn(|c| {
                byte(four[0][c] as f64 * k[0] + four[1][c] as f64 * k[1] + four[2][c] as f64 * k[2] + four[3][c] as f64 * k[3])
            }))
        }));
    }
    Image::new(curl.width, curl.height, px)
}

/// Lays one page of a book flat; `side`: size of the copy it is judged on. A page that is flat, or has too little text to tell, stays as it
/// is.
pub fn dewarp_page(img: &Image, side: usize, o: &Bend) -> Image {
    let curl = estimate_curl(img, side, o);
    let page = if curl.flat { img.clone() } else { unrolled(img, &curl) };
    if o.crop { trim_to_page(page) } else { page }
}

/// Desk or cover left at the border of a page, mostly in the corners next to the spine, where the edges of the page bend and straightening
/// the text bends them the other way. It is clearly darker than the paper, touches the border, lies in the outer 15 % of the page (a dark
/// figure in the page is never touched) and has a clear edge towards the page (a shadow has none). Rows and columns that are mostly desk are
/// cut off; what is left gets the colour of the paper there.
pub fn trim_to_page(img: Image) -> Image {
    trimmed(img, None).0
}

/// `trim_to_page`, and what it left: from (x0, y0) up to (x1, y1), as shares of the page. `known`: what it left of the same page at another
/// size, where it is cut now too.
pub fn trimmed(img: Image, known: Option<[f64; 4]>) -> (Image, [f64; 4]) {
    let (width, height) = (img.width, img.height);
    let small = fast_downscale(&img, 512);
    let (w, h) = (small.width, small.height);
    if w < 16 || h < 16 {
        return (img, known.unwrap_or(WHOLE));
    }
    let (fw, fh) = (w as f64, h as f64);
    let light = lumas(&small);
    let mut some: Vec<f32> = Vec::new();
    for y in ((fh * 0.25) as usize..).step_by(2).take_while(|&y| (y as f64) < fh * 0.75) {
        some.extend(((fw * 0.25) as usize..).step_by(2).take_while(|&x| (x as f64) < fw * 0.75).map(|x| light[y * w + x]));
    }
    sort::floats(&mut some);
    let paper = some.get((some.len() as f64 * 0.75) as usize).map_or(255.0, |&v| v as f64);
    let (band_x, band_y) = (round(0.15 * fw).max(2.0) as usize, round(0.15 * fh).max(2.0) as usize);
    let mut dark = vec![0u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let outer = x < band_x || x >= w - band_x || y < band_y || y >= h - band_y;
            dark[y * w + x] = u8::from(outer && (light[y * w + x] as f64) < 0.62 * paper);
        }
    }
    // (strokes of text are thin at this size: only areas are left)
    let area = opening(&dark, w, 1);
    let mut desk = vec![0u8; w * h];
    let mut open: Vec<usize> = (0..w).flat_map(|x| [x, (h - 1) * w + x]).chain((0..h).flat_map(|y| [y * w, y * w + w - 1])).collect();
    while let Some(i) = open.pop() {
        if desk[i] != 0 || area[i] == 0 {
            continue;
        }
        desk[i] = 1;
        let x = i % w;
        if x > 0 {
            open.push(i - 1);
        }
        if x < w - 1 {
            open.push(i + 1);
        }
        if i >= w {
            open.push(i - w);
        }
        if i < (h - 1) * w {
            open.push(i + w);
        }
    }
    // a shadow over the page is as dark, but it fades out or goes on beyond the outer part; the desk ends where the page does
    let parts = connected_runs(&desk, w, h, true);
    let mut border = vec![0u32; parts.count + 1];
    let mut clear = vec![0u32; parts.count + 1];
    for (c, y, from, to) in parts.iter() {
        for x in from..to {
            for (dx, dy) in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
                let (px, py) = (x as isize + 3 * dx, y as isize + 3 * dy);
                if px < 0 || py < 0 || px >= w as isize || py >= h as isize {
                    continue;
                }
                if desk[(y as isize + dy) as usize * w + (x as isize + dx) as usize] != 0 {
                    continue;
                }
                border[c] += 1;
                clear[c] += u32::from(light[py as usize * w + px as usize] as f64 > 1.3 * light[y * w + x] as f64);
            }
        }
    }
    let mut any = false;
    for (c, y, from, to) in parts.iter() {
        if clear[c] as f64 > 0.6 * border[c] as f64 {
            any = true;
        } else {
            desk[y * w + from..y * w + to].fill(0);
        }
    }
    if !any && known.is_none() {
        return (img, WHOLE);
    }
    let row = |y: usize| desk[y * w..(y + 1) * w].iter().map(|&v| v as u32).sum::<u32>() as f64 / fw > 0.3;
    let column = |x: usize| desk[x..].iter().step_by(w).map(|&v| v as u32).sum::<u32>() as f64 / fh > 0.3;
    let (mut top, mut bottom, mut left, mut right) = (0, h, 0, w);
    while top < band_y && row(top) {
        top += 1;
    }
    while bottom > h - band_y && row(bottom - 1) {
        bottom -= 1;
    }
    while left < band_x && column(left) {
        left += 1;
    }
    while right > w - band_x && column(right - 1) {
        right -= 1;
    }
    let part = known.unwrap_or([left as f64 / fw, top as f64 / fh, right as f64 / fw, bottom as f64 / fh]);
    let (x0, y0) = (round(part[0] * width as f64) as usize, round(part[1] * height as f64) as usize);
    let x1 = (x0 + 1).max(round(part[2] * width as f64) as usize);
    let y1 = (y0 + 1).max(round(part[3] * height as f64) as usize);
    let mut page = if x0 > 0 || y0 > 0 || x1 < width || y1 < height { cut(&img, x0, y0, x1, y1) } else { img };
    // the rest is painted over, with a pixel more of the small copy: the dark line at the edge of the page
    let grown = dilate(&desk, w, 1, 1);
    let paper = estimate_background(&page, 0.4);
    let (pw, ph) = (page.width, page.height);
    let mut rows = paper.rows(pw, ph);
    let cell = |at: usize, cells: usize, size: usize| ((((at as f64 + 0.5) * cells as f64) / size as f64) as usize).min(cells - 1);
    let columns: Vec<usize> = (0..pw).map(|x| cell(x + x0, w, width)).collect();
    for (y, out) in page.px.chunks_exact_mut(pw).enumerate() {
        let own = &grown[cell(y + y0, h, height) * w..][..w];
        if own.iter().all(|&v| v == 0) {
            continue;
        }
        rows.load(y);
        for (x, p) in out.iter_mut().enumerate().filter(|(x, _)| own[columns[*x]] != 0) {
            let [r, g, b] = rows.rgb.each_ref().map(|plane| byte(plane[x] as f64) as u32);
            *p = pack(*p, r, g, b);
        }
    }
    (page, part)
}

const WHOLE: [f64; 4] = [0.0, 0.0, 1.0, 1.0];

/// The part of a picture from (x0, y0) up to (x1, y1), as far as there is any.
pub fn cut(img: &Image, x0: usize, y0: usize, x1: usize, y1: usize) -> Image {
    let (x1, y1) = (x1.min(img.width), y1.min(img.height));
    let px = img.px.chunks_exact(img.width).take(y1).skip(y0).flat_map(|row| &row[x0..x1]).copied().collect();
    Image::new(x1 - x0, y1 - y0, px)
}

/// The order of lines from the first to the last, by where they lie on average.
pub fn by_place(lines: &mut [&Line]) {
    sort::by(lines, |l| place(l));
}

/// Where a line lies across it, on average.
pub fn place(line: &Line) -> f64 {
    line.iter().fold(0.0, |s, p| s + p.y) / line.len() as f64
}
