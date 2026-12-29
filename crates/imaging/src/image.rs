//! Pictures and points.

/// A picture: packed pixels `0xAABBGGRR` row by row, in memory the bytes R, G, B, A of a canvas.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Image {
    pub width: usize,
    pub height: usize,
    pub px: Vec<u32>,
}

impl Image {
    pub fn new(width: usize, height: usize, px: Vec<u32>) -> Self {
        assert!(px.len() == width * height, "pixels do not match the size");
        Self { width, height, px }
    }

    pub fn long_side(&self) -> usize {
        self.width.max(self.height)
    }

    pub fn is_opaque(&self) -> bool {
        self.px.chunks(4096).all(|c| c.iter().fold(u32::MAX, |a, p| a & p) >= 0xff00_0000)
    }
}

/// Continuous pixel coordinates: pixel (i, j) covers [i, i + 1) × [j, j + 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// Corners of a page: top left, top right, bottom right, bottom left.
pub type Quad = [Point; 4];
