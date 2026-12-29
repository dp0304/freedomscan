//! A page divided by the light on its paper: paper turns white, shading and colour cast are gone, ink keeps its hue.
use crate::image::Image;
use crate::num::round;
use crate::paper::PaperModel;
use crate::plane::luma8;

/// Factors for red, green and blue on the grid of a paper model (× 4096).
#[derive(Clone, Debug)]
pub struct Gain {
    pub gw: usize,
    pub gh: usize,
    pub rgb: [Vec<f32>; 3],
}

impl Gain {
    /// The factors that make paper of these colours (one plane per channel) white; `white`: from this share of them on.
    pub fn of(gw: usize, gh: usize, paper: [&[f32]; 3], white: f64) -> Self {
        let k = (4096.0 * 255.0) / white;
        Self { gw, gh, rgb: paper.map(|plane| plane.iter().map(|&p| (k / (p as f64).max(1.0)) as f32).collect()) }
    }
}

pub fn paper_gain(model: &PaperModel, white: f64) -> Gain {
    let [r, g, b] = &model.rgb;
    Gain::of(model.gw, model.gh, [r, g, b], white)
}

/// Divides a page row by row, in any order. The factors are interpolated from the grid: reciprocals instead of a division
/// per pixel (neighbouring cells differ by a few per cent at most, so that makes far less than one level).
pub struct Divider<'a> {
    img: &'a Image,
    gain: &'a Gain,
    /// Rows that share one interpolation of the factors: about half a cell of the grid.
    pub group: usize,
    cols: Vec<(u32, u32, i32)>,
    cells: Vec<i32>,
    factors: [Vec<i32>; 3],
}

impl<'a> Divider<'a> {
    pub fn new(img: &'a Image, gain: &'a Gain) -> Self {
        let w = img.width;
        let cols = (0..w)
            .map(|x| {
                let u = (((x as f64 + 0.5) * gain.gw as f64) / w as f64 - 0.5).max(0.0).min(gain.gw as f64 - 1.0);
                let i = u as usize;
                (i as u32, (i + 1).min(gain.gw - 1) as u32, round((u - i as f64) * 256.0) as i32)
            })
            .collect();
        let group = ((1.0 + (0.54 * img.height as f64) / gain.gh as f64) as usize).max(1);
        Self { img, gain, group, cols, cells: vec![0; gain.gw], factors: [vec![0; w], vec![0; w], vec![0; w]] }
    }

    /// Factors for the group of rows of row y, columns a … b − 1.
    pub fn prepare(&mut self, y: usize, a: usize, b: usize) {
        let gw = self.gain.gw;
        let at = (((y / self.group) as f64 + 0.5) * self.group as f64 * self.gain.gh as f64) / self.img.height as f64 - 0.5;
        let v = at.max(0.0).min(self.gain.gh as f64 - 1.0);
        let j = v as usize;
        let f = v - j as f64;
        let k = (j + 1).min(self.gain.gh - 1);
        let cols = &self.cols[a..b];
        let (first, last) = (cols[0].0 as usize, cols[cols.len() - 1].1 as usize);
        for (grid, out) in self.gain.rgb.iter().zip(&mut self.factors) {
            let (p, q) = (&grid[j * gw + first..=j * gw + last], &grid[k * gw + first..=k * gw + last]);
            for ((t, p), q) in self.cells[first..=last].iter_mut().zip(p).zip(q) {
                *t = (*p as f64 + (*q as f64 - *p as f64) * f + 0.5) as i32;
            }
            for (o, &(i, k, f)) in out[a..b].iter_mut().zip(cols) {
                let l = self.cells[i as usize];
                *o = l + (((self.cells[k as usize] - l) * f + 128) >> 8);
            }
        }
    }

    /// Pixels from column `a` on (prepared) of row y divided by the paper, and their luma.
    #[inline]
    pub fn row(&self, y: usize, a: usize, out: &mut [u32], luma: &mut [u8]) {
        self.pixels(y, a, out);
        for (l, &p) in luma.iter_mut().zip(out.iter()) {
            *l = luma8(p);
        }
    }

    /// The same without the luma.
    #[inline]
    pub fn pixels(&self, y: usize, a: usize, out: &mut [u32]) {
        let n = out.len();
        let src = &self.img.px[y * self.img.width + a..][..n];
        let [r, g, b] = [0, 1, 2].map(|c| &self.factors[c][a..a + n]);
        for x in 0..n {
            let p = src[x];
            let times = |v: u32, k: i32| (((v as i32).wrapping_mul(k).wrapping_add(2048)) >> 12).min(255) as u32;
            out[x] = (p & 0xff00_0000) | (times((p >> 16) & 255, b[x]) << 16) | (times((p >> 8) & 255, g[x]) << 8) | times(p & 255, r[x]);
        }
    }

    /// The whole page, and its luma for whoever wants that too.
    pub fn page(mut self, mut luma: Option<&mut [u8]>) -> Image {
        let (w, h) = (self.img.width, self.img.height);
        let mut px = vec![0u32; w * h];
        for (y, out) in px.chunks_exact_mut(w).enumerate() {
            if y % self.group == 0 {
                self.prepare(y, 0, w);
            }
            match luma.as_deref_mut() {
                Some(l) => self.row(y, 0, out, &mut l[y * w..][..w]),
                None => self.pixels(y, 0, out),
            }
        }
        Image::new(w, h, px)
    }
}

/// The page divided by its paper: paper becomes 255 (a `white` below 1 takes more to it).
pub fn normalize_to_paper(img: &Image, model: &PaperModel, white: f64) -> Image {
    Divider::new(img, &paper_gain(model, white)).page(None)
}
