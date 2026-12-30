//! What the pattern of a photographed screen adds to a page, found window by window.
//!
//! The pixels of a screen beat with those of the camera. Seen over a whole page the pattern is curved, over 64 px it is a handful of plane
//! waves: three to six sharp peaks in the spectrum. Which peaks are the pattern's shows in the colour: the red, green and blue strips of a
//! screen beat with different phases. (Where a camera has already smoothed the colour away, or the pattern is that of the pixel rows, which
//! have none: sharp peaks of the luma.)
//!
//! Print has a rhythm as well, that of its letters and lines, and coloured print has it in the colour too. So the pattern is looked for on
//! the bare ground alone: in every window the pixels near its commonest brightness count, all others are left out, and what the waves lose by
//! the gaps is made up for. Then the pattern is taken off everything, print included, in proportion to its light: black letters send none,
//! and so carry none of the pattern.
//!
//! Overlapping windows (√Hann, half a window apart: together they add up to the page again), a Fourier transform of each, two planes in one;
//! what the bins of the pattern and their neighbours have more than the bins around them, back. Periods above ≈ 18 px are too few waves to a
//! window: those are looked for on a small copy of the ground.
use std::f64::consts::PI;

use crate::fourier::{Fourier, Tile, tile, transpose};
use crate::num::{hypot, round};
use crate::sort;

const N: usize = 64;
const HOP: usize = N / 2;
/// Bins u = 0 … 32 of the half plane; the rest follows from the symmetry of a real picture's spectrum.
const U: usize = N / 2 + 1;
const BINS: usize = N * U;

/// Smallest amplitude of a pattern, in levels: of its colour, and of a pattern without one.
const COLOUR: f64 = 1.5;
const PLAIN: f64 = 1.2;
/// Smallest share of bare ground in a window from which its waves are worked out in full.
const BARE: f64 = 0.3;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum What {
    /// The luma of a page at its full size, periods up to ≈ 18 px. Also tells where the ground is bare.
    Fine,
    /// The luma of a small copy, periods from 6 px of the copy on.
    Slow,
    /// Both planes are colour, and the pattern of both is worked out, whatever its period.
    Colour,
}

#[derive(Default)]
pub struct Pattern {
    /// What the pattern adds to the planes, in levels, where the ground is bare (the second one for `Colour` only).
    pub a: Vec<f32>,
    pub b: Vec<f32>,
    /// 1 where the ground is bare, 0 on print; and how light the ground is there or around (`Fine` only).
    pub bare: Vec<f32>,
    pub light: Vec<f32>,
}

struct Tables {
    fourier: Fourier<N>,
    window: [f64; N],
    /// One over the sum of a window; and from |bin|² to the square of a wave's amplitude, in levels².
    open: f64,
    levels: f64,
    /// Distance of a bin from zero.
    radius: Vec<f32>,
}

impl Tables {
    fn new() -> Self {
        let window: [f64; N] = std::array::from_fn(|i| libm::sin((PI * (i as f64 + 0.5)) / N as f64));
        let sum = window.iter().fold(0.0, |s, w| s + w);
        let open = 1.0 / (sum * sum);
        let far = |v: usize| if v > N / 2 { v as f64 - N as f64 } else { v as f64 };
        let radius = (0..BINS).map(|k| hypot((k % U) as f64, far(k / U)) as f32).collect();
        Self { fourier: Fourier::default(), window, open, levels: (2.0 * open) * (2.0 * open), radius }
    }
}

/// Place of bin (v, u) in the half plane, whichever half it lies in.
fn bin(v: i32, u: i32) -> usize {
    let wrapped = |k: i32| k.rem_euclid(N as i32) as usize;
    if u < 0 || u >= U as i32 { wrapped(-v) * U + wrapped(-u) } else { wrapped(v) * U + u as usize }
}

/// Outer and inner half width of the frame of bins that tells how strong a bin would be without the pattern.
const OUTER: usize = 6;
const INNER: usize = 3;
const EXT: usize = U + 2 * OUTER;

/// For every bin of a half plane of powers: the mean of the logarithms (base 2) in the frame around it. The exponent of a float with its
/// mantissa behind it is a logarithm, exact to a tenth: good enough for a level.
struct Around {
    /// Sums of the outer and the inner stretch of a row around each bin.
    wide: Vec<[f32; U]>,
    slim: Vec<[f32; U]>,
    level: Vec<f32>,
}

