/**
 * Well-known merchants, utilities, banks and insurers across our markets. Used to canonicalize
 * names found at the top of a document ("COSTCO WHOLESALE #143" → "Costco") and to suggest a
 * receipt category. Patterns run on folded (lowercase, accent-free) text.
 */

export interface Brand {
  name: string;
  re: RegExp;
  category?: string;
  kind?: "merchant" | "utility" | "bank" | "insurer" | "employer" | "maker";
}

const b = (name: string, re: RegExp, category?: string, kind: Brand["kind"] = "merchant"): Brand => ({ name, re, category, kind });

export const BRANDS: Brand[] = [
  // US / international retail
  b("Costco", /\bcostco\b/, "groceries"),
  b("Walmart", /\bwal-?mart\b/, "groceries"),
  b("Target", /\btarget\b(?! date)/, "shopping"),
  b("Whole Foods", /\bwhole\s*foods\b/, "groceries"),
  b("Trader Joe's", /\btrader\s*joe'?s\b/, "groceries"),
  b("Safeway", /\bsafeway\b/, "groceries"),
  b("Kroger", /\bkroger\b/, "groceries"),
  b("Walgreens", /\bwalgreens\b/, "health"),
  b("CVS", /\bcvs\b/, "health"),
  b("Home Depot", /\bhome\s*depot\b/, "home"),
  b("Lowe's", /\blowe'?s\b/, "home"),
  b("Best Buy", /\bbest\s*buy\b/, "electronics"),
  b("IKEA", /\bikea\b/, "home"),
  b("Apple", /\bapple\s+(?:store|inc|retail)\b/, "electronics"),
  b("Amazon", /\bamazon(?:\.com)?\b/, "shopping"),
  b("Starbucks", /\bstarbucks\b/, "dining"),
  b("McDonald's", /\bmc\s*donald'?s\b/, "dining"),
  b("Uber", /\buber\b/, "transport"),
  b("Lyft", /\blyft\b/, "transport"),
  b("Shell", /\bshell\b/, "fuel"),
  b("Chevron", /\bchevron\b/, "fuel"),
  // "27-11-2026" is a day in November.
  b("7-Eleven", /\b7[\s-]?eleven\b|セブン-?イレブン|(?<![\d./-])7-11(?![\d./-])/, "groceries"),
  b("Tesco", /\btesco\b/, "groceries"),
  b("Sainsbury's", /\bsainsbury'?s\b/, "groceries"),
  b("Lidl", /\blidl\b/, "groceries"),
  b("Aldi", /\baldi\b/, "groceries"),
  b("Carrefour", /\bcarrefour\b|家樂福|家乐福/, "groceries"),
  b("Rewe", /\brewe\b/, "groceries"),
  b("Edeka", /\bedeka\b/, "groceries"),
  b("dm", /\bdm-drogerie\b/, "health"),
  b("Mercadona", /\bmercadona\b/, "groceries"),
  b("El Corte Inglés", /\bel corte ingles\b/, "shopping"),
  b("Esselunga", /\besselunga\b/, "groceries"),
  // "La Campione Soc. Coop. a r.l." is a cooperative like many others in Italy.
  b("Coop", /(?<!\bsoc(?:ieta|iedad|iedade)?\.?\s?)\bcoop\b(?!\.?\s?(?:soc|agr|arl|a\s?r\.?\s?l|di\s))/, "groceries"),
  b("Monoprix", /\bmonoprix\b/, "groceries"),
  b("Pão de Açúcar", /\bpao de acucar\b/, "groceries"),
  // Asia
  b("全家", /全家便利商店|全家便利店|familymart|ファミリーマート/, "groceries"),
  b("統一超商", /統一超商|7-eleven/, "groceries"),
  b("全聯", /全聯/, "groceries"),
  b("屈臣氏", /屈臣氏|watsons/, "health"),
  b("星巴克", /星巴克/, "dining"),
  b("麥當勞", /麥當勞/, "dining"),
  b("麦当劳", /麦当劳/, "dining"),
  b("肯德基", /肯德基/, "dining"),
  b("盒马", /盒马/, "groceries"),
  b("沃尔玛", /沃尔玛/, "groceries"),
  b("永辉超市", /永辉超市/, "groceries"),
  b("ローソン", /ローソン|lawson/, "groceries"),
  b("イオン", /イオン|\baeon\b/, "groceries"),
  b("ユニクロ", /ユニクロ|uniqlo/, "shopping"),
  b("이마트", /이마트|emart/, "groceries"),
  b("GS25", /\bgs25\b/, "groceries"),
  b("CU", /\bcu\b편의점|씨유/, "groceries"),
  // utilities & telecom
  b("PG&E", /\bpg\s*&\s*e\b|pacific gas and electric/, "utilities", "utility"),
  b("Con Edison", /\bcon\s*edison\b|\bconed\b/, "utilities", "utility"),
  b("Southern California Edison", /southern california edison/, "utilities", "utility"),
  b("Duke Energy", /\bduke energy\b/, "utilities", "utility"),
  b("Comcast Xfinity", /\bxfinity\b|\bcomcast\b/, "utilities", "utility"),
  b("Verizon", /\bverizon\b/, "utilities", "utility"),
  b("AT&T", /\bat\s*&\s*t\b/, "utilities", "utility"),
  b("T-Mobile", /\bt-mobile\b/, "utilities", "utility"),
  b("British Gas", /\bbritish gas\b/, "utilities", "utility"),
  b("EDF", /\bedf\b/, "utilities", "utility"),
  b("Enel", /\benel\b/, "utilities", "utility"),
  b("E.ON", /\be\.on\b/, "utilities", "utility"),
  b("Iberdrola", /\biberdrola\b/, "utilities", "utility"),
  b("Endesa", /\bendesa\b/, "utilities", "utility"),
  b("台電", /台灣電力|台電/, "utilities", "utility"),
  b("台灣自來水", /台灣自來水|自來水公司/, "utilities", "utility"),
  b("中華電信", /中華電信/, "utilities", "utility"),
  b("国家电网", /国家电网/, "utilities", "utility"),
  b("中国移动", /中国移动/, "utilities", "utility"),
  b("東京電力", /東京電力|tepco/, "utilities", "utility"),
  b("東京ガス", /東京ガス/, "utilities", "utility"),
  b("한국전력", /한국전력|한전/, "utilities", "utility"),
  // banks
  b("Chase", /\bjpmorgan chase\b|\bchase\b/, undefined, "bank"),
  b("Bank of America", /\bbank of america\b/, undefined, "bank"),
  b("Wells Fargo", /\bwells fargo\b/, undefined, "bank"),
  b("Citibank", /\bcitibank\b|\bciti\b/, undefined, "bank"),
  b("HSBC", /\bhsbc\b|滙豐|汇丰/, undefined, "bank"),
  b("Barclays", /\bbarclays\b/, undefined, "bank"),
  b("Lloyds", /\blloyds\b/, undefined, "bank"),
  b("Santander", /\bsantander\b/, undefined, "bank"),
  b("BBVA", /\bbbva\b/, undefined, "bank"),
  b("BNP Paribas", /\bbnp paribas\b/, undefined, "bank"),
  b("Deutsche Bank", /\bdeutsche bank\b/, undefined, "bank"),
  b("Sparkasse", /\bsparkasse\b/, undefined, "bank"),
  b("Commerzbank", /\bcommerzbank\b/, undefined, "bank"),
  b("ING", /\bing\b(?= (?:bank|diba))/, undefined, "bank"),
  b("UniCredit", /\bunicredit\b/, undefined, "bank"),
  b("Intesa Sanpaolo", /\bintesa sanpaolo\b/, undefined, "bank"),
  b("Itaú", /\bitau\b/, undefined, "bank"),
  b("Bradesco", /\bbradesco\b/, undefined, "bank"),
  b("中國信託", /中國信託|中国信托/, undefined, "bank"),
  b("國泰世華", /國泰世華/, undefined, "bank"),
  b("玉山銀行", /玉山銀行/, undefined, "bank"),
  b("中国银行", /中国银行/, undefined, "bank"),
  b("中国工商银行", /工商银行/, undefined, "bank"),
  b("中国建设银行", /建设银行/, undefined, "bank"),
  b("招商银行", /招商银行/, undefined, "bank"),
  b("三菱UFJ銀行", /三菱ufj/, undefined, "bank"),
  b("三井住友銀行", /三井住友銀行/, undefined, "bank"),
  b("みずほ銀行", /みずほ銀行/, undefined, "bank"),
  b("ゆうちょ銀行", /ゆうちょ/, undefined, "bank"),
  b("KB국민은행", /국민은행/, undefined, "bank"),
  b("신한은행", /신한은행/, undefined, "bank"),
  // insurers
  b("State Farm", /\bstate farm\b/, undefined, "insurer"),
  b("Allstate", /\ballstate\b/, undefined, "insurer"),
  b("GEICO", /\bgeico\b/, undefined, "insurer"),
  b("Progressive", /\bprogressive\b(?= (?:insurance|casualty|direct))/, undefined, "insurer"),
  b("Aetna", /\baetna\b/, undefined, "insurer"),
  b("Cigna", /\bcigna\b/, undefined, "insurer"),
  b("UnitedHealthcare", /\bunited\s*healthcare\b/, undefined, "insurer"),
  b("Blue Cross Blue Shield", /\bblue cross\b|\bblue shield\b|\bbcbs\b/, undefined, "insurer"),
  b("Kaiser Permanente", /\bkaiser permanente\b/, undefined, "insurer"),
  b("AXA", /\baxa\b/, undefined, "insurer"),
  b("Allianz", /\ballianz\b/, undefined, "insurer"),
  b("Generali", /\bgenerali\b/, undefined, "insurer"),
  b("Zurich", /\bzurich\b(?= (?:insurance|versicherung))/, undefined, "insurer"),
  b("MetLife", /\bmetlife\b/, undefined, "insurer"),
  b("國泰人壽", /國泰人壽/, undefined, "insurer"),
  b("富邦人壽", /富邦/, undefined, "insurer"),
  b("南山人壽", /南山人壽/, undefined, "insurer"),
  b("中国人寿", /中国人寿/, undefined, "insurer"),
  b("中国平安", /中国平安|平安保险/, undefined, "insurer"),
  b("日本生命", /日本生命/, undefined, "insurer"),
  b("東京海上日動", /東京海上/, undefined, "insurer"),
  b("삼성생명", /삼성생명/, undefined, "insurer"),
  // makers (warranties)
  b("Apple", /\bapple\b/, undefined, "maker"),
  b("Samsung", /\bsamsung\b|삼성전자/, undefined, "maker"),
  b("Sony", /\bsony\b|ソニー/, undefined, "maker"),
  b("LG", /\blg electronics\b|\blg\b/, undefined, "maker"),
  b("Panasonic", /\bpanasonic\b|パナソニック/, undefined, "maker"),
  b("Philips", /\bphilips\b/, undefined, "maker"),
  b("Bosch", /\bbosch\b/, undefined, "maker"),
  b("Dyson", /\bdyson\b/, undefined, "maker"),
  // "Canon de saneamiento" is a fee.
  b("Canon", /\bcanon\b(?!\s(?:de|del|di)\b)/, undefined, "maker"),
  b("Nikon", /\bnikon\b/, undefined, "maker"),
  // "Corso dell'Esempio" is a street in Italy.
  b("Dell", /\bdell\b(?!\s?['’`´])/, undefined, "maker"),
  b("HP", /\bhewlett[- ]packard\b|\bhp inc\b/, undefined, "maker"),
  b("Lenovo", /\blenovo\b|联想/, undefined, "maker"),
  b("ASUS", /\basus\b|華碩/, undefined, "maker"),
  b("Acer", /\bacer\b|宏碁/, undefined, "maker"),
  b("Xiaomi", /\bxiaomi\b|小米/, undefined, "maker"),
  b("Huawei", /\bhuawei\b|华为|華為/, undefined, "maker"),
  b("Haier", /\bhaier\b|海尔/, undefined, "maker"),
  b("Midea", /\bmidea\b|美的/, undefined, "maker"),
  b("Gree", /\bgree\b|格力/, undefined, "maker"),
  b("Whirlpool", /\bwhirlpool\b/, undefined, "maker"),
  b("Siemens", /\bsiemens\b/, undefined, "maker"),
  b("Miele", /\bmiele\b/, undefined, "maker"),
  b("Electrolux", /\belectrolux\b/, undefined, "maker"),
  b("Toshiba", /\btoshiba\b|東芝/, undefined, "maker"),
  b("Sharp", /\bsharp\b|シャープ/, undefined, "maker"),
  b("Hitachi", /\bhitachi\b|日立/, undefined, "maker"),
  b("Daikin", /\bdaikin\b|ダイキン/, undefined, "maker"),
  b("Nintendo", /\bnintendo\b|任天堂/, undefined, "maker"),
  b("Microsoft", /\bmicrosoft\b/, undefined, "maker"),
  b("Bose", /\bbose\b/, undefined, "maker"),
  b("Garmin", /\bgarmin\b/, undefined, "maker"),
  b("Logitech", /\blogitech\b/, undefined, "maker"),
  b("KitchenAid", /\bkitchenaid\b/, undefined, "maker"),
];

/** First brand of the given kinds found in folded text, with the match offset. */
export function findBrand(folded: string, kinds?: Brand["kind"][]): { brand: Brand; index: number } | null {
  let best: { brand: Brand; index: number } | null = null;
  for (const brand of BRANDS) {
    if (kinds && !kinds.includes(brand.kind)) continue;
    const m = brand.re.exec(folded);
    if (m && (!best || m.index < best.index)) best = { brand, index: m.index };
  }
  return best;
}

/** Category for a receipt from keywords when the merchant is unknown (only strong hints). */
export function categoryFromText(folded: string): string | null {
  if (/\b(unleaded|diesel|fuel|gallons?|pump\s*#?\d|gasolina|carburant|benzin|tanken)\b|加油|ガソリン|주유/.test(folded)) return "fuel";
  if (/\b(gratuity|tip|server|table\s*#?\d|guests?)\b|桌號|桌号|服務費|服务费/.test(folded)) return "dining";
  if (/\b(pharmacy|rx#|prescription|farmacia|pharmacie|apotheke)\b|薬局|藥局|药房/.test(folded)) return "health";
  if (/\b(hotel|room\s*#?\d|check-?out date|nights?)\b|飯店|酒店|ホテル/.test(folded)) return "lodging";
  if (/\b(taxi|fare|trip|ride)\b|計程車|出租车|タクシー/.test(folded)) return "transport";
  return null;
}
