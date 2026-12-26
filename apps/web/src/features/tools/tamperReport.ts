/**
 * P 圖檢測: what the checks of pictures and of PDFs found, page by page, with the numbers people see on
 * the page, in the list and on the marked copy. The rules are those of the phone app
 * (`src/lib/tamper/report.ts` there): the same file has to get the same verdict on both.
 */
import type { TamperReason, TamperReport } from "@freedomscan/imaging";
import type { PdfSign, PdfTraces } from "@freedomscan/pdf/traces";
import type { Box } from "@freedomscan/schema";

export type Turn = 0 | 90 | 180 | 270;

/** Why a place stands out: the first three are about PDFs, the others about pictures. */
export type Why = PdfSign["kind"] | TamperReason;
/** What a place is named after when it has several reasons: the one people can check with their own eyes. */
const ORDER: readonly Why[] = ["covered", "changed", "mixed", "copied", "text", "painted", "compression"];
const inOrder = (why: readonly Why[]): Why[] => ORDER.filter((w) => why.includes(w));

export type Level = TamperReport["level"];
const RANK: Record<Level, number> = { none: 0, look_closer: 1, likely_edited: 2 };
export const strongest = (levels: readonly Level[]): Level => levels.reduce<Level>((a, b) => (RANK[b] > RANK[a] ? b : a), "none");

export interface Sign {
  /** Fractions of the page as it is shown. */
  box: Box;
  why: Why[];
  strong: boolean;
  /** The place with the same content. */
  twin?: Box;
  /** PDFs: the words that stood there, and those that stand there now. */
  before?: string;
  after?: string;
}

export type FileNote =
  | { code: "editor"; name: string }
  /** ISO date and time, without zone. */
  | { code: "changed_later"; from?: string; to: string }
  | { code: "additions"; count: number }
  | { code: "pages_before"; count: number }
  | { code: "resaved" }
  | { code: "traces_lost" }
  | { code: "signed" }
  /** Made by this app of photos: they were encoded anew. */
  | { code: "scanned" };

export interface PageReport {
  level: Level;
  signs: Sign[];
  notes: FileNote[];
}

/** A sign with its number, counted through all pages. */
export interface Spot extends Sign {
  n: number;
  /** From 0. */
  page: number;
  /** Which of the page's signs it is. */
  sign: number;
}

// Places ------------------------------------------------------------------------------------------

/** The box on a page that is turned clockwise. */
export function turnBox([x0, y0, x1, y1]: Box, turn: Turn): Box {
  if (turn === 90) return [1 - y1, x0, 1 - y0, x1];
  if (turn === 180) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  if (turn === 270) return [y0, 1 - x1, y1, 1 - x0];
  return [x0, y0, x1, y1];
}

/** A place within `frame` as a place on the page. */
export const boxIn = (frame: Box, b: Box): Box => {
  const [w, h] = [frame[2] - frame[0], frame[3] - frame[1]];
  const part = (v: number) => Math.min(1, Math.max(0, v));
  return [part(frame[0] + b[0] * w), part(frame[1] + b[1] * h), part(frame[0] + b[2] * w), part(frame[1] + b[3] * h)];
};

/** How much of the smaller one lies in the other. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1e-9, Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])));
}

// Pictures ----------------------------------------------------------------------------------------

/** From here on the check itself calls a picture probably edited. */
const SURE = 0.8;

