/** Draws the parts of a document. Lengths are millimetres. */
import { drawPicture, containRect } from "../kit/canvas.ts";
import { alpha, mix } from "../kit/color.ts";
import { hanNumber } from "../kit/date.ts";
import { fillBox, rule, strokeBox } from "../kit/draw.ts";
import { box, type Item, paragraph } from "../kit/flow.ts";
import { icon } from "../kit/icons.ts";
import { rich, type RichBlock, runningAlign, type Span } from "../kit/rich.ts";
import { type Face, hasHan, put, type } from "../kit/type.ts";
import type { Ctx, Lang, Picture } from "../types.ts";
import type { Cell, Part, Signer } from "./parts.ts";

export interface Look {
  face: Face;
  /** Body size. */
  size: number;
  lineHeight: number;
  ink: string;
  accent: string;
  /** Ground of labels and table heads. */
  tint: string;
  line: string;
  title: { size: number; tracking: number; align: "center" | "left"; face?: Face; weight?: number };
  /** Space between parts, multiple of the size. */
  gap: number;
}

export interface Pens {
  lang: Lang;
  width: number;
  look: Look;
  signature: Picture | null;
  seal: Picture | null;
}

const textOf = (spans: readonly Span[]): string => spans.map((s) => s.text).join("");

export function itemsOf(parts: readonly Part[], p: Pens): Item[] {
  return parts.flatMap((part, i) => itemOf(part, p, i === 0, parts[i - 1]));
}

function body(spans: readonly Span[], p: Pens, o: { width?: number; size?: number; indent?: boolean; align?: "left" | "center" | "right" | "justify"; color?: string; lineHeight?: number } = {}): RichBlock {
  const { look } = p;
  return rich(spans, {
    face: look.face,
    size: o.size ?? look.size,
    lang: p.lang,
    color: o.color ?? look.ink,
    lineHeight: o.lineHeight ?? look.lineHeight,
    maxWidth: o.width ?? p.width,
    align: o.align ?? runningAlign(textOf(spans)),
    ...(o.indent ? { indent: 2 } : {}),
  });
}

