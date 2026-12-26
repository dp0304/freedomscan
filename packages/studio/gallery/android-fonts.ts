/**
 * Shows the pages as a phone would: maps every CSS font the way Android resolves it (fonts.xml), to
 * font files copied from a device. On Android only a few family names exist, everything Chinese
 * comes from Noto Sans CJK, or from Noto Serif CJK (one weight) behind the `serif` family.
 *
 * Files expected in the folder given with `--android-fonts`: Roboto-Regular.ttf, NotoSerif-*.ttf,
 * DancingScript-Regular.ttf, ComingSoon.ttf, DroidSansMono.ttf, CutiveMono.ttf, and sans-tc.otf,
 * sans-sc.otf, serif-tc.otf, serif-sc.otf taken out of the two .ttc collections.
 */

const FACES: readonly { family: string; file: string; weight?: string; style?: string; stretch?: string }[] = [
  { family: "a-roboto", file: "Roboto-Regular.ttf", weight: "100 900", stretch: "75% 100%" },
  { family: "a-serif", file: "NotoSerif-Regular.ttf", weight: "400" },
  { family: "a-serif", file: "NotoSerif-Bold.ttf", weight: "700" },
  { family: "a-serif", file: "NotoSerif-Italic.ttf", weight: "400", style: "italic" },
  { family: "a-serif", file: "NotoSerif-BoldItalic.ttf", weight: "700", style: "italic" },
  { family: "a-cursive", file: "DancingScript-Regular.ttf", weight: "400 700" },
  { family: "a-casual", file: "ComingSoon.ttf" },
  { family: "a-mono", file: "DroidSansMono.ttf" },
  { family: "a-serif-mono", file: "CutiveMono.ttf" },
  { family: "a-sans-tc", file: "sans-tc.otf", weight: "100 900" },
  { family: "a-sans-sc", file: "sans-sc.otf", weight: "100 900" },
  { family: "a-serif-tc", file: "serif-tc.otf", weight: "400" },
  { family: "a-serif-sc", file: "serif-sc.otf", weight: "400" },
];

/** Names and aliases of fonts.xml, lower case. */
const NAMES: Record<string, string> = {
  "sans-serif": "a-roboto", roboto: "a-roboto", arial: "a-roboto", helvetica: "a-roboto", tahoma: "a-roboto", verdana: "a-roboto", "system-ui": "a-roboto", "-apple-system": "",
  serif: "a-serif", times: "a-serif", "times new roman": "a-serif", palatino: "a-serif", georgia: "a-serif", baskerville: "a-serif", goudy: "a-serif", fantasy: "a-serif",
  monospace: "a-mono", monaco: "a-mono", courier: "a-serif-mono", "courier new": "a-serif-mono",
  cursive: "a-cursive", casual: "a-casual",
  "sans-serif-condensed": "a-roboto-condensed",
};

export async function useAndroidFonts(base: string): Promise<void> {
  const fonts = (self as unknown as { fonts: FontFaceSet }).fonts;
  await Promise.all(
    FACES.map(async (f) => {
      const face = new FontFace(f.family, `url(${base}/${f.file})`, { ...(f.weight ? { weight: f.weight } : {}), ...(f.style ? { style: f.style } : {}), ...(f.stretch ? { stretch: f.stretch } : {}) });
      fonts.add(await face.load());
    }),
  );
  const proto = OffscreenCanvasRenderingContext2D.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "font") as PropertyDescriptor;
  const cache = new Map<string, string>();
  Object.defineProperty(proto, "font", {
    configurable: true,
    get(this: OffscreenCanvasRenderingContext2D) {
      return (original.get as () => string).call(this);
    },
    set(this: OffscreenCanvasRenderingContext2D, value: string) {
      let mapped = cache.get(value);
      if (mapped === undefined) cache.set(value, (mapped = resolve(value)));
      (original.set as (v: string) => void).call(this, mapped);
    },
  });
}

function resolve(value: string): string {
  const m = /^(.*?\d(?:\.\d+)?px(?:\/\S+)?)\s+(.*)$/.exec(value);
  if (!m) return value;
  const list = (m[2] as string).split(",").map((s) => s.trim().replace(/^["']|["']$/g, ""));
  const found = list.map((n) => NAMES[n.toLowerCase()]).filter((n): n is string => !!n);
  // Which script the text is in is told by the named families in front of the generic one.
  const hans = /\bSC\b|YaHei|SimSun|STSong|KaiTi/.test(m[2] as string) && !/\bTC\b/.test(m[2] as string);
  const serif = found[0] === "a-serif" || found[0] === "a-cursive";
  const han = serif ? (hans ? '"a-serif-sc"' : '"a-serif-tc"') : hans ? '"a-sans-sc"' : '"a-sans-tc"';
  const condensed = found[0] === "a-roboto-condensed";
  const latin = found.length ? `"${condensed ? "a-roboto" : found[0]}"` : '"a-roboto"';
  return `${condensed ? `condensed ${m[1]}` : m[1]} ${latin}, ${han}`;
}
