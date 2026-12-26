/**
 * Words printed in front of values and over columns on invoices, receipts and bank statements:
 * Chinese (simplified and traditional are folded together), English, Japanese, German, French,
 * Spanish, Italian, Portuguese. Korean and the other scripts are in `labels-other.ts`.
 */
import { OTHER_INVOICE_LABELS, OTHER_ITEM_COLUMNS, OTHER_STATEMENT_COLUMNS, OTHER_STATEMENT_LABELS } from "./labels-other.ts";
import type { StatementColumn } from "./types.ts";
import { labels } from "./view.ts";

export type InvoiceLabel =
  | "code" | "number" | "checkCode" | "date" | "dueDate" | "buyer" | "seller" | "name" | "taxId" | "buyerTaxId" | "sellerTaxId"
  | "address" | "addressPhone" | "phone" | "bankAccount" | "bank" | "account" | "words" | "wordsOrTotal" | "payable" | "total" | "subtotal" | "tax" | "discount" | "extra"
  | "paid" | "change" | "remarks" | "payee" | "reviewer" | "drawer" | "payment" | "currency" | "otherDate" | "other";

export const INVOICE_LABELS = labels<InvoiceLabel>({
  code: "发票代码",
  number:
    "发票号码|票据号码|发票编号|发票号|单号|小票号|小票单号|流水号|交易号|订单号|订单编号|单据号|单据编号|收据编号|收据号码|invoice number|invoice no|invoice nr|invoice #|invoice id|inv no|inv #|bill no|bill number|bill #|receipt no|receipt number|receipt #|receipt id|" +
    "transaction no|transaction #|trans #|trans no|ticket no|ticket #|order no|order number|order #|rechnungsnummer|rechnungs-nr|rechnungsnr|rechnung nr|belegnummer|beleg-nr|bon-nr|facture n°|facture no|facture nº|numero de facture|n° de facture|n° facture|ticket n°|factura n°|factura nº|factura no|numero de factura|n° factura|nº factura|" +
    "numero fattura|fattura n°|fattura n|fattura nr|n° fattura|scontrino n|documento n|numero da fatura|fatura n°|fatura nº|fatura no|nota fiscal n°|n° de factura|nº de factura|num. factura|n.º factura|serie y folio|folio interno|factura simplificada|factura simplificada nº|n° ticket|nº ticket|n° de documento|nº de documento|" +
    "n.º da fatura|fatura n.º|n° da fatura|nº da fatura|fatura simplificada|fatura simplificada nº|fatura simplificada n.º|fatura-recibo n.º|fatura-recibo nº|fatura-recibo|n.º do documento|documento n.º|n° da nota|n.º do recibo|recibo n.º|recibo nº|nfc-e nº|nfs-e nº|numero da nota|numero da nfs-e|numero da nf-e|comp. nro|comprobante nro|nro. de comprobante|nota fiscal nº|numero documento|numero della fattura|fattura numero|documento nr|documento commerciale n|ricevuta n|ricevuta fiscale n|請求書番号|請求番号|請求書no|伝票番号|領収書番号|レシート番号|レシートno|取引番号|伝票no",
  checkCode: "校验码|随机码",
  date:
    "开票日期|开具日期|开立日期|发票日期|日期|时间|交易时间|交易日期|消费时间|销售日期|下单时间|invoice date|date of issue|issue date|issued on|date issued|billing date|bill date|transaction date|receipt date|date|rechnungsdatum|ausstellungsdatum|belegdatum|datum|rechnung vom|date de facturation|date de facture|facture du|date d'emission|" +
    "fecha de factura|fecha de emision|fecha factura|fecha|fecha de expedicion|fecha expedicion|fecha y hora|fecha/hora|fecha hora|fecha y hora de emision|data fattura|data di emissione|data emissione|data documento|data e ora|data/ora|data ora|data de emissao|data da emissao|data emissao|data da fatura|data e hora|data/hora|data da venda|emitido em|data|請求日|発行日|請求書発行日|お取引日|取引日|日付|日時|ご利用日",
  dueDate:
    "付款期限|付款截止日|付款到期日|到期日|到期日期|缴款期限|due date|payment due date|payment due|pay by|due by|due on|date due|zahlbar bis|fallig am|falligkeitsdatum|falligkeit|zahlungsziel|date d'echeance|echeance|date limite de paiement|fecha de vencimiento|fecha vencimiento|fecha de vto. para el pago|fecha de vto para el pago|fecha de vto|vto. pago|vencimiento|vence el|fecha limite de pago|fecha limite|pagar antes de|paguese antes de|pague antes del|data di scadenza|data scadenza|scadenza pagamento|scadenza|pagare entro|da pagare entro|da pagare entro il|data de vencimento|data vencimento|vencimento|vence em|data limite de pagamento|data limite|pagar ate|支払期限|お支払期限|支払期日|お支払い期限",
  buyer:
    "购买方名称|购方名称|购货单位名称|购货单位|购买方信息|购买方|买方名称|买方|买受人|买受方|客户名称|客户|付款单位|付款方|付款人|交款单位|抬头|发票抬头|bill to|billed to|invoice to|sold to|buyer|customer name|customer|client name|client|billing address|received from|guest name|guest|prepared for|rechnungsempfanger|rechnung an|kunde|facture a|facturer a|facturar a|" +
    "tomador de serviços|tomador do serviço|tomador dos serviços|tomador|apellido y nombre / razón social|apellido y nombre/razón social|cliente|destinatario|intestato a|spett.le|spettabile|cessionario|cessionario/committente|committente|datos del cliente|nombre del cliente|receptor|adquirente|adquiriente|comprador|tomador|exmo.(s) sr.(s)|exmo(s) sr(s)|exmos. senhores|exmos. srs|dados do cliente|nome do cliente|destinatario/remetente|adresse de facturation|請求先|宛先|お客様名|ご請求先",
  seller:
    "销售方名称|销方名称|销货单位名称|销货单位|销售方信息|销售方|卖方名称|卖方|营业人名称|营业人|开票单位|收款单位|收款方|商户名称|商户名|商家名称|商家|店名|门店名称|门店|店铺|seller|vendor|supplier|issued by|merchant|sold by|biller|verkaufer|lieferant|rechnungssteller|vendeur|fournisseur|emetteur|vendedor|proveedor|emisor|datos del emisor|expedido por|emitido por|fornitore|venditore|cedente|cedente/prestatore|emittente|emesso da|esercente|fornecedor|emitente|prestador|prestador de servicos|dados do emitente|" +
    "発行者|発行元|請求元|販売者|販売店",
  name: "名称|单位名称|公司名称|company name|company|firma|raison sociale|razon social|nombre o razon social|nombre/razon social|ragione sociale|denominazione|denominazione sociale|razao social|nome/razao social|nome / razao social|会社名",
  taxId:
    "统一社会信用代码/纳税人识别号|纳税人识别号/统一社会信用代码|纳税人识别号|统一社会信用代码|纳税人登记号|税号|统一编号|统编|tax id|tax id no|tax id number|tax no|tax number|tin|ein|vat no|vat number|vat reg no|vat reg. no|vat registration no|vat registration number|vat id|gst no|gst reg no|gst number|gstin|abn|ust-idnr|ust-id-nr|ust-id|ust.-idnr|ust.-id-nr|umsatzsteuer-id|umsatzsteuer-identifikationsnummer|uid|" +
    "steuernummer|steuer-nr|st.-nr|n° tva|tva intracommunautaire|n° tva intracommunautaire|n° tva intracom|tva intracom|siret|nif|cif|nif/cif|cif/nif|rfc|nif/nie|nif/nipc|n.i.f|c.i.f|r.f.c|dni/nif|nif/dni|dni|nit|n.i.t|nit/cc|ruc|r.u.c|p. iva|partita iva|partita iva/codice fiscale|p. iva/c.f|p. iva e c.f|c.f. e p. iva|c.f./p. iva|c. f|codice fiscale|cod. fiscale|cnpj|cnpj / cpf|cpf / cnpj|cpf|nipc|contribuinte|contribuinte n.º|n.º contribuinte|cuit|rut|登録番号|事業者登録番号|適格請求書発行事業者登録番号",
  buyerTaxId: "购买方税号|购方税号|买方统编|买方统一编号|买方税号|买受人统一编号|客户税号|buyer tax id|customer vat no|customer vat id|customer tax id|your vat no|ihre ust-idnr|nif del cliente|nif cliente|nif do cliente|contribuinte do cliente|cpf do cliente|cpf do consumidor|cpf consumidor|cpf/cnpj do consumidor|cnpj/cpf do consumidor|consumidor cpf|consumidor - cpf|cpf na nota|nit cliente|nit del cliente|p. iva cliente|rfc receptor|rfc del receptor",
  sellerTaxId: "销售方税号|销方税号|卖方统编|卖方统一编号|卖方税号|营业人统编|营业人统一编号|seller tax id|our vat no|supplier vat no|unsere ust-idnr|rfc emisor|rfc del emisor",
  address: "地址|单位地址|公司地址|address|adresse|anschrift|direccion|domicilio|domicilio fiscal|indirizzo|sede legale|endereco|morada|住所|所在地",
  addressPhone: "地址、电话|地址,电话|地址及电话|地址电话|地址/电话",
  phone: "电话|联系电话|电话号码|客服电话|tel|phone|telephone|phone no|telefon|telefono|telefone|téléphone|電話番号",
  bankAccount: "开户行及账号|开户银行及账号|开户行、账号|开户行账号|开户行/账号",
  bank: "开户行|开户银行|银行名称|bank name|bank|bankverbindung|banque|banco|banca|振込先",
  account: "银行账号|账号|银行账户|account no|account number|account #|iban|konto|kontonummer|口座番号",
  words:
    "价税合计(大写)|价税合计大写|合计(大写)|总计(大写)|合计大写|总计大写|金额(大写)|金额大写|大写金额|人民币(大写)|人民币大写|(大写)|大写|合计人民币(大写)|合计人民币大写|合计金额(大写)|合计金额大写|总计新台币(中文大写)|总计新台币(大写)|新台币(大写)|总计新台币|中文大写|人民币金额大写|amount in words|total in words|in words|importe en letras|en lettres|in worten",
  wordsOrTotal: "价税合计",
  payable:
    "(小写)|小写|小写金额|价税合计(小写)|应付|应付金额|应付总额|应付款|应付合计|实付|实付金额|实付款|实付合计|应收|应收金额|应收合计|应缴金额|本次应付|支付金额|付款金额|total due|amount due|balance due|due|amount payable|total payable|total amount due|total to pay|please pay|to pay|zahlbetrag|zu zahlen|zu zahlender betrag|rechnungsbetrag|net a payer|total a payer|" +
    "montant a payer|total a pagar|importe a pagar|importe total a pagar|a pagar|da pagare|totale da pagare|totale a pagare|importo da pagare|totale dovuto|netto a pagare|valor a pagar|valor a pagar r$|total a pagar r$|liquido a pagar|ご請求金額|ご請求額|御請求金額|御請求額|請求金額|お支払金額|お支払い金額|お買上金額|お買上げ金額|お買い上げ金額|お会計",
  total:
    "总计|总金额|总额|合计金额|合计|总价|消费金额|消费合计|订单金额|总计金额|发票金额|含税总额|含税金额|grand total|invoice total|total amount|total incl. tax|total incl tax|total incl. vat|total incl vat|total including tax|total inc gst|total|bill total|gesamtbetrag|gesamtsumme|gesamt|summe|endbetrag|bruttobetrag|summe brutto|total ttc|montant ttc|montant total|total factura|importe total|importe|total con iva|total iva incluido|total iva incl|total (iva incluido)|total eur|" +
    "total general|totale complessivo|totale fattura|totale documento|totale generale|totale ivato|totale iva inclusa|totale euro|importo totale|importo|totale|total geral|valor total|valor total r$|total r$|valor total da nota|valor total da nota fiscal|total da fatura|total do documento|total com iva|total fatura|合計|総計|税込合計|総合計|合計金額|税込金額|領収金額",
  subtotal:
    "小计|不含税金额|不含税合计|金额合计|销售额|销售额合计|应税销售额|未税金额|未税合计|未税销售额|商品合计|商品金额|商品总额|原价合计|原价总计|原价金额|原价|货款|sub total|subtotal|sub-total|sub.total|sub. total|net amount|net total|net|total excl. tax|total excl tax|total excl. vat|total ex vat|total excluding tax|amount before tax|taxable amount|goods total|merchandise|nettobetrag|netto|zwischensumme|nettosumme|summe netto|total ht|montant ht|" +
    "sous-total|base imponible|total base imponible|importe neto|total neto|total sin iva|subtotale|imponibile|totale imponibile|base tributavel|base de incidencia|incidencia|total iliquido|iliquido|valor iliquido|total sem iva|total s/ iva|valor total dos produtos|valor dos produtos|total liq|小計|税抜合計|税抜金額|課税対象額|税抜小計",
  tax:
    "税额|税额合计|合计税额|营业税|营业税额|增值税|增值税额|税金|税费|稅|tax|sales tax|state tax|total tax|tax total|tax amount|vat|vat amount|total vat|gst|hst|pst|qst|ust|ust.|mwst|mwst.|umsatzsteuer|mehrwertsteuer|zzgl. ust|zzgl. mwst|zzgl|tva|montant tva|total tva|dont tva|iva|imposta|imposte|totale iva|di cui iva|totale imposta|importo iva|total iva|cuota iva|cuota|total cuota|total impuestos|i.v.a|iva incluido|valor do iva|total do iva|valor do icms|消费税|内消费税|消费税额|消费税等|内税|外税|うち消費税|(内消費税|内消費税等",
  discount: "优惠|优惠金额|折扣|折扣金额|折让|减免|优惠券|会员优惠|抹零|discount|less discount|total discount|total disc|total savings|coupon|savings|rabatt|nachlass|skonto|remise|descuento|descuentos|dto|total descuento|sconto|sconti|totale sconti|desconto|descontos|值引|值引き|割引|割引額",
  extra: "运费|配送费|包装费|服务费|餐盒费|shipping|shipping & handling|freight|delivery|delivery fee|handling|tip|gratuity|service charge|versand|versandkosten|frais de port|livraison|envio|gastos de envio|portes|propina|servicio|cubierto|spedizione|spese di spedizione|trasporto|coperto|servizio|frete|valor do frete|taxa de servico|taxa de entrega|gorjeta|送料|サービス料",
  paid:
    "微信支付|微信|支付宝|云闪付|现金|现金支付|刷卡|银行卡|信用卡|储值卡|会员卡支付|实收|实收金额|收款|收您|已付|已付金额|付现|悠游卡|一卡通|cash|visa|mastercard|amex|american express|debit card|credit card|card|debit|credit|eftpos|contactless|amount paid|amount tendered|tendered|paid|payment|payments|deposit paid|girocard|ec-karte|ec-cash|bar|gegeben|kartenzahlung|especes|carte bancaire|cb|" +
    "efectivo|en efectivo|entregado|tarjeta|tarjeta bancaria|tarjeta de credito|tarjeta de debito|pago con tarjeta|importe pagado|pagado|bizum|contanti|contante|pagamento contante|pagamento contanti|pagamento elettronico|importo pagato|pagato|bancomat|carta|carta di credito|carta di debito|dinheiro|cartao|cartao de credito|cartao de debito|multibanco|mb way|pix|valor pago|recebido|现金|お預り|お預かり|お預り金額|クレジット|クレジットカード|電子マネー|paypay|交通系",
  change: "找零|找赎|找零金额|找续|change|changed|change due|hange due|hange|cash change|ruckgeld|wechselgeld|zuruck|rendu|monnaie|cambio|su cambio|vuelto|resto|troco|troco r$|お釣り|お釣|お釣銭|釣銭|おつり",
  remarks: "备注|备考|附注|摘要说明|remarks|remark|notes|note|memo|bemerkung|bemerkungen|remarques|observaciones|notas|note:|causale|observacoes|informacoes complementares|備考",
  payee: "收款人",
  reviewer: "复核|复核人",
  drawer: "开票人|开票员|填票人|经手人|制单人",
  payment: "支付方式|付款方式|结算方式|收款方式|支付渠道|payment method|paid by|payment type|payment by|zahlungsart|mode de paiement|forma de pago|metodo de pago|medio de pago|metodo di pagamento|modalita di pagamento|modalita pagamento|forma de pagamento|meio de pagamento|modo de pagamento|metodo de pagamento|支払方法|お支払方法",
  currency: "币种|币别|货币|currency|wahrung|devise|moneda|moeda|valuta|divisa|通貨",
  otherDate:
    "入住日期|退房日期|入住|退房|arrival date|arrival|departure date|departure|check-in date|check-in|check in|check-out date|check-out|check out|checkout|valid until|valid through|expires on|expires|expiry date|return by|anreise|abreise|date d'arrivee|date de depart|チェックイン|チェックアウト|到着日|出発日|有効期限|" +
    "订单时间|订单日期|打印时间|打印日期|送货日期|交货日期|order date|delivery date|service date|ship date|print date|leistungsdatum|lieferdatum|bestelldatum|date de livraison|date de commande|fecha de entrega|fecha de pedido|fecha de operacion|data consegna|data dell'ordine|data de entrega|data da saida|data do pedido|納品日|印刷日時",
  other:
    "项目名称|商品名称|货物或应税劳务、服务名称|货物或应税劳务名称|品名|规格型号|规格|型号|密码区|机器编号|机器号码|机号|台号|桌号|人数|收银员|收银机|收银|营业员|导购|会员卡号|会员号|会员|积分|开户行名称|合同编号|合同号|客户编号|开票机号|主管税务局|印制单位|网址|备案号|" +
    "guest folio|customer no|customer number|customer id|customer #|client no|account manager|p.o. number|po number|po #|po no|purchase order|reference|your reference|our reference|ship to|deliver to|terms|payment terms|bank details|bic|swift|swift code|sort code|routing number|page|cashier|register|register #|store|store #|store no|server|table|table #|guests|terminal|auth code|approval" +
    "kundennummer|kunden-nr|kundennr|bestellnummer|auftragsnummer|leistungszeitraum|kasse|bediener|blz|seite|numero client|n° client|numero de cliente|n° de cliente|nº de cliente|nº cliente|codigo de cliente|n° de pedido|nº de pedido|pedido|albaran|cajero|cajera|mesa|caja|camarero|comensales|uso cfdi|regimen fiscal|folio fiscal|uuid|lugar de expedicion|condiciones de pago|caixa|operador|chave de acesso|protocolo de autorizacao|natureza da operacao|inscricao estadual|condicoes de pagamento|qtd. total de itens|qtde. total de itens|" +
    "codice cliente|cassa|cassiere|operatore|tavolo|coperti|codice destinatario|regime fiscale|tipo documento|condizioni di pagamento|numero ordine|ordine n|"  +
    "客户管理番号|担当|担当者|レジ|レジno|点数|お買上点数|件名|" +
    // How many, not how much.
    "total items|total item|total item(s)|total itms|total qty|total quantity|total pcs|total pieces|total units|number of items|no. of items|item count|items sold|总件数|合计件数|总数量|合计数量|数量合计|商品件数|件数|合計点数|総点数|振込手数料|支払条件",
}, ...OTHER_INVOICE_LABELS);

