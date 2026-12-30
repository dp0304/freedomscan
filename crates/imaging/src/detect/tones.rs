//! The picture as the search for a sheet sees it (`judge`): about 320 pixels on the long side, letters, ruled lines and grain
//! gone, one plane of brightness and two of colour. Edges are weak on real tables (white on white, a page in its own shadow),
//! and a difference of colour is often the only one there is: the three planes count as one space.
use crate::channel::fast_gaussian_blur;
use crate::image::Image;
use crate::morph::{dilate, erode};
use crate::num::{blue, clamp, green, red, round};
use crate::plane::floats;
use crate::sort;

pub struct Tones {
    pub w: usize,
    pub h: usize,
    /// So many pixels of the picture are one here.
    pub scale: usize,
    /// Brightness and the two colours.
    pub planes: [Vec<f32>; 3],
    /// How much the three change from one pixel to the next, everywhere, and the middle value of that: the grain that is left.
    pub slope: Vec<f32>,
    grain: f64,
}

const SIZE: f64 = 320.0;
/// Letters of a page that fills the picture are closed with this radius.
const CLOSE: usize = 3;
const SIGMA: f64 = 1.2;

impl Tones {
    pub fn of(img: &Image) -> Self {
        let scale = round(img.long_side() as f64 / SIZE).max(1.0) as usize;
        let (w, h) = (img.width / scale, img.height / scale);
        let n = w * h;
        let mut sums = vec![[0u32; 3]; n];
        for (y, to) in sums.chunks_exact_mut(w).enumerate() {
            for row in img.px[y * scale * img.width..(y + 1) * scale * img.width].chunks_exact(img.width) {
                for (sum, block) in to.iter_mut().zip(row.chunks_exact(scale)) {
                    for &p in block {
                        *sum = [sum[0] + red(p), sum[1] + green(p), sum[2] + blue(p)];
                    }
                }
            }
        }
        let all = (scale * scale) as u32;
        let [r, g, b] = [0, 1, 2].map(|c| {
            let plane: Vec<u8> = sums.iter().map(|s| (s[c] / all) as u8).collect();
            let closed = erode(&dilate(&plane, w, CLOSE, CLOSE), w, CLOSE, CLOSE);
            fast_gaussian_blur(&floats(&closed), w, h, SIGMA)
        });
        let mut planes = [vec![0f32; n], vec![0f32; n], vec![0f32; n]];
        for i in 0..n {
            let (r, g, b) = (r[i] as f64, g[i] as f64, b[i] as f64);
            planes[0][i] = (0.3 * r + 0.59 * g + 0.11 * b) as f32;
            planes[1][i] = (1.05 * (r - g)) as f32;
            planes[2][i] = (1.05 * (0.5 * (r + g) - b)) as f32;
        }
        let mut slope = vec![0f32; n];
        for y in 0..h {
            let (up, down) = (if y > 0 { w } else { 0 }, if y < h - 1 { w } else { 0 });
            for x in 0..w {
                let i = y * w + x;
                let (left, right) = (usize::from(x > 0), usize::from(x < w - 1));
                let mut s = 0f64;
                for p in &planes {
                    let dx = p[i + right] as f64 - p[i - left] as f64;
                    let dy = p[i + down] as f64 - p[i - up] as f64;
                    s += dx * dx + dy * dy;
                }
                slope[i] = s.sqrt() as f32;
            }
        }
        let mut some: Vec<f32> = slope.iter().copied().step_by(7).collect();
        sort::floats(&mut some);
        let grain = some.get(some.len() / 2).map_or(0.0, |&v| v as f64);
        Self { w, h, scale, planes, slope, grain }
    }

    /// The three tones of a pixel.
    #[inline(always)]
    pub fn at(&self, i: usize) -> [f64; 3] {
        [self.planes[0][i] as f64, self.planes[1][i] as f64, self.planes[2][i] as f64]
    }

    /// How different two pixels are, as a share of what a clear edge shows: 0 for grain, 1 for the edge of a sheet.
    #[inline(always)]
    pub fn edge(&self, p: usize, q: usize) -> f64 {
        let (p, q) = (self.at(p), self.at(q));
        let [y, u, v] = [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
        let from = 2.5 + self.grain;
        let share = ((y * y + u * u + v * v).sqrt() - from) / (8.5 + self.grain);
        clamp(share, 0.0, 1.0)
    }

    /// The pixel at (x, y), None outside the picture.
    #[inline(always)]
    pub fn pixel(&self, x: f64, y: f64) -> Option<usize> {
        crate::geometry::pixel_at(x, y, self.w, self.h)
    }
}
