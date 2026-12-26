/**
 * Where a paper comes from and what language it is in. "$ 1,280", "05/12/2026" and "元" mean something
 * else in every country, and the reader's phone does not know: people scan papers from abroad, and the
 * app's region is the same for everybody outside China. So the paper is asked first: its money, its
 * addresses, the numbers and offices that only one country has.
 */
import { speechOf } from "./speech.ts";
import type { Locale } from "@freedomscan/schema";
import { scriptCounts, toHalfWidth } from "./text.ts";
import { otherPlaces } from "../scripts/countries.ts";

/** The countries whose papers are in this language, as far as money goes: a payslip in German is in euros on every phone. */
export function moneyOfLanguage(locale: Locale): string | undefined {
  return locale === "de" || locale === "fr" || locale === "it" || locale === "es" ? "EUR" : locale === "ja" ? "JPY" : locale === "ko" ? "KRW" : undefined;
}

/** ISO 3166 code. */
export type Place = "US" | "CA" | "GB" | "IE" | "AU" | "NZ" | "SG" | "IN" | "MY" | "HK" | "MO" | "TW" | "CN" | "JP" | "KR" | "DE" | "AT" | "CH" | "FR" | "BE" | "NL" | "ES" | "IT" | "PT" | "BR" | "MX" | "AR" | "CL" | "CO" | "PE" | "UY"
  | "RU" | "BY" | "KZ" | "UA" | "BG" | "RS" | "MK" | "GR" | "CY" | "EG" | "SD" | "SA" | "AE" | "QA" | "KW" | "BH" | "OM" | "JO" | "LB" | "SY" | "IQ" | "MA" | "DZ" | "TN" | "LY" | "YE" | "IR" | "NP" | "TH" | "KG" | "MN" | "TJ" | "UZ";

const STATE = "(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|P[AR]|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])";

