import { describe, expect, it } from "vitest";
import { visit } from "../scripts/first-load.ts";

const chunk = (fileName: string, more: { code?: string; imports?: string[]; moduleIds?: string[]; isEntry?: boolean; css?: string[] } = {}) => ({
  type: "chunk" as const,
  fileName,
  code: more.code ?? fileName,
  imports: more.imports ?? [],
  moduleIds: more.moduleIds ?? [],
  isEntry: more.isEntry ?? false,
  viteMetadata: { importedCss: new Set(more.css ?? []) },
});
const bundleOf = (...files: ({ fileName: string } & Parameters<typeof visit>[0][string])[]) => Object.fromEntries(files.map((f) => [f.fileName, f]));
/** Text that doesn't get smaller. */
const noise = (kb: number) => Array.from({ length: kb * 64 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0).toString(36).padStart(8, "0") + (Math.imul(i + 7, 1597334677) >>> 0).toString(36).padStart(8, "0")).join("");

describe("what a visit loads", () => {
  it("is the start and the page with all they import, styles too, each file once", () => {
    const bundle = bundleOf(
      chunk("start.js", { isEntry: true, imports: ["shared.js"], css: ["start.css"], code: noise(8) }),
      chunk("shared.js", { code: noise(4) }),
      chunk("home.js", { imports: ["shared.js"], moduleIds: ["/app/src/features/home/HomeScreen.tsx"], code: noise(2) }),
      chunk("other.js", { code: noise(64) }),
      { type: "asset", fileName: "start.css", source: noise(2) },
    );
    const [start, home] = [visit(bundle, []), visit(bundle, ["/home/HomeScreen.tsx"])];
    expect(home.kb).toBeGreaterThan(start.kb);
    expect(home.kb).toBeLessThan(start.kb * 1.4);
    expect(home.later).toEqual([]);
  });

  it("tells what could have waited", () => {
    const bundle = bundleOf(
      chunk("start.js", { isEntry: true, imports: ["pdf.js"], moduleIds: ["/repo/packages/pdf/src/setup.ts", "/repo/node_modules/pdfjs-dist/build/pdf.worker.min.mjs?url"] }),
      chunk("pdf.js", { moduleIds: ["/repo/node_modules/pdfjs-dist/build/pdf.mjs", "/repo/packages/core/src/search/index.ts"] }),
    );
    expect(visit(bundle, []).later).toEqual(["/repo/node_modules/pdfjs-dist/build/pdf.mjs", "/repo/packages/core/src/search/index.ts"]);
  });

  it("doesn't pass over a page that has another name by now", () => {
    expect(() => visit(bundleOf(chunk("start.js", { isEntry: true })), ["/home/HomeScreen.tsx"])).toThrow("HomeScreen");
  });
});
