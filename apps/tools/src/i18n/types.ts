/**
 * Shape of the site copy. en, zh-Hant and zh-Hans are complete (`SiteCopy`); the other seven
 * locales are `DeepPartial<SiteCopy>` merged over English, and the i18n test reports gaps and
 * requires at least titles, descriptions, steps and FAQs (the SEO-visible text) everywhere.
 *
 * Placeholders use `{name}`. Plurals use `{ one, other }` objects (see `plural()` in ./index.ts).
 * Tone (§12.10): plain, specific, calm; no exclamation marks, no hype.
 */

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
  /** "{name} is ready." */
  ready: string;
  pages: Plural;
  files: Plural;
  notPdf: string;
  notImage: string;
  encrypted: string;
  genericError: string;
  comingSoonTitle: string;
  comingSoonBody: string;
  paperSize: string;
  paperFit: string;
  paperA4: string;
  paperLetter: string;
  /** "{before} → {after}" */
  sizeChange: string;
  keepInLibrary: string;
  keepInLibraryLink: string;
  privacyInline: string;
  preview: string;
  /** Accessible name for a file in a list: "{name}, {size}". */
  fileItem: string;
}

export interface PhotoToScanUi {
  look: string;
  filters: { auto: string; color: string; grayscale: string; bw: string };
  edgesFound: string;
  edgesNotFound: string;
  /** "Page {n}" */
  pageN: string;
  tip: string;
}

export interface IdCardUi {
  front: string;
  back: string;
  watermark: string;
  watermarkPlaceholder: string;
  watermarkHint: string;
  create: string;
  printNote: string;
  cardNotFound: string;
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
  reasonTitle: string;
  suggestionsTitle: string;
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
  idCardCopy: ToolPageCopy & { ui: IdCardUi };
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
  index: { name: string; summary: string; title: string; description: string; h1: string; lead: string; chooseSpec: string };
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
    tagline: string;
    skipToContent: string;
    allTools: string;
    language: string;
    privacyTitle: string;
    privacyBody: string;
    badges: { free: string; noSignup: string; noWatermark: string };
    howItWorks: string;
    /** "Step {n}" */
    stepN: string;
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
    footer: { about: string; license: string; source: string; languages: string; icpPending: string };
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
