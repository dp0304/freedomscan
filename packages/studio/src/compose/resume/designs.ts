/** The eight résumé designs. Lengths are millimetres on the real page. */
import { alpha, darken, lighten, mix, readable } from "../kit/color.ts";
import { at, disc, fillBox, linear, ring, rule, scoped, shadow, strokeBox } from "../kit/draw.ts";
import { box, type Column, type Item, paintColumn, settle, together } from "../kit/flow.ts";
import { icon } from "../kit/icons.ts";
import { rich } from "../kit/rich.ts";
import { type Face, hasHan, put, type TypeBlock, typeFit } from "../kit/type.ts";
import type { Ctx, Lang, Millimetres, Picture, ResumeData, ResumeEntry, ResumeId, ResumeSectionId } from "../types.ts";
import { clean, CONTACT, contactOf, factsOf, level, period, PERSONAL, type Section, sectionsOf } from "./content.ts";
import { aside, beside, chips, contactLine, datedItems, type EntryStyle, entryItems, ICON, inlineList, type Kit, levelBar, levelDots, pairItems, paperItems, portraitIn, running, twin, words } from "./parts.ts";

export interface Env {
  data: ResumeData;
  lang: Lang;
  page: Millimetres;
  photo: Picture | null;
  accent?: string;
}
export type Page = (ctx: Ctx) => void;
export type Design = (e: Env) => Page[];

// ---------------------------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------------------------

const INK = "#15191F";
const TEXT = "#333B48";
const SOFT = "#6B7484";

function kit(e: Env, k: number, o: Partial<Kit> & { accent: string }): Kit {
  const en = e.lang === "en";
  return { lang: e.lang, body: "sans", head: "sans", size: (en ? 3.4 : 3.5) * k, lineHeight: en ? 1.5 : 1.62, ink: INK, text: TEXT, soft: SOFT, ...o };
}
/** The accent for type: dark enough to read on white, whatever colour the user picked. */
const inkable = (c: string, ratio = 4.5): string => readable(c, "#ffffff", ratio);

function nameBlock(e: Env, size: number, maxWidth: number, o: { face?: Face; weight?: number; tracking?: number; align?: "left" | "center"; maxLines?: number } = {}): TypeBlock {
  const name = clean(e.data.name) || " ";
  return typeFit(name, { face: o.face ?? "sans", size, weight: o.weight ?? 700, lang: e.lang, tracking: hasHan(name) ? (o.tracking ?? 0.1) : 0, lineHeight: 1.15, maxWidth, maxLines: o.maxLines ?? 1, min: size * 0.5, breaks: "phrase", ...(o.align ? { align: o.align } : {}) });
}

interface Flow {
  top: number;
  /** Top of the pages after the first one. */
  topNext?: number;
  bottom: number;
  left: number;
  make: (k: number) => Item[];
  spread?: number;
}
const flow = (e: Env, f: Flow): Column[] => settle(f.make, (i) => e.page.heightMm - (i ? (f.topNext ?? f.top) : f.top) - f.bottom, { spread: f.spread ?? 1.6, pull: 0.5, smallest: 0.88 }).columns;

function pages(flows: readonly { f: Flow; columns: Column[] }[], ground?: (ctx: Ctx, page: number, count: number) => void): Page[] {
  const count = Math.max(1, ...flows.map((x) => x.columns.length));
  return Array.from({ length: count }, (_, i) => (ctx: Ctx) => {
    ground?.(ctx, i, count);
    for (const { f, columns } of flows) paintColumn(ctx, columns[i], f.left, i ? (f.topNext ?? f.top) : f.top);
  });
}
/** "Name · 2 / 3" at the foot, once there is more than one page. */
function footer(ctx: Ctx, e: Env, page: number, count: number, x: number, align: "left" | "center" | "right", color = SOFT): void {
  if (count < 2) return;
  const t = words(kit(e, 1, { accent: INK }), `${clean(e.data.name)}   ${page + 1} / ${count}`, 2.75, { face: "sans", tracking: 0.03 });
  put(ctx, t, x, e.page.heightMm - 9.5, color, { anchor: align });
}

interface Style {
  /** Heading to first line. */
  first: number;
  /** Between two entries. */
  gap: number;
  entry: Omit<EntryStyle, "before">;
  skills?: "pairs" | "chips" | "bars";
  dated?: "left" | "right";
  chip?: { fill: string; color: string; radius?: number };
  numbers?: boolean;
  /** Dates in the margin. */
  margin?: (ctx: Ctx, entry: ResumeEntry, x: number, y: number, k: Kit) => void;
}

const BRIEF: readonly ResumeSectionId[] = ["languages", "awards", "certificates", "interests"];
/** Sections one below the other; the short ones at the end go side by side. */
function inPairs(list: readonly Section[], width: number, gutter: number, before: number, first: number, draw: (s: Section, width: number, before: number) => Item[]): Item[] {
  const out: Item[] = [];
  const half = (width - gutter) / 2;
  for (let i = 0; i < list.length; i++) {
    const s = list[i] as Section;
    const next = list[i + 1];
    const gap = out.length ? before : first;
    const pair = next && BRIEF.includes(s.id) && BRIEF.includes(next.id) ? twin(draw(s, half, 0), draw(next, half, 0), half + gutter, gap) : null;
    // A pair can't go on over a page: long lists stand one below the other.
    if (pair && pair.h < 80) {
      out.push(pair);
      i++;
    } else out.push(...draw(s, width, gap));
  }
  return out;
}

/** What is in a section, without its heading. */
function content(k: Kit, s: Section, width: number, o: Style): Item[] {
  const out: Item[] = [];
  const first = (): number => (out.length ? o.gap : o.first);
  if (s.text) out.push(running(k, s.text, width, { before: first() }));
  for (const e of s.entries ?? []) {
    const list = entryItems(k, e, width, { ...o.entry, before: first() });
    if (o.margin) list[0] = aside(list[0] as Item, (ctx, x, y) => o.margin?.(ctx, e, x, y, k));
    out.push(...list);
  }
  if (s.papers) out.push(...paperItems(k, s.papers, width, first(), { numbers: o.numbers === true }));
  if (s.skills) {
    if (o.skills === "chips" && o.chip) out.push(chips(k, s.skills.flatMap((v) => (clean(v.items) ? [`${v.name}${k.lang === "en" ? ": " : "："}${clean(v.items)}`] : [v.name])), width, first(), o.chip));
    else {
      const list = pairItems(k, s.skills.map((v) => ({ name: v.name, more: v.items })), width, 0, { columns: true });
      // A short list stays in one piece.
      if (list.length <= 6) out.push(together(list, first()));
      else out.push({ ...(list[0] as Item), before: first() }, ...list.slice(1));
    }
  }
  if (s.languages) out.push(rowOf(k, s.languages.map((v) => ({ name: v.name, more: clean(v.level) })), width, first()));
  if (s.dated) out.push(...datedItems(k, s.dated, width, first(), o.dated ?? "right"));
  return out;
}

