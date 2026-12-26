/**
 * Keyword lexicon for document classification across the 10 locales (§4.3, App. A).
 * Weights: 3 = names the document type ("receipt", "領収書"), 2 = typical of the type,
 * 1 = weak hint shared with other types. Latin keywords match on word boundaries after accent
 * folding (so "reçu" also matches "recu"); CJK keywords match as substrings.
 */
import type { DocumentType } from "@freedomscan/schema";

export type Lexicon = Partial<Record<DocumentType, [string, number][]>>;

/** The titles of boxes: a paper that asks for the number of a passport is not a passport. */
export const FIELD_WORDS: readonly string[] = [
  "passport number", "passport no", "passport #", "passport or id", "passport / id", "id or passport", "copy of passport", "護照號碼", "護照號", "护照号码", "护照号", "護照影本", "旅券番号", "旅券の番号", "여권번호",
  "numero de pasaporte", "numero de passeport", "numero do passaporte", "numero passaporto", "reisepassnummer",
  "身分證字號", "身分證統一編號", "身分證號碼", "身分證號", "身分證影本", "身分證明文件", "身分證正本", "身分證件", "身份证号码", "身份证号", "身份证复印件", "身份证件", "身份证件类型", "居民身份证号码", "居民身份证号", "신분증 사본",
  "driver license number", "driver's license number", "driver's license no", "drivers license number", "駕照號碼", "驾驶证号", "免許証番号",
  "insurance certificate no", "certificate number", "certificate no", "contract number", "contract no", "合約編號", "合同编号", "合同号", "契約番号", "vertragsnummer", "numero de contrat", "numero de contrato", "vertragskonto",
  "invoice address", "請假期間", "health insurance number",
  "주민등록번호", "외국인등록번호", "운전면허번호", "건강보험증번호", "계약번호", "con dni", "dni no", "cartao de cidadao no", "titular do cartao de cidadao", "documento di identita", "documento d'identita", "documento de identidad no", "doc. identidade",
  // What is held back for the tax office stands on every payslip and on the invoices of people who work for themselves.
  "retencion irpf", "retencion de irpf", "retencao de irs", "retencao na fonte irs", "ritenute irpef", "ritenuta irpef", "irpef netta", "irpef lorda",
  // "… firman en prueba de conformidad", "Data esame": no pupil writes that.
  "en prueba de conformidad", "a prueba", "periodo de prueba", "periodo di prova", "data esame", "esame eseguito", "esame obiettivo", "esame nella norma", "esame radiologico", "data do exame", "data da prova",
];

/**
 * Titles that mean one kind of paper where no word of the list below stands in them, in either way of writing. They count only
 * as the heading (「晴光診所 轉診單」): in the text, or in a list of what to bring along, they say nothing about the paper.
 */
export const TITLE_KINDS: readonly (readonly [DocumentType, string, number?])[] = [
  ["medical_record", "病假證明 病假證明書 病假單 病假條 藥袋 藥單 醫囑單 掛號單 掛號證 初診單 就診單 就診卡 診療卡 導診單 轉診單 問診單 問診表 化驗單 體檢表 疫苗接種紀錄 疫苗接種記錄 疫苗接種卡 出院摘要 出院小結 問診票 予診票 診察券 診療明細書 処方せん 문진표 소견서 진료확인서 통원확인서 입원확인서 입퇴원확인서 수술확인서 진료의뢰서 검사결과지 건강진단서 예방접종증명서"],
  ["bill", "繳費單 繳款單 催款單 繳費通知單 繳款通知單 催繳通知單 払込票 払込取扱票 납부서 독촉장 납입고지서 사전통지서 과태료고지서"],
  ["receipt", "領據 收款單 付款證明 繳費證明 매출전표 입금증 이체확인증 송금확인증 납부확인증 주문서"],
  ["pay_stub", "糧單 薪資條 薪水條 임금명세서 급여내역서"],
  ["tax_form", "納稅證明 納稅證明書 完稅證明 完稅證明書"],
  // (A power of attorney and a sworn statement are `other` in every language.)
  ["contract", "借據 借條 欠條 意向書 覚書 차용증 각서 합의서 협약서"],
  ["lease", "월세계약서 전세계약서"],
  ["other", "위임장 견적서 이력서 안내문 초대장"],
  // Of everything: what the text says goes before it.
  ["certificate", "證明 證明書", 2.5],
  ["certificate", "執照 許可證 登記證 結婚證 房產證 產權證 聘書 졸업장 임명장 위촉장 허가증 사업자등록증 재직증명서 경력증명서 재학증명서 성적증명서 표창장 감사장 등록증 확인서"],
  ["id_card", "學生證 工作證 居留證 通行證 学生証 社員証 학생증 사원증 외국인등록증 청소년증"],
  ["insurance_card", "保險卡"],
  ["warranty", "保證書 保證卡"],
  ["notes", "會議紀錄 會議紀要 会議記録"],
  ["exam_paper", "練習卷 測試卷 模擬卷 答案卷 答題卡"],
  ["form", "基本資料表 個人資料表 病患資料表 患者資料表 客戶資料表 會員資料表 學生資料表 員工資料表 聯絡資料表 簽到表 簽到單 評估表 評量表 檢查表 檢核表 報銷單 欠勤届 休暇届 転居届 転入届 転出届 異動届 退職届 出生届 婚姻届 アンケート 설문지 신고서 지원서 동의서"],
];

