//! A page that is asked several things: which picture it is and what was found out about it stay in here.
use std::cell::{OnceCell, RefCell};
use std::ptr::null_mut;
use std::slice::{from_raw_parts, from_raw_parts_mut};

use super::{address, filled, given, handle, known, put, slice};
use crate::demoire;
use crate::filters::{self, Filter, Screen};
use crate::fingers::{Fingers, detect_fingers};
use crate::grain::Grain;
use crate::handwriting::{self, Plan, Segmentation, classify, ink_plane};
use crate::image::Image;
use crate::moire::{self, Peak, measuring_copy};
use crate::photograph::Light;
use crate::showthrough::{Cells, GhostMap, ghost_map};

pub struct Page {
    pub(super) of: filters::Page,
    /// The page at the size at which patterns are looked for; None: it has that size.
    copy: OnceCell<Option<Image>>,
    grain: OnceCell<Option<Grain>>,
    /// Print from the back, and what it was told from.
    ghosts: RefCell<Option<(f64, Vec<u8>, GhostMap)>>,
    /// Fingers that hold it.
    fingers: OnceCell<Option<Fingers>>,
}

impl Page {
    fn copy(&self) -> &Image {
        let img = &*self.of.img;
        self.copy.get_or_init(|| match measuring_copy(img) {
            std::borrow::Cow::Owned(copy) => Some(copy),
            std::borrow::Cow::Borrowed(_) => None,
        });
        self.copy.get().and_then(Option::as_ref).unwrap_or(img)
    }

    fn grain(&self) -> Option<&Grain> {
        self.grain.get_or_init(|| Grain::of(&self.of.img, self.of.paper())).as_ref()
    }

    pub(super) fn fingers(&self) -> Option<&Fingers> {
        self.fingers.get_or_init(|| detect_fingers(&self.of.img, self.of.paper())).as_ref()
    }

    /// Looks for print from the back, unless that was done already.
    fn ghosts<T>(&self, cut: f64, cells: Option<Cells>, then: impl FnOnce(&GhostMap) -> T) -> T {
        let paper = cells.map_or(&[][..], |c| c.paper);
        let mut had = self.ghosts.borrow_mut();
        if had.as_ref().is_some_and(|(c, p, _)| *c != cut || p != paper) {
            *had = None;
        }
        then(&had.get_or_insert_with(|| (cut, paper.to_vec(), ghost_map(&self.of.img, cut, cells))).2)
    }
}

/// The picture belongs to the page from now on.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_new(picture: *mut Image) -> *mut Page {
    unsafe { filled(picture) };
    let of = filters::Page::new(*unsafe { Box::from_raw(picture) });
    let page = Page { of, copy: OnceCell::new(), grain: OnceCell::new(), ghosts: RefCell::new(None), fingers: OnceCell::new() };
    Box::into_raw(Box::new(page))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_drop(page: *mut Page) {
    drop(unsafe { Box::from_raw(page) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_width(page: *const Page) -> usize {
    unsafe { &*page }.of.img.width
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_height(page: *const Page) -> usize {
    unsafe { &*page }.of.img.height
}

/// Its pixels, as they were given.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_pixels(page: *const Page) -> *const u32 {
    unsafe { &*page }.of.img.px.as_ptr()
}

/// The model of its paper (`paper::PaperModel`), as 18 numbers. Planes and lists are addresses, good for as long as the page.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_paper(page: *const Page, out: *mut f64) {
    let m = unsafe { &*page }.of.paper();
    let light = m.photo.as_ref().and_then(|p| p.light.as_ref()).map_or(0.0, |Light(l)| address(l));
    let numbers = [
        m.gw as f64,
        m.gh as f64,
        address(&m.rgb[0]),
        address(&m.rgb[1]),
        address(&m.rgb[2]),
        m.level[0],
        m.level[1],
        m.level[2],
        address(&m.paper),
        m.tints.as_deref().map_or(0.0, address),
        m.paper_fraction,
        address(&m.small.px),
        address(&m.cells.col_end),
        address(&m.cells.row_end),
        address(&m.cells.darkest),
        f64::from(u8::from(m.photo.is_some())),
        light,
        m.pattern,
    ];
    unsafe { put(out, &numbers) };
}

/// The page in the look of that number (`Filter::ALL`). `window` and `k` of the threshold in black and white: NaN for the usual ones.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_look(page: *const Page, filter: usize, photo: i32, window: f64, k: f64) -> *mut Image {
    let o = filters::Options { photo: known(photo), window: given(window), k: given(k) };
    handle(unsafe { &*page }.of.apply(Filter::ALL[filter], &o))
}

/// Which look suits it: writes the numbers of the look and of the rule that picked it (`Reason`), then the five shares of `Analysis`.
/// Returns 0 when it depends on whether the page shows a screen's pattern and `pattern` does not say.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_analyze(page: *const Page, photo: i32, repaired: u32, pattern: i32, out: *mut f64) -> u32 {
    let screen = Screen { repaired: repaired != 0, pattern: known(pattern) };
    let Some(a) = unsafe { &*page }.of.analyze(known(photo), screen) else { return 0 };
    let numbers = [a.filter as u32 as f64, a.reason as u32 as f64, a.colour, a.midtone, a.colour_ink, a.ink, a.texture];
    unsafe { put(out, &numbers) };
    1
}

