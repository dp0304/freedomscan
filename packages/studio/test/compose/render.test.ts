/** Every template drawn in Chrome: nothing blank, nothing over an edge, no text over another or too pale to read, the same picture twice. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEMPLATES } from "../../src/compose/registry/index.ts";
import type { Lang, TemplateInfo } from "../../src/compose/types.ts";
import { type Chrome, hasChrome, startChrome } from "./chrome.ts";
import type { Job, LayerReport, Report } from "./render.worker.ts";

let chrome: Chrome;
beforeAll(async () => {
  if (hasChrome) chrome = await startChrome();
}, 60_000);
afterAll(async () => chrome?.close());

const render = (jobs: readonly Job[]): Promise<Report[]> => chrome.run<Report[]>("./render.worker.ts", jobs);
/** Forms people type into; the others are drawn from pictures and options. */
const TYPED = new Set(["card", "stamp", "evidence", "resume", "document"]);
/** Every shape once per language, with and without a picture in turn. */
const variants = (t: TemplateInfo, lang: Lang, texts: Job["texts"]): Job[] => {
  const job: Job = { id: t.id, lang, texts, width: 360 };
  const turn = (i: number): boolean => (i + (lang === "en" ? 1 : 0)) % 2 === 0;
  if (t.group === "card") return (t.aspects ?? ["3:4"]).map((aspect, i) => ({ ...job, aspect, photo: turn(i) }));
  if (t.group === "stamp") return ([[600, 800], [1000, 360], [300, 900]] as const).map((size) => ({ ...job, size: [...size] }));
  return [{ ...job, photo: turn(0) }];
};

describe.skipIf(!hasChrome)("rendered templates", () => {
  it("draws every sample in three languages", async () => {
    const jobs = TEMPLATES.flatMap((t) => (["zh-Hant", "zh-Hans", "en"] as const).flatMap((l) => variants(t, l, "sample")));
    for (const r of await render(jobs)) {
      expect(r.ink, r.name).toBeGreaterThan(0.02);
      // The watermark of a card copy runs over everything on purpose.
      if (r.name.startsWith("id-")) continue;
      expect(r.outside, r.name).toEqual([]);
      expect(r.covered, r.name).toEqual([]);
      expect(r.faint, r.name).toEqual([]);
    }
  }, 90_000);

  it("holds texts three times too long and forms left empty", async () => {
    const typed = TEMPLATES.filter((t) => TYPED.has(t.group));
    const jobs = [...typed.flatMap((t) => [...variants(t, "zh-Hant", "long"), ...variants(t, "en", "long")]), ...typed.flatMap((t) => variants(t, "zh-Hans", "none"))];
    for (const r of await render(jobs)) {
      expect(r.outside, r.name).toEqual([]);
      expect(r.covered, r.name).toEqual([]);
    }
  }, 120_000);

  it("draws the same picture every time", async () => {
    const jobs = TEMPLATES.map((t) => variants(t, "en", "sample")[0] as Job);
    const [a, b] = [await render(jobs), await render(jobs)];
    a.forEach((r, i) => expect(b[i]?.hash, r.name).toBe(r.hash));
  }, 60_000);

  it("gives the live preview the very pixels of the stamped photo", async () => {
    for (const l of await chrome.run<LayerReport[]>("./render.worker.ts", "layers")) {
      expect(l, l.name).toMatchObject({ inside: true, corner: true, same: true });
      // Shadows fade out before the layer ends.
      expect(l.edge, l.name).toBeLessThanOrEqual(6);
    }
  }, 60_000);
});
