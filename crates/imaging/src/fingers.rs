//! Fingers that hold a page, told from everything else at its edge that has the colour of skin: a tab printed in salmon, a portrait, wood
//! beside the page.
//!
//! * Colours are judged against the paper beside them (`paper`): as if it were white under a coloured lamp, and as if the lamp were white
//!   and the paper coloured. The paper itself never passes for skin.
//! * A finger comes in from the edge of the page and is small against it. It lies on paper: beyond its tip there is paper, not hair or a
//!   picture. Pages with pictures or coloured fields are left alone altogether.
//! * A finger is round: there is light and dark on it that is no straight fade, which is what light does to print. There are no letters,
//!   eyes or other small things on it.
//!
//! In doubt it is none. A portrait wiped off a page is worse than a finger left on it.
use crate::channel::box_blur;
use crate::components::label_components;
use crate::image::Image;
use crate::morph::{closing, dilate, opening};
use crate::num::{blue, clamp, green, has_skin_colour, luma, median, red, round};
use crate::paper::{PAGE_PAPER, PaperModel};
use crate::plane::floats;
use crate::resample::fast_downscale;
use crate::sort;
use crate::uncover::{Reduced, between};

/// The fingers on a page: how much of every pixel they cover (0 … 255, with a soft edge), and the box around each.
pub struct Fingers {
    pub mask: Vec<u8>,
    pub boxes: Vec<Rect>,
}

/// (laid out as it is written here: it is read from outside)
#[derive(Clone, Copy, Debug)]
#[repr(C)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Fewer pixels than a finger needs to look round would be left of it on a till receipt, were the length alone to count.
pub fn finger_side(w: usize, h: usize) -> f64 {
    round(400.0 * clamp(w.max(h) as f64 / w.min(h) as f64 / 1.5, 1.0, 3.0))
}

/// Fingers holding the page; None when there are none. A photograph has none: what a finger hides there no paper can fill, and most of what
/// looks like one is part of the picture.
pub fn detect_fingers(img: &Image, page: &PaperModel) -> Option<Fingers> {
    let (width, height) = (img.width, img.height);
    if page.photo.is_some() || page.paper_fraction < PAGE_PAPER {
        return None;
    }
    let small = fast_downscale(img, finger_side(width, height) as usize);
    let (w, h) = (small.width, small.height);
    let by = Reduced { w, h, sx: w as f64 / width as f64, sy: h as f64 / height as f64 };
    let found = fingers_on(&small, page)?;
    // over the soft edge of the finger and its shadow, and fading out
    let parts = label_components(&found, w, h, true);
    let soft = box_blur(&floats(&dilate(&found, w, 2, 2)), w, h, 1);
    let mut mask = vec![0u8; width * height];
    let mut boxes = Vec::new();
    let (mx, my) = ((4.0 / by.sx).ceil(), (4.0 / by.sy).ceil());
    for b in &parts.boxes[1..] {
        let area =
            Rect { x: b.x0 as f64 / by.sx, y: b.y0 as f64 / by.sy, width: b.width() as f64 / by.sx, height: b.height() as f64 / by.sy };
        boxes.push(area);
        let from = |at: f64, more: f64| (at.floor() - more).max(0.0) as usize;
        let to = |at: f64, more: f64, size: usize| ((at.ceil() + more) as usize).min(size);
        for y in from(area.y, my)..to(area.y + area.height, my, height) {
            for x in from(area.x, mx)..to(area.x + area.width, mx, width) {
                let v = (between(&soft, by, x, y) as f64 - 40.0) * (255.0 / 175.0); // (the edge a little sharper)
                mask[y * width + x] = v as u8;
            }
        }
    }
    Some(Fingers { mask, boxes })
}

