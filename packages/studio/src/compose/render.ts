/** Any template by its id, with sample texts and drawn stand-ins for the pictures: picker thumbnails and the gallery. */
import { barcode } from "./code/barcode.ts";
import { qrPoster } from "./code/poster.ts";
import { qrCode } from "./code/style.ts";
import { greetingCard } from "./cards/index.ts";
import { collageSheets } from "./collage.ts";
import { documentPages } from "./document/index.ts";
import { evidenceSheets } from "./evidence.ts";
import { cardCopy } from "./id/copy.ts";
import { idSheet } from "./id/sheet.ts";
import { contextOf, drawPicture, freeCanvas, makeCanvas } from "./kit/canvas.ts";
import { longImageParts } from "./long-image.ts";
import { sampleContent, templateInfo } from "./registry/index.ts";
import { resume } from "./resume/index.ts";
import * as sample from "./samples/index.ts";
import { cameraStamp } from "./stamp/index.ts";
import type {
  BarcodeData,
  Canvas,
  CardAspect,
  CardContent,
  CardCopyOptions,
  CardId,
  CollageOptions,
  DocumentContent,
  DocumentId,
  EvidenceInput,
  EvidencePhoto,
  IdPhotoSize,
  IdSheetOptions,
  Lang,
  LongImageOptions,
  Picture,
  QrData,
  QrPosterId,
  QrPosterOptions,
  QrStyle,
  ResumeData,
  ResumeId,
  Sheet,
  StampFields,
  StampId,
} from "./types.ts";

export interface RenderSampleOptions {
  lang: Lang;
  /** Width of the result in px. */
  width: number;
  aspect?: CardAspect;
  /** Goes into the photo slot; `null` leaves it empty; without it a drawn picture is used. */
  photo?: Picture | null;
  /** Résumés: a colour in place of the design's own. */
  accent?: string;
  /** Replaces the sample texts and options (same shape as `sampleContent(id, lang)`). */
  content?: Record<string, unknown>;
}

/** Card → scene in its photo slot. */
const CARD_SCENE: Record<CardId, sample.SceneId> = {
  "card-spring-festival": "family-red",
  "card-lantern-festival": "family-red",
  "card-dragon-boat": "lake",
  "card-mid-autumn": "family-moon",
  "card-mothers-day": "family-green",
  "card-fathers-day": "sunrise",
  "card-teachers-day": "crayon",
  "card-birthday": "cake",
  "card-wedding": "couple",
  "card-full-month": "baby",
  "card-housewarming": "room",
  "card-opening": "shop",
  "card-graduation": "summer",
  "card-thank-you": "crayon",
  "card-christmas": "family-red",
  "card-new-year": "dusk",
  "card-valentine": "couple",
  "card-good-morning": "sunrise",
  "card-invitation": "lake",
  "card-award": "crayon",
};

const STAMP_SCENE: Record<StampId, sample.SceneId> = {
  "stamp-site": "site",
  "stamp-attendance": "shop",
  "stamp-worklog": "shop",
  "stamp-delivery": "parcel",
  "stamp-inspection": "leak",
  "stamp-travel": "sunrise",
  "stamp-food": "noodles",
  "stamp-minimal": "lake",
  "stamp-film": "dusk",
  "stamp-calendar": "shop",
  "stamp-survey": "room",
  "stamp-care": "room",
  "stamp-coordinates": "lake",
  "stamp-frame": "lake",
};

const dpiFor = (width: number, widthMm: number): number => (width / widthMm) * 25.4;

/** The first of several pages, in the wanted width. */
async function first(pages: AsyncGenerator<Sheet> | readonly Sheet[]): Promise<Canvas> {
  for await (const s of pages) return s.canvas;
  throw new Error("@freedomscan/studio: nothing drawn");
}

export async function renderSample(id: string, options: RenderSampleOptions): Promise<Canvas> {
  const info = templateInfo(id);
  const { lang } = options;
  const width = Math.max(16, Math.round(options.width));
  const content = (options.content ?? sampleContent(id, lang)) as Record<string, unknown>;
  const given = options.photo ?? null;
  const empty = options.photo === null;
  switch (info.group) {
    case "card": {
      const photo = given ?? (empty ? null : sample.scene(CARD_SCENE[id as CardId], 900, 1080));
      return greetingCard(id as CardId, content as CardContent, { lang, width, photo, ...(options.aspect ? { aspect: options.aspect } : {}) });
    }
    case "stamp": {
      const photo = given ?? sample.scene(STAMP_SCENE[id as StampId], width, (width * 4) / 3);
      return fitWidth(cameraStamp(photo, { design: id as StampId, fields: content as StampFields, lang }), width);
    }
    case "resume":
      return first(resume(id as ResumeId, content as unknown as ResumeData, { lang, dpi: dpiFor(width, 210), ...(options.accent ? { accent: options.accent } : {}), photo: given ?? (empty ? null : sample.scene(id === "resume-academic" ? "ian" : id === "resume-graduate" || id === "resume-europass" ? "summer" : "nora", 420, 540)) }));
    case "document": {
      const seal = id === "doc-employment" ? sample.sampleSeal(lang) : null;
      const signature = empty || id === "doc-minutes" ? null : sample.sampleSignature();
      return first(documentPages(id as DocumentId, content as DocumentContent, { lang, dpi: dpiFor(width, 210), seal, signature }));
    }
    case "collage":
      return first(collageSheets(collagePictures(id, lang, given), { lang, ...(content as CollageOptions), dpi: dpiFor(width, 210) }));
    case "long":
      return joined(longImageParts(pagesFor(lang, Math.max(360, width), given), { lang, ...(content as LongImageOptions), width }), width);
    case "evidence": {
      const input = content as unknown as EvidenceInput;
      const scenes: readonly [number, number][] = [[810, 1080], [810, 1080], [1080, 810]];
      const photos = (input.photos as readonly Omit<EvidencePhoto, "picture">[]).map((p, i): EvidencePhoto => {
        const [w, h] = scenes[i % 3] as [number, number];
        return { ...p, picture: given ?? sample.scene("leak", w, h) };
      });
      return first(evidenceSheets({ ...input, photos }, { lang, dpi: dpiFor(width, 210) }));
    }
    case "id": {
      if (id === "id-photo-sheet") {
        const o = content as unknown as IdPhotoSize & IdSheetOptions;
        const sheet = idSheet(given ?? sample.scene("summer-blue", 420, 540), o, { lang, ...o, dpi: dpiFor(width, 152.4) });
        return sheet.canvas;
      }
      const [front, back] = cardPictures(id, lang);
      return cardCopy(given ?? front, back, { lang, ...(content as CardCopyOptions), dpi: dpiFor(width, 210) }).canvas;
    }
    case "qr": {
      if (id.startsWith("qr-poster")) {
        const c = content as unknown as { data: QrData } & Omit<QrPosterOptions, "design">;
        return qrPoster(c.data, { ...c, design: id as QrPosterId, lang, width, logo: given ?? c.logo ?? null });
      }
      const c = content as unknown as { data: QrData; style?: QrStyle };
      return qrCode(c.data, { ...c.style, size: width, logo: given ?? c.style?.logo ?? null });
    }
    case "barcode": {
      const c = content as unknown as BarcodeData & { title?: string };
      const probe = barcode(c, { bar: 1 });
      const bar = Math.max(1, Math.floor(width / probe.width));
      return barcode(c, { bar, ...(c.title ? { title: c.title } : {}) });
    }
  }
}

