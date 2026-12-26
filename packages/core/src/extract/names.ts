/** What the name of a person looks like, and that of a school, an office or a firm, where no label says so. */
import { fold1to1, squash } from "../util/text.ts";
import { bareText } from "../scripts/letters.ts";
import { isKoreanName } from "../util/hangul.ts";
import { COMPANY, FIRM, HONORIFIC, JOB, LABELS, STREET } from "../scripts/words.ts";

/** The family names of nine in ten people with a Chinese name, in both ways of writing. */
export const FAMILY =
  /^(?:歐陽|欧阳|司馬|司马|上官|諸葛|诸葛|東方|东方|皇甫|尉遲|尉迟|公孫|公孙|令狐|司徒|端木|夏侯|張簡|张简|范姜|[王李张張劉刘陳陈楊杨黃黄趙赵吳吴周徐孫孙馬马朱胡郭何高林羅罗鄭郑梁謝谢宋唐許许鄧邓韓韩馮冯曹彭曾蕭萧肖田董潘袁蔡蔣蒋余于杜葉叶程魏蘇苏呂吕丁任盧卢姚沈鍾钟姜崔譚谭陸陆范汪廖石金韋韦賈贾夏傅方鄒邹熊白孟秦邱侯江尹薛閻阎段雷龍龙黎史陶賀贺毛郝顧顾龔龚邵萬万覃武錢钱戴嚴严莫孔向常湯汤洪游詹柯施簡简卓翁巫涂康紀纪溫温莊庄童阮歐欧連连古駱骆凌包倪樊裴霍])/;

/** Two to four characters that begin with a family name, or two to four words that begin with a capital. */
export function isPersonName(text: string): boolean {
  const t = squash(text);
  const han = t.replace(/\s/g, "");
  if (/^[가-힣]{2,4}$/.test(han)) return isKoreanName(han);
  if (/^[\u4e00-\u9fff]{2,4}$/.test(han)) return FAMILY.test(han) && !/[公司處处局部科組组班級级號号單单表卡證证書书日月年]$/.test(han);
  return /^[A-Z\u00c0-\u00de][\p{L}'’.-]*(?:,?\s+[A-Z\u00c0-\u00de][\p{L}'’.-]*){1,3}$/u.test(t) || isOtherPersonName(t);
}

/** "Иванова Мария Петровна", "Н. В. Громова", "Ελένη Δημητρίου": by their capitals. Where there are none, "นางสาว", "السيد" or "श्री" says it. */
function isOtherPersonName(t: string): boolean {
  const bare = bareText(fold1to1(t));
  if (!bare || /[\d"«»“”„()]/.test(t) || t.length > 60) return false;
  // "Громова Г. С.", "Г. С. Громова": initials, and not the short words for town, village and house.
  const initials = /^(\p{Lu}[\p{L}'’-]{2,})\s+\p{Lu}\.\s?\p{Lu}\.?$|^\p{Lu}\.\s?\p{Lu}\.\s?(\p{Lu}[\p{L}'’-]{2,})$/u.exec(t);
  const said = initials ? bareText(fold1to1((initials[1] ?? initials[2])!)) : bare;
  if ([COMPANY, FIRM, STREET, JOB].some((w) => w.test(said)) || LABELS.test(said)) return false;
  if (initials) return true;
  if (bare.script === "cyrl" || bare.script === "grek") return /^(?:\p{Lu}[\p{L}'’-]*\.?,?\s*){1,4}$/u.test(t) && t.split(/[\s.]+/).filter(Boolean).length >= 2 && /\p{L}{3}/u.test(t);
  const title = HONORIFIC.at(bare);
  return title !== null && title.start === 0 && /^[.\s/]*\p{L}/u.test(t.slice(title.end)) && t.split(/\s+/).length <= 7;
}

/** Endings of the names of schools, offices, clubs and firms in Chinese and Japanese. */
const HAN_ORG =
  /(?:(?:주식회사|\(주\)|㈜)\s?[가-힣A-Za-z0-9]{2,20}|[가-힣A-Za-z0-9]{2,20}\s?(?:주식회사|\(주\)|㈜)|[가-힣A-Za-z0-9 ]{2,24}?(?:대학교|대학원|고등학교|중학교|초등학교|유치원|학원|어린이집|협회|재단|공단|진흥원|교육원|연구원|연구소|병원|의원|센터|구청|시청|군청|도청|교육청|주민센터))(?=$|[\s（(,]|장(?:$|[\s(]))|[\u4e00-\u9fff（）()]{2,24}?(?:大學|大学|學院|学院|高級中學|高级中学|國民中學|國民小學|中學|中学|小學|小学|學校|学校|幼兒園|幼儿园|補習班|培训中心|協會|协会|學會|学会|委員會|委员会|基金會|基金会|聯合會|联合会|政府|教育[部厅局處处]|保障[部厅局]|考試院|公司|集團|集团|研究院|研究所|醫院|医院|中心|機構|机构)(?=$|[\s（(，,。]|校[長长]|院[長长]|理事[長长]|[會会][長长]|[總总]?[經经]理|董事|主任|部[長长]|局[長长]|印|章|專用|专用)/;
const LATIN_ORG = /\b(?:university|college|institute|association|academy|board|council|society|school|ministry|department|foundation|center|centre|state of|county of|inc|llc|ltd|limited|gmbh|universidad|universidade|universite|universitat|universita|ecole|schule|hochschule|akademie|ministerio|ministere|ministerium|ministero|kammer|verein|ayuntamiento|colegio|escuela|centro de formacion|registro civil|camara municipal|junta de freguesia|prefeitura|escola|cartorio|comune di|scuola|istituto|liceo|camera di commercio)\b/;

/**
 * The name of a school, an office or a firm in a line: 「示範科技大學 校長 李大同」 → 「示範科技大學」. Sentences are
 * passed over (「在本校設計學院修業期滿」).
 */
export function orgIn(text: string, folded: string): { value: string; start: number } | undefined {
  const m = HAN_ORG.exec(text);
  if (m && !/^(?:在|於|于|本|該|该|經|经|由|為|为|因|與|与|向|至|到)/.test(m[0]) && !/[本該该]校|學生|学生|修[業业]|[畢毕][業业]於/.test(m[0]) && !/[。；;]/.test(text)) return { value: m[0], start: m.index };
  if (LATIN_ORG.test(folded) && squash(text).length <= 60 && !/\d{4}|\b(?:that|has|have|is|was|for|who|upon|having|to)\b/.test(folded)) return { value: squash(text), start: 0 };
  return undefined;
}
