/** Parts that the stamp designs share. Lengths are thousandths of the photo's shorter side. */
import { alpha } from "../kit/color.ts";
import { type Moment, MONTHS_EN, two, weekday } from "../kit/date.ts";
import { noShadow, radial, scoped, shadow } from "../kit/draw.ts";
import { smooth } from "../kit/math.ts";
import { icon, type IconName, weatherIcon } from "../kit/icons.ts";
import { hasHan, put, type PutOptions, type, type TypeBlock, typeFit, type TypeSpec } from "../kit/type.ts";
import { L } from "../registry/slots.ts";
import type { Ctx, Lang, LocalText, StampFields, StampOptions } from "../types.ts";

export type Corner = NonNullable<StampOptions["at"]>;

export interface Scene {
  /** The photo. */
  W: number;
  H: number;
  lang: Lang;
  f: StampFields;
  when: Moment;
  accent?: string;
  at: Corner;
}

export interface Drawing {
  w: number;
  h: number;
  /** Distance to the edges of the photo. */
  margin: number;
  /** How far shadows reach beyond the box. */
  bleed: number;
  /** Covers the whole photo (frames). */
  whole?: boolean;
  /** (0, 0) is the top left corner of the box; `box` is its place in the photo. */
  paint(ctx: Ctx, box: { x: number; y: number }): void;
}

export interface Design {
  at: Corner;
  draw(s: Scene): Drawing;
}

export const WORDS = {
  site: L("工程記錄", "工程记录", "Site report"),
  attendance: L("打卡", "打卡", "Clock in"),
  worklog: L("工作日誌", "工作日志", "Work log"),
  delivery: L("送貨簽收", "送货签收", "Delivery"),
  inspection: L("巡檢記錄", "巡检记录", "Inspection"),
  survey: L("房屋勘查", "房屋勘查", "Property survey"),
  care: L("照護記錄", "照护记录", "Care record"),
  project: L("專案", "项目", "Project"),
  work: L("施工內容", "施工内容", "Work"),
  place: L("地點", "地点", "Place"),
  address: L("地址", "地址", "Address"),
  weather: L("天氣", "天气", "Weather"),
  author: L("拍攝人", "拍摄人", "Taken by"),
  time: L("時間", "时间", "Time"),
  note: L("備註", "备注", "Note"),
  number: L("編號", "编号", "No."),
  courier: L("配送員", "配送员", "Courier"),
  room: L("位置", "位置", "Room"),
  condition: L("狀況", "状况", "Condition"),
  surveyor: L("勘查人", "勘查人", "Surveyor"),
  inspector: L("巡檢人", "巡检人", "Inspector"),
  carer: L("記錄人", "记录人", "Recorded by"),
  item: L("檢查項目", "检查项目", "Checked"),
  altitude: L("海拔", "海拔", "Altitude"),
} satisfies Record<string, LocalText>;

export const clean = (v: string | undefined): string => (v ?? "").trim();

export const text = (s: string, size: number, lang: Lang, more: Partial<TypeSpec> = {}): TypeBlock => type(s, { face: "sans", size, lang, lineHeight: 1.36, ...more });
export const fit = (s: string, size: number, lang: Lang, maxWidth: number, maxLines: number, more: Partial<TypeSpec> & { min?: number } = {}): TypeBlock => typeFit(s, { face: "sans", size, lang, lineHeight: 1.36, maxWidth, maxLines, min: size * 0.8, ...more });