function itemOf(part: Part, p: Pens, first: boolean, above: Part | undefined): Item[] {
  const { look, lang, width } = p;
  const { size } = look;
  const gap = size * look.gap;
  const soft = mix(look.ink, "#ffffff", 0.34);
  switch (part.kind) {
    case "title": {
      const han = hasHan(part.text);
      const wide = han && [...part.text].length <= 6;
      const t = type(part.text, {
        face: look.title.face ?? look.face,
        size: look.title.size * ([...part.text].length > (han ? 16 : 34) ? 0.78 : 1),
        weight: look.title.weight ?? 700,
        lang,
        tracking: wide ? look.title.tracking : han ? 0.04 : 0,
        lineHeight: 1.35,
        maxWidth: width,
        align: look.title.align,
      });
      const sub = part.sub ? type(part.sub, { face: look.face === "sans" ? "sans" : look.face, size: size * (look.title.align === "left" ? 1 : 0.94), lang, maxWidth: width, align: look.title.align, weight: look.title.align === "left" ? 600 : 400, tracking: hasHan(part.sub) ? 0.08 : 0.02 }) : null;
      const x = look.title.align === "center" ? width / 2 : 0;
      const above = look.title.align === "left";
      const h = t.h + (sub ? sub.h + size * (above ? 0.75 : 1.1) : 0);
      return [
        box(
          h,
          first ? 0 : gap,
          (ctx, ox, y) => {
            if (sub && above) {
              put(ctx, sub, ox + x, y, look.accent);
              put(ctx, t, ox + x, y + sub.h + size * 0.75, look.ink);
            } else {
              const y1 = put(ctx, t, ox + x, y, look.ink);
              if (sub) put(ctx, sub, ox + x, y1 + size * 1.1, soft);
            }
          },
          { keep: true },
        ),
      ];
    }
    case "meta": {
      const l = part.left ? type(part.left, { face: look.face, size: size * 0.97, lang, weight: 600, maxWidth: width * 0.5, maxLines: 1, breaks: "fill" }) : null;
      const r = part.right ? type(part.right, { face: look.face, size: size * 0.97, lang, maxWidth: width * 0.48, maxLines: 1, breaks: "fill" }) : null;
      return [
        box(
          Math.max(l?.h ?? 0, r?.h ?? 0),
          gap * 1.3,
          (ctx, x, y) => {
            if (l) put(ctx, l, x, y, look.ink);
            if (r) put(ctx, r, x + width, y, look.ink, { anchor: "right" });
          },
          { keep: true },
        ),
      ];
    }
    case "heading": {
      const t = type(part.text, { face: look.face, size: size * 1.14, weight: 700, lang, tracking: hasHan(part.text) ? 0.06 : 0, maxWidth: width - size * 0.75 });
      return [
        box(
          t.h,
          gap * 1.55,
          (ctx, x, y) => {
            fillBox(ctx, { x, y: y + 0.2, w: size * 0.26, h: t.h - 0.4 }, look.accent, size * 0.1);
            put(ctx, t, x + size * 0.75, y, look.ink);
          },
          { keep: true },
        ),
      ];
    }
    case "text": {
      const b = body(part.spans, p, { ...(part.indent ? { indent: true } : {}), ...(part.align ? { align: part.align } : {}), ...(part.soft ? { color: soft, size: size * 0.94 } : {}) });
      const tight = above?.kind === "text" || above?.kind === "points";
      return [paragraph(b, { before: tight ? gap * 0.82 : above?.kind === "heading" ? gap * 0.7 : gap, ...(part.keep ? { keep: true } : {}) })];
    }
    case "points":
      return part.items.map((spans, i) => {
        const mark = part.mark === "han" ? `${hanNumber(i + 1)}、` : part.mark === "number" ? `${i + 1}.` : "";
        const m = mark ? type(mark, { face: look.face, size, lang, weight: part.mark === "number" ? 600 : 400 }) : null;
        const dx = part.mark === "han" ? size * 4 : part.mark === "number" ? size * 1.7 : part.mark === "check" ? size * 1.75 : size * 1.55;
        const lead = part.mark === "han" ? size * 2 : 0;
        const b = body(spans, p, { width: width - dx });
        return paragraph(b, {
          before: gap * (i ? 0.62 : above?.kind === "heading" ? 0.7 : 0.66),
          dx,
          marker: (ctx, x, y) => {
            if (m) put(ctx, m, x + lead, y, look.ink, { anchor: "left" });
            else if (part.mark === "check") icon(ctx, "check", x - size * 0.08, y - size * 0.06, size * 1.2, look.accent, { weight: 3 });
            else fillBox(ctx, { x: x + size * 0.52, y: y + size * 0.42, w: size * 0.24, h: size * 0.24 }, look.accent, size * 0.12);
          },
        });
      });
    case "form":
      return [formOf(part.pairs, part.rows, p, gap * 1.05, part.roomy === true)];
    case "table":
      return [tableOf(part, p, gap * 0.95)];
    case "boxes":
      return [boxesOf(part.people, p, above?.kind === "form" ? 0 : gap, above?.kind === "form")];
    case "sign":
      return [signOf(part.people, p, gap * 2.2)];
    case "issuer": {
      const name = type(part.name, { face: look.face, size: size * 1.14, weight: 700, lang, tracking: hasHan(part.name) ? 0.08 : 0, maxWidth: width * 0.75, align: "right" });
      const date = part.date ? type(part.date, { face: look.face, size, lang, tracking: hasHan(part.date) ? 0.1 : 0, maxWidth: width * 0.75, align: "right" }) : null;
      const space = size * 1.5;
      const h = name.h + (date ? space + date.h : 0);
      return [
        box(h, gap * 3.4, (ctx, x, y) => {
          const right = x + width - size;
          put(ctx, name, right, y, look.ink, { anchor: "right" });
          if (date) put(ctx, date, right, y + name.h + space, look.ink, { anchor: "right" });
          // The seal goes over name and date, so that neither can be changed later.
          if (p.seal) stampOver(ctx, p.seal, right - Math.min(name.w * 0.5, 40), y + h * 0.42, 42);
        }),
      ];
    }
    case "foot":
      return [];
    case "date": {
      if (!part.text) return [];
      const t = type(part.text, { face: look.face, size, lang, tracking: hasHan(part.text) ? 0.1 : 0, maxWidth: width, align: part.align });
      return [box(t.h, gap * 1.5, (ctx, x, y) => void put(ctx, t, x + (part.align === "right" ? width : width / 2), y, look.ink, { anchor: part.align }))];
    }
    case "amount":
      return [amountOf(part, p, gap)];
  }
}

