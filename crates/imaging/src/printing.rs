//! Pages to be printed: pictures in the size they have in reality, captions, lines to cut along, and a text all over that says what a copy
//! is for.
use crate::image::Image;
use crate::num::{blue, byte, clamp, green, hypot, luma_of, red};
use crate::resample::{resample_rect, rotate};

/// Where something goes on a page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub width: usize,
    pub height: usize,
}

impl Frame {
    /// Its rows and columns that lie on a page of this size.
    fn on(&self, w: usize, h: usize) -> (std::ops::Range<usize>, std::ops::Range<usize>) {
        let seen = |at: i32, size: usize, whole: usize| {
            let from = (-(at as i64)).clamp(0, size as i64) as usize;
            from..((whole as i64 - at as i64).clamp(from as i64, size as i64) as usize)
        };
        (seen(self.y, self.height, h), seen(self.x, self.width, w))
    }
}

/// An empty page.
pub fn page(width: usize, height: usize, [r, g, b]: [u8; 3]) -> Image {
    Image::new(width, height, vec![u32::from_le_bytes([r, g, b, 255]); width * height])
}

/// `share` of a colour over that of a pixel, whose alpha stays.
#[inline(always)]
fn over(p: u32, [r, g, b]: [f64; 3], share: f64) -> u32 {
    let mix = |v: f64, was: u32| byte(v * share + was as f64 * (1.0 - share));
    u32::from_le_bytes([mix(r, red(p)), mix(g, green(p)), mix(b, blue(p)), (p >> 24) as u8])
}

/// Puts the part [x, y, width, height] of a picture (it may be fractional and reach beyond it) into a frame, with round corners of this
/// radius, px.
pub fn place(page: &mut Image, img: &Image, part: [f64; 4], at: &Frame, radius: f64) {
    let own = resample_rect(img, part, at.width, at.height);
    let (rows, columns) = at.on(page.width, page.height);
    // the middle of the arc of the nearest corner, where a place is beside one
    let middle = |at: usize, size: usize| {
        let (at, size) = (at as f64 + 0.5, size as f64);
        if at < radius {
            Some(radius)
        } else if at > size - radius {
            Some(size - radius)
        } else {
            None
        }
    };
    for y in rows {
        let to = &mut page.px[((at.y + y as i32) as usize) * page.width..][..page.width];
        let cy = if radius > 0.0 { middle(y, at.height) } else { None };
        for x in columns.clone() {
            let p = own.px[y * at.width + x];
            let mut share = (p >> 24) as f64 / 255.0;
            if let Some((cx, cy)) = cy.and_then(|cy| Some((middle(x, at.width)?, cy))) {
                share *= clamp(radius - hypot(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy) + 0.5, 0.0, 1.0);
            }
            let q = &mut to[(at.x + x as i32) as usize];
            *q = if share == 1.0 {
                (p & 0xff_ffff) | (*q & 0xff00_0000)
            } else {
                over(*q, [red(p), green(p), blue(p)].map(f64::from), share)
            };
        }
    }
}

/// How much of each pixel the letters of a drawn text cover: its alpha, or how dark it is if all of it is opaque.
fn coverage(text: &Image) -> Vec<f32> {
    let opaque = text.is_opaque();
    text.px.iter().map(|&p| (if opaque { 1.0 - luma_of(p) / 255.0 } else { (p >> 24) as f64 / 255.0 }) as f32).collect()
}

/// Black letters in the middle of a frame, made smaller if they don't fit.
pub fn caption(page: &mut Image, text: &Image, at: &Frame) {
    let covers = coverage(text);
    let s = (at.width as f64 / text.width as f64).min(at.height as f64 / text.height as f64).min(1.0);
    let size = |v: usize| crate::num::round(v as f64 * s).max(1.0) as usize;
    let (w, h) = (size(text.width), size(text.height));
    let from = |v: usize, most: usize| (((v as f64 + 0.5) / s) as usize).min(most - 1);
    let middle = |at: i32, room: usize, own: usize| at + (room as i32 - own as i32).div_euclid(2);
    let own = Frame { x: middle(at.x, at.width, w), y: middle(at.y, at.height, h), width: w, height: h };
    let (rows, columns) = own.on(page.width, page.height);
    for y in rows {
        for x in columns.clone() {
            let share = covers[from(y, text.height) * text.width + from(x, text.width)] as f64;
            if share > 0.0 {
                let p = &mut page.px[(own.y + y as i32) as usize * page.width + (own.x + x as i32) as usize];
                let light = |v: u32| byte(v as f64 * (1.0 - share));
                *p = u32::from_le_bytes([light(red(*p)), light(green(*p)), light(blue(*p)), (*p >> 24) as u8]);
            }
        }
    }
}

/// A line so many pixels wide, just outside a frame.
pub fn outline(page: &mut Image, at: &Frame, colour: [u8; 3], wide: usize) {
    let (w, h) = (page.width as i32, page.height as i32);
    let [r, g, b] = colour;
    let ink = u32::from_le_bytes([r, g, b, 0]);
    let mut set = |x: i32, y: i32| {
        if x >= 0 && y >= 0 && x < w && y < h {
            let p = &mut page.px[(y * w + x) as usize];
            *p = (*p & 0xff00_0000) | ink;
        }
    };
    let (right, bottom) = (at.x + at.width as i32, at.y + at.height as i32);
    for k in 1..=wide as i32 {
        for x in at.x - k..right + k {
            set(x, at.y - k);
            set(x, bottom + k - 1);
        }
        for y in at.y - k..bottom + k {
            set(at.x - k, y);
            set(right + k - 1, y);
        }
    }
}

