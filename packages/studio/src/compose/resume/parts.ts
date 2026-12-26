/** Building blocks of all résumé designs. Lengths are millimetres. */
import { coverRect, drawPicture } from "../kit/canvas.ts";
import { disc, fillBox, roundRect } from "../kit/draw.ts";
import { box, type Item, paragraph, together } from "../kit/flow.ts";
import { icon, type IconName } from "../kit/icons.ts";
import { rich, runningAlign } from "../kit/rich.ts";
import { type Face, hasHan, put, type, type TypeBlock } from "../kit/type.ts";
import type { Box, Ctx, Lang, Picture, ResumeEntry, ResumeSectionId } from "../types.ts";
import { clean, level, period, type Section } from "./content.ts";

export interface Kit {
  lang: Lang;
  /** Body face, face of titles. */
  body: Face;
  head: Face;
  size: number;
  lineHeight: number;
  /** Titles, running text, dates and places. */
  ink: string;
  text: string;
  soft: string;
  accent: string;
}

export const ICON: Readonly<Record<ResumeSectionId, IconName>> = {
  summary: "person",
  experience: "briefcase",
  education: "cap",
  projects: "tool",
  publications: "book",
  skills: "star",
  languages: "chat",
  awards: "award",
  certificates: "clipboard",
  interests: "heart",
  sections: "note",
};

export const words = (k: Kit, s: string, size: number, o: { weight?: number; face?: Face; maxWidth?: number; maxLines?: number; tracking?: number; align?: "left" | "center" | "right"; lineHeight?: number; breaks?: "phrase" | "fill"; italic?: boolean } = {}): TypeBlock =>
  type(s, { face: o.face ?? k.body, size, lang: k.lang, lineHeight: 1.35, ...o });

/** Running text that may continue on the next page. */
export function running(k: Kit, s: string, width: number, o: { before?: number; dx?: number; color?: string; size?: number; keep?: boolean; marker?: (ctx: Ctx, x: number, y: number) => void; weight?: number } = {}): Item {
  const size = o.size ?? k.size;
  const b = rich(s, { face: k.body, size, lang: k.lang, color: o.color ?? k.text, lineHeight: k.lineHeight, maxWidth: width - (o.dx ?? 0), align: runningAlign(s), ...(o.weight ? { weight: o.weight } : {}) });
  return paragraph(b, { before: o.before ?? 0, ...(o.dx ? { dx: o.dx } : {}), ...(o.keep ? { keep: true } : {}), ...(o.marker ? { marker: o.marker } : {}) });
}

/** Draw something more next to an item (a date in the margin, a label, a node on a line). */
export const aside = (item: Item, paint: (ctx: Ctx, x: number, y: number, gap: number) => void): Item => ({
  ...item,
  paint(ctx, x, y, gap) {
    paint(ctx, x, y, gap);
    item.paint(ctx, x, y, gap);
  },
  ...(item.split
    ? {
        split(room: number) {
          const parts = (item.split as NonNullable<Item["split"]>)(room);
          return parts ? ([aside(parts[0], paint), parts[1]] as const) : null;
        },
      }
    : {}),
});
/** The same on every piece, when the item goes on over pages. */
export const beside = (item: Item, paint: (ctx: Ctx, x: number, y: number, gap: number, h: number) => void): Item => ({
  ...item,
  paint(ctx, x, y, gap) {
    paint(ctx, x, y, gap, item.h);
    item.paint(ctx, x, y, gap);
  },
  ...(item.split
    ? {
        split(room: number) {
          const parts = (item.split as NonNullable<Item["split"]>)(room);
          return parts ? ([beside(parts[0], paint), beside(parts[1], paint)] as const) : null;
        },
      }
    : {}),
});

