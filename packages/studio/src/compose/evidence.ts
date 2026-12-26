/**
 * Photo record (電子證據): the photos, what is known about them, and the SHA-256 of every original
 * file, so that anyone can check later that a file is still the same.
 *
 * The page says what it is and nothing more: no "legally valid", no seal, no certificate look.
 */
import { drawQr } from "./code/style.ts";
import { encodeQr } from "./code/encode.ts";
import { containRect, coverRect, drawPicture, withPicture } from "./kit/canvas.ts";
import { moment, two, type When } from "./kit/date.ts";
import { at, fillBox, noShadow, roundRect, rule, shadow, svg } from "./kit/draw.ts";
import { collect, mmPage, paperSize, sheetOf } from "./kit/sheet.ts";
import { put, type, type TypeBlock, typeFit, type TypeSpec } from "./kit/type.ts";
import { L } from "./registry/slots.ts";
import type { Box, Ctx, EvidenceInput, EvidenceOptions, EvidencePhoto, Lang, Sheet, Size } from "./types.ts";

export { sha256Hex } from "./kit/sha256.ts";

/** What the QR code says: one line of a `SHA256SUMS` file, for `sha256sum --check`. */
export const evidenceCode = (photo: Pick<EvidencePhoto, "sha256" | "fileName">): string => `${photo.sha256.trim().toLowerCase()}  ${photo.fileName?.trim() || "photo"}`;

const INK = "#161D2D";
const SOFT = "#657086";
const LINE = "#D5DAE3";
const ACCENT = "#2148E0";

const T = {
  title: L("電子證據紀錄", "电子证据记录", "Photo record"),
  kicker: L("影像與檔案指紋", "影像与文件指纹", "Images and file fingerprints"),
  by: L("製作人", "制作人", "Prepared by"),
  at: L("製作時間", "制作时间", "Prepared at"),
  ref: L("編號", "编号", "Reference"),
  note: L("備註", "备注", "Note"),
  photo: L("照片", "照片", "Photo"),
  taken: L("拍攝時間", "拍摄时间", "Taken"),
  place: L("地點", "地点", "Place"),
  coords: L("座標", "坐标", "Coordinates"),
  device: L("裝置", "设备", "Device"),
  file: L("原始檔案", "原始文件", "Original file"),
  hash: L("原始檔案 SHA-256", "原始文件 SHA-256", "SHA-256 of the original"),
  stamp: L("RFC 3161 時間戳記", "RFC 3161 时间戳", "RFC 3161 time stamp"),
  serial: L("序號", "序列号", "Serial"),
  policy: L("政策", "策略", "Policy"),
  scan: L("掃描可取得檔名與雜湊值", "扫码可获取文件名与哈希值", "Scan for file name and hash"),
  unknown: L("未記錄", "未记录", "Not recorded"),
};

const FOOT = L(
  "本頁記錄照片的拍攝資料，以及原始檔案的 SHA-256 雜湊值。原始檔案只要有任何改動，雜湊值就會不同，請妥善保存原檔。本頁不具法律效力，也不保證會被採認為證據，是否採認由受理單位決定。",
  "本页记录照片的拍摄信息，以及原始文件的 SHA-256 哈希值。原始文件只要有任何改动，哈希值就会不同，请妥善保存原文件。本页不具有法律效力，也不保证会被采信为证据，是否采信由受理单位决定。",
  "This page lists how the photos were taken and the SHA-256 fingerprint of each original file. Any change to a file changes its fingerprint, so keep the originals. The page has no legal effect of its own; whether it is accepted as evidence is up to whoever receives it.",
);
const CHECK = L(
  "核對方式　對原始檔案計算 SHA-256，結果應與本頁相同。Windows：certutil -hashfile 檔名 SHA256　macOS、Linux：shasum -a 256 檔名",
  "核对方式　对原始文件计算 SHA-256，结果应与本页相同。Windows：certutil -hashfile 文件名 SHA256　macOS、Linux：shasum -a 256 文件名",
  "To check: the SHA-256 of the original file must be the one printed here. Windows: certutil -hashfile FILE SHA256. macOS, Linux: shasum -a 256 FILE",
);

