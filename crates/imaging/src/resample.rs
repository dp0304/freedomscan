//! Other sizes of pictures and planes.
use crate::image::Image;
use crate::morph::bytes;
use crate::num::{byte, green, round};

/// Resampling plan of one axis: output sample i is the weighted sum of the source samples `parts[start[i]..start[i + 1]]`.
/// Shrinking uses exact area coverage, enlarging is linear. Edges are repeated.
struct Axis {
    start: Vec<usize>,
    parts: Vec<(usize, f32)>,
}

fn plan(src: usize, dst: usize, from: f64, len: f64) -> Axis {
    let scale = len / dst as f64;
    let inside = |j: f64| if j < 0.0 { 0 } else { (j as usize).min(src - 1) };
    let mut start = Vec::with_capacity(dst + 1);
    let mut parts = Vec::new();
    let mut own: Vec<(usize, f64)> = Vec::new();
    for i in 0..dst {
        start.push(parts.len());
        own.clear();
        if scale > 1.0 {
            let a = from + i as f64 * scale;
            let b = a + scale;
            let mut sum = 0.0;
            let mut j = a.floor();
            while j < b.ceil() {
                let over = b.min(j + 1.0) - a.max(j);
                if over > 1e-9 {
                    match own.last_mut() {
                        Some(last) if last.0 == inside(j) => last.1 += over,
                        _ => own.push((inside(j), over)),
                    }
                    sum += over;
                }
                j += 1.0;
            }
            own.iter_mut().for_each(|p| p.1 /= sum);
        } else {
            let c = from + (i as f64 + 0.5) * scale - 0.5;
            let j = c.floor();
            let f = c - j;
            let (a, b) = (inside(j), inside(j + 1.0));
            if a == b || f < 1e-6 {
                own.push((if f > 1.0 - 1e-6 { b } else { a }, 1.0));
            } else {
                own.push((a, 1.0 - f));
                own.push((b, f));
            }
        }
        parts.extend(own.iter().map(|&(k, w)| (k, w as f32)));
    }
    start.push(parts.len());
    Axis { start, parts }
}

impl Axis {
    fn of(&self, i: usize) -> &[(usize, f32)] {
        &self.parts[self.start[i]..self.start[i + 1]]
    }
}

/// Another size: exact area averages when shrinking (no aliasing), bilinear when enlarging.
pub fn resize(img: &Image, width: usize, height: usize) -> Image {
    if (width, height) == (img.width, img.height) {
        return img.clone();
    }
    resample_rect(img, [0.0, 0.0, img.width as f64, img.height as f64], width, height)
}

/// The size with a long side of at most `side`.
pub fn fit(width: usize, height: usize, side: usize) -> (usize, usize) {
    let m = width.max(height);
    if m <= side {
        return (width, height);
    }
    let s = side as f64 / m as f64;
    let to = |v: usize| round(v as f64 * s).max(1.0) as usize;
    (to(width), to(height))
}

pub fn resize_to_fit(img: &Image, side: usize) -> Image {
    let (w, h) = fit(img.width, img.height, side);
    resize(img, w, h)
}

