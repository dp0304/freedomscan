import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gradient, semantic } from "../src/tokens.ts";

/**
 * What a browser shows before (or without) tokens.css: the colour of its own bars, the ground while the app loads, the icon.
 * These files cannot use a variable, so they are compared with the tokens here.
 */
const read = (path: string) => readFileSync(join(import.meta.dirname, "../../..", path), "utf8");
const themeColours = (html: string) =>
  Object.fromEntries([...html.matchAll(/<meta name="theme-color"[^>]*>/g)].map(([tag]) => [/scheme: (light|dark)/.exec(tag)?.[1], /content="([^"]+)"/.exec(tag)?.[1]?.toUpperCase()]));

describe("what stands outside the style sheets", () => {
  it.each(["apps/web/index.html", "apps/portal/index.html"])("%s: the bars of the browser are the ground of the page", (path) => {
    expect(themeColours(read(path))).toEqual({ light: semantic.light.bg, dark: semantic.dark.bg });
  });

  it("the web app waits on its own ground, and so does the installed one", () => {
    const html = read("apps/web/index.html");
    expect([...html.matchAll(/html \{ background: (#\w{6})/g)].map((m) => m[1]!.toUpperCase())).toEqual([semantic.light.bg, semantic.dark.bg]);
    const manifest = JSON.parse(read("apps/web/public/manifest.webmanifest")) as { background_color: string; theme_color: string };
    expect([manifest.background_color, manifest.theme_color]).toEqual([semantic.light.bg, semantic.light.bg]);
  });

  it("the icons are the brand's", () => {
    for (const path of ["apps/web/public/icon.svg", "apps/portal/public/favicon.svg", "apps/tools/public/favicon.svg"]) expect(read(path)).toBe(read("packages/ui/src/brand/logo-tile.svg"));
    expect(read("apps/web/public/icon-maskable.svg")).toBe(read("packages/ui/src/brand/app-icon.svg"));
    const { from, via, to } = gradient.brand;
    for (const stop of [from, via, to]) expect(read("packages/ui/src/brand/logo-tile.svg")).toContain(stop);
  });
});
