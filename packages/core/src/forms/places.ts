/** Countries and states as forms write them. */
import type { Locale } from "@freedomscan/schema";
import { foldAccents } from "../util/text.ts";

/**
 * ISO 3166 codes; then the name in en, zh-Hant, zh-Hans, ja, ko, de, fr, es, it, pt; then how a citizen is called in
 * en, de, fr, es, it, pt ("m/f" where the word follows the person). A comma parts names that mean the same.
 */
const COUNTRIES = `
TWN TW|Taiwan,Republic of China,R.O.C.,Taiwan (R.O.C.),Republic of China (Taiwan)|臺灣,台灣,中華民國,中華民國（臺灣）|台湾,中国台湾|台湾,中華民国|대만,타이완|Taiwan|Taïwan,Taiwan|Taiwán|Taiwan|Taiwan|Taiwanese|taiwanisch|taïwanais/taïwanaise|taiwanés/taiwanesa|taiwanese|taiwanês/taiwanesa
CHN CN|China,People's Republic of China,P.R. China,PRC|中國,中華人民共和國|中国,中华人民共和国|中国|중국|China|Chine|China|Cina|China|Chinese|chinesisch|chinois/chinoise|chino/china|cinese|chinês/chinesa
HKG HK|Hong Kong,Hong Kong SAR|香港|香港,中国香港|香港|홍콩|Hongkong|Hong Kong|Hong Kong|Hong Kong|Hong Kong|Chinese|chinesisch|chinois/chinoise|chino/china|cinese|chinês/chinesa
MAC MO|Macao,Macau|澳門|澳门,中国澳门|マカオ|마카오|Macau|Macao|Macao|Macao|Macau|Chinese|chinesisch|chinois/chinoise|chino/china|cinese|chinês/chinesa
JPN JP|Japan|日本|日本|日本|일본|Japan|Japon|Japón|Giappone|Japão|Japanese|japanisch|japonais/japonaise|japonés/japonesa|giapponese|japonês/japonesa
KOR KR|South Korea,Korea,Republic of Korea,Korea (Republic of)|韓國,南韓,大韓民國|韩国|韓国,大韓民国|대한민국,한국|Südkorea,Korea|Corée du Sud,Corée|Corea del Sur,Corea|Corea del Sud,Corea|Coreia do Sul,Coreia|Korean,South Korean|südkoreanisch,koreanisch|coréen/coréenne,sud-coréen/sud-coréenne|coreano/coreana,surcoreano/surcoreana|coreano/coreana,sudcoreano/sudcoreana|coreano/coreana,sul-coreano/sul-coreana
USA US|United States,United States of America,USA,U.S.A.,U.S.,US|美國|美国|アメリカ,米国,アメリカ合衆国|미국|Vereinigte Staaten,USA,Vereinigte Staaten von Amerika|États-Unis,Etats-Unis d'Amérique|Estados Unidos,EE. UU.|Stati Uniti,Stati Uniti d'America|Estados Unidos,EUA|American,US citizen|US-amerikanisch,amerikanisch|américain/américaine|estadounidense|statunitense,americano/americana|americano/americana,norte-americano/norte-americana
GBR GB|United Kingdom,UK,Great Britain,U.K.|英國|英国|イギリス,英国|영국|Vereinigtes Königreich,Großbritannien|Royaume-Uni|Reino Unido|Regno Unito|Reino Unido|British|britisch|britannique|británico/británica|britannico/britannica|britânico/britânica
CAN CA|Canada|加拿大|加拿大|カナダ|캐나다|Kanada|Canada|Canadá|Canada|Canadá|Canadian|kanadisch|canadien/canadienne|canadiense|canadese|canadiano/canadiana,canadense
AUS AU|Australia|澳洲,澳大利亞|澳大利亚|オーストラリア|호주,오스트레일리아|Australien|Australie|Australia|Australia|Austrália|Australian|australisch|australien/australienne|australiano/australiana|australiano/australiana|australiano/australiana
NZL NZ|New Zealand|紐西蘭|新西兰|ニュージーランド|뉴질랜드|Neuseeland|Nouvelle-Zélande|Nueva Zelanda|Nuova Zelanda|Nova Zelândia|New Zealander,New Zealand|neuseeländisch|néo-zélandais/néo-zélandaise|neozelandés/neozelandesa|neozelandese|neozelandês/neozelandesa
SGP SG|Singapore|新加坡|新加坡|シンガポール|싱가포르|Singapur|Singapour|Singapur|Singapore|Singapura|Singaporean|singapurisch|singapourien/singapourienne|singapurense|singaporiano/singaporiana|singapurense
MYS MY|Malaysia|馬來西亞|马来西亚|マレーシア|말레이시아|Malaysia|Malaisie|Malasia|Malaysia,Malesia|Malásia|Malaysian|malaysisch|malaisien/malaisienne|malasio/malasia|malese|malaio/malaia
DEU DE|Germany,Federal Republic of Germany|德國|德国|ドイツ|독일|Deutschland,Bundesrepublik Deutschland|Allemagne|Alemania|Germania|Alemanha|German|deutsch|allemand/allemande|alemán/alemana|tedesco/tedesca|alemão/alemã
AUT AT|Austria|奧地利|奥地利|オーストリア|오스트리아|Österreich|Autriche|Austria|Austria|Áustria|Austrian|österreichisch|autrichien/autrichienne|austriaco/austriaca|austriaco/austriaca|austríaco/austríaca
CHE CH|Switzerland|瑞士|瑞士|スイス|스위스|Schweiz|Suisse|Suiza|Svizzera|Suíça|Swiss|schweizerisch|suisse|suizo/suiza|svizzero/svizzera|suíço/suíça
FRA FR|France|法國|法国|フランス|프랑스|Frankreich|France|Francia|Francia|França|French|französisch|français/française|francés/francesa|francese|francês/francesa
ESP ES|Spain|西班牙|西班牙|スペイン|스페인|Spanien|Espagne|España|Spagna|Espanha|Spanish|spanisch|espagnol/espagnole|español/española|spagnolo/spagnola|espanhol/espanhola
ITA IT|Italy|義大利|意大利|イタリア|이탈리아|Italien|Italie|Italia|Italia|Itália|Italian|italienisch|italien/italienne|italiano/italiana|italiano/italiana|italiano/italiana
PRT PT|Portugal|葡萄牙|葡萄牙|ポルトガル|포르투갈|Portugal|Portugal|Portugal|Portogallo|Portugal|Portuguese|portugiesisch|portugais/portugaise|portugués/portuguesa|portoghese|português/portuguesa
BRA BR|Brazil|巴西|巴西|ブラジル|브라질|Brasilien|Brésil|Brasil|Brasile|Brasil|Brazilian|brasilianisch|brésilien/brésilienne|brasileño/brasileña|brasiliano/brasiliana|brasileiro/brasileira
MEX MX|Mexico|墨西哥|墨西哥|メキシコ|멕시코|Mexiko|Mexique|México|Messico|México|Mexican|mexikanisch|mexicain/mexicaine|mexicano/mexicana|messicano/messicana|mexicano/mexicana
ARG AR|Argentina|阿根廷|阿根廷|アルゼンチン|아르헨티나|Argentinien|Argentine|Argentina|Argentina|Argentina|Argentine,Argentinian|argentinisch|argentin/argentine|argentino/argentina|argentino/argentina|argentino/argentina
COL CO|Colombia|哥倫比亞|哥伦比亚|コロンビア|콜롬비아|Kolumbien|Colombie|Colombia|Colombia|Colômbia|Colombian|kolumbianisch|colombien/colombienne|colombiano/colombiana|colombiano/colombiana|colombiano/colombiana
NLD NL|Netherlands,The Netherlands|荷蘭|荷兰|オランダ|네덜란드|Niederlande|Pays-Bas|Países Bajos|Paesi Bassi|Países Baixos|Dutch|niederländisch|néerlandais/néerlandaise|neerlandés/neerlandesa|olandese|neerlandês/neerlandesa
BEL BE|Belgium|比利時|比利时|ベルギー|벨기에|Belgien|Belgique|Bélgica|Belgio|Bélgica|Belgian|belgisch|belge|belga|belga|belga
IRL IE|Ireland|愛爾蘭|爱尔兰|アイルランド|아일랜드|Irland|Irlande|Irlanda|Irlanda|Irlanda|Irish|irisch|irlandais/irlandaise|irlandés/irlandesa|irlandese|irlandês/irlandesa
POL PL|Poland|波蘭|波兰|ポーランド|폴란드|Polen|Pologne|Polonia|Polonia|Polónia,Polônia|Polish|polnisch|polonais/polonaise|polaco/polaca|polacco/polacca|polaco/polaca,polonês/polonesa
TUR TR|Turkey,Türkiye|土耳其|土耳其|トルコ|튀르키예,터키|Türkei|Turquie|Turquía|Turchia|Turquia|Turkish|türkisch|turc/turque|turco/turca|turco/turca|turco/turca
UKR UA|Ukraine|烏克蘭|乌克兰|ウクライナ|우크라이나|Ukraine|Ukraine|Ucrania|Ucraina|Ucrânia|Ukrainian|ukrainisch|ukrainien/ukrainienne|ucraniano/ucraniana|ucraino/ucraina|ucraniano/ucraniana
SWE SE|Sweden|瑞典|瑞典|スウェーデン|스웨덴|Schweden|Suède|Suecia|Svezia|Suécia|Swedish|schwedisch|suédois/suédoise|sueco/sueca|svedese|sueco/sueca
NOR NO|Norway|挪威|挪威|ノルウェー|노르웨이|Norwegen|Norvège|Noruega|Norvegia|Noruega|Norwegian|norwegisch|norvégien/norvégienne|noruego/noruega|norvegese|norueguês/norueguesa
DNK DK|Denmark|丹麥|丹麦|デンマーク|덴마크|Dänemark|Danemark|Dinamarca|Danimarca|Dinamarca|Danish|dänisch|danois/danoise|danés/danesa|danese|dinamarquês/dinamarquesa
IND IN|India|印度|印度|インド|인도|Indien|Inde|India|India|Índia|Indian|indisch|indien/indienne|indio/india|indiano/indiana|indiano/indiana
IDN ID|Indonesia|印尼|印度尼西亚|インドネシア|인도네시아|Indonesien|Indonésie|Indonesia|Indonesia|Indonésia|Indonesian|indonesisch|indonésien/indonésienne|indonesio/indonesia|indonesiano/indonesiana|indonésio/indonésia
THA TH|Thailand|泰國|泰国|タイ|태국|Thailand|Thaïlande|Tailandia|Thailandia,Tailandia|Tailândia|Thai|thailändisch|thaïlandais/thaïlandaise|tailandés/tailandesa|thailandese|tailandês/tailandesa
VNM VN|Vietnam,Viet Nam|越南|越南|ベトナム|베트남|Vietnam|Viêt Nam,Vietnam|Vietnam|Vietnam|Vietname,Vietnã|Vietnamese|vietnamesisch|vietnamien/vietnamienne|vietnamita|vietnamita|vietnamita
PHL PH|Philippines|菲律賓|菲律宾|フィリピン|필리핀|Philippinen|Philippines|Filipinas|Filippine|Filipinas|Filipino,Philippine|philippinisch|philippin/philippine|filipino/filipina|filippino/filippina|filipino/filipina`;