impl Around {
    fn new() -> Self {
        Self { wide: vec![[0.0; U]; N], slim: vec![[0.0; U]; N], level: vec![0.0; BINS] }
    }

    fn of(&mut self, p: &[f32]) -> &[f32] {
        let rows = p[..BINS].as_chunks::<U>().0;
        let log = |v: f32| ((v as f64 + 1e-4) as f32).to_bits() as i32 as f32;
        for v in 0..N {
            let (own, mirror) = (&rows[v], &rows[(N - v) & (N - 1)]);
            let mut ext = [0f32; EXT];
            for u in 0..U {
                ext[OUTER + u] = log(own[u]);
            }
            for u in 1..=OUTER {
                ext[OUTER - u] = log(mirror[u]);
                ext[OUTER + U - 1 + u] = log(mirror[U - 1 - u]);
            }
            // (whole numbers all of them, so the order of adding does not matter)
            let mut a = ext[..2 * OUTER + 1].iter().fold(0.0, |s, &v| s + v as f64);
            let mut b = ext[OUTER - INNER..OUTER + INNER + 1].iter().fold(0.0, |s, &v| s + v as f64);
            let (wide, slim) = (&mut self.wide[v], &mut self.slim[v]);
            for u in 0..U {
                wide[u] = a as f32;
                slim[u] = b as f32;
                if u + 1 < U {
                    a += ext[u + 2 * OUTER + 1] as f64 - ext[u] as f64;
                    b += ext[u + OUTER + INNER + 1] as f64 - ext[u + OUTER - INNER] as f64;
                }
            }
        }
        const FRAME: f64 = 1.0 / ((2 * OUTER + 1) * (2 * OUTER + 1) - (2 * INNER + 1) * (2 * INNER + 1)) as f64;
        const K: f64 = FRAME / (1 << 23) as f64;
        let (mut a, mut b) = ([0f64; U], [0f64; U]);
        let add = |sum: &mut [f64; U], row: &[f32; U]| sum.iter_mut().zip(row).for_each(|(s, &v)| *s += v as f64);
        for d in 0..=2 * OUTER {
            add(&mut a, &self.wide[(N + d - OUTER) & (N - 1)]);
        }
        for d in 0..=2 * INNER {
            add(&mut b, &self.slim[(N + d - INNER) & (N - 1)]);
        }
        for (v, level) in self.level.as_chunks_mut::<U>().0.iter_mut().enumerate() {
            for u in 0..U {
                level[u] = ((a[u] - b[u]) * K - 127.0) as f32;
            }
            let step = |sum: &mut [f64; U], rows: &[[f32; U]], reach: usize| {
                let (on, off) = (&rows[(v + reach + 1) & (N - 1)], &rows[(N + v - reach) & (N - 1)]);
                for u in 0..U {
                    sum[u] += on[u] as f64 - off[u] as f64;
                }
            };
            step(&mut a, &self.wide, OUTER);
            step(&mut b, &self.slim, INNER);
        }
        &self.level
    }
}

/// The ground of a window: the pixels whose brightness and colour differ from these by no more than `dy` and `dc`.
#[derive(Clone, Copy, Default)]
struct Ground {
    y: f64,
    dy: f64,
    c: f64,
    dc: f64,
}

