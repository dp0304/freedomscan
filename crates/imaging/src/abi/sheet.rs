//! The page as a sheet of paper: fingers that hold it, the table beside it, how it bends, the fold of a book, lines and forms printed on it.
use std::array::from_fn;
use std::ptr::null_mut;
use std::slice::from_raw_parts;

use super::{address, filled, given, handle, put};
use crate::book::{find_gutter, without_gutter_shadow};
use crate::carbon::{self, clean_carbon_form};
use crate::dewarp::{Bend, dewarp_page};
use crate::flatten::{self, BendWay, PageBend, flatten_page, lay_flat};
use crate::image::Image;
use crate::page::Page;
use crate::pageedges::{Outside, POINTS, cover_edges, page_edges, points};
use crate::ruled::fade_ruled_lines;
use crate::uncover::uncover;

/// Fingers that hold the page: writes how many there are, and the addresses of their mask (a byte per pixel) and of their boxes (x, y, width
/// and height), good for as long as the page.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_fingers(page: *const Page, out: *mut f64) {
    let found = unsafe { &*page }.fingers();
    unsafe { put(out, &found.map_or([0.0; 3], |f| [f.boxes.len() as f64, address(&f.mask), address(&f.boxes)])) };
}

/// The page without them, or as it is.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_uncover(page: *const Page) -> *mut Image {
    let page = unsafe { &*page };
    let img = &*page.of.img;
    handle(page.fingers().map_or_else(|| img.clone(), |fingers| uncover(img, fingers, page.of.paper())))
}

/// The table that shows at the edges. `around`: for each of the `points` of the four sides in turn what the photo shows outside of them: red,
/// green, blue and how much that varies, NaN where the photo ends. Writes `POINTS` depths for each side, NaN where no table shows, and returns
/// 0 when none shows at all.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_edges(page: *const Page, around: *const f64, out: *mut f64) -> u32 {
    let img = &*unsafe { &*page }.of.img;
    let counts = points(img.width, img.height);
    let mut all = unsafe { from_raw_parts(around.cast::<[f64; 4]>(), counts.iter().sum()) }
        .iter()
        .map(|&[r, g, b, rough]| (!rough.is_nan()).then_some(Outside { c: [r, g, b], rough }));
    let around = counts.map(|n| all.by_ref().take(n).collect());
    let Some(edges) = page_edges(img, &around) else { return 0 };
    let numbers: Vec<f64> = edges.into_iter().flat_map(|side| side.unwrap_or_else(|| vec![f64::NAN; POINTS])).collect();
    unsafe { put(out, &numbers) };
    1
}

/// The page with paper over it. `counts`: how many depths there are for each side (0: no table there); `depths`: all of them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_cover(page: *const Page, counts: *const f64, depths: *const f64) -> *mut Image {
    let mut at = depths;
    let edges = from_fn(|side| {
        let n = unsafe { *counts.add(side) } as usize;
        let own = (n > 0).then(|| unsafe { from_raw_parts(at, n) }.to_vec());
        at = unsafe { at.add(n) };
        own
    });
    handle(cover_edges(&unsafe { &*page }.of.img, &edges))
}

/// The page laid flat (`flatten::Options`, NaN: the usual). `drawn`: the same page with other pixels, which are the ones that come out, or null.
/// Writes how far lines of text, and the sides, were bent, and how (`Told`). Null when it is flat. `known`: how it was bent at another size, or
/// null; then that is what is made flat, and nothing is measured.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_flatten(
    page: *const Page,
    drawn: *mut Image,
    least: f64,
    focal: f64,
    crop: u32,
    known: *const Told,
    out: *mut Told,
) -> *mut Image {
    let img = &*unsafe { &*page }.of.img;
    let drawn = if drawn.is_null() { img } else { unsafe { filled(drawn) } };
    if let Some(known) = unsafe { known.as_ref() } {
        return handle(lay_flat(drawn, &known.bend()));
    }
    let Some(flat) = flatten_page(img, drawn, &flatten::Options { crop: crop != 0, least: given(least), focal: given(focal) }) else {
        return null_mut();
    };
    unsafe { out.write(Told::new([flat.bow, flat.side_bow], &flat.bend)) };
    handle(flat.image)
}

/// How a page is bent, as numbers; NaN: not there.
#[repr(C)]
pub struct Told {
    /// Pixels: text lines, and sides.
    bow: [f64; 2],
    lying: f64,
    part: [f64; 4],
    ways: [BendWay; 2],
}

impl Told {
    fn new(bow: [f64; 2], bend: &PageBend) -> Self {
        let ways = [bend.across, bend.sides]
            .map(|way| way.unwrap_or(BendWay { bow: f64::NAN, long: 0.0, wide: 0.0, at: [0.0; _], a: [0.0; _], b: [0.0; _] }));
        Self { bow, lying: f64::from(u8::from(bend.lying)), part: bend.part.unwrap_or([f64::NAN; 4]), ways }
    }

    fn bend(&self) -> PageBend {
        let [across, sides] = self.ways.map(|way| (!way.bow.is_nan()).then_some(way));
        PageBend { lying: self.lying != 0.0, part: (!self.part[0].is_nan()).then_some(self.part), across, sides }
    }
}

/// `dewarp::dewarp_page`, NaN: the usual
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_unroll(
    page: *const Page,
    side: usize,
    least: f64,
    focal: f64,
    below: f64,
    arc: u32,
    crop: u32,
) -> *mut Image {
    let bend = Bend { least, focal: given(focal), below: given(below), arc: arc != 0, crop: crop != 0 };
    handle(dewarp_page(&unsafe { &*page }.of.img, side, &bend))
}

/// Where the two pages of a book meet: writes the column and how clear it is.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_gutter(page: *const Page, out: *mut f64) {
    let gutter = find_gutter(&unsafe { &*page }.of.img);
    unsafe { put(out, &[gutter.x, gutter.confidence]) };
}

/// The pages without the shadow between them; `most`: the largest gain.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_fold(page: *const Page, most: f64) -> *mut Image {
    let img = &*unsafe { &*page }.of.img;
    handle(without_gutter_shadow(img, most).unwrap_or_else(|| img.clone()))
}

/// `ruled::fade_ruled_lines`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_ruled(page: *const Page, strength: f64, vertical: u32) -> *mut Image {
    let img = &*unsafe { &*page }.of.img;
    handle(fade_ruled_lines(img, strength, vertical != 0).unwrap_or_else(|| img.clone()))
}

/// `carbon::clean_carbon_form`
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_page_carbon(page: *const Page, stamps: u32, boost: u32) -> *mut Image {
    handle(clean_carbon_form(&unsafe { &*page }.of.img, &carbon::Options { stamps: stamps != 0, boost: boost != 0 }))
}
