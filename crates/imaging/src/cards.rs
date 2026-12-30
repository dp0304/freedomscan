//! Cards with a portrait on them: which side of it a picture shows, and whether it is one at all.
use crate::background::estimate_background;
use crate::components::label_components;
use crate::image::Image;
use crate::morph::{closing, opening};
use crate::num::{blue, byte, clamp, green, has_skin_colour, luma, luma_of, red, round};
use crate::plane::luma_plane;
use crate::resample::fast_downscale;

/// What was found on a card.
#[derive(Clone, Copy, Debug, Default)]
pub struct Features {
    /// Share of skin in the best window of the shape of a portrait.
    pub photo: f64,
    /// Share of small dark strokes.
    pub text: f64,
    /// Share of the parts that nothing is on.
    pub blank: f64,
    /// Share of strong red or gold in the best small window: an emblem or a seal.
    pub emblem: f64,
    /// Share of thick dark print with sharp edges (hair, clothes) in the best window of the shape of a portrait: what tells it when
    /// coloured light, glare or a drawn portrait hide the skin.
    pub portrait: f64,
    /// The widest empty band between rows of print, as a share of the short side; 0 with fewer than two rows.
    pub gap: f64,
    pub rows: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Unknown,
    Front,
    Back,
}

#[derive(Clone, Copy, Debug)]
pub struct Told {
    pub side: Side,
    pub sure: f64,
    /// More than 0 speaks for the front.
    pub score: f64,
    pub features: Features,
}

/// Sums over rectangles.
struct Table {
    line: usize,
    sums: Vec<f64>,
}

impl Table {
    fn of(w: usize, values: impl Iterator<Item = f64>) -> Self {
        let line = w + 1;
        let mut sums = vec![0.0; line];
        let mut row = 0.0;
        for (i, v) in values.enumerate() {
            if i % w == 0 {
                sums.push(0.0);
                row = 0.0;
            }
            row += v;
            sums.push(sums[sums.len() - line] + row);
        }
        Self { line, sums }
    }
    fn sum(&self, x0: usize, y0: usize, x1: usize, y1: usize) -> f64 {
        let at = |x: usize, y: usize| self.sums[y * self.line + x];
        at(x1, y1) - at(x1, y0) - at(x0, y1) + at(x0, y0)
    }
}