function fitWidth(c: Canvas, width: number): Canvas {
  if (c.width === width) return c;
  const out = makeCanvas(width, (width * c.height) / c.width);
  drawPicture(contextOf(out), c, { x: 0, y: 0, w: out.width, h: out.height });
  freeCanvas(c);
  return out;
}

/** The parts of a long image as one picture (samples are short). */
async function joined(parts: AsyncGenerator<{ canvas: Canvas; y: number }>, width: number): Promise<Canvas> {
  const list: { canvas: Canvas; y: number }[] = [];
  for await (const p of parts) list.push(p);
  if (list.length === 1) return (list[0] as { canvas: Canvas }).canvas;
  const last = list[list.length - 1] as { canvas: Canvas; y: number };
  const out = makeCanvas(width, Math.min(16384, last.y + last.canvas.height));
  const ctx = contextOf(out);
  for (const p of list) ctx.drawImage(p.canvas, 0, p.y);
  return out;
}

/** Real-looking pages: this package's own documents. */
function pagesFor(lang: Lang, width: number, given: Picture | null): Picture[] {
  if (given) return [given, given, given];
  const dpi = dpiFor(width, 210);
  const page = (id: DocumentId) => (documentPages(id, sampleContent(id, lang), { lang, dpi })[0] as Sheet).canvas;
  return [page("doc-minutes"), page("doc-handover"), page("doc-statement")];
}

function collagePictures(id: string, lang: Lang, given: Picture | null): Picture[] {
  const s = (scene: sample.SceneId, w: number, h: number) => sample.scene(scene, w, h);
  const many = (n: number, from: readonly Picture[]) => Array.from({ length: n }, (_, i) => from[i % from.length] as Picture);
  switch (id) {
    case "collage-id-card":
      return given ? [given, given] : [sample.idFront(lang), sample.idBack(lang)];
    case "collage-passport":
      return [given ?? sample.passportSpread(lang)];
    case "collage-receipts":
      return given ? many(6, [given]) : [0, 1, 2, 3, 4, 5].map((i) => sample.receipt(i, lang));
    case "collage-hero":
      return given ? many(4, [given]) : [s("lake", 1200, 900), s("noodles", 700, 700), s("shop", 600, 800), s("dusk", 800, 640)];
    case "collage-mosaic":
      return given ? many(6, [given]) : [s("sunrise", 1200, 800), s("shop", 720, 960), s("noodles", 900, 900), s("couple", 720, 1000), s("lake", 1200, 860), s("cake", 800, 960)];
    case "collage-9":
      return given ? many(9, [given]) : [s("sunrise", 600, 600), s("noodles", 600, 600), s("shop", 600, 600), s("couple", 600, 600), s("lake", 600, 600), s("cake", 600, 600), s("room", 600, 600), s("dusk", 600, 600), s("baby", 600, 600)];
    default: {
      const n = Number(id.slice(id.lastIndexOf("-") + 1)) || 4;
      if (given) return many(n, [given]);
      if (n === 3) return [s("lake", 1200, 800), s("sunrise", 1200, 800), s("dusk", 1200, 800)];
      const pages = pagesFor(lang, n > 2 ? 620 : 900, null);
      return many(n, n === 2 ? [pages[0] as Picture, pages[1] as Picture] : pages);
    }
  }
}

function cardPictures(id: string, lang: Lang): [Picture, Picture | null] {
  switch (id) {
    case "id-student-card":
      return [sample.studentFront(lang), sample.studentBack(lang)];
    case "id-student-booklet":
      return [sample.booklet("photo", lang), sample.booklet("stamps", lang)];
    case "id-driver-licence":
      return [sample.licenceFront(lang), sample.licenceBack(lang)];
    case "id-driver-licence-cn":
      return [sample.licenceFront(lang, true), sample.licenceBack(lang, true)];
    case "id-passport-copy":
      return [sample.passportSpread(lang), null];
    default:
      return [sample.idFront(lang), sample.idBack(lang)];
  }
}
