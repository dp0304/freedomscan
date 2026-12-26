/** The readers of invoices and statements on papers in Korean, Spanish, Portuguese, Italian and in other scripts. All names and numbers are made up. */
import { describe, expect, it } from "vitest";
import { readAmounts, readCellAmount, readDate } from "../src/finance/values.ts";
import { type BankStatement, checkTaxId, type Invoice, readInvoice, readStatement } from "../src/index.ts";
import { type Content, docPage } from "./helpers.ts";

const now = new Date("2026-12-22");
const read = (content: Content[], language: string): Invoice => readInvoice([docPage(content, { languages: [language] })], { now });
const statement = (content: Content[], language: string): BankStatement => readStatement([docPage(content, { languages: [language] })], { now });
const goods = (v: Invoice) => v.items.map((i) => [i.name, i.quantity, i.unitPrice, i.amount]);
const failed = (v: { checks: { id: string; ok: boolean }[] }): string[] => v.checks.filter((c) => !c.ok).map((c) => c.id);
const flows = (s: BankStatement) => s.rows.map((r) => [r.date, r.debit ?? 0, r.credit ?? 0, r.balance]);
const one = (s: string) => readCellAmount(s)?.value;

describe("Korean papers", () => {
  it("tells the two sides of a tax invoice apart, which stand next to each other", () => {
    const v = read([
      "# 전자세금계산서", "승인번호 20261127-10000000-00000417",
      [["공급자", "등록번호", "123-45-67891", "공급받는자", "등록번호", "000-00-00000"], ["", "상호", "보기상사 주식회사", "", "상호", "예시기획"], ["", "주소", "보기시 견본구 예시로 12", "", "주소", "예시시 보기구 견본로 34"]],
      [["작성일자", "공급가액", "세액"], ["2026-11-27", "1,250,000", "125,000"]],
      [["월일", "품목", "규격", "수량", "단가", "공급가액", "세액"], ["11 27", "사무용 의자", "A형", "5", "150,000", "750,000", "75,000"], ["11 27", "회의용 책상", "1200", "2", "250,000", "500,000", "50,000"]],
      "합계금액 1,375,000원",
    ], "ko");
    expect(v).toMatchObject({ kind: "invoice", country: "KR", currency: "KRW", number: { value: "20261127-10000000-00000417" }, date: { value: "2026-11-27" }, subtotal: { value: 1250000 }, tax: { value: 125000 }, total: { value: 1375000 } });
    expect(v.seller).toMatchObject({ name: { value: "보기상사 주식회사" }, taxId: { value: "1234567891" }, taxIdScheme: "kr_brn", taxIdValid: true, address: { value: "보기시 견본구 예시로 12" } });
    expect(v.buyer).toMatchObject({ name: { value: "예시기획" }, taxId: { value: "0000000000" } });
    expect(v.items[0]).toMatchObject({ name: "사무용 의자", spec: "A형", quantity: 5, unitPrice: 150000, amount: 750000, tax: 75000 });
    expect(goods(v)[1]).toEqual(["회의용 책상", 2, 250000, 500000]);
    expect(failed(v)).toEqual([]);
  });

  it("adds what is free of tax to the taxed sum of a receipt", () => {
    const v = read([
      "# 영수증", "보기마트 예시점", "2026-12-19 18:42",
      [["상품명", "단가", "수량", "금액"], ["우유 1L", "2,980", "2", "5,960"], ["사과 1봉", "9,900", "1", "9,900"], ["종량제봉투", "490", "1", "490"]],
      "과세물품가액 5,418", "부가세 542", "면세물품가액 10,390", "합계 16,350원", "신용카드 16,350",
    ], "ko");
    expect(v).toMatchObject({ kind: "receipt", currency: "KRW", date: { value: "2026-12-19" }, subtotal: { value: 5418 }, tax: { value: 542 }, total: { value: 16350 }, paymentMethod: "신용카드" });
    expect(goods(v)).toEqual([["우유 1L", 2, 2980, 5960], ["사과 1봉", 1, 9900, 9900], ["종량제봉투", 1, 490, 490]]);
    expect(failed(v)).toEqual([]);
    // Whose shop it is core knows; what stands on top may be a slogan.
    expect(v.seller.name).toBeUndefined();
  });

  it("reads the sum behind a word in brackets, and takes the rest of a heading for no name", () => {
    const v = read(["# 영수증", "판매자 정보", [["상호", "보기상점"], ["사업자등록번호", "123-45-67891"]], "2026-12-19 18:42", [["상품명", "수량", "금액"], ["충전 케이블", "2", "9,800"], ["거치대", "1", "12,900"]], "합계금액 (VAT 포함) 22,700원"], "ko");
    expect(v).toMatchObject({ total: { value: 22700 }, seller: { name: { value: "보기상점" }, taxId: { value: "1234567891" } } });
    expect(v.tax).toBeUndefined();
  });

  it("keeps the two sides of a delivery note apart that stand one below the other, also when the rows touch in a photo", () => {
    const page = docPage(["# 거래명세서", "거래일자 : 2026년 12월 8일", [["공급자", "상호", "보기문구", "대표 한지우"], ["공급받는자", "상호", "예시초등학교", "귀하"]], [["품목", "수량", "단가", "공급가액"], ["복사용지", "20", "4,500", "90,000"]], "합계금액 90,000원"], { languages: ["ko"] });
    const [table] = page.blocks.filter((b) => b.type === "table");
    // The page is a little askew: the box of the lower row begins above the end of the upper one.
    for (const c of table!.cells) if (c.row === 1) c.box = [c.box[0], c.box[1] - 6, c.box[2], c.box[3]];
    const v = readInvoice([page], { now });
    expect(v.seller.name?.value).toBe("보기문구");
    expect(v.buyer.name?.value).toBe("예시초등학교");
  });

  it("reads the list of an account", () => {
    const s = statement(["# 거래내역조회", "보기은행", "예금주: 김서연\t계좌번호: 000-000-000417", "조회기간: 2026-11-01 ~ 2026-11-30", [["거래일자", "적요", "찾으신금액", "맡기신금액", "거래후잔액"], ["2026-11-05", "급여", "0", "2,500,000", "3,704,550"], ["2026-11-08", "카드대금", "412,500", "0", "3,292,050"], ["2026-11-20", "월세", "560,000", "0", "2,732,050"]]], "ko");
    expect(s).toMatchObject({ currency: "KRW", bank: { value: "보기은행" }, holder: { value: "김서연" }, account: { value: "000-000-000417" }, periodStart: { value: "2026-11-01" }, periodEnd: { value: "2026-11-30" }, openingBalance: { value: 1204550 }, closingBalance: { value: 2732050 }, flagged: 0 });
    expect(flows(s)).toEqual([["2026-11-05", 0, 2500000, 3704550], ["2026-11-08", 412500, 0, 3292050], ["2026-11-20", 560000, 0, 2732050]]);
  });
});

