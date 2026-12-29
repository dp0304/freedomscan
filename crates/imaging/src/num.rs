//! Numbers: rounding, clamping, colour of packed pixels.
use std::cmp::Ordering;

/// Nearest whole number, halves up (`Math.round`).
#[inline(always)]
pub fn round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

/// Whole part; 0 for what is no number, as JavaScript has it.
#[inline(always)]
pub fn int(v: f64) -> i32 {
    if v.is_finite() { v as i32 } else { 0 }
}

/// Nearest byte, halves to even, clamped: what a canvas does.
#[inline(always)]
pub fn byte(v: f64) -> u8 {
    v.round_ties_even() as u8
}

#[inline(always)]
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

#[inline(always)]
pub fn smoothstep(e0: f64, e1: f64, v: f64) -> f64 {
    let t = clamp((v - e0) / (e1 - e0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Length of (a, b), summed like V8 does it.
pub fn hypot(a: f64, b: f64) -> f64 {
    length([a, b])
}

/// Length of a vector, summed like V8 does it.
pub fn length<const N: usize>(v: [f64; N]) -> f64 {
    let v = v.map(f64::abs);
    let max = v.iter().fold(0.0, |m, &a| if a > m { a } else { m });
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut lost) = (0.0f64, 0.0f64);
    for v in v {
        let n = v / max;
        let term = n * n - lost;
        let next = sum + term;
        lost = (next - sum) - term;
        sum = next;
    }
    sum.sqrt() * max
}

/// The order of two numbers; what is no number is like any other.
pub fn order(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}

#[inline(always)]
pub fn red(p: u32) -> u32 {
    p & 255
}
#[inline(always)]
pub fn green(p: u32) -> u32 {
    (p >> 8) & 255
}
#[inline(always)]
pub fn blue(p: u32) -> u32 {
    (p >> 16) & 255
}
/// A packed pixel with the alpha of `like`.
#[inline(always)]
pub fn pack(like: u32, r: u32, g: u32, b: u32) -> u32 {
    (like & 0xff00_0000) | (b << 16) | (g << 8) | r
}

/// Luma (Rec. 601).
#[inline(always)]
pub fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}
/// Luma of a packed colour.
#[inline(always)]
pub fn luma_of(p: u32) -> f64 {
    luma(red(p) as f64, green(p) as f64, blue(p) as f64)
}
/// |R − Y| + |B − Y| of a packed colour.
#[inline(always)]
pub fn chroma_of(p: u32) -> f64 {
    let y = luma_of(p);
    (red(p) as f64 - y).abs() + (blue(p) as f64 - y).abs()
}

/// The colour of skin in normal light, fair to dark (a rule for red, green and blue, and a box in Cb and Cr). Wood, cardboard and
/// beige surfaces pass as well.
pub fn is_skin(p: u32) -> bool {
    has_skin_colour(red(p) as f64, green(p) as f64, blue(p) as f64)
}

/// The same for a colour that is no pixel.
pub fn has_skin_colour(r: f64, g: f64, b: f64) -> bool {
    if r < 60.0 || g < 30.0 || b < 15.0 || r <= g || r <= b || r - g.min(b) < 15.0 || r - g < 10.0 {
        return false;
    }
    let cr = 128.0 + (0.5 * r - 0.418688 * g - 0.081312 * b);
    let cb = 128.0 + (-0.168736 * r - 0.331264 * g + 0.5 * b);
    (135.0..=180.0).contains(&cr) && (77.0..=130.0).contains(&cb)
}

/// Median of a small list; NaN of none.
pub fn median(values: &[f64]) -> f64 {
    let n = values.len();
    if n == 0 {
        return f64::NAN;
    }
    let mut a = values.to_vec();
    a.sort_unstable_by(f64::total_cmp);
    if n % 2 == 1 { a[(n - 1) / 2] } else { 0.5 * (a[n / 2 - 1] + a[n / 2]) }
}

/// The value in the middle of a list (the upper one of two); it gets sorted.
pub fn middle(v: &mut [f64]) -> f64 {
    v.sort_unstable_by(f64::total_cmp);
    v[v.len() / 2]
}
