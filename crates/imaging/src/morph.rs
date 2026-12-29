//! Grey morphology: lightest or darkest of a rectangle around every pixel. Outside the image the window shrinks.

/// Lightest (`MAX`) or darkest value.
trait Pick {
    /// What changes nothing.
    const NONE: u8;
    fn of(a: u8, b: u8) -> u8;
}
struct Max;
struct Min;
impl Pick for Max {
    const NONE: u8 = 0;
    #[inline(always)]
    fn of(a: u8, b: u8) -> u8 {
        a.max(b)
    }
}
impl Pick for Min {
    const NONE: u8 = 255;
    #[inline(always)]
    fn of(a: u8, b: u8) -> u8 {
        a.min(b)
    }
}

#[inline(always)]
fn merge<P: Pick>(out: &mut [u8], a: &[u8], b: &[u8]) {
    for ((o, a), b) in out.iter_mut().zip(a).zip(b) {
        *o = P::of(*a, *b);
    }
}
#[inline(always)]
fn merge_into<P: Pick>(out: &mut [u8], a: &[u8]) {
    for (o, a) in out.iter_mut().zip(a) {
        *o = P::of(*o, *a);
    }
}

/// Along the rows over ± r pixels of `step` bytes: windows of 2, 4, 8 … samples, and the last two that make up the whole.
fn along<P: Pick>(src: &[u8], out: &mut [u8], line: usize, step: usize, r: usize) {
    if r == 0 {
        out.copy_from_slice(src);
        return;
    }
    let k = 2 * r + 1;
    let whole = line + 2 * r * step;
    let mut a = vec![P::NONE; whole];
    let mut b = vec![P::NONE; whole];
    for (from, to) in src.chunks_exact(line).zip(out.chunks_exact_mut(line)) {
        a[..r * step].fill(P::NONE);
        a[r * step..r * step + line].copy_from_slice(from);
        a[r * step + line..].fill(P::NONE);
        let mut have = 1;
        let mut len = whole;
        while 2 * have <= k {
            len -= have * step;
            merge::<P>(&mut b[..len], &a[..len], &a[have * step..have * step + len]);
            std::mem::swap(&mut a, &mut b);
            have *= 2;
        }
        let rest = (k - have) * step;
        merge::<P>(to, &a[..line], &a[rest..rest + line]);
    }
}

/// Down the columns over ± r rows.
fn down<P: Pick>(src: &[u8], line: usize, r: usize) -> Vec<u8> {
    if r == 0 {
        return src.to_vec();
    }
    let h = src.len() / line;
    let mut out = vec![0u8; src.len()];
    let row = |y: usize| &src[y * line..(y + 1) * line];
    if r <= 2 {
        for (y, to) in out.chunks_exact_mut(line).enumerate() {
            let (first, last) = (y.saturating_sub(r), (y + r).min(h - 1));
            if last == first {
                to.copy_from_slice(row(y));
                continue;
            }
            merge::<P>(to, row(first), row(first + 1));
            for v in first + 2..=last {
                merge_into::<P>(to, row(v));
            }
        }
        return out;
    }
    // van Herk on whole rows: blocks of k rows; `back` = from each row to the end of its block, `ahead` = from the start of the next one
    let k = 2 * r + 1;
    let mut back = vec![P::NONE; (k + 1) * line];
    let mut ahead = vec![P::NONE; line];
    let mut top = 0;
    while top < h {
        // output row y looks at rows y − r … y + r; the block holds rows top − r … top − r + k − 1
        for j in (0..k).rev() {
            let (here, below) = back[j * line..(j + 2) * line].split_at_mut(line);
            match (top + j).checked_sub(r).filter(|&s| s < h) {
                Some(s) if j == k - 1 => here.copy_from_slice(row(s)),
                Some(s) => merge::<P>(here, below, row(s)),
                None if j == k - 1 => here.fill(P::NONE),
                None => here.copy_from_slice(below),
            }
        }
        ahead.fill(P::NONE);
        for j in 0..k.min(h - top) {
            if j > 0 {
                let s = top + k + j - 1 - r;
                if s < h {
                    merge_into::<P>(&mut ahead, row(s));
                }
            }
            merge::<P>(&mut out[(top + j) * line..(top + j + 1) * line], &back[j * line..(j + 1) * line], &ahead);
        }
        top += k;
    }
    out
}

fn rect<P: Pick>(src: &[u8], line: usize, step: usize, rx: usize, ry: usize) -> Vec<u8> {
    let mut rows = vec![0u8; src.len()];
    along::<P>(src, &mut rows, line, step, rx);
    down::<P>(&rows, line, ry)
}

/// Lightest value of (2rx + 1) × (2ry + 1) around each one of a plane (grey, or a mask).
pub fn dilate(src: &[u8], w: usize, rx: usize, ry: usize) -> Vec<u8> {
    rect::<Max>(src, w, 1, rx, ry)
}

/// Darkest value of (2rx + 1) × (2ry + 1).
pub fn erode(src: &[u8], w: usize, rx: usize, ry: usize) -> Vec<u8> {
    rect::<Min>(src, w, 1, rx, ry)
}

/// Opening with a (2r + 1)² square: removes everything set that is narrower.
pub fn opening(src: &[u8], w: usize, r: usize) -> Vec<u8> {
    dilate(&erode(src, w, r, r), w, r, r)
}

/// Closing with a (2r + 1)² square: fills every gap that is narrower.
pub fn closing(src: &[u8], w: usize, r: usize) -> Vec<u8> {
    erode(&dilate(src, w, r, r), w, r, r)
}

/// Lightest of every channel over (2r + 1)² pixels.
pub fn dilate_pixels(px: &[u32], w: usize, r: usize) -> Vec<u32> {
    words(rect::<Max>(bytes(px), 4 * w, 4, r, r))
}

/// Darkest of every channel over (2r + 1)² pixels.
pub fn erode_pixels(px: &[u32], w: usize, r: usize) -> Vec<u32> {
    words(rect::<Min>(bytes(px), 4 * w, 4, r, r))
}

/// The bytes R, G, B, A of packed pixels.
pub fn bytes(px: &[u32]) -> &[u8] {
    const { assert!(cfg!(target_endian = "little")) };
    // SAFETY: a u32 is four bytes without padding, and bytes have no alignment.
    unsafe { std::slice::from_raw_parts(px.as_ptr().cast(), 4 * px.len()) }
}

fn words(v: Vec<u8>) -> Vec<u32> {
    v.as_chunks().0.iter().map(|c| u32::from_le_bytes(*c)).collect()
}
