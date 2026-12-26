/**
 * What stands on a paper where a name is looked for, and is surely nobody's: the words of a stamp (「發票專用章」), the title
 * of a box or of a column (「名」, 「單位」), the title of the paper, a number, an address, a sentence. Names decide into which
 * folder a paper goes, so a field left empty is better than one with such a word in it.
 */
import { hanKey } from "../util/hanfold.ts";
import { findMoney } from "../util/money.ts";
import { fold1to1, hasCjk, squash } from "../util/text.ts";
import { endingOf, isPaperTitle, withoutPaperTitle } from "../util/title.ts";
import { hasOtherLetters } from "../scripts/letters.ts";
import { findAmountWords } from "../proof/amount-words.ts";
import { COMPANY_SUFFIX, isLabelText } from "./shared.ts";
import { isStampText, lettersKey, withoutStampWords } from "./stamp.ts";

/**
 * Titles of boxes, lines and columns that no reader looks for, or that are a value elsewhere (「職業：會計」). Written in
 * either way, and good for all that is put together of them: 「申請人」 + 「簽署」, 「單位」 + 「名稱」.
 */
const BOXES: ReadonlySet<string> = new Set(
  `負責人|店長|店員|店主|主管|單位主管|機關首長|校長|園長|班導師|先生|女士|小姐|貴戶|此致|敬啟|台照|台啟|鈞鑒|待定|空白|收銀|收銀員|收款員|營業員|服務員|服務生|導購員|經手人|經手|經辦人|經辦|承辦人|承辦|承辦單位|主辦單位|協辦單位|會計|會計主管|出納|審核|審核人|審批|覆核|復核|複核|核准|批准|核對|製單|制單|製表|制表|填表人|填寫人|開票人|開票員
收款人|付款人|受款人|匯款人|申請人|申請單位|代理人|代辦人|法定代理人|法定代表人|監護人|家長|學生|導師|簽收人|簽收|驗收人|驗收|點收人|見證人|證明人|保證人|連帶保證人|立據人|立約人|立合約書人|立書人|具領人|領款人|領取人|領用人|交款人|繳款人|持卡人|持證人|要保人|被保險人|被保人|受益人|投保人
房東|房客|出租人|承租人|出租方|承租方|甲方|乙方|丙方|丁方|雙方|買方|賣方|買受人|出賣人|購買方|銷售方|購買人|購方|銷方|供方|需方|購貨單位|銷貨單位|購貨方|銷貨方|付款單位|收款單位|開票單位|營業人|收貨人|發貨人|託運人|承運人|寄件人|收件人|聯絡人|聯繫人|聯系人|緊急聯絡人|所得人|扣繳義務人|扣繳單位|納稅義務人|納稅人|用人單位|委託人|受託人|委託單位|施工單位|監理單位|建設單位
製造商|經銷商|代理商|供應商|零售商|進口商|生產商|生產企業|廠商|客戶|顧客|用戶|住戶|會員|病人|病患|患者|旅客|乘客|駕駛人|車主|員工|職工|家屬|本人|本店|本公司|本院|本校|本所|敝店|敝公司|我司|貴公司|貴店|当店|当社|弊社|貴社|信息|資料|基本資料|個人資料|個人信息|基本信息|商品信息|備註欄
姓|名|稱|身分|身份|字號|姓名|姓氏|名稱|全稱|簡稱|中文|英文|簽名|簽字|簽章|簽署|蓋章|編號|號碼|代碼|代號|電話|手機|地址|住址|統一編號|統編|統一社會信用代碼|社會信用代碼|信用代碼|納稅人識別號|開戶行|開戶銀行|郵編|郵遞區號|郵箱|網址|網站|微信|公司|公司名|公司名稱|機構|機構名稱|單位|單位名稱|抬頭|發票抬頭|校名|店名|品牌
部門|科別|科室|科目|班級|年級|系所|職稱|職位|職務|職業|學歷|學號|座號|性別|年齡|民族|國籍|籍貫|婚姻狀況|血型|身高|體重|血壓|體溫|過敏史|病史|主訴|診斷|醫囑|用法|出生年月|出生年月日|生日|駕駛類別|准駕車型|戶別|房號|樓層
價稅合計|大寫|小寫|金額大寫|金額小寫|人民幣|新臺幣|新台幣|港幣|美元|日圓|歐元|元整|
項目|品名|品項|菜品|菜名|商品|貨名|貨品|貨物|應稅勞務|服務名稱|項目名稱|商品名稱|貨品名稱|產品名稱|規格|型號|規格型號|廠牌|廠牌車型|車型|車種|顏色|尺寸|數量|單價|金額|小計|合計|總計|總價|稅額|稅率|折扣|優惠|備註|說明|摘要|用途|事由|原因|內容|類型|類別|種類|等級|狀態|幣種|幣別|頁次|頁碼|面積|產地
桌號|枱號|檯號|臺號|台號|櫃號|機號|單號|流水號|序號|人數|客數|時段|日期|時間|打印時間|列印時間|打印日期|列印日期|月份|年度|期間|期限|計費期間|抄表周期|抄表日|抄錶日|電費年月|水費年月|帳單日|賬單日|賬單日期|帳單日期|結帳日|結賬日|繳款截止日|本期到期還款日|到期還款日|還款日|輪流停電組別|停電組別|收費項目|費用項目|計費項目|計費方式|部分負擔|自付額|自費|健保點數|健保給付|底薪|本薪|扣除|詳情|明細|上期結欠|總保費|保險期|保險期間|船名|船名及呼號|呼號|航次|班次|健康保険|本人|用電|用水|用氣|用電地址|用水地址|用氣地址|安裝地址|裝機地址
轉帳成功|轉賬成功|支付成功|付款成功|交易成功|繳費成功|收款成功|充值成功|提現成功|訂單完成|交易完成
現金|找零|找續|實收|收現|應收|信用卡|銀行卡|謝謝|謝謝惠顧|多謝惠顧|謝謝光臨|歡迎光臨|訂位專線|訂餐電話|外送|外帶|外賣|內用|堂食|打包|自取|自提|付款條件|付款條款|隨機碼|校驗碼|應稅|免稅|機台|付款方式|支付方式|授權碼|終端號|端末機|門市|分店|商店存根|商戶存根|顧客存根|客戶存根|憑發票退換|發票開立|最低應繳|信用額度|代收貨款|超商代收|條碼|注意事項|溫馨提示|聯絡我們|聯繫我們|當前狀態|收單機構|掃碼開票|掃碼關注|微信公眾號
氏名|お名前|名前|住所|ご住所|電話番号|年齢|会社名|店舗名|担当|担当者|責任者|受取人|差出人|届出人|申請者|申込者|保護者|支給|控除|基本給|勤怠|ご使用場所|使用場所|検針日|使用量|ご使用量|品目|支払条件|請求書番号|伝票番号|商品名|単価|税込|税抜|内税|外税|点数|但し書き|備考|印鑑|記入欄|記入例|件名|宛名|区分|種別|有効期限|資格取得年月日|記号|番号|記号番号|枝番|被保険者|被保険者証|世帯主|レジ|時刻|お預り|お釣り|クレジット|但し|伝票|振込先|登録番号|処方日|調剤日|口座名義|普通預金|御中|毎度ありがとうございます|ありがとうございました|またのご来店をお待ちしております
상호|대표자|대표|담당자|담당|신청인|서명|비고|품목|주문번호|테이블|승인번호|가맹점번호|사업자번호|사업자등록번호|일자|시간|현금|카드|신용카드|거스름돈|받은금액|전화|결제수단|감사합니다|이용해 주셔서 감사합니다
eur|euro|euros|usd|dollars|gbp|jpy|yen|cny|rmb|twd|ntd|hkd|hks|hk|krw|sgd|aud|cad|chf|inr
customer name|client name|guest|guests|guest name|guest folio|folio|patient name|employee name|student name|member name|account holder|cardholder|cardholder name|room|room no|room number|room type|table no|table number|check no|check number|order no|order number|order date|page|pages|position|department|job title|signature|authorised signature|authorized signature|applicant|applicants signature|applicant signature|parent signature|parents signature|witness|prepared by|checked by|approved by|received by|sold by|ship to|provider|vehicle|gallons|price gal|unleaded|laboratory|terminal|transaction|server|your server|served by|cashier|clerk|waiter|waitress|attendant|operator|sales rep|salesperson|payment|payment method|minimum payment|minimum payment due|payment due|arrival|departure|arrival date|departure date|details|deductions|basic salary|total premium|period of insurance|emploi|poste|qualification|matricule|ssn|cash|cash tendered|change|change due|credit card|debit card|tax|sales tax|tip|gratuity|balance|balance due|deposit|room charge|room rate|occupancy tax|resort fee|service charge|service fee|delivery fee|shipping|shipping and handling|deposits and other additions|withdrawals and other subtractions|hours and earnings|taxes and deductions|earnings|deductions|statement date|account ending in|account no|account number|personal information|zip code|e mail|n a|serial number|model number|mr|mrs|ms|sir|senor|senora|signor|signora|time|terms|payment terms|terms of payment|price each|attention|phone|telephone|tel|fax|mobile|website|opening hours|store hours|welcome|thank you|thank you for your business|items|item code|ship via|ship date|deliver to|po number|po no|your ref|our ref|comments|remarks|memo|pay to the order of|hours worked|customer copy|merchant copy|store copy|cardholder copy|approval code|auth code|authorization code|entry mode|contactless|swiped|declined|refund|suggested tip|tip guide|print name|relationship|emergency contact|allergies|medications|diagnosis|diagnosis code|referring physician|collected|reported|group number|teacher|homeroom|school year|semester|usage|meter number|meter reading|previous reading|current reading|service address|new charges|payments received|contact us|customer service|see reverse|service|services|hrs|rxbin|rxpcn|rxgrp|rx bin|rx pcn|rx grp|ppo|hmo|dine in|to go|takeout|take out|eat in|order type|party size
herr|herrn|frau|familie|uhrzeit|menge|anzahl|beschreibung|leistung|leistungszeitraum|zahlungsbedingungen|ihre kundennummer|ihr zeichen|unser zeichen|ust idnr|steuernummer|bankverbindung|iban|bic|gegeben|ruckgeld|kartenzahlung|ec karte|tisch|bedienung|es bediente sie|vielen dank|vielen dank fur ihren einkauf|telefon|ort datum|betreff|pos|art nr|einheit|zahlerstand|verbrauch|abschlag|wert|bu tag|buchungstag
monsieur|madame|mme|mlle|heure|total ht|conditions de paiement|votre reference|especes|carte bancaire|rendu|merci de votre visite|serveur|couverts|objet|destinataire|consommation|abonnement|qte|taux|prix unitaire ht|nature de l operation|hora|detalle|concepto|base imponible|forma de pago|referencia|telefono|efectivo|tarjeta|gracias|gracias por su visita|camarero|atendido por|asunto
prezzo|imponibile|modalita di pagamento|riferimento|contanti|grazie|grazie e arrivederci|coperto|oggetto|preco|forma de pagamento|telefone|dinheiro|cartao|troco|obrigado|obrigado pela preferencia|garcom|assunto
bezeichnung|personalnummer|artikelnummer|bestellnummer|kundennummer|rechnungsnummer|lieferdatum|sachbearbeiter|ansprechpartner|einzelpreis|gesamtpreis|rubrique|designation|libelle|quantite|prix unitaire|nature des operations|date de valeur|descripcion|cantidad|precio unitario|descrizione|quantita|prezzo unitario|descricao|quantidade`
    .split(/[|\n]/)
    .map(lettersKey),
);
/** 「牌照號碼」, 「本期用水度數」, 「績效工資」: any title that ends like that. (「中華電話」 and 「好時光」 are firms, 「天天超市」 is one.) */
const BOX_ENDS: ReadonlySet<string> = new Set(
  "号码 编号 代码 代号 账号 卡号 单号 序号 流水号 识别号 税号 证号 证字号 证件字号 桌号 机号 学号 座号 床号 病历号 户号 车号 票号 批号 款号 货号 领药号 凭证号 日期 月份 年月 年月日 金额 总额 余额 税额 税率 单价 数量 用量 剂量 度数 行度 水费 电费 药费 管理费 基本费 服务费 手续费 诊察费 挂号费 工资 薪资 发生额 奖金 津贴 补贴 餐补 姓名 名称 全称 签名 签字 签章 签署 盖章 缴费日 还款日 结账日 账单日 扣款日 付款日 出账日 抄表日 截止日 到期日 生效日 示数 类型 使用量 清洁费 支付时间 交易时间 转账时间 下单时间 付款时间 到账时间 创建时间 打印时间 列印时间 消费时间 就诊时间 看诊时间 预约时间 营业时间 地址 住址 备注 说明 车型 单位 部门 科别 科室".split(" "),
);

