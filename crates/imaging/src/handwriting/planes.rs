//! Darkness and colour of every pixel relative to its ground: the paper, or the printed area it stands on. It does not depend on
//! warm, cool or dim light any more.
use super::fringes::Shift;
use super::zones::Zones;
use crate::fills::on_paper;
use crate::filters::Page;
use crate::num::{blue, clamp, green, red};
use crate::paper::PaperRows;
use crate::plane::cell_at;

pub(super) struct Planes {
    pub w: usize,
    pub h: usize,
    pub dark: Vec<u8>,
    pub cb: Vec<i8>,
    pub cr: Vec<i8>,
}

/// Darkness, Cb and Cr of a colour relative to the paper.
#[inline(always)]
fn colour(rgb: [f64; 3]) -> (u8, i8, i8) {
    let [r, g, b] = rgb.map(|v| clamp(v, 0.0, 255.0));
    let cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
    let cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
    (
        (255.0 - (0.299 * r + 0.587 * g + 0.114 * b)) as i32 as u8,
        clamp(cb, -127.0, 127.0) as i32 as i8,
        clamp(cr, -127.0, 127.0) as i32 as i8,
    )
}

impl Planes {
    pub fn of(page: &Page) -> Self {
        let img = &page.img;
        let (w, h) = (img.width, img.height);
        // Coloured fringes would paint black print: red and blue go where green is.
        let shift = Shift::of(img, page.paper());
        let fills = page.fills().map(|f| (f, (0..w).map(|x| cell_at(x, f.w, w)).collect::<Vec<_>>()));
        let mut paper = PaperRows::new(page.paper(), w, h);
        let mut out = Self { w, h, dark: vec![0; w * h], cb: vec![0; w * h], cr: vec![0; w * h] };
        let mut rgb: [Vec<f32>; 3] = std::array::from_fn(|_| vec![0.0; w]);
        for (y, row) in img.px.chunks_exact(w).enumerate() {
            paper.load(y);
            let [r, g, b] = &mut rgb;
            for (g, &p) in g.iter_mut().zip(row) {
                *g = green(p) as f32;
            }
            if shift.is_none() {
                r.iter_mut().zip(row).for_each(|(r, &p)| *r = red(p) as f32);
                b.iter_mut().zip(row).for_each(|(b, &p)| *b = blue(p) as f32);
            } else {
                shift.row(img, y, [r, b]);
            }
            for (c, (v, paper)) in rgb.iter_mut().zip(&paper.rgb).enumerate() {
                if c == 1 || shift.is_none() {
                    // (whole numbers: rounded once, as with more digits)
                    v.iter_mut().zip(paper).for_each(|(v, p)| *v = *v * 255.0 / p.max(1.0));
                } else {
                    v.iter_mut().zip(paper).for_each(|(v, p)| *v = (*v as f64 * 255.0 / p.max(1.0) as f64) as f32);
                }
            }
            if let Some((fills, xs)) = &fills {
                let least = &fills.least()[cell_at(y, fills.h, h) * fills.w..][..fills.w];
                for (x, &at) in xs.iter().enumerate().filter(|(_, at)| least[**at] != u32::MAX) {
                    let on = on_paper([rgb[0][x], rgb[1][x], rgb[2][x]], least[at]);
                    (0..3).for_each(|c| rgb[c][x] = on[c]);
                }
            }
            let at = y * w..(y + 1) * w;
            let to = out.dark[at.clone()].iter_mut().zip(&mut out.cb[at.clone()]).zip(&mut out.cr[at]);
            for ((((dark, cb), cr), (r, g)), b) in to.zip(rgb[0].iter().zip(&rgb[1])).zip(&rgb[2]) {
                (*dark, *cb, *cr) = colour([*r as f64, *g as f64, *b as f64]);
            }
        }
        out
    }

    #[inline(always)]
    pub fn set(&mut self, i: usize, rgb: [f64; 3]) {
        (self.dark[i], self.cb[i], self.cr[i]) = colour(rgb);
    }

    pub fn rows(&self) -> impl Iterator<Item = (&[u8], &[i8], &[i8])> {
        self.dark.chunks_exact(self.w).zip(self.cb.chunks_exact(self.w)).zip(self.cr.chunks_exact(self.w)).map(|((d, b), r)| (d, b, r))
    }

