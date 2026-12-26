/**
 * The mistake book: its questions, wherever they are kept, what the next days bring, and each question as a picture.
 *
 * A question is a document of its own, of the type "mistake", whether the phone made it or this page: its page is the
 * question, everything else stands in its fields. Until 25 December 2026 one that was framed here was a note beside its
 * paper instead, the page and the frame on it; those stay in the book as they are.
 */
import { mistakeFields, mistakeTitle, scheduleReview, solveArithmetic, SUBJECTS, subjectName, type MistakeDraft } from "@freedomscan/core";
import { MistakeCause, ReviewStatus, type Box, type DocumentDetail, type Edition, type Field, type Locale, type Mistake } from "@freedomscan/schema";
import type { TextLayerWord } from "@freedomscan/pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { generateRemindersFor } from "../../data/local-source.ts";
import type { DataSource, MistakeOutcome } from "../../data/types.ts";
import { parseDate } from "../../i18n/index.tsx";
import { blobToBytes, canvasToBlob } from "../../lib/codec.ts";
import { addDays, isoDate } from "../../lib/dates.ts";
import { ApiRequestError, NotFoundError } from "../../lib/errors.ts";
import { intoPlace, placeFor, readPictures, readQuietly, wordsOn } from "../upload/recognize.ts";
import { isUnread } from "../../lib/read/scripts.ts";

type Schedule = Pick<Mistake, "status" | "step" | "nextReviewDate">;

export interface Question extends Schedule {
  id: string;
  /** Subject id of core, or somebody's own word. */
  subject: string;
  point: string;
  cause: MistakeCause | null;
  createdAt: string;
  answer: string;
  explanation: string;
  /** The paper it was taken from, "Mid-term maths · Page 2", as far as nobody can go there. */
  source: string;
  /** Where it stands. Without a frame the page is the question. */
  documentId: string;
  page: number;
  box: Box | null;
  /** Of a question that is a document of its own. */
  own: { fields: readonly Field[]; version: number } | null;
  /** Of one that is a note beside its paper. */
  note: Mistake | null;
}

/** "數學", "Math" and "math" are one subject: it is kept by its id, and shown in the language of the reader. */
export function subjectKey(text: string): string {
  const name = text.trim();
  const lower = name.toLowerCase();
  return SUBJECTS.find((s) => s.id === lower || Object.values(s.names).some((n) => n.toLowerCase() === lower))?.id ?? name;
}
export const subjectText = (key: string, locale: Locale) => subjectName(key, locale) ?? key;

// ------------------------------------------------------------------------------------ all of them
export const questionOfNote = (m: Mistake): Question => ({
  id: m.id,
  subject: subjectKey(m.subject),
  point: m.knowledgePoint ?? "",
  cause: m.cause ?? null,
  createdAt: m.createdAt,
  answer: "",
  explanation: "",
  source: "",
  documentId: m.documentId,
  page: m.page,
  box: m.box,
  status: m.status,
  step: m.step,
  nextReviewDate: m.nextReviewDate,
  own: null,
  note: m,
});

export function questionOfDocument(doc: Pick<DocumentDetail, "id" | "capturedAt" | "fields" | "versionNumber">): Question {
  const read = (key: string) => doc.fields.find((f) => f.key === key)?.value ?? null;
  const text = (key: string) => {
    const v = read(key);
    return typeof v === "string" ? v.trim() : "";
  };
  const step = read("reviewStep");
  const status = ReviewStatus.safeParse(read("reviewStatus")).data ?? "new";
  return {
    id: doc.id,
    subject: subjectKey(text("subject")),
    point: text("knowledgePoint"),
    cause: MistakeCause.safeParse(read("cause")).data ?? null,
    createdAt: doc.capturedAt,
    answer: text("answer"),
    explanation: text("explanation"),
    source: text("source"),
    documentId: doc.id,
    page: 1,
    box: null,
    status,
    step: typeof step === "number" ? step : 0,
    // One that came without a day (somebody filed it here by hand) is due at once.
    nextReviewDate: status === "mastered" ? null : text("nextReviewDate") || isoDate(new Date(doc.capturedAt)),
    own: { fields: doc.fields, version: doc.versionNumber },
    note: null,
  };
}

