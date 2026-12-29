//! Fringe-free colour: R − Y and B − Y averaged over 3 × 3 pixels weighted by darkness. The colour fringes that a camera gives to
//! black text have opposite signs on the two sides of a stroke and cancel out; real coloured ink (stamps, pens, highlights, photos)
//! keeps its colour.
use std::sync::LazyLock;

use crate::num::{blue, clamp, red, round};
use crate::rows::Ring;

/// Values by the magnitude of the colour, |R − Y| + |B − Y|.
pub type Ramp = [i32; 512];

/// 0 up to `from` (paper tint, noise, fringes), smoothly rising to `most` at `to`.
pub fn ramp(from: f64, to: f64, most: f64) -> Ramp {
    std::array::from_fn(|m| {
        let t = clamp((m as f64 - from) / (to - from).max(1.0), 0.0, 1.0);
        round(t * t * (3.0 - 2.0 * t) * most) as i32
    })
}

struct Tables {
    /// Weight of a pixel in the average by its luma: 1 (paper) … 17 (black).
    weight: [u8; 256],
    /// 65536 ÷ sum of nine weights.
    reciprocal: [i32; 9 * 17 + 1],
    /// How far colour follows the extra contrast (32 + value): less where that is extreme, it would be noise.
    follow: [i32; 256],
    /// How far a colour of this magnitude can be strengthened (32 = not at all) before it leaves the scale.
    room: Ramp,
}

static TABLES: LazyLock<Tables> = LazyLock::new(|| Tables {
    weight: std::array::from_fn(|y| round((271 - y) as f64 / 16.0) as u8),
    reciprocal: std::array::from_fn(|i| round(65536.0 / i.max(1) as f64) as i32),
    follow: std::array::from_fn(|b| 32 + (b as i32).min(176 - round(0.8 * (b as f64 - 176.0).max(0.0)) as i32)),
    room: std::array::from_fn(|m| ((32 * 255) / m.max(1) as i32).clamp(32, 32 + 255)),
});

/// Luma at which coloured ink is as deep as it needs to be: darker, and nobody sees its colour.
const DEEP: i32 = 75;

/// Weights, and weighted colours, of the last rows of a page: weight · (R − Y) in the low half and weight · (B − Y) in the high one.
/// (Nine of them fit in 16 bits: pure blue is the extreme, 9 · 15 · 226 < 2¹⁵.)
pub struct Chroma {
    weight: Ring<u8>,
    sum: Ring<i32>,
    /// Sums of three rows by column.
    weights: Vec<u32>,
    sums: Vec<i32>,
}

/// What `Chroma::paint` works on, for the columns of one part of a row.
pub struct Paint<'a> {
    pub px: &'a [u32],
    /// Luma of the page, the same with the extra contrast, and the one to print.
    pub luma: &'a [u8],
    pub contrasted: &'a [u8],
    pub tone: &'a [u8],
    /// Extra contrast, × (1 + value / 32): real colour grows with it.
    pub boost: &'a [u8],
    /// Share of the colour taken back (0 … 255: none … all).
    pub tame: &'a [u8],
}

impl Chroma {
    pub fn new(rows: usize, width: usize, height: usize) -> Self {
        Self {
            weight: Ring::new(rows, width, height),
            sum: Ring::new(rows, width, height),
            weights: vec![0; width + 2],
            sums: vec![0; width + 2],
        }
    }

    /// Takes in columns from … to − 1 of row y.
    pub fn load(&mut self, y: usize, from: isize, to: isize, px: &[u32], luma: &[u8]) {
        let t = &*TABLES;
        let (weights, sums) = (self.weight.row_mut(y as isize, from, to), self.sum.row_mut(y as isize, from, to));
        for (((w, s), &p), &l) in weights.iter_mut().zip(sums).zip(px).zip(luma) {
            *w = t.weight[l as usize];
            let l = l as i32;
            *s = (*w as i32).wrapping_mul(((blue(p) as i32 - l) << 16) + (red(p) as i32 - l));
        }
    }

    /// `load` where a lamp's reflection has blown out the paper (see `look::Glare`): its colour, which grows with the darkness of the
    /// ink, is taken off. `cast_red`, `cast_blue`: 128 + 128 × share.
    #[allow(clippy::too_many_arguments)]
    pub fn load_under_glare(&mut self, y: usize, from: isize, to: isize, px: &[u32], luma: &[u8], cast_red: &[u8], cast_blue: &[u8]) {
        let t = &*TABLES;
        let (weights, sums) = (self.weight.row_mut(y as isize, from, to), self.sum.row_mut(y as isize, from, to));
        for (i, (w, s)) in weights.iter_mut().zip(sums).enumerate() {
            let (p, l) = (px[i], luma[i] as i32);
            let dr = red(p) as i32 - l - (((255 - l) * (cast_red[i] as i32 - 128)) >> 7);
            let db = blue(p) as i32 - l - (((255 - l) * (cast_blue[i] as i32 - 128)) >> 7);
            *w = t.weight[l as usize];
            *s = (*w as i32).wrapping_mul((db.clamp(-226, 226) << 16) + dr.clamp(-226, 226));
        }
    }

    /// Repeats the first or the last column of a row where a part of it reaches them.
    pub fn pad(&mut self, y: usize, a: usize, b: usize) {
        self.weight.pad(y, a, b);
        self.sum.pad(y, a, b);
    }

