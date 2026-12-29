//! Tone looks (lighten, enhance, colour, grey, photocopy …) rendered row by row, and only where the page has something on it: blank
//! cells (see `sparse`) are printed as plain white; everything expensive — dividing by the paper, sharpening, colour — runs on the
//! parts of the rows with the others. A dozen rows in a ring hold all intermediate results: nothing but the output is allocated at
//! full size, and the work stays in the cache, which matters more on a phone than the arithmetic.
use crate::bars::Bars;
use crate::chroma::{Chroma, Paint, ramp};
use crate::curves::Curve;
use crate::divide::Divider;
use crate::image::Image;
use crate::num::{blue, clamp, green, int, luma, red, round};
use crate::plane::{Upsampler, box_down, floats, gauss_from_boxes};
use crate::rows::{PAD, Ring, Spans, darkest, lightest};
use crate::sparse::{SparsePage, Work, find_work};

pub type Rgb = [f64; 3];

pub struct Look<'a> {
    /// Output luma for each luma of the (sharpened) page divided by its paper.
    pub tone: Curve,
    /// Saturation of real colours; 0 = grey.
    pub saturation: f64,
    /// Magnitude of the colour, |R − Y| + |B − Y|, that fades out (paper tint, noise, fringes) … is fully kept.
    pub gate: [f64; 2],
    /// Share of their own luma that strongly coloured pixels keep (0 … 1; 0: all follow the curve).
    pub vivid: f64,
    /// Extra contrast to the paper per cell of the model: darkness beyond `still[value]` × (1 + value / 32), before everything else.
    pub contrast: Option<(&'a [u8], &'a Curve)>,
    /// "Clarity": local contrast over a large radius (σ ≈ 1.5 % of the page), 0 = none.
    pub clarity: f64,
    /// Bars of one colour: clarity leaves them as even as they are.
    pub bars: Option<&'a Bars>,
    pub sharpen: Option<Sharpen>,
    /// Cells no darker than this and without tint are blank paper, printed as `tone[255]`.
    pub white: i32,
    pub pictures: Option<Pictures<'a>>,
}

/// Unsharp mask on the luma, kept to the local range ± `overshoot` (no halos).
#[derive(Clone, Copy)]
pub struct Sharpen {
    pub amount: f64,
    pub sigma: f64,
    pub threshold: f64,
    pub overshoot: f64,
}

/// Pictures (weight per cell of the model) get a tone curve of their own and only a share of the sharpening.
pub struct Pictures<'a> {
    pub weights: &'a [u8],
    pub tone: Curve,
    pub sharpen: f64,
    /// Saturation of their own (None: the page's), so that faces keep their colour.
    pub saturation: Option<f64>,
}

/// Magnitude from which a colour begins to keep its own luma … and has all of its share of it (`Look::vivid`).
const VIVID: [f64; 2] = [24.0, 80.0];

/// What a look makes of an even colour.
pub fn printed(rgb: Rgb, tone: &Curve, saturation: f64, vivid: f64) -> Rgb {
    let y = luma(rgb[0], rgb[1], rgb[2]);
    let red = (rgb[0] - y).abs();
    let blue = rgb[2] - y;
    // (as in `Chroma::paint`)
    let own = (ramp(VIVID[0], VIVID[1], 256.0 * vivid)[round(red + blue.abs()) as usize] as f64 / 256.0)
        * (1.0 + (-blue - red / 2.0).max(0.0) / 128.0);
    let t = tone[round(y) as usize] as f64;
    let light = t + (y - t) * own.min(1.0);
    rgb.map(|v| clamp(light + (v - y) * saturation, 0.0, 255.0))
}

const OPAQUE: u32 = 0xff00_0000;
const GREY: u32 = 0x01_0101;

