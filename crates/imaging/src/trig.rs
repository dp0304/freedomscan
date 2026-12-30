//! Sine and cosine out of plain sums and products. What JavaScript engines give for them differs in the last digit, which is enough to
//! move a place that lies just between two pixels; `packages/imaging/src/internal/trig.ts` does the same as this file. For angles of a
//! few turns, in radians. (Where nothing hangs on the last digit, `libm` does.)
use std::f64::consts::FRAC_PI_2;

use crate::num::round;

/// A quarter turn in two parts; the first has few enough digits for its multiples to be exact.
const HIGH: f64 = 1.5707963267341256;
const LOW: f64 = 6.077100506506192e-11;

/// 1/n! with changing signs: for the cosine from 1/2! on, for the sine from 1/3! on.
const COS: [f64; 8] = [
    -1.0 / 2.0,
    1.0 / 24.0,
    -1.0 / 720.0,
    1.0 / 40320.0,
    -1.0 / 3628800.0,
    1.0 / 479001600.0,
    -1.0 / 87178291200.0,
    1.0 / 20922789888000.0,
];
const SIN: [f64; 8] = [
    -1.0 / 6.0,
    1.0 / 120.0,
    -1.0 / 5040.0,
    1.0 / 362880.0,
    -1.0 / 39916800.0,
    1.0 / 6227020800.0,
    -1.0 / 1307674368000.0,
    1.0 / 355687428096000.0,
];

/// The sine of what is left after whole quarter turns, or its cosine, as the quarter has it.
#[inline]
fn wave(angle: f64, shift: i32) -> f64 {
    let turns = round(angle / FRAC_PI_2);
    let x = angle - turns * HIGH - turns * LOW;
    let q = x * x;
    let series = |k: &[f64; 8]| k.iter().rev().fold(0.0, |sum, k| k + q * sum);
    let quarter = turns as i32 + shift;
    let v = if quarter & 1 != 0 { 1.0 + q * series(&COS) } else { x + x * q * series(&SIN) };
    if quarter & 2 != 0 { -v } else { v }
}

pub fn sin(angle: f64) -> f64 {
    wave(angle, 0)
}
pub fn cos(angle: f64) -> f64 {
    wave(angle, 1)
}
pub fn tan(angle: f64) -> f64 {
    sin(angle) / cos(angle)
}

#[cfg(test)]
mod tests {
    use super::{cos, sin, tan};

    #[test]
    fn is_right_to_the_last_digits() {
        for k in -2000..2000 {
            let a = k as f64 * 0.0137;
            assert!((sin(a) - libm::sin(a)).abs() < 3e-16, "{a}");
            assert!((cos(a) - libm::cos(a)).abs() < 3e-16, "{a}");
            assert!((tan(a) - libm::tan(a)).abs() < 1e-13 * libm::tan(a).abs().max(1.0).powi(2), "{a}");
        }
        assert_eq!((sin(0.0), cos(0.0)), (0.0, 1.0));
    }
}
