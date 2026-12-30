//! What a page needs, found out and put right in one go (`autofix.ts`): the pattern of a screen, grain, shadows, a dim light and its colour,
//! print from the back, soft letters, and dust if somebody asks for that. Each is measured, and what is fine is left alone.
use crate::demoire::{self, without_moire};
use crate::divide::{Divider, Gain};
use crate::image::Image;
use crate::moire::{self, SCREEN_TEXTURE};
use crate::num::{clamp, luma};
use crate::page::Page;
use crate::paper::{PAGE_PAPER, PaperModel, estimate_paper};
use crate::photograph::photo_model;
use crate::sharpen::{Unsharp, sharpen};
use crate::showthrough::{self, ghost_map};
use crate::specks::without_specks;

/// In the order in which they are listed; a set of them has a bit for each.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Fix {
    Shadows,
    Lighting,
    ColourCast,
    ShowThrough,
    Moire,
    Grain,
    Sharpen,
    Specks,
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Options {
    /// Sets of what is never done, and of what is done in any case.
    pub skip: u32,
    pub force: u32,
    /// This was decided on a smaller copy of the page.
    pub replayed: bool,
    /// Dust is looked for, too.
    pub specks: bool,
    /// The page is given a look next, which sees to the light itself (`Filter`), unless it is mostly picture.
    pub before_look: bool,
    /// Whether it is a photograph; None: the picture tells.
    pub photo: Option<bool>,
    /// Nothing is done, only found out.
    pub dry: bool,
}

/// What was found, and the page as it is now.
#[derive(Default)]
pub struct Fixed {
    /// None: there was nothing to do.
    pub image: Option<Image>,
    /// The set of what was done.
    pub done: u32,
    /// Nobody has to look for grain on it again: it was the last thing that was taken off.
    pub calm: bool,
    pub paper_fraction: f64,
    pub light: Light,
    pub moire: Option<moire::Analysis>,
    /// How strong its grain is, and on how much of the paper it shows.
    pub grain: Option<[f64; 2]>,
    pub ghosts: Option<showthrough::Analysis>,
    /// How soft its letters are, 0 … 1.
    pub soft: f64,
    pub specks: usize,
}

/// A page has at least this much paper, and so light.
const LEAST_PAPER: f64 = 0.15;
const LEAST_LEVEL: f64 = 60.0;
/// From here on the light is uneven, up to here it is dim, and between these its colour is seen to.
const UNEVEN: f64 = 0.1;
const DIM: f64 = 215.0;
const TINTED: std::ops::RangeInclusive<f64> = 0.05..=0.5;
const GHOSTS: f64 = 0.5;
const PATTERN: f64 = 0.5;
const SOFT: f64 = 0.25;
/// The steepness of edges below which letters are soft, and how far below that they are as soft as can be.
const CRISP: f64 = 0.74;
const SOFTEST: f64 = 0.2;
/// The colours of a screen that sharpening would bring up again.
const SCREEN_HINT: f64 = 2.0;
/// Paper is this bright afterwards.
const PAPER: f64 = 245.0;

/// The light on the paper of a page.
#[derive(Clone, Copy, Default, Debug)]
pub struct Light {
    /// 0: even.
    pub shading: f64,
    pub level: f64,
    /// How far its colour is from grey.
    pub cast: f64,
    tint: [f64; 3],
}