const NAMES: readonly Locale[] = ["en", "zh-Hant", "zh-Hans", "ja", "ko", "de", "fr", "es", "it", "pt"];
const PEOPLE: readonly Locale[] = ["en", "de", "fr", "es", "it", "pt"];

export interface Country {
  iso3: string;
  iso2: string;
  names: Record<Locale, string[]>;
  /** [man, woman], the usual word first. */
  people: Partial<Record<Locale, [string, string][]>>;
}

let list: Country[] | undefined;
export function countries(): readonly Country[] {
  return (list ??= COUNTRIES.trim().split("\n").map((row) => {
    const [codes, ...rest] = row.split("|");
    const [iso3, iso2] = codes!.split(" ");
    const pair = (s: string): [string, string] => [s.split("/")[0]!, s.split("/")[1] ?? s];
    return {
      iso3: iso3!,
      iso2: iso2!,
      names: Object.fromEntries(NAMES.map((l, i) => [l, rest[i]!.split(",")])) as Country["names"],
      people: Object.fromEntries(PEOPLE.map((l, i) => [l, rest[NAMES.length + i]!.split(",").map(pair)])),
    };
  }));
}

export const plain = (s: string): string => foldAccents(s).replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, " ").trim();

/** From a code, a name or the word for its citizens, in any of the languages. */
export function countryOf(text: string): Country | undefined {
  const t = plain(text).replace(/^(?:the|la|le|el|die) /, "");
  if (!t) return undefined;
  return (
    countries().find((c) => c.iso3.toLowerCase() === t || c.iso2.toLowerCase() === t) ??
    countries().find((c) => Object.values(c.names).some((n) => n.some((x) => plain(x) === t))) ??
    countries().find((c) => Object.values(c.people).some((p) => p.some(([m, f]) => plain(m) === t || plain(f) === t)))
  );
}

const STATES =
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|DC District of Columbia";
const states = STATES.split("|").map((s) => [s.slice(0, 2), s.slice(3)] as const);

/** The code of an American state, from its code or name. */
export const stateCode = (s: string): string | undefined => states.find(([c, n]) => c === s.toUpperCase() || plain(n) === plain(s))?.[0];
