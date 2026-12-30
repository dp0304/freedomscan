//! Finds the four corners of a page in a photo.
//!
//!  1. Brightness and colour of a small copy (640 pixels on the long side), with print, ruled lines and coloured strokes
//!     closed, so that only the outline of the page and large things give edges (`edges`).
//!  2. Candidates (`candidates`): the largest light or dark area, long edges and what several of them enclose; when that is
//!     not convincing (a white page on a white table, granite, glare) once more with faint edges and with pairs of straight
//!     lines that face each other. Every side is moved to the edges next to it (`outline`): that reaches the straight outer
//!     edge of things with round corners (cards, passports), whose hull cuts the corners.
//!  3. An outline is as good as the edges under its sides, unless these separate nothing (a line on the page). What is
//!     expected may favour a shape, and an outline in a plain frame (a screen, a whiteboard, a book's cover) beats the frame.
//!  4. A page, or a part of it (`parts`)? The photograph on a page has sharper edges than the page on a white desk.
//!  5. A photo that has been taken gets a longer look (`judge`): what was found so far is one candidate among many.
//!  6. The picture may be the page already (`whole_page`).
use std::cell::LazyCell;

use crate::channel::Histogram;
use crate::geometry::{dist, point_in_convex, polygon_area, polygon_mask};
use crate::image::{Image, Point, Quad};
use crate::morph::{dilate, erode};
use crate::num::{blue, clamp, green, middle, red, round};
use crate::resample::fast_downscale;
use crate::sort;
use edges::{Edge, Edges, Gradient, smooth};
use evidence::Lines;
use outline::{Scored, best_first, centre, cut_off, evaluate, peel, refine, refine_far, shortest, side_step};
use parts::{PRINT, grown, is_sheet, page_around, proportion};
use tones::Tones;
use whole_page::{Print, is_paper_rim, is_square, print_of};

pub mod bowed;
pub mod candidates;
pub mod edges;
pub mod evidence;
pub mod judge;
pub mod outline;
pub mod parts;
pub mod regions;
pub mod side;
pub mod tones;
pub mod whole_page;

/// What is in front of the camera.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Kind {
    #[default]
    Page,
    /// ID-1, 85.6 × 54 mm.
    Card,
    /// The page with the photo, or the open booklet.
    Passport,
    /// An open book.
    Spread,
}

