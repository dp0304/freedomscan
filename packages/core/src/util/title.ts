/** What papers call themselves. A title is not the name of whoever sent it, and it often stands right behind that name. */
import { hanKey } from "./hanfold.ts";
import { fold1to1, hasCjk, squash } from "./text.ts";
import { bareText, hasOtherLetters, ownLetters, scriptOfWord } from "../scripts/letters.ts";
import { COMPANY, PAPER } from "../scripts/words.ts";

/** Endings of a title in Chinese, Japanese and Korean, in either way of writing: 「繳費通知單」, 「產品保固卡」, 「ご利用明細書」. */
const CJK_TITLES: ReadonlySet<string> = new Set(
  `帳單 通知單 通知書 通知 催繳單 催款單 繳費單 繳款書 繳款單 收費單 請款單 報價單 報價表 估價單 出貨單 送貨單 對帳單 結帳單 結算單 結單 對數單 電費單 水費單 糧單 薪資單 工资单 工资条 稅單 罰單
收據 領據 單據 發票 證明聯 收執聯 存根聯 聯單 憑單 憑證 憑條 小票 票據 回單 回執 回執單 簽帳單 刷卡單 匯款單 存款單 取款單 提款單 收款單 付款單 押金單 報銷單 借款單 借據 借條 欠條 明細 明細表 明細書 清單 價目表 報表 預算表 統計表 一覽表 損益表 資產負債表 盤點表
訂單 訂購單 採購單 申請單 簽收單 驗收單 入庫單 出庫單 提貨單 取貨單 銷貨單 銷售單 運單 快遞單 工單 維修單 預約單 保固卡 保固書 保固單 保修卡 保修單 保證書 保證卡 保養證 保養卡 合格證 說明書
合約 合約書 合同 合同書 契約 契約書 租約 協議書 意向書 建議書 計劃書 計畫書 企劃書 預算書 標書 切結書 委託書 授權書 承諾書 聲明書 同意書 保單 保險單 證明 證明書 證書 獎狀 聘書 推薦信 推薦函 介紹信 邀請函 辭職信
申請書 申請表 申報單 報關單 申明卡 登記表 登記證 資料表 報名表 履歷表 簽到表 簽到單 评分表 評量表 評估表 檢查表 檢核表 進度表 記錄表 紀錄表 調查表 問卷 請假單 考勤表 名單 日程表 行程表 行程單 時刻表 課程表 課表 班表 通訊錄 會議紀錄 會議記錄 會議記録 紀要 簽呈 公告 通告 須知 簡章 報告 報告書 报告单 成績單 成績表 學習單 試卷 考卷 准考證
診斷書 藥袋 藥單 處方 處方箋 処方箋 處方單 醫囑單 病歷 病歷表 病歷卡 病歷摘要 出院摘要 出院小結 掛號單 掛號證 初診單 就診單 就診卡 診療卡 導診單 批價單 轉診單 轉介單 問診單 問診表 檢查單 檢驗單 化驗單 體檢表 疫苗接種紀錄 疫苗接种记录
醫療卡 保險卡 健保卡 社保卡 會員卡 會員證 貴賓卡 學生證 工作證 借書證 通行證 身分證 身份證 居留證 護照 駕照 駕駛執照 驾驶证 行照 行驶证 執照 許可證 戶口名簿 戶口簿 戶口本 結婚證 房產證 產權證 存摺 登機證 登机牌 車票 門票 入場券
領収書 領収証 請求書 納品書 見積書 注文書 発注書 受領書 検収書 納付書 払込票 払込取扱票 源泉徴収票 お客様控 お客様控え レシート お知らせ ご案内 通帳 保険証 保険証券 会員証 申込書 届出書 受付票 予約票 欠勤届 休暇届 転居届 転入届 転出届 異動届 退職届 出生届 婚姻届 履歴書 問診票 予診票 診察券 診療明細書 処方せん お薬手帳 アンケート
영수증 청구서 고지서 명세서 계산서 견적서 주문서 거래내역 내역서 입금증 보험증권 계약서 위임장 동의서 증명서 보증서 확인서 확인증 신청서 신고서 지원서 이력서 접수증 통지서 안내서 안내문 설명서 보고서 설문지 처방전 문진표 진단서 소견서 결과지 성적표 시간표 졸업장 임명장 위촉장 초대장 신분증 면허증 등록증 허가증
매출전표 전표 조회서 등본 초본 증권 매매계약서 납부서 지급명세서 급여명세 거래명세표 수료증 자격증 상장 표창장 감사장 이체확인증 요금표 안내 통지 공고 공문 견적 청구 사전통지서 독촉장 확인원 증명원 차용증 각서 합의서 협약서`
    .split(/\s+/)
    .map(hanKey),
);
const ONLY_CJK = /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,20}$/;