impl Ground {
    /// The commonest brightness of a window (`y`, luma), how far the pattern swings around it — a narrow dark line in it swings further to one
    /// side than to the other: the larger one counts — and the same for its colour (`c`).
    fn of(y: &Tile<N>, c: &Tile<N>) -> Self {
        let mut hist = [0i32; 256];
        for &v in y.as_flattened() {
            hist[if v <= 0.0 {
                0
            } else if v >= 255.0 {
                255
            } else {
                (v + 0.5) as usize
            }] += 1;
        }
        // the 33 levels with most pixels …
        let mut sum: i32 = hist[..=16].iter().sum();
        let (mut most, mut mode) = (sum, 0);
        for v in 1..256 {
            if v + 16 < 256 {
                sum += hist[v + 16];
            }
            if v >= 17 {
                sum -= hist[v - 17];
            }
            if sum > most {
                (most, mode) = (sum, v);
            }
        }
        // … and how those that are nearly as light are spread
        let lo = (round(0.68 * mode as f64) - 4.0).max(0.0) as usize;
        let hi = (round(1.32 * mode as f64) + 4.0).min(255.0) as usize;
        let n = hist[lo..=hi].iter().sum::<i32>() as f64;
        let at = |share: f64| -> f64 {
            let (mut v, mut t) = (lo, hist[lo]);
            while (t as f64) < share * n && v < hi {
                v += 1;
                t += hist[v];
            }
            v as f64
        };
        let mid = at(0.5);
        let mut dy = (0.42 * mid + 4.0).min(2.0 * (at(0.85) - mid).max(mid - at(0.15)) + 6.0);
        // (next to nothing beyond: the troughs of the pattern itself, or too little print to mislead)
        let beyond: i32 = (0..256).filter(|&v| (v as f64 - mid).abs() > dy).map(|v| hist[v]).sum();
        if (beyond as f64) < 0.03 * (N * N) as f64 {
            dy = 256.0;
        }
        let near = || y.as_flattened().iter().zip(c.as_flattened()).filter(|(y, _)| (**y - mid).abs() <= dy).map(|(_, c)| *c);
        let (m, count) = near().fold((0.0, 0.0), |(m, k), c| (m + c, k + 1.0));
        let count = f64::max(1.0, count);
        let m = m / count;
        let d = near().fold(0.0, |d, c| d + (c - m).abs());
        Self { y: mid, dy, c: m, dc: (3.0 * d) / count + 6.0 }
    }

    #[inline(always)]
    fn has(&self, y: f64, c: f64) -> bool {
        (y - self.y).abs() <= self.dy && (c - self.c).abs() <= self.dc
    }
}

/// One plane of a row of windows: its spectra and their powers.
struct Side {
    re: Vec<f32>,
    im: Vec<f32>,
    power: Vec<f32>,
}

struct Row {
    a: Side,
    b: Side,
    /// Share of bare ground in each window.
    bare: Vec<f64>,
    ground: Vec<Ground>,
}

/// Works through the windows of two planes.
struct Search<'a> {
    a: &'a [f32],
    b: &'a [f32],
    w: usize,
    h: usize,
    what: What,
    share: Option<&'a [f32]>,
    /// Windows across.
    nx: usize,
    /// Pixels under the windows, side by side: the page goes on beyond its edges as in a mirror.
    px: Vec<usize>,
    py: Vec<usize>,
    t: Tables,
    re: Tile<N>,
    im: Tile<N>,
    weight: Tile<N>,
    around: Around,
    found: Vec<bool>,
    part: Vec<f32>,
}

