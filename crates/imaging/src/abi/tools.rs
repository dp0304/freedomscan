//! What is done by hand: sliders, signatures, cards and passports, photos for identity papers, pages to be printed, long receipts in parts,
//! counting, looking for traces of editing.
use std::ptr::null_mut;
use std::slice::{from_raw_parts, from_raw_parts_mut};

use super::{filled, given, handle, leave, numbers, put, quad};
use crate::adjust::{Sliders, adjust};
use crate::cardcorners::card_corners;
use crate::cards::{card_side, is_id_card};
use crate::count::{Counted, Example, Region, count_objects};
use crate::hash::difference_hash;
use crate::idphoto::{Part, foreground_mask, measure, replace_background};
use crate::image::{Image, Point};
use crate::mrz::find_zone;
use crate::passport::page_sides;
use crate::printing::{self, Frame, Watermark};
use crate::resample::{resample_rect, rotate};
use crate::signature::{self, signature};
use crate::stitch::{self, stitch};
use crate::tamper::{Rect, traces};

/// Red, green and blue in a number: 0xBBGGRR.
fn colour(packed: u32) -> [u8; 3] {
    let [r, g, b, _] = packed.to_le_bytes();
    [r, g, b]
}

/// The rectangle (x, y, width, height: it may be fractional and reach beyond the picture) in another size.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_resize(picture: *mut Image, x: f64, y: f64, w: f64, h: f64, width: usize, height: usize) -> *mut Image {
    handle(resample_rect(unsafe { filled(picture) }, [x, y, w, h], width, height))
}

/// Turned clockwise by so many quarters.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_rotate(picture: *mut Image, turns: usize) -> *mut Image {
    handle(rotate(unsafe { filled(picture) }, turns))
}

/// `adjust::adjust`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_adjust(picture: *mut Image, brightness: f64, contrast: f64, saturation: f64, sharpness: f64) -> *mut Image {
    handle(adjust(unsafe { filled(picture) }, &Sliders { brightness, contrast, saturation, sharpness }))
}

/// Writes the upper and the lower half of `hash::difference_hash`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_hash(picture: *mut Image, out: *mut f64) {
    let hash = difference_hash(unsafe { filled(picture) });
    unsafe { put(out, &[(hash >> 32) as f64, (hash & 0xffff_ffff) as f64]) };
}

/// `signature::signature`; NaN: the threshold is looked for, the ink is the signature's own, it is not cut out.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_signature(picture: *mut Image, threshold: f64, ink: *const f64, padding: f64) -> *mut Image {
    let o = signature::Options {
        threshold: given(threshold).map(|t| t as u8),
        ink: unsafe { numbers(ink) },
        trim: given(padding).map(|p| p as usize),
    };
    handle(signature(unsafe { filled(picture) }, &o))
}

/// A card without the table in its corners (`long`: its longer side, mm); writes how many of them were round. Null for none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_card_corners(picture: *mut Image, long: f64, out: *mut f64) -> *mut Image {
    let Some((img, corners)) = card_corners(unsafe { filled(picture) }, long) else { return null_mut() };
    unsafe { put(out, &[corners as f64]) };
    handle(img)
}

/// Writes which side of a card it is (0: nobody knows, 1: front, 2: back), how sure that is, what speaks for it, and the features it was
/// told by in their order (`cards::Told`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_card_side(picture: *mut Image, face: u32, out: *mut f64) {
    let told = card_side(unsafe { filled(picture) }, face != 0);
    let f = told.features;
    let side = f64::from(told.side as u8);
    unsafe { put(out, &[side, told.sure, told.score, f.photo, f.text, f.blank, f.emblem, f.portrait, f.gap, f.rows as f64]) };
}

/// `cards::is_id_card`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_is_card(picture: *mut Image) -> u32 {
    u32::from(is_id_card(unsafe { filled(picture) }))
}

/// Looks for the lines a machine reads on a passport, an identity card or a visa (`mrz::find_zone`). Writes the number of their format (0: none
/// of those), how many characters there are in a line, their pitch and height, the quarters by which the document has to be turned, its slope
/// after that and how sure it is; then left, top, width and height of the whole with a margin, of its characters, and of each line. Returns how
/// many lines there are (0: there is no such thing).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_zone(picture: *mut Image, out: *mut f64) -> usize {
    let Some(z) = find_zone(unsafe { filled(picture) }) else { return 0 };
    let mut all = vec![z.format.map_or(0.0, |f| f64::from(f as u8)), z.letters, z.pitch, z.height, z.turns as f64, z.slope, z.sure];
    all.extend([z.place, z.chars].iter().chain(&z.lines).flatten());
    unsafe { put(out, &all) };
    z.lines.len()
}