export type ItemColumn = "index" | "name" | "spec" | "unit" | "quantity" | "unitPrice" | "amount" | "taxRate" | "tax" | "gross" | "code" | "note" | "date";

export const ITEM_COLUMNS = labels<ItemColumn>({
  index: "序号|编号|项次|行号|序|no|no.|nr|nr.|#|pos|pos.|item no|line|item #|s/n|番号|n°",
  name:
    "项目名称|货物或应税劳务、服务名称|货物或应税劳务名称|货物或应税劳务服务名称|货物名称|服务名称|品名|品名及规格|品名规格|名称|商品名称|商品|商品名|产品名称|产品|品项|项目|菜名|菜品|菜品名称|物品名称|费用名称|内容|收费项目|description|item description|description of goods|goods|item|items|product|products|product description|article|service|services|details|particulars|activity|work|" +
    "bezeichnung|beschreibung|leistung|artikel|artikelbezeichnung|position|designation|libelle|produit|prestation|descripcion|concepto|conceptos|articulo|articulos|producto|productos|producto/servicio|servicio|detalle|descripcion del producto|descripcion del servicio|descrizione|prodotto|prodotti|articolo|articoli|servizio|servizi|bene/servizio|prestazione|prestazioni|descrizione articolo|voce|descricao|descricao do produto|descricao dos produtos|descricao do servico|produto|produtos|produto/servico|servico|servicos|artigo|artigos|designacao|mercadoria|品目|品名|商品名|内容|項目|摘要|明細",
  spec: "规格型号|规格|型号|规格/型号|spec|specification|model|size|仕様|型番|規格",
  unit: "单位|计量单位|unit|uom|units|einheit|einh.|eh|unite|unidad|clave unidad|unita|u.m.|um|unidade|unid|unid.|und|単位",
  quantity: "数量|件数|数|qty|quantity|qty.|hours|hrs|qty/hrs|quantity/hours|menge|anzahl|stk|stuck|quantite|qte|cantidad|cant.|cant|unidades|uds|uds.|ud.|quantita|q.ta|qta|q.t|pezzi|quantidade|qtd|qtde|qtd.|qtde.|quant|quant.|個数|点数|数量(個)",
  unitPrice:
    "单价|单价(元)|含税单价|不含税单价|售价|价格|unit price|unit cost|price|rate|price each|each|cost|hourly rate|price per unit|einzelpreis|e-preis|ep|stuckpreis|preis|prix unitaire|p.u.|pu|prix unitaire ht|pu ht|p.u. ht|prix|precio unitario|precio|p. unitario|precio ud|precio ud.|precio/ud|precio unit|precio unit.|p. unit|p. unit.|p.unit|p.unit.|p.v.p|p.v.p.|prezzo unitario|prezzo|prezzo unit|prezzo unit.|prezzo un.|costo unitario|importo unitario|preco unitario|preco|preco unit|preco unit.|preco un|preco un.|valor unitario|valor unit|valor unit.|v. unit|v. unit.|vl. unit|vl. unit.|vl unit|vlr unit|vlr. unit.|単価|税抜単価",
  amount:
    "金额|金额(元)|不含税金额|合计金额|小计|总价|合计|总额|销售额|amount|total|line total|total price|extended price|ext. price|ext price|net amount|net|net price|subtotal|sub total|value|amount due|gesamtpreis|gesamt|betrag|g-preis|gp|summe|netto|nettobetrag|montant|montant ht|total ht|importe|importe total|total linea|total neto|importo|importo totale|totale|totale riga|prezzo totale|valor|valor total|v. total|v.total|vl. total|vl total|vlr total|vlr. total|total liquido|total liq|total liq.|preco total|金額|税抜金額|小計",
  taxRate: "税率/征收率|税率|税率(%)|征收率|tax rate|vat rate|tax %|vat %|% vat|% tax|gst %|ust-satz|ust.-satz|mwst.-satz|mwst-satz|ust %|ust. %|mwst %|mwst. %|taux tva|tva %|% tva|% iva|iva %|%iva|tipo iva|tipo de iva|aliquota|aliquota iva|aliq|aliq.|taxa iva|taxa de iva|消费税率|税率区分",
  tax: "税额|税金|tax|vat|tax amount|vat amount|gst|ust|ust.|mwst|mwst.|ust-betrag|tva|montant tva|iva|imposta|cuota|cuota iva|valor iva|消费税|消费税额",
  gross: "价税合计|含税金额|总金额|gross|gross amount|total incl. vat|total incl vat|total incl. tax|amount incl. vat|brutto|bruttobetrag|total ttc|montant ttc|税込金額|税込",
  code: "商品编码|商品编号|编码|货号|条码|税收分类编码|sku|item code|product code|code|article no|part no|part number|art.-nr|art.-nr.|artikelnummer|artikel-nr|reference|ref|ref.|codigo|cod|cod.|cod. prod|referencia|ncm|ncm/sh|clave prodserv|codice|codice articolo|cod. art|cod. art.|商品コード|コード",
  note: "备注|说明|remarks|remark|notes|note|comments|bemerkung|备考|備考",
  date: "日期|date|datum|fecha|data|日付|月日",
}, ...OTHER_ITEM_COLUMNS);