export interface EntryStyle {
  before: number;
  /** Where the dates go. `aside`: drawn by the caller, for instance in the margin. */
  dates: "right" | "under" | "aside";
  titleColor?: string;
  orgColor?: string;
  orgWeight?: number;
  bullet?: "dot" | "dash" | "square";
  /** Title and organisation on one line, when they fit. */
  joined?: boolean;
  titleSize?: number;
}

export function entryItems(k: Kit, e: ResumeEntry, width: number, o: EntryStyle): Item[] {
  const s = k.size;
  const when = o.dates === "aside" ? "" : period(e, k.lang);
  const org = clean(e.org);
  const place = clean(e.place);
  const title = clean(e.title) || org;
  const second = clean(e.title) ? org : "";
  const body = clean(e.text);
  const points = (e.points ?? []).map(clean).filter(Boolean);
  const rest = Boolean(body || points.length);
  const items: Item[] = [];
  const date = when ? words(k, when, s * 0.95, { face: "sans", maxWidth: width * 0.6, maxLines: 1, breaks: "fill" }) : null;
  const room = width - (date && o.dates === "right" ? date.w + s * 1.6 : 0);
  const t = words(k, title, o.titleSize ?? s * 1.12, { face: k.head, weight: 700, maxWidth: room });
  const sub = [second, place].filter(Boolean);
  // "Design lead · Cloudlet" on one line saves a line per job.
  const joined = o.joined && second && t.lines === 1;
  const orgText = joined ? words(k, second, s, { weight: o.orgWeight ?? 500 }) : null;
  const inline = orgText !== null && t.w + s * 1.2 + orgText.w <= room;
  const near = inline && place ? words(k, place, s * 0.95) : null;
  const placed = near !== null && orgText !== null && t.w + s * 2 + orgText.w + near.w <= room;
  items.push(
    box(
      t.h,
      o.before,
      (ctx, x, y) => {
        put(ctx, t, x, y, o.titleColor ?? k.ink, { anchor: "left" });
        if (inline) {
          fillBox(ctx, { x: x + t.w + s * 0.58, y: y + t.h * 0.18, w: 0.22, h: t.h * 0.68 }, k.soft);
          put(ctx, orgText, x + t.w + s * 1.2, y + (t.h - orgText.h) * 0.62, o.orgColor ?? k.accent, { anchor: "left" });
          if (placed) put(ctx, near, x + t.w + s * 2 + orgText.w, y + (t.h - near.h) * 0.66, k.soft, { anchor: "left" });
        }
        if (date && o.dates === "right") put(ctx, date, x + width, y + (t.size - date.h) * 0.62, k.soft, { anchor: "right" });
      },
      { keep: rest || (inline ? !placed && place !== "" : sub.length > 0) || o.dates === "under" },
    ),
  );
  const line = inline ? [placed ? "" : place, o.dates === "under" ? when : ""].filter(Boolean) : [...sub, ...(o.dates === "under" && when ? [when] : [])];
  if (line.length) {
    const main = !inline && second ? words(k, second, s, { weight: o.orgWeight ?? 500, maxWidth: width }) : null;
    const others = words(k, (main ? line.slice(1) : line).join("  ·  ") || " ", s * 0.95, { maxWidth: main && main.lines === 1 ? Math.max(s * 6, width - main.w - s) : width });
    const has = (main ? line.length > 1 : true);
    const beside = main !== null && main.lines === 1 && main.w + s + others.w <= width && others.lines === 1;
    const h = main ? (has && !beside ? main.h + s * 0.5 + others.h : main.h) : others.h;
    items.push(
      box(
        h,
        s * 0.62,
        (ctx, x, y) => {
          if (main) put(ctx, main, x, y, o.orgColor ?? k.accent, { anchor: "left" });
          if (has) put(ctx, others, main && beside ? x + main.w + s * 0.9 : x, main ? (beside ? y + s * 0.03 : y + main.h + s * 0.5) : y, k.soft, { anchor: "left" });
        },
        { keep: rest },
      ),
    );
  }
  if (body) items.push(running(k, body, width, { before: s * 0.78 }));
  points.forEach((p, i) => items.push(point(k, p, width, i ? s * 0.72 : s * 0.82, o.bullet ?? "dot")));
  return items;
}

