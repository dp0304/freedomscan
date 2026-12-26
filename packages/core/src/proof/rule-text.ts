/** What can be seen without knowing the language well: doubled words, brackets, quotes, width, mixed scripts. */
import { isHan } from "../util/text.ts";
import { each, lineEnd, lineStart } from "./pages.ts";
import type { Finding, Rule, RuleContext } from "./rule.ts";
import { scriptOf, toSimplified, toTraditional } from "./script.ts";

type Page = { page: number; text: string };
type Push = (f: Omit<Finding, "page">) => void;

// Doubled words ------------------------------------------------------------------------------------

/** Words that are rightly written twice in a row now and then, in any of our languages. */
const TWICE = new Set("had that very really so no bye ha blah do is nous vous die der das sie via piano man logo poco se ne walla pago bora baden".split(" "));
/** After a line break only little words: headings and table cells repeat names. */
const LITTLE = new Set("the a an of to in and or for with on at by from is are be as it this der die das und zu den dem mit le la les de des et un une du el los las y en con il di che per o os da do em um uma".split(" "));

/** Doubled single characters: [character, not after one of these, not before one of these]. */
const HAN_TWICE: [string, string, string][] = [
  ["的", "目標标中有靶", "確确士"],
  ["是", "於于但還还可就都正要算凡總总只便若既", "非否的日"],
  ["我", "", ""],
  ["你", "", ""],
  ["於", "對对關关由至終终位屬属等基鑒鉴過过", ""],
  ["于", "对关由至终位属等基鉴过", ""],
  ["和", "", "氣气美睦平"],
  ["與", "參给給授賦", ""],
  ["与", "参给授赋", ""],
  ["及", "", "時时格早物"],
  ["或", "", ""],
  ["把", "", "手關关握"],
  ["之", "", ""],
  ["其", "", ""],
  ["也", "", ""],
  ["因", "原主起成誘诱病死肇內内外遠远近基", "果"],
  ["就", "", "業业讀读職职醫医座近緒绪任"],
  ["不", "", ""],
  ["這", "", ""],
  ["这", "", ""],
  ["請", "申邀聲敬懇", ""],
  ["请", "申邀声敬恳", ""],
];
const HAN_WORDS = "我們|我们|你們|你们|他們|他们|因為|因为|所以|可以|已經|已经|如果|但是|以及|並且|并且|應該|应该|必須|必须|或者|而且|然後|然后|由於|由于|對於|对于|關於|关于|根據|根据|本公司|本人|甲方|乙方|丙方|雙方|双方|這個|这个|那個|那个|什麼|什么|沒有|没有|就是|不是|還是|还是|是否|進行|进行|目前|其中|其他|包括|為了|为了|除了|需要|應於|应于|以上|以下|本合約|本契約|本合同|本協議|本协议";

