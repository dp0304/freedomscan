/**
 * Copies of cards and booklets at their real size, with what the copy is for printed right across
 * them (證件影本加用途浮水印): a copy that is marked for one purpose is hard to use for another.
 */
import { contextOf, coverRect, drawPicture, freeCanvas, makeCanvas } from "../kit/canvas.ts";
import { DEG, seeded } from "../kit/math.ts";
import { formatDate } from "../kit/date.ts";
import { at, roundRect, rule } from "../kit/draw.ts";
import { mmPage, paperSize, sheetOf } from "../kit/sheet.ts";
import { hasHan, put, type, typeFit } from "../kit/type.ts";
import { L, pick } from "../registry/slots.ts";
import type { Box, Canvas, CardCopyKind, CardCopyOptions, Ctx, Lang, LocalText, Picture, Sheet } from "../types.ts";

interface Kind {
  /** One side, mm. */
  w: number;
  h: number;
  radius: number;
  title: LocalText;
  labels: readonly [LocalText, LocalText];
  /** Pages of a booklet lie next to each other. */
  joined?: "beside" | "stacked";
}

const FRONT = L("正面", "正面", "Front");
const BACK = L("反面", "反面", "Back");
const ID1 = { w: 85.6, h: 53.98, radius: 3.18 };

const KINDS: Record<CardCopyKind, Kind> = {
  "id-card": { ...ID1, title: L("身分證影本", "身份证复印件", "Copy of identity card"), labels: [FRONT, BACK] },
  "student-card": { ...ID1, title: L("學生證影本", "学生证复印件", "Copy of student card"), labels: [FRONT, BACK] },
  "bank-card": { ...ID1, title: L("金融卡影本", "银行卡复印件", "Copy of bank card"), labels: [FRONT, BACK] },
  "driver-licence": { ...ID1, title: L("駕駛執照影本", "驾驶证复印件", "Copy of driving licence"), labels: [FRONT, BACK] },
  "driver-licence-cn": { w: 88, h: 60, radius: 1.2, title: L("駕駛證影本", "机动车驾驶证复印件", "Copy of driving licence"), labels: [L("正頁", "主页", "Main page"), L("副頁", "副页", "Duplicate page")] },
  "student-booklet": { w: 88, h: 125, radius: 1, title: L("學生證影本", "学生证复印件", "Copy of student ID"), labels: [L("相片頁", "照片页", "Photo page"), L("註冊頁", "注册页", "Registration page")], joined: "beside" },
  passport: { w: 125, h: 88, radius: 1.5, title: L("護照影本", "护照复印件", "Copy of passport"), labels: [L("資料頁", "资料页", "Photo page"), L("簽名頁", "签名页", "Signature page")], joined: "stacked" },
};

/** 「租屋申請」→「僅供辦理租屋申請使用」; a complete sentence stays as it is. */
export function purposeText(purpose: string, lang: Lang): string {
  const p = purpose.trim().replace(/[。.]$/, "");
  if (!p) return "";
  if (/^[僅仅只]|使用$|[專专]用$|^(for|only)\b/i.test(p)) return p;
  if (!hasHan(p) && lang === "en") return `For ${p} only`;
  return pick(lang, `僅供辦理${p}使用`, `仅供办理${p}使用`, `僅供辦理${p}使用`);
}