describe("Spanish, Portuguese and Italian papers", () => {
  it("reads a Spanish invoice", () => {
    const v = read([
      "# Reformas Ejemplo S.L.", "NIF: B00000000", "# FACTURA", "Nº de factura: 2026/0417\tFecha de factura: 27/11/2026", "Fecha de vencimiento: 27/12/2026", "Facturar a: Comunidad Muestra 12",
      [["Concepto", "Cantidad", "Precio", "Importe"], ["Pintura del portal", "1", "850,00", "850,00"], ["Rodapié (m)", "12", "6,50", "78,00"]],
      "Base imponible\t928,00 €", "IVA 21%\t194,88 €", "Total factura\t1.122,88 €",
    ], "es");
    expect(v).toMatchObject({ kind: "invoice", currency: "EUR", number: { value: "2026/0417" }, date: { value: "2026-11-27" }, dueDate: { value: "2026-12-27" }, subtotal: { value: 928 }, tax: { value: 194.88 }, taxRate: 0.21, total: { value: 1122.88 }, seller: { name: { value: "Reformas Ejemplo S.L." } }, buyer: { name: { value: "Comunidad Muestra 12" } } });
    expect(goods(v)).toEqual([["Pintura del portal", 1, 850, 850], ["Rodapié (m)", 12, 6.5, 78]]);
    expect(failed(v)).toEqual([]);
  });

  it("knows the short invoice of a Spanish till; money handed over is no way to pay", () => {
    const v = read(["# Supermercado Ejemplo", "FACTURA SIMPLIFICADA 0417-000123", "19/12/2026 18:42", [["Descripción", "Importe"], ["2 x LECHE ENTERA 1L", "1,96"], ["PAN DE MOLDE", "1,35"]], "TOTAL\t3,31 €", "ENTREGADO\t5,00", "CAMBIO\t1,69"], "es");
    expect(v).toMatchObject({ kind: "receipt", number: { value: "0417-000123" }, total: { value: 3.31 }, seller: { name: { value: "Supermercado Ejemplo" } } });
    expect(v.items.map((i) => i.amount)).toEqual([1.96, 1.35]);
    expect(v.paymentMethod).toBeUndefined();
  });

  it("takes the one behind the counter, a tax number or the word for a signature for no part of the seller's name", () => {
    expect(read(["# Muestra Parking, S.A. - A00000417", "Entrada: 11/12/2026 17:02", "Salida: 11/12/2026 19:26", "Base imponible\t4,46 €", "IVA 21%\t0,94 €", "Importe\t5,40 €"], "es").seller.name?.value).toMatch(/^Muestra Parking, S\.A\.?$/);
    expect(read(["# FARMACIA MUESTRA", "Lda. Elena Castro Rubio", "Calle Muestra, 9 - 36200 Vigo", "09/12/2026 17:05", "TOTAL EUR\t8,40"], "es").seller.name?.value).toBe("FARMACIA MUESTRA");
    expect(read(["PARRILLA LA MUESTRA", "de Muestra Gastronómica S.R.L.", "CUIT 30-00000000-7", "12/12/2026 21:40", "TOTAL $\t18.200,00"], "es").seller.name?.value).toMatch(/^(?:PARRILLA LA MUESTRA|Muestra Gastronómica S\.R\.L\.?)$/);
  });

  it("keeps every letter of the tax numbers of Mexico and Italy, and knows by what names these numbers go", () => {
    const mx = read(["# Muestra Comercial S.A. de C.V.", "RFC: EKU9003173C9", "FACTURA A-417", "Fecha: 27/11/2026", "Cliente: Ejemplo Norte S.A. de C.V.\tRFC receptor: URE180429TM6", [["Descripción", "Cantidad", "Importe"], ["Servicio", "1", "1,000.00"]], "Total $ 1,000.00"], "es");
    expect([mx.seller.taxId?.value, mx.buyer.taxId?.value]).toEqual(["EKU9003173C9", "URE180429TM6"]);
    const id = (line: string, language: string) => read(["# Muestra", line, "FACTURA 417", "27/11/2026", "TOTAL\t10,00"], language).seller.taxId?.value;
    expect([id("NIT 900.000.417-0", "es"), id("C.F. FBBDRA90D17Z999R", "it"), id("P. IVA 01234567897", "it"), id("CPF 111.444.777-35", "pt"), id("RUC 20100000417", "es")]).toEqual(["9000004170", "FBBDRA90D17Z999R", "01234567897", "11144477735", "20100000417"]);
    // "P. IVA" is a number, not a tax of three thousand million.
    expect(read(["# Idraulica Campione", "P. IVA 03000000417", "Fattura n. 88/2026 del 03/12/2026", "Totale\t€ 231,80"], "it").tax).toBeUndefined();
  });

  it("gives the number on the left to the seller when the letter goes to the right", () => {
    const v = read(["# Idraulica Campione", "di Marco Verdi\tSpett.le", "Via Campione 7\tStudio Prova S.r.l.", "P. IVA 03000000417\tVia Prova 20", "Fattura n. 88/2026 del 03/12/2026", "Totale\t€ 231,80"], "it");
    expect(v.seller.taxId?.value).toBe("03000000417");
    expect(v.buyer.taxId).toBeUndefined();
  });

  it("takes what the tax was reckoned on for no tax", () => {
    const v = read(["# MODAS MUESTRA", "FACTURA SIMPLIFICADA 0088-1709", "18/12/2026 18:07", [["Artículo", "Cant.", "Precio"], ["Jersey lana", "1", "29,95"], ["Calcetines", "1", "7,95"]], "TOTAL A PAGAR\t37,90", "IVA incluido. Base 31,32 Cuota 6,58"], "es");
    expect(v).toMatchObject({ subtotal: { value: 31.32 }, tax: { value: 6.58 }, total: { value: 37.9 } });
    expect(failed(v)).toEqual([]);
  });

  it("reads the numbers of Portuguese and Brazilian invoices", () => {
    const pt = read([
      "# Oficina Exemplo, Lda.", "Contribuinte n.º 500000000", "Fatura FT 2026/417\tData: 27/11/2026", "Exmo.(s) Sr.(s)", "Condomínio Amostra",
      [["Artigo", "Qtd.", "Preço Unit.", "Total"], ["Mudança de óleo", "1", "45,00", "45,00"], ["Filtro", "2", "7,50", "15,00"]], "Total ilíquido\t60,00", "IVA 23%\t13,80", "Total a pagar\t73,80 €",
    ], "pt");
    expect(pt).toMatchObject({ currency: "EUR", number: { value: "FT 2026/417" }, subtotal: { value: 60 }, tax: { value: 13.8 }, total: { value: 73.8 }, buyer: { name: { value: "Condomínio Amostra" } } });
    expect(goods(pt)).toEqual([["Mudança de óleo", 1, 45, 45], ["Filtro", 2, 7.5, 15]]);
    const br = read([
      "DANFE\tDocumento Auxiliar da Nota Fiscal Eletrônica", "Nº 000.004.170\tSérie 1", "# Móveis Exemplo Ltda", "CNPJ 11.222.333/0001-81", "Data de emissão 27/11/2026",
      [["Descrição do produto", "Qtd.", "V. unit", "V. total"], ["Cadeira de madeira", "5", "190,00", "950,00"], ["Mesa lateral", "1", "300,00", "300,00"]], "Valor total da nota\tR$ 1.250,00",
    ], "pt");
    expect(br).toMatchObject({ country: "BR", currency: "BRL", number: { value: "000.004.170" }, total: { value: 1250 }, seller: { name: { value: "Móveis Exemplo Ltda" }, taxId: { value: "11222333000181" }, taxIdScheme: "br_cnpj", taxIdValid: true } });
    expect(goods(br)).toEqual([["Cadeira de madeira", 5, 190, 950], ["Mesa lateral", 1, 300, 300]]);
  });

  it("goes on behind the cover charge of an Italian restaurant", () => {
    const v = read(["# TRATTORIA ESEMPIO", "DOCUMENTO COMMERCIALE", "di vendita o prestazione", [["DESCRIZIONE", "IVA", "Prezzo(€)"], ["COPERTO", "10%", "4,00"], ["LASAGNE", "10%", "18,00"], ["ACQUA 1L", "10%", "2,50"]], "TOTALE COMPLESSIVO\t24,50", "di cui IVA\t2,23", "Pagamento elettronico\t24,50", "19-12-2026 21:14"], "it");
    expect(v).toMatchObject({ kind: "receipt", currency: "EUR", date: { value: "2026-12-19" }, tax: { value: 2.23 }, total: { value: 24.5 }, paymentMethod: "Pagamento elettronico" });
    expect(goods(v)).toEqual([["LASAGNE", undefined, 18, 18], ["ACQUA 1L", undefined, 2.5, 2.5]]);
    expect(failed(v)).toEqual([]);
  });

  it("asks the total whether a price is for one or for all of a line", () => {
    const amounts = (total: string) => read(["# Bar Ejemplo", "FACTURA SIMPLIFICADA", "19/12/2026", [["Artículo", "Cant.", "Precio"], ["Café", "2", "3,00"], ["Tostada", "1", "2,20"]], `Total ${total} €`], "es").items.map((i) => [i.quantity, i.unitPrice, i.amount]);
    expect(amounts("5,20")).toEqual([[2, undefined, 3], [1, 2.2, 2.2]]);
    expect(amounts("8,20")).toEqual([[2, 3, 6], [1, 2.2, 2.2]]);
  });
});

