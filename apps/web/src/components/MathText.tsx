import { useEffect, useMemo, useState } from "react";

/** Between `$…$`, `$$…$$`, `\(…\)` or `\[…\]`, as people and language models write it. A lone dollar sign is money. */
const FORMULA = /\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g;

export function mathParts(text: string): { text: string; tex: boolean }[] {
  const out: { text: string; tex: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(FORMULA)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), tex: false });
    out.push({ text: (m[1] ?? m[2] ?? m[3] ?? m[4])!.trim(), tex: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), tex: false });
  return out;
}

/** Text with formulas in it, set as in a book. What sets them is large and is fetched when there is one; until then, and where it can't, the LaTeX stands there. */
export function MathText({ children }: { children: string }) {
  const parts = useMemo(() => mathParts(children), [children]);
  const any = parts.some((p) => p.tex);
  const [set, setSet] = useState<((tex: string) => string | null) | null>(null);
  useEffect(() => {
    if (!any || set) return;
    let gone = false;
    void import("../lib/math.ts").then(
      ({ typeset }) => gone || setSet(() => (tex: string) => typeset(tex, false)),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [any, set]);
  return parts.map((p, i) => {
    const html = p.tex && set ? set(p.text) : null;
    // KaTeX writes this itself and escapes what was in the text.
    return html ? <span key={i} dangerouslySetInnerHTML={{ __html: html }} /> : p.text;
  });
}
