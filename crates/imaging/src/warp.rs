//! Perspective: a page cut out of a photo along its corners and laid straight.
use crate::geometry::{dist, homography};
use crate::image::{Image, Point, Quad};
use crate::num::{byte, round};
use crate::resample::resize;

/// Lengths of the two sides of the page: the longer one of opposite edges.
fn sides([tl, tr, br, bl]: Quad) -> (f64, f64) {
    (dist(tl, tr).max(dist(bl, br)), dist(tl, bl).max(dist(tr, br)))
}

/// Width / height of the page and a size that keeps its resolution. The proportions come from the perspective (Zhang & He,
/// "Whiteboard scanning and image enhancement", 2007), with the picture's centre as the principal point; where that says
/// nothing, from the lengths of the edges.
pub fn page_size(quad: Quad, width: usize, height: usize) -> (f64, usize, usize) {
    let (across, down) = sides(quad);
    let visible = across / down.max(1e-9);
    let sized = |aspect: f64| {
        let to = |v: f64| round(v).max(1.0) as usize;
        if aspect < visible { (aspect, to(across), to(across / aspect)) } else { (aspect, to(down * aspect), to(down)) }
    };
    if !(across > 1.0 && down > 1.0) {
        return sized(visible);
    }
    sized(true_aspect(quad, width as f64, height as f64, visible).unwrap_or(visible))
}

fn true_aspect([tl, tr, br, bl]: Quad, width: f64, height: f64, visible: f64) -> Option<f64> {
    let (u0, v0) = (width / 2.0, height / 2.0);
    let [m1, m2, m3, m4] = [tl, tr, bl, br].map(|p| [p.x, p.y, 1.0]);
    let cross = |a: [f64; 3], b: [f64; 3]| [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let c14 = cross(m1, m4);
    let k2 = dot(c14, m3) / dot(cross(m2, m4), m3);
    let k3 = dot(c14, m2) / dot(cross(m3, m4), m2);
    if !k2.is_finite() || !k3.is_finite() {
        return None;
    }
    let n2 = [k2 * m2[0] - m1[0], k2 * m2[1] - m1[1], k2 - 1.0];
    let n3 = [k3 * m3[0] - m1[0], k3 * m3[1] - m1[1], k3 - 1.0];
    let side = width.max(height);
    let mut f = 0.8 * side; // ≈ 65–70° field of view: a phone's main camera
    let prod = n2[2] * n3[2];
    if n2[2].abs() > 1e-4 && n3[2].abs() > 1e-4 {
        let f2 = -(n2[0] * n3[0] - (n2[0] * n3[2] + n2[2] * n3[0]) * u0
            + prod * u0 * u0
            + (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + prod * v0 * v0))
            / prod;
        if f2 > 0.0 && f2.is_finite() {
            let fc = f2.sqrt();
            if fc > 0.3 * side && fc < 5.0 * side {
                f = fc;
            }
        }
    } else if n2[2].abs() <= 1e-4 && n3[2].abs() <= 1e-4 {
        // no perspective: the proportions of the parallelogram itself
        let a = ((n2[0] * n2[0] + n2[1] * n2[1]) / (n3[0] * n3[0] + n3[1] * n3[1])).sqrt();
        return (a.is_finite() && a > 0.0).then_some(a);
    }
    let q = |n: [f64; 3]| {
        let x = (n[0] - u0 * n[2]) / f;
        let y = (n[1] - v0 * n[2]) / f;
        x * x + y * y + n[2] * n[2]
    };
    let aspect = (q(n2) / q(n3)).sqrt();
    (aspect.is_finite() && aspect > 0.0 && aspect / visible <= 2.5 && visible / aspect <= 2.5).then_some(aspect)
}

/// Share of the page left out on each side with `trim`: corners that were found are right to a pixel or two, and a sliver
/// of desk beside the paper turns into a dashed line in black and white.
const TRIM: f64 = 0.0015;

/// The corners moved inwards by a share of the sides that meet there.
fn trimmed([tl, tr, br, bl]: Quad, share: f64) -> Quad {
    let inwards =
        |p: Point, a: Point, b: Point| Point { x: p.x + share * (a.x + b.x - 2.0 * p.x), y: p.y + share * (a.y + b.y - 2.0 * p.y) };
    [inwards(tl, tr, bl), inwards(tr, tl, br), inwards(br, bl, tr), inwards(bl, br, tl)]
}

/// The page inside `quad` as a width × height picture. None when the corners lie on a line.
pub fn warp_perspective(img: &Image, quad: Quad, width: usize, height: usize, trim: bool) -> Option<Image> {
    let quad = if trim { trimmed(quad, TRIM) } else { quad };
    let (w, h) = (width as f64, height as f64);
    // Far more pixels than are wanted: shrink first, bilinear sampling alone would alias.
    let shrink = [dist(quad[0], quad[1]) / w, dist(quad[3], quad[2]) / w, dist(quad[0], quad[3]) / h, dist(quad[1], quad[2]) / h]
        .into_iter()
        .fold(f64::MIN, f64::max);
    let frame = [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)].map(|(x, y)| Point { x, y });
    if shrink >= 2.0 {
        let to = |n: usize| round(n as f64 / shrink.floor()).max(1.0) as usize;
        let small = resize(img, to(img.width), to(img.height));
        let (kx, ky) = (small.width as f64 / img.width as f64, small.height as f64 / img.height as f64);
        let m = homography(frame, quad.map(|p| Point { x: p.x * kx, y: p.y * ky }))?;
        return Some(sample(&small, &m, width, height));
    }
    Some(sample(img, &homography(frame, quad)?, width, height))
}

