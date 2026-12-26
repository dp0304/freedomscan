/** The fourteen stamps. Every one works with any field missing: rows without content are left out. */
import { code128Modules } from "../code/barcode.ts";
import { alpha, darken, lighten, mix, readable } from "../kit/color.ts";
import { lunarDate, MONTHS_EN, two, weekday } from "../kit/date.ts";
import { at, disc, fillBox, linear, noShadow, ring, roundRect, rule, scoped, shadow, strokeBox } from "../kit/draw.ts";
import { icon } from "../kit/icons.ts";
import { clamp, DEG, TAU } from "../kit/math.ts";
import { hasHan, inkOf, put, type, type TypeBlock, typeFit } from "../kit/type.ts";
import type { Box, Ctx, StampId } from "../types.ts";
import {
  clean,
  clock,
  cornerShade,
  dayMonth,
  type Design,
  dms,
  dotDate,
  type Drawing,
  fit,
  isoDate,
  lift,
  mood,
  onPhoto,
  type Row,
  rowsOf,
  rowTable,
  type Scene,
  stampTime,
  tagged,
  taggedWidth,
  text,
  validCoords,
  weatherName,
  weatherText,
  WORDS,
} from "./common.ts";

const INK = "#101828";
const SOFT = "#667085";
const PAPER = "rgba(255,255,255,0.955)";
const MOOD = { good: "#12805C", todo: "#B54708", bad: "#C4320A" } as const;

const row = (label: string, value: string | undefined, more: Partial<Row> = {}): Row | null => (clean(value) ? { label, value: clean(value), ...more } : null);
const right = (s: Scene): boolean => s.at.endsWith("right");
const track = (t: string, han: number, latin = 0): number => (hasHan(t) ? han : latin);

function clipTo(ctx: Ctx, b: Box, r: number, paint: () => void): void {
  scoped(ctx, () => {
    ctx.beginPath();
    roundRect(ctx, b, r);
    ctx.clip();
    paint();
  });
}

