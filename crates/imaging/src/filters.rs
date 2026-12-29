//! The looks of a page: from the photo, straight and cut out, to a clean scan. Every one divides the page by its paper (shading, shadows
//! and the lamp's colour gone) and then goes its own way: a tone curve with sharpening and colour (`look`), or a threshold (`ink`).
//! `Page` holds what they share, so that the second look of a page costs less than the first.
use std::cell::OnceCell;
use std::sync::Arc;

use crate::bars::{Bars, Print, Which, areas_of, outline, pale_bars, pixels_of};
use crate::chroma::magnitude;
use crate::curves::{Curve, levels, s_curve, white_from};
use crate::divide::normalize_to_paper;
use crate::fills::{Fills, Kind, find_fills};
use crate::image::Image;
use crate::ink::{ColourInk, InkPage, Threshold, paint_colour_ink, vivid_ink};
use crate::look::{Look, Pictures, Rgb, Sharpen, printed, render, render_levels};
use crate::looks::{
    STILL, big_print, brighten_page, edge_steepness, exposure, flip_luma, ink_contrast, is_dark, is_mono, large_pictures, negate,
    picture_grid, shadow_free_page,
};
use crate::morph::erode;
use crate::num::{blue, chroma_of, clamp, green, luma_of, red, round};
use crate::paper::{PAGE_PAPER, PaperModel, estimate_paper};
use crate::photograph::photo_model;
use crate::plane::Upsampler;
use crate::sparse::{SparsePage, ToneStats, stats_of};
use crate::tinted::{TintedPage, mark_cells};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Filter {
    /// Smart HD: white paper, every text region at full contrast whatever its ink, edges as crisp as the focus allows; pictures keep
    /// natural tones.
    Clear,
    /// Brighter, the paper keeps its tint.
    Brighten,
    SharpenStrong,
    /// Shading, shadows and the lamp's colour gone, everything else as photographed.
    NoShadow,
    Whiteboard,
    /// White on black for reading in the dark; a dark page becomes dark on white, a photo its negative.
    Invert,
    /// White paper, nothing else.
    Lighten,
    Enhance,
    Color,
    Grayscale,
    /// One bit per pixel.
    Bw,
    /// The same with stamps, seals and signatures in colour.
    BwStamp,
    /// Saves ink: text stays black, pictures, fills and bars keep a third of theirs.
    Eco,
    /// Grey, deep black text on pure white, like from a copier.
    Photocopy,
}

impl Filter {
    pub const ALL: [Self; 14] = [
        Self::Clear,
        Self::Brighten,
        Self::SharpenStrong,
        Self::NoShadow,
        Self::Whiteboard,
        Self::Invert,
        Self::Lighten,
        Self::Enhance,
        Self::Color,
        Self::Grayscale,
        Self::Bw,
        Self::BwStamp,
        Self::Eco,
        Self::Photocopy,
    ];
    fn is_ink(self) -> bool {
        matches!(self, Self::Bw | Self::BwStamp | Self::Eco)
    }
}

#[derive(Clone, Copy, Default)]
pub struct Options {
    /// Whether it is a photograph: nothing on it counts as paper then but a blank border. None: the picture tells by itself.
    pub photo: Option<bool>,
    /// For black and white: window and k of the threshold.
    pub window: Option<f64>,
    pub k: Option<f64>,
}

impl Options {
    fn threshold(&self, solid_below: f64) -> Threshold {
        Threshold { window: self.window, k: self.k, solid_below }
    }
}

/// Which rule picked a look (see `Page::analyze`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Reason {
    PhotoPage,
    ColorContent,
    ColorInk,
    GrayContent,
    Text,
    Moire,
}

#[derive(Clone, Copy, Debug)]
pub struct Analysis {
    pub filter: Filter,
    pub reason: Reason,
    /// Shares of the page: in solid colour, in solid mid-grey, covered by thin coloured ink, by dark ink.
    pub colour: f64,
    pub midtone: f64,
    pub colour_ink: f64,
    pub ink: f64,
    /// Fine texture on blank paper (RMS grey levels relative to the paper; ≈ 2–7 on camera photos of paper, 8–17 on photos of screens);
    /// 0 on pages that are mostly picture (not measured).
    pub texture: f64,
}

/// What is told by the pattern of a photographed screen when a page is analysed.
#[derive(Clone, Copy, Default)]
pub struct Screen {
    /// The photo it was made from had such a pattern, and it was repaired.
    pub repaired: bool,
    /// Whether the page itself still has one; None: nobody has looked.
    pub pattern: Option<bool>,
}

/// A page seen through one model of its paper, with what is printed on it as an area.
struct Prepared {
    p: SparsePage,
    tinted: OnceCell<Option<TintedPage>>,
}

impl From<SparsePage> for Prepared {
    fn from(p: SparsePage) -> Self {
        Self { p, tinted: OnceCell::new() }
    }
}