/// A look that is just a curve per channel (natural colours, no sharpening).
pub fn render_levels(p: &SparsePage, curve: &Curve, white: i32) -> Image {
    let (w, h) = (p.img.width, p.img.height);
    let active = find_work(p, white, 0).active;
    let mut divider = Divider::new(&p.img, &p.gain);
    let mut out = vec![OPAQUE | (curve[255] as u32 * GREY); w * h];
    let mut y0 = 0;
    for (cy, &y1) in p.model.cells.row_end.iter().enumerate() {
        for y in y0..y1 {
            for &(a, b) in active.of(cy) {
                if y == y0 || y % divider.group == 0 {
                    divider.prepare(y, a, b);
                }
                let row = &mut out[y * w + a..y * w + b];
                divider.pixels(y, a, row);
                for v in row {
                    let of = |v: u32| curve[v as usize] as u32;
                    *v = (*v & OPAQUE) | (of(blue(*v)) << 16) | (of(green(*v)) << 8) | of(red(*v));
                }
            }
        }
        y0 = y1;
    }
    Image::new(w, h, out)
}

/// From this level on a channel of the photo counts as clipped.
const CLIPPED: f32 = 248.0;

/// The colour a lamp's reflection gives to black ink. It adds light to paper and ink alike; where that overflows a channel of the
/// paper (red first, under a warm lamp), dividing by the paper leaves too much of this channel in the ink, and the extra contrast of
/// smart HD would turn the text golden. What the channel would have been follows from the others and the colour of the paper
/// elsewhere; where they all overflow nobody can tell, and the ink is printed grey.
struct Glare {
    red: Vec<u8>,
    blue: Vec<u8>,
    lost: Vec<u8>,
    /// Rows of cells with some of it.
    rows: Vec<bool>,
}

impl Glare {
    /// None when nothing is clipped where the contrast is raised.
    fn find(p: &SparsePage, contrast: &[u8]) -> Option<Self> {
        let model = &p.model;
        let [r, g, b] = &model.rgb;
        let clipped = |i: usize| r[i] >= CLIPPED || g[i] >= CLIPPED || b[i] >= CLIPPED;
        if !contrast.iter().enumerate().any(|(i, &v)| v > 0 && clipped(i)) {
            return None;
        }
        // the colour of the paper where the photo shows it whole
        let n = model.paper.len();
        let mut level = model.level;
        let (mut sum, mut count) = ([0f64; 3], 0usize);
        for i in 0..n {
            if model.paper[i] != 0 && !clipped(i) {
                sum[0] += r[i] as f64;
                sum[1] += g[i] as f64;
                sum[2] += b[i] as f64;
                count += 1;
            }
        }
        if count as f64 > 0.02 * n as f64 {
            level = sum.map(|s| s / count as f64);
        }
        // (white light overflows all channels at once: no cast, and what colour is left is the ink's)
        let (least, most) = (level[0].min(level[1]).min(level[2]), level[0].max(level[1]).max(level[2]));
        let tinted = clamp((1.0 - least / most - 0.03) / 0.04, 0.0, 1.0);
        let mut out = Self { red: vec![128; n], blue: vec![128; n], lost: vec![0; n], rows: vec![false; model.gh] };
        let cut = |v: f64, whole: f64| if v < CLIPPED as f64 { 1.0 } else { (whole / v).max(1.0) };
        for i in (0..n).filter(|&i| contrast[i] != 0) {
            if !clipped(i) {
                continue;
            }
            let v = [r[i] as f64, g[i] as f64, b[i] as f64];
            let over = [v[0] / level[0], v[1] / level[1], v[2] / level[2]];
            let f = over[0].max(over[1]).max(over[2]);
            let whole = [0, 1, 2].map(|c| cut(v[c], f * level[c]));
            let all = luma(whole[0], whole[1], whole[2]);
            let k = contrast[i] as f64 / 32.0;
            let cast = |c: f64| (128.0 + round(clamp(128.0 * k * (c - all), -127.0, 127.0))) as u8;
            out.red[i] = cast(whole[0]);
            out.blue[i] = cast(whole[2]);
            // (paper that is bright all over the page is no reflection, and ink that is still dark keeps its colour)
            let best = if f == over[0] {
                v[0]
            } else if f == over[1] {
                v[1]
            } else {
                v[2]
            };
            out.lost[i] = (255.0
                * tinted
                * clamp((best - 246.0) / 8.0, 0.0, 1.0)
                * clamp((f - 1.02) / 0.06, 0.0, 1.0)
                * clamp((k - 0.8) / 1.5, 0.0, 1.0)) as u8;
            if out.red[i] != 128 || out.blue[i] != 128 || out.lost[i] != 0 {
                out.rows[i / model.gw] = true;
            }
        }
        out.rows.contains(&true).then_some(out)
    }
}

