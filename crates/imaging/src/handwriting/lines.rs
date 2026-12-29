//! Straight lines in masks: printed rules, also where something crosses them.

/// What makes a line of the pixels of a row or a column.
#[derive(Clone, Copy)]
pub(super) struct Straight {
    /// Least length.
    pub least: usize,
    /// Most pixels in one gap that have nothing on them, and most of a gap at all (the rest is ink that crosses the line).
    pub plain: usize,
    pub gap: usize,
    /// Least share of the line that is there.
    pub share: f64,
}

/// A line that goes on, or none (`on` = 0).
#[derive(Clone, Copy, Default)]
struct Open {
    from: usize,
    last: usize,
    plain: usize,
    on: usize,
}

impl Open {
    /// The next place; `None` past the end. The first and the last place of a line that ends here come back.
    #[inline(always)]
    fn next(&mut self, k: usize, on: bool, crossed: Option<bool>, o: &Straight) -> Option<(usize, usize)> {
        if on {
            if self.on == 0 {
                self.from = k;
            }
            (self.last, self.plain) = (k, 0);
            self.on += 1;
            return None;
        }
        if self.on == 0 {
            return None;
        }
        if let Some(crossed) = crossed {
            self.plain += usize::from(!crossed);
            if self.plain <= o.plain && k - self.last <= o.gap {
                return None;
            }
        }
        let length = self.last - self.from + 1;
        let found = length >= o.least && self.on as f64 >= o.share * length as f64;
        self.on = 0;
        found.then_some((self.from, self.last))
    }
}

fn empty(v: &[u8]) -> bool {
    v.iter().fold(0, |a, v| a | v) == 0
}

/// Every line along the rows of `mask` whose gaps are not longer than allowed: its row, its first and its last pixel.
pub(super) fn along_rows(mask: &[u8], crossed: &[u8], w: usize, o: Straight, mut each: impl FnMut(usize, usize, usize)) {
    for (y, (row, over)) in mask.chunks_exact(w).zip(crossed.chunks_exact(w)).enumerate() {
        let mut open = Open::default();
        let mut x = 0;
        while x < w {
            if open.on == 0 && x + 16 <= w && empty(&row[x..x + 16]) {
                x += 16;
                continue;
            }
            if let Some((a, b)) = open.next(x, row[x] != 0, Some(over[x] != 0), &o) {
                each(y, a, b);
            }
            x += 1;
        }
        if let Some((a, b)) = open.next(w, false, None, &o) {
            each(y, a, b);
        }
    }
}

/// The same along the columns: the column, its first and its last pixel.
pub(super) fn along_columns(mask: &[u8], crossed: &[u8], w: usize, o: Straight, mut each: impl FnMut(usize, usize, usize)) {
    let mut open = vec![Open::default(); w];
    // (1: a line goes on)
    let mut goes_on = vec![0u8; w];
    for (y, (row, over)) in mask.chunks_exact(w).zip(crossed.chunks_exact(w)).enumerate() {
        let mut x = 0;
        while x < w {
            if x + 16 <= w && empty(&row[x..x + 16]) && empty(&goes_on[x..x + 16]) {
                x += 16;
                continue;
            }
            if let Some((a, b)) = open[x].next(y, row[x] != 0, Some(over[x] != 0), &o) {
                each(x, a, b);
            }
            goes_on[x] = u8::from(open[x].on > 0);
            x += 1;
        }
    }
    let h = mask.len() / w;
    for (x, open) in open.iter_mut().enumerate() {
        if let Some((a, b)) = open.next(h, false, None, &o) {
            each(x, a, b);
        }
    }
}

/// Every stretch of set pixels along the rows: the row, its first and its last pixel.
fn stretches_in_rows(mask: &[u8], w: usize, each: impl FnMut(usize, usize, usize)) {
    along_rows(mask, mask, w, SOLID, each);
}

/// Every stretch of set pixels along the columns: the column, its first and its last pixel.
pub(super) fn stretches_in_columns(mask: &[u8], w: usize, each: impl FnMut(usize, usize, usize)) {
    along_columns(mask, mask, w, SOLID, each);
}

/// Without any gap.
const SOLID: Straight = Straight { least: 1, plain: 0, gap: 0, share: 0.0 };

/// Pixels of `mask` in lines: at most `thin` across and at least `long` in one piece along. Where two lines cross counts too.
pub(super) fn thin_lines(mask: &[u8], w: usize, thin: f64, long: f64) -> Vec<u8> {
    const X: u8 = 1;
    const Y: u8 = 2;
    let n = mask.len();
    // what is in long stretches along x and along y
    let mut along = vec![0u8; n];
    let is_long = |a: usize, b: usize| (b - a + 1) as f64 >= long;
    let is_thin = |a: usize, b: usize| (b - a + 1) as f64 <= thin;
    stretches_in_rows(mask, w, |y, a, b| {
        if is_long(a, b) {
            along[y * w + a..=y * w + b].iter_mut().for_each(|v| *v |= X);
        }
    });
    stretches_in_columns(mask, w, |x, a, b| {
        if is_long(a, b) {
            (a..=b).for_each(|y| along[y * w + x] |= Y);
        }
    });
    let mut out = vec![0u8; n];
    if empty(&along) {
        return out;
    }
    stretches_in_columns(mask, w, |x, a, b| {
        if is_thin(a, b) {
            (a..=b).map(|y| y * w + x).for_each(|i| out[i] |= along[i] & X);
        }
    });
    stretches_in_rows(mask, w, |y, a, b| {
        if is_thin(a, b) {
            (y * w + a..=y * w + b).for_each(|i| out[i] |= (along[i] & Y) >> 1);
        }
    });
    // Long both ways and thin in neither: a band, or, when there is little of it, a crossing.
    let both: Vec<u8> = along.iter().zip(&out).map(|(&a, &o)| u8::from(a == X | Y && o == 0)).collect();
    let mut small = vec![0u8; n];
    stretches_in_rows(&both, w, |y, a, b| {
        if is_thin(a, b) {
            small[y * w + a..=y * w + b].iter_mut().for_each(|v| *v |= X);
        }
    });
    stretches_in_columns(&both, w, |x, a, b| {
        if is_thin(a, b) {
            (a..=b).map(|y| y * w + x).for_each(|i| out[i] |= u8::from(small[i] & X != 0));
        }
    });
    out
}

/// Which way the printed line under a pixel runs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(u8)]
pub enum Rule {
    #[default]
    None,
    AlongX,
    AlongY,
}

/// Pixels where writing covers a printed line (a blank's underline, a table): `line` marks sure print, `over` writing. A line is a
/// straight run of print at least `least` long whose gaps are writing, none longer than `gap`.
pub(super) fn covered_rules(line: &[u8], over: &[u8], w: usize, least: usize, gap: usize) -> Vec<Rule> {
    let o = Straight { least, plain: 1, gap, share: 0.5 };
    let mut out = vec![Rule::None; line.len()];
    let covered = |i: usize| over[i] != 0 && line[i] == 0;
    along_columns(line, over, w, o, |x, a, b| (a..=b).map(|y| y * w + x).filter(|&i| covered(i)).for_each(|i| out[i] = Rule::AlongY));
    along_rows(line, over, w, o, |y, a, b| (y * w + a..=y * w + b).filter(|&i| covered(i)).for_each(|i| out[i] = Rule::AlongX));
    out
}