pub struct Page {
    pub img: Arc<Image>,
    paper: OnceCell<Arc<PaperModel>>,
    fills: OnceCell<Option<Arc<Fills>>>,
    plain: OnceCell<Prepared>,
    /// As a photograph: without a light that would be known from its border, and with it.
    photos: [OnceCell<Prepared>; 2],
}

impl Page {
    pub fn new(img: Image) -> Self {
        Self {
            img: Arc::new(img),
            paper: OnceCell::new(),
            fills: OnceCell::new(),
            plain: OnceCell::new(),
            photos: [OnceCell::new(), OnceCell::new()],
        }
    }

    /// Where its paper is, and the light on it.
    pub fn paper(&self) -> &Arc<PaperModel> {
        self.paper.get_or_init(|| Arc::new(estimate_paper(&self.img)))
    }

    /// What is printed on it as areas.
    pub fn fills(&self) -> Option<&Arc<Fills>> {
        self.fills.get_or_init(|| find_fills(&self.img, self.paper()).map(Arc::new)).as_ref()
    }

    /// Divides each channel by the colour of the paper around: even white paper, no shadows, no cast; ink keeps its hue. `white`: from
    /// this share of the paper on everything is white.
    pub fn without_shadows(&self, white: f64) -> Image {
        normalize_to_paper(&self.img, &photo_model(PaperModel::clone(self.paper()), None), white)
    }

    fn plain(&self) -> &Prepared {
        self.plain.get_or_init(|| SparsePage::new(self.img.clone(), self.paper().clone()).into())
    }

    /// The page as a photograph; with the light that its border tells of, if there is one.
    fn photo(&self, light: bool) -> &Prepared {
        self.photos[usize::from(light)].get_or_init(|| {
            let page = PaperModel::clone(self.paper());
            let page = if light { page } else { PaperModel { photo: None, ..page } };
            SparsePage::new(self.img.clone(), Arc::new(photo_model(page, Some(true)))).into()
        })
    }

    fn is_photo(&self, known: Option<bool>) -> bool {
        known.unwrap_or(self.paper().photo.is_some())
    }

    fn tinted<'a>(&'a self, page: &'a Prepared) -> Option<&'a TintedPage> {
        page.tinted.get_or_init(|| TintedPage::of(&page.p, self.fills().map(Arc::as_ref))).as_ref()
    }

