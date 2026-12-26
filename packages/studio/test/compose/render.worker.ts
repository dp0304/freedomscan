/** Renders templates while listening in on every text that is drawn: where it lands, what it covers, how it stands out. */
import { cameraStamp, cameraStampLayer, documentPages, evidenceSheets, greetingCard, renderSample, resume, sampleContent, templateInfo, TEMPLATES } from "../../src/compose/index.ts";
import { contrast, toHex } from "../../src/compose/kit/color.ts";
import { sampleSeal, sampleSignature, scene } from "../../src/compose/samples/index.ts";
import type { Canvas, CardAspect, CardContent, CardId, DocumentId, EvidenceInput, EvidencePhoto, Lang, Picture, ResumeData, ResumeId, Slot, StampFields, StampId, StampOptions } from "../../src/compose/types.ts";

export interface Job {
  id: string;
  lang: Lang;
  /** Sample texts, texts far too long for the design, or nothing but what is required. */
  texts: "sample" | "long" | "none";
  aspect?: CardAspect;
  photo?: boolean;
  /** Photo of a stamp. */
  size?: [number, number];
  width?: number;
}
export interface Report {
  name: string;
  pages: number;
  hash: string;
  /** Share of pixels that differ from the most common colour. */
  ink: number;
  /** Texts that leave the picture, cover each other or can't be told from their background. */
  outside: string[];
  covered: string[];
  faint: string[];
}

interface Mark {
  text: string;
  size: number;
  /** Ink box in pixels; for turned text the box around it. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type G = OffscreenCanvasRenderingContext2D;
const proto = OffscreenCanvasRenderingContext2D.prototype;
const plain = { fill: proto.fillText, stroke: proto.strokeText, draw: proto.drawImage };
const marks = new Map<OffscreenCanvas, Mark[]>();
const faint: string[] = [];
let checking = false;

function listen(ctx: G, text: string, x: number, y: number, look: boolean): void {
  // Large pale figures behind a title are part of the ground.
  const veil = typeof ctx.fillStyle === "string" ? Number(/^rgba\(.*, ([\d.]+)\)$/.exec(ctx.fillStyle)?.[1] ?? 1) : 1;
  if (!checking || !text.trim() || ctx.globalAlpha * veil < 0.4) return;
  const m = ctx.measureText(text);
  const t = ctx.getTransform();
  const at = (px: number, py: number) => ({ x: t.a * px + t.c * py + t.e, y: t.b * px + t.d * py + t.f });
  const c = [at(x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent), at(x + m.actualBoundingBoxRight, y - m.actualBoundingBoxAscent), at(x - m.actualBoundingBoxLeft, y + m.actualBoundingBoxDescent), at(x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent)];
  const x0 = Math.min(...c.map((p) => p.x));
  const y0 = Math.min(...c.map((p) => p.y));
  const x1 = Math.max(...c.map((p) => p.x));
  const y1 = Math.max(...c.map((p) => p.y));
  const size = Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) * (parseFloat(/([\d.]+)px/.exec(ctx.font)?.[1] ?? "0") || 0);
  const canvas = ctx.canvas;
  const list = marks.get(canvas) ?? [];
  marks.set(canvas, list);
  list.push({ text, size, x0, y0, x1, y1 });
  const color = ctx.fillStyle;
  // Large letters of a title may be pale, small ones may not; separators are only there to separate.
  if (!look || size > canvas.width * 0.06 || !/[\p{L}\p{N}]/u.test(text) || typeof color !== "string" || !color.startsWith("#") || ctx.globalCompositeOperation !== "source-over") return;
  // What is there before the letters are.
  const [l, u, r, b] = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(canvas.width, Math.ceil(x1)), Math.min(canvas.height, Math.ceil(y1))];
  if (r - l < 2 || b - u < 2) return;
  const d = ctx.getImageData(l, u, r - l, b - u).data;
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 4; j++) sum[j] = (sum[j] as number) + (d[i + j] as number);
  const n = d.length / 4;
  if ((sum[3] as number) / n < 250) return;
  const back = toHex([Math.round((sum[0] as number) / n), Math.round((sum[1] as number) / n), Math.round((sum[2] as number) / n)]);
  const ratio = contrast(color, back);
  if (ratio < 2.4 && ctx.shadowBlur === 0) faint.push(`${text} ${ratio.toFixed(1)} ${color} on ${back}`);
}
proto.fillText = function (this: G, text: string, x: number, y: number, w?: number) {
  listen(this, text, x, y, true);
  if (w === undefined) plain.fill.call(this, text, x, y);
  else plain.fill.call(this, text, x, y, w);
};
proto.strokeText = function (this: G, text: string, x: number, y: number, w?: number) {
  listen(this, text, x, y, false);
  if (w === undefined) plain.stroke.call(this, text, x, y);
  else plain.stroke.call(this, text, x, y, w);
};

/** Letters over letters. */
function overlaps(list: readonly Mark[]): string[] {
  const out: string[] = [];
  list.forEach((a, i) => {
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j] as Mark;
      const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (w <= 0 || h <= 0) continue;
      const alike = Math.abs(a.size - b.size) < 0.01;
      // A shadow or an outline of the same letters; joined letters of a script; dancing letters of a title.
      if (alike && a.text === b.text && Math.hypot(a.x0 - b.x0, a.y0 - b.y0) < a.size * 0.3) continue;
      if (alike && a.text.length === 1 && b.text.length === 1 && Math.abs(a.y0 + a.y1 - b.y0 - b.y1) < a.size * 1.2) continue;
      const least = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
      if (w * h > least * 0.3 && w > 2 && h > 2) out.push(`「${a.text}」×「${b.text}」`);
    }
  });
  return out;
}

