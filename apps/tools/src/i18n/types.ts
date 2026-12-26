/**
 * Shape of the site copy. en, zh-Hant and zh-Hans are complete (`SiteCopy`); the other seven
 * locales are `DeepPartial<SiteCopy>` merged over English, and the i18n test reports gaps and
 * requires at least titles, descriptions, steps and FAQs (the SEO-visible text) everywhere.
 *
 * Placeholders use `{name}`. Plurals use `{ one, other }` objects (see `plural()` in ./index.ts).
 * Tone (§12.10): plain, specific, calm; no exclamation marks, no hype.
 */

import type { CompressSuggestionCode } from "@freedomscan/pdf";
import type { Step } from "../lib/jobs/wire.ts";
import type { CopyDocId, FilterId, FixId } from "../lib/scan.ts";

export interface FaqItem {
  q: string;
  a: string;
}

export interface Plural {
  one: string;
  other: string;
}

export type Steps = [string, string, string];

export interface ToolPageCopy {
  /** Short name for cards and links, e.g. "Compress PDF". */
  name: string;
  /** One line for tool cards. */
  summary: string;
  /** `<title>` without the brand (≈ 60 characters max; brand is appended). */
  title: string;
  /** Meta description, ≈ 120–160 characters (CJK: ≈ 60–90). */
  description: string;
  /** Says one thing (§8.19). */
  h1: string;
  lead: string;
  steps: Steps;
  faq: FaqItem[];
}

export interface SharedUi {
  chooseFile: string;
  chooseFiles: string;
  takePhoto: string;
  dropHint: string;
  addMore: string;
  remove: string;
  moveUp: string;
  moveDown: string;
  rotate: string;
  startOver: string;
  download: string;
  downloadPdf: string;
  downloadJpg: string;
  downloadPng: string;
  downloadDocx: string;
  working: string;
  loadingEngine: string;
  /** "Loading handwriting detection… {percent}" */
  loadingWriting: string;
  /** "{name} is ready." */
  ready: string;
  pages: Plural;
  files: Plural;
  notPdf: string;
  /** {name}: neither a kind of picture this browser opens, nor an iPhone's. */
  notImage: string;
  /** The same for an iPhone's photo ({name}) in a browser without HEIC, and what to do about it. */
  heic: string;
  /** … for several of them ({names}). */
  heicMany: string;
  /** Ends what is running, at once. */
  stop: string;
  /** What is being done to a photo, next to the bar that says how far it is. */
  steps: Record<Step, string>;
  encrypted: string;
  genericError: string;
  paperSize: string;
  paperFit: string;
  paperA4: string;
  paperLetter: string;
  keepInLibrary: string;
  keepInLibraryLink: string;
  privacyInline: string;
  preview: string;
  /** Scan looks (@freedomscan/imaging `FILTER_MODES`), shared by the scan and copy tools. */
  filters: Record<FilterId, string>;
}

/**
 * Corner editor of the scan and copy tools. It opens by itself when `detectDocument` finds no
 * outline or an unreliable one, and from "Adjust corners" on any result.
 */
export interface CornersUi {
  /** Button on a result, and the editor's heading. */
  adjust: string;
  /** Why the editor opened by itself: no outline found / an uncertain one. */
  notFound: string;
  unsure: string;
  /** "Drag the corners to the document's edges." */
  hint: string;
  /** Screen-reader help on each corner handle (arrow keys, Shift). */
  keys: string;
  /** Accessible names of the four handles. */
  topLeft: string;
  topRight: string;
  bottomRight: string;
  bottomLeft: string;
  reset: string;
  wholePhoto: string;
  apply: string;
  cancel: string;
  /** Why Apply is off: the outline folds over itself. */
  crossed: string;
  /** Status next to a page or photo once its corners are set by hand / the whole photo is used. */
  applied: string;
  wholeUsed: string;
  /** Next to the downloads while some photo's corners still need checking. */
  pending: string;
  /** Mark on a page thumbnail or photo whose corners still need checking. */
  needsCheck: string;
}