impl Light {
    fn on(model: &PaperModel) -> Self {
        let [r, g, b] = &model.rgb;
        let bin = |((r, g), b): ((&f32, &f32), &f32)| ((16.0 * luma(f64::from(*r), f64::from(*g), f64::from(*b))) as usize).min(4095);
        let cells = || r.iter().zip(g).zip(b).map(bin);
        let mut counts = [0usize; 4096];
        cells().zip(&model.paper).filter(|(_, paper)| **paper != 0).for_each(|(k, _)| counts[k] += 1);
        let mut n = counts.iter().sum::<usize>();
        if n < 16 {
            counts.fill(0);
            cells().for_each(|k| counts[k] += 1);
            n = r.len();
        }
        let share = |q: f64| {
            let rank = q * (n - 1) as f64;
            let mut sum = 0;
            let at = counts.iter().position(|c| {
                sum += c;
                sum > rank as usize
            });
            at.map_or(255.0, |k| (k as f64 + 0.5) / 16.0)
        };
        let (dark, bright) = (share(0.05), share(0.95));
        let level = luma(model.level[0], model.level[1], model.level[2]).max(1.0);
        let tint = model.level.map(|v| v / level);
        let cast = tint.iter().fold(0.0, |most: f64, t| most.max((t - 1.0).abs()));
        Self { shading: clamp(1.0 - dark / bright, 0.0, 1.0), level, cast, tint }
    }
}

/// The page under another light. Paper becomes even (`shading`), or brighter as it is (`lighting`), and grey (`cast`) or of one tint; what is
/// printed on it changes along.
fn relight(img: &Image, model: &PaperModel, light: &Light, [shading, lighting, cast]: [bool; 3]) -> Image {
    let bright = light.level.max(PAPER);
    // (None: the colour it has at each place)
    let tint = if cast { Some([1.0; 3]) } else { shading.then_some(light.tint) };
    let mut rgb = [0; 3].map(|_| Vec::with_capacity(model.rgb[0].len()));
    for i in 0..model.rgb[0].len() {
        let own = [0, 1, 2].map(|c| f64::from(model.rgb[c][i]));
        let level = luma(own[0], own[1], own[2]).max(1.0);
        let to = if shading {
            bright
        } else if lighting {
            (level * bright) / light.level
        } else {
            level
        };
        for c in 0..3 {
            let paper = tint.map_or_else(|| (to * own[c]) / level, |tint| to * tint[c]);
            rgb[c].push(((255.0 * own[c]) / paper.max(1.0)) as f32);
        }
    }
    let gain = Gain::of(model.gw, model.gh, rgb.each_ref().map(Vec::as_slice), 1.0);
    Divider::new(img, &gain).page(None)
}

/// The page on its way from one repair to the next.
struct Way<'a> {
    o: &'a Options,
    came: &'a Image,
    now: Option<Image>,
    done: u32,
    calm: bool,
}

impl Way<'_> {
    fn page(&self) -> &Image {
        self.now.as_ref().unwrap_or(self.came)
    }
    fn skips(&self, fix: Fix) -> bool {
        self.o.skip >> fix as u32 & 1 != 0
    }
    fn forced(&self, fix: Fix) -> bool {
        self.o.force >> fix as u32 & 1 != 0
    }
    fn wants(&self, fix: Fix, found: bool) -> bool {
        !self.skips(fix) && (found || self.forced(fix))
    }
    /// Does it, unless it is only listed.
    fn make(&mut self, fix: Fix, work: impl FnOnce(&Image) -> Option<Image>) {
        self.done |= 1 << fix as u32;
        if !self.o.dry
            && let Some(img) = work(self.page())
        {
            (self.now, self.calm) = (Some(img), fix == Fix::Grain);
        }
    }
}

