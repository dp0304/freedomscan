//! A number by which photos of the same thing are found again.
use crate::image::Image;
use crate::plane::{floats, luma_plane};
use crate::resample::{fast_downscale, resample_plane};

/// 64 bits: whether the brightness goes up from each of 9 × 8 cells to the one right of it, row by row, the first one highest.
pub fn difference_hash(img: &Image) -> u64 {
    let small = fast_downscale(img, 256);
    let cells = resample_plane(&floats(&luma_plane(&small)), small.width, small.height, 9, 8);
    let ups = cells.as_chunks::<9>().0.iter().flat_map(|row| row.windows(2).map(|p| u64::from(p[1] > p[0])));
    ups.fold(0, |bits, up| bits << 1 | up)
}
