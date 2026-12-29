//! Building blocks of the renderers that work row by row on parts of a page.

/// Columns repeated left and right of a row (at least the largest filter radius).
pub const PAD: usize = 8;

/// Parts of the rows of a page, by rows of cells: first column of each, and the one after its last.
#[derive(Clone, Debug, Default)]
pub struct Spans {
    start: Vec<usize>,
    parts: Vec<(usize, usize)>,
}

impl Spans {
    /// Those of a row of cells.
    #[inline]
    pub fn of(&self, cy: usize) -> &[(usize, usize)] {
        &self.parts[self.start[cy]..self.start[cy + 1]]
    }
    pub fn is_empty(&self) -> bool {
        self.parts.is_empty()
    }
}

/// Runs of set cells as pixel ranges; gaps below `join` pixels are bridged (cheaper than a new range).
pub fn find_spans(set: &[u8], gw: usize, col_end: &[usize], join: usize) -> Spans {
    let mut start = vec![0];
    let mut parts: Vec<(usize, usize)> = Vec::new();
    for row in set.chunks_exact(gw) {
        let first = parts.len();
        let mut cx = 0;
        while cx < gw {
            if row[cx] == 0 {
                cx += 1;
                continue;
            }
            let a = if cx > 0 { col_end[cx - 1] } else { 0 };
            while cx < gw && row[cx] != 0 {
                cx += 1;
            }
            let b = col_end[cx - 1];
            match parts[first..].last_mut() {
                Some(last) if a - last.1 < join => last.1 = b,
                _ => parts.push((a, b)),
            }
        }
        start.push(parts.len());
    }
    Spans { start, parts }
}

/// The last few rows of a picture (a power of two), with the columns at its ends repeated.
pub struct Ring<T> {
    rows: usize,
    height: usize,
    stride: usize,
    data: Vec<T>,
}

impl<T: Copy + Default> Ring<T> {
    pub fn new(rows: usize, width: usize, height: usize) -> Self {
        let stride = width + 2 * PAD;
        Self { rows, height, stride, data: vec![T::default(); rows * stride] }
    }
    /// Where row y begins; beyond the first and last row these are repeated.
    #[inline(always)]
    fn at(&self, y: isize) -> usize {
        (y.max(0) as usize).min(self.height - 1) % self.rows * self.stride + PAD
    }
    /// Columns a … b − 1 of row y.
    #[inline(always)]
    pub fn row(&self, y: isize, a: isize, b: isize) -> &[T] {
        let o = self.at(y);
        &self.data[o.wrapping_add_signed(a)..o.wrapping_add_signed(b)]
    }
    #[inline(always)]
    pub fn row_mut(&mut self, y: isize, a: isize, b: isize) -> &mut [T] {
        let o = self.at(y);
        &mut self.data[o.wrapping_add_signed(a)..o.wrapping_add_signed(b)]
    }
    /// Repeats the first or the last column of a row where a part of it reaches them.
    pub fn pad(&mut self, y: usize, a: usize, b: usize) {
        let o = self.at(y as isize);
        let width = self.stride - 2 * PAD;
        if a == 0 {
            let v = self.data[o];
            self.data[o - PAD..o].fill(v);
        }
        if b == width {
            let v = self.data[o + width - 1];
            self.data[o + width..o + width + PAD].fill(v);
        }
    }
}

/// Darkest of each column over some rows.
#[inline(always)]
pub fn darkest<const N: usize>(rows: [&[u8]; N], out: &mut [u8]) {
    let n = out.len();
    let rows = rows.map(|r| &r[..n]);
    for (x, o) in out.iter_mut().enumerate() {
        *o = rows.iter().fold(255, |a, r| a.min(r[x]));
    }
}

/// Lightest of each column over some rows.
#[inline(always)]
pub fn lightest<const N: usize>(rows: [&[u8]; N], out: &mut [u8]) {
    let n = out.len();
    let rows = rows.map(|r| &r[..n]);
    for (x, o) in out.iter_mut().enumerate() {
        *o = rows.iter().fold(0, |a, r| a.max(r[x]));
    }
}