/// A region with the colour of skin that comes in from the border.
struct Region {
    label: u32,
    place: Place,
    /// Share of the page that it covers.
    area: f64,
    /// Half its thickness, in pixels.
    half: f64,
    /// (Red − blue) ÷ brightness.
    warmth: f64,
    /// How far its brightness spreads, less a straight fade: 0 for print, also in light that falls off.
    relief: f64,
    /// Brightness of its rim ÷ that of its middle; 1 when there is too little of either to tell.
    rim: f64,
    /// Share of its inside taken up by small things that are lighter or darker than what is around them.
    detail: f64,
    /// Share of its outline that lies on the sides of the box around it.
    straight: f64,
    /// Share of the outline of its inner part (the tip) with paper beyond it.
    on_paper: f64,
}

/// First and last column and row.
#[derive(Clone, Copy)]
struct Place {
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
}

/// A page with more of it covered by solid things that are neither paper nor skin has pictures or coloured fields.
const PICTURES: f64 = 0.05;
/// So many pixels a region is opened by: takes off strips along the edge and parts fingers that touch.
const APART: usize = 4;
/// So many pixels from the outline on: clear of the mixed colours there.
const OFF_EDGE: f64 = 2.0;
/// Paper is looked for this far beyond the outline: past the soft edge, often in the finger's shadow.
const BEYOND: isize = 4;

/// Whether a region is a finger; `beside`: it touches one, and the next finger of a hand hides its paper. Measured on receipts and cards that
/// were held in a hand, on pages with drawn fingers (any skin, light and paper, painted nails), and on what must stay: tabs, charts, magazine
/// pages, portraits cut by the edge.
fn is_finger(r: &Region, beside: bool) -> bool {
    if r.area > 0.05 || r.relief < 0.095 {
        return false;
    }
    // Skin is no warmer than yellow or pink paper. There it has to be round and clean.
    if r.warmth < 0.27 {
        return r.rim < 0.9 && r.relief <= 0.3 && r.on_paper >= 0.87 && r.detail <= 0.05 && r.straight < 0.8;
    }
    if r.detail > 0.1 && !(r.on_paper >= 0.95 && r.rim < 0.8) {
        return false; // letters, or eyes and a mouth; or a very dark rim
    }
    if r.straight >= 0.8 && r.rim >= 0.94 {
        return false; // a field of the page in uneven light
    }
    // Where its tip meets print or ends in a painted nail, it has to be plainly round.
    r.on_paper >= if beside { 0.7 } else { 0.9 } || (r.on_paper >= 0.5 && r.rim < 0.92 && r.relief <= 0.3)
}

/// Those that are fingers, and what touches one and is likely to be the next.
fn fingers_among(regions: Vec<Region>) -> Vec<Region> {
    let sure: Vec<Place> = regions.iter().filter(|r| is_finger(r, false)).map(|r| r.place).collect();
    let near = |a0: usize, a1: usize, b0: usize, b1: usize| a0.max(b0) <= a1.min(b1) + 2 * APART;
    let touch = |a: &Place, b: &Place| near(a.x0, a.x1, b.x0, b.x1) && near(a.y0, a.y1, b.y0, b.y1);
    regions.into_iter().filter(|r| is_finger(r, sure.iter().any(|f| touch(f, &r.place)))).collect()
}

/// The fingers on a page (255), or None when there are none. `small`: the page reduced to a few hundred pixels.
fn fingers_on(small: &Image, page: &PaperModel) -> Option<Vec<u8>> {
    let (w, h) = (small.width, small.height);
    let (seen, mut labels, regions) = skin_at_edge(small, page);
    if seen.pictures > PICTURES {
        return None;
    }
    let fingers = fingers_among(regions);
    if fingers.is_empty() {
        return None;
    }
    for r in &fingers {
        // back to the full outline: what the opening took off, as far as it has the colour of skin
        let whole = grown(&mut labels, r.label, r.place, &seen.skin, w, h);
        if let Some(nail) = with_nails(&mut labels, r.label, whole, r.half, &seen, w, h) {
            grown(&mut labels, r.label, nail, &seen.skin, w, h);
        }
    }
    let mask: Vec<u8> = labels.iter().map(|&l| if l != 0 && fingers.iter().any(|r| r.label == l) { 255 } else { 0 }).collect();
    Some(closing(&mask, w, APART)) // with the narrow gaps between and in them
}

