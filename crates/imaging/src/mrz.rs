//! The machine-readable zone of passports, identity cards and visas, found by its layout alone (`customs.ts`): two or three long lines of
//! print, as long as each other, in one pitch and without a space, and runs of `<` to fill them up.
use std::f64::consts::PI;
use std::ops::Range;

use crate::dewarp::darkness;
use crate::image::Image;
use crate::morph::opening;
use crate::num::{clamp, median, round};
use crate::resample::fast_downscale;
use crate::trig::tan;

/// It is looked for on a copy of this size.
const SIDE: usize = 1400;
/// How far a page may lie askew, in degrees.
const ASKEW: f64 = 8.0;

/// Identity cards, their older and larger size (also some visas), passports.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Format {
    Td1 = 1,
    Td2,
    Td3,
}

/// How many lines each has, and how many characters in a line.
const FORMATS: [(Format, usize, f64); 3] = [(Format::Td1, 3, 30.0), (Format::Td2, 2, 36.0), (Format::Td3, 2, 44.0)];

/// Left, top, width and height in pixels of the picture.
pub type Rect = [f64; 4];

pub struct Zone {
    pub format: Option<Format>,
    /// Characters in a line.
    pub letters: f64,
    /// From one character to the next, and how high they are.
    pub pitch: f64,
    pub height: f64,
    /// By how many quarters the document has to be turned clockwise to stand upright …
    pub turns: usize,
    /// … and the slope of its lines after that.
    pub slope: f64,
    /// 0 … 1
    pub sure: f64,
    /// All of it with a margin.
    pub place: Rect,
    /// Its characters.
    pub chars: Rect,
    /// Its lines in the order in which they are read.
    pub lines: Vec<Rect>,
}

/// A line of print that may belong to a zone. Rows and columns are the first and the last one.
struct Line {
    y0: usize,
    y1: usize,
    x0: usize,
    x1: usize,
    pitch: f64,
    /// How much it is like itself one pitch further.
    even: f64,
    letters: f64,
    /// Ink in the cell of each character.
    cells: Vec<f64>,
    /// How much more the right third of a cell is spread up and down than its left third, in rows: `<` opens to the right, and to the left
    /// when it stands on its head.
    opens: Vec<f64>,
}

impl Line {
    fn height(&self) -> f64 {
        (self.y1 - self.y0 + 1) as f64
    }
}

/// 1, −1, or 0 for 0.
fn sign(v: f64) -> f64 {
    if v == 0.0 { 0.0 } else { v.signum() }
}

/// A plane turned clockwise by a quarter.
fn quarter(src: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0; w * h];
    for (y, row) in src.chunks_exact(w).enumerate() {
        for (x, &v) in row.iter().enumerate() {
            out[x * h + (h - 1 - y)] = v;
        }
    }
    out
}

/// By how many degrees the lines of print go down to the right: at the right slope the rows of ink differ most from their neighbours.
fn askew(ink: &[u8], w: usize, h: usize) -> f64 {
    let count = ink.iter().filter(|v| **v != 0).count();
    if count < 200 {
        return 0.0;
    }
    let half = w as f64 / 2.0;
    let places = ink.iter().enumerate().filter(|(_, v)| **v != 0).step_by(count.div_ceil(80000).max(1));
    let places: Vec<(f64, f64)> = places.map(|(i, _)| ((i % w) as f64 - half, (i / w) as f64)).collect();
    let off = ((tan(ASKEW * PI / 180.0) * w as f64) / 2.0).ceil() + 2.0;
    let mut rows = vec![0.0f64; h + 2 * off as usize + 1];
    let (mut best, mut most) = (0.0, -1.0);
    let mut look = |from: f64, to: f64, step: f64| {
        let mut degrees = from;
        while degrees <= to {
            let t = tan(degrees * PI / 180.0);
            rows.fill(0.0);
            for (x, y) in &places {
                rows[(y - x * t + off) as usize] += 1.0;
            }
            let differ = rows.windows(2).fold(0.0, |s, r| s + (r[1] - r[0]) * (r[1] - r[0]));
            if differ > most {
                (most, best) = (differ, degrees);
            }
            degrees += step;
        }
        best
    };
    let about = look(-ASKEW, ASKEW + 1e-9, 0.25);
    look(about - 0.2, about + 0.2 + 1e-9, 0.05)
}

