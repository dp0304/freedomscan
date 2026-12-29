//! Strokes, connected pieces of ink, and the lines they form.
use std::collections::HashMap;

use super::Class;
use crate::components::{Runs, components_of, connected_runs};
use crate::num::{median, order};

/// The box around a stroke (its first and last columns and rows), and its pixels.
#[derive(Clone, Copy, Debug)]
pub(super) struct Stroke {
    pub x0: f64,
    pub x1: f64,
    pub y0: f64,
    pub y1: f64,
    pub area: f64,
}

impl Stroke {
    pub fn w(&self) -> f64 {
        self.x1 - self.x0 + 1.0
    }
    pub fn h(&self) -> f64 {
        self.y1 - self.y0 + 1.0
    }
    /// Twice the height of its middle.
    pub fn middle(&self) -> f64 {
        self.y0 + self.y1
    }
}

/// The strokes 1 … of a page (0 is none of them).
pub(super) struct Strokes {
    pub count: usize,
    pub w: usize,
    pub h: usize,
    /// Stroke of every pixel.
    pub labels: Vec<u32>,
    pub runs: Runs,
    pub all: Vec<Stroke>,
}

impl Strokes {
    pub fn of(ink: &[u8], w: usize, h: usize) -> Self {
        let runs = connected_runs(ink, w, h, true);
        let parts = components_of(&runs, w, h);
        let all = parts.boxes.iter().zip(&parts.area).map(|(b, &area)| Stroke {
            x0: b.x0 as f64,
            x1: b.x1 as f64 - 1.0,
            y0: b.y0 as f64,
            y1: b.y1 as f64 - 1.0,
            area: area as f64,
        });
        Self { count: parts.count, w, h, all: all.collect(), labels: parts.labels, runs }
    }

    /// Those of a class.
    pub fn each<'a>(&'a self, cls: &'a [Class], class: Class) -> impl Iterator<Item = usize> + 'a {
        (1..=self.count).filter(move |&l| cls[l] == class)
    }

    /// Strokes that follow each other on a line, letter by letter.
    pub fn runs_of(&self, strokes: &[usize], text: f64) -> Vec<Vec<usize>> {
        let s = |l: usize| &self.all[l];
        let mut ls = strokes.to_vec();
        ls.sort_by(|&a, &b| order(s(a).x0, s(b).x0));
        let mut sets = Sets::new(ls.len());
        for i in 0..ls.len() {
            let a = s(ls[i]);
            for j in i + 1..ls.len() {
                let b = s(ls[j]);
                if b.x0 - a.x1 > text {
                    break;
                }
                let small = a.h().min(b.h());
                let apart = if small < 0.5 * text {
                    (a.middle() - b.middle()).abs() / 2.0 > 0.6 * text.max(a.h()).max(b.h())
                } else {
                    a.y1.min(b.y1) - a.y0.max(b.y0) + 1.0 < 0.4 * small
                };
                if !apart {
                    sets.join(i, j);
                }
            }
        }
        sets.groups(&ls)
    }

    /// Runs of one height and darkness that stand on one line, with room between them.
    pub fn lines_of(&self, runs: Vec<Vec<usize>>, text: f64, dark: impl Fn(usize) -> f64) -> Vec<Vec<usize>> {
        struct Line {
            ls: Vec<usize>,
            x0: f64,
            x1: f64,
            y0: f64,
            y1: f64,
            dark: f64,
        }
        let mut lines: Vec<Line> = runs
            .into_iter()
            .map(|ls| {
                let sorted = |of: fn(&Stroke) -> f64| {
                    let mut v: Vec<f64> = ls.iter().map(|&l| of(&self.all[l])).collect();
                    v.sort_unstable_by(f64::total_cmp);
                    v
                };
                let (tops, feet) = (sorted(|s| s.y0), sorted(|s| s.y1));
                let last = (ls.len() - 1) as f64;
                Line {
                    x0: sorted(|s| s.x0)[0],
                    x1: sorted(|s| s.x1)[ls.len() - 1],
                    y0: tops[(0.2 * last) as usize],
                    y1: feet[(0.8 * last) as usize],
                    dark: median(&ls.iter().map(|&l| dark(l)).collect::<Vec<_>>()),
                    ls,
                }
            })
            .collect();
        lines.sort_by(|a, b| order(a.x0, b.x0));
        let mut out: Vec<Line> = Vec::new();
        for b in lines {
            let h = b.y1 - b.y0 + 1.0;
            let line = out.iter_mut().find(|a| {
                let g = a.y1 - a.y0 + 1.0;
                b.x0 - a.x1 <= 3.0 * text
                    && (a.y0 + a.y1 - b.y0 - b.y1).abs() <= 0.4 * g.min(h)
                    && g.max(h) <= 1.35 * g.min(h)
                    && (a.dark - b.dark).abs() <= 0.1
            });
            match line {
                Some(a) => {
                    a.ls.extend(b.ls);
                    a.x1 = a.x1.max(b.x1);
                }
                None => out.push(b),
            }
        }
        out.into_iter().map(|b| b.ls).collect()
    }

    /// How high the strokes of a run are, and which share of its neighbouring ones (`pairs` of them) begin and end at the same height.
    pub fn evenness(&self, run: &[usize]) -> Evenness {
        let mut heights: Vec<f64> = run.iter().map(|&l| self.all[l].h()).collect();
        heights.sort_unstable_by(f64::total_cmp);
        let high = heights[(0.8 * (heights.len() - 1) as f64) as usize];
        let tall: Vec<&Stroke> = run.iter().map(|&l| &self.all[l]).filter(|s| s.h() >= 0.6 * high).collect();
        let near = (0.045 * high).max(1.0);
        let (mut pairs, mut even) = (0, 0);
        for (i, a) in tall.iter().enumerate() {
            for b in &tall[i + 1..] {
                if (a.x0 + a.x1 - b.x0 - b.x1).abs() / 2.0 > 4.0 * high {
                    continue;
                }
                pairs += 1;
                even += usize::from((a.y1 - b.y1).abs() <= near && (a.y0 - b.y0).abs() <= near);
            }
        }
        Evenness { high, pairs, even: if pairs > 0 { even as f64 / pairs as f64 } else { 0.0 } }
    }
}

pub(super) struct Evenness {
    pub high: f64,
    pub pairs: usize,
    pub even: f64,
}

/// Things that get together, by their numbers.
pub(super) struct Sets(Vec<usize>);

impl Sets {
    pub fn new(count: usize) -> Self {
        Self((0..count).collect())
    }
    /// Who stands for the set of `a`.
    pub fn of(&mut self, mut a: usize) -> usize {
        while self.0[a] != a {
            self.0[a] = self.0[self.0[a]];
            a = self.0[a];
        }
        a
    }
    pub fn join(&mut self, a: usize, b: usize) {
        let (a, b) = (self.of(a), self.of(b));
        self.0[a] = b;
    }
    /// The members of each set, named by `names`: both in the order in which they come.
    pub fn groups(&mut self, names: &[usize]) -> Vec<Vec<usize>> {
        let mut at = HashMap::new();
        let mut out: Vec<Vec<usize>> = Vec::new();
        for (i, &name) in names.iter().enumerate() {
            let k = *at.entry(self.of(i)).or_insert_with(|| {
                out.push(Vec::new());
                out.len() - 1
            });
            out[k].push(name);
        }
        out
    }
}