    /// Adds up the rows y − 1, y, y + 1 for columns a − 1 … b.
    fn columns(&mut self, y: usize, a: usize, b: usize) {
        let (y, from, to) = (y as isize, a as isize - 1, b as isize + 1);
        let n = b - a + 2;
        let w = [y - 1, y, y + 1].map(|y| &self.weight.row(y, from, to)[..n]);
        for (x, o) in self.weights[..n].iter_mut().enumerate() {
            *o = w[0][x] as u32 + w[1][x] as u32 + w[2][x] as u32;
        }
        let s = [y - 1, y, y + 1].map(|y| &self.sum.row(y, from, to)[..n]);
        for (x, o) in self.sums[..n].iter_mut().enumerate() {
            *o = s[0][x].wrapping_add(s[1][x]).wrapping_add(s[2][x]);
        }
    }

    /// The mean colour around a column (after `columns`): R − Y and B − Y.
    #[inline(always)]
    fn mean(w: &[u32], s: &[i32], x: usize, t: &Tables) -> (i32, i32) {
        let c = s[x].wrapping_add(s[x + 1]).wrapping_add(s[x + 2]);
        let k = t.reciprocal[((w[x] + w[x + 1] + w[x + 2]) as usize).min(9 * 17)];
        let low = c as i16 as i32;
        (low.wrapping_mul(k).wrapping_add(32768) >> 16, (c.wrapping_sub(low) >> 16).wrapping_mul(k).wrapping_add(32768) >> 16)
    }

    /// Colour on top of the luma to print, for columns a … b − 1 of row y: × `gain` (8.8 fixed point, by magnitude). `vivid` (8.8, by
    /// magnitude) = share of its own luma that coloured ink keeps: a curve that blackens text would turn red seals and blue signatures
    /// almost black, too. That luma is the one with the extra contrast; but no darker than `DEEP`, unless the ink itself is. Yellow and
    /// orange, which are light by nature, keep more of it.
    pub fn paint(&mut self, y: usize, a: usize, b: usize, from: &Paint, gain: &Ramp, vivid: &Ramp, out: &mut [u32]) {
        self.columns(y, a, b);
        let t = &*TABLES;
        let n = b - a;
        let (w, s) = (&self.weights[..n + 2], &self.sums[..n + 2]);
        let Paint { px, luma, contrasted, tone, boost, tame } = from;
        let (px, luma, contrasted, tone, boost, tame, out) =
            (&px[..n], &luma[..n], &contrasted[..n], &tone[..n], &boost[..n], &tame[..n], &mut out[..n]);
        let level = |v: i32| v.clamp(0, 255) as u32;
        for x in 0..n {
            let (dr, db) = Self::mean(w, s, x, t);
            let m = dr.abs() + db.abs();
            let i = (m as usize).min(511);
            let more = t.follow[boost[x] as usize].min(t.room[i]);
            let g = (((gain[i] * more) >> 5) * (256 - tame[x] as i32)) >> 8;
            let cr = (dr * g) >> 8;
            let cb = (db * g) >> 8;
            let warm = (-db - (dr.abs() >> 1)).max(0); // yellow, orange: brown or black when they get darker
            let own = (luma[x] as i32).min((contrasted[x] as i32).max(DEEP + warm));
            let v = vivid[(((m * more) >> 5) as usize).min(511)];
            let y = tone[x] as i32 + (((own - tone[x] as i32) * (v + ((v * warm) >> 7)).min(256)) >> 8);
            // G from Y = 0.299 R + 0.587 G + 0.114 B: G = Y − (0.509 cr + 0.194 cb)
            let cg = -((130 * cr + 50 * cb) >> 8);
            let lowest = cr.min(cb).min(cg);
            let [r, g, b] = if y + lowest < 0 {
                // Dark ink: a channel cut off at 0 would change its hue (dark green to a pure green).
                let k = (y << 12) as f64 / -lowest as f64;
                [cr, cg, cb].map(|c| level(y + ((c as f64 * k) as i32 >> 12)))
            } else {
                [cr, cg, cb].map(|c| level(y + c))
            };
            out[x] = (px[x] & 0xff00_0000) | (b << 16) | (g << 8) | r;
        }
    }

    /// `table` at the magnitude of the colour of columns a … b − 1 of row y.
    pub fn strength(&mut self, y: usize, a: usize, b: usize, table: &Ramp, out: &mut [u8]) {
        self.columns(y, a, b);
        let t = &*TABLES;
        let (w, s) = (&self.weights[..b - a + 2], &self.sums[..b - a + 2]);
        for (x, o) in out[..b - a].iter_mut().enumerate() {
            let (dr, db) = Self::mean(w, s, x, t);
            *o = table[((dr.abs() + db.abs()) as usize).min(511)] as u8;
        }
    }
}

/// Magnitude of the colour (0 … 255) of every pixel of a small picture, without fringes.
pub fn magnitude(px: &[u32], luma: &[u8], w: usize, h: usize) -> Vec<u8> {
    let table: Ramp = std::array::from_fn(|m| m.min(255) as i32);
    let mut chroma = Chroma::new(4, w, h);
    let load = |chroma: &mut Chroma, y: usize| {
        let (p, l) = (&px[y * w..(y + 1) * w], &luma[y * w..(y + 1) * w]);
        chroma.load(y, 0, w as isize, p, l);
        chroma.pad(y, 0, w);
    };
    let mut out = vec![0u8; w * h];
    load(&mut chroma, 0);
    for (y, row) in out.chunks_exact_mut(w).enumerate() {
        if y + 1 < h {
            load(&mut chroma, y + 1);
        }
        chroma.strength(y, 0, w, &table, row);
    }
    out
}