export function point(k: Kit, s: string, width: number, before: number, mark: "dot" | "dash" | "square" = "dot"): Item {
  const size = k.size;
  return running(k, s, width, {
    before,
    dx: size * 1.25,
    marker: (ctx, x, y) => {
      const m = y + size * 0.52;
      if (mark === "dot") disc(ctx, x + size * 0.42, m, size * 0.135, k.accent);
      else if (mark === "square") fillBox(ctx, { x: x + size * 0.24, y: m - size * 0.16, w: size * 0.32, h: size * 0.32 }, k.accent);
      else fillBox(ctx, { x: x + size * 0.1, y: m - size * 0.04, w: size * 0.62, h: size * 0.09 }, k.accent);
    },
  });
}

/** Name of a skill or language followed by its details, one per line, or in two columns when all are short. */
export function pairItems(k: Kit, pairs: readonly { name: string; more?: string | undefined }[], width: number, before: number, o: { columns?: boolean } = {}): Item[] {
  const s = k.size;
  const names = pairs.map((p) => words(k, p.name, s, { weight: 600, maxWidth: width * 0.42 }));
  const nw = Math.max(...names.map((n) => n.w)) + s * 1.2;
  const half = (width - s * 2.4) / 2;
  const block = (more: string | undefined, w: number) => (clean(more) ? rich(clean(more), { face: k.body, size: s, lang: k.lang, color: k.text, lineHeight: k.lineHeight * 0.95, maxWidth: w }) : null);
  if (o.columns && pairs.length > 1 && pairs.every((p, i) => (names[i] as TypeBlock).lines === 1 && nw < half * 0.6 && (block(p.more, half - nw)?.lines ?? 1) === 1)) {
    const rows: Item[] = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const two = [i, i + 1].filter((n) => n < pairs.length).map((n) => ({ n: names[n] as TypeBlock, m: block(pairs[n]?.more, half - nw) }));
      rows.push(
        box(Math.max(...two.map((v) => Math.max(v.n.h, v.m?.h ?? 0))), i ? s * 0.72 : before, (ctx, x, y) =>
          two.forEach((v, c) => {
            const cx = x + c * (half + s * 2.4);
            put(ctx, v.n, cx, y, k.ink, { anchor: "left" });
            v.m?.paint(ctx, cx + nw, y);
          }),
        ),
      );
    }
    return rows;
  }
  return pairs.map((p, i) => {
    const n = names[i] as TypeBlock;
    const m = block(p.more, width - nw);
    return box(Math.max(n.h, m?.h ?? 0), i ? s * 0.72 : before, (ctx, x, y) => {
      put(ctx, n, x, y, k.ink, { anchor: "left" });
      m?.paint(ctx, x + nw, y);
    });
  });
}

/** Two short stacks next to each other. */
export function twin(a: readonly Item[], b: readonly Item[], dx: number, before: number): Item {
  const l = together(a, 0);
  const r = together(b, 0);
  return box(Math.max(l.h, r.h), before, (ctx, x, y, gap) => {
    l.paint(ctx, x, y, gap);
    r.paint(ctx, x + dx, y, gap);
  });
}