    /// The page in another look.
    pub fn apply(&self, filter: Filter, o: &Options) -> Image {
        let photo = !filter.is_ink() && self.is_photo(o.photo);
        let is_page = !photo && self.paper().paper_fraction >= PAGE_PAPER;
        if !is_page && let Some(look) = photo_look(filter) {
            return photo_page(&self.photo(photo).p, look);
        }
        let page = if photo { self.photo(true) } else { self.plain() };
        match filter {
            Filter::Clear => self.clear(page, &SMART),
            Filter::Whiteboard => self.clear(page, &BOARD),
            Filter::Brighten => brighten_page(&page.p),
            Filter::NoShadow => shadow_free_page(&page.p),
            Filter::Invert => self.invert(page, is_page),
            Filter::Lighten => lighten(&page.p),
            Filter::SharpenStrong => self.tone(
                page,
                &ToneLook {
                    ink: (0.95, 95.0),
                    white: 0.9,
                    gamma: 1.25,
                    saturation: 1.35,
                    vivid: 0.6,
                    clarity: 0.35,
                    sharpen: 2.0,
                    overshoot: 10.0,
                    ..TONE
                },
            ),
            Filter::Enhance => self.tone(
                page,
                &ToneLook { ink: (0.55, 45.0), white: 0.95, knee: 10.0, saturation: 1.08, vivid: 0.7, clarity: 0.25, sharpen: 0.9, ..TONE },
            ),
            Filter::Color => {
                self.tone(page, &ToneLook { ink: (0.8, 75.0), white: 0.92, gamma: 1.2, saturation: 1.4, vivid: 0.9, sharpen: 0.6, ..TONE })
            }
            Filter::Grayscale => self.tone(page, &ToneLook { ink: (0.6, 60.0), sharpen: 0.5, overshoot: 1.0, ..TONE }),
            Filter::Bw => self.bw(page, o),
            Filter::BwStamp => self.bw_stamp(page, o),
            Filter::Eco => self.eco(page, o),
            Filter::Photocopy => self.photocopy(if is_page { page } else { self.photo(photo) }),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Which look
// ---------------------------------------------------------------------------------------------

/// Fine texture on blank paper: RMS of green − its 5 × 5 mean (relative to the paper there) on every 8th row, at pixels whose
/// neighbourhood is bright paper (no ink, paper cells of the model).
fn paper_texture(img: &Image, model: &PaperModel) -> f64 {
    let (w, h) = (img.width, img.height);
    let (gw, gh) = (model.gw, model.gh);
    let (sx, sy) = (gw as f64 / w as f64, gh as f64 / h as f64);
    if w < 6 {
        return 0.0;
    }
    let mut columns = vec![0u32; w];
    let (mut sum, mut count) = (0.0, 0usize);
    for y in (4..h.saturating_sub(3)).step_by(8) {
        let row = |y: usize| &img.px[y * w..(y + 1) * w];
        let rows = [row(y - 2), row(y - 1), row(y), row(y + 1), row(y + 2)];
        for (x, c) in columns.iter_mut().enumerate() {
            *c = rows.iter().map(|r| green(r[x])).sum();
        }
        let first = ((y as f64 * sy) as usize).min(gh - 1) * gw;
        for x in (2..w - 3).step_by(2) {
            let cell = first + ((x as f64 * sx) as usize).min(gw - 1);
            if model.paper[cell] == 0 {
                continue;
            }
            let paper = model.rgb[1][cell] as f64;
            let own = green(rows[2][x]) as f64;
            let mean = columns[x - 2..x + 3].iter().sum::<u32>() as f64 / 25.0;
            if own < 0.85 * paper || mean < 0.85 * paper {
                continue;
            }
            let r = ((own - mean) * 255.0) / paper;
            sum += r * r;
            count += 1;
        }
    }
    if count >= 500 { (sum / count as f64).sqrt() } else { 0.0 }
}

/// Is there more between paper and print than belongs there? True when 28 % of the places on the paper (8 × 8 cells, about a word) have
/// as their darkest pixel one of 160 … 200: what a repair has left of a screen's pattern, or a page of pale print, which more contrast
/// would not serve either.
fn halfway(p: &SparsePage) -> bool {
    let (gw, gh) = (p.model.gw, p.model.gh);
    let (mut places, mut between) = (0, 0);
    for y in (0..(gh + 1).saturating_sub(8)).step_by(8) {
        for x in (0..(gw + 1).saturating_sub(8)).step_by(8) {
            let (mut low, mut blank) = (255, 0);
            for i in (y..y + 8).flat_map(|y| y * gw + x..y * gw + x + 8).filter(|&i| p.model.paper[i] != 0) {
                blank += 1;
                low = low.min(p.darkest[i]);
            }
            if blank >= 32 {
                places += 1;
                between += usize::from((160..200).contains(&low));
            }
        }
    }
    between as f64 >= 0.28 * places as f64
}

impl Page {
    /// Decides the best look:
    ///  1. A photograph, or ≥ 35 % of the page is picture (solid colour and solid mid-grey), and there is hardly any print on the paper
    ///     around it (below 0.3 % of the page; a caption) → `Enhance`.
    ///  2. A photographed screen gets no more contrast than it needs: `Grayscale` (its rainbow bands read worse than grey), `Color` when it
    ///     has solid colour. That is a page whose blank paper carries a fine pattern, or one that came out of the repair with a good part of
    ///     it left, or with nothing but pale print. On calm paper a repaired screen is a page like any other.
    ///  3. Everything else → `Clear`: all pages of a document look alike. Never black and white by itself: a 1-bit page of small print looks
    ///     like a fax, and text recognition makes four to ten times the mistakes on it.
    ///
    /// None: whoever asks has to say whether the page has a screen's pattern (`Screen::pattern`).
    pub fn analyze(&self, photo: Option<bool>, screen: Screen) -> Option<Analysis> {
        let is_photo = self.is_photo(photo);
        let p = if is_photo { &self.photo(true).p } else { &self.plain().p };
        let (w, h) = (p.model.gw, p.model.gh);
        let tint = magnitude(&p.mean, &p.luma, w, h);
        let n = w * h;
        let (mut coloured, mut mid) = (vec![0u8; n], vec![0u8; n]);
        let mut hist = [0f64; 256];
        let (mut colour_ink, mut print) = (0usize, 0usize);
        for i in 0..n {
            let (c, y) = (p.mean[i], p.luma[i]);
            hist[y as usize] += 1.0;
            let (r, g, b) = (red(c) as f64, green(c) as f64, blue(c) as f64);
            let cb = -0.168736 * r - 0.331264 * g + 0.5 * b;
            let cr = 0.5 * r - 0.418688 * g - 0.081312 * b;
            if cb * cb + cr * cr >= 22.0 * 22.0 && y < 248 {
                coloured[i] = 1;
            } else if (60..=205).contains(&y) {
                mid[i] = 1;
            }
            colour_ink += usize::from(tint[i] >= 34 && y <= 225);
            print += usize::from(p.model.paper[i] != 0 && y < 190);
        }
        // Solid areas only: text anti-aliasing produces isolated midtones and colour fringes.
        let share = |mask: &[u8], r: usize| erode(mask, w, r, r).iter().map(|&v| v as usize).sum::<usize>() as f64 / n as f64;
        let (midtone, colour, colour_ink) = (share(&mid, 2), share(&coloured, 1), colour_ink as f64 / n as f64);
        let mut reason = if is_photo || (colour + midtone >= 0.35 && (print as f64) < 0.003 * n as f64) {
            Reason::PhotoPage
        } else if colour >= 0.003 {
            Reason::ColorContent
        } else if colour_ink >= 0.0004 {
            Reason::ColorInk
        } else if midtone >= 0.02 {
            Reason::GrayContent
        } else {
            Reason::Text
        };
        let mut filter = Filter::Clear;
        let mut texture = 0.0;
        if reason == Reason::PhotoPage {
            filter = Filter::Enhance;
        } else {
            texture = paper_texture(&self.img, &p.model);
            let patterned = texture >= 10.0 || if screen.repaired { halfway(p) } else { texture >= 8.0 && screen.pattern? };
            if patterned {
                filter = if reason == Reason::ColorContent { Filter::Color } else { Filter::Grayscale };
                reason = Reason::Moire;
            }
        }
        Some(Analysis { filter, reason, colour, midtone, colour_ink, ink: stats_of(&hist).ink_fraction, texture })
    }
}

// ---------------------------------------------------------------------------------------------
// Tone looks
// ---------------------------------------------------------------------------------------------

const GATE: [f64; 2] = [6.0, 16.0];

/// σ of the unsharp mask for the resolution of a page: ≈ 0.95 px at 1600 px, ≈ 1.4 px at 3508 px.
fn sharp_sigma(img: &Image) -> f64 {
    clamp(0.55 + 0.25 * (img.long_side() as f64 / 1000.0), 0.8, 1.6)
}

/// Black point from the page's ink level (a share of it, capped); small when there is no ink.
fn ink_black(s: &ToneStats, (share, cap): (f64, f64)) -> f64 {
    s.ink.map_or((cap * 0.4).min(s.dark), |ink| clamp(ink * share, 0.0, cap))
}

/// Tones of a picture on a page: nearly as they are.
fn natural_tone(s: &ToneStats) -> Curve {
    levels(s.dark.min(16.0), 0.985 * s.paper, 0.98, 12.0)
}

fn lighten(p: &SparsePage) -> Image {
    let s = p.stats();
    let curve = levels((s.dark * 0.5).min(18.0), 0.975 * s.paper, 0.92, 16.0);
    render_levels(p, &curve, white_from(&curve))
}

/// Parameters of the tone looks: a curve on the paper-normalized luma, sharpening, colour.
struct ToneLook {
    /// Black point: this share of the ink level, at most this level.
    ink: (f64, f64),
    /// White point as a share of the paper level; the last `knee` levels blend into white.
    white: f64,
    gamma: f64,
    knee: f64,
    /// 0 = grey.
    saturation: f64,
    /// Share of its own lightness that coloured ink keeps: the black point meant for text would turn a dark green logo black.
    vivid: f64,
    /// Local contrast over a large radius: lifts photos and faint regions.
    clarity: f64,
    sharpen: f64,
    /// Sharpening may leave the local range by this much.
    overshoot: f64,
}

const TONE: ToneLook = ToneLook {
    ink: (0.0, 0.0),
    white: 0.94,
    gamma: 1.08,
    knee: 8.0,
    saturation: 0.0,
    vivid: 0.0,
    clarity: 0.0,
    sharpen: 0.0,
    overshoot: 2.0,
};

/// Parameters of smart HD.
struct Smart {
    white: f64,
    gamma: f64,
    saturation: f64,
    vivid: f64,
}
const SMART: Smart = Smart { white: 0.92, gamma: 1.12, saturation: 1.3, vivid: 0.75 };
const BOARD: Smart = Smart { white: 0.86, gamma: 1.3, saturation: 1.5, vivid: 0.95 };

/// Where a page is picture (weights of the model's cells), and where it only seems so: letters of a headline have too little paper in them.
fn pictures_of(p: &SparsePage, tinted: Option<&TintedPage>) -> (Vec<u8>, Vec<u8>) {
    let mut print = big_print(p);
    if let Some(t) = tinted {
        print.iter_mut().zip(&t.solid).filter(|(_, s)| **s != 0).for_each(|(p, _)| *p = 0);
    }
    let pictures = picture_grid(&p.model, Some(&print));
    (print, pictures)
}

fn bars_of(tinted: Option<&TintedPage>) -> Option<Bars> {
    tinted.and_then(|t| Bars::of(&t.fills, |_| true))
}

impl Page {
    /// Smart HD (see `Filter::Clear`).
    fn clear(&self, photo: &Prepared, o: &Smart) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let s = p.stats();
        // (in a thumbnail text is grey because it is small, not because it is faint or soft)
        let size = clamp((p.img.long_side() as f64 - 300.0) / 700.0, 0.0, 1.0);
        let soft = edge_steepness(p).map_or(0.0, |steep| clamp((0.55 - steep) / 0.25, 0.0, 1.0) * size);
        let (print, pictures) = pictures_of(p, tinted);
        let mut contrast = ink_contrast(p, &pictures, &print);
        // (nor is the pixel pattern of a photographed screen ink)
        let boost = (0.2 + 0.8 * size) * (1.0 - clamp((paper_texture(&photo.p.img, &photo.p.model) - 7.0) / 3.0, 0.0, 1.0));
        if boost < 1.0 {
            contrast.iter_mut().for_each(|c| *c = (*c as f64 * boost) as u8);
        }
        let tone = levels(44.0, o.white * s.paper, o.gamma, 10.0);
        let sigma = clamp(sharp_sigma(&p.img) * (1.05 + 0.45 * soft), 0.8, 1.6);
        let natural = natural_tone(s);
        const NATURAL: f64 = 1.08; // saturation
        let bars = bars_of(tinted);
        let mut out = render(
            p,
            &Look {
                tone,
                saturation: o.saturation,
                gate: GATE,
                vivid: o.vivid,
                contrast: Some((&contrast, &STILL)),
                clarity: 0.2,
                bars: bars.as_ref(),
                sharpen: Some(Sharpen { amount: 1.1 + 1.3 * soft, sigma, threshold: 3.0, overshoot: 4.0 }),
                white: white_from(&tone),
                pictures: Some(Pictures { weights: &pictures, tone: natural, sharpen: 0.6, saturation: Some(NATURAL) }),
            },
        );
        if let Some(t) = tinted {
            t.print(&photo.p, &mut out, |rgb| printed(rgb, &natural, NATURAL, 0.0));
        }
        out
    }

    /// The paper turns white, printed tints and pictures do not: their light tones keep their distance to it, on one curve for both (the
    /// sky of a photo is even enough to be a tint).
    fn tone(&self, photo: &Prepared, o: &ToneLook) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let s = p.stats();
        let tone = levels(ink_black(s, o.ink), o.white * s.paper, o.gamma, o.knee);
        let natural = natural_tone(s);
        let soft: Curve = std::array::from_fn(|v| tone[v].min(natural[v]));
        let bars = if o.clarity > 0.0 { bars_of(tinted) } else { None };
        let mut out = render(
            p,
            &Look {
                tone,
                saturation: o.saturation,
                gate: GATE,
                vivid: o.vivid,
                contrast: None,
                clarity: o.clarity,
                bars: bars.as_ref(),
                sharpen: Some(Sharpen { amount: o.sharpen, sigma: sharp_sigma(&p.img), threshold: 3.0, overshoot: o.overshoot }),
                white: white_from(&tone),
                pictures: Some(Pictures { weights: &picture_grid(&p.model, None), tone: soft, sharpen: 1.0, saturation: None }),
            },
        );
        if let Some(t) = tinted {
            t.print(&photo.p, &mut out, |rgb| printed(rgb, &soft, o.saturation, o.vivid));
        }
        out
    }

    /// Photocopy: paper and light tints (security patterns, card backgrounds) lifted to pure white, text deep black on a steep curve;
    /// pictures (ID photos, portraits) and darker tints on a gentler one so faces stay recognisable; edges as crisp as toner.
    fn photocopy(&self, photo: &Prepared) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let s = p.stats();
        let black = clamp(s.ink.map_or(40.0, |ink| ink * 0.9), 30.0, 100.0);
        let tone = s_curve(black, 0.88 * s.paper, 4.5, 0.55);
        let soft = levels(black * 0.4, 0.96 * s.paper, 1.15, 10.0);
        let mut out = render(
            p,
            &Look {
                tone,
                saturation: 0.0,
                gate: GATE,
                vivid: 0.0,
                contrast: None,
                clarity: 0.0,
                bars: None,
                sharpen: Some(Sharpen { amount: 1.0, sigma: sharp_sigma(&p.img) * 1.15, threshold: 2.0, overshoot: 3.0 }),
                white: white_from(&tone),
                // (only a third of the sharpening: no grain on faces)
                pictures: Some(Pictures { weights: &picture_grid(&p.model, None), tone: soft, sharpen: 0.33, saturation: None }),
            },
        );
        if let Some(t) = tinted {
            let shade: Curve = std::array::from_fn(|i| {
                let t = clamp((i as f64 / s.paper - 0.75) / 0.13, 0.0, 1.0);
                let v = soft[i] as f64;
                (v + (255.0 - v) * t * t * (3.0 - 2.0 * t)) as u8
            });
            t.print(&photo.p, &mut out, |rgb| printed(rgb, &shade, 0.0, 0.0));
        }
        out
    }
}

