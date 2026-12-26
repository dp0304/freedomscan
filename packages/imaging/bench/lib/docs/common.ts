/**
 * Ground-truth document authoring helpers. Documents are HTML/CSS authored in mm/pt and
 * rendered by Chrome at `dpi` (CSS zoom = dpi / 96). Content is split into layers (class
 * `L-<name>`); `html.mask.m-<name>` renders only that layer in solid black on white, which gives
 * pixel-exact ground-truth masks (printed text, stamp, each handwriting ink, show-through, …).
 * Every person, company, number and authority in these documents is fake and marked 样本/SPECIMEN.
 */
import { Rng } from "../rng.ts";

export type Rgb = [number, number, number];

export interface DocSpec {
  id: string;
  title: string;
  widthMm: number;
  heightMm: number;
  dpi: number;
  html: string;
  /** Layer names to render as masks (each becomes `mask-<name>`). */
  masks: string[];
  /** CSS class applied for the evaluation target render (default: same as the texture). */
  targetClass?: string;
  /** Extra full-colour renders (name → html class), e.g. exam "blank" / "keepred". */
  extraRenders?: Record<string, string>;
  /** Render with a transparent page background (rounded card corners). */
  transparent?: boolean;
  /** Nominal paper colour (for reports). */
  paper: Rgb;
  /** What kind of object this is (drives the scene simulator). */
  kind: "paper" | "card" | "passport" | "board" | "screen" | "receipt" | "book";
  /** Anything a metric needs (MRZ strings, …). */
  meta?: Record<string, unknown>;
}

export function pxSize(d: Pick<DocSpec, "widthMm" | "heightMm" | "dpi">): { width: number; height: number } {
  return { width: Math.round((d.widthMm / 25.4) * d.dpi), height: Math.round((d.heightMm / 25.4) * d.dpi) };
}

export const LAYERS = [
  "print",
  "stamp",
  "hwblue",
  "hwblack",
  "hwpencil",
  "hwred",
  "back",
  "ruled",
  "carbon",
  "mrz",
  "photo",
  "fill",
  "ghost",
  "card",
] as const;

export const FONTS = {
  song: `'Songti SC', 'STSong', 'SimSong', serif`,
  hei: `'PingFang SC', 'Heiti SC', 'STHeiti', sans-serif`,
  kai: `'Kaiti SC', 'STKaiti', 'Kai', serif`,
  fang: `'STFangsong', 'Kaiti SC', serif`,
  times: `'Times New Roman', 'Songti SC', serif`,
  arial: `'Helvetica Neue', Arial, 'PingFang SC', sans-serif`,
  mono: `Menlo, 'Andale Mono', 'Courier New', 'PingFang SC', monospace`,
  ocrb: `'OCR-B', 'OCR B', 'Andale Mono', Menlo, monospace`,
  hwCn: `'HanziPen SC', 'Hannotate SC', 'Kaiti SC', cursive`,
  hwCn2: `'Hannotate SC', 'HanziPen SC', 'Kaiti SC', cursive`,
  hwSig: `'Xingkai SC', 'Kaiti SC', cursive`,
  hwEn: `'Bradley Hand', 'Noteworthy', 'Hannotate SC', cursive`,
  marker: `'Marker Felt', 'Chalkboard SE', 'HanziPen SC', cursive`,
};

/** Common ink colours (sRGB). */
export const INK = {
  print: "#141414",
  blue: "#1f3c9a",
  blueBall: "#24459f",
  black: "#0d0d12",
  pencil: "#6f6f6f",
  red: "#d3202a",
  stamp: "#d7262e",
};

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function maskCss(): string {
  const rules: string[] = [];
  for (const l of LAYERS) {
    rules.push(
      `html.mask.m-${l} .L-${l}, html.mask.m-${l} .L-${l} * { visibility: visible !important; filter: brightness(0) !important; }`,
      `html.mask.m-${l} .L-${l} .fill, html.mask.m-${l} .L-${l} .nomask { visibility: hidden !important; }`,
    );
  }
  return rules.join("\n");
}