/// Moves the corners of a passport's page to where its sides are (`passport::page_sides`); reads and writes x and y of each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_passport(picture: *mut Image, corners: *mut f64, scale: f64, line: f64) {
    let found = page_sides(unsafe { filled(picture) }, unsafe { quad(corners) }, scale, line);
    unsafe { put(corners, &found.map(|p| [p.x, p.y]).concat()) };
}

/// Writes how much of each pixel is a person before a plain wall, a byte each. `face`: x, y, width and height, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_person(picture: *mut Image, face: *const f64, side: usize, mask: *mut u8) {
    let img = unsafe { filled(picture) };
    let found = foreground_mask(img, unsafe { numbers(face) }, side);
    unsafe { from_raw_parts_mut(mask, img.px.len()) }.copy_from_slice(&found);
}

/// The person of a mask on another colour.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_person_on(picture: *mut Image, mask: *const u8, red: f64, green: f64, blue: f64) -> *mut Image {
    let img = unsafe { filled(picture) };
    let mask = unsafe { from_raw_parts(mask, img.px.len()) };
    handle(replace_background(img, mask, [red, green, blue]))
}

/// Writes `idphoto::Measured`: how many cells were looked at, and seven numbers (cells, brightness, how much that and the colour differ,
/// red, green, blue; no cells: nothing there) for each part: the background, its halves, those of the face, what is beside the person.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_person_measure(picture: *mut Image, mask: *const u8, face: *const f64, out: *mut f64) {
    let img = unsafe { filled(picture) };
    let m = measure(img, unsafe { from_raw_parts(mask, img.px.len()) }, unsafe { numbers(face) });
    let parts = std::iter::once(m.background).chain(m.halves).chain(m.face).chain(m.beside);
    let of = |p: Option<Part>| p.map_or([0.0; 7], |p| [p.cells, p.light, p.uneven, p.coloured, p.rgb[0], p.rgb[1], p.rgb[2]]);
    let all: Vec<f64> = std::iter::once(m.cells).chain(parts.flat_map(of)).collect();
    unsafe { put(out, &all) };
}

/// An empty page to be printed.
#[unsafe(no_mangle)]
pub extern "C" fn scan_print_new(width: usize, height: usize, background: u32) -> *mut Image {
    handle(printing::page(width, height, colour(background)))
}

/// Puts the part (x, y, width, height) of a picture into a frame of the page (x, y, width, height), with corners of this radius.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_print_place(sheet: *mut Image, picture: *mut Image, place: *const f64) {
    let [sx, sy, sw, sh, x, y, w, h, radius] = unsafe { numbers(place) }.unwrap_or_default();
    let at = Frame { x: x as i32, y: y as i32, width: w as usize, height: h as usize };
    printing::place(unsafe { &mut *sheet }, unsafe { filled(picture) }, [sx, sy, sw, sh], &at, radius);
}

/// Black letters (their alpha, or how dark they are) in the middle of a frame.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_print_caption(sheet: *mut Image, text: *mut Image, x: i32, y: i32, width: usize, height: usize) {
    printing::caption(unsafe { &mut *sheet }, unsafe { filled(text) }, &Frame { x, y, width, height });
}

/// A line around a frame.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_print_outline(sheet: *mut Image, x: i32, y: i32, width: usize, height: usize, ink: u32, wide: usize) {
    printing::outline(unsafe { &mut *sheet }, &Frame { x, y, width, height }, colour(ink), wide);
}

/// A text all over a rectangle of a page or of any picture: x, y, width, height, opacity, red, green, blue, cosine and sine of its
/// direction, and the room between two of them in heights of the text.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_print_watermark(sheet: *mut Image, text: *mut Image, how: *const f64) {
    let [x, y, w, h, opacity, r, g, b, cos, sin, spacing] = unsafe { numbers(how) }.unwrap_or_default();
    let o = Watermark { opacity, colour: [r, g, b], along: [cos, sin], spacing };
    printing::watermark(unsafe { filled(sheet) }, [x, y, w, h], unsafe { filled(text) }, &o);
}

/// A sheet full of the same photo, `width` × `height` each before it is turned. `cells`: x, y, width and height of the `count` places;
/// `cut`: with lines to cut along.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_print_photos(
    picture: *mut Image,
    sheet_width: usize,
    sheet_height: usize,
    width: usize,
    height: usize,
    turned: u32,
    cells: *const f64,
    count: usize,
    gap: usize,
    cut: u32,
) -> *mut Image {
    let cells: Vec<Frame> = unsafe { from_raw_parts(cells.cast::<[f64; 4]>(), count) }
        .iter()
        .map(|&[x, y, w, h]| Frame { x: x as i32, y: y as i32, width: w as usize, height: h as usize })
        .collect();
    let photo = unsafe { filled(picture) };
    handle(printing::photo_sheet(photo, (sheet_width, sheet_height), (width, height), turned != 0, &cells, gap, cut != 0))
}

