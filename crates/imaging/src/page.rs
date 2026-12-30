//! A page that is asked several things, one after the other: what was found out about it stays with it.
use std::borrow::Cow;
use std::cell::{OnceCell, RefCell};

use crate::filters;
use crate::fingers::{Fingers, detect_fingers};
use crate::grain::Grain;
use crate::image::Image;
use crate::moire::{self, measuring_copy};
use crate::sheet::{Backdrop, Whole};
use crate::showthrough::{Cells, GhostMap, ghost_map};

pub struct Page {
    /// The picture, its paper, and what its looks have in common.
    pub of: filters::Page,
    /// The page at the size at which patterns are looked for; None: it has that size.
    copy: OnceCell<Option<Image>>,
    grain: OnceCell<Option<Grain>>,
    /// Print from the back, and what it was told from.
    ghosts: RefCell<Option<(f64, Vec<u8>, GhostMap)>>,
    /// Fingers that hold it.
    fingers: OnceCell<Option<Fingers>>,
    /// What counts as its background when something is taken away.
    backdrop: OnceCell<Backdrop>,
}

impl Page {
    pub fn new(img: Image) -> Self {
        let of = filters::Page::new(img);
        Self {
            of,
            copy: OnceCell::new(),
            grain: OnceCell::new(),
            ghosts: RefCell::new(None),
            fingers: OnceCell::new(),
            backdrop: OnceCell::new(),
        }
    }

    /// `moire::measuring_copy`
    pub fn copy(&self) -> &Image {
        let img = &*self.of.img;
        self.copy.get_or_init(|| match measuring_copy(img) {
            Cow::Owned(copy) => Some(copy),
            Cow::Borrowed(_) => None,
        });
        self.copy.get().and_then(Option::as_ref).unwrap_or(img)
    }

    /// Whether it shows the pattern of a screen or of a halftone print. `photo`: whether it is a photograph; None: the picture tells.
    pub fn moire(&self, grid: usize, photo: Option<bool>) -> moire::Analysis {
        moire::analyze(&self.of.img, self.copy(), grid, &|| photo.unwrap_or_else(|| self.of.paper().photo.is_some()))
    }

    /// Grain that would show on white paper.
    pub fn grain(&self) -> Option<&Grain> {
        self.grain.get_or_init(|| Grain::of(&self.of.img, self.of.paper())).as_ref()
    }

    /// The page without it.
    pub fn calm(&self) -> Option<Image> {
        self.grain().map(|grain| grain.off(&self.of.img, self.of.paper()))
    }

    pub fn fingers(&self) -> Option<&Fingers> {
        self.fingers.get_or_init(|| detect_fingers(&self.of.img, self.of.paper())).as_ref()
    }

    pub fn whole(&self) -> Whole<'_> {
        let model = self.of.paper();
        Whole { img: &self.of.img, model, backdrop: self.backdrop.get_or_init(|| Backdrop::of(model)) }
    }

    /// Print from the back that shows through (`showthrough::ghost_map`).
    pub fn ghosts<T>(&self, cut: f64, cells: Option<Cells>, then: impl FnOnce(&GhostMap) -> T) -> T {
        let paper = cells.map_or(&[][..], |c| c.paper);
        let mut had = self.ghosts.borrow_mut();
        if had.as_ref().is_some_and(|(c, p, _)| *c != cut || p != paper) {
            *had = None;
        }
        then(&had.get_or_insert_with(|| (cut, paper.to_vec(), ghost_map(&self.of.img, cut, cells))).2)
    }
}