/** Short facts next to each other in even columns. */
function rowOf(k: Kit, cells: readonly { name: string; more: string }[], width: number, before: number): Item {
  const s = k.size;
  const list = cells.map((c) => ({ a: words(k, c.name, s, { weight: 600 }), b: c.more ? words(k, c.more, s) : null }));
  const w = Math.max(...list.map((c) => c.a.w + (c.b ? s * 0.8 + c.b.w : 0))) + s * 2.2;
  // A sentence instead of a word: lines of its own.
  if (w - s * 2.2 > width) return together(pairItems(k, cells, width, 0), before);
  const cols = Math.max(1, Math.min(list.length, Math.floor((width + s * 2.2) / w)));
  const step = Math.min(width / cols, w * 1.35);
  const pitch = s * 1.75;
  const lines = Math.ceil(list.length / cols);
  return box(s + pitch * (lines - 1), before, (ctx, x, y) =>
    list.forEach((c, i) => {
      const cx = x + (i % cols) * step;
      const cy = y + Math.floor(i / cols) * pitch;
      put(ctx, c.a, cx, cy, k.ink, { anchor: "left" });
      if (c.b) put(ctx, c.b, cx + c.a.w + s * 0.8, cy, k.soft, { anchor: "left" });
    }),
  );
}

/** Contact details in lines of as many as fit. */
function contacts(k: Kit, e: Env, width: number, o: { size: number; color: string; iconColor: string; facts?: boolean; gapX?: number; pitch?: number; columns?: number }): { h: number; paint(ctx: Ctx, x: number, y: number): void } {
  const list = [
    ...contactOf(e.data, e.lang).map((c) => contactLine(k, c.icon, c.value, width, { size: o.size, color: o.color, iconColor: o.iconColor })),
    ...(o.facts === false ? [] : factsOf(e.data).map((f) => contactLine(k, "person", f.label ? `${f.label}${e.lang === "en" ? ": " : "："}${f.value}` : f.value, width, { size: o.size, color: o.color, iconColor: o.iconColor }))),
  ];
  const gx = o.gapX ?? o.size * 2;
  const pitch = o.pitch ?? o.size * 1.95;
  const spots: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  const cell = o.columns ? width / o.columns : 0;
  let col = 0;
  for (const c of list) {
    if (o.columns) {
      // A long address takes a line of its own.
      const wide = c.w > cell - o.size;
      if (wide && col > 0) {
        col = 0;
        y += pitch;
      }
      spots.push({ x: col * cell, y });
      col = wide ? 0 : (col + 1) % o.columns;
      if (col === 0) y += pitch;
      continue;
    }
    if (x > 0 && x + c.w > width) {
      x = 0;
      y += pitch;
    }
    spots.push({ x, y });
    x += c.w + gx;
  }
  const h = list.length ? (spots[spots.length - 1] as { y: number }).y + o.size : 0;
  return { h, paint: (ctx, ox, oy) => list.forEach((c, i) => c.paint(ctx, ox + (spots[i] as { x: number }).x, oy + (spots[i] as { y: number }).y)) };
}

