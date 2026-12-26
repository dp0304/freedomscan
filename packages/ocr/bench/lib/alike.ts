/** How alike two texts are, as the benches count it. */

/** Width variants (（ and (, １ and 1) and spaces do not count as errors. */
export const fold = (s: string): string =>
  s
    .normalize("NFKC")
    .replace(/[\s\u200b]/g, "")
    .replace(/[\u2010-\u2015\u2212\uff0d﹣]/g, "-")
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[·•・]/g, "·")
    .replace(/[~～〜]/g, "~")
    .replace(/[¥￥]/g, "¥")
    .replace(/[☐❑❒]/g, "□");

export function editDistance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (!x.length || !y.length) return x.length + y.length;
  let prev = Int32Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Int32Array(y.length + 1);
    cur[0] = i;
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length]!;
}

export const similarity = (a: string, b: string): number => {
  const x = fold(a);
  const y = fold(b);
  const n = Math.max(x.length, y.length);
  return n ? 1 - editDistance(x, y) / n : 1;
};
