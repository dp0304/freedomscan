/** Receipt: both copies on one sheet, to be cut apart. */
import { alpha, mix } from "../kit/color.ts";
import { fillBox, rule, strokeBox } from "../kit/draw.ts";
import { rich } from "../kit/rich.ts";
import { hasHan, put, type, typeFit } from "../kit/type.ts";
import type { Ctx, Lang, Millimetres, Picture } from "../types.ts";
import type { ReceiptText } from "./compose.ts";
import { ink } from "./layout.ts";

export function paintReceipt(ctx: Ctx, page: Millimetres, x: ReceiptText, lang: Lang, signature: Picture | null): void {
  const half = page.heightMm / 2;
  copy(ctx, page.widthMm, 0, half, x, x.labels.copies[0], "#1F5FBF", lang, signature);
  copy(ctx, page.widthMm, half, half, x, x.labels.copies[1], "#B3372B", lang, signature);
  rule(ctx, 8, half, page.widthMm - 8, half, "#98A2B3", 0.25, [2, 1.6]);
  const t = type(x.labels.cut, { face: "sans", size: 2.5, lang, tracking: hasHan(x.labels.cut) ? 0.12 : 0.02 });
  fillBox(ctx, { x: page.widthMm / 2 - t.w / 2 - 3, y: half - 2, w: t.w + 6, h: 4 }, "#ffffff");
  put(ctx, t, page.widthMm / 2, half - t.h / 2, "#667085", { anchor: "center" });
}

function copy(ctx: Ctx, pageW: number, top: number, height: number, x: ReceiptText, which: string, color: string, lang: Lang, signature: Picture | null): void {
  const m = 17;
  const w = pageW - m * 2;
  const y0 = top + 15;
  const h = height - 30;
  const en = lang === "en";
  const inkColor = "#182230";
  // Frame of a printed form: a strong line and a hairline inside it.
  strokeBox(ctx, { x: m, y: y0, w, h }, color, 0.55, 1.6);
  strokeBox(ctx, { x: m + 1.3, y: y0 + 1.3, w: w - 2.6, h: h - 2.6 }, alpha(color, 0.5), 0.18, 1);
  const pad = 10;
  const l = m + pad;
  const r = m + w - pad;

  const title = type(x.title, { face: "serif", size: en ? 9.4 : 9.8, weight: 700, lang, tracking: hasHan(x.title) ? 0.55 : 0.02 });
  let y = y0 + 9.5;
  put(ctx, title, pageW / 2, y, color, { anchor: "center" });
  for (const d of [1.6, 2.5]) rule(ctx, pageW / 2 - title.w / 2 - 3, y + title.h + d, pageW / 2 + title.w / 2 + 3, y + title.h + d, color, d === 1.6 ? 0.35 : 0.18);
  const small = (s: string) => type(s, { face: "sans", size: 3.1, lang, maxWidth: 58, maxLines: 1, breaks: "fill" });
  const label = small(which);
  put(ctx, label, l, y + 1, color, { anchor: "left" });
  if (x.number) {
    const a = type(`${x.labels.number} `, { face: "sans", size: 3.1, lang });
    const b = type(x.number, { face: "din", size: 4.3, weight: 700, lang, tracking: 0.03, maxWidth: 40, maxLines: 1, breaks: "fill" });
    put(ctx, b, r, y - 0.1, color, { anchor: "right" });
    put(ctx, a, r - b.w - 1.4, y + 0.7, "#475467", { anchor: "right" });
  }
  if (x.date) put(ctx, small(x.date), r, y + 7, inkColor, { anchor: "right" });

  const s = en ? 4.5 : 4.9;
  const sentence = rich([...x.sentence, { text: en ? "." : lang === "zh-Hans" ? "，计" : "，計" }], { face: en ? "book" : "serif", size: s, lang, color: inkColor, maxWidth: r - l, lineHeight: 1.95, align: en ? "left" : "justify" });
  // The amount: words on the left, figures in their own box.
  const f = type(x.figures || "　", { face: "din", size: 8.6, weight: 700, lang, maxWidth: 62, maxLines: 1, breaks: "fill" });
  const boxW = Math.max(48, f.w + 14);
  const words = typeFit((x.words || "　").replace(/ and (?=[a-z-]+ [a-z]+$)/, "\nand "), { face: en ? "book" : "serif", size: en ? 4.9 : 5.6, lang, weight: 700, maxWidth: r - l - boxW - 12, maxLines: 2, min: 3.6, lineHeight: 1.4, tracking: hasHan(x.words) ? 0.08 : 0 });
  const ah = Math.max(19, words.h + 9);
  const foot = 25;
  // What is left of the frame goes between the three parts.
  y += title.h + 4;
  const air = Math.max(4, (y0 + h - 7 - y - sentence.h - ah - foot) / 3);
  y += air;
  sentence.paint(ctx, l, y);
  y += sentence.h + air * 0.86;
  fillBox(ctx, { x: l, y, w: r - l, h: ah }, mix(color, "#ffffff", 0.94), 1);
  strokeBox(ctx, { x: l, y, w: r - l, h: ah }, alpha(color, 0.65), 0.25, 1);
  rule(ctx, r - boxW, y, r - boxW, y + ah, alpha(color, 0.65), 0.25);
  put(ctx, words, l + 6, y + (ah - words.h) / 2, inkColor, { anchor: "left" });
  put(ctx, f, r - boxW / 2, y + (ah - f.h) / 2 + 0.3, color, { anchor: "center" });
  y += ah + air;

  // Below: how it was paid on the left, who signs on the right.
  const signW = 68;
  const end = y0 + h - 6;
  let ly = y;
  const colon = en ? ": " : "：";
  for (const row of [...x.rows, ...(x.contact ? [{ label: x.labels.phone, value: x.contact }] : [])]) {
    const b = rich([{ text: row.label + colon, color: "#667085" }, { text: row.value, weight: 600 }], { face: "sans", size: 3.6, lang, color: inkColor, maxWidth: r - l - signW - 8, lineHeight: 1.4 });
    if (ly + b.h > end) break;
    b.paint(ctx, l, ly);
    ly += b.h + 3.4;
  }
  if (x.note) {
    const room = Math.floor((end - ly - 3.2) / (3.2 * 1.45)) + 1;
    if (room > 0) rich(x.note, { face: "sans", size: 3.2, lang, color: "#475467", maxWidth: r - l - signW - 8, lineHeight: 1.45, maxLines: room }).paint(ctx, l, ly);
  }
  const sx = r - signW;
  const role = type(x.labels.payee + colon.trim(), { face: "sans", size: 3.6, lang, weight: 600 });
  const base = Math.min(end - 7.5, y + 15);
  put(ctx, role, sx, base - role.h - 1.2, "#475467", { anchor: "left" });
  rule(ctx, sx + role.w + 2, base, r, base, inkColor, 0.28);
  if (signature) {
    const ratio = signature.width / signature.height;
    const sh = Math.min(15, (signW - role.w - 4) / ratio);
    ink(ctx, signature, { x: sx + role.w + 5, y: base + 3 - sh, w: sh * ratio, h: sh });
  }
  if (x.payee) {
    const n = type(x.payee, { face: "sans", size: 3.4, lang, maxWidth: signW - role.w - 2, maxLines: 1, breaks: "fill" });
    put(ctx, n, sx + role.w + 2 + (r - sx - role.w - 2) / 2, base + 2.4, "#475467", { anchor: "center" });
  }
}