function doubled({ text }: Page, { r }: RuleContext, push: Push): void {
  const words: { w: string; s: number; e: number }[] = [];
  each(/[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ'’]*/g, text, (m) => words.push({ w: m[0], s: m.index, e: m.index + m[0].length }));
  for (let i = 1; i < words.length; i++) {
    const [a, b] = [words[i - 1]!, words[i]!];
    const w = b.w.toLowerCase();
    if (a.w.toLowerCase() !== w || TWICE.has(w)) continue;
    const gap = text.slice(a.e, b.s);
    if (!/^(?: {1,2}|\r?\n)$/.test(gap) || (gap.includes("\n") && !LITTLE.has(w))) continue;
    if (w.length < 2 && w !== "a") continue;
    // "Pago Pago", "Option A A": names and codes keep their capitals; "The the" does not.
    if (/^[A-ZÀ-Þ]/.test(b.w) && !(b.w === b.w.toUpperCase() && LITTLE.has(w) && b.w.length > 1)) continue;
    // Parts of codes and paths: "a-a", "x x 2", "file.js js/other.js".
    if (/[-\d/._]/.test(text[a.s - 1] ?? "") || /^(?:[-\d/_@]|\.[A-Za-z])/.test(text.slice(b.e, b.e + 2))) continue;
    push({ start: a.e, end: b.e, after: "", kind: "repeated", severity: "warning", reason: r.doubled(b.w), confidence: LITTLE.has(w) ? 0.95 : 0.8 });
  }
  for (const [c, notAfter, notBefore] of HAN_TWICE) {
    let i = -1;
    while ((i = text.indexOf(c + c, i + 1)) >= 0) {
      const [prev, next] = [text[i - 1] ?? "", text[i + 2 * c.length] ?? ""];
      if ((prev && notAfter.includes(prev)) || (next && notBefore.includes(next)) || prev === c || next === c) continue;
      push({ start: i + c.length, end: i + 2 * c.length, after: "", kind: "repeated", severity: "warning", reason: r.doubled(c), confidence: 0.85 });
    }
  }
  each(new RegExp(`(${HAN_WORDS})\\1`, "g"), text, (m) => {
    push({ start: m.index + m[1]!.length, end: m.index + m[0].length, after: "", kind: "repeated", severity: "warning", reason: r.doubled(m[1]!), confidence: 0.92 });
  });
  // The same piece of a sentence pasted twice.
  each(/([\u4e00-\u9fff]{4,16})\1/g, text, (m) => {
    if (new Set(m[1]!).size < 3) return;
    push({ start: m.index + m[1]!.length, end: m.index + m[0].length, after: "", kind: "repeated", severity: "warning", reason: r.doubled(m[1]!), confidence: 0.85 });
  });
}

// Brackets and quotes --------------------------------------------------------------------------------

const PAIRS: Record<string, string> = { "(": ")", "（": "）", "[": "]", "［": "］", "【": "】", "〔": "〕", "「": "」", "『": "』", "《": "》", "〈": "〉", "“": "”", "{": "}", "«": "»" };
const CLOSERS: Record<string, string> = {};
for (const o of Object.keys(PAIRS)) CLOSERS[PAIRS[o]!] = o;
/** Half-width and full-width forms are the same bracket. */
const kin = (c: string): string => ({ "（": "(", "）": ")", "［": "[", "］": "]" })[c] ?? c;

function brackets(pages: readonly Page[], { r }: RuleContext, push: (page: number, f: Omit<Finding, "page">) => void): void {
  const stack: { c: string; page: number; i: number; nth: number }[] = [];
  pages.forEach(({ page, text }, nth) => {
    const german = /„/.test(text);
    // »so« instead of «so»: then these signs open and close the other way round.
    const turned = /(?:^|\s)»\S/.test(text) && !/(?:^|\s)«\s?\S/.test(text);
    for (let i = 0; i < text.length; i++) {
      const c = text[i]!;
      if (german && (c === "„" || c === "“")) {
        if (c === "„") stack.push({ c, page, i, nth });
        else if (stack[stack.length - 1]?.c === "„") stack.pop();
        continue;
      }
      if (german && c === "”" && stack[stack.length - 1]?.c === "„") {
        stack.pop();
        continue;
      }
      if ((c === "«" || c === "»") && turned) continue;
      if (PAIRS[c]) {
        // ":(" and "[0, 1)" are no brackets around text.
        if ((c === "(" && /[:;=]-?$/.test(text.slice(Math.max(0, i - 2), i))) || /^[([]\s*[-+−\d.,∞\s]+[,;][-+−\d.,∞\s]+[)\]]/.test(text.slice(i, i + 24))) {
          const m = /^[([]\s*[-+−\d.,∞\s]+[,;][-+−\d.,∞\s]+[)\]]/.exec(text.slice(i, i + 24));
          if (m) i += m[0].length - 1;
          continue;
        }
        stack.push({ c, page, i, nth });
        continue;
      }
      const open = CLOSERS[c];
      if (!open) continue;
      if (c === ")" || c === "）") {
        const before = text.slice(Math.max(lineStart(text, i), i - 8), i);
        // 1) a) iv) 二） in front of an item, and ":)". Inside brackets, "(see 1) and 2))", only when another ")" follows.
        const item = /(?:^|[^\d\s][\s]+|^\s+|[,，、。;；:：(（])(?:\d{1,2}|[A-Za-z]|[ivxIVX]{1,4}|[一二三四五六七八九十甲乙丙丁]{1,3})$/.test(before) || /[:;=]-?$/.test(before);
        const inside = stack.some((x) => kin(x.c) === "(");
        if (item && (!inside || /^[^()（）\n]*[)）]/.test(text.slice(i + 1)))) continue;
      }
      let at = stack.length - 1;
      while (at >= 0 && at > stack.length - 5 && kin(stack[at]!.c) !== kin(open)) at--;
      const hit = at >= 0 && at > stack.length - 5 ? stack[at] : undefined;
      if (!hit || kin(hit.c) !== kin(open)) {
        // A closing sign whose opening one is a few signs off, "（abc】": one of the two is wrong.
        const top = stack[stack.length - 1];
        if (top && top.nth === nth && i - top.i < 60 && !text.slice(top.i, i).includes("\n") && /[)\]）］】〕]/.test(c) && /[([（［【〔]/.test(top.c)) {
          stack.pop();
          push(page, { start: i, end: i + 1, after: PAIRS[top.c]!, kind: "bracket", severity: "warning", reason: r.mixedPair(top.c, c), confidence: 0.75 });
        } else push(page, { start: i, end: i + 1, after: null, kind: "bracket", severity: "warning", reason: r.unopened(c), confidence: 0.7 });
        continue;
      }
      for (const lost of stack.splice(at + 1)) push(lost.page, { start: lost.i, end: lost.i + 1, after: null, kind: "bracket", severity: "warning", reason: r.unclosed(lost.c), confidence: 0.7 });
      stack.pop();
      if (PAIRS[hit.c] !== c && kin(hit.c) === kin(open)) {
        push(page, { start: i, end: i + 1, after: PAIRS[hit.c]!, kind: "bracket", severity: "hint", reason: r.mixedPair(hit.c, c), confidence: 0.8 });
      }
    }
  });
  for (const lost of stack) push(lost.page, { start: lost.i, end: lost.i + 1, after: null, kind: "bracket", severity: "warning", reason: r.unclosed(lost.c), confidence: 0.7 });
}

function straightQuotes({ text }: Page, { r }: RuleContext, push: Push): void {
  each(/[^\n]+(?:\n(?!\s*\n)[^\n]+)*/g, text, (p) => {
    const marks: number[] = [];
    // 12" is twelve inches.
    each(/"/g, p[0], (m) => {
      if (!/\d$/.test(p[0].slice(0, m.index))) marks.push(m.index);
    });
    const all = (p[0].match(/"/g) ?? []).length;
    if (all % 2 === 0 || marks.length % 2 === 0) return;
    const at = p.index + marks[marks.length - 1]!;
    push({ start: at, end: at + 1, after: null, kind: "bracket", severity: "hint", reason: r.oddQuotes, confidence: 0.6 });
  });
}

// Punctuation and width --------------------------------------------------------------------------------

const FULL: Record<string, string> = { ",": "，", ";": "；", ":": "：", "?": "？", "!": "！", ".": "。" };

function punctuation({ text }: Page, { r }: RuleContext, push: Push, scanned: boolean): void {
  each(/([，、；：。,;:])\1+/g, text, (m) => {
    const n = m[0].length;
    // 。。。 stands for an ellipsis, ,,, and ::: for something typed on purpose.
    if (n !== 2 || (m[1] === ":" && !/[\u4e00-\u9fff]/.test(text[m.index - 1] ?? ""))) return;
    push({ start: m.index + 1, end: m.index + 2, after: "", kind: "punctuation", severity: "warning", reason: r.doubledMark(m[1]!), confidence: 0.85 });
  });
  each(/，。|、。|。，|、，|，、|；。|。；/g, text, (m) => {
    const keep = m[0].includes("。") ? "。" : m[0].includes("，") ? "，" : m[0][0]!;
    push({ start: m.index, end: m.index + 2, after: keep, kind: "punctuation", severity: "warning", reason: r.doubledMark(m[0]), confidence: 0.8 });
  });
  // Recognised text has spaces the paper does not have.
  if (!scanned) {
    each(/[A-Za-zÀ-ɏ)]( +)([,.])(?=\s|$)/g, text, (m) => {
      const at = m.index + 1;
      push({ start: at, end: at + m[1]!.length + 1, after: m[2]!, kind: "punctuation", severity: "hint", reason: r.spaceBefore(m[2]!), confidence: 0.8 });
    });
  }
  for (const half of Object.keys(FULL)) {
    const full = FULL[half]!;
    const places: number[] = [];
    let i = -1;
    while ((i = text.indexOf(half, i + 1)) >= 0) {
      const [p, n] = [text.charCodeAt(i - 1), text.charCodeAt(i + 1)];
      const end = i + 1 >= text.length || text[i + 1] === "\n";
      // Between two characters; a full stop also at the end of the line.
      if (i > 0 && isHan(p) && (half === "." ? end : isHan(n) || end)) places.push(i);
    }
    const others = text.split(full).length - 1;
    // Only a few strays: where a text always writes it this way, that is its style.
    if (!places.length || others < 2 || places.length * 2 > others) continue;
    for (const at of places) push({ start: at, end: at + 1, after: full, kind: "width", severity: "hint", reason: r.halfWidth(full), confidence: 0.8 });
  }
  const wide: { s: number; e: number }[] = [];
  each(/[Ａ-Ｚａ-ｚ０-９]+/g, text, (m) => wide.push({ s: m.index, e: m.index + m[0].length }));
  const narrow = (text.match(/[A-Za-z0-9]+/g) ?? []).length;
  if (wide.length && narrow >= 3 && wide.length * 2 <= narrow) {
    for (const w of wide) {
      const after = [...text.slice(w.s, w.e)].map((c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).join("");
      push({ start: w.s, end: w.e, after, kind: "width", severity: "hint", reason: r.fullWidth, confidence: 0.85 });
    }
  }
}

// Simplified and Traditional ------------------------------------------------------------------------------

function scripts(pages: readonly Page[], { r, doc }: RuleContext, push: (page: number, f: Omit<Finding, "page">) => void): void {
  const main = scriptOf(doc.all);
  if (!main || (main.script === "hant" ? main.simp : main.trad) === 0) return;
  for (const { page, text } of pages) {
    for (let i = 0; i < text.length; i++) {
      if (!isHan(text.charCodeAt(i))) continue;
      let e = i;
      let after = "";
      const options: string[] = [];
      // Neighbours that are wrong in the same way are one edit: 发票 → 發票.
      for (; e < text.length; e++) {
        if (main.script === "hans") {
          const s = toSimplified(text, e);
          if (!s) break;
          after += s;
        } else {
          const t = toTraditional(text, e);
          if (!t) break;
          if (e === i) options.push(...t.others);
          after += t.best;
        }
      }
      if (e === i) continue;
      const was = text.slice(i, e);
      push(page, {
        start: i, end: e, after, kind: "script", severity: "warning", confidence: options.length ? 0.8 : 0.9,
        reason: main.script === "hant" ? r.simplified(was, after) : r.traditional(was, after),
        ...(options.length && e === i + 1 ? { options } : {}),
      });
      i = e - 1;
    }
  }
}

// Letters in numbers ---------------------------------------------------------------------------------------

function letters({ text }: Page, { r }: RuleContext, push: Push): void {
  each(/\d[\d.,]*[OoIl][\dOoIl.,]*/g, text, (m) => {
    const raw = m[0].replace(/[.,]+$/, "");
    const [p, n] = [text[m.index - 1] ?? "", text[m.index + raw.length] ?? ""];
    // 3l is three litres, "5I3B" a serial number.
    if (!/\d$/.test(raw) || /[A-Za-z0-9_\-/]/.test(p) || /[A-Za-z0-9_\-/<]/.test(n) || raw.replace(/\D/g, "").length < 2) return;
    const c = /[OoIl]/.exec(raw)![0];
    const after = raw.replace(/[Oo]/g, "0").replace(/[Il]/g, "1");
    push({ start: m.index, end: m.index + raw.length, after, kind: "typo", severity: "warning", reason: r.letterInNumber(c), confidence: 0.85 });
  });
}

export const textRule: Rule = (c) => {
  const out: Finding[] = [];
  const scanned = c.doc.box(c.doc.pages[0]?.page ?? 1, 0, 1) !== undefined;
  const on = (page: number): Push => (f) => out.push({ page, ...f });
  for (const p of c.doc.pages) {
    doubled(p, c, on(p.page));
    straightQuotes(p, c, on(p.page));
    punctuation(p, c, on(p.page), scanned);
    letters(p, c, on(p.page));
  }
  brackets(c.doc.pages, c, (page, f) => out.push({ page, ...f }));
  scripts(c.doc.pages, c, (page, f) => out.push({ page, ...f }));
  // Edits that only touch blanks or the end of a line help nobody when the place is a dotted leader.
  return out.filter((f) => {
    const text = c.doc.pages.find((p) => p.page === f.page)!.text;
    return !/\.{4,}|_{4,}/.test(text.slice(Math.max(lineStart(text, f.start), f.start - 3), Math.min(lineEnd(text, f.end), f.end + 3)));
  });
};
