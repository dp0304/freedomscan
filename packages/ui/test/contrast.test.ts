import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canvas, chosen, forest, gradient, hue, semantic, shadow } from "../src/tokens.ts";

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

/** `rgba()` laid over an opaque colour. */
const over = (top: string, ground: string) => {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(top.replace(/\s/g, ""));
  if (!m) return top;
  const a = Number(m[4]);
  return `#${[1, 3, 5].map((i, n) => Math.round(Number(m[n + 1]) * a + parseInt(ground.slice(i, i + 2), 16) * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
};

describe.each(["light", "dark"] as const)("the green ground of the apps (%s)", (scheme) => {
  const v = canvas[scheme];
  // Both ends of the gradient, and what shines through: cards of the second rank, wells, the bar at the bottom.
  const grounds = { from: v.from, to: v.to, "quiet on from": over(v.quiet, v.from), "quiet on to": over(v.quiet, v.to), "well on from": over(v.well, v.from), "well on to": over(v.well, v.to) };
  // The bars at the bottom have a ground and inks of their own.
  const f = forest[scheme];
  const bars = { forest: f.ground, "well on forest": over(v.well, f.ground) };

  it.each(["text", "textSecondary", "textTertiary", "primary", "primaryText", "success", "warning", "danger"] as const)("%s ≥ 4.5:1 everywhere on it", (role) => {
    for (const [name, bg] of Object.entries(grounds)) expect(contrast(v[role], bg), `${role} on ${name}`).toBeGreaterThanOrEqual(4.5);
    for (const [name, bg] of Object.entries(bars)) expect(contrast(f[role], bg), `${role} on ${name}`).toBeGreaterThanOrEqual(4.5);
  });

  it("controls and glyphs ≥ 3:1", () => {
    for (const [name, bg] of Object.entries(grounds)) for (const role of ["borderControl", "focus"] as const) expect(contrast(v[role], bg), `${role} on ${name}`).toBeGreaterThanOrEqual(3);
    for (const [name, bg] of Object.entries(bars)) for (const role of ["borderControl", "focus"] as const) expect(contrast(f[role], bg), `${role} on ${name}`).toBeGreaterThanOrEqual(3);
  });

  it("the chosen one and the bars stand out from the ground, and the ink on them is readable", () => {
    const c = chosen[scheme];
    expect(contrast(c.ink, c.fill)).toBeGreaterThanOrEqual(4.5);
    for (const bg of [v.from, v.to, over(v.quiet, v.to), semantic[scheme].surface]) expect(contrast(c.fill, bg), bg).toBeGreaterThanOrEqual(3);
  });

  it("the accent is no ink in light mode: it would be gone on the pale ground", () => {
    if (scheme === "light") for (const ground of [canvas.light, semantic.light]) for (const role of ["primary", "primaryText", "focus"] as const) expect(ground[role]).not.toBe(semantic.light.accent);
  });

  it("the well is a well on cards, too: every ink stays readable in it", () => {
    const c = semantic[scheme];
    for (const card of [c.surface, c.elevated]) for (const role of ["text", "textSecondary", "textTertiary", "primary"] as const) expect(contrast(c[role], over(v.well, card)), role).toBeGreaterThanOrEqual(4.5);
  });
});

it("tells a role from its colour: no ink of the light mode means two things", () => {
  const roles = ["text", "textSecondary", "textTertiary", "textDisabled", "primary", "primaryText", "borderControl", "success", "warning", "danger"] as const;
  const means = new Map<string, string>();
  for (const ground of [canvas.light, forest.light, semantic.light]) for (const role of roles) expect(means.set(ground[role], means.get(ground[role]) ?? role).get(ground[role]), ground[role]).toBe(role);
});

describe.each(["light", "dark"] as const)("fills (%s)", (scheme) => {
  const c = semantic[scheme];
  it("words on the accent, on its pressed tone, on the brand gradient and on counters ≥ 4.5:1", () => {
    for (const bg of [c.accent, c.accentPressed, gradient.brand.from, gradient.brand.via, gradient.brand.to]) expect(contrast(c.onAccent, bg), bg).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.onBadge, c.badge)).toBeGreaterThanOrEqual(4.5);
  });
  it("text stays readable on the chosen row and on the tints of a state", () => {
    for (const role of ["text", "textSecondary"] as const) for (const bg of ["primarySubtle", "primarySubtleStrong", "successBg", "warningBg", "dangerBg"] as const) expect(contrast(c[role], c[bg]), `${role} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each(Object.entries(hue))("hue %s", (_, h) => {
  it("carries white glyphs (≥ 3:1) and readable text on both tints", () => {
    expect(contrast("#FFFFFF", h.main)).toBeGreaterThanOrEqual(3);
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
