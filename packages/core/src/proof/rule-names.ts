/** The same name, company or number written in two ways, and spellings that a text mixes. */
import { fold1to1, isHan } from "../util/text.ts";
import { each, editDistance } from "./pages.ts";
import type { Finding, Rule, RuleContext } from "./rule.ts";
import { scriptKey, scriptOf } from "./script.ts";

interface Place {
  page: number;
  start: number;
  end: number;
  text: string;
}

// Names --------------------------------------------------------------------------------------------

const PERSON =
  "立契約書人|立合約書人|立約人|承租人|出租人|承租方|出租方|買受人|出賣人|買方|賣方|甲方|乙方|丙方|姓名|連帶保證人|保證人|法定代表人|法定代理人|代表人|負責人|代理人|申請人|收件人|寄件人|聯絡人|受益人|要保人|被保險人|委託人|受託人|借款人|貸與人|貸款人|債權人|債務人|戶名|患者|病患|學生|家長|經辦人|客戶|受款人|付款人|付款方|收款人|收款方|員工|簽約人|見證人|" +
  "立约人|买受人|出卖人|买方|卖方|连带保证人|保证人|负责人|申请人|联系人|被保险人|投保人|委托人|受托人|贷款人|债权人|债务人|户名|学生|家长|经办人|客户|员工|签约人|见证人";
const TITLE = "先生|小姐|女士|太太|君|老師|老师|醫師|医师|醫生|医生|經理|经理|主任|律師|律师|董事|同學|同学|教授|博士";
const LABELLED = new RegExp(`(?:${PERSON})[ \\t　]*(?:[(（][^()（）\\n]{1,12}[)）])?[ \\t　]*[:：]?[ \\t　]*([\\u4e00-\\u9fff]{2,24})`, "g");
const ORG_END = "股份有限公司|有限責任公司|有限责任公司|有限公司|公司|事務所|事务所|基金會|基金会|協會|协会|銀行|银行|醫院|医院|診所|诊所|大學|大学|工作室|商行|企業社|合作社|管理委員會|管理委员会";
const ORG = new RegExp(`[\\u4e00-\\u9fff]{2,20}?(?:${ORG_END})`, "g");
/** Words that are no names after a label: "乙方應於…". */
const NOT_NAME = /^(?:應|应|於|于|須|须|不|得|如|若|同意|簽|签|的|之|與|与|和|及|或|將|将|已|可|為|为|是|在|向|對|对|以|並|并|因|所|有|未|請|请|負|负|自|由|需|提|支|付|蓋|盖|基|身|電|电|地|統|统|公司|本|茲|兹|經|经|確|确|代|保|僅|仅|雙|双|任|違|违|按|就|其|該|该)/;
const SURNAME =
  "王李張张劉刘陳陈楊杨黃黄趙赵吳吴周徐孫孙馬马朱胡郭何林高羅罗鄭郑梁謝谢宋唐許许韓韩馮冯鄧邓曹彭曾蕭萧田董潘袁蔡蔣蒋余于杜葉叶程魏蘇苏呂吕丁任盧卢姚沈鍾钟姜崔譚谭陸陆范汪廖石金韋韦賈贾夏付方鄒邹熊白孟秦邱侯江尹薛閻阎段雷龍龙史陶賀贺毛郝顧顾龔龚邵萬万覃武錢钱戴嚴严莫孔向常湯汤康易喬乔賴赖文施洪柯顏颜游詹翁簡简连連涂古童巫裴温溫倪";

/** Every place in the document where `s` stands, not inside a longer match given in `taken`. */
function places(c: RuleContext, s: string): Place[] {
  const out: Place[] = [];
  for (const { page, text } of c.doc.pages) {
    let i = -1;
    while ((i = text.indexOf(s, i + 1)) >= 0) out.push({ page, start: i, end: i + s.length, text: s });
  }
  return out;
}

/** Spots of the same length that differ from `name` in exactly one character. */
function offByOne(c: RuleContext, name: string): Place[] {
  const out: Place[] = [];
  for (const { page, text } of c.doc.pages) {
    for (let i = 0; i + name.length <= text.length; i++) {
      let wrong = 0;
      for (let k = 0; k < name.length && wrong < 2; k++) if (text[i + k] !== name[k]) wrong++;
      if (wrong !== 1) continue;
      const s = text.slice(i, i + name.length);
      if (Array.from({ length: s.length }, (_, k) => isHan(s.charCodeAt(k))).every(Boolean)) out.push({ page, start: i, end: i + name.length, text: s });
    }
  }
  return out;
}