/** What gives a country away, and how much it says: 3 = nobody else prints that, 1 = a hint. */
const SIGNS: [Place, number, RegExp][] = [
  ["US", 3, new RegExp(`\\b${STATE}[ .,]{1,2}\\d{5}(?:-\\d{4})?(?!\\d)`)],
  ["US", 3, /\bInternal Revenue Service\b|\bU\.?S\.? (?:Customs|Department|Passport|Individual)|\bEmployer Identification\b|\bSocial Security\b|\bForm (?:W-?[249]|1099|1040|1098)\b|\bOMB No/i],
  ["US", 2, /\bUnited States(?: of America)?\b|\bU\.S\.A?\b|\bUSD\b|\bUS\$/],
  ["US", 1, /\(\d{3}\) ?\d{3}-\d{4}(?!\d)|(?<![\d-])\d{3}-\d{3}-\d{4}(?!\d)|\bsales tax\b|\bZIP\b|\b(?:Medicare|Medicaid)\b/i],
  ["CA", 3, /\b[ABCEGHJ-NPRSTVXY]\d[A-Z] ?\d[A-Z]\d\b|\bCA\$|\bC\$|\bCAD\b|\b(?:HST|QST|PST)\b/],
  ["GB", 3, /£|\bGBP\b|\bUnited Kingdom\b|\bHMRC\b|\bNational Insurance\b|\bNHS\b/],
  ["GB", 2, /\b[A-Z]{1,2}\d{1,2}[A-Z]? \d[ABD-HJLNP-UW-Z]{2}\b|\bVAT (?:Reg|No)/],
  ["IE", 3, /\bIreland\b|\bEircode\b/i],
  ["AU", 3, /\bABN\b|\bA\$|\bAUD\b|\bAustralia\b|\b(?:NSW|VIC|QLD|TAS) \d{4}\b/],
  ["NZ", 3, /\bNZ\$|\bNZD\b|\bNew Zealand\b/],
  ["SG", 3, /\bSingapore\b|\bS\$|\bSGD\b/i],
  ["IN", 3, /₹|\bINR\b|\bGSTIN\b/],
  ["MY", 3, /\bMalaysia\b|\bMYR\b|\bRM ?\d/],
  ["HK", 3, /\bHong ?Kong\b|HK\$|\bHKS ?\d|\bHKD\b|\bKowloon\b|\bNew Territories\b|香港|九龍|九龙|港幣|港币|八達通|轉數快/i],
  ["HK", 2, /賬單|賬戶|月結單/],
  ["HK", 2, /流動電話|港鐵|按金|薪俸稅/],
  ["HK", 1, /\bPPS\b|\bFPS\b/],
  ["MO", 3, /\bMaca[uo]\b|\bMOP\b|澳門|澳门/i],
  ["TW", 3, /NT\$|\b(?:NTD|TWD)\b|新[臺台]幣|統一編號|統編|統一發票|中華民國|民國|全民健康保險|悠遊卡/],
  ["TW", 2, /[臺台]灣|\bTaiwan\b|(?:[臺台](?:北|中|南|東)|新北|桃園|高雄|新竹|嘉義|彰化|屏東|基隆|宜蘭|花蓮|苗栗|南投|雲林)[市縣]?/i],
  ["CN", 3, /统一社会信用代码|纳税人识别号|增值税|价税合计|中华人民共和国|人民币|\bRMB\b|\bCNY\b|居民身份证|微信支付|支付宝/],
  ["CN", 2, /[省市][\u4e00-\u9fff]{1,6}(?:区|县)|\+86\b/],
  ["JP", 3, /〒|円|税込|税抜|消費税|領収|収入印紙|株式会社|\bJPY\b|(?:東京都|大阪府|京都府|北海道|[\u4e00-\u9fff]{2,3}県)/],
  ["KR", 3, /₩|원정|\bKRW\b|대한민국|주식회사|주민등록|사업자등록/],
  ["DE", 3, /\bDeutschland\b|\bUSt-?Id|\bSteuer-?(?:Nr|nummer|ID)\b|\bAmtsgericht\b|\bHRB\b|\bFinanzamt\b|\bLohnsteuer\b|\bSteuerklasse\b|\bBundesrepublik\b|\bDE\d{2}(?: ?\d{4}){4} ?\d{2}\b/i],
  ["DE", 1, /\bGmbH\b|\bMwSt\b/],
  ["AT", 3, /Österreich\b|\bATU\d{8}\b/],
  ["CH", 3, /\bCHF\b|\bSchweiz\b|\bCHE-\d{3}/],
  ["FR", 3, /\bSIRET\b|\bSIREN\b|\bRCS\b|\bTVA\b|\bTTC\b|\bURSSAF\b|\bFrance\b|\bFR\d{2}(?: ?[\dA-Z]{4}){5} ?[\dA-Z]{3}\b/],
  ["ES", 3, /\bIVA incl|\bEspaña\b|\bES\d{2}(?: ?\d{4}){5}\b|\bIRPF\b|\b(?:C\.?I\.?F|N\.?I\.?F|DNI)\.?:? ?(?:[A-HJNP-SUVW]-?\d{7}[\dA-J]|\d{8}-?[A-Z])\b/i],
  ["IT", 3, /\bP\. ?IVA\b|\bPartita IVA\b|\bCodice Fiscale\b|\bItalia(?:na)?\b|\bIT\d{2} ?[A-Z]\d{3}(?: ?[\dA-Z]{4}){4}/i],
  // (Argentina has its S.R.L., Chile its SpA.)
  ["IT", 2, /\bS\.r\.l\.|\bS\.p\.A\./i],
  ["PT", 3, /\bPortugal\b|\bPortuguesa\b|\bNI(?:F|PC):? ?\d{3} ?\d{3} ?\d{3}\b|, Lda\b|\bPT50\b|\bMultibanco\b/i],
  ["BR", 3, /R\$|\bCNPJ\b|\bCPF\b|\bBrasil\b/i],
  ["MX", 3, /\bMXN\b|\bMX\$|\bRFC\b|\bCURP\b|\bCFDI\b|\bCLABE\b|\bSPEI\b|\bM[ÉE]XICO\b(?!,? ?(?:NY|MO|NM)\b)|\bde C\.?V\b|\bpesos \d\d\/100\b/],
];

