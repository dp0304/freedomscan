//! Printed colours that pass for paper: a box, a band or every other row of a table in a pale tint is as blank as paper and as
//! bright as paper in a worse light. What gives it away is its edge. Light changes gradually, or along a line that nobody has
//! printed; a printed colour ends from one cell of the grid to the next, nearly all around, and by the same step everywhere.
use crate::components::{Bounds, connected_runs};
use crate::num::{blue, green, red};
use crate::sort;

/// A change over two cells (share of the paper's level, in the channel that changes most) that is no shading.
const EDGE: f64 = 0.03;
/// With fewer cells where it changes so much nothing is printed as an area.
const FEW: usize = 24;
/// The smallest tint in cells, and the least length of the edge that it is judged by.
const LEAST: usize = 24;
const CONTACT: usize = 8;
/// Most cells from the inside of one area to that of the next, across the edge between them.
const REACH: usize = 8;
/// Share of the whole change that a printed edge makes within two cells, and the share of the edge that has to be like that.
const SHARP: f64 = 0.65;
const ALONG: f64 = 0.6;
/// What differs less from the paper is paper.
const PALE: f64 = 0.03;
/// Most that a printed edge is off a straight line, in cells.
const STRAIGHT: f64 = 0.8;

/// What an area sees across its edge: how often, how many edges there are sharp, sums of the logarithms of the colour ratios.
struct Beside {
    area: usize,
    n: usize,
    sharp: usize,
    log: [f64; 3],
}

struct Area {
    size: usize,
    bounds: Bounds,
    /// Places at its edge from where another area can be seen, …
    places: usize,
    /// … and those areas, in the order they were seen.
    beside: Vec<Beside>,
    /// Colour relative to the paper, once it is known.
    tint: Option<[f64; 3]>,
}

struct Grid<'a> {
    closed: &'a [u32],
    w: usize,
    h: usize,
    /// 1 / the level of the paper.
    k: [f64; 3],
}

impl Grid<'_> {
    /// The change of colour from one cell to another, in the channel that changes most.
    fn step(&self, i: usize, j: usize) -> f64 {
        let (p, q) = (self.closed[i], self.closed[j]);
        let r = red(p).abs_diff(red(q)) as f64 * self.k[0];
        let g = green(p).abs_diff(green(q)) as f64 * self.k[1];
        let b = blue(p).abs_diff(blue(q)) as f64 * self.k[2];
        r.max(g).max(b)
    }
}