/// The rectangle [x, y, width, height], which may be fractional and reach beyond the picture (edges are repeated), as a
/// picture of its own. Transparent pictures are averaged with their alpha: no colour bleeds.
pub fn resample_rect(img: &Image, [sx, sy, sw, sh]: [f64; 4], width: usize, height: usize) -> Image {
    let opaque = img.is_opaque();
    let inside = sx >= 0.0 && sy >= 0.0 && sx + sw <= img.width as f64 && sy + sh <= img.height as f64;
    if opaque && inside && sw >= width as f64 && sh >= height as f64 {
        return shrink_opaque(img, [sx, sy, sw, sh], width, height);
    }
    let across = plan(img.width, width, sx, sw);
    let down = plan(img.height, height, sy, sh);
    let first = down.parts.iter().map(|p| p.0).min().unwrap_or(0);
    let last = down.parts.iter().map(|p| p.0).max().unwrap_or(0);
    let mut tmp = vec![[0f32; 4]; (last + 1 - first) * width];
    for (y, to) in (first..=last).zip(tmp.chunks_exact_mut(width)) {
        let row = &img.px[y * img.width..(y + 1) * img.width];
        for (i, t) in to.iter_mut().enumerate() {
            let mut sum = [0f64; 4];
            for &(x, k) in across.of(i) {
                let [r, g, b, a] = row[x].to_le_bytes().map(f64::from);
                if opaque {
                    let k = k as f64;
                    sum = [sum[0] + r * k, sum[1] + g * k, sum[2] + b * k, sum[3] + a * k];
                } else {
                    let k = a * k as f64;
                    sum = [sum[0] + r * k, sum[1] + g * k, sum[2] + b * k, sum[3] + k];
                }
            }
            *t = sum.map(|v| v as f32);
        }
    }
    let mut px = Vec::with_capacity(width * height);
    let mut acc = vec![[0f32; 4]; width];
    for j in 0..height {
        acc.fill([0.0; 4]);
        for &(y, k) in down.of(j) {
            for (a, t) in acc.iter_mut().zip(&tmp[(y - first) * width..]) {
                for c in 0..4 {
                    a[c] = (a[c] as f64 + t[c] as f64 * k as f64) as f32;
                }
            }
        }
        px.extend(acc.iter().map(|&[r, g, b, a]| {
            let v = if opaque {
                [r, g, b, a].map(f64::from)
            } else if a as f64 > 1e-3 {
                [r as f64 / a as f64, g as f64 / a as f64, b as f64 / a as f64, a as f64]
            } else {
                [0.0, 0.0, 0.0, a as f64]
            };
            u32::from_le_bytes(v.map(byte))
        }));
    }
    Image::new(width, height, px)
}

/// Exact area coverage of one axis when shrinking: first and last source sample, and their weights.
struct Cover {
    first: usize,
    last: usize,
    w_first: f64,
    w_last: f64,
}

fn coverage(n: usize, out: usize, start: f64, len: f64) -> Vec<Cover> {
    let scale = len / out as f64;
    (0..out)
        .map(|i| {
            let a = start + i as f64 * scale;
            let b = a + scale;
            let first = ((a + 1e-9).floor() as usize).min(n - 1);
            // the sample b falls into, unless b sits on its border
            let last = (((b - 1e-9).ceil() - 1.0) as usize).max(first).min(n - 1);
            if first == last {
                Cover { first, last, w_first: b - a, w_last: 0.0 }
            } else {
                Cover { first, last, w_first: (first + 1) as f64 - a, w_last: b - last as f64 }
            }
        })
        .collect()
}

/// `resample_rect` for the usual case, shrinking an opaque picture: the fully covered pixels of a cell are summed as
/// whole numbers, only its two rims are weighted.
fn shrink_opaque(img: &Image, [sx, sy, sw, sh]: [f64; 4], width: usize, height: usize) -> Image {
    let across = coverage(img.width, width, sx, sw);
    let down = coverage(img.height, height, sy, sh);
    let norm = (width as f64 / sw) * (height as f64 / sh);
    let mut px = Vec::with_capacity(width * height);
    let mut row = vec![[0f64; 4]; width];
    let mut have = usize::MAX;
    let mut acc = vec![[0f64; 4]; width];
    for to in &down {
        acc.fill([0.0; 4]);
        for y in to.first..=to.last {
            if have != y {
                sum_row(&img.px[y * img.width..(y + 1) * img.width], &across, &mut row);
                have = y;
            }
            let k = if y == to.first {
                to.w_first
            } else if y == to.last {
                to.w_last
            } else {
                1.0
            };
            for (a, r) in acc.iter_mut().zip(&row) {
                for c in 0..4 {
                    a[c] += r[c] * k;
                }
            }
        }
        px.extend(acc.iter().map(|a| u32::from_le_bytes(a.map(|v| byte(v * norm))) | 0xff00_0000));
    }
    Image::new(width, height, px)
}

