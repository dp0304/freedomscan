//! Sheets as pieces of even tone. The other finders look for straight, strong edges, and a real page often has none on one
//! side: it bows, a shadow crosses it, a hand holds it, the table is as white as it is.
//!
//!  1. Every pixel goes to the bottom of the valley it lies in, in the map of slopes (a watershed): a bit of table, a column
//!     of the page, the shade along its edge.
//!  2. The two neighbours with the weakest border between them become one piece, again and again, until all is one. A sheet is
//!     one piece at some point on the way, whatever is on it. Every piece that comes up is a candidate; the best ones fill
//!     their own outline, have four corners and stand out until late.
use super::outline::on_border;
use super::tones::Tones;
use crate::geometry::{
    Line, clip_to_frame, convex_hull, intersect_lines, is_convex, line_through, order_quad, polygon_area, reduce_polygon,
};
use crate::image::{Point, Quad};
use crate::num::length;
use crate::sort;

/// Pieces below this share of the picture are joined early: crumbs, letters, the shade between two things.
const CRUMB: f64 = 0.004;
/// A sheet takes at least this share of the picture.
const LEAST: f64 = 0.05;
const NONE: u32 = u32::MAX;

/// The bottoms of the slope map (plateaus included) and the pixels that run down to each: a number per pixel, and how many
/// there are.
fn valleys(t: &Tones) -> (Vec<u32>, usize) {
    let (w, h) = (t.w, t.h);
    let n = w * h;
    let level: Vec<u8> = t.slope.iter().map(|&s| (s as f64 * 4.0) as u8).collect();
    let mut of = vec![NONE; n];
    // the neighbours left, right, above, below that exist
    let around = |i: usize| {
        let x = i % w;
        [(x > 0).then(|| i - 1), (x + 1 < w).then(|| i + 1), i.checked_sub(w), Some(i + w).filter(|&j| j < n)].into_iter().flatten()
    };
    let mut count = 0;
    let mut seen = vec![false; n];
    let mut flat: Vec<u32> = Vec::new();
    for from in 0..n {
        if seen[from] {
            continue;
        }
        seen[from] = true;
        flat.clear();
        flat.push(from as u32);
        let mut runs_down = false;
        let mut k = 0;
        while let Some(&i) = flat.get(k) {
            k += 1;
            for j in around(i as usize) {
                if level[j] < level[from] {
                    runs_down = true;
                } else if level[j] == level[from] && !seen[j] {
                    seen[j] = true;
                    flat.push(j as u32);
                }
            }
        }
        if !runs_down {
            for &i in &flat {
                of[i as usize] = count;
            }
            count += 1;
        }
    }
    // water rises from all bottoms at once; one queue per level, as linked lists
    let mut after = vec![NONE; n];
    let mut ends = [(NONE, NONE); 256];
    let push = |after: &mut [u32], ends: &mut [(u32, u32); 256], i: usize, at: u8| {
        let (first, last) = &mut ends[at as usize];
        if *last == NONE {
            *first = i as u32;
        } else {
            after[*last as usize] = i as u32;
        }
        *last = i as u32;
    };
    for i in 0..n {
        if of[i] != NONE {
            push(&mut after, &mut ends, i, level[i]);
        }
    }
    for at in 0..=255u8 {
        let mut i = ends[at as usize].0;
        while i != NONE {
            for j in around(i as usize) {
                if of[j] == NONE {
                    of[j] = of[i as usize];
                    push(&mut after, &mut ends, j, at.max(level[j]));
                }
            }
            i = after[i as usize];
        }
    }
    (of, count as usize)
}

/// A heap of pairs, the cheapest on top. Pairs are never taken out: those that are no longer true are dropped when they come up.
#[derive(Default)]
struct Pairs(Vec<(f64, u32, u32)>);