/** The title of a box or of a column, or several of them: 「部門」, 「申請人簽署 Signature」, 「项目名称 规格型号 单位 数量 单价」. */
export function isBoxTitle(text: string): boolean {
  if (isLabelText(text, BOXES)) return hasCjk(text) || !/\d/.test(text);
  const key = lettersKey(text.replace(/\([^()]*\)|（[^（）]*）/g, " "));
  return !/\d/.test(text) && /[\u4e00-\u9fff]/.test(key) && endingOf(BOX_ENDS, key.replace(/[a-z]+/g, ""), 14) !== undefined;
}

/** A label that asks for the name of a firm or an office: 「名称：示例有限公司」, 「收款单位（盖章）：…」, "Provider: Lakeside Family Medicine" … */
const ASKS_FOR_FIRM =
  /^(?:.*(?:名称|全称)|称|店名|校名|商号|(?:公司|企业|单位|机构|商户|商家|商店|店铺|门店|医院|诊所|学校|药房)|(?:收款|开票|出具)单位|收款方|(?:销售|卖|销|供)方|出卖人|营业人|company|company name|business name|shop|store|merchant|clinic|hospital|facility|provider|school|organi[sz]ation|firma|raison sociale|razon social|ragione sociale)$/;
/** … and one that asks for that of the other side. */
const OF_CUSTOMER = /^(?:[购买甲]|客户|顾客|[账户]|用户|住户|会员|收货|抬头|发票抬头|申请|委托|投保|被保|要保|付款|缴款|寄件|收件|联[络系]|开户|商品|货|产品|项目|品|服务)/;
/** 「收款方 李四」: payment apps set the title and the name apart, without a colon. */
const PAID_TO = /^(?:收款(?:方|单位)(?:全称|名称)?|商[户家](?:全称|名称)|销售方|开票单位)\s+(?=\S{2})/;
/** 「桌號：12」, 「幣種：人民幣」, "Server: Dana": a box and what is written in it. */
const FILLED = /^([^:：]{1,28}?)\s*[:：]\s*\S/;