    /// Mean darkness of 3 × 3 pixels.
    pub fn smooth(&self) -> Vec<u8> {
        let (w, h) = (self.w, self.h);
        let mut sums = vec![0u16; w * h];
        for (to, row) in sums.chunks_exact_mut(w).zip(self.dark.chunks_exact(w)) {
            let at = |x: usize| row[x] as u16;
            to[0] = 2 * at(0) + at(1.min(w - 1));
            to[w - 1] = at(w.saturating_sub(2)) + 2 * at(w - 1);
            for (o, v) in to[1.min(w)..].iter_mut().zip(row.windows(3)) {
                *o = v[0] as u16 + v[1] as u16 + v[2] as u16;
            }
        }
        let mut out = vec![0u8; w * h];
        for (y, to) in out.chunks_exact_mut(w).enumerate() {
            let row = |y: usize| &sums[y * w..(y + 1) * w];
            for (((o, a), b), c) in to.iter_mut().zip(row(y.saturating_sub(1))).zip(row(y)).zip(row((y + 1).min(h - 1))) {
                // (÷ 9 for all that nine bytes can add up to)
                *o = ((u32::from(a + b + c + 4) * 7282) >> 16) as u8;
            }
        }
        out
    }

    /// Pixels of a strong colour: that of 5 × 5 of them has a chroma of 8 and of 12 % of their darkness (and the pixel is no paper). Over
    /// the whole breadth of a stroke the opposite fringes cancel that a lens and JPEG put on the two sides of a thin black line; by
    /// themselves the pixels of such a line would be "magenta" or "blue". Under a highlighter, where the colour is only roughly known,
    /// it has to be clearer.
    pub fn strong_colours(&self, zones: Option<&Zones>) -> Vec<u8> {
        const R: usize = 2;
        const LEAST: i32 = (8 * 25) * (8 * 25);
        const UNDER: i32 = (16 * 25) * (16 * 25);
        let (w, h) = (self.w, self.h);
        // Sums along the rows, then down the columns, for each of the three.
        let sums = [across::<R, u8>(&self.dark, w), across::<R, i8>(&self.cb, w), across::<R, i8>(&self.cr, w)];
        let mut down: [Vec<i16>; 3] = std::array::from_fn(|c| {
            let mut out = vec![0i16; w];
            for k in 0..=2 * R {
                let row = k.saturating_sub(R).min(h - 1) * w;
                out.iter_mut().zip(&sums[c][row..]).for_each(|(o, v)| *o += v);
            }
            out
        });
        let mut out = vec![0u8; w * h];
        let mut chroma = vec![0i32; w];
        for (y, to) in out.chunks_exact_mut(w).enumerate() {
            for ((c, b), r) in chroma.iter_mut().zip(&down[1]).zip(&down[2]) {
                *c = *b as i32 * *b as i32 + *r as i32 * *r as i32;
            }
            for (x, (o, &c2)) in to.iter_mut().zip(&chroma).enumerate() {
                if c2 < LEAST || self.dark[y * w + x] < 8 {
                    continue;
                }
                let d = down[0][x] as f64;
                *o = u8::from(if zones.is_some_and(|z| z.is_at(x, y)) {
                    c2 >= UNDER && c2 as f64 >= 0.0625 * d * d
                } else {
                    c2 as f64 >= 0.0144 * d * d
                });
            }
            let (add, sub) = ((y + R + 1).min(h - 1) * w, y.saturating_sub(R) * w);
            for (sum, rows) in down.iter_mut().zip(&sums) {
                for ((s, a), b) in sum.iter_mut().zip(&rows[add..]).zip(&rows[sub..]) {
                    *s += a - b;
                }
            }
        }
        out
    }
}

/// Sums over ± R pixels of each row; the outermost pixels go on outside.
fn across<const R: usize, T: Copy + Into<i16>>(plane: &[T], w: usize) -> Vec<i16> {
    let mut out = Vec::with_capacity(plane.len());
    let mut wide = vec![0i16; w + 2 * R];
    for row in plane.chunks_exact(w) {
        wide[..R].fill(row[0].into());
        wide[R..R + w].iter_mut().zip(row).for_each(|(o, &v)| *o = v.into());
        wide[R + w..].fill(row[w - 1].into());
        out.extend(wide.windows(2 * R + 1).map(|v| v.iter().sum::<i16>()));
    }
    out
}
