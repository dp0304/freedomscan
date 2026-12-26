/** Every code the package can draw, read back in Chrome. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { qrText } from "../../src/compose/code/payload.ts";
import { sampleContent } from "../../src/compose/registry/index.ts";
import type { BarcodeData, QrData, QrStyle } from "../../src/compose/types.ts";
import { type Chrome, hasChrome, startChrome } from "./chrome.ts";
import type { Case, Result } from "./decode.worker.ts";

let chrome: Chrome;
beforeAll(async () => {
  if (hasChrome) chrome = await startChrome();
}, 60_000);
afterAll(async () => chrome?.close());

const decode = (cases: readonly Case[]): Promise<Result[]> => chrome.run<Result[]>("./decode.worker.ts", cases);

describe.skipIf(!hasChrome)("drawn codes", () => {
  it("reads every template of the registry, clean and as a poor photo", async () => {
    const results = await decode([]);
    expect(results.length).toBeGreaterThanOrEqual(20);
    for (const r of results) {
      const id = r.name.split(" ")[0] as string;
      const s = sampleContent<{ data: QrData } & BarcodeData>(id, "zh-Hant");
      const want = id === "barcode-ean13" ? "2000000014876" : id === "barcode-code128" ? "FS-2027-0148" : qrText(s.data);
      expect(r.clean, `${r.name}, clean`).toBe(want);
      expect(r.camera, `${r.name}, photographed`).toBe(want);
    }
  }, 60_000);

  it("reads every combination of dots, eyes and picture", async () => {
    const url = "https://example.com/reservations?table=12&date=2027-04-10";
    const cases: Case[] = [];
    for (const dots of ["square", "rounded", "dots", "fluid"] as const) {
      for (const eyes of ["square", "rounded", "circle", "leaf"] as const) {
        for (const logo of [false, true]) cases.push({ name: `${dots}/${eyes}${logo ? "/picture" : ""}`, want: url, kind: "qr", data: url, logo, style: { dots, eyes, size: 640 } });
      }
    }
    for (const r of await decode(cases)) {
      expect(r.clean, r.name).toBe(url);
      expect(r.camera, `${r.name}, photographed`).toBe(url);
      expect(r.jsqr, `${r.name}, second decoder`).toBe(url);
    }
  }, 60_000);

  it("keeps enough contrast for pale colours and long texts", async () => {
    const long = `${"很長的內容也要能掃描。".repeat(18)}end`;
    const styles: [string, string, QrStyle][] = [
      ["pale yellow", "hello", { color: "#FFE36B" }],
      ["pale gradient", "hello", { color: "#FFC2D1", color2: "#BDE0FE", dots: "fluid" }],
      ["on a tint", "hello", { color: "#7A1F3D", background: "#FBE9E7" }],
      ["long text", long, { dots: "rounded", eyes: "rounded", size: 1024 }],
      ["tiny", "https://example.com", { size: 132 }],
    ];
    const results = await decode(styles.map(([name, want, style]) => ({ name, want, kind: "qr", data: want, style })));
    results.forEach((r, i) => expect(r.clean, r.name).toBe(styles[i]?.[1]));
  }, 60_000);
});
