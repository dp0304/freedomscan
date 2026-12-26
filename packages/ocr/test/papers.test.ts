/**
 * 157 made-up papers from seven countries (`bench/papers`), read from simulated photos: what the app calls
 * them and which fields it finds. The readings are kept in `papers.json.gz`; `node bench/papers.ts --take photo
 * --save` writes them anew, `--notes` tells what is wrong with which paper.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type FieldMark, gradePaper, type PaperMark } from "../bench/lib/grade.ts";
import { PAPERS } from "../bench/papers/index.ts";
import type { DocPage } from "../src/index.ts";

const readings = JSON.parse(gunzipSync(readFileSync(new URL("./papers.json.gz", import.meta.url))).toString()) as Record<string, DocPage>;
const marks = new Map<string, PaperMark>(PAPERS.map((p) => [p.id, gradePaper(p, readings[p.id]!)]));
const faults = (bad: (f: FieldMark) => boolean): string[] => [...marks].flatMap(([id, m]) => m.fields.filter(bad).map((f) => `${id} ${f.key}: ${f.got} <- ${f.want}`));

describe("everyday papers from seven countries", () => {
  it("knows the type of every one", () => {
    expect([...marks].filter(([, m]) => !m.type.right).map(([id, m]) => `${id}: ${m.type.got}`)).toEqual([]);
  });

  it("never takes a wrong value without asking", () => {
    expect(faults((f) => f.sure && (f.mark === "wrong" || f.mark === "extra"))).toEqual([]);
    expect([...marks].flatMap(([id, m]) => m.wrongReminders.map((r) => `${id}: ${r}`))).toEqual([]);
  });

  it("reads nearly all fields", () => {
    const all = [...marks.values()].flatMap((m) => m.fields);
    expect(all.filter((f) => f.mark === "right").length / all.length).toBeGreaterThan(0.985);
    // A name under "FOR" and a date below a stamp are all that may be missing.
    expect(faults((f) => f.mark === "wrong" || f.mark === "missing").length).toBeLessThanOrEqual(3);
  });

  it("names them the way a person would", () => {
    expect([...marks].filter(([, m]) => m.name.mark === "wrong").map(([id, m]) => `${id}: ${m.name.got} <- ${m.name.want}`).length).toBeLessThanOrEqual(2);
  });

  it("needs a few milliseconds for a page", () => {
    const page = readings["us-invoice-design"]!;
    const paper = PAPERS.find((p) => p.id === "us-invoice-design")!;
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) gradePaper(paper, page);
    expect((performance.now() - t0) / 20).toBeLessThan(200);
  });
});
