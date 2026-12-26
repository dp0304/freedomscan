/**
 * Names of shops, senders and people as papers print them: "COSTCO WHOLESALE #481", "Costco", "C0STCO" and 好市多 are one
 * shop, "Suberg GmbH" is not Uber. For filing rules (§8.8.5): a name is chosen once and has to fit the next receipt,
 * whatever that one says exactly.
 */
import { bareName, isNobody } from "./extract/nobody.ts";
import { foldAccents, isCjk, isWordChar, safeNormalize, squash } from "./util/text.ts";
import { hanKey } from "./util/hanfold.ts";

/**
 * Companies whose papers name them in more than one way: the sign over the door, the other script, and the company behind
 * it where a receipt prints only that. One line is one company. Chinese stands here in one script, both are found.
 */
const COMPANIES = `
Costco|好市多|开市客|コストコ|코스트코
7-Eleven|7-11|統一超商|柒一拾壹|セブンイレブン|세븐일레븐
FamilyMart|全家|全家便利商店|全家便利店|ファミリーマート
Hi-Life|萊爾富
OK mart|OK超商|來來超商
Lawson|羅森|ローソン
PX Mart|全聯|全聯福利中心|全聯實業
Carrefour|家樂福|カルフール
RT-Mart|大潤發
Simple Mart|美廉社
AEON|永旺|イオン
Walmart|沃爾瑪
Sam's Club|山姆会员店|山姆会员商店
Freshippo|盒马|盒马鲜生
ParknShop|百佳|百佳超級市場
Wellcome|惠康|惠康超級市場
Don Don Donki|唐吉訶德|ドンキホーテ
Watsons|屈臣氏
Cosmed|康是美
Mannings|萬寧
POYA|寶雅
Starbucks|星巴克|悠旅生活|スターバックス|스타벅스
McDonald's|麥當勞|金拱门|和德昌|マクドナルド|맥도날드
KFC|肯德基|ケンタッキー
Burger King|漢堡王
MOS Burger|摩斯漢堡|安心食品服務|モスバーガー
Pizza Hut|必勝客
Domino's|達美樂
IKEA|宜家|宜家家居|이케아
MUJI|無印良品
Uniqlo|優衣庫|ユニクロ|유니클로
Nitori|宜得利|ニトリ
Decathlon|迪卡儂
Eslite|誠品|誠品書店|誠品生活
Uber|優步
DiDi|滴滴|滴滴出行
foodpanda|富胖達
Meituan|美团
Amazon|亞馬遜|アマゾン
Shopee|蝦皮|蝦皮購物
momo購物網|富邦媒體科技
JD.com|京东|京东商城
Taobao|淘宝
Tmall|天猫
Taiwan High Speed Rail|THSR|台灣高鐵|台灣高速鐵路
EVA Air|長榮航空
China Airlines|中華航空
Cathay Pacific|國泰航空
Taiwan Power Company|Taipower|台電|台灣電力
Taiwan Water|台灣自來水
CPC Corporation Taiwan|中油|台灣中油
Chunghwa Telecom|中華電信
Taiwan Mobile|台灣大哥大
FarEasTone|遠傳|遠傳電信
Chunghwa Post|中華郵政
China Mobile|中国移动
China Unicom|中国联通
China Telecom|中国电信
State Grid|国家电网
HSBC|匯豐|匯豐銀行|滙豐|滙豐銀行
Citibank|花旗|花旗銀行
Standard Chartered|渣打|渣打銀行
DBS|星展|星展銀行
CTBC Bank|中國信託|中國信託商業銀行
Cathay United Bank|國泰世華|國泰世華商業銀行
E.SUN Bank|玉山銀行|玉山商業銀行
Bank of China|中國銀行
ICBC|工商銀行|中國工商銀行
China Construction Bank|建設銀行|中國建設銀行
China Merchants Bank|招商銀行
`;

const SUFFIX = /\b(?:inc|llc|ltd|limited|corp|corporation|co|company|gmbh|ag|sa|plc|wholesale|store|stores)\b\.?|株式会社|有限公司|股份有限公司|公司/g;

