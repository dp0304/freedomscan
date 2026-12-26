/**
 * Names stay as they are printed. Networks write them as they sound ("Whitmore" → 惠特莫爾), and nobody
 * finds the person on the paper any more.
 */
import type { Lang } from "./numbers.ts";

const FIRST = new Set(
  "james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony mark paul steven andrew kenneth joshua kevin brian george edward ronald timothy jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott brandon benjamin samuel gregory frank alexander raymond patrick jack dennis jerry peter henry martin simon oliver harry mary patricia jennifer linda elizabeth barbara susan jessica sarah karen lisa nancy betty margaret sandra ashley kimberly emily donna michelle carol amanda melissa deborah stephanie rebecca laura sharon cynthia kathleen amy angela anna emma olivia sophia sophie julia alice helen hannah rachel claire lucy hans klaus jürgen wolfgang stefan andreas ursula monika petra sabine pierre jean marie jacques françois philippe nathalie isabelle josé juan carlos luis miguel javier antonio francisco manuel carmen ana giovanni marco francesco luca giulia maria paolo joão pedro paulo".split(" "),
);
const ONE = "\\p{Lu}(?:\\.|[\\p{L}'’-]+)";
const SHORT = new RegExp(`^${ONE}(?: ${ONE}){1,3}$`, "u");
/** "Daniel Whitmore", "DANIEL JAMES". */
export const isName = (s: string): boolean => SHORT.test(s) && FIRST.has(s.split(" ")[0]!.toLowerCase());

const LABEL_WEST = /^(?:(?:full|first|last|given|family|middle|maiden|card ?holder(?:'s)?|passenger|patient|guest|customer|student|employee|applicant|holder(?:'s)?|tenant(?:'s)?|landlord(?:'s)?) names?|names?|surname|tenant|landlord|lessee|lessor|cardholder|passenger|patient|physician|doctor|payee|payer|beneficiary|prepared by|signed by|issued to|attn\.?|attention)$/i;
const LABEL_EAST = /^(?:姓名|姓|名|戶名|户名|帳戶名稱|账户名称|承租人|出租人|買方|卖方|賣方|买方|甲方|乙方|立約人|患者|病患|病人|旅客|乘客|持卡人|收件人|寄件人|受款人|收款人|付款人|受益人|申請人|申请人|聯絡人|联系人|經手人|经手人|負責人|负责人|醫師|医生|氏名|お名前|名前|患者名|受取人|貸主|借主|担当者?|担当医|契約者)$/;
const VALUE_WEST = new RegExp(`^${ONE}(?:,? (?:${ONE}|van|von|de|da|di|la|der|den)){0,5}$`, "u");
const VALUE_EAST = /^[\p{Script=Han}々ヶ]{1,4}(?:[ ・·]?[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー]{1,6})?$/u;
/** What stands behind "Name:" is one, even if it is "Brown" or 黃金山. */
export function isNamed(label: string, value: string, east: boolean): boolean {
  const l = label.trim();
  return east ? LABEL_EAST.test(l.replace(/ /g, "")) && VALUE_EAST.test(value) : LABEL_WEST.test(l) && VALUE_WEST.test(value);
}