/// Lines of this slope made level by moving each column up or down: the plane, its height, and how many rows were added at the top.
fn level(src: &[u8], w: usize, h: usize, slope: f64) -> (Vec<u8>, usize, usize) {
    let off = (slope.abs() * w as f64 / 2.0).ceil() as usize + 1;
    let height = h + 2 * off;
    let down: Vec<usize> = (0..w).map(|x| (off as f64 - round((x as f64 - w as f64 / 2.0) * slope)) as usize).collect();
    let mut out = vec![0; w * height];
    for (y, row) in src.chunks_exact(w).enumerate() {
        for ((x, &v), d) in row.iter().enumerate().zip(&down) {
            out[(y + d) * w + x] = v;
        }
    }
    (out, height, off)
}

/// First and last rows of what may be lines of print. Only long stretches of ink count: the edge of a page, the border of a cover and
/// whatever else stands upright beside the lines would join them into a block.
fn rows_of_print(ink: &[u8], w: usize) -> Vec<(usize, usize)> {
    let long = round(0.12 * w as f64).max(60.0) as usize;
    let gap = round(0.05 * w as f64).max(8.0) as usize;
    let least = round(0.01 * w as f64).max(3.0) as usize;
    let mut found: Vec<(usize, usize)> = vec![];
    for (y, row) in ink.chunks_exact(w).enumerate() {
        let (mut all, mut count) = (0, 0);
        let (mut start, mut last) = (0, 0);
        for (x, _) in row.iter().enumerate().filter(|(_, v)| **v != 0) {
            if count == 0 || x - last > gap {
                if count > 0 && last - start + 1 >= long {
                    all += count;
                }
                (start, count) = (x, 0);
            }
            last = x;
            count += 1;
        }
        if count > 0 && last - start + 1 >= long {
            all += count;
        }
        if all < least {
            continue;
        }
        // (one row without ink is nothing)
        match found.last_mut() {
            Some((_, end)) if y - *end <= 2 => *end = y,
            _ => found.push((y, y)),
        }
    }
    found
}

/// How much a line is like itself so many columns further. `off`: its columns less their mean, `all`: their squares.
fn alike(off: &[f64], all: f64, lag: usize) -> f64 {
    off.iter().zip(off.get(lag..).unwrap_or_default()).fold(0.0, |s, (a, b)| s + a * b) / all
}

/// By how much the top lies beside the middle one of three values, −½ … ½; 0 if it does not.
fn beside(before: f64, top: f64, after: f64) -> f64 {
    let bend = before - 2.0 * top + after;
    let off = if bend < 0.0 { 0.5 * (before - after) / bend } else { 0.0 };
    if off.abs() <= 0.5 { off } else { 0.0 }
}

/// The pitch of a line `h` rows high and how even it is. None: it has none.
fn pitch_of(columns: &[f64], h: usize) -> Option<(f64, f64)> {
    let long = columns.len() - 1;
    let mean = columns.iter().fold(0.0, |s, v| s + v) / columns.len() as f64;
    let off: Vec<f64> = columns.iter().map(|v| v - mean).collect();
    let all = off.iter().fold(0.0, |s, v| s + v * v);
    if all <= 0.0 {
        return None;
    }
    let at = |lag: usize| alike(&off, all, lag);
    let lags = (0.45 * h as f64).floor().max(3.0) as usize..=(long / 8).min((1.6 * h as f64).ceil() as usize);
    let (mut lag, mut best) = (0, -1.0);
    for l in lags {
        let v = at(l);
        if v > best {
            (best, lag) = (v, l);
        }
    }
    if lag == 0 {
        return None;
    }
    // that may be two or three characters at once: then it is as much like itself at each of them
    for parts in [3, 2] {
        let one = lag as f64 / parts as f64;
        if one < 3.0 {
            continue;
        }
        let near = |k: usize| {
            let l = round(k as f64 * one) as usize;
            at(l - 1).max(at(l)).max(at(l + 1))
        };
        if (1..parts).all(|k| near(k) >= 0.6 * best) {
            let l = round(one) as usize;
            best = near(1);
            lag = [l, l + 1].into_iter().fold(l - 1, |a, b| if at(b) > at(a) { b } else { a });
            break;
        }
    }
    let mut pitch = lag as f64 + beside(at(lag - 1), best, at(lag + 1));
    // once more over a third of the line, so that the cells do not drift off its characters
    let many = (long as f64 / (3.0 * pitch)).floor();
    if many >= 3.0 {
        let (middle, r) = (round(many * pitch) as usize, (0.3 * pitch).ceil() as usize);
        let (mut l, mut v) = (middle, f64::NEG_INFINITY);
        for k in middle - r..=middle + r {
            let own = at(k);
            if own > v {
                (v, l) = (own, k);
            }
        }
        let finer = (l as f64 + beside(at(l - 1), v, at(l + 1))) / many;
        if (finer - pitch).abs() < 0.05 * pitch {
            pitch = finer;
        }
    }
    Some((pitch, best))
}

