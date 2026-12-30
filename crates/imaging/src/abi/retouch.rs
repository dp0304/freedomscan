//! What is taken away from a page or changed on it by hand: the eraser, holes to fill, words, watermarks.
use std::ptr::null_mut;
use std::slice::{from_raw_parts, from_raw_parts_mut};

use super::{filled, handle, numbers, put, slice};
use crate::brush::{Touch, touch_up};
use crate::erase::{self, Stroke, Target, select};
use crate::image::{Image, Point};
use crate::inpaint::{Ground, inpaint};
use crate::page::Page;
use crate::textstyle::{Blend, Frame, Words, blend_text, text_style};
use crate::watermark::Mark;

/// A stroke: its radius, how many points it has, and their x and y. `at` moves on behind it.
unsafe fn stroke(at: &mut *const f64) -> Stroke {
    let (radius, count) = unsafe { (**at, *at.add(1) as usize) };
    let points = unsafe { from_raw_parts(at.add(2).cast::<[f64; 2]>(), count) };
    *at = unsafe { at.add(2 + 2 * count) };
    Stroke { radius, points: points.iter().map(|&[x, y]| Point { x, y }).collect() }
}

/// What to erase (`erase::Target`). `strokes`: see `stroke`; `boxes`: x, y, width and height
/// each; `brushed`: null, or a byte per pixel (≥ 128 = brushed); a tap at NaN is none. `fill`: whether to do it, or only to tell. Writes what
/// goes into `mask` (a byte per pixel, 255 = goes), and whether that is anything, with its x, y, width and height, to `out`. Returns the
/// page without it, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_erase(
    page: *const Page,
    strokes: *const f64,
    stroke_count: usize,
    boxes: *const f64,
    box_count: usize,
    brushed: *const u8,
    tap_x: f64,
    tap_y: f64,
    snap: u32,
    text: u32,
    fill: u32,
    mask: *mut u8,
    out: *mut f64,
) -> *mut Image {
    let page = unsafe { &*page };
    let img = &*page.of.img;
    let n = img.px.len();
    let mut at = strokes;
    let target = Target {
        strokes: (0..stroke_count).map(|_| unsafe { stroke(&mut at) }).collect(),
        boxes: if box_count > 0 { unsafe { from_raw_parts(boxes.cast::<[f64; 4]>(), box_count) }.to_vec() } else { Vec::new() },
        mask: unsafe { slice(brushed, n) },
        tap: (!tap_x.is_nan()).then_some(Point { x: tap_x, y: tap_y }),
    };
    let mask = unsafe { from_raw_parts_mut(mask, n) };
    mask.fill(0);
    let plan = select(page.whole(), &target, erase::Options { snap: snap != 0, text: text != 0 });
    let bounds = plan.as_ref().and_then(|plan| plan.bounds());
    let numbers = bounds.map_or([0.0; 5], |b| [1.0, b.x0 as f64, b.y0 as f64, b.width() as f64, b.height() as f64]);
    unsafe { put(out, &numbers) };
    let Some(plan) = plan else { return null_mut() };
    plan.mark(mask);
    if fill == 0 {
        return null_mut();
    }
    let mut done = img.clone();
    plan.fill(&mut done.px);
    handle(done)
}

/// `brush::touch_up` on `cleaned`, which was made of this page. `strokes`: each begins with 1 if it brings the page back, or 0 if it paints
/// paper; `paper`: null, or the red, green and blue to paint with; `mask`: null, or a byte per pixel.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_brush(
    page: *const Page,
    cleaned: *mut Image,
    strokes: *const f64,
    count: usize,
    paper: *const f64,
    mask: *mut u8,
) -> *mut Image {
    let page = unsafe { &*page };
    let img = &*page.of.img;
    let mut at = strokes;
    let touches: Vec<Touch> = (0..count)
        .map(|_| unsafe {
            let restore = *at != 0.0;
            at = at.add(1);
            Touch { restore, stroke: stroke(&mut at) }
        })
        .collect();
    let mask = (!mask.is_null()).then(|| unsafe { from_raw_parts_mut(mask, img.px.len()) });
    let cleaned = unsafe { filled(cleaned) };
    handle(match unsafe { numbers::<3>(paper) } {
        Some(paper) => touch_up(img, cleaned, &touches, |_, _| paper.map(|v| v as f32), mask),
        None => touch_up(img, cleaned, &touches, |x, y| page.of.paper().at(x as f64, y as f64, img.width, img.height), mask),
    })
}

/// `inpaint::inpaint` of the pixels where `mask` is at least 128. `ground`: what they lie in (`Ground`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_inpaint(page: *const Page, mask: *const u8, ground: usize) -> *mut Image {
    let page = unsafe { &*page };
    let mask = unsafe { from_raw_parts(mask, page.of.img.px.len()) };
    handle(inpaint(page.whole(), mask, [Ground::Unknown, Ground::Document, Ground::Photo][ground]))
}

/// What the text in a frame looks like (`textstyle::TextStyle`). `frame`: the middle, width, height, direction in radians, its cosine and sine;
/// `level_box`: it is an upright box around the line. `words`: 1 when somebody has read them, and then 2 there are letters, 4 with
/// ideographs, 8 more than one capital or digit, 16 only low ones, 32 a t. Writes 21 numbers; returns 0 when there is no text.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_text(page: *const Page, frame: *const f64, level_box: u32, words: u32, out: *mut f64) -> u32 {
    let [cx, cy, w, h, angle, cos, sin] = unsafe { numbers(frame) }.unwrap_or_default();
    let has = |bit: u32| words & bit != 0;
    let words = has(1).then(|| Words { cjk: has(2).then(|| has(4)), digits: has(8), low: has(16), with_t: has(32) });
    let frame = Frame { cx, cy, w, h, angle, along: [cos, sin] };
    let Some(s) = text_style(unsafe { &*page }.whole(), &frame, level_box != 0, words) else { return 0 };
    let yes = |v: bool| f64::from(u8::from(v));
    let mut all = vec![f64::from(s.family as u32), yes(s.cjk), s.size, s.cap_height, s.weight, s.stroke, s.slant, yes(s.italic)];
    all.extend([s.baseline.x, s.baseline.y, s.angle, s.width]);
    all.extend(s.tones.colour.into_iter().chain(s.tones.paper));
    all.extend([s.blur, s.tones.noise, yes(s.tones.bilevel)]);
    unsafe { put(out, &all) };
    1
}

/// `textstyle::blend_text`; `how`: softness, and red, green and blue of the paper.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_blend(
    picture: *mut Image,
    layer: *mut Image,
    left: i32,
    top: i32,
    how: *const f64,
    bilevel: u32,
) -> *mut Image {
    let [blur, r, g, b] = unsafe { numbers(how) }.unwrap_or_default();
    let o = Blend { blur, paper: [r, g, b], bilevel: bilevel != 0 };
    handle(blend_text(unsafe { filled(picture) }, unsafe { filled(layer) }, left, top, &o))
}

/// Looks for a watermark: writes whether there is one (sure enough: `least`), and how sure it is. Returns the page without it if `lift` is set
/// and there is one, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_watermark(page: *const Page, least: f64, lift: u32, out: *mut f64) -> *mut Image {
    let page = unsafe { &*page };
    let img = &*page.of.img;
    let mark = Mark::find(img, page.of.paper(), least);
    let (found, confidence) = mark.as_ref().map_or((false, 0.0), |m| (m.found, m.confidence));
    unsafe { put(out, &[f64::from(u8::from(found)), confidence]) };
    mark.filter(|m| m.found && lift != 0).map_or(null_mut(), |m| handle(m.lift(img)))
}