impl Pairs {
    fn push(&mut self, cost: f64, a: usize, b: usize) {
        let mut i = self.0.len();
        self.0.push((cost, a as u32, b as u32));
        while i > 0 {
            let up = (i - 1) / 2;
            if self.0[up].0 <= self.0[i].0 {
                break;
            }
            self.0.swap(i, up);
            i = up;
        }
    }

    fn pop(&mut self) -> Option<(f64, usize, usize)> {
        if self.0.is_empty() {
            return None;
        }
        let (cost, a, b) = self.0.swap_remove(0);
        let v = &mut self.0;
        let mut i = 0;
        loop {
            let mut down = 2 * i + 1;
            if down >= v.len() {
                break;
            }
            if down + 1 < v.len() && v[down + 1].0 < v[down].0 {
                down += 1;
            }
            if v[i].0 <= v[down].0 {
                break;
            }
            v.swap(i, down);
            i = down;
        }
        Some((cost, a as usize, b as usize))
    }
}

/// What is known of a piece: its size, the sums of its three tones, its hull, and its neighbours in the order in which they
/// became some (a linked list of borders).
#[derive(Clone)]
struct Piece {
    area: f64,
    tones: [f64; 3],
    hull: Vec<Point>,
    first: u32,
    last: u32,
    neighbours: u32,
}

/// One end of a border: the piece on the other side, and the next and the one before in the list of this one. The two ends
/// of border b are 2b and 2b + 1.
#[derive(Clone, Copy)]
struct End {
    to: u32,
    next: u32,
    before: u32,
}

struct Map {
    pieces: Vec<Piece>,
    ends: Vec<End>,
    /// Per border: pixel pairs along it, and the slope there, summed.
    borders: Vec<(f64, f64)>,
}

impl Map {
    fn link(&mut self, piece: usize, end: usize) {
        let p = &mut self.pieces[piece];
        self.ends[end].before = p.last;
        self.ends[end].next = NONE;
        if p.last == NONE {
            p.first = end as u32;
        } else {
            self.ends[p.last as usize].next = end as u32;
        }
        p.last = end as u32;
        p.neighbours += 1;
    }

    fn unlink(&mut self, piece: usize, end: usize) {
        let End { next, before, .. } = self.ends[end];
        let p = &mut self.pieces[piece];
        if before == NONE {
            p.first = next;
        } else {
            self.ends[before as usize].next = next;
        }
        if next == NONE {
            p.last = before;
        } else {
            self.ends[next as usize].before = before;
        }
        p.neighbours -= 1;
    }

    /// The border between two pieces.
    fn border(&self, a: usize, b: usize) -> Option<usize> {
        let (from, to) = if self.pieces[a].neighbours <= self.pieces[b].neighbours { (a, b) } else { (b, a) };
        let mut end = self.pieces[from].first;
        while end != NONE {
            if self.ends[end as usize].to == to as u32 {
                return Some(end as usize / 2);
            }
            end = self.ends[end as usize].next;
        }
        None
    }