/// `Glare` for the pixels of a page.
struct GlareRows<'a> {
    glare: &'a Glare,
    red: Upsampler<'a>,
    blue: Upsampler<'a>,
    lost: Upsampler<'a>,
    /// The cast of a row, by column.
    line: [Vec<u8>; 2],
    sy: f64,
}

impl<'a> GlareRows<'a> {
    fn new(glare: &'a Glare, gw: usize, gh: usize, w: usize, h: usize) -> Self {
        let up = |plane: &'a [u8]| Upsampler::new(plane, gw, gh, w, h);
        Self {
            glare,
            red: up(&glare.red),
            blue: up(&glare.blue),
            lost: up(&glare.lost),
            line: [vec![0; w], vec![0; w]],
            sy: gh as f64 / h as f64,
        }
    }
    fn within(&self, y: usize) -> bool {
        let j = ((y as f64 + 0.5) * self.sy - 0.5).max(0.0) as usize;
        let rows = &self.glare.rows;
        rows[j] || rows[(j + 1).min(rows.len() - 1)]
    }
    /// The cast of a row by column, up to date for a … b − 1; None when there is none in this row.
    fn row(&mut self, y: usize, a: usize, b: usize) -> Option<&[Vec<u8>; 2]> {
        if !self.within(y) {
            return None;
        }
        self.red.row(y, a, &mut self.line[0][a..b]);
        self.blue.row(y, a, &mut self.line[1][a..b]);
        Some(&self.line)
    }
    /// Share of the colour (0 … 255) that is beyond repair; false when there is none in this row.
    fn fade(&mut self, y: usize, a: usize, out: &mut [u8]) -> bool {
        self.within(y) && self.lost.row(y, a, out)
    }
}

/// Rows kept: at least twice the largest radius and two.
const RING: usize = 16;

/// The last rows of a page: divided by the paper, their luma, and the luma with local contrast.
struct Rows<'a> {
    row_end: &'a [usize],
    need: &'a Spans,
    colour_need: &'a Spans,
    divider: Divider<'a>,
    px: Ring<u32>,
    luma: Ring<u8>,
    contrasted: Option<Ring<u8>>,
    contrast: Option<(Upsampler<'a>, &'a Curve)>,
    boost: Vec<u8>,
    clarity: Option<Clarity>,
    chroma: Option<Chroma>,
    glare: Option<GlareRows<'a>>,
    /// Rows 0 … loaded − 1 are here (the last `RING` of them); the row of cells of the next one.
    loaded: usize,
    cell: usize,
}

