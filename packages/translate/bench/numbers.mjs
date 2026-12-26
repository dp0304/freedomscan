/**
 * Random sums, dates, times, codes and accounts in fixed sentences, looked for in the translation without
 * the package's own checks:
 *   node bench/numbers.mjs <from> <to> [rounds] [alone]        en, zh-Hant, zh-Hans, ja
 * `alone`: what the networks write without any of our rules.
 * Prints every sentence with a value that is missing, changed or too much.
 */
import { createTranslator, mainland, route } from "../src/index.ts";
import { load } from "./load.ts";

const translator = createTranslator(load);
const [from, to, rounds = "12", alone] = process.argv.slice(2);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (l) => l[int(0, l.length - 1)];
const group = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MONTHS = "January February March April May June July August September October November December".split(" ");
const num = (s) => `(?<![\\d.,])${s}(?![\\d]|[.,]\\d)`;
const EAST = to.startsWith("zh") || to === "ja";
const WORDS_ZH = ["", "[一單单每]", "[二兩两雙双]", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
const WORDS_EN = ["", "(?:one|an?|single|every|per)", "(?:two|twice|both)", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ORD = { 2: "second", 3: "third", 4: "fourth", 5: "fifth", 6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth" };
const small = (n) => (n <= 12 ? `(?:${num(n)}|${EAST ? WORDS_ZH[n] : `\\b(?:${WORDS_EN[n]}|${ORD[n] ?? "-"})\\b`})` : num(n));
const kinds = {
  usd() { const c = rnd() < 0.5; const n = pick([int(5, 99), int(100, 999), int(1000, 9999), int(10000, 999999), int(1000000, 9999999)]); const d = c ? "." + String(int(0, 99)).padStart(2, "0") : ""; const s = group(n) + d;
    return { say: { en: `$${s}`, zh: `${s}美元`, ja: `${s}ドル` }, want: EAST ? `(?:(?:US)?\\$ ?${num(esc(s))}|${num(esc(s))} ?(?:美元|美金|ドル|米ドル))` : `(?:(?:US)?\\$ ?${num(esc(s))}|${num(esc(s))} (?:US )?(?:dollars|USD))` }; },
  ntd() { const n = pick([int(10, 999), int(1000, 9999), int(10000, 999999), int(1000000, 9999999)]); const s = group(n); const w = pick([`NT$${s}`, `新臺幣${s}元`, `新台幣 ${s} 元`]);
    return { say: { en: `NT$${s}`, zh: w, ja: `${s}台湾ドル` }, want: EAST ? `(?:NT\\$ ?${num(s)}|(?:新[臺台][幣币]|台幣) ?${num(s)} ?[元圓]|${num(s)} ?(?:元?新[臺台][幣币]|台湾ドル|ニュー台湾ドル|元))` : `(?:NT\\$ ?${num(s)}|NTD ?${num(s)}|${num(s)} (?:New Taiwan dollars|NTD|NT dollars))` }; },
  yen() { const n = pick([int(100, 999), int(1000, 9999), int(10000, 999999)]); const s = group(n); return { say: { en: `¥${s}`, zh: `${s}日圓`, ja: `${s}円` }, want: `(?:(?:JP)?[¥￥] ?${num(s)}|${num(s)} ?(?:日[圓元]|円|yen|JPY))` }; },
  date() { const [y, m, d] = [int(2019, 2031), int(1, 12), int(1, 28)]; return { say: { en: pick([`${MONTHS[m - 1]} ${d}, ${y}`, `${d} ${MONTHS[m - 1]} ${y}`]), zh: `${y}年${m}月${d}日`, ja: `${y}年${m}月${d}日` }, want: EAST ? `${y} ?年 ?0?${m} ?月 ?0?${d} ?日` : `(?:${MONTHS[m - 1]} ${d}(?:st|nd|rd|th)?,? ${y}|${d}(?:st|nd|rd|th)? (?:of )?${MONTHS[m - 1]},? ${y})` }; },
  day() { const [m, d] = [int(1, 12), int(1, 28)]; return { say: { en: pick([`${MONTHS[m - 1]} ${d}`, `${d} ${MONTHS[m - 1]}`]), zh: `${m}月${d}日`, ja: `${m}月${d}日` }, want: EAST ? `(?<!\\d)0?${m} ?月 ?0?${d} ?[日號号]` : `(?:${MONTHS[m - 1]} (?:the )?${d}(?:st|nd|rd|th)?(?!\\d)|(?<!\\d)${d}(?:st|nd|rd|th)? (?:of )?${MONTHS[m - 1]})` }; },
  time() { const [h, m] = [int(0, 23), pick(["00", "15", "30", "45", "05"])]; const h12 = h % 12 || 12; const pm = h >= 12; if (h === 0 && m === "00") return kinds.time();
    const zh = pm ? "(?:中午|下午|傍晚|晚上|夜晚|晚間|晚间|午後|午后|夜間?)" : "(?:凌晨|清晨|早上|上午|早晨|午前)";
    return { say: { en: `${h12}:${m} ${pm ? "p.m." : "a.m."}`, zh: rnd() < 0.5 ? `${pm ? (h12 < 6 || h12 === 12 ? "下午" : "晚上") : "上午"}${h12}:${m}` : `${h}:${m}`, ja: `${h}:${m}` },
      want: EAST ? `(?:(?<!\\d)0?${h} ?[點点時时](?!間|间)${m === "00" ? "(?!\\d)" : `0?${Number(m)}分(?!鐘|钟|間)`}|${zh} ?(?:的 ?)?0?${h12} ?(?::${m}|[點点時时]${m === "00" ? "" : m === "30" ? "(?:半|30分?)" : `0?${Number(m)}分?`})|(?<!\\d)0?${h}:${m}${pm ? "" : `|(?<!\\d)0?${h}[點点時时]${m === "00" ? "" : "0?" + Number(m) + "分"}`}${pm && to === "ja" ? `|午後${h12 % 12}:${m}` : ""})` : `(?:(?<!\\d)${h12}(?::${m}${m === "00" ? "|" : ""}) ?${pm ? "p" : "a"}\\.?m\\b|(?<!\\d)0?${h}:${m}(?! ?[ap]\\.?m))` }; },
  pct() { const s = pick([String(int(1, 95)), `${int(0, 30)}.${int(1, 9)}`, `${int(0, 9)}.${int(1, 9)}${int(1, 9)}`]); return { say: { en: `${s}%`, zh: `${s}%`, ja: `${s}%` }, want: `(?:${num(esc(s))} ?(?:%|％|percent|per cent)|百分之 ?${num(esc(s))})` }; },
  n() { const n = int(2, 60); return { say: { en: String(n), zh: String(n), ja: String(n) }, want: small(n) }; },
  few() { const n = int(2, 9); return { say: { en: rnd() < 0.5 ? String(n) : ["two", "three", "four", "five", "six", "seven", "eight", "nine"][n - 2], zh: rnd() < 0.5 ? String(n) : "兩三四五六七八九"[n - 2], ja: String(n) }, want: small(n) }; },
  big() { const n = int(1000, 98000000); return { say: { en: group(n), zh: group(n), ja: group(n) }, want: num(group(n)) }; },
  code() { const L = () => pick([..."ABCDEFGHJKLMNPQRSTUVWXYZ"]); const s = pick([() => `${L()}${L()}-${int(1000, 99999)}`, () => `${L()}${int(100000, 999999)}`, () => `${int(2020, 2030)}-${L()}${L()}-${String(int(1, 999)).padStart(4, "0")}`, () => `${L()}${L()}${L()}/${int(10, 99)}/${int(100, 999)}`])(); return { say: { en: s, zh: s, ja: s }, want: `(?<![\\w-])${esc(s)}(?![\\w-])` }; },
  phone() { const s = pick([() => `02-${int(2000, 9999)}-${int(1000, 9999)}`, () => `0800-${int(100, 999)}-${int(100, 999)}`, () => `+1 ${int(201, 989)} 555 ${String(int(100, 199)).padStart(4, "0")}`, () => `09${int(10, 99)}-${int(100, 999)}-${int(100, 999)}`])(); return { say: { en: s, zh: s, ja: s }, want: esc(s) }; },
  acct() { const s = `${int(100, 999)}-${int(100000, 999999)}-${int(100, 999)}`; return { say: { en: s, zh: s, ja: s }, want: esc(s) }; },
  mail() { const s = `${pick(["info", "service", "help.desk", "billing"])}@${pick(["example.com", "example.org", "shop.example.tw"])}`; return { say: { en: s, zh: s, ja: s }, want: esc(s) }; },
};
const T = {
  en: [
    "Please transfer {usd} to account {acct} by {date}.", "Your appointment is on {date} at {time}.", "The total of {usd} includes {pct} tax.", "Order {code} was shipped on {date} and should arrive within {few} days.",
    "The warranty covers {n} months from the date of purchase, {date}.", "Take {few} tablets every {few} hours with a glass of water.", "The fine for parking here is {ntd}.", "<The price went up from {usd} to {usd}, an increase of {pct}.",
    "Flight {code} departs at {time} from gate {n}.", "Call {phone} if you have any questions, or write to {mail}.", "The apartment has {n} square metres and costs {usd} per month.", "We received your payment of {usd} on {date} for invoice {code}.",
    "Add {n} ml of water and {n} g of sugar, then bake for {n} minutes.", "<The meeting was moved from {date} to {date}.", "Interest of {pct} per year is charged on the unpaid amount of {ntd}.", "The company employs {big} people in {n} countries.",
    "<The museum is open from {time} to {time}, last admission at {time}.", "If you cancel fewer than {few} days before arrival, a fee of {usd} applies.", "The deductible is {ntd} and the maximum payout is {ntd} per year.", "Your reference number is {code}; please quote it when you call {phone}.",
    "Refunds are paid within {n} days, minus a handling fee of {pct}.", "The population grew by {pct} to {big}.", "Bus {n} runs every {n} minutes until {time}.", "Store below {n} °C and use within {few} weeks after opening.",
    "The deposit of {yen} will be returned on {date}.", "A parcel of up to {n} kg costs {ntd}, each additional kilogram {ntd}.", "The course starts on {day} and has {n} lessons of {n} minutes each.", "Employees receive {n} days of paid leave after {few} years of service.",
  ],
  zh: [
    "請於{date}前將{ntd}匯入帳號{acct}。", "您的預約時間為{date}{time}。", "總金額{ntd}，已含{pct}營業稅。", "訂單{code}已於{date}出貨，預計{few}天內送達。",
    "本產品自購買日{date}起保固{n}個月。", "每{few}小時服用{few}錠，飯後配溫開水服用。", "違規停車罰款{ntd}。", "<價格由{ntd}調漲至{ntd}，漲幅{pct}。",
    "{code}次航班將於{time}由{n}號登機門起飛。", "如有任何疑問，請撥打{phone}或來信{mail}。", "本房屋面積{n}平方公尺，每月租金{ntd}。", "本公司已於{date}收到您支付發票{code}之款項{ntd}。",
    "加入{n}毫升的水與{n}公克的糖，再烤{n}分鐘。", "<會議由{date}改至{date}舉行。", "逾期未繳者，就未繳金額{ntd}按年利率{pct}計收利息。", "該公司在{n}個國家共有{big}名員工。",
    "<開放時間為{time}至{time}。", "入住前{few}天內取消，將收取{ntd}手續費。", "自負額為{ntd}，每年最高理賠{ntd}。", "您的案件編號為{code}，來電{phone}時請告知。",
    "退款將於{n}個工作天內完成，並扣除{pct}手續費。", "人口增加{pct}，達到{big}人。", "{n}號公車每{n}分鐘一班，末班車為{time}。", "請存放於{n}°C以下，開封後{few}週內使用完畢。",
    "押金{ntd}將於{date}退還。", "包裹{n}公斤以內運費{ntd}，每增加一公斤加收{ntd}。", "課程自{day}開始，共{n}堂，每堂{n}分鐘。", "服務滿{few}年之員工，每年享有{n}天特別休假。",
  ],
  ja: [
    "{date}までに{yen}を口座{acct}へお振り込みください。", "ご予約は{date}の{time}です。", "合計{yen}には消費税{pct}が含まれています。", "ご注文{code}は{date}に発送済みで、{few}日以内に到着する予定です。",
    "保証期間は購入日{date}から{n}か月です。", "{few}時間ごとに{few}錠を水で服用してください。", "駐車違反の罰金は{yen}です。", "<料金は{yen}から{yen}に値上げされ、{pct}の上昇となりました。",
    "{code}便は{time}に{n}番ゲートから出発します。", "ご不明な点は{phone}までお電話いただくか、{mail}までご連絡ください。", "部屋の広さは{n}平方メートルで、家賃は月{yen}です。", "請求書{code}のお支払い{yen}を{date}に受領しました。",
    "水{n}mlと砂糖{n}gを加え、{n}分間焼きます。", "<会議は{date}から{date}に変更されました。", "未払い金額{yen}に対して年{pct}の利息がかかります。", "その会社は{n}か国で{big}人を雇用しています。",
    "<営業時間は{time}から{time}までです。", "到着の{few}日前以降にキャンセルされた場合、{yen}の手数料がかかります。", "お問い合わせ番号は{code}です。", "返金は{n}営業日以内に行われ、手数料{pct}が差し引かれます。",
    "人口は{pct}増加し、{big}人になりました。", "敷金{yen}は{date}に返金されます。", "講座は{day}に始まり、全{n}回、各{n}分です。",
  ],
};
const ORDER = "mail code acct phone date day time usd ntd yen pct big n few".split(" ");
const lang = from.startsWith("zh") ? "zh" : from;
const cases = [];
for (let r = 0; r < Number(rounds); r++)
  for (const t of T[lang]) {
    const ordered = t.startsWith("<");
    const slots = [];
    const text = t.replace(/^</, "").replace(/\{(\w+)\}/g, (_, k) => { const s = kinds[k](); slots.push({ k, own: s.say[lang], want: s.want }); return s.say[lang]; });
    cases.push({ id: String(cases.length), text, slots, ordered });
  }
if (from === "zh-Hans") for (const c of cases) c.text = mainland(c.text);
const at = performance.now();
const said = alone ? [] : await translator.translate(cases.map(({ id, text }) => ({ id, text })), { to });
if (alone)
  for (const { id, text } of cases) {
    let s = text;
    for (const p of route(from, to)) s = (await load(p)).say(p.startsWith("zh") ? mainland(s) : s).text;
    said.push({ id, text: to === "zh-Hans" ? mainland(s) : s });
  }
const ms = performance.now() - at;
let wrong = 0, skipped = 0;
said.forEach((s, i) => {
  const c = cases[i];
  if (s.skipped || s.text === c.text) { skipped++; console.log(`SKIP  ${c.text}`); return; }
  let rest = s.text; const bad = []; let last = -1;
  const ways = [...c.slots].map((x, n) => ({ ...x, n })).sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k));
  const places = [];
  for (const w of ways) { const m = new RegExp(w.want, "iu").exec(rest); if (!m) bad.push(`${w.k} ${w.own}`); else { places[w.n] = m.index; rest = rest.slice(0, m.index) + "\u0001".repeat(m[0].length) + rest.slice(m.index + m[0].length); } }
  if (/\d/.test(rest)) bad.push(`left over: ${rest.replace(/\u0001+/g, "_")}`);
  if (c.ordered && bad.length === 0) for (const [n, p] of places.entries()) { if (n < 2 && p < last) bad.push("order"); if (n < 2) last = p; }
  if (bad.length) { wrong++; console.log(`WRONG ${c.text}\n      ${s.text}\n      ${bad.join(" | ")}`); }
});
console.log(`${from}→${to}: ${cases.length} sentences, ${cases.reduce((n, c) => n + c.slots.length, 0)} values, wrong ${wrong}, left in the original ${skipped}, ${Math.round(ms)} ms`);