/// The first of these columns with so much ink up to it.
fn after(columns: &[f64], mut some: impl Iterator<Item = usize>, ink: f64) -> Option<usize> {
    let mut sum = 0.0;
    some.find(|&x| {
        sum += columns[x];
        sum >= ink
    })
}

/// The line of print in these rows, if there is one.
fn line_in(ink: &[u8], w: usize, h: usize, (y0, y1): (usize, usize)) -> Option<Line> {
    let rows = y1 - y0 + 1;
    if rows < 5 || 4 * rows > h {
        return None;
    }
    let ink = &ink[y0 * w..(y1 + 1) * w];
    let mut columns = vec![0.0f64; w];
    for row in ink.chunks_exact(w) {
        columns.iter_mut().zip(row).for_each(|(c, v)| *c += f64::from(*v));
    }
    // it has no spaces: the heaviest stretch without one
    let gap = round(0.9 * rows as f64).max(4.0) as usize;
    let (mut run, mut line) = ((0, 0, 0.0), (0, 0, 0.0));
    for (x, v) in columns.iter().enumerate().filter(|(_, v)| **v > 0.0) {
        if run.2 == 0.0 || x - run.1 > gap {
            run = (x, x, 0.0);
        }
        (run.1, run.2) = (x, run.2 + v);
        if run.2 > line.2 {
            line = run;
        }
    }
    let (from, to, all) = line;
    if all < 10.0 {
        return None;
    }
    // without the specks at its ends
    let few = 0.003 * all;
    let (x0, x1) = (after(&columns, from..=to, few)?, after(&columns, (from..=to).rev(), few)?);
    let long = x1.checked_sub(x0)?;
    if (long as f64) < 0.12 * w as f64 || long < 60 {
        return None;
    }
    let (pitch, even) = pitch_of(&columns[x0..=x1], rows)?;
    let letters = round((long + 1) as f64 / pitch + 0.2);
    let count = letters.max(1.0) as usize;
    // the cells begin where there is least ink between the characters
    let (mut first, mut least) = (x0 as f64, f64::INFINITY);
    for shift in 1..=round(pitch).max(1.0) as usize {
        let from = x0 as f64 - pitch + shift as f64;
        let (mut x, mut cut) = (from, 0.0);
        while x <= x1 as f64 {
            let at = round(x);
            if at >= x0 as f64 && at <= x1 as f64 {
                cut += columns[at as usize];
            }
            x += pitch;
        }
        if cut < least {
            (least, first) = (cut, from);
        }
    }
    let mut cells = vec![0.0; count];
    // (which third of which cell a column is in: two of them for each cell)
    let thirds: Vec<Option<usize>> = (x0..=x1)
        .map(|x| {
            let u = (x as f64 - first) / pitch;
            let k = u.floor().max(0.0).min((count - 1) as f64);
            cells[k as usize] += columns[x];
            let f = u - k;
            if f < 0.36 {
                Some(2 * k as usize)
            } else if f > 0.64 {
                Some(2 * k as usize + 1)
            } else {
                None
            }
        })
        .collect();
    // how many pixels, their rows, and the squares of those
    let mut spread = vec![[0.0f64; 3]; 2 * count];
    for (y, row) in ink.chunks_exact(w).enumerate() {
        for (third, _) in thirds.iter().zip(&row[x0..=x1]).filter(|(_, v)| **v != 0) {
            let Some(third) = *third else { continue };
            let y = y as f64;
            spread[third][0] += 1.0;
            spread[third][1] += y;
            spread[third][2] += y * y;
        }
    }
    let deviation = |[n, sum, squares]: [f64; 3]| (squares / n - (sum / n) * (sum / n)).max(0.0).sqrt();
    let opens = spread.as_chunks::<2>().0.iter().map(|&[a, b]| if a[0] >= 2.0 && b[0] >= 2.0 { deviation(b) - deviation(a) } else { 0.0 });
    Some(Line { y0, y1, x0, x1, pitch, even, letters, opens: opens.collect(), cells })
}

/// Lines that make a zone.
struct Hit {
    lines: Vec<Line>,
    format: Option<Format>,
    letters: f64,
    score: f64,
    /// It stands on its head.
    flipped: bool,
}