/** 12 月 22 日 / 22 Dec */
export const dayMonth = (m: Moment, lang: Lang): string => (lang === "en" ? `${m.day} ${(MONTHS_EN[m.month - 1] as string).slice(0, 3)}` : `${m.month} 月 ${m.day} 日`);
export const isoDate = (m: Moment): string => `${m.year}-${two(m.month)}-${two(m.day)}`;
export const dotDate = (m: Moment): string => `${m.year}.${two(m.month)}.${two(m.day)}`;
export const clock = (m: Moment, seconds = false): string => `${two(m.hour)}:${two(m.minute)}${seconds ? `:${two(m.second)}` : ""}`;
/** 2026-12-22 09:41 週二 */
export const stampTime = (m: Moment, lang: Lang): string => `${isoDate(m)} ${clock(m)} ${weekday(m, lang, "short")}`;
export const degrees = (v: number | undefined): string => (v === undefined || !Number.isFinite(v) ? "" : `${Math.round(v)}°C`);
export const weatherText = (f: StampFields): string => [clean(f.weather), degrees(f.temperature)].filter(Boolean).join(" ");
export const weatherName = (s: Scene): IconName => weatherIcon(clean(s.f.weather), s.when.hour);

/** 25°02′02.3″N */
export function dms(v: number, axis: "lat" | "lon", digits = 1): string {
  const side = axis === "lat" ? (v < 0 ? "S" : "N") : v < 0 ? "W" : "E";
  // Rounded as a whole, so that 59.99″ becomes the next minute.
  const k = 10 ** digits;
  const total = Math.round(Math.abs(v) * 3600 * k);
  const deg = Math.floor(total / (3600 * k));
  const min = Math.floor((total % (3600 * k)) / (60 * k));
  const sec = (total % (60 * k)) / k;
  return `${deg}°${two(min)}′${(digits ? sec.toFixed(digits) : String(sec)).padStart(digits ? 3 + digits : 2, "0")}″${side}`;
}
export const validCoords = (c: StampFields["coords"]): c is { lat: number; lon: number } => c !== undefined && c !== null && Number.isFinite(c.lat) && Number.isFinite(c.lon) && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180;

// ---------------------------------------------------------------------------------------------
// Rows of label and value
// ---------------------------------------------------------------------------------------------

export interface Row {
  label: string;
  value: string;
  lines?: number;
  /** Colour of the value. */
  color?: string;
  weight?: number;
}
/** Rows with something in them, the user's own ones last. */
export function rowsOf(list: readonly (Row | null)[], f: StampFields): Row[] {
  const own = (f.lines ?? []).slice(0, 6).map((l): Row => ({ label: clean(l.label), value: clean(l.value) }));
  return [...list, ...own].filter((r): r is Row => r !== null && r.value.trim() !== "");
}

export interface RowStyle {
  size: number;
  width: number;
  gap: number;
  label: string;
  value: string;
  /** Space between label and value. */
  space?: number;
  labelWeight?: number;
  /** Line between the rows. */
  rule?: string;
}

export interface Rows {
  h: number;
  paint(ctx: Ctx, x: number, y: number): void;
}

/** A small table. Chinese labels are spread to one width, as on printed forms (時　　間). */
export function rowTable(rows: readonly Row[], lang: Lang, o: RowStyle): Rows {
  const labels = rows.map((r) => (r.label ? text(r.label, o.size, lang, { weight: o.labelWeight ?? 400, maxLines: 1, maxWidth: o.width * 0.4, breaks: "fill" }) : null));
  const labelW = Math.max(0, ...labels.map((l) => l?.w ?? 0));
  const space = labelW ? (o.space ?? o.size * 0.75) : 0;
  const values = rows.map((r) => fit(r.value, o.size, lang, o.width - labelW - space, r.lines ?? 3, { weight: r.weight ?? 500, breaks: hasHan(r.value) ? "phrase" : "fill" }));
  const heights = values.map((v) => v.h);
  const h = heights.reduce((a, b) => a + b, 0) + o.gap * Math.max(0, rows.length - 1);
  return {
    h,
    paint(ctx, x, y) {
      rows.forEach((r, i) => {
        const l = labels[i];
        const v = values[i] as TypeBlock;
        if (l) spread(ctx, r.label, l, x, y, labelW, o, lang);
        put(ctx, v, x + labelW + space, y, r.color ?? o.value, { anchor: "left" });
        y += (heights[i] as number) + o.gap;
        if (o.rule && i < rows.length - 1) {
          ctx.fillStyle = o.rule;
          ctx.fillRect(x, y - o.gap / 2 - 0.75, o.width, 1.5);
        }
      });
    },
  };
}