fn sum_row(from: &[u32], across: &[Cover], row: &mut [[f64; 4]]) {
    for (cover, to) in across.iter().zip(row) {
        let k = cover.w_first;
        let mut sum = from[cover.first].to_le_bytes().map(|v| v as f64 * k);
        if cover.last > cover.first {
            let k = cover.w_last;
            let v = from[cover.last].to_le_bytes();
            for c in 0..4 {
                sum[c] += v[c] as f64 * k;
            }
            for part in from[cover.first + 1..cover.last].chunks(128) {
                let mut whole = [0u32; 4];
                for p in part {
                    let v = p.to_le_bytes();
                    for c in 0..4 {
                        whole[c] += v[c] as u32;
                    }
                }
                for c in 0..4 {
                    sum[c] += whole[c] as f64;
                }
            }
        }
        *to = sum;
    }
}

/// The source pixels behind each pixel of a block average.
#[derive(Clone, Debug)]
pub struct Cells {
    /// First source column / row after output column c / row r (cells are contiguous, at least 1 px each).
    pub col_end: Vec<usize>,
    pub row_end: Vec<usize>,
    /// Darkest green of each cell: thin dark or coloured strokes that the average hides.
    pub darkest: Vec<u8>,
}

/// Contiguous runs of source samples per output sample: run i ends before `ends[i]`.
fn run_ends(n: usize, out: usize) -> Vec<usize> {
    let mut ends = vec![0; out];
    for x in 0..n {
        ends[(((x as f64 + 0.5) * out as f64 / n as f64) as usize).min(out - 1)] = x + 1;
    }
    ends
}

/// Fast shrinking for analysis: averages of whole blocks, so that the longer side is at most `side`. Small pictures stay as they are.
pub fn fast_downscale(img: &Image, side: usize) -> Image {
    if img.long_side() <= side {
        return img.clone();
    }
    let (w, h) = fit(img.width, img.height, side);
    let (w, h) = (w.min(img.width), h.min(img.height));
    block_average(img, &run_ends(img.width, w), &run_ends(img.height, h), None)
}

/// `fast_downscale` that also tells what each pixel covers and its darkest green.
pub fn downscale_with_cells(img: &Image, side: usize) -> (Image, Cells) {
    let (w, h) = fit(img.width, img.height, side);
    let (w, h) = (w.min(img.width), h.min(img.height));
    let (col_end, row_end) = (run_ends(img.width, w), run_ends(img.height, h));
    if (w, h) == (img.width, img.height) {
        let darkest = img.px.iter().map(|&p| green(p) as u8).collect();
        return (img.clone(), Cells { col_end, row_end, darkest });
    }
    let mut darkest = vec![255u8; w * h];
    let small = block_average(img, &col_end, &row_end, Some(&mut darkest));
    (small, Cells { col_end, row_end, darkest })
}

