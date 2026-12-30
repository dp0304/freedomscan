//! Touching up a cleaned page by hand: a brush brings back what went by mistake, or paints paper over what was left.
use std::ops::Range;

use crate::erase::Stroke;
use crate::image::Image;
use crate::num::{byte, hypot};

/// A stroke of the brush: it brings the original back, or it paints paper.
pub struct Touch {
    pub restore: bool,
    pub stroke: Stroke,
}

/// The pixels of `within` that a brush of this radius reaches between these places.
fn reach(places: impl Iterator<Item = f64>, radius: f64, within: &Range<usize>) -> Range<usize> {
    let (lo, hi) = places.fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| (lo.min(v), hi.max(v)));
    let from = (lo - radius - 1.0).floor().max(within.start as f64);
    let to = (hi + radius + 1.0).ceil().min(within.end as f64);
    from as usize..to.max(from) as usize
}

/// `cleaned` with the strokes on it; their edges are soft. `paper`: its colour at a pixel. `mask`: what has been taken away (255), kept in step.
pub fn touch_up(
    original: &Image,
    cleaned: &Image,
    touches: &[Touch],
    paper: impl Fn(usize, usize) -> [f32; 3],
    mut mask: Option<&mut [u8]>,
) -> Image {
    let w = original.width;
    let mut out = cleaned.clone();
    for Touch { restore, stroke: Stroke { radius, points } } in touches {
        let radius = *radius;
        if points.is_empty() || radius.is_nan() || radius <= 0.0 {
            continue;
        }
        let across = reach(points.iter().map(|p| p.x), radius, &(0..w));
        let down = reach(points.iter().map(|p| p.y), radius, &(0..original.height));
        let wide = across.len();
        // how much of each pixel is covered
        let mut cover = vec![0f32; wide * down.len()];
        for k in 0..(points.len() - 1).max(1) {
            let (a, b) = (points[k], points[(k + 1).min(points.len() - 1)]);
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let length = dx * dx + dy * dy;
            let columns = reach([a.x, b.x].into_iter(), radius, &across);
            for y in reach([a.y, b.y].into_iter(), radius, &down) {
                let row = &mut cover[(y - down.start) * wide..][..wide];
                for x in columns.clone() {
                    let cover = &mut row[x - across.start];
                    if *cover >= 1.0 {
                        continue;
                    }
                    let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                    let t = if length > 0.0 { (((px - a.x) * dx + (py - a.y) * dy) / length).clamp(0.0, 1.0) } else { 0.0 };
                    let c = (radius + 0.5 - hypot(px - a.x - t * dx, py - a.y - t * dy)).min(1.0);
                    if c > *cover as f64 {
                        *cover = c as f32;
                    }
                }
            }
        }
        for (y, row) in down.zip(cover.chunks_exact(wide.max(1))) {
            for (x, &c) in across.clone().zip(row).filter(|(_, c)| **c > 0.0) {
                let i = y * w + x;
                let mut to = out.px[i].to_le_bytes();
                let mix = |v: u8, with: f64| byte(v as f64 + (with - v as f64) * c as f64);
                if *restore {
                    let from = original.px[i].to_le_bytes();
                    to.iter_mut().zip(from).for_each(|(v, from)| *v = mix(*v, from as f64));
                } else {
                    to.iter_mut().zip(paper(x, y)).for_each(|(v, paper)| *v = mix(*v, paper as f64));
                }
                out.px[i] = u32::from_le_bytes(to);
                if let Some(mask) = mask.as_deref_mut().filter(|_| c >= 0.5) {
                    mask[i] = if *restore { 0 } else { 255 };
                }
            }
        }
    }
    out
}