/** "2026:12:01 09:30:00" as cameras write it. */
const exifDate = (s: string): string | null => {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d)/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00` : null;
};

/** A copy is found from both ends; it is one thing to look at. The stronger end comes first. */
function once(signs: readonly Sign[]): Sign[] {
  const out: Sign[] = [];
  for (const s of signs) {
    const other = s.twin && out.find((o) => o.twin && overlap(o.twin, s.box) > 0.5 && overlap(o.box, s.twin!) > 0.5);
    if (!other || s.why.some((w) => !other.why.includes(w))) out.push(s);
  }
  return out;
}

/** Two equal figures of one number: that is typed print, not a copy from elsewhere. */
function alone(s: Sign): Sign {
  if (!s.twin || s.why.length < 2 || overlap(s.box, s.twin) < 0.5) return s;
  const { twin: _same, ...rest } = s;
  return { ...rest, why: s.why.filter((w) => w !== "copied") };
}

/** `size`: of the picture that was checked. `turn`: clockwise, from it to what people see. `frame`: where it lies on the page. */
export function ofPicture(found: TamperReport, size: { width: number; height: number }, turn: Turn = 0, frame: Box = [0, 0, 1, 1]): PageReport {
  const place = (b: { x: number; y: number; width: number; height: number }): Box =>
    turnBox([b.x / size.width, b.y / size.height, (b.x + b.width) / size.width, (b.y + b.height) / size.height], turn);
  const signs = found.regions.map((r): Sign => ({ box: place(r.box), why: r.reasons, strong: r.score >= SURE, ...(r.twin ? { twin: place(r.twin) } : {}) }));
  return {
    level: found.level,
    signs: once(signs.map(alone)).map((s) => ({ ...s, box: boxIn(frame, s.box), why: inOrder(s.why), ...(s.twin ? { twin: boxIn(frame, s.twin) } : {}) })),
    notes: found.notes.flatMap((n): FileNote[] => {
      if (n.code === "editor") return [{ code: "editor", name: n.detail }];
      if (n.code !== "changed_later") return [{ code: n.code }];
      const to = exifDate(n.detail);
      return to ? [{ code: "changed_later", to }] : [];
    }),
  };
}

// PDFs --------------------------------------------------------------------------------------------

/** Other words than before are a change of what the page says; words that were only added or hidden can be a form or a blacked-out name. */
const isStrong = (s: PdfSign): boolean => s.kind !== "mixed" && s.before !== "" && s.after !== "";

/** `page` from 0. */
export function ofPdfPage(traces: PdfTraces, page: number): PageReport {
  const signs: Sign[] = [];
  for (const s of traces.signs) {
    if (s.page !== page) continue;
    const box = [...s.box] as Box;
    // The patch, and the comparison with the version before, tell the same story once.
    const same = signs.find((o) => overlap(o.box, box) > 0.5);
    if (same) {
      same.why = inOrder([...same.why, s.kind]);
      same.strong ||= isStrong(s);
      if (!same.before && s.before) same.before = s.before;
      if (!same.after && s.after) same.after = s.after;
    } else signs.push({ box, why: [s.kind], strong: isStrong(s), ...(s.before ? { before: s.before } : {}), ...(s.after ? { after: s.after } : {}) });
  }
  return { level: signs.some((s) => s.strong) ? "likely_edited" : signs.length ? "look_closer" : "none", signs, notes: ofPdfFile(traces) };
}

/** Saving takes a moment: only what is minutes later was opened again. */
const LATER = 120_000;

export function ofPdfFile(t: PdfTraces): FileNote[] {
  const [from, to] = [t.created, t.modified];
  return [
    ...(t.editor ? [{ code: "editor" as const, name: t.editor }] : []),
    ...(from && to && Date.parse(to) - Date.parse(from) > LATER ? [{ code: "changed_later" as const, from, to }] : []),
    ...(t.additions > 0 ? [{ code: "additions" as const, count: t.additions }] : []),
    ...(t.pagesBefore ? [{ code: "pages_before" as const, count: t.pagesBefore }] : []),
    ...(t.signed ? [{ code: "signed" as const }] : []),
  ];
}

/** Two checks of one page: of what the PDF says, and of the photo in it. */
export const both = (a: PageReport, b: PageReport): PageReport => ({ level: strongest([a.level, b.level]), signs: [...a.signs, ...b.signs], notes: [...a.notes, ...b.notes] });

// The whole file ----------------------------------------------------------------------------------

/** Numbers through all pages, from top to bottom on each. */
export function numbered(reports: readonly (PageReport | null)[]): Spot[] {
  let n = 0;
  return reports.flatMap((r, page) =>
    (r?.signs ?? [])
      .map((s, sign) => ({ ...s, page, sign }))
      .sort((a, b) => (Math.abs(a.box[1] - b.box[1]) > 0.012 ? a.box[1] - b.box[1] : a.box[0] - b.box[0]))
      .map((s) => ({ ...s, n: ++n })),
  );
}

/** Every note once: the pages of one file all carry the same. */
export function notesOf(reports: readonly (PageReport | null)[]): FileNote[] {
  const seen = new Map<string, FileNote>();
  for (const n of reports.flatMap((r) => r?.notes ?? [])) seen.set(JSON.stringify(n), n);
  return [...seen.values()];
}