/// Everything that a page needs.
pub fn fix(page: &Page, o: &Options) -> Fixed {
    let mut found = Fixed::default();
    let mut way = Way { o, came: &page.of.img, now: None, done: 0, calm: false };

    // the pattern of a screen first: its colours would be taken for the light on the paper
    let moire = (!way.skips(Fix::Moire)).then(|| page.moire(8, o.photo));
    let pattern = moire.as_ref().is_some_and(|a| a.score >= PATTERN);
    let texture = moire.as_ref().map_or(0.0, |a| a.texture);
    if way.wants(Fix::Moire, pattern) {
        let how = demoire::Options { strength: 1.0, least: 16.0, known: o.replayed };
        way.make(Fix::Moire, |img| Some(without_moire(img, &how, moire.clone(), Some(page.copy()))));
    }

    // and grain, which looks like print from the back and makes every edge soft; a screen has a pattern that looks like it
    let model = photo_model(PaperModel::clone(page.of.paper()), o.photo);
    let screen = texture >= SCREEN_TEXTURE;
    let photo = model.photo.is_some();
    if !way.skips(Fix::Grain) && !photo && way.now.is_none() && !(pattern || screen) {
        let of_screen = || {
            let a = page.moire(8, None);
            a.score >= PATTERN || a.texture >= SCREEN_TEXTURE
        };
        let grain = page.grain().filter(|_| moire.is_some() || !of_screen());
        found.grain = grain.map(|g| [g.level, g.share]);
        if way.wants(Fix::Grain, grain.is_some()) {
            way.make(Fix::Grain, |_| grain.and_then(|_| page.calm()));
        }
    }

    // the light on the paper, all in one division. What is wrong with it is decided on the page as it came
    let light = Light::on(&model);
    let is_page = match &model.photo {
        Some(photo) => photo.light.is_some(),
        None => model.paper_fraction >= LEAST_PAPER && light.level >= LEAST_LEVEL,
    };
    let fixes =
        [(Fix::Shadows, light.shading >= UNEVEN), (Fix::Lighting, light.level < DIM), (Fix::ColourCast, TINTED.contains(&light.cast))];
    let wanted = fixes.map(|(fix, found)| way.wants(fix, is_page && found));
    (found.paper_fraction, found.light) = (model.paper_fraction, light);
    let left_to_look = o.before_look && (photo || model.paper_fraction >= PAGE_PAPER);
    let (model, light) = match &way.now {
        Some(now) if !photo => {
            let model = estimate_paper(now);
            let light = Light::on(&model);
            (model, light)
        }
        _ => (model, light),
    };
    if !o.dry && !left_to_look && wanted.contains(&true) {
        (way.now, way.calm) = (Some(relight(way.page(), &model, &light, wanted)), false);
    }
    for (fix, _) in fixes.iter().zip(wanted).filter(|(_, wanted)| *wanted).map(|(f, _)| f) {
        way.done |= 1 << *fix as u32;
    }

    // print from the back: a screen has none, and neither has a photograph
    let mut text = None;
    if !way.skips(Fix::ShowThrough) && (!(screen || photo) || way.forced(Fix::ShowThrough)) {
        let ghosts = ghost_map(way.page(), 0.75, Some((&model).into()));
        text = Some(ghosts.analysis);
        found.ghosts = text;
        if way.wants(Fix::ShowThrough, ghosts.analysis.score >= GHOSTS) {
            way.make(Fix::ShowThrough, |img| Some(ghosts.lift(img, 1.0)));
        }
    }

    // soft letters: how steep their edges are for their depth does not depend on the size of the picture
    if !way.skips(Fix::Sharpen) && !photo {
        let text = text.unwrap_or_else(|| ghost_map(way.page(), 0.75, Some((&model).into())).analysis);
        if text.marks >= 50.0 {
            found.soft = clamp((CRISP - text.sharpness) / SOFTEST, 0.0, 1.0);
        }
    }
    if way.wants(Fix::Sharpen, found.soft >= SOFT && !pattern && texture < SCREEN_HINT) {
        let s = clamp((found.soft - SOFT) / 0.5, 0.0, 1.0);
        let how = Unsharp { amount: 0.4 + 0.6 * s, radius: 0.9 + 1.1 * s, threshold: 3.0, overshoot: 2.0, window: None };
        way.make(Fix::Sharpen, |img| Some(sharpen(img, &how)));
    }

    if way.wants(Fix::Specks, o.specks) {
        let (count, clean) = without_specks(way.page(), !o.dry);
        found.specks = count;
        if count > 0 || way.forced(Fix::Specks) {
            way.make(Fix::Specks, |_| clean);
        }
    }
    Fixed { image: way.now, done: way.done, calm: way.calm, moire, ..found }
}
