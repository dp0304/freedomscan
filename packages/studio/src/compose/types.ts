/**
 * Shared types of the composed pages. Everything the app stores (texts, options) is plain JSON;
 * pictures are always passed separately, so a draft can be saved and re-rendered at any size.
 */

export type Lang = "zh-Hant" | "zh-Hans" | "en";
export type LocalText = Readonly<Record<Lang, string>>;

export interface Size {
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Millimetres {
  widthMm: number;
  heightMm: number;
}

/** A decoded picture: `ImageBitmap`, `OffscreenCanvas`, `<img>`… (upright: EXIF already applied). */
export type Picture = CanvasImageSource & { readonly width: number; readonly height: number };

/**
 * A picture that is decoded only while it is being drawn. Twenty scanned pages decoded at once are
 * more than a phone has memory for, so everything that takes many pages accepts these.
 */
export interface LazyPicture {
  readonly width: number;
  readonly height: number;
  load(): Promise<Picture>;
  /** Called when the picture is not needed any more (`ImageBitmap.close`). */
  free?(picture: Picture): void;
}

export type PictureSource = Picture | LazyPicture;

/** Results are `OffscreenCanvas`es: `convertToBlob` them, or draw them on. */
export type Canvas = OffscreenCanvas;
export type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** One finished page. `widthMm` × `heightMm` is its real size: use it as the PDF page size. */
export interface Sheet extends Millimetres {
  canvas: Canvas;
  /** 0-based. */
  index: number;
  count: number;
}

export type PaperId = "a4" | "a3" | "a5" | "letter" | "4x6" | "5x7" | "3.5x5" | "square";
export type Orientation = "portrait" | "landscape";

// ---------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------

export type TemplateGroup =
  | "collage"
  | "long"
  | "stamp"
  | "evidence"
  | "card"
  | "resume"
  | "document"
  | "id"
  | "qr"
  | "barcode";

export type SlotKind =
  | "text"
  /** Several lines; "\n" is kept. */
  | "lines"
  /** "2026-12-22": printed the way the design and language like it. Any other text is printed as it is. */
  | "date"
  /** "19:30" or free text. */
  | "time"
  /** ISO date and time. */
  | "datetime"
  | "number"
  | "money"
  | "choice"
  | "switch"
  /** { lat, lon } */
  | "coords"
  | "photo"
  | "photos"
  /** An array of objects with `fields`; without `fields` an array of strings. */
  | "list";

/** One thing a person can fill in: enough to build the form from. `key` is the key in the content object; `data.ssid` is `ssid` in its `data`. */
export interface Slot {
  key: string;
  kind: SlotKind;
  label: LocalText;
  hint?: LocalText;
  required?: boolean;
  /** Up to this many characters the design looks its best; longer text is set smaller, then wrapped, then cut with "…". */
  max?: number;
  choices?: readonly { value: string; label: LocalText }[];
  fields?: readonly Slot[];
}

export type CardAspect = "3:4" | "1:1" | "9:16";

export interface TemplateInfo {
  /** Unique over all groups: "card-mid-autumn". */
  id: string;
  group: TemplateGroup;
  name: LocalText;
  /** Width / height of the usual result: the shape of its tile in a picker. */
  aspect: number;
  /** Shapes a card can be made in. */
  aspects?: readonly CardAspect[];
  slots: readonly Slot[];
  /** Synthetic content that shows the design at its best. Plain JSON, no pictures. */
  sample(lang: Lang): Record<string, unknown>;
}

// ---------------------------------------------------------------------------------------------
// Collage and long image
// ---------------------------------------------------------------------------------------------

export type CollageLayout =
  /** Equal cells: `perSheet` of them. */
  | "grid"
  /** One large picture, the others small beside or below it. */
  | "hero"
  /** Rows of equal height, every picture whole and in its own proportions. */
  | "mosaic"
  /** Columns of equal width, mixed heights (receipts side by side). */
  | "masonry"
  /** Front above back at real size (85.6 × 54 mm). */
  | "id-card"
  /** An open passport: both pages at real size, or one photo of the open booklet. */
  | "passport";

export interface CollageOptions {
  /** "auto" looks at the shapes of the pictures and picks layout, number per sheet and orientation. */
  layout?: CollageLayout | "auto";
  perSheet?: 1 | 2 | 3 | 4 | 6 | 8 | 9;
  paper?: PaperId | Millimetres;
  orientation?: Orientation | "auto";
  /** Default 200; 300 for print. */
  dpi?: number;
  /** Default 10. */
  marginMm?: number;
  /** Default 5. */
  gapMm?: number;
  /** `contain` shows the whole picture (default), `cover` fills the cell and crops. */
  fit?: "contain" | "cover";
  /** Default "none"; `paper` puts a soft shadow under each picture. */
  border?: "none" | "hairline" | "paper";
  borderColor?: string;
  /** Rounded picture corners, default 0 (3.18 for "id-card"). */
  radiusMm?: number;
  /** Paper colour, default white. */
  background?: string;
  /** Which way the pictures are read, default "rows". */
  order?: "rows" | "columns" | "rows-rtl" | "columns-rtl";
  /** Small number under each picture: its place in the list. */
  numbers?: boolean;
  /** "1 / 3" in the bottom margin. */
  pageNumbers?: boolean;
  /** One caption for the whole sheet, in the bottom margin. */
  caption?: string;
  lang?: Lang;
}

export type LongImageLook =
  /** Pages joined edge to edge. */
  | "plain"
  /** White space between the pages. */
  | "gap"
  /** Pages lie as paper on a soft background. */
  | "paper";

export interface LongImageOptions {
  look?: LongImageLook;
  /** Width of the result in px, default: the most common page width, at most 1440. */
  width?: number;
  /** Space between pages as a share of the width; default 0 / 0.03 / 0.045 by look. */
  gap?: number;
  background?: string;
  /** Title block above the first page. */
  title?: string;
  subtitle?: string;
  /** Small line at the very end. */
  footer?: string;
  pageNumbers?: boolean;
  /** Longest canvas, default 16384. */
  maxHeight?: number;
  /** Most pixels in one canvas, default 16 777 216 (what iOS allows). */
  maxPixels?: number;
  lang?: Lang;
}

/** A piece of the long image: `y` is where it starts in the whole picture. */
export interface LongImagePart {
  canvas: Canvas;
  y: number;
  index: number;
  count: number;
}

// ---------------------------------------------------------------------------------------------
// Watermark camera
// ---------------------------------------------------------------------------------------------

export type StampId =
  | "stamp-site"
  | "stamp-attendance"
  | "stamp-worklog"
  | "stamp-delivery"
  | "stamp-inspection"
  | "stamp-travel"
  | "stamp-food"
  | "stamp-minimal"
  | "stamp-film"
  | "stamp-calendar"
  | "stamp-survey"
  | "stamp-care"
  | "stamp-coordinates"
  | "stamp-frame";

export interface StampFields {
  /** Default: now. */
  time?: Date | number | string;
  /** Heading; every design has a fitting default ("工程記錄"). */
  title?: string;
  company?: string;
  project?: string;
  place?: string;
  coords?: { lat: number; lon: number };
  /** Metres above sea level. */
  altitude?: number;
  /** "晴", "Sunny": also picks the little icon. */
  weather?: string;
  /** °C */
  temperature?: number;
  note?: string;
  author?: string;
  /** Order, room, unit or employee number. */
  number?: string;
  /** "合格", "Done". */
  status?: string;
  /** More rows of your own. */
  lines?: readonly { label: string; value: string }[];
}

export interface StampOptions {
  design: StampId;
  fields?: StampFields;
  lang?: Lang;
  /** IANA zone the time is shown in; default: the device's. */
  timeZone?: string;
  /** Default: where the design looks best. */
  at?: "bottom-left" | "bottom-right" | "top-left" | "top-right";
  /** 0.7 … 1.4, default 1. */
  scale?: number;
  /** Replaces the design's accent colour. */
  accent?: string;
  opacity?: number;
}

/** The stamp alone, transparent, cropped to what is drawn: put `canvas` at (`x`, `y`) of the photo. */
export interface StampLayer extends Size {
  canvas: Canvas;
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------------------------
// Evidence sheet
// ---------------------------------------------------------------------------------------------

/** What an RFC 3161 time-stamping authority signed. */
export interface TimestampReceipt {
  authority: string;
  time: Date | number | string;
  serial?: string;
  policy?: string;
  /** Default "SHA-256". */
  hashAlgorithm?: string;
}

export interface EvidencePhoto {
  picture: PictureSource;
  /** Hex SHA-256 of the original file, before any editing (`sha256Hex(bytes)`). */
  sha256: string;
  fileName?: string;
  bytes?: number;
  /** Pixels of the original, when `picture` is a smaller copy. */
  pixels?: Size;
  capturedAt?: Date | number | string;
  device?: string;
  place?: string;
  coords?: { lat: number; lon: number; accuracyM?: number };
  note?: string;
  timestamp?: TimestampReceipt;
}

export interface EvidenceInput {
  title?: string;
  /** What this is about: "公共走廊積水", "Rear bumper damage". */
  subject?: string;
  preparedBy?: string;
  preparedAt?: Date | number | string;
  /** Free number of the case, claim or order. */
  reference?: string;
  note?: string;
  photos: readonly EvidencePhoto[];
}

export interface EvidenceOptions {
  lang?: Lang;
  paper?: PaperId | Millimetres;
  dpi?: number;
  /** Photos per page; "auto": 1 for one photo, else 2. */
  perPage?: 1 | 2 | 3 | 4 | "auto";
  timeZone?: string;
}

// ---------------------------------------------------------------------------------------------
// Greeting cards
// ---------------------------------------------------------------------------------------------

export type CardId =
  | "card-spring-festival"
  | "card-lantern-festival"
  | "card-dragon-boat"
  | "card-mid-autumn"
  | "card-mothers-day"
  | "card-fathers-day"
  | "card-teachers-day"
  | "card-birthday"
  | "card-wedding"
  | "card-full-month"
  | "card-housewarming"
  | "card-opening"
  | "card-graduation"
  | "card-thank-you"
  | "card-christmas"
  | "card-new-year"
  | "card-valentine"
  | "card-good-morning"
  | "card-invitation"
  | "card-award";

/** Every text is optional: a missing title gets the usual greeting, anything else is simply left out. */
export interface CardContent {
  title?: string;
  message?: string;
  to?: string;
  from?: string;
  date?: string;
  /** Baby, graduate, shop, first of a couple. */
  name?: string;
  /** Second of a couple. */
  name2?: string;
  time?: string;
  place?: string;
  /** Name of the prize on a certificate. */
  award?: string;
  /** Phone or anything else to answer to. */
  contact?: string;
  /** New Year card: "2027". Default: from `date`, else the coming year. */
  year?: string;
}

export interface CardOptions {
  /** Picture for the photo slot; without one the drawing fills the card. */
  photo?: Picture | null;
  aspect?: CardAspect;
  /** Width in px, default 1242. */
  width?: number;
  lang?: Lang;
}

// ---------------------------------------------------------------------------------------------
// Résumé and documents
// ---------------------------------------------------------------------------------------------

export type ResumeId =
  | "resume-classic"
  | "resume-two-column"
  | "resume-timeline"
  | "resume-minimal"
  | "resume-academic"
  | "resume-graduate"
  | "resume-creative"
  | "resume-europass";

export interface ResumeEntry {
  /** Post, degree, project, paper. */
  title: string;
  org?: string;
  place?: string;
  /** "2021-07", "2021.7", "Jul 2021"… */
  from?: string;
  /** Empty with `from` set: until now. */
  to?: string;
  text?: string;
  points?: readonly string[];
}

export type ResumeSectionId =
  | "summary"
  | "experience"
  | "education"
  | "projects"
  | "publications"
  | "skills"
  | "languages"
  | "awards"
  | "certificates"
  | "interests"
  | "sections";

export interface ResumeData {
  name: string;
  /** Job wanted, or one line about the person. */
  headline?: string;
  phone?: string;
  email?: string;
  city?: string;
  website?: string;
  /** 出生年月, 籍貫, LINE ID, Nationality… */
  facts?: readonly { label: string; value: string }[];
  summary?: string;
  experience?: readonly ResumeEntry[];
  education?: readonly ResumeEntry[];
  projects?: readonly ResumeEntry[];
  publications?: readonly ResumeEntry[];
  /** `level` 1–5 is optional; `items` are the tools behind a skill group. */
  skills?: readonly { name: string; level?: number; items?: string }[];
  languages?: readonly { name: string; level?: string }[];
  awards?: readonly { title: string; org?: string; date?: string }[];
  certificates?: readonly { title: string; org?: string; date?: string }[];
  interests?: string;
  /** Anything else, with its own heading. */
  sections?: readonly { title: string; text?: string; entries?: readonly ResumeEntry[] }[];
  /** Order of the sections; default depends on the template. */
  order?: readonly ResumeSectionId[];
}

export type DocumentId =
  | "doc-leave-request"
  | "doc-handover"
  | "doc-iou"
  | "doc-receipt"
  | "doc-minutes"
  | "doc-statement"
  | "doc-power-of-attorney"
  | "doc-employment";

/** Values by slot key; see the `slots` of each document in the registry. */
export type DocumentContent = Readonly<Record<string, unknown>>;

export interface PageOptions {
  lang?: Lang;
  /** Default "a4". */
  paper?: "a4" | "letter";
  /** Default 200; 300 for print. */
  dpi?: number;
}

export interface ResumeOptions extends PageOptions {
  photo?: Picture | null;
  /** Replaces the template's accent colour. */
  accent?: string;
}

export interface DocumentOptions extends PageOptions {
  /** Drawn over the signature line. */
  signature?: Picture | null;
  /** Company seal, drawn over the issuer's name. */
  seal?: Picture | null;
  /** Traditional Chinese only: `roc` writes 民國 116 年. Default "ad". */
  era?: "ad" | "roc";
}

/** Text with one look. */
export interface DocInline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  /** Muted, for dates and places. */
  soft?: boolean;
}

/**
 * The same content without a design, for Word: a superset of the `Block` type of
 * `@freedomscan/pdf` (`layout/markdown.ts`), so its writers can take it as it is.
 */
export type DocBlock =
  | { kind: "heading"; level: number; inlines: DocInline[]; align?: "left" | "center" | "right" }
  | { kind: "paragraph"; inlines: DocInline[]; align?: "left" | "center" | "right"; /** First line, in em. */ indent?: number; keepWithNext?: boolean }
  | { kind: "list"; items: { inlines: DocInline[]; depth: number; marker: string }[] }
  | { kind: "table"; header: DocInline[][]; rows: DocInline[][][]; align: ("left" | "center" | "right")[]; /** Share of the width per column. */ widths?: number[]; borders?: boolean }
  | { kind: "rule" }
  /** Where the photo, the signature or the seal goes. */
  | { kind: "picture"; slot: "photo" | "signature" | "seal"; widthMm: number; heightMm: number; align: "left" | "center" | "right" };

// ---------------------------------------------------------------------------------------------
// ID photos and card copies
// ---------------------------------------------------------------------------------------------

/** `IdPhotoSpec` of `@freedomscan/schema` fits. */
export interface IdPhotoSize extends Millimetres {
  name?: string;
}

export interface IdSheetOptions {
  /** Default "4x6". */
  paper?: PaperId | Millimetres;
  /** Default 300. */
  dpi?: number;
  /** Default: as wide as still gives the most copies (3, 2, 1 or 0 mm). */
  gapMm?: number;
  /** `corners` (default): short marks outside the photos; `lines`: across the sheet. */
  cutMarks?: "corners" | "lines" | "none";
  /** Size, number and "print at 100 %" in the margin. Default true. */
  caption?: boolean;
  lang?: Lang;
}

export type CardCopyKind =
  | "id-card"
  /** Plastic student card. */
  | "student-card"
  /** Folded student ID with a photo page. */
  | "student-booklet"
  /** Card-size licence (Taiwan, Hong Kong, EU, US). */
  | "driver-licence"
  /** Mainland China: main page and duplicate page, 88 × 60 mm each. */
  | "driver-licence-cn"
  | "passport"
  | "bank-card";

export interface CardCopyOptions {
  kind?: CardCopyKind;
  /** Real size when it is none of the kinds. */
  sizeMm?: { width: number; height: number };
  paper?: "a4" | "letter" | "a5";
  orientation?: Orientation;
  /** Default 300. */
  dpi?: number;
  /** What the copy is for: "租屋申請" becomes 「僅供辦理租屋申請使用」. */
  purpose?: string;
  /** Complete watermark text; wins over `purpose`. */
  watermark?: string;
  /** Default "cards": only over the copies. */
  watermarkOver?: "cards" | "page";
  /** `gray` and `copy` look like a photocopy. Default "color". */
  look?: "color" | "gray" | "copy";
  /** Heading; default: the name of the document ("身分證影本"). `false`: none. */
  title?: string | false;
  /** Lines for "same as the original", signature and date. */
  signature?: boolean;
  /** Small "Front" / "Back" under each side. Default true. */
  labels?: boolean;
  /** Printed with the watermark and at the signature: "2026-12-22". */
  date?: string;
  lang?: Lang;
}

// ---------------------------------------------------------------------------------------------
// QR codes and barcodes
// ---------------------------------------------------------------------------------------------

export type QrLevel = "L" | "M" | "Q" | "H";

export type QrData =
  | { type: "text"; text: string }
  | { type: "url"; url: string }
  | { type: "wifi"; ssid: string; password?: string; security?: "WPA" | "WEP" | "nopass"; hidden?: boolean }
  | {
      type: "contact";
      name: string;
      familyName?: string;
      givenName?: string;
      phone?: string;
      email?: string;
      company?: string;
      title?: string;
      address?: string;
      url?: string;
      note?: string;
    }
  | { type: "email"; to: string; subject?: string; body?: string }
  | { type: "phone"; phone: string }
  | { type: "sms"; phone: string; text?: string }
  | { type: "event"; title: string; start: Date | number | string; end?: Date | number | string; allDay?: boolean; place?: string; note?: string }
  | { type: "location"; lat: number; lon: number; label?: string };

export interface QrStyle {
  /** Width and height in px, default 1024. */
  size?: number;
  /** Quiet zone in modules, default 4. */
  margin?: number;
  /** Error correction; default "M", with a logo "H". */
  level?: QrLevel;
  dots?: "square" | "rounded" | "dots" | "fluid";
  eyes?: "square" | "rounded" | "circle" | "leaf";
  color?: string;
  /** Second colour: the code runs from `color` (top left) to this. */
  color2?: string;
  eyeColor?: string;
  /** `null`: transparent. Default white. */
  background?: string | null;
  /** Picture in the middle. Its size is limited to what error correction can repair. */
  logo?: Picture | null;
}

export type QrPosterId = "qr-poster-wifi" | "qr-poster-contact" | "qr-poster-link";
export type QrStyleId = "qr-classic" | "qr-rounded" | "qr-dots" | "qr-fluid" | "qr-leaf" | "qr-gradient";

export interface QrPosterOptions {
  design: QrPosterId;
  title?: string;
  text?: string;
  /** Small line at the bottom. */
  footer?: string;
  logo?: Picture | null;
  accent?: string;
  /** Width in px, default 1200 (4:5). */
  width?: number;
  lang?: Lang;
}

export type BarcodeData = { type: "ean13"; digits: string } | { type: "code128"; text: string };

export interface BarcodeStyle {
  /** Width of the narrowest bar in px, default 4. */
  bar?: number;
  /** Height of the bars in px, default 60 × `bar`. */
  height?: number;
  color?: string;
  background?: string | null;
  /** Digits or text under the bars, default true. */
  text?: boolean;
  /** Line above the bars: product name, order. */
  title?: string;
}