/// The paper at a place of the page (which is `w` × `h` pixels large): as bright as the model says, and of the colour that it has all around.
/// (Under a pale finger the model leans towards the finger, above all on a coloured page.)
pub struct PaperAround<'a> {
    page: &'a PaperModel,
    w: f64,
    h: f64,
    luma: Vec<f32>,
    /// Larger cells of so many of the model, `cw` in a row, and the colour in each.
    cell: usize,
    cw: usize,
    colour: [Vec<f32>; 3],
}

impl<'a> PaperAround<'a> {
    pub fn new(page: &'a PaperModel, w: usize, h: usize) -> Self {
        let (gw, gh) = (page.gw, page.gh);
        let cell = gw.max(gh).div_ceil(80);
        let (cw, ch) = (gw.div_ceil(cell), gh.div_ceil(cell));
        let [r, g, b] = &page.rgb;
        let lumas: Vec<f32> = r.iter().zip(g).zip(b).map(|((&r, &g), &b)| luma(r as f64, g as f64, b as f64).max(1.0) as f32).collect();
        let colour = page.rgb.each_ref().map(|plane| {
            let mut sum = vec![0f32; cw * ch];
            let mut count = vec![0f32; cw * ch];
            for (i, (&v, &l)) in plane.iter().zip(&lumas).enumerate() {
                let j = i / gw / cell * cw + i % gw / cell;
                sum[j] = (sum[j] as f64 + v as f64 / l as f64) as f32;
                count[j] += 1.0;
            }
            let mean: Vec<f32> = sum.iter().zip(&count).map(|(&s, &n)| (s as f64 / n as f64) as f32).collect();
            box_blur(&mean, cw, ch, 20)
        });
        Self { page, w: w as f64, h: h as f64, luma: lumas, cell, cw, colour }
    }

    pub fn at(&self, x: f64, y: f64) -> [f64; 3] {
        let (gw, gh) = (self.page.gw, self.page.gh);
        let gx = ((((x + 0.5) * gw as f64) / self.w) as usize).min(gw - 1);
        let gy = ((((y + 0.5) * gh as f64) / self.h) as usize).min(gh - 1);
        let j = gy / self.cell * self.cw + gx / self.cell;
        let l = self.luma[gy * gw + gx] as f64;
        self.colour.each_ref().map(|c| (l * c[j] as f64).max(1.0))
    }

    /// Whether the colour of a pixel there is that of the paper, in a shadow or not.
    pub fn is_like(&self, x: f64, y: f64, p: u32) -> bool {
        let white = self.at(x, y);
        let (r, g, b) = (red(p) as f64 / white[0], green(p) as f64 / white[1], blue(p) as f64 / white[2]);
        let l = luma(r, g, b);
        l > 0.35 && (r - l).abs() + (b - l).abs() < 0.12 * l
    }
}

/// (Skin can be brighter than the paper: a light hand on a grey page. Red is its brightest part.)
fn is_skin_on_white(r: f64, g: f64, b: f64) -> bool {
    let k = (255.0 / r.max(1.0)).min(1.0);
    has_skin_colour(k * r, k * g, k * b)
}

/// What every pixel looks like against the paper there.
struct Seen {
    /// 255: as bright as the paper.
    luma: Vec<u16>,
    /// How far it is from the colour of the paper, in percent.
    tint: Vec<u8>,
    warmth: Vec<f32>,
    skin: Vec<u8>,
    /// How much a small thing here stands out from what is around it, in percent.
    detail: Vec<u8>,
    /// Share of the page (less its skin) that solid things cover which are neither paper nor skin. Letters are too thin to count.
    pictures: f64,
}