/// Takes the printed areas out of the `paper` of a page (1 = paper; `closed` = its colours without the ink on it). Returns the cells
/// they had, None when there are none. `shadows`: cells of which it is known already that they are paper in the shadow.
pub fn drop_tints(closed: &[u32], paper: &mut [u8], w: usize, h: usize, level: [f64; 3], shadows: &[Vec<usize>]) -> Option<Vec<u8>> {
    let grid = Grid { closed, w, h, k: level.map(|v| 1.0 / v.max(1.0)) };
    let most = level.map(|v| (EDGE * v.max(1.0)).floor() as u32);
    let differ = |i: usize, j: usize| {
        let (p, q) = (closed[i], closed[j]);
        (red(p).abs_diff(red(q)) > most[0]) | (green(p).abs_diff(green(q)) > most[1]) | (blue(p).abs_diff(blue(q)) > most[2])
    };
    // Even paper …
    let mut even = vec![0u8; w * h];
    let mut edges = 0;
    let around = |x: usize, y: usize, i: usize| {
        (if x > 0 { i - 1 } else { i }, if x + 1 < w { i + 1 } else { i }, if y > 0 { i - w } else { i }, if y + 1 < h { i + w } else { i })
    };
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if paper[i] == 0 {
                continue;
            }
            let (left, right, up, down) = around(x, y, i);
            if (paper[left] & paper[right] != 0 && differ(left, right)) || (paper[up] & paper[down] != 0 && differ(up, down)) {
                edges += 1;
            } else {
                even[i] = 1;
            }
        }
    }
    if edges < FEW {
        return None;
    }
    // … a cell away from what is not: a gap in an edge makes no way through it.
    let mut core = vec![0u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let (left, right, up, down) = around(x, y, i);
            core[i] = even[i] & even[left] & even[right] & even[up] & even[down];
        }
    }
    let runs = connected_runs(&core, w, h, false);
    if runs.count < 2 {
        return None;
    }
    let mut label = vec![0i32; w * h];
    let mut areas: Vec<Area> =
        (0..=runs.count).map(|_| Area { size: 0, bounds: Bounds::none(w, h), places: 0, beside: Vec::new(), tint: None }).collect();
    for (c, y, a, b) in runs.iter() {
        areas[c].size += b - a;
        areas[c].bounds.add(y, a, b);
        label[y * w + a..y * w + b].fill(c as i32);
    }
    let mut main = 1;
    for k in 2..areas.len() {
        if areas[k].size > areas[main].size {
            main = k;
        }
    }
    look_around(&grid, paper, &label, &mut areas, main);
    // From the paper to its neighbours, and on to theirs.
    areas[main].tint = Some([1.0; 3]);
    for cells in shadows {
        let mut sizes = vec![0usize; areas.len()];
        cells.iter().for_each(|&i| sizes[label[i] as usize] += 1);
        let mut most = 0;
        for k in 1..areas.len() {
            if sizes[k] > if most > 0 { sizes[most] } else { 0 } {
                most = k;
            }
        }
        if most > 0 {
            areas[most].tint = Some([1.0; 3]);
        }
    }
    let mut printed = vec![false; areas.len()];
    loop {
        // the area with the longest edge to one whose colour is known: (length, area, which of those beside it)
        let mut next: Option<(usize, usize, usize)> = None;
        for (k, a) in areas.iter().enumerate().skip(1) {
            if a.tint.is_some() || a.size < LEAST {
                continue;
            }
            for (at, b) in a.beside.iter().enumerate() {
                if areas[b.area].tint.is_some() && b.n > next.map_or(CONTACT - 1, |v| v.0) {
                    next = Some((b.n, k, at));
                }
            }
        }
        let Some((n, k, at)) = next else { break };
        let a = &areas[k];
        let b = &a.beside[at];
        let of = areas[b.area].tint.unwrap();
        let t: [f64; 3] = std::array::from_fn(|c| of[c] * libm::exp(b.log[c] / n as f64));
        let least = t[0].min(t[1]).min(t[2]);
        let top = t[0].max(t[1]).max(t[2]);
        // A shadow takes from all channels alike, as gray does; but it is no box that stands on the page.
        let dull = 1.0 - top > 0.5 * (1.0 - least);
        let is = least < 1.0 - PALE
            && top < 1.0 + PALE
            && b.sharp as f64 >= ALONG * n as f64
            && n as f64 >= 0.2 * a.places as f64
            && (!dull || (inside(&a.bounds, w, h) && straight(&label, k as i32, &a.bounds, w)));
        areas[k].tint = Some(if is { t } else { [1.0; 3] });
        printed[k] |= is;
    }
    printed.contains(&true).then(|| drop_areas(paper, &mut label, &printed, w, h))
}

/// Looks from the edge of every area straight across to the next one.
fn look_around(g: &Grid, paper: &[u8], label: &[i32], areas: &mut [Area], main: usize) {
    let log: Vec<f64> = (0..256).map(|v| libm::log((v as f64).max(1.0)) as f32 as f64).collect();
    let (w, h) = (g.w, g.h);
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let k = label[i] as usize;
            if k == 0 || k == main || areas[k].size < LEAST {
                continue;
            }
            for (d, room) in [(-1isize, x), (1, w - 1 - x), (-(w as isize), y), (w as isize, h - 1 - y)] {
                if room == 0 || label[i.wrapping_add_signed(d)] as usize == k {
                    continue;
                }
                let mut most = 0f64;
                let mut j = i.wrapping_add_signed(d);
                for s in 1..=REACH.min(room) {
                    if paper[j] == 0 {
                        break;
                    }
                    let on = j.wrapping_add_signed(d);
                    most = most.max(g.step(j.wrapping_add_signed(-d), if s < room && paper[on] != 0 { on } else { j }));
                    let m = label[j] as usize;
                    if m == 0 {
                        j = on;
                        continue;
                    }
                    if m == k {
                        break;
                    }
                    let a = &mut areas[k];
                    a.places += 1;
                    let at = a.beside.iter().position(|b| b.area == m).unwrap_or_else(|| {
                        a.beside.push(Beside { area: m, n: 0, sharp: 0, log: [0.0; 3] });
                        a.beside.len() - 1
                    });
                    let b = &mut a.beside[at];
                    b.n += 1;
                    for c in 0..3 {
                        b.log[c] += log[((g.closed[i] >> (8 * c)) & 255) as usize] - log[((g.closed[j] >> (8 * c)) & 255) as usize];
                    }
                    if most >= SHARP * g.step(i, j) {
                        b.sharp += 1;
                    }
                    break;
                }
            }
        }
    }
}