/// The pattern in the plane `a`; `b`, a plane of colour, helps to find it. On a small copy `share` says how much of each pixel is ground.
pub fn screen_pattern(a: &[f32], b: &[f32], w: usize, h: usize, what: What, share: Option<&[f32]>) -> Pattern {
    let (nx, ny) = (w.div_ceil(HOP) + 1, h.div_ceil(HOP) + 1);
    let mirrored = |n: usize| -> Vec<usize> {
        (0..n + 3 * HOP)
            .map(|i| {
                let x = (i as i64 - HOP as i64).rem_euclid(2 * n as i64) as usize;
                if x < n { x } else { 2 * n - 1 - x }
            })
            .collect()
    };
    let mut s = Search {
        a,
        b,
        w,
        h,
        what,
        share,
        nx,
        px: mirrored(w),
        py: mirrored(h),
        t: Tables::new(),
        re: tile(),
        im: tile(),
        weight: tile(),
        around: Around::new(),
        found: vec![false; BINS],
        part: vec![0.0; BINS],
    };
    let (both, fine) = (what == What::Colour, what == What::Fine);
    let plane = |needed: bool| vec![0f32; if needed { w * h } else { 0 }];
    let mut out = Pattern { a: plane(true), b: plane(both), bare: plane(fine), light: plane(fine) };
    let empty = || {
        let side = || Side { re: vec![0.0; nx * BINS], im: vec![0.0; nx * BINS], power: vec![0.0; nx * BINS] };
        Row { a: side(), b: side(), bare: vec![0.0; nx], ground: vec![Ground::default(); nx] }
    };
    // three rows of windows in turn: the one before, this one, the next one
    let mut rows = [empty(), empty(), empty()];
    s.load(&mut rows[0], 0);
    let (mut colour, mut plain) = (vec![0f32; nx * BINS], vec![0f32; if fine { nx * BINS } else { 0 }]);
    let mut column = vec![0f32; nx * BINS];
    for j in 0..ny {
        if j + 1 < ny {
            s.load(&mut rows[(j + 1) % 3], j + 1);
        }
        let near: Vec<&Row> = (j.saturating_sub(1)..=(j + 1).min(ny - 1)).map(|j| &rows[j % 3]).collect();
        pool(&near.iter().map(|r| &r.b.power[..]).collect::<Vec<_>>(), nx, &mut column, &mut colour);
        if fine {
            pool(&near.iter().map(|r| &r.a.power[..]).collect::<Vec<_>>(), nx, &mut column, &mut plain);
        }
        let row = &rows[j % 3];
        for i in (0..nx).step_by(if both { 1 } else { 2 }) {
            // two real planes come back at once, one as the real and one as the imaginary part: both colours, or two windows
            let first = s.judge(&row.a.power, &colour, &plain, i);
            let mut second = false;
            if first {
                s.clear();
                s.put(&row.a, i, false);
                if both {
                    s.put(&row.b, i, true);
                }
            }
            if !both && i + 1 < nx {
                second = s.judge(&row.a.power, &colour, &plain, i + 1);
                if second {
                    if !first {
                        s.clear();
                    }
                    s.put(&row.a, i + 1, true);
                }
            }
            if first || second {
                s.back();
                if first {
                    s.take(&s.re, row.bare[i], i, j, &mut out.a);
                }
                if both {
                    s.take(&s.im, row.bare[i], i, j, &mut out.b);
                } else if second {
                    s.take(&s.im, row.bare[i + 1], i + 1, j, &mut out.a);
                }
            }
        }
        if fine {
            for i in 0..nx {
                s.tell(&row.ground[i], i, j, &mut out);
            }
        }
    }
    out
}

/// The mean of every window and those next to it (3 × 3; at the edges fewer).
fn pool(rows: &[&[f32]], nx: usize, column: &mut [f32], to: &mut [f32]) {
    column.copy_from_slice(rows[0]);
    for row in &rows[1..] {
        column.iter_mut().zip(*row).for_each(|(c, v)| *c += v);
    }
    let columns = column.as_chunks::<BINS>().0;
    for (i, to) in to.as_chunks_mut::<BINS>().0.iter_mut().enumerate() {
        let near = &columns[i.saturating_sub(1)..(i + 2).min(nx)];
        let f = 1.0 / (near.len() * rows.len()) as f64;
        match near {
            [a] => to.iter_mut().zip(a).for_each(|(t, &a)| *t = (a as f64 * f) as f32),
            [a, b] => to.iter_mut().zip(a).zip(b).for_each(|((t, &a), &b)| *t = ((a as f64 + b as f64) * f) as f32),
            [a, b, c] => {
                to.iter_mut().zip(a).zip(b).zip(c).for_each(|(((t, &a), &b), &c)| *t = ((a as f64 + b as f64 + c as f64) * f) as f32)
            }
            _ => unreachable!(),
        }
    }
}