/// Shadows and the colour of the light gone, nothing else; `white`: from this share of the paper on everything is white.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_even(page: *const Page, white: f64) -> *mut Image {
    handle(unsafe { &*page }.of.without_shadows(white))
}

/// Grain that would show on white paper: writes how strong it is and on how much of the paper; returns 0 when there is none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_grain(page: *const Page, out: *mut f64) -> u32 {
    let Some(grain) = unsafe { &*page }.grain() else { return 0 };
    unsafe { put(out, &[grain.level, grain.share]) };
    1
}

/// The page without its grain; null when there is none.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_calm(page: *const Page) -> *mut Image {
    let page = unsafe { &*page };
    page.grain().map_or(null_mut(), |grain| handle(grain.off(&page.of.img, page.of.paper())))
}

/// Numbers of `moire::Analysis` before its peaks, and of a peak.
const MOIRE: usize = 11;
const PEAK: usize = 5;

/// The pattern of a photographed screen or of a halftone print, looked for in up to `grid` × `grid` places: writes `moire::Analysis`, then
/// its peaks (at most ten), and returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_moire(page: *const Page, grid: usize, photo: i32, out: *mut f64) -> usize {
    let page = unsafe { &*page };
    let is_photo = || known(photo).unwrap_or_else(|| page.of.paper().photo.is_some());
    let a = moire::analyze(&page.of.img, page.copy(), grid, is_photo);
    let mut numbers = vec![
        a.score,
        a.luma_prominence,
        a.chroma_prominence,
        a.coverage,
        a.luma_amplitude,
        a.chroma_amplitude,
        a.texture,
        a.texture_period,
        a.waves,
        a.concentration,
        a.peaks.len() as f64,
    ];
    numbers.extend(a.peaks.iter().flat_map(|p| [p.fx, p.fy, p.period, p.prominence, f64::from(u8::from(p.chroma))]));
    unsafe { put(out, &numbers) };
    a.peaks.len()
}

/// The page without that pattern (`demoire::Options`). `analysis`: what `scan_page_moire` wrote, or null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_demoire(
    page: *const Page,
    strength: f64,
    least: f64,
    was_known: u32,
    analysis: *const f64,
) -> *mut Image {
    let page = unsafe { &*page };
    let analysis = (!analysis.is_null()).then(|| {
        let v = unsafe { from_raw_parts(analysis, MOIRE) };
        let peaks = unsafe { from_raw_parts(analysis.add(MOIRE), PEAK * v[10] as usize) };
        moire::Analysis {
            score: v[0],
            luma_prominence: v[1],
            chroma_prominence: v[2],
            coverage: v[3],
            luma_amplitude: v[4],
            chroma_amplitude: v[5],
            texture: v[6],
            texture_period: v[7],
            waves: v[8],
            concentration: v[9],
            peaks: peaks
                .as_chunks::<PEAK>()
                .0
                .iter()
                .map(|&[fx, fy, period, prominence, chroma]| Peak { fx, fy, period, prominence, chroma: chroma != 0.0 })
                .collect(),
        }
    });
    let o = demoire::Options { strength, least, known: was_known != 0 };
    handle(demoire::without_moire(&page.of.img, &o, analysis, Some(page.copy())))
}