describe("papers in other scripts", () => {
  it("reads a Russian invoice; whose bank account it is says less than who sells", () => {
    const v = read([
      "Получатель: Филиал «Пример Банка»", "# Счет на оплату № 417 от 27 ноября 2026 г.", "Поставщик: ООО «Пример Сервис», ИНН 7700000000, КПП 770001001, г. Примерск, ул. Образцовая, д. 5", "Покупатель: ООО «Образец Плюс», ИНН 7800000000",
      [["№", "Товары (работы, услуги)", "Кол-во", "Ед.", "Цена", "Сумма"], ["1", "Обслуживание оборудования", "1", "мес", "18 500,00", "18 500,00"], ["2", "Замена блока питания", "2", "шт", "4 000,00", "8 000,00"]],
      "Итого: 26 500,00", "В том числе НДС 20%: 4 416,67", "Всего к оплате: 26 500,00",
    ], "ru");
    expect(v).toMatchObject({ kind: "invoice", currency: "RUB", number: { value: "417" }, date: { value: "2026-11-27" }, tax: { value: 4416.67 }, total: { value: 26500 }, seller: { name: { value: "ООО «Пример Сервис»" }, taxId: { value: "7700000000" } }, buyer: { name: { value: "ООО «Образец Плюс»" } } });
    expect(goods(v)).toEqual([["Обслуживание оборудования", 1, 18500, 18500], ["Замена блока питания", 2, 4000, 8000]]);
    expect(failed(v)).toEqual([]);
  });

  it("reads a Greek one", () => {
    const v = read([
      "# ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ", "Αριθμός: 417\tΗμερομηνία: 27/11/2026", "Εκδότης: ΤΕΧΝΙΚΗ ΔΕΙΓΜΑ Α.Ε.\tΑΦΜ: 000000000", "Πελάτης: ΥΠΟΔΕΙΓΜΑ Ε.Π.Ε.",
      [["Περιγραφή", "Ποσότητα", "Τιμή μονάδας", "Αξία"], ["Συντήρηση δικτύου", "2", "120,00", "240,00"], ["Καλώδιο", "10", "3,50", "35,00"]], "Καθαρή αξία\t275,00", "ΦΠΑ 24%\t66,00", "Πληρωτέο ποσό\t341,00 €",
    ], "el");
    expect(v).toMatchObject({ kind: "invoice", currency: "EUR", number: { value: "417" }, date: { value: "2026-11-27" }, subtotal: { value: 275 }, tax: { value: 66 }, taxRate: 0.24, total: { value: 341 }, seller: { name: { value: "ΤΕΧΝΙΚΗ ΔΕΙΓΜΑ Α.Ε." } }, buyer: { name: { value: "ΥΠΟΔΕΙΓΜΑ Ε.Π.Ε." } } });
    expect(goods(v)).toEqual([["Συντήρηση δικτύου", 2, 120, 240], ["Καλώδιο", 10, 3.5, 35]]);
  });

  it("reads a Thai one, whose years are Buddhist", () => {
    const v = read([
      "# ใบแจ้งหนี้", "เลขที่: INV6911-0417\tวันที่: 27/11/2569", "ลูกค้า: บริษัท ลูกค้าตัวอย่าง จำกัด",
      [["ลำดับ", "รายการ", "จำนวน", "ราคาต่อหน่วย", "จำนวนเงิน"], ["1", "บริการดูแลระบบ", "1", "12,000.00", "12,000.00"], ["2", "สายเคเบิล", "10", "150.00", "1,500.00"]], "รวมเป็นเงิน 13,500.00", "ภาษีมูลค่าเพิ่ม 7% 945.00", "ยอดชำระทั้งสิ้น 14,445.00", "ครบกำหนดชำระ: 27 ธันวาคม 2569",
    ], "th");
    expect(v).toMatchObject({ country: "TH", currency: "THB", number: { value: "INV6911-0417" }, date: { value: "2026-11-27" }, dueDate: { value: "2026-12-27" }, subtotal: { value: 13500 }, tax: { value: 945 }, total: { value: 14445 }, buyer: { name: { value: "บริษัท ลูกค้าตัวอย่าง จำกัด" } } });
    expect(goods(v)).toEqual([["บริการดูแลระบบ", 1, 12000, 12000], ["สายเคเบิล", 10, 150, 1500]]);
  });

  it("reads a Hindi one, with lakhs", () => {
    const v = read(["# कर चालान", "चालान संख्या: NT/417\tदिनांक: 27/11/2026", "ग्राहक का नाम: आदर्श ट्रेडर्स", [["क्रम", "विवरण", "मात्रा", "दर", "राशि"], ["1", "प्रिंटर", "10", "12,000.00", "1,20,000.00"], ["2", "स्याही", "4", "500.00", "2,000.00"]], "कुल योग ₹ 1,22,000.00"], "hi");
    expect(v).toMatchObject({ kind: "invoice", country: "IN", currency: "INR", number: { value: "NT/417" }, date: { value: "2026-11-27" }, total: { value: 122000 }, buyer: { name: { value: "आदर्श ट्रेडर्स" } } });
    expect(goods(v)).toEqual([["प्रिंटर", 10, 12000, 120000], ["स्याही", 4, 500, 2000]]);
    expect(failed(v)).toEqual([]);
  });

  it("reads an Arabic one from the right", () => {
    const v = read([
      "# فاتورة ضريبية", "رقم الفاتورة: 417", "التاريخ: 27/11/2026", "العميل: شركة النموذج",
      [["الإجمالي", "السعر", "الكمية", "الصنف"], ["240.00", "120.00", "2", "صيانة الشبكة"], ["35.00", "3.50", "10", "كابل"]], "ضريبة القيمة المضافة: 41.25", "الإجمالي المستحق: 316.25 ر.س",
    ], "ar");
    expect(v).toMatchObject({ kind: "invoice", country: "SA", currency: "SAR", number: { value: "417" }, date: { value: "2026-11-27" }, tax: { value: 41.25 }, total: { value: 316.25 }, buyer: { name: { value: "شركة النموذج" } } });
    expect(goods(v)).toEqual([["صيانة الشبكة", 2, 120, 240], ["كابل", 10, 3.5, 35]]);
    // A dinar has a thousand parts: 5.500 are five and a half.
    const kw = read(["# مطعم المثال", "الكويت", "27/11/2026", [["المبلغ", "الصنف", "العدد"], ["5.500", "مجبوس دجاج", "2"], ["1.800", "عصير برتقال", "2"], ["0.250", "ماء", "1"]], "المجموع: 7.550 د.ك"], "ar");
    expect(kw).toMatchObject({ currency: "KWD", total: { value: 7.55 } });
    expect(kw.items.map((i) => [i.name, i.quantity, i.amount])).toEqual([["مجبوس دجاج", 2, 5.5], ["عصير برتقال", 2, 1.8], ["ماء", 1, 0.25]]);
  });

  it("takes neither the euro's rate nor an address for a sum", () => {
    const bg = read(["# КАСОВА БЕЛЕЖКА", "19.12.2026 18:42", [["МЛЯКО", "1,55"], ["ХЛЯБ", "0,95"], ["ЯБЪЛКИ", "2,40"]], "ОБЩА СУМА EUR 4,90", "КУРС 1 EUR = 1,95583 BGN", "ОБЩА СУМА BGN 9,58"], "bg");
    expect(bg).toMatchObject({ kind: "receipt", currency: "EUR", total: { value: 4.9 } });
    const kk = read(["# ЧЕК", "19.12.2026 18:42", [["Сүт", "2", "480,00", "960,00"], ["Нан", "1", "180,00", "180,00"]], "ҚҚС Серия 60001 № 0000417", "Үлгі қаласы, Мысал көшесі, 14", "ЖИЫНЫ: 1140,00 ₸", "оның ішінде ҚҚС: 122,14"], "kk");
    expect(kk).toMatchObject({ currency: "KZT", tax: { value: 122.14 }, total: { value: 1140 } });
  });

  it("reads Russian and Arabic statements", () => {
    const ru = statement(["# Выписка по счету", "АО «Образец Банк»", "Клиент: Петрова Анна Сергеевна", "Счет: 40817810000000000417", "Период: 01.11.2026 - 30.11.2026", [["Дата", "Описание операции", "Приход", "Расход", "Остаток"], ["05.11.2026", "Зарплата", "85 000,00", "", "97 480,55"], ["12.11.2026", "Оплата аренды", "", "35 000,00", "62 480,55"]], "Исходящий остаток: 62 480,55 руб."], "ru");
    expect(ru).toMatchObject({ currency: "RUB", bank: { value: "АО «Образец Банк»" }, holder: { value: "Петрова Анна Сергеевна" }, account: { value: "40817810000000000417" }, periodStart: { value: "2026-11-01" }, openingBalance: { value: 12480.55 }, closingBalance: { value: 62480.55 }, flagged: 0 });
    expect(flows(ru)).toEqual([["2026-11-05", 0, 85000, 97480.55], ["2026-11-12", 35000, 0, 62480.55]]);
    const ar = statement(["# كشف حساب", "مصرف النموذج", "اسم العميل: سارة المثالي", "رقم الحساب: 0000000417", "العملة: ريال سعودي", "الفترة: من 01/11/2026 إلى 30/11/2026", [["الرصيد", "دائن", "مدين", "البيان", "التاريخ"], ["16,240.55", "8,000.00", "", "راتب", "03/11/2026"], ["15,802.05", "", "438.50", "فاتورة كهرباء", "10/11/2026"], ["14,902.05", "", "900.00", "سحب نقدي", "21/11/2026"]]], "ar");
    expect(ar).toMatchObject({ currency: "SAR", bank: { value: "مصرف النموذج" }, holder: { value: "سارة المثالي" }, account: { value: "0000000417" }, periodEnd: { value: "2026-11-30" }, openingBalance: { value: 8240.55 }, closingBalance: { value: 14902.05 }, flagged: 0 });
    expect(flows(ar)).toEqual([["2026-11-03", 0, 8000, 16240.55], ["2026-11-10", 438.5, 0, 15802.05], ["2026-11-21", 900, 0, 14902.05]]);
  });
});