/** Requests that are on their way at the same time. */
const AT_ONCE = 6;

async function fewAtOnce<T, R>(list: readonly T[], make: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  const work = async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await make(list[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, work));
  return out;
}

/** What is known of the questions that are documents: a list of documents doesn't have their fields, so each is asked for once. */
export type ReadQuestions = Map<string, DocumentDetail>;

/** The whole book, what is due first at the top. */
export async function readBook(data: DataSource, read: ReadQuestions): Promise<Question[]> {
  const [notes, papers] = await Promise.all([data.listMistakes(), data.allDocuments({ type: "mistake" })]);
  const own = await fewAtOnce(papers, async ({ id }) => {
    const known = read.get(id);
    if (known) return known;
    const doc = await data.getDocument(id).catch((e: unknown) => {
      if (e instanceof NotFoundError || (e instanceof ApiRequestError && e.status === 404)) return null; // deleted a moment ago
      throw e;
    });
    if (doc) read.set(id, doc);
    return doc;
  });
  return [...notes.map(questionOfNote), ...own.flatMap((d) => (d ? [questionOfDocument(d)] : []))].sort(
    (a, b) => (a.nextReviewDate ?? "9999").localeCompare(b.nextReviewDate ?? "9999") || b.createdAt.localeCompare(a.createdAt),
  );
}

const SCHEDULE = new Set(["reviewStatus", "reviewStep", "nextReviewDate"]);
const known = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 1, confirmed: true });

/** The fields of a question after a review; the phone reads the same ones. */
export function reviewedFields(q: Question, outcome: MistakeOutcome, now: Date): Field[] {
  const s = scheduleReview(q, outcome, now);
  return [...(q.own?.fields ?? []).filter((f) => !SCHEDULE.has(f.key)), known("reviewStatus", s.status), known("reviewStep", s.step), known("nextReviewDate", s.nextReviewDate ?? null)];
}

export async function reviewQuestion(data: DataSource, read: ReadQuestions, q: Question, outcome: MistakeOutcome): Promise<void> {
  if (!q.own) return void (await data.reviewMistake(q.id, outcome));
  read.delete(q.id); // (the book is read again as soon as this one is changed)
  await data.updateDocument(q.id, { fields: reviewedFields(q, outcome, new Date()) });
}

/** Takes a question out of the book: a document into the trash, a note for good. What comes back brings it back. */
export async function removeQuestion(data: DataSource, q: Question): Promise<() => Promise<unknown>> {
  if (!q.note) {
    await data.trashDocument(q.id);
    return () => data.restoreDocument(q.id);
  }
  const { id, ...note } = q.note;
  await data.deleteMistake(id);
  return () => data.createMistake(note);
}

/** What somebody says about a question. */
export type About = Pick<Question, "subject" | "point" | "cause">;

/** Several topics are written one after the other: "分數、通分". */
const pointsIn = (text: string): string[] => text.split(/[,、，;；]/).map((p) => p.trim()).filter(Boolean);

/** Another subject, topic or cause. The name of the document follows for as long as nobody has given it one of their own, as on the phone. */
export async function changeQuestion(data: DataSource, read: ReadQuestions, q: Question, to: About, o: { locale: Locale; untitled: string }): Promise<void> {
  if (q.note) {
    // (a note can't be changed: another one takes its place)
    const { id, knowledgePoint: _point, cause: _cause, ...note } = q.note;
    await data.createMistake({ ...note, subject: to.subject, ...(to.point ? { knowledgePoint: to.point } : {}), ...(to.cause ? { cause: to.cause } : {}) });
    return data.deleteMistake(id);
  }
  const doc = await data.getDocument(q.id);
  const question = doc.fields.find((f) => f.key === "question")?.value;
  const name = (of: About) => mistakeTitle({ subject: of.subject, points: pointsIn(of.point), ...(typeof question === "string" ? { question } : {}) }, o.locale, o.untitled);
  const [was, is] = [name(q), name(to)];
  const said: Record<string, string | null> = { subject: subjectText(to.subject, o.locale), knowledgePoint: pointsIn(to.point).join(", "), cause: to.cause };
  const fields = doc.fields.flatMap((f) => (!(f.key in said) ? [f] : []));
  read.delete(q.id); // (the book is read again as soon as this one is changed)
  await data.updateDocument(q.id, {
    fields: [...Object.entries(said).flatMap(([key, value]) => (value ? [known(key, value)] : [])), ...fields],
    ...(is !== was && doc.title.startsWith(was) ? { title: is } : {}),
  });
}