/** Rounded tags, as many per line as fit. */
export function chips(k: Kit, tags: readonly string[], width: number, before: number, o: { fill: string; color: string; radius?: number; border?: string }): Item {
  const s = k.size * 0.95;
  const h = s * 2;
  const gap = s * 0.6;
  const list = tags.map((t) => words(k, t, s, { weight: 500, maxWidth: width - s * 2, maxLines: 1, breaks: "fill" }));
  const spots: { x: number; y: number; w: number }[] = [];
  let x = 0;
  let y = 0;
  for (const b of list) {
    const w = b.w + s * 1.7;
    if (x > 0 && x + w > width + 0.01) {
      x = 0;
      y += h + gap;
    }
    spots.push({ x, y, w });
    x += w + gap;
  }
  return box(y + h, before, (ctx, ox, oy) => {
    list.forEach((b, i) => {
      const p = spots[i] as { x: number; y: number; w: number };
      fillBox(ctx, { x: ox + p.x, y: oy + p.y, w: p.w, h }, o.fill, o.radius ?? h / 2);
      put(ctx, b, ox + p.x + p.w / 2, oy + p.y + (h - b.h) / 2, o.color, { anchor: "center" });
    });
  });
}

/** Award or certificate: title, who gave it, year. `date`: "left" puts the year first in a narrow column. */
export function datedItems(k: Kit, list: NonNullable<Section["dated"]>, width: number, before: number, date: "left" | "right"): Item[] {
  const s = k.size;
  const dates = list.map((d) => (clean(d.date) ? words(k, clean(d.date), s * 0.95, { face: "sans", maxWidth: width * 0.4, maxLines: 1, breaks: "fill" }) : null));
  const dw = Math.max(0, ...dates.map((d) => d?.w ?? 0));
  return list.map((d, i) => {
    const lead = date === "left" && dw ? dw + s * 1.1 : 0;
    const spans = [{ text: clean(d.title), color: k.ink, weight: 500 }, ...(clean(d.org) ? [{ text: hasHan(clean(d.title)) ? `　${clean(d.org)}` : `, ${clean(d.org)}`, color: k.soft }] : [])];
    const b = rich(spans, { face: k.body, size: s, lang: k.lang, color: k.ink, lineHeight: k.lineHeight * 0.94, maxWidth: width - lead - (date === "right" && dw ? dw + s : 0) });
    const w = dates[i];
    return box(b.h, i ? s * 0.68 : before, (ctx, x, y) => {
      b.paint(ctx, x + lead, y);
      if (w) put(ctx, w, date === "left" ? x : x + width, y + s * 0.02, k.soft, { anchor: date === "left" ? "left" : "right" });
    });
  });
}

/** 甲, 乙, 丙. [1] with a hanging indent: title, authors, journal, year. */
export function paperItems(k: Kit, list: readonly ResumeEntry[], width: number, before: number, o: { numbers?: boolean } = {}): Item[] {
  const s = k.size;
  return list.map((e, i) => {
    const year = clean(e.from) || clean(e.to);
    const authors = clean(e.text);
    const stop = (t: string): string => (/[.。!?！？]$/.test(t) ? `${t} ` : hasHan(t) ? `${t}。` : `${t}. `);
    const spans = [
      ...(authors ? [{ text: stop(authors), color: k.text }] : []),
      { text: stop(clean(e.title)), color: k.ink, weight: 600 },
      ...(clean(e.org) ? [{ text: clean(e.org), italic: !hasHan(clean(e.org)), color: k.text }] : []),
      ...(year ? [{ text: clean(e.org) ? `, ${year}.` : `${year}.`, color: k.text }] : []),
      ...(e.points ?? []).map((p) => ({ text: ` ${clean(p)}`, color: k.text })),
    ];
    const n = o.numbers ? words(k, `[${i + 1}]`, s * 0.97, { weight: 500 }) : null;
    const dx = n ? s * 2.3 : s * 1.25;
    const b = rich(spans, { face: k.body, size: s, lang: k.lang, color: k.text, lineHeight: k.lineHeight, maxWidth: width - dx });
    return paragraph(b, {
      before: i ? s * 0.75 : before,
      dx,
      marker: (ctx, x, y) => {
        if (n) put(ctx, n, x, y + s * 0.03, k.accent, { anchor: "left" });
        else disc(ctx, x + s * 0.42, y + s * 0.52, s * 0.135, k.accent);
      },
    });
  });
}

