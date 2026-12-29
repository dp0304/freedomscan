//! Fourier transforms of small square tiles, two real planes at once: one as the real part, one as the imaginary part. Every butterfly
//! combines four whole rows, so the inner loops are long and free of twiddle factors.
use std::f64::consts::PI;

/// N rows of N numbers.
pub type Tile<const N: usize> = Vec<[f64; N]>;

pub fn tile<const N: usize>() -> Tile<N> {
    vec![[0.0; N]; N]
}

/// For tiles of N × N; N is a power of two from 8 on.
pub struct Fourier<const N: usize> {
    cos: [f64; N],
    sin: [f64; N],
    /// Row in which `forward` leaves frequency k, and from which `backward` takes it (its digits reversed).
    pub row: [usize; N],
}

/// Cosines and sines a butterfly turns its second, third and fourth row by.
type Turns = [(f64, f64); 3];

impl<const N: usize> Default for Fourier<N> {
    fn default() -> Self {
        let angle = |k: usize| (2.0 * PI * k as f64) / N as f64;
        let row = std::array::from_fn(|mut k| {
            let (mut place, mut row) = (N, 0);
            while place > 1 {
                let base = place.min(4);
                place /= base;
                row += (k % base) * place;
                k /= base;
            }
            row
        });
        Self { cos: std::array::from_fn(|k| libm::cos(angle(k))), sin: std::array::from_fn(|k| -libm::sin(angle(k))), row }
    }
}

impl<const N: usize> Fourier<N> {
    fn turns(&self, k: usize) -> Turns {
        [1, 2, 3].map(|i| (self.cos[i * k], self.sin[i * k]))
    }

    /// Down the columns. Frequency k ends up in `row[k]`.
    pub fn forward(&self, re: &mut [[f64; N]], im: &mut [[f64; N]]) {
        let mut q = N / 4;
        while q >= 1 {
            for g in (0..N).step_by(4 * q) {
                for n in 0..q {
                    let at = [0, 1, 2, 3].map(|i| g + n + i * q);
                    let (re, im) = (re.get_disjoint_mut(at).unwrap(), im.get_disjoint_mut(at).unwrap());
                    if n == 0 { apart::<N, false>(re, im, self.turns(0)) } else { apart::<N, true>(re, im, self.turns(n * (N / (4 * q)))) }
                }
            }
            if q == 2 {
                for m in [&mut *re, &mut *im] {
                    for [a, b] in m.as_chunks_mut::<2>().0 {
                        for (a, b) in a.iter_mut().zip(b) {
                            (*a, *b) = (*a + *b, *a - *b);
                        }
                    }
                }
            }
            q /= 4;
        }
    }

    /// The way back (N a power of four), not divided by N.
    pub fn backward(&self, re: &mut [[f64; N]], im: &mut [[f64; N]]) {
        let mut q = 1;
        while q < N {
            for g in (0..N).step_by(4 * q) {
                for n in 0..q {
                    let at = [0, 1, 2, 3].map(|i| g + n + i * q);
                    let (re, im) = (re.get_disjoint_mut(at).unwrap(), im.get_disjoint_mut(at).unwrap());
                    let turns = self.turns(n * (N / (4 * q))).map(|(c, s)| (c, -s));
                    if n == 0 { together::<N, false>(re, im, turns) } else { together::<N, true>(re, im, turns) }
                }
            }
            q *= 4;
        }
    }
}

#[inline(always)]
fn turn<const TURN: bool>(r: f64, i: f64, (c, s): (f64, f64)) -> (f64, f64) {
    if TURN { (r * c - i * s, r * s + i * c) } else { (r, i) }
}

#[inline(always)]
fn apart<const N: usize, const TURN: bool>([ra, rb, rc, rd]: [&mut [f64; N]; 4], [ia, ib, ic, id]: [&mut [f64; N]; 4], t: Turns) {
    for x in 0..N {
        let (p0, q0) = (ra[x] + rc[x], ia[x] + ic[x]);
        let (p1, q1) = (ra[x] - rc[x], ia[x] - ic[x]);
        let (p2, q2) = (rb[x] + rd[x], ib[x] + id[x]);
        let (p3, q3) = (ib[x] - id[x], rd[x] - rb[x]);
        (ra[x], ia[x]) = (p0 + p2, q0 + q2);
        (rb[x], ib[x]) = turn::<TURN>(p1 + p3, q1 + q3, t[0]);
        (rc[x], ic[x]) = turn::<TURN>(p0 - p2, q0 - q2, t[1]);
        (rd[x], id[x]) = turn::<TURN>(p1 - p3, q1 - q3, t[2]);
    }
}

#[inline(always)]
fn together<const N: usize, const TURN: bool>([ra, rb, rc, rd]: [&mut [f64; N]; 4], [ia, ib, ic, id]: [&mut [f64; N]; 4], t: Turns) {
    for x in 0..N {
        let (r0, i0) = (ra[x], ia[x]);
        let (r1, i1) = turn::<TURN>(rb[x], ib[x], t[0]);
        let (r2, i2) = turn::<TURN>(rc[x], ic[x], t[1]);
        let (r3, i3) = turn::<TURN>(rd[x], id[x], t[2]);
        let (p0, q0) = (r0 + r2, i0 + i2);
        let (p2, q2) = (r0 - r2, i0 - i2);
        let (p1, q1) = (r1 + r3, i1 + i3);
        let (p3, q3) = (r1 - r3, i1 - i3);
        (ra[x], ia[x]) = (p0 + p1, q0 + q1);
        (rc[x], ic[x]) = (p0 - p1, q0 - q1);
        (rb[x], ib[x]) = (p2 - q3, q2 + p3);
        (rd[x], id[x]) = (p2 + q3, q2 - p3);
    }
}

/// Rows become columns, in blocks of neighbouring cache lines.
pub fn transpose<const N: usize>(m: &mut [[f64; N]]) {
    for top in (0..N).step_by(8) {
        for left in (top..N).step_by(8) {
            for y in top..top + 8 {
                for x in if left == top { y + 1 } else { left }..left + 8 {
                    (m[y][x], m[x][y]) = (m[x][y], m[y][x]);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn there_and_back() {
        let f = Fourier::<64>::default();
        let (mut re, mut im) = (tile::<64>(), tile::<64>());
        for y in 0..64 {
            for x in 0..64 {
                re[y][x] = ((x * 7 + y * 13) % 31) as f64;
                im[y][x] = ((x * 5 + y * 3) % 17) as f64;
            }
        }
        let (r0, i0) = (re.clone(), im.clone());
        f.forward(&mut re, &mut im);
        f.backward(&mut re, &mut im);
        let near = |a: &Tile<64>, b: &Tile<64>| a.iter().flatten().zip(b.iter().flatten()).all(|(a, b)| (a / 64.0 - b).abs() < 1e-9);
        assert!(near(&re, &r0) && near(&im, &i0));
    }

    #[test]
    fn a_wave_is_one_frequency() {
        let f = Fourier::<128>::default();
        let (mut re, mut im) = (tile::<128>(), tile::<128>());
        for (y, row) in re.iter_mut().enumerate() {
            row.fill((2.0 * PI * 9.0 * y as f64 / 128.0).cos());
        }
        f.forward(&mut re, &mut im);
        for k in 0..128 {
            let size = re[f.row[k]][5].hypot(im[f.row[k]][5]);
            assert!((size - if k == 9 || k == 119 { 64.0 } else { 0.0 }).abs() < 1e-9, "{k}: {size}");
        }
    }
}
