/** Signs with a QR code to print and put on the counter: Wi-Fi, contact, link. 4 : 5. */
import { contextOf, coverRect, drawPicture, makeCanvas } from "../kit/canvas.ts";
import { alpha, contrast, darken, lighten, mix, readable } from "../kit/color.ts";
import { disc, fillBox, linear, noShadow, paperTexture, ring, rule, scoped, shadow } from "../kit/draw.ts";
import { TAU } from "../kit/math.ts";
import { hasHan, inkOf, put, type, typeFit } from "../kit/type.ts";
import { pick } from "../registry/slots.ts";
import type { Box, Canvas, Ctx, Lang, QrData, QrPosterOptions, QrStyle } from "../types.ts";
import { QR_POSTER_COLORS } from "./facts.ts";
import { drawQr, matrixFor } from "./style.ts";

const W = 1000;
const H = 1250;

export function qrPoster(data: QrData | string, options: QrPosterOptions): Canvas {
  const width = Math.round(options.width ?? 1200);
  const canvas = makeCanvas(width, (width * H) / W);
  const ctx = contextOf(canvas);
  ctx.scale(canvas.width / W, canvas.height / H);
  const lang = options.lang ?? "zh-Hant";
  const d: QrData = typeof data === "string" ? { type: "text", text: data } : data;
  if (options.design === "qr-poster-contact") contact(ctx, d, options, lang);
  else if (options.design === "qr-poster-link") link(ctx, d, options, lang);
  else wifi(ctx, d, options, lang);
  return canvas;
}

/** White card with the code; returns nothing, the caller knows the box. */
function codeCard(ctx: Ctx, box: Box, data: QrData, o: QrPosterOptions, style: QrStyle, radius: number, glow: string): void {
  scoped(ctx, () => {
    shadow(ctx, glow, 60, 0, 22);
    fillBox(ctx, box, "#ffffff", radius);
    noShadow(ctx);
  });
  const pad = box.w * 0.035;
  const logo = o.logo ? { logo: o.logo } : {};
  drawQr(ctx, matrixFor(data, logo), { x: box.x + pad, y: box.y + pad, w: box.w - pad * 2, h: box.h - pad * 2 }, { margin: 2.6, ...style, ...logo });
}

// ---------------------------------------------------------------------------------------------

function wifi(ctx: Ctx, d: QrData, o: QrPosterOptions, lang: Lang): void {
  const base = o.accent ?? QR_POSTER_COLORS["qr-poster-wifi"];
  fillBox(ctx, { x: 0, y: 0, w: W, h: H }, linear(ctx, 0, 0, W * 0.5, H, [[0, lighten(base, 0.06)], [1, darken(base, 0.24)]]));
  const card: Box = { x: 230, y: 336, w: 540, h: 540 };
  // The Wi-Fi sign itself, grown out of the code: waves over the whole sheet.
  const cx = W / 2;
  const cy = card.y + card.h * 0.5;
  scoped(ctx, () => {
    ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
      const r = 430 + i * 128;
      ctx.lineWidth = 58;
      ctx.strokeStyle = alpha("#ffffff", 0.105 - i * 0.02);
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI * 0.75, -Math.PI * 0.25);
      ctx.stroke();
    }
  });
  const paper = "#FBF6EA";
  const title = typeFit(o.title?.trim() || pick(lang, "免費 Wi-Fi", "免费 Wi-Fi", "Free Wi-Fi"), { face: "sans", size: 98, weight: 700, lang, maxWidth: 780, maxLines: 2, align: "center", lineHeight: 1.2, tracking: lang === "en" ? -0.01 : 0.04 });
  const sub = typeFit(o.text?.trim() || pick(lang, "用相機掃描，立即連線", "打开相机扫一扫，立即连接", "Point your camera at the code"), { face: "sans", size: 32, weight: 400, lang, maxWidth: 720, maxLines: 2, align: "center", tracking: lang === "en" ? 0.01 : 0.08 });
  const y0 = Math.max(56, (card.y - 20 - title.h - sub.h - 26) / 2 + 12);
  put(ctx, sub, cx, put(ctx, title, cx, y0, paper) + 26, alpha(paper, 0.82));
  codeCard(ctx, card, d, o, { dots: "rounded", eyes: "rounded", color: darken(base, 0.42), eyeColor: darken(base, 0.1) }, 44, "rgba(0,0,0,0.34)");

  const rows: [string, string, boolean][] = d.type === "wifi" ? [[pick(lang, "網路名稱", "网络名称", "Network"), d.ssid, false], ...(d.password ? [[pick(lang, "密碼", "密码", "Password"), d.password, true] as [string, string, boolean]] : [])] : [];
  let y = card.y + card.h + 58;
  const x0 = 230;
  for (const [a, b, mono] of rows) {
    const label = type(a, { face: "sans", size: 27, lang, weight: 400 });
    put(ctx, label, x0, y + 7, alpha(paper, 0.72));
    const v = typeFit(b, { face: mono ? "mono" : "sans", size: 42, weight: 600, lang, maxWidth: 380, maxLines: 1, breaks: "fill", min: 18 });
    put(ctx, v, x0 + 540, y + (42 - v.size) / 2, paper, { anchor: "right" });
    y += 76;
    if (mono === false && rows.length > 1) rule(ctx, x0, y - 17, x0 + 540, y - 17, alpha(paper, 0.22), 1.6);
  }
  if (o.footer?.trim()) {
    const f = typeFit(o.footer, { face: "sans", size: 26, lang, maxWidth: 760, maxLines: 1, tracking: lang === "en" ? 0.02 : 0.1 });
    put(ctx, f, cx, H - 88, alpha(paper, 0.66), { anchor: "center" });
  }
  paperTexture(ctx, { x: 0, y: 0, w: W, h: H }, 0.03, 1.4);
}