const hashOf = (c: Canvas): { hash: string; ink: number } => {
  const px = new Uint32Array((c.getContext("2d") as G).getImageData(0, 0, c.width, c.height).data.buffer);
  let h = 2166136261;
  for (const v of px) h = Math.imul(h ^ v, 16777619);
  const count = new Map<number, number>();
  let most = 0;
  for (let i = 0; i < px.length; i += 7) {
    const n = (count.get(px[i] as number) ?? 0) + 1;
    count.set(px[i] as number, n);
    if (n > most) most = n;
  }
  return { hash: `${c.width}x${c.height}:${(h >>> 0).toString(16)}`, ink: 1 - (most * 7) / px.length };
};

/** Texts three times as long as the form suggests, lists three times as long. */
function stretch(content: Record<string, unknown>, slots: readonly Slot[], lang: Lang): Record<string, unknown> {
  const out: Record<string, unknown> = { ...content };
  const filler = lang === "en" ? "a considerably longer text than anybody expected " : lang === "zh-Hans" ? "比谁都想得到的还要长得多的一段文字，" : "比誰都想得到的還要長得多的一段文字，";
  const longer = (s: string, max: number | undefined): string => {
    const want = (max ?? Math.max(24, [...s].length)) * 3;
    let t = s;
    while ([...t].length < want) t += (lang === "en" ? " " : "") + filler;
    return [...t].slice(0, want).join("");
  };
  const walk = (o: Record<string, unknown>, list: readonly Slot[]): Record<string, unknown> => {
    const r = { ...o };
    for (const s of list) {
      const v = r[s.key];
      if ((s.kind === "text" || s.kind === "lines") && typeof v === "string") r[s.key] = longer(v, s.max);
      if (s.kind === "list" && Array.isArray(v)) {
        const items = [...v, ...v, ...v];
        r[s.key] = items.map((x: unknown) => (typeof x === "string" ? longer(x, s.max) : s.fields && x && typeof x === "object" ? walk(x as Record<string, unknown>, s.fields) : x));
      }
    }
    return r;
  };
  return Object.assign(out, walk(content, slots));
}

export async function draw(job: Job): Promise<Canvas[]> {
  const info = templateInfo(job.id);
  const { lang } = job;
  const sample = sampleContent(job.id, lang);
  const content = job.texts === "none" ? Object.fromEntries(info.slots.filter((s) => s.required && sample[s.key] !== undefined).map((s) => [s.key, sample[s.key]])) : job.texts === "long" ? stretch(sample, info.slots, lang) : sample;
  const width = job.width ?? 620;
  const dpi = (width / 210) * 25.4;
  const photo: Picture | null = job.photo ? scene("summer", 420, 540) : null;
  switch (info.group) {
    case "card":
      return [greetingCard(job.id as CardId, content as CardContent, { lang, width, photo, aspect: job.aspect ?? "3:4" })];
    case "resume":
      return resume(job.id as ResumeId, content as unknown as ResumeData, { lang, dpi, photo }).map((s) => s.canvas);
    case "document":
      return documentPages(job.id as DocumentId, content, { lang, dpi, signature: job.photo ? sampleSignature() : null, seal: job.photo ? sampleSeal(lang) : null }).map((s) => s.canvas);
    case "stamp": {
      const [w, h] = job.size ?? [600, 800];
      return [cameraStamp(scene("lake", w, h), { design: job.id as StampId, fields: { ...(content as StampFields), time: "2027-03-14T09:26:00" }, lang })];
    }
    case "evidence": {
      const input = content as unknown as EvidenceInput;
      const photos = (input.photos as readonly Omit<EvidencePhoto, "picture">[]).map((p): EvidencePhoto => ({ ...p, picture: scene("leak", 300, 400) }));
      const out: Canvas[] = [];
      for await (const s of evidenceSheets({ ...input, photos }, { lang, dpi })) out.push(s.canvas);
      return out;
    }
    default:
      return [await renderSample(job.id, { lang, width, content })];
  }
}