/// Whether these lines go together: as long, as high, as far apart as each other, in the same pitch, and without spaces.
fn go_together(lines: &[Line]) -> bool {
    let first = &lines[0];
    let (h0, p0) = (first.height(), first.pitch);
    let apart = |a: usize, b: usize| (a as f64 - b as f64).abs();
    lines.iter().enumerate().all(|(k, l)| {
        let h = l.height();
        let middle = median(&l.cells);
        l.even >= 0.15
            && (h - h0).abs() <= 0.35 * h0 + 1.0
            && (l.pitch - p0).abs() <= 0.08 * p0 + 0.3
            && apart(l.x0, first.x0) <= 1.6 * p0 + 2.0
            && apart(l.x1, first.x1) <= 1.6 * p0 + 2.0
            && (0.55 * h..=1.6 * h).contains(&l.pitch)
            && l.cells.iter().filter(|c| **c < 0.08 * middle).count() <= 2
            && (k == 0 || (l.y0 - lines[k - 1].y1) as f64 <= 2.2 * h0)
    })
}

/// The longest run of `<` in a line: as heavy as each other, lighter than the rest of its characters, and open to the same side.
/// How many they are, and how much they speak for a line that stands upright: they open to the right, and fill up its end.
fn fillers(l: &Line) -> Option<(f64, f64)> {
    let n = l.cells.len();
    let h = l.height();
    let open = |k: usize| {
        let v = l.opens[k] / h;
        if v >= 0.08 {
            1.0
        } else if v <= -0.08 {
            -1.0
        } else {
            0.0
        }
    };
    let mut best: Option<(usize, usize, f64)> = None;
    for a in 0..n {
        let side = open(a);
        if side == 0.0 {
            continue;
        }
        let (mut end, mut sum) = (a + 1, l.cells[a]);
        while end < n && open(end) == side {
            let mean = sum / (end - a) as f64;
            if (l.cells[end] - mean).abs() > 0.1 * mean {
                break;
            }
            sum += l.cells[end];
            end += 1;
        }
        let count = end - a;
        if count < 3 || best.is_some_and(|(a, end, _)| count <= end - a) {
            continue;
        }
        let others = [&l.cells[..a], &l.cells[end..]].concat();
        if others.len() >= 3 && sum / count as f64 > 0.8 * median(&others) {
            continue;
        }
        best = Some((a, end, side));
    }
    let (a, end, side) = best?;
    let count = (end - a) as f64;
    let centre = (a + end - 1) as f64 / 2.0 - (n - 1) as f64 / 2.0;
    Some((count, count * (2.0 * side + sign(centre))))
}

/// The best zone among the lines of a plane `h` rows high.
fn zone_in(lines: Vec<Line>, h: usize) -> Option<Hit> {
    let mut best: Option<(Range<usize>, Hit)> = None;
    for from in 0..lines.len() {
        for count in [3, 2] {
            let some = from..from + count;
            let Some(own) = lines.get(some.clone()) else { continue };
            if !go_together(own) {
                continue;
            }
            let letters = median(&own.iter().map(|l| l.letters).collect::<Vec<_>>());
            let mut known = FORMATS.iter().map(|(f, lines, chars)| (f, *lines, (letters - chars).abs()));
            let known = known.find(|(_, lines, off)| *lines == count && *off <= 2.0);
            if known.is_none() && letters < 26.0 {
                continue;
            }
            let runs: Vec<(f64, f64)> = own.iter().filter_map(fillers).collect();
            if runs.is_empty() {
                continue;
            }
            let vote = runs.iter().fold(0.0, |s, r| s + r.1);
            let even = own.iter().fold(0.0, |s, l| s + l.even) / count as f64;
            let flipped = if vote != 0.0 { vote < 0.0 } else { 2 * own[0].y0 < h };
            let (format, fit) = known.map_or((None, 0.0), |(f, _, off)| (Some(*f), 2.0 + (1.0 - off / 3.0)));
            let score = fit + even + count as f64 * 0.2;
            if best.as_ref().is_none_or(|(_, b)| score > b.score) {
                best = Some((some, Hit { lines: vec![], format, letters, score, flipped }));
            }
        }
    }
    let (some, hit) = best?;
    Some(Hit { lines: lines.into_iter().skip(some.start).take(some.len()).collect(), ..hit })
}

/// Where a zone was found: on the page as it is or turned by a quarter, made level first, on a plane so wide with so many rows added.
struct Found {
    hit: Hit,
    turned: bool,
    slope: f64,
    off: f64,
    width: usize,
}

