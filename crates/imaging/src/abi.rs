//! The way in from outside: C functions. Pictures and pages are handles that the caller drops; whatever else goes in or comes out
//! lies in memory the caller asks for (`scan_memory_new`), numbers as doubles. `packages/imaging/src/native` is the other side.
//!
//! What cannot be done traps and never returns an error: whoever calls starts over with a fresh instance.
//!
//! # Safety
//! Handles and memory come from here, are used by one thread at a time and not after they were dropped, and are as long as each
//! function says. A new picture is filled in completely before anything else is done with it.
#![allow(clippy::missing_safety_doc, reason = "it is the same for all of them, see above")]
use std::ptr::null_mut;
use std::slice::{from_raw_parts, from_raw_parts_mut};

use crate::detect::{self, Kind, detect};
use crate::divide::{Divider, Gain};
use crate::image::{Image, Point, Quad};
use crate::photohd::{self, photo_hd};
use crate::quality::{Page, Sides, assess};
use crate::sharpen::{Unsharp, sharpen};
use crate::warp::warp_perspective;

mod page;
mod retouch;
mod sheet;
mod tools;

/// Memory for `bytes` bytes, at a multiple of 8. Its contents are arbitrary.
#[unsafe(no_mangle)]
pub extern "C" fn scan_memory_new(bytes: usize) -> *mut u64 {
    let mut words = std::mem::ManuallyDrop::new(Vec::<u64>::with_capacity(bytes.div_ceil(8)));
    words.as_mut_ptr()
}

/// Gives back what `scan_memory_new` gave for as many bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_memory_drop(memory: *mut u64, bytes: usize) {
    drop(unsafe { Vec::from_raw_parts(memory, 0, bytes.div_ceil(8)) });
}

