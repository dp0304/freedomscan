/**
 * Sine and cosine out of plain sums and products. What `Math.sin` and `Math.cos` give differs in the last digit from one
 * JavaScript engine to the next, which is enough to move a place that lies just between two pixels. These are the same
 * everywhere, in the Rust version too (crates/imaging/src/trig.rs). For angles of a few turns, in radians.
 */

/** A quarter turn in two parts; the first has few enough digits for its multiples to be exact. */
const HIGH = 1.5707963267341256;
const LOW = 6.077100506506192e-11;

/** The sine of what is left after whole quarter turns, or its cosine, as the quarter has it. */
function wave(angle: number, shift: number): number {
  const turns = Math.round(angle / (Math.PI / 2));
  const x = angle - turns * HIGH - turns * LOW;
  const q = x * x;
  const quarter = (turns + shift) & 3;
  const v =
    quarter & 1
      ? 1 + q * (-1 / 2 + q * (1 / 24 + q * (-1 / 720 + q * (1 / 40320 + q * (-1 / 3628800 + q * (1 / 479001600 + q * (-1 / 87178291200 + q * (1 / 20922789888000))))))))
      : x + x * q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880 + q * (-1 / 39916800 + q * (1 / 6227020800 + q * (-1 / 1307674368000 + q * (1 / 355687428096000))))))));
  return quarter & 2 ? -v : v;
}

export const sin = (angle: number): number => wave(angle, 0);
export const cos = (angle: number): number => wave(angle, 1);
export const tan = (angle: number): number => sin(angle) / cos(angle);