// ------------------------------------------------------------------------------------ about them
/** The subjects of the book, the one with the most questions first. */
export function subjectsOf(all: readonly Pick<Question, "subject">[]): { key: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { subject } of all) if (subject) counts.set(subject, (counts.get(subject) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

/** What most schools have, for a book that is still empty. */
const COMMON = ["math", "chinese", "english", "science", "social"];
/** To choose from: those that are used already come first. */
export const subjectChoices = (all: readonly Pick<Question, "subject">[]) => [...new Set([...subjectsOf(all).map((s) => s.key), ...COMMON])].slice(0, 6);

/** The reviews of the next days. Today has everything that was left over. */
export function comingUp(all: readonly Schedule[], today: string, days: number): { day: string; count: number }[] {
  const waiting = all.filter((m) => m.status !== "mastered" && m.nextReviewDate);
  return Array.from({ length: days }, (_, i) => {
    const day = isoDate(addDays(parseDate(today), i));
    return { day, count: waiting.filter((m) => (i ? m.nextReviewDate === day : m.nextReviewDate! <= day)).length };
  });
}

// ------------------------------------------------------------------------------------ as pictures
/** A question cut from its paper; the size is that on the paper, in points. */
export interface Cut {
  picture: Blob;
  width: number;
  height: number;
}

/** Across: enough for a wide stage on a sharp screen. */
const CUT_WIDTH = 1600;
const LARGEST_SCALE = 4;
/** Left around what stands in the frame, in points. */
const AROUND = 8;
/** What a hard pencil leaves on the paper is not nothing. */
const FAINT = 10;

/**
 * Where something stands on the paper, as parts of the picture: people frame a question with room around it, and a
 * picture that is mostly margin shows small letters. null: nothing stands there. A light shadow is paper as well, up to
 * `shade` darker (of 255).
 */
export function inkBounds(px: Uint8ClampedArray, width: number, height: number, shade = 32): Box | null {
  const light = new Uint8Array(width * height);
  const many = new Uint32Array(256);
  for (let i = 0; i < light.length; i++) many[(light[i] = Math.round((px[i * 4]! * 3 + px[i * 4 + 1]! * 6 + px[i * 4 + 2]!) / 10))]!++;
  // The paper is what most of the light half looks like.
  let paper = 255;
  for (let v = 128; v < 256; v++) if (many[v]! > many[paper]!) paper = v;
  const rows = new Uint32Array(height);
  const columns = new Uint32Array(width);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (light[i]! < paper - shade) {
        rows[y]!++;
        columns[x]!++;
      }
    }
  }
  // (a single dot is dust)
  const first = (list: Uint32Array) => list.findIndex((n) => n > 1);
  const last = (list: Uint32Array) => list.findLastIndex((n) => n > 1) + 1;
  return first(rows) < 0 || first(columns) < 0 ? null : [first(columns) / width, first(rows) / height, last(columns) / width, last(rows) / height];
}

interface Cuts {
  pictures: Map<string, Promise<Cut>>;
  tail: Promise<void>;
  paper: { id: string; pdf: ReturnType<typeof openPaper> } | null;
}
const books = new WeakMap<DataSource, Cuts>();

async function openPaper(data: DataSource, id: string) {
  const [{ openPdf }, bytes] = await Promise.all([import("../../lib/pdfjs.ts"), data.getDocumentFile(id)]);
  return openPdf(bytes);
}

function closePaper(book: Cuts) {
  void book.paper?.pdf.then((pdf) => pdf.loadingTask.destroy()).catch(() => undefined);
  book.paper = null;
}

/** A part of a picture on a canvas of its own. */
function part(from: HTMLCanvasElement, [x0, y0, x1, y1]: Box, scale = 1): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round((x1 - x0) * from.width * scale));
  out.height = Math.max(1, Math.round((y1 - y0) * from.height * scale));
  const ctx = out.getContext("2d", { willReadFrequently: scale !== 1 })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from, -x0 * from.width * scale, -y0 * from.height * scale, from.width * scale, from.height * scale);
  return out;
}