/// Opening by a square; beyond the border there is nothing, so that strips along it go as well.
pub fn opened(mask: &[u8], w: usize, h: usize, r: usize) -> Vec<u8> {
    let wide = w + 2 * r;
    let mut padded = vec![0u8; wide * (h + 2 * r)];
    for (to, from) in padded.chunks_exact_mut(wide).skip(r).zip(mask.chunks_exact(w)) {
        to[r..r + w].copy_from_slice(from);
    }
    let open = opening(&padded, wide, r);
    open.chunks_exact(wide).skip(r).take(h).flat_map(|row| &row[r..r + w]).copied().collect()
}

/// Regions with the colour of skin that come in from the border of a page and are no larger than a finger can be.
fn skin_at_edge(small: &Image, page: &PaperModel) -> (Seen, Vec<u32>, Vec<Region>) {
    let (w, h) = (small.width, small.height);
    let n = w * h;
    let mut lumas = Vec::with_capacity(n);
    let mut tint = Vec::with_capacity(n);
    let mut warmth = Vec::with_capacity(n);
    let mut skin = Vec::with_capacity(n);
    let paper = PaperAround::new(page, w, h);
    for (i, &p) in small.px.iter().enumerate() {
        let white = paper.at((i % w) as f64, (i / w) as f64);
        let [pr, pg, pb] = [red(p), green(p), blue(p)].map(|v| v as f64);
        let (r, g, b) = ((255.0 * pr) / white[0], (255.0 * pg) / white[1], (255.0 * pb) / white[2]);
        let l = luma(r, g, b);
        let light = l.min(1020.0) as u16;
        let off = ((100.0 * ((r - l).abs() + (b - l).abs())) / l.max(1.0)).min(255.0) as u8;
        lumas.push(light);
        tint.push(off);
        warmth.push(((r - b) / l.max(1.0)) as f32);
        // On a coloured form under white light that is not the colour of skin: there it is the plain colour.
        let plain = || {
            let k = 255.0 / white[0].max(white[1]).max(white[2]);
            is_skin_on_white(k * pr, k * pg, k * pb)
        };
        skin.push(u8::from(is_skin_on_white(r, g, b) || ((light < 128 || off > 12) && plain())));
    }
    let open = opened(&skin, w, h, APART);
    let pictures = pictures_on(&lumas, &tint, &open, w, h);
    let seen = Seen { detail: detail_of(&lumas, w), luma: lumas, tint, warmth, skin, pictures };
    let parts = label_components(&open, w, h, true);
    let most = 0.42 * w.max(h) as f64;
    let mut regions = Vec::new();
    for label in 1..=parts.count {
        let area = parts.area[label] as f64 / n as f64;
        let b = &parts.boxes[label];
        let place = Place { x0: b.x0, y0: b.y0, x1: b.x1 - 1, y1: b.y1 - 1 };
        let touches = place.x0 == 0 || place.y0 == 0 || b.x1 == w || b.y1 == h;
        let small = ((place.x1 - place.x0) as f64) < most && ((place.y1 - place.y0) as f64) < most;
        if (0.001..=0.2).contains(&area) && touches && small {
            regions.push(measure(&parts.labels, label as u32, place, area, &seen, w, h));
        }
    }
    (seen, parts.labels, regions)
}

fn has_paper_colour(luma: u16, tint: u8) -> bool {
    luma > 90 && tint < 12
}

fn pictures_on(luma: &[u16], tint: &[u8], skin: &[u8], w: usize, h: usize) -> f64 {
    let other: Vec<u8> = luma.iter().zip(tint).zip(skin).map(|((&l, &t), &s)| u8::from(s == 0 && !has_paper_colour(l, t))).collect();
    let rest = skin.iter().filter(|s| **s == 0).count();
    let solid: usize = opened(&other, w, h, 2).iter().map(|&v| v as usize).sum();
    solid as f64 / rest.max(1) as f64
}