export const CLASSIFY_LEXICON: Lexicon = {
  receipt: [
    // en
    ["receipt", 3], ["sales receipt", 3], ["cash receipt", 3], ["simplified tax invoice", 5], ["customer copy", 2], ["subtotal", 2], ["sub total", 2], ["sub-total", 2],
    ["change due", 2], ["change", 1], ["cash tendered", 2], ["tendered", 2], ["items sold", 3], ["number of items", 2], ["thank you for shopping", 3],
    ["thanks for shopping", 3], ["please come again", 2], ["cashier", 2], ["register", 1], ["store #", 2], ["store", 1], ["qty", 1],
    ["pump", 2], ["gallons", 2], ["price/gal", 3], ["price per gallon", 3], ["unleaded", 2], ["fuel sale", 3], ["come again", 2], ["customer receipt", 3], ["tran#", 1.5], ["trans #", 1.5], ["check #", 1], ["dine in", 2], ["take out", 1.5],
    ["approved", 1], ["auth code", 2], ["chip read", 2], ["visa", 1], ["mastercard", 1], ["debit", 1], ["member", 1], ["instant savings", 2],
    ["you saved", 2], ["return policy", 2], ["refund", 1], ["tip", 1], ["gratuity", 2], ["server", 1], ["table", 1],
    // zh
    ["收據", 3], ["收据", 3], ["收銀", 2], ["收银", 2], ["統一發票", 3], ["电子发票证明", 3], ["電子發票證明聯", 3], ["發票", 1.5],
    ["小計", 2], ["小计", 2], ["合計", 1.5], ["合计", 1.5], ["總計", 1.5], ["总计", 1.5], ["找零", 2], ["找贖", 2], ["實收", 2], ["实收", 2],
    ["謝謝光臨", 3], ["谢谢惠顾", 3], ["歡迎再度光臨", 3], ["欢迎再次光临", 3], ["收銀員", 2], ["收银员", 2], ["交易時間", 2], ["交易时间", 2],
    ["門市", 1], ["门店", 1], ["購物", 1], ["隨機碼", 3], ["賣方", 1], ["銷售單", 2], ["小票", 3], ["购物小票", 3], ["小票号", 2], ["结账单", 4], ["結帳單", 4], ["结账时间", 2], ["桌號", 2], ["桌号", 2], ["菜品", 2], ["餐具费", 2], ["服務費", 1], ["消费合计", 2],
    ["今收到", 3], ["兹收到", 3], ["茲收到", 3], ["收條", 4], ["收条", 4], ["收款人", 1.5], ["收款单位", 1.5], ["交来", 1.5], ["交來", 1.5],
    ["支付成功", 4], ["付款成功", 4], ["转账成功", 4], ["轉帳成功", 4], ["交易成功", 3], ["交易单号", 3], ["商户单号", 3], ["商户全称", 3], ["支付时间", 2], ["支付方式", 2], ["账单详情", 4], ["payment successful", 3], ["you paid", 3], ["order confirmation", 2],
    // ja
    ["領収書", 3], ["領収証", 3], ["領收書", 3], ["レシート", 3], ["お預り", 3], ["お預かり", 3], ["お釣り", 3], ["おつり", 3], ["釣銭", 3],
    ["お買上", 2], ["お買い上げ", 2], ["上記正に領収", 3], ["但し", 2], ["税込", 1], ["内税", 1], ["点数", 1], ["レジ", 2],
    // ko
    ["영수증", 3], ["소계", 2], ["합계", 1.5], ["받을금액", 2], ["받은금액", 2], ["거스름돈", 3], ["카드승인", 2], ["감사합니다", 1],
    // es / pt
    ["recibo", 3], ["ticket de compra", 3], ["ticket de venta", 3], ["cambio", 1], ["efectivo", 1],
    ["gracias por su compra", 3], ["gracias por su visita", 3], ["comprovante", 2], ["troco", 2], ["obrigado pela preferencia", 3],
    // fr
    ["ticket de caisse", 3], ["recu", 3], ["sous-total", 2], ["sous total", 2], ["rendu", 2], ["especes", 1], ["merci de votre visite", 3], ["a bientot", 1],
    // de
    ["quittung", 3], ["kassenbon", 3], ["kassenbeleg", 3], ["kassenzettel", 3], ["zwischensumme", 2], ["ruckgeld", 3], ["gegeben", 2],
    ["vielen dank fur ihren einkauf", 3], ["bar", 0.5], ["ec-karte", 2], ["girocard", 2],
    // it
    ["scontrino", 3], ["ricevuta", 3], ["subtotale", 2], ["contanti", 1], ["resto", 2], ["grazie e arrivederci", 3],
    // ko
    ["매출전표", 5], ["현금영수증", 4], ["간이영수증", 4], ["과세물품가액", 3], ["면세물품가액", 3], ["과세물품", 2], ["가맹점", 2], ["승인금액", 2], ["신용승인", 3], ["일시불", 2], ["판매금액", 1.5], ["봉사료", 2], ["거래유형", 2], ["교환/환불", 2], ["또 오세요", 3], ["진료비 계산서", 5], ["약제비 계산서", 5], ["이체확인증", 4], ["받는분", 2], ["월세 영수증", 7], ["임대료 영수증", 7], ["진료비 영수증", 5], ["기부금 영수증", 5], ["수납금액", 3], ["정히 영수", 4], ["카카오페이", 2], ["네이버페이", 2], ["삼성페이", 2], ["토스페이", 2], ["주문번호", 1], ["매장", 1], ["결제수단", 1.5], ["출차", 2], ["입차", 1], ["주차요금", 2], ["택시", 2], ["승차", 1], ["하차", 1], ["주행거리", 1], ["구매영수증", 4],
    // es
    ["factura simplificada", 6], ["nota de venta", 4], ["comprobante de pago", 4], ["justificante de pago", 4], ["transferencia realizada", 4], ["copia para el cliente", 3], ["copia cliente", 3], ["surtidor", 3], ["precio/litro", 3], ["mesero", 3], ["camarero", 2], ["propina", 1.5], ["entregado", 2], ["recibi de", 3], ["se admiten devoluciones", 3], ["cajero", 2], ["buen viaje", 2], ["conserve este recibo", 3], ["conserve este ticket", 3], ["conserve su ticket", 3], ["conserve el ticket", 3], ["ticket de aparcamiento", 4], ["aparcamiento", 2], ["estancia", 1.5], ["taxi", 1.5], ["gracias por su viaje", 3], ["suplementos", 1],
    ["recibo de alquiler", 8], ["recibo de arrendamiento", 8], ["recibo de renta", 8], ["recibo de pago", 5], ["recibo de caja", 5], ["he recibido de", 5], ["hemos recibido de", 5], ["comprobante de compra", 5], ["comprobante de transferencia", 5], ["tique factura", 5], ["tiquet", 3], ["pagado con tarjeta", 3],
    // pt
    ["fatura simplificada", 6], ["cupom fiscal", 5], ["nfc-e", 5], ["nota fiscal de consumidor", 6], ["documento auxiliar da nota fiscal de consumidor", 6], ["danfe nfc-e", 6], ["consumidor final", 4], ["consumidor nao identificado", 3], ["forma de pagamento", 2], ["valor pago", 2], ["qtd. total de itens", 4], ["comprovante de pix", 6], ["comprovante de pagamento", 5], ["comprovante de transferencia", 5], ["comprovativo de pagamento", 5], ["chave pix", 3], ["multibanco", 1.5], ["obrigado pela sua visita", 3], ["obrigado pela visita", 3], ["volte sempre", 3], ["talao", 3], ["talao de estacionamento", 4], ["parque de estacionamento", 2], ["as melhoras", 2], ["conserve este talao", 3], ["guarde este talao", 3], ["recibo de taxi", 4], ["obrigado pela viagem", 3],
    ["recibo de aluguel", 8], ["recibo de aluguer", 8], ["recibo de renda", 8], ["recibo de arrendamento", 8], ["recebi de", 5], ["firmo o presente recibo", 5], ["dou plena quitacao", 4], ["dou quitacao", 4], ["numerario", 2],
    // it
    ["documento commerciale", 5], ["pagamento contante", 3], ["pagamento elettronico", 3], ["importo pagato", 2], ["totale complessivo", 3], ["di cui iva", 2], ["pagobancomat", 4], ["transazione eseguita", 4], ["coperti", 2], ["coperto", 2], ["tavolo", 1.5], ["ricevuta fiscale", 5], ["arrivederci e grazie", 3], ["grazie della visita", 3], ["conservare lo scontrino", 3], ["parcheggio", 2], ["ricevuta taxi", 4], ["grazie per il viaggio", 3],
    ["ricevuta di pagamento", 6], ["ricevuta di affitto", 8], ["ricevuta affitto", 8], ["pagamento canone di locazione", 8], ["a titolo di canone di locazione", 6], ["aver ricevuto da", 5], ["ho ricevuto da", 5], ["quietanza", 4], ["ricevuta di versamento", 5], ["scontrino fiscale", 5],
  ],
  invoice: [
    ["comp. nro", 3], ["punto de venta", 2], ["condicion frente al iva", 4], ["cae n°", 4], ["cae nº", 4], ["cae n", 3], ["monotributista", 2], ["nota fiscal de servicos", 6], ["nfs-e", 5], ["tomador de servicos", 5], ["prestador de servicos", 2], ["discriminacao dos servicos", 4],
    ["invoice", 3], ["tax invoice", 3], ["commercial invoice", 3], ["invoice number", 3], ["invoice no", 3], ["invoice #", 3], ["invoice date", 3],
    ["bill to", 3], ["billed to", 3], ["ship to", 1.5], ["remit to", 2], ["payment terms", 2], ["net 30", 2], ["net 15", 2], ["due date", 1],
    ["purchase order", 1.5], ["p.o. number", 1.5], ["unit price", 2], ["amount due", 1], ["balance due", 2], ["vat number", 2], ["vat reg", 2],
    ["bank details", 1.5], ["swift", 1], ["iban", 1],
    ["請求書", 3], ["御請求書", 3], ["請求番号", 3], ["請求日", 2], ["お支払期限", 1.5], ["支払期限", 1.5], ["御中", 2], ["適格請求書", 3], ["登録番号", 1.5],
    ["単価", 2], ["振込先", 2],
    ["銷售額合計", 3], ["營業稅", 2], ["統一發票專用章", 3], ["買受人", 2.5], ["三聯式", 3], ["二聯式", 1],
    ["发票代码", 3], ["发票号码", 2], ["增值税", 3], ["专用发票", 3], ["普通发票", 3], ["价税合计", 3], ["價稅合計", 3], ["购买方", 3], ["销售方", 3],
    ["纳税人识别号", 2], ["開票日期", 2], ["开票日期", 3], ["請款單", 3], ["请款单", 3], ["單價", 2], ["单价", 2],
    ["세금계산서", 4], ["인보이스", 3], ["청구서", 2], ["공급가액", 2], ["공급자", 2], ["공급받는자", 3],
    ["factura", 3], ["numero de factura", 3], ["fecha de factura", 3], ["base imponible", 2], ["fatura", 3], ["nota fiscal", 3],
    ["facture", 3], ["numero de facture", 3], ["date de facture", 3], ["montant ht", 2], ["total ttc", 2], ["tva", 1],
    ["rechnung", 3], ["rechnungsnummer", 3], ["rechnungsdatum", 3], ["nettobetrag", 2], ["ust-idnr", 2], ["zahlbar bis", 2],
    ["fattura", 3], ["numero fattura", 3], ["data fattura", 3], ["imponibile", 2], ["partita iva", 2], ["p.iva", 2],
    // ko
    ["전자세금계산서", 5], ["거래명세서", 4], ["거래명세표", 4], ["전자계산서", 4], ["입금계좌", 2], ["청구번호", 2], ["합계금액", 1.5],
    // es
    ["cfdi", 4], ["folio fiscal", 4], ["uso cfdi", 3], ["regimen fiscal", 2], ["receptor", 1.5], ["emisor", 1.5], ["mano de obra", 2],
    // pt
    ["fatura-recibo", 4], ["fatura recibo", 4], ["danfe", 4], ["nota fiscal eletronica", 4], ["chave de acesso", 2], ["natureza da operacao", 3], ["valor total da nota", 3], ["adquirente", 2], ["transmitente", 2], ["total iliquido", 2], ["condicoes de pagamento", 1.5], ["mao de obra", 2],
    // it
    ["fattura elettronica", 4], ["cedente/prestatore", 4], ["cessionario/committente", 4], ["spett.le", 2], ["totale documento", 2], ["totale fattura", 2], ["modalita di pagamento", 1], ["manodopera", 2],
  ],
  bill: [
    ["utility bill", 3], ["electric bill", 3], ["energy statement", 3], ["your bill", 2], ["billing period", 3], ["service period", 3],
    ["billing date", 2], ["total amount due", 2], ["amount due", 2], ["payment due date", 2], ["please pay", 2], ["previous balance", 2],
    ["new charges", 2], ["current charges", 2], ["kwh", 3], ["meter reading", 3], ["meter number", 3], ["usage", 1], ["therms", 3],
    ["electricity", 2], ["water", 1], ["gas", 1], ["sewer", 2], ["internet", 1], ["wireless", 1], ["minimum payment due", 3], ["new balance", 2],
    ["credit card statement", 3], ["statement balance", 2], ["autopay", 2],
    ["patient statement", 5], ["pay this amount", 4], ["amount you owe", 4], ["you owe", 3], ["payment due by", 3], ["insurance paid", 3], ["insurance payment", 2], ["信用卡月結單", 5], ["信用卡結單", 5], ["賬單", 3], ["流動電話", 2], ["催款通知", 3], ["催繳", 3],
    ["帳單", 3], ["账单", 3], ["繳費", 2], ["缴费", 2], ["繳費期限", 3], ["缴费截止", 3], ["繳款截止日", 3], ["應繳金額", 3], ["应缴金额", 3],
    ["本期應繳", 3], ["電費", 3], ["电费", 3], ["水費", 3], ["水费", 3], ["瓦斯費", 3], ["燃氣費", 3], ["燃气费", 3], ["電話費", 3], ["话费", 3],
    ["用電度數", 3], ["用电量", 3], ["度數", 2], ["電號", 3], ["户号", 2], ["計費期間", 3], ["台灣電力", 3], ["台電", 2], ["自來水", 2],
    ["国家电网", 3], ["信用卡帳單", 3], ["信用卡账单", 3], ["最低應繳", 3], ["最低还款", 3],
    ["電気料金", 3], ["ガス料金", 3], ["水道料金", 3], ["ご請求金額", 2], ["検針", 3], ["使用量", 2], ["ご使用量", 3], ["お支払い期限", 2], ["振替日", 2],
    ["전기요금", 3], ["가스요금", 3], ["수도요금", 3], ["고지서", 3], ["납부기한", 3], ["사용량", 2], ["청구금액", 2],
    ["factura de luz", 6], ["consumo", 1], ["periodo de facturacion", 3], ["importe a pagar", 2], ["lectura", 2], ["conta de luz", 6], ["consumo kwh", 3],
    ["fatura de energia", 6], ["periodo de faturamento", 3], ["valor a pagar", 2],
    ["facture d'electricite", 3], ["periode de facturation", 3], ["montant a payer", 2], ["releve de compteur", 3], ["consommation", 2],
    ["stromrechnung", 3], ["abrechnungszeitraum", 3], ["verbrauch", 2], ["zahlerstand", 3], ["zahlernummer", 3], ["abschlag", 2],
    ["bolletta", 4], ["periodo di fatturazione", 3], ["consumi", 2], ["lettura", 2], ["totale da pagare", 2],
    // ko
    ["요금청구서", 5], ["요금 청구서", 5], ["전기요금 청구서", 5], ["납기일", 3], ["납부하실 금액", 3], ["납부할 금액", 3], ["납부금액", 2], ["당월요금", 3], ["미납요금", 3], ["통신요금", 3], ["관리비 고지서", 5], ["과태료", 4], ["범칙금", 4], ["고객번호", 2], ["검침일", 3], ["청구내역", 2], ["요금 내역", 2], ["청구월", 2], ["이용대금 명세서", 5], ["이용대금명세서", 5], ["결제하실 금액", 4], ["청구하신 금액", 2], ["이용대금", 2],
    // es
    ["factura de electricidad", 6], ["factura de la luz", 6], ["factura de gas", 6], ["factura de agua", 6], ["factura de servicios publicos", 6], ["recibo de luz", 5], ["electricidad", 2], ["periodo de consumo", 3], ["periodo facturado", 3], ["potencia contratada", 3], ["energia consumida", 3], ["direccion de suministro", 3], ["alcantarillado", 3], ["acueducto", 3], ["fecha limite de pago", 3], ["fecha de cargo", 2], ["pago oportuno", 3], ["numero de cliente", 1.5], ["cuota mensual", 2], ["importe de la multa", 5], ["notificacion de denuncia", 5], ["sancion", 2], ["boletin de denuncia", 4], ["recibo de comunidad", 5], ["recibo de la comunidad", 5], ["recibo domiciliado", 4], ["cuota ordinaria", 2], ["tu factura", 2], ["su factura", 1.5],
    ["factura de telefono", 6], ["factura de internet", 6], ["recibo de agua", 5], ["recibo del agua", 5], ["impuesto sobre bienes inmuebles", 8], ["impuesto de bienes inmuebles", 8], ["impuesto sobre vehiculos", 8], ["impuesto de circulacion", 6], ["impuesto predial", 8], ["tasa de basuras", 6], ["periodo voluntario", 4], ["recargo de apremio", 4], ["importe a ingresar", 3], ["recaudacion municipal", 3], ["carta de pago", 4], ["cuota de comunidad", 5], ["gastos de comunidad", 4],
    // pt
    ["fatura de eletricidade", 6], ["fatura de agua", 6], ["fatura de gas", 6], ["conta de energia", 6], ["conta de energia eletrica", 6], ["conta de agua", 6], ["eletricidade", 2], ["periodo de faturacao", 3], ["data limite de pagamento", 3], ["leitura anterior", 3], ["leitura atual", 3], ["mes de referencia", 1], ["no da instalacao", 3], ["beneficiario", 2], ["nosso numero", 4], ["pagador", 2], ["boleto", 4], ["local de pagamento", 3], ["pagavel em qualquer banco", 5], ["valor do documento", 3], ["coima", 4], ["auto de contraordenacao", 4], ["contraordenacao", 3], ["pagamento voluntario", 2], ["aviso de cobranca", 5], ["quota mensal", 2], ["quotas de condominio", 4], ["sua fatura", 2], ["fatura chegou", 3], ["total da fatura", 2], ["codigo do cliente", 1.5],
    ["imposto municipal sobre imoveis", 8], ["imposto unico de circulacao", 8], ["nota de cobranca", 5], ["documento de cobranca", 4], ["referencia multibanco", 4], ["taxa de condominio", 5], ["conta de telefone", 6], ["conta de internet", 6], ["conta de gas", 6], ["auto de infracao", 5], ["notificacao de autuacao", 5],
    // it
    ["codice pod", 3], ["numero cliente", 1.5], ["codice utenza", 3], ["spesa per la materia energia", 4], ["oneri di sistema", 4], ["servizio idrico", 4], ["avviso di pagamento", 5], ["tassa rifiuti", 4], ["pagopa", 3], ["totale da versare", 3], ["importo da pagare", 2], ["verbale di accertamento", 4], ["codice contribuente", 2], ["quanto e quando pagare", 5], ["rata condominiale", 3], ["quote condominiali", 3],
    ["tassa automobilistica", 7], ["bollo auto", 6], ["avviso di scadenza", 5], ["tassa sui rifiuti", 7], ["codice avviso", 3], ["importo dovuto", 2], ["bolletta telefonica", 6], ["conto telefonico", 6], ["periodo di riferimento", 2], ["addebito su conto corrente", 2], ["consumo fatturato", 3], ["spesa per la materia gas", 4], ["spese condominiali", 5], ["quota condominiale", 5], ["sanzione amministrativa", 4], ["verbale di contestazione", 5], ["cartella di pagamento", 6], ["fattura luce", 6], ["fattura gas", 6],
  ],
  bank_statement: [
    ["bank statement", 3], ["account statement", 3], ["statement of account", 3], ["opening balance", 3], ["closing balance", 3],
    ["beginning balance", 3], ["ending balance", 3], ["deposits and additions", 3], ["withdrawals", 2], ["deposits", 1.5], ["checking account", 2],
    ["savings account", 2], ["account summary", 1.5], ["statement period", 2], ["routing number", 2], ["sort code", 2], ["daily balance", 3],
    ["balance brought forward", 4], ["balance carried forward", 4], ["brought forward", 2], ["carried forward", 2], ["戶口結單", 5], ["結單", 3], ["月結單", 3], ["承上結餘", 3], ["結單日期", 2], ["戶口號碼", 1.5],
    ["銀行對帳單", 3], ["银行对账单", 3], ["對帳單", 3], ["对账单", 3], ["綜合對帳單", 3], ["综合对账单", 3], ["帳戶往來", 3], ["往來明細", 3], ["承前頁", 3], ["承前页", 3], ["交易明細", 3], ["交易明细", 3], ["期初餘額", 3], ["期末餘額", 3],
    ["期初余额", 3], ["期末余额", 3], ["餘額", 1.5], ["余额", 1.5], ["結存", 2], ["结存", 2], ["結餘", 1.5], ["结余", 1.5], ["支出金額", 2], ["存入金額", 2], ["存款", 1], ["存摺", 3], ["存折", 3], ["提款", 1.5], ["账户明细", 3], ["流水", 2],
    ["入出金明細", 3], ["取引明細", 3], ["残高", 2], ["お預入れ", 2], ["お引出し", 2], ["普通預金", 3], ["通帳", 2],
    ["거래내역", 3], ["잔액", 2], ["입금", 1], ["출금", 1.5], ["통장", 2],
    ["extracto bancario", 3], ["extracto de cuenta", 3], ["saldo inicial", 3], ["saldo final", 3], ["extrato bancario", 3], ["saldo anterior", 2],
    ["releve de compte", 3], ["releve bancaire", 3], ["ancien solde", 3], ["nouveau solde", 3], ["solde", 1],
    ["kontoauszug", 3], ["alter kontostand", 3], ["neuer kontostand", 3], ["alter saldo", 3], ["neuer saldo", 3], ["kontostand", 2],
    ["estratto conto", 3], ["saldo iniziale", 3], ["saldo finale", 3], ["saldo contabile", 2],
    // ko
    ["거래내역서", 4], ["거래내역조회", 4], ["입출금내역", 4], ["예금주", 2], ["입금액", 2], ["출금액", 2], ["이월잔액", 3], ["기말잔액", 3], ["적요", 2],
    // es / pt / it
    ["extracto de cuenta corriente", 5], ["estado de cuenta", 4], ["fecha de corte", 3], ["extrato de conta", 4], ["extrato de conta corrente", 5], ["conta a ordem", 3], ["saldo disponivel", 2], ["estratto conto corrente", 5], ["conto corrente", 1.5],
  ],
  pay_stub: [
    ["pay stub", 3], ["paystub", 3], ["earnings statement", 3], ["pay statement", 3], ["payslip", 3], ["pay slip", 3], ["pay advice", 3],
    ["gross pay", 3], ["net pay", 3], ["ytd", 2], ["year to date", 2], ["pay period", 3], ["pay date", 2], ["check date", 2], ["earnings", 1.5],
    ["deductions", 2], ["federal withholding", 2], ["fed withholding", 2], ["hours", 1], ["regular pay", 2], ["overtime", 2],
    ["薪資單", 3], ["薪资单", 3], ["薪資明細", 3], ["工資條", 3], ["工资条", 3], ["工资单", 3], ["薪資", 2], ["工资", 2], ["應發", 3], ["应发", 3],
    ["實發", 3], ["实发", 3], ["扣款", 1.5], ["勞保", 2], ["健保費", 2], ["五险一金", 3], ["公积金", 2],
    ["給与明細", 3], ["給料明細", 3], ["給与支給明細", 3], ["支給額", 3], ["差引支給額", 3], ["控除額", 3], ["基本給", 3], ["勤怠", 2],
    ["급여명세서", 3], ["급여명세", 3], ["실수령액", 3], ["지급총액", 3], ["공제총액", 3], ["기본급", 3],
    ["nomina", 3], ["recibo de nomina", 3], ["salario base", 2], ["liquido a percibir", 3], ["total devengado", 3], ["holerite", 3], ["contracheque", 3],
    ["salario liquido", 3], ["fiche de paie", 3], ["bulletin de salaire", 3], ["bulletin de paie", 3], ["salaire brut", 3], ["net a payer", 2],
    ["gehaltsabrechnung", 3], ["lohnabrechnung", 3], ["entgeltabrechnung", 3], ["bruttolohn", 3], ["nettolohn", 3], ["auszahlungsbetrag", 2],
    ["busta paga", 3], ["cedolino", 3], ["retribuzione lorda", 3], ["netto in busta", 3], ["netto a pagare", 2],
    // ko
    ["임금명세서", 4], ["급여 명세서", 4], ["지급합계", 3], ["공제합계", 3], ["지급항목", 2], ["공제항목", 2], ["차인지급액", 3], ["국민연금", 1.5], ["고용보험", 1.5], ["장기요양보험", 1.5],
    // es / pt / it
    ["recibo individual", 4], ["recibo de salarios", 5], ["devengos", 3], ["liquido total a percibir", 4], ["periodo de liquidacion", 3], ["total a deducir", 3], ["percepciones", 2], ["recibo de vencimento", 5], ["recibo de pagamento de salario", 6], ["demonstrativo de pagamento", 6], ["folha mensal", 3], ["liquido a receber", 3], ["subsidio de alimentacao", 3], ["valor liquido", 2], ["cedolino paga", 5], ["netto del mese", 4], ["totale competenze", 3], ["totale trattenute", 3], ["retribuzione ordinaria", 3], ["periodo di retribuzione", 3],
  ],
  tax_form: [
    ["form w-2", 4], ["w-2", 3], ["wage and tax statement", 4], ["form 1099", 4], ["1099-nec", 4], ["1099-misc", 4], ["1099-int", 4], ["1099-div", 4],
    ["1099-b", 3], ["1099-r", 3], ["1099-g", 3], ["1099-k", 3], ["form 1098", 4], ["1098-t", 4], ["1098-e", 4], ["mortgage interest statement", 3],
    ["form 1040", 4], ["u.s. individual income tax return", 4], ["internal revenue service", 2], ["department of the treasury", 2],
    ["employer identification number", 2], ["federal income tax withheld", 3], ["social security wages", 3], ["medicare wages", 3],
    ["wages, tips, other compensation", 3], ["nonemployee compensation", 3], ["payer's tin", 3], ["recipient's tin", 3], ["tax year", 1.5],
    ["p60", 4], ["end of year certificate", 3], ["p45", 3], ["p11d", 3], ["hm revenue", 3], ["self assessment", 2], ["national insurance number", 1.5],
    ["ir56b", 5], ["報稅表", 5], ["报税表", 5], ["employer's return", 4], ["remuneration", 2], ["薪俸稅", 4], ["薪酬及退休金", 3], ["結算申報書", 4],
    ["源泉徴収票", 4], ["源泉徵收票", 4], ["給与所得", 2], ["確定申告", 3], ["年末調整", 3], ["源泉徴収税額", 3], ["支払金額", 1],
    ["扣繳憑單", 4], ["各類所得扣繳暫繳憑單", 4], ["免扣繳憑單", 4], ["綜合所得稅", 3], ["所得稅", 2], ["房屋稅", 3], ["地價稅", 3], ["牌照稅", 3], ["稅單", 3], ["繳款書", 2], ["稅捐稽徵", 3], ["國稅局", 2], ["稅籍", 2], ["課稅", 2], ["納稅義務人", 1.5], ["个人所得税", 3], ["完税证明", 4], ["纳税记录", 3], ["扣缴", 2], ["税务局", 2], ["税务总局", 2], ["应纳税", 2], ["应纳税额", 2], ["已缴税额", 3],
    ["納税通知書", 4], ["固定資産税", 4], ["住民税", 3], ["市民税", 3], ["課税明細", 3], ["納税義務者", 2],
    ["property tax", 4], ["tax bill", 3], ["assessed value", 3], ["council tax", 4], ["tax demand", 3], ["tax return", 3], ["notice of assessment", 3], ["inland revenue department", 2],
    ["taxe fonciere", 4], ["taxe d'habitation", 4], ["finances publiques", 2], ["grundsteuer", 4], ["steuernummer", 1.5],
    ["원천징수영수증", 4], ["연말정산", 3], ["종합소득세", 3], ["소득세", 2],
    ["declaracion de la renta", 3], ["irpf", 3], ["modelo 100", 3], ["certificado de retenciones", 6], ["imposto de renda", 3], ["informe de rendimentos", 6],
    ["avis d'imposition", 4], ["impot sur le revenu", 3], ["declaration de revenus", 3], ["revenu fiscal de reference", 3],
    ["lohnsteuerbescheinigung", 4], ["steuerbescheid", 4], ["einkommensteuer", 3], ["finanzamt", 2], ["steuer-id", 2],
    ["certificazione unica", 6], ["modello 730", 4], ["irpef", 3], ["agenzia delle entrate", 2], ["sostituto d'imposta", 3],
    // ko
    ["지급명세서", 2], ["소득금액증명", 4], ["재산세", 4], ["자동차세", 4], ["주민세", 4], ["지방세", 3], ["납세고지서", 4], ["징수의무자", 3], ["결정세액", 3], ["귀속연도", 3],
    // es / pt / it
    ["certificado de retenciones e ingresos a cuenta", 7], ["agencia tributaria", 3], ["comprovante de rendimentos", 7], ["comprovante de rendimentos pagos", 7], ["ano-calendario", 4], ["fonte pagadora", 3], ["rendimentos tributaveis", 4], ["imposto sobre a renda", 3], ["declaracao de irs", 5], ["iptu", 4], ["ipva", 4], ["modello f24", 3], ["modello redditi", 4],
  ],
  contract: [
    ["agreement", 2], ["contract", 3], ["terms and conditions", 1.5], ["the parties", 2], ["party a", 3], ["party b", 3], ["hereinafter", 3],
    ["whereas", 2], ["in witness whereof", 3], ["governing law", 2], ["termination", 1.5], ["effective date", 1.5], ["signature", 1],
    ["services agreement", 3], ["employment agreement", 3], ["non-disclosure", 3], ["confidentiality", 1.5], ["indemnif", 2],
    ["合同", 3], ["合約", 3], ["契約書", 3], ["契約", 2], ["甲方", 3], ["乙方", 3], ["本合同", 3], ["本契約", 3], ["立契約書人", 3], ["協議書", 3], ["协议", 2],
    ["签订", 2], ["簽訂", 2], ["違約", 2], ["违约", 2], ["記名押印", 2],
    ["계약서", 3], ["계약", 2], ["갑과 을", 3], ["계약기간", 2],
    ["contrato", 3], ["las partes", 2], ["clausula", 2], ["firmado", 1], ["as partes", 2],
    ["contrat", 3], ["les parties", 2], ["entre les soussignes", 3], ["fait a", 1],
    ["vertrag", 3], ["vertragsparteien", 3], ["zwischen", 1], ["vereinbarung", 2],
    ["contratto", 3], ["le parti", 2], ["tra le parti", 3], ["sottoscritto", 1],
    // ko
    ["근로계약서", 5], ["표준근로계약서", 5], ["매매계약서", 5], ["도급계약서", 5], ["용역계약서", 5], ["계약을 체결", 3], ["특약사항", 2], ["사업주", 1.5], ["근로자", 1],
    // es / pt / it
    ["contrato de trabajo", 5], ["contrato de prestacion de servicios", 5], ["contrato de compraventa", 5], ["reunidos", 2], ["de una parte", 2], ["clausulas", 2], ["contrato de trabalho", 5], ["contrato de prestacao de servicos", 5], ["primeiro outorgante", 3], ["segundo outorgante", 3], ["contratante", 2], ["clausulas seguintes", 2], ["contratto di lavoro", 5], ["lettera di assunzione", 5], ["si conviene e si stipula", 4], ["scrittura privata", 4], ["compravendita", 3], ["si conviene quanto segue", 3], ["compraventa", 3], ["compra e venda", 3],
  ],
  lease: [
    ["lease", 3], ["lease agreement", 4], ["rental agreement", 4], ["residential lease", 4], ["tenancy agreement", 4], ["landlord", 3], ["tenant", 3],
    ["lessor", 3], ["lessee", 3], ["premises", 2], ["monthly rent", 3], ["security deposit", 3], ["rent", 1.5], ["sublet", 2], ["pets", 1],
    ["租賃契約", 4], ["租赁合同", 4], ["房屋租賃", 4], ["房屋租赁", 4], ["租約", 4], ["出租人", 3], ["承租人", 3], ["房東", 3], ["房东", 3],
    ["租客", 3], ["租金", 3], ["出租方", 3], ["承租方", 3], ["租赁期限", 3], ["租赁期间", 3], ["租賃期間", 3], ["月租金", 3], ["押金", 2], ["租期", 3], ["租屋", 3],
    ["賃貸借契約", 4], ["賃貸借契約書", 4], ["賃料", 3], ["家賃", 3], ["敷金", 3], ["礼金", 3], ["貸主", 3], ["借主", 3], ["共益費", 2],
    ["임대차계약서", 4], ["임대차", 3], ["임대인", 3], ["임차인", 3], ["월세", 3], ["보증금", 2], ["전세", 3],
    ["contrato de arrendamiento", 6], ["contrato de alquiler", 6], ["arrendador", 3], ["arrendatario", 3], ["renta mensual", 3], ["fianza", 2],
    ["contrato de locacao", 6], ["locador", 3], ["locatario", 3], ["aluguel", 3],
    ["contrat de location", 4], ["bail", 3], ["bailleur", 3], ["locataire", 3], ["loyer", 3], ["depot de garantie", 3],
    ["mietvertrag", 4], ["vermieter", 3], ["mieter", 3], ["miete", 2], ["kaltmiete", 3], ["kaution", 2], ["mietsache", 3],
    ["contratto di locazione", 6], ["locatore", 3], ["conduttore", 3], ["canone", 2], ["deposito cauzionale", 3],
    // ko
    ["임대차 계약서", 5], ["월세 계약서", 5], ["월세계약서", 5], ["전세 계약서", 5], ["전세계약서", 5], ["임대차기간", 3], ["임대차 기간", 3], ["차임", 3], ["전세보증금", 3],
    // es / pt / it
    ["arrendataria", 3], ["arrendadora", 3], ["inquilino", 2], ["inquilina", 2], ["alquiler", 2], ["arrendamiento", 2], ["arrendamientos urbanos", 3], ["contrato de arrendamento", 6], ["senhorio", 4], ["renda mensal", 4], ["arrendamento", 3], ["caucao", 2], ["locataria", 3], ["locadora", 3], ["aluguel mensal", 4], ["contratto di affitto", 6], ["conduttrice", 3], ["locatrice", 3], ["canone mensile", 3], ["canone annuo", 3], ["affitto", 2], ["locazione", 2], ["uso abitativo", 3],
  ],
  insurance_policy: [
    ["insurance policy", 4], ["policy number", 3], ["policyholder", 3], ["policy holder", 3], ["named insured", 3], ["insured", 1.5],
    ["premium", 2], ["coverage", 2], ["declarations page", 3], ["deductible", 2], ["policy period", 3], ["beneficiary", 2], ["sum insured", 3],
    ["保險單", 4], ["保险单", 4], ["保單", 3], ["保单", 3], ["保險契約", 3], ["保险合同", 3], ["被保險人", 2], ["被保险人", 2], ["要保人", 3], ["投保人", 3],
    ["保費", 3], ["保费", 3], ["保險金額", 3], ["保险金额", 3], ["保險期間", 3], ["保险期间", 3],
    ["保険証券", 4], ["保険料", 3], ["保険契約者", 3], ["被保険者", 1.5], ["保険期間", 3], ["補償内容", 3],
    ["보험증권", 4], ["보험료", 3], ["계약자", 2], ["피보험자", 2], ["보험기간", 3],
    ["poliza", 3], ["asegurado", 2], ["tomador", 2], ["prima", 1.5], ["apolice", 3], ["segurado", 2], ["premio", 1],
    ["police d'assurance", 4], ["assure", 1.5], ["souscripteur", 3], ["cotisation", 1.5], ["conditions particulieres", 3],
    ["versicherungsschein", 4], ["versicherungsnehmer", 3], ["versicherungsbeitrag", 3], ["versicherungsdauer", 3],
    ["polizza", 3], ["contraente", 3], ["assicurato", 2], ["premio annuo", 3],
    // ko
    ["증권번호", 3], ["보험계약자", 3], ["총 보험료", 3], ["담보종목", 3], ["보장내용", 3], ["보험가입금액", 3], ["자동차보험증권", 6], ["보험가입증명서", 5],
    // es / pt / it
    ["poliza de seguro", 5], ["tomador del seguro", 3], ["prima total", 3], ["capital asegurado", 3], ["condiciones particulares", 2], ["seguradora", 2], ["tomador do seguro", 3], ["premio total", 3], ["seguro automovel", 3], ["coberturas", 2], ["condicoes particulares", 2], ["assicurazioni", 2], ["massimale", 3], ["r.c. auto", 3],
  ],
  insurance_card: [
    ["member id", 3], ["member services", 3], ["group number", 3], ["group no", 3], ["rxbin", 4], ["rx bin", 4], ["rxpcn", 4], ["rx pcn", 4], ["rxgrp", 4],
    ["copay", 3], ["subscriber", 2], ["health plan", 3], ["insurance card", 4], ["dental", 1], ["vision", 1], ["pcp", 2], ["provider services", 3],
    ["medical card", 4], ["member no", 3], ["member number", 3], ["member name", 2], ["co-payment", 3], ["copayment", 3], ["panel doctor", 3], ["outpatient", 1.5], ["醫療卡", 4], ["医疗卡", 4], ["會員編號", 2],
    ["健保卡", 4], ["全民健康保險", 4], ["健康保險卡", 4], ["医保卡", 4], ["社会保障卡", 4], ["医疗保险", 2], ["社保卡", 4], ["社会保障号码", 3],
    ["健康保険証", 4], ["被保険者証", 4], ["保険者番号", 3], ["資格確認書", 3], ["国民健康保険", 3], ["保険証", 3],
    ["건강보험증", 4], ["국민건강보험", 3],
    ["tarjeta sanitaria", 4], ["tarjeta sanitaria europea", 4], ["carte vitale", 4], ["carte europeenne d'assurance maladie", 4],
    ["versichertenkarte", 4], ["gesundheitskarte", 4], ["krankenversichertenkarte", 4], ["krankenkasse", 2], ["tessera sanitaria", 5],
    ["cartao de saude", 4], ["cartao nacional de saude", 4], ["european health insurance card", 4], ["ehic", 3],
  ],
  warranty: [
    ["warranty", 3], ["limited warranty", 4], ["warranty card", 4], ["warranty period", 3], ["guarantee", 2], ["serial number", 2], ["serial no", 2],
    ["model no", 2], ["model number", 2], ["date of purchase", 1.5], ["proof of purchase", 2], ["user manual", 2], ["owner's manual", 2],
    ["保固", 3], ["保修", 3], ["保修卡", 4], ["保固卡", 4], ["保固書", 4], ["保修期", 3], ["序號", 2], ["序列号", 2], ["說明書", 2], ["说明书", 2],
    ["保証書", 4], ["保証期間", 3], ["製造番号", 2], ["取扱説明書", 3], ["品質保証", 3], ["お買上げ日", 1.5],
    ["보증서", 4], ["품질보증", 3], ["보증기간", 3], ["제품보증", 3], ["사용설명서", 2],
    ["garantia", 3], ["certificado de garantia", 4], ["numero de serie", 2], ["periodo de garantia", 3],
    ["garantie", 3], ["bon de garantie", 4], ["certificat de garantie", 4], ["duree de garantie", 3],
    ["garantieschein", 4], ["garantiekarte", 4], ["seriennummer", 2], ["garantiezeit", 3], ["bedienungsanleitung", 2],
    ["garanzia", 3], ["certificato di garanzia", 4], ["numero di serie", 2],
    // ko
    ["제품보증서", 5], ["품질보증서", 5], ["무상보증", 3], ["무상수리", 3], ["구입일자", 2], ["모델명", 2], ["제조번호", 2],
  ],
  medical_record: [
    ["patient", 2], ["diagnosis", 3], ["prescription", 3], ["medical record", 4], ["discharge summary", 4], ["lab results", 3], ["laboratory", 2],
    ["physician", 2], ["clinic", 1.5], ["hospital", 2], ["dosage", 2], ["mg", 1], ["blood pressure", 2], ["immunization", 3], ["vaccination", 2],
    ["chief complaint", 3], ["medical history", 3], ["radiology", 3], ["mrn", 2], ["date of service", 1.5],
    ["病歷", 4], ["病历", 4], ["診斷", 3], ["诊断", 3], ["處方", 3], ["处方", 3], ["醫院", 2], ["医院", 2], ["門診", 2], ["门诊", 2], ["檢驗報告", 3],
    ["检验报告", 3], ["出院", 2], ["醫師", 2], ["医师", 2], ["病患", 2], ["就診", 2], ["就诊", 2], ["藥品", 1.5], ["用藥", 2],
    ["診断書", 4], ["処方箋", 4], ["診療", 2], ["検査結果", 3], ["患者", 2], ["病院", 2], ["クリニック", 2], ["医師", 2], ["予防接種", 3], ["お薬手帳", 4],
    ["진단서", 4], ["처방전", 4], ["환자", 2], ["병원", 2], ["진료", 2], ["검사결과", 3], ["의사", 1.5],
    ["paciente", 2], ["diagnostico", 3], ["receta medica", 3], ["historia clinica", 4], ["informe medico", 4], ["prontuario", 3], ["receita medica", 3],
    ["diagnostic", 3], ["ordonnance", 3], ["compte rendu", 2], ["dossier medical", 4], ["medecin", 2],
    ["diagnose", 3], ["rezept", 2], ["arztbrief", 4], ["befund", 3], ["patientin", 2], ["arzt", 1.5],
    ["paziente", 2], ["diagnosi", 3], ["ricetta", 2], ["referto", 3], ["cartella clinica", 4],
    // ko
    ["진료확인서", 5], ["진료기록", 4], ["소견서", 4], ["예방접종", 4], ["건강검진", 4], ["검진결과", 4], ["의료기관", 2], ["질병분류", 3], ["병명", 3], ["투약", 2], ["복약", 3], ["의료법", 2], ["약국", 1.5], ["의원", 1.5], ["주치의", 3],
    // es
    ["informe clinico", 5], ["informe de urgencias", 5], ["informe de alta", 5], ["servicio de urgencias", 3], ["motivo de consulta", 3], ["exploracion fisica", 3], ["tratamiento", 1.5], ["certificado medico", 6], ["justificante medico", 6], ["analisis clinicos", 4], ["no colegiado", 2], ["no colegiada", 2], ["posologia", 3], ["prescriptor", 2], ["justificante de asistencia", 5], ["justificante de consulta", 5], ["centro de salud", 2], ["consulta de enfermeria", 2.5], ["certificado de vacunacion", 6], ["cartilla de vacunacion", 6], ["carne de vacunacion", 6], ["vacuna", 1.5],
    // pt
    ["atestado medico", 6], ["atestado", 3], ["cuidados medicos", 3], ["receituario", 4], ["relatorio medico", 5], ["clinica medica", 2], ["laudo medico", 5], ["exames laboratoriais", 4], ["declaracao de presenca", 2.5], ["declaracao de comparecimento", 4], ["atestado de comparecimento", 5], ["unidade de saude", 2], ["comprovante de vacinacao", 6], ["certificado de vacinacao", 6], ["carteira de vacinacao", 6], ["boletim de vacinas", 6], ["vacina", 1.5], ["vacinador", 2],
    // it
    ["certificato medico", 6], ["referto di", 4], ["radiologia", 3], ["ospedale", 2], ["medico chirurgo", 3], ["quesito clinico", 4], ["azienda sanitaria", 3], ["ricetta medica", 5], ["esami di laboratorio", 4], ["anamnesi", 3], ["attestazione di presenza", 2.5], ["certificato di presenza", 2.5], ["certificato vaccinale", 6], ["certificato di vaccinazione", 6], ["libretto vaccinale", 6], ["vaccino", 1.5], ["pronto soccorso", 3],
  ],
  certificate: [
    ["certificate", 3], ["certificate of", 3], ["this is to certify", 4], ["hereby certify", 3], ["awarded to", 3], ["presented to", 3],
    ["diploma", 3], ["certification", 2], ["completion", 1.5], ["achievement", 1.5], ["in recognition of", 3], ["has successfully completed", 3],
    ["證書", 3], ["证书", 3], ["畢業證書", 4], ["毕业证书", 4], ["學位證書", 4], ["学位证书", 4], ["獎狀", 4], ["奖状", 4], ["茲證明", 3], ["兹证明", 3], ["特此證明", 3], ["特此证明", 3], ["在職證明", 4], ["在职证明", 4], ["收入证明", 4], ["服務證明", 4], ["离职证明", 4], ["離職證明", 4],
    ["特發此證", 4], ["特发此证", 4], ["結業證書", 4], ["结业证书", 4], ["准予畢業", 4], ["准予毕业", 4], ["特頒此狀", 4], ["特颁此状", 4], ["以資鼓勵", 3], ["以资鼓励", 3], ["榮獲", 2], ["荣获", 2], ["榮譽", 1.5], ["荣誉", 1.5],
    ["証明書", 2], ["修了証", 4], ["卒業証書", 4], ["賞状", 4], ["認定証", 3], ["合格証", 3],
    ["수료증", 4], ["졸업증명서", 4], ["증명서", 2], ["자격증", 3], ["상장", 3], ["합격증", 4],
    ["certificado", 3], ["titulo", 1], ["otorgado a", 3], ["certificat", 3], ["attestation", 2], ["decerne a", 3],
    ["zertifikat", 3], ["urkunde", 3], ["bescheinigung", 1.5], ["zeugnis", 2], ["certificato", 3], ["attestato", 3], ["conferito a", 3], ["certidao", 3],
    // ko
    ["재직증명서", 6], ["경력증명서", 6], ["성적증명서", 6], ["재학증명서", 6], ["가족관계증명서", 6], ["기본증명서", 6], ["혼인관계증명서", 6], ["인감증명서", 6], ["주민등록등본", 6], ["주민등록표", 5], ["납세증명서", 6], ["사업자등록증", 5], ["증명합니다", 4], ["증명함", 3], ["표창장", 4], ["감사장", 4], ["수여합니다", 3], ["위 사람은", 3], ["수여함", 3], ["위 학생은", 3], ["위촉장", 4], ["위촉합니다", 3], ["임명합니다", 3], ["위촉기간", 2], ["틀림없음을 증명", 3],
    // es
    ["certificado de empadronamiento", 6], ["empadronamiento", 4], ["certifica", 3], ["y para que conste", 4], ["hace constar", 4], ["constancia", 3], ["acta de nacimiento", 5], ["partida de nacimiento", 5],
    ["constancia de estudios", 6], ["constancia de trabajo", 6], ["constancia laboral", 6], ["certificado de empresa", 5], ["certificado de trabajo", 6], ["certificado de estudios", 6], ["certificado de notas", 6], ["certificado de asistencia", 5], ["certificado de aprovechamiento", 6], ["certificado de matrimonio", 6], ["certificado de defuncion", 6], ["certificado de antecedentes penales", 6], ["fe de vida", 5], ["ha superado", 3], ["horas lectivas", 3],
    // pt
    ["certificamos que", 4], ["certificamos", 3], ["declara-se", 3], ["declaramos para os devidos fins", 4], ["certidao de nascimento", 5], ["carga horaria", 3], ["concluiu", 2],
    ["declaracao de matricula", 7], ["declaracao de residencia", 7], ["declaracao de frequencia", 7], ["declaracao escolar", 6], ["declaracao de vinculo", 6], ["declaracao de trabalho", 6], ["para os devidos fins", 4], ["regularmente matriculado", 4], ["regularmente matriculada", 4], ["historico escolar", 5], ["certidao de casamento", 6], ["certidao de obito", 6], ["certidao negativa", 5], ["atestado de residencia", 7], ["certificado de conclusao", 5],
    // it
    ["certificato di residenza", 6], ["certificato di nascita", 6], ["stato di famiglia", 5], ["certifica che", 4], ["ufficiale d'anagrafe", 4], ["anagrafe", 2], ["attestato di", 4],
    ["attestato di partecipazione", 6], ["attestato di frequenza", 6], ["si attesta che", 5], ["si certifica che", 5], ["certificato di iscrizione", 6], ["certificato di servizio", 6], ["certificato di matrimonio", 6], ["certificato di morte", 6],
  ],
  business_card: [
    ["ceo", 1], ["founder", 1], ["director", 1], ["manager", 1], ["www.", 1], ["mobile", 1], ["tel", 0.5], ["fax", 1], ["linkedin", 1.5],
    ["經理", 1], ["经理", 1], ["總監", 1], ["总监", 1], ["董事長", 1], ["董事长", 1], ["名片", 3],
    ["代表取締役", 1.5], ["部長", 1], ["課長", 1], ["株式会社", 0.5], ["名刺", 3], ["대표이사", 1.5], ["명함", 3], ["gerente", 1], ["directeur", 1], ["geschaftsfuhrer", 1],
  ],
  exam_paper: [
    ["exam", 3], ["examination", 3], ["midterm", 3], ["final exam", 4], ["quiz", 2], ["test", 1], ["score", 1.5], ["multiple choice", 3],
    ["answer the following", 3], ["show your work", 3], ["points", 1], ["question", 1], ["true or false", 3], ["fill in the blank", 3],
    ["試卷", 4], ["试卷", 4], ["考卷", 4], ["考試", 3], ["考试", 3], ["測驗", 3], ["测验", 3], ["期中", 2], ["期末", 2], ["得分", 2], ["選擇題", 3], ["选择题", 3],
    ["填空題", 3], ["填空题", 3], ["解答題", 3], ["解答题", 3], ["座號", 2], ["班級", 1.5], ["班级", 1.5], ["考生", 2], ["答題", 2],
    ["試験", 3], ["テスト", 2], ["問題", 1.5], ["解答用紙", 4], ["答案用紙", 4], ["得点", 2], ["次の問いに答えよ", 4],
    ["시험", 3], ["시험지", 4], ["문제", 1.5], ["점수", 2], ["답안지", 4], ["중간고사", 4], ["기말고사", 4],
    ["examen", 3], ["prueba", 1], ["puntuacion", 2], ["calificacion", 2], ["exame", 3], ["prova", 1], ["avaliacao", 2],
    ["controle", 1.5], ["devoir", 2], ["prufung", 3], ["klausur", 3], ["klassenarbeit", 4], ["aufgabe", 1.5], ["punkte", 1],
    ["esame", 3], ["compito in classe", 4], ["verifica", 2], ["punteggio", 2],
  ],
  mistake: [["錯題", 3], ["错题", 3], ["错题本", 4], ["錯題本", 4], ["間違い直し", 3], ["오답", 3]],
  notes: [
    ["notes", 2], ["meeting notes", 3], ["minutes", 1], ["agenda", 1.5], ["action items", 2], ["lecture notes", 3],
    ["筆記", 3], ["笔记", 3], ["作業：", 2], ["作业：", 2], ["複習", 1.5], ["复习", 1.5], ["考試範圍", 3], ["考试范围", 3], ["會議記錄", 3], ["会议记录", 3], ["議事録", 3], ["ノート", 2], ["メモ", 2], ["회의록", 3], ["메모", 2], ["노트", 2],
    ["apuntes", 3], ["notas", 2], ["acta", 2], ["proces-verbal", 3], ["protokoll", 2], ["notizen", 3], ["appunti", 3], ["verbale", 2], ["anotacoes", 3], ["ata", 1],
  ],
  form: [
    ["application form", 4], ["form", 1], ["please complete", 3], ["please print", 3], ["signature of applicant", 3], ["applicant", 2],
    ["check one", 3], ["office use only", 3], ["for official use", 3], ["date of birth", 1],
    ["報關單", 5], ["报关单", 5], ["申報單", 4], ["申报单", 4], ["海關", 1.5], ["海关", 1.5], ["customs declaration", 4], ["declaration form", 3],
    ["進口報單", 5], ["出口報單", 5], ["entry summary", 5], ["import declaration", 4], ["export declaration", 4], ["輸入申告書", 5], ["輸出申告書", 5], ["수입신고", 5], ["수출신고", 5],
    ["申請書", 3], ["申请书", 3], ["申請表", 4], ["申请表", 4], ["表格", 2], ["填寫", 2], ["填写", 2], ["登記表", 3], ["登记表", 3], ["請假單", 4], ["请假单", 4], ["請假條", 4], ["请假条", 4], ["申請單", 4], ["申请单", 4], ["報名表", 4], ["报名表", 4], ["同意書", 3], ["同意书", 3], ["問卷", 3], ["问卷", 3], ["調查表", 3], ["调查表", 3],
    ["registration form", 4], ["consent form", 4], ["permission slip", 4], ["questionnaire", 3], ["leave request", 4], ["order form", 3], ["anmeldeformular", 4], ["einverstandniserklarung", 3], ["formulaire d'inscription", 4], ["fiche de renseignements", 4], ["formulario de inscripcion", 4],
    ["申込書", 4], ["記入", 2], ["届出書", 3], ["届", 1], ["신청서", 4], ["작성", 1.5], ["서식", 2],
    ["solicitud", 3], ["formulario", 3], ["formulaire", 3], ["demande de", 2], ["antrag", 3], ["formular", 3], ["modulo", 2], ["domanda", 2],
    ["formulario", 3], ["requerimento", 3],
    // ko
    ["동의서", 4], ["신고서", 3], ["지원서", 4], ["신청인", 3], ["작성해 주시기 바랍니다", 3],
  ],
  id_card: [
    ["identity card", 4], ["identification card", 4], ["national id", 3], ["id card", 3], ["id no", 2], ["date of birth", 1], ["dob", 1.5],
    ["身分證", 4], ["身份证", 4], ["居民身份证", 4], ["公民身份号码", 4], ["國民身分證", 4], ["中華民國", 1], ["統一編號", 1], ["签发机关", 3], ["有效期限", 1],
    ["住址", 1], ["民族", 2], ["出生", 1], ["性別", 1], ["性别", 1],
    ["マイナンバーカード", 4], ["個人番号カード", 4], ["在留カード", 4], ["住民基本台帳", 3],
    ["주민등록증", 6], ["신분증", 3],
    ["documento nacional de identidad", 6], ["dni", 1], ["carte nationale d'identite", 4], ["carte d'identite", 4], ["personalausweis", 4],
    ["carta d'identita", 6], ["carta di identita", 6], ["cartao de cidadao", 6], ["carteira de identidade", 5], ["identidad", 1], ["identite", 1],
    // ko
    ["외국인등록증", 6], ["영주증", 4],
    // es / pt / it
    ["credencial para votar", 7], ["instituto nacional electoral", 4], ["cedula de ciudadania", 7], ["cedula de identidad", 7], ["permiso de residencia", 5], ["titulo de residencia", 5], ["permesso di soggiorno", 6], ["registro geral", 3],
  ],
  passport: [
    ["passport", 4], ["passeport", 4], ["pasaporte", 4], ["passaporto", 4], ["passaporte", 4], ["reisepass", 4],
    ["護照", 4], ["护照", 4], ["旅券", 4], ["パスポート", 4], ["여권", 4], ["nationality", 1.5], ["place of birth", 1.5], ["date of expiry", 1.5],
    ["date of issue", 1], ["authority", 1], ["nationalite", 1.5], ["staatsangehorigkeit", 1.5], ["nacionalidad", 1.5], ["nazionalita", 1.5],
  ],
  drivers_license: [
    ["driver license", 4], ["driver's license", 4], ["drivers license", 4], ["driving licence", 4], ["driving license", 4], ["driver licence", 4], ["初次领证日期", 3], ["class c", 2],
    ["restrictions", 1.5], ["endorsements", 2], ["donor", 1], ["駕照", 4], ["駕駛執照", 4], ["驾驶证", 4], ["机动车驾驶证", 4], ["准驾车型", 4],
    ["運転免許証", 4], ["免許証", 3], ["公安委員会", 2], ["운전면허증", 4], ["licencia de conducir", 6], ["permiso de conducir", 6], ["carnet de conducir", 6],
    ["permis de conduire", 4], ["fuhrerschein", 4], ["patente di guida", 6], ["carteira de motorista", 6], ["carta de conducao", 6], ["carteira nacional de habilitacao", 6],
    // ko
    ["적성검사", 2], ["갱신기간", 2], ["1종보통", 3], ["2종보통", 3], ["1종 보통", 3], ["2종 보통", 3],
    // es / pt
    ["permiso de conduccion", 6], ["licencia de conduccion", 6], ["licencia para conducir", 6], ["cat. hab.", 3],
  ],
  other: [
    ["dear", 1], ["sincerely", 1.5], ["regards", 1], ["yours faithfully", 1.5], ["敬啟者", 1.5], ["此致", 1.5], ["敬上", 1], ["拝啓", 1.5], ["敬具", 1.5],
    ["estimado", 1], ["atentamente", 1.5], ["cordialement", 1.5], ["sehr geehrte", 1.5], ["mit freundlichen grussen", 1.5], ["cordiali saluti", 1.5], ["atenciosamente", 1.5],
    // ko / es / pt / it
    ["위임장", 4], ["견적서", 4], ["이력서", 4], ["안내드립니다", 1.5], ["asunto", 1.5], ["assunto", 2], ["com os melhores cumprimentos", 2], ["vimos informar", 2], ["vimos por este meio", 2], ["oggetto", 1.5], ["distinti saluti", 1.5], ["con la presente", 2], ["변경 안내", 3], ["안내해 드립니다", 2], ["안녕하세요", 1], ["안녕하십니까", 1.5], ["문의하여 주시기 바랍니다", 1.5], ["변경될 예정", 2], ["modificacion de las condiciones", 3], ["modificacion unilateral", 4], ["le informamos", 2], ["le comunicamos", 2], ["alteracao das condicoes", 3], ["informamos que", 1.5], ["modifica unilaterale", 4], ["proposta di modifica", 3], ["la informiamo", 2], ["le comunichiamo", 2], ["정기점검 안내", 3], ["양해하여 주시기 바랍니다", 2], ["입주민 여러분", 2], ["estimadas familias", 2], ["les comunicamos", 2], ["reciban un cordial saludo", 3], ["un cordial saludo", 2],
  ],
};