impl Rows<'_> {
    /// The luma that is sharpened and printed.
    fn shown(&self) -> &Ring<u8> {
        self.contrasted.as_ref().unwrap_or(&self.luma)
    }

    fn load(&mut self) {
        let y = self.loaded;
        self.loaded += 1;
        let new_cell = y == self.row_end[self.cell];
        self.cell += usize::from(new_cell);
        let fresh = new_cell || y.is_multiple_of(self.divider.group);
        let r = y as isize;
        for &(a, b) in self.need.of(self.cell) {
            let (from, to) = (a as isize, b as isize);
            if fresh {
                self.divider.prepare(y, a, b);
            }
            self.divider.row(y, a, self.px.row_mut(r, from, to), self.luma.row_mut(r, from, to));
            if let Some(rows) = &mut self.contrasted {
                let z = rows.row_mut(r, from, to);
                z.copy_from_slice(self.luma.row(r, from, to));
                if let Some((up, still)) = &mut self.contrast {
                    let boost = &mut self.boost[a..b];
                    if up.row(y, a, boost) {
                        for (z, &k) in z.iter_mut().zip(boost.iter()) {
                            let s = still[k as usize] as i32;
                            let d = 255 - s - *z as i32;
                            if d > 0 {
                                *z = (255 - (s + ((d * (32 + k as i32)) >> 5)).min(255)) as u8;
                            }
                        }
                    }
                }
                if let Some(c) = &self.clarity {
                    c.row(y, a, z);
                }
                rows.pad(y, a, b);
            }
            self.px.pad(y, a, b);
            self.luma.pad(y, a, b);
        }
        let Some(chroma) = &mut self.chroma else { return };
        for &(a, b) in self.colour_need.of(self.cell) {
            let (from, to) = (a as isize, b as isize);
            let (px, luma) = (self.px.row(r, from, to), self.luma.row(r, from, to));
            match self.glare.as_mut().and_then(|g| g.row(y, a, b)) {
                Some([red, blue]) => chroma.load_under_glare(y, from, to, px, luma, &red[a..b], &blue[a..b]),
                None => chroma.load(y, from, to, px, luma),
            }
            chroma.pad(y, a, b);
        }
    }
}

