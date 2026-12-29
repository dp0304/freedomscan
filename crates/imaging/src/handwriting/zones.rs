//! Highlighter: wide regions of light, strongly coloured pixels. Its colour is divided out of what stands under it, so print reads as
//! print and a pen on top of it as a pen.
use super::A4;
use super::planes::Planes;
use super::seals::Seal;
use crate::components::label_components;
use crate::morph::{closing, opening};
use crate::num::round;

/// The regions on a grid of 2 × 2 pixels of the picture they were found in, with their colours.
#[derive(Clone)]
pub(super) struct Zones {
    labels: Vec<u32>,
    gw: usize,
    gh: usize,
    /// Cells of the grid for each pixel of the page (0.5 at the size they were found at).
    scale: (f64, f64),
    /// By region: whether it is a highlighter's, and its colour relative to the paper (0..255).
    is_one: Vec<bool>,
    rgb: Vec<[f64; 3]>,
}

/// Least chroma of a highlighter, squared.
const VIVID: i16 = 256;
/// Darkness that is not just paper.
const PAPER: u8 = 8;

/// Luma and chroma back to red, green and blue.
fn rgb_of(dark: u8, cb: i8, cr: i8) -> [f64; 3] {
    let (y, cb, cr) = (255.0 - dark as f64, cb as f64, cr as f64);
    [y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb]
}

impl Zones {
    /// Finds them (`light`: darkness that ink has at least) and takes their colour out of the planes.
    pub fn take_out(p: &mut Planes, light: f64) -> Option<Self> {
        let (w, h) = (p.w, p.h);
        let unit = (w.max(h) as f64 / A4).max(1.0);
        // (light is at most 127: there the chroma is always enough for the darkness)
        let light = light.ceil() as u8;
        let is_light = |d: u8, cb: i8, cr: i8| {
            let (cb, cr) = (cb as i16, cr as i16);
            (d >= PAPER) & (d < light) & (cb * cb + cr * cr >= VIVID)
        };
        let least = 16.0 * unit * (16.0 * unit);
        let count: usize =
            p.rows().map(|(d, b, r)| d.iter().zip(b).zip(r).map(|((&d, &b), &r)| u32::from(is_light(d, b, r))).sum::<u32>() as usize).sum();
        if (count as f64) < least {
            return None;
        }
        // Light, strongly coloured pixels of 2 × 2.
        let (gw, gh) = (w.div_ceil(2), h.div_ceil(2));
        let mut blocks = vec![0u8; gw * gh];
        for (y, (d, b, r)) in p.rows().enumerate() {
            let to = &mut blocks[y / 2 * gw..][..gw];
            for x in 0..w {
                to[x / 2] += u8::from(is_light(d[x], b[x], r[x]));
            }
        }
        blocks.iter_mut().for_each(|b| *b = u8::from(*b >= 2));
        // closing fills the print inside, opening drops the light rims of pen strokes
        let fill = round(1.5 * unit).max(1.0) as usize;
        let thin = round(3.0 * unit).max(2.0) as usize;
        let parts = label_components(&opening(&closing(&blocks, gw, fill), gw, thin), gw, gh, true);
        if parts.count == 0 {
            return None;
        }
        let labels = parts.labels;
        let mut sums = vec![(0u32, [0.0f64; 3]); parts.count + 1];
        for (y, (d, b, r)) in p.rows().enumerate() {
            let row = &labels[y / 2 * gw..][..gw];
            for x in 0..w {
                let l = row[x / 2] as usize;
                if l != 0 && is_light(d[x], b[x], r[x]) {
                    let s = &mut sums[l];
                    s.0 += 1;
                    s.1.iter_mut().zip(rgb_of(d[x], b[x], r[x])).for_each(|(s, v)| *s += v);
                }
            }
        }
        let is_one: Vec<bool> = sums
            .iter()
            .zip(&parts.area)
            .enumerate()
            .map(|(l, (s, &area))| l > 0 && 4.0 * area as f64 >= least && s.0 as f64 >= 0.55 * 4.0 * area as f64)
            .collect();
        if !is_one.contains(&true) {
            return None;
        }
        let rgb = sums.iter().map(|(n, sum)| sum.map(|v| (v / *n as f64).max(40.0))).collect();
        let zones = Self { labels, gw, gh, scale: (0.5, 0.5), is_one, rgb };
        zones.repaint(p, |v, own| v * 255.0 / own, |z| zones.is_one[z]);
        Some(zones)
    }

    /// Other colours for the pixels of some regions, from what a channel is and what the region has of it.
    fn repaint(&self, p: &mut Planes, new: impl Fn(f64, f64) -> f64, wanted: impl Fn(usize) -> bool) {
        for i in 0..p.w * p.h {
            let l = self.labels[i / p.w / 2 * self.gw + i % p.w / 2] as usize;
            if l != 0 && wanted(l) {
                let (own, rgb) = (self.rgb[l], rgb_of(p.dark[i], p.cb[i], p.cr[i]));
                p.set(i, std::array::from_fn(|c| new(rgb[c], own[c])));
            }
        }
    }

    /// The star in the middle of a seal, or a solid one, is no highlighter: puts its colour back.
    pub fn put_back(&mut self, seals: &[Seal], p: &mut Planes) {
        let mut all = vec![(0u32, 0u32); self.is_one.len()];
        for (g, &z) in self.labels.iter().enumerate().filter(|(_, z)| self.is_one[**z as usize]) {
            let (x, y) = ((2 * (g % self.gw)) as f64, (2 * (g / self.gw)) as f64);
            let (n, within) = &mut all[z as usize];
            *n += 1;
            *within += u32::from(seals.iter().any(|s| s.is_at(x, y)));
        }
        let undo: Vec<bool> = all.iter().map(|&(n, within)| n > 0 && within as f64 > 0.8 * n as f64).collect();
        if undo.contains(&true) {
            self.repaint(p, |v, own| v * own / 255.0, |z| undo[z]);
            self.is_one.iter_mut().zip(undo).for_each(|(o, u)| *o &= !u);
        }
    }

    /// The region at a pixel of the picture they were found in.
    #[inline(always)]
    fn label(&self, x: usize, y: usize) -> usize {
        self.labels[y / 2 * self.gw + x / 2] as usize
    }
    /// Whether that is a highlighter.
    #[inline(always)]
    pub fn is_at(&self, x: usize, y: usize) -> bool {
        self.is_one[self.label(x, y)]
    }
    /// The region at a pixel is none after all.
    pub fn drop_at(&mut self, x: usize, y: usize) {
        let l = self.label(x, y);
        self.is_one[l] = false;
    }

    /// The same regions on a page that is larger (by `x` and `y`).
    pub fn scaled(self, x: f64, y: f64) -> Self {
        Self { scale: (self.scale.0 * x, self.scale.1 * y), ..self }
    }
    /// The colour of the highlighter over a pixel of the page.
    #[inline(always)]
    pub fn colour_at(&self, x: usize, y: usize) -> Option<&[f64; 3]> {
        let gx = ((x as f64 * self.scale.0) as usize).min(self.gw - 1);
        let gy = ((y as f64 * self.scale.1) as usize).min(self.gh - 1);
        let z = self.labels[gy * self.gw + gx] as usize;
        self.is_one[z].then(|| &self.rgb[z])
    }
}
