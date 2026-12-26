/** Names of people behind the words that announce them on forms, contracts and cards. */
import { isNobody } from "./extract/nobody.ts";
import { hasOtherLetters } from "./scripts/letters.ts";
import { namesInScripts } from "./scripts/private.ts";

const HAN = "\\u3400-\\u9fff";
/** Words that stand before a person's name on forms and contracts. */
const PERSON_ZH =
  "姓[ \\t　]{0,3}名|承租人|出租人|房東|房东|房客|甲方|乙方|丙方|負責人|负责人|聯絡人|联系人|代表人|代理人|保證人|保证人|收件人|寄件人|收款人|付款人|交款人|繳款人|缴款人|領款人|领款人|具領人|具领人|申請人|申请人|立書人|立书人|立約人|借款人|貸款人|贷款人|出借人|買方|买方|賣方|卖方|買受人|买受人|出賣人|出卖人|委託人|委托人|受託人|受托人|經辦人|经办人|主席|紀錄|記錄|记录|客戶|客户|病患|患者|醫師|医生|老師|老师|學生|学生|員工|员工|授權代表|授权代表|簽名|签名|簽字|签字|戶名|户名|開票人|开票人|複核|覆核|复核|收銀員|收银员|(?:任課|任课|指導|指导)教[師师]";
const PERSON_CJK = new RegExp(`(?:${PERSON_ZH})\\s*(?:[（(][^（）()\\n]{1,16}[)）])?\\s*[:：]\\s*([${HAN}]{2,4})(?![${HAN}]|\\s*[:：])`, "g");
/** Cards and tables have no colon: 「姓名 王曉明」 is all there is in the line or in the cell. */
const BARE_CJK = new RegExp(`(?:^|\\t)[ 　]*(?:姓[ \\t　]*名|申請人|申请人|持卡人|持證人|持证人|被保險人|被保险人|要保人)[ \\t　]*((?:[${HAN}][ 　]?){1,3}[${HAN}])[ 　]*(?=$|\\t)`, "g");
/** Words of the form itself that stand where a name would be: "代表簽名：    日期". */
const NOT_PERSON =
  /^(?:日期|時間|时间|電話|电话|手機|手机|地址|住址|簽[名章字]|签[名章字]|蓋章|盖章|公章|印章|身[分份][證证]|統編|统编|職[稱务務业業]|职[称务业]|單位|单位|部門|部门|年月日|年齡|年龄|以下|簡稱|简称|同上|本人|姓名|性[別别]|出生|生日|民族|籍[貫贯]|[國国]籍|班[級级]|[學学][號号校歷历]|科目|成[績绩]|得分|[備备][註注]|[編编][號号]|序[號号]|座[號号]|考[號号]|服務|服务|公司|關係|关系|婚姻)/;
const PERSON_EN = "name|tenant|landlord|lessor|lessee|buyer|seller|employee|employer|customer|client|contact|attn|attention|party [abAB]|signed by|borrower|lender|patient|doctor|student|holder|cardholder|insured"
  .split("|")
  .flatMap((w) => [w, w.toUpperCase(), w[0]!.toUpperCase() + w.slice(1)])
  .join("|");
const PERSON_LATIN = new RegExp(`\\b(?:${PERSON_EN})\\s*(?:\\([^()\\n]{1,24}\\))?\\s*[:：]\\s*((?:(?:Mr|Ms|Mrs|Dr)\\.? )?[A-ZÀ-Þ][\\p{L}'’.-]+(?: [A-ZÀ-Þ][\\p{L}'’.-]*){1,3})`, "gu");
/** 「姓/Surname」, 「名/Given names」 on passports: the value stands in the line below. */
const OVER_NAME = /^\s*(?:姓名?|名)?\s*[/|]?\s*(?:surname|family name|last name|given names?|first names?|name in full|full name|name|nom|pr[ée]noms?|apellidos?|nombres?|cognome|nomi?|nachname|vornamen?|sobrenome)\s*(?:[/|].*)?$/i;
/** A column of names under its heading. */
const NAME_COLUMN = /^\s*(?:學生|学生|員工|员工|會員|会员)?姓\s*名\s*$|^\s*(?:full |student |employee )?name\s*$/i;

const isCompany = (s: string): boolean =>
  /(?:公司|事務所|事务所|基金會|基金会|協會|协会|出版社|銀行|银行|醫院|医院|診所|诊所|藥局|药局|藥房|药房|大學|大学|學院|学院|中學|中学|小學|小学|國小|国小|幼兒園|幼儿园|學校|学校|商店|超市|餐廳|餐厅|飯店|饭店|商行|家具行|分局|公安局|警察局|派出所|委員會|委员会|政府|法院|[管辦办][理事][處处])(?:[（(][^（）()]*[)）])?$/.test(s) || /\b(?:Ltd|Limited|Inc|LLC|LLP|PLC|Corp|Corporation|Company|GmbH|AG|S\.A|B\.V|Co)\.?$/.test(s);
const isName = (s: string): boolean => s.replace(/\s/g, "").length >= 2 && !NOT_PERSON.test(s) && !isCompany(s) && !isNobody(s);
const every = (re: RegExp, text: string): string[] => [...text.matchAll(re)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
/** What a line of a passport says: 「陳 語彤 CHEN」 is one name in two scripts. */
const inScripts = (line: string): string[] => line.split(new RegExp(`(?<=[${HAN}])\\s+(?=[A-Za-z])|(?<=[A-Za-z])\\s+(?=[${HAN}])`)).map((s) => s.trim());

/** The names under a heading in a table. Empty cells at the end of a row are not in the text. */
function columnBelow(lines: readonly string[], i: number): string[] {
  const head = lines[i]!.split("\t");
  const column = head.length > 1 ? head.findIndex((c) => NAME_COLUMN.test(c)) : -1;
  const out: string[] = [];
  if (column < 0) return out;
  for (const line of lines.slice(i + 1)) {
    const cells = line.split("\t");
    if (cells.length <= column || cells.length > head.length || (cells.length < 2 && head.length > 1)) break;
    const name = cells[column]!.trim();
    if (new RegExp(`^[${HAN}·]{2,5}$`).test(name) || /^\p{Lu}[\p{L}'’.-]+(?:,? \p{Lu}[\p{L}'’.-]*){1,3}$/u.test(name)) out.push(name);
  }
  // One name beside other words is a form: 「姓名　樣本一　性別　女」 over the next line of it.
  return out.length > 1 && out.every(isName) ? out : [];
}

/** The people a page names, each once, in the order they come. */
export function personNames(text: string): string[] {
  const out = new Set<string>();
  const take = (s: string): void => {
    const name = s.trim().replace(/\s+/g, " ");
    if (isName(name)) out.add(name);
  };
  for (const s of [...every(PERSON_CJK, text), ...every(PERSON_LATIN, text)]) take(s);

  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const column = columnBelow(lines, i);
    if (column.length) return column.forEach(take);
    every(BARE_CJK, line).forEach(take);
    if (OVER_NAME.test(line)) {
      const below = lines[i + 1]?.trim() ?? "";
      if (below && below.length <= 60 && !/[\d:：/\t]/.test(below)) inScripts(below).forEach(take);
    }
  });
  if (hasOtherLetters(text)) namesInScripts(text).forEach(take);
  return [...out];
}
