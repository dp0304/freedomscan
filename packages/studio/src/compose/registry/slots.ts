/** Building blocks for the registry. Data only: this folder is safe to import in React Native. */
import type { Lang, LocalText, Slot, SlotKind } from "../types.ts";

/** Traditional (Taiwan), Simplified, English. */
export const L = (hant: string, hans: string, en: string): LocalText => ({ "zh-Hant": hant, "zh-Hans": hans, en });

export const pick = <T>(lang: Lang, hant: T, hans: T, en: T): T => (lang === "zh-Hant" ? hant : lang === "zh-Hans" ? hans : en);

export function slot(key: string, kind: SlotKind, label: LocalText, more: Omit<Slot, "key" | "kind" | "label"> = {}): Slot {
  return { key, kind, label, ...more };
}

export const S = {
  title: slot("title", "text", L("標題", "标题", "Title"), { max: 14 }),
  message: slot("message", "lines", L("內容", "内容", "Message"), { max: 90 }),
  to: slot("to", "text", L("寫給誰", "写给谁", "To"), { max: 14 }),
  from: slot("from", "text", L("署名", "署名", "From"), { max: 16 }),
  date: slot("date", "date", L("日期", "日期", "Date")),
  time: slot("time", "time", L("時間", "时间", "Time")),
  place: slot("place", "text", L("地點", "地点", "Place"), { max: 28 }),
  photo: slot("photo", "photo", L("照片或畫作", "照片或画作", "Photo or drawing")),
  note: slot("note", "lines", L("備註", "备注", "Notes"), { max: 80 }),
} as const;