impl Search<'_> {
    /// Row j of the windows, there …
    fn load(&mut self, row: &mut Row, j: usize) {
        let Self { t, re, im, weight, .. } = self;
        let both = self.what == What::Colour;
        for i in 0..self.nx {
            let columns: &[usize; N] = self.px[i * HOP..][..N].try_into().unwrap();
            for y in 0..N {
                let line = self.py[j * HOP + y] * self.w;
                let (a, b) = (&self.a[line..][..self.w], &self.b[line..][..self.w]);
                for (x, &q) in columns.iter().enumerate() {
                    re[x][y] = a[q] as f64;
                    im[x][y] = b[q] as f64;
                }
                if let Some(share) = self.share {
                    let share = &share[line..][..self.w];
                    for (x, &q) in columns.iter().enumerate() {
                        weight[x][y] = share[q] as f64;
                    }
                }
            }
            if self.share.is_none() {
                let g = Ground::of(re, im);
                row.ground[i] = g;
                for x in 0..N {
                    for y in 0..N {
                        weight[x][y] = if g.has(re[x][y], im[x][y]) { 1.0 } else { 0.0 };
                    }
                }
            }
            let (mut ma, mut mb, mut n, mut open) = (0.0, 0.0, 0.0, 0.0);
            for x in 0..N {
                let wx = t.window[x];
                for y in 0..N {
                    let w = weight[x][y];
                    ma += w * re[x][y];
                    mb += w * im[x][y];
                    n += w;
                    open += w * wx * t.window[y];
                }
            }
            let n = if n != 0.0 { n } else { 1.0 };
            ma /= n;
            mb /= n;
            row.bare[i] = (open * t.open) as f32 as f64;
            for x in 0..N {
                let wx = t.window[x];
                for y in 0..N {
                    let f = wx * t.window[y] * weight[x][y];
                    re[x][y] = (re[x][y] - ma) * f;
                    im[x][y] = (im[x][y] - mb) * f;
                }
            }
            t.fourier.forward(re, im);
            transpose(re);
            transpose(im);
            t.fourier.forward(re, im);
            let at = &t.fourier.row;
            let o = i * BINS;
            for v in 0..N {
                let (rp, ip) = (&re[at[v]], &im[at[v]]);
                let below = at[(N - v) & (N - 1)];
                let (rm, im) = (&re[below], &im[below]);
                let from = o + v * U;
                let [are, aim, apower, bre, bim, bpower] =
                    [&mut row.a.re, &mut row.a.im, &mut row.a.power, &mut row.b.re, &mut row.b.im, &mut row.b.power]
                        .map(|plane| <&mut [f32; U]>::try_from(&mut plane[from..from + U]).unwrap());
                for u in 0..U {
                    let (p, m) = (at[u] & (N - 1), at[(N - u) & (N - 1)] & (N - 1));
                    let (ar, ai) = (0.5 * (rp[p] + rm[m]), 0.5 * (ip[p] - im[m]));
                    let (br, bi) = (0.5 * (ip[p] + im[m]), 0.5 * (rm[m] - rp[p]));
                    let pa = t.levels * (ar * ar + ai * ai);
                    let pb = t.levels * (br * br + bi * bi);
                    are[u] = ar as f32;
                    aim[u] = ai as f32;
                    bre[u] = br as f32;
                    bim[u] = bi as f32;
                    apower[u] = if both { pa + pb } else { pa } as f32;
                    bpower[u] = if both { pa + pb } else { pb } as f32;
                }
            }
        }
    }

    /// … how much of every bin of window i is the pattern's (`part`), as the windows around have it in common; false: nothing …
    fn judge(&mut self, own: &[f32], colour: &[f32], plain: &[f32], i: usize) -> bool {
        // Bins nearer to zero than `first` or beyond `last` are not looked at, those nearer than `keep` never changed.
        let (first, last, keep) = match self.what {
            What::Fine => (3.5, N as f64, 2.5),
            What::Slow => (1.5, N as f64 / 6.0, 1.0),
            What::Colour => (1.5, N as f64, 1.0),
        };
        let window = i * BINS..(i + 1) * BINS;
        let (radius, found) = (&self.t.radius, &mut self.found);
        let mut any = false;
        let colour = &colour[window.clone()];
        found.fill(false);
        if colour.iter().any(|&p| p as f64 > COLOUR * COLOUR) {
            let level = self.around.of(colour);
            for k in 0..BINS {
                let (p, r) = (colour[k] as f64, radius[k] as f64);
                if p > COLOUR * COLOUR && r >= first && r <= last && libm::log2(p) > level[k] as f64 + 2.0 {
                    found[k] = true;
                    any = true;
                }
            }
        }
        if self.what == What::Fine {
            let plain = &plain[window.clone()];
            if plain.iter().any(|&p| p as f64 > PLAIN * PLAIN) {
                let level = self.around.of(plain);
                for k in 0..BINS {
                    let (p, r) = (plain[k] as f64, radius[k] as f64);
                    if p <= PLAIN * PLAIN || found[k] || r < first || libm::log2(p) <= level[k] as f64 + 3.0 {
                        continue;
                    }
                    // edges (of a table, of a picture) make a ridge along both axes: a pattern there is fine, and stands out from it
                    let (v, u) = (k / U, k % U);
                    let flat = v.min(N - v) < 2;
                    if flat || u < 2 {
                        if r < 8.0 {
                            continue;
                        }
                        let (v, u) = (v as i32, u as i32);
                        let ridge = (3..=6).fold(0.0, |sum, d| {
                            let [a, b] = if flat { [bin(v, u - d), bin(v, u + d)] } else { [bin(v - d, u), bin(v + d, u)] };
                            sum + (plain[a] as f64 + plain[b] as f64)
                        });
                        if p <= ridge {
                            continue; // (eight times the mean of the eight)
                        }
                    }
                    found[k] = true;
                    any = true;
                }
            }
        }
        if !any {
            return false;
        }
        // those and their neighbours
        let rows = found.as_chunks::<U>().0;
        let beside: Vec<[bool; U]> = (0..N)
            .map(|v| {
                let (row, mirror) = (&rows[v], &rows[(N - v) & (N - 1)]);
                std::array::from_fn(|u| {
                    row[u] | if u > 0 { row[u - 1] } else { mirror[1] } | if u + 1 < U { row[u + 1] } else { mirror[U - 2] }
                })
            })
            .collect();
        let own = &own[window];
        let level = self.around.of(own);
        for v in 0..N {
            let (above, below) = (&beside[(v + N - 1) & (N - 1)], &beside[(v + 1) & (N - 1)]);
            for u in 0..U {
                let k = v * U + u;
                self.part[k] = 0.0;
                if !(above[u] | beside[v][u] | below[u]) || (radius[k] as f64) < keep {
                    continue;
                }
                let calm = (libm::pow(2.0, level[k] as f64) + 0.02).sqrt();
                let is = (own[k] as f64).sqrt();
                if is > calm {
                    self.part[k] = (1.0 - calm / is) as f32;
                }
            }
        }
        true
    }

    fn clear(&mut self) {
        self.re.as_flattened_mut().fill(0.0);
        self.im.as_flattened_mut().fill(0.0);
    }

    /// … and back again: this part of window i as the real, or as the imaginary (`second`) one of what `back` transforms.
    fn put(&mut self, s: &Side, i: usize, second: bool) {
        let at = &self.t.fourier.row;
        let o = i * BINS;
        for v in 0..N {
            for u in 0..U {
                let k = v * U + u;
                let g = self.part[k] as f64;
                if g == 0.0 {
                    continue;
                }
                let (r, t) = (s.re[o + k] as f64 * g, s.im[o + k] as f64 * g);
                let (row, column) = (at[v], at[u]);
                self.re[row][column] += if second { -t } else { r };
                self.im[row][column] += if second { r } else { t };
                if u == 0 || u == U - 1 {
                    continue; // (the mirror of these is in the half plane itself)
                }
                let (row, column) = (at[(N - v) & (N - 1)], at[N - u]);
                self.re[row][column] += if second { t } else { r };
                self.im[row][column] += if second { r } else { -t };
            }
        }
    }

    fn back(&mut self) {
        let Self { t, re, im, .. } = self;
        t.fourier.backward(re, im);
        transpose(re);
        transpose(im);
        t.fourier.backward(re, im);
    }

    /// The part of window (i, j) that lies on the page, row by row: rows and columns of the window, and where on the page they begin.
    fn rows(&self, i: usize, j: usize) -> impl Iterator<Item = (usize, std::ops::Range<usize>, usize)> {
        let (left, top) = ((i as i64 - 1) * HOP as i64, (j as i64 - 1) * HOP as i64);
        let (w, h) = (self.w as i64, self.h as i64);
        let columns = (-left).max(0) as usize..(w - left).clamp(0, N as i64) as usize;
        (0..N).filter_map(move |y| {
            let yy = top + y as i64;
            (yy >= 0 && yy < h && !columns.is_empty()).then(|| (y, columns.clone(), (yy * w + left + columns.start as i64) as usize))
        })
    }

    /// Adds what came back for window (i, j) to a plane; the gaps in its ground had made it weaker.
    fn take(&self, from: &Tile<N>, bare: f64, i: usize, j: usize, to: &mut [f32]) {
        let f = 1.0 / ((N * N) as f64 * f64::max(BARE, bare));
        for (y, columns, q) in self.rows(i, j) {
            let wy = self.t.window[y];
            for (x, to) in columns.zip(&mut to[q..]) {
                *to = (*to as f64 + wy * self.t.window[x] * f * from[x][y]) as f32;
            }
        }
    }

    /// What window (i, j) takes for bare ground.
    fn tell(&self, g: &Ground, i: usize, j: usize, out: &mut Pattern) {
        for (y, columns, q) in self.rows(i, j) {
            let wy = self.t.window[y];
            for (x, q) in columns.zip(q..) {
                let w = wy * self.t.window[x];
                let w = w * w;
                out.light[q] = (out.light[q] as f64 + w * g.y) as f32;
                if g.has(self.a[q] as f64, self.b[q] as f64) {
                    out.bare[q] = (out.bare[q] as f64 + w) as f32;
                }
            }
        }
    }
}