/** Name, headline and contact details as one block, for the coloured bands. */
function headOf(e: Env, k: Kit, width: number, o: { name: number; line: number; text: string; icon: string }): { h: number; paint(ctx: Ctx, x: number, y: number, nameColor: string, lineColor: string): void } {
  const name = nameBlock(e, o.name, width, { tracking: 0.12 });
  const text = clean(e.data.headline);
  const line = text ? words(k, text, o.line, { weight: 500, maxWidth: width, maxLines: 2, tracking: hasHan(text) ? 0.05 : 0 }) : null;
  const c = contacts(k, e, width, { size: 3.3, color: o.text, iconColor: o.icon, columns: 2, pitch: 6.2 });
  return {
    h: name.h + (line ? 4.2 + line.h : 0) + (c.h ? 6.6 + c.h : 0),
    paint(ctx, x, y, nameColor, lineColor) {
      let cy = put(ctx, name, x, y, nameColor, { anchor: "left" });
      if (line) cy = put(ctx, line, x, cy + 4.2, lineColor, { anchor: "left" });
      c.paint(ctx, x, cy + 6.6);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Classic: navy, serif titles, one column
// ---------------------------------------------------------------------------------------------

const classic: Design = (e) => {
  const accent = e.accent ?? "#1C3A6B";
  const left = 19;
  const width = e.page.widthMm - left * 2;
  const f: Flow = {
    top: 17,
    topNext: 19,
    bottom: 16,
    left,
    make: (k) => {
      const q = kit(e, k, { accent: inkable(accent), head: e.lang === "en" ? "book" : "sans" });
      const pw = 26;
      const ph = 34.7;
      const w = width - (e.photo ? pw + 9 : 0);
      const name = nameBlock(e, 11.4, w, { face: e.lang === "en" ? "book" : "serif", tracking: 0.14 });
      const line = clean(e.data.headline) ? words(q, clean(e.data.headline), 4.35, { weight: 500, maxWidth: w, maxLines: 2, tracking: hasHan(clean(e.data.headline)) ? 0.04 : 0 }) : null;
      const c = contacts(q, e, w, { size: 3.3 * k, color: TEXT, iconColor: q.accent, columns: 2, pitch: 6.3 });
      const h = Math.max(name.h + (line ? 4.4 + line.h : 0) + 6.4 + c.h, e.photo ? ph : 0);
      const head = box(
        h + 7,
        0,
        (ctx, x, y) => {
          put(ctx, name, x, y - 0.4, q.ink, { anchor: "left" });
          if (line) put(ctx, line, x, y + name.h + 4.4, q.accent, { anchor: "left" });
          c.paint(ctx, x, y + h - c.h - (e.photo ? 0.6 : 0));
          if (e.photo) {
            const b = { x: x + width - pw, y, w: pw, h: ph };
            portraitIn(ctx, e.photo, b, 0.8);
            strokeBox(ctx, b, "rgba(16,24,40,0.2)", 0.2, 0.8);
          }
          fillBox(ctx, { x, y: y + h + 6.2, w: width, h: 0.8 }, accent);
        },
        { keep: true },
      );
      return [
        head,
        ...inPairs(sectionsOf(e.data, e.lang, ["summary", "experience", "projects", "education", "skills", "languages", "awards", "certificates", "interests"]), width, 9, 7, 6.6, (s, w, before) => {
          const t = words(q, s.title, 4.7, { face: e.lang === "en" ? "book" : "serif", weight: 700, tracking: hasHan(s.title) ? 0.12 : 0.01 });
          return [
            box(
              t.h,
              before,
              (ctx, x, y) => {
                put(ctx, t, x, y, q.accent, { anchor: "left" });
                fillBox(ctx, { x: x + t.w + 3.6, y: y + t.h / 2 - 0.12, w: w - t.w - 3.6, h: 0.26 }, alpha(accent, 0.36));
              },
              { keep: true },
            ),
            ...content(q, s, w, { first: 3.7, gap: 4.9, entry: { dates: "right", joined: true }, dated: "right" }),
          ];
        }),
      ];
    },
  };
  return pages([{ f, columns: flow(e, f) }], (ctx, i, n) => footer(ctx, e, i, n, e.page.widthMm / 2, "center"));
};

// ---------------------------------------------------------------------------------------------
// Two columns: the person on the left, the work on the right
// ---------------------------------------------------------------------------------------------

const twoColumn: Design = (e) => {
  const accent = e.accent ?? "#C9973F";
  const navy = e.accent ? darken(e.accent, 0.62) : "#202C47";
  const sideW = 68;
  const pad = 10;
  const inner = sideW - pad * 2;
  const order: readonly ResumeSectionId[] = ["summary", "experience", "projects", "education", "publications", "sections", "skills", "languages", "awards", "certificates", "interests"];
  const all = sectionsOf(e.data, e.lang, order);
  const small = (s: Section): boolean => ["skills", "languages", "certificates", "interests", "awards"].includes(s.id);
  const side: Flow = {
    top: 17,
    topNext: 19,
    bottom: 16,
    left: pad,
    spread: 1.5,
    make: (k) => {
      const q = kit(e, k, { accent, ink: "#FFFFFF", text: "rgba(255,255,255,0.86)", soft: "rgba(255,255,255,0.62)", size: (e.lang === "en" ? 3.15 : 3.3) * k });
      const heading = (t: string, before: number): Item => {
        const b = words(q, t, 4.1, { weight: 700, tracking: hasHan(t) ? 0.12 : 0.02 });
        return box(
          b.h + 2.6,
          before,
          (ctx, x, y) => {
            put(ctx, b, x, y, "#FFFFFF", { anchor: "left" });
            fillBox(ctx, { x, y: y + b.h + 2, w: inner, h: 0.18 }, "rgba(255,255,255,0.22)");
            fillBox(ctx, { x, y: y + b.h + 1.8, w: 9, h: 0.6 }, accent);
          },
          { keep: true },
        );
      };
      const items: Item[] = [];
      if (e.photo) {
        const photo = e.photo;
        const d = 38;
        items.push(
          box(d, 0, (ctx, x, y) => {
            disc(ctx, x + inner / 2, y + d / 2, d / 2 + 1.5, "rgba(255,255,255,0.14)");
            portraitIn(ctx, photo, { x: x + (inner - d) / 2, y, w: d, h: d }, "round");
            ring(ctx, x + inner / 2, y + d / 2, d / 2, "#FFFFFF", 0.7);
          }),
        );
      }
      const lines = contactOf(e.data, e.lang);
      const facts = factsOf(e.data);
      if (lines.length || facts.length) {
        items.push(heading(CONTACT[e.lang], items.length ? 10 : 0));
        lines.forEach((c, i) => {
          const l = contactLine(q, c.icon, c.value, inner, { size: q.size, color: q.text, iconColor: accent });
          items.push(box(l.h, i ? 2.9 : 3.6, (ctx, x, y) => l.paint(ctx, x, y)));
        });
        if (facts.length) items.push(...pairItems({ ...q, ink: q.soft }, facts.map((v) => ({ name: v.label, more: v.value })), inner, lines.length ? 4 : 3.6));
      }
      for (const s of all.filter(small)) {
        items.push(heading(s.title, 8.6));
        if (s.skills) {
          s.skills.forEach((v, i) => {
            const n = words(q, v.name, q.size, { weight: 600, maxWidth: inner });
            const lv = level(v.level);
            const m = clean(v.items) ? rich(clean(v.items), { face: "sans", size: q.size * 0.9, lang: e.lang, color: q.soft, lineHeight: 1.45, maxWidth: inner }) : null;
            const h = n.h + (lv ? 3.1 : 0) + (m ? 2 + m.h : 0);
            items.push(
              box(h, i ? 4 : 3.8, (ctx, x, y) => {
                put(ctx, n, x, y, q.ink, { anchor: "left" });
                let cy = y + n.h;
                if (lv) {
                  levelBar(ctx, x, cy + 1.8, inner, 1.3, lv, accent, "rgba(255,255,255,0.17)");
                  cy += 3.1;
                }
                m?.paint(ctx, x, cy + 2);
              }),
            );
          });
        } else if (s.languages) {
          s.languages.forEach((v, i) => {
            const n = words(q, v.name, q.size, { weight: 600, maxWidth: inner * 0.5 });
            const m = clean(v.level) ? words(q, clean(v.level), q.size * 0.95, { maxWidth: inner - n.w - 3, align: "right" }) : null;
            items.push(
              box(Math.max(n.h, m?.h ?? 0), i ? 2.7 : 3.8, (ctx, x, y) => {
                put(ctx, n, x, y, q.ink, { anchor: "left" });
                if (m) put(ctx, m, x + inner, y + 0.05, q.soft, { anchor: "right" });
              }),
            );
          });
        } else if (s.dated) {
          s.dated.forEach((v, i) => {
            const b = rich([{ text: clean(v.title), color: q.ink, weight: 500 }], { face: "sans", size: q.size, lang: e.lang, color: q.ink, lineHeight: 1.45, maxWidth: inner });
            const m = [clean(v.org), clean(v.date)].filter(Boolean).join(" · ");
            const mb = m ? words(q, m, q.size * 0.9, { maxWidth: inner }) : null;
            items.push(
              box(b.h + (mb ? 1.6 + mb.h : 0), i ? 3.2 : 3.8, (ctx, x, y) => {
                b.paint(ctx, x, y);
                if (mb) put(ctx, mb, x, y + b.h + 1.6, q.soft, { anchor: "left" });
              }),
            );
          });
        } else if (s.text) items.push(running(q, s.text, inner, { before: 3.8 }));
      }
      return items;
    },
  };
  const x0 = sideW + 12;
  const width = e.page.widthMm - x0 - 15;
  const main: Flow = {
    top: 19,
    topNext: 19,
    bottom: 16,
    left: x0,
    make: (k) => {
      const q = kit(e, k, { accent: inkable(accent, 4.2), ink: navy });
      const name = nameBlock(e, 12.4, width, { tracking: 0.12 });
      const line = clean(e.data.headline) ? words(q, clean(e.data.headline), 4.6, { weight: 500, maxWidth: width, maxLines: 2, tracking: hasHan(clean(e.data.headline)) ? 0.06 : 0.005 }) : null;
      return [
        box(name.h + (line ? 4.6 + line.h : 0) + 1.5, 0, (ctx, x, y) => {
          put(ctx, name, x, y - 0.4, navy, { anchor: "left" });
          if (line) put(ctx, line, x, y + name.h + 4.6, q.accent, { anchor: "left" });
        }),
        ...all
          .filter((s) => !small(s))
          .flatMap((s) => {
            const t = words(q, s.title, 4.9, { weight: 700, tracking: hasHan(s.title) ? 0.08 : 0 });
            const d = 7;
            return [
              box(
                d,
                7.8,
                (ctx, x, y) => {
                  disc(ctx, x + d / 2, y + d / 2, d / 2, navy);
                  icon(ctx, ICON[s.id], x + d / 2 - 2.1, y + d / 2 - 2.1, 4.2, "#FFFFFF", { weight: 1.9 });
                  put(ctx, t, x + d + 2.8, y + (d - t.h) / 2, navy, { anchor: "left" });
                  fillBox(ctx, { x: x + d + 2.8 + t.w + 3.4, y: y + d / 2 - 0.12, w: Math.max(0, width - d - t.w - 6.2), h: 0.24 }, "#D5DAE3");
                },
                { keep: true },
              ),
              ...content(q, s, width, { first: 3.6, gap: 5, entry: { dates: "right" }, dated: "right" }),
            ];
          }),
      ];
    },
  };
  return pages([{ f: side, columns: flow(e, side) }, { f: main, columns: flow(e, main) }], (ctx, i, n) => {
    fillBox(ctx, { x: 0, y: 0, w: sideW, h: e.page.heightMm }, linear(ctx, 0, 0, 0, e.page.heightMm, [[0, lighten(navy, 0.05)], [1, darken(navy, 0.12)]]));
    footer(ctx, e, i, n, e.page.widthMm - 15, "right");
  });
};

// ---------------------------------------------------------------------------------------------
// Timeline: one line from the first job to the last skill
// ---------------------------------------------------------------------------------------------

const timeline: Design = (e) => {
  const accent = e.accent ?? "#0E7C74";
  const tint = mix(accent, "#ffffff", 0.91);
  const line = 47;
  const left = line + 8;
  const width = e.page.widthMm - left - 16;
  const probe = kit(e, 1, { accent: inkable(accent) });
  const pw = 29;
  const ph = 38;
  const headX = 17;
  const top = headOf(e, probe, e.page.widthMm - headX - 17 - (e.photo ? pw + 10 : 0), { name: 12, line: 4.5, text: TEXT, icon: accent });
  const band = Math.max(48, top.h + 21, e.photo ? ph + 15 : 0);
  const f: Flow = {
    top: band + 9,
    topNext: 20,
    bottom: 16,
    left,
    make: (k) => {
      const q = { ...kit(e, k, { accent: inkable(accent) }) };
      const secs = sectionsOf(e.data, e.lang, ["summary", "experience", "projects", "education", "publications", "sections", "skills", "languages", "awards", "certificates", "interests"]);
      const items = inPairs(secs, width, 8, 7.4, 0, (s, w, before) => {
        const t = words(q, s.title, 4.8, { weight: 700, tracking: hasHan(s.title) ? 0.08 : 0 });
        const d = 7.4;
        const head = box(
          d,
          before,
          (ctx, x, y) => {
            // The right one of a pair has no line to sit on: its icon stands before the title.
            const own = x > left + 1;
            const cx = own ? x + d / 2 : x - left + line;
            if (!own) disc(ctx, cx, y + d / 2, d / 2 + 1.1, "#ffffff");
            disc(ctx, cx, y + d / 2, d / 2, accent);
            icon(ctx, ICON[s.id], cx - 2.15, y + d / 2 - 2.15, 4.3, readable("#ffffff", accent, 3), { weight: 1.9 });
            put(ctx, t, own ? x + d + 2.4 : x, y + (d - t.h) / 2, q.ink, { anchor: "left" });
          },
          { keep: true },
        );
        const node = (ctx: Ctx, x: number, y: number): void => {
          const cx = x - left + line;
          const cy = y + q.size * 0.56;
          disc(ctx, cx, cy, 1.75, "#ffffff");
          ring(ctx, cx, cy, 1.25, accent, 0.7);
        };
        return [
          head,
          ...content(q, s, w, {
            first: 3.2,
            gap: 4.8,
            entry: { dates: "aside", joined: true },
            dated: "right",
            margin: (ctx, entry, x, y, kk) => {
              node(ctx, x, y);
              const p = period(entry, e.lang);
              if (!p) return;
              // "2021.07 – 至今" on two lines when the margin is too narrow.
              const one = words(kk, p, kk.size * 0.95, { face: "sans", weight: 500 });
              const room = line - 6 - 9;
              if (one.w <= room) {
                put(ctx, one, x - left + line - 5.2, y + kk.size * 0.08, kk.accent, { anchor: "right" });
                return;
              }
              const [a, b] = p.split(" – ");
              const top = words(kk, `${a} –`, kk.size * 0.95, { face: "sans", weight: 500, maxWidth: room, maxLines: 1, breaks: "fill" });
              put(ctx, top, x - left + line - 5.2, y + kk.size * 0.08, kk.accent, { anchor: "right" });
              if (b) put(ctx, words(kk, b, kk.size * 0.95, { face: "sans", weight: 500, maxWidth: room, maxLines: 1, breaks: "fill" }), x - left + line - 5.2, y + kk.size * 1.55, kk.accent, { anchor: "right" });
            },
          }),
        ];
      });
      // The line itself runs behind everything, over the gaps too.
      return items.map((it, i) =>
        beside(it, (ctx, x, y, gap, h) => {
          const from = i === 0 ? y + 3.7 : y - gap;
          fillBox(ctx, { x: x - left + line - 0.2, y: from, w: 0.4, h: y + h - from }, mix(accent, "#ffffff", 0.62));
        }),
      );
    },
  };
  const columns = flow(e, f);
  return pages([{ f, columns }], (ctx, i, n) => {
    if (i === 0) {
      fillBox(ctx, { x: 0, y: 0, w: e.page.widthMm, h: band }, tint);
      fillBox(ctx, { x: 0, y: 0, w: 5, h: band }, accent);
      top.paint(ctx, headX, (band - top.h) / 2, INK, probe.accent);
      if (e.photo) {
        const b = { x: e.page.widthMm - 17 - pw, y: (band - ph) / 2, w: pw, h: ph };
        fillBox(ctx, { x: b.x - 1.2, y: b.y - 1.2, w: b.w + 2.4, h: b.h + 2.4 }, "#ffffff", 3.4);
        portraitIn(ctx, e.photo, b, 2.4);
      }
    }
    footer(ctx, e, i, n, e.page.widthMm - 17, "right");
  });
};

// ---------------------------------------------------------------------------------------------
// Minimal: labels in the margin, hairlines, nothing else
// ---------------------------------------------------------------------------------------------

const minimal: Design = (e) => {
  const accent = e.accent ? inkable(e.accent) : INK;
  const left = 25;
  const col = 37;
  const width = e.page.widthMm - left * 2;
  const w = width - col;
  const f: Flow = {
    top: 27,
    topNext: 24,
    bottom: 19,
    left,
    spread: 1.75,
    make: (k) => {
      const q = kit(e, k, { accent: "#98A1B0", ink: INK, text: "#3A4250" });
      const pw = 23;
      const ph = 30;
      const room = width - (e.photo ? pw + 8 : 0);
      const name = nameBlock(e, 12.6, room, { weight: 300, tracking: 0.2 });
      const line = clean(e.data.headline) ? words(q, clean(e.data.headline), 4, { maxWidth: room, maxLines: 2, tracking: hasHan(clean(e.data.headline)) ? 0.12 : 0.02 }) : null;
      const c = [...contactOf(e.data, e.lang).map((v) => v.value), ...factsOf(e.data).map((v) => `${v.label} ${v.value}`.trim())];
      const contact = c.length ? inlineList(q, c, room, { size: 3.2 * k, color: q.soft, mark: "/", markColor: "#B4BBC7", gap: 2.4, pitch: 5.6 * k }) : null;
      const h = Math.max(name.h + (line ? 5.6 + line.h : 0) + (contact ? 6.8 + contact.h : 0), e.photo ? ph : 0);
      return [
        box(h + 4, 0, (ctx, x, y) => {
          let cy = put(ctx, name, x - 0.3, y - 0.6, INK, { anchor: "left" });
          if (line) cy = put(ctx, line, x, cy + 5.6, e.accent ? accent : SOFT, { anchor: "left" });
          contact?.paint(ctx, x, cy + 6.8);
          if (e.photo) portraitIn(ctx, e.photo, { x: x + width - pw, y, w: pw, h: ph }, 0);
        }),
        ...sectionsOf(e.data, e.lang, ["summary", "experience", "projects", "education", "skills", "languages", "awards", "certificates", "interests"]).flatMap((s) => {
          const t = words(q, e.lang === "en" ? s.title.toUpperCase() : s.title, e.lang === "en" ? 2.75 : 3.3, { weight: 600, tracking: e.lang === "en" ? 0.14 : 0.16, maxWidth: col - 5 });
          const list = content(q, s, w, { first: 8.6, gap: 4.9, entry: { dates: "right", orgColor: q.text, orgWeight: 400, bullet: "dash" }, dated: "right" });
          return list.map((it, i) => {
            const moved: Item = { ...it, paint: (ctx, x, y, gap) => it.paint(ctx, x + col, y, gap), ...(it.split ? { split: (r: number) => shifted(it, r, col) } : {}) };
            // Label and hairline belong to the first line of the section.
            return i
              ? moved
              : aside(moved, (ctx, x, y, gap) => {
                  if (gap > 0) fillBox(ctx, { x, y: y - gap / 2 - 0.09, w: width, h: 0.18 }, "#D9DDE4");
                  put(ctx, t, x, y + (e.lang === "en" ? 0.35 : 0.1), accent, { anchor: "left" });
                });
          });
        }),
      ];
    },
  };
  return pages([{ f, columns: flow(e, f) }], (ctx, i, n) => footer(ctx, e, i, n, e.page.widthMm - left, "right"));
};
function shifted(it: Item, room: number, dx: number): readonly [Item, Item] | null {
  const parts = it.split?.(room);
  if (!parts) return null;
  const move = (p: Item): Item => ({ ...p, paint: (ctx, x, y, gap) => p.paint(ctx, x + dx, y, gap), ...(p.split ? { split: (r: number) => shifted(p, r, dx) } : {}) });
  return [move(parts[0]), move(parts[1])];
}

// ---------------------------------------------------------------------------------------------
// Academic: a curriculum vitae in a serif face
// ---------------------------------------------------------------------------------------------

const academic: Design = (e) => {
  const accent = e.accent ?? "#7B2334";
  const left = 23;
  const col = 31;
  const width = e.page.widthMm - left * 2;
  const w = width - col;
  const face: Face = e.lang === "en" ? "book" : "serif";
  const f: Flow = {
    top: 22,
    topNext: 21,
    bottom: 18,
    left,
    make: (k) => {
      const q = kit(e, k, { accent: inkable(accent), body: face, head: face, text: "#262B33", size: (e.lang === "en" ? 3.6 : 3.7) * k, lineHeight: e.lang === "en" ? 1.46 : 1.64 });
      const pw = 24;
      const ph = 32;
      const room = width - (e.photo ? pw + 8 : 0);
      const centred = !e.photo;
      const a = centred ? "center" : "left";
      const name = nameBlock(e, 10.6, room, { face, tracking: 0.16, align: a });
      const line = clean(e.data.headline) ? words(q, clean(e.data.headline), 4.4, { maxWidth: room, maxLines: 2, align: a, italic: !hasHan(clean(e.data.headline)), tracking: hasHan(clean(e.data.headline)) ? 0.05 : 0 }) : null;
      const c = [...contactOf(e.data, e.lang).map((v) => v.value), ...factsOf(e.data).map((v) => `${v.label} ${v.value}`.trim())];
      const contact = c.length ? inlineList(q, c, room, { size: 3.5 * k, color: q.soft, mark: "·", markColor: accent, gap: 1.7, pitch: 5.8 * k, face, align: a }) : null;
      const h = Math.max(name.h + (line ? 4.6 + line.h : 0) + (contact ? 5.4 + contact.h : 0), e.photo ? ph : 0);
      return [
        box(h + 6.4, 0, (ctx, x, y) => {
          const cx = centred ? x + width / 2 : x;
          let cy = put(ctx, name, cx, y, INK, { anchor: a });
          if (line) cy = put(ctx, line, cx, cy + 4.6, q.accent, { anchor: a });
          contact?.paint(ctx, centred ? x + (width - room) / 2 : x, e.photo ? Math.max(cy + 5.4, y + ph - contact.h) : cy + 5.4);
          if (e.photo) {
            portraitIn(ctx, e.photo, { x: x + width - pw, y, w: pw, h: ph }, 0);
            strokeBox(ctx, { x: x + width - pw - 1.1, y: y - 1.1, w: pw + 2.2, h: ph + 2.2 }, alpha(accent, 0.6), 0.2);
          }
          fillBox(ctx, { x, y: y + h + 5.4, w: width, h: 0.5 }, accent);
          fillBox(ctx, { x, y: y + h + 6.3, w: width, h: 0.16 }, accent);
        }),
        ...sectionsOf(e.data, e.lang, ["summary", "education", "experience", "publications", "projects", "awards", "skills", "languages", "certificates"], { summary: { "zh-Hant": "研究興趣", "zh-Hans": "研究方向", en: "Research interests" }, experience: { "zh-Hant": "學術經歷", "zh-Hans": "学术经历", en: "Appointments" }, projects: { "zh-Hant": "研究計畫", "zh-Hans": "科研项目", en: "Grants" }, awards: { "zh-Hant": "榮譽", "zh-Hans": "荣誉", en: "Honours" } }).flatMap((s, i) => {
          const latin = !hasHan(s.title);
          const t = words(q, latin ? s.title.toUpperCase() : s.title, latin ? 3.75 : 4.5, { weight: 700, tracking: latin ? 0.12 : 0.14 });
          const deep = Boolean(s.entries || s.dated);
          const list = content(q, s, deep ? w : width, {
            first: 3.5,
            gap: 4,
            numbers: true,
            entry: { dates: "aside", orgColor: q.text, orgWeight: 400 },
            margin: (ctx, entry, x, y, kk) => {
              const p = period(entry, e.lang);
              if (p) put(ctx, words(kk, p, kk.size * 0.92, { face, maxWidth: col - 3, maxLines: 2 }), x - col, y + kk.size * 0.09, kk.soft, { anchor: "left" });
            },
          });
          // Awards: the year stands in the same margin as the dates.
          const years = s.dated?.map((d) => (clean(d.date) ? words(q, clean(d.date), q.size * 0.92, { face, maxWidth: col - 3, maxLines: 1 }) : null));
          const bare = s.dated ? datedItems({ ...q }, s.dated.map(({ date: _d, ...d }) => d), w, 3.5, "right").map((it, n) => aside(it, (ctx, x, y) => years?.[n] && put(ctx, years[n] as TypeBlock, x - col, y + q.size * 0.09, q.soft, { anchor: "left" }))) : null;
          return [
            box(
              t.h + 1.9,
              i ? 6.6 : 6,
              (ctx, x, y) => {
                put(ctx, t, x, y, q.accent, { anchor: "left" });
                fillBox(ctx, { x, y: y + t.h + 1.75, w: width, h: 0.16 }, alpha(accent, 0.5));
              },
              { keep: true },
            ),
            ...(bare ?? list).map((it): Item => (deep ? { ...it, paint: (ctx, x, y, gap) => it.paint(ctx, x + col, y, gap), ...(it.split ? { split: (r: number) => shifted(it, r, col) } : {}) } : it)),
          ];
        }),
      ];
    },
  };
  return pages([{ f, columns: flow(e, f) }], (ctx, i, n) => footer(ctx, e, i, n, e.page.widthMm / 2, "center"));
};

// ---------------------------------------------------------------------------------------------
// Graduate: fresh green, sections in soft bars
// ---------------------------------------------------------------------------------------------

const graduate: Design = (e) => {
  const accent = e.accent ?? "#119C78";
  const deep = inkable(accent);
  const left = 17;
  const width = e.page.widthMm - left * 2;
  const probe = kit(e, 1, { accent: deep });
  const pw = 29;
  const ph = 38.5;
  const top = headOf(e, probe, width - (e.photo ? pw + 11 : 0), { name: 12, line: 4.35, text: "#ffffff", icon: "rgba(255,255,255,0.86)" });
  const band = Math.max(46, top.h + 20, e.photo ? ph + 14 : 0);
  const f: Flow = {
    top: band + 8.5,
    topNext: 18,
    bottom: 15,
    left,
    spread: 1.5,
    make: (k) => {
      const q = kit(e, k, { accent: deep });
      return inPairs(sectionsOf(e.data, e.lang, ["education", "experience", "projects", "sections", "summary", "skills", "awards", "certificates", "languages", "interests"], { experience: { "zh-Hant": "實習與工作", "zh-Hans": "实习与工作", en: "Internships and work" } }), width, 7, 5.6, 0, (s, w, before) => {
        const t = words(q, s.title, 4.4, { weight: 700, tracking: hasHan(s.title) ? 0.08 : 0 });
        const h = 7.6;
        return [
          box(
            h,
            before,
            (ctx, x, y) => {
              fillBox(ctx, { x, y, w, h }, mix(accent, "#ffffff", 0.9), h / 2);
              disc(ctx, x + h / 2, y + h / 2, h / 2, accent);
              icon(ctx, ICON[s.id], x + h / 2 - 2.2, y + h / 2 - 2.2, 4.4, "#ffffff", { weight: 2 });
              put(ctx, t, x + h + 2.8, y + (h - t.h) / 2, darken(accent, 0.38), { anchor: "left" });
            },
            { keep: true },
          ),
          ...content(q, s, w - 6, { first: 3.4, gap: 4, entry: { dates: "right", joined: true }, skills: "chips", chip: { fill: mix(accent, "#ffffff", 0.88), color: darken(accent, 0.42), radius: 1.6 }, dated: "right" }).map((it): Item => ({ ...it, paint: (ctx, x, y, gap) => it.paint(ctx, x + 3, y, gap), ...(it.split ? { split: (r: number) => shifted(it, r, 3) } : {}) })),
        ];
      });
    },
  };
  return pages([{ f, columns: flow(e, f) }], (ctx, i, n) => {
    if (i === 0) {
      const W = e.page.widthMm;
      fillBox(ctx, { x: 0, y: 0, w: W, h: band }, linear(ctx, 0, 0, W, band, [[0, darken(accent, 0.1)], [1, lighten(accent, 0.16)]]));
      scoped(ctx, () => {
        ctx.beginPath();
        ctx.rect(0, 0, W, band);
        ctx.clip();
        // A few leaves of light.
        for (const [x, y, r, a] of [[W * 0.62, -10, 34, 0.1], [W * 0.99, band + 8, 40, 0.1], [W * 0.47, band + 16, 26, 0.08], [-6, band * 0.2, 22, 0.07]] as const) disc(ctx, x, y, r, `rgba(255,255,255,${a})`);
        for (let d = 0; d < 5; d++) for (let c = 0; c < 9; c++) disc(ctx, W * 0.5 + c * 3.1, 7 + d * 3.1, 0.32, "rgba(255,255,255,0.32)");
      });
      top.paint(ctx, left, (band - top.h) / 2, "#ffffff", "rgba(255,255,255,0.95)");
      if (e.photo) {
        const b = { x: W - left - pw, y: (band - ph) / 2, w: pw, h: ph };
        scoped(ctx, () => {
          shadow(ctx, "rgba(4,40,30,0.35)", 4, 0, 1.2);
          fillBox(ctx, { x: b.x - 1.3, y: b.y - 1.3, w: b.w + 2.6, h: b.h + 2.6 }, "#ffffff", 2.6);
        });
        portraitIn(ctx, e.photo, b, 1.6);
      }
    }
    footer(ctx, e, i, n, e.page.widthMm - left, "right");
  });
};

// ---------------------------------------------------------------------------------------------
// Creative: a poster at the top
// ---------------------------------------------------------------------------------------------

const creative: Design = (e) => {
  const accent = e.accent ?? "#FFC93C";
  const coral = e.accent ? darken(e.accent, 0.35) : "#F0603F";
  const ink = "#16181D";
  const W = e.page.widthMm;
  const band = 78;
  const pw = 64;
  const mainX = 16;
  const mainW = 112;
  const sideX = 142;
  const sideW = W - sideX - 14;
  const all = sectionsOf(e.data, e.lang, ["summary", "experience", "projects", "education", "publications", "sections", "skills", "languages", "awards", "certificates", "interests"]);
  const small = (s: Section): boolean => ["skills", "languages", "certificates", "interests", "awards"].includes(s.id);
  const heading = (q: Kit, t: string, before: number, width: number): Item => {
    const b = words(q, t, 5.3, { weight: 800, tracking: hasHan(t) ? 0.06 : -0.005, maxWidth: width });
    return box(
      b.h + 0.6,
      before,
      (ctx, x, y) => {
        // A stroke of a marker under the lower half of the words.
        at(ctx, x - 1, y + b.h * 0.52, { rotate: -0.008 }, () => fillBox(ctx, { x: 0, y: 0, w: b.w + 2.6, h: b.h * 0.56 }, accent, 0.5));
        put(ctx, b, x, y, ink, { anchor: "left" });
      },
      { keep: true },
    );
  };
  const main: Flow = {
    top: band + 11,
    topNext: 19,
    bottom: 15,
    left: mainX,
    make: (k) => {
      const q = kit(e, k, { accent: coral, ink });
      return all.filter((s) => !small(s)).flatMap((s, i) => [heading(q, s.title, i ? 7.6 : 0, mainW), ...content(q, s, mainW, { first: 3.9, gap: 4.8, entry: { dates: "right", bullet: "square", orgColor: inkable(coral, 4) }, dated: "right" })]);
    },
  };
  const side: Flow = {
    top: band + 11,
    topNext: 19,
    bottom: 15,
    left: sideX,
    spread: 1.45,
    make: (k) => {
      const q = kit(e, k, { accent: coral, ink, size: (e.lang === "en" ? 3.2 : 3.35) * k });
      const items: Item[] = [];
      const lines = contactOf(e.data, e.lang);
      if (lines.length) {
        items.push(heading(q, CONTACT[e.lang], 0, sideW));
        lines.forEach((c, i) => {
          const l = contactLine(q, c.icon, c.value, sideW, { size: q.size, color: q.text, iconColor: coral });
          items.push(box(l.h, i ? 2.8 : 4.2, (ctx, x, y) => l.paint(ctx, x, y)));
        });
        const facts = factsOf(e.data);
        if (facts.length) items.push(...pairItems({ ...q, ink: q.soft }, facts.map((v) => ({ name: v.label, more: v.value })), sideW, 3.4));
      }
      for (const s of all.filter(small)) {
        items.push(heading(q, s.title, items.length ? 8.2 : 0, sideW));
        if (s.skills) {
          s.skills.forEach((v, i) => {
            const lv = level(v.level);
            const n = words(q, v.name, q.size * 1.04, { weight: 700, maxWidth: sideW - (lv ? 17 : 0) });
            const m = clean(v.items) ? rich(clean(v.items), { face: "sans", size: q.size * 0.92, lang: e.lang, color: q.soft, lineHeight: 1.48, maxWidth: sideW }) : null;
            items.push(
              box(n.h + (m ? 1.9 + m.h : 0), i ? 3.7 : 4.2, (ctx, x, y) => {
                put(ctx, n, x, y, ink, { anchor: "left" });
                if (lv) levelDots(ctx, x + sideW, y + n.size * 0.52, 1.15, lv, ink, "#DDE1E8");
                m?.paint(ctx, x, y + n.h + 1.9);
              }),
            );
          });
        } else if (s.languages) items.push(...pairItems(q, s.languages.map((v) => ({ name: v.name, more: v.level })), sideW, 4.2));
        else if (s.dated)
          s.dated.forEach((v, i) => {
            const b = rich([{ text: clean(v.title), weight: 600, color: ink }], { face: "sans", size: q.size, lang: e.lang, color: ink, lineHeight: 1.45, maxWidth: sideW });
            const m = [clean(v.org), clean(v.date)].filter(Boolean).join(" · ");
            const mb = m ? words(q, m, q.size * 0.92, { maxWidth: sideW }) : null;
            items.push(
              box(b.h + (mb ? 1.5 + mb.h : 0), i ? 3.2 : 4.2, (ctx, x, y) => {
                b.paint(ctx, x, y);
                if (mb) put(ctx, mb, x, y + b.h + 1.5, q.soft, { anchor: "left" });
              }),
            );
          });
        else if (s.text) items.push(running(q, s.text, sideW, { before: 4.2 }));
      }
      return items;
    },
  };
  const top = (ctx: Ctx): void => {
    const on = readable(ink, accent, 7);
    fillBox(ctx, { x: 0, y: 0, w: W, h: band }, accent);
    scoped(ctx, () => {
      ctx.beginPath();
      ctx.rect(0, 0, W, band);
      ctx.clip();
      if (e.photo) {
        portraitIn(ctx, e.photo, { x: W - pw, y: 0, w: pw, h: band }, 0);
        // A quarter disc bites into the picture.
        ctx.fillStyle = coral;
        ctx.beginPath();
        ctx.moveTo(W - pw, band);
        ctx.arc(W - pw, band, 19, -Math.PI / 2, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        const u = band / 2;
        const x = W - u * 2;
        fillBox(ctx, { x, y: 0, w: u, h: u }, coral);
        fillBox(ctx, { x: x + u, y: u, w: u, h: u }, ink);
        for (const [cx, cy, a, c] of [[x, 0, 0, accent], [x + u, 0, 0, "#ffffff"], [x + u, u * 2, -Math.PI / 2, "#ffffff"], [x + u * 2, u, Math.PI / 2, coral]] as const) {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, u, a, a + Math.PI / 2);
          ctx.closePath();
          ctx.fill();
        }
      }
    });
    const room = W - pw - mainX - 8;
    const name = clean(e.data.name) || " ";
    // "Nora / Chen" stacked fills the poster; Chinese names are short enough for one large line.
    const stacked = !hasHan(name) && name.trim().includes(" ") ? name.trim().replace(/\s+(?=\S+$)/, "\n") : name;
    const n = typeFit(stacked, { face: "sans", size: hasHan(name) ? 27 : 23, weight: 900, lang: e.lang, tracking: hasHan(name) ? 0.04 : -0.025, lineHeight: hasHan(name) ? 1.12 : 0.98, maxWidth: room, maxLines: 2, min: 11, breaks: "fill" });
    const line = clean(e.data.headline) ? words(kit(e, 1, { accent: ink }), clean(e.data.headline), 4.5, { weight: 600, maxWidth: room - 8, maxLines: 2, tracking: hasHan(clean(e.data.headline)) ? 0.06 : 0 }) : null;
    const total = n.h + (line ? 8 + line.h + 4.6 : 0);
    const y = (band - total) / 2;
    put(ctx, n, mainX - n.size * 0.03, y, on, { anchor: "left" });
    if (line) {
      const ly = y + n.h + 8;
      fillBox(ctx, { x: mainX, y: ly, w: line.w + 8, h: line.h + 4.6 }, ink);
      put(ctx, line, mainX + 4, ly + 2.3, accent, { anchor: "left" });
    }
  };
  return pages([{ f: main, columns: flow(e, main) }, { f: side, columns: flow(e, side) }], (ctx, i, n) => {
    if (i === 0) top(ctx);
    else fillBox(ctx, { x: 0, y: 0, w: W, h: 5 }, accent);
    footer(ctx, e, i, n, W - 14, "right");
  });
};

// ---------------------------------------------------------------------------------------------
// European format: labels in a blue margin, the facts beside them
// ---------------------------------------------------------------------------------------------

const europass: Design = (e) => {
  const blue = e.accent ?? "#0F4C9C";
  const line = 61;
  const left = line + 6;
  const width = e.page.widthMm - left - 16;
  const labelX = line - 5.5;
  const labelW = labelX - 13;
  const f: Flow = {
    top: 16,
    topNext: 18,
    bottom: 17,
    left,
    make: (k) => {
      const q = kit(e, k, { accent: inkable(blue), ink: "#1B2A41" });
      const upper = (t: string): string => (hasHan(t) ? t : t.toUpperCase());
      const label = (t: string): TypeBlock => words(q, upper(t), hasHan(t) ? 3.75 : 3.05, { weight: 700, maxWidth: labelW, align: "right", tracking: hasHan(t) ? 0.08 : 0.05 });
      const name = nameBlock(e, 9.6, width, { weight: 600, tracking: 0.1 });
      const lines = [...contactOf(e.data, e.lang)].map((c) => contactLine(q, c.icon, c.value, width / 2 - 3, { size: 3.4 * k, color: q.text, iconColor: q.accent }));
      const facts = factsOf(e.data);
      const factText = facts.length ? rich(facts.flatMap((v, i) => [...(i ? [{ text: "   |   ", color: "#B4BFD0" }] : []), { text: `${v.label}${e.lang === "en" ? ": " : "："}`, color: q.soft }, { text: v.value, weight: 600 }]), { face: "sans", size: 3.4 * k, lang: e.lang, color: q.text, lineHeight: 1.6, maxWidth: width }) : null;
      const rows = Math.ceil(lines.length / 2);
      const ph = 36;
      const pw = 27;
      const h0 = name.h + (rows ? 6 + rows * 6.3 - 2.9 : 0) + (factText ? 3.6 + factText.h : 0);
      const personal = label(PERSONAL[e.lang]);
      const head = box(Math.max(h0, e.photo ? name.h + 5 + ph : 0), 0, (ctx, x, y) => {
        put(ctx, personal, x - left + labelX, y + name.h - personal.h - 0.6, q.accent, { anchor: "right" });
        put(ctx, name, x, y, q.accent, { anchor: "left" });
        let cy = y + name.h + 6;
        lines.forEach((l, i) => l.paint(ctx, x + (i % 2) * (width / 2), cy + Math.floor(i / 2) * 6.3));
        cy += rows * 6.3 - 2.9;
        factText?.paint(ctx, x, cy + 3.6);
        if (e.photo) {
          const b = { x: x - left + labelX - pw, y: y + name.h + 5, w: pw, h: ph };
          portraitIn(ctx, e.photo, b, 0.6);
          strokeBox(ctx, b, "rgba(16,24,40,0.18)", 0.2, 0.6);
        }
      });
      const all = sectionsOf(e.data, e.lang, ["summary", "experience", "education", "projects", "publications", "sections", "languages", "skills", "awards", "certificates", "interests"]);
      const skills = all.filter((s) => s.languages || s.skills);
      const other = all.filter((s) => s.dated || (s.text !== undefined && s.id !== "summary"));
      const heading = (title: string): Item => {
        const t = label(title);
        return box(
          Math.max(t.h, 3),
          7.4,
          (ctx, x, y) => {
            put(ctx, t, x - left + labelX, y, q.accent, { anchor: "right" });
            fillBox(ctx, { x, y: y + t.size / 2 - 0.75, w: 5.5, h: 1.5 }, blue);
            fillBox(ctx, { x: x + 5.5, y: y + t.size / 2 - 0.13, w: width - 5.5, h: 0.26 }, mix(blue, "#ffffff", 0.45));
          },
          { keep: true },
        );
      };
      const small = (t: string): TypeBlock => words(q, t, q.size * 0.97, { maxWidth: labelW, align: "right", lineHeight: 1.3 });
      /** Short sections and single skills: the label in the margin, the facts beside it. */
      const labelled = (s: Section, before: number, strong = false): Item[] => {
        if (s.skills)
          return s.skills.map((v, i) => {
            const n = small(v.name);
            const text = clean(v.items) ? rich(clean(v.items), { face: "sans", size: q.size, lang: e.lang, color: q.text, lineHeight: q.lineHeight, maxWidth: width }) : null;
            return box(Math.max(n.h, text?.h ?? 0), i ? 2.6 : before, (ctx, x, y) => {
              put(ctx, n, x - left + labelX, y + 0.05, q.accent, { anchor: "right" });
              text?.paint(ctx, x, y);
            });
          });
        const n = strong ? label(s.title) : small(s.title);
        return content(q, s, width, { first: before, gap: 4, entry: { dates: "aside" }, dated: "right" }).map((it, i) => (i ? it : aside(it, (ctx, x, y) => put(ctx, n, x - left + labelX, y + 0.05, q.accent, { anchor: "right" }))));
      };
      const headline = clean(e.data.headline);
      const parts = /^(.{1,14}?)\s*[：:]\s*(.+)$/s.exec(headline);
      const goal = headline ? words(q, parts ? (parts[2] as string) : headline, 4.6, { weight: 700, maxWidth: width - 8 }) : null;
      const goalLabel = label(parts ? (parts[1] as string) : { "zh-Hant": "應徵職位", "zh-Hans": "求职意向", en: "Position" }[e.lang]);
      const goalItem = goal
        ? box(goal.h + 5.6, 7, (ctx, x, y) => {
            fillBox(ctx, { x: x - left + 13, y, w: e.page.widthMm - 13 - 16, h: goal.h + 5.6 }, mix(blue, "#ffffff", 0.92));
            put(ctx, goalLabel, x - left + labelX, y + (goal.h + 5.6 - goalLabel.h) / 2, q.accent, { anchor: "right" });
            put(ctx, goal, x, y + 2.8, q.ink, { anchor: "left" });
          })
        : null;
      return [
        head,
        ...(goalItem ? [goalItem] : []),
        // The statement stands under the wanted position, as on the official form.
        ...all.filter((s) => s.id === "summary").flatMap((s) => labelled(s, 5.6, true)),
        ...all.filter((s) => s.entries || s.papers).flatMap((s) => {
          const list = content(q, s, width, {
            first: 3.8,
            gap: 4.8,
            entry: { dates: "aside", titleColor: q.accent, orgColor: q.ink, joined: true },
            margin: (ctx, entry, x, y, kk) => {
              const p = period(entry, e.lang);
              if (p) put(ctx, words(kk, p, kk.size * 0.95, { face: "sans", maxWidth: labelW, maxLines: 2, align: "right" }), x - left + labelX, y + kk.size * 0.09, kk.accent, { anchor: "right" });
            },
          });
          return [heading(s.title), ...list];
        }),
        ...(skills.length ? [heading({ "zh-Hant": "個人技能", "zh-Hans": "个人技能", en: "Personal skills" }[e.lang]), ...skills.flatMap((s, i) => labelled(s, i ? 3.4 : 3.8))] : []),
        ...(other.length ? [heading({ "zh-Hant": "其他資訊", "zh-Hans": "其他信息", en: "Additional information" }[e.lang]), ...other.flatMap((s, i) => labelled(s, i ? 3.4 : 3.8))] : []),
      ];
    },
  };
  return pages([{ f, columns: flow(e, f) }], (ctx, i, n) => {
    rule(ctx, 13, e.page.heightMm - 13, e.page.widthMm - 16, e.page.heightMm - 13, mix(blue, "#ffffff", 0.55), 0.2);
    const t = words(kit(e, 1, { accent: blue }), `${clean(e.data.name)}   ·   ${i + 1} / ${n}`, 2.75, { face: "sans" });
    put(ctx, t, e.page.widthMm - 16, e.page.heightMm - 10.4, SOFT, { anchor: "right" });
  });
};

export const DESIGNS: Readonly<Record<ResumeId, Design>> = {
  "resume-classic": classic,
  "resume-two-column": twoColumn,
  "resume-timeline": timeline,
  "resume-minimal": minimal,
  "resume-academic": academic,
  "resume-graduate": graduate,
  "resume-creative": creative,
  "resume-europass": europass,
};