/// Against the closing (dark things on light) and the opening (light things on dark), whichever is more.
fn detail_of(luma: &[u16], w: usize) -> Vec<u8> {
    let l: Vec<u8> = luma.iter().map(|&v| v.min(255) as u8).collect();
    let (closed, open) = (closing(&l, w, 4), opening(&l, w, 4));
    l.iter()
        .zip(closed.iter().zip(&open))
        .map(|(&v, (&c, &o))| {
            let (v, c, o) = (v as f64, c as f64, o as f64);
            ((100.0 * (c - v)) / c.max(1.0)).max((100.0 * (v - o)) / v.max(1.0)) as u8
        })
        .collect()
}

/// Takes the skin right beside a region into it, a few pixels on all sides.
fn grown(labels: &mut [u32], label: u32, mut at: Place, skin: &[u8], w: usize, h: usize) -> Place {
    let mut more = Vec::new();
    for _ in 0..2 * APART {
        at = Place { x0: at.x0.saturating_sub(1), y0: at.y0.saturating_sub(1), x1: (at.x1 + 1).min(w - 1), y1: (at.y1 + 1).min(h - 1) };
        more.clear();
        for y in at.y0..=at.y1 {
            for x in at.x0..=at.x1 {
                let i = y * w + x;
                if labels[i] == label || skin[i] == 0 {
                    continue;
                }
                let columns = x.saturating_sub(1)..(x + 2).min(w);
                if (y.saturating_sub(1)..(y + 2).min(h)).any(|v| labels[v * w..][columns.clone()].contains(&label)) {
                    more.push(i);
                }
            }
        }
        more.iter().for_each(|&i| labels[i] = label);
    }
    at
}

/// Takes what lies on a finger into its region: light on a nail (skin all around it), and painted nails, which can have any colour: a solid
/// patch at the finger, hardly longer than the finger is thick. (Letters are too thin to count, a coloured field of the page is too large.)
/// Where they are, or None when there are none.
fn with_nails(labels: &mut [u32], label: u32, at: Place, half: f64, seen: &Seen, w: usize, h: usize) -> Option<Place> {
    // (beside a wide nail there is so little skin that the region ends where the nail begins)
    let near = (3.0 * half).ceil() as usize;
    let (x0, y0) = (at.x0.saturating_sub(near), at.y0.saturating_sub(near));
    let (x1, y1) = ((at.x1 + near).min(w - 1), (at.y1 + near).min(h - 1));
    let (pw, ph) = (x1 - x0 + 1, y1 - y0 + 1);
    let mut beside = vec![0u8; pw * ph];
    let mut solid = vec![0u8; pw * ph];
    for y in 0..ph {
        for x in 0..pw {
            let i = (y + y0) * w + x + x0;
            if labels[i] != label {
                beside[y * pw + x] = 1;
                solid[y * pw + x] = u8::from(seen.tint[i] > 25 || seen.luma[i] < 130);
            }
        }
    }
    let around = label_components(&beside, pw, ph, false);
    let mut patches = opening(&solid, pw, round(0.25 * half).max(1.0) as usize);
    for (p, &l) in patches.iter_mut().zip(&around.labels) {
        let b = &around.boxes[l as usize];
        if l > 0 && b.x0 > 0 && b.y0 > 0 && b.x1 < pw && b.y1 < ph {
            *p = 1;
        }
    }
    let parts = label_components(&patches, pw, ph, true);
    let mut on = vec![false; parts.count + 1];
    for y in 0..ph {
        for x in 0..pw {
            let l = parts.labels[y * pw + x] as usize;
            if l == 0 || on[l] {
                continue;
            }
            let (px, py) = (x + x0, y + y0);
            on[l] = (px + 2 < w && labels[py * w + px + 2] == label)
                || (px >= 2 && labels[py * w + px - 2] == label)
                || (py + 2 < h && labels[(py + 2) * w + px] == label)
                || (py >= 2 && labels[(py - 2) * w + px] == label);
        }
    }
    for l in 1..=parts.count {
        let b = &parts.boxes[l];
        let goes_on = b.x0 == 0 || b.y0 == 0 || b.x1 == pw || b.y1 == ph; // beyond where a nail can be
        let long = (b.width() - 1).max(b.height() - 1) as f64;
        if goes_on || long >= 4.0 * half || parts.area[l] as f64 > 6.0 * half * half {
            on[l] = false;
        }
    }
    if !on.contains(&true) {
        return None;
    }
    for y in 0..ph {
        for x in 0..pw {
            if on[parts.labels[y * pw + x] as usize] {
                labels[(y + y0) * w + x + x0] = label;
            }
        }
    }
    Some(Place { x0, y0, x1, y1 })
}