/** The longest of the words that `key` (as `hanKey` writes it) ends with, with at most `before` characters in front of it. Quicker than a pattern of all of them. */
export function endingOf(words: { has(word: string): boolean }, key: string, before: number): string | undefined {
  for (let at = Math.max(0, key.length - 9); at <= before && at < key.length; at++) if (words.has(key.slice(at))) return key.slice(at);
  return undefined;
}
/** What is Chinese, Japanese or Korean in a line that may say it in English once more: 「轉診單 Referral」. */
export const cjkLetters = (folded: string): string => folded.replace(/[^\p{L}]+|[a-z]+/gu, "");
const isCjkTitle = (letters: string): boolean => ONLY_CJK.test(letters) && endingOf(CJK_TITLES, hanKey(letters), 12) !== undefined;

const TITLE =
  /^(?:statements?|proof|invoices?|bills?|receipts?|certificates?|warranty|guarantee|card|contract|agreement|notice|form|report|quote|quotation|estimate|policy|declarations?|stub|slip|payslip|paystub|summary|confirmation|results?|records?|explanation|application|questionnaire|prescription|referral|voucher|folio|checklist|waiver|sheet|list|licen[sc]e|permit|rechnung|gutschrift|quittung|beleg|kassenbon|kassenbeleg|mahnung|kontoauszug|abrechnung|lieferschein|angebot|vertrag|mietvertrag|bescheinigung|garantieschein|(?:entgelt|gehalts|lohn|verdienst|strom|gas|wasser|neben)?(?:kosten)?abrechnung|abschlagsrechnung|stromrechnung|gasrechnung|facture|recu|ticket|releve|contrat|bail|attestation|devis|avis|bulletin|fiche|factura|recibo|contrato|fattura|ricevuta|scontrino|contratto|fatura)$/;
/** The same in Spanish, Portuguese and Italian, where more words stand between: "Factura de electricidad", "Demonstrativo de Pagamento de Salário", "Bolletta dell'energia elettrica". */
const ROMANCE_TITLE =
  /^(?:extracto|estado|nomina|poliza|certificado|certificacion|informe|albaran|presupuesto|justificante|comprobante|notificacion|permiso|licencia|receta|resguardo|constancia|acta|solicitud|formulario|recibo|factura|contrato|declaracion|extrato|conta|apolice|atestado|declaracao|comprovante|comprovativo|orcamento|boleto|demonstrativo|holerite|contracheque|guia|certidao|receita|requerimento|cupom|fatura|bolletta|estratto|cedolino|polizza|certificato|certificazione|referto|preventivo|avviso|busta|patente|tessera|ricetta|modulo|fattura|ricevuta|scontrino|contratto|attestato|verbale|bollettino|diploma|receituario|convocatoria|circular|circolare|comunicado|comunicazione|citacion|impuesto|imposto|tassa|tasa|quietanza|quitacao)$/;
