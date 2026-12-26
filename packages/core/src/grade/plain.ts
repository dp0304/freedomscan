/** Maths as models write it (LaTeX) → the plain notation of worksheets: "\\frac{3}{4}" → "3/4". */
export function plainMath(text: string): string {
  if (!/[\\$]/.test(text)) return text;
  let s = text.replace(/\$\$?/g, " ").replace(/\\[()[\]]/g, " ");
  s = s.replace(/\\(?:left|right|displaystyle|,|;|!|:|quad|qquad)(?![a-zA-Z])/g, " ");
  s = s.replace(/\\(?:text|mathrm|mathbf|operatorname|boxed)\s*\{([^{}]*)\}/g, "$1");
  for (let i = 0; i < 6 && /\\[dt]?frac|\\sqrt/.test(s); i++) {
    s = s.replace(/(\d)?\s*\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, whole: string | undefined, a: string, b: string) => {
      const part = (x: string): string => (/^[\s\w.]*$/.test(x) ? x.trim() : `(${x.trim()})`);
      return `${whole ? `${whole} ` : ""}${part(a)}/${part(b)}`;
    });
    s = s.replace(/\\[dt]?frac\s*(\d)\s*(\d)/g, "$1/$2");
    s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, x: string) => (/^\s*[\d.]+\s*$/.test(x) ? `√${x.trim()}` : `√(${x.trim()})`));
  }
  const names: Record<string, string> = {
    times: "×", div: "÷", cdot: "·", ast: "×", le: "≤", leq: "≤", leqslant: "≤", ge: "≥", geq: "≥", geqslant: "≥", lt: "<", gt: ">", ne: "≠", neq: "≠",
    approx: "≈", pm: "±", cdots: "……", ldots: "……", dots: "……", dotsb: "……", square: "□", Box: "□", bigcirc: "○", circ: "°", degree: "°", colon: ":", "%": "%", "{": "(", "}": ")",
  };
  s = s.replace(/\^\s*\{?\s*\\circ\s*\}?/g, "°").replace(/\\([a-zA-Z]+|[%{}])/g, (m, n: string) => names[n] ?? m);
  s = s.replace(/\^\s*\{\s*(\d+)\s*\}/g, "^$1").replace(/\{,\}/g, ",");
  return s.replace(/\\\\/g, "\n").replace(/[{}]/g, "").replace(/~/g, " ");
}