/// Photographs, posters, covers: dividing by a "paper" colour would bleach them. They get exposure, local contrast and sharpening
/// instead: saturation, clarity, sharpening.
fn photo_look(filter: Filter) -> Option<[f64; 3]> {
    Some(match filter {
        Filter::Clear => [1.12, 0.3, 1.2],
        Filter::Brighten => [1.1, 0.0, 0.0],
        Filter::NoShadow | Filter::Lighten => [1.0, 0.0, 0.0],
        Filter::SharpenStrong => [1.3, 0.5, 2.4],
        Filter::Color | Filter::Whiteboard => [1.4, 0.25, 0.6],
        Filter::Enhance => [1.12, 0.4, 0.9],
        Filter::Grayscale => [0.0, 0.2, 0.5],
        Filter::Invert | Filter::Bw | Filter::BwStamp | Filter::Eco | Filter::Photocopy => return None,
    })
}

/// `p`: the page as a photograph.
fn photo_page(p: &SparsePage, [saturation, clarity, sharpen]: [f64; 3]) -> Image {
    let (tone, gain) = exposure(p);
    // (what is left of the brown of an old black-and-white print, once its border is white, is a cast)
    let cast = p.model.photo.as_ref().is_some_and(|q| q.light.is_some()) && is_mono(p);
    let look = Look {
        tone,
        // (colour differences grow with the light)
        saturation: saturation * gain * if cast { 0.3 } else { 1.0 },
        gate: [0.0, 3.0],
        vivid: 0.0,
        contrast: None,
        clarity,
        bars: None,
        sharpen: (sharpen > 0.0).then(|| Sharpen { amount: sharpen, sigma: sharp_sigma(&p.img), threshold: 4.0, overshoot: 4.0 }),
        // (only a blank border can be blank)
        white: 244,
        pictures: None,
    };
    render(p, &look)
}