export function cardCopy(front: Picture, back: Picture | null, options: CardCopyOptions = {}): Sheet {
  const lang = options.lang ?? "zh-Hant";
  const kind = KINDS[options.kind ?? "id-card"] ?? KINDS["id-card"];
  const size = paperSize(options.paper ?? "a4", options.orientation ?? "portrait");
  const { canvas, ctx, dpi } = mmPage(size, options.dpi ?? 300);
  const W = size.widthMm;
  const H = size.heightMm;
  const labels = options.labels !== false;

  // Texts first: the cards are centred in what is left.
  const title = options.title === false ? null : typeFit(options.title?.trim() || kind.title[lang], { face: "serif", size: 6.4, weight: 700, lang, maxWidth: W * 0.8, maxLines: 1, tracking: lang === "en" ? 0.02 : 0.3 });
  const mark = options.watermark?.trim() || (options.purpose?.trim() ? purposeText(options.purpose, lang) : "");
  const date = formatDate(options.date, "iso", lang);
  const top = title ? Math.max(20, H * 0.075) : 12;
  const bottom = options.signature ? 46 : 14;
  const area: Box = { x: 14, y: top + (title ? 13 : 0), w: W - 28, h: H - top - (title ? 13 : 0) - bottom };
  if (title) {
    // Tracking leaves a gap after the last letter; the eye doesn't count it.
    put(ctx, title, W / 2, top - 3, "#1B2130", { anchor: "center" });
  }

  const radius = options.sizeMm ? 1 : kind.radius;
  const sides = place([front, back], options.sizeMm ? { w: options.sizeMm.width, h: options.sizeMm.height } : kind, kind.joined, area, labels);
  const look = options.look ?? "color";
  sides.forEach((box, i) => {
    const p = (i === 0 ? front : back) as Picture;
    const card = lookOf(p, box, dpi, look);
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, box, radius);
    ctx.clip();
    ctx.drawImage(card, box.x, box.y, box.w, box.h);
    ctx.restore();
    freeCanvas(card);
    ctx.strokeStyle = "rgba(70,80,102,0.5)";
    ctx.lineWidth = 0.14;
    ctx.beginPath();
    roundRect(ctx, box, radius);
    ctx.stroke();
    if (labels) {
      const whole = sides.length === 1 && kind.joined && isSpread(p, kind);
      const text = whole ? "" : kind.labels[i as 0 | 1][lang];
      if (text) put(ctx, type(text, { face: "sans", size: 3.1, lang, tracking: lang === "en" ? 0.02 : 0.2 }), box.x + box.w / 2, box.y + box.h + 3, "#5F687B", { anchor: "center" });
    }
  });

  if (mark) {
    const over = options.watermarkOver === "page" ? [{ x: 0, y: 0, w: W, h: H }] : sides;
    for (const box of over) watermark(ctx, box, options.watermarkOver === "page" ? 0 : radius, date ? `${mark}　${date}` : mark, lang, look !== "color");
  }
  if (options.signature) signature(ctx, W, H, mark, date ? formatDate(options.date, "plain", lang) : "", lang);
  return sheetOf(canvas, size, 0, 1);
}

const isSpread = (p: Picture, k: { w: number; h: number; joined?: string }): boolean => {
  const a = p.width / p.height;
  const spread = k.joined === "beside" ? (k.w * 2) / k.h : k.w / (k.h * 2);
  return Math.abs(Math.log(a / spread)) < Math.abs(Math.log(a / (k.w / k.h)));
};

/** Real size, centred a little above the middle, shrunk only if the paper is too small. */
function place(pictures: readonly (Picture | null)[], side: { w: number; h: number }, joined: Kind["joined"], area: Box, labels: boolean): Box[] {
  const list = pictures.filter((p): p is Picture => p !== null);
  const sizes = list.map((p) => {
    if (list.length === 1 && joined && isSpread(p, { ...side, joined })) return joined === "beside" ? { w: side.w * 2, h: side.h } : { w: side.w, h: side.h * 2 };
    // Upright cards exist: follow the picture.
    return p.width / p.height < 1 !== side.w / side.h < 1 ? { w: side.h, h: side.w } : { w: side.w, h: side.h };
  });
  const below = labels ? 7.4 : 0;
  const beside = joined === "beside" || (sizes.length === 2 && sizes.every((s) => s.h > s.w)) || (area.w > area.h && sizes.length === 2);
  const gap = joined && !labels ? 0 : joined ? (joined === "beside" ? 0 : 3) : beside ? 14 : 12;
  const W = beside ? sizes.reduce((s, v) => s + v.w, 0) + gap * (sizes.length - 1) : Math.max(...sizes.map((s) => s.w));
  const H = beside ? Math.max(...sizes.map((s) => s.h)) + below : sizes.reduce((s, v) => s + v.h + below, 0) + gap * (sizes.length - 1);
  const k = Math.min(1, area.w / W, area.h / H);
  let x = area.x + (area.w - W * k) / 2;
  let y = area.y + (area.h - H * k) * 0.36;
  return sizes.map((s) => {
    const box = beside ? { x, y, w: s.w * k, h: s.h * k } : { x: area.x + (area.w - s.w * k) / 2, y, w: s.w * k, h: s.h * k };
    if (beside) x += (s.w + gap) * k;
    else y += (s.h + gap) * k + below;
    return box;
  });
}