/// The value below which a share `q` of the values lies.
fn quantile(sorted: &[f64], q: f64) -> f64 {
    sorted[((q * sorted.len() as f64) as usize).min(sorted.len() - 1)]
}

/// How far values spread from a plane through them: 0 when they are even or rise steadily in some direction.
fn off_plane(points: &[[f64; 3]]) -> f64 {
    let n = points.len();
    if n < 12 {
        return 0.0;
    }
    let mean = |k: usize| points.iter().fold(0.0, |s, p| s + p[k]) / n as f64;
    let [mx, my, mv] = [mean(0), mean(1), mean(2)];
    let (mut xx, mut yy, mut xy, mut xv, mut yv) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for p in points {
        let (x, y) = (p[0] - mx, p[1] - my);
        xx += x * x;
        yy += y * y;
        xy += x * y;
        xv += x * (p[2] - mv);
        yv += y * (p[2] - mv);
    }
    let det = xx * yy - xy * xy;
    let (a, b) = if det > 1e-6 { ((xv * yy - yv * xy) / det, (yv * xx - xv * xy) / det) } else { (0.0, 0.0) };
    let mut rest: Vec<f64> = points.iter().map(|p| p[2] - mv - a * (p[0] - mx) - b * (p[1] - my)).collect();
    sort::numbers(&mut rest);
    quantile(&rest, 0.9) - quantile(&rest, 0.1)
}