// ---------------------------------------------------------------------------
// Bank statements
// ---------------------------------------------------------------------------

export const STATEMENT_COLUMNS = labels<StatementColumn>({
  date:
    "交易日期|交易日|日期|记账日期|记账日|入账日期|入账日|账务日期|发生日期|交易时间日期|会计日期|date|transaction date|trans date|trans. date|txn date|posting date|post date|posted|date posted|booking date|entry date|buchungstag|buchungsdatum|buchung|datum|fecha|fecha operacion|fecha de operacion|f. operacion|date operation|date d'operation|data|data operazione|data contabile|data movimento|" +
    "取引日|お取引日|年月日|日付|取扱日",
  time: "交易时间|时间|time|transaction time|uhrzeit|heure|hora|ora|時刻|取引時刻|時間",
  valueDate: "起息日|起息日期|生效日|value date|value|valuta|wert|wertstellung|wertstellungstag|date valeur|date de valeur|fecha valor|f. valor|data valuta|起算日",
  summary:
    "摘要|交易摘要|交易类型|交易种类|业务摘要|业务类型|交易名称|交易说明|说明|明细|交易内容|交易项目|项目|用途摘要|description|transaction description|transaction details|transaction|transaction type|type|details|particulars|narrative|narration|activity|payment type and details|buchungstext|verwendungszweck|vorgang|umsatzart|buchungsinformationen|concepto|descripcion|detalle|libelle|" +
    "nature de l'operation|operation|operations|descrizione|causale|descrizione operazione|descricao|historico|lancamento|movimento|取引内容|お取引内容|取引区分|記号|適用|摘要欄",
  counterparty:
    "对方户名|对方名称|对方单位|对方单位名称|对方账户名称|对方账户名|对方信息|对手信息|交易对手|交易对手名称|对手户名|对手名称|对方姓名|收付款人|收/付款人|收(付)方名称|收付方名称|收付方|往来单位|转入/转出户名|counterparty|counterparty name|payee|payee/payer|beneficiary|beneficiary/remitter|name|to/from|empfanger|auftraggeber/empfanger|auftraggeber|begunstigter/zahlungspflichtiger|beguenstigter/zahlungspflichtiger|beneficiaire|" +
    "beneficiario|ordinante|相手先|お取引先",
  counterpartyAccount: "对方账号|对方账户|对方卡号|对方卡号/账号|对方账号/卡号|对手账号|对手账户|交易对手账号|收付方账号|收(付)方账号|对方行号账号|counterparty account|counterparty account number|account of payee|kontonummer|iban|kontonummer/iban|相手口座",
  memo: "附言|交易附言|备注|用途|留言|注记|备注信息|交易备注|客户附言|转账附言|附注|remarks|remark|memo|notes|note|comments|message|bemerkung|commentaire|observaciones|備考|メモ",
  reference: "流水号|交易流水号|交易流水|凭证号|凭证号码|凭证种类号码|交易序号|序号|票据号码|票据号|支票号码|支票号|交易编号|核心流水号|日志号|参考号|回单编号|reference|ref|ref.|ref no|ref. no|reference no|reference number|transaction id|transaction no|cheque no|cheque number|cheque|chq no|chq./ref. no|check no|check number|check #|check|referenz|belegnummer|beleg|numero|n°|no|no.|番号",
  debit:
    "借方|借方发生额|借方金额|借方发生|借方发生额(支取)|支出|支出金额|支取|支取金额|提出|提出金额|提款|提款金额|取款|转出|转出金额|付款|付款金额|付出|付出金额|扣款|扣款金额|出账|出账金额|支出(借方)|withdrawal|withdrawals|withdrawal amount|withdrawals/debits|debits/withdrawals|money out|paid out|payments out|debit|debits|debit amount|payment|payments|out|outflow|charges|amount debited|soll|belastung|belastungen|lastschrift|ausgang|" +
    "cargo|cargos|debe|adeudo|debit euros|debito|uscite|dare|addebiti|addebito|saida|saidas|debitos|出金|出金額|お支払金額|お支払い金額|支払金額|お引出し|お引出金額|引出金額|引出し",
  credit:
    "贷方|贷方发生额|贷方金额|贷方发生|贷方发生额(收入)|收入|收入金额|存入|存入金额|存款|存款金额|转入|转入金额|收款|收款金额|入账|入账金额|收入(贷方)|deposit|deposits|deposit amount|deposits/credits|credits/deposits|money in|paid in|payments in|credit|credits|credit amount|receipts|in|inflow|amount credited|haben|gutschrift|gutschriften|eingang|" +
    "abono|abonos|haber|ingreso|ingresos|credito|entrate|avere|accrediti|accredito|entrada|entradas|creditos|入金|入金額|お預り金額|お預かり金額|お預入れ|預入金額|お預け入れ額|預入れ",
  amount: "交易金额|发生额|金额|交易额|变动金额|收支金额|本次发生额|收/支金额|amount|transaction amount|net amount|betrag|umsatz|importe|montant|importo|valor|movement|取引金額|金額",
  direction: "借/贷|借贷|借贷标志|借贷方向|借贷别|借贷标识|收/支|收支|收支方向|收支标志|收支类型|资金流向|方向|dr/cr|cr/dr|d/c|c/d|debit/credit|credit/debit|s/h|soll/haben|dr|cr|入出金区分|入払区分|入払",
  balance:
    "余额|账户余额|联机余额|结余|结存|当前余额|交易后余额|本次余额|账面余额|账户结余|可用余额|交易余额|结余金额|balance|running balance|account balance|ledger balance|closing balance|balance after|available balance|saldo|kontostand|solde|saldo disponible|saldo contabile|残高|差引残高|お預り残高|現在高|差引き残高|お預かり残高|取引後残高",
  currency: "币种|币别|货币|货币代号|currency|ccy|wahrung|devise|moneda|divisa|通貨",
  branch: "网点|交易网点|交易行|分行|交易分行|交易机构|机构|开户机构|交易地点|交易场所|交易渠道|渠道|受理网点|branch|location|channel|filiale|agence|oficina|sucursal|取扱店|店番|取引店",
  other: "钞汇|现转标志|交易柜员|柜员号|操作员|会计凭证|行号|交易状态|状态|teller|status|category|code|kategorie",
}, ...OTHER_STATEMENT_COLUMNS);