// ---------------------------------------------------------------------------------------------
// Inverted
// ---------------------------------------------------------------------------------------------

/// Pictures on an inverted page are a little darker, bars at least this light: a black one would not be seen on black.
const IN_THE_DARK: f64 = 0.92;
const BAR_IN_THE_DARK: f64 = 62.0;
/// An inverted tint is no lighter than this: white letters stand on it.
const TINT_IN_THE_DARK: f64 = 112.0;

const BLACK: u32 = 0xff00_0000;
const WHITE: u32 = u32::MAX;

/// Colour a with a share of b in it.
fn mixed(a: u32, b: u32, share: f64) -> u32 {
    if share == 0.0 {
        return a;
    }
    (0..3).fold(a & 0xff00_0000, |c, k| {
        let of = |p: u32| ((p >> (8 * k)) & 255) as f64;
        c | (round(of(a) + (of(b) - of(a)) * share) as u32) << (8 * k)
    })
}

fn packed(rgb: Rgb) -> u32 {
    let [r, g, b] = rgb.map(|v| round(v) as u32);
    BLACK | (b << 16) | (g << 8) | r
}

impl Page {
    /// Coloured ink keeps its hue, pictures and bars stay as they are, tints become dark ones.
    fn invert(&self, photo: &Prepared, is_page: bool) -> Image {
        if is_dark(&photo.p.model) {
            let page = Page::new(flip_luma(&self.img));
            if page.paper().paper_fraction >= 0.6 {
                return page
                    .tone(page.plain(), &ToneLook { ink: (0.8, 80.0), white: 0.9, gamma: 1.15, saturation: 1.3, sharpen: 0.7, ..TONE });
            }
        }
        if !is_page {
            let mut out = Image::clone(&self.img);
            negate(&mut out);
            return out;
        }
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let (w, h) = (p.img.width, p.img.height);
        let s = p.stats();
        let tone = levels(ink_black(s, (0.85, 90.0)), 0.93 * s.paper, 1.15, 8.0);
        let sharpen = Some(Sharpen { amount: 0.5, sigma: sharp_sigma(&p.img), threshold: 3.0, overshoot: 1.0 });
        let look = |tone: Curve, saturation: f64, white: i32| Look {
            tone,
            saturation,
            gate: GATE,
            vivid: 0.0,
            contrast: None,
            clarity: 0.0,
            bars: None,
            sharpen,
            white,
            pictures: None,
        };
        let mut out = render(p, &look(tone.map(|v| 255 - v), 1.15, white_from(&tone)));
        let Some(tinted) = tinted else {
            let pictures = large_pictures(&photo.p.model.paper, p.model.gw, p.model.gh);
            self.pictures_in_the_dark(photo, &mut out, &pictures, None, s.paper, || {
                render(&photo.p, &look(natural_in_the_dark(), 1.05, 250))
            });
            return out;
        };
        if !tinted.fills.tints.is_empty() {
            negate(&mut out);
            tinted.print(&photo.p, &mut out, |rgb| {
                let y = luma_of(packed(rgb));
                let dark = (255.0 * libm::pow(1.0 - y / 255.0, 0.8)).min(TINT_IN_THE_DARK);
                rgb.map(|v| 255.0 - clamp(dark + v - y, 0.0, 255.0))
            });
            negate(&mut out);
        }
        // Bars pixel by pixel (a cell with an edge in it is neither bar nor paper), pictures by their cells. (What is as light as paper is
        // a shadow.)
        let mut cells = photo.p.model.paper.clone();
        mark_cells(&mut cells, &p.model, &tinted.fills, |kind, _| kind == Kind::Tint || kind.is_bar(), 1);
        mark_cells(&mut cells, &p.model, &tinted.fills, |kind, ground| kind == Kind::Picture && luma_of(ground) < 200.0, 0);
        let pictures = large_pictures(&cells, p.model.gw, p.model.gh);
        let bars = areas_of(&tinted.fills, Which::Bars, |_| true).map(|areas| {
            let half: Vec<f64> = tinted.fills.bars.iter().map(|&c| (luma_of(c) + s.paper) / 2.0).collect();
            pixels_of(&areas, &tinted.fills, w, h, |_, x, y, k| photo.p.luma_at(x, y) < half[k as usize - 1])
        });
        let lift: Vec<f64> = tinted.fills.bars.iter().map(|&c| (BAR_IN_THE_DARK - IN_THE_DARK * luma_of(c)).max(0.0) / 255.0).collect();
        let bars = bars.as_ref().map(|at| (&at[..], &lift[..]));
        self.pictures_in_the_dark(photo, &mut out, &pictures, bars, s.paper, || render(&photo.p, &look(natural_in_the_dark(), 1.05, 250)));
        out
    }