/// Whether an area keeps clear of the edges of the page, unlike a shadow that falls on it or a part of a folded sheet.
fn inside(b: &Bounds, w: usize, h: usize) -> bool {
    let rim = (0.01 * w.max(h) as f64).ceil() as usize;
    b.x0 > rim && b.y0 > rim && b.x1 + rim < w && b.y1 + rim < h
}

/// Whether the two long sides of an area are straight lines (at any slope).
fn straight(label: &[i32], k: i32, b: &Bounds, w: usize) -> bool {
    let lying = b.width() >= b.height();
    let (n, across, du, dv) = if lying { (b.width(), b.height(), 1, w) } else { (b.height(), b.width(), w, 1) };
    let mut ends = [vec![-1f64; n], vec![-1f64; n]];
    for u in 0..n {
        for v in 0..across {
            if label[b.y0 * w + b.x0 + u * du + v * dv] != k {
                continue;
            }
            if ends[0][u] < 0.0 {
                ends[0][u] = v as f64;
            }
            ends[1][u] = v as f64;
        }
    }
    let lag = (n / 4).max(2);
    let mut off = Vec::new();
    for e in &ends {
        for u in lag..n.saturating_sub(lag) {
            if e[u - lag] >= 0.0 && e[u] >= 0.0 && e[u + lag] >= 0.0 {
                off.push((e[u] - (e[u - lag] + e[u + lag]) / 2.0).abs());
            }
        }
    }
    if off.len() < 4 {
        return false;
    }
    sort::numbers(&mut off);
    off[(0.7 * off.len() as f64) as usize] <= STRAIGHT
}

/// Takes the printed areas out of the paper, up to the middle of their edges and a cell more, and what they enclose.
fn drop_areas(paper: &mut [u8], label: &mut [i32], printed: &[bool], w: usize, h: usize) -> Vec<u8> {
    let n = w * h;
    let beside = |i: usize| {
        let x = i % w;
        [(x > 0).then(|| i - 1), (x + 1 < w).then_some(i + 1), (i >= w).then(|| i - w), (i + w < n).then_some(i + w)].into_iter().flatten()
    };
    // (from the rims of all areas, step by step into the paper between them)
    let mut queue = Vec::new();
    for i in 0..n {
        if paper[i] == 0 || label[i] != 0 {
            continue;
        }
        if let Some(j) = beside(i).find(|&j| label[j] > 0) {
            label[i] = -label[j];
            queue.push(i);
        }
    }
    let mut at = 0;
    for _ in 1..REACH / 2 {
        let stop = queue.len();
        while at < stop {
            let i = queue[at];
            at += 1;
            for j in beside(i) {
                if paper[j] != 0 && label[j] == 0 {
                    label[j] = label[i];
                    queue.push(j);
                }
            }
        }
    }
    let mut gone = vec![0u8; n];
    for i in 0..n {
        if printed[label[i].unsigned_abs() as usize] {
            gone[i] = 1;
            beside(i).for_each(|j| gone[j] = 1);
        }
    }
    // Bits of paper that are left between letters on a tint are no paper.
    let rest: Vec<u8> = paper.iter().zip(&gone).map(|(p, g)| p & (g ^ 1)).collect();
    let bits = connected_runs(&rest, w, h, false);
    let mut size = vec![0usize; bits.count + 1];
    let mut walled = vec![false; bits.count + 1];
    for (c, y, a, b) in bits.iter() {
        size[c] += b - a;
        walled[c] |= (a > 0 && gone[y * w + a - 1] != 0) || (b < w && gone[y * w + b] != 0);
    }
    for (c, y, a, b) in bits.iter() {
        if size[c] < 2 * LEAST && walled[c] {
            gone[y * w + a..y * w + b].fill(1);
        }
    }
    for (g, p) in gone.iter_mut().zip(paper) {
        *g &= *p;
        *p ^= *g;
    }
    gone
}