/** Page list + preview chrome shared by the multi-page scan tools (photo → scan, exams) and copies. */
export interface PagesUi {
  /** "Page {n}" */
  pageN: string;
  /** "Page {n} of {total}" */
  pageOf: string;
  /** Accessible name of a page thumbnail button: "Show page {n}" */
  showPage: string;
  moveEarlier: string;
  moveLater: string;
  edgesFound: string;
  /** "Reading photo {n} of {total}…" */
  reading: string;
  /** "Preparing page {n} of {total}…" */
  preparing: string;
  /** `assessQuality` "blurry": a gentle note (not a blocker). */
  blurry: string;
  /** File input next to the blur note (on phones it offers the camera too). */
  chooseAnother: string;
  corners: CornersUi;
}

export interface PhotoToScanUi extends PagesUi {
  look: string;
  /** Under the look strip: the look applies to all pages, the tiles preview the selected one. */
  lookHint: string;
  /** "Auto chose {name} for this page." */
  autoPicked: string;
  /** One-tap fix (autoFix) toggle. */
  fix: string;
  fixHint: string;
  /** Legend of the applied-fix chips. */
  fixApplied: string;
  /** Under the chips: each chip turns its fix off or back on. */
  fixChipsHint: string;
  fixNone: string;
  /** "Checking page {n} of {total}…" */
  fixChecking: string;
  /** @freedomscan/imaging `AUTO_FIXES`, as actions ("Remove shadows"). */
  fixes: Record<FixId, string>;
  adjust: string;
  brightness: string;
  contrast: string;
  sharpness: string;
  reset: string;
  tip: string;
}

/** Look of the carbon-copy / customs-form page (preset of the photo → scan tool). */
export interface CarbonUi {
  /** Name of the `cleanCarbonForm` look in the strip. */
  carbon: string;
  tip: string;
}

/** True-size copies (ID cards, passports, licences…), @freedomscan/imaging `layoutCopies`. */
export interface CopiesUi {
  /** Under the picker on the ID-card page. */
  note: string;
  docType: string;
  groups: { cards: string; travel: string; region: string; paper: string; other: string };
  docs: Record<CopyDocId, string>;
  custom: string;
  widthMm: string;
  heightMm: string;
  front: string;
  back: string;
  /** Accessible name of an item: "Photo {n}" */
  itemN: string;
  ordered: string;
  look: string;
  watermark: string;
  watermarkPlaceholder: string;
  watermarkHint: string;
  printNote: string;
  /** The gray cutting outline marks the real size. */
  outline: string;
  turned: string;
  /** The passport photo page was found from its MRZ (`passportDataPageQuad`). */
  dataPage: string;
  /** A whole open booklet without a readable MRZ: mark the page with the corner editor. */
  booklet: string;
  /** @freedomscan/imaging `CopyWarningCode`s; {name} = item name, {size} = "85.6 × 54 mm". */
  warnings: { unverified_size: string; upscaled: string; aspect: string; too_large: string };
  /** "Download JPG (page {n})" */
  downloadPageJpg: string;
}

/** Exam / worksheet handwriting removal, @freedomscan/imaging `cleanExamPaper` + `applyBrush`. */
export interface ExamUi {
  options: string;
  /** Mode: remove everything written including red marking / answers only (`keepRed`). */
  all: string;
  allHint: string;
  answers: string;
  answersHint: string;
  /** `pencil: "keep"`. */
  keepPencil: string;
  /** `blackInk: "remove"` (experimental, partial): only where the network can't run or be fetched. */
  blackInk: string;
  blackInkHint: string;
  /** After cleaning: black-ink answers likely stay (option off) / may be left (option on). */
  blackInkLikely: string;
  blackInkLeft: string;
  /** Switches to the erase brush. */
  useBrush: string;
  /** Segmented control: cleaned result / original. */
  show: string;
  cleaned: string;
  original: string;
  brush: string;
  brushHint: string;
  erase: string;
  restore: string;
  brushSize: string;
  undo: string;
  clearTouchUps: string;
  /** "Cleaning page {n} of {total}…" */
  cleaning: string;
  tip: string;
}