interface Piece {
  canvas: HTMLCanvasElement;
  /** Pixels to a point of the paper. */
  scale: number;
  /** Where it lies on the page. */
  place: Box;
  /** Bare paper: not even something faint stands there. */
  bare: boolean;
}

/** What stands in a frame on a page, with a little paper around it. `scaleOf`: from the width of the frame in points. */
async function pieceOf(pdf: PDFDocumentProxy, page: number, frame: Box, scaleOf: (width: number) => number): Promise<Piece> {
  const { renderPageToCanvas } = await import("../../lib/pdfjs.ts");
  const { width: points } = (await pdf.getPage(page)).getViewport({ scale: 1 });
  const [wide, high] = [frame[2] - frame[0], frame[3] - frame[1]];
  const scale = scaleOf(points * wide);
  const { canvas: framed } = await renderPageToCanvas(pdf, page, scale, undefined, { part: frame, whole: true });
  // A small copy is enough to see where the lines begin and end.
  const small = part(framed, [0, 0, 1, 1], Math.min(1, 1 / scale));
  const { data: px } = small.getContext("2d")!.getImageData(0, 0, small.width, small.height);
  const found = inkBounds(px, small.width, small.height);
  const ink = found ?? [0, 0, 1, 1];
  const [w, h] = [(AROUND * scale) / framed.width, (AROUND * scale) / framed.height];
  const tight: Box = [Math.max(0, ink[0] - w), Math.max(0, ink[1] - h), Math.min(1, ink[2] + w), Math.min(1, ink[3] + h)];
  const canvas = part(framed, tight);
  framed.width = framed.height = 0;
  return { canvas, scale, bare: !found && !inkBounds(px, small.width, small.height, FAINT), place: [frame[0] + tight[0] * wide, frame[1] + tight[1] * high, frame[0] + tight[2] * wide, frame[1] + tight[3] * high] };
}

async function cut(book: Cuts, data: DataSource, q: Question): Promise<Cut> {
  if (book.paper?.id !== q.documentId) {
    closePaper(book);
    book.paper = { id: q.documentId, pdf: openPaper(data, q.documentId) };
  }
  const { canvas, scale } = await pieceOf(await book.paper!.pdf, q.page, q.box ?? [0, 0, 1, 1], (width) => Math.min(LARGEST_SCALE, CUT_WIDTH / width));
  return { picture: await canvasToBlob(canvas, "image/jpeg", 0.9), width: canvas.width / scale, height: canvas.height / scale };
}

/** The question as it stands on its paper. One page is drawn at a time, a paper stays open for its other questions, and what is cut once is kept. */
export function questionPicture(data: DataSource, q: Question): Promise<Cut> {
  let made = books.get(data);
  if (!made) books.set(data, (made = { pictures: new Map(), tail: Promise.resolve(), paper: null }));
  const book = made;
  const key = `${q.id} ${q.own?.version ?? ""}`;
  const known = book.pictures.get(key);
  if (known) return known;
  const picture = book.tail.then(() => cut(book, data, q));
  book.pictures.set(key, picture);
  const done: Promise<void> = picture
    .then(() => undefined, () => void book.pictures.delete(key))
    .then(() => {
      if (book.tail === done) closePaper(book); // nobody waits for another one
    });
  book.tail = done;
  return picture;
}

// ------------------------------------------------------------------------------------ a new one
/** A question that is kept can be printed again: as sharp as a good scan. */
const KEPT_DPI = 300;

/** The words in a frame, and where they stand on the piece that was cut out of the page there. */
export function wordsIn(words: readonly TextLayerWord[], frame: Box, place: Box): TextLayerWord[] {
  const [wide, high] = [place[2] - place[0], place[3] - place[1]];
  const at = (v: number, from: number, size: number) => Math.min(1, Math.max(0, (v - from) / size));
  return words.flatMap(({ text, box: [x0, y0, x1, y1] }) => {
    // Most of a word is in the frame, or it belongs to the question beside it.
    const middle = (y0 + y1) / 2;
    if (middle <= frame[1] || middle >= frame[3] || Math.min(x1, frame[2]) - Math.max(x0, frame[0]) <= (x1 - x0) * 0.5) return [];
    return [{ text, box: [at(x0, place[0], wide), at(y0, place[1], high), at(x1, place[0], wide), at(y1, place[1], high)] as Box }];
  });
}