// ---------------------------------------------------------------------------------------------

function contact(ctx: Ctx, d: QrData, o: QrPosterOptions, lang: Lang): void {
  const accent = o.accent ?? QR_POSTER_COLORS["qr-poster-contact"];
  const paper = "#FAF8F3";
  const ink = "#171C28";
  fillBox(ctx, { x: 0, y: 0, w: W, h: H }, paper);
  const c = d.type === "contact" ? d : null;
  const name = o.title?.trim() || c?.name || "";
  const m = 88;
  // Portrait, logo or initial
  const r = 92;
  const px = m + r;
  const py = 178;
  if (o.logo) {
    scoped(ctx, () => {
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.clip();
      const b = { x: px - r, y: py - r, w: r * 2, h: r * 2 };
      fillBox(ctx, b, "#ffffff");
      drawPicture(ctx, o.logo as NonNullable<typeof o.logo>, coverRect(o.logo as NonNullable<typeof o.logo>, b, { x: 0.5, y: 0.3 }));
    });
    ring(ctx, px, py, r, alpha(ink, 0.1), 2);
  } else {
    disc(ctx, px, py, r, linear(ctx, px - r, py - r, px + r, py + r, [[0, lighten(accent, 0.22)], [1, darken(accent, 0.12)]]));
    // 林予安 → 林, Ian Lin → IL
    const words = name.trim().split(/\s+/);
    const initials = (hasHan(name) ? [...name.trim()].slice(0, 1) : [words[0], words.length > 1 ? words[words.length - 1] : ""].map((w) => [...(w ?? "")][0] ?? "")).join("").toUpperCase() || "·";
    const size = initials.length > 1 ? 76 : 96;
    const g = { face: hasHan(initials) ? "serif" : "geo", weight: hasHan(initials) ? 700 : 600, lang } as const;
    const i = inkOf(initials, g);
    put(ctx, type(initials, { ...g, size }), px - ((i.left + i.right) / 2) * size, py - size / 2 - ((i.top + i.bottom) / 2 + 0.38) * size, "#ffffff", { anchor: "left" });
  }
  // Name block
  let y = 336;
  const n = typeFit(name, { face: "serif", size: hasHan(name) ? 108 : 100, weight: 700, lang, maxWidth: W - m * 2, maxLines: 2, lineHeight: 1.16, tracking: hasHan(name) ? 0.12 : -0.005 });
  y = put(ctx, n, m, y, ink) + 34;
  const role = [c?.title, c?.company].filter(Boolean) as string[];
  if (o.text?.trim()) role.splice(0, role.length, o.text.trim());
  if (role[0]) y = put(ctx, typeFit(role[0], { face: "sans", size: 38, weight: 500, lang, maxWidth: W - m * 2, maxLines: 2 }), m, y, readable(accent, paper, 4.5)) + 16;
  if (role[1]) y = put(ctx, typeFit(role[1], { face: "sans", size: 33, lang, maxWidth: W - m * 2, maxLines: 1 }), m, y, "#4B5467") + 16;

  // Code, lower right; details lower left
  const s = 430;
  const box: Box = { x: W - m - s, y: H - m - s - 16, w: s, h: s };
  rule(ctx, m, box.y - 56, W - m, box.y - 56, alpha(ink, 0.16), 2);
  fillBox(ctx, { x: m, y: box.y - 58, w: 92, h: 5 }, accent);
  codeCard(ctx, box, d, o.logo ? { ...o, logo: null } : o, { dots: "fluid", eyes: "rounded", color: ink, eyeColor: readable(accent, "#ffffff", 5) }, 30, "rgba(30,40,70,0.18)");
  const w = box.x - m - 44;
  const lines: [string, string | undefined][] = [
    [pick(lang, "電話", "电话", "Phone"), c?.phone],
    [pick(lang, "電子郵件", "邮箱", "E-mail"), c?.email],
    [pick(lang, "網站", "网站", "Web"), c?.url?.replace(/^https?:\/\//, "")],
    [pick(lang, "地址", "地址", "Address"), c?.address],
  ];
  let ly = box.y + 4;
  for (const [a, b] of lines) {
    if (!b?.trim()) continue;
    ly = put(ctx, type(a, { face: "sans", size: 23, lang }), m, ly, "#7A8294") + 11;
    ly = put(ctx, typeFit(b, { face: "sans", size: 31, weight: 500, lang, maxWidth: w, maxLines: 2, breaks: "fill", lineHeight: 1.36, min: 21 }), m, ly, ink) + 32;
  }
  const hint = typeFit(o.footer?.trim() || pick(lang, "掃描即可儲存聯絡人", "扫码保存联系人", "Scan to save this contact"), { face: "sans", size: 26, lang, maxWidth: w - 20, maxLines: 3, lineHeight: 1.5 });
  const hy = Math.max(ly + 6, box.y + box.h - hint.h);
  if (hy + hint.h < H - 40) put(ctx, hint, m, hy, "#4B5467");
  paperTexture(ctx, { x: 0, y: 0, w: W, h: H }, 0.035, 1.4);
}

// ---------------------------------------------------------------------------------------------

function link(ctx: Ctx, d: QrData, o: QrPosterOptions, lang: Lang): void {
  const accent = o.accent ?? QR_POSTER_COLORS["qr-poster-link"];
  const paper = "#FFF6E6";
  const deep = mix(darken(accent, 0.62), "#1D1B2E", 0.55);
  const sun = "#FFC13B";
  const third = contrast("#1E7C78", accent) > 1.2 ? "#1E7C78" : "#2D4FA8";
  fillBox(ctx, { x: 0, y: 0, w: W, h: H }, paper);
  // Building blocks on a 5-column grid of 200
  const u = 200;
  const top = 560;
  fillBox(ctx, { x: 0, y: 0, w: W, h: top }, accent);
  const quarter = (cx: number, cy: number, r: number, from: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, from, from + Math.PI / 2);
    ctx.fill();
  };
  quarter(0, 0, u * 1.8, 0, sun);
  quarter(0, 0, u * 1.2, 0, accent);
  quarter(0, 0, u * 0.6, 0, paper);
  quarter(W, top, u * 1.8, Math.PI, deep);
  quarter(W, top, u * 0.9, Math.PI, sun);
  fillBox(ctx, { x: W - u, y: 0, w: u, h: u }, third);
  quarter(W, 0, u, Math.PI / 2, paper);
  quarter(0, top, u, -Math.PI / 2, third);
  disc(ctx, u * 0.42, top - u * 0.42, 24, paper);
  scoped(ctx, () => {
    ctx.beginPath();
    ctx.rect(0, 0, W, top);
    ctx.clip();
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) disc(ctx, W - u * 1.86 + i * 26, 38 + j * 26, 5.5, alpha(paper, 0.9));
  });
  const s = 480;
  const box: Box = { x: (W - s) / 2, y: 186, w: s, h: s };
  codeCard(ctx, box, d, o, { dots: "dots", eyes: "circle", color: deep, eyeColor: readable(accent, "#ffffff", 4.2) }, 36, "rgba(60,20,0,0.36)");

  let y = box.y + s + 76;
  const t = typeFit(o.title?.trim() || pick(lang, "掃描查看", "扫码查看", "Scan me"), { face: "sans", size: hasHan(o.title ?? "看") ? 118 : 112, weight: 800, lang, maxWidth: 840, maxLines: 2, align: "center", lineHeight: 1.12, tracking: hasHan(o.title ?? "看") ? 0.03 : -0.02 });
  y = put(ctx, t, W / 2, y, deep) + 38;
  if (o.text?.trim()) y = put(ctx, typeFit(o.text, { face: "sans", size: 36, weight: 400, lang, maxWidth: 760, maxHeight: H - y - 150, align: "center", lineHeight: 1.5 }), W / 2, y, alpha(deep, 0.82));
  if (o.footer?.trim()) {
    const f = typeFit(o.footer, { face: "sans", size: 29, weight: 600, lang, maxWidth: 640, maxLines: 1, min: 17 });
    const b = { x: (W - f.w - 68) / 2, y: H - 134, w: f.w + 68, h: 64 };
    fillBox(ctx, b, deep, 32);
    put(ctx, f, W / 2, b.y + (64 - f.h) / 2, paper, { anchor: "center" });
  }
  paperTexture(ctx, { x: 0, y: 0, w: W, h: H }, 0.045, 1.4);
}