impl Kind {
    /// Longer side by shorter side, of things that have but one shape.
    pub fn proportion(self) -> Option<f64> {
        match self {
            Kind::Card => Some(85.6 / 53.98),
            Kind::Passport => Some(125.0 / 88.0),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Options {
    /// The longer side of the copy that is looked at.
    pub side: usize,
    /// Below this confidence there is no answer.
    pub least: f64,
    /// Smallest area of a page, as a share of the picture.
    pub area: f64,
    pub expect: Kind,
    /// A photo that has been taken, or a picture somebody has chosen: it is looked at for two to three times as long, and it
    /// may be the page already. Otherwise a camera's live picture.
    pub whole: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Found {
    pub quad: Quad,
    /// 0 … 1.
    pub confidence: f64,
    /// Per side, the share of it with an edge under it.
    pub support: [f64; 4],
    /// False when the outline should be looked at before the page is cut.
    pub reliable: bool,
    /// The picture is the page already: `quad` is its own frame.
    pub whole: bool,
}

/// How well the shape of an outline fits what is expected: 0.35 … 1.
fn fits(q: &Quad, w: usize, h: usize, expect: Kind) -> f64 {
    let Some(target) = expect.proportion() else { return 1.0 };
    let off = libm::log(proportion(q, w, h) / target).abs();
    clamp(1.0 - (off - 0.06).max(0.0) * 4.0, 0.35, 1.0)
}

/// Every candidate, moved to the edges next to it in three ways, with its score; the best first.
fn score_all(candidates: &[Quad], e: &Edges, min_area: f64) -> Vec<Scored> {
    let mut out: Vec<Scored> = Vec::new();
    for c in candidates {
        let refined = if e.is_empty() { [None; 3] } else { [refine_far(c, e, true), refine_far(c, e, false), refine(c, e)] };
        for (i, q) in refined.iter().chain([&Some(*c)]).enumerate() {
            if let Some(mut s) = q.as_ref().and_then(|q| evaluate(q, e, min_area)) {
                s.bright = i == 0;
                out.push(s);
            }
        }
    }
    best_first(&mut out);
    out
}

/// The first `n` that are not the same outline once more.
fn distinct(scored: &[Scored], n: usize) -> Vec<&Scored> {
    let mut out: Vec<&Scored> = Vec::new();
    for s in scored {
        if out.len() >= n {
            break;
        }
        if !out.iter().any(|o| o.quad.iter().zip(&s.quad).all(|(a, b)| dist(*a, *b) < 4.0)) {
            out.push(s);
        }
    }
    out
}

/// The farthest corner between two outlines.
fn farthest(a: &Quad, b: &Quad) -> f64 {
    a.iter().zip(b).fold(0.0, |m, (a, b)| m.max(dist(*a, *b)))
}

/// Is `inner` an outline in a plain frame `outer` (a screen's bezel, a whiteboard's frame, a book's cover, the sheet under a
/// card)? What lies between the two must be of one tone, and darker than the inside. A photo printed on a page has text there.
fn framed_by(inner: &Quad, outer: &Quad, luma: &[u8], w: usize, h: usize) -> bool {
    if !inner.iter().all(|p| point_in_convex(*p, outer, 1.0)) {
        return false;
    }
    let share = polygon_area(inner) / polygon_area(outer);
    if !(0.3..=0.97).contains(&share) {
        return false;
    }
    let (out, inn) = (polygon_mask(outer, w, h), polygon_mask(inner, w, h));
    // two pixels away from both outlines
    let (out, around, core) = (erode(&out, w, 2, 2), dilate(&inn, w, 2, 2), erode(&inn, w, 3, 3));
    let (mut band, mut inside): (Histogram, Histogram) = ([0; 256], [0; 256]);
    for i in 0..w * h {
        if out[i] != 0 && around[i] == 0 {
            band[luma[i] as usize] += 1;
        } else if core[i] != 0 {
            inside[luma[i] as usize] += 1;
        }
    }
    let count = |bins: &Histogram| bins.iter().sum::<u32>();
    let (nb, ni) = (count(&band), count(&inside));
    if nb < 50 || ni < 50 {
        return false;
    }
    let middle = |bins: &Histogram, n: u32| {
        let mut sum = 0;
        bins.iter().position(|&k| {
            sum += k;
            sum as f64 >= n as f64 / 2.0
        })
    };
    let (frame, light) = (middle(&band, nb).unwrap_or(255), middle(&inside, ni).unwrap_or(255));
    let near: u32 = band[frame.saturating_sub(25)..=(frame + 25).min(255)].iter().sum();
    near as f64 >= 0.6 * nb as f64 && light >= frame + 25
}

/// Is there a frame in `q`: on three sides at least, a strip just inside the outline much darker than what is a little further in?
fn has_frame(q: &Quad, luma: &[u8], w: usize, h: usize) -> bool {
    let (c, short) = (centre(q), shortest(q));
    let framed = (0..4).filter(|&i| {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        let len = crate::geometry::some(dist(a, b));
        let (mut nx, mut ny) = (-(b.y - a.y) / len, (b.x - a.x) / len);
        if (c.x - a.x) * nx + (c.y - a.y) * ny < 0.0 {
            (nx, ny) = (-nx, -ny);
        }
        let strip = |from: f64, to: f64| {
            let mut values: Vec<f64> = Vec::new();
            let mut t = 0.2;
            while t <= 0.8 {
                let mut d = from;
                while d <= to {
                    let (x, y) = (a.x + (b.x - a.x) * t + nx * d, a.y + (b.y - a.y) * t + ny * d);
                    values.extend(crate::geometry::pixel_at(x, y, w, h).map(|i| luma[i] as f64));
                    d += 1.0;
                }
                t += 0.04;
            }
            if values.is_empty() { 0.0 } else { middle(&mut values) }
        };
        let outer = strip(2.0, (0.035 * short).max(3.0));
        let inner = strip(0.08 * short, 0.14 * short);
        inner - outer >= 20.0
    });
    framed.count() >= 3
}

/// The picture as the finders see it.
struct Scene<'a> {
    w: usize,
    h: usize,
    luma: &'a [u8],
    min_area: f64,
    expect: Kind,
    print: LazyCell<Print, Box<dyn FnOnce() -> Print + 'a>>,
    fine: LazyCell<Edges<'a>, Box<dyn FnOnce() -> Edges<'a> + 'a>>,
}

impl Scene<'_> {
    /// Cards and passports have a shape of their own; what they lie on, or are bound into, is no page around them.
    fn has_parts(&self) -> bool {
        self.expect.proportion().is_none()
    }

    fn fit(&self, q: &Quad) -> f64 {
        fits(q, self.w, self.h, self.expect)
    }

    /// Where outlines are faint, the print tells: a page holds its own.
    fn holds(&self, q: &Quad) -> f64 {
        let all = if self.has_parts() { self.print.at.len() } else { 0 };
        let share = if all >= 2 * PRINT { 1.0 - 0.5 * self.print.outside(Some(q), None) as f64 / all as f64 } else { 1.0 };
        share * self.fit(q)
    }

    /// The outline to take of all that were scored on `e`.
    fn select(&self, scored: &[Scored], e: &Edges, prior: &dyn Fn(&Quad) -> f64) -> Option<Scored> {
        let (w, h) = (self.w, self.h);
        let mut ranked: Vec<(&Scored, f64)> = scored.iter().map(|s| (s, s.rank * prior(&s.quad))).collect();
        sort::down_by(&mut ranked, |r| r.1);
        let (mut best, mut rank) = ranked.first().map(|b| (b.0.clone(), b.1))?;
        // the same thing fitted to edges that are lighter inside (the board in its frame, the pages in the cover) beats a
        // fit that mixes in the frame's outer edge
        if !best.bright {
            let near = 0.06 * w.max(h) as f64;
            let same = ranked.iter().take_while(|c| c.1 >= 0.93 * rank).find(|c| c.0.bright && farthest(&c.0.quad, &best.quad) <= near);
            if let Some(c) = same {
                (best, rank) = (c.0.clone(), c.1);
            }
        }
        // an outline in a plain, darker frame wins over the frame, up to three frames deep
        for _ in 0..3 {
            let mut pick: Option<(Scored, f64)> = None;
            for c in &ranked {
                if c.1 >= 0.8 * rank
                    && c.0.least() >= 0.6
                    && pick.as_ref().is_none_or(|p| polygon_area(&c.0.quad) > polygon_area(&p.0.quad))
                    && framed_by(&c.0.quad, &best.quad, self.luma, w, h)
                {
                    pick = Some((c.0.clone(), c.1));
                }
            }
            if pick.is_none() {
                // no candidate inside: look for the inner outline itself, with faint edges where a frame is to be seen
                let look = |e: &Edges| if e.is_empty() { None } else { peel(&best.quad, e) };
                let mut on = e;
                let mut peeled = look(e);
                if peeled.is_none() && has_frame(&best.quad, self.luma, w, h) {
                    on = &self.fine;
                    peeled = look(on);
                }
                if let Some(s) = peeled.and_then(|q| evaluate(&q, on, self.min_area)).filter(|s| s.least() >= 0.6) {
                    let r = s.rank * prior(&s.quad);
                    if r >= 0.8 * rank && framed_by(&s.quad, &best.quad, self.luma, w, h) {
                        pick = Some((s, r));
                    }
                }
            }
            match pick {
                Some(p) => (best, rank) = p,
                None => break,
            }
        }
        Some(best)
    }

    /// The candidates on an edge map, and what the best of them grow into; the one to take, or the page around it.
    fn pick(&self, candidates: &[Quad], e: &Edges, prior: &dyn Fn(&Quad) -> f64) -> (Vec<Scored>, Option<Scored>) {
        let mut scored = score_all(candidates, e, self.min_area);
        if self.has_parts() {
            let more: Vec<Quad> = distinct(&scored, 4).into_iter().filter(|s| s.least() >= 0.6).flat_map(|s| grown(&s.quad, e)).collect();
            if !more.is_empty() {
                scored.extend(score_all(&more, e, self.min_area));
                best_first(&mut scored);
            }
        }
        let mut best = self.select(&scored, e, prior);
        if self.has_parts()
            && let Some(page) = best.as_ref().and_then(|b| page_around(&b.quad, &scored, &self.print, e))
        {
            best = Some(page.clone());
        }
        (scored, best)
    }

    /// Is this not good enough to stop looking?
    fn doubtful(&self, s: &Scored) -> bool {
        s.confidence < 0.6
            || s.least() < 0.6
            || self.fit(&s.quad) < 0.9
            || cut_off(&s.quad, self.w, self.h)
            // more of the page beyond it?
            || (self.has_parts()
                && (self.print.outside(Some(&s.quad), None) >= PRINT
                    || (!is_sheet(&s.quad, self.w, self.h) && !grown(&s.quad, &self.fine).is_empty())))
    }
}

/// Is it darker outside the outline, on all four sides? A sheet that lies on something, then, and nothing printed on a page.
fn is_on_darker(q: &Quad, e: &Edges) -> bool {
    let c = centre(q);
    (0..4).all(|i| side_step(e, q[i], q[(i + 1) % 4], c).0 >= 10.0)
}

/// An outline that is right with this probability is used without asking: of a hundred real photos two are then cut wrongly
/// and unasked.
const SURE: f64 = 0.75;

/// The page in a picture.
pub fn detect(img: &Image, o: &Options) -> Option<Found> {
    let small = fast_downscale(img, o.side);
    let (w, h) = (small.width, small.height);
    if w < 16 || h < 16 {
        return None;
    }
    let n = w * h;
    let min_area = o.area * n as f64;
    let luma: Vec<u8> = small.px.iter().map(|&p| ((77 * red(p) + 150 * green(p) + 29 * blue(p) + 128) >> 8) as u8).collect();
    let chroma: Vec<u8> = small
        .px
        .iter()
        .map(|&p| {
            let (r, g, b) = (red(p), green(p), blue(p));
            (r.max(g).max(b) - r.min(g).min(b)) as u8
        })
        .collect();
    let long = w.max(h) as f64;
    let r = round(long / 220.0).max(1.0) as usize;
    let closed = erode(&dilate(&luma, w, r, r), w, r, r);
    let sigma = clamp(long / 450.0, 1.0, 2.2);
    // coloured strokes (ruled lines, a pen, stamps) and dark text on coloured paper: opened and closed
    let calm = erode(&dilate(&erode(&chroma, w, r, r), w, 2 * r, 2 * r), w, r, r);
    let g = Gradient::of(smooth(&closed, w, h, sigma), smooth(&calm, w, h, sigma), w, h);
    let e = Edges::find(&g, Edge::Strong);
    let scene = Scene {
        w,
        h,
        luma: &luma,
        min_area,
        expect: o.expect,
        print: LazyCell::new(Box::new(|| print_of(&luma, &closed, w, h))),
        fine: LazyCell::new(Box::new(|| Edges::find(&g, Edge::Fine))),
    };

    let mut candidates: Vec<Quad> = Vec::new();
    candidates::areas(&g.luma, w, h, min_area, &mut candidates);
    if !e.is_empty() {
        candidates::edges(&e, min_area, 8, &mut candidates);
    }
    let (mut scored, mut best) = scene.pick(&candidates, &e, &|q| scene.fit(q));
    let mut seen = if o.whole { scored.clone() } else { vec![] };
    let mut confidence = best.as_ref().map_or(0.0, |b| b.confidence);
    if best.as_ref().is_none_or(|b| scene.doubtful(b)) && !scene.fine.is_empty() {
        // faint outlines (white on white, glare) and busy grounds
        let fine: &Edges = &scene.fine;
        candidates::edges(fine, min_area, 12, &mut candidates);
        if !e.is_empty() {
            candidates::pairs(&e, min_area, &mut candidates);
        }
        candidates::pairs(fine, min_area, &mut candidates);
        let (again, second) = scene.pick(&candidates, fine, &|q| scene.holds(q));
        if o.whole {
            seen.extend(again.iter().cloned());
        }
        let page = best.as_ref().filter(|_| scene.has_parts()).and_then(|b| page_around(&b.quad, &again, &scene.print, fine));
        let mut second = page.cloned().or(second);
        // Nothing convinces: of a photo that has been taken, the outline with the most evidence is a better start than none.
        if let Some(b) = second.as_mut().filter(|b| o.whole && b.confidence < 0.4) {
            let worth = |s: &Scored| s.confidence * scene.holds(&s.quad);
            for s in &again {
                if worth(s) > 1.1 * worth(b) {
                    *b = s.clone();
                }
            }
        }
        if let Some(b) = second {
            // strong edges count where there are any, else faint ones a little less
            let strong = evaluate(&b.quad, &e, min_area).map_or(0.0, |s| s.confidence);
            let second = strong.max(0.85 * b.confidence);
            let merit = |s: &Scored, c: f64| c * scene.holds(&s.quad) * if cut_off(&s.quad, w, h) { 0.85 } else { 1.0 };
            if page.is_some() || best.as_ref().is_none_or(|a| merit(&b, second) > merit(a, confidence)) {
                (best, confidence) = (Some(b), second);
                scored = again;
            }
        }
    }
    let mut found = best.filter(|_| confidence >= o.least);
    let mut sure = None;
    if o.whole {
        best_first(&mut seen);
        let first = found.as_ref().map(|f| f.quad);
        let v = longer_look(&small, &scene, &e, first, &seen);
        if let Some(v) = v {
            sure = Some(v.sure);
            // 0.6 is what the apps take for sure; below that they ask
            confidence = if v.sure < SURE { 0.6 * v.sure / SURE } else { 1.0 - 0.4 * (1.0 - v.sure) / (1.0 - SURE) };
            found = (confidence >= o.least).then_some(Scored { quad: v.quad, rank: 0.0, confidence, support: v.support, bright: false });
        }
    }
    // It may be a thing on the page, and the picture the page itself. A page that fills the picture has no outline at all.
    let outside = scene.print.outside(found.as_ref().map(|f| &f.quad).filter(|q| polygon_area(&q[..]) < 0.96 * n as f64), None);
    if found.as_ref().is_none_or(|f| confidence < 0.6 || is_square(&f.quad))
        && outside >= PRINT
        && is_paper_rim(&closed, &chroma, w, h)
        && !found
            .as_ref()
            .is_some_and(|f| confidence >= 0.6 && (outside as f64) < 0.25 * scene.print.at.len() as f64 && is_on_darker(&f.quad, &e))
    {
        let quad = crate::geometry::UNIT.map(|p| Point { x: p.x * img.width as f64, y: p.y * img.height as f64 });
        return o.whole.then_some(Found { quad, confidence: 1.0, support: [1.0; 4], reliable: true, whole: true });
    }
    let found = found?;
    let (kx, ky) = (w as f64 / img.width as f64, h as f64 / img.height as f64);
    let quad =
        found.quad.map(|p| Point { x: clamp((p.x + 0.5) / kx, 0.0, img.width as f64), y: clamp((p.y + 0.5) / ky, 0.0, img.height as f64) });
    let thousandths = |v: f64| round(v * 1000.0) / 1000.0;
    let reliable = !cut_off(&found.quad, w, h)
        && match sure {
            Some(sure) => sure >= SURE,
            None => confidence >= 0.6 && found.least() >= 0.4 && !has_rival(&found, &scored, long),
        };
    Some(Found { quad, confidence: thousandths(confidence), support: found.support.map(thousandths), reliable, whole: false })
}

/// Does a clearly different outline score almost as well? A frame around the one that was found is none, nor an outline inside it.
fn has_rival(found: &Scored, scored: &[Scored], long: f64) -> bool {
    let inside = |a: &Quad, b: &Quad| a.iter().all(|p| point_in_convex(*p, b, -2.0));
    scored.iter().any(|s| {
        s.rank >= 0.92 * found.rank
            && farthest(&s.quad, &found.quad) > 0.08 * long
            && !inside(&found.quad, &s.quad)
            && !inside(&s.quad, &found.quad)
    })
}

/// All that was `seen` so far, and much more, judged by what real photos of real paper look like.
fn longer_look(small: &Image, scene: &Scene, e: &Edges, first: Option<Quad>, seen: &[Scored]) -> Option<judge::Verdict> {
    let t = Tones::of(small);
    let k = t.scale as f64;
    let to = |p: Point| Point { x: (p.x + 0.5) / k - 0.5, y: (p.y + 0.5) / k - 0.5 };
    let back = |q: &Quad| q.map(|p| Point { x: (p.x + 0.5) * k - 0.5, y: (p.y + 0.5) * k - 0.5 });
    let seeds: Vec<Quad> = first.into_iter().chain(distinct(seen, 24).iter().map(|s| s.quad)).map(|q| q.map(to)).collect();
    let print = scene.print.at.iter().map(|&p| to(p)).map(|p| Point { x: p.x as f32 as f64, y: p.y as f32 as f64 }).collect();
    let all = judge::candidates(&t, &seeds, &Print { at: print }, scene.expect, |q| {
        let q = back(q);
        let same = first.is_some_and(|f| f.iter().zip(&q).all(|(a, b)| dist(*a, *b) < 3.0 * k));
        let on = |e: &Edges| evaluate(&q, e, scene.min_area).map_or(0.0, |s| s.confidence);
        Lines { first: f64::from(same), strong: on(e), fine: on(&scene.fine) }
    });
    judge::verdict(&all, scene.expect).map(|v| judge::Verdict { quad: back(&v.quad), ..v })
}