/// Renders a look (see above).
pub fn render(p: &SparsePage, look: &Look) -> Image {
    let (w, h) = (p.img.width, p.img.height);
    let (gw, gh) = (p.model.gw, p.model.gh);
    let same: Curve = std::array::from_fn(|v| v as u8);
    let mut usm = look.sharpen.map(|s| Sharpener::new(s, if look.pictures.is_some() { &same } else { &look.tone }, w));
    let reach = usm.as_ref().map_or(1, |u| u.reach);
    let Work { active, need, coloured, colour_need } = find_work(p, look.white, reach);

    let contrast = look.contrast.filter(|(cells, _)| cells.iter().any(|&v| v > 0));
    let clarity = (look.clarity > 0.0).then(|| Clarity::new(p, look.clarity, look.bars));
    let coloured_ink = look.saturation > 0.0;
    let glare = contrast.filter(|_| coloured_ink).and_then(|(cells, _)| Glare::find(p, cells));
    let mut rows = Rows {
        row_end: &p.model.cells.row_end,
        need: &need,
        colour_need: &colour_need,
        divider: Divider::new(&p.img, &p.gain),
        px: Ring::new(RING, w, h),
        luma: Ring::new(RING, w, h),
        contrasted: (contrast.is_some() || clarity.is_some()).then(|| Ring::new(RING, w, h)),
        contrast: contrast.map(|(cells, still)| (Upsampler::new(cells, gw, gh, w, h), still)),
        boost: vec![0; w],
        clarity,
        chroma: coloured_ink.then(|| Chroma::new(RING, w, h)),
        glare: glare.as_ref().map(|g| GlareRows::new(g, gw, gh, w, h)),
        loaded: 0,
        cell: 0,
    };
    // (on a photographed screen the paper itself is as colourful as its pattern: that much fades out as well)
    let pattern = p.model.pattern;
    let gain = ramp(look.gate[0] + pattern, look.gate[1] + pattern, 256.0 * look.saturation);
    let vivid = ramp(VIVID[0], VIVID[1], 256.0 * look.vivid);
    // share of the page's saturation taken back in pictures
    let own = look.pictures.as_ref().and_then(|q| q.saturation);
    let calm = own.map_or(0, |s| round(256.0 * clamp(1.0 - s / look.saturation.max(0.01), 0.0, 1.0)) as u32);
    let mut pictures = look.pictures.as_ref().map(|q| (q, Upsampler::new(q.weights, gw, gh, w, h)));
    let mut weights = vec![0u8; w];
    let mut boost = vec![0u8; w]; // (stays 0 without extra contrast)
    let mut tame = vec![0u8; w];
    let mut gone = vec![0u8; w];
    let mut line = vec![0u8; w]; // output luma of the current row
    let mut out = vec![OPAQUE | (look.tone[255] as u32 * GREY); w * h];
    let mut y0 = 0;
    for (cy, &y1) in p.model.cells.row_end.iter().enumerate() {
        for y in y0..y1 {
            if active.of(cy).is_empty() {
                break;
            }
            while rows.loaded < h && rows.loaded <= y + reach {
                rows.load();
            }
            let r = y as isize;
            let out = &mut out[y * w..(y + 1) * w];
            for &(a, b) in active.of(cy) {
                let (from, to) = (a as isize, b as isize);
                let shown = rows.shown();
                let line = &mut line[a..b];
                match &mut usm {
                    Some(usm) => usm.row(shown, r, from, to, line),
                    None => {
                        let tone = if look.pictures.is_some() { &same } else { &look.tone };
                        line.iter_mut().zip(shown.row(r, from, to)).for_each(|(t, &z)| *t = tone[z as usize]);
                    }
                }
                if let Some((q, up)) = &mut pictures {
                    let weights = &mut weights[a..b];
                    if up.row(y, a, weights) {
                        picture_tone(shown.row(r, from, to), weights, &look.tone, q, line);
                    } else {
                        line.iter_mut().for_each(|t| *t = look.tone[*t as usize]);
                    }
                    if calm > 0 {
                        tame[a..b].iter_mut().zip(weights.iter()).for_each(|(t, &k)| *t = ((k as u32 * calm) >> 8) as u8);
                    }
                }
                for ((o, &p), &t) in out[a..b].iter_mut().zip(rows.px.row(r, from, to)).zip(line.iter()) {
                    *o = (p & OPAQUE) | (t as u32 * GREY);
                }
            }
            for &(a, b) in if coloured_ink { coloured.of(cy) } else { &[] } {
                let (from, to) = (a as isize, b as isize);
                if let Some((up, _)) = &mut rows.contrast {
                    up.row(y, a, &mut boost[a..b]);
                }
                let faded = rows.glare.as_mut().is_some_and(|g| g.fade(y, a, &mut gone[a..b]));
                if faded {
                    tame[a..b].iter_mut().zip(&gone[a..b]).for_each(|(t, g)| *t = (*t).max(*g));
                }
                let shown = rows.contrasted.as_ref().filter(|_| rows.contrast.is_some()).unwrap_or(&rows.luma);
                let paint = Paint {
                    px: rows.px.row(r, from, to),
                    luma: rows.luma.row(r, from, to),
                    contrasted: shown.row(r, from, to),
                    tone: &line[a..b],
                    boost: &boost[a..b],
                    tame: &tame[a..b],
                };
                if let Some(chroma) = &mut rows.chroma {
                    chroma.paint(y, a, b, &paint, &gain, &vivid, &mut out[a..b]);
                }
                if faded && calm == 0 {
                    tame[a..b].fill(0);
                }
            }
        }
        y0 = y1;
    }
    Image::new(w, h, out)
}

/// Blends the page's and the pictures' tone by the weight of the pictures; `line` holds the sharpened luma, `shown` that before it.
fn picture_tone(shown: &[u8], weights: &[u8], page: &Curve, q: &Pictures, line: &mut [u8]) {
    let soft = round(256.0 * (1.0 - q.sharpen)) as i32;
    for ((t, &z), &weight) in line.iter_mut().zip(shown).zip(weights) {
        let k = weight as i32 * 257; // 0 … 65535
        let own = *t as i32;
        // the share of the unsharpened luma follows the weight, too
        let v = (own + (((z as i32 - own) * ((k * soft) >> 8) + 32768) >> 16)) as usize & 255;
        let level = page[v] as i32;
        *t = (level + (((q.tone[v] as i32 - level) * k + 32768) >> 16)) as u8;
    }
}

/// Local contrast: Y + amount · (Y − low-pass Y), the low-pass made from the cells' mean luma on a grid of ≈ 320 and interpolated
/// linearly over 16 pixels (it is far smoother than that).
struct Clarity {
    low: Vec<f32>,
    lw: usize,
    lh: usize,
    amount: i32,
    sx: f64,
    sy: f64,
}