const ROMANCE_BESIDE =
  /^(?:de|del|la|las|los|el|do|da|dos|das|di|dei|della|dell|dello|delle|il|a|al|ao|ad|e|y|en|em|in|no|na|por|per|para|tu|su|sua|sue|seu|vostra|mi|electricidad|luz|gas|gaz|agua|energia|electrica|eletrica|elettrica|eletricidade|telefono|telefone|telefonica|telefonia|movil|internet|acqua|idrico|servicio|servicios|servizio|servizi|publicos|suministro|cuenta|corriente|corrente|conto|ordem|empadronamiento|residencia|residenza|nascita|nacimiento|nascimento|vivienda|arrendamiento|arrendamento|alquiler|locacao|locazione|affitto|habitacao|abitativo|uso|trabajo|trabalho|lavoro|temporal|temporaneo|indefinido|determinato|indeterminato|termo|certo|simplificada|electronica|eletronica|elettronica|fiscal|fiscale|commerciale|medico|medica|clinico|clinica|urgencias|alta|hogar|casa|auto|automovel|automovil|coche|vida|salud|saude|seguro|seguros|assicurazione|paga|pago|pagos|pagamento|pagamentos|salario|salarios|salariale|vencimento|vencimentos|rendimentos|retenciones|ingresos|impuestos|imposto|renda|renta|irpf|iva|individual|justificativo|mensal|mensual|mensile|nomina|consumo|consumi|parcelas|agosto|enero|febrero|marzo|abril|aprile|maggio|mayo|maio|junio|junho|giugno|julio|julho|luglio|septiembre|setembro|settembre|octubre|outubro|ottobre|noviembre|novembro|novembre|diciembre|dezembro|dicembre|janeiro|fevereiro|marco|gennaio|febbraio|resumen|resumo|riepilogo|tarjeta|cartao|carta|credito|debito|bancario|bancaria|combinado|unico|unica|proforma|studenti|studio|frequenza|partecipazione|participacion|participacao|conclusao|curso|corso|radiologia|laboratorio|analisis|analises|analisi|multa|denuncia|r|c|rc|rca|or|ordinaria|rectificativa|original|duplicado|copia|cliente|n|num|numero|pix|transferencia|bonifico|natural|naturale|aluguel|aluguer|canone|sobre|sui|sugli|bienes|inmuebles|imoveis|municipal|municipale|comunale|predial|vehiculos|veiculos|circulacao|circulacion|rifiuti|automobilistica|scadenza|cobranca|matricula|frequencia|presenza|presenca|empresa|estudios|estudos|asistencia|privada|familia|famiglia|fibra|formacao|formacion|formazione|profissional|profesional|professionale|junta|general|extraordinaria|assemblea|propietarios|condominiale|genitori|informativa|personal|personale)$/;