/** A picture laid over the paper as ink: white or transparent ground disappears. */
export function ink(ctx: Ctx, picture: Picture, b: { x: number; y: number; w: number; h: number }): void {
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  drawPicture(ctx, picture, containRect(picture, b));
  ctx.restore();
}
function stampOver(ctx: Ctx, picture: Picture, cx: number, cy: number, size: number): void {
  ctx.save();
  ctx.globalAlpha = 0.9;
  ink(ctx, picture, { x: cx - size / 2, y: cy - size / 2, w: size, h: size });
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Form with tinted labels
// ---------------------------------------------------------------------------------------------

function formOf(pairs: number, rows: readonly (readonly Cell[])[], p: Pens, before: number, roomy: boolean): Item {
  const { look, lang, width } = p;
  const { size } = look;
  const labels = rows.flatMap((r) => r.flatMap((c) => (c.label ? [c.label] : [])));
  const pad = size * 0.72;
  const labelType = (s: string, w = 1e6) => type(s, { face: look.face, size: size * 0.95, weight: 600, lang, maxWidth: w, breaks: "phrase", align: "center", lineHeight: 1.3 });
  const natural = Math.max(...labels.map((l) => labelType(l).w)) + pad * 2;
  const labelW = Math.min(Math.max(natural, size * 6.2), width * (pairs > 1 ? 0.17 : 0.24));
  const valueW = (width - labelW * pairs) / pairs;
  const cells = rows.map((r) => {
    let col = 0;
    let h = size * (roomy ? 3.3 : 2.7);
    const out = r.map((c) => {
      const span = c.span ?? 1;
      const x = col * (labelW + valueW) ;
      const w = span >= pairs * 2 - 1 ? width - labelW : valueW + (span - 1) * (labelW + valueW) * 0.5;
      col += span > 1 ? pairs : 1;
      const l = c.label ? labelType(c.label, labelW - pad * 1.1) : null;
      const inner = w - pad * 2;
      if (c.ticks) {
        const t = ticksOf(c.ticks, p, inner);
        h = Math.max(h, t.h + pad * 2.1);
        return { x, w, l, paint: (ctx: Ctx, vx: number, vy: number, hh: number) => t.paint(ctx, vx, vy + (hh - t.h) / 2) };
      }
      const b = c.spans?.length ? body(c.spans, p, { width: inner, lineHeight: 1.62 }) : null;
      const min = (c.lines ?? 0) * size * 1.62;
      h = Math.max(h, (b?.h ?? 0) + pad * 2.1, min);
      const top = (c.lines ?? 0) > 1;
      return { x, w, l, paint: (ctx: Ctx, vx: number, vy: number, hh: number) => b?.paint(ctx, vx, vy + (top ? pad * 1.15 : (hh - b.h) / 2)) };
    });
    return { h, out };
  });
  const row = (i: number): Item => {
    const r = cells[i] as (typeof cells)[number];
    return box(r.h, 0, (ctx, x, y) => {
      for (const c of r.out) {
        fillBox(ctx, { x: x + c.x, y, w: labelW, h: r.h }, look.tint);
        if (c.l) put(ctx, c.l, x + c.x + labelW / 2, y + (r.h - c.l.h) / 2, look.ink, { anchor: "center" });
        c.paint(ctx, x + c.x + labelW + pad, y, r.h);
        rule(ctx, x + c.x + labelW, y, x + c.x + labelW, y + r.h, look.line, 0.2);
        if (c.x > 0) rule(ctx, x + c.x, y, x + c.x, y + r.h, look.line, 0.2);
      }
    });
  };
  return grid(cells.map((_, i) => row(i)), null, p, before);
}

/** Rows between lines, in a frame; breaks between rows and repeats the head. */
function grid(rows: readonly Item[], head: Item | null, p: Pens, before: number): Item {
  const { look, width } = p;
  const list = head ? [head, ...rows] : [...rows];
  const h = list.reduce((a, r) => a + r.h, 0);
  return {
    h,
    before,
    min: list.slice(0, head ? 2 : 1).reduce((a, r) => a + r.h, 0),
    paint(ctx, x, y) {
      let ry = y;
      list.forEach((r, i) => {
        r.paint(ctx, x, ry, 0);
        if (i > 0) rule(ctx, x, ry, x + width, ry, look.line, 0.2);
        ry += r.h;
      });
      strokeBox(ctx, { x, y, w: width, h }, look.ink, 0.38);
    },
    split(room) {
      let used = head?.h ?? 0;
      let n = 0;
      while (n < rows.length && used + (rows[n] as Item).h <= room + 1e-6) used += (rows[n++] as Item).h;
      if (n === 0 || n === rows.length) return null;
      return [grid(rows.slice(0, n), head, p, before), grid(rows.slice(n), head, p, 0)];
    },
  };
}

function ticksOf(ticks: readonly { text: string; on: boolean }[], p: Pens, width: number): { h: number; paint(ctx: Ctx, x: number, y: number): void } {
  const { look, lang } = p;
  const s = look.size;
  const list = ticks.map((k) => ({ ...k, b: type(k.text, { face: look.face, size: s, lang, weight: k.on ? 700 : 400 }) }));
  // Columns of one width look like a form, not like a sentence.
  const cell = Math.max(...list.map((k) => k.b.w)) + s * 3;
  const cols = Math.max(1, Math.min(5, Math.floor((width + s) / cell)));
  const step = width / cols;
  const pitch = s * 1.95;
  const lines = Math.ceil(list.length / cols);
  return {
    h: lines * pitch - (pitch - s),
    paint(ctx, x, y) {
      list.forEach((k, i) => {
        const cx = x + (i % cols) * step;
        const cy = y + Math.floor(i / cols) * pitch;
        tickBox(ctx, cx, cy, s, look, k.on);
        put(ctx, k.b, cx + s * 1.5, cy, look.ink, { anchor: "left" });
      });
    },
  };
}
function tickBox(ctx: Ctx, x: number, y: number, s: number, look: Look, on: boolean): void {
  const a = s * 0.96;
  if (on) {
    fillBox(ctx, { x, y: y + (s - a) / 2, w: a, h: a }, look.ink, s * 0.14);
    icon(ctx, "check", x + a * 0.1, y + (s - a) / 2 + a * 0.1, a * 0.8, "#ffffff", { weight: 3.8 });
  } else strokeBox(ctx, { x: x + 0.12, y: y + (s - a) / 2 + 0.12, w: a - 0.24, h: a - 0.24 }, mix(look.ink, "#ffffff", 0.3), 0.24, s * 0.14);
}

// ---------------------------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------------------------

function tableOf(part: Extract<Part, { kind: "table" }>, p: Pens, before: number): Item {
  const { look, lang, width } = p;
  const s = look.size * 0.96;
  const pad = s * 0.68;
  const total = part.widths.reduce((a, b) => a + b, 0);
  const cols: { x: number; w: number }[] = [];
  let x0 = 0;
  for (const w of part.widths) {
    cols.push({ x: x0, w: (w / total) * width });
    x0 += (w / total) * width;
  }
  const n = part.head.length;
  const align = (i: number): "left" | "center" => part.align?.[i] ?? "left";
  const cell = (text: string, i: number, bold: boolean) => {
    const w = (cols[i] as { w: number }).w - pad * (align(i) === "center" ? 0.7 : 2);
    return rich(text, { face: look.face, size: s, lang, color: look.ink, weight: bold ? 600 : 400, lineHeight: 1.5, maxWidth: w, align: align(i) });
  };
  const line = (texts: readonly string[], head: boolean): Item => {
    const blocks = texts.map((t, i) => cell(t, i, head || (i === 1 && !head)));
    const h = Math.max(s * 2.5, ...blocks.map((b) => b.h + pad * 2));
    return box(h, 0, (ctx, x, y) => {
      if (head) fillBox(ctx, { x, y, w: width, h }, look.tint);
      blocks.forEach((b, i) => {
        const c = cols[i] as { x: number; w: number };
        const inset = align(i) === "center" ? pad * 0.35 : pad;
        // Short cells sit in the middle, unless the row is tall: then everything starts at the top.
        const tall = h > s * 4.4 && !head;
        b.paint(ctx, x + c.x + inset, tall ? y + pad : y + (h - b.h) / 2);
      });
      if (part.tick) {
        const c = cols[n] as { x: number; w: number };
        if (head) {
          const t = type(part.tick, { face: look.face, size: s, lang, weight: 600 });
          put(ctx, t, x + c.x + c.w / 2, y + (h - t.h) / 2, look.ink, { anchor: "center" });
        } else {
          const a = s * 1.02;
          strokeBox(ctx, { x: x + c.x + (c.w - a) / 2, y: h > s * 4.4 ? y + pad : y + (h - a) / 2, w: a, h: a }, mix(look.ink, "#ffffff", 0.3), 0.24, s * 0.14);
        }
      }
      for (const c of cols.slice(1)) rule(ctx, x + c.x, y, x + c.x, y + h, look.line, 0.2);
    });
  };
  return grid(part.rows.map((r) => line(Array.from({ length: n }, (_, i) => r[i] ?? ""), false)), line(part.head, true), p, before);
}

// ---------------------------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------------------------

function boxesOf(people: readonly Signer[], p: Pens, before: number, joined: boolean): Item {
  const { look, lang, width } = p;
  const s = look.size;
  const w = width / people.length;
  const head = s * 2.35;
  const h = head + s * 6;
  return box(h, joined ? s * 1.6 : before, (ctx, x, y) => {
    people.forEach((q, i) => {
      const px = x + i * w;
      fillBox(ctx, { x: px, y, w, h: head }, look.tint);
      const t = type(q.name ? `${q.role}${lang === "en" ? ": " : "："}${q.name}` : q.role, { face: look.face, size: s * 0.93, weight: 600, lang, maxWidth: w - s, maxLines: 1, breaks: "fill" });
      put(ctx, t, px + w / 2, y + (head - t.h) / 2, look.ink, { anchor: "center" });
      if (i) rule(ctx, px, y, px, y + h, look.line, 0.2);
      if (q.picture === "signature" && p.signature) ink(ctx, p.signature, { x: px + w * 0.1, y: y + head + s * 0.5, w: w * 0.8, h: h - head - s });
    });
    rule(ctx, x, y + head, x + width, y + head, look.line, 0.2);
    strokeBox(ctx, { x, y, w: width, h }, look.ink, 0.38);
  });
}

function signOf(people: Extract<Part, { kind: "sign" }>["people"], p: Pens, before: number): Item {
  const { look, lang, width } = p;
  const s = look.size;
  const two = people.length > 1;
  const w = two ? (width - s * 4) / 2 : Math.min(width, s * 24);
  const left = two ? 0 : width - w;
  const colon = lang === "en" ? ":" : "：";
  const columns = people.map((q) => {
    const role = type(`${q.role}${lang === "en" ? "" : lang === "zh-Hans" ? "（签字）" : "（簽章）"}`, { face: look.face, size: s, lang, weight: 700 });
    const details = [...(q.name ? [{ label: lang === "en" ? "Name" : "姓名", value: q.name }] : []), ...(q.details ?? []).filter((d) => d.value)];
    const labelW = Math.max(0, ...details.map((d) => type(d.label + colon, { face: look.face, size: s * 0.9, lang }).w));
    const rows = details.map((d) => ({ l: type(d.label + colon, { face: look.face, size: s * 0.9, lang }), v: rich(d.value, { face: look.face, size: s * 0.9, lang, color: look.ink, maxWidth: w - labelW - s * 0.4, lineHeight: 1.4 }) }));
    return { q, role, labelW, rows, h: role.h + s * 3.9 + rows.reduce((a, r) => a + Math.max(r.l.h, r.v.h) + s * 0.8, 0) };
  });
  const h = Math.max(...columns.map((c) => c.h));
  const soft = mix(look.ink, "#ffffff", 0.32);
  return box(
    h,
    before,
    (ctx, x, y) => {
      columns.forEach((c, i) => {
        const cx = x + left + i * (w + s * 4);
        put(ctx, c.role, cx, y, look.ink, { anchor: "left" });
        const base = y + c.role.h + s * 3.3;
        rule(ctx, cx, base, cx + w, base, look.ink, 0.28);
        if (c.q.picture === "signature" && p.signature) {
          const ratio = p.signature.width / p.signature.height;
          const sh = s * 3.7;
          const sw = Math.min(w * 0.7, sh * ratio);
          ink(ctx, p.signature, { x: cx + s * 1.4, y: base + s * 0.75 - sw / ratio, w: sw, h: sw / ratio });
        }
        let ry = base + s * 0.95;
        for (const r of c.rows) {
          put(ctx, r.l, cx, ry, soft, { anchor: "left" });
          r.v.paint(ctx, cx + c.labelW + s * 0.4, ry);
          ry += Math.max(r.l.h, r.v.h) + s * 0.8;
        }
      });
    },
    { keep: true },
  );
}

function amountOf(part: Extract<Part, { kind: "amount" }>, p: Pens, before: number): Item {
  const { look, lang, width } = p;
  const s = look.size;
  const f = type(part.figures, { face: "din", size: s * 2.1, weight: 700, lang });
  const words = rich(part.words, { face: look.face, size: s * 1.12, lang, color: look.ink, weight: 700, maxWidth: width - f.w - s * 4.4, lineHeight: 1.4, tracking: hasHan(part.words) ? 0.06 : 0 });
  const h = Math.max(f.h, words.h) + s * 2.2;
  return box(h, before, (ctx, x, y) => {
    fillBox(ctx, { x, y, w: width, h }, alpha(look.accent, 0.07), s * 0.4);
    strokeBox(ctx, { x, y, w: width, h }, alpha(look.accent, 0.55), 0.25, s * 0.4);
    words.paint(ctx, x + s * 1.2, y + (h - words.h) / 2);
    put(ctx, f, x + width - s * 1.2, y + (h - f.h) / 2 + s * 0.06, look.accent, { anchor: "right" });
  });
}