    fn of(t: &Tones, of: &[u32], count: usize) -> Self {
        let (w, h) = (t.w, t.h);
        let mut map = Self {
            pieces: vec![Piece { area: 0.0, tones: [0.0; 3], hull: vec![], first: NONE, last: NONE, neighbours: 0 }; count],
            ends: vec![],
            borders: vec![],
        };
        map.pieces.reserve(count);
        // (the same two meet again and again)
        let mut known = [(NONE, NONE, 0usize); 2];
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                let a = of[i];
                let p = &mut map.pieces[a as usize];
                p.area += 1.0;
                for (sum, v) in p.tones.iter_mut().zip(t.at(i)) {
                    *sum += v;
                }
                if x == 0 || x == w - 1 || of[i - 1] != a || of[i + 1] != a {
                    p.hull.push(Point { x: x as f64, y: y as f64 });
                }
                for (known, (there, j)) in known.iter_mut().zip([(x < w - 1, i + 1), (y < h - 1, i + w)]) {
                    if !there || of[j] == a {
                        continue;
                    }
                    let b = of[j];
                    if (known.0, known.1) != (a, b) {
                        *known = (a, b, map.meet(a as usize, b as usize));
                    }
                    let border = &mut map.borders[known.2];
                    border.0 += 1.0;
                    border.1 += t.slope[i].max(t.slope[j]) as f64;
                }
            }
        }
        for p in &mut map.pieces {
            p.hull = convex_hull(std::mem::take(&mut p.hull));
        }
        map
    }

    fn meet(&mut self, a: usize, b: usize) -> usize {
        self.border(a, b).unwrap_or_else(|| {
            let border = self.borders.len();
            self.borders.push((0.0, 0.0));
            for to in [b, a] {
                self.ends.push(End { to: to as u32, next: NONE, before: NONE });
            }
            self.link(a, 2 * border);
            self.link(b, 2 * border + 1);
            border
        })
    }

    /// What it costs to join two neighbours: how clearly they differ along their border; small ones are cheap.
    fn cost(&self, a: usize, b: usize, border: usize, crumb: f64) -> f64 {
        let (long, slope) = self.borders[border];
        let edge = slope / long;
        let (a, b) = (&self.pieces[a], &self.pieces[b]);
        let tone = length(std::array::from_fn::<f64, 3, _>(|k| a.tones[k] / a.area - b.tones[k] / b.area));
        (edge + 0.5 * tone.min(2.0 * edge)) * (a.area.min(b.area) / crumb).min(1.0).sqrt()
    }

    /// The borders of a piece: neighbour and border.
    fn around(&self, piece: usize) -> impl Iterator<Item = (usize, usize)> + '_ {
        let mut end = self.pieces[piece].first;
        std::iter::from_fn(move || {
            let e = self.ends.get(end as usize)?;
            let border = end as usize / 2;
            end = e.next;
            Some((e.to as usize, border))
        })
    }

    /// Makes one piece of two, the last of the list. `mark`: a border per piece, none anywhere before and after.
    fn join(&mut self, a: usize, b: usize, mark: &mut [u32]) -> usize {
        let m = self.pieces.len();
        // the one with more neighbours takes in the other's
        let (big, small) = if self.pieces[a].neighbours >= self.pieces[b].neighbours { (a, b) } else { (b, a) };
        let (pa, pb) = (&self.pieces[a], &self.pieces[b]);
        let whole = Piece {
            area: pa.area + pb.area,
            tones: std::array::from_fn(|k| pa.tones[k] + pb.tones[k]),
            hull: convex_hull([&pa.hull[..], &pb.hull].concat()),
            first: NONE,
            last: NONE,
            neighbours: 0,
        };
        self.pieces.push(whole);
        let ends = |map: &Self, piece: usize| {
            let mut all = Vec::with_capacity(map.pieces[piece].neighbours as usize);
            let mut end = map.pieces[piece].first;
            while end != NONE {
                all.push(end as usize);
                end = map.ends[end as usize].next;
            }
            all
        };
        let (own, other) = (ends(self, big), ends(self, small));
        // `end` lies on the side of the new piece, its twin on the neighbour's
        let take = |map: &mut Self, end: usize| {
            let o = map.ends[end].to as usize;
            map.unlink(o, end ^ 1);
            map.ends[end ^ 1].to = m as u32;
            map.link(o, end ^ 1);
            map.link(m, end);
        };
        for end in own {
            let o = self.ends[end].to as usize;
            if o != small {
                take(self, end);
                mark[o] = end as u32 / 2;
            }
        }
        for end in other {
            let o = self.ends[end].to as usize;
            if o == big {
                continue;
            }
            if mark[o] == NONE {
                take(self, end);
            } else {
                self.unlink(o, end ^ 1);
                let (long, slope) = self.borders[end / 2];
                let both = &mut self.borders[mark[o] as usize];
                *both = (both.0 + long, both.1 + slope);
            }
        }
        let mut end = self.pieces[m].first;
        while end != NONE {
            mark[self.ends[end as usize].to as usize] = NONE;
            end = self.ends[end as usize].next;
        }
        m
    }
}