/// How strong the grain of a plane is where nothing is printed: the deviation from a plane surface (light falls off, slow bands pass) in the
/// calmer third of its 8 × 8 blocks.
fn grain_of(a: &[f32], w: usize, h: usize) -> f64 {
    const B: usize = 8;
    let n = (B * B) as f64;
    let spread = (n * (n - 1.0)) / 12.0; // Σ (x − mean)² over the block
    let mut all: Vec<f64> = Vec::new();
    for y0 in (0..(h + 1).saturating_sub(B)).step_by(3 * B) {
        for x0 in (0..(w + 1).saturating_sub(B)).step_by(3 * B) {
            let (mut s, mut q, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
            for y in 0..B {
                for (x, &v) in a[(y0 + y) * w + x0..][..B].iter().enumerate() {
                    let v = v as f64;
                    s += v;
                    q += v * v;
                    sx += v * (x as f64 - 3.5);
                    sy += v * (y as f64 - 3.5);
                }
            }
            all.push((q - (s * s) / n - (sx * sx + sy * sy) / spread) / (n - 3.0));
        }
    }
    sort::numbers(&mut all);
    all.get((all.len() as f64 * 0.3) as usize).map_or(0.0, |v| v.max(0.0).sqrt())
}

/// Smooths the grain that the pattern leaves behind: every pixel becomes the mean of those around it that differ from it by no more than
/// grain does (a bilateral filter, along the rows and then down the columns), so strokes keep their edges. In place.
pub fn without_grain(a: &mut [f32], w: usize, h: usize) {
    let grain = grain_of(a, w, h);
    let r = round(w.max(h) as f64 / 800.0).clamp(1.0, 4.0) as usize;
    let reach = 2.0 * f64::max(1.0, grain);
    let bell = |t: f64| libm::exp(-0.5 * (t * t)) as f32;
    // weights by difference, in quarters of a level
    let by_level: [f32; 1024] = std::array::from_fn(|d| bell(d as f64 / 4.0 / reach));
    let by_place: Vec<f64> = (0..=r).map(|d| bell(d as f64 / (0.7 * r as f64)) as f64).collect();
    let add = |(s, n): (f64, f64), c: f64, v: f32, w: f64| {
        let v = v as f64;
        let k = w * by_level[((v - c).abs() * 4.0).min(1023.0) as usize & 1023] as f64;
        (s + k * v, n + k)
    };
    // along the rows
    let mut t = Vec::with_capacity(w * h);
    for row in a.chunks_exact(w) {
        for (x, &own) in row.iter().enumerate() {
            let c = own as f64;
            let mut sum = (c, 1.0);
            for d in 1..=r {
                if x >= d {
                    sum = add(sum, c, row[x - d], by_place[d]);
                }
                if x + d < w {
                    sum = add(sum, c, row[x + d], by_place[d]);
                }
            }
            t.push((sum.0 / sum.1) as f32);
        }
    }
    // down the columns
    for (y, to) in a.chunks_exact_mut(w).enumerate() {
        let own = &t[y * w..][..w];
        let near: Vec<(&[f32], f64)> = (1..=r)
            .flat_map(|d| [y.checked_sub(d), Some(y + d).filter(|&v| v < h)].map(|v| (v, by_place[d])))
            .filter_map(|(v, k)| v.map(|v| (&t[v * w..][..w], k)))
            .collect();
        for x in 0..w {
            let c = own[x] as f64;
            let sum = near.iter().fold((c, 1.0), |sum, &(row, k)| add(sum, c, row[x], k));
            to[x] = (sum.0 / sum.1) as f32;
        }
    }
}