/// Dark strokes of a small copy: whatever is dark and solid (a photo, the table around the document) is left out.
fn strokes(small: &Image) -> Vec<u8> {
    let dark = darkness(small);
    let mut counts = [0usize; 256];
    dark.iter().for_each(|v| counts[usize::from(*v)] += 1);
    let mut above = 0;
    let darkest = counts.iter().enumerate().rev().find(|(_, n)| {
        above += **n;
        above as f64 >= 0.005 * dark.len() as f64
    });
    let least = clamp(round(0.4 * darkest.map_or(255, |(v, _)| v) as f64), 40.0, 110.0) as u8;
    let mut ink: Vec<u8> = dark.iter().map(|v| u8::from(*v >= least)).collect();
    let solid = opening(&ink, small.width, round(small.long_side() as f64 / 400.0).max(2.0) as usize);
    ink.iter_mut().zip(&solid).for_each(|(v, s)| *v &= 1 - s);
    ink
}

/// Looks for it on the page as it is, then with its lines made level, then the same with the page turned by a quarter.
pub fn find_zone(img: &Image) -> Option<Zone> {
    let small = fast_downscale(img, SIDE);
    let (w, h) = (small.width, small.height);
    let ink = strokes(&small);
    let mut found: Option<Found> = None;
    let mut look = |plane: &[u8], w: usize, h: usize, turned: bool| {
        let mut try_on = |plane: &[u8], h: usize, slope: f64, off: usize| {
            let lines = rows_of_print(plane, w).into_iter().filter_map(|rows| line_in(plane, w, h, rows)).collect();
            let Some(hit) = zone_in(lines, h) else { return false };
            let known = hit.format.is_some();
            if found.as_ref().is_none_or(|f| hit.score > f.hit.score) {
                found = Some(Found { hit, turned, slope, off: off as f64, width: w });
            }
            known
        };
        if try_on(plane, h, 0.0, 0) {
            return true;
        }
        let degrees = askew(plane, w, h);
        if degrees.abs() < 0.2 {
            return false;
        }
        let slope = tan(degrees * PI / 180.0);
        let (plane, h, off) = level(plane, w, h, slope);
        try_on(&plane, h, slope, off)
    };
    if !look(&ink, w, h, false) {
        look(&quarter(&ink, w, h), h, w, true);
    }
    let Found { hit, turned, slope, off, width } = found?;
    let (sx, sy) = (1.0 / (w as f64 / img.width as f64), 1.0 / (h as f64 / img.height as f64));
    // from the plane it was found on back to the picture
    let place = |x0: f64, y0: f64, x1: f64, y1: f64| -> Rect {
        let shift = |x: f64| round((x - width as f64 / 2.0) * slope) - off;
        let (a, b) = (shift(x0), shift(x1));
        let (top, foot) = (y0 + a.min(b), y1 + a.max(b));
        let last = h as f64 - 1.0;
        let [x0, y0, x1, y1] = if turned { [top, last - x1, foot, last - x0] } else { [x0, top, x1, foot] };
        let (left, top) = ((x0 * sx).floor().max(0.0), (y0 * sy).floor().max(0.0));
        let right = ((x1 + 1.0) * sx).ceil().min(img.width as f64);
        let foot = ((y1 + 1.0) * sy).ceil().min(img.height as f64);
        [left, top, (right - left).max(1.0), (foot - top).max(1.0)]
    };
    let own = &hit.lines;
    let pitch = median(&own.iter().map(|l| l.pitch).collect::<Vec<_>>());
    let height = median(&own.iter().map(Line::height).collect::<Vec<_>>());
    let mut lines: Vec<Rect> = own
        .iter()
        .map(|l| {
            let (x0, x1) = ((l.x0 as f64 - pitch / 2.0).max(0.0), l.x1 as f64 + pitch / 2.0);
            place(x0, l.y0 as f64 - 0.15 * height, x1, l.y1 as f64 + 0.15 * height)
        })
        .collect();
    if hit.flipped {
        lines.reverse();
    }
    let ends = |of: fn(&Line) -> usize| own.iter().map(move |l| of(l) as f64);
    let (left, right) = (ends(|l| l.x0).fold(f64::INFINITY, f64::min), ends(|l| l.x1).fold(0.0, f64::max));
    let (top, foot) = (own[0].y0 as f64, own[own.len() - 1].y1 as f64);
    Some(Zone {
        format: hit.format,
        letters: round(hit.letters),
        pitch: pitch * if turned { sy } else { sx },
        height: height * if turned { sx } else { sy },
        turns: match (turned, hit.flipped) {
            (false, false) => 0,
            (true, false) => 1,
            (false, true) => 2,
            (true, true) => 3,
        },
        slope,
        sure: clamp(hit.score / 4.2, 0.0, 1.0),
        place: place((left - pitch).max(0.0), top - 0.4 * height, right + pitch, foot + 0.4 * height),
        chars: place(left, top, right, foot),
        lines,
    })
}