describe("sums, dates and tax numbers of these countries", () => {
  it("reads their money", () => {
    expect([one("12,000원"), one("₩12,000"), one("1 250,00 грн"), one("1 250,00 руб."), one("85,00 лв."), one("1,20,000.00"), one("8,500/-"), one("#1,200.00#")]).toEqual([12000, 12000, 1250, 1250, 85, 120000, 8500, 1200]);
    expect(["12,000원", "₩12,000", "R$ 12,50", "MXN 12.50", "85,00 BGN"].map((s) => readCellAmount(s)?.currency)).toEqual(["KRW", "KRW", "BRL", "MXN", "BGN"]);
    expect(readAmounts("0000417")).toEqual([]);
    expect(readAmounts("7.550", ".").map((a) => a.value)).toEqual([7.55]);
  });

  it("reads years that are counted differently", () => {
    const iso = (s: string, calendar: "buddhist" | "solar") => readDate(s, { order: "DMY", now, roc: false, calendar })?.iso;
    expect([iso("27/11/2569", "buddhist"), iso("27/11/69", "buddhist"), iso("1405/09/06", "solar")]).toEqual(["2026-11-27", "2026-11-27", "2026-11-27"]);
  });

  it("checks the last digits of Korean and Brazilian numbers", () => {
    expect(checkTaxId("123-45-67891", "KR")).toMatchObject({ scheme: "kr_brn", valid: true });
    expect(checkTaxId("123-45-67892", "KR")).toMatchObject({ scheme: "kr_brn", valid: false });
    expect(checkTaxId("11.222.333/0001-81", "BR")).toMatchObject({ scheme: "br_cnpj", valid: true });
    expect(checkTaxId("11.222.333/0001-82", "BR")).toMatchObject({ scheme: "br_cnpj", valid: false });
    // Ten figures of another country are no Korean number that is wrong.
    expect(checkTaxId("123-45-67892", "PL")).toMatchObject({ scheme: "other" });
  });

  it("finds the sum at the other edge of the page", () => {
    const v = read(["# INVOICE", "Invoice No. 417\tDate 27/11/2026", [["Description", "Qty", "Price", "Amount"], ["Repair", "2", "120.00", "240.00"], ["Cable", "10", "3.50", "35.00"]], "Net amount\t275.00", "VAT 24%\t66.00", "Total due\t€341.00"], "en");
    expect(v).toMatchObject({ subtotal: { value: 275 }, tax: { value: 66 }, taxRate: 0.24, total: { value: 341 } });
  });
});