/**
 * Countries whose papers come in English, French or Spanish: their money, the number one dials, their tax offices, city and
 * country side by side. A city or a country alone may be where somebody flies to, and "Colombia" a coffee on a till's slip.
 */
const ABROAD: [Place, RegExp][] = [
  ["AE", /\bAED\b|\bDhs\b|\+971\b|\b(?:Dubai|DUBAI|Abu Dhabi|ABU DHABI|Sharjah|SHARJAH|Ajman|AJMAN)[\s,–-]{1,3}(?:U\.?A\.?E\b|United Arab Emirates|UNITED ARAB EMIRATES)/],
  ["SA", /(?<!(?:Kong|KONG|Maca[uo]|MACA[UO]),?\s)\bSAR ?\d|\d ?SAR\b|\+966\b|\bKingdom of Saudi Arabia\b|\bKINGDOM OF SAUDI ARABIA\b|\bZATCA\b/],
  ["QA", /\bQAR\b|\+974\b|\b(?:Doha|DOHA)[\s,–-]{1,3}(?:Qatar|QATAR)\b/],
  ["KW", /\bKWD\b|\+965\b/],
  ["BH", /\bBHD\b|\+973\b/],
  ["OM", /\bOMR ?\d|\d ?OMR\b|\+968\b/],
  ["JO", /\bJOD\b|\+962\b|\b(?:Amman|AMMAN)[\s,–-]{1,3}(?:Jordan|JORDAN)\b/],
  ["EG", /\bEGP\b|\+20[\s(-]?\d{1,3}[\s)-]\d|\b(?:Cairo|CAIRO|Giza|GIZA|Alexandria|ALEXANDRIA)[\s,–-]{1,3}(?:A\.?R\.? ?E\b|Egypt\b|EGYPT\b)/],
  ["MA", /\bMAD ?\d|\d ?(?:MAD|DHS?)\b|\+212\b|\b(?:Casablanca|CASABLANCA|Rabat|RABAT|Marrakech|MARRAKECH)[\s,–-]{1,3}(?:Maroc|MAROC|Morocco|MOROCCO)\b/],
  ["IN", /\bRs\.? ?\d|\+91[\s-]?[6-9]\d{4}/],
  ["RU", /₽|\d ?RUB\b|\+7[\s(-]{1,2}[3489]\d\d\b/],
  ["UA", /₴|\bUAH\b|\+380\b/],
  ["KZ", /₸|\bKZT\b/],
  ["GR", /\+30[\s-]?2\d/],
  ["TH", /฿|\bTHB\b|\+66[\s-]?\d/],
  ["AR", /\bC\.?U\.?I\.?T\b|\bC\.A\.B\.A\.|\bCABA\b|\bIng(?:resos|\.) ?Brutos\b|\bAFIP\b|[,–-] ?(?:Argentina|ARGENTINA)\b/],
  ["CL", /\bR\.?U\.?T\.?\s?(?:N[°º]\s?)?:?\s?\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b|\bS\.I\.I\.|[,–-] ?(?:Chile|CHILE)\b/],
  ["CO", /\bDIAN\b|\b(?:Bogot[áa]|BOGOT[ÁA])\b|[,–-] ?(?:Colombia|COLOMBIA)\b|\bNIT\.?\s?:?\s?\d{3}\.\d{3}\.\d{3}/],
  ["PE", /\bSUNAT\b|\bS\/\.? ?\d|\bR\.?U\.?C\.?\s?(?:N[°º]\s?)?:?\s?(?:10|15|17|20)\d{9}\b|[,–-] ?(?:Per[úu]|PER[ÚU])\b/],
  ["UY", /\bUYU\b|\$U ?\d|\b(?:Montevideo|MONTEVIDEO)\b/],
];
/** One look tells whether any of them is worth trying: most papers have none. */
const ANY_ABROAD = new RegExp(ABROAD.map(([, re]) => re.source).join("|"));

const memo: { text: string; place: Place | undefined }[] = [];

/** The country a paper is from, or `undefined` when it does not say or names two alike. */
export function placeOf(text: string): Place | undefined {
  const known = memo.find((m) => m.text === text);
  if (known) return known.place;
  const h = toHalfWidth(text);
  const sum = new Map<Place, number>();
  const sc = scriptCounts(text);
  const add = (p: Place, n: number): void => void sum.set(p, (sum.get(p) ?? 0) + n);
  // Han is written in five countries; kana and hangul in one each.
  if (sc.kana > 8 && sc.kana > sc.latin / 8) add("JP", 3);
  if (sc.hangul > 8 && sc.hangul > sc.latin / 8) add("KR", 4);
  for (const [place, weight, re] of SIGNS) if (re.test(h)) add(place, weight);
  if (ANY_ABROAD.test(h)) for (const [place, re] of ABROAD) if (re.test(h)) add(place, 3);
  for (const [place, weight] of otherPlaces(text)) add(place, weight);
  const [first, second] = [...sum].sort((a, b) => b[1] - a[1]);
  // "United States" on a list of countries, a Hong Kong client on a Taiwanese invoice.
  // (An Italian statement may name neither its country nor a currency; from Switzerland it would say CHF.)
  const place = first && first[1] >= 2 && first[1] > (second?.[1] ?? 0) ? first[0] : !first && speechOf(text) === "it" && !/\bCHF\b/.test(text) ? "IT" : undefined;
  memo.unshift({ text, place });
  memo.length = Math.min(memo.length, 4);
  return place;
}

/** Best guess of the document's language for localized values. */
export function guessLocale(text: string): Locale {
  const sc = scriptCounts(text);
  if (sc.kana > 0) return "ja";
  if (sc.hangul > sc.han && sc.hangul > 0) return "ko";
  if (sc.han > 0 && sc.han >= sc.latin / 4) {
    return /[們這說個對時會國學與發見關門開來長電無萬經過還帳單據]/.test(text) ? "zh-Hant" : "zh-Hans";
  }
  const f = text.toLowerCase();
  // Papers have few sentences: what they call the sum, the tax and the customer says as much as an article.
  const score = (re: RegExp) => (f.match(re) ?? []).length;
  const cands: [Locale, number][] = [
    ["en", score(/\b(?:the|and|of|for|to|is|with|receipt|invoice|amount|name|address|number|thank|you|your|payment|customer|bill|due|cash|change|account)\b/g)],
    ["es", score(/\b(?:el|la|los|las|de|del|y|para|fecha|factura|recibo|importe|cliente|gracias|nombre|domicilio|efectivo)\b/g)],
    ["pt", score(/\b(?:o|os|as|da|do|dos|e|para|não|data|fatura|recibo|valor|cliente|nome|obrigado|endereço)\b/g)],
    ["fr", score(/\b(?:le|la|les|des|du|et|pour|est|facture|reçu|montant|ttc|tva|merci|votre|nom|adresse|numéro|carte)\b/g)],
    ["de", score(/\b(?:der|die|das|und|für|ist|nicht|rechnung|datum|betrag|summe|mwst|ust|gmbh|strasse|straße|ihr|ihre|kunde|zahlung|konto|gegeben|einkauf|vom|bis|zum)\b/g)],
    ["it", score(/\b(?:il|lo|gli|della|di|e|per|non|fattura|scontrino|importo|cliente|grazie|contanti|resto)\b/g)],
  ];
  cands.sort((a, b) => b[1] - a[1]);
  return cands[0]![1] > 0 ? cands[0]![0] : "en";
}
