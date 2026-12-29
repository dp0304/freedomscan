//! Tone curves over 256 levels.
use crate::num::clamp;

pub type Curve = [u8; 256];

/// Levels and gamma with a soft shoulder: up to `black` → 0, from `white` on → 255, gamma in between; the last `knee` levels below
/// white blend smoothly into 255 (no visible clipping edge in gradients).
pub fn levels(black: f64, white: f64, gamma: f64, knee: f64) -> Curve {
    let b = clamp(black, 0.0, 250.0);
    let white = clamp(white, b + 4.0, 255.0);
    std::array::from_fn(|v| {
        let v = v as f64;
        let mut o = 255.0 * libm::pow(clamp((v - b) / (white - b), 0.0, 1.0), gamma);
        if knee > 0.0 && v > white - knee && v < white {
            let s = (v - (white - knee)) / knee;
            o += (255.0 - o) * s * s;
        }
        (o + 0.5) as u8
    })
}

/// Smooth S-curve (contrast around `pivot`) between a black and a white point.
pub fn s_curve(black: f64, white: f64, contrast: f64, pivot: f64) -> Curve {
    let b = clamp(black, 0.0, 250.0);
    let white = clamp(white, b + 4.0, 255.0);
    let k = contrast.max(0.01);
    let sig = |t: f64| 1.0 / (1.0 + libm::exp(-k * (t - pivot)));
    let (s0, s1) = (sig(0.0), sig(1.0));
    std::array::from_fn(|v| ((255.0 * (sig(clamp((v as f64 - b) / (white - b), 0.0, 1.0)) - s0)) / (s1 - s0) + 0.5) as u8)
}

/// Through points (x, y), linear in between, lightly smoothed.
pub fn through(points: &[(f64, f64)]) -> Curve {
    let mut k = 0;
    let line: [f32; 256] = std::array::from_fn(|v| {
        let v = v as f64;
        while k + 2 < points.len() && v > points[k + 1].0 {
            k += 1;
        }
        let ((x0, y0), (x1, y1)) = (points[k], points[k + 1]);
        clamp(y0 + ((y1 - y0) * (v - x0)) / (x1 - x0), 0.0, 255.0) as f32
    });
    std::array::from_fn(|v| {
        if v == 0 || v == 255 {
            return line[v] as u8;
        }
        let sum = (-12..=12).fold(0.0, |s, d| s + line[(v as i32 + d).clamp(0, 255) as usize] as f64);
        (sum / 25.0 + 0.5) as u8
    })
}

/// From this level on a curve prints (nearly) pure white.
pub fn white_from(curve: &Curve) -> i32 {
    let mut v = 255;
    while v > 0 && curve[v - 1] >= 250 {
        v -= 1;
    }
    v as i32
}