/// How a text goes over a page.
#[derive(Clone, Copy, Debug)]
pub struct Watermark {
    pub opacity: f64,
    pub colour: [f64; 3],
    /// Cosine and sine of the direction of the text.
    pub along: [f64; 2],
    /// Room between two of them, in heights of the text.
    pub spacing: f64,
}

/// Lines of the same text, every second one moved by half of it, over the rectangle [x, y, width, height].
pub fn watermark(page: &mut Image, [x, y, width, height]: [f64; 4], text: &Image, o: &Watermark) {
    let covers = coverage(text);
    let (mw, mh) = (text.width, text.height);
    let opacity = clamp(o.opacity, 0.0, 1.0);
    let [cos, sin] = o.along;
    let gap = o.spacing * mh as f64;
    let (across, down) = (mw as f64 + gap, mh as f64 + gap);
    let (cx, cy) = (x + width / 2.0, y + height / 2.0);
    let columns = x.floor().max(0.0) as usize..((x + width).ceil().max(0.0) as usize).min(page.width);
    let rows = y.floor().max(0.0) as usize..((y + height).ceil().max(0.0) as usize).min(page.height);
    let (last_x, last_y) = (mw as f64 - 1.0, mh as f64 - 1.0);
    for y in rows {
        let dy = y as f64 + 0.5 - cy;
        let line = &mut page.px[y * page.width..][..page.width];
        for x in columns.clone() {
            let dx = x as f64 + 0.5 - cx;
            let v = -dx * sin + dy * cos + down / 2.0;
            let row = (v / down).floor();
            let v = v - row * down;
            if v >= last_y {
                continue;
            }
            let u = dx * cos + dy * sin + if row as i64 & 1 != 0 { across / 2.0 } else { 0.0 } + across / 2.0;
            let u = u - (u / across).floor() * across;
            if u >= last_x {
                continue;
            }
            let (ix, iy) = (u as usize, v as usize);
            let (fx, fy) = (u - ix as f64, v - iy as f64);
            let at = |k: usize| covers[k] as f64;
            let k = iy * mw + ix;
            let c = at(k) * (1.0 - fx) * (1.0 - fy) + at(k + 1) * fx * (1.0 - fy) + at(k + mw) * (1.0 - fx) * fy + at(k + mw + 1) * fx * fy;
            if c > 0.002 {
                let p = line[x];
                let share = c * opacity;
                let mix = |was: u32, ink: f64| byte(was as f64 * (1.0 - share) + ink * share);
                line[x] =
                    u32::from_le_bytes([mix(red(p), o.colour[0]), mix(green(p), o.colour[1]), mix(blue(p), o.colour[2]), (p >> 24) as u8]);
            }
        }
    }
}

/// The same photo in every cell of a white sheet, in the size width × height, turned by 90° if `turned`; `cut`: grey lines to cut along,
/// beside the photos (`gap` between them), or over their edges where there is none.
pub fn photo_sheet(
    photo: &Image,
    (width, height): (usize, usize),
    size: (usize, usize),
    turned: bool,
    cells: &[Frame],
    gap: usize,
    cut: bool,
) -> Image {
    let mut sheet = page(width, height, [255; 3]);
    let own = resample_rect(photo, [0.0, 0.0, photo.width as f64, photo.height as f64], size.0, size.1);
    let own = if turned { rotate(&own, 1) } else { own };
    for cell in cells {
        let (rows, columns) = cell.on(width, height);
        for y in rows {
            let to = (cell.y + y as i32) as usize * width + (cell.x + columns.start as i32) as usize;
            sheet.px[to..to + columns.len()].copy_from_slice(&own.px[y * own.width + columns.start..y * own.width + columns.end]);
        }
    }
    if cut {
        let inside = |x: i32, y: i32| cells.iter().any(|c| x >= c.x && x < c.x + c.width as i32 && y >= c.y && y < c.y + c.height as i32);
        let mut set = |x: i32, y: i32| {
            if x >= 0 && y >= 0 && x < width as i32 && y < height as i32 && !(gap > 0 && inside(x, y)) {
                let p = &mut sheet.px[y as usize * width + x as usize];
                *p = (*p & 0xff00_0000) | 0xaa_aaaa;
            }
        };
        let lines = |at: fn(&Frame) -> [i32; 2]| {
            let mut all: Vec<i32> = vec![];
            for v in cells.iter().flat_map(at) {
                if !all.contains(&v) {
                    all.push(v);
                }
            }
            all
        };
        for x in lines(|c| [c.x - 1, c.x + c.width as i32]) {
            (0..height as i32).for_each(|y| set(x, y));
        }
        for y in lines(|c| [c.y - 1, c.y + c.height as i32]) {
            (0..width as i32).for_each(|x| set(x, y));
        }
    }
    sheet
}