function report(c: RuleContext, out: Finding[], odd: Place[], right: string, others: Place[], confidence: number): void {
  for (const o of odd) {
    if (out.some((x) => x.page === o.page && x.start < o.end && o.start < x.end)) continue;
    out.push({
      page: o.page, start: o.start, end: o.end, after: null, kind: "inconsistent", severity: "warning", confidence,
      reason: c.r.otherSpelling(right, others.length), options: [right], related: others.slice(0, 5).map((p) => c.doc.span(p.page, p.start, p.end)),
    });
  }
}

function chineseNames(c: RuleContext, out: Finding[]): void {
  const people = new Set<string>();
  const orgs = new Set<string>();
  for (const { text } of c.doc.pages) {
    each(LABELLED, text, (m) => {
      let name = m[1]!;
      const org = new RegExp(`^[\\u4e00-\\u9fff]{2,20}?(?:${ORG_END})`).exec(name);
      if (org) {
        orgs.add(org[0]);
        return;
      }
      name = name.replace(new RegExp(`(?:${TITLE}).*$`), "");
      if (NOT_NAME.test(name)) return;
      // A name ends with the line or before a blank; in running text only two or three characters after a surname.
      const next = text[m.index + m[0].length] ?? "\n";
      if (name.length > 4 || (!/[\s,，、。;；(（:：]/.test(next) && m[1]!.length === name.length)) return;
      if (name.length >= 3 && SURNAME.includes(name[0]!)) people.add(name);
    });
    // Company names at the start of a line or after a sign.
    each(new RegExp(`(?:^|[\\s,，、。;；:：(（「])(${ORG.source})(?![\\u4e00-\\u9fff]*(?:${ORG_END}))`, "gm"), text, (m) => {
      if (m[1]!.length >= 6 && !NOT_NAME.test(m[1]!)) orgs.add(m[1]!);
    });
  }
  for (const [seeds, kind] of [[people, "person"], [orgs, "org"]] as const) {
    const done = new Set<string>();
    for (const name of seeds) {
      if (done.has(name) || name.length < (kind === "person" ? 3 : 6)) continue;
      done.add(name);
      const same = places(c, name);
      const near = offByOne(c, name).filter((p) => {
        // 王小姐 is not a misspelt 王小明; two labelled names are two people.
        if (seeds.has(p.text) && (kind === "person" || places(c, p.text).length > 1)) return false;
        if (kind === "person" && (new RegExp(TITLE).test(p.text) || p.text[0] !== name[0])) return false;
        // Simplified and Traditional forms of the same name belong to another rule.
        return scriptKey(p.text) !== scriptKey(name);
      });
      const by = new Map<string, Place[]>();
      for (const p of near) by.set(p.text, [...(by.get(p.text) ?? []), p]);
      for (const [variant, at] of by) {
        done.add(variant);
        // The more frequent spelling is taken as the right one; the labelled one when they are even.
        if (at.length > same.length) report(c, out, same, variant, at, 0.6);
        else report(c, out, at, name, same, kind === "org" ? 0.75 : 0.65);
      }
    }
  }
}

/** Capitalised words that start headings and sentences rather than names. */
const COMMON = new Set("herr herrn frau mr mrs ms dr the this that these those and for from with dear kind best yours please section article clause schedule appendix exhibit annex page table figure total amount date signed signature january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday party buyer seller tenant landlord agreement contract invoice receipt terms conditions general".split(" "));

function latinNames(c: RuleContext, out: Finding[]): void {
  const by = new Map<string, Place[]>();
  for (const { page, text } of c.doc.pages) {
    // Every German noun has a capital: there a name needs a title before it or a legal form behind it.
    const german = (text.match(/\b(?:der|die|das|und|ist|nicht|für|mit|den|dem|ein|eine)\b/g) ?? []).length * 25 > text.length / 6;
    // A stop belongs to a name only in short forms: "J. Miller", "St. Mary".
    each(/[A-ZÀ-Þ][A-Za-zÀ-ɏ'’-]+(?:[ ]+(?:&[ ]+)?(?:[A-ZÀ-Þ][a-z]{0,2}\.(?=[ ]+[A-ZÀ-Þ])|[A-ZÀ-Þ][A-Za-zÀ-ɏ'’-]*)){1,4}/g, text, (m) => {
      if (german && !/\b(?:Herrn?|Frau|Dr\.|GmbH|AG|KG|UG|OHG|SE)\b/.test(text.slice(Math.max(0, m.index - 6), m.index + m[0].length + 6))) return;
      let start = m.index;
      let words = m[0];
      // "Dear John Smith" → "John Smith"
      for (let w = /^([^ ]+) +/.exec(words); w && COMMON.has(w[1]!.toLowerCase()); w = /^([^ ]+) +/.exec(words)) {
        start += w[0].length;
        words = words.slice(w[0].length);
      }
      if (!words.includes(" ") || words.length < 7 || words.split(" ").some((w) => COMMON.has(w.toLowerCase()))) return;
      const key = fold1to1(words).toLowerCase();
      by.set(key, [...(by.get(key) ?? []), { page, start, end: start + words.length, text: words }]);
    });
  }
  const keys = [...by.keys()];
  for (let i = 0; i < keys.length; i++) {
    for (let k = i + 1; k < keys.length; k++) {
      const [a, b] = [keys[i]!, keys[k]!];
      const d = editDistance(a, b, 2);
      if (d === 0 || d > (Math.min(a.length, b.length) >= 14 ? 2 : 1)) continue;
      // Plurals and numbers are other words, not other spellings.
      if (a + "s" === b || b + "s" === a || a.replace(/\d+/g, "") === b.replace(/\d+/g, "")) continue;
      // "Sans JP" and "Sans KR", "Form A" and "Form B": a code at the end is a name of its own.
      const [wa, wb] = [a.split(" "), b.split(" ")];
      if (wa.length === wb.length && wa.every((w, n) => w === wb[n] || (w.length <= 3 && wb[n]!.length <= 3))) continue;
      const [x, y] = [by.get(a)!, by.get(b)!];
      // Both used again and again: two people of one family.
      if (x.length > 1 && y.length > 1) continue;
      const [odd, main] = x.length < y.length ? [x, y] : [y, x];
      report(c, out, odd, main[0]!.text, main, x.length === y.length ? 0.55 : 0.7);
    }
  }
}

