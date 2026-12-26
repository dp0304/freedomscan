/** LaTeX set as people know it (KaTeX), and as MathML for other programs. Only with the tool that needs it: it is large. */
import { shownTex } from "@freedomscan/ocr/formula";
import katex from "katex";
import "katex/dist/katex.min.css";

const RULES = { displayMode: true, throwOnError: true, strict: "ignore", trust: false, maxExpand: 300 } as const;

/** HTML of KaTeX's own making (what was typed is escaped); null: the LaTeX isn't finished, or wrong. `displayMode`: on a line of its own, not within one. */
export function typeset(tex: string, displayMode = true): string | null {
  if (!tex.trim()) return null;
  try {
    return katex.renderToString(shownTex(tex), { ...RULES, displayMode, output: "htmlAndMathml" });
  } catch {
    return null;
  }
}

/** For Word, web pages and other programs; null as above. */
export function mathMl(tex: string): string | null {
  if (!tex.trim()) return null;
  try {
    const page = katex.renderToString(shownTex(tex), { ...RULES, output: "mathml" });
    // KaTeX keeps the LaTeX inside as a note; programs that don't know notes would show it.
    return (/<math[\s\S]*<\/math>/.exec(page)?.[0] ?? "").replace(/<annotation[\s\S]*?<\/annotation>/g, "").replace(/<\/?semantics>/g, "") || null;
  } catch {
    return null;
  }
}