/// A picture whose pixels (`scan_picture_pixels`) the caller fills in.
#[unsafe(no_mangle)]
pub extern "C" fn scan_picture_new(width: usize, height: usize) -> *mut Image {
    Box::into_raw(Box::new(Image { width, height, px: Vec::with_capacity(width * height) }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_picture_drop(picture: *mut Image) {
    drop(unsafe { Box::from_raw(picture) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_picture_width(picture: *const Image) -> usize {
    unsafe { &*picture }.width
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_picture_height(picture: *const Image) -> usize {
    unsafe { &*picture }.height
}

/// Four bytes per pixel, row by row: red, green, blue, alpha.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_picture_pixels(picture: *mut Image) -> *mut u32 {
    unsafe { &mut *picture }.px.as_mut_ptr()
}

/// A picture the caller has filled in by now.
unsafe fn filled<'a>(picture: *mut Image) -> &'a mut Image {
    let img = unsafe { &mut *picture };
    let n = img.width * img.height;
    debug_assert!(n <= img.px.capacity());
    unsafe { img.px.set_len(n) };
    img
}

fn handle(img: Image) -> *mut Image {
    Box::into_raw(Box::new(img))
}

/// Numbers for the caller, who has room for as many.
unsafe fn put(out: *mut f64, numbers: &[f64]) {
    unsafe { from_raw_parts_mut(out, numbers.len()) }.copy_from_slice(numbers);
}

/// A list of numbers for the caller, who drops it like other memory (`scan_memory_drop`); how many they are goes to `out`.
unsafe fn leave(numbers: Vec<f64>, out: *mut f64) -> *mut f64 {
    unsafe { put(out, &[numbers.len() as f64]) };
    Box::into_raw(numbers.into_boxed_slice()).cast()
}

/// N numbers from the caller; None for null.
unsafe fn numbers<const N: usize>(at: *const f64) -> Option<[f64; N]> {
    (!at.is_null()).then(|| std::array::from_fn(|i| unsafe { *at.add(i) }))
}

/// Where something lies, as a number.
fn address<T>(v: &[T]) -> f64 {
    v.as_ptr() as usize as f64
}

/// A number from the caller; None for NaN.
fn given(v: f64) -> Option<f64> {
    (!v.is_nan()).then_some(v)
}

/// Bytes from the caller; None for null.
unsafe fn slice<'a>(at: *const u8, n: usize) -> Option<&'a [u8]> {
    (!at.is_null()).then(|| unsafe { from_raw_parts(at, n) })
}

/// Yes (1), no (0), or nobody knows (anything else).
fn known(answer: i32) -> Option<bool> {
    match answer {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    }
}

/// Corners as x and y each: top left, top right, bottom right, bottom left.
unsafe fn quad(corners: *const f64) -> Quad {
    let c = unsafe { from_raw_parts(corners, 8) };
    std::array::from_fn(|i| Point { x: c[2 * i], y: c[2 * i + 1] })
}

/// The page with these corners (x and y each: top left, top right, bottom right, bottom left), straight and `width` × `height`; `trim`:
/// without its outermost 0.15 %. Null when the corners lie on a line.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_warp(picture: *mut Image, corners: *const f64, width: usize, height: usize, trim: u32) -> *mut Image {
    let quad = unsafe { quad(corners) };
    warp_perspective(unsafe { filled(picture) }, quad, width, height, trim != 0).map_or(null_mut(), handle)
}

/// The picture divided by the colours of a paper: `gw` × `gh` floats for red, as many for green, then blue. `luma`: null, or room for a
/// byte per pixel.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_divide(
    picture: *mut Image,
    gw: usize,
    gh: usize,
    paper: *const f32,
    white: f64,
    luma: *mut u8,
) -> *mut Image {
    let img = unsafe { filled(picture) };
    let n = gw * gh;
    let planes = unsafe { from_raw_parts(paper, 3 * n) };
    let gain = Gain::of(gw, gh, [&planes[..n], &planes[n..2 * n], &planes[2 * n..]], white);
    let luma = (!luma.is_null()).then(|| unsafe { from_raw_parts_mut(luma, img.px.len()) });
    handle(Divider::new(img, &gain).page(luma))
}

/// The corners of the page in a photo (`detect::Options`; `expect`: page, card, passport or open book). Writes them, how sure that is, the
/// share of each side with an edge under it, whether it needs no second look, and whether the picture is the page already; returns 0
/// when there is none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_detect(
    picture: *mut Image,
    side: usize,
    least: f64,
    area: f64,
    expect: usize,
    whole: u32,
    out: *mut f64,
) -> u32 {
    let expect = [Kind::Page, Kind::Card, Kind::Passport, Kind::Spread][expect];
    let o = detect::Options { side, least, area, expect, whole: whole != 0 };
    let Some(f) = detect(unsafe { filled(picture) }, &o) else { return 0 };
    let mut numbers = [0.0; 15];
    for (i, p) in f.quad.iter().enumerate() {
        (numbers[2 * i], numbers[2 * i + 1]) = (p.x, p.y);
    }
    numbers[8] = f.confidence;
    numbers[9..13].copy_from_slice(&f.support);
    (numbers[13], numbers[14]) = (f64::from(u8::from(f.reliable)), f64::from(u8::from(f.whole)));
    unsafe { put(out, &numbers) };
    1
}

/// What a photo should be taken again for (`quality::Quality`: its six measures, NaN for what cannot be told, and nine hints). `corners`:
/// of the page, or null, and then `missing` says that somebody has looked for it. `light`, `blur`, `edges`: sizes to look at (`Sides`).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_quality(
    picture: *mut Image,
    corners: *const f64,
    missing: u32,
    light: usize,
    blur: usize,
    edges: usize,
    out: *mut f64,
) {
    let page = match (corners.is_null(), missing) {
        (false, _) => Page::At(unsafe { quad(corners) }),
        (true, 0) => Page::Unknown,
        _ => Page::Missing,
    };
    let q = assess(unsafe { filled(picture) }, page, Sides { light, blur, edges });
    let or_none = |v: Option<f64>| v.unwrap_or(f64::NAN);
    let mut numbers = vec![q.brightness, q.sharpness, q.glare, or_none(q.blur_ratio), or_none(q.blur_sigma), or_none(q.outline_sigma)];
    numbers.extend(q.hints.map(|h| f64::from(u8::from(h))));
    unsafe { put(out, &numbers) };
}

/// `sharpen::sharpen`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_sharpen(picture: *mut Image, amount: f64, radius: f64, threshold: f64, overshoot: f64) -> *mut Image {
    handle(sharpen(unsafe { filled(picture) }, &Unsharp { amount, radius, threshold, overshoot, window: None }))
}

/// `photohd::photo_hd`; `double`: whether to double its size, or as it needs. Writes what was done (cleaned of blocks, cleaned of grain,
/// doubled, sharpened), the grain, the quality it was once saved with (NaN: no trace of it) and the blur of its edges.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_photo_hd(picture: *mut Image, double: i32, denoise: f64, sharpen: f64, out: *mut f64) -> *mut Image {
    let r = photo_hd(unsafe { filled(picture) }, &photohd::Options { double: known(double), denoise, sharpen });
    let done = [r.deblocked, r.denoised, r.doubled, r.sharpened].map(|d| f64::from(u8::from(d)));
    let mut numbers = done.to_vec();
    numbers.extend([r.noise, r.quality.map_or(f64::NAN, f64::from), r.blur]);
    unsafe { put(out, &numbers) };
    handle(r.image)
}