    /// Puts pictures (weights of the model's cells) and bars (which one each pixel belongs to, and how much white it gets) as they are on
    /// an inverted page.
    fn pictures_in_the_dark(
        &self,
        photo: &Prepared,
        out: &mut Image,
        pictures: &[u8],
        bars: Option<(&[u8], &[f64])>,
        paper: f64,
        natural: impl Fn() -> Image,
    ) {
        if bars.is_none() && !pictures.contains(&255) {
            return;
        }
        let same = natural();
        if let Some((at, lift)) = bars {
            for ((o, &s), &k) in out.px.iter_mut().zip(&same.px).zip(at).filter(|(_, k)| **k != 0) {
                *o = mixed(s, WHITE, lift[k as usize - 1]);
            }
        }
        let (w, h) = (out.width, out.height);
        let mut rows = Upsampler::new(pictures, photo.p.model.gw, photo.p.model.gh, w, h);
        let mut weight = vec![0u8; w];
        for y in 0..h {
            if !rows.row(y, 0, &mut weight) {
                continue;
            }
            for (x, &k) in weight.iter().enumerate().filter(|(_, k)| **k != 0) {
                // (light pixels at the rim are the page's: no bright seam)
                if k == 255 || photo.p.luma_at(x, y) < 0.9 * paper {
                    let i = y * w + x;
                    out.px[i] = mixed(out.px[i], same.px[i], k as f64 / 255.0);
                }
            }
        }
    }
}

