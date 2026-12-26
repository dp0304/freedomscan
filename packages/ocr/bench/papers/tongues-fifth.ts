/**
 * The last 28, written when the rules were done: what lies in a drawer beside the bills. Wages, accounts, cards of people, transfers, school
 * fees, letters from a landlord. The numbers of the first sight stand in the README. Firms and people are invented.
 */
import { c, grid, itFirm, itPerson, kv, paper as make, ps, two, type Country, type Paper, type PaperLook, type PaperType, type Truth } from "./common.ts";

type More = Pick<Paper, "also" | "open" | "names" | "mode" | "held">;
const from = (country: Country, prefix: string) => (id: string, type: PaperType, look: PaperLook, body: string, truth: Truth, more: More = {}): Paper => make(`${prefix}5-${id}`, type, country, look, body, truth, more);
const [korea, spain, mexico, argentina, portugal, brazil, italy] = [from("KR", "kr"), from("ES", "es"), from("MX", "es-mx"), from("AR", "es-ar"), from("PT", "pt"), from("BR", "pt-br"), from("IT", "it")];
const foot = (...lines: string[]): string => `<div style="margin-top:12mm;text-align:center">${ps(...lines)}</div>`;
const right = (...lines: string[]): string => `<div style="margin-top:10mm;text-align:right">${ps(...lines)}</div>`;
const SLIP: PaperLook = { size: [80, 150] };

