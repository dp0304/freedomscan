import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hue, semantic, shadow } from "../src/tokens.ts";

/** WCAG 2.x relative luminance / contrast for #RRGGBB. */
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe.each(["light", "dark"] as const)("semantic colours (%s) meet WCAG 2.2 AA", (scheme) => {
  const c = semantic[scheme];
  const surfaces = { bg: c.bg, bgSecondary: c.bgSecondary, surface: c.surface, elevated: c.elevated };

  it.each(["text", "textSecondary", "textTertiary"] as const)("%s ≥ 4.5:1 on every surface", (role) => {
    for (const [name, bg] of Object.entries(surfaces)) expect(contrast(c[role], bg), `${role} on ${name}`).toBeGreaterThanOrEqual(4.5);
  });

  it("primary ≥ 4.5:1 on bg/surface/elevated, onPrimary ≥ 4.5:1 on primary", () => {
    for (const bg of [c.bg, c.surface, c.elevated]) expect(contrast(c.primary, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.onPrimary, c.primary)).toBeGreaterThanOrEqual(4.5);
  });

  it("primaryText ≥ 4.5:1 on primarySubtle and primarySubtleStrong", () => {
    expect(contrast(c.primaryText, c.primarySubtle)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.primaryText, c.primarySubtleStrong)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["success", "warning", "danger"] as const)("%s ≥ 4.5:1 on its tint and on surface", (role) => {
    expect(contrast(c[role], c[`${role}Bg`])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c[role], c.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it("borderControl ≥ 3:1 on surface (non-text contrast)", () => {
    expect(contrast(c.borderControl, c.surface)).toBeGreaterThanOrEqual(3);
  });

  it("inverse pair ≥ 4.5:1", () => {
    expect(contrast(c.onInverse, c.inverse)).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each(Object.entries(hue))("hue %s", (_, h) => {
  it("carries white glyphs (≥ 3:1) and readable text on both tints", () => {
    expect(contrast("#FFFFFF", h.deep)).toBeGreaterThanOrEqual(3);
    for (const scheme of ["light", "dark"] as const) {
      expect(contrast(h[scheme].text, h[scheme].tint), `${scheme} tint`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(h[scheme].text, h[scheme].tint2), `${scheme} tint2`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("tokens.css mirrors tokens.ts", () => {
  const css = readFileSync(`${import.meta.dirname}/../src/tokens.css`, "utf8");
  /** Variables of the rule that starts with `selector`. */
  const vars = (selector: string) => {
    const from = css.indexOf(selector);
    const body = css.slice(css.indexOf("{", from) + 1, css.indexOf("}", from));
    return new Map([...body.matchAll(/(--fs-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.replace(/\s+/g, " ").trim()]));
  };
  const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, "").replace(/0(\.\d)/g, "$1").replace(/(\.\d*?)0+(?=[,)])/g, "$1");
  const light = vars(":root {");
  const sheets = { light: [light], dark: [vars(':root:not([data-theme="light"])'), vars(':root[data-theme="dark"]')] };

  it.each(["light", "dark"] as const)("roles, shadows and hues (%s)", (scheme) => {
    for (const sheet of sheets[scheme]) {
      // Values that are the same in both modes stand in :root only.
      const value = (name: string) => sheet.get(name) ?? light.get(name);
      for (const [k, v] of Object.entries(semantic[scheme])) expect(plain(value(`--fs-${kebab(k)}`) ?? "missing"), k).toBe(plain(v));
      for (const [k, v] of Object.entries(shadow[scheme])) expect(plain(value(`--fs-shadow-${k}`) ?? "missing"), `shadow ${k}`).toBe(plain(v));
      for (const [name, h] of Object.entries(hue)) {
        for (const k of ["soft", "main", "deep"] as const) expect(value(`--fs-hue-${name}-${k}`)).toBe(h[k].toLowerCase());
        for (const k of ["tint", "tint2", "text"] as const) expect(value(`--fs-hue-${name}-${k}`)).toBe(h[scheme][k].toLowerCase());
      }
    }
  });
});