const STAMP_CORNERS = ["bottom-left", "bottom-right", "top-left", "top-right"] as const;
export interface LayerReport {
  name: string;
  inside: boolean;
  /** Highest alpha on an edge that isn't an edge of the photo: more than nothing means something was cut off. */
  edge: number;
  corner: boolean;
  same: boolean;
}

/** The transparent layer of the live preview against the stamped photo. */
function layers(): LayerReport[] {
  const out: LayerReport[] = [];
  for (const t of TEMPLATES.filter((x) => x.group === "stamp")) {
    for (const [w, h] of [[720, 960], [960, 720], [1400, 420], [420, 1400]] as const) {
      const photo = scene("lake", w, h);
      for (const at of STAMP_CORNERS) {
        const o: StampOptions = { design: t.id as StampId, fields: { ...sampleContent<StampFields>(t.id, "zh-Hant"), time: "2027-03-14T09:26:00" }, lang: "zh-Hant", at };
        const l = cameraStampLayer({ width: w, height: h }, o);
        const d = (l.canvas.getContext("2d") as G).getImageData(0, 0, l.width, l.height).data;
        const a = (x: number, y: number): number => d[(y * l.width + x) * 4 + 3] as number;
        let edge = 0;
        for (let x = 0; x < l.width; x++) edge = Math.max(edge, l.y > 0 ? a(x, 0) : 0, l.y + l.height < h ? a(x, l.height - 1) : 0);
        for (let y = 0; y < l.height; y++) edge = Math.max(edge, l.x > 0 ? a(0, y) : 0, l.x + l.width < w ? a(l.width - 1, y) : 0);
        const mid = { x: l.x + l.width / 2, y: l.y + l.height / 2 };
        const wide = l.width > w * 0.85;
        const tall = l.height > h * 0.85;
        const corner = (wide || at.endsWith("left") === mid.x < w / 2) && (tall || at.startsWith("top") === mid.y < h / 2);
        const c = cameraStamp(photo, o);
        const mine = new OffscreenCanvas(w, h);
        const g = mine.getContext("2d", { willReadFrequently: true }) as G;
        g.drawImage(photo as OffscreenCanvas, 0, 0);
        g.drawImage(l.canvas, l.x, l.y);
        out.push({ name: `${t.id} ${w}×${h} ${at}`, inside: l.x >= 0 && l.y >= 0 && l.x + l.width <= w && l.y + l.height <= h, edge, corner, same: hashOf(c).hash === hashOf(mine).hash });
      }
    }
  }
  return out;
}

export default async (jobs: readonly Job[] | "layers"): Promise<Report[] | LayerReport[]> => {
  if (jobs === "layers") return layers();
  const out: Report[] = [];
  for (const job of jobs) {
    marks.clear();
    faint.length = 0;
    checking = true;
    const pages = await draw(job);
    checking = false;
    const outside: string[] = [];
    const covered: string[] = [];
    // Layers are drawn on their own canvases first: those count as well.
    for (const [c, list] of marks) {
      if (!pages.includes(c)) continue;
      for (const m of list) if (m.x0 < -1 || m.y0 < -1 || m.x1 > c.width + 1 || m.y1 > c.height + 1) outside.push(`「${m.text}」 ${[m.x0, m.y0, m.x1, m.y1].map(Math.round).join(" ")} of ${c.width}×${c.height}`);
      covered.push(...overlaps(list));
    }
    const h = pages.map(hashOf);
    out.push({
      name: [job.id, job.lang, job.texts, job.aspect, job.photo ? "photo" : "", job.size?.join("×")].filter(Boolean).join(" "),
      pages: pages.length,
      hash: h.map((x) => x.hash).join(" "),
      ink: Math.min(...h.map((x) => x.ink)),
      outside,
      covered,
      faint: [...new Set(faint)],
    });
  }
  return out;
};
