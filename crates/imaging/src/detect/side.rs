//! The edge along one side of an outline: found point by point, because the sides of real paper bow, curl and are torn.
use super::outline::centre;
use super::tones::Tones;
use crate::geometry::{dist, some};
use crate::image::{Point, Quad};
use crate::num::{clamp, round};

#[derive(Clone, Copy, Debug)]
pub struct Side {
    pub a: Point,
    pub b: Point,
    pub len: f64,
    /// Outward, across the side.
    pub ox: f64,
    pub oy: f64,
}

/// What is found at one point along a side, a → b.
#[derive(Clone, Copy, Debug, Default)]
pub struct Step {
    /// How far outside the straight line the edge lies, in pixels.
    pub off: f32,
    /// How clear it is there, 0 … 1.
    pub clear: f32,
    /// The best edge within a pixel of the straight line, 0 … 1.
    pub straight: f32,
    /// The side has left the picture.
    pub cut: bool,
}

/// What a side along the border of the picture is worth, point by point: the page goes on out there, or ends just here.
const AT_BORDER: f64 = 0.3;
/// One step aside from one point to the next costs this: a real side turns slowly, texture zigzags.
const TURN: f64 = 0.06;

/// The four sides of `q` (clockwise), with the direction out.
pub fn sides_of(q: &Quad) -> [Side; 4] {
    let c = centre(q);
    std::array::from_fn(|i| {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        let len = some(dist(a, b));
        let (ox, oy) = ((b.y - a.y) / len, (a.x - b.x) / len);
        let out = if (a.x - c.x) * ox + (a.y - c.y) * oy < 0.0 { -1.0 } else { 1.0 };
        Side { a, b, len, ox: out * ox, oy: out * oy }
    })
}

/// The path with the clearest edge near the side, at most `reach` (a share of its length) away from it; `loose`: how many
/// pixels from the corners it may begin and end.
pub fn follow(t: &Tones, s: &Side, points: usize, reach: f64, loose: usize) -> Vec<Step> {
    let n = round(s.len / 2.0).min(points as f64).max(12.0) as usize;
    let far = clamp(round(reach * s.len), 3.0, 24.0) as usize;
    let across = 2 * far + 1;
    #[derive(Clone, Copy, Default)]
    struct Cell {
        edge: f32,
        best: f32,
        came: i8,
        gone: bool,
    }
    let mut cells = vec![Cell::default(); n * across];
    for i in 0..n {
        let k = (i as f64 + 0.5) / n as f64;
        let (x, y) = (s.a.x + (s.b.x - s.a.x) * k, s.a.y + (s.b.y - s.a.y) * k);
        let (above, row) = cells[i.saturating_sub(1) * across..(i + 1) * across].split_at_mut(if i > 0 { across } else { 0 });
        for (j, cell) in row.iter_mut().enumerate() {
            let d = j as f64 - far as f64;
            let inner = t.pixel(x + s.ox * (d - 2.0), y + s.oy * (d - 2.0));
            let outer = t.pixel(x + s.ox * (d + 2.0), y + s.oy * (d + 2.0));
            cell.gone = outer.is_none();
            cell.edge = match (inner, outer) {
                (None, _) => 0.0,
                (_, None) => AT_BORDER,
                (Some(p), Some(q)) => t.edge(p, q),
            } as f32;
            let mut before = match above.get(j) {
                Some(c) => c.best as f64,
                None if j.abs_diff(far) <= loose => 0.0,
                None => -1e9,
            };
            if !above.is_empty() {
                if j > 0 && above[j - 1].best as f64 - TURN > before {
                    before = above[j - 1].best as f64 - TURN;
                    cell.came = -1;
                }
                if j + 1 < across && above[j + 1].best as f64 - TURN > before {
                    before = above[j + 1].best as f64 - TURN;
                    cell.came = 1;
                }
            }
            cell.best = (before + cell.edge as f64 - 0.003 * d.abs()) as f32;
        }
    }
    let last = &cells[(n - 1) * across..];
    let mut j = far;
    for (k, c) in last.iter().enumerate() {
        if k.abs_diff(far) <= loose && c.best > last[j].best {
            j = k;
        }
    }
    let mut out = vec![Step::default(); n];
    for (row, to) in cells.chunks_exact(across).zip(&mut out).rev() {
        // the middle of the clear spot, finer than a pixel
        let before = if j > 0 { row[j - 1].edge as f64 } else { 0.0 };
        let here = row[j].edge as f64;
        let after = if j + 1 < across { row[j + 1].edge as f64 } else { 0.0 };
        let sum = before + here + after;
        *to = Step {
            off: (j as f64 - far as f64 + if sum > 0.0 { (after - before) / sum } else { 0.0 }) as f32,
            clear: row[j].edge,
            straight: row[far - 1].edge.max(row[far].edge).max(row[far + 1].edge),
            cut: row[j].gone,
        };
        j = (j as i32 + row[j].came as i32) as usize;
    }
    out
}