fn natural_in_the_dark() -> Curve {
    std::array::from_fn(|v| (IN_THE_DARK * v as f64) as u8)
}

// ---------------------------------------------------------------------------------------------
// Black and white
// ---------------------------------------------------------------------------------------------

/// Areas darker than this share of the paper are black however large — a local threshold alone hollows wide marks (seals, emblems, bars,
/// filled shapes) out to a speckled outline. Half the paper's brightness is the photocopier's own limit; lighter areas stay with the
/// local threshold.
const SOLID_INK: f64 = 0.5;

/// Tints that are more than a shade: what they mark (the bars of a chart, the head of a table) keeps an outline in black and white.
fn is_strong(colour: u32) -> bool {
    luma_of(colour) < 205.0 || chroma_of(colour) >= 100.0
}

/// In black and white: a gap between bars that meet, and a line around strong tints; those of the colours that are `wanted`.
fn draw_edges(px: &mut [u32], photo: &SparsePage, fills: &Fills, wanted: impl Fn(u32) -> bool) {
    let (w, h) = (photo.img.width, photo.img.height);
    if let Some(bars) = areas_of(fills, Which::Bars, &wanted) {
        outline(px, w, h, &pixels_of(&bars, fills, w, h, |_, _, _, _| true), WHITE, true);
    }
    if let Some(tints) = areas_of(fills, Which::Tints, |c| is_strong(c) && wanted(c)) {
        let paper = photo.stats().paper;
        let half: Vec<f64> = fills.tints.iter().map(|&c| (luma_of(c) + paper) / 2.0).collect();
        outline(px, w, h, &pixels_of(&tints, fills, w, h, |_, x, y, k| photo.luma_at(x, y) < half[k as usize - 1]), BLACK, false);
    }
}

