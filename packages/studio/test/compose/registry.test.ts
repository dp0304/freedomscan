/** The list the app builds its pickers and forms from. */
import { describe, expect, it } from "vitest";
import { sampleContent, templateInfo, TEMPLATES, templatesIn } from "../../src/compose/registry/index.ts";
import type { Lang, Slot } from "../../src/compose/types.ts";

const LANGS: readonly Lang[] = ["zh-Hant", "zh-Hans", "en"];
/** Characters that exist in one of the two scripts only. */
const SIMPLIFIED = /[们这时对说话发现满乐乔迁业书节岁庆爱亲谢长门问间关车东马鱼龙华图园圆团难双欢开给请让见证计设会议]/;
const TRADITIONAL = /[們這時對說話發現滿樂喬遷業書節歲慶愛親謝長門問間關車東馬魚龍華圖園圓團難雙歡開給請讓見證計設會議]/;
/** "data.ssid" is one level down. */
const at = (content: Record<string, unknown>, key: string): unknown => key.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], content);
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

describe("registry", () => {
  it("has what the app offers", () => {
    const count = (g: Parameters<typeof templatesIn>[0]) => templatesIn(g).length;
    expect(count("card")).toBeGreaterThanOrEqual(20);
    expect(count("stamp")).toBeGreaterThanOrEqual(12);
    expect(count("resume")).toBeGreaterThanOrEqual(8);
    expect(count("document")).toBeGreaterThanOrEqual(7);
    for (const g of ["collage", "long", "evidence", "id", "qr", "barcode"] as const) expect(count(g), g).toBeGreaterThan(0);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    expect(() => templateInfo("card-nope")).toThrow(/card-nope/);
  });

  it("names everything in three languages, each in its own script", () => {
    const labels = (slots: readonly Slot[]): Slot["label"][] => slots.flatMap((s) => [s.label, ...(s.hint ? [s.hint] : []), ...(s.choices ?? []).map((c) => c.label), ...labels(s.fields ?? [])]);
    for (const t of TEMPLATES) {
      for (const name of [t.name, ...labels(t.slots)]) {
        for (const l of LANGS) expect(name[l].trim(), `${t.id} ${l}`).not.toBe("");
        expect(name["zh-Hant"], `${t.id}: Simplified in Traditional`).not.toMatch(SIMPLIFIED);
        expect(name["zh-Hans"], `${t.id}: Traditional in Simplified`).not.toMatch(TRADITIONAL);
        expect(name.en, `${t.id}: English`).not.toMatch(/[\u4e00-\u9fff]/);
      }
    }
  });

  it("gives sample content that fits its own form", () => {
    for (const t of TEMPLATES) {
      for (const lang of LANGS) {
        const s = sampleContent(t.id, lang);
        const keys = new Set(t.slots.map((x) => x.key));
        if (t.group === "card" || t.group === "document") for (const k of Object.keys(s)) expect(keys, `${t.id} ${lang}`).toContain(k);
        for (const slot of t.slots) {
          const v = at(s, slot.key);
          if (slot.required && slot.kind !== "photo" && slot.kind !== "photos") expect(v, `${t.id}.${slot.key} ${lang}`).toBeTruthy();
          if (slot.max && typeof v === "string" && lang !== "en") expect([...v].length, `${t.id}.${slot.key} ${lang}`).toBeLessThanOrEqual(slot.max);
        }
        for (const text of strings(s)) {
          if (lang === "zh-Hant") expect(text, t.id).not.toMatch(SIMPLIFIED);
          if (lang === "zh-Hans") expect(text, t.id).not.toMatch(TRADITIONAL);
        }
        // Edited by the person: never the same object twice.
        expect(sampleContent(t.id, lang)).not.toBe(s);
      }
    }
  });
});