/** "COSTCO WHOLESALE #123" and "Costco" → "costco". */
export function normalizeVendor(s: string): string {
  const t = foldAccents(safeNormalize(s, "NFKC")).trim().toLowerCase().replace(/#\s*\d+/g, " ").replace(SUFFIX, " ");
  let out = "";
  for (const ch of t) out += ch === "&" || isWordChar(ch.codePointAt(0)!) || isCjk(ch.codePointAt(0)!) ? ch : " ";
  return squash(out);
}

/** The letters and digits of a text in one spelling, and where its words begin and end. */
interface Letters {
  text: string;
  begins: boolean[];
  /** By the index behind the last letter. */
  ends: boolean[];
  /** Belongs to a word of letters and digits: there one may have been read for the other. */
  mixed: boolean[];
  /** See {@link isName}; kept because every rule asks for every paper. */
  somebody?: boolean;
}

type Kind = "gap" | "cjk" | "digit" | "letter";
const kindOf = (ch: string): Kind => {
  const cp = ch.codePointAt(0)!;
  return isCjk(cp) ? "cjk" : cp >= 48 && cp <= 57 ? "digit" : isWordChar(cp) ? "letter" : "gap";
};

function lettersOf(s: string): Letters {
  // "McDonald's" and "MCDONALDS": an apostrophe is no gap.
  const folded = hanKey(foldAccents(safeNormalize(s, "NFKC"))).replace(/['’‘`´]/g, "");
  const out: Letters = { text: "", begins: [], ends: [], mixed: [] };
  let before: Kind = "gap";
  let word = { from: 0, letters: 0, digits: 0 };
  const closeWord = () => {
    const mixed = word.letters > 2 && word.digits > 0;
    for (let i = word.from; i < out.text.length; i++) out.mixed[i] = mixed;
    word = { from: out.text.length, letters: 0, digits: 0 };
  };
  for (const ch of folded) {
    const kind = kindOf(ch);
    if (kind !== before) out.ends[out.text.length] = true;
    if (kind === "gap" || kind === "cjk") closeWord();
    if (kind !== "gap") {
      for (let i = 0; i < ch.length; i++) out.begins[out.text.length + i] = i === 0 && kind !== before;
      out.text += ch;
      if (kind === "cjk") word.from = out.text.length;
      else word[kind === "digit" ? "digits" : "letters"]++;
    }
    before = kind;
  }
  out.ends[out.text.length] = true;
  closeWord();
  return out;
}

const names = new Map<string, Letters>();
/** The same for names, which come again and again: every rule looks at every paper. */
function lettersOfName(s: string): Letters {
  let l = names.get(s);
  if (!l) {
    l = lettersOf(s);
    if (names.size > 3000) names.clear();
    names.set(s, l);
  }
  return l;
}

/** Digits that a reader takes for letters, and the other way round: "C0STCO", "1KEA", "WA1MART". */
const alike = (s: string): string => s.replace(/[0158l]/g, (c) => ({ "0": "o", "1": "i", "5": "s", "8": "b", l: "i" })[c]!);

/** Whether `name` stands in `text`: from the beginning of a word on, and a short one (HP, BP) as a word of its own. */
function stands(text: Letters, name: Letters, whole = false): boolean {
  if (!name.text) return false;
  const free = kindOf(name.text) === "cjk";
  const closed = !free && (whole || name.text.length < 4);
  const look = (hay: string, needle: string, ok: (at: number) => boolean): boolean => {
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
      if ((free || text.begins[i]) && (!closed || text.ends[i + needle.length]) && ok(i)) return true;
    }
    return false;
  };
  if (look(text.text, name.text, () => true)) return true;
  const misread = (at: number) => text.mixed.slice(at, at + name.text.length).some(Boolean);
  return !free && name.text.length >= 4 && text.mixed.includes(true) && look(alike(text.text), alike(name.text), misread);
}

let known: Letters[][] | null = null;
const companies = (): Letters[][] =>
  (known ??= COMPANIES.trim()
    .split("\n")
    .map((line) => line.split("|").map((n) => lettersOf(normalizeVendor(n)))));

const found = new Map<string, number>();
/** The line of the list that a name belongs to, -1: none. */
function companyOf(name: string): number {
  const cached = found.get(name);
  if (cached !== undefined) return cached;
  const bare = lettersOf(normalizeVendor(name));
  // 全家 and 中油 are ordinary words, too: a name of two characters counts when it is all there is.
  const at = companies().findIndex((co) => co.some((n) => (kindOf(n.text) === "cjk" && n.text.length < 3 ? bare.text === n.text : stands(bare, n, true))));
  if (found.size > 3000) found.clear();
  found.set(name, at);
  return at;
}

/** Whether a paper that names `actual` comes from `wanted`: written in it, or another name of the same company. */
export function senderMatches(actual: string, wanted: string): boolean {
  if (stands(lettersOfName(actual), lettersOfName(wanted))) return true;
  const company = companyOf(wanted);
  return company >= 0 && companyOf(actual) === company;
}

/** One key for all spellings of a sender that can be told without knowing the others. */
export function senderKey(name: string): string {
  const company = companyOf(name);
  return company >= 0 ? companies()[company]![0]!.text : lettersOf(normalizeVendor(branchless(name))).text;
}

/** "老王牛肉麵 中山店" → "老王牛肉麵". Only what stands apart: in "中山店" itself nobody can tell. */
function branchless(name: string): string {
  const m = /^(.*?\S)\s*(?:[(（][^()（）]{1,14}[)）]|\s\S{1,8}(?:門市部?|门市部?|分店|店|分行|分公司|營業所|营业所|支店))$/.exec(name.trim());
  return m && m[1]!.length >= 2 ? m[1]! : name.trim();
}

/** Two papers of the same sender, however each of them spells it. */
export const sameSender = (a: string, b: string): boolean => senderKey(a) === senderKey(b) || senderMatches(a, b) || senderMatches(b, a);

/** Whether this can be somebody. What stands on a stamp across the name is nobody, nor is the title of a box or the one letter that a bad picture left of a line. */
export function isName(s: string): boolean {
  const l = lettersOfName(s);
  return (l.somebody ??= l.text.length > 1 && !isNobody(s));
}

/** By what stands behind or in its name. */
const COMPANY = /\b(?:inc|llc|llp|ltd|limited|corp|corporation|company|gmbh|plc|bank|university|hospital|foundation)\b|公司|株式会社|銀行|银行|醫院|医院|診所|诊所|事務所|事务所|大學|大学|協會|协会|기업|은행|병원/i;
export const isCompany = (name: string): boolean => COMPANY.test(safeNormalize(name, "NFKC"));

/** What a shop is called in a rule: without the number of the branch, the title of the paper ("晴光診所 初診病歷表"), the form of the company and dots at the end. */
export function plainName(name: string): string {
  const own = name.replace(/#\s*\d+/g, " ").trim();
  const s = squash(branchless(bareName(own) || own).replace(/(?:股份有限公司|有限公司|株式会社)$/, ""));
  return s.replace(/[\s,]+(?:inc|llc|llp|ltd|limited|gmbh|corp|corporation|plc|pty|b\.?v|s\.?a)\.?$/i, "").replace(/[\s#,.:;*-]+$/, "") || s;
}

/** The name that stands for all of these spellings, or the fewest that do together. */
export function commonNames(values: readonly string[]): string[] {
  const names = [...new Set(values.map(plainName))].filter((n) => lettersOf(n).text).sort((a, b) => a.length - b.length);
  const out: string[] = [];
  for (const n of names) if (!out.some((o) => senderMatches(n, o))) out.push(n);
  return out;
}

/**
 * For a list to choose from while somebody types: whether that is a part of this name, of one of its other spellings
 * (`also`), or of another name of the company. Gives the spelling that has it; null: none of them.
 */
export function nameMeant(typed: string, name: string, also: readonly string[] = []): string | null {
  const part = lettersOf(typed).text;
  const has = (n: Letters) => n.text.includes(part);
  const spelled = [name, ...also].find((n) => has(lettersOfName(n)));
  if (spelled !== undefined) return spelled;
  const company = companyOf(name);
  return company >= 0 && companies()[company]!.some(has) ? name : null;
}

/** The same person: "WANG, XIAO-MING" for "Xiaoming Wang", in any order and with or without the names in between. */
export function personMatches(actual: string, wanted: string): boolean {
  const a = lettersOfName(actual);
  const w = lettersOfName(wanted);
  if (!a.text || !w.text) return false;
  if (kindOf(w.text) === "cjk") return a.text.includes(w.text);
  const has = wordsOf(a);
  const asked = wordsOf(w);
  return asked.every((x) => has.includes(x)) || (a.text.length === w.text.length && asked.every((x) => x.length > 2 && a.text.includes(x)));
}

function wordsOf(l: Letters): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 1; i <= l.text.length; i++) {
    if (i < l.text.length && !l.begins[i]) continue;
    out.push(l.text.slice(from, i));
    from = i;
  }
  return out;
}

/** Whether these words stand in a text: any script, width and spacing, words from their beginning ("rent" is not in "parent"). */
export class TextToFind {
  private readonly letters: Letters;
  constructor(text: string) {
    this.letters = lettersOf(text);
  }
  has(words: string): boolean {
    return stands(this.letters, lettersOf(words));
  }
}