export const tonguesFifth: Paper[] = [
  // --- Korea ---------------------------------------------------------------
  korea("payslip", "pay_stub", { font: "10pt" },
    "<h1>2026년 11월분 급여명세서</h1><p>연습전자(주)</p>" + kv([["성명", "노은채"], ["부서", "품질관리팀"], ["지급일", "2026.12.10"]]) + grid(["지급항목", ">금액", "공제항목", ">금액"], [["기본급", "2,600,000", "국민연금", "117,000"], ["식대", "200,000", "건강보험", "92,170"], ["연장근로수당", "150,000", "소득세", "41,630"], ["지급합계", "2,950,000", "공제합계", "250,800"]]) + "<p class='r b'>실지급액 2,699,200원</p><p class='s'>귀하의 노고에 감사드립니다.</p>",
    { employer: "연습전자(주)", period: ["2026-11", "2026-11-01/2026-11-30"], payDate: "2026-12-10", grossPay: "2950000 KRW", netPay: "2699200 KRW" }),
  korea("receipt-taxi", "receipt", SLIP,
    c("<b>영 수 증</b>") + "<p>연습운수 (02-000-0517)</p><p>차량번호 : 서울00바0517</p><p>거래일시 : 2026/12/13 23:41</p><p>승차시간 : 23:12</p><p>하차시간 : 23:40</p><p>거리 : 11.4km</p><hr><p>주행요금 : 15,800원</p><p class='b'>합 계 : 15,800원</p><p>카드번호 : 5170-****-****-0517</p><p>승인번호 : 30051700</p>",
    { vendor: "연습운수", date: "2026-12-13", total: "15800 KRW", currency: "KRW", cardLast4: "0517" }, { open: ["paymentMethod"] }),
  korea("bill-school", "bill", { font: "10.5pt" },
    "<h1>12월 교육비 납부 안내</h1><p>학부모님 안녕하십니까? 12월 교육비를 아래와 같이 안내드리오니 기한 내에 납부하여 주시기 바랍니다.</p>" + kv([["원아명", "배도현 (새싹반)"], ["납부금액", "<b>186,000원</b>"], ["납부기한", "2026년 12월 24일(목)까지"], ["입금계좌", "연습은행 517-00-051700 (예금주: 시범유치원)"]]) + foot("2026년 12월 14일", "<b class='big'>시범유치원장</b>"),
    { institution: "시범유치원", amountDue: "186000 KRW", dueDate: "2026-12-24", period: "2026-12" }, { open: ["accountNumber", "period"] }),
  korea("tax-car", "bill", { font: "10pt" },
    "<h1>2026년 제2기분 자동차세 납세고지서</h1>" + kv([["납세자", "배도현"], ["과세번호", "2026-051-0051700"], ["과세대상", "00거0517"], ["세액", "129,830원"], ["납부기한", "2026.12.31"]]) + "<p>위 금액을 납부기한까지 납부하여 주시기 바랍니다.</p>" + foot("2026년 12월 10일", "<b class='big'>연습시 시범구청장</b>"),
    { institution: ["연습시 시범구청", "시범구청", "연습시 시범구"], amountDue: "129830 KRW", dueDate: "2026-12-31" }, { also: { tax_form: { taxYear: 2026 } }, open: ["accountNumber", "period", "formType"], names: ["2026 자동차세"] }),
  korea("letter-landlord", "other", { font: "11pt" },
    "<h1>임대차 계약 갱신 안내</h1><p>수신 : 배도현 님</p><p>발신 : 노은채</p><p>안녕하세요. 거주 중이신 시범빌라 302호의 계약이 2027년 2월 28일에 만료될 예정입니다.</p><p>계약을 갱신하실 의향이 있으시면 2026년 12월 31일까지 연락 주시기 바랍니다. 월세는 현재와 동일하게 유지됩니다.</p><p>감사합니다.</p>" + right("2026년 12월 12일", "노은채"),
    { title: "임대차 계약 갱신 안내", date: "2026-12-12", sender: "노은채" }, { open: ["dueDate", "deadline"] }),
  korea("business-card", "business_card", { size: [90, 50], font: "8.5pt" },
    "<p class='big'>시범건축사사무소</p><p style='margin-top:3mm'><b>노 은 채</b> 소장 / 건축사</p><p>서울특별시 연습구 시범로 51, 7층</p><p>T. 02-000-0517　M. 010-0000-0517</p><p>eunchae@sibeom.example.kr</p>",
    { name: ["노은채", "노 은 채"], title: ["소장 / 건축사", "소장", "건축사", "소장/건축사"], company: "시범건축사사무소", phone: ["02-000-0517", "010-0000-0517"], email: "eunchae@sibeom.example.kr", address: "서울특별시 연습구 시범로 51, 7층" }),
  korea("statement", "bank_statement", { font: "9.5pt" },
    "<h1>통장 거래내역</h1>" + kv([["예금주", "배도현"], ["계좌번호", "517-000-051700"], ["조회기간", "2026.11.01 ~ 2026.11.30"]]) + grid(["거래일시", "내용", ">출금", ">입금", ">잔액"], [["2026.11.03", "급여 연습전자", "", "2,699,200", "3,099,200"], ["2026.11.10", "월세 노은채", "650,000", "", "2,449,200"], ["2026.11.21", "시범마트", "84,300", "", "2,364,900"]]) + foot("연습은행"),
    { bank: "연습은행", accountLast4: "1700", period: "2026-11-01/2026-11-30", closingBalance: "2364900 KRW" }, { open: ["openingBalance"] }),

  // --- Spain, Mexico, Argentina --------------------------------------------
  spain("payslip", "pay_stub", { font: "9.5pt" },
    "<p class='b'>RECIBO DE SALARIOS</p>" + two(ps("Empresa: MAQUETAS DEL NORTE, S.L.", "CIF: B00000517", "C/ Boceto, 51 - 33200 Gijón"), ps("Trabajador: CAMPOS VELA, NURIA", "NIF: 12345678Z", "Categoría: Oficial 2ª")) + "<p>Periodo de liquidación: del 1 al 30 de noviembre de 2026 · Total días: 30</p>" + grid(["Concepto", ">Devengos", ">Deducciones"], [["Salario base", "1.420,00", ""], ["Plus convenio", "180,00", ""], ["Contingencias comunes 4,70%", "", "75,20"], ["Desempleo 1,55%", "", "24,80"], ["IRPF 12,00%", "", "192,00"], ["TOTALES", "1.600,00", "292,00"]]) + "<p class='r b'>LÍQUIDO TOTAL A PERCIBIR: 1.308,00 €</p><p>Gijón, 30 de noviembre de 2026</p>",
    { employer: ["Maquetas del Norte, S.L.", "MAQUETAS DEL NORTE, S.L."], period: ["2026-11-01/2026-11-30", "2026-11"], grossPay: "1600 EUR", netPay: "1308 EUR" }, { open: ["payDate"] }),
  spain("statement", "bank_statement", { font: "9.5pt" },
    "<p class='big'>Caja Boceto</p><h1 style='text-align:left'>Extracto mensual de cuenta corriente</h1>" + kv([["Titular", "Nuria Campos Vela"], ["IBAN", "ES00 5170 0051 7000 5170 0517"], ["Desde", "01-11-2026"], ["Hasta", "30-11-2026"]]) + grid(["F. Operación", "F. Valor", "Concepto", ">Importe", ">Saldo"], [["", "", "SALDO ANTERIOR", "", "812,40"], ["05-11", "05-11", "NÓMINA MAQUETAS DEL NORTE", "1.308,00", "2.120,40"], ["07-11", "07-11", "RECIBO ALQUILER", "-540,00", "1.580,40"], ["19-11", "19-11", "COMPRA SUPERMERCADO", "-63,15", "1.517,25"], ["", "", "SALDO FINAL", "", "1.517,25"]]),
    { bank: "Caja Boceto", accountLast4: "0517", period: "2026-11-01/2026-11-30", openingBalance: "812.4 EUR", closingBalance: "1517.25 EUR" }),
  spain("business-card", "business_card", { size: [85, 54], font: "8.5pt" },
    "<p class='big'>Gonzalo Ferrer Pons</p><p>Arquitecto técnico</p><p style='margin-top:4mm'>Estudio Boceto Arquitectura, S.L.P.</p><p>Avda. de la Maqueta, 17, 2º B · 46001 Valencia</p><p>Tel. 960 000 517 · Móvil 600 000 517</p><p>gonzalo@boceto.example.es · www.boceto.example.es</p>",
    { name: "Gonzalo Ferrer Pons", title: "Arquitecto técnico", company: ["Estudio Boceto Arquitectura, S.L.P.", "Estudio Boceto Arquitectura"], phone: ["960 000 517", "600 000 517"], email: "gonzalo@boceto.example.es", website: "www.boceto.example.es", address: ["Avda. de la Maqueta, 17, 2º B · 46001 Valencia", "Avda. de la Maqueta, 17, 2º B"] }),
  spain("letter-rent", "other", { font: "11pt" },
    "<p>Gonzalo Ferrer Pons</p><p>Avda. de la Maqueta, 17</p><p>46001 Valencia</p>" + right("Dña. Nuria Campos Vela", "C/ Boceto, 51, 3º A") + "<p>Valencia, 3 de diciembre de 2026</p><h2>Asunto: Actualización de la renta</h2><p>Estimada Sra. Campos:</p><p>Le comunico que, conforme a la cláusula quinta del contrato, a partir del 1 de enero de 2027 la renta mensual de la vivienda pasará de 540,00 a 556,20 euros.</p><p>Atentamente,</p><p>Gonzalo Ferrer Pons</p>",
    { title: "Actualización de la renta", date: "2026-12-03", sender: "Gonzalo Ferrer Pons" }, { open: ["dueDate"] }),
  spain("receipt-hotel", "receipt", { size: "a5", font: "10pt" },
    "<p class='big'>Hostal La Maqueta</p><p>Plaza del Boceto, 5 · 05001 Ávila · NIF 12345678Z</p>" + kv([["Factura simplificada", "517"], ["Entrada", "06/12/2026"], ["Salida", "08/12/2026"]]) + grid(["Concepto", ">Uds.", ">Precio", ">Importe"], [["Habitación individual", 2, "38,00", "76,00"], ["Desayuno", 2, "4,50", "9,00"]]) + "<p class='r b'>TOTAL (IVA incl.): 85,00 €</p><p>Pagado con tarjeta el 08/12/2026</p>",
    { vendor: "Hostal La Maqueta", date: "2026-12-08", total: "85 EUR", currency: "EUR", paymentMethod: ["Card", "Credit card", "tarjeta"] }, { open: ["paymentMethod"] }),
  spain("certificate-donation", "certificate", { font: "11pt" },
    "<h1>CERTIFICADO DE DONACIÓN</h1><p>La Fundación Boceto Solidario, con CIF G00000517, entidad acogida a la Ley 49/2002,</p><p class='c b'>CERTIFICA</p><p>Que Dña. Nuria Campos Vela, con NIF 12345678Z, ha realizado durante el año 2026 donativos por un importe total de 120,00 €.</p>" + right("Oviedo, a 15 de diciembre de 2026") + foot("La Tesorera"),
    { name: "Certificado de Donación", issuer: "Fundación Boceto Solidario", holder: "Nuria Campos Vela", date: "2026-12-15" }, { also: { tax_form: {} }, open: ["amount", "taxYear"] }),
  mexico("receipt-transfer", "receipt", { size: "a5", font: "10pt" },
    "<p class='big'>Banco Maqueta</p><h1 style='text-align:left'>Comprobante de transferencia SPEI</h1>" + kv([["Fecha de operación", "14/12/2026 11:27"], ["Beneficiario", "Ferretería Boceto SA de CV"], ["Banco destino", "Banco Esquema"], ["CLABE", "000000005170051700"], ["Concepto", "Pago pintura"], ["Importe", "$1,850.00 MXN"], ["Clave de rastreo", "MAQ20261214000517"]]),
    { date: "2026-12-14", total: "1850 MXN", currency: "MXN", vendor: ["Ferretería Boceto SA de CV", "Banco Maqueta"] }, { open: ["vendor", "paymentMethod"] }),
  argentina("invoice-b", "invoice", { font: "10pt" },
    two(ps("<b class='big'>Taller Boceto</b>", "de Ramiro Luna Sosa", "Av. Maqueta 517, Rosario", "Monotributista"), ps("<b class='big'>FACTURA C</b>", "Punto de venta: 00005 Comp. Nro: 00000517", "Fecha de Emisión: 09/12/2026", "CUIT: 20-00000517-3")) + "<hr>" + kv([["Apellido y Nombre / Razón Social", "Librería Esquema S.R.L."], ["Condición frente al IVA", "Responsable Inscripto"], ["Fecha de Vto. para el pago", "19/12/2026"]]) + grid(["Producto / Servicio", ">Cantidad", ">Precio Unit.", ">Subtotal"], [["Reparación de persiana", 1, "48.000,00", "48.000,00"], ["Cambio de cerradura", 1, "35.500,00", "35.500,00"]]) + "<p class='r b'>Importe Total: $ 83.500,00</p><p class='s'>CAE N°: 76000000000517 Vto. CAE: 19/12/2026</p>",
    { invoiceNumber: ["00000517", "00005-00000517"], issuer: ["Taller Boceto", "Taller Boceto de Ramiro Luna Sosa"], recipient: "Librería Esquema S.R.L.", issueDate: "2026-12-09", dueDate: "2026-12-19", amount: "83500 ARS", currency: "ARS" }),

  // --- Portugal, Brazil ----------------------------------------------------
  portugal("payslip", "pay_stub", { font: "9.5pt" },
    two(ps("<b>Maquete Norte, Lda.</b>", "NIPC 500000000", "Rua do Esboço, 51 - 4700-000 Braga"), ps("<b>RECIBO DE VENCIMENTO</b>", "Novembro de 2026", "Data de pagamento: 27-11-2026")) + kv([["Nome", "Beatriz Lemos Faria"], ["Categoria", "Técnica Administrativa"], ["Dias úteis", "21"]]) + grid(["Descrição", ">Abonos", ">Descontos"], [["Vencimento base", "1.150,00", ""], ["Subsídio de alimentação", "126,00", ""], ["Segurança Social 11%", "", "126,50"], ["IRS", "", "84,00"], ["Totais", "1.276,00", "210,50"]]) + "<p class='r b'>Líquido a receber: 1.065,50 €</p>",
    { employer: ["Maquete Norte, Lda.", "Maquete Norte, Lda"], period: ["2026-11", "2026-11-01/2026-11-30"], payDate: "2026-11-27", grossPay: "1276 EUR", netPay: "1065.5 EUR" }),
  portugal("statement", "bank_statement", { font: "9.5pt" },
    "<p class='big'>Caixa Esboço</p><h1 style='text-align:left'>Extrato Combinado</h1><p>Período de 2026-11-01 a 2026-11-30</p>" + kv([["Titular", "Beatriz Lemos Faria"], ["IBAN", "PT50 0000 0000 0005 1700 0517 0"]]) + grid(["Data Mov.", "Descrição", ">Débito", ">Crédito", ">Saldo"], [["", "Saldo inicial", "", "", "640,10"], ["2026-11-04", "Prestação casa", "412,30", "", "227,80"], ["2026-11-27", "Ordenado Maquete Norte", "", "1.065,50", "1.293,30"], ["", "Saldo final", "", "", "1.293,30"]]),
    { bank: "Caixa Esboço", accountLast4: "5170", period: "2026-11-01/2026-11-30", openingBalance: "640.1 EUR", closingBalance: "1293.3 EUR" }),
  brazil("receipt-pix", "receipt", { size: "a5", font: "10pt" },
    "<p class='big'>Banco Maquete</p><h1 style='text-align:left'>Comprovante de Pix</h1><p>15/12/2026 às 19:03:44</p>" + kv([["Valor", "<b class='big'>R$ 236,90</b>"], ["Tipo de transferência", "Pix"]]) + "<h2>Destino</h2>" + kv([["Nome", "Mercearia Esboço Ltda"], ["CNPJ", "11.222.333/0001-81"], ["Instituição", "Banco Croqui"]]) + "<h2>Origem</h2>" + kv([["Nome", "Otávio Ramos Leite"], ["CPF", "***.444.777-**"], ["Instituição", "Banco Maquete"]]) + "<p class='s'>ID da transação: E0005170020261215190300517</p>",
    { vendor: ["Mercearia Esboço Ltda", "Mercearia Esboço"], date: "2026-12-15", total: "236.9 BRL", currency: "BRL", paymentMethod: ["Pix"] }, { open: ["paymentMethod"] }),
  brazil("invoice-service", "invoice", { font: "9.5pt" },
    "<p class='c b'>PREFEITURA DO MUNICÍPIO DE VILA CROQUI</p><h1>NOTA FISCAL DE SERVIÇOS ELETRÔNICA - NFS-e</h1>" + kv([["Número da Nota", "00000517"], ["Data e Hora de Emissão", "08/12/2026 14:22:10"]]) + "<h2>PRESTADOR DE SERVIÇOS</h2>" + kv([["Nome/Razão Social", "Croqui Design Gráfico Ltda"], ["CPF/CNPJ", "11.222.333/0001-81"]]) + "<h2>TOMADOR DE SERVIÇOS</h2>" + kv([["Nome/Razão Social", "Padaria Esboço Ltda"], ["CPF/CNPJ", "11.444.777/0001-61"]]) + "<h2>DISCRIMINAÇÃO DOS SERVIÇOS</h2><p>Criação de cardápio e identidade visual</p><p class='b'>VALOR TOTAL DO SERVIÇO = R$ 1.480,00</p>",
    { invoiceNumber: "00000517", issuer: "Croqui Design Gráfico Ltda", recipient: "Padaria Esboço Ltda", issueDate: "2026-12-08", amount: "1480 BRL", currency: "BRL" }),
  brazil("bill-school", "bill", { font: "10pt" },
    two(ps("<b>Colégio Esboço Ltda</b>", "CNPJ 11.222.333/0001-81"), ps("Vencimento<br><b>10/01/2027</b>")) + kv([["Pagador", "Otávio Ramos Leite"], ["Aluno", "Helena Ramos Leite - 4º ano"], ["Referente", "Mensalidade Janeiro/2027"], ["Nosso Número", "051700517-0"], ["(=) Valor do Documento", "R$ 1.120,00"]]) + "<p>Após o vencimento cobrar multa de 2% e juros de 1% ao mês.</p><p>23790.00517 00000.517005 17000.517005 1 98990000112000</p>",
    { institution: ["Colégio Esboço Ltda", "Colégio Esboço"], amountDue: "1120 BRL", dueDate: "2027-01-10", period: "2027-01" }, { open: ["accountNumber"] }),
  brazil("payslip", "pay_stub", { font: "9.5pt" },
    "<p class='b'>CROQUI DESIGN GRÁFICO LTDA</p><p>CNPJ: 11.222.333/0001-81</p><p class='r'>Recibo de Pagamento de Salário<br>Folha Mensal - Novembro de 2026</p>" + kv([["Código / Nome do Funcionário", "0517 OTÁVIO RAMOS LEITE"], ["Função", "DESIGNER PLENO"]]) + grid(["Cód.", "Descrição", "Referência", ">Vencimentos", ">Descontos"], [["001", "Dias Normais", "30,00", "3.800,00", ""], ["998", "INSS", "9,40", "", "357,20"], ["999", "IRRF", "7,50", "", "98,60"]]) + kv([["Total de Vencimentos", "3.800,00"], ["Total de Descontos", "455,80"], ["Valor Líquido", "<b>3.344,20</b>"]]) + "<p>Declaro ter recebido a importância líquida discriminada neste recibo.</p><p>05/12/2026 ______________________</p>",
    { employer: "Croqui Design Gráfico Ltda", period: ["2026-11", "2026-11-01/2026-11-30"], grossPay: "3800 BRL", netPay: "3344.2 BRL" }, { open: ["payDate"] }),
  portugal("business-card", "business_card", { size: [85, 54], font: "8.5pt" },
    "<p class='b'>ESBOÇO &amp; FILHOS, LDA.</p><p style='margin-top:4mm' class='big'>Vasco Lemos Pinto</p><p>Gestor de Clientes</p><p>Tlm. 910 000 517 | Tel. 253 000 517</p><p>vasco.pinto@esboco.example.pt</p><p>Rua do Esboço, 51, 4700-000 Braga</p>",
    { name: "Vasco Lemos Pinto", title: "Gestor de Clientes", company: ["Esboço & Filhos, Lda.", "ESBOÇO & FILHOS, LDA.", "Esboço & Filhos, Lda"], phone: ["910 000 517", "253 000 517"], email: "vasco.pinto@esboco.example.pt", address: "Rua do Esboço, 51, 4700-000 Braga" }),

  // --- Italy ---------------------------------------------------------------
  italy("payslip", "pay_stub", { font: "9.5pt" },
    two(ps("<b>BOZZETTO ARREDI S.R.L.</b>", "Via dell'Abbozzo 5, 36100 Vicenza", `C.F. ${itFirm("0517000")}`), ps("<b>PROSPETTO PAGA</b>", "Mese: NOVEMBRE 2026")) + kv([["Dipendente", "FERRARI SILVIA"], ["Codice fiscale", itPerson("FRRSLV88P49")], ["Qualifica", "Impiegata"]]) + grid(["Descrizione", ">Competenze", ">Trattenute"], [["Retribuzione ordinaria", "1.780,00", ""], ["Contributo IVS 9,19%", "", "163,58"], ["Ritenuta IRPEF", "", "214,30"], ["Totale", "1.780,00", "377,88"]]) + "<p class='r b'>NETTO A PAGARE € 1.402,12</p><p>Valuta: 27/11/2026</p>",
    { employer: ["Bozzetto Arredi S.r.l.", "BOZZETTO ARREDI S.R.L."], period: ["2026-11", "2026-11-01/2026-11-30"], payDate: "2026-11-27", grossPay: "1780 EUR", netPay: "1402.12 EUR" }),
  italy("statement", "bank_statement", { font: "9.5pt" },
    "<p class='big'>Cassa di Risparmio Bozzetto</p><p>Estratto conto n. 11/2026 al 30/11/2026</p>" + kv([["Conto corrente n.", "000005170051"], ["Intestato a", "DAVIDE CONTI"]]) + grid(["Data", "Valuta", "Descrizione operazioni", ">Dare", ">Avere"], [["01/11/2026", "", "SALDO INIZIALE", "", "1.040,00"], ["10/11/2026", "10/11/2026", "BONIFICO A VOSTRO FAVORE", "", "500,00"], ["16/11/2026", "16/11/2026", "ADDEBITO DIRETTO LUCE", "88,40", ""], ["30/11/2026", "", "SALDO FINALE", "", "1.451,60"]]),
    { bank: "Cassa di Risparmio Bozzetto", accountLast4: "0051", period: ["2026-11-01/2026-11-30", "2026-11"], openingBalance: "1040 EUR", closingBalance: "1451.6 EUR" }, { open: ["period"] }),
  italy("business-card", "business_card", { size: [85, 54], font: "8.5pt" },
    "<p class='big'>Avv. Silvia Ferrari</p><p>Avvocato</p><p style='margin-top:4mm'>Studio Legale Abbozzo</p><p>Corso del Bozzetto 17 - 10121 Torino</p><p>tel. 011 0000517 - cell. 333 0000517</p><p>s.ferrari@abbozzo.example.it</p>",
    { name: ["Silvia Ferrari", "Avv. Silvia Ferrari"], title: ["Avvocato", "Avv."], company: "Studio Legale Abbozzo", phone: ["011 0000517", "333 0000517"], email: "s.ferrari@abbozzo.example.it", address: "Corso del Bozzetto 17 - 10121 Torino" }),
  italy("letter-cancel", "other", { font: "11pt" },
    "<p>Davide Conti</p><p>Via dell'Abbozzo 5</p><p>36100 Vicenza</p>" + right("Spett.le", "Palestra Bozzetto S.s.d.", "Via Schizzo 17", "36100 Vicenza") + "<p>Vicenza, 9 dicembre 2026</p><p class='b'>Oggetto: Disdetta abbonamento</p><p>Con la presente comunico la mia volontà di non rinnovare l'abbonamento n. 517 in scadenza il 31 gennaio 2027.</p><p>Distinti saluti</p><p>Davide Conti</p>",
    { title: "Disdetta abbonamento", date: "2026-12-09", sender: "Davide Conti" }, { open: ["dueDate"] }),
  italy("receipt-parking", "receipt", SLIP,
    c("<b>PARCHEGGIO BOZZETTO</b>") + c("Piazza Schizzo - Verona") + c(`P.IVA ${itFirm("0517001")}`) + "<p>INGRESSO 13/12/26 15:02</p><p>USCITA 13/12/26 18:47</p><hr><p>SOSTA 3H 45M</p><p class='b'>IMPORTO PAGATO EUR 7,50</p><p>BANCOMAT ****0517</p><p>ARRIVEDERCI</p>",
    { vendor: "Parcheggio Bozzetto", date: "2026-12-13", total: "7.5 EUR", currency: "EUR", cardLast4: "0517" }, { open: ["paymentMethod"] }),
  italy("medical-xray", "medical_record", { font: "10.5pt" },
    "<p class='big'>Centro Diagnostico Schizzo</p><p>Via Abbozzo 51, 35100 Padova</p>" + kv([["Paziente", "Davide Conti"], ["Nato il", "09/08/1981"], ["Data esame", "11/12/2026"]]) + "<h1 style='text-align:left'>RX GINOCCHIO DESTRO</h1><p>Non si apprezzano lesioni ossee a carattere traumatico. Regolari i rapporti articolari.</p>" + right("Il Medico Radiologo", "Dott.ssa Elena Greco"),
    { institution: "Centro Diagnostico Schizzo", date: "2026-12-11", physician: ["Elena Greco", "Dott.ssa Elena Greco"] }, { open: ["kind"] }),
];
