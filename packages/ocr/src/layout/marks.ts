/** List marks and numbering at the start of a line. */

export interface Mark {
  /** As printed: "1.", "•", "(三)". */
  text: string;
  kind: string;
  /** Position in the numbering, 0 for bullets. */
  number: number;
}

const HAN = "一二三四五六七八九十";
const hanNumber = (s: string): number => {
  const [tens, ones] = s.includes("十") ? s.split("十") : ["", s];
  return (s.includes("十") ? (tens ? HAN.indexOf(tens[0]!) + 1 : 1) * 10 : 0) + (ones ? HAN.indexOf(ones[0]!) + 1 : 0);
};
const roman = (s: string): number => {
  const v: Record<string, number> = { i: 1, v: 5, x: 10 };
  const d = Array.from(s.toLowerCase(), (c) => v[c]!);
  return d.reduce((n, x, i) => n + (x < (d[i + 1] ?? 0) ? -x : x), 0);
};

const RULES: [string, RegExp, (m: string) => number][] = [
  ["bullet", /^[•●○■▪▫◆◇▶►‣⁃∙·✓✔➢➤]\s*/, () => 0],
  ["bullet", /^[-–—*](?=\s+\S)\s*/, () => 0],
  ["box", /^[☐☑☒□](?=\s*\S)\s*/, () => 0],
  ["1.", /^(\d{1,3})[.．](?!\d)\s*/, Number],
  ["1)", /^(\d{1,3})[)）]\s*/, Number],
  ["1、", /^(\d{1,3})、\s*/, Number],
  ["(1)", /^[(（](\d{1,3})[)）]\s*/, Number],
  ["①", /^([①-⑳])\s*/, (s) => s.charCodeAt(0) - 0x245f],
  ["一、", /^([一二三四五六七八九十]{1,3})[、.．]\s*/, hanNumber],
  ["(一)", /^[(（]([一二三四五六七八九十]{1,3})[)）]\s*/, hanNumber],
  ["i.", /^([ivx]{1,5})[.)]\s+/, roman],
  ["a.", /^([a-z])[.)]\s+/, (s) => s.charCodeAt(0) - 96],
  ["(a)", /^[(（]([a-z])[)）]\s*/, (s) => s.charCodeAt(0) - 96],
  ["A.", /^([A-Z])[.．、)）]\s*/, (s) => s.charCodeAt(0) - 64],
  ["§", /^§\s*(\d{1,3})[a-z]?[.)]?\s+/, Number],
  ["α)", /^([α-ω])[).]\s+/, (s) => "αβγδεζηθικλμνξοπρστυφχψω".indexOf(s) + 1],
  ["а)", /^([а-я])\)\s+/, (s) => "абвгдежзиклмн".indexOf(s) + 1],
  ["第", /^第([一二三四五六七八九十\d]{1,4})[条條章节節款]\s*/, (s) => (/\d/.test(s) ? Number(s) : hanNumber(s))],
];

export function markOf(text: string): Mark | null {
  for (const [kind, re, number] of RULES) {
    const m = re.exec(text);
    if (m && m[0].length < text.length) return { text: m[0].trimEnd(), kind, number: m[1] ? number(m[1]) : 0 };
  }
  return null;
}