/** "2026-12-22 14:03:11 UTC+08:00": the zone is always said, or the time means nothing. */
export function exactTime(when: When | undefined, timeZone?: string): string {
  if (when === undefined || when === "") return "";
  const offset = typeof when === "string" ? /([zZ]|[+-]\d{2}:?\d{2})$/.exec(when.trim().replace(/^\d{4}-\d{2}-\d{2}$/, "")) : null;
  if (offset && !timeZone) {
    // As it was written down, with the zone it was written in.
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec((when as string).trim());
    const z = offset[1] as string;
    if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${m[6] ? `:${m[6]}` : ""} UTC${/z/i.test(z) ? "" : z.includes(":") ? z : `${z.slice(0, 3)}:${z.slice(3)}`}`;
  }
  const m = moment(when, timeZone);
  if (!m) return String(when);
  const text = `${m.year}-${two(m.month)}-${two(m.day)} ${two(m.hour)}:${two(m.minute)}:${two(m.second)}`;
  if (typeof when === "string" && !offset) return text;
  const minutes = Math.round((Date.UTC(m.year, m.month - 1, m.day, m.hour, m.minute, m.second) - Math.floor(m.at.getTime() / 1000) * 1000) / 60000);
  const a = Math.abs(minutes);
  return `${text} UTC${minutes === 0 ? "" : `${minutes < 0 ? "-" : "+"}${two(Math.floor(a / 60))}:${two(a % 60)}`}`;
}

const megabytes = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** Photos per page. */
export const photosPerPage = (count: number, wanted: EvidenceOptions["perPage"] = "auto"): number => (wanted === "auto" || !wanted ? (count <= 1 ? 1 : 2) : Math.min(4, Math.max(1, wanted)));

export async function* evidenceSheets(input: EvidenceInput, options: EvidenceOptions = {}): AsyncGenerator<Sheet> {
  const lang = options.lang ?? "zh-Hant";
  const size = paperSize(options.paper ?? "a4", typeof options.paper === "object" ? undefined : "portrait");
  const per = photosPerPage(input.photos.length, options.perPage);
  const pages = Math.max(1, Math.ceil(input.photos.length / per));
  // Everything is drawn 210 wide, whatever the paper.
  const k = size.widthMm / 210;
  const H = size.heightMm / k;
  const M = 17;
  for (let index = 0; index < pages; index++) {
    const { canvas, ctx } = mmPage(size, options.dpi ?? 200);
    ctx.scale(k, k);
    const top = header(ctx, input, index, pages, lang, M, options.timeZone);
    const bottom = footer(ctx, H, lang, M);
    const list = input.photos.slice(index * per, (index + 1) * per);
    const gap = per > 2 ? 5 : 7;
    const h = (bottom - top - gap * (per - 1)) / per;
    const boxes = list.map((_, i): Box => ({ x: M, y: top + i * (h + gap), w: 210 - M * 2, h }));
    const style = { count: input.photos.length, lang, zone: options.timeZone };
    // One text size for the whole page: what the fullest record needs.
    const scale = Math.min(...list.map((p, i) => fitting(arrange(boxes[i] as Box, p), p, index * per + i, style)));
    for (const [i, photo] of list.entries()) {
      const box = boxes[i] as Box;
      if (i > 0) rule(ctx, box.x, box.y - gap / 2, box.x + box.w, box.y - gap / 2, LINE, 0.2);
      await record(ctx, box, photo, index * per + i, style, scale);
    }
    yield sheetOf(canvas, size, index, pages);
  }
}
export const evidenceSheet = (input: EvidenceInput, options: EvidenceOptions = {}): Promise<Sheet[]> => collect(evidenceSheets(input, options));

const sans = (text: string, size: number, lang: Lang, more: Partial<TypeSpec> = {}): TypeBlock => type(text, { face: "sans", size, lang, lineHeight: 1.45, ...more });

function header(ctx: Ctx, input: EvidenceInput, page: number, pages: number, lang: Lang, M: number, zone: string | undefined): number {
  const W = 210;
  const right = W - M;
  fillBox(ctx, { x: 0, y: 0, w: W, h: 2.2 }, INK);
  fillBox(ctx, { x: M, y: 0, w: 26, h: 2.2 }, ACCENT);
  const name = input.title?.trim() || T.title[lang];
  const pageNo = type(`${page + 1} / ${pages}`, { face: "geo", size: 3.4, weight: 600, lang: "en" });
  if (page > 0) {
    // Later pages: one line is enough.
    const t = typeFit([name, input.subject, input.reference].filter(Boolean).join("　·　"), { face: "sans", size: 3.7, weight: 600, lang, maxWidth: right - M - 24, maxLines: 1 });
    put(ctx, t, M, 12, INK);
    put(ctx, pageNo, right, 12.2, SOFT, { anchor: "right" });
    rule(ctx, M, 20, right, 20, LINE, 0.25);
    return 26;
  }
  const kicker = type(lang === "en" ? T.kicker.en.toUpperCase() : T.kicker[lang], { face: "sans", size: 2.8, weight: 600, lang, tracking: lang === "en" ? 0.12 : 0.24 });
  put(ctx, kicker, M, 12, ACCENT);
  if (pages > 1) put(ctx, pageNo, right, 11.8, SOFT, { anchor: "right" });
  const title = typeFit(name, { face: "serif", size: 9.4, weight: 700, lang, maxWidth: right - M, maxLines: 1, tracking: lang === "en" ? 0 : 0.06 });
  let y = put(ctx, title, M, 17.4, INK) + 6;
  if (input.subject?.trim()) y = put(ctx, typeFit(input.subject, { face: "sans", size: 4.9, weight: 600, lang, maxWidth: right - M, maxLines: 2, lineHeight: 1.4, min: 3.6 }), M, y, INK) + 5.4;
  // Facts in up to three columns, the note below them.
  const facts: [string, string][] = [];
  if (input.reference) facts.push([T.ref[lang], input.reference]);
  if (input.preparedBy) facts.push([T.by[lang], input.preparedBy]);
  if (input.preparedAt !== undefined && input.preparedAt !== "") facts.push([T.at[lang], exactTime(input.preparedAt, zone)]);
  const pair = (a: string, b: string, x: number, w: number, lines: number): number => {
    const top = put(ctx, sans(a, 2.75, lang), x, y, SOFT) + 1.7;
    return put(ctx, typeFit(b, { face: "sans", size: 3.5, weight: 500, lang, maxWidth: w, maxLines: lines, lineHeight: 1.5, breaks: "fill", min: 2.6 }), x, top, INK);
  };
  if (facts.length > 0) {
    const col = (right - M) / 3;
    y = Math.max(...facts.map(([a, b], i) => pair(a, b, M + i * col, col - 5, 1))) + 4;
  }
  if (input.note?.trim()) y = pair(T.note[lang], input.note, M, right - M, 3) + 4;
  y += 1.2;
  rule(ctx, M, y, right, y, INK, 0.35);
  return y + 6.4;
}

function footer(ctx: Ctx, H: number, lang: Lang, M: number): number {
  const w = 210 - M * 2;
  const spec = { face: "sans", lang, maxWidth: w, breaks: "fill", lineHeight: 1.62 } as const;
  const a = type(FOOT[lang], { ...spec, size: 2.72 });
  const b = type(CHECK[lang], { ...spec, size: 2.5 });
  const top = H - 12 - a.h - b.h - 2.6 - 4;
  rule(ctx, M, top, M + w, top, LINE, 0.25);
  const y = put(ctx, a, M, top + 4, "#4A5468");
  put(ctx, b, M, y + 2.6, SOFT);
  return top - 6;
}

interface Style {
  count: number;
  lang: Lang;
  zone: string | undefined;
}
interface Arrangement {
  photo: Box;
  data: Box;
  /** Data below the photo, in two halves. */
  below: boolean;
  /** Whole picture on a grey ground: very long or very wide. */
  whole: boolean;
}

/** The data stands beside the photo, or below it when the photo is wide and has the page to itself. */
function arrange(box: Box, p: EvidencePhoto): Arrangement {
  const a = p.picture.width / Math.max(1, p.picture.height);
  const below = box.h > 150 && a > 1.05;
  const whole = a < 0.4 || a > 3;
  // At least 62 for the data, more when the photo doesn't need the room.
  const area: Box = below ? { ...box, h: box.h - 74 } : { ...box, w: Math.min(box.w - 70, Math.max(46, box.h * Math.min(a, 1.4))) };
  const s = whole ? { w: area.w, h: Math.min(area.h, area.w * 1.5) } : containRect(p.picture as Size, area);
  const photo = { x: below ? box.x + (box.w - s.w) / 2 : box.x, y: box.y, w: s.w, h: s.h };
  const data: Box = below ? { x: box.x, y: photo.y + photo.h + 6, w: box.w, h: box.y + box.h - photo.y - photo.h - 6 } : { x: photo.x + photo.w + 8, y: box.y, w: box.x + box.w - photo.x - photo.w - 8, h: box.h };
  return { photo, data, below, whole };
}

function fitting(a: Arrangement, p: EvidencePhoto, index: number, s: Style): number {
  let k = 1;
  while (k > 0.6 && details(null, a, p, index, s, k) > a.data.h) k *= 0.96;
  return k;
}

async function record(ctx: Ctx, box: Box, photo: EvidencePhoto, index: number, s: Style, k: number): Promise<void> {
  const a = arrange(box, photo);
  const frame = a.photo;
  ctx.save();
  shadow(ctx, "rgba(22,29,45,0.18)", 2.4, 0, 0.7);
  fillBox(ctx, frame, a.whole ? "#F1F3F7" : "#ffffff");
  noShadow(ctx);
  ctx.restore();
  await withPicture(photo.picture, (p) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(frame.x, frame.y, frame.w, frame.h);
    ctx.clip();
    drawPicture(ctx, p, a.whole ? containRect(p, frame) : coverRect(p, frame));
    ctx.restore();
  });
  ctx.strokeStyle = "rgba(22,29,45,0.28)";
  ctx.lineWidth = 0.15;
  ctx.strokeRect(frame.x, frame.y, frame.w, frame.h);
  details(ctx, a, photo, index, s, k);
}

/** Everything known about one photo. With `ctx` null only the height is worked out. */
function details(ctx: Ctx | null, a: Arrangement, p: EvidencePhoto, index: number, s: Style, k: number): number {
  const { lang, zone } = s;
  const box = a.data;
  const draw = (b: TypeBlock, x: number, y: number, color: string): number => (ctx ? put(ctx, b, x, y, color, { anchor: "left" }) : y + b.h);
  const left: Box = a.below ? { ...box, w: box.w * 0.5 - 5 } : box;
  const roomy = left.w > 84;

  const px = p.pixels ?? { width: p.picture.width, height: p.picture.height };
  const measure = [p.bytes ? megabytes(p.bytes) : "", `${px.width} × ${px.height}`].filter(Boolean).join(" · ");
  const c = p.coords;
  // Short facts share a line where there is room.
  const rows: { label: string; value: string; short: boolean }[] = [{ label: T.taken[lang], value: p.capturedAt !== undefined && p.capturedAt !== "" ? exactTime(p.capturedAt, zone) : T.unknown[lang], short: true }];
  if (p.device) rows.push({ label: T.device[lang], value: p.device, short: true });
  if (c) rows.push({ label: T.coords[lang], value: `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}${c.accuracyM ? (lang === "en" ? ` (±${Math.round(c.accuracyM)} m)` : `（±${Math.round(c.accuracyM)} m）`) : ""}`, short: true });
  if (p.place) rows.push({ label: T.place[lang], value: p.place, short: true });
  rows.push({ label: T.file[lang], value: p.fileName ? [p.fileName, measure].join(left.w > 74 * k ? " · " : "\n") : measure, short: false });
  if (p.note) rows.push({ label: T.note[lang], value: p.note, short: false });

  let y = box.y;
  if (s.count > 1) y = draw(sans(`${T.photo[lang]} ${index + 1}`, 4.3 * k, lang, { weight: 700 }), left.x, y, INK) + 4.4 * k;
  let col = 0;
  let low = y;
  for (const [i, r] of rows.entries()) {
    const half = roomy && r.short && (col === 1 || rows[i + 1]?.short === true);
    const w = half ? left.w / 2 - 3 : left.w;
    const x = left.x + (col === 1 ? left.w / 2 : 0);
    const top = draw(sans(r.label, 2.75 * k, lang), x, y, SOFT) + 1.5 * k;
    const value = (maxLines: number) => typeFit(r.value, { face: "sans", size: 3.45 * k, weight: 500, lang, maxWidth: w, maxLines, lineHeight: 1.45, breaks: "fill", min: 2.9 * k });
    // A time in one line if at all possible.
    const one = r.short ? value(1) : null;
    low = Math.max(low, draw(one && !one.cut ? one : value(half ? 2 : 4), x, top, INK));
    if (half && col === 0) col = 1;
    else {
      y = low + 3.3 * k;
      col = 0;
    }
  }
  const factsEnd = low;

  // Fingerprint: hash and code belong together.
  const x = a.below ? box.x + box.w * 0.5 + 5 : box.x;
  const w = a.below ? box.w * 0.5 - 5 : box.w;
  y = a.below ? box.y : factsEnd + 4 * k;
  const hash = p.sha256.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
  const pad = 3.2 * k;
  const beside = w > 72 * k;
  const code = beside ? 27 * k : Math.min(25 * k, w * 0.42);
  const textW = beside ? w - code - pad * 3 : w - pad * 2;
  const perLine = textW > 74 * k ? 32 : 16;
  const lines = Array.from({ length: Math.ceil(hash.length / perLine) }, (_, i) => (hash.slice(i * perLine, (i + 1) * perLine).match(/.{1,4}/g) ?? []).join(" "));
  const label = sans(T.hash[lang], 2.75 * k, lang, { weight: 600 });
  const mono = typeFit(lines.join("\n"), { face: "mono", size: 3.05 * k, weight: 500, lang: "en", maxWidth: textW, lineHeight: 1.62, breaks: "fill", min: 1.6 * k });
  const hint = sans(T.scan[lang], 2.4 * k, lang, { maxWidth: beside ? textW : w - code - pad * 3, breaks: "fill" });
  const inner = beside ? Math.max(code, label.h + 2.4 * k + mono.h + 3 * k + hint.h) : label.h + 2.4 * k + mono.h + 3 * k + code;
  const panel = { x, y, w, h: inner + pad * 2 };
  if (ctx) {
    fillBox(ctx, panel, "#F4F6FA", 1.6);
    const stack = beside ? label.h + 2.4 * k + mono.h + 3 * k + hint.h : inner;
    let ty = draw(label, x + pad, y + pad + (inner - stack) / 2, INK) + 2.4 * k;
    ty = draw(mono, x + pad, ty, INK);
    const qr = beside ? { x: x + w - pad - code, y: y + pad + (inner - code) / 2, w: code, h: code } : { x: x + pad, y: ty + 3 * k, w: code, h: code };
    fillBox(ctx, qr, "#ffffff", 0.8);
    drawQr(ctx, encodeQr(evidenceCode(p), { level: "M" }), qr, { margin: 2.4, color: INK });
    if (beside) draw(hint, x + pad, ty + 3 * k, SOFT);
    else draw(hint, qr.x + code + pad, qr.y + (code - hint.h) / 2, SOFT);
  }
  y = panel.y + panel.h;
  if (p.timestamp) {
    const t = p.timestamp;
    y += 3 * k;
    const serial = [t.serial ? `${T.serial[lang]} ${t.serial}` : "", t.policy ? `${T.policy[lang]} ${t.policy}` : ""].filter(Boolean);
    const head = sans(T.stamp[lang], 2.75 * k, lang, { weight: 600 });
    const text = roomy ? [[t.authority, exactTime(t.time, zone)].join(" · "), serial.join(" · ")] : [t.authority, exactTime(t.time, zone), ...serial];
    const body = sans(text.filter(Boolean).join("\n"), 2.85 * k, lang, { maxWidth: w - pad * 2 - 5.6 * k, breaks: "fill", lineHeight: 1.6 });
    const h = head.h + 2 * k + body.h + pad * 2;
    if (ctx) {
      ctx.strokeStyle = "#BFC8DA";
      ctx.lineWidth = 0.2;
      ctx.beginPath();
      roundRect(ctx, { x, y, w, h }, 1.6);
      ctx.stroke();
      at(ctx, x + pad + 1.6 * k, y + pad + head.h / 2, { scale: k * 0.145 }, () => {
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = 1.9;
        ctx.lineCap = "round";
        ctx.stroke(svg("M-11 0A11 11 0 1 0 11 0A11 11 0 1 0-11 0M0-6V0L4.5 3"));
      });
      const tx = x + pad + 5.6 * k;
      draw(body, tx, draw(head, tx, y + pad, INK) + 2 * k, "#3A4459");
    }
    y += h;
  }
  return Math.max(factsEnd, y) - box.y;
}