pub fn features_of(img: &Image) -> Features {
    let small = fast_downscale(img, 360);
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let (short, long) = (w.min(h), w.max(h));
    let landscape = w >= h;
    // on white ground: warm or dim light turns the whole card into skin or into something dark
    let paper = estimate_background(&small, 0.4);
    let mut rows = paper.rows(w, h);
    let (mut skin, mut vivid, mut own) = (vec![0u8; n], vec![0u8; n], vec![0f32; n]);
    for y in 0..h {
        rows.load(y);
        for x in 0..w {
            let i = y * w + x;
            let p = small.px[i];
            let on = |v: u32, c: usize| f64::from(byte((v as f64 * 255.0) / (rows.rgb[c][x] as f64).max(1.0)));
            let (r, g, b) = (on(red(p), 0), on(green(p), 1), on(blue(p), 2));
            own[i] = luma(r, g, b) as f32;
            let cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
            let cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
            if (cr > 45.0 && r > 120.0) || (cb < -45.0 && r > 150.0 && g > 110.0) {
                vivid[i] = 1;
            } else if has_skin_colour(r, g, b) && cb <= -10.0 && own[i] < 236.0 {
                // (not the pale pink of a stamp over the whole card, or of a light tint)
                skin[i] = 1;
            }
        }
    }
    // thick dark print with sharp edges: it survives an opening wider than any stroke of text, has real edges in the picture as it is
    // (glare makes smooth dark areas), does not touch the border (round corners, the table) and does not go across the card (a stripe)
    let dark: Vec<u8> = own.iter().zip(&vivid).map(|(&l, &v)| u8::from(l < 160.0 && v == 0)).collect();
    let thick = opening(&dark, w, round(0.02 * short as f64).max(2.0) as usize);
    let blobs = label_components(&thick, w, h, false);
    let mut edges = vec![(0.0f64, 0u32); blobs.count + 1];
    let raw = |i: usize| luma_of(small.px[i]);
    for y in 2..h.saturating_sub(2) {
        for x in 2..w.saturating_sub(2) {
            let i = y * w + x;
            let l = blobs.labels[i] as usize;
            if l == 0 || (thick[i - 1] & thick[i + 1] & thick[i - w] & thick[i + w]) != 0 {
                continue;
            }
            let (across, down) = ((raw(i + 2) - raw(i - 2)).abs(), (raw(i + 2 * w) - raw(i - 2 * w)).abs());
            edges[l].0 += if across > down { across } else { down };
            edges[l].1 += 1;
        }
    }
    let keep: Vec<bool> = (0..=blobs.count)
        .map(|l| {
            let (b, (sum, seen)) = (&blobs.boxes[l], edges[l]);
            let border = b.x0 == 0 || b.y0 == 0 || b.x1 == w || b.y1 == h;
            let reach = if landscape { b.width() } else { b.height() };
            l > 0 && !border && reach as f64 <= 0.5 * long as f64 && seen > 0 && sum / seen as f64 >= 18.0
        })
        .collect();
    let mass: Vec<u8> = blobs.labels.iter().map(|&l| u8::from(keep[l as usize])).collect();
    // a window half as high as the card's short side, in the shape of a portrait, wherever there is most in it
    let high = round(0.5 * short as f64).max(4.0);
    let narrow = round(0.75 * high).max(3.0) as usize;
    let high = high as usize;
    let step = round(high as f64 / 8.0).max(1.0) as usize;
    let best = |mask: &[u8], ww: usize, wh: usize| {
        let table = Table::of(w, mask.iter().map(|&v| v as f64));
        let mut most: f64 = 0.0;
        for y in (0..(h + 1).saturating_sub(wh)).step_by(step) {
            for x in (0..(w + 1).saturating_sub(ww)).step_by(step) {
                most = most.max(table.sum(x, y, x + ww, y + wh) / (ww * wh) as f64);
            }
        }
        most
    };
    let (ww, wh) = if landscape { (narrow, high) } else { (high, narrow) };
    let seal = round(0.35 * short as f64).max(3.0) as usize;
    let (photo, portrait, emblem) = (best(&skin, ww, wh), best(&mass, ww, wh), best(&vivid, seal, seal));
    // strokes of text: darker than what is around them, where that is light; and what is printed in each row along the long side
    let table = Table::of(w, own.iter().map(|&v| v as f64));
    let mut printed = vec![0f64; short];
    let mut strokes = 0;
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let (x0, y0, x1, y1) = (x.saturating_sub(4), y.saturating_sub(4), (x + 5).min(w), (y + 5).min(h));
            let mean = table.sum(x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0)) as f64;
            let stroke = mean > 110.0 && mean - own[i] as f64 > 40.0 && skin[i] == 0;
            strokes += usize::from(stroke);
            if (stroke && thick[i] == 0) || mass[i] != 0 || vivid[i] != 0 {
                printed[if landscape { y } else { x }] += 1.0;
            }
        }
    }
    let (gap, rows) = row_layout(&printed, long);
    let mut flat = 0;
    for cy in 0..5 {
        for cx in 0..8 {
            let (mut sum, mut squares, mut seen) = (0.0, 0.0, 0.0);
            for y in cy * h / 5..(cy + 1) * h / 5 {
                for v in &own[y * w + cx * w / 8..y * w + (cx + 1) * w / 8] {
                    let v = *v as f64;
                    sum += v;
                    squares += v * v;
                    seen += 1.0;
                }
            }
            let mean = sum / seen;
            flat += u32::from(seen > 0.0 && (squares / seen - mean * mean).max(0.0).sqrt() < 7.0);
        }
    }
    Features { photo, text: strokes as f64 / n as f64, blank: flat as f64 / 40.0, emblem, portrait, gap, rows }
}

/// The widest run of empty rows between printed ones, as a share of them all, and how many rows of print there are. The outermost 4 %
/// (edge and round corners of the card) don't count.
fn row_layout(printed: &[f64], long: usize) -> (f64, usize) {
    let s = printed.len() as f64;
    let least = (0.015 * long as f64).max(3.0);
    let join = round(0.02 * s).max(1.0) as usize;
    let thin = round(0.025 * s).max(2.0) as usize;
    let (mut widest, mut rows) = (0, 0);
    let mut run: Option<(usize, usize)> = None;
    let is_row = |(from, to): (usize, usize)| usize::from(to - from + 1 >= thin);
    for y in (0.04 * s).ceil() as usize..(0.96 * s).floor() as usize {
        if (printed[y - 1] + printed[y] + printed[y + 1]) / 3.0 < least {
            continue;
        }
        run = match run {
            Some((from, last)) => {
                widest = widest.max(y - last - 1);
                if y - last > join {
                    rows += is_row((from, last));
                    Some((y, y))
                } else {
                    Some((from, y))
                }
            }
            None => Some((y, y)),
        };
    }
    (widest as f64 / s, rows + run.map_or(0, is_row))
}