const BESIDE_TITLE =
  /^(?:your|my|monthly|annual|quarterly|customer|official|sales|cash|tax|credit|card|account|billing|bank|electric|electricity|energy|gas|water|utility|internet|phone|telephone|wireless|service|services|insurance|medical|pay|payment|earnings|lease|rental|purchase|order|limited|product|commercial|pro|forma|proforma|final|copy|duplicate|original|summary|of|and|the|for|de|du|la|le|no|nr|number|period|date|vat|simplified|detailed|statement|store|patient|itemi[sz]ed|laboratory|lab|test|blood|visit|immuni[sz]ation|vaccination|benefits|employee|new|guest|group|personal|registration|intake|admissions?|enroll?ment|membership|member|library|permission|consent|opening|history|health|claim|authori[sz]ation|travel|expense|reimbursement|leave|request|incident|feedback|emergency|contact|deposit|work|packing|delivery|loan|job|employment|student|rewards|gift|donation|training|address|residency|income|driver'?s?|learner'?s|driving|parking|residence|price|after|business|marriage|birth|death|completion|achievement|attendance|appreciation|participation|prescription|release|information|liability|auto|automobile|motor|vehicle|home|homeowners?|renters?|dental|vision|proof|identification|id|to|votre|notre|electricite|d'electricite|d'eau|d'energie|eau|gaz|mensuelle?|compte|simplifiee|simplificada|semplificata|electronica|elettronica|paie|salaire|impot|impots|paiement|zum|vom|fur|uber|ihre?|dated|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|may|june|july|august|september|october|november|december|januar|februar|marz|mai|juni|juli|oktober|dezember|janvier|fevrier|mars|avril|juin|juillet|aout|septembre|octobre|novembre|decembre)$/;

/** "Purchase Order" is a title, "Law & Order" is none. */
const isTitleWord = (w: string, before = ""): boolean => TITLE.test(w) || (w === "order" && /^(?:purchase|work|delivery|repair|sales|service|money)$/.test(before));
/** Of the words beside a title, the ones that belong to the name in front of the title as a rule: "Acme Insurance | Card", "City Water | Bill", "Lily May | Invoice". */
const OF_NAME =
  /^(?:bank|electric|electricity|energy|gas|water|utility|internet|phone|telephone|wireless|services?|insurance|medical|lease|rental|commercial|store|laboratory|lab|travel|loan|job|student|group|library|auto|automobile|motor|vehicle|home|homeowners?|dental|vision|health|training|work|pro|april|may|june|august|mars|avril|mai|juni|juli)$/;
/** No title begins with one of these, and no name ends with it. */
const BETWEEN = /^(?:of|and|the|for|to|de|du|la|le|no|nr|zum|vom|fur|uber|d)$/;

const STATE = /^(?:state of )?(?:alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new (?:hampshire|jersey|mexico|york)|(?:north|south) (?:carolina|dakota)|ohio|oklahoma|oregon|pennsylvania|rhode island|tennessee|texas|utah|vermont|(?:west )?virginia|washington|wisconsin|wyoming) (?=\S+ \S)/;

/** The line is a title and nothing else: "Monthly Statement", 「信用卡帳單」, "Texas Liability Insurance Card". */
export function isPaperTitle(text: string): boolean {
  const t = squash(fold1to1(text).replace(/\([^()]*\)|（[^（）]*）/g, " "));
  if (!t) return false;
  if (hasOtherLetters(t)) return isOtherTitle(t);
  if (hasCjk(t)) return isCjkTitle(cjkLetters(t));
  const words = t.replace(STATE, "").replace(/’/g, "'").split(/[^a-z']+/).filter(Boolean);
  if (words.length > 0 && words.length <= 6 && words.some((w, i) => isTitleWord(w, words[i - 1])) && words.every((w) => TITLE.test(w) || BESIDE_TITLE.test(w))) return true;
  // "Factura de electricidad", "Conta de Energia Elétrica": it begins with what it is.
  const own = t.replace(/[’']/g, " ").split(/[^a-z]+/).filter(Boolean);
  return own.length > 1 && own.length <= 9 && ROMANCE_TITLE.test(own[own[0] === "tu" || own[0] === "la" || own[0] === "il" || own[0] === "a" ? 1 : 0] ?? "") && own.every((w) => ROMANCE_TITLE.test(w) || ROMANCE_BESIDE.test(w));
}

/** "СЧЕТ НА ОПЛАТУ № 417", "Λογαριασμός ηλεκτρικού ρεύματος", "فاتورة استهلاك الكهرباء", "बिजली बिल": it begins with what the paper is, or ends with it in Hindi. */
function isOtherTitle(t: string): boolean {
  const bare = bareText(ownLetters(t, scriptOfWord(t)));
  const at = PAPER.at(bare);
  // "گواهی شرکت در کارگاه": in front of "in" the Persian word for a company means taking part.
  const firm = COMPANY.at(bare);
  if (!at || /[«»"“”„]/.test(t) || t.length > 80 || (firm && !/^\s+در\s/.test(t.slice(firm.end)))) return false;
  const [before, after] = [t.slice(0, at.start), t.slice(at.end)].map((x) => x.replace(/[^\p{L}\p{M}]+/gu, " ").trim());
  // "Facture فاتورة": in two languages.
  return before === "" || (!hasOtherLetters(before!) && after === "" && isPaperTitle(before!)) || (bare!.script === "deva" && after === "");
}

/** Where the name of a firm, an office, a school or a clinic can end. Those of one character stand inside other words, too: 「處方箋」, 「局部」. */
const FIRM_END =
  /公司|集團|集团|銀行|银行|信用社|合作社|農會|农会|分行|支行|分局|政府|公所|中心|醫院|医院|病院|分院|診所|诊所|醫務所|医务所|衛生所|卫生所|衛生站|卫生站|門診部|门诊部|藥局|药局|薬局|藥房|药房|藥店|药店|大學|大学|學院|学院|學校|学校|中學|中学|小學|小学|高中|國中|国中|國小|国小|幼兒園|幼儿园|幼稚園|托兒所|補習班|补习班|圖書館|图书馆|博物館|博物馆|體育館|体育馆|協會|协会|學會|学会|商會|商会|工會|工会|基金會|基金会|委員會|委员会|管委會|事務所|事务所|研究院|研究所|出版社|旅行社|工作室|俱樂部|俱乐部|商行|商店|超市|書店|书店|飯店|饭店|酒店|旅館|旅馆|餐廳|餐厅|門市部|门市部|營業部|营业部|經營部|经营部|麵館|面馆|咖啡館|咖啡馆|照相館|照相馆|美術館|美术馆|紀念館|纪念馆|(?:水電|水电|電器|电器|五金|機車|汽車|茶|鐘錶|眼鏡|通訊|家具|傢俱|建材|貿易)行(?![車车駛驶照程])|(?<=[\u4e00-\u9fff]{2})(?<![開开閉闭歇停到進进來来離离退入分總总網网商門门本盟鎖锁體体])店(?![員员長长名章舖铺主家面慶庆內内])|會社|会社|クリニック|歯科|医院|役所|役場|병원|의원|은행|학교|회사|센터|약국|협회|[處处](?![分方理置罰罚境於于])|局(?![部限勢])|署(?!名)|[廳厅]/g;
/** In Latin letters. */
const LATIN_FIRM_END =
  /\b(?:clinic|hospital|surgery|dental|dentistry|pharmacy|bank|credit union|school|college|university|institute|academy|kindergarten|library|museum|church|club|gym|center|centre|association|society|foundation|council|department|office|agency|hotel|inn|company|corporation|incorporated|limited|inc|llc|llp|ltd|corp|co|gmbh|plc|group)\b\.?/gi;

const LATIN_FIRM_WORD = new RegExp(`^(?:${LATIN_FIRM_END.source})$`, "i");
const COMPANY_FORM = /^(?:company|corporation|incorporated|limited|inc|llc|llp|ltd|corp|co|gmbh|plc)\b/i;

/** "示範大學附設醫院 掛號單": the name ends where the last of these words does, if only a title is left behind it. */
function endOfFirm(t: string): number {
  let end = -1;
  for (const m of t.matchAll(FIRM_END)) {
    const at = m.index + m[0].length;
    const rest = /^[\s·|\-–—]*(\S.{1,14})$/.exec(t.slice(at))?.[1];
    if (m.index === 0 || m.index > 40 || !rest || !isPaperTitle(rest)) continue;
    // A single character counts at the end of a word only, or when nothing before it was one: 「稅捐稽徵處繳款書」.
    if (m[0].length > 1 || end < 0 || /^\s/.test(t.slice(at))) end = at;
  }
  if (end > 0 || hasCjk(t)) return end;
  for (const m of t.matchAll(LATIN_FIRM_END)) {
    const at = m.index + m[0].length;
    if (m.index === 0 || !/^[\s,·|:\-–—]+\S/.test(t.slice(at)) || !isPaperTitle(t.slice(at))) continue;
    end = at;
    // "Lakeside Dental Group Invoice" goes on, "Springfield Public Library Library Card Application" and "Sample Company Group Policy" don't.
    const next = /^\s+(\w+)/.exec(t.slice(at))?.[1] ?? "";
    if (COMPANY_FORM.test(m[0]) || next.toLowerCase() === m[0].toLowerCase() || !LATIN_FIRM_WORD.test(next)) break;
  }
  return end;
}

/** Where the title begins behind a name in Latin letters: "Lakeside Family Medicine | New Patient Form". -1 when there is none. */
function titleBehind(t: string): number {
  const places = [...t.matchAll(/[\p{L}\p{M}'’&]+/gu)];
  const words = places.map((m) => fold1to1(m[0]).replace(/’/g, "'"));
  let at = -1;
  for (let i = words.length - 1; i > 0; i--) {
    const w = words[i]!;
    const title = isTitleWord(w, words[i - 1]);
    if (!title && (!BESIDE_TITLE.test(w) || (at >= 0 && OF_NAME.test(w)))) break;
    // "Packing List" and "Medical Records", but not "Angie's List" and "Blue Door Records".
    if (at < 0 && /^(?:records|list)$/.test(w) && !BESIDE_TITLE.test(words[i - 1]!)) break;
    if (w === "order" && title && i > 1) i--;
    if (title || (at >= 0 && !BETWEEN.test(w))) at = places[i]!.index;
  }
  return at;
}

/** "ООО «Свет» — счет за ноябрь" → "ООО «Свет»". */
function withoutOtherTitle(t: string): string {
  const parts = t.split(/\s+[-–—|·•]\s+/);
  const names = parts.filter((x) => !isPaperTitle(x));
  return names.length && names.length < parts.length ? names[0]! : t;
}

const FIRM_LAST = new RegExp(`(?:${FIRM_END.source})\\s*$`);
const LATIN_FIRM_LAST = new RegExp(`${LATIN_FIRM_END.source}\\s*$|\\b(?:university|college|school|institute|academy|museum|church|ministry|department|office|bureau|council|society|association|foundation|bank|city|county|state) of \\S`, "i");
/** A line that is the name of an office, a school, a club … and nothing else: its last word says so, in one language or in two (「示範社區中心 Demo Community Centre」). */
export function isFirmLine(text: string): boolean {
  const t = squash(text);
  if (t.length < 4 || t.length > 70 || /[:：;；,，。!?！？@_]|\d{4}/.test(t) || isPaperTitle(t)) return false;
  const [, first = "", rest = ""] = /^([^A-Za-z]*)(.*)$/.exec(t)!;
  return hasCjk(first) ? FIRM_LAST.test(first) && (rest === "" || LATIN_FIRM_LAST.test(rest)) : LATIN_FIRM_LAST.test(t) && /\s/.test(t);
}

/** The clinic, the school, the bank … in front of what the paper is: 「晴光診所 初診病歷表」 → 「晴光診所」. Undefined when nothing says that it is one. */
export function firmBeforeTitle(text: string): string | undefined {
  const t = squash(text);
  const end = hasOtherLetters(t) ? 0 : endOfFirm(t);
  return end > 0 ? t.slice(0, end).trimEnd() : undefined;
}

/** "海島電力公司 繳費通知單" → "海島電力公司", "Acme Corp Invoice" → "Acme Corp". */
export function withoutPaperTitle(name: string): string {
  if (hasOtherLetters(name)) return withoutOtherTitle(squash(name));
  const t = squash(name.replace(/\s*[（(][^()（）]*[)）]\s*$/, (b) => (isPaperTitle(b.replace(/[（()）]/g, "")) ? "" : b)));
  // "Order Confirmation" is all title: "Order" is nobody.
  if (!hasCjk(t) && isPaperTitle(t)) return t;
  const firm = endOfFirm(t);
  if (firm > 0) return t.slice(0, firm).trimEnd();
  if (hasCjk(t)) {
    const cut = t.lastIndexOf(" ");
    return cut > 1 && isPaperTitle(t.slice(cut + 1)) ? t.slice(0, cut) : t;
  }
  const own = t.slice(0, Math.max(0, titleBehind(t))).replace(/[\s·|:,\-–—]+$/, "");
  return /[\p{L}\d].*[\p{L}\d]/u.test(own) && !isPaperTitle(own) ? own : t;
}