fn block_average(img: &Image, col_end: &[usize], row_end: &[usize], mut darkest: Option<&mut [u8]>) -> Image {
    let (w, width) = (img.width, col_end.len());
    let mut px = Vec::with_capacity(width * row_end.len());
    let mut columns = Columns { rb: vec![0; w + 1], ga: vec![0; w + 1], low: vec![255; if darkest.is_some() { w } else { 0 }] };
    let mut sums = vec![[0u32; 4]; width];
    let mut means = Means(std::array::from_fn(|_| Vec::new()));
    let mut top = 0;
    for (r, &bottom) in row_end.iter().enumerate() {
        sums.fill([0; 4]);
        columns.low.fill(255);
        // so many rows that a cell of them holds 257 pixels at most: their sums fit in 16 bits
        let widest = col_end.iter().fold((0, 0), |(most, left), &right| (most.max(right - left), right)).0;
        for rows in img.px[top * w..bottom * w].chunks((257 / widest).max(1) * w) {
            columns.fill(rows);
            let mut left = 0;
            for (sum, &right) in sums.iter_mut().zip(col_end) {
                let mut from = left;
                while from < right {
                    let to = right.min(from + 257);
                    let (rb, ga) = columns.between(from, to);
                    *sum = [sum[0] + (rb & 0xffff), sum[1] + (ga & 0xffff), sum[2] + (rb >> 16), sum[3] + (ga >> 16)];
                    from = to;
                }
                left = right;
            }
        }
        let mut left = 0;
        for (sum, &right) in sums.iter().zip(col_end) {
            px.push(means.of(sum, (bottom - top) * (right - left)));
            left = right;
        }
        if let Some(d) = darkest.as_deref_mut() {
            let mut left = 0;
            for (d, &right) in d[r * width..].iter_mut().zip(col_end) {
                *d = columns.low[left..right].iter().fold(255, |a, &b| a.min(b)) as u8;
                left = right;
            }
        }
        top = bottom;
    }
    Image::new(width, row_end.len(), px)
}

/// The mean of up to 63 bytes, by their number and their sum.
struct Means([Vec<u8>; 64]);

impl Means {
    /// The mean colour of `n` pixels.
    #[inline(always)]
    fn of(&mut self, sum: &[u32; 4], n: usize) -> u32 {
        let Some(table) = self.0.get_mut(n) else {
            let inv = 1.0 / n as f64;
            return u32::from_le_bytes(sum.map(|v| byte(v as f64 * inv)));
        };
        if table.is_empty() {
            let inv = 1.0 / n as f64;
            *table = (0..=255 * n).map(|v| byte(v as f64 * inv)).collect();
        }
        u32::from_le_bytes(sum.map(|v| table[v as usize]))
    }
}

/// Sums of a few rows, over all columns up to each one: red and blue in the halves of one word, green and alpha in another. Words may
/// overflow, differences are right as long as they fit. And the darkest green of each column, if it is wanted.
struct Columns {
    rb: Vec<u32>,
    ga: Vec<u32>,
    low: Vec<u32>,
}

impl Columns {
    /// The sums of these rows; the darkest green goes on.
    fn fill(&mut self, rows: &[u32]) {
        let w = self.rb.len() - 1;
        self.rb.fill(0);
        self.ga.fill(0);
        let mut fours = rows.chunks_exact(4 * w);
        for four in &mut fours {
            self.add::<4>(four);
        }
        for row in fours.remainder().chunks_exact(w) {
            self.add::<1>(row);
        }
        let (mut rb, mut ga) = (0u32, 0u32);
        for (a, b) in self.rb.iter_mut().zip(&mut self.ga) {
            rb = rb.wrapping_add(*a);
            ga = ga.wrapping_add(*b);
            (*a, *b) = (rb, ga);
        }
    }

    fn add<const N: usize>(&mut self, rows: &[u32]) {
        const HALVES: u32 = 0x00ff_00ff;
        let w = self.rb.len() - 1;
        let rows: [&[u32]; N] = std::array::from_fn(|k| &rows[k * w..(k + 1) * w]);
        for (x, (rb, ga)) in self.rb[1..].iter_mut().zip(&mut self.ga[1..]).enumerate() {
            for row in rows {
                *rb += row[x] & HALVES;
                *ga += (row[x] >> 8) & HALVES;
            }
        }
        for (x, low) in self.low.iter_mut().enumerate() {
            for row in rows {
                *low = (*low).min((row[x] >> 8) & 255);
            }
        }
    }

    #[inline(always)]
    fn between(&self, from: usize, to: usize) -> (u32, u32) {
        (self.rb[to].wrapping_sub(self.rb[from]), self.ga[to].wrapping_sub(self.ga[from]))
    }
}