/** Full HTML page for a document of widthMm × heightMm at dpi. */
export function pageHtml(o: {
  widthMm: number;
  heightMm: number;
  dpi: number;
  paper: string;
  css?: string;
  body: string;
  defs?: string;
  radiusMm?: number;
}): string {
  const zoom = o.dpi / 96;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html { zoom: ${zoom}; }
html, body { margin: 0; padding: 0; background: transparent; }
* { box-sizing: border-box; -webkit-font-smoothing: antialiased; }
.page { position: relative; width: ${o.widthMm}mm; height: ${o.heightMm}mm; overflow: hidden; background: ${o.paper};
  ${o.radiusMm ? `border-radius: ${o.radiusMm}mm;` : ""} color: ${INK.print}; }
.abs { position: absolute; }
.hw { position: absolute; white-space: pre; line-height: 1; }
.hw > span { display: inline-block; }
svg.layer { position: absolute; left: 0; top: 0; width: ${o.widthMm}mm; height: ${o.heightMm}mm; overflow: visible; }
html.mask .page { background: #fff !important; }
html.mask .page * { visibility: hidden !important; background: transparent !important; box-shadow: none !important;
  text-shadow: none !important; mix-blend-mode: normal !important; opacity: 1 !important; border-color: #000 !important; }
${maskCss()}
html.target .L-back { visibility: hidden !important; }
html.target .L-ghost { visibility: hidden !important; }
html.blank .L-hwblue, html.blank .L-hwblack, html.blank .L-hwpencil, html.blank .L-hwred { visibility: hidden !important; }
html.keepred .L-hwblue, html.keepred .L-hwblack, html.keepred .L-hwpencil { visibility: hidden !important; }
${o.css ?? ""}
</style></head><body>
<svg width="0" height="0" style="position:absolute"><defs>
<filter id="inkTex" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.35" numOctaves="3" seed="7" result="n"/>
<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.55" result="a"/>
<feComposite in="SourceGraphic" in2="a" operator="in"/></filter>
<filter id="pencilTex" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="2" seed="3" result="n"/>
<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.4 1.75" result="a"/>
<feComposite in="SourceGraphic" in2="a" operator="in"/></filter>
<filter id="carbonTex" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="0.6"/>
<feTurbulence type="fractalNoise" baseFrequency="0.25" numOctaves="2" seed="11" result="n"/>
<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.2 1.25" result="a"/>
<feComposite in="SourceGraphic" in2="a" operator="in"/></filter>
${o.defs ?? ""}
</defs></svg>
<div class="page">${o.body}</div>
</body></html>`;
}

/**
 * Handwritten text: per-character jitter (offset, rotation, scale), slightly drifting baseline.
 * x/y in mm (top-left of the line), size in pt.
 */
export function hw(
  rng: Rng,
  text: string,
  o: { x: number; y: number; size: number; font: string; color: string; layer: string; jitter?: number; rot?: number; filter?: string; weight?: number; spacing?: number },
): string {
  const j = o.jitter ?? 1;
  const parts: string[] = [];
  let drift = 0;
  for (const ch of text) {
    if (ch === " ") {
      parts.push(`<span style="width:${(o.size * 0.3).toFixed(2)}pt"> </span>`);
      continue;
    }
    drift += rng.range(-0.25, 0.25) * j;
    drift = Math.max(-1.2 * j, Math.min(1.2 * j, drift));
    const dy = (drift + rng.range(-0.5, 0.5) * j) * (o.size / 12);
    const dx = rng.range(-0.4, 0.4) * j * (o.size / 12);
    const r = rng.range(-6, 6) * j;
    const s = 1 + rng.range(-0.07, 0.07) * j;
    parts.push(
      `<span style="transform:translate(${dx.toFixed(2)}pt,${dy.toFixed(2)}pt) rotate(${r.toFixed(1)}deg) scale(${s.toFixed(3)})${o.spacing ? `;margin-right:${o.spacing}pt` : ""}">${esc(ch)}</span>`,
    );
  }
  const style = [
    `left:${o.x}mm`,
    `top:${o.y}mm`,
    `font-family:${o.font}`,
    `font-size:${o.size}pt`,
    `color:${o.color}`,
    o.weight ? `font-weight:${o.weight}` : "",
    o.rot ? `transform:rotate(${o.rot}deg);transform-origin:0 50%` : "",
    o.filter ? `filter:url(#${o.filter})` : "",
  ]
    .filter(Boolean)
    .join(";");
  return `<div class="hw L-${o.layer}" style="${style}">${parts.join("")}</div>`;
}

/** Smooth jittered polyline (Catmull-Rom → cubic Bézier) as an SVG path in mm. */
export function jitterPath(rng: Rng, pts: [number, number][], amp = 0.25): string {
  const p = pts.map(([x, y]) => [x + rng.range(-amp, amp), y + rng.range(-amp, amp)] as [number, number]);
  if (p.length < 2) return "";
  let d = `M${p[0][0].toFixed(2)},${p[0][1].toFixed(2)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[Math.min(p.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(2)},${c1[1].toFixed(2)} ${c2[0].toFixed(2)},${c2[1].toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d;
}

/** ✓ mark centred at (x, y), size in mm. */
export function tick(rng: Rng, x: number, y: number, size: number): string {
  const s = size;
  return jitterPath(
    rng,
    [
      [x - 0.45 * s, y - 0.05 * s],
      [x - 0.25 * s, y + 0.15 * s],
      [x - 0.08 * s, y + 0.38 * s],
      [x + 0.15 * s, y + 0.05 * s],
      [x + 0.55 * s, y - 0.5 * s],
    ],
    0.06 * s,
  );
}

/** ✗ mark. */
export function cross(rng: Rng, x: number, y: number, size: number): string {
  const s = size / 2;
  return (
    jitterPath(rng, [[x - s, y - s], [x, y + 0.05 * s], [x + s, y + s]], 0.08 * s) +
    " " +
    jitterPath(rng, [[x + s, y - 0.9 * s], [x, y], [x - 0.9 * s, y + s]], 0.08 * s)
  );
}

/** Hand-drawn ellipse with overshoot. */
export function handCircle(rng: Rng, cx: number, cy: number, rx: number, ry: number): string {
  const pts: [number, number][] = [];
  const start = rng.range(0, Math.PI * 2);
  const n = 18;
  for (let i = 0; i <= n + 2; i++) {
    const t = start + (i / n) * Math.PI * 2 * 1.08;
    const k = 1 + rng.range(-0.05, 0.05) + (i / n) * 0.06;
    pts.push([cx + rx * k * Math.cos(t), cy + ry * k * Math.sin(t)]);
  }
  return jitterPath(rng, pts, 0.1);
}

export function svgLayer(layer: string, inner: string, extra = ""): string {
  return `<svg class="layer L-${layer}" viewBox="VB" ${extra}>${inner}</svg>`;
}

/** Replace the VB placeholder once the page size is known. */
export function withViewBox(html: string, w: number, h: number): string {
  return html.replaceAll(`viewBox="VB"`, `viewBox="0 0 ${w} ${h}"`);
}

/** Round red seal (公章 style): ring, star, text on an arc, bottom label. All text says 样本. */
export function roundSeal(o: { cx: number; cy: number; r: number; top: string; bottom: string; color?: string; rot?: number; id: string; opacity?: number }): string {
  const c = o.color ?? INK.stamp;
  const r = o.r;
  const star: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r * 0.3 : r * 0.12;
    star.push(`${(o.cx + rr * Math.cos(a)).toFixed(2)},${(o.cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  const ar = r * 0.74;
  const arc = `M ${(o.cx - ar * Math.cos(Math.PI / 7.5)).toFixed(2)},${(o.cy + ar * Math.sin(Math.PI / 7.5)).toFixed(2)} A ${ar},${ar} 0 1,1 ${(o.cx + ar * Math.cos(Math.PI / 7.5)).toFixed(2)},${(o.cy + ar * Math.sin(Math.PI / 7.5)).toFixed(2)}`;
  return `<g transform="rotate(${o.rot ?? 0} ${o.cx} ${o.cy})" style="filter:url(#inkTex)" opacity="${o.opacity ?? 0.9}">
<defs><path id="${o.id}" d="${arc}"/></defs>
<circle cx="${o.cx}" cy="${o.cy}" r="${r - 0.6}" fill="none" stroke="${c}" stroke-width="1.15"/>
<polygon points="${star.join(" ")}" fill="${c}"/>
<text font-family="${FONTS.song}" font-weight="700" font-size="${(r * 0.27).toFixed(2)}" fill="${c}" letter-spacing="${(r * 0.035).toFixed(2)}">
<textPath href="#${o.id}" startOffset="50%" text-anchor="middle">${esc(o.top)}</textPath></text>
<text x="${o.cx}" y="${(o.cy + r * 0.62).toFixed(2)}" text-anchor="middle" font-family="${FONTS.song}" font-weight="700" font-size="${(r * 0.17).toFixed(2)}" fill="${c}">${esc(o.bottom)}</text>
</g>`;
}

/** Oval seal (发票专用章 style). */
export function ovalSeal(o: { cx: number; cy: number; rx: number; ry: number; top: string; mid: string; bottom: string; id: string; rot?: number }): string {
  const c = INK.stamp;
  const arc = `M ${o.cx - o.rx * 0.74},${o.cy + o.ry * 0.15} A ${o.rx * 0.76},${o.ry * 0.72} 0 1,1 ${o.cx + o.rx * 0.74},${o.cy + o.ry * 0.15}`;
  return `<g transform="rotate(${o.rot ?? 0} ${o.cx} ${o.cy})" style="filter:url(#inkTex)" opacity="0.9">
<defs><path id="${o.id}" d="${arc}"/></defs>
<ellipse cx="${o.cx}" cy="${o.cy}" rx="${o.rx - 0.5}" ry="${o.ry - 0.5}" fill="none" stroke="${c}" stroke-width="0.9"/>
<text font-family="${FONTS.song}" font-weight="700" font-size="${(o.ry * 0.3).toFixed(2)}" fill="${c}"><textPath href="#${o.id}" startOffset="50%" text-anchor="middle">${esc(o.top)}</textPath></text>
<text x="${o.cx}" y="${o.cy + o.ry * 0.12}" text-anchor="middle" font-family="${FONTS.mono}" font-weight="700" font-size="${(o.ry * 0.22).toFixed(2)}" fill="${c}">${esc(o.mid)}</text>
<text x="${o.cx}" y="${o.cy + o.ry * 0.58}" text-anchor="middle" font-family="${FONTS.song}" font-weight="700" font-size="${(o.ry * 0.26).toFixed(2)}" fill="${c}">${esc(o.bottom)}</text>
</g>`;
}

/** Guilloche-like security background (many thin sine curves). */
export function guilloche(rng: Rng, w: number, h: number, colors: string[], lines = 60, width = 0.08): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    const y0 = (i / lines) * h * 1.3 - h * 0.15;
    const amp = rng.range(1.5, 5);
    const f1 = rng.range(0.04, 0.12);
    const f2 = rng.range(0.15, 0.3);
    const ph = rng.range(0, 6.28);
    const pts: string[] = [];
    for (let x = -2; x <= w + 2; x += 0.8) {
      const y = y0 + amp * Math.sin(x * f1 + ph) + amp * 0.35 * Math.sin(x * f2 + ph * 2);
      pts.push(`${x.toFixed(1)},${y.toFixed(2)}`);
    }
    out.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="${width}"/>`);
  }
  return out.join("");
}

/** Fake check digit (ICAO 9303, weights 7-3-1). */
export function mrzCheck(s: string): string {
  const val = (c: string) => (c === "<" ? 0 : /[0-9]/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += val(s[i]) * w[i % 3];
  return String(sum % 10);
}
