//! The round corners of plastic cards (ISO/IEC 7810: 3.18 mm). A card cut out along its four sides shows a small triangle of the table in
//! every corner: dark specks on a white page, coloured ones in print. The arc is looked for in each corner, and the card carried on over
//! the table.
use crate::image::Image;
use crate::num::{blue, byte, clamp, green, hypot, red};

/// Radii looked for, mm. (An outline a little inside the card cuts part of the arc off.)
const FROM: f64 = 1.2;
const TO: f64 = 4.4;
/// What is looked at around a corner goes up to this radius, mm.
const REACH: f64 = 5.6;
/// Width of the rings the corner is measured in, mm.
const RING: f64 = 0.1;
const RINGS: usize = 55;
/// This close to the sides (mm) an outline that is not quite straight shows the table, too.
const SIDE: f64 = 0.35;
/// Steps in colour (levels) that are the edge of the card for certain, and in good company.
const SURE: f64 = 26.0;
const LIKELY: f64 = 12.0;
/// The share of the differences around the corner that the arc has to explain.
const EXPLAINS: f64 = 0.55;

struct Arc {
    /// Radius, px.
    r: f64,
    /// Difference between table and card, levels, and how much of what is seen there it explains.
    step: f64,
    explains: f64,
    /// The card beside the arc.
    card: [f64; 3],
}

/// Pixels, and the sums of their red, green and blue.
type Sums = [f64; 4];

fn add(to: &mut Sums, ring: &Sums) {
    to.iter_mut().zip(ring).for_each(|(t, v)| *t += v);
}

/// Where a pixel counted from a corner lies.
fn place(img: &Image, right: bool, bottom: bool, x: usize, y: usize) -> usize {
    (if bottom { img.height - 1 - y } else { y }) * img.width + if right { img.width - 1 - x } else { x }
}

/// The best arc between two colours in one corner.
fn find_arc(img: &Image, right: bool, bottom: bool, px: f64) -> Option<Arc> {
    let mut rings = [[0.0f64; 4]; RINGS];
    let mut squares = 0.0;
    let side = ((REACH * px).ceil() as usize).min(img.width / 2).min(img.height / 2);
    for y in 0..side {
        let v = (y as f64 + 0.5) / px;
        if v < SIDE {
            continue;
        }
        for x in 0..side {
            let u = (x as f64 + 0.5) / px;
            if u < SIDE {
                continue;
            }
            // the radius of the arc touching both sides that runs through this place
            let k = ((u + v + (2.0 * u * v).sqrt()) / RING) as usize;
            if k >= RINGS {
                break;
            }
            let p = img.px[place(img, right, bottom, x, y)];
            let [r, g, b] = [red(p), green(p), blue(p)].map(f64::from);
            add(&mut rings[k], &[1.0, r, g, b]);
            squares += r * r + g * g + b * b;
        }
    }
    let mut total = [0.0; 4];
    rings.iter().for_each(|ring| add(&mut total, ring));
    if total[0] < 60.0 {
        return None;
    }
    let spread = squares - (total[1] * total[1] + total[2] * total[2] + total[3] * total[3]) / total[0];
    let mut best: Option<Arc> = None;
    let mut out = [0.0; 4];
    for (k, ring) in rings.iter().enumerate() {
        let r = k as f64 * RING;
        if (FROM..=TO).contains(&r) && out[0] >= 12.0 {
            let rest = total[0] - out[0];
            let apart: f64 = (1..4).fold(0.0, |sum, c| {
                let d = out[c] / out[0] - (total[c] - out[c]) / rest;
                sum + d * d
            });
            let explains = (apart * out[0] * rest) / total[0] / spread.max(1.0);
            if best.as_ref().is_none_or(|b| explains > b.explains) {
                best = Some(Arc { r: r * px, step: (apart / 3.0).sqrt(), explains, card: [0.0; 3] });
            }
        }
        add(&mut out, ring);
    }
    let mut best = best?;
    // the card's colour just inside the arc
    let ring = |mm: f64| ((best.r / px + mm) / RING).ceil() as usize;
    let mut seen = [0.0; 4];
    (ring(0.4)..ring(1.4).min(RINGS)).for_each(|k| add(&mut seen, &rings[k]));
    if seen[0] == 0.0 {
        return None;
    }
    best.card = [seen[1] / seen[0], seen[2] / seen[0], seen[3] / seen[0]];
    Some(best)
}

/// Paints over the table that shows outside the round corners of a card cut out along its sides (a page in the shape of the card, any
/// size and turn; `long`: its longer side, mm), and says how many it were. None: square corners, or a table of the card's own colour.
pub fn card_corners(img: &Image, long: f64) -> Option<(Image, usize)> {
    let (w, h) = (img.width, img.height);
    let px = w.max(h) as f64 / long;
    if px * FROM < 4.0 || (w.min(h) as f64) < 2.0 * REACH * px {
        return None;
    }
    let found = [(false, false), (true, false), (false, true), (true, true)]
        .map(|(right, bottom)| (right, bottom, find_arc(img, right, bottom, px)));
    let like = |arc: &&Arc| arc.explains >= EXPLAINS;
    let sure = found.iter().filter(|f| f.2.as_ref().filter(like).is_some_and(|a| a.step >= SURE)).count();
    // one corner alone may be print: a card is round all over
    if sure < 2 {
        return None;
    }
    let mut out = img.clone();
    let mut corners = 0;
    for (right, bottom, arc) in &found {
        let Some(arc) = arc.as_ref().filter(like).filter(|a| a.step >= LIKELY) else { continue };
        corners += 1;
        let side = (arc.r.ceil() as usize).min(w).min(h);
        for y in 0..side {
            for x in 0..side {
                // (the edge of the card itself, shaded or bright, goes with the table)
                let a = clamp(hypot(arc.r - x as f64 - 0.5, arc.r - y as f64 - 0.5) - arc.r + 0.12 * px + 0.5, 0.0, 1.0);
                if a > 0.0 {
                    let p = &mut out.px[place(img, *right, *bottom, x, y)];
                    let [r, g, b, alpha] = p.to_le_bytes();
                    let on = |v: u8, card: f64| byte(v as f64 + a * (card - v as f64));
                    *p = u32::from_le_bytes([on(r, arc.card[0]), on(g, arc.card[1]), on(b, arc.card[2]), alpha]);
                }
            }
        }
    }
    Some((out, corners))
}