/// `count::count_objects`. `example`: null, or x and y of a point (`boxed`: and the width and height of a box). `region`: null, or the
/// corners of a shape, x and y each; with no corners, x, y, width and height of a box. Leaves how clear it is, x, y and radius of the
/// example, how many are sure, and for each of them and of the others its middle, radius, half length and width, angle and score. Null
/// when there is nothing.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_count(
    picture: *mut Image,
    example: *const f64,
    boxed: u32,
    region: *const f64,
    corners: usize,
    out: *mut f64,
) -> *mut f64 {
    let point = |[x, y]: [f64; 2]| Point { x, y };
    let example = match boxed {
        0 => unsafe { numbers(example) }.map(|p| Example::At(point(p))),
        _ => unsafe { numbers(example) }.map(Example::In),
    };
    let region = match (region.is_null(), corners) {
        (true, _) => Region::Everywhere,
        (_, 0) => Region::Box(unsafe { numbers(region) }.unwrap_or_default()),
        _ => Region::Shape(unsafe { from_raw_parts(region.cast::<[f64; 2]>(), corners) }.iter().copied().map(point).collect()),
    };
    let Some(c) = count_objects(unsafe { filled(picture) }, example, &region) else { return null_mut() };
    let mut all = vec![c.clear, c.example[0], c.example[1], c.example[2], c.objects.len() as f64];
    let each = c.objects.iter().chain(&c.unsure);
    all.extend(each.flat_map(|&Counted { x, y, radius, long, across, angle, score }| [x, y, radius, long, across, angle, score]));
    unsafe { leave(all, out) }
}

/// Puts the parts of a long receipt together (`stitch::stitch`). `how`: the smallest and the largest overlap, the least correlation, the largest
/// difference in scale. Leaves the handle of the picture; for each seam its overlap, score, confidence and scale; for each part its first row,
/// how many it has, its place in the segment, its step down and across, over how many rows it eases, and the nine numbers of its map at the
/// seam (NaN: none).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_stitch(pictures: *const *mut Image, count: usize, how: *const f64, out: *mut f64) -> *mut f64 {
    let images: Vec<&Image> = unsafe { from_raw_parts(pictures, count) }.iter().map(|&p| &*unsafe { filled(p) }).collect();
    let [least, most, correlation, scale] = unsafe { numbers(how) }.unwrap_or_default();
    let s = stitch(&images, &stitch::Options { least, most, correlation, scale });
    let mut all = vec![handle(s.image) as usize as f64];
    all.extend(s.seams.iter().flat_map(|s| [s.overlap, s.score, s.confidence, s.scale]));
    for p in &s.placements {
        all.extend([p.top as f64, p.rows as f64, p.from, p.step, p.step_x, p.blend as f64]);
        all.extend(p.align.unwrap_or([f64::NAN; 9]));
    }
    unsafe { leave(all, out) }
}

/// Signs that a picture was changed after it was taken (`tamper::traces`). `steps`: the first 64 of the table for brightness in its file, or null.
/// `map`: room for a byte per 8×8 pixels. Leaves whether it was saved twice, and the second, ninth and tenth step seen in the pixels (0: too fine
/// to tell, NaN: none are seen); then for each place its x, y, width, height, reasons (from the lowest three bits up, each one more than its
/// number), score, and the x, y, width and height of its twin (NaN: none).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_traces(picture: *mut Image, steps: *const f64, map: *mut u8, out: *mut f64) -> *mut f64 {
    let steps = unsafe { numbers::<64>(steps) };
    let t = traces(unsafe { filled(picture) }, steps.as_ref());
    unsafe { from_raw_parts_mut(map, t.map.len()) }.copy_from_slice(&t.map);
    let mut all = vec![f64::from(u8::from(t.twice))];
    all.extend([1, 8, 9].map(|k| t.steps.map_or(f64::NAN, |steps| steps[k])));
    let four = |r: Rect| [r.x, r.y, r.w, r.h].map(f64::from);
    for r in &t.regions {
        let reasons = r.reasons.iter().rev().fold(0, |all, &reason| all << 3 | (reason as u32 + 1));
        all.extend(four(r.at));
        all.extend([f64::from(reasons), r.score]);
        all.extend(r.twin.map_or([f64::NAN; 4], four));
    }
    unsafe { leave(all, out) }
}