/** On a photo nothing says what is written. It is read when this browser has its reader already; nobody waits for a download here. */
async function readPiece({ canvas, scale }: Piece): Promise<TextLayerWord[]> {
  const reading = await readQuietly(null)();
  if (!reading) return [];
  const picture = () => [{ picture: canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height), dpi: scale * 72 }];
  const [read] = await readPictures(picture(), reading, async () => picture());
  return read && !isUnread(read) ? wordsOn(read) : [];
}

export interface NewQuestion extends About {
  /** The page it stands on, and the frame on it. */
  page: number;
  frame: Box;
  /** What the paper is called, and which of its pages it was. */
  source: string;
}

/**
 * Keeps a question that was framed on a paper, just as the phone does it: a document of its own, whose page is what
 * stands in the frame, as large as on the paper and with its words behind the picture. So it is searched, synced, backed
 * up and thrown away like every document, and the paper may be one that is nowhere in the library. `untitled`: what a
 * question is called of which nothing is known. null: there is nothing in the frame.
 */
export async function keepQuestion(data: DataSource, paper: Uint8Array, { page, frame, ...q }: NewQuestion, o: { locale: Locale; edition: Edition; untitled: string }): Promise<DocumentDetail | null> {
  const [{ openPdf }, { extractPage, extractText, TOO_UNREADABLE }, { composePdfBytes }, folders] = await Promise.all([import("../../lib/pdfjs.ts"), import("@freedomscan/pdf/text"), import("@freedomscan/pdf/compose"), data.listFolders()]);
  const pdf = await openPdf(paper);
  let piece: Piece;
  let words: TextLayerWord[];
  try {
    piece = await pieceOf(pdf, page, frame, () => KEPT_DPI / 72);
    if (piece.bare) return null;
    const said = await extractPage(await pdf.getPage(page)).catch(() => null);
    words = said && said.unreadable < TOO_UNREADABLE ? wordsIn(said.words, frame, piece.place) : [];
  } finally {
    void pdf.loadingTask.destroy();
  }
  if (!words.length) words = await readPiece(piece).catch(() => []);
  const { canvas, scale } = piece;
  const { width, height } = canvas;
  const jpeg = await blobToBytes(await canvasToBlob(canvas, "image/jpeg", 0.92));
  canvas.width = canvas.height = 0;
  const make = (title?: string) => composePdfBytes({ ...(title ? { title } : {}), pages: [{ image: () => ({ bytes: jpeg }), width, height, dpi: scale * 72, words: () => words }] });
  // What the question says is what everybody will read out of its PDF, line by line.
  const question = words.length ? ((await extractText(await make()))[0]?.text.trim() ?? "") : "";
  const now = new Date();
  const today = isoDate(now);
  const sum = o.edition === "cn" ? null : solveArithmetic(question, { locale: o.locale });
  const draft: MistakeDraft = { subject: q.subject, points: pointsIn(q.point), ...(q.cause ? { cause: q.cause } : {}), source: q.source, question, ...(sum ? { answer: sum.answer } : {}) };
  const title = mistakeTitle(draft, o.locale, o.untitled);
  const fields = mistakeFields(draft, o.locale, now);
  const [reminders, folder, bytes] = await Promise.all([
    generateRemindersFor("mistake", fields, today),
    placeFor({ type: "mistake", fields, documentDate: today }, folders).then((place) => intoPlace(data, place)),
    make(title),
  ]);
  return data.createDocument({
    file: new Blob([bytes as BlobPart], { type: "application/pdf" }),
    fileName: `${title}.pdf`,
    title,
    type: "mistake",
    folderId: folder.id,
    filed: true,
    pages: 1,
    fields,
    documentDate: today,
    source: { kind: "upload" },
    needsReview: false,
    text: question ? [{ page: 1, text: question }] : [],
    reminders: reminders.map((r) => ({ kind: r.kind, ...(r.fieldKey ? { fieldKey: r.fieldKey } : {}), dueDate: r.dueDate, leadTimes: r.leadTimes, enabled: r.enabled, title, nextFireAt: null })),
  });
}