/// `gw` × `gh` bytes, one per cell of the page: whether it is paper; null: nobody knows.
unsafe fn cells<'a>(gw: usize, gh: usize, paper: *const u8) -> Option<Cells<'a>> {
    unsafe { slice(paper, gw * gh) }.map(|paper| Cells { gw, gh, paper })
}

/// Print from the back that shows through: writes `showthrough::Analysis`. `cut`: see `ghost_map`; `paper`: which of `gw` × `gh` cells are.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_ghosts(page: *const Page, cut: f64, gw: usize, gh: usize, paper: *const u8, out: *mut f64) {
    let a = unsafe { &*page }.ghosts(cut, unsafe { cells(gw, gh, paper) }, |ghosts| ghosts.analysis);
    unsafe { put(out, &[a.score, a.ghosts, a.sharpness, a.marks]) };
}

/// The page without it, `strength` 0 … 1.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_lift(page: *const Page, cut: f64, gw: usize, gh: usize, paper: *const u8, strength: f64) -> *mut Image {
    let page = unsafe { &*page };
    handle(page.ghosts(cut, unsafe { cells(gw, gh, paper) }, |ghosts| ghosts.lift(&page.of.img, strength)))
}

/// What every pixel is (`handwriting::Class`), and how much darker than its ground: a byte per pixel each.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_classes(page: *const Page, classes: *mut u8, darkness: *mut u8) {
    let (found, dark) = classify(&unsafe { &*page }.of);
    unsafe { from_raw_parts_mut(classes, found.len()) }.iter_mut().zip(&found).for_each(|(o, c)| *o = *c as u8);
    unsafe { from_raw_parts_mut(darkness, dark.len()) }.copy_from_slice(&dark);
}

/// `handwriting::ink_plane`: writes its bytes to `ink` (room for the whole page), and its width and height.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_ink(page: *const Page, side: f64, ink: *mut u8, out: *mut f64) {
    let (w, h, plane) = ink_plane(&unsafe { &*page }.of, side);
    unsafe { from_raw_parts_mut(ink, plane.len()) }.copy_from_slice(&plane);
    unsafe { put(out, &[w as f64, h as f64]) };
}

/// Bits of `scan_page_strokes`: what goes, and which planes of the network there are, one after the other.
const RED: u32 = 1;
const PLAIN: u32 = 2;
const BLACK: u32 = 4;
const PRINT: u32 = 8;
const GRADING: u32 = 16;
const INK: u32 = 32;
const BASE: u32 = 64;

/// The page without what somebody wrote on it. `width` × `height`: size of the planes of a network that has looked at it (null: none has).
/// Writes what was taken off (255) and what every pixel is, a byte per pixel each; then the darkness of the print, the colour of the paper,
/// and, if asked for, the page with everything still on it but without its highlighter, a picture of its own.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_strokes(
    page: *const Page,
    bits: u32,
    width: usize,
    height: usize,
    planes: *const u8,
    taken: *mut u8,
    classes: *mut u8,
    out: *mut f64,
) -> *mut Image {
    let page = &unsafe { &*page }.of;
    let has = |bit: u32| bits & bit != 0;
    let n = width * height;
    let count = 1 + [PRINT, GRADING, INK].iter().filter(|b| has(**b)).count();
    let seen = unsafe { slice(planes, n * count) }.map(|planes| {
        let mut planes = planes.chunks_exact(n);
        let hand = planes.next().unwrap_or_default();
        let mut next = |bit: u32| if has(bit) { planes.next() } else { None };
        let (print, grading, ink) = (next(PRINT), next(GRADING), next(INK));
        Segmentation { width, height, hand, print, grading, ink }
    });
    let plan = Plan::of(page, &handwriting::Options { red: has(RED), plain: has(PLAIN), black: has(BLACK) }, seen.as_ref());
    let pixels = plan.remove.len();
    unsafe { from_raw_parts_mut(taken, pixels) }.copy_from_slice(&plan.remove);
    unsafe { from_raw_parts_mut(classes, pixels) }.iter_mut().zip(&plan.classes).for_each(|(o, c)| *o = *c as u8);
    let base = if has(BASE) { handle(plan.apply(page, true)) } else { null_mut() };
    let [r, g, b] = page.paper().level;
    unsafe { put(out, &[plan.print, r, g, b, base as usize as f64]) };
    handle(plan.apply(page, false))
}
