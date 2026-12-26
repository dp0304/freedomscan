/** Explanations of the offline grader. Short, and about the sum, never about the child. */
import type { Locale } from "@freedomscan/schema";

export type Lang = "en" | "zh-Hant" | "zh-Hans";
export const langOf = (locale: Locale | undefined): Lang => (locale === "zh-Hant" || locale === "zh-Hans" ? locale : "en");

export interface Messages {
  isNot(question: string, correct: string, given: string): string;
  carry: string;
  borrow: string;
  denominators: string;
  step(n: number): string;
  remainderTooBig(divisor: string): string;
  remainderMissing(rest: string): string;
  /** On a scan: the remainder may only be missing in what was recognised. */
  remainderUnseen(rest: string): string;
  noRemainder: string;
  onlyRemainderWrong(rest: string): string;
  reduce(x: string): string;
  rounded(exact: string): string;
  estimate(exact: string): string;
  compare(l: string, lv: string, r: string, rv: string, sign: string): string;
  unitWrong(unit: string): string;
  substitute(x: string, v: string, l: string, r: string): string;
  alsoSolution(x: string): string;
  noSolution: string;
  eqStep(n: number): string;
  unfinished: string;
  anyNumber(sign: string, n: string): string;
  unclear: string;
  ifSign(sign: string): string;
  readings(a: string, b: string): string;
}

const en: Messages = {
  isNot: (q, c, g) => `${q} = ${c}, not ${g}.`,
  carry: "Maybe a carry was forgotten.",
  borrow: "Maybe a borrow was forgotten.",
  denominators: "The denominators are not added: bring both to the same denominator, then add the numerators.",
  step: (n) => `Step ${n} does not equal the line before it.`,
  remainderTooBig: (d) => `The remainder must be smaller than the divisor ${d}.`,
  remainderMissing: (r) => `The remainder ${r} is missing.`,
  remainderUnseen: (r) => `The quotient is right. No remainder was recognised (it is ${r}). Please check.`,
  noRemainder: "It divides exactly, nothing remains.",
  onlyRemainderWrong: (r) => `The quotient is right, but the remainder is ${r}.`,
  reduce: (x) => `Right. It can still be simplified to ${x}.`,
  rounded: (x) => `This is a rounded value. Exactly it is ${x}.`,
  estimate: (x) => `The exact result is ${x}.`,
  compare: (l, lv, r, rv, s) => (l === lv && r === rv ? `${l} ${s} ${r}.` : `${l === lv ? l : `${l} is ${lv}`} and ${r === rv ? r : `${r} is ${rv}`}, so ${l} ${s} ${r}.`),
  unitWrong: (u) => `The number is right, but the unit should be ${u}.`,
  substitute: (x, v, l, r) => `With ${x} = ${v} the left side is ${l} and the right side is ${r}.`,
  alsoSolution: (x) => `There is one more solution: ${x}.`,
  noSolution: "This equation has no solution.",
  eqStep: (n) => `The answer is right, but step ${n} does not follow from the line before it.`,
  unfinished: "Not worked out to the end.",
  anyNumber: (s, n) => `Any number ${s} ${n} is right.`,
  unclear: "Hard to read here. Please check it yourself.",
  ifSign: (s) => `If the sign is ${s}, this is right. Please check.`,
  readings: (a, b) => `This was read as ${a} and as ${b}. Please check.`,
};

const hant: Messages = {
  isNot: (q, c, g) => `${q} = ${c}，不是 ${g}。`,
  carry: "可能忘了進位。",
  borrow: "可能忘了退位。",
  denominators: "分母不能相加：先通分，再把分子相加，分母不變。",
  step: (n) => `第 ${n} 步和上一步不相等。`,
  remainderTooBig: (d) => `餘數要比除數 ${d} 小。`,
  remainderMissing: (r) => `漏寫了餘數 ${r}。`,
  remainderUnseen: (r) => `商是對的，但沒有認出餘數（應為 ${r}），請確認一下。`,
  noRemainder: "剛好整除，沒有餘數。",
  onlyRemainderWrong: (r) => `商是對的，但餘數是 ${r}。`,
  reduce: (x) => `答對了，還可以約分成 ${x}。`,
  rounded: (x) => `這是取近似值，準確值是 ${x}。`,
  estimate: (x) => `準確的結果是 ${x}。`,
  compare: (l, lv, r, rv, s) => (l === lv && r === rv ? `${l} ${s} ${r}。` : `${l === lv ? l : `${l} 是 ${lv}`}，${r === rv ? r : `${r} 是 ${rv}`}，所以 ${l} ${s} ${r}。`),
  unitWrong: (u) => `數字對了，但單位應該是 ${u}。`,
  substitute: (x, v, l, r) => `把 ${x} = ${v} 代進去，左邊是 ${l}，右邊是 ${r}。`,
  alsoSolution: (x) => `還有一個解：${x}。`,
  noSolution: "這個方程式沒有解。",
  eqStep: (n) => `答案是對的，但第 ${n} 步和上一步不一致。`,
  unfinished: "還沒有算到最後。",
  anyNumber: (s, n) => `只要 ${s} ${n} 的數都對。`,
  unclear: "這裡不容易辨認，請自己確認一下。",
  ifSign: (s) => `如果符號是 ${s}，這題就是對的，請確認一下。`,
  readings: (a, b) => `這裡可能是 ${a}，也可能是 ${b}，請確認一下。`,
};

const hans: Messages = {
  isNot: (q, c, g) => `${q} = ${c}，不是 ${g}。`,
  carry: "可能忘了进位。",
  borrow: "可能忘了退位。",
  denominators: "分母不能相加：先通分，再把分子相加，分母不变。",
  step: (n) => `第 ${n} 步和上一步不相等。`,
  remainderTooBig: (d) => `余数要比除数 ${d} 小。`,
  remainderMissing: (r) => `漏写了余数 ${r}。`,
  remainderUnseen: (r) => `商是对的，但没有认出余数（应为 ${r}），请确认一下。`,
  noRemainder: "正好整除，没有余数。",
  onlyRemainderWrong: (r) => `商是对的，但余数是 ${r}。`,
  reduce: (x) => `答对了，还可以约分成 ${x}。`,
  rounded: (x) => `这是近似值，准确值是 ${x}。`,
  estimate: (x) => `准确的结果是 ${x}。`,
  compare: (l, lv, r, rv, s) => (l === lv && r === rv ? `${l} ${s} ${r}。` : `${l === lv ? l : `${l} 是 ${lv}`}，${r === rv ? r : `${r} 是 ${rv}`}，所以 ${l} ${s} ${r}。`),
  unitWrong: (u) => `数字对了，但单位应该是 ${u}。`,
  substitute: (x, v, l, r) => `把 ${x} = ${v} 代进去，左边是 ${l}，右边是 ${r}。`,
  alsoSolution: (x) => `还有一个解：${x}。`,
  noSolution: "这个方程没有解。",
  eqStep: (n) => `答案是对的，但第 ${n} 步和上一步不一致。`,
  unfinished: "还没有算到最后。",
  anyNumber: (s, n) => `只要 ${s} ${n} 的数都对。`,
  unclear: "这里不容易辨认，请自己确认一下。",
  ifSign: (s) => `如果符号是 ${s}，这题就是对的，请确认一下。`,
  readings: (a, b) => `这里可能是 ${a}，也可能是 ${b}，请确认一下。`,
};

export const MESSAGES: Record<Lang, Messages> = { en, "zh-Hant": hant, "zh-Hans": hans };