describe("transfers, invoices for services and statements of Brazil, Argentina, Portugal and Italy", () => {
  it("guesses no seller on the slip of a transfer: on top of it stands the bank", () => {
    const v = read(["# Banco Exemplo", "Comprovante de Pix", "15/12/2026 às 19:03:44", "Valor", "R$ 48,90", "Destino", "Nome", "Padaria Amostra Ltda", "Origem", "Nome", "Bruno Lima Souza"], "pt");
    expect(v.total?.value).toBe(48.9);
    expect(v.seller.name).toBeUndefined();
  });

  it("reads both sides, the number and the last day of an invoice for services", () => {
    const br = read(["PREFEITURA DO MUNICÍPIO DE VILA AMOSTRA", "# NOTA FISCAL DE SERVIÇOS ELETRÔNICA - NFS-e", "Número da Nota\t00000417", "PRESTADOR DE SERVIÇOS", "Nome/Razão Social\tModelo Design Gráfico Ltda", "TOMADOR DE SERVIÇOS", "Nome/Razão Social\tPadaria Amostra Ltda", "VALOR TOTAL DO SERVIÇO = R$ 1.250,00"], "pt");
    expect(br).toMatchObject({ number: { value: "00000417" }, seller: { name: { value: "Modelo Design Gráfico Ltda" } }, buyer: { name: { value: "Padaria Amostra Ltda" } }, total: { value: 1250 } });
    const ar = read(["Taller Muestra", "# FACTURA C", "Punto de venta: 00005 Comp. Nro: 00000417", "Fecha de Emisión: 09/12/2026", "Fecha de Vto. para el pago", "19/12/20 26", [["Producto / Servicio", "Cantidad", "Precio Unit.", "Subtotal"], ["Reparación", "1", "48.000,00", "48.000,00"], ["Cerradura", "1", "35.500,00", "35.500,00"]], "Importe Total: $ 83.500,00"], "es");
    expect(ar).toMatchObject({ number: { value: "00000417" }, date: { value: "2026-12-09" }, dueDate: { value: "2026-12-19" }, total: { value: 83500 } });
  });

  it("reads the whole name of a bank with an accent in it", () => {
    const rows: Content = [["Data", "Descrição", "Débito", "Crédito", "Saldo"], ["2026-11-04", "Prestação casa", "412,30", "", "227,80"], ["2026-11-27", "Ordenado", "", "1.065,50", "1.293,30"]];
    expect(statement(["# Caixa Modelaço", "Extrato Combinado", "Período de 2026-11-01 a 2026-11-30", rows], "pt").bank?.value).toBe("Caixa Modelaço");
    // … and the first day of a month that stands there as the number of the paper.
    const it = statement(["# Cassa di Risparmio Campione", "Estratto conto n. 11/2026 al 30/11/2026", "Intestato a", "BRUNO GALLI", [["Data", "Descrizione", "Dare", "Avere", "Saldo"], ["10/11/2026", "Bonifico", "", "500,00", "1.500,00"], ["16/11/2026", "Luce", "88,40", "", "1.411,60"]]], "it");
    expect(it).toMatchObject({ bank: { value: "Cassa di Risparmio Campione" }, holder: { value: "BRUNO GALLI" }, periodStart: { value: "2026-11-01" }, periodEnd: { value: "2026-11-30" } });
  });

  it("puts the year of a day together that was cut by a blank", () => {
    const iso = (s: string) => readDate(s, { order: "DMY", now, roc: false })?.iso;
    expect([iso("19/12/20 26"), iso("19/12/20"), iso("19/12/20 26,50")]).toEqual(["2026-12-19", "2020-12-19", "2020-12-19"]);
  });
});