export interface SignatureUi {
  sensitivity: string;
  sensitivityHint: string;
  inkColor: string;
  inks: { original: string; black: string; blue: string };
  trim: string;
  previewLabel: string;
  tip: string;
}

export interface CompressUi {
  target: string;
  custom: string;
  customLabel: string;
  /** "Current size: {size}" */
  currentSize: string;
  /** "{size} is already under {target}. You can use it as it is." */
  alreadySmall: string;
  compress: string;
  /** "Done: {before} → {after}" */
  achieved: string;
  /** "Couldn't get it under {target}. The smallest version is {after}." */
  notAchieved: string;
  /** Added to `notAchieved` when the file holds nothing that could be made smaller. */
  noPictures: string;
  suggestionsTitle: string;
  suggestions: Record<CompressSuggestionCode, string>;
  downloadSmallest: string;
  note: string;
}

export interface PdfToWordUi {
  convert: string;
  scannedWarning: string;
  note: string;
}

export interface JpgToPdfUi {
  create: string;
  orderHint: string;
  formatsNote: string;
}

export interface MergeUi {
  merge: string;
  needTwo: string;
  orderHint: string;
}

export interface ToolsCopy {
  photoToScan: ToolPageCopy & { ui: PhotoToScanUi };
  idCardCopy: ToolPageCopy & { ui: CopiesUi };
  /** Uses idCardCopy.ui; only the picker note differs. */
  passportCopy: ToolPageCopy & { ui: { note: string } };
  examCleaner: ToolPageCopy & { ui: ExamUi };
  /** Uses photoToScan.ui plus the carbon look. */
  carbonCopy: ToolPageCopy & { ui: CarbonUi };
  signature: ToolPageCopy & { ui: SignatureUi };
  compressPdf: ToolPageCopy & { ui: CompressUi };
  pdfToWord: ToolPageCopy & { ui: PdfToWordUi };
  jpgToPdf: ToolPageCopy & { ui: JpgToPdfUi };
  mergePdf: ToolPageCopy & { ui: MergeUi };
}

/** Templates for the "Compress PDF to {size}" pages; steps + FAQ come from tools.compressPdf. */
export interface CompressToCopy {
  name: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
  faqQ: string;
  faqA: string;
}

export type BackgroundKey = "white" | "off_white" | "light_gray" | "light" | "blue" | "red";
export type IdPhotoCheckKey =
  | "head_height"
  | "eye_position"
  | "background_uniform"
  | "shadow"
  | "glasses"
  | "centered"
  | "resolution";

export interface IdPhotoCopy {
  index: { name: string; summary: string; title: string; description: string; h1: string; lead: string };
  /** Templates: {spec} (e.g. "United States passport"), {size} (e.g. "2×2 in (51×51 mm)"), {background}. */
  page: { title: string; description: string; h1: string; lead: string };
  steps: Steps;
  faq: FaqItem[];
  /** Spec-specific FAQ generated from data: {spec} {size} {pixels} {background}. */
  sizeFaqQ: string;
  sizeFaqA: string;
  /** "{country} {purpose}" — order/spacing differs per language. */
  specLabel: string;
  purposes: Record<string, string>;
  /** Names for non-ISO regions, e.g. { schengen: "Schengen" }. */
  regionNames: Record<string, string>;
  backgrounds: Record<BackgroundKey, string>;
  table: {
    size: string;
    pixels: string;
    dpi: string;
    headHeight: string;
    eyeLine: string;
    background: string;
    glasses: string;
    fileSize: string;
    notes: string;
  };
  glassesAllowed: string;
  glassesNotAllowed: string;
  /** "{min}–{max} mm" */
  rangeMm: string;
  /** "{min}–{max}" / "up to {max}" / "at least {min}" */
  rangeBytes: string;
  upTo: string;
  atLeast: string;
  ui: {
    guidesTitle: string;
    guidesHint: string;
    guideTop: string;
    guideEyes: string;
    guideChin: string;
    guideCenter: string;
    background: string;
    make: string;
    resultTitle: string;
    checksTitle: string;
    status: { pass: string; warn: string; unknown: string };
    checks: Record<IdPhotoCheckKey, string>;
    acceptanceNote: string;
    downloadPhoto: string;
    downloadSheet: string;
    sheetNote: string;
    noRetouch: string;
    glassesOff: string;
    expression: string;
  };
}