impl Page {
    /// Bars are black with white letters (and a gap where two of them meet), tints are paper with an outline.
    fn bw(&self, photo: &Prepared, o: &Options) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let bars = bars_of(tinted);
        let page = InkPage::new(p, None, bars.as_ref());
        let mut px = page.print(&page.mask(o.threshold(SOLID_INK * p.stats().paper)));
        if let Some(t) = tinted {
            draw_edges(&mut px, &photo.p, &t.fills, |_| true);
        }
        Image::new(p.img.width, p.img.height, px)
    }

    /// Coloured ink (smoothed, fringe-free chroma) is kept in vivid colour on white; everything achromatic is black or white. Coloured
    /// pixels are black only when they are dark in every channel (black text printed under a red seal), so a seal never turns into a
    /// speckled black ring.
    fn bw_stamp(&self, photo: &Prepared, o: &Options) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let (w, h) = (p.img.width, p.img.height);
        let paper = p.stats().paper;
        let dark = 0.42 * paper;
        let mut colour = ColourInk::of(p);
        // (grey and dull bars and tints are black and white, the others have a colour as even as they are)
        let is_colour = |c: u32| chroma_of(c) >= 40.0 && red(c).max(green(c)).max(blue(c)) as f64 >= 1.15 * dark;
        let bars = tinted.and_then(|t| Bars::of(&t.fills, |c| !is_colour(c)));
        if let (Some(colour), Some(bars)) = (&mut colour, &bars) {
            colour.without(bars, w, h);
        }
        let page = InkPage::new(p, colour.as_ref(), bars.as_ref());
        let mask = page.mask(o.threshold(SOLID_INK * paper));
        let mut px = page.print(&mask);
        if let Some(colour) = &colour {
            paint_colour_ink(&mut px, &mask, p, colour, 0.95 * paper, dark);
        }
        let Some(t) = tinted else { return Image::new(w, h, px) };
        draw_edges(&mut px, &photo.p, &t.fills, |c| !is_colour(c));
        let mut out = Image::new(w, h, px);
        t.print(&photo.p, &mut out, |rgb| {
            if is_strong(packed(rgb)) && is_colour(packed(rgb)) { vivid_ink(rgb, 0.95 * paper) } else { [255.0; 3] }
        });
        out
    }

    /// White paper, text stays solid black, and picture areas — photos, fills, black bars (cells that are no paper and anything thicker than
    /// text) — keep ≈ 30 % of their ink; thin dark strokes inside them (captions, text on highlights) stay black, so do the letters on
    /// bars, whatever their colour was, and solid dark shapes get a crisp outline so they remain recognisable.
    fn eco(&self, photo: &Prepared, o: &Options) -> Image {
        let tinted = self.tinted(photo);
        let p = tinted.map_or(&photo.p, |t| &t.page);
        let (w, h) = (p.img.width, p.img.height);
        let (gw, gh) = (p.model.gw, p.model.gh);
        let bars = bars_of(tinted);
        let page = InkPage::new(p, None, bars.as_ref());
        let mask = page.mask(o.threshold(0.0));
        let mut px = page.print(&mask);
        let (_, pictures) = pictures_of(p, tinted);
        let mut solids = page.solid_grid(175);
        // (the dense middle of a bold character is no area)
        let place = |at: usize, cells: usize, size: usize| {
            ((((at as f64 + 0.5) * solids.f as f64 * cells as f64) / size as f64) as usize).min(cells - 1)
        };
        for (i, cell) in solids.grid.iter_mut().enumerate().filter(|(_, c)| **c != 0) {
            if pictures[place(i / solids.sw, gh, h) * gw + place(i % solids.sw, gw, w)] == 0 {
                *cell = 0;
            }
        }
        let s = p.stats();
        let curve = levels(ink_black(s, (0.6, 60.0)), 0.94 * s.paper, 1.0, 8.0).map(|v| (255.0 - (255.0 - v as f64) * 0.3) as u8);
        let scale = 1.0 / solids.f as f64;
        let mut solid_rows = Upsampler::scaled(&solids.grid, solids.sw, solids.sh, w, scale, scale);
        let mut picture_rows = Upsampler::new(&pictures, gw, gh, w, h);
        let (mut solid, mut picture) = (vec![0u8; w], vec![0u8; w]);
        let mut y0 = 0;
        for (cy, &y1) in p.model.cells.row_end.iter().enumerate() {
            for y in y0..y1 {
                for &(a, b) in page.active.of(cy) {
                    let any = solid_rows.row(y, a, &mut solid[a..b]);
                    if !picture_rows.row(y, a, &mut picture[a..b]) && !any {
                        continue;
                    }
                    for x in a..b {
                        let share = solid[x].max(picture[x]) as f64;
                        if share == 0.0 {
                            continue;
                        }
                        let i = y * w + x;
                        let ink = mask[i] != 0;
                        // outline of solid shapes: the inner half of the mask's soft edge (≈ 1.5–3 px), where inked
                        let v = if ink && (128..250).contains(&solid[x]) {
                            0
                        } else {
                            // (thin dark strokes inside pictures stay black)
                            let light = if ink && solid[x] == 0 { 0.0 } else { curve[page.luma[i] as usize] as f64 };
                            ((if ink { 0.0 } else { 255.0 } * (255.0 - share) + light * share) / 255.0) as u32
                        };
                        px[i] = BLACK | (v * 0x01_0101);
                    }
                }
            }
            y0 = y1;
        }
        let Some(t) = tinted else { return Image::new(w, h, px) };
        if let (Some(bars), Some(areas)) = (&bars, areas_of(&t.fills, Which::Bars, |_| true)) {
            let at = pixels_of(&areas, &t.fills, w, h, |i, _, _, _| mask[i] != 0);
            pale_bars(Print { px: &mut px, mask: &mask, luma: &page.luma, width: w }, &at, bars, &t.fills, &curve);
            outline(&mut px, w, h, &at, BLACK, false);
        }
        let mut out = Image::new(w, h, px);
        t.print(&photo.p, &mut out, |rgb| printed(rgb, &curve, 0.0, 0.0));
        out
    }
}