/** The picture at print size; grey or like a photocopy if wanted. */
function lookOf(p: Picture, box: Box, dpi: number, look: NonNullable<CardCopyOptions["look"]>): Canvas {
  const c = makeCanvas((box.w / 25.4) * dpi, (box.h / 25.4) * dpi);
  const g = contextOf(c, { willReadFrequently: look !== "color" });
  drawPicture(g, p, coverRect(p, { x: 0, y: 0, w: c.width, h: c.height }));
  if (look === "color") return c;
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const rnd = seeded(7);
  // Copiers lift the paper to white and sink the letters to black.
  const [lo, hi, grain] = look === "copy" ? [46, 214, 9] : [8, 250, 0];
  for (let i = 0; i < d.length; i += 4) {
    let v = 0.299 * (d[i] as number) + 0.587 * (d[i + 1] as number) + 0.114 * (d[i + 2] as number);
    v = ((v - lo) / (hi - lo)) * 255;
    if (grain) v += (rnd() - 0.5) * grain * 2;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}

function watermark(ctx: Ctx, box: Box, radius: number, text: string, lang: Lang, mono: boolean): void {
  const angle = -24 * DEG;
  const size = Math.min(4, Math.max(3, box.w * 0.045));
  const t = type(text, { face: "sans", size, weight: 500, lang, tracking: lang === "en" ? 0.02 : 0.08 });
  const dx = t.w + size * 3.2;
  const dy = size * 3.7;
  const reach = Math.hypot(box.w, box.h) / 2 + size;
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, box, radius);
  ctx.clip();
  // Multiplied, it leaves the dark print of the card readable; screened, it also shows on dark pictures.
  for (const [mode, color] of [["multiply", mono ? "rgba(150,154,164,0.9)" : "rgba(118,150,212,0.85)"], ["screen", mono ? "rgba(74,78,88,0.6)" : "rgba(52,72,118,0.6)"]] as const) {
    ctx.globalCompositeOperation = mode;
    at(ctx, box.x + box.w / 2, box.y + box.h / 2, { rotate: angle }, () => {
      const rows = Math.ceil(reach / dy);
      for (let r = -rows; r <= rows; r++) {
        const shift = r % 2 === 0 ? 0 : dx / 2;
        for (let x = -Math.ceil(reach / dx + 1) * dx + shift; x < reach; x += dx) put(ctx, t, x - t.w / 2, r * dy - size / 2, color, { anchor: "left" });
      }
    });
  }
  ctx.restore();
}

function signature(ctx: Ctx, W: number, H: number, mark: string, date: string, lang: Lang): void {
  const ink = "#1B2130";
  const text = pick(lang, `本影本與正本相符${mark ? `，${mark}，他用無效` : ""}。`, `本复印件与原件一致${mark ? `，${mark}，他用无效` : ""}。`, `This copy matches the original.${mark ? ` ${mark}.` : ""}`);
  const x = Math.max(22, W * 0.13);
  const w = W - x * 2;
  const t = typeFit(text, { face: "serif", size: 4.1, lang, maxWidth: w, maxLines: 2, lineHeight: 1.7 });
  let y = H - 42 - (t.lines - 1) * 5;
  y = put(ctx, t, x, y, ink) + 14;
  const label = (s: string) => type(s, { face: "serif", size: 4.1, lang });
  const a = label(pick(lang, "簽名：", "签名：", "Signature:"));
  const b = label(pick(lang, "日期：", "日期：", "Date:"));
  const mid = x + w * 0.56;
  put(ctx, a, x, y - 3.2, ink);
  rule(ctx, x + a.w + 1.5, y + 1.6, mid - 6, y + 1.6, "#5F687B", 0.2);
  put(ctx, b, mid, y - 3.2, ink);
  if (date) put(ctx, type(date, { face: "serif", size: 4.1, lang }), mid + b.w + 2.5, y - 3.2, ink);
  rule(ctx, mid + b.w + 1.5, y + 1.6, x + w, y + 1.6, "#5F687B", 0.2);
}