export type PresetColorKey = "color" | "grayscale" | "bw" | "any";
export type PresetPaperKey = "A4" | "Letter" | "any";
export type PresetCombineKey = "single_file" | "file_per_item" | "any";

export interface PresetsCopy {
  index: { name: string; summary: string; title: string; description: string; h1: string; lead: string };
  /** Templates: {name} (institution/site), {formats}, {maxFile}. */
  page: { title: string; description: string; descriptionNoLimit: string; h1: string; lead: string };
  steps: Steps;
  faq: FaqItem[];
  table: {
    formats: string;
    maxFile: string;
    maxTotal: string;
    maxPages: string;
    color: string;
    dpi: string;
    paper: string;
    combine: string;
    naming: string;
    notes: string;
  };
  colors: Record<PresetColorKey, string>;
  papers: Record<PresetPaperKey, string>;
  combine: Record<PresetCombineKey, string>;
  noLimit: string;
  /** "{min}–{max} dpi" / "at least {min} dpi" / "up to {max} dpi" */
  dpiRange: string;
  dpiMin: string;
  dpiMax: string;
  ui: {
    checkTitle: string;
    allGood: string;
    /** "{type} files aren't accepted. Allowed: {formats}." */
    formatBad: string;
    /** "{size} is over the {max} limit per file." */
    sizeBad: string;
    /** "{pages} pages; the limit is {max} per file." */
    pagesBad: string;
    /** "Together these files are {size}; the limit is {max}." */
    totalBad: string;
    combineHint: string;
    pagesUnknown: string;
    fixCompress: string;
    fixSplit: string;
    fixConvert: string;
    fixCombine: string;
  };
}

export interface SiteCopy {
  site: {
    skipToContent: string;
    allTools: string;
    language: string;
    privacyTitle: string;
    privacyBody: string;
    badges: { free: string; noSignup: string; noWatermark: string };
    howItWorks: string;
    faqTitle: string;
    relatedTitle: string;
    specTitle: string;
    breadcrumbHome: string;
    source: {
      official: string;
      none: string;
      /** "Last verified {date}" */
      verified: string;
      notVerified: string;
    };
    cta: { title: string; body: string; save: string; app: string };
    footer: { about: string; license: string; source: string; notices: string; languages: string; icpPending: string };
    notFound: { title: string; body: string; home: string };
  };
  home: {
    title: string;
    description: string;
    h1: string;
    lead: string;
    scanTitle: string;
    pdfTitle: string;
    idPhotoTitle: string;
    idPhotoLead: string;
    presetTitle: string;
    presetLead: string;
    seeAll: string;
    whyTitle: string;
    why: { title: string; body: string }[];
  };
  root: { title: string; description: string; h1: string; lead: string };
  tools: ToolsCopy;
  compressTo: CompressToCopy;
  idPhoto: IdPhotoCopy;
  presets: PresetsCopy;
  ui: SharedUi;
}

/** Objects become optional key by key; arrays (steps, FAQs) are atomic — all or nothing. */
export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;
