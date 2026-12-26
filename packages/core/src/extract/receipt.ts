/**
 * Receipts (App. A): vendor, date, total, tax, currency, payment method, card last 4, category,
 * return-by. Total vs subtotal is disambiguated by label strength, position, payment-line
 * corroboration and the subtotal + tax = total check.
 */
import type { Field } from "@freedomscan/schema";
import {
  beside,
  boxOwner,
  best,
  cleanName,
  COMPANY_SUFFIX,
  dateParser,
  datesIn,
  firstDate,
  isLabelText,
  isPlausibleAmount,
  isTextual,
  labeled,
  labelRe,
  makeField,
  moneyIn,
  moneyParser,
  nextLabelAt,
  says,
  spanOfLine,
  textParser,
  withWords,
  type Ctx,
  type Found,
} from "./shared.ts";
import { findAmountWords } from "../proof/amount-words.ts";
import { findBrand } from "./brands.ts";
import { isPersonName } from "./names.ts";
import { houseIn, signerOf } from "./house.ts";
import { bareName, isNobody } from "./nobody.ts";
import { isFirmLine, isPaperTitle, withoutPaperTitle } from "../util/title.ts";
import { addDays } from "../util/dates.ts";
import { fold1to1, hasCjk, hasLetters, squash, titleCaseIfShouting } from "../util/text.ts";
import { leftNeighbors, linesBelow, rightNeighbors, type DocLine } from "../util/ocr.ts";
import * as W from "../scripts/words.ts";
import { bareRe, bareText, hasOtherLetters } from "../scripts/letters.ts";
import { beginsWith, consistsOf, words } from "../scripts/find.ts";

const TOTAL_LABELS = labelRe([
  "grand total", "total due", "total amount", "amount due", "balance due", "order total", "total sale", "sale total", "net total", "amount paid",
  "total paid", "total", "amount",
  "總計", "总计", "合計", "合计", "總額", "总额", "總金額", "总金额", "應付", "应付", "實付", "实付", "應收金額", "消費金額", "消费金额", "付款金額", "金額合計",
  "お会計", "合計金額", "ご請求額", "お支払金額", "お買上計", "総合計", "税込合計", "領収金額", "金額",
  "합계", "총액", "총합계", "합계금액", "결제금액", "받을금액", "판매총액", "총금액", "총결제금액", "총 결제금액", "승인금액", "이용금액", "거래금액", "청구금액", "영수금액",
  "total a pagar", "importe total", "importe", "valor total", "valor a pagar",
  "total ttc", "montant total", "net a payer", "total a payer", "montant ttc", "montant",
  "gesamtbetrag", "summe", "gesamt", "zu zahlen", "endsumme", "betrag",
  "totale", "totale complessivo", "importo totale", "totale euro", "importo pagato", "importo",
], W.ANY_TOTAL);
const TOTAL_STRONG =
  withWords(/grand total|total due|amount due|balance due|order total|総合計|お会計|税込合計|合計金額|領収金額|total a pagar|net a payer|total ttc|gesamtbetrag|zu zahlen|totale complessivo|importo totale|결제금액|총액|받을금액|영수금액|valor total r\$|實付|实付|應付|应付|總計|总计/, W.TOTAL_STRONG);