// Numbers ------------------------------------------------------------------------------------------------

const NUMBER_LABEL =
  /(統一編號|統編|身[分份]證(?:字號|號碼)?|護照號碼|合[約同]編號|契約編號|發票號碼|訂單編號|保單號碼|帳號|帳戶號碼|電話|手機|统一社会信用代码|身份证号码?|护照号码?|合同编号|发票号码|订单编号|保单号码|账号|电话|手机|contract\s+n(?:o|umber)|invoice\s+n(?:o|umber)|order\s+n(?:o|umber)|policy\s+n(?:o|umber)|account\s+n(?:o|umber)|passport\s+n(?:o|umber)|phone|tel|iban)\s*[.:：#]*\s*([A-Z]{0,4}[-\s]?\d[\dA-Z -]{5,30}\d)/gi;

function numbers(c: RuleContext, out: Finding[]): void {
  const by = new Map<string, Map<string, Place[]>>();
  for (const { page, text } of c.doc.pages) {
    each(NUMBER_LABEL, text, (m) => {
      const label = m[1]!.toLowerCase().replace(/\s+/g, " ");
      const raw = m[2]!.trimEnd();
      const value = raw.replace(/[\s-]/g, "").toUpperCase();
      if (value.replace(/\D/g, "").length < 7) return;
      const start = m.index + m[0].length - m[2]!.length;
      const values = by.get(label) ?? new Map<string, Place[]>();
      values.set(value, [...(values.get(value) ?? []), { page, start, end: start + raw.length, text: raw }]);
      by.set(label, values);
    });
  }
  for (const [, values] of by) {
    if (values.size !== 2) continue;
    const [[a, x], [b, y]] = [...values] as [[string, Place[]], [string, Place[]]];
    if (a.length !== b.length || editDistance(a, b, 1) !== 1) continue;
    // …678 and …679 are two lines or two invoices in a row.
    if (a.slice(0, -1) === b.slice(0, -1) && Math.abs(Number(a.slice(-1)) - Number(b.slice(-1))) <= 2) continue;
    const [odd, main] = x.length < y.length ? [x, y] : [y, x];
    report(c, out, odd, main[0]!.text, main, 0.75);
  }
}

// Spellings a text should not mix -----------------------------------------------------------------------------

const VARIANTS = "台灣/臺灣 台北/臺北 台中/臺中 台南/臺南 台東/臺東 台幣/臺幣 身分/身份 部分/部份 聯絡/連絡 帳號/賬號 帳戶/賬戶 帳單/賬單 紀錄/記錄 計畫/計劃 公布/公佈 分布/分佈 瞭解/了解 每週/每周 雇主/僱主 雇用/僱用 其他/其它 佔用/占用".split(" ");
const VARIANTS_HANS = "账号/帐号 账户/帐户 账单/帐单 部分/部份 身份/身分 其他/其它 记录/纪录 计划/计画 联系/连系 了解/瞭解 公布/公佈 雇用/僱用".split(" ");
const VARIANTS_EN: [RegExp, RegExp][] = [
  [/\borganis(?=ation|e|ing)/gi, /\borganiz(?=ation|e|ing)/gi],
  [/\bcolour/gi, /\bcolor/gi],
  [/\bcentre\b/gi, /\bcenter\b/gi],
  [/\bcancelled\b/gi, /\bcanceled\b/gi],
  [/\bfavour/gi, /\bfavor/gi],
  [/\blabour/gi, /\blabor\b/gi],
  [/\bauthoris(?=ed?|ation|ing)/gi, /\bauthoriz(?=ed?|ation|ing)/gi],
  [/\bjudgement/gi, /\bjudgment/gi],
];

function variants(c: RuleContext, out: Finding[]): void {
  const main = scriptOf(c.doc.all);
  const add = (odd: Place[], n: number, write: (s: string) => string, show: string, reason?: string): void => {
    for (const o of odd) out.push({ page: o.page, start: o.start, end: o.end, after: write(o.text), kind: "inconsistent", severity: "hint", reason: reason ?? c.r.variant(show, n), confidence: 0.75 });
  };
  for (const pair of main ? (main.script === "hant" ? VARIANTS : VARIANTS_HANS) : []) {
    const [a, b] = pair.split("/") as [string, string];
    const [x, y] = [places(c, a), places(c, b)];
    if (!x.length || !y.length || x.length === y.length) continue;
    // 居民身份證 and 香港身份證 are official names, whatever the rest of the text writes.
    if (b === "身份" && y.every((p) => /居民|香港|澳門/.test(c.doc.pages.find((d) => d.page === p.page)!.text.slice(Math.max(0, p.start - 2), p.start)))) continue;
    if (x.length > y.length) add(y, x.length, () => a, a);
    else add(x, y.length, () => b, b);
  }
  if (main) {
    const [ding, ding2] = main.script === "hant" ? ["定金", "訂金"] : ["定金", "订金"];
    const [x, y] = [places(c, ding), places(c, ding2)];
    if (x.length && y.length) {
      const [odd] = x.length < y.length ? [x] : [y];
      for (const o of odd) out.push({ page: o.page, start: o.start, end: o.end, after: null, kind: "inconsistent", severity: "warning", reason: c.r.deposits, confidence: 0.7, options: [o.text === ding ? ding2 : ding], related: (odd === x ? y : x).slice(0, 5).map((p) => c.doc.span(p.page, p.start, p.end)) });
    }
  }
  for (const [u, v] of VARIANTS_EN) {
    const find = (re: RegExp): Place[] => c.doc.pages.flatMap(({ page, text }) => {
      const r: Place[] = [];
      each(re, text, (m) => r.push({ page, start: m.index, end: m.index + m[0].length, text: m[0] }));
      return r;
    });
    const [x, y] = [find(u), find(v)];
    if (!x.length || !y.length || x.length === y.length) continue;
    const [odd, most] = x.length < y.length ? [x, y] : [y, x];
    const like = most[0]!.text.toLowerCase();
    add(odd, most.length, (s) => (s === s.toUpperCase() ? like.toUpperCase() : s[0] === s[0]!.toUpperCase() ? like[0]!.toUpperCase() + like.slice(1) : like), wordAt(c, most[0]!));
  }
}

/** The whole word around a place: "organis" → "organisation". */
function wordAt(c: RuleContext, p: Place): string {
  const text = c.doc.pages.find((x) => x.page === p.page)!.text;
  return p.text + (/^[a-z]*/i.exec(text.slice(p.end))?.[0] ?? "");
}

export const nameRule: Rule = (c) => {
  const out: Finding[] = [];
  chineseNames(c, out);
  latinNames(c, out);
  numbers(c, out);
  variants(c, out);
  return out;
};