/** Five steps as a bar or as dots. */
export function levelBar(ctx: Ctx, x: number, y: number, w: number, h: number, value: number, on: string, off: string): void {
  fillBox(ctx, { x, y, w, h }, off, h / 2);
  fillBox(ctx, { x, y, w: (w * value) / 5, h }, on, h / 2);
}
export function levelDots(ctx: Ctx, right: number, y: number, r: number, value: number, on: string, off: string): void {
  for (let i = 0; i < 5; i++) disc(ctx, right - r - (4 - i) * r * 2.75, y, r, i < value ? on : off);
}
export { level };

/** Portrait in a frame, cropped so that the head stays in. */
export function portraitIn(ctx: Ctx, photo: Picture, b: Box, radius: number | "round"): void {
  ctx.save();
  ctx.beginPath();
  if (radius === "round") ctx.arc(b.x + b.w / 2, b.y + b.h / 2, Math.min(b.w, b.h) / 2, 0, Math.PI * 2);
  else roundRect(ctx, b, radius);
  ctx.clip();
  drawPicture(ctx, photo, coverRect(photo, b, { x: 0.5, y: 0.22 }));
  ctx.restore();
}

/** Values one after the other with a mark between them, but none at the end of a line. */
export function inlineList(k: Kit, values: readonly string[], width: number, o: { size: number; color: string; mark: string; markColor: string; gap: number; pitch: number; face?: Face; align?: "left" | "center" }): { h: number; paint(ctx: Ctx, x: number, y: number): void } {
  const face = o.face ?? "sans";
  const list = values.map((v) => words(k, v, o.size, { face, maxWidth: width, maxLines: 1, breaks: "fill" }));
  const mark = words(k, o.mark, o.size, { face });
  const rows: TypeBlock[][] = [[]];
  let w = 0;
  for (const b of list) {
    const row = rows[rows.length - 1] as TypeBlock[];
    if (row.length && w + o.gap * 2 + mark.w + b.w > width) {
      rows.push([b]);
      w = b.w;
    } else {
      w += (row.length ? o.gap * 2 + mark.w : 0) + b.w;
      row.push(b);
    }
  }
  return {
    h: list.length ? o.size + (rows.length - 1) * o.pitch : 0,
    paint(ctx, x, y) {
      rows.forEach((row, n) => {
        const full = row.reduce((a, b) => a + b.w, 0) + Math.max(0, row.length - 1) * (o.gap * 2 + mark.w);
        let cx = o.align === "center" ? x + (width - full) / 2 : x;
        row.forEach((b, i) => {
          if (i) {
            put(ctx, mark, cx + o.gap, y + n * o.pitch, o.markColor, { anchor: "left" });
            cx += o.gap * 2 + mark.w;
          }
          put(ctx, b, cx, y + n * o.pitch, o.color, { anchor: "left" });
          cx += b.w;
        });
      });
    },
  };
}

/** Icon and text; long addresses are set smaller. */
export function contactLine(k: Kit, name: IconName, value: string, width: number, o: { size?: number; color?: string; iconColor?: string; gap?: number } = {}): { w: number; h: number; paint(ctx: Ctx, x: number, y: number): void } {
  const s = o.size ?? k.size;
  const is = s * 1.22;
  const gap = o.gap ?? s * 0.6;
  let b = words(k, value, s, { face: "sans", maxLines: 1, maxWidth: width - is - gap, breaks: "fill" });
  for (let f = 0.94; b.cut && f > 0.7; f -= 0.06) b = words(k, value, s * f, { face: "sans", maxLines: 1, maxWidth: width - is - gap, breaks: "fill" });
  return {
    w: is + gap + b.w,
    h: s,
    paint(ctx, x, y) {
      icon(ctx, name, x, y + (s - is) / 2, is, o.iconColor ?? k.accent, { weight: 1.9 });
      put(ctx, b, x + is + gap, y + (s - b.h) / 2, o.color ?? k.text, { anchor: "left" });
    },
  };
}
