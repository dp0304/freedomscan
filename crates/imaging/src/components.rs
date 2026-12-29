//! Connected components of a mask, found through its horizontal runs (union–find over runs).

/// The horizontal runs of a mask's set pixels, each with its connected component.
#[derive(Clone, Debug, Default)]
pub struct Runs {
    /// Runs start[y] … start[y + 1] − 1 lie in row y, left to right.
    pub start: Vec<usize>,
    /// First column of each run, and the column after its last.
    pub from: Vec<u32>,
    pub to: Vec<u32>,
    /// Component of each run: 1 … count, in raster order of the components' first pixels.
    pub component: Vec<u32>,
    pub count: usize,
}

impl Runs {
    /// Every run: its component, its row, its first column and the one after its last.
    pub fn iter(&self) -> impl Iterator<Item = (usize, usize, usize, usize)> + '_ {
        (0..self.start.len() - 1).flat_map(move |y| {
            (self.start[y]..self.start[y + 1]).map(move |k| (self.component[k] as usize, y, self.from[k] as usize, self.to[k] as usize))
        })
    }

    /// Pixels of each component, and the box around it (index = component).
    pub fn measured(&self, w: usize, h: usize) -> (Vec<u32>, Vec<Bounds>) {
        let mut area = vec![0u32; self.count + 1];
        let mut boxes = vec![Bounds::none(w, h); self.count + 1];
        for (c, y, a, b) in self.iter() {
            area[c] += (b - a) as u32;
            boxes[c].add(y, a, b);
        }
        (area, boxes)
    }
}

pub fn connected_runs(mask: &[u8], w: usize, h: usize, eight: bool) -> Runs {
    let mut start = vec![0usize; h + 1];
    let (mut from, mut to, mut parent) = (Vec::<u32>::new(), Vec::<u32>::new(), Vec::<u32>::new());
    // columns two runs must share: diagonal neighbours count in 8-connectivity
    let near = if eight { 0 } else { 1 };
    for (y, row) in mask.chunks_exact(w).take(h).enumerate() {
        let mut up = if y > 0 { start[y - 1] } else { from.len() };
        let up_end = start[y];
        let mut x = 0;
        while x < w {
            // empty stretches are skipped sixteen pixels at a time
            if row[x] == 0 {
                while x + 16 <= w && row[x..x + 16].iter().fold(0, |a, v| a | v) == 0 {
                    x += 16;
                }
                while x < w && row[x] == 0 {
                    x += 1;
                }
                continue;
            }
            let a = x as u32;
            while x < w && row[x] != 0 {
                x += 1;
            }
            let b = x as u32;
            let n = from.len();
            from.push(a);
            to.push(b);
            parent.push(n as u32);
            while up < up_end && to[up] < a + near {
                up += 1;
            }
            let mut k = up;
            while k < up_end && from[k] + near <= b {
                let (p, q) = (root(&mut parent, k), root(&mut parent, n));
                if p < q {
                    parent[q] = p as u32;
                } else {
                    parent[p] = q as u32;
                }
                k += 1;
            }
        }
        start[y + 1] = from.len();
    }
    numbered(start, from, to, parent)
}

/// The first run of the one that `x` belongs to.
fn root(parent: &mut [u32], mut x: usize) -> usize {
    while parent[x] as usize != x {
        parent[x] = parent[parent[x] as usize];
        x = parent[x] as usize;
    }
    x
}

/// Numbers for runs that know their parents. These are earlier runs, so one pass in order resolves them.
fn numbered(start: Vec<usize>, from: Vec<u32>, to: Vec<u32>, parent: Vec<u32>) -> Runs {
    let mut component = vec![0u32; from.len()];
    let mut count = 0;
    for r in 0..component.len() {
        component[r] = if parent[r] as usize == r {
            count += 1;
            count
        } else {
            component[parent[r] as usize]
        };
    }
    Runs { start, from, to, component, count: count as usize }
}

/// Areas of touching pixels with the same value (0: none of them), as `connected_runs` finds those of a mask; diagonal neighbours count.
pub fn regions(values: &[u8], w: usize, h: usize) -> Runs {
    let mut start = vec![0usize; h + 1];
    let (mut from, mut to, mut parent) = (Vec::<u32>::new(), Vec::<u32>::new(), Vec::<u32>::new());
    for (y, row) in values.chunks_exact(w).take(h).enumerate() {
        let above = &values[y.saturating_sub(1) * w..][..w];
        let mut up = if y > 0 { start[y - 1] } else { 0 };
        let up_end = start[y];
        let mut x = 0;
        while x < w {
            if row[x] == 0 {
                while x + 16 <= w && row[x..x + 16].iter().fold(0, |a, v| a | v) == 0 {
                    x += 16;
                }
                while x < w && row[x] == 0 {
                    x += 1;
                }
                continue;
            }
            let (a, value) = (x as u32, row[x]);
            while x < w && row[x] == value {
                x += 1;
            }
            let b = x as u32;
            let n = from.len();
            from.push(a);
            to.push(b);
            parent.push(n as u32);
            while up < up_end && to[up] < a {
                up += 1;
            }
            for k in (up..up_end).take_while(|&k| from[k] <= b) {
                if above[from[k] as usize] == value {
                    let (p, q) = (root(&mut parent, k), root(&mut parent, n));
                    parent[p.max(q)] = p.min(q) as u32;
                }
            }
        }
        start[y + 1] = from.len();
    }
    numbered(start, from, to, parent)
}

/// Connected components with a label plane and what each one is like (index = label, 0 = background).
#[derive(Clone, Debug)]
pub struct Components {
    pub count: usize,
    pub labels: Vec<u32>,
    pub area: Vec<u32>,
    pub boxes: Vec<Bounds>,
}

/// First column and row, and the ones after the last.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

impl Bounds {
    /// Nothing yet: a first run makes it its own.
    pub fn none(w: usize, h: usize) -> Self {
        Self { x0: w, y0: h, x1: 0, y1: 0 }
    }
    pub fn add(&mut self, y: usize, from: usize, to: usize) {
        self.x0 = self.x0.min(from);
        self.y0 = self.y0.min(y);
        self.x1 = self.x1.max(to);
        self.y1 = self.y1.max(y + 1);
    }
    pub fn width(&self) -> usize {
        self.x1.saturating_sub(self.x0)
    }
    pub fn height(&self) -> usize {
        self.y1.saturating_sub(self.y0)
    }
}

pub fn label_components(mask: &[u8], w: usize, h: usize, eight: bool) -> Components {
    components_of(&connected_runs(mask, w, h, eight), w, h)
}

pub fn components_of(runs: &Runs, w: usize, h: usize) -> Components {
    let mut labels = vec![0u32; w * h];
    for (c, y, a, b) in runs.iter() {
        labels[y * w + a..y * w + b].fill(c as u32);
    }
    let (area, boxes) = runs.measured(w, h);
    Components { count: runs.count, labels, area, boxes }
}
