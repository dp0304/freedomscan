//! Exam papers (試卷去手寫): separates handwriting and grading marks from print, and takes them off the page.
//!
//!  1. The page is divided by the local colour of its paper: darkness and colour no longer depend on warm, cool or dim light.
//!  2. Ink = mean darkness of 3 × 3 pixels above a threshold that follows the noise.
//!  3. Long thin achromatic runs (underlines, boxes, table rules) are taken out before strokes are told apart, so an answer touching its
//!     underline is a stroke of its own.
//!  4. The print's own tint (fringes, white balance) is a smooth field fitted to print-like strokes; the tint relative to it separates dark,
//!     low-chroma blue ballpoint from black print.
//!  5. Classes: pen (blue, purple, green …), red (grading: red, pink, orange), highlighter (light, wide, saturated), pencil (achromatic,
//!     clearly lighter than the print around it), print, and, when asked for, black-ink handwriting from layout and look.
//!  6. Not all that is light is pencil: gray headings, table rules and dotted lines are print. Light strokes are judged by the line they
//!     form. Signs, dots and dashes go with what is next to them.
//!  7. Not all that is coloured is a pen: forms are printed in brown, green or blue. Seals and letterheads stay as well.
//!  8. A network that has looked at the page, if there is one, votes on every stroke together with the colours of the ink.
//!  9. The mask grows over the soft edges of strokes, never into print; what is taken off is filled with the paper right around it.
//! 10. Printed areas (the shaded head of a table, a bar behind a title, a coloured box, a picture) are ground like the paper: all of the
//!     above is relative to them (`fills`).
mod analysis;
mod black;
mod decision;
mod fringes;
mod letterhead;
mod lines;
mod pencil;
mod planes;
mod removal;
mod seals;
mod strokes;
mod vote;
mod zones;

pub use lines::Rule;
pub use removal::Plan;

use crate::fills::on_paper;
use crate::filters::Page;
use crate::num::{blue, green, luma, red, round};
use crate::plane::{cell_at, floats};
use crate::resample::resample_plane;

/// Longest side of a page of A4 at 200 dpi, for lengths in pixels.
const A4: f64 = 2338.0;

/// What a pixel is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u8)]
pub enum Class {
    #[default]
    Paper,
    /// Print (achromatic, kept).
    Dark,
    /// Coloured pen: blue, blue-black, purple, green … (answers).
    Pen,
    /// Red, pink, orange (grading marks).
    Red,
    /// Pencil and light gray strokes.
    Pencil,
    /// Highlighter (light, wide, saturated).
    Highlighter,
    /// Handwriting without a colour.
    Handwriting,
    /// Coloured print: logo, name and line of a letterhead, seals and stamps (kept, with its colour).
    Letterhead,
}

/// Ink in a colour that may be a pen's.
fn is_coloured(c: Class) -> bool {
    matches!(c, Class::Pen | Class::Red | Class::Highlighter)
}

/// Red, pink or orange: 60° to 150° in the plane of Cb and Cr.
fn is_red(cb: f64, cr: f64) -> bool {
    let sqrt3 = 3f64.sqrt();
    cr > 0.0 && cb * sqrt3 <= cr && cb >= -sqrt3 * cr
}

/// What goes.
#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// Red grading marks too.
    pub red: bool,
    /// Ink without a colour: pencil, and what a network finds to be writing.
    pub plain: bool,
    /// Black pen by its look (without a network).
    pub black: bool,
}

/// What a network says about a page: planes of width × height (any size) with probabilities 0..255.
#[derive(Clone, Copy, Debug)]
pub struct Segmentation<'a> {
    pub width: usize,
    pub height: usize,
    pub hand: &'a [u8],
    /// Print by itself: where a pen crosses print both are high. Without it, print is what is not handwriting.
    pub print: Option<&'a [u8]>,
    /// Grading marks. Without it, red ink is.
    pub grading: Option<&'a [u8]>,
    /// The ink the network looked at (`ink_plane`): with it a page loses the same strokes at every size.
    pub ink: Option<&'a [u8]>,
}

/// What is known about the ink of a stroke.
#[derive(Clone, Copy, Debug, Default)]
struct Tone {
    centre: (f64, f64),
    /// Pixels of a strong colour: red ones, others, and light ones.
    red: u32,
    pen: u32,
    light: u32,
    /// Pixels at its rim, and those at least half as dark as `p90`.
    rim: u32,
    half: u32,
    /// Darkness that a tenth of its pixels exceed.
    p90: f32,
    /// Its colour relative to that of the print.
    cb: f32,
    cr: f32,
}

impl Tone {
    fn hue(&self) -> f64 {
        libm::atan2(self.cr as f64, self.cb as f64)
    }
    /// Breadth of its strokes at half their darkness.
    fn width(&self) -> f64 {
        (2 * self.half) as f64 / self.rim.max(1) as f64
    }
}

/// What every pixel is, and its darkness relative to its ground.
pub fn classify(page: &Page) -> (Vec<Class>, Vec<u8>) {
    let a = analysis::analyze(page, true, false);
    (a.classes, a.planes.dark)
}

/// What the network looks at: how much darker than its ground every pixel is, 0 (paper, or a printed area) … 255, without shadows, lamp light
/// and colour. `side`: longest side of the plane, never larger than the page. Returns its width and height too.
pub fn ink_plane(page: &Page, side: f64) -> (usize, usize, Vec<u8>) {
    let (w, h) = (page.img.width, page.img.height);
    let mut ink = vec![0u8; w * h];
    let gain = crate::divide::paper_gain(page.paper(), 1.0);
    let flat = crate::divide::Divider::new(&page.img, &gain).page(Some(&mut ink));
    ink.iter_mut().for_each(|v| *v = 255 - *v);
    if let Some(fills) = page.fills() {
        let columns: Vec<usize> = (0..w).map(|x| cell_at(x, fills.w, w)).collect();
        for (y, row) in ink.chunks_exact_mut(w).enumerate() {
            let least = &fills.least()[cell_at(y, fills.h, h) * fills.w..][..fills.w];
            for (x, o) in row.iter_mut().enumerate().filter(|(x, _)| least[columns[*x]] != u32::MAX) {
                let p = flat.px[y * w + x];
                let [r, g, b] = on_paper([red(p), green(p), blue(p)].map(|v| v as f32), least[columns[x]]).map(f64::from);
                *o = (255.0 - luma(r, g, b)) as i32 as u8;
            }
        }
    }
    let k = side / w.max(h) as f64;
    if k >= 1.0 {
        return (w, h, ink);
    }
    let size = |n: usize| round(n as f64 * k).max(1.0) as usize;
    let (width, height) = (size(w), size(h));
    let small = resample_plane(&floats(&ink), w, h, width, height).into_iter().map(|v| v as u8).collect();
    (width, height, small)
}
