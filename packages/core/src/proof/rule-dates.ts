/** Days that do not exist, wrong weekdays, ranges that end before they start, periods of the wrong length. */
import { addDays, addMonths, diffDays } from "../util/dates.ts";
import { parseHanNumber } from "./amount-words.ts";
import { findWrittenDates, nearestDates, weekdayNear, weekdayOf, writeDateLike, type WrittenDate } from "./calendar.ts";
import { lineStart } from "./pages.ts";
import { span, weekdayName, type DateRole } from "./reasons.ts";
import type { Finding, Rule } from "./rule.ts";

const RANGE = /^[\s,，]*(?:[(（][^()（）\n]{1,6}[)）])?\s*(?:\d{1,2}:\d{2}\s*)?(?:起|から|부터)?\s*(?:至|到|迄|～|~|〜|—|–|-|－|to|until|till|through|thru|bis(?:\s+zum)?|au|al|hasta(?:\s+el)?|a|até|fino\s+al)\s*$/i;
const PERIOD = /^[\s\S]{0,4}?(?:止|まで|까지)?[\s,，、。;；(（]*(?:共計|共计|合計|合计|為期|为期|期間為?|计|計|共|total(?:\s+of)?|for|a\s+total\s+of|=)?\s*[:：]?\s*(\d{1,4}|[一二兩两三四五六七八九十百]{1,4})\s*(個月|个月|個?年|天|日間?|夜|晚|days?|nights?|weeks?|months?|years?)/i;

const ROLES: [DateRole, RegExp][] = [
  ["birth", /出生|生日|date\s+of\s+birth|birth\s*date|\bdob\b|naissance|geburtsdatum|geboren|nacimiento|nascimento|nascita|생년월일/i],
  ["due", /繳(?:費|款)(?:期限|截止)|付款期限|缴费截止|支払期限|due(?:\s+date)?|pay\s+by|납부\s*기한|fällig/i],
  ["expiry", /到期|有效期(?:限|至|間|间)?|有效日期|截止|屆滿|届满|失效|有効期限|expir|valid\s+(?:until|thru|through|to)|gültig\s+bis|valable\s+jusqu|caduc|scadenza|validade|만료/i],
  ["bill", /帳單日期?|账单日|發票日期|開立日期|开票日期|請求日|invoice\s+date|bill(?:ing)?\s+date|statement\s+date|rechnungsdatum|date\s+de\s+facture/i],
  ["issue", /發照|發證|簽發|核發|填發|签发|发证|发照|交付日|date\s+of\s+issue|issue(?:d|\s+date)|ausgestellt|délivr|expedici|emiss|rilasci|발급/i],
];

function roleOf(text: string, d: WrittenDate, prev: WrittenDate | undefined): DateRole | null {
  const from = Math.max(lineStart(text, d.start), prev ? prev.end : 0, d.start - 24);
  const label = text.slice(from, d.start);
  let best: { role: DateRole; at: number } | null = null;
  for (const [role, re] of ROLES) {
    const m = re.exec(label);
    if (m && (!best || m.index > best.at)) best = { role, at: m.index };
  }
  return best?.role ?? null;
}

/** Real length of a period, when it is a round one; both "until the last day" and "to the same day" count. */
function periods(a: string, b: string): { days: number[]; months: number | null } {
  const n = diffDays(b, a);
  const next = addDays(b, 1);
  let months: number | null = null;
  for (let k = 1; k <= 1200 && addMonths(a, k) <= next; k++) if (addMonths(a, k) === next || addMonths(a, k) === b) months = k;
  return { days: [n, n + 1], months };
}

export const dateRule: Rule = ({ doc, locale, region, now, lang, r }) => {
  const out: Finding[] = [];
  const roles = new Map<DateRole, { page: number; d: WrittenDate }[]>();
  for (const { page, text } of doc.pages) {
    const dates = findWrittenDates(text, { locale, region, now, roc: undefined });
    dates.forEach((d, i) => {
      const at = { page, start: d.start, end: d.end };
      if (!d.iso) {
        const meant = nearestDates(d.y, d.m, d.d);
        // 2026-14-35 is a number of some kind; 2026-02-30 is a date.
        if (!meant.length || d.y < 1900 || d.y > 2100) return;
        out.push({ ...at, after: null, kind: "date", severity: "error", reason: r.noSuchDay(d.text), confidence: 0.95, options: meant.map((x) => writeDateLike(x, d)) });
        return;
      }
      const w = weekdayNear(text, d.start, d.end);
      if (w && !d.ambiguous && w.day !== weekdayOf(d.iso)) {
        const right = weekdayOf(d.iso);
        out.push({ page, start: w.start, end: w.end, after: null, kind: "date", severity: "error", reason: r.weekday(d.text, weekdayName(lang, right)), confidence: 0.9, options: [w.write(right)], related: [doc.span(page, d.start, d.end)] });
      }
      const role = roleOf(text, d, dates[i - 1]);
      if (role) roles.set(role, [...(roles.get(role) ?? []), { page, d }]);

      const before = dates[i - 1];
      if (!before?.iso || before.ambiguous || d.ambiguous || !RANGE.test(text.slice(before.end, d.start))) return;
      const related = [doc.span(page, before.start, before.end)];
      if (d.iso < before.iso) {
        out.push({ ...at, after: null, kind: "date", severity: "error", reason: r.endBeforeStart(before.text, d.text), confidence: 0.92, related });
        return;
      }
      const m = PERIOD.exec(text.slice(d.end, d.end + 40));
      if (!m) return;
      const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : parseHanNumber(m[1]!.replace(/两/g, "二"));
      if (n === null || n === 0) return;
      const real = periods(before.iso, d.iso);
      const unit = m[2]!;
      const isYear = /年|year/i.test(unit);
      const isMonth = /月|month/i.test(unit);
      const isWeek = /week/i.test(unit);
      const ok = isYear || isMonth ? real.months === (isYear ? n * 12 : n) : real.days.includes(isWeek ? n * 7 : n);
      if (ok) return;
      // Not a round period: nothing certain to say about "about 6 months".
      if ((isYear || isMonth) && real.months === null) return;
      const isNight = /夜|晚|night/i.test(unit);
      const count = isYear || isMonth ? (isYear && real.months! % 12 === 0 ? real.months! / 12 : real.months!) : real.days[isNight ? 0 : 1]!;
      const name = isYear || isMonth ? (isYear && real.months! % 12 === 0 ? "year" : "month") : isNight ? "night" : "day";
      // The number and its unit, without the words before them ("共計").
      const s = d.end + m.index + m[0].length - unit.length - (m[0].slice(0, -unit.length).length - m[0].slice(0, -unit.length).lastIndexOf(m[1]!));
      const e = d.end + m.index + m[0].length;
      const sameUnit = !isWeek && (isYear ? name === "year" : true);
      out.push({
        page, start: s, end: e, after: null, kind: "date", severity: "warning", reason: r.duration(before.text, d.text, span(lang, count, name)), confidence: 0.85,
        ...(sameUnit && /^\d+$/.test(m[1]!) ? { options: [String(count) + text.slice(s + m[1]!.length, e)] } : {}),
        related: [...related, doc.span(page, d.start, d.end)],
      });
    });
  }
  // One of each in the document, otherwise nobody knows which belong together.
  for (const [first, second] of [["birth", "issue"], ["birth", "expiry"], ["issue", "expiry"], ["bill", "due"]] as const) {
    const [a, ...moreA] = roles.get(first) ?? [];
    const [b, ...moreB] = roles.get(second) ?? [];
    if (!a || !b || moreA.length || moreB.length || !(b.d.iso! < a.d.iso!) || a.d.ambiguous || b.d.ambiguous) continue;
    if (out.some((x) => x.page === b.page && x.start === b.d.start)) continue;
    out.push({ page: b.page, start: b.d.start, end: b.d.end, after: null, kind: "date", severity: "error", reason: r.order(first, a.d.text, second, b.d.text), confidence: 0.85, related: [doc.span(a.page, a.d.start, a.d.end)] });
  }
  return out;
};