function spread(ctx: Ctx, label: string, block: TypeBlock, x: number, y: number, width: number, o: RowStyle, lang: Lang): void {
  const chars = [...label];
  if (!hasHan(label) || chars.length < 2 || chars.length > 4 || block.cut || block.w > width - 1) {
    put(ctx, block, x, y, o.label, { anchor: "left" });
    return;
  }
  const step = (width - o.size) / (chars.length - 1);
  chars.forEach((c, i) => put(ctx, text(c, o.size, lang, { weight: o.labelWeight ?? 400 }), x + i * step, y, o.label, { anchor: "left" }));
}

// ---------------------------------------------------------------------------------------------
// Readable on any photo
// ---------------------------------------------------------------------------------------------

/** White text straight on the photo: a tight dark edge and a wide soft shade. */
export function onPhoto(ctx: Ctx, paint: () => void, strength = 1): void {
  scoped(ctx, () => {
    shadow(ctx, `rgba(6,10,20,${0.5 * strength})`, 16, 0, 2);
    paint();
    // Again on top: a second, tight shadow, and full-strength letters.
    shadow(ctx, `rgba(6,10,20,${0.62 * strength})`, 3.5, 0, 1.5);
    paint();
    noShadow(ctx);
  });
}

/** Soft darkness spreading from the corner the stamp sits in: wide enough never to look like a spot. */
export function cornerShade(ctx: Ctx, s: Scene, d: { w: number; h: number }, box: { x: number; y: number }, strength: number): void {
  const left = s.at.endsWith("left");
  const top = s.at.startsWith("top");
  const across = left ? box.x + d.w : s.W - box.x;
  const down = top ? box.y + d.h : s.H - box.y;
  const w = Math.max(across * 1.65, down * 1.05, 700);
  const h = Math.max(down * 1.7, across * 0.8, 560);
  scoped(ctx, () => {
    ctx.translate(-box.x + (left ? 0 : s.W), -box.y + (top ? 0 : s.H));
    ctx.scale(left ? w : -w, top ? h : -h);
    const stops = Array.from({ length: 11 }, (_, i): [number, string] => [i / 10, alpha("#05080f", strength * (1 - smooth(0, 1, i / 10)) ** 1.15)]);
    ctx.fillStyle = radial(ctx, 0, 0, 0, 1, stops);
    ctx.fillRect(0, 0, 1, 1);
  });
}

/** Panel with a shadow that lifts it off the photo. */
export function lift(ctx: Ctx, paint: () => void, strength = 0.34): void {
  scoped(ctx, () => {
    shadow(ctx, `rgba(4,8,18,${strength})`, 26, 0, 8);
    paint();
  });
}

/** Icon and one text next to each other, centred on one line. Returns the width. */
export function tagged(ctx: Ctx, name: IconName, b: TypeBlock, x: number, y: number, color: string, o: { size?: number; gap?: number; weight?: number } & PutOptions = {}): number {
  const size = o.size ?? b.size * 1.08;
  const gap = o.gap ?? b.size * 0.3;
  icon(ctx, name, x, y + (b.size - size) / 2, size, color, { weight: o.weight ?? 2.1 });
  put(ctx, b, x + size + gap, y, color, { anchor: "left" });
  return size + gap + b.w;
}
export const taggedWidth = (b: TypeBlock, o: { size?: number; gap?: number } = {}): number => (o.size ?? b.size * 1.08) + (o.gap ?? b.size * 0.3) + b.w;

/** Whether a status word means trouble, a to-do, or that all is well. */
export function mood(status: string): "good" | "todo" | "bad" {
  const s = status.toLowerCase();
  if (/不合格|不通過|不通过|異常|异常|故障|損壞|损坏|危險|危险|拒收|失敗|失败|not? pass|fail|reject|damag|danger|defect|abnormal/.test(s)) return "bad";
  if (/待|未|需|觀察|观察|整改|限期|處理中|处理中|to |pending|repair|open|watch|due|progress|not /.test(s)) return "todo";
  return "good";
}