fn measure(labels: &[u32], label: u32, place: Place, area: f64, seen: &Seen, w: usize, h: usize) -> Region {
    const FAR: f64 = 1e6;
    let Place { x0, y0, x1, y1 } = place;
    // distance to the outline; the border of the page is none
    let (pw, ph) = (x1 - x0 + 3, y1 - y0 + 3);
    let mut dist = vec![FAR as f32; pw * ph];
    let cell = |x: usize, y: usize| (y - y0 + 1) * pw + x - x0 + 1;
    let inside = |x: isize, y: isize| x < 0 || y < 0 || x >= w as isize || y >= h as isize || labels[y as usize * w + x as usize] == label;
    // how far in from the sides it touches
    let depth = |x: usize, y: usize| {
        let far = usize::MAX;
        (if x0 == 0 { x } else { far })
            .min(if x1 == w - 1 { w - 1 - x } else { far })
            .min(if y0 == 0 { y } else { far })
            .min(if y1 == h - 1 { h - 1 - y } else { far })
    };
    // the sides of the box around it that are not the border of the page
    let to_side = |x: usize, y: usize| {
        let far = usize::MAX;
        (if x0 == 0 { far } else { x - x0 })
            .min(if x1 == w - 1 { far } else { x1 - x })
            .min(if y0 == 0 { far } else { y - y0 })
            .min(if y1 == h - 1 { far } else { y1 - y })
    };
    let own: Vec<(usize, usize)> =
        (y0..=y1).flat_map(|y| (x0..=x1).map(move |x| (x, y))).filter(|&(x, y)| labels[y * w + x] == label).collect();
    let (mut outline, mut straight, mut deepest) = (0usize, 0usize, 0usize);
    for &(x, y) in &own {
        deepest = deepest.max(depth(x, y));
        let (px, py) = (x as isize, y as isize);
        if inside(px - 1, py) && inside(px + 1, py) && inside(px, py - 1) && inside(px, py + 1) {
            continue;
        }
        dist[cell(x, y)] = 1.0;
        outline += 1;
        straight += usize::from(to_side(x, y) <= 1);
    }
    let mut half = 0.0f64;
    let mut pass = |x: usize, y: usize, way: isize| {
        let i = cell(x, y);
        let by = |step: usize, more: f64| dist[(i as isize - way * step as isize) as usize] as f64 + more;
        let v = (dist[i] as f64).min(by(1, 1.0)).min(by(pw, 1.0)).min(by(pw + 1, 1.414)).min(by(pw - 1, 1.414));
        dist[i] = v as f32;
        if way < 0 && v < FAR {
            half = half.max(v);
        }
    };
    own.iter().for_each(|&(x, y)| pass(x, y, 1));
    own.iter().rev().for_each(|&(x, y)| pass(x, y, -1));

    // Three bands from the outline inwards. (Two fingers side by side are darkest where they meet, in the middle.) They are compared at the
    // same depth: light that fades from the tip to the edge of the page is no roundness.
    let mut bands: [Vec<Vec<f64>>; 3] = std::array::from_fn(|_| vec![Vec::new(); deepest + 1]);
    let mut points = Vec::new();
    let mut warm = Vec::new();
    let (mut deep, mut small, mut tip, mut paper) = (0usize, 0usize, 0usize, 0usize);
    for &(x, y) in &own {
        let i = y * w + x;
        let v = dist[cell(x, y)] as f64;
        let z = depth(x, y);
        let light = seen.luma[i] as f64;
        if v > OFF_EDGE {
            let band = if v > 0.6 * half { 2 } else { usize::from(v > (OFF_EDGE + 1.5).max(0.35 * half)) };
            bands[band][z].push(light);
            points.push([x as f64, y as f64, light]);
            warm.push(seen.warmth[i] as f64);
        }
        if v > 5.0 {
            deep += 1;
            small += usize::from(seen.detail[i] > 20);
        }
        if (z as f64) < 0.4 * deepest as f64 {
            continue;
        }
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            if inside(x as isize + dx, y as isize + dy) {
                continue;
            }
            let (ox, oy) = (x as isize + BEYOND * dx, y as isize + BEYOND * dy);
            if ox < 0 || oy < 0 || ox >= w as isize || oy >= h as isize {
                continue;
            }
            let o = oy as usize * w + ox as usize;
            if labels[o] != label {
                tip += 1;
                paper += usize::from(has_paper_colour(seen.luma[o], seen.tint[o]));
            }
        }
    }
    let against = |band: usize| {
        let (mut outer, mut inner, mut n) = (0.0, 0.0, 0);
        for (a, b) in bands[0].iter().zip(&bands[band]) {
            let k = a.len().min(b.len());
            if k > 0 {
                outer += k as f64 * median(a);
                inner += k as f64 * median(b);
                n += k;
            }
        }
        if n >= 6 { outer / inner } else { 1.0 }
    };
    let middle = if points.is_empty() { 1.0 } else { median(&points.iter().map(|p| p[2]).collect::<Vec<_>>()).max(1.0) };
    let share = |part: usize, of: usize| if of > 0 { part as f64 / of as f64 } else { 0.0 };
    Region {
        label,
        place,
        area,
        half,
        warmth: if warm.is_empty() { 0.0 } else { median(&warm) },
        relief: off_plane(&points) / middle,
        rim: against(1).min(against(2)),
        detail: share(small, deep),
        straight: share(straight, outline),
        on_paper: share(paper, tip),
    }
}