impl Clarity {
    fn new(p: &SparsePage, amount: f64, bars: Option<&Bars>) -> Self {
        let (gw, gh) = (p.model.gw, p.model.gh);
        let f = round(gw.max(gh) as f64 / 320.0).max(1.0) as usize;
        let (small, lw, lh) = box_down(&p.luma, gw, gh, f);
        let mut low = gauss_from_boxes(&floats(&small), lw, lh, 0.015 * lw.max(lh) as f64);
        if let Some(Bars { w, h, level }) = bars {
            // (otherwise the light page around a bar would make its rim darker than its middle)
            let mut ground = vec![0u8; lw * lh];
            for (y, row) in level.chunks_exact(*w).enumerate() {
                let to = ((y as f64 + 0.5) * lh as f64 / *h as f64) as usize * lw;
                for (x, &v) in row.iter().enumerate().filter(|(_, v)| **v != 0) {
                    ground[to + ((x as f64 + 0.5) * lw as f64 / *w as f64) as usize] = v;
                }
            }
            low.iter_mut().zip(&ground).filter(|(_, g)| **g != 0).for_each(|(l, &g)| *l = g as f32);
        }
        let f = f as f64;
        Self {
            low,
            lw,
            lh,
            amount: round(amount * 256.0) as i32,
            sx: gw as f64 / p.img.width as f64 / f,
            sy: gh as f64 / p.img.height as f64 / f,
        }
    }

    /// Columns from `a` on of row y, in place.
    fn row(&self, y: usize, a: usize, line: &mut [u8]) {
        let v = clamp((y as f64 + 0.5) * self.sy - 0.5, 0.0, self.lh as f64 - 1.0);
        let j = v as usize;
        let top = &self.low[j * self.lw..][..self.lw];
        let low = &self.low[(j + 1).min(self.lh - 1) * self.lw..][..self.lw];
        let f = v - j as f64;
        let at = |x: usize| {
            let u = clamp((x as f64 + 0.5) * self.sx - 0.5, 0.0, self.lw as f64 - 1.0);
            let i = u as usize;
            let between = |i: usize| top[i] as f64 + (low[i] as f64 - top[i] as f64) * f;
            let (p, q) = (between(i), between((i + 1).min(self.lw - 1)));
            256.0 * (p + (q - p) * (u - i as f64)) // 8 fractional bits
        };
        let mut l = at(a);
        for (k, part) in line.chunks_mut(16).enumerate() {
            let next = at(a + 16 * (k + 1));
            let d = int((next - l) / 16.0);
            let mut acc = int(l);
            for z in part {
                let v = *z as i32;
                *z = (v + ((self.amount * ((v << 8) - acc) + 32768) >> 16)).clamp(0, 255) as u8;
                acc += d;
            }
            l = next;
        }
    }
}

/// Unsharp mask with soft coring (noise below the threshold is left alone), kept to the local minimum and maximum ± overshoot,
/// followed by the tone curve. The blur (5, 7 or 9 samples, the closest to σ) runs down the columns, then along the row.
struct Sharpener {
    /// Rows and columns looked at on each side; the same for the local range.
    reach: usize,
    window: usize,
    kernel: [u16; 5],
    core: [i32; 511],
    /// The tone curve for −64 … 319.
    finish: [u8; 384],
    overshoot: i32,
    sum: Vec<u16>,
    blur: Vec<u8>,
    low: Vec<u8>,
    high: Vec<u8>,
}

/// Weights for offsets 0, ±1, … (both sides together 256) up to a σ: σ = 0.8, then binomials: 1, 1.22, 1.41.
const KERNELS: [(f64, usize, [u16; 5]); 4] =
    [(0.85, 2, [128, 58, 6, 0, 0]), (1.11, 2, [96, 64, 16, 0, 0]), (1.32, 3, [80, 60, 24, 4, 0]), (f64::INFINITY, 4, [70, 56, 28, 8, 1])];