/// Which side of a card a picture of it shows (cut out, upside down is fine). A front has a portrait, and rows of print at even
/// distances; a back has an emblem, and a wide empty band between its title and its last lines. `face`: one was found by other means.
pub fn card_side(img: &Image, face: bool) -> Told {
    let f = features_of(img);
    if face {
        return Told { side: Side::Front, sure: 0.97, score: 5.0, features: f };
    }
    let either = |v: f64, most: f64, some: f64, sure: f64, perhaps: f64| {
        if v >= most {
            sure
        } else if v >= some {
            perhaps
        } else {
            0.0
        }
    };
    let mut score = either(f.photo, 0.3, 0.15, 2.5, 1.2) + either(f.portrait, 0.12, 0.06, 1.5, 0.8);
    if f.photo < 0.04 && f.portrait < 0.03 {
        score -= 0.5;
    }
    // five rows of print and more are the list of fields of a front, which also explains the wide gap a washed-out portrait leaves
    if f.rows >= 5 {
        score += 1.5;
    } else if f.gap > 0.0 {
        score += clamp((0.15 - f.gap) * 15.0, -1.5, 1.0);
    }
    score -= either(f.emblem, 0.12, 0.05, 2.0, 0.8);
    // nothing speaks for either side: a blank card, a plain surface, or cut out wrongly
    let evidence = f.photo >= 0.04 || f.portrait >= 0.06 || f.emblem >= 0.05 || f.text >= 0.01 || f.gap > 0.0;
    let sure = clamp(score.abs() / 3.0, 0.0, 0.9);
    let side = match score {
        s if !evidence || s.abs() < 0.75 => Side::Unknown,
        s if s > 0.0 => Side::Front,
        _ => Side::Back,
    };
    Told { side, sure: if side == Side::Unknown { sure.min(0.25) } else { sure }, score, features: f }
}

/// Width and height of a bank card, mm (ISO/IEC 7810 ID-1).
const CARD: [f64; 2] = [85.6, 53.98];
/// How far a card's outline may be off its shape.
const SHAPE: f64 = 0.035;
/// Print on a card runs along its long side (98 of 100 real cards 0.46 and more, half of them over 0.8; till slips mostly under 0.35).
const ALONG: f64 = 0.45;
/// Where only a spot speaks for a card that other papers have as well: warm light makes skin of any paper, and a red stamp is a small
/// emblem (real cards 0.77 and more).
const ALONG_UNSURE: f64 = 0.75;
/// A card is printed all over (a sixth of its parts and more, unless they are blurred away). A stamp on a faded slip is a few parts,
/// slanted any way.
const PRINTED: f64 = 0.12;

/// An identity card, a driving licence and the like: in the shape of a bank card, with a portrait or an emblem on it. A receipt of that
/// shape in coloured light has "skin", too, but its lines run across.
pub fn is_id_card(img: &Image) -> bool {
    let shape = img.width.max(img.height) as f64 / img.width.min(img.height) as f64;
    if ((shape * CARD[1]) / CARD[0] - 1.0).abs() > SHAPE {
        return false;
    }
    let Features { photo, portrait, emblem, .. } = features_of(img);
    let sure = portrait >= 0.1 || emblem >= 0.2;
    if !sure && photo < 0.15 && emblem < 0.12 {
        return false;
    }
    let (along, printed) = print_along(img);
    along >= (if sure { ALONG } else { ALONG_UNSURE }) && (portrait >= 0.1 || printed >= PRINTED)
}

/// Size (px at 400) of the parts of a card the direction of the print is asked in: two or three lines.
const BLOCK: usize = 28;

/// The share of the print whose lines run along the long side, and the share of the paper that has lines at all. Lines of print are dark
/// rows between light ones. It is asked in one small part after the other: the name of the shop down the side of a till slip is large and
/// black, but only a few parts of many.
fn print_along(img: &Image) -> (f64, f64) {
    let small = fast_downscale(img, 400);
    let (w, h) = (small.width, small.height);
    let own = luma_plane(&small);
    let light = closing(&own, w, 4);
    let ink: Vec<f32> = own.iter().zip(&light).map(|(&v, &l)| (0.92 - v as f64 / (l as f64).max(1.0)).max(0.0) as f32).collect();
    let uneven = |sums: &[f64; BLOCK], mean: f64| sums.iter().fold(0.0, |n, v| n + (v - mean) * (v - mean));
    let (mut flat, mut upright, mut parts) = (0u32, 0u32, 0u32);
    for top in (0..(h + 1).saturating_sub(BLOCK)).step_by(BLOCK / 2) {
        for left in (0..(w + 1).saturating_sub(BLOCK)).step_by(BLOCK / 2) {
            parts += 1;
            let (mut rows, mut columns) = ([0.0; BLOCK], [0.0; BLOCK]);
            for (y, row) in rows.iter_mut().enumerate() {
                for (column, v) in columns.iter_mut().zip(&ink[(top + y) * w + left..]) {
                    *row += *v as f64;
                    *column += *v as f64;
                }
            }
            let sum: f64 = rows.iter().sum();
            if sum < 0.02 * (BLOCK * BLOCK) as f64 {
                continue;
            }
            let mean = sum / BLOCK as f64;
            let (r, c) = (uneven(&rows, mean), uneven(&columns, mean));
            if r > 1.4 * c {
                flat += 1;
            } else if c > 1.4 * r {
                upright += 1;
            }
        }
    }
    let lines = flat + upright;
    ((if w >= h { flat } else { upright }) as f64 / lines.max(1) as f64, lines as f64 / parts.max(1) as f64)
}