/// The four of the main sides of a hull that close around it best; the frame's own border counts a little less. It finds a
/// card that runs out of the picture, and a page with a dog's ear, where the four main corners are the wrong ones.
fn four_sides(hull: &[Point], w: usize, h: usize) -> Option<Quad> {
    let p = reduce_polygon(hull, hull.len().min(8))?;
    let n = p.len();
    let area = polygon_area(hull);
    let sides: Vec<(Line, bool)> = (0..n)
        .map(|i| {
            let (a, b) = (p[i], p[(i + 1) % n]);
            (line_through(a, b), on_border(a, b, w, h))
        })
        .collect();
    let (fw, fh) = (w as f64, h as f64);
    let mut best = None;
    let mut most = 0.85;
    let mut look = |four: [usize; 4]| -> Option<()> {
        let mut q = [Point { x: 0.0, y: 0.0 }; 4];
        for (i, q) in q.iter_mut().enumerate() {
            let c = intersect_lines(sides[four[(i + 3) % 4]].0, sides[four[i]].0)?;
            if c.x < -0.6 * fw || c.y < -0.6 * fh || c.x > 1.6 * fw || c.y > 1.6 * fh {
                return None;
            }
            *q = c;
        }
        if !is_convex(&q) || polygon_area(&q) <= 0.0 {
            return None;
        }
        let border = four.iter().filter(|&&k| sides[k].1).count();
        let full = area / area.max(polygon_area(&clip_to_frame(&q, w, h))) - 0.02 * border as f64;
        if full > most {
            most = full;
            best = Some(order_quad(&q));
        }
        None
    };
    for a in 0..n {
        for b in a + 1..n {
            for c in b + 1..n {
                for d in c + 1..n {
                    look([a, b, c, d]);
                }
            }
        }
    }
    best
}

/// The outlines of the `most` pieces that look most like a sheet, best first.
pub fn sheets_among(t: &Tones, most: usize) -> Vec<Quad> {
    let (w, h) = (t.w, t.h);
    let n = (w * h) as f64;
    let (of, count) = valleys(t);
    let mut map = Map::of(t, &of, count);
    let mut alive = vec![true; 2 * count];
    let mut mark = vec![NONE; 2 * count];
    // what it cost to join a piece to its neighbour: how clearly it stands out
    let mut stood = vec![f64::INFINITY; 2 * count];
    let mut pairs = Pairs::default();
    for a in 0..count {
        for (b, border) in map.around(a) {
            if a < b {
                pairs.push(map.cost(a, b, border, CRUMB * n), a, b);
            }
        }
    }
    while let Some((was, a, b)) = pairs.pop() {
        if !alive[a] || !alive[b] {
            continue;
        }
        (alive[a], alive[b]) = (false, false);
        (stood[a], stood[b]) = (was, was);
        let m = map.join(a, b, &mut mark);
        for (o, border) in map.around(m) {
            pairs.push(map.cost(m, o, border, CRUMB * n), m, o);
        }
    }
    let mut found: Vec<(f64, usize, Quad)> = Vec::new();
    for (k, p) in map.pieces.iter().enumerate() {
        if p.area < LEAST * n || p.area > 0.995 * n {
            continue;
        }
        let Some(four) = reduce_polygon(&p.hull, 4).filter(|q| is_convex(q)) else { continue };
        let (hull, quad) = (polygon_area(&p.hull), polygon_area(&four));
        let shape = p.area / hull * (hull.min(quad) / hull.max(quad));
        let worth = shape * shape * stood[k].min(60.0) * (p.area / (0.3 * n)).min(1.0).sqrt();
        found.push((worth, k, order_quad(&four)));
    }
    sort::down_by(&mut found, |f| f.0);
    found.iter().take(most).flat_map(|&(_, k, quad)| [Some(quad), four_sides(&map.pieces[k].hull, w, h)]).flatten().collect()
}