/** Letters Chinese writes foreign sounds with; the first row is hardly used for anything else. */
const STRONG = "爾斯特克姆蒂尼萊茲倫洛弗莫喬瑟伯恩赫蘭奧迪諾伊霍埃瓊麗貝韋薩菲凱戴威勒頓娜妮琳瑞丹";
const SOUNDS = `${STRONG}阿艾愛安昂澳巴班邦包保鮑本比彼賓波博布查達當道德登丁東杜敦多厄法凡範費費芬馮福夫佛蓋岡高哥戈格根貢古瓜圭哈海漢豪黑亨洪胡華懷惠基吉加佳嘉賈傑金京喀卡坎康考柯科肯孔庫奎昆拉賴朗勞雷黎里利力連廉列林留龍盧魯路羅馬麥曼芒梅門蒙孟米密敏明默穆納南寧紐努歐帕潘龐佩彭皮平珀普奇齊契恰切琴丘屈讓熱榮茹若塞賽桑森沙莎山尚紹舍申史士舒朔絲思松蘇所索塔泰坦唐陶騰提廷圖托陀瓦萬旺維衛溫文沃烏伍武西希錫夏興休許雅亞揚耶葉依易英尤約贊澤扎詹朱祖佐瑪麥翰湯瑪可蓮晴珍黛露絲漢娜特`;
const PLACE = /倫敦|柏林|威爾斯|蘇格蘭|英格蘭|愛爾蘭|波蘭|荷蘭|芬蘭|紐西蘭|加拿大|西班牙|巴塞|阿根廷|佛羅里達|德克薩斯|加利福尼亞|華盛頓|波士頓|休士頓|洛杉|多倫多|馬德里|里斯本|米蘭|威尼斯|佛羅倫斯|阿姆斯特丹|曼徹斯特|都柏林|伊斯坦堡|奧斯陸|斯里蘭卡|伊朗|伊拉克|泰國|亞馬遜|威士|卡布奇諾|奧運|尼古丁|洛芬|西林|他汀|沙坦|洛爾|普利|卡因|可待因|伐他/;
const NAME_ZH = new RegExp(`^[${SOUNDS}·・. -]{2,}$`, "u");
const RUN_ZH = new RegExp(`[${SOUNDS}]{3,}`, "gu");
const strong = (s: string): number => [...s].filter((c) => STRONG.includes(c)).length;

/** `said` is, or has in it, a name written as it sounds. */
export function sounded(said: string, to: Lang, whole: boolean): boolean {
  if (to === "ja") return whole ? /^[ァ-ヴー]+(?:[・＝= ][ァ-ヴー]+)+[。.]?$/.test(said) && /[・＝=]/.test(said) : /[ァ-ヴー]{2,}[・＝=][ァ-ヴー]{2,}/.test(said);
  if (to !== "zh") return false;
  const bare = said.replace(/[。.]$/, "");
  if (whole) return /^\p{Script=Han}{1,7}(?:·\p{Script=Han}{1,7})+$/u.test(bare) || (NAME_ZH.test(bare) && strong(bare) > 0 && !PLACE.test(bare));
  return /\p{Script=Han}·\p{Script=Han}/u.test(said) || (said.match(RUN_ZH) ?? []).some((r) => strong(r) > 1 && !PLACE.test(r));
}
/** Words in capitals next to each other: what may be a name. */
export function capitals(text: string): string[] {
  const one = "\\p{Lu}(?:\\.(?= \\p{Lu})|[\\p{L}'’-]+)";
  const all = [...text.matchAll(new RegExp(`(?<![\\p{L}\\d'’-])${one}(?: (?:(?:van|von|de|da|di|la|der|den) )?${one}){0,5}(?![\\p{L}\\d])`, "gu"))].map((m) => m[0]);
  // "The Whitmore", "Please contact …": the first word of a sentence has a capital, too.
  return [...new Set(all.flatMap((x) => (x.includes(" ") && text.startsWith(x) ? [x, x.slice(x.indexOf(" ") + 1)] : [x])))];
}