impl Sharpener {
    fn new(o: Sharpen, tone: &Curve, w: usize) -> Self {
        let (_, reach, kernel) = *KERNELS.iter().find(|k| o.sigma < k.0).unwrap_or(&KERNELS[3]);
        // round(d · smoothstep(t, 2t, |d|) · amount) for d = −255 … 255
        let core = std::array::from_fn(|i| {
            let d = i as f64 - 255.0;
            let s = if o.threshold > 0.0 { clamp((d.abs() - o.threshold) / o.threshold, 0.0, 1.0) } else { 1.0 };
            round(d * s * s * (3.0 - 2.0 * s) * o.amount) as i32
        });
        let finish = std::array::from_fn(|i| tone[(i as i32 - 64).clamp(0, 255) as usize]);
        let line = || vec![0u8; w + 2 * PAD];
        Self {
            reach,
            window: if o.sigma <= 1.0 { 1 } else { 2 },
            kernel,
            core,
            finish,
            overshoot: round(o.overshoot) as i32,
            sum: vec![0; w + 2 * PAD],
            blur: line(),
            low: line(),
            high: line(),
        }
    }

    /// Sharpened columns a … b − 1 of row y through the tone curve.
    fn row(&mut self, rows: &Ring<u8>, y: isize, a: isize, b: isize, out: &mut [u8]) {
        match self.reach {
            2 => self.blurred::<5>(rows, y, a, b),
            3 => self.blurred::<7>(rows, y, a, b),
            _ => self.blurred::<9>(rows, y, a, b),
        }
        if self.window == 1 {
            self.range::<3>(rows, y, a, b)
        } else {
            self.range::<5>(rows, y, a, b)
        }
        let n = out.len();
        let (v, blur, low, high) = (&rows.row(y, a, b)[..n], &self.blur[..n], &self.low[..n], &self.high[..n]);
        for x in 0..n {
            let own = v[x] as i32;
            let sharp = own + self.core[(own - blur[x] as i32 + 255) as usize];
            let kept = sharp.max(low[x] as i32 - self.overshoot).min(high[x] as i32 + self.overshoot);
            out[x] = self.finish[((kept + 64) as usize).min(383)];
        }
    }

    fn blurred<const N: usize>(&mut self, rows: &Ring<u8>, y: isize, a: isize, b: isize) {
        let r = N / 2;
        let k: [u16; N] = std::array::from_fn(|j| self.kernel[j.abs_diff(r)]);
        let n = (b - a) as usize;
        let from: [&[u8]; N] = std::array::from_fn(|j| &rows.row(y + j as isize - r as isize, a - r as isize, b + r as isize)[..n + 2 * r]);
        for (x, s) in self.sum[..n + 2 * r].iter_mut().enumerate() {
            let mut sum = 0;
            for j in 0..N {
                sum += k[j] * from[j][x] as u16;
            }
            *s = sum;
        }
        let from: [&[u16]; N] = std::array::from_fn(|j| &self.sum[j..j + n]);
        for (x, o) in self.blur[..n].iter_mut().enumerate() {
            let mut sum = 32768;
            for j in 0..N {
                sum += k[j] as u32 * from[j][x] as u32;
            }
            *o = (sum >> 16) as u8;
        }
    }

    /// Darkest and lightest of N × N pixels.
    fn range<const N: usize>(&mut self, rows: &Ring<u8>, y: isize, a: isize, b: isize) {
        let r = N as isize / 2;
        let n = (b - a) as usize;
        let from: [&[u8]; N] = std::array::from_fn(|j| rows.row(y + j as isize - r, a - r, b + r));
        let whole = n + 2 * r as usize;
        let (low, high) = (&mut self.low[..whole], &mut self.high[..whole]);
        darkest(from, low);
        lightest(from, high);
        for x in 0..n {
            low[x] = low[x..x + N].iter().fold(255, |a, v| a.min(*v));
            high[x] = high[x..x + N].iter().fold(0, |a, v| a.max(*v));
        }
    }
}