/// Average of a plane over the area of each cell (exact coverage).
pub fn resample_plane(src: &[f32], w: usize, h: usize, width: usize, height: usize) -> Vec<f32> {
    let across = plan(w, width, 0.0, w as f64);
    let down = plan(h, height, 0.0, h as f64);
    let mut tmp = Vec::with_capacity(h * width);
    for row in src.chunks_exact(w) {
        tmp.extend((0..width).map(|i| across.of(i).iter().fold(0.0, |sum, &(x, k)| sum + row[x] as f64 * k as f64) as f32));
    }
    let mut out = vec![0f32; width * height];
    for (j, to) in out.chunks_exact_mut(width).enumerate() {
        for &(y, k) in down.of(j) {
            for (o, t) in to.iter_mut().zip(&tmp[y * width..]) {
                *o = (*o as f64 + *t as f64 * k as f64) as f32;
            }
        }
    }
    out
}

/// Where the pixels of a finer grid lie on a coarser one: the two cells, and the share of the second.
#[derive(Clone, Copy, Debug)]
pub struct Between {
    pub a: usize,
    pub b: usize,
    pub f: f32,
}

/// Grids aligned by their areas.
pub fn between(coarse: usize, fine: usize) -> Vec<Between> {
    let scale = coarse as f64 / fine as f64;
    (0..fine)
        .map(|x| {
            let u = ((x as f64 + 0.5) * scale - 0.5).max(0.0).min(coarse as f64 - 1.0);
            let a = u as usize;
            Between { a, b: (a + 1).min(coarse - 1), f: (u - a as f64) as f32 }
        })
        .collect()
}

/// The same for one place, its share not rounded.
pub fn place_between(at: usize, coarse: usize, scale: f64) -> (usize, usize, f64) {
    let v = ((at as f64 + 0.5) * scale - 0.5).max(0.0).min(coarse as f64 - 1.0);
    let a = v as usize;
    (a, (a + 1).min(coarse - 1), v - a as f64)
}

/// A coarse plane (gw × gh) at w × h, bilinear.
pub fn upsample_plane(src: &[f32], gw: usize, gh: usize, w: usize, h: usize) -> Vec<f32> {
    let cols = between(gw, w);
    let mut out = Vec::with_capacity(w * h);
    let mut row = vec![0f32; gw];
    for y in 0..h {
        let (a, b, f) = place_between(y, gh, gh as f64 / h as f64);
        for ((r, p), q) in row.iter_mut().zip(&src[a * gw..]).zip(&src[b * gw..]) {
            *r = (*p as f64 * (1.0 - f) + *q as f64 * f) as f32;
        }
        out.extend(cols.iter().map(|c| (row[c.a] as f64 * (1.0 - c.f as f64) + row[c.b] as f64 * c.f as f64) as f32));
    }
    out
}

/// Clockwise by quarter turns.
pub fn rotate(img: &Image, turns: usize) -> Image {
    let (w, h) = (img.width, img.height);
    match turns % 4 {
        0 => img.clone(),
        2 => Image::new(w, h, img.px.iter().rev().copied().collect()),
        turns => {
            // in tiles: a whole column at a time would touch a new cache line with every pixel
            const TILE: usize = 32;
            let mut px = vec![0u32; w * h];
            for top in (0..h).step_by(TILE) {
                for left in (0..w).step_by(TILE) {
                    for y in top..(top + TILE).min(h) {
                        for x in left..(left + TILE).min(w) {
                            let to = if turns == 1 { x * h + h - 1 - y } else { (w - 1 - x) * h + y };
                            px[to] = img.px[y * w + x];
                        }
                    }
                }
            }
            Image::new(h, w, px)
        }
    }
}

/// The bytes of one channel.
pub fn channel(img: &Image, c: usize) -> Vec<u8> {
    bytes(&img.px).iter().skip(c).step_by(4).copied().collect()
}
