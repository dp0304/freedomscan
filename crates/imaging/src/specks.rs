//! Dust and toner on blank paper (`autofix.ts`): small dark dots on their own are painted over. Full stops, the dots of letters, dotted
//! lines and whatever else has ink beside it stay.
use crate::components::connected_runs;
use crate::image::Image;
use crate::morph::{closing, dilate};
use crate::num::{blue, byte, green, luma_of, pack, red, round};
use crate::plane::luma_plane;
use crate::resample::fast_downscale;

/// They are looked for on a copy of this size.
const SIDE: usize = 2000;
/// So many levels below the paper a dot begins, and from here on nothing of it is left.
const FAINT: f64 = 4.0;
const FULL: f64 = 16.0;

/// How many there are, and the page without them if that is wanted (`paint`).
pub fn without_specks(img: &Image, paint: bool) -> (usize, Option<Image>) {
    let (wide, high) = (img.width, img.height);
    let small = fast_downscale(img, SIDE);
    let (w, h) = (small.width, small.height);
    let side = w.max(h) as f64;
    let light = luma_plane(&small);
    // the paper around: print and dots are filled in
    let paper = closing(&light, w, round(side / 100.0).max(3.0) as usize);
    let dark = |(p, v): (&u8, &u8)| {
        let depth = i32::from(*p) - i32::from(*v);
        u8::from(depth >= 40 && depth * 10 >= i32::from(*p) * 3)
    };
    let mask: Vec<u8> = paper.iter().zip(&light).map(dark).collect();
    let runs = connected_runs(&mask, w, h, true);
    let (area, boxes) = runs.measured(w, h);
    // (0.8 mm on a page of A4)
    let k = side / SIDE as f64;
    let most = round(24.0 * k * k).max(3.0) as u32;
    let long = round(6.0 * k).max(2.0) as usize;
    let mut dots: Vec<bool> = area.iter().zip(&boxes).map(|(a, b)| *a <= most && b.width() <= long && b.height() <= long).collect();
    dots[0] = false;
    // without other ink within 5 mm …
    let r = round(side / 60.0).max(4.0) as usize;
    let mut ink = vec![0u8; w * h];
    for (_, y, a, b) in runs.iter().filter(|(c, ..)| !dots[*c]) {
        ink[y * w + a..y * w + b].fill(255);
    }
    let ink = dilate(&ink, w, r, r);
    let mut alone = dots.clone();
    for (c, y, a, b) in runs.iter() {
        alone[c] &= ink[y * w + a..y * w + b].iter().all(|v| *v == 0);
    }
    // … and without another dot
    let (gw, gh) = (w.div_ceil(r), h.div_ceil(r));
    let cell = |c: usize| {
        let b = &boxes[c];
        ((b.x0 + b.x1 - 1) / (2 * r), (b.y0 + b.y1 - 1) / (2 * r))
    };
    let mut grid = vec![0u32; gw * gh];
    for c in (1..=runs.count).filter(|c| dots[*c]) {
        let (x, y) = cell(c);
        grid[y * gw + x] += 1;
    }
    let (sx, sy) = (wide as f64 / w as f64, high as f64 / h as f64);
    let mut out = paint.then(|| img.clone());
    let mut count = 0;
    for c in (1..=runs.count).filter(|c| alone[*c]) {
        let (gx, gy) = cell(c);
        let rows = gy.saturating_sub(1)..=(gy + 1).min(gh - 1);
        let near = rows.flat_map(|j| &grid[j * gw + gx.saturating_sub(1)..=j * gw + (gx + 1).min(gw - 1)]);
        if near.sum::<u32>() > 1 {
            continue;
        }
        // the dot with a rim, in pixels of the page, and a ring around that tells the colour of the paper
        let from = |at: usize, scale: f64| ((at as f64 * scale).floor() as usize).saturating_sub(2);
        let to = |end: usize, scale: f64, size: usize| ((end as f64 * scale).ceil() as usize + 1).min(size - 1);
        let b = &boxes[c];
        let (x0, x1, y0, y1) = (from(b.x0, sx), to(b.x1, sx, wide), from(b.y0, sy), to(b.y1, sy, high));
        let (mut n, mut sum, mut light, mut squares) = (0.0, [0.0; 3], 0.0, 0.0);
        for y in y0.saturating_sub(2)..=(y1 + 2).min(high - 1) {
            for x in x0.saturating_sub(2)..=(x1 + 2).min(wide - 1) {
                if (x0..=x1).contains(&x) && (y0..=y1).contains(&y) {
                    continue;
                }
                let p = img.px[y * wide + x];
                let v = luma_of(p);
                sum = [sum[0] + f64::from(red(p)), sum[1] + f64::from(green(p)), sum[2] + f64::from(blue(p))];
                light += v;
                squares += v * v;
                n += 1.0;
            }
        }
        if n == 0.0 {
            continue;
        }
        // (that ring is blank, and no part of a picture)
        let level = light / n;
        if squares / n - level * level > 64.0 {
            continue;
        }
        count += 1;
        let Some(out) = &mut out else { continue };
        let paper = sum.map(|v| v / n);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let p = img.px[y * wide + x];
                let depth = level - luma_of(p);
                if depth <= FAINT {
                    continue;
                }
                let k = if depth >= FULL { 1.0 } else { (depth - FAINT) / (FULL - FAINT) };
                let to = |v: u32, paper: f64| u32::from(byte(f64::from(v) + (paper - f64::from(v)) * k));
                out.px[y * wide + x] = pack(p, to(red(p), paper[0]), to(green(p), paper[1]), to(blue(p), paper[2]));
            }
        }
    }
    (count, out)
}