/** "Page 1", "Table 12", "Zimmer 305", "Net 30". ("Studio 54" and "Company 3" are firms.) */
const NUMBERED = /^(?:page|net|part|section|line|item|address|table|room|check|order|ticket|seat|guests?|gate|lane|pump|pos|shift|trans?|transaction|auth|ref|reg|register|till|terminal|invoice|receipt|bill|statement|seite|blatt|feuille|hoja|foglio|folha|tisch|zimmer|kasse|pagina|mesa|habitacion|caja|chambre|caisse|tavolo|cassa|camera)\s*(?:no\.?|nr\.?|n[°º]|#)?\s*:?\s*\d+(?:\s*(?:of|von|de|di|sur|\/)\s*\d+)?$/;

/** A sum and nothing else but what it is called: "Total $25.00", 「合計新臺幣 參仟壹佰伍拾元整」. */
function isSum(text: string): boolean {
  let rest = "";
  let from = 0;
  for (const m of [...findMoney(text).filter((x) => x.explicit || x.decimals === 2), ...findAmountWords(text)].sort((a, b) => a.start - b.start)) {
    if (m.start < from) continue;
    rest += `${text.slice(from, m.start)} `;
    from = m.end;
  }
  rest += text.slice(from);
  return from > 0 && (lettersKey(rest) === "" || isLabelText(rest, BOXES));
}

/** A firm's form and no firm: 「有限公司」, "Co., Ltd." */
const FORM_ALONE = /^(?:股份|有限|责任|合伙|公司|集团|株式会社|合同会社|有限会社|주식회사|유한회사|incorporated|inc|llc|llp|ltd|limited|corporation|corp|company|co|gmbh|mbh|ag|kg|sarl|sas|spa|srl|plc|pty)+$/;

const CJK_ADDRESS = /^(?:[a-z\d]{1,3}(?:栋|座|区|幢))?\d{1,3}(?:楼|f|层)(?:之\d+|\d+室)?$|(?:[市县区乡镇村里路街道巷弄段]|[都道府県]\S*[市区町村])\S{0,14}?[\d一二三四五六七八九十]+(?:[-之]\d+){0,3}\s*(?:号|弄|楼|室|f|番地|号室|栋|単元|单元)\s*(?:[-之]?\s*\d+\s*(?:楼|室|f)?)*$|^[\u4e00-\u9fff]{2,4}[都道府県]\S*[市区町村]\S*\d+(?:-\d+){1,3}(?:\s*\S{0,10})?$/;
const TOWN = /^[a-z][a-z .'’-]*[,.]?\s+[a-z]{2}\s+\d{5}(?:-\d{4})?$/;
const LATIN_ADDRESS = [
  /^\d{1,5}[a-z]?,?\s+(?:[a-z0-9.'’-]+\s+){0,4}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|highway|hwy|parkway|pkwy|court|terrace)\b\.?(?:[\s,].*)?$/,
  /^(?:flat|unit|suite|apt|apartment|room|rm|shop)\s*\.?\s*#?[a-z]{0,2}\d+[a-z]?\s*[,.]\s*\S/,
  /^[a-z].*\s\d{1,4}\s?[a-z]?\s*[,.]?\s+\d{5}\s+[a-z][a-z .'’-]+$/,
  /^[a-z][a-z.\- ]*(?:strasse|straße|str\.|weg|platz|allee|gasse|damm|ufer)\s+\d{1,4}\s?[a-z]?(?:\s*[,·].*)?$/,
  /^\d{1,4}(?:\s?(?:bis|ter))?,?\s+(?:rue|avenue|boulevard|bd|chemin|quai|impasse|allee)\s+\S/,
  /^\d{5}\s+[a-z][a-z .'’-]+$/,
];
/** 「第一条」, 「第三章 …」, 「第二联」: a heading of a contract, a book or a set of forms. (「第一銀行」 is a firm.) */
const HEADING = /^第[一二三四五六七八九十百\d]{1,4}(?:条|章|节|项|款|页|课|单元|部分|联|题)(?=$|[\s、:.(,])/;
const DATE_ALONE = /^(?:(?:中华)?民国|公元|令和|平成|昭和)?\d{1,4}年(?:度|分|\d{1,2}月(?:份|分|\d{1,2}日)?)?$/;
const SENTENCE = /^(?:您|兹|请|凭|以上|以下|下记|上记)/;
/** 「負責人陳阿芳 統編00021461」: whatever follows, the line does not begin with a name. */
const ABOUT = /^(?:负责人|退[货換换]|换货|统编|统一编号|统一社会信用代码|纳税人识别号|税籍编号|(?:电话|传真)(?=$|[\s\d(+])|地址(?=$|\s|\S{0,8}[省市县区乡镇村路街道])|营业时间|服务专线|客服|网址|邮箱|电邮|交\s?来(?=$|\s|现金|人民币|[房货押定学])|(?:レジ|担当)\s?[\d:])/;
/** "For", "Votre", "Due upon", "on this 22nd day of May": pieces of a sentence. */
const PIECE = /^(?:(?:for|on|from|to|by|at|in|of|and|or|with|the|your|our|due|upon|has|have|is|was|are|votre|notre|vos|le|la|les|de|du|des|et|pour|ihre?|unsere?|der|die|das|und|von|vom|fur|su|sus|el|los|las|para|il|lo|gli|di|per|seu|sua)(?:\s+|$))+$|^(?:on this|as of|in recognition|titulaire|kontoinhaber|intestatario|ssn|attn|dear (?:sirs?|madam|mrs?|ms|dr|valued|customer|guest|member|client|parents?|student|patient|colleagues?|friends?)|sehr geehrte|chere?|estimad[oa])\b/;
/** "Hi Jane, here's your bill", "Dec 4 - Jan 3 charges", "Balance on October 1", "Payment PayPal": the beginning of a sentence, a time, a payment. */
const SAID = /^(?:hi|hello|hey|dear|hallo|lieber?|bonjour|hola|ciao)\s+[^,!]{1,40}(?:[,!]\s|[,!:]$)|^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?\s*(?:[-–]|to|through)\s|^balance\s+(?:on|at|as of|from|forward)\b|^policy effective\b|^(?:payment|paid)\s+(?:(?:method|with|by)\s+)?(?:paypal|visa|master\s?card|amex|american express|discover|apple pay|google pay|cash|check|credit card|debit card)\b/;
/** "Facture n° F2026-0417", "Rechnung vom 03.12.2026": a title, and its number or its day. */
const NUMBER_BEHIND = /\s*(?:(?:n[°ºo]\.?|n\.\s?[°ºo]?|nr\.?|num\.|№|#)\s*(?:[a-z]{0,4}[-/]?|[a-z]{1,3}\s)|\s(?:[a-z]{1,3}\s)?)\d[\w/.-]*$/;

/** The name without what is only about it: the label in front of it, the words of the stamp and what the paper is behind it. */
export function bareName(text: string): string {
  const whole = squash(text);
  if (hasOtherLetters(whole)) return withoutPaperTitle(whole);
  const f = hanKey(fold1to1(whole));
  const label = FILLED.exec(f);
  const head = label?.[1]!.replace(/\([^()]*\)|(?<=[^a-z])\s+(?=[^a-z])/g, "").trim();
  const named = head !== undefined && ASKS_FOR_FIRM.test(head) && !OF_CUSTOMER.test(head);
  return squash(withoutPaperTitle(withoutStampWords(whole.slice(named ? label![0].length - 1 : (PAID_TO.exec(f)?.[0].length ?? 0)))));
}

/** Surely no name of a shop, a firm, an office or a person, nor one with something beside it as in 「晴光診所 初診病歷表」. */
export function isNobody(text: string): boolean {
  const t = bareName(text);
  if (hasOtherLetters(t)) return isLabelText(t);
  const key = lettersKey(t);
  const digits = t.replace(/\D/g, "").length;
  // One letter that a bad picture left of a line, or a piece of a label: 「名」. ("3M" is a firm.)
  if (key.length + digits < 2 || key.length === 0) return true;
  if (/^[（(][^（）()]*[)）]$/.test(t)) return true;
  if (isStampText(t) || (digits === 0 && FORM_ALONE.test(key)) || isBoxTitle(t)) return true;
  const f = hanKey(fold1to1(t));
  const box = FILLED.exec(f);
  if (box && (isBoxTitle(box[1]!) || /^[\u4e00-\u9fff]{1,8}$/.test(box[1]!))) return true;
  if ((digits > 3 && digits > key.length) || /^[x*•●#\s-]{3,}\d+$/.test(f) || DATE_ALONE.test(f.replace(/\s/g, ""))) return true;
  if (/[\d佰仟拾]/.test(f) && (NUMBERED.test(f) || isSum(t))) return true;
  if (hasCjk(t)) {
    // 「發票號碼 AB-12345678」, 「桌號12」
    const bare = f.replace(/(?:[a-z]{0,4}[-/])?\d[\w/.-]*/g, " ");
    return isPaperTitle(t) || ABOUT.test(f) || HEADING.test(f) || (bare !== f && isBoxTitle(bare)) || CJK_ADDRESS.test(f.replace(/\s+/g, "")) || (key.length >= 8 && (/[。;!?]|,\S{4}/.test(f) || SENTENCE.test(f)));
  }
  // In "Denver, CO 80202" stands no "Co.".
  if (PIECE.test(f) || SAID.test(f) || /^d['’]\p{Ll}/u.test(t) || TOWN.test(f)) return true;
  // ("Avis" and "Bills" are firms, and titles in French and English.)
  return !COMPANY_SUFFIX.test(f) && (/^(?:\S+\s+){7,}\S+[.!?]$/.test(f) || (/\s/.test(t) && isPaperTitle(t.slice(0, NUMBER_BEHIND.exec(f)?.index))) || LATIN_ADDRESS.some((re) => re.test(f)));
}