/** First names that are words as well, and the family names that are: together they are a person. */
const WORDY = new Set("rose hope grace mark jack will bill frank amber dawn faith joy june april may summer autumn daisy lily violet iris ivy holly olive ruby pearl crystal victor dean grant chase hunter mason carter cooper taylor parker logan rob pat sue art gene ray guy max miles drew reed rich sandy penny robin dale glen cliff heath lance earl melody charity angel tony tom tim jim joe bob ben sam dan nick rick steve mike dave pete matt chris alex kate jane jean ann anne eve ella ada nora leo hugo felix oscar bruno".split(" "));
const FAMILY = new Set("smith johnson williams brown jones miller davis wilson moore taylor anderson thomas jackson white harris martin thompson robinson clark lewis lee walker hall allen young king wright scott green baker adams nelson hill carter mitchell roberts turner phillips campbell parker evans edwards collins stewart morris rogers reed cook morgan bell murphy bailey cooper richardson cox howard ward peterson gray grey james watson brooks kelly sanders price bennett wood woods barnes ross henderson coleman jenkins perry powell long patterson hughes washington butler simmons foster bryant alexander russell griffin hayes fisher stone cole hale west fox marsh field fields banks burns hunt day rice black knight stevens shaw palmer mills grant webb chapman fletcher mason potter carpenter gardner porter hunter hart lane pope bird cross little sharp swift wise love rich bishop abbott page weaver shepherd archer barber sawyer hood bond park kim choi jung kang cho yoon lim shin han kwon wang chen lin huang li wu liu tsai yang hsu cheng hsieh kuo hung chiu tseng liao lai chou yeh su chuang lu chiang ho hsiao lo kao pan chien chu chung peng yu chan shih shen wong cheung chang lau ng leung kwok tam zhang zhao zhou xu sun ma hu guo he gao luo".split(" "));
/** "Min-jun", "Hsiao-Ming", but not "Check-in". */
const SYLLABLES = /^(?:(?:hs|ch|sh|zh|ts|tz|kw|gw|[bcdfghjklmnpqrstwxyz])?y?[aeiou]{1,3}(?:ng|[nmklhr])?)-(?!(?:in|on|up|to|do|me|no|so|go|by|haul|run|win)$)(?:hs|ch|sh|zh|ts|tz|kw|gw|[bcdfghjklmnpqrstwxyz])?y?[aeiou]{1,3}(?:ng|[nmklhr])?$/i;
/** Known by their capital, and no person. */
const ELSE = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|august|september|october|november|december|christmas|easter|internet|online|english|chinese|japanese|korean|french|german|italian|spanish|portuguese|dutch|british|american|european|asian|african|australian|canadian|indian|taiwanese|cantonese|mandarin|taiwan|taipei|kaohsiung|tokyo|osaka|kyoto|korea|seoul|china|beijing|shanghai|japan|singapore|malaysia|thailand|bangkok|vietnam|indonesia|india|europe|asia|africa|america|canada|australia|england|scotland|ireland|britain|london|manchester|paris|france|germany|berlin|italy|spain|portugal|mexico|brazil|california|texas|florida|angeles|kong|lumpur|aires|vegas|lanka|rica|rico|dhabi|aviv|arabia|janeiro|paulo|penh|scotia|salvador|leone|google|microsoft|facebook|android|windows|visa|mastercard|paypal|bluetooth|spaghetti|pasta|risotto|lasagn[ae]|pizza|penne|ravioli|gnocchi|tiramisu|cappuccino|espresso|latte|mocha|macchiato|mozzarella|parmesan|gorgonzola|prosciutto|salami|chorizo|paella|tapas|tacos?|burritos?|quesadillas?|nachos|guacamole|salsa|croissants?|baguette|cr[eê]pes?|quiche|ratatouille|br[uû]l[eé]e|sushi|sashimi|tempura|ramen|teriyaki|kimchi|bulgogi|curry|masala|tikka|naan|samosas?|falafel|hummus|kebabs?|schnitzel|bratwurst|goulash|broccoli|zucchini|avocado|vanilla|caramel|cinnamon|jalape[nñ]o|sauvignon|chardonnay|cabernet|merlot|pinot|riesling|prosecco|margarita|mojito|martini|ibuprofen|paracetamol|acetaminophen|amoxicillin|aspirin|penicillin|lessees?|lessors?|homeowners?|sublease|subtotal)$/;
const SMALL = /^(?:van|von|de|da|di|la|der|den)$/;

/**
 * Persons in a sentence. `length`: how many pieces the network cuts a word into. Words it knows are one
 * piece without a capital, names are not: "deposit" 1, "lindqvist" 6.
 */
