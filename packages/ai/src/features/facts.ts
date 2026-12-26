import { findAll } from "@freedomscan/core";

/** Did a rewritten text lose or add a number, date or amount? Notation may change, values may not. */
export function compareFacts(before: string, after: string): { missing: string[]; added: string[] } {
  const a = factsOf(before);
  const b = factsOf(after);
  const only = (x: Fact[], y: Fact[], other: string): string[] => {
    const have = new Map<string, number>();
    for (const f of y) have.set(f.value, (have.get(f.value) ?? 0) + 1);
    const out: string[] = [];
    for (const f of x) {
      const n = have.get(f.value) ?? 0;
      if (n > 0) have.set(f.value, n - 1);
      // Said twice before and once now is fine; what counts is that it is still there.
      else if (!y.some((g) => g.value === f.value) && !out.includes(f.text) && !inWords(f.value, other)) out.push(f.text);
    }
    return out;
  };
  return { missing: only(a, b, after), added: only(b, a, before) };
}

const HAN = "〇一二三四五六七八九";
const EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** 「五月三號」 and "5 月 3 日", "three months" and "3 months": the same number, written out. */
function inWords(value: string, text: string): boolean {
  if (!/^n\d{1,2}$/.test(value)) return false;
  const n = Number(value.slice(1));
  const tens = Math.floor(n / 10);
  const han = n === 2 ? "[二兩两]" : (tens > 1 ? HAN[tens]! : "") + (tens > 0 ? "十" : "") + (n % 10 > 0 || n === 0 ? HAN[n % 10]! : "");
  const digit = "[〇零一二三四五六七八九十百千兩两]";
  return new RegExp(`(?:^|[^${digit.slice(1)})${han}(?!${digit})`).test(text) || (n < EN.length && new RegExp(`\\b${EN[n]!}\\b`, "i").test(text));
}

interface Fact {
  value: string;
  text: string;
}

/** "Page 2 of 5", 「第 2 頁」, "- 2 -", "2 / 5", or a number alone at the very end: not part of the content. */
const PAGE_NUMBER = /^[ \t]*(?:(?:page|p\.|seite|página|pagina)[ \t]*\d{1,4}(?:[ \t]*(?:of|\/|von|de|di)[ \t]*\d{1,4})?|第[ \t]*\d{1,4}[ \t]*[頁页](?:[ \t]*[,，/]?[ \t]*共[ \t]*\d{1,4}[ \t]*[頁页])?|[-–—][ \t]*\d{1,4}[ \t]*[-–—]|\d{1,3}[ \t]*(?:\/|of)[ \t]*\d{1,3}|\d{1,3}\s*$(?![\s\S]))[ \t]*$/gim;

function factsOf(text: string): Fact[] {
  const out: Fact[] = [];
  let rest = text.replace(PAGE_NUMBER, (m) => " ".repeat(m.length));
  const take = (found: { start: number; end: number; text: string; value: string }[], tag: string): void => {
    for (const f of found) {
      out.push({ value: tag + f.value, text: f.text });
      rest = rest.slice(0, f.start) + " ".repeat(f.end - f.start) + rest.slice(f.end);
    }
  };
  take(findAll(rest, { kind: "date" }), "d");
  take(findAll(rest, { kind: "amount" }), "a");
  const re = /[0-9０-９][0-9０-９.,:/-]*/g;
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    const plain = m[0].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[.,:/-]+$/, "");
    // List numbers come and go with the layout.
    if ((m.index === 0 || rest[m.index - 1] === "\n") && /^\d{1,2}$/.test(plain) && /^[.)、．]/.test(rest.slice(m.index + plain.length))) continue;
    out.push({ value: `n${plain.replace(/,(?=\d{3})/g, "").replace(/^0+(?=\d)/, "")}`, text: plain });
  }
  // The same amount with or without its currency word is the same number.
  return out.map((f) => (f.value.startsWith("a") ? { ...f, value: `n${f.value.slice(1)}` } : f));
}