/** A label with a mark: how a check ended. */
interface Chip {
  w: number;
  h: number;
  paint(ctx: Ctx, x: number, y: number): void;
}
function chip(status: string, s: Scene, size: number, o: { solid?: boolean; color?: string } = {}): Chip | null {
  const t = clean(status);
  if (!t) return null;
  const m = mood(t);
  const color = o.color ?? MOOD[m];
  const b = fit(t, size, s.lang, size * 9, 1, { weight: 700, breaks: "fill" });
  const h = size * 1.72;
  const mark = size * 1.02;
  const w = b.w + mark + size * 1.55;
  const solid = o.solid ?? true;
  return {
    w,
    h,
    paint(ctx, x, y) {
      fillBox(ctx, { x, y, w, h }, solid ? color : alpha(color, 0.12), h / 2);
      const fg = solid ? "#ffffff" : color;
      const cx = x + size * 0.52;
      if (solid) disc(ctx, cx + mark / 2, y + h / 2, mark / 2, "rgba(255,255,255,0.24)");
      icon(ctx, m === "good" ? "check" : m === "bad" ? "cross" : "alert", cx + mark * 0.12, y + h / 2 - mark * 0.38, mark * 0.76, fg, { weight: 3.4 });
      put(ctx, b, cx + mark + size * 0.34, y + (h - b.h) / 2, fg, { anchor: "left" });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Site report: hard-hat yellow on navy
// ---------------------------------------------------------------------------------------------

function site(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#FFC42E";
  const navy = "#14223D";
  const w = Math.min(556, s.W - 40);
  const pad = 28;
  const time = text(clock(s.when), 56, lang, { face: "din", weight: 700 });
  const heading = clean(f.title) || WORDS.site[lang];
  const title = typeFit(heading, { face: "sans", size: 38, weight: 700, lang, tracking: track(heading, 0.06), lineHeight: 1.3, maxWidth: w - pad * 2 - time.w - 64, maxLines: 2, maxHeight: 66, min: 22 });
  const date = text(`${isoDate(s.when)}  ${weekday(s.when, lang)}`, 24, lang, { weight: 600 });
  const company = clean(f.company) ? fit(clean(f.company), 24, lang, w - pad * 2 - date.w - 28, 1, { weight: 600, min: 17, breaks: "fill" }) : null;
  const rows = rowTable(
    rowsOf([row(WORDS.project[lang], f.project), row(WORDS.work[lang], f.note, { lines: 5 }), row(WORDS.place[lang], f.place), row(WORDS.weather[lang], weatherText(f)), row(WORDS.author[lang], f.author)], f),
    lang,
    { size: 28, width: w - pad * 2, gap: 15, label: SOFT, value: INK, space: 24 },
  );
  const head = 88;
  const band = 46;
  const body = rows.h ? rows.h + 50 : 0;
  const h = head + band + body;
  const on = readable("#14223D", accent, 5);
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, body ? PAPER : navy, 12));
      clipTo(ctx, { x: 0, y: 0, w, h }, 12, () => {
        fillBox(ctx, { x: 0, y: 0, w, h: head }, navy);
        fillBox(ctx, { x: 0, y: head, w, h: band }, accent);
      });
      icon(ctx, "helmet", pad - 4, head / 2 - 21, 42, accent, { weight: 1.9 });
      put(ctx, title, pad + 48, (head - title.h) / 2, "#ffffff", { anchor: "left" });
      put(ctx, time, w - pad, (head - time.h) / 2 + 2, accent, { anchor: "right" });
      put(ctx, date, pad, head + (band - date.h) / 2, on, { anchor: "left" });
      if (company) put(ctx, company, w - pad, head + (band - company.h) / 2, on, { anchor: "right" });
      rows.paint(ctx, pad, head + band + 25);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Attendance: a two-part time badge, the rest straight on the photo
// ---------------------------------------------------------------------------------------------

function attendance(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#2E5BFF";
  const most = Math.min(720, s.W - 80);
  const heading = clean(f.title) || WORDS.attendance[lang];
  const tag = typeFit(heading, { face: "sans", size: 42, weight: 700, lang, tracking: track(heading, 0.08), lineHeight: 1.3, maxWidth: most * 0.42, maxLines: 2, maxHeight: 74, min: 22 });
  const time = text(clock(s.when), 78, lang, { face: "din", weight: 700, tracking: 0.01 });
  const ph = 100;
  const tagW = tag.w + 48;
  const badge = tagW + time.w + 48;
  const day = [dotDate(s.when), weekday(s.when, lang), weatherText(f)].filter(Boolean).join("  ");
  const who = [clean(f.author), clean(f.company)].filter(Boolean).join(" · ");
  const lines = [
    fit(day, 32, lang, most - 26, 1, { weight: 600, min: 22, breaks: "fill" }),
    ...(clean(f.place) ? [fit(clean(f.place), 32, lang, most - 26, 3, { weight: 600 })] : []),
    ...(who ? [fit(who, 32, lang, most - 26, 2, { weight: 600 })] : []),
  ];
  const gap = 15;
  const below = lines.reduce((a, l) => a + l.h, 0) + gap * (lines.length - 1);
  const w = Math.max(badge, 26 + Math.max(...lines.map((l) => l.w)));
  const h = ph + 28 + below;
  const R = right(s);
  return {
    w,
    h,
    margin: 42,
    bleed: 400,
    paint(ctx, box) {
      cornerShade(ctx, s, { w, h }, box, 0.62);
      const x = R ? w - badge : 0;
      lift(ctx, () => fillBox(ctx, { x, y: 0, w: badge, h: ph }, "#ffffff", 16), 0.3);
      fillBox(ctx, { x, y: 0, w: tagW, h: ph }, accent, [16, 0, 0, 16]);
      put(ctx, tag, x + 24, (ph - tag.h) / 2, readable("#ffffff", accent, 3), { anchor: "left" });
      put(ctx, time, x + tagW + 24, (ph - time.h) / 2 + 3, INK, { anchor: "left" });
      const top = ph + 28;
      onPhoto(ctx, () => {
        fillBox(ctx, { x: R ? w - 7 : 0, y: top + 1, w: 7, h: below - 2 }, "#FFC42E", 3.5);
        let y = top;
        for (const l of lines) y = put(ctx, l, R ? w - 26 : 26, y, "#ffffff", { anchor: R ? "right" : "left" }) + gap;
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Work log: a page of a logbook, the day in the margin
// ---------------------------------------------------------------------------------------------

function worklog(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#2E5BFF";
  const side = 150;
  const pad = 32;
  const most = Math.min(680, s.W - 40) - side - pad * 2;
  const heading = clean(f.title) || WORDS.worklog[lang];
  const own = rowsOf([], f);
  const over = fit(lang === "en" ? heading.toUpperCase() : heading, 22, lang, most, 1, { weight: 700, tracking: track(heading, 0.16, 0.12), breaks: "fill", min: 16 });
  const task = clean(f.project) ? fit(clean(f.project), 38, lang, most, 3, { weight: 700, min: 28 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 28, lang, most, 4, { lineHeight: 1.5, min: 23 }) : null;
  const feet = [
    ...(clean(f.place) ? [["pin", fit(clean(f.place), 24, lang, most - 34, 3, { weight: 500 })] as const] : []),
    ...(clean(f.author) ? [["person", fit(clean(f.author), 24, lang, most - 34, 1, { weight: 500, breaks: "fill" })] as const] : []),
  ];
  const widths = feet.map(([, b]) => taggedWidth(b));
  // As wide as its longest line: an empty half of a card covers photo for nothing.
  const footW = widths.reduce((a, b) => a + b, 0) + 26 * Math.max(0, widths.length - 1);
  const inner = own.length ? most : clamp(Math.max(over.w, task?.w ?? 0, note?.w ?? 0, footW <= most ? footW : Math.max(0, ...widths)) + 12, Math.min(290, most), most);
  const w = side + pad * 2 + inner;
  const rows = rowTable(own, lang, { size: 25, width: inner, gap: 12, label: SOFT, value: INK });
  const oneLine = feet.length < 2 || (widths[0] as number) + (widths[1] as number) + 26 <= inner;
  const footH = feet.length === 0 ? 0 : oneLine ? Math.max(...feet.map(([, b]) => b.h)) : (feet[0]![1].h as number) + 12 + (feet[1]![1].h as number);
  const parts = [over.h, task ? 14 + task.h : 0, note ? 14 + note.h : 0, rows.h ? 18 + rows.h : 0, footH ? 24 + footH : 0];
  const h = Math.max(218, parts.reduce((a, b) => a + b, 0) + 56);
  const day = text(two(s.when.day), 104, lang, { face: "din", weight: 700 });
  const month = text(lang === "en" ? `${(MONTHS_EN[s.when.month - 1] as string).slice(0, 3)}, ${weekday(s.when, lang, "short")}` : `${s.when.month} 月 · ${weekday(s.when, lang, "short")}`, 23, lang, { weight: 600 });
  const time = text(clock(s.when), 27, lang, { face: "din", weight: 700, tracking: 0.03 });
  const fg = readable("#ffffff", accent, 3.4);
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, PAPER, 18));
      fillBox(ctx, { x: 0, y: 0, w: side, h }, linear(ctx, 0, 0, 0, h, [[0, lighten(accent, 0.1)], [1, darken(accent, 0.08)]]), [18, 0, 0, 18]);
      const stack = day.h + 6 + month.h;
      const pill = 44;
      const top = (h - stack - 20 - pill) / 2;
      put(ctx, day, side / 2, top, fg, { anchor: "center" });
      put(ctx, month, side / 2, top + day.h + 6, alpha(fg, 0.92), { anchor: "center" });
      const py = top + stack + 20;
      fillBox(ctx, { x: side / 2 - 47, y: py, w: 94, h: pill }, alpha(fg, 0.2), pill / 2);
      put(ctx, time, side / 2, py + (pill - time.h) / 2 + 1, fg, { anchor: "center" });
      const x = side + pad;
      let y = (h - parts.reduce((a, b) => a + b, 0)) / 2;
      y = put(ctx, over, x, y, readable(accent, "#ffffff"), { anchor: "left" });
      if (task) y = put(ctx, task, x, y + 14, INK, { anchor: "left" });
      if (note) y = put(ctx, note, x, y + 14, "#475467", { anchor: "left" });
      if (rows.h) {
        rows.paint(ctx, x, y + 18);
        y += 18 + rows.h;
      }
      if (footH) {
        fillBox(ctx, { x, y: y + 11, w: inner, h: 1.5 }, "#E4E7EC");
        y += 25;
        let fx = x;
        feet.forEach(([name, b]) => {
          const used = tagged(ctx, name, b, fx, y, SOFT);
          if (oneLine) fx += used + 26;
          else y += b.h + 12;
        });
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Delivery: a parcel label whose bar code can be read from the photo
// ---------------------------------------------------------------------------------------------

function delivery(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#111317";
  const w = Math.min(540, s.W - 40);
  const pad = 26;
  const inner = w - pad * 2;
  const heading = clean(f.title) || WORDS.delivery[lang];
  const status = chip(f.status ?? "", s, 25);
  const title = fit(heading, 34, lang, inner - (status ? status.w + 20 : 0), 1, { weight: 700, tracking: track(heading, 0.06), min: 22 });
  const head = 78;

  const number = clean(f.number);
  const digits = number.replace(/\s+/g, "");
  // Printable ASCII only, and not so long that the bars get too thin to photograph.
  const bars = /^[\x21-\x7e]{4,24}$/.test(digits) ? code128Modules(digits) : "";
  const numberText = number ? typeFit(number, { face: "din", size: 38, weight: 700, lang, tracking: 0.05, maxWidth: inner, maxLines: 1, min: 20, breaks: "fill" }) : null;
  const barH = bars ? 78 : 0;
  const mid = number ? 20 + barH + (bars ? 12 : 0) + (numberText as TypeBlock).h + 18 : 0;

  const place = clean(f.place) ? fit(clean(f.place), 31, lang, inner - 42, 3, { weight: 700, min: 25 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 26, lang, inner - 42, 3, { min: 22 }) : null;
  const rows = rowTable(rowsOf([], f), lang, { size: 25, width: inner, gap: 12, label: SOFT, value: INK });
  const low = (place ? 22 + place.h : 0) + (note ? 13 + note.h : 0) + (rows.h ? 16 + rows.h : 0) + (place || note || rows.h ? 21 : 0);
  const time = text(stampTime(s.when, lang), 24, lang, { weight: 600 });
  const by = clean(f.author) ? fit(clean(f.author), 24, lang, inner - time.w - 30, 1, { weight: 600, min: 17, breaks: "fill" }) : null;
  const foot = 52;
  const h = head + mid + low + foot;
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, "rgba(255,255,255,0.985)", 10));
      fillBox(ctx, { x: 0, y: 0, w, h: head }, accent, [10, 10, 0, 0]);
      put(ctx, title, pad, (head - title.h) / 2, readable("#ffffff", accent, 4), { anchor: "left" });
      status?.paint(ctx, w - pad - status.w, (head - status.h) / 2);
      let y = head;
      if (number) {
        if (bars) {
          const unit = inner / bars.length;
          ctx.fillStyle = "#000000";
          for (let i = 0; i < bars.length; i++) {
            if (bars[i] !== "1") continue;
            let n = 1;
            while (bars[i + n] === "1") n++;
            ctx.fillRect(pad + i * unit, y + 20, n * unit, barH);
            i += n - 1;
          }
        }
        put(ctx, numberText as TypeBlock, w / 2, y + 20 + barH + (bars ? 12 : 0), INK, { anchor: "center" });
        y += mid;
        fillBox(ctx, { x: 0, y: y - 1.25, w, h: 2.5 }, INK);
      }
      if (place) {
        icon(ctx, "pin", pad - 3, y + 22 + (place.size - 33) / 2, 33, INK, { weight: 2.1 });
        y = put(ctx, place, pad + 42, y + 22, INK, { anchor: "left" });
      }
      if (note) y = put(ctx, note, pad + 42, y + (place ? 13 : 22), "#475467", { anchor: "left" });
      if (rows.h) {
        rows.paint(ctx, pad, y + 16);
        y += 16 + rows.h;
      }
      fillBox(ctx, { x: 0, y: h - foot, w, h: foot }, "#EEF1F6", [0, 0, 10, 10]);
      put(ctx, time, pad, h - foot + (foot - time.h) / 2, INK, { anchor: "left" });
      if (by) put(ctx, by, w - pad, h - foot + (foot - by.h) / 2, INK, { anchor: "right" });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Inspection: a check sheet with an ink stamp for the result
// ---------------------------------------------------------------------------------------------

function inspection(s: Scene): Drawing {
  const { f, lang } = s;
  const result = clean(f.status);
  const color = s.accent ?? (result ? MOOD[mood(result)] : "#12805C");
  const w = Math.min(590, s.W - 40);
  const pad = 30;
  const inner = w - pad * 2;
  const r = 74;
  const room = inner - (result ? r * 2 - 4 : 0);
  const heading = clean(f.title) || WORDS.inspection[lang];
  const number = clean(f.number) ? typeFit(clean(f.number), { face: "din", size: 26, weight: 700, lang, tracking: 0.04, maxWidth: inner * 0.4, maxLines: 1, min: 18, breaks: "fill" }) : null;
  const over = fit(heading, 26, lang, room - (number ? number.w + 44 : 0), 1, { weight: 700, tracking: track(heading, 0.08), min: 18, breaks: "fill" });
  const item = clean(f.project) ? fit(clean(f.project), 40, lang, room, 3, { weight: 700, min: 29 }) : null;
  const rows = rowTable(
    rowsOf([row(WORDS.place[lang], f.place), row(WORDS.note[lang], f.note, { lines: 5 }), row(WORDS.inspector[lang], f.author), row(WORDS.time[lang], stampTime(s.when, lang))], f),
    lang,
    { size: 27, width: inner, gap: 14, label: SOFT, value: INK, space: 22 },
  );
  const top = Math.max(38 + (item ? 18 + item.h : 0), result ? r * 2 - 22 : 0);
  const h = 30 + top + 22 + 20 + rows.h + 28;
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, PAPER, 14));
      fillBox(ctx, { x: 0, y: 0, w, h: 10 }, color, [14, 14, 0, 0]);
      let x = pad;
      if (number) {
        fillBox(ctx, { x, y: 31, w: number.w + 24, h: 38 }, alpha(color, 0.13), 8);
        put(ctx, number, x + 12, 31 + (38 - number.h) / 2 + 1, darken(color, 0.12), { anchor: "left" });
        x += number.w + 40;
      }
      put(ctx, over, x, 31 + (38 - over.h) / 2, readable(color, "#ffffff"), { anchor: "left" });
      if (item) put(ctx, item, pad, 31 + 38 + 18, INK, { anchor: "left" });
      const y = 30 + top + 22;
      rule(ctx, pad, y, w - pad, y, "#D0D5DD", 1.8, [7, 6]);
      rows.paint(ctx, pad, y + 20);
      if (result) seal(ctx, s, result, color, w - pad - r + 8, 26 + r, r);
    },
  };
}

/** Round office stamp: double ring, the result across it, the date below. */
function seal(ctx: Ctx, s: Scene, result: string, color: string, x: number, y: number, r: number): void {
  const word = typeFit(result, { face: "sans", size: hasHan(result) && [...result].length <= 2 ? r * 0.66 : r * 0.5, weight: 800, lang: s.lang, tracking: track(result, 0.06), maxWidth: r * 1.5, maxLines: 1, min: r * 0.2, breaks: "fill" });
  const day = type(dotDate(s.when).slice(2), { face: "din", size: r * 0.23, weight: 700, lang: s.lang, tracking: 0.04 });
  at(ctx, x, y, { rotate: -13 * DEG }, () => {
    ctx.globalAlpha = 0.92;
    disc(ctx, 0, 0, r, "rgba(255,255,255,0.7)");
    ring(ctx, 0, 0, r - 2.5, color, 5);
    ring(ctx, 0, 0, r - 10.5, color, 1.8);
    put(ctx, word, 0, -word.h / 2 - r * 0.07, color, { anchor: "center" });
    put(ctx, day, 0, r * 0.42, color, { anchor: "center" });
    // Three small stars above the word.
    for (const [i, k] of [[-1, 0.8], [0, 1], [1, 0.8]] as const) star(ctx, i * r * 0.3, -r * 0.56 + Math.abs(i) * r * 0.05, r * 0.1 * k, color);
  });
}

function star(ctx: Ctx, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * TAU) / 10;
    const q = i % 2 ? r * 0.42 : r;
    ctx.lineTo(x + q * Math.cos(a), y + q * Math.sin(a));
  }
  ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------------------------------
// Travel: an upright title in Song type, facts in one fine line
// ---------------------------------------------------------------------------------------------

function travel(s: Scene): Drawing {
  const { f, lang } = s;
  const R = right(s);
  const accent = s.accent ?? "#F4D79A";
  const most = Math.min(820, s.W - 110);
  const place = clean(f.place);
  const heading = clean(f.title) || place || dayMonth(s.when, lang);
  const second = clean(f.title) ? place : "";
  const upright = hasHan(heading) && !/[\sA-Za-z0-9]/.test(heading) && [...heading].length <= 9 && (!second || (hasHan(second) && [...second].length <= 14));

  const date = `${dotDate(s.when)}   ${clock(s.when)}`;
  const weather = weatherText(f);
  const up = f.altitude !== undefined && Number.isFinite(f.altitude) ? `${lang === "en" ? "" : `${WORDS.altitude[lang]} `}${Math.round(f.altitude)} m` : "";
  const facts = fit([date, weather, up].filter(Boolean).join("   |   "), 27, lang, most, 2, { weight: 500, min: 21 });
  const where = validCoords(f.coords) ? fit(`${dms(f.coords.lat, "lat", 0)}   ${dms(f.coords.lon, "lon", 0)}`, 25, lang, most, 1, { weight: 400, tracking: 0.06, breaks: "fill", min: 18 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 29, lang, most, 3, { face: "serif", weight: 400, lineHeight: 1.5, tracking: 0.04, min: 23 }) : null;
  const low = [facts, ...(where ? [where] : []), ...(note ? [note] : [])];

  const title = upright
    ? typeFit(heading, { face: "serif", size: 92, weight: 700, lang, tracking: 0.14, vertical: true, maxWidth: Math.min(780, s.H - 420), maxLines: 1, min: 44, breaks: "fill" })
    : typeFit(heading, { face: hasHan(heading) ? "serif" : "display", size: 96, weight: hasHan(heading) ? 700 : 400, lang, tracking: track(heading, 0.06), lineHeight: 1.16, maxWidth: most, maxLines: 2, min: 52 });
  const sub = second
    ? upright
      ? typeFit(second, { face: "serif", size: 34, weight: 400, lang, tracking: 0.3, vertical: true, maxWidth: Math.min(780, s.H - 420), maxLines: 1, min: 20, breaks: "fill" })
      : typeFit(second, { face: "sans", size: 34, weight: 500, lang, tracking: track(second, 0.1, 0.02), maxWidth: most - 44, maxLines: 2, min: 24 })
    : null;

  const topW = upright ? title.w + (sub ? 34 + sub.w : 0) : Math.max(title.w, sub ? sub.w + 44 : 0);
  const topH = upright ? Math.max(title.h, sub ? sub.h + 48 : 0) : title.h + (sub ? 20 + sub.h : 0);
  const lowH = low.reduce((a, b) => a + b.h, 0) + 14 * (low.length - 1);
  const w = Math.max(topW, ...low.map((l) => l.w));
  const h = topH + 34 + 26 + lowH;
  return {
    w,
    h,
    margin: 54,
    bleed: 420,
    paint(ctx, box) {
      cornerShade(ctx, s, { w, h }, box, 0.6);
      onPhoto(
        ctx,
        () => {
          if (upright) {
            // Columns are read from the right: the title first, the place after it.
            const x = R ? w - title.w : sub ? sub.w + 34 : 0;
            put(ctx, title, x, 0, "#ffffff", { anchor: "left" });
            if (sub) {
              const sx = R ? w - title.w - 34 - sub.w : 0;
              icon(ctx, "pin", sx + sub.w / 2 - 17, 1, 34, accent, { weight: 1.8 });
              put(ctx, sub, sx, 48, "#ffffff", { anchor: "left" });
            }
          } else {
            const x = R ? w : 0;
            const y = put(ctx, title, x, 0, "#ffffff", { anchor: R ? "right" : "left" });
            if (sub) {
              const sx = R ? w - sub.w : 44;
              icon(ctx, "pin", (R ? w - sub.w - 44 : 0) - 2, y + 20 - 1, 36, accent, { weight: 1.9 });
              put(ctx, sub, sx, y + 20, "#ffffff", { anchor: "left" });
            }
          }
        },
        0.9,
      );
      const y = topH + 34;
      onPhoto(ctx, () => fillBox(ctx, { x: R ? w - 96 : 0, y: y - 1.5, w: 96, h: 3.5 }, accent), 0.6);
      onPhoto(ctx, () => {
        let ly = y + 26;
        for (const l of low) ly = put(ctx, l, R ? w : 0, ly, l === facts || l === note ? "#ffffff" : "rgba(255,255,255,0.9)", { anchor: R ? "right" : "left" }) + 14;
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Food: a cream menu tag with stars
// ---------------------------------------------------------------------------------------------

function food(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#E2492F";
  const cream = "#FFF9EC";
  const brown = "#43291B";
  const pad = 34;
  const most = Math.min(600, s.W - 60) - pad * 2;
  const heading = clean(f.title);
  const dish = heading ? typeFit(heading, { face: "round", size: 50, weight: 700, lang, tracking: track(heading, 0.03), lineHeight: 1.2, maxWidth: most, maxLines: 2, min: 34 }) : null;
  const rating = /^\s*(\d+(?:[.,]\d+)?)\s*(?:\/\s*5)?\s*$/.exec(f.status ?? "");
  const score = rating ? clamp(Number((rating[1] as string).replace(",", ".")), 0, 5) : null;
  const scoreText = score !== null ? text(clean(f.status), 30, lang, { face: "round", weight: 700 }) : clean(f.status) ? fit(clean(f.status), 28, lang, most, 1, { weight: 700, breaks: "fill" }) : null;
  const starSize = 31;
  const starsW = score !== null ? starSize * 5 + 6 * 4 : 0;
  const note = clean(f.note) ? typeFit(clean(f.note), { face: "sans", size: 28, lang, lineHeight: 1.5, maxWidth: most, maxLines: 4, min: 23 }) : null;
  const place = clean(f.place) ? fit(clean(f.place), 27, lang, most - 40, 3, { weight: 700 }) : null;
  const when = text(`${dayMonth(s.when, lang)}  ${clock(s.when)}`, 24, lang, { weight: 500 });
  const one = place ? taggedWidth(place, { size: 34, gap: 9 }) + 26 + when.w <= Math.max(most * 0.98, 1) : true;
  const footW = place ? (one ? taggedWidth(place, { size: 34, gap: 9 }) + 26 + when.w : Math.max(taggedWidth(place, { size: 34, gap: 9 }), when.w)) : when.w;
  const inner = Math.max(330, dish?.w ?? 0, note?.w ?? 0, footW, starsW + (scoreText ? 14 + scoreText.w : 0));
  const w = inner + pad * 2;
  const footH = place ? (one ? Math.max(place.h, when.h) : place.h + 12 + when.h) : when.h;
  const body = [dish ? dish.h : 0, scoreText ? (dish ? 17 : 0) + 31 : 0, note ? 18 + note.h : 0].reduce((a, b) => a + b, 0);
  const h = 36 + body + (body ? 24 + 2 + 20 : 0) + footH + 30;
  return {
    w,
    h,
    margin: 38,
    bleed: 44,
    paint(ctx) {
      const cut = h - 30 - footH - 21;
      const outline = (): void => {
        ctx.beginPath();
        ticket(ctx, w, h, 24, body ? cut : -1, 13);
      };
      scoped(ctx, () => {
        shadow(ctx, "rgba(40,16,4,0.36)", 28, 0, 9);
        ctx.fillStyle = cream;
        outline();
        ctx.fill();
      });
      scoped(ctx, () => {
        outline();
        ctx.clip();
        fillBox(ctx, { x: 0, y: 0, w, h: 12 }, accent);
      });
      let y = 36;
      if (dish) y = put(ctx, dish, pad, y, brown, { anchor: "left" });
      if (scoreText) {
        y += dish ? 17 : 0;
        if (score !== null) {
          for (let i = 0; i < 5; i++) rate(ctx, pad + i * (starSize + 6), y, starSize, clamp(score - i, 0, 1), accent, mix(accent, cream, 0.78));
        }
        put(ctx, scoreText, pad + (score !== null ? starsW + 14 : 0), y + (31 - scoreText.h) / 2 + 1, readable(accent, cream, 3.6), { anchor: "left" });
        y += 31;
      }
      if (note) y = put(ctx, note, pad, y + 18, mix(brown, cream, 0.2), { anchor: "left" });
      if (body) rule(ctx, 30, cut, w - 30, cut, mix(brown, cream, 0.62), 2.2, [2, 9]);
      const fy = h - 30 - footH;
      if (place) tagged(ctx, "bowl", place, pad - 2, fy + (one ? (footH - place.h) / 2 : 0), readable(accent, cream, 4.2), { size: 34, gap: 9, weight: 2 });
      put(ctx, when, place && one ? w - pad : pad, one ? fy + (footH - when.h) / 2 : fy + footH - when.h, mix(brown, cream, 0.35), { anchor: place && one ? "right" : "left" });
    },
  };
}

/** Rounded box with a half-round notch in each side at `cut`. */
function ticket(ctx: Ctx, w: number, h: number, r: number, cut: number, n: number): void {
  ctx.moveTo(r, 0);
  ctx.lineTo(w - r, 0);
  ctx.arcTo(w, 0, w, r, r);
  if (cut > 0) {
    ctx.lineTo(w, cut - n);
    ctx.arc(w, cut, n, -Math.PI / 2, Math.PI / 2, true);
  }
  ctx.lineTo(w, h - r);
  ctx.arcTo(w, h, w - r, h, r);
  ctx.lineTo(r, h);
  ctx.arcTo(0, h, 0, h - r, r);
  if (cut > 0) {
    ctx.lineTo(0, cut + n);
    ctx.arc(0, cut, n, Math.PI / 2, -Math.PI / 2, true);
  }
  ctx.lineTo(0, r);
  ctx.arcTo(0, 0, r, 0, r);
  ctx.closePath();
}

/** One rating star, filled from the left by `part`. */
function rate(ctx: Ctx, x: number, y: number, size: number, part: number, on: string, off: string): void {
  const path = (): void => {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * TAU) / 10;
      const q = (i % 2 ? 0.25 : 0.52) * size;
      ctx.lineTo(x + size / 2 + q * Math.cos(a), y + size * 0.53 + q * Math.sin(a));
    }
    ctx.closePath();
  };
  scoped(ctx, () => {
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.1;
    ctx.fillStyle = off;
    ctx.strokeStyle = off;
    path();
    ctx.fill();
    ctx.stroke();
    if (part <= 0) return;
    ctx.beginPath();
    ctx.rect(x - 2, y - 2, part >= 1 ? size + 4 : size * part + 2, size + 4);
    ctx.clip();
    ctx.fillStyle = on;
    ctx.strokeStyle = on;
    path();
    ctx.fill();
    ctx.stroke();
  });
}

// ---------------------------------------------------------------------------------------------
// Minimal: thin figures
// ---------------------------------------------------------------------------------------------

function minimal(s: Scene): Drawing {
  const { f, lang } = s;
  const R = right(s);
  const color = s.accent ?? "#ffffff";
  const most = Math.min(800, s.W - 110);
  const time = type(clock(s.when), { face: "sans", size: 176, weight: 300, lang: "en", tracking: -0.02 });
  const date = fit([dayMonth(s.when, lang), weekday(s.when, lang)].join(lang === "en" ? ", " : "  "), 36, lang, most, 1, { weight: 500, tracking: track("月", lang === "en" ? 0.01 : 0.04), breaks: "fill" });
  const place = clean(f.place) ? fit(clean(f.place), 32, lang, most - 40, 3, { weight: 500, tracking: track(clean(f.place), 0.04) }) : null;
  const weather = weatherText(f) ? text(weatherText(f), 32, lang, { weight: 500 }) : null;
  const one = place && weather ? taggedWidth(place) + 34 + taggedWidth(weather) <= most : true;
  const digits = inkOf("0", { face: "sans", weight: 300, lang: "en" });
  // The figures without the air above and below them, so the lines sit close.
  const top = (0.88 + digits.top) * 176;
  const tall = (digits.bottom - digits.top) * 176;
  const line = place || weather ? 21 + (one ? Math.max(place?.h ?? 0, weather?.h ?? 0) : (place as TypeBlock).h + 13 + (weather as TypeBlock).h) : 0;
  const w = Math.max(time.w, date.w, one ? (place ? taggedWidth(place) : 0) + (place && weather ? 34 : 0) + (weather ? taggedWidth(weather) : 0) : Math.max(taggedWidth(place as TypeBlock), taggedWidth(weather as TypeBlock)));
  const h = tall + 30 + date.h + line;
  return {
    w,
    h,
    margin: 56,
    bleed: 420,
    paint(ctx, box) {
      cornerShade(ctx, s, { w, h }, box, 0.58);
      const x = R ? w : 0;
      onPhoto(ctx, () => put(ctx, time, x + (R ? digits.left * 176 : -digits.left * 176), -top, color, { anchor: R ? "right" : "left" }), 0.8);
      onPhoto(ctx, () => {
        let y = put(ctx, date, x, tall + 30, color, { anchor: R ? "right" : "left" }) + 21;
        const parts = [...(place ? [["pin", place] as const] : []), ...(weather ? [[weatherName(s), weather] as const] : [])];
        let px = R ? w - (one ? parts.reduce((a, [, b], i) => a + taggedWidth(b) + (i ? 34 : 0), 0) : 0) : 0;
        for (const [name, b] of parts) {
          const used = tagged(ctx, name, b, one ? px : R ? w - taggedWidth(b) : 0, y, color, { weight: 1.9 });
          if (one) px += used + 34;
          else y += b.h + 13;
        }
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Film date: the glowing figures of a quartz date back
// ---------------------------------------------------------------------------------------------

//            a      b      c      d      e      f      g
const SEGMENTS = [0b1111110, 0b0110000, 0b1101101, 0b1111001, 0b0110011, 0b1011011, 0b1011111, 0b1110000, 0b1111111, 0b1111011] as const;

function segment(ctx: Ctx, n: number, x: number, y: number, w: number, h: number, t: number): void {
  const on = SEGMENTS[n] as number;
  const g = t * 0.14;
  const half = h / 2;
  const flat = (cy: number): void => {
    ctx.moveTo(x + g + t * 0.1, cy);
    ctx.lineTo(x + g + t * 0.6, cy - t / 2);
    ctx.lineTo(x + w - g - t * 0.6, cy - t / 2);
    ctx.lineTo(x + w - g - t * 0.1, cy);
    ctx.lineTo(x + w - g - t * 0.6, cy + t / 2);
    ctx.lineTo(x + g + t * 0.6, cy + t / 2);
    ctx.closePath();
  };
  const tall = (cx: number, y0: number, y1: number): void => {
    ctx.moveTo(cx, y0 + g);
    ctx.lineTo(cx + t / 2, y0 + g + t * 0.5);
    ctx.lineTo(cx + t / 2, y1 - g - t * 0.5);
    ctx.lineTo(cx, y1 - g);
    ctx.lineTo(cx - t / 2, y1 - g - t * 0.5);
    ctx.lineTo(cx - t / 2, y0 + g + t * 0.5);
    ctx.closePath();
  };
  if (on & 64) flat(y + t / 2);
  if (on & 32) tall(x + w - t / 2, y + t / 2, y + half);
  if (on & 16) tall(x + w - t / 2, y + half, y + h - t / 2);
  if (on & 8) flat(y + h - t / 2);
  if (on & 4) tall(x + t / 2, y + half, y + h - t / 2);
  if (on & 2) tall(x + t / 2, y + t / 2, y + half);
  if (on & 1) flat(y + half);
}

function film(s: Scene): Drawing {
  const color = s.accent ?? "#FF9233";
  const h = 60;
  const dw = 33;
  const gap = 11;
  const space = 32;
  const text = `'${two(s.when.year % 100)} ${s.when.month} ${s.when.day}`;
  const slant = 0.09;
  let w = 0;
  const places: { c: string; x: number }[] = [];
  for (const c of text) {
    if (c === " ") {
      w += space - gap;
      continue;
    }
    places.push({ c, x: w });
    w += (c === "'" ? 9 : dw) + gap;
  }
  w -= gap;
  w += slant * h;
  return {
    w,
    h,
    margin: 72,
    bleed: 60,
    paint(ctx) {
      const shape = (): void => {
        ctx.beginPath();
        for (const p of places) {
          if (p.c === "'") {
            ctx.moveTo(p.x + 1, 0);
            ctx.lineTo(p.x + 9, 0);
            ctx.lineTo(p.x + 6, 15);
            ctx.lineTo(p.x + 1, 15);
            ctx.closePath();
          } else segment(ctx, Number(p.c), p.x, 0, dw, h, 7.6);
        }
      };
      scoped(ctx, () => {
        ctx.transform(1, 0, -slant, 1, slant * h, 0);
        // Light burnt into the film: a scorched edge (it keeps the date readable on white), a red glow, a lit core.
        const deep = mix(color, "#ff3200", 0.62);
        ctx.fillStyle = deep;
        shape();
        shadow(ctx, "rgba(58,8,0,0.62)", 15);
        ctx.fill();
        shadow(ctx, alpha(deep, 0.9), 24);
        ctx.fill();
        shadow(ctx, alpha(deep, 0.95), 6);
        ctx.fill();
        noShadow(ctx);
        // The rim stays deep, the middle of every bar is lit.
        ctx.lineJoin = "round";
        ctx.strokeStyle = deep;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.fillStyle = linear(ctx, 0, 0, 0, h, [
          [0, lighten(color, 0.3)],
          [0.5, color],
          [1, lighten(color, 0.22)],
        ]);
        ctx.fill();
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Calendar: today's leaf of a block calendar
// ---------------------------------------------------------------------------------------------

function calendar(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#D7352B";
  const w = 276;
  const head = 64;
  const month = text(lang === "en" ? `${(MONTHS_EN[s.when.month - 1] as string).toUpperCase()} ${s.when.year}` : `${s.when.year} 年 ${s.when.month} 月`, lang === "en" ? 23 : 27, lang, { weight: 700, tracking: lang === "en" ? 0.06 : 0.03 });
  const n = String(s.when.day);
  const size = 190;
  const day = type(n, { face: "display", size, weight: 700, lang: "en", tracking: -0.02 });
  const ink = inkOf(n, { face: "display", weight: 700, lang: "en" });
  const tall = (ink.bottom - ink.top) * size;
  const week = text(weekday(s.when, lang), 29, lang, { weight: 600, tracking: lang === "en" ? 0.02 : 0.12 });
  const moon = lang === "en" ? null : lunarDate(s.when, lang);
  const lunar = moon ? text(moon.day, 23, lang, { weight: 400, tracking: 0.06 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 26, lang, w - 44, 6, { weight: 500, lineHeight: 1.45, align: "center" }) : null;
  const place = clean(f.place) ? fit(clean(f.place), 23, lang, w - 80, 4, { weight: 500 }) : null;
  const time = text(clock(s.when), 23, lang, { weight: 500 });
  const feet = [...(place ? [["pin", place] as const] : []), ["clock", time] as const];
  const main = 28 + tall + 24 + week.h + (lunar ? 11 + lunar.h : 0) + 24;
  const low = (note ? 20 + note.h : 0) + 19 + feet.reduce((a, [, b], i) => a + b.h + (i ? 11 : 0), 0) + 24;
  const h = head + main + low;
  return {
    w,
    h: h + 9,
    margin: 44,
    bleed: 44,
    paint(ctx) {
      // The leaves below.
      lift(ctx, () => fillBox(ctx, { x: 5, y: 24, w: w - 10, h: h - 24 + 9 }, "#D9DCE3", 14), 0.4);
      fillBox(ctx, { x: 2.5, y: 24, w: w - 5, h: h - 24 + 4.5 }, "#ECEEF2", 14);
      fillBox(ctx, { x: 0, y: 0, w, h }, "#FFFFFF", 14);
      fillBox(ctx, { x: 0, y: 0, w, h: head }, linear(ctx, 0, 0, 0, head, [[0, lighten(accent, 0.06)], [1, darken(accent, 0.05)]]), [14, 14, 0, 0]);
      for (const x of [w * 0.24, w * 0.76]) {
        disc(ctx, x, 3, 9, darken(accent, 0.35));
        fillBox(ctx, { x: x - 3.5, y: -11, w: 7, h: 21 }, linear(ctx, x - 3.5, 0, x + 3.5, 0, [[0, "#8A93A3"], [0.4, "#F4F6F9"], [1, "#7B8494"]]), 3.5);
      }
      put(ctx, month, w / 2, head / 2 - month.h / 2 + 5, readable("#ffffff", accent, 3.6), { anchor: "center" });
      const y = head + 28;
      // Centred by the ink of the figures, not by their boxes.
      const mid = (ink.left + ink.right) / 2 - ink.width / 2;
      put(ctx, day, w / 2 - mid * size, y - (0.88 + ink.top) * size, INK, { anchor: "center" });
      let ty = y + tall + 24;
      ty = put(ctx, week, w / 2 + (lang === "en" ? 0 : 1.5), ty, readable(accent, "#ffffff", 4.4), { anchor: "center" });
      if (lunar) ty = put(ctx, lunar, w / 2, ty + 11, SOFT, { anchor: "center" });
      const cut = head + main;
      rule(ctx, 20, cut, w - 20, cut, "#C6CBD4", 2, [2, 7]);
      ty = cut;
      if (note) ty = put(ctx, note, w / 2, ty + 20, INK, { anchor: "center" });
      ty += 19;
      for (const [name, b] of feet) {
        tagged(ctx, name, b, (w - taggedWidth(b)) / 2, ty, SOFT);
        ty += b.h + 11;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Property survey: a blueprint
// ---------------------------------------------------------------------------------------------

function survey(s: Scene): Drawing {
  const { f, lang } = s;
  const blue = s.accent ?? "#1B4C97";
  const deep = darken(blue, 0.18);
  const w = Math.min(610, s.W - 40);
  const pad = 38;
  const inner = w - pad * 2;
  const white = "#ffffff";
  const pale = mix(blue, "#ffffff", 0.74);
  const heading = clean(f.title) || WORDS.survey[lang];
  const over = fit(lang === "en" ? heading.toUpperCase() : heading, 23, lang, inner * 0.6, 1, { weight: 600, tracking: track(heading, 0.2, 0.12), breaks: "fill", min: 16 });
  const status = chip(f.status ?? "", s, 25, { color: clean(f.status) && mood(clean(f.status)) === "good" ? "#17A673" : mood(clean(f.status)) === "bad" ? "#E5484D" : "#C96B00" });
  const unit = clean(f.number) || clean(f.place);
  const line = unit ? typeFit(unit, { face: "sans", size: 56, weight: 700, lang, maxWidth: inner, maxLines: 1, min: 34, lineHeight: 1.2, breaks: "fill" }) : null;
  const unitText = line?.cut ? typeFit(unit, { face: "sans", size: 40, weight: 700, lang, maxWidth: inner, maxLines: 3, min: 30, lineHeight: 1.25 }) : line;
  const room = clean(f.project) ? fit(clean(f.project), 31, lang, inner, 3, { weight: 500 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 29, lang, inner - 26, 5, { lineHeight: 1.5, min: 24 }) : null;
  const rows = rowTable(rowsOf([clean(f.number) ? row(WORDS.address[lang], f.place) : null, row(WORDS.surveyor[lang], f.author), row(WORDS.time[lang], stampTime(s.when, lang))], f), lang, { size: 25, width: inner, gap: 12, label: pale, value: white, space: 22 });
  const headH = Math.max(over.h, status?.h ?? 0);
  const parts = [headH, unitText ? 20 + unitText.h : 0, room ? 14 + room.h : 0, note ? 26 + note.h + 6 : 0];
  const upper = parts.reduce((a, b) => a + b, 0);
  const h = 34 + upper + 26 + 22 + rows.h + 36;
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, w * 0.5, h, [[0, alpha(blue, 0.955)], [1, alpha(deep, 0.965)]]), 4));
      clipTo(ctx, { x: 0, y: 0, w, h }, 4, () => {
        ctx.strokeStyle = "rgba(255,255,255,0.075)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let x = 14; x < w; x += 22) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        }
        for (let y = 14; y < h; y += 22) {
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();
      });
      // Drawing frame with crosses in the corners.
      strokeBox(ctx, { x: 14, y: 14, w: w - 28, h: h - 28 }, "rgba(255,255,255,0.5)", 1.6);
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (const [cx, cy] of [[14, 14], [w - 14, 14], [14, h - 14], [w - 14, h - 14]] as const) {
        ctx.moveTo(cx - 7, cy);
        ctx.lineTo(cx + 7, cy);
        ctx.moveTo(cx, cy - 7);
        ctx.lineTo(cx, cy + 7);
      }
      ctx.stroke();
      let y = 34;
      put(ctx, over, pad, y + (headH - over.h) / 2, pale, { anchor: "left" });
      status?.paint(ctx, w - pad - status.w + 4, y + (headH - status.h) / 2);
      y += headH;
      if (unitText) y = put(ctx, unitText, pad, y + 20, white, { anchor: "left" });
      if (room) y = put(ctx, room, pad, y + 14, pale, { anchor: "left" });
      if (note) {
        fillBox(ctx, { x: pad, y: y + 23, w: 4, h: note.h + 6 }, "#FFC42E", 2);
        y = put(ctx, note, pad + 26, y + 26, white, { anchor: "left" }) + 6;
      }
      // A dimension line instead of a plain rule.
      y += 26;
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pad, y);
      ctx.lineTo(w - pad, y);
      for (const x of [pad, w - pad]) {
        ctx.moveTo(x - 5, y + 5);
        ctx.lineTo(x + 5, y - 5);
        ctx.moveTo(x, y - 9);
        ctx.lineTo(x, y + 9);
      }
      ctx.stroke();
      rows.paint(ctx, pad, y + 22);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Care record: large, calm, rounded
// ---------------------------------------------------------------------------------------------

function care(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#0E8F83";
  const w = Math.min(620, s.W - 40);
  const pad = 32;
  const inner = w - pad * 2;
  const heading = clean(f.title) || WORDS.care[lang];
  const status = chip(f.status ?? "", s, 26, { solid: false });
  const badge = 58;
  const title = fit(heading, 27, lang, inner - badge - 18 - (status ? status.w + 14 : 0), 1, { weight: 700, tracking: track(heading, 0.04), min: 19, breaks: "fill" });
  const time = text(`${dayMonth(s.when, lang)} ${weekday(s.when, lang, "short")}  ${clock(s.when)}`, 23, lang, { weight: 500 });
  const person = clean(f.project) ? fit(clean(f.project), 42, lang, inner, 3, { weight: 700, min: 30 }) : null;
  // "A，B，C" reads better as one item per line.
  const items = clean(f.note)
    .split(/\s*[，,；;\n]\s*/)
    .filter(Boolean)
    .map((t) => t.replace(/^[a-z]/, (c) => c.toUpperCase()));
  const listed = items.length > 1 && items.length <= 5 && items.every((i) => [...i].length <= (hasHan(i) ? 14 : 30));
  const notes = (listed ? items : clean(f.note) ? [clean(f.note)] : []).map((t) => fit(t, 30, lang, inner - 48 - (listed ? 30 : 0), listed ? 2 : 5, { weight: 500, lineHeight: 1.5, min: 24 }));
  const noteH = notes.length ? notes.reduce((a, b) => a + b.h, 0) + 15 * (notes.length - 1) + 44 : 0;
  const rows = rowTable(rowsOf([], f), lang, { size: 26, width: inner, gap: 12, label: SOFT, value: INK });
  const foot = fit([clean(f.author), clean(f.place)].filter(Boolean).join(" · "), 24, lang, inner, 2, { weight: 500 });
  const hasFoot = Boolean(clean(f.author) || clean(f.place));
  const h = 28 + badge + (person ? 24 + person.h : 0) + (noteH ? 22 + noteH : 0) + (rows.h ? 20 + rows.h : 0) + (hasFoot ? 22 + foot.h : 0) + 30;
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, "rgba(255,255,255,0.965)", 34));
      let y = 28;
      disc(ctx, pad + badge / 2, y + badge / 2, badge / 2, linear(ctx, pad, y, pad + badge, y + badge, [[0, lighten(accent, 0.18)], [1, accent]]));
      icon(ctx, "heart", pad + badge / 2 - 17, y + badge / 2 - 16.5, 34, "#ffffff", { weight: 0.1, fill: "#ffffff" });
      const th = title.h + 9 + time.h;
      put(ctx, title, pad + badge + 18, y + (badge - th) / 2, readable(accent, "#ffffff", 4.6), { anchor: "left" });
      put(ctx, time, pad + badge + 18, y + (badge - th) / 2 + title.h + 9, SOFT, { anchor: "left" });
      status?.paint(ctx, w - pad - status.w, y + (badge - status.h) / 2);
      y += badge;
      if (person) y = put(ctx, person, pad, y + 24, INK, { anchor: "left" });
      if (noteH) {
        y += 22;
        fillBox(ctx, { x: pad, y, w: inner, h: noteH }, mix(accent, "#ffffff", 0.915), 20);
        let ny = y + 22;
        for (const b of notes) {
          if (listed) disc(ctx, pad + 24 + 6, ny + b.size * 0.52, 5.5, accent);
          ny = put(ctx, b, pad + 24 + (listed ? 30 : 0), ny, "#1D2939", { anchor: "left" }) + 15;
        }
        y += noteH;
      }
      if (rows.h) {
        rows.paint(ctx, pad, y + 20);
        y += 20 + rows.h;
      }
      if (hasFoot) put(ctx, foot, pad, y + 22, SOFT, { anchor: "left" });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Coordinates: an instrument
// ---------------------------------------------------------------------------------------------

function coordinates(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#FFB224";
  const w = Math.min(664, s.W - 40);
  const pad = 30;
  const inner = w - pad * 2;
  const known = validCoords(f.coords);
  const dial = known ? 128 : 0;
  const room = inner - (dial ? dial + 30 : 0);
  const mono = (t: string, size: number, more: { weight?: number; maxWidth?: number } = {}) => typeFit(t, { face: "mono", size, weight: more.weight ?? 500, lang: "en", maxWidth: more.maxWidth ?? room, maxLines: 1, min: size * 0.55, breaks: "fill" });
  const c = f.coords as { lat: number; lon: number };
  const lat = known ? mono(dms(c.lat, "lat"), 41, { weight: 600 }) : null;
  const lon = known ? mono(dms(c.lon, "lon"), 41, { weight: 600 }) : null;
  const plain = known ? mono(`${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`, 24) : null;
  const place = clean(f.place) ? fit(clean(f.place), 29, lang, inner, 3, { weight: 600 }) : null;
  const note = clean(f.note) ? fit(clean(f.note), 25, lang, inner, 5, { weight: 400, lineHeight: 1.45 }) : null;
  const split = known || place || note ? 44 : 0;
  const facts: { label: string; value: TypeBlock }[] = [
    { label: WORDS.time[lang], value: mono(`${isoDate(s.when)} ${clock(s.when, true)}`, 25, { maxWidth: inner * 0.62 }) },
    ...(f.altitude !== undefined && Number.isFinite(f.altitude) ? [{ label: WORDS.altitude[lang], value: mono(`${Math.round(f.altitude)} m`, 25, { maxWidth: inner * 0.3 }) }] : []),
    ...(clean(f.author) ? [{ label: WORDS.author[lang], value: fit(clean(f.author), 25, lang, inner * 0.36, 1, { weight: 500, breaks: "fill", min: 17 }) }] : []),
  ];
  const labels = facts.map((x) => fit(lang === "en" ? x.label.toUpperCase() : x.label, 19, lang, 220, 1, { weight: 600, tracking: lang === "en" ? 0.1 : 0.12, breaks: "fill" }));
  // As many columns as fit next to each other.
  const lines: number[][] = [[]];
  let used = 0;
  const colW = facts.map((x, i) => Math.max(x.value.w, (labels[i] as TypeBlock).w));
  facts.forEach((_, i) => {
    if (used && used + 34 + (colW[i] as number) > inner) {
      lines.push([]);
      used = 0;
    }
    (lines[lines.length - 1] as number[]).push(i);
    used += (used ? 34 : 0) + (colW[i] as number);
  });
  const factH = 19 * 1.0 + 11 + 26;
  const headH = known ? Math.max(dial, (lat as TypeBlock).h + 12 + (lon as TypeBlock).h + 17 + (plain as TypeBlock).h) : 0;
  const h = 28 + headH + (place ? (known ? 24 : 0) + place.h : 0) + (note ? 11 + note.h : 0) + split + lines.length * factH + (lines.length - 1) * 18 + 28;
  return {
    w,
    h,
    margin: 34,
    bleed: 40,
    paint(ctx) {
      lift(ctx, () => fillBox(ctx, { x: 0, y: 0, w, h }, "rgba(11,16,28,0.8)", 16), 0.3);
      strokeBox(ctx, { x: 1, y: 1, w: w - 2, h: h - 2 }, "rgba(255,255,255,0.16)", 2, 15);
      let y = 28;
      if (known) {
        reticle(ctx, pad + dial / 2, y + headH / 2, dial / 2, accent);
        const x = pad + dial + 30;
        let ty = y + (headH - ((lat as TypeBlock).h + 12 + (lon as TypeBlock).h + 17 + (plain as TypeBlock).h)) / 2;
        ty = put(ctx, lat as TypeBlock, x, ty, "#ffffff", { anchor: "left" });
        ty = put(ctx, lon as TypeBlock, x, ty + 12, "#ffffff", { anchor: "left" });
        put(ctx, plain as TypeBlock, x, ty + 17, accent, { anchor: "left" });
        y += headH;
      }
      if (place) y = put(ctx, place, pad, y + (known ? 24 : 0), "#ffffff", { anchor: "left" });
      if (note) y = put(ctx, note, pad, y + 11, "rgba(255,255,255,0.8)", { anchor: "left" });
      if (split) fillBox(ctx, { x: pad, y: y + 23.2, w: inner, h: 1.6 }, "rgba(255,255,255,0.2)");
      y += split;
      for (const l of lines) {
        let x = pad;
        const gaps = l.length > 1 ? Math.min(90, (inner - l.reduce((a, i) => a + (colW[i] as number), 0)) / (l.length - 1)) : 0;
        for (const i of l) {
          put(ctx, labels[i] as TypeBlock, x, y, "rgba(255,255,255,0.62)", { anchor: "left" });
          put(ctx, (facts[i] as { value: TypeBlock }).value, x, y + 30, "#ffffff", { anchor: "left" });
          x += (colW[i] as number) + gaps;
        }
        y += factH + 18;
      }
    },
  };
}

/** Cross-hairs in a ring of ticks. */
function reticle(ctx: Ctx, x: number, y: number, r: number, accent: string): void {
  scoped(ctx, () => {
    ctx.translate(x, y);
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 60; i++) {
      if (i % 15 === 0) continue;
      const a = (i * TAU) / 60;
      const q = i % 5 === 0 ? 0.83 : 0.91;
      ctx.moveTo(Math.cos(a) * r * q, Math.sin(a) * r * q);
      ctx.lineTo(Math.cos(a) * r * 0.985, Math.sin(a) * r * 0.985);
    }
    ctx.stroke();
    ring(ctx, 0, 0, r * 0.56, "rgba(255,255,255,0.5)", 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4;
      ctx.moveTo(Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3);
      ctx.lineTo(Math.cos(a) * r * 0.97, Math.sin(a) * r * 0.97);
    }
    ctx.stroke();
    disc(ctx, 0, 0, r * 0.085, accent);
  });
}

// ---------------------------------------------------------------------------------------------
// Frame: white border, wide foot
// ---------------------------------------------------------------------------------------------

function frame(s: Scene): Drawing {
  const { f, lang } = s;
  const accent = s.accent ?? "#D7352B";
  const side = 26;
  const pad = 46;
  const inner = s.W - pad * 2;
  const heading = clean(f.title) || clean(f.place) || dayMonth(s.when, lang);
  const place = clean(f.title) ? clean(f.place) : "";
  const credit = clean(f.author);
  const facts = [`${dotDate(s.when)}  ${clock(s.when)}`, validCoords(f.coords) ? `${dms(f.coords.lat, "lat", 0)}  ${dms(f.coords.lon, "lon", 0)}` : ""].filter(Boolean);
  const factBlocks = facts.map((t, i) => text(t, i ? 21 : 25, "en", { weight: i ? 400 : 600, tracking: 0.02 }));
  const factW = Math.max(...factBlocks.map((b) => b.w));
  const left = inner - factW - 60;
  const title = typeFit(heading, { face: hasHan(heading) ? "serif" : "display", size: 43, weight: hasHan(heading) ? 700 : 400, lang, tracking: track(heading, 0.08), lineHeight: 1.2, maxWidth: left, maxLines: 1, min: 26, breaks: "fill" });
  const under = [place, credit].filter(Boolean).join(" · ");
  const sub = under ? fit(under, 23, lang, left, 1, { weight: 400, min: 17, breaks: "fill", tracking: track(under, 0.03) }) : null;
  const lh = title.h + (sub ? 15 + sub.h : 0);
  const rh = factBlocks.reduce((a, b) => a + b.h, 0) + 14 * (factBlocks.length - 1);
  const foot = Math.max(lh, rh) + 78;
  return {
    w: s.W,
    h: s.H,
    margin: 0,
    bleed: 0,
    whole: true,
    paint(ctx) {
      const hole: Box = { x: side, y: side, w: s.W - side * 2, h: s.H - side - foot };
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.rect(0, 0, s.W, s.H);
      ctx.rect(hole.x, hole.y, hole.w, hole.h);
      ctx.fill("evenodd");
      // The edge of the cut-out.
      strokeBox(ctx, { x: hole.x + 0.6, y: hole.y + 0.6, w: hole.w - 1.2, h: hole.h - 1.2 }, "rgba(16,24,40,0.16)", 1.2);
      const mid = s.H - foot / 2;
      let y = put(ctx, title, pad, mid - lh / 2, INK, { anchor: "left" });
      if (sub) put(ctx, sub, pad, y + 15, SOFT, { anchor: "left" });
      const x = s.W - pad - factW;
      fillBox(ctx, { x: x - 26, y: mid - Math.max(rh, 48) / 2 - 2, w: 3.5, h: Math.max(rh, 48) + 4 }, accent, 1.75);
      y = mid - rh / 2;
      factBlocks.forEach((b, i) => {
        y = put(ctx, b, x, y, i ? SOFT : INK, { anchor: "left" }) + 14;
      });
    },
  };
}

export const DESIGNS: Readonly<Record<StampId, Design>> = {
  "stamp-site": { at: "bottom-left", draw: site },
  "stamp-attendance": { at: "bottom-left", draw: attendance },
  "stamp-worklog": { at: "bottom-left", draw: worklog },
  "stamp-delivery": { at: "bottom-left", draw: delivery },
  "stamp-inspection": { at: "bottom-left", draw: inspection },
  "stamp-travel": { at: "bottom-left", draw: travel },
  "stamp-food": { at: "bottom-left", draw: food },
  "stamp-minimal": { at: "bottom-left", draw: minimal },
  "stamp-film": { at: "bottom-right", draw: film },
  "stamp-calendar": { at: "top-right", draw: calendar },
  "stamp-survey": { at: "bottom-left", draw: survey },
  "stamp-care": { at: "bottom-left", draw: care },
  "stamp-coordinates": { at: "bottom-left", draw: coordinates },
  "stamp-frame": { at: "bottom-left", draw: frame },
};