const TOTAL_EXCLUDE =
  withWords(/sub\s*-?\s*total|小計|小计|zwischensumme|sous-total|subtotale|소계|total\s*[(:]?\s*(?:tax|savings|discount|items?|itms?|qty|quantity|pcs|pieces|number|units|saved)|number of items|items sold|you saved|savings|discount|tax total|vat total|点数|件数|change|お釣り|おつり|釣銭|お預り|お預かり|預り|找零|找贖|cambio|rendu|ruckgeld|gegeben|resto|troco|tendered|entregado|recebido|과세|면세|공급가|봉사료|할인|포인트|적립|받은금액|거스름돈|tributos? totais|total de itens|total de articulos|total de tributos|tip\b|gratuity|小費|税抜|税率|tax rate|%|previous|prior|last statement|消費税額|税額/, W.NOT_TOTAL);
/** What was paid in the end, where a discount comes off the total: 「應收 82.64　優惠 -2.64　實收 80.00」. */
const PAID_LABELS = labelRe(["實收金額", "实收金额", "實收", "实收", "實付金額", "实付金额", "實付", "实付", "已付金额", "已付金額", "amount paid", "net amount", "you paid"], W.PAID);
const DISCOUNT_LABELS = labelRe(["優惠金額", "优惠金额", "優惠", "优惠", "折扣金額", "折扣", "折讓", "減免", "减免", "抹零", "立减", "立減", "discount", "coupon", "savings", "you saved", "descuento", "remise", "rabatt", "sconto", "desconto", "値引", "割引"], W.DISCOUNT);
const CHANGE_LINE = withWords(/找零|找贖|change|お釣り|おつり|釣銭|거스름돈|cambio|rendu|ruckgeld|resto|troco/, W.CHANGE);
const SUBTOTAL_LABELS = labelRe(["subtotal", "sub total", "sub-total", "小計", "小计", "zwischensumme", "sous-total", "sous total", "subtotale", "소계", "공급가액", "과세물품가액", "과세금액", "base imponible", "total iliquido", "imponibile", "税抜金額", "税抜合計"], W.SUBTOTAL);
const TAX_LABELS = labelRe([
  "sales tax", "total tax", "tax", "vat", "gst", "hst", "pst", "qst", "iva", "tva", "mwst", "ust", "mehrwertsteuer", "imposta", "impuesto", "imposto",
  "消費税等", "消費税", "内消費税", "消費税額", "税額", "稅額", "税额", "營業稅", "营业税", "增值税", "税金", "부가세", "부가가치세", "세액", "di cui iva", "iva incluido", "total iva",
], W.TAX);
const TAX_EXCLUDE =
  withWords(/tax\s*(?:id|invoice|exempt|able|payer|rate|#|no\b|number)|taxable|pre-?tax|before tax|excl|税抜|税率|vat\s*(?:no|number|reg|id)|ust-?id|p\.?\s*iva\b|partita|\bnif\b|\bcif\b|\btin\b|登録番号|稅籍|纳税人|納稅人|統一編號|tax\s+year|%\s*$|(?:imposta|tassa) di soggiorno|(?:tasa|impuesto) turistic[ao]|taxa (?:municipal )?turistica/, W.NOT_TAX);
const DATE_LABELS = labelRe([
  "date", "date/time", "transaction date", "purchase date", "日期", "交易日期", "交易時間", "交易时间", "消費日期", "开票日期", "日付", "取引日", "お買上日", "날짜", "거래일시",
  "거래일자", "승인일시", "결제일시", "판매일시", "주문일시", "판매일", "거래일", "결제일", "일시", "fecha", "data", "datum", "kaufdatum", "data emissione",
], W.DATE);
const RETURN_LABELS = labelRe([
  "return by", "returns by", "return before", "return until", "returns accepted until", "return deadline", "退貨期限", "退换货截止", "退货期限", "返品期限", "返品受付期限",
  "반품기한", "devoluciones hasta", "devolucion hasta", "retour avant le", "retour jusqu'au", "ruckgabe bis", "umtausch bis", "reso entro",
]);
const HEADER =
  /^(?:sales\s+)?(?:receipt|customer copy|merchant copy|welcome|thank you|copy|duplicate|original|invoice|tax invoice|bill|領収書|領収証|レシート|收據|收据|电子发票证明联|電子發票證明聯|統一發票|统一发票|發票|发票|小票|購物明細|영수증|(?:신용카드 ?)?매출전표|현금영수증|간이영수증|[\[(]?(?:고객|가맹점|회원|카드사)용[\])]?|recibo|ticket(?: de caisse)?|factura simplificada|fatura simplificada|danfe nfc-e|comprovante(?: de [a-z]+)?|pagobancomat|acquisto|quittung|kassenbon|kassenbeleg|scontrino|ricevuta|documento commerciale|recu|cupom fiscal)(?![a-z0-9])/;
const NOT_VENDOR =
  /^(?:사업자|대표|주소|전화|테이블|상품명|품명|단가|감사합니다|어서오세요|환영합니다|교환|반품|승인|거래|일시|예금주|계좌|조회|고객님|고객번호|예금종류|취급점|수신|제목|담당|contribuinte|consumidor|cliente|cajer[oa]|atendido|mesa\b|mesero|camarero|tavolo|coperti|cassa|operatore|tel[eé]?fono|telefone|telemovel|nif\b|cif\b|rfc\b|cnpj\b|cpf\b|nipc\b|p\.? ?iva|c\.f\.|partita iva|codice fiscale|買方|买方|购买方|買受人|客戶|客户|顧客|顾客|会员|會員|戶名|户名|用戶|用户|住戶|住户|sold to|bill to|ship to|customer|dear\b|sehr geehrte|尊敬的|親愛的|亲爱的|敬[啟启]|您好|今?收到|茲收到|兹收到|轉帳成功|转账成功|支付成功|付款成功|交易成功|payment (?:successful|complete)|但し|但|上記|内訳|税抜|消費税|登録番号|〒|tel(?!e[ck]om|ecel|efoni)|fax|phone|電話|手机|手機|www\.|http|member|cashier|operator|op#|store #|trn|transaction|date|time|日期|時間|时间|no\.|#)|^[\u4e00-\u9fff]{2,5}(?<!加油|加氣|加气|服務|服务|休息|充電|充电|工作)站$|(?:様|殿|御中|[君台鈞大][啟启]|先生|女士|小姐|收)[：:，,]?\s*$|^\s*\d|@/;
/** "ПДВ 20 %", "ضريبة القيمة المضافة 15%": the amount stands beside the rate, in a piece of its own. */
const OTHER_TAX_EXCLUDE = withWords(new RegExp(TAX_EXCLUDE.source.replace("|%\\s*$", "")), W.NOT_TAX);
/** "Merchant: Corner Market", 「商戶名稱：…」: some slips and all payment apps say who was paid. */
const MERCHANT_LABELS = labelRe([
  "merchant name", "merchant", "store name", "shop name", "sold by", "商戶名稱", "商户名称", "商户全称", "商戶", "商户", "商家名稱", "商家名称", "特約商店", "門市名稱", "门店名称", "店名", "加盟店名", "店舗名", "가맹점명",
  "nombre del comercio", "nom du commerce", "esercente", "estabelecimento", "가맹점", "상호명", "매장명", "업체명", "판매자", "받는분", "받는 분", "comercio", "establecimiento",
], W.MERCHANT);
/** "Thank you for shopping at Corner Market!" */
const THANKS = /\b(?:(?:purchase|order|shopping|purchased|bought)\s+(?:from|at|with)|choosing|welcome to)\s+(?!(?:us|our|you|your|this|the)\b)/;
const NAME_AHEAD = /^[A-Z0-9][\w&'’.-]*(?:\s+(?:[A-Z0-9][\w&'’.-]*|of|and|&|the)){0,4}/;
/** Words that stand in the names of firms and offices, not in those of people. */
const FIRM_WORDS =
  /\b(?:electric|energy|power|water|gas|utilit(?:y|ies)|telecom|telephone|mobile|wireless|broadband|communications|bank|bancorp|credit union|cooperative|co-op|insurance|assurance|mutual|health|medical|medicine|clinic|hospital|pharmacy|markets?|supermarket|grocery|foods?|store|shop|books?|cafe|coffee|restaurant|bistro|bakery|kitchen|grill|diner|hotel|motel|inn|suites|department|county|city of|stadtwerke|sparkasse|volksbank|versicherung|krankenkasse|apotheke|backerei|supermarkt|markt|boulangerie|pharmacie|epicerie|banque|assurances?|energie|banco|seguros|farmacia|supermercado|panaderia|banca|assicurazioni|carpinteria|restaurante|cafeteria|ferreteria|libreria|estacion de servicio|ayuntamiento|acueducto|electricidad|comercializadora|aseguradora|supermercados|mercado|padaria|loja|farmacias?|camara municipal|junta de freguesia|prefeitura|condominio|seguradora|energetica|eletricidade|supermercato|panificio|trattoria|ristorante|pasticceria|falegnameria|comune di|acquedotto|energia|ospedale|clinica|hospital universitario|escola|escuela|scuola|studio)\b|은행|보험|화재|생명|전력|공사|가스|수도|통신|텔레콤|모바일|병원|의원|약국|구청|시청|군청|도청|주민센터|세무서|학교|협회|재단|조합|주유소|상사|전자|건설|물산|식품|電力|电力|自來水|自来水|水務|水务|燃氣|燃气|瓦斯|天然氣|電信|电信|通訊|通信|寬頻|銀行|银行|信用合作社|農會|保險|保险|人壽|人寿|水道|電気|ガス|醫院|医院|診所|诊所|委員會|物業|物业|[處处局]$/;
const ADDRESS =
  /^\s*\d+\s+[a-z0-9.\s]+(?:st|street|ave|avenue|rd|road|blvd|dr|drive|ln|lane|way|hwy|pkwy|ct|pl|plaza)\b|\b[a-z]{2}\s+\d{5}(?:-\d{4})?\s*$|〒|\d{3}-\d{4}|[市縣县區区鄉鎮]\S*[路街道段巷弄號号]|丁目|番地|\d+\s*(?:rue|avenue|bd)\b|(?:calle|via|rua|strasse|straße|str\.)\s|^\s*(?:c\/|ctra\.|avda?\.|av\.|avenida|plaza|pza\.|poligono|paseo|carrera|cra\.|col\.|praca|largo|travessa|viale|piazza|corso|largo)\s?\S.*\d|(?:특별시|광역시|특별자치[시도]|[가-힣]도)\s|[가-힣]+[시군구]\s+[가-힣0-9]+(?:로|길|동|읍|면)(?:\s|\d|$)/;
/** Who gets the money, on papers in the other scripts. */
const W_ISSUER = labelRe([], W.ISSUER);
const W_PAYEE = labelRe([], W.PAYEE);
/** "Frau Erika Mustermann", "Attn: J. Smith" */
const ADDRESSED = /^\s*(?:herrn?|frau|mrs?\.?|ms\.?|mme|madame|monsieur|sr\.?|sra\.?|sig\.?|sig\.?ra|attn\.?:?|z\.\s?hd\.?|c\/o)\s+\S/;
const STORE_SUFFIX = /[가-힣]{2,}점(?:$|\s)|카페|커피|치킨|베이커리|제과|문구|서점|마켓|슈퍼|약국|주유소|상회|분식|店|商店|超市|便利商店|超商|百貨|百货|药房|藥局|食堂|餐廳|餐厅|レストラン|書店|書房|商場|商场|마트|편의점|식당/;
const PAYMENT = [
  { re: /\bvisa\b/, value: "Visa" },
  { re: /\bmaster\s*card\b|\bmc\b(?!\s*[a-z]{3})/, value: "Mastercard" },
  { re: /\bamex\b|american express/, value: "American Express" },
  { re: /\bdiscover\b(?!\s+(?:our|more|the|your|new|how|what|all|great))/, value: "Discover" },
  { re: /\bjcb\b/, value: "JCB" },
  { re: /union\s*pay|銀聯|银联/, value: "UnionPay" },
  { re: /apple\s*pay/, value: "Apple Pay" },
  { re: /google\s*pay/, value: "Google Pay" },
  { re: /微信支付|wechat\s*pay/, value: "WeChat Pay" },
  { re: /支付宝|支付寶|alipay/, value: "Alipay" },
  { re: /line\s*pay/, value: "LINE Pay" },
  { re: /悠遊卡|一卡通|easycard/, value: "EasyCard" },
  { re: /paypay/, value: "PayPay" },
  { re: /\bpaypal\b/, value: "PayPal" },
  { re: /\boctopus\b|八達通|八达通/, value: "Octopus" },
  { re: /suica|pasmo|交通系/, value: "IC Card" },
  { re: /\bgirocard\b|\bec-?karte\b/, value: "Girocard" },
  { re: /\bpix\b/, value: "Pix" },
  { re: /카카오\s?페이|kakao\s?pay/, value: "KakaoPay" },
  { re: /네이버\s?페이|naver\s?pay/, value: "Naver Pay" },
  { re: /삼성\s?페이|samsung\s?pay/, value: "Samsung Pay" },
  { re: /\bbizum\b/, value: "Bizum" },
  { re: /\bmb ?way\b/, value: "MB WAY" },
  { re: /\bsatispay\b/, value: "Satispay" },
  { re: /\bdebit\b|デビット|체크카드|\b(?:tarjeta|cartao)(?: de)? debito\b|\bcarta di debito\b|\bpagobancomat\b|\bbancomat\b/, value: "Debit card" },
  { re: /\bcredit\b|クレジット|信用卡|신용카드|신용승인|\b(?:tarjeta|cartao)(?: de)? credito\b|\bcarta di credito\b/, value: "Credit card" },
  { re: /\btarjeta(?: bancaria)?\b|\bcartao\b|\bmultibanco\b|\bpagamento elettronico\b|(?:^|[\s(])카드(?=\s*[)]|\s*$|\s*결제|\s+[\d,]+)/, value: "Card" },
  { re: /계좌\s?이체/, value: "Bank transfer" },
  // "Chocolate bar 2.50" is no payment, "Bar 20,00" is.
  { re: /\bcash\b(?!\s*(?:back|refund))|現金|现金|收現|付現|付现|\befectivo\b|\bespeces\b|^\s*(?:geg(?:eben|\.)\s+)?bar\b(?!\s+[a-df-z])|\bbarzahlung\b|\bgegeben\b|\bcontant[ei]\b|\bdinheiro\b|\bnumerario\b|お預り|お預かり|현금/, value: "Cash" },
];

/** The same in Cyrillic, Greek, Arabic, Hindi and Thai; "картой" alone does not say which. */
const OTHER_PAYMENT: [W.Words, string][] = [
  [W.CREDIT_CARD, "Credit card"], [W.DEBIT_CARD, "Debit card"], [W.PROMPTPAY, "PromptPay"], [W.UPI, "UPI"], [W.SBP, "SBP"], [W.CASH, "Cash"], [W.CARD, "Card"], [W.TRANSFER, "Bank transfer"],
];

function arithmeticOk(total: number, sub?: number, tax?: number): boolean {
  return sub !== undefined && tax !== undefined && Math.abs(sub + tax - total) < 0.015;
}

/** "IVA incluido. Base 31,32 Cuota 6,58", "Base 10,00 IVA 21% Cuota 2,10": behind the base stands the tax. */
function taxBehindBase(ctx: Ctx): Found<number>[] {
  return ctx.body.flatMap((line) => {
    const at = /\bbase\b.*?\bcuota\b(?: (?:de )?iva)?\s*:?\s*/.exec(line.folded);
    const m = at && moneyIn(ctx, line).find((v) => v.start >= at.index + at[0].length && v.decimals === 2);
    return m ? [{ value: m.amount, conf: 0.86, spans: [{ line, start: m.start, end: m.end }], currency: m.currency ?? ctx.currency }] : [];
  });
}

export function findTax(ctx: Ctx): Found<number> | undefined {
  const behind = taxBehindBase(ctx);
  const list = behind.length ? behind : labeled(ctx, TAX_LABELS, moneyParser(ctx), { exclude: ctx.script ? OTHER_TAX_EXCLUDE : TAX_EXCLUDE, below: 0 });
  if (!list.length) return undefined;
  const totalLine = list.find((f) => /total tax|tax total|消費税等|内消費税/.test(f.spans[0]!.line.folded));
  if (totalLine) return { ...totalLine, conf: Math.min(totalLine.conf, 0.9) };
  // "НДС 10% 5,82" under every item, and "СУММА НДС 10% 14,09" at the end.
  const sums = list.filter((f) => W.TAX_SUM.test(f.spans[0]!.line.other));
  const lines = sums.length ? sums : list;
  if (lines.length === 1) return { ...lines[0]!, conf: 0.86 };
  // Several tax lines (state + city, 8% + 10% in Japan): sum the distinct lines.
  const distinct = new Map<number, Found<number>>();
  for (const f of lines) distinct.set(f.spans[0]!.line.seq, f);
  const all = [...distinct.values()];
  const sum = Math.round(all.reduce((n, f) => n + f.value, 0) * 100) / 100;
  return { value: sum, conf: 0.7, spans: all.flatMap((f) => f.spans), currency: all[0]!.currency };
}

/** 「合計新臺幣 參仟壹佰伍拾元整」: a slip that is filled in by hand says its sum in words, and often there alone. */
function sumInWords(ctx: Ctx): Found<number> | undefined {
  const all = ctx.body.flatMap((line) => findAmountWords(line.text).filter((w) => w.value > 0 && (w.style === "capital" || /[整正]$/.test(w.text))).map((w) => ({ line, w })));
  const only = all[0];
  return only && all.every((x) => x.w.value === only.w.value) ? { value: only.w.value, conf: 0.8, spans: [{ line: only.line, start: only.w.start, end: only.w.end }], currency: only.w.currency ?? ctx.currency } : undefined;
}

/** Bulgaria shows sums in both its currencies, and the title says in which: "ОБЩА СУМА EUR | 4,90". */
const OTHER_MONEY: Record<string, RegExp | undefined> = { EUR: bareRe("(?<!\\p{L})(?:bgn|лева|лв)(?!\\p{L})", "u"), BGN: bareRe("€|(?<!\\p{L})(?:eur|евро)(?!\\p{L})", "u") };

/** What a hospital or a pharmacy in Korea took in, and the share of the patient. 「약제비 총액」 above them holds that of the insurance, too. */
const TAKEN_IN = [labelRe(["총수납금액", "총 수납금액", "실수납금액", "수납금액", "납부한 금액"]), labelRe(["환자부담총액", "환자부담 총액", "환자부담금", "본인부담금", "본인 부담금", "본인부담금액"])];

export function findTotal(ctx: Ctx, labels = TOTAL_LABELS): Found<number> | undefined {
  for (const taken of ctx.speech === "ko" ? TAKEN_IN : []) {
    const f = best(labeled(ctx, taken, moneyParser(ctx), { below: 0, conf: 0.92 }).filter((x) => x.value > 0));
    if (f) return f;
  }
  let all = labeled(ctx, labels, moneyParser(ctx), { exclude: TOTAL_EXCLUDE, below: 1 });
  if (!all.length && ctx.script) all = labeled(ctx, labels, moneyParser(ctx, { whole: true }), { exclude: TOTAL_EXCLUDE, below: 0 });
  // "ОБЩА СУМА EUR 4,90 / ОБЩА СУМА BGN 9,58": the sum once more in the money of last year.
  const own = ctx.script ? all.filter((c) => (c.currency === undefined || c.currency === ctx.currency) && !OTHER_MONEY[ctx.currency]?.test(c.spans[0]!.line.other?.text ?? "")) : [];
  const cands = own.length ? own : all;
  const sub = best(labeled(ctx, SUBTOTAL_LABELS, moneyParser(ctx), { below: 0 }));
  const tax = findTax(ctx);
  const allAmounts: number[] = [];
  for (const l of ctx.body) for (const m of moneyIn(ctx, l)) if (isPlausibleAmount(ctx, l, m)) allAmounts.push(m.amount);
  let bestCand: Found<number> | undefined;
  let bestScore = -Infinity;
  for (const c of cands) {
    const line = c.spans[0]!.line;
    let score = c.conf;
    if (says(line, TOTAL_STRONG)) score += 0.03;
    if (arithmeticOk(c.value, sub?.value, tax?.value)) score += 0.08;
    if (sub && c.value < sub.value - 0.01) score -= 0.15;
    if (sub && line.seq > sub.spans[0]!.line.seq) score += 0.02;
    const echoes = allAmounts.filter((a) => Math.abs(a - c.value) < 0.005).length - 1;
    score += Math.min(0.05, Math.max(0, echoes) * 0.025);
    if (/^\s*(?:amount|importe|montant|betrag|importo|金額)(?![a-z0-9])/.test(line.folded) && echoes === 0) score -= 0.1;
    if (score > bestScore) {
      bestScore = score;
      bestCand = { ...c, conf: Math.min(0.98, Math.max(0.5, score)) };
    }
  }
  if (bestCand && ctx.script) {
    // "المجموع 3,200 / الضريبة 160 / المبلغ الإجمالي 3,360": the first sum has the name of a total, too; tax or a discount leads from it to the last.
    const first = bestCand;
    const steps = [tax?.value ?? 0, ...labeled(ctx, DISCOUNT_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 0 }).map((d) => -Math.abs(d.value))];
    steps.push(steps.reduce((a, b) => a + b, 0));
    const after = cands.find((c) => c.spans[0]!.line.seq > first.spans[0]!.line.seq && steps.some((s) => s !== 0 && Math.abs(first.value + s - c.value) < 0.015));
    if (after) bestCand = { ...after, conf: Math.min(0.96, Math.max(after.conf, 0.9)) };
    // "Всего к оплате | 10 000,00 | 2 000,00 | 12 000,00": without the tax, the tax, and both.
    const title = first.spans[0]!;
    const row = [title.line, ...beside(ctx, title.line)].flatMap((line) => moneyIn(ctx, line).filter((m) => m.amount > 0 && isPlausibleAmount(ctx, line, m)).map((m) => ({ line, m })));
    const sum = after ? undefined : row.find((y) => row.some((x) => Math.abs(first.value + x.m.amount - y.m.amount) < 0.015));
    if (sum) bestCand = { ...first, value: sum.m.amount, spans: [title, { line: sum.line, start: sum.m.start, end: sum.m.end }] };
  }
  if (bestCand) {
    // An amount whose money nobody names is shown for a look, however well the sums agree.
    const total = ctx.currencyAsked ? { ...bestCand, conf: Math.min(bestCand.conf, 0.82) } : bestCand;
    const paid = best(labeled(ctx, PAID_LABELS, moneyParser(ctx), { below: 0 }));
    if (paid && paid.value > 0 && paid.value < total.value - 0.005) {
      const off = labeled(ctx, DISCOUNT_LABELS, moneyParser(ctx, { allowNegative: true }), { below: 0 }).some((d) => Math.abs(total.value - Math.abs(d.value) - paid.value) < 0.015);
      if (off) return { ...paid, conf: 0.97 };
      // Less than the total and no change given back: one of the two was read wrong, or a voucher paid the rest.
      if (!ctx.body.some((l) => says(l, CHANGE_LINE))) return { ...total, conf: Math.min(total.conf, 0.8) };
    }
    return total;
  }
  // No labeled total: largest plausible amount that is not change / tendered / subtotal / tax.
  const lonely = !ctx.body.some((l) => moneyIn(ctx, l).some((m) => m.amount > 0 && isPlausibleAmount(ctx, l, m)));
  let fallback: { amount: number; line: DocLine; start: number; end: number; currency?: string; jp: boolean } | undefined;
  for (const l of ctx.body) {
    if (says(l, TOTAL_EXCLUDE) || says(l, TAX_LABELS)) continue;
    for (const m of moneyIn(ctx, l)) {
      // "-¥1,280.00" alone in a line is how a payment app shows what was paid.
      const alone = m.explicit && l.text.trim().length <= m.raw.length + 2;
      const amount = m.amount < 0 && alone && lonely ? -m.amount : m.amount;
      // (Nobody writes ten millions without a sign, a comma or a word beside it. The number of a firm looks like that.)
      if (!isPlausibleAmount(ctx, l, m) || amount <= 0 || (amount >= 1e7 && !m.explicit && !/[,.]/.test(m.raw))) continue;
      if (!fallback || amount > fallback.amount) {
        fallback = { amount, line: l, start: m.start, end: m.end, currency: m.currency ?? ctx.currency, jp: /[¥￥]\s?[\d,]+-$|円-?$/.test(m.raw.trim()) };
      }
    }
  }
  if (!fallback && ctx.script) {
    // "₹ 8,500/- नकद प्राप्त किया।": a sentence instead of a table, and no other money on the paper.
    const all = ctx.body.flatMap((line) => moneyIn(ctx, line).filter((m) => m.explicit && m.amount > 0 && isPlausibleAmount(ctx, line, m)).map((m) => ({ line, m })));
    const only = all[0];
    if (only && all.every((x) => x.m.amount === only.m.amount)) return { value: only.m.amount, conf: 0.72, spans: [{ line: only.line, start: only.m.start, end: only.m.end }], currency: only.m.currency ?? ctx.currency };
  }
  const inWords = sumInWords(ctx);
  if (!fallback || (inWords && inWords.value !== fallback.amount)) return inWords;
  return {
    value: fallback.amount,
    // Said twice, in digits and in words.
    conf: inWords ? 0.93 : fallback.jp ? 0.86 : lonely ? 0.8 : 0.55,
    spans: [{ line: fallback.line, start: fallback.start, end: fallback.end }],
    currency: fallback.currency,
  };
}

function cleanVendor(s: string): string {
  // 「清波电器有限公司 服务热线：400-…」, 「服務專線 1900」
  const cut = nextLabelAt(s);
  const head = cut > 1 ? s.slice(0, cut) : s;
  // 「保险人 公司名称：安泰…」: nothing but titles in front of the colon.
  let v = (cut === 0 || (cut > 1 && isLabelText(head)) ? s.slice(cut).replace(/^[^:：]*[:：]/, "") : head)
    .replace(/\s*(?:#|no\.?|nº|store|店號|店号|门店)\s*\d[\w-]*\s*$/i, "")
    .replace(/(?<!№)\s+\d{2,}\s*$/, "")
    // "Prototipo Parking, S.A. - A00000417": the tax number of the firm.
    .replace(/\s+[-–·|]\s+(?:(?:cif|nif|nipc|rfc|cnpj|p\.?\s?iva|c\.?\s?f)\b[\s.:]*)?(?:[A-Z]-?)?\d[\d./-]{6,}[A-Z]?\s*$/i, "")
    .replace(/(?:(?:^|[^\p{L}])(?:tel|phone)(?!\p{L})|\s*電話)\s*[:：.]?.*$/iu, "");
  v = squash(v.replace(/^[*\-=\s]+|[*\-=\s]+$/g, ""));
  return titleCaseIfShouting(bareName(hasOtherLetters(v) ? cleanName(v) : v));
}

/** A name that goes on in the next piece of its row or in the line below: 'ΠΑΝΤΟΠΩΛΕΙΟ «ΤΟ' + 'ΠΑΡΑΔΕΙΓΜΑ»', "RÉGIE EXEMPLE EAU ET" + "ÉLECTRICITÉ". */
function wholeName(ctx: Ctx, line: DocLine): DocLine[] {
  if (!ctx.script) return [line];
  const [open, close] = /«[^»]*$/.test(line.text) ? ["«", "»"] : /„[^“”"]*$/.test(line.text) ? ["„", "[“”\"]"] : /^[^"]*"[^"]*$/.test(line.text) ? ['"', '"'] : [];
  const below = open && linesBelow(ctx.body, line, 1)[0];
  if (below && new RegExp(`^[^${open}]*${close}`).test(below.text) && below.text.length <= 60) return [line, below];
  const beside = rightNeighbors(ctx.body, line)[0];
  if (beside?.box && line.box && beside.box[0] - line.box[2] < 0.015 && isTextual(beside.text) && !/[:\d]/.test(beside.text) && !isLabelText(beside.text) && (beside.other === undefined) === (line.other === undefined)) return [line, beside];
  return [line];
}

/** What heads papers in Korean, Spanish, Portuguese and Italian and is no name: "Bolletta gas naturale", "Gentile Cliente", "Conto n.", 「도시가스요금 청구서」, 「약제비 총액」. */
const NOT_OURS_ROMANCE =
  /^\s*(?:(?:a )?sua fatura|tu factura|su factura|(?:ecco )?la tua bolletta|referente a|por concepto de|en concepto de|a titulo d[ei]|a titolo di|a importancia|la cantidad|la suma|la somma|factura|fatura|recibo|bolletta|ricevuta|scontrino|tique|conta (?:de|da)|conto n|avis[oi]|avviso|impuesto|imposto|tas+a |servizio tributi|recaudacion|ejercicio|exercicio|periodo|gentil|estimad|exm[oa]|ex\.m[oa]|prezad|apreciad|egregi|spett|querid|titolare|titular|intestatari|abonado|suministro|fornitura|pagina|hoja|folha|responsable|a consumidor|son\s*:|(?:he|hemos) recib|recib[io]|receb|ho ricev|(?:il|la) sottoscritt|(?:yo|eu),|declar|certific|importe|importo|codice|codigo|n\.?\s?[ºo°]?\s(?:de |di |do )?(?:factura|fatura|fattura|cliente|contrat))/;
const NOT_OURS_KOREAN = /(?:[가-힣](?:자|장|객|인|점|체|품)명|동\s?호수|납부자|입주자|세대주|구분|항목|요금|청구서|고지서|영수증|계산서|명세서|전표|안내|통지서|총액|금액|부담금|일자|기간|번호|성명|고객명|납기일|귀하|고객님|문의)(?:\s*[(（].*[)）])?\s*$|^\s*(?:제?\s?\d+|총\s|합계|소계|위\s|상기|거리|승차|하차|주행|차량|운행|기본요금)/;
/** The one behind the counter of a pharmacy: "Lda." is no legal form there. */
const PHARMACIST = /^\s*l(?:c?d)[ao]s?\.\s/;
/** "He recibido de …", "Recebi de …", "dichiara di aver ricevuto da …": a person wrote this receipt out, and signs it. */
const WRITTEN_OUT = /\b(?:(?:he|hemos) recibido de|recib[ií](?:mos|\(mos\))? de|receb(?:i|emos|i\(emos\)|i \(emos\)) de|(?:aver|ho|abbiamo) ricevuto da)\b|영수\s?(?:함|합니다|하였)/;

/** "Адрес: …", "โทร. 02 …", "Dear customer": the line begins with something that is no name. 「发票专用章」, 「部門」, 「桌號：12」: nothing in it is one. */
const namesNoShop = (line: DocLine, text = line.text): boolean => NOT_VENDOR.test(line.folded.trim()) || beginsWith(line, W.NOT_VENDOR) || beginsWith(line, W.TRANSFERRED) || (!line.other && isNobody(text));
const isCalling = (line: DocLine): boolean => consistsOf(line, W.JOB) || consistsOf(line, W.SPECIALITY);
const isFirm = (name: string): boolean => {
  const bare = bareText(fold1to1(name));
  return COMPANY_SUFFIX.test(fold1to1(name)) || W.COMPANY.test(bare) || W.FIRM.test(bare);
};

/** "Επιχείρηση: …" says whose name follows; in "ΔΗΜΟΤΙΚΗ ΕΠΙΧΕΙΡΗΣΗ ΥΔΡΕΥΣΗΣ" the word belongs to the name. */
function isInsideName(f: Found<string>): boolean {
  const { line, start, end } = f.spans[0]!;
  return /\p{L}/u.test(line.text.slice(0, start)) && !/^\s*[:：]/.test(line.text.slice(end));
}

/** "Comprovante de Pix", "Comprobante de transferencia SPEI", 「이체확인증」: over it stands the bank, and who was paid further down. */
const TRANSFER =
  /comprovante (?:de|do) (?:pix|transferencia|pagamento)|pix (?:enviado|realizado)|transferencia (?:realizada|enviada|efetuada)|comprobante (?:de|electronico de) (?:transferencia|operacion|envio)|justificante de (?:la )?transferencia|(?:ricevuta|conferma|distinta) (?:di |del )?bonifico|bonifico (?:eseguito|istantaneo|sepa)|이체\s?(?:확인증|결과|완료|영수증)|송금\s?(?:확인증|완료|결과)/;
/** The slip of a transfer (the text in lower case without accents): what stands on top is the bank, not who was paid. */
export const isTransfer = (folded: string): boolean => TRANSFER.test(folded);
const PAID_TO = labelRe(["beneficiario", "nombre del beneficiario", "nome do beneficiario", "nome beneficiario", "destinatario", "nombre del destinatario", "nome do destinatario", "favorecido", "nome do favorecido", "recebedor", "nome do recebedor", "quem recebeu", "받는분", "받는 분", "받는사람", "받으시는 분", "수취인", "예금주"]);
const NAME_ONLY = labelRe(["nombre", "nome", "nome completo", "nombre completo", "성명"]);
const PAID_BOX = /^\s*(?:destino|quem recebeu|dados d[oe] (?:recebedor|destinatario|favorecido)|datos del (?:beneficiario|destinatario)|recebedor|favorecido|beneficiario|destinatario|para)\s*:?\s*$/;
function paidTo(ctx: Ctx): Found<string> | undefined {
  const name = textParser({ max: 60, parted: true });
  const box = ctx.body.findIndex((l) => PAID_BOX.test(l.folded));
  const near = box < 0 ? [] : ctx.body.slice(box + 1, box + 5);
  const inBox = near.length ? labeled(ctx, NAME_ONLY, name, { below: 0, conf: 0.88 }).find((f) => near.includes(f.spans[0]!.line)) : undefined;
  const found = inBox ?? labeled(ctx, PAID_TO, name, { below: 1, conf: 0.88 }).find((f) => !/\d{4}|^\W*$/.test(f.value) && !NAME_ONLY.test(f.spans.at(-1)!.line.folded));
  return found && { ...found, value: cleanVendor(found.value) };
}

/** Merchant / issuer at the top of the first page (brand dictionary first, then layout heuristics). */
export function findVendor(ctx: Ctx, kinds: ("merchant" | "utility" | "bank" | "insurer" | "employer" | "maker")[] = ["merchant"]): Found<string> | undefined {
  const firstPage = ctx.body[0]?.page;
  const top = ctx.body.filter((l) => l.page === firstPage).slice(0, 8);
  // "TARGET PRICE LIGHT BULB 12.99" and "SHELL OIL 48.20" on a card statement are goods and bookings.
  const booked = (l: DocLine): boolean => moneyIn(ctx, l).some((m) => isPlausibleAmount(ctx, l, m));
  // 「연습운수 (02-000-0517)」: the telephone in brackets is no part of the name.
  const bare = (l: DocLine): string => (ctx.speech ? l.text.replace(/\s*[(（]\s*(?:tel\.?|전화)?[\s:]*0\d[\d\s.-]{6,}[)）]\s*$/i, "") : l.text);
  const noVendor = (l: DocLine): boolean => namesNoShop(l, bare(l)) || (ctx.speech !== undefined && (ctx.speech === "ko" ? NOT_OURS_KOREAN : NOT_OURS_ROMANCE).test(l.folded));
  for (const line of top) {
    if (booked(line) || noVendor(line)) continue;
    const hit = findBrand(line.folded, kinds);
    if (hit) return { value: hit.brand.name, conf: 0.95, spans: [spanOfLine(line)] };
  }
  let elsewhere: Found<string> | undefined;
  for (const line of findBrand(ctx.folded, kinds) ? ctx.body : []) {
    const hit = !booked(line) && findBrand(line.folded, kinds);
    if (!hit) continue;
    const own = COMPANY_SUFFIX.test(line.folded) || /\b(?:thank|welcome|www|https?|visit|survey)\b|\.com\b|謝謝|谢谢|感謝|感谢|歡迎|欢迎|ありがとう|\b(?:gracias|merci|danke|grazie|obrigad)/.test(line.folded);
    if (own) return { value: hit.brand.name, conf: 0.85, spans: [spanOfLine(line)] };
    elsewhere ??= { value: hit.brand.name, conf: 0.6, spans: [spanOfLine(line)] };
  }
  if (kinds.includes("merchant")) {
    const named = best(labeled(ctx, MERCHANT_LABELS, textParser({ max: 60, parted: true }), { below: 0, conf: 0.9 }).filter((f) => !ctx.script || (boxOwner(ctx, f.spans[0]!.line) !== "recipient" && !isInsideName(f))));
    if (named && !/^\W*\d[\d\W]*$/.test(named.value)) return { ...named, value: cleanVendor(named.value) };
    for (const line of ctx.body) {
      const thanks = /\b(?:thank|welcome)/.test(line.folded) && THANKS.exec(line.folded);
      const start = thanks ? thanks.index + thanks[0].length : 0;
      const m = thanks && NAME_AHEAD.exec(line.text.slice(start));
      if (m) return { value: titleCaseIfShouting(m[0].replace(/[.\s]+$/, "")), conf: 0.86, spans: [{ line, start, end: start + m[0].length }] };
    }
  }
  if (ctx.script && !kinds.includes("merchant")) {
    // "Получатель платежа: ООО «Свет»": who is paid stands behind its title, not at the top.
    const named = labeled(ctx, W_ISSUER, textParser({ max: 90, parted: true }), { below: 1, conf: 0.9 }).find((f) => isFirm(f.value));
    if (named) return { ...named, value: cleanVendor(named.value) };
  }
  const receipt = kinds.join() === "merchant";
  if (ctx.speech && receipt) {
    const payee = isTransfer(ctx.folded) ? paidTo(ctx) : undefined;
    if (payee) return payee;
    const firm = top.some((l) => !noVendor(l) && !isPaperTitle(l.text) && ((COMPANY_SUFFIX.test(l.folded) && !PHARMACIST.test(l.folded)) || FIRM_WORDS.test(l.folded) || STORE_SUFFIX.test(l.text)));
    const signer = !firm && WRITTEN_OUT.test(ctx.folded) ? signerOf(ctx) : undefined;
    if (signer) return signer;
    // 「견본온누리약국 대표자 오하늘」 at the foot of the slip of a pharmacy.
    const korean = !firm && ctx.speech === "ko" ? ctx.body.map((l) => (noVendor(l) ? undefined : houseIn(ctx, l))).find(Boolean) : undefined;
    if (korean) return korean;
  }
  if (ctx.script && receipt && (ctx.body.some((l) => W.TRANSFERRED.test(l.other)) || !top.some((l) => !noVendor(l) && isFirm(l.text)))) {
    // "إلى: كريم عبد الله", "ไปยัง นายสมชาย": over a transfer stands the bank, and who was paid behind a title.
    const name = textParser({ max: 60, parted: true });
    // "प्राप्तकर्ता के हस्ताक्षर": where the receiver signs, nobody is named.
    const payee = best(labeled(ctx, W_PAYEE, (text, line, from) => (W.SIGN_HERE.test(line.other) ? null : name(text, line, from)), { below: 1, conf: 0.86 }).filter((f) => !/\d{4}/.test(f.value)));
    if (payee) return { ...payee, value: cleanVendor(payee.value) };
  }
  const heights = top.map((l) => (l.box ? l.box[3] - l.box[1] : 0));
  const maxH = Math.max(0, ...heights);
  let bestLine: DocLine | undefined;
  let bestScore = -Infinity;
  let second = -Infinity;
  const consider = (line: DocLine, score: number): void => {
    if (score > bestScore) {
      second = bestScore;
      bestScore = score;
      bestLine = line;
    } else if (score > second) second = score;
  };
  top.forEach((line, i) => {
    const t = bare(line).trim();
    const f = line.folded.trim().slice(0, t.length);
    if (!isTextual(t) || HEADER.test(f) && f.replace(HEADER, "").trim().length < 3) return;
    // "====== ФИСКАЛНИ РАЧУН ======" heads every receipt in Serbia, and "по делу об административном правонарушении" is the
    // second half of a title. ("жишээ хүнс ххк" was printed in capitals and read without.)
    if (ctx.script && (/^[=*-]{3,}.*[=*-]{3,}$/.test(t) || (/^\p{Ll}(?:\p{Ll}|\s)/u.test(t) && !W.COMPANY.test(line.other)))) return;
    // A title alone, not 「海島電力公司 繳費通知單」.
    if (isLabelText(t) || (isPaperTitle(t) && isPaperTitle(withoutPaperTitle(t))) || noVendor(line) || ADDRESS.test(f) || datesIn(ctx, t).length || /\d{3}[\s.-]\d{3,4}[\s.-]?\d{0,4}/.test(t)) return;
    const company = (COMPANY_SUFFIX.test(f) && !(ctx.speech && PHARMACIST.test(f))) || W.COMPANY.test(line.other);
    const named = FIRM_WORDS.test(f) || W.FIRM.test(line.other);
    // "क्रमांक: 7" leaves a number, "माह: नवंबर 2026" a month, and neither is a shop. The "receiver" (प्राप्तकर्ता, گیرنده) of a receipt is the one who was paid.
    if (line.other && (!hasLetters(cleanVendor(t)) || datesIn(ctx, t, true).length > 0 || (!receipt && (boxOwner(ctx, line) === "recipient" || beginsWith(line, W.RECIPIENT))))) return;
    // "ΝΙΚΟΛΑΟΥ ΚΩΣΤΑΣ" over "ΠΑΘΟΛΟΓΟΣ": a doctor's receipt is headed by the doctor.
    if (line.other && isCalling(line)) return;
    if (line.other && (consistsOf(line, W.HEADER) || (!company && !named && W.STREET.test(line.other)))) return;
    const firm = company || named || STORE_SUFFIX.test(t);
    let score = 1 - i * 0.12;
    if (/[A-Z]{3,}/.test(t) && t === t.toUpperCase()) score += 0.2;
    // Two lines of one size are never read with the same height, and the first of them is the name.
    if (maxH > 0 && heights[i]! >= (line.other ? 0.93 : 1) * maxH) score += 0.3;
    if (company) score += 0.4;
    else if (named) score += 0.3;
    if (STORE_SUFFIX.test(t)) score += 0.2;
    // "ΔΗΜΟΤΙΚΗ ΕΠΙΧΕΙΡΗΣΗ ΥΔΡΕΥΣΗΣ ΑΠΟΧΕΤΕΥΣΗΣ …" is as long as that, and "ΛΟΓΑΡΙΑΣΜΟΣ ΥΔΡΕΥΣΗΣ" below it what the paper is.
    if (t.length > 40) score -= line.other && firm ? 0.1 : 0.4;
    if (line.other && !company && beginsWith(line, W.PAPER)) score -= 0.5;
    // "Beispiel & Partner KG / Frau Erika Mustermann" in one type: over the person stands the firm that the letter goes to.
    const under = !receipt && !line.other && line.box ? linesBelow(ctx.body, line, 1)[0] : undefined;
    if (under?.box && ADDRESSED.test(under.folded) && Math.abs(under.box[0] - line.box![0]) < 0.01 && Math.abs((under.box[3] - under.box[1]) / heights[i]! - 1) < 0.15) score -= 1;
    // The window of a letter: a person, and an address below.
    if (!firm && isPersonName(t) && !(line.other && top[i + 1]?.other && isCalling(top[i + 1]!)) && (hasCjk(t) || line.other || (i > 0 && top[i + 1] && ADDRESS.test(top[i + 1]!.folded)))) score -= 0.5;
    consider(line, score);
  });
  // Japanese/Chinese receipts often print the issuer (with 株式会社/有限公司) at the bottom.
  for (const line of ctx.body) {
    if (top.includes(line)) continue;
    const f = line.folded;
    if (/株式会社|有限会社|合同会社|\(株\)|㈱|有限公司|股份有限公司/.test(f) && line.text.trim().length <= 30 && !noVendor(line)) consider(line, 1.1);
    // The same for "ООО «Свет»" and "บริษัท … จำกัด" further down, when nothing above is a firm.
    else if (line.other && line.page === firstPage && bestScore < 1.1 && beginsWith(line, W.COMPANY) && !noVendor(line) && line.text.trim().length <= 60 && !booked(line)) consider(line, 1.1);
  }
  // 「阿芳便當店 / 統一編號 00012343 / 負責人：陳阿芳」: the stamp of a small shop at the foot of its slip.
  if (!bestLine && kinds.includes("merchant")) for (const line of ctx.body) {
    if (top.includes(line) || !isTextual(line.text) || /\d{3}/.test(line.text) || line.text.length > 30 || noVendor(line) || booked(line)) continue;
    const left = leftNeighbors(ctx.body, line)[0];
    if (left && isLabelText(left.text)) continue;
    const next = line.box ? linesBelow(ctx.body, line, 5) : ctx.body.slice(ctx.body.indexOf(line) + 1, ctx.body.indexOf(line) + 5);
    const [first] = next;
    const signs = [/^(?:[统統]一?[编編][号號]?|免用[统統]一[发發]票)/, /^[负負][责責]人/];
    if (first && signs.some((s) => s.test(first.text.trim()))) return { value: cleanVendor(line.text), conf: signs.every((s) => next.some((l) => s.test(l.text.trim()))) ? 0.87 : 0.8, spans: [spanOfLine(line)] };
  }
  if (!bestLine) return elsewhere;
  const lines = wholeName(ctx, bestLine);
  // "PARRILLA LA PROTOTIPO | de Prototipo Gastronómica S.R.L."
  const value = cleanVendor(lines.map(bare).join(" ").replace(ctx.speech && ctx.speech !== "ko" ? /^\s*(?:de|di)\s+(?=\p{Lu})/u : /^$/, ""));
  if (!value) return elsewhere;
  const margin = bestScore - Math.max(second, 0);
  // A line carrying a company form (株式会社, Inc, 有限公司 …) is strong evidence on its own.
  const strong = (COMPANY_SUFFIX.test((bestLine as DocLine).folded) || W.COMPANY.test((bestLine as DocLine).other)) && margin > 0.3;
  if (elsewhere && bestScore < 0.7) return elsewhere;
  // A letter whose head is a picture begins with the one it was sent to: "John Q Public", 「李小雨」.
  const addressee = !receipt && !strong && isPersonName(value) && !FIRM_WORDS.test(fold1to1(value)) && !STORE_SUFFIX.test(value) && !isFirmLine(value);
  return { value, conf: strong ? 0.86 : Math.min(addressee ? 0.8 : 0.86, 0.68 + margin * 0.15), spans: lines.map(spanOfLine) };
}

function findPayment(ctx: Ctx): Found<string> | undefined {
  // Prefer the method on a line with an amount (the tender line), else anywhere.
  for (const pass of [true, false]) {
    for (const line of ctx.body) {
      // The till prints both, and nought beside the one that was not used: "НАЛИЧНЫМИ 0.00".
      const amounts = line.other || ctx.speech ? [line, ...beside(ctx, line)].flatMap((l) => moneyIn(ctx, l).filter((m) => isPlausibleAmount(ctx, l, m))) : [];
      if (line.other && (!pass || amounts.length) && !(amounts.length && amounts.every((m) => m.amount === 0))) for (const [words, value] of OTHER_PAYMENT) {
        const at = words.at(line.other);
        if (at && !(words === W.CARD && W.HONORIFIC.test(line.other))) return { value, conf: pass ? 0.88 : 0.8, spans: [{ line, ...at }] };
      }
      if (ctx.speech && amounts.length && amounts.every((m) => m.amount === 0)) continue;
      if (pass && !(ctx.speech ? amounts.length : moneyIn(ctx, line).some((m) => isPlausibleAmount(ctx, line, m)))) continue;
      for (const p of PAYMENT) {
        const m = p.re.exec(line.folded);
        if (m) return { value: p.value, conf: pass ? 0.88 : 0.8, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
      }
    }
  }
  return undefined;
}

/** Whom money was sent to: the card or account in this line, or under this title, is not that of the one who paid. */
const RECEIVER = words("получател* | одержувач* | отримувач* | прималац* | примател* | δικαιούχο* | παραλήπτη* | المستفيد | المستلم | إلى حساب | مقصد | प्राप्तकर्ता | लाभार्थी | พร้อมเพย์ | ผู้รับ | ไปยัง");

export function findCardLast4(ctx: Ctx): Found<string> | undefined {
  const patterns: RegExp[] = [
    /(?:[x*•●#]{2,}[\s_-]?){1,4}(\d{4})(?!\d)/i,
    /(?:ending|ends)\s+(?:in|with)\s*[:#]?\s*(\d{4})(?!\d)/i,
    /(?:card|acct|account|carte|karte|tarjeta|cartao)\s*(?:no\.?|number|#|nr\.?)?\s*[:#]?\s*(?:[x*•●.]+\s*)+(\d{4})(?!\d)/i,
    /(?:储蓄卡|儲蓄卡|信用卡|借记卡|金融卡|\bcard)\s*[（(]\s*(\d{4})\s*[)）]/i,
    /(?:末四碼|末4碼|后四位|後四位|末尾|下4桁|下四桁|끝자리)\s*[:：]?\s*(\d{4})(?!\d)/,
  ];
  for (const [i, line] of ctx.body.entries()) {
    const title = ctx.body[i - 1];
    if (ctx.script && (RECEIVER.test(line.other) || (title && RECEIVER.test(title.other) && !/\d/.test(title.text)))) continue;
    for (const re of patterns) {
      const m = re.exec(line.text);
      if (m) {
        const start = m.index + m[0].lastIndexOf(m[1]!);
        return { value: m[1]!, conf: 0.9, spans: [{ line, start, end: start + 4 }] };
      }
    }
  }
  return undefined;
}

function findReturnBy(ctx: Ctx, date?: string): Found<string> | undefined {
  const labeledDate = labeled(ctx, RETURN_LABELS, dateParser(ctx), { below: 1 });
  if (labeledDate[0]) return labeledDate[0];
  if (!date) return undefined;
  for (const line of ctx.body) {
    const m = /(?:return|refund|exchange|devoluci|retour|umtausch|ruckgabe|reso|退|返品|반품)[^\n]{0,40}?(\d{1,3})\s*(?:days|dias|días|jours|tage|tagen|giorni|天|日|일)/.exec(line.folded);
    if (m) {
      const n = +m[1]!;
      if (n > 0 && n <= 365) return { value: addDays(date, n), conf: 0.75, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
    }
  }
  return undefined;
}

export function extractReceipt(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const vendor = findVendor(ctx);
  if (vendor) fields.push(makeField("vendor", vendor));
  const date = best(labeled(ctx, DATE_LABELS, dateParser(ctx, { past: true }), { below: 1 })) ?? firstDate(ctx, { notFuture: true });
  if (date) fields.push(makeField("date", date));
  const total = findTotal(ctx);
  if (total) fields.push(makeField("total", total));
  const tax = findTax(ctx);
  if (tax && (!total || tax.value < total.value)) fields.push(makeField("tax", tax));
  const currency = total?.currency ?? ctx.currency;
  if (currency) {
    const explicit = ctx.body.some((l) => moneyIn(ctx, l).some((m) => m.explicit && m.currency === currency));
    fields.push(makeField("currency", { value: currency, conf: ctx.currencyAsked ? 0.8 : explicit ? 0.95 : 0.86, spans: total ? total.spans.slice(-1) : [] }));
  }
  const payment = findPayment(ctx);
  if (payment) fields.push(makeField("paymentMethod", payment));
  const last4 = findCardLast4(ctx);
  if (last4) fields.push(makeField("cardLast4", last4));
  const brand = findBrand(ctx.folded, ["merchant"]);
  if (brand?.brand.category && vendor && vendor.value === brand.brand.name) {
    fields.push(makeField("category", { value: brand.brand.category, conf: 0.9, spans: [] }));
  }
  const returnBy = findReturnBy(ctx, date?.value);
  if (returnBy) fields.push(makeField("returnBy", returnBy));
  return fields;
}
