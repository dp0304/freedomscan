/**
 * Unicode fonts for PDF text the built-in Latin fonts cannot show (watermarks, text → PDF, forms
 * in Chinese, Japanese, Korean…). CJK fonts are large, so none is bundled: a deployment drops
 * TTF/OTF files into `public/fonts/` named `<language>.ttf` (e.g. `zh-Hant.ttf`, `ja.ttf`) or
 * `default.ttf`. Without one, @freedomscan/pdf reports `font_required` and the tool says so.
 */
import type { FontRequest, FontSource } from "@freedomscan/pdf";

const cache = new Map<string, Promise<Uint8Array | null>>();

/** TrueType (0x00010000 / "true"), OpenType CFF ("OTTO") or a collection ("ttcf"). */
export function isFontFile(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
  return (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || tag === "OTTO" || tag === "true" || tag === "ttcf";
}

function fetchFont(name: string): Promise<Uint8Array | null> {
  let p = cache.get(name);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}fonts/${name}.ttf`)
      .then(async (res) => {
        if (!res.ok) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        return isFontFile(bytes) ? bytes : null; // SPA hosts answer unknown paths with index.html
      })
      .catch(() => null);
    cache.set(name, p);
  }
  return p;
}

/** Best guess of the language a piece of text is written in, for picking a font file. */
export function fontLanguageFor(text: string, uiLang = ""): string {
  if (/[\u3040-\u30ff]/u.test(text)) return "ja";
  if (/[\uac00-\ud7af]/u.test(text)) return "ko";
  if (/\p{Script=Han}/u.test(text)) return /^(zh|ja)/.test(uiLang) ? uiLang : "zh-Hant";
  return uiLang || "default";
}

export async function loadPdfFont(req: FontRequest): Promise<FontSource | null> {
  const uiLang = typeof document === "undefined" ? "" : document.documentElement.lang;
  const lang = req.language ?? fontLanguageFor(req.text, uiLang);
  const names = [...new Set([lang, lang.split("-")[0], "default"])];
  for (const name of names) {
    const bytes = await fetchFont(name);
    if (bytes) return bytes;
  }
  return null;
}