/// Every pixel centre taken through `m` and read from the picture between its four neighbours.
fn sample(img: &Image, m: &[f64; 9], width: usize, height: usize) -> Image {
    let &[a, b, c, d, e, f, g, h, k] = m;
    let (w, rows) = (img.width, img.height);
    let (right, bottom) = (w as f64 - 1.0, rows as f64 - 1.0);
    let src = &img.px[..];
    assert!(src.len() == w * rows && w > 0 && rows > 0 && src.len() < i32::MAX as usize);
    let mut px = vec![0u32; width * height];
    let mut at = vec![(0f64, 0f64); width];
    for (y, to) in px.chunks_exact_mut(width).enumerate() {
        let v = y as f64 + 0.5;
        let mut nx = a * 0.5 + b * v + c;
        let mut ny = d * 0.5 + e * v + f;
        let mut nz = g * 0.5 + h * v + k;
        for p in &mut at {
            let iz = 1.0 / nz;
            *p = (nx * iz - 0.5, ny * iz - 0.5);
            nx += a;
            ny += d;
            nz += g;
        }
        for (o, &(sx, sy)) in to.iter_mut().zip(&at) {
            // (a picture of nothing: NaN reads the first pixel)
            let sx = if sx > 0.0 { if sx > right { right } else { sx } } else { 0.0 };
            let sy = if sy > 0.0 { if sy > bottom { bottom } else { sy } } else { 0.0 };
            // SAFETY: 0 ≤ sx ≤ w − 1 and 0 ≤ sy ≤ rows − 1
            let (x0, y0) = unsafe { (sx.to_int_unchecked::<i32>(), sy.to_int_unchecked::<i32>()) };
            let i = y0 as usize * w + x0 as usize;
            let next = usize::from(x0 as usize + 1 < w);
            let under = if y0 as usize + 1 < rows { w } else { 0 };
            // SAFETY: i + next and i + under stay inside the row and the picture by the lines above
            let near = unsafe {
                [*src.get_unchecked(i), *src.get_unchecked(i + next), *src.get_unchecked(i + under), *src.get_unchecked(i + under + next)]
            };
            *o = mix(near, sx - x0 as f64, sy - y0 as f64);
        }
    }
    Image::new(width, height, px)
}

/// Four pixels weighted by where a point lies between them. Single precision will do, but for a value so close to the middle
/// between two that it could be rounded to the other side.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
fn mix(p: [u32; 4], fx: f64, fy: f64) -> u32 {
    use core::arch::wasm32::*;
    let (u, v) = (fx as f32, fy as f32);
    let (u1, v1) = (1.0 - u, 1.0 - v);
    let all = u32x4(p[0], p[1], p[2], p[3]);
    let (upper, lower) = (u16x8_extend_low_u8x16(all), u16x8_extend_high_u8x16(all));
    let part = |v: v128, k: f32| f32x4_mul(f32x4_convert_u32x4(v), f32x4_splat(k));
    let top = f32x4_add(part(u32x4_extend_low_u16x8(upper), u1 * v1), part(u32x4_extend_high_u16x8(upper), u * v1));
    let sum = f32x4_add(f32x4_add(top, part(u32x4_extend_low_u16x8(lower), u1 * v)), part(u32x4_extend_high_u16x8(lower), u * v));
    let near = f32x4_nearest(sum);
    if v128_any_true(f32x4_gt(f32x4_abs(f32x4_sub(sum, near)), f32x4_splat(CLOSE))) {
        return mix_exactly(p, fx, fy);
    }
    let whole = i32x4_trunc_sat_f32x4(near);
    let half = u16x8_narrow_i32x4(whole, whole);
    u32x4_extract_lane::<0>(u8x16_narrow_i16x8(half, half))
}

#[cfg(not(target_arch = "wasm32"))]
#[inline(always)]
fn mix(p: [u32; 4], fx: f64, fy: f64) -> u32 {
    let (u, v) = (fx as f32, fy as f32);
    let (u1, v1) = (1.0 - u, 1.0 - v);
    let k = [u1 * v1, u * v1, u1 * v, u * v];
    let c: [[f32; 4]; 4] = p.map(|p| p.to_le_bytes().map(f32::from));
    let sum: [f32; 4] = std::array::from_fn(|i| c[0][i] * k[0] + c[1][i] * k[1] + c[2][i] * k[2] + c[3][i] * k[3]);
    let near = sum.map(f32::round_ties_even);
    if (0..4).any(|i| (sum[i] - near[i]).abs() > CLOSE) {
        return mix_exactly(p, fx, fy);
    }
    u32::from_le_bytes(near.map(|v| v as u8))
}

/// So close to the middle between two values the exact sum decides.
const CLOSE: f32 = 0.5 - 1.0 / 2048.0;

#[cold]
#[inline(never)]
fn mix_exactly(p: [u32; 4], fx: f64, fy: f64) -> u32 {
    let k = [(1.0 - fx) * (1.0 - fy), fx * (1.0 - fy), (1.0 - fx) * fy, fx * fy];
    let p = p.map(|p| p.to_le_bytes().map(f64::from));
    u32::from_le_bytes(std::array::from_fn(|c| byte(p[0][c] * k[0] + p[1][c] * k[1] + p[2][c] * k[2] + p[3][c] * k[3])))
}