export type StatementLabel =
  | "bank" | "holder" | "account" | "currency" | "period" | "periodStart" | "periodEnd" | "opening" | "closing" | "debitTotal" | "creditTotal" | "carried" | "printed" | "other";

export const STATEMENT_LABELS = labels<StatementLabel>({
  bank: "开户行|开户银行|开户网点|开户机构|银行名称|bank name|bank|institut|banque|banco|banca|金融機関名|銀行名",
  holder:
    "户名|客户姓名|姓名|客户名称|单位名称|账户名称|账户名|公司名称|存款人|存户姓名|开户人|持卡人|持卡人姓名|account holder|account name|customer name|name of account|name|customer|account of|kontoinhaber|inhaber|titular|titulaire|intestatario|intestato a|titolare|お名前|口座名義|名義人|お客様名|おなまえ",
  account:
    "账号|卡号|账户|客户账号|银行账号|账户号码|账号/卡号|卡号/账号|账(卡)号|交易账号|本方账号|存款账号|账户账号|account number|account no|account no.|account #|account num|acct no|acct number|a/c no|account|iban|card number|card no|kontonummer|konto-nr|konto|numero de cuenta|n° de cuenta|cuenta|numero de compte|n° de compte|compte n°|conto n|numero conto|n° conto|numero da conta|conta|口座番号|口座",
  currency: "币种|币别|货币|账户币种|currency|account currency|wahrung|devise|moneda|divisa|valuta|通貨",
  period:
    "起止日期|起讫日期|查询期间|查询日期|查询时间|查询起止日期|对账期间|对账单期间|对账日期|账单周期|账单期间|账期|交易期间|交易日期范围|日期范围|期间|明细期间|统计期间|查询区间|交易区间|时间范围|statement period|period|statement dates|period covered|for the period|date range|from|statement from|transactions from|zeitraum|abrechnungszeitraum|auszugszeitraum|kontoauszug vom|" +
    "periodo|periodo del|periode|periode du|du|periodo dal|dal|対象期間|照会期間|取引期間|ご照会期間",
  periodStart: "起始日期|开始日期|起日|开始日|查询起始日期|from date|start date|date from|opening date|von|desde|開始日",
  periodEnd: "终止日期|截止日期|结束日期|止日|结束日|查询截止日期|to date|end date|date to|closing date|statement date|as of|bis|hasta|終了日",
  opening:
    "期初余额|期初|上期结转|上月结转|上年结转|承前结余|承前|上期余额|上期结余|上期结存|期初结余|期初结存|起始余额|上月余额|上月结余|前期余额|上页余额|承上结余|承上余额|承上页结余|承上页余额|承前余额|承上期余额|前页余额|承前页|承上页|上日余额|昨日余额|结转余额|opening balance|beginning balance|starting balance|start balance|previous balance|balance brought forward|balance b/f|b/f balance|brought forward|b/f|balance b/fwd|balance forward|balance at start|anfangssaldo|alter saldo|alter kontostand|saldovortrag|startsaldo|" +
    "saldo inicial|saldo anterior|ancien solde|solde precedent|solde initial|solde debut|saldo iniziale|saldo precedente|前回残高|前月繰越|繰越残高|前残高|繰越|前月残高|前頁繰越",
  closing:
    "期末余额|期末|承后结余|结转下页|结余转下页|结转下期|结转下月|结转下年|本期余额|本期结余|本期结存|期末结余|期末结存|截止余额|月末余额|账户余额|当前余额|最终余额|结余金额|结余|closing balance|ending balance|end balance|new balance|current balance|balance at end|balance c/f|c/f balance|balance c/fwd|carried forward|balance carried forward|c/f|final balance|endsaldo|neuer saldo|neuer kontostand|schlusssaldo|kontostand|saldo final|saldo actual|nouveau solde|solde final|solde fin|saldo finale|saldo attuale|" +
    "今回残高|現在残高|最終残高|次月繰越|残高合計",
  debitTotal:
    "借方合计|借方发生额合计|借方总额|借方累计|支出合计|支出总额|支出总计|支取合计|支取总额|支取总计|提出合计|付款合计|转出合计|总支出|本期支出|本期支取|total withdrawals|total debits|total debit|total money out|total paid out|total payments|money out|withdrawals|summe belastungen|summe soll|total cargos|total debitos|total debits euros|totale uscite|totale addebiti|total saidas|お支払金額合計|出金合計|お引出し合計",
  creditTotal:
    "贷方合计|贷方发生额合计|贷方总额|贷方累计|收入合计|收入总额|收入总计|存入合计|存入总额|存入总计|收款合计|转入合计|总收入|本期收入|本期存入|total deposits|total credits|total credit|total money in|total paid in|total receipts|money in|deposits|summe gutschriften|summe haben|total abonos|total creditos|totale entrate|totale accrediti|total entradas|お預り金額合計|入金合計|お預入れ合計",
  carried: "合计|总计|小计|本页合计|本页小计|本月合计|累计|本年累计|本期合计|过次页|转下页|接下页|total|totals|subtotal|page total|summe|totale|totaux|合計|小計|計|次頁へ",
  printed: "打印日期|打印时间|制表日期|出具日期|对账单日期|print date|printed on|printed|date issued|issue date|erstellt am|出力日|作成日",
  other:
    "对账单编号|页码|第|客户编号|客户号|地址|电话|证件号码|证件类型|身份证号|印章|防伪码|验证码|sort code|routing number|branch|branch code|swift|bic|page|sheet number|statement number|statement no|customer number|customer id|phone|address|overdraft limit|available balance|interest rate|blz|bankleitzahl|kundennummer|auszug nr|blatt|店番|店名|支店|支店名|預金種目|種別",
}, ...OTHER_STATEMENT_LABELS);