export function people(text: string, length: (word: string) => number): string[] {
  const found: string[] = [];
  const pieces = (w: string): [big: number, low: number] => [length(w[0]! + w.slice(1).toLowerCase()), length(w.toLowerCase())];
  const like = (w: string): boolean => {
    const [big, low] = pieces(w);
    return low > 1 && big <= low && !ELSE.test(w.toLowerCase());
  };
  const person = (words: readonly string[]): boolean => {
    const own = words.filter((w) => !SMALL.test(w) && !/^\p{Lu}\.$/u.test(w));
    const [first, last] = [own[0]?.toLowerCase() ?? "", own[own.length - 1] ?? ""];
    if (own.length === 0 || SMALL.test(words[words.length - 1]!) || own.some((w) => ELSE.test(w.toLowerCase()))) return false;
    const family = FAMILY.has(last.toLowerCase()) || like(last);
    // "J. Smith"
    if (own.length === 1) return /^\p{Lu}\.$/u.test(words[0]!) && family;
    if (own.some((w) => SYLLABLES.test(w)) && own.some((w) => !w.includes("-") && (FAMILY.has(w.toLowerCase()) || like(w)))) return true;
    if (WORDY.has(first) || like(own[0]!)) return FAMILY.has(last.toLowerCase()) || own.every(like);
    return FIRST.has(first) && family;
  };
  for (const run of capitals(text)) {
    const words = run.split(" ");
    for (let at = 0; at < words.length - 1; at++)
      for (let end = Math.min(words.length, at + 5); end > at + 1; end--) {
        const part = words.slice(at, end);
        if (!person(part)) continue;
        found.push(part.join(" "));
        at = end - 1;
        break;
      }
  }
  return [...new Set(found)];
}

/** "JUDITH CRANE" → "Judith起重機": when half of it is a name, all of it is. */
export const isHalf = (line: string, said: string): boolean =>
  /\p{Script=Han}/u.test(said) && line.includes(" ") && line.split(" ").some((w) => /^\p{L}{4,}$/u.test(w) && !ELSE.test(w.toLowerCase()) && said.toLowerCase().includes(w.toLowerCase()));

const PLACES_ABROAD = /^(?:México|Perú|Panamá|Canadá|Irán|Haití|Pakistán|Québec|Zürich|São|Bogotá|Medellín|Málaga|Córdoba)$/;
/** "Lucia Fernandez" is "Lucía Fernández" again. */
export const withAccents = (said: string, source: string): string =>
  [...source.matchAll(/(?<!\p{L})\p{Lu}[\p{L}'’-]+/gu)].reduce((x, [w]) => {
    const bare = w.normalize("NFD").replace(/\p{M}/gu, "");
    return bare === w || PLACES_ABROAD.test(w) ? x : x.replace(new RegExp(`(?<!\\p{L})${bare}(?!\\p{L})`, "gu"), w);
  }, said);

/** "姓/Surname", "樣本市 SPECIMEN CITY": printed in both languages, there is nothing to translate. */
export function isBilingual(s: string, from: Lang, to: Lang): boolean {
  const han = (s.match(/\p{Script=Han}/gu) ?? []).length;
  const words = s.match(/[\p{Script=Latin}'’]+/gu) ?? [];
  if (han === 0 || words.length === 0 || /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(s)) return false;
  const next = /\p{Script=Han}[)）]? ?[/|／｜] ?\p{Script=Latin}|\p{Script=Latin}[)）.]? ?[/|／｜] ?\p{Script=Han}/u.test(s);
  if (to === "zh" && from !== "ja") return words.length * 2 <= han || (words.length <= han * 2 && (next || words.every((w) => w === w.toUpperCase())));
  return to === "en" && next && words.length <= han * 2 && words.length * 4 >= han;
}

/** The lines at the foot of a passport. */
export const isMachine = (s: string): boolean => /[A-Z0-9]<[A-Z0-9<]|<<</.test(s) && !/[a-z]{3}/.test(s);
