/** Papers in Korean, Spanish, Portuguese and Italian: what they are, whose they are, their days and sums. */
import { describe, expect, it } from "vitest";
import type { Field } from "@freedomscan/schema";
import { classifyDocument, detectPrivate, extractFields, processCapture, type OcrPage } from "../src/index.ts";
import { closeUp, isKoreanName, wideWords, withoutKoreanTail } from "../src/util/hangul.ts";
import { findDates } from "../src/util/dates.ts";
import { findMoney, koreanNumber } from "../src/util/money.ts";
import { placeOf } from "../src/util/place.ts";
import { speechOf } from "../src/util/speech.ts";
import { isPaperTitle } from "../src/util/title.ts";
import { findBrand } from "../src/extract/brands.ts";
import { isNobody } from "../src/extract/nobody.ts";
import { toDocLines } from "../src/util/ocr.ts";
import { TONGUE_PAPERS, type TonguePaper } from "./tongue-papers.ts";

const now = new Date("2026-12-20T04:00:00Z");
const asPages = (lines: TonguePaper["lines"]): OcrPage[] => [{ page: 1, text: lines.map((l) => l[0]).join("\n"), lines: lines.map(([text, ...box]) => ({ text, box, words: [] })) }];
/** Lines one below the other; "|" parts the cells of a row. */
const typed = (...rows: string[]): OcrPage[] =>
  asPages(
    rows.flatMap((row, i) => {
      const cells = row.split("|").map((c) => c.trim());
      const y = 0.05 + i * 0.03;
      return cells.flatMap((text, k): TonguePaper["lines"] => {
        const x = 0.08 + (0.84 * k) / cells.length;
        return text ? [[text, x, y, Math.min(0.96, x + 0.011 * text.length + 0.01), y + 0.018]] : [];
      });
    }),
  );
const values = (fields: Field[]): Record<string, unknown> => Object.fromEntries(fields.map((f) => [f.key, typeof f.value === "number" && f.currency ? `${f.value} ${f.currency}` : f.value]));
const fieldsOf = (type: Parameters<typeof extractFields>[0]["type"], pages: OcrPage[], locale: TonguePaper["locale"]) => values(extractFields({ type, pages, locale, region: "intl-us", now }));

describe("papers in Korean, Spanish, Portuguese and Italian", () => {
  it.each(TONGUE_PAPERS.map((f) => [`${f.id} (${f.take})`, f] as const))("%s", (_, f) => {
    const r = processCapture({ pages: asPages(f.lines), locale: f.locale, region: "intl-us", now, utcOffsetMinutes: 480 });
    expect(r.classification.type).toBe(f.type);
    expect(values(r.meta.fields)).toMatchObject(f.fields);
  });

  it("knows the language, and takes no other for one of these", () => {
    for (const f of TONGUE_PAPERS) expect(speechOf(f.lines.map((l) => l[0]).join("\n")), f.id).toBe(f.locale);
    expect(speechOf("Invoice\nBill to: Los Angeles Data Company\nVia Email\nTotal amount due")).toBeUndefined();
    expect(speechOf("Facture n° 417\nMontant total\nVotre adresse")).toBeUndefined();
    expect(speechOf("收據\n合計 1,280")).toBeUndefined();
  });
});

describe("Korean", () => {
  it("puts words together that were set wide, in a line and across a row", () => {
    expect(closeUp("재 직 증 명 서")).toBe("재직증명서");
    expect(closeUp("대 표 자 : 한지우")).toBe("대표자 : 한지우");
    expect(closeUp("할 수 있는 일")).toBe("할 수 있는 일");
    expect(wideWords(["성", "명", "김서연"])).toEqual([[0, 1]]);
    expect(wideWords(["재 직 기", "간", "2021년"])).toEqual([[0, 1]]);
    const lines = toDocLines(asPages([["성", 0.08, 0.1, 0.1, 0.12], ["명", 0.16, 0.1, 0.18, 0.12], ["김서연", 0.22, 0.1, 0.28, 0.12]]));
    expect(lines.map((l) => l.text)).toEqual(["성명", "김서연"]);
  });

  it("puts the halves of a word together that was cut at the edge of a column, and keeps their place in the text", () => {
    const pages = asPages([["FECHA DE NACIMIEN", 0.38, 0.65, 0.64, 0.7], ["TO", 0.6405, 0.65, 0.68, 0.7], ["Valor líquido", 0.1, 0.8, 0.3, 0.84], ["R$ 10,00", 0.3, 0.8, 0.4, 0.84]]);
    const lines = toDocLines(pages);
    expect(lines.map((l) => l.text)).toEqual(["FECHA DE NACIMIENTO", "Valor líquido", "R$ 10,00"]);
    expect(lines.every((l) => l.pageOffset >= 0)).toBe(true);
  });

  it("reads sums in units and in words", () => {
    const sums = (s: string) => findMoney(s, { locale: "ko" }).map((m) => m.amount);
    expect(sums("보증금 1,000만원")).toEqual([10_000_000]);
    expect(sums("매매대금 2억 5,000만원")).toEqual([250_000_000]);
    expect(sums("금 이억오천만원정")).toEqual([250_000_000]);
    // In brackets stands the sum once more, not one below nought.
    expect(sums("금 칠십만원정 (₩700,000)")).toEqual([700_000, 700_000]);
    expect(sums("합계 48,210원")).toEqual([48_210]);
    expect(koreanNumber("일천이백삼십사만")).toBe(12_340_000);
  });

  it("tells a name from the words that look like one", () => {
    for (const name of ["김서연", "이도윤", "남궁민수", "한지우"]) expect(isKoreanName(name), name).toBe(true);
    // They begin like 「이상」, 「이하」, 「한도」, 「정상」, 「이용」, 「유효」, 「문서」.
    for (const name of ["이상민", "이하은", "한도윤", "정상훈", "이용준", "유효진", "문서연"]) expect(isKoreanName(name), name).toBe(true);
    for (const word of ["이하", "주소", "전화번호", "서명", "고객", "신청인", "임대인", "국민은행", "예시상사", "이상자", "한도액", "이용자", "이용료", "문서명", "양수인", "정상가"]) expect(isKoreanName(word), word).toBe(false);
    expect(withoutKoreanTail("한지우 (인)")).toBe("한지우");
    expect(withoutKoreanTail("김서연 고객님")).toBe("김서연");
    expect(withoutKoreanTail("박하준 (서명 또는 인)")).toBe("박하준");
    expect(withoutKoreanTail("김서연(金瑞姸)")).toBe("김서연");
  });

  it("knows the birthday and the sex from the number of a card that says neither", () => {
    const card = typed("주민등록증", "홍길동(洪吉童)", "040315-3000000", "서울특별시 강남구 예시로 12, 101동 1001호", "2021.03.02.", "서울특별시 강남구청장");
    expect(classifyDocument({ pages: card, now }).type).toBe("id_card");
    expect(fieldsOf("id_card", card, "ko")).toMatchObject({ name: "홍길동", idNumber: "040315-3000000", birthDate: "2004-03-15", sex: "M", address: "서울특별시 강남구 예시로 12, 101동 1001호", issuer: "서울특별시 강남구청장", country: "KOR" });
  });

  it("takes a slip from a till for one, and a paper that asks for a number of a person for no card", () => {
    const slip = typed("예시마트 강남점", "사업자등록번호: 123-45-67890", "서울특별시 강남구 예시로 12", "TEL: 02-555-0100", "2026-12-01 14:22", "우유 1L  1  2,800", "식빵  2  7,000", "과세물품가액 8,909", "부가세 891", "합계 9,800", "신용카드 9,800", "감사합니다");
    const read = processCapture({ pages: slip, locale: "ko", region: "intl-us", now });
    expect(read.classification.type).toBe("receipt");
    expect(values(read.meta.fields)).toMatchObject({ vendor: "예시마트 강남점", total: "9800 KRW", tax: "891 KRW" });
    expect(classifyDocument({ pages: typed("진 단 서", "환자의 성명 홍길동", "주민등록번호 900101-1******", "병명 급성 상기도 감염", "예시내과의원"), now }).type).toBe("medical_record");
  });

  it("tells the two sides of a tax invoice apart, in one line and beside each other", () => {
    const line = typed("세금계산서", "공급자 등록번호 123-45-67890 상호 예시상사 성명 홍길동", "공급받는자 등록번호 987-65-43210 상호 테스트 주식회사", "작성일자 2026년 12월 1일", "합계금액 55,000");
    expect(fieldsOf("invoice", line, "ko")).toMatchObject({ issuer: "예시상사", recipient: "테스트 주식회사", issueDate: "2026-12-01", amount: "55000 KRW" });
    const grid = typed("세금계산서", "상호 | 예시상사 | 상호 | 테스트 주식회사", "작성일자 | 2026-12-01", "합계금액 | 55,000");
    expect(fieldsOf("invoice", grid, "ko")).toMatchObject({ issuer: "예시상사", recipient: "테스트 주식회사" });
  });

  it("finds who lets, from when until when, and does not take the day one moves in for the last", () => {
    const lease = typed("부동산 월세 계약서", "소재지 | 서울특별시 마포구 견본로 45, 201호", "보증금 | 금 일천만원정 (₩10,000,000)", "차임 | 금 칠십만원정은 매월 5일에 지불한다", "제2조 (존속기간) 임대인은 위 부동산을 2027년 1월 15일까지 임차인에게 인도하며, 임대차 기간은 인도일로부터 2029년 1월 14일까지로 한다.", "임대인 | 주소 | 서울특별시 용산구 | 성명 | 한지우 (인)", "임차인 | 주소 | 경기도 고양시 | 성명 | 김서연 (인)");
    expect(fieldsOf("lease", lease, "ko")).toMatchObject({ landlord: "한지우", address: "서울특별시 마포구 견본로 45, 201호", startDate: "2027-01-15", endDate: "2029-01-14", monthlyRent: "700000 KRW", deposit: "10000000 KRW" });
    const months = typed("임대차계약서", "임대인 홍길동", "임차인 김예준", "임대차기간은 2027년 1월 1일부터 24개월로 한다.");
    expect(fieldsOf("lease", months, "ko")).toMatchObject({ landlord: "홍길동", startDate: "2027-01-01", endDate: "2028-12-31" });
  });
});

describe("Korean papers of schools and pharmacies", () => {
  it("takes what the patient paid for the total, and finds the pharmacy at the foot of its slip", () => {
    const slip = typed("약제비 계산서·영수증", "환자성명 | 김서연", "조제일자 | 2026-12-07", "약제비 총액 | 21,900", "보험자부담금 | 15,300", "본인부담금 | 6,600", "총수납금액 6,600원 (카드)", "예시건강약국 대표자 이도윤");
    const read = processCapture({ pages: slip, locale: "ko", region: "intl-us", now });
    expect(read.classification.type).toBe("receipt");
    expect(values(read.meta.fields)).toMatchObject({ vendor: "예시건강약국", date: "2026-12-07", total: "6600 KRW", paymentMethod: "Card" });
  });

  it("names the school and the pupil on an award whose title is set wide", () => {
    const award = typed("제 41 호", "상 장", "글짓기대회 최우수상", "5학년 3반 한지우", "위 학생은 위 대회에서 우수한 성적을 거두었으므로 이 상장을 수여함.", "2026년 11월 27일", "예시초등학교장");
    const read = processCapture({ pages: award, locale: "ko", region: "intl-us", now });
    expect(read.classification.type).toBe("certificate");
    expect(values(read.meta.fields)).toMatchObject({ name: "상장", issuer: "예시초등학교", date: "2026-11-27", holder: "한지우" });
  });

  it("gives a letter of a school to the school, not to its title", () => {
    const letter = typed("예시중학교 행정실 02-0000-0417", "겨울방학 방과후학교 신청 안내", "학부모님께", "본교에서는 겨울방학 동안 방과후학교를 운영하고자 하오니 신청하여 주시기 바랍니다.", "2026년 12월 9일", "예시중학교장");
    expect(fieldsOf("other", letter, "ko")).toMatchObject({ title: "겨울방학 방과후학교 신청 안내", date: "2026-12-09", sender: "예시중학교" });
  });

  it("does not take what a bill is for the one who sends it", () => {
    expect(fieldsOf("bill", typed("도시가스요금 청구서", "2026년 12월분", "예시도시가스", "고객번호 | 4170-0041", "청구금액 | 41,280원", "납기일 | 2026.12.28"), "ko")).toMatchObject({ institution: "예시도시가스", amountDue: "41280 KRW", dueDate: "2026-12-28" });
  });
});

describe("receipts, policies, taxes and letters in Spanish, Portuguese and Italian", () => {
  const read = (locale: TonguePaper["locale"], ...rows: string[]) => {
    const r = processCapture({ pages: typed(...rows), locale, region: "intl-us", now });
    return { type: r.classification.type, ...values(r.meta.fields) };
  };

  it("gives a receipt for the rent to the one who signs it, and takes it for no lease", () => {
    expect(read("es", "RECIBO DE ALQUILER", "He recibido de D. Andrés Gil Prado la cantidad de 640,00 € por la renta de la vivienda", "sita en Calle Muestra, 4, correspondiente al mes de diciembre de 2026.", "Valencia, 3 de diciembre de 2026", "La arrendadora", "Fdo.: Elena Castro Rubio")).toMatchObject({ type: "receipt", vendor: "Elena Castro Rubio", total: "640 EUR", date: "2026-12-03" });
    expect(read("pt", "RECIBO DE ALUGUEL", "R$ 980,00", "Recebi de Bruno Teixeira Nunes a importância de R$ 980,00 referente ao aluguel do mês de dezembro de 2026.", "Santos, 4 de dezembro de 2026", "Marta Oliveira Pinto")).toMatchObject({ type: "receipt", vendor: "Marta Oliveira Pinto", total: "980 BRL" });
    expect(read("it", "RICEVUTA DI PAGAMENTO CANONE DI LOCAZIONE", "La sottoscritta Giulia Bianchi, locatrice, dichiara di aver ricevuto da Marco Verdi la somma di € 580,00", "a titolo di canone di locazione per il mese di dicembre 2026.", "Roma, 2 dicembre 2026", "Firma della locatrice", "Giulia Bianchi")).toMatchObject({ type: "receipt", vendor: "Giulia Bianchi", total: "580 EUR" });
  });

  it("finds who issues a certificate in front of the verb, and its day over the end of a line", () => {
    expect(fieldsOf("certificate", typed("DIPLOMA", "La Academia Muestra de Idiomas certifica que", "Andrés Gil Prado", "ha superado el curso de portugués", "Vigo, 27 de noviembre de 2026"), "es")).toMatchObject({ issuer: "Academia Muestra de Idiomas", holder: "Andrés Gil Prado", date: "2026-11-27" });
    expect(fieldsOf("certificate", typed("Carpintería Muestra, S.L.", "CERTIFICADO DE TRABAJO", "CERTIFICA: Que D. Andrés Gil Prado, con DNI 12345678Z, trabaja en esta empresa desde el 1 de febrero de 2022.", "Y para que conste, a petición del interesado, expido el presente certificado en Vigo, a 1 de", "diciembre de 2026."), "es")).toMatchObject({ issuer: "Carpintería Muestra, S.L.", date: "2026-12-01" });
    expect(read("pt", "ESCOLA MUNICIPAL AMOSTRA", "Rua do Teste, 3 - Santos - SP", "DECLARAÇÃO DE FREQUÊNCIA", "Declaramos, para os devidos fins, que o aluno Bruno Teixeira Nunes está regularmente matriculado nesta escola.", "Santos, 2 de dezembro de 2026.")).toMatchObject({ type: "certificate", name: "Declaração de Frequência", issuer: "Escola Municipal Amostra", holder: "Bruno Teixeira Nunes" });
  });

  it("reads the days of a policy out of two boxes, and the premium with its taxes", () => {
    expect(fieldsOf("insurance_policy", typed("Seguros Muestra, S.A.", "PÓLIZA DE SEGURO DE COMERCIO", "Nº de póliza | 88-0004170", "Tomador del seguro | Elena Castro Rubio", "Efecto | 00:00 horas del 15/01/2027", "Vencimiento | 00:00 horas del 15/01/2028", "Prima neta | 210,40 €", "Impuestos y recargos | 16,85 €", "Total recibo | 227,25 €"), "es")).toMatchObject({ period: "2027-01-15/2028-01-15", premium: "227.25 EUR", renewalDate: "2028-01-15" });
    expect(fieldsOf("insurance_policy", typed("Compagnia Assicuratrice Campione S.p.A.", "Polizza Infortuni", "Numero di polizza | 88.0041704", "Effetto dalle ore 24 del | 15/01/2027", "Scadenza alle ore 24 del | 15/01/2028", "Premio netto | 90,00 €", "Premio lordo annuo | 110,25 €"), "it")).toMatchObject({ insurer: "Compagnia Assicuratrice Campione S.p.A.", period: "2027-01-15/2028-01-15", premium: "110.25 EUR" });
  });

  it("takes the last day for paying a tax, and the sum that is to be paid", () => {
    expect(read("es", "AYUNTAMIENTO DE VILLAEJEMPLO", "IMPUESTO SOBRE BIENES INMUEBLES", "Ejercicio 2026", "IMPORTE A INGRESAR | 208,15 €", "Periodo voluntario de pago | del 15/09/2026 al 16/11/2026")).toMatchObject({ type: "bill", institution: "Ayuntamiento de Villaejemplo", amountDue: "208.15 EUR", dueDate: "2026-11-16" });
    expect(read("it", "REGIONE CAMPIONE", "Tassa automobilistica - Avviso di scadenza", "Intestatario | Marco Verdi", "Importo dovuto | 142,30 €", "Scadenza | 31/01/2027")).toMatchObject({ type: "bill", institution: "Regione Campione", amountDue: "142.3 EUR", dueDate: "2027-01-31" });
  });

  it("does not take the greeting, the title or the one behind the counter for the shop", () => {
    expect(fieldsOf("bill", typed("Telefonia Campione", "Gentile Cliente", "Conto n. | 8A00000417", "Marco Verdi", "Importo da pagare | 24,90 €", "Data di scadenza | 21 dicembre 2026"), "it").institution).toBe("Telefonia Campione");
    expect(fieldsOf("receipt", typed("FARMACIA MUESTRA", "Lda. Elena Castro Rubio", "Calle Muestra, 9 - 36200 Vigo", "09/12/2026 17:05", "TOTAL EUR | 8,40", "Pagado con tarjeta | 8,40"), "es")).toMatchObject({ vendor: "Farmacia Muestra", total: "8.4 EUR" });
    expect(speechOf("FARMACIA MUESTRA\nLda. Elena Castro Rubio\nNIF 12345678Z\nPagado con tarjeta\nIVA incluido")).toBe("es");
  });

  it("knows the pesos of Argentina from dollars", () => {
    expect(fieldsOf("receipt", typed("Muestra Gastronómica S.R.L.", "CUIT 30-00000000-7", "Av. Ejemplo 12, C.A.B.A.", "12/12/2026 21:40", "TOTAL $ | 18.200,00", "Tarjeta Débito | 18.200,00"), "es")).toMatchObject({ total: "18200 ARS", currency: "ARS", paymentMethod: "Debit card" });
  });

  it("names a letter by what it is about, not by who wrote it", () => {
    expect(fieldsOf("other", typed("COMUNIDAD DE PROPIETARIOS CALLE MUESTRA, 4", "36200 Vigo", "CONVOCATORIA DE JUNTA GENERAL ORDINARIA", "Estimados vecinos:", "Por la presente se les convoca a la junta que se celebrará el 20 de enero de 2027.", "Vigo, 10 de diciembre de 2026", "El Presidente"), "es")).toMatchObject({ title: "Convocatoria de Junta General Ordinaria", sender: "Comunidad de Propietarios Calle Muestra, 4" });
  });
});

describe("fees, fines, sales, slips and letters of banks", () => {
  const read = (locale: TonguePaper["locale"], ...rows: string[]) => {
    const r = processCapture({ pages: typed(...rows), locale, region: "intl-us", now });
    return { type: r.classification.type, ...values(r.meta.fields) };
  };

  it("takes the title of a Korean box for no name, and finds the office of the house at the foot", () => {
    expect(read("ko", "관리비 고지서", "2026년 11월분", "동호수 | 3동 204호", "납부자명 | 서민준", "납부마감일 | 2026-12-28", "납부하실 금액 | 98,400원", "예시마을아파트 관리사무소 ☎ 02-000-0417")).toMatchObject({ type: "bill", institution: "예시마을아파트 관리사무소", period: "2026-11", amountDue: "98400 KRW", dueDate: "2026-12-28" });
    expect(fieldsOf("receipt", typed("주차요금 영수증", "주차장명", "예시공영주차장", "출차 | 2026-12-14 11:40", "결제금액 | 3,000원"), "ko").vendor).toBe("예시공영주차장");
  });

  it("knows a letter of appointment, a car sold and the letter of a bank in Korean", () => {
    expect(read("ko", "위 촉 장", "성명 : 한지우", "귀하를 예시시 독서위원회 위원으로 위촉합니다.", "2026년 12월 9일", "예시시립도서관장")).toMatchObject({ type: "certificate", name: "위촉장", issuer: "예시시립도서관", holder: "한지우", date: "2026-12-09" });
    expect(read("ko", "중고자동차 매매계약서", "매매대금 | 금 삼백만원정 (₩3,000,000)", "인도일", "2026년 12월 21일", "제1조 매수인은 계약 당일 매매대금 전액을 매도인에게 지급한다.", "2026년 12월 18일", "매도인 | 한지우 (인)", "매수인 | 서민준 (인)")).toMatchObject({ type: "contract", amount: "3000000 KRW", effectiveDate: "2026-12-18" });
    expect(read("ko", "예시은행", "2026년 12월 10일", "예금금리 변경 안내", "한지우 고객님, 안녕하세요.", "항상 저희 은행을 이용해 주셔서 감사합니다.", "금리가 2027년 1월 15일부터 연 2.10%로 변경될 예정임을 안내해 드립니다.", "예시은행")).toMatchObject({ type: "other", title: "예금금리 변경 안내", sender: "예시은행", date: "2026-12-10" });
  });

  it("reminds of the day on which a bill is taken from the account", () => {
    expect(read("es", "Aguas de Muestra, S.A.", "FACTURA DE AGUA", "Contrato: 009170417", "TOTAL A PAGAR: 41,20 €", "Forma de pago: domiciliación bancaria. El importe se cargará en su cuenta el 22/12/2026.")).toMatchObject({ type: "bill", accountNumber: "009170417", dueDate: "2026-12-22", amountDue: "41.2 EUR" });
    expect(fieldsOf("bill", typed("Móvil Muestra", "Total factura | 19,90 €", "Se cargará en tu cuenta", "28 de diciembre de 2026"), "es").dueDate).toBe("2026-12-28");
    expect(fieldsOf("bill", typed("RedeAmostra", "N.º de conta | 2.0417009", "Valor a pagar | 30,10 €"), "pt").accountNumber).toBe("2.0417009");
  });

  it("reads who fines, how much and until when", () => {
    expect(read("pt", "Município de Vila Amostra", "NOTIFICAÇÃO DE AUTO DE CONTRAORDENAÇÃO", "Arguido | Bruno Teixeira Nunes", "Fica notificado de que poderá efetuar o pagamento voluntário da coima, no valor de 60,00 €, até ao dia 5", "de janeiro de 2027.", "Valor | 60,00 €")).toMatchObject({ type: "bill", institution: "Município de Vila Amostra", amountDue: "60 EUR", dueDate: "2027-01-05" });
    expect(read("it", "COMUNE DI VILLACAMPIONE", "VERBALE DI ACCERTAMENTO DI VIOLAZIONE AL CODICE DELLA STRADA N. 88/2026", "Entro 60 giorni dalla notifica | € 87,00", "Notificato il 10/12/2026")).toMatchObject({ type: "bill", institution: "Comune di Villacampione", amountDue: "87 EUR" });
  });

  it("reads what a car is sold for where only the word says that it is money", () => {
    expect(read("es", "CONTRATO DE COMPRAVENTA DE VEHÍCULO USADO", "En Vigo, a 11 de diciembre de 2026.", "VENDEDOR: D. Andrés Gil Prado, con DNI 12345678Z.", "COMPRADORA: Dña. Elena Castro Rubio, con DNI 99999999R.", "PRIMERA. El vendedor vende el vehículo arriba indicado por la cantidad de 3.900", "euros, que recibe en este acto.")).toMatchObject({ type: "contract", amount: "3900 EUR", effectiveDate: "2026-12-11" });
    expect(read("it", "SCRITTURA PRIVATA DI COMPRAVENDITA", "il Sig. Marco Verdi, nato a Roma il 14/03/1985 (di seguito «Venditore»)", "e la Sig.ra Giulia Bianchi, nata a Bari il 02/08/1990 (di seguito «Acquirente»)", "si conviene quanto segue:", "Il prezzo di vendita è fissato in € 5.100,00, versato alla firma.", "Bari, 12 dicembre 2026")).toMatchObject({ type: "contract", amount: "5100 EUR", effectiveDate: "2026-12-12" });
  });

  it("reads the days of a policy out of a journey or between two hours, and the insurer behind its brand", () => {
    expect(fieldsOf("insurance_policy", typed("Viaggi Campione", "Un marchio di Campione Assicurazioni S.p.A.", "Polizza n. | VC-0417009", "Data di partenza | 09/01/2027", "Data di rientro | 20/01/2027", "Premio totale | 51,00 €"), "it")).toMatchObject({ insurer: "Campione Assicurazioni S.p.A.", period: "2027-01-09/2027-01-20" });
    expect(fieldsOf("insurance_policy", typed("Amostra Seguros S.A.", "APÓLICE DE SEGURO RESIDENCIAL", "Vigência | das 24h de 20/12/2026 às 24h de 20/12/2027", "Prêmio total | R$ 410,20"), "pt")).toMatchObject({ insurer: "Amostra Seguros S.A.", period: "2026-12-20/2027-12-20", renewalDate: "2027-12-20" });
    expect(fieldsOf("insurance_policy", typed("Mutua Muestra de Seguros a Prima Fija", "SEGURO DE HOGAR - CONDICIONES", "PARTICULARES", "Póliza | 0417 00417009", "Fecha de efecto | 18/01/2027", "Fecha de vencimiento | 17/01/2028"), "es")).toMatchObject({ insurer: "Mutua Muestra de Seguros a Prima Fija", period: "2027-01-18/2028-01-17" });
  });

  it("tells a slip from a till from an invoice by who it is made out to", () => {
    const slip = ["Farmácia Amostra", "Contribuinte 500000000", "Fatura-Recibo FR 26B/417", "Data 2026-12-08 18:33", "Protetor labial | 6,10", "Total a pagar | 6,10 EUR", "Cartão Multibanco | 6,10"];
    expect(read("pt", ...slip, "Consumidor final").type).toBe("receipt");
    expect(read("pt", "Marta Oliveira Pinto", "Fatura-Recibo FR 2026/12", "Cliente: Móveis Amostra Lda", "Data 2026-12-08", "Serviços de tradução | 300,00 €", "Total | 300,00 €").type).toBe("invoice");
    expect(fieldsOf("receipt", typed("Muestra Parking, S.A. - A00000417", "Salida: 11/12/2026 19:26", "Importe | 5,40 €", "Conserve este recibo"), "es").vendor).toMatch(/^Muestra Parking, S\.A\.?$/);
  });

  it("counts the end of a warranty from the sentence that promises it", () => {
    expect(fieldsOf("warranty", typed("CERTIFICADO DE GARANTÍA", "Producto | Tostadora", "Modelo | TS 417", "N.º de serie | 27TS0004171", "Fecha de compra | 04/12/2026", "El fabricante garantiza este aparato durante 3 años a partir de la fecha de compra."), "es")).toMatchObject({ model: "TS 417", serialNumber: "27TS0004171", purchaseDate: "2026-12-04", warrantyExpiry: "2029-12-04" });
    expect(fieldsOf("warranty", typed("CERTIFICATO DI GARANZIA", "Modello | AC 12", "Data di acquisto | 27/11/2026", "Il prodotto è garantito per 24 mesi dalla data di acquisto."), "it")).toMatchObject({ model: "AC 12", warrantyExpiry: "2028-11-27" });
  });

  it("files the slip that says somebody was at the doctor's, and takes no speciality for a name", () => {
    expect(read("es", "Centro de Salud Muestra", "JUSTIFICANTE DE ASISTENCIA", "D. Andrés Gil Prado, con DNI 12345678Z, ha acudido a consulta en este centro.", "Vigo, 10 de diciembre de 2026")).toMatchObject({ type: "medical_record", institution: "Centro de Salud Muestra", date: "2026-12-10" });
    expect(fieldsOf("medical_record", typed("Dott. Marco Verdi", "Medico Chirurgo - Specialista in Dermatologia", "Bari, 04/12/2026", "R/", "Crema idratante 100 ml", "2 volte al giorno"), "it")).toMatchObject({ physician: "Dott. Marco Verdi", kind: "prescription" });
  });

  it("takes the letter of a bank about its fees for no lease", () => {
    expect(read("it", "Banca Campione S.p.A.", "Gentile Cliente", "Marco Verdi", "Roma, 10 dicembre 2026", "Oggetto: Proposta di modifica unilaterale del contratto di conto corrente", "La informiamo che dal 1° marzo 2027 il canone mensile del Suo conto passerà da 1,00 a 2,50 euro.", "Lei ha diritto di recedere dal contratto senza spese entro il 28 febbraio 2027.", "Cordiali saluti")).toMatchObject({ type: "other", title: "Proposta di modifica unilaterale del contratto di conto corrente" });
  });
});

describe("everyday papers", () => {
  const read = (locale: TonguePaper["locale"], ...rows: string[]) => {
    const r = processCapture({ pages: typed(...rows), locale, region: "intl-us", now });
    return { type: r.classification.type, ...values(r.meta.fields) };
  };

  it("tells the tax from what it was reckoned on, and from what a town asks of its guests", () => {
    expect(fieldsOf("receipt", typed("MODAS MUESTRA", "Ticket: 0088-1709 Fecha: 18/12/26 18:07", "Jersey lana | 29,95", "Calcetines | 7,95", "TOTAL A PAGAR | 37,90", "IVA incluido. Base 31,32 Cuota 6,58"), "es")).toMatchObject({ total: "37.9 EUR", tax: "6.58 EUR" });
    expect(fieldsOf("receipt", typed("Hotel Campione", "Ricevuta n. 88 del 09/12/2026", "Camera doppia | € 130,00", "Imposta di soggiorno | € 4,00", "Totale € 134,00", "Pagato con carta di credito"), "it").tax).toBeUndefined();
  });

  it("reads a month whose two ones stand wide apart, and takes none whose other half is on the next line", () => {
    expect(findDates("2026.1 1.12 ~ 2026.12.11", { now }).map((d) => d.iso)).toEqual(["2026-11-12", "2026-12-11"]);
    const bill = (...period: string[]) => read("ko", "예시카드", "12월 이용대금 명세서", "한지우 님", "결제일 | 2026년 12월 25일", "이번 달 결제하실 금액 | 287,410원", "결제계좌 | 보기은행 0417-**-****88", ...period);
    // Who sends it is not the bank it is taken from.
    expect(bill("이용기간 | 2026.1", "1.12~2026.12.11")).toMatchObject({ type: "bill", institution: "예시카드", period: "2026-12", amountDue: "287410 KRW", dueDate: "2026-12-25" });
    expect(bill("이용기간 | 2026.1 1.12 ~ 2026.12.11")).toMatchObject({ period: "2026-11-12/2026-12-11" });
  });

  it("reads how much and until when out of one line of an Italian notice", () => {
    expect(read("it", "COMUNE DI VILLACAMPIONE", "AVVISO DI PAGAMENTO pagoPA", "Causale | Mensa scolastica", "Intestatario | Giulia Bianchi", "Quanto e quando pagare?", "48,60 Euro entro il 20/12/2026")).toMatchObject({ type: "bill", institution: "Comune di Villacampione", amountDue: "48.6 EUR", dueDate: "2026-12-20" });
  });

  it("knows the language of a form with ten words by its letters", () => {
    expect(speechOf("IMPOSTO ÚNICO DE CIRCULAÇÃO\nMatrícula 88-ZZ-10\nImportância a pagar 88,40 €\nData 31-12-2026")).toBe("pt");
    expect(read("pt", "AUTORIDADE TRIBUTÁRIA E ADUANEIRA", "IMPOSTO ÚNICO DE CIRCULAÇÃO", "Sujeito passivo | Marta Oliveira Pinto", "Matrícula | 88-ZZ-10", "Ano | 2026", "Importância a pagar | 88,40 €", "Data limite de pagamento | 31-12-2026")).toMatchObject({ type: "bill", institution: "Autoridade Tributária e Aduaneira", amountDue: "88.4 EUR", dueDate: "2026-12-31" });
  });

  it("writes the small words of a name in capitals small, and a Mexican firm with its whole form", () => {
    expect(read("it", "AGENZIA DELLE ENTRATE", "AVVISO DI PAGAMENTO", "Codice fiscale | FBBDRA90D17Z999R", "Importo dovuto | € 74,00", "Scadenza | 31/01/2027")).toMatchObject({ institution: "Agenzia delle Entrate" });
    // In Italy a family name may begin with such a word.
    expect(fieldsOf("medical_record", typed("STUDIO DENTISTICO CAMPIONE", "Dott.ssa ANNA LO RUSSO", "Roma, 04/12/2026", "Ricetta medica"), "it").physician).toMatch(/Lo Russo/i);
    expect(fieldsOf("invoice", typed("Servicios Muestra S.A. de | Factura", "C.V. | A-88", "RFC: EKU9003173C9 | Fecha de emisión: 2026-11-30", "Cliente: Comercial Ejemplo S.A. de C.V.", "Total | $ 1,160.00"), "es")).toMatchObject({ issuer: "Servicios Muestra S.A. de C.V.", recipient: "Comercial Ejemplo S.A. de C.V." });
  });

  it("takes the title of the box beside it for no recipient", () => {
    expect(fieldsOf("invoice", typed("Factura", "Número de la factura | ES-26-88", "NIF: B00000000", "Total a pagar | 54,89 €", "Dirección de facturación | Dirección de envío", "Elena Castro | Elena Castro", "Calle Muestra, 8 | Calle Muestra, 8"), "es").recipient).toBe("Elena Castro");
  });

  it("goes on to the second party behind the word that stands for the first", () => {
    const parties = fieldsOf("contract", typed("CONTRATTO DI ABBONAMENTO", "tra Campione Mobile S.p.A., con sede in Milano, P. IVA 00000000000 (di seguito «Società»)", "e Marco Verdi, nato a Roma il 14/03/1985 (di seguito «Cliente»).", "Art. 1 - Durata. Il contratto decorre dal 15/12/2026 e ha durata di 24 mesi.", "Milano, 14/12/2026"), "it").parties as string[];
    expect(parties).toHaveLength(2);
    expect(parties[0]).toMatch(/^Campione Mobile S\.p\.A\.?$/);
    expect(parties[1]).toBe("Marco Verdi");
  });

  it("names a letter by what it calls itself", () => {
    expect(String(fieldsOf("other", typed("Condominio Via Campione 88", "L'amministratore: Rag. Marco Verdi", "Bologna, 7 dicembre 2026", "CONVOCAZIONE DI ASSEMBLEA ORDINARIA", "Gentili condomini,", "siete invitati a partecipare all'assemblea che si terrà il giorno 18 gennaio 2027 alle ore 18:30.", "Cordiali saluti"), "it").title)).toMatch(/^convocazione di assemblea ordinaria$/i);
  });
});

describe("Spanish, Portuguese and Italian", () => {
  it("knows every month by its name", () => {
    const names = { es: "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre", pt: "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro", it: "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre" };
    for (const list of Object.values(names)) list.split(" ").forEach((name, i) => expect(findDates(`9 ${name} 2026`, { now })[0]?.iso, name).toBe(`2026-${String(i + 1).padStart(2, "0")}-09`));
    expect(findDates("01 JAN/JAN 1990", { now })[0]?.iso).toBe("1990-01-01");
    expect(findDates("20 3월/MAR 2024", { now })[0]?.iso).toBe("2024-03-20");
    expect(findDates("Referência: Novembro/2026", { now, monthPrecision: true })[0]?.iso).toBe("2026-11");
  });

  it("knows the country by its tax numbers and its firms, and so whose dollars they are", () => {
    expect(placeOf("Factura\nRFC: EKU9003173C9\nTotal $11,600.00")).toBe("MX");
    expect(placeOf("Factura\nNIF: B12345674\nTotal 605,00 €")).toBe("ES");
    expect(placeOf("REPÚBLICA PORTUGUESA\nCARTÃO DE CIDADÃO")).toBe("PT");
    expect(placeOf("REPUBBLICA ITALIANA\nCARTA DI IDENTITÀ")).toBe("IT");
    expect(placeOf("Las Vegas, New Mexico\nTotal $12.00")).not.toBe("MX");
  });

  it("finds the parties of a lease in the sentence that names them, and its last day", () => {
    const es = typed("CONTRATO DE ARRENDAMIENTO DE VIVIENDA", "De una parte, D. Juan Ejemplo Ruiz, mayor de edad, en adelante el ARRENDADOR.", "Y de otra parte, Dña. María Prueba Gil, en adelante la ARRENDATARIA.", "La duración del contrato será de un año, desde el 1 de diciembre de 2026 hasta el 30 de", "noviembre de 2027.", "La renta mensual será de 850,00 €.", "La arrendataria entrega 1.700,00 € en concepto de fianza.");
    expect(fieldsOf("lease", es, "es")).toMatchObject({ landlord: "Juan Ejemplo Ruiz", startDate: "2026-12-01", endDate: "2027-11-30", monthlyRent: "850 EUR", deposit: "1700 EUR" });
    const it_ = typed("CONTRATTO DI LOCAZIONE", "Locatore: Giovanni Esempio", "Conduttore: Maria Prova", "La locazione avrà durata dal 1 dicembre 2026 al 30 novembre 2030.", "Il canone annuo è di € 10.200,00, da pagare in rate mensili di € 850,00 ciascuna.", "Deposito cauzionale: € 1.700,00, pari a due mensilità del canone.");
    expect(fieldsOf("lease", it_, "it")).toMatchObject({ landlord: "Giovanni Esempio", startDate: "2026-12-01", endDate: "2030-11-30", monthlyRent: "850 EUR", deposit: "1700 EUR" });
    const pt = typed("CONTRATO DE ARRENDAMENTO", "Senhorio: João Exemplo", "Inquilino: Maria Teste", "O contrato tem início em 1 de dezembro de 2026 e termina em 30 de novembro de 2027.", "A renda mensal é de 850,00 €.");
    expect(fieldsOf("lease", pt, "pt")).toMatchObject({ landlord: "João Exemplo", startDate: "2026-12-01", endDate: "2027-11-30", monthlyRent: "850 EUR" });
  });

  it("counts the last day of a lease that only says how long it runs, and asks", () => {
    const lease = typed("CONTRATO DE ALQUILER", "Arrendador: Juan Ejemplo Ruiz", "El plazo del contrato es de un año a partir del 1 de enero de 2027.", "Renta mensual: 700,00 €");
    const end = extractFields({ type: "lease", pages: lease, locale: "es", region: "intl-us", now }).find((f) => f.key === "endDate");
    expect(end).toMatchObject({ value: "2027-12-31", needsReview: true });
  });

  it("asks about a rent that is only given by the year", () => {
    const lease = typed("CONTRATTO DI LOCAZIONE", "Locatore: Giovanni Esempio", "Il canone annuo di locazione è convenuto in € 10.200,00.");
    expect(extractFields({ type: "lease", pages: lease, locale: "it", region: "intl-us", now }).find((f) => f.key === "monthlyRent")).toMatchObject({ value: 850, needsReview: true });
  });

  it("puts family name and given name together out of two boxes, and reads days without points", () => {
    const dni = typed("REINO DE ESPAÑA", "DOCUMENTO NACIONAL DE IDENTIDAD", "APELLIDOS", "PRUEBA EJEMPLO", "NOMBRE", "MARIA", "NACIONALIDAD ESP", "FECHA DE NACIMIENTO", "01 01 1990", "VALIDEZ", "01 01 2030", "DNI 12345678Z");
    expect(fieldsOf("id_card", dni, "es")).toMatchObject({ name: "Maria Prueba Ejemplo", birthDate: "1990-01-01", expiryDate: "2030-01-01", idNumber: "12345678Z", country: "ESP" });
    const ine = typed("MÉXICO INSTITUTO NACIONAL ELECTORAL", "CREDENCIAL PARA VOTAR", "NOMBRE", "PRUEBA EJEMPLO MARIA", "SEXO M", "CURP BADD110313HCMLNS09");
    expect(classifyDocument({ pages: ine, now }).type).toBe("id_card");
    // M is "mujer" there.
    expect(fieldsOf("id_card", ine, "es").sex).toBe("F");
  });

  it("does not take what a paper calls itself for a firm", () => {
    for (const title of ["Factura de electricidad", "Extracto de Cuenta", "Demonstrativo de Pagamento de Salário", "Fatura de eletricidade", "Extrato Bancário", "Bolletta dell'energia elettrica", "Cedolino paga", "Estratto conto corrente", "Fatura FT 2026/417", "거래내역 조회서", "신용카드 매출전표"]) expect(isNobody(title) || isPaperTitle(title), title).toBe(true);
    for (const firm of ["Energía Ejemplo", "Banco Ejemplo, S.A.", "Conta Azul Ltda", "Bolletta & Figli S.r.l.", "가상은행", "Casa del Libro", "Estudio Modelo"]) expect(isNobody(firm), firm).toBe(false);
  });

  it("dates a certificate by where it was signed, and names whom it is about", () => {
    const es = typed("AYUNTAMIENTO DE VILLAEJEMPLO", "CERTIFICADO DE EMPADRONAMIENTO", "D. Tomás Rey Luna, Secretario del Ayuntamiento,", "CERTIFICA: Que Dña. Lucía Moreno Vidal, con DNI 99999999R, figura inscrita con fecha de alta 14/02/2019.", "Villaejemplo, a 9 de diciembre de 2026");
    expect(fieldsOf("certificate", es, "es")).toMatchObject({ issuer: "Ayuntamiento de Villaejemplo", date: "2026-12-09", holder: "Lucía Moreno Vidal" });
  });

  it("names the one who is paid by a boleto, not the bank that prints it", () => {
    const boleto = typed("Banco Exemplo S.A.", "Local de pagamento: PAGÁVEL EM QUALQUER BANCO ATÉ O VENCIMENTO", "Vencimento | 20/12/2026", "Beneficiário", "Condomínio Amostra - CNPJ 11.222.333/0001-81", "Nosso número | 0000417", "Valor do documento | R$ 648,21");
    const read = processCapture({ pages: boleto, locale: "pt", region: "intl-us", now });
    expect(read.classification.type).toBe("bill");
    expect(values(read.meta.fields)).toMatchObject({ institution: "Condomínio Amostra", amountDue: "648.21 BRL", dueDate: "2026-12-20" });
  });
});

describe("transfers, wages, statements, cards and letters", () => {
  const read = (locale: TonguePaper["locale"], ...rows: string[]) => {
    const r = processCapture({ pages: typed(...rows), locale, region: "intl-us", now });
    return { type: r.classification.type, ...values(r.meta.fields) };
  };

  it("names who was paid, not the bank on top of the slip", () => {
    expect(read("pt", "Banco Exemplo", "Comprovante de Pix", "15/12/2026 às 19:03:44", "Valor | R$ 48,90", "Destino", "Nome | Padaria Amostra Ltda", "CNPJ | 11.222.333/0001-81", "Instituição | Banco Modelo", "Origem", "Nome | Bruno Lima Souza")).toMatchObject({ type: "receipt", vendor: "Padaria Amostra Ltda", total: "48.9 BRL" });
    expect(read("es", "Banco Ejemplo", "Comprobante de transferencia SPEI", "Fecha de operación | 14/12/2026 11:27", "Beneficiario", "Papelería Muestra SA de CV", "Banco destino | Banco Modelo", "Importe | $350.00 MXN")).toMatchObject({ type: "receipt", vendor: "Papelería Muestra SA de CV", total: "350 MXN" });
    expect(read("ko", "예시은행", "이체확인증", "이체일시 | 2026-12-14 09:12", "받는분 | 보기상사", "이체금액 | 120,000원", "보내는분 | 한지우")).toMatchObject({ type: "receipt", vendor: "보기상사", total: "120000 KRW" });
  });

  it("reads the firm of a taxi without the telephone behind it", () => {
    expect(read("ko", "영 수 증", "보기운수 (02-000-0417)", "차량번호 : 서울00바0417", "거래일시 : 2026/12/13 23:41", "거리 : 9.8km", "합 계 : 12,300원")).toMatchObject({ type: "receipt", vendor: "보기운수", date: "2026-12-13", total: "12300 KRW" });
  });

  it("reads the row of totals under the wages, the day of payment and a month that goes on in the next line", () => {
    expect(read("es", "RECIBO DE SALARIOS", "Empresa: MUESTRAS DEL SUR, S.L.", "Periodo de liquidación: del 1 al 30 de noviembre de 2026", "Concepto | Devengos | Deducciones", "Salario base | 1.500,00 | ", "IRPF 12,00% | | 180,00", "TOTALES | 1.500,00 | 180,00", "LÍQUIDO TOTAL A PERCIBIR: 1.320,00 €")).toMatchObject({ type: "pay_stub", employer: "Muestras del Sur, S.L.", grossPay: "1500 EUR", netPay: "1320 EUR" });
    expect(read("it", "CAMPIONE ARREDI S.R.L.", "PROSPETTO PAGA", "Mese: NOVEMBRE 2026", "Descrizione | Competenze | Trattenute", "Retribuzione ordinaria | 1.700,00 | ", "Ritenuta IRPEF | | 200,00", "Totale | 1.700,00 | 200,00", "NETTO A PAGARE € 1.500,00", "Valuta: 27/11/2026")).toMatchObject({ type: "pay_stub", grossPay: "1700 EUR", payDate: "2026-11-27", period: "2026-11" });
    expect(read("pt", "Amostra Norte, Lda.", "RECIBO DE VENCIMENTO", "Novembro", "de 2026", "Data de", "pagamento: 27-11-2026", "Vencimento base | 1.150,00", "Líquido a receber: 1.065,50 €")).toMatchObject({ type: "pay_stub", employer: "Amostra Norte, Lda.", period: "2026-11", payDate: "2026-11-27" });
  });

  it("finds the bank and the account of an Italian statement, whose number has a year behind it", () => {
    expect(read("it", "Cassa di Risparmio Campione", "Estratto conto n. 11/2026 al 30/11/2026", "Conto corrente n. | 000004170041", "Intestato a | BRUNO GALLI", "Data | Valuta | Descrizione operazioni | Dare | Avere", "01/11/2026 | | SALDO INIZIALE | | 1.000,00", "10/11/2026 | 10/11/2026 | BONIFICO A VOSTRO FAVORE | | 500,00", "30/11/2026 | | SALDO FINALE | | 1.500,00")).toMatchObject({ type: "bank_statement", bank: "Cassa di Risparmio Campione", accountLast4: "0041", closingBalance: "1500 EUR" });
    expect(placeOf("Estratto conto al 30/11/2026\nConto corrente intestato a\nDescrizione delle operazioni\nSaldo iniziale e saldo finale")).toBe("IT");
  });

  it("knows the invoices of Brazil and Argentina by what only they say", () => {
    expect(read("pt", "PREFEITURA DO MUNICÍPIO DE VILA AMOSTRA", "NOTA FISCAL DE SERVIÇOS ELETRÔNICA - NFS-e", "Número da Nota | 00000417", "Data e Hora de Emissão | 08/12/2026 14:22:10", "PRESTADOR DE SERVIÇOS", "Nome/Razão Social | Modelo Design Gráfico Ltda", "TOMADOR DE SERVIÇOS", "Nome/Razão Social | Padaria Amostra Ltda", "VALOR TOTAL DO SERVIÇO = R$ 1.250,00")).toMatchObject({ type: "invoice", invoiceNumber: "00000417", issuer: "Modelo Design Gráfico Ltda", recipient: "Padaria Amostra Ltda", amount: "1250 BRL" });
    // The year is cut by a blank, and is not 2020.
    expect(read("es", "Taller Muestra", "FACTURA C", "de Tomás Vera Ríos", "Punto de venta: 00005 Comp. Nro: 00000417", "Fecha de Emisión: 09/12/2026", "CUIT: 20-00000417-3", "Condición frente al IVA | Responsable Inscripto", "Fecha de Vto. para el pago", "19/12/20 26", "Importe Total: $ 83.500,00", "CAE N°: 76000000000417")).toMatchObject({ type: "invoice", invoiceNumber: "00000417", issueDate: "2026-12-09", dueDate: "2026-12-19" });
  });

  it("tells the person, the job and the firm on a card apart", () => {
    expect(read("ko", "보기건축사사무소", "한 지 우 소장 / 건축사", "서울특별시 보기구 예시로 41, 7층", "T. 02-000-0417 M. 010-0000-0417", "jiwoo@example.kr")).toMatchObject({ type: "business_card", name: "한지우", title: "소장 / 건축사", company: "보기건축사사무소" });
    expect(read("it", "Avv. Chiara Galli", "Avvocato", "Studio Legale Campione", "Corso dell'Esempio 41 - 10121 Torino", "tel. 011 0000417 - cell. 333 0000417", "c.galli@example.it")).toMatchObject({ type: "business_card", name: expect.stringMatching(/^(?:Avv\. )?Chiara Galli$/), title: "Avvocato", company: "Studio Legale Campione", phone: "011 0000417" });
  });

  it("takes a letter about a lease for a letter, and a lease for a lease", () => {
    expect(read("ko", "임대차 계약 갱신 안내", "수신 : 한지우 님", "발신 : 오하늘", "안녕하세요. 거주 중이신 보기빌라 204호의 임대차 계약이 2027년 2월 28일에 만료될 예정입니다.", "월세는 현재와 동일하게 유지됩니다.", "2026년 12월 12일", "오하늘")).toMatchObject({ type: "other", title: "임대차 계약 갱신 안내", date: "2026-12-12" });
    expect(read("ko", "부동산 임대차 계약서", "임대인과 임차인은 아래와 같이 임대차 계약을 체결한다.", "제1조 보증금 1,000만원, 월세 55만원으로 한다.", "제2조 계약기간은 2027년 3월 1일부터 2029년 2월 28일까지로 한다.", "임대인 오하늘", "임차인 한지우").type).toBe("lease");
  });

  it("takes 27-11-2026 for no 7-11, and an Italian street for no maker of computers", () => {
    expect(read("pt", "Amostra Norte, Lda.", "RECIBO DE VENCIMENTO", "Novembro", "de 2026", "Rua do Exemplo, 41 - 4700-000 Braga", "Data de", "pagamento: 27-11-2026", "Vencimento base | 1.150,00", "Líquido a receber: 1.065,50 €")).toMatchObject({ employer: "Amostra Norte, Lda." });
    // … nor the "dell'" of an Italian street for a maker of computers.
    expect(read("it", "FERRAMENTA CAMPIONE", "Corso dell'Esempio 41 - Torino", "DOCUMENTO COMMERCIALE", "TOTALE COMPLESSIVO 12,50", "Pagamento contante 12,50")).toMatchObject({ type: "receipt", vendor: "Ferramenta Campione" });
    // A cooperative is not the Coop, and a "canon" of the town no camera.
    expect(read("it", "La Campione Soc. Coop. a r.l.", "Via dell'Esempio 41 - Torino", "FATTURA N. 417", "Data: 09/12/2026", "Spett.le Bruno Galli", "Totale fattura € 122,00")).toMatchObject({ type: "invoice", issuer: expect.stringMatching(/^La Campione/) });
    expect(findBrand("coop italia")?.brand.name).toBe("Coop");
    expect(findBrand("canon de saneamiento")).toBeNull();
    expect(findBrand("canon canada inc.")?.brand.name).toBe("Canon");
    expect(fieldsOf("receipt", typed("Corner Store", "Date 17-11-2026", "Total $12.50", "Cash $12.50"), "en" as TonguePaper["locale"]).vendor).toBe("Corner Store");
    expect(fieldsOf("receipt", typed("7-11", "Date 17-11-2026", "Total $12.50"), "en" as TonguePaper["locale"]).vendor).toBe("7-Eleven");
  });
});

describe("hiding personal data in Korean, Spanish, Portuguese and Italian", () => {
  /** What gets a box, without the kind. */
  const hidden = (pages: OcrPage[]): string[] => detectPrivate(pages, { now }).filter((m) => m.box).map((m) => m.text);
  const kinds = (pages: OcrPage[]): Record<string, string[]> => detectPrivate(pages, { now }).reduce<Record<string, string[]>>((all, m) => ({ ...all, [m.kind]: [...(all[m.kind] ?? []), m.text] }), {});

  it("finds the patient, the doctor and their numbers on a Korean paper", () => {
    const paper = typed("진 단 서", "환자의 성명 | 봉가람 | 주민등록번호 | 900101-2******", "환자의 주소 | 서울특별시 마포구 견본로 45, 201호 | 전화번호 | 010-0000-0417", "의사 면허번호 제 000417 호 성명 : 박하준 (서명 또는 인)");
    expect(hidden(paper)).toEqual(expect.arrayContaining(["봉가람", "900101-2******", "서울특별시 마포구 견본로 45, 201호", "010-0000-0417", "박하준"]));
  });

  it("takes the days and the firms of a Korean slip for nobody's account", () => {
    const slip = typed("샘플마트 역삼점", "사업자번호 : 000-12-04178", "2026-12-05 18:21", "주방세제 | 4,500", "합계 | 4,500");
    expect(kinds(slip)).toEqual({});
  });

  it("finds names by where they stand, also those no list knows", () => {
    const letter = typed("Câmara Municipal de Vila Exemplo", "Exma. Senhora", "Iolanda Brandão Falcão", "Rua da Amostra, 45", "5000-000 Vila Exemplo", "Com os melhores cumprimentos,", "O Chefe de Divisão", "Telmo Frazão");
    expect(hidden(letter)).toEqual(expect.arrayContaining(["Iolanda Brandão Falcão", "Telmo Frazão", "Rua da Amostra, 45", "5000-000 Vila Exemplo"]));
    expect(hidden(typed("COMUNE DI VILLAESEMPIO", "CERTIFICATO DI RESIDENZA", "CERTIFICA CHE", "QUAGLIA FIAMMETTA", "nata a Roma il 01/01/1990, codice fiscale QGLFMT90A41Z999Q,"))).toEqual(expect.arrayContaining(["QUAGLIA FIAMMETTA", "01/01/1990", "QGLFMT90A41Z999Q"]));
    expect(hidden(typed("Móvil Muestra", "Hola, Iker:", "Este es el resumen de tu factura.", "Titular del contrato: Ainhoa Etxebarria Oiarzabal", "IBAN ES91 2100 0418 4502 0005 1332", "Móvil 600 000 417"))).toEqual(expect.arrayContaining(["Iker", "Ainhoa Etxebarria Oiarzabal", "ES91 2100 0418 4502 0005 1332", "600 000 417"]));
  });

  it("finds the parts of a name on a card, its numbers and the day of birth", () => {
    const card = typed("REINO DE ESPAÑA", "DOCUMENTO NACIONAL DE IDENTIDAD", "DNI 99999999R", "APELLIDOS", "PRUEBA EJEMPLO", "NOMBRE", "NEREA", "FECHA DE NACIMIENTO", "01 01 1990", "VALIDEZ", "01 01 2030");
    expect(hidden(card)).toEqual(expect.arrayContaining(["99999999R", "PRUEBA EJEMPLO", "NEREA", "01 01 1990"]));
    expect(hidden(card)).not.toContain("01 01 2030");
    expect(hidden(typed("CONTRATO DE LOCAÇÃO RESIDENCIAL", "LOCADOR: Uirapuru Cavalcanti Nery, brasileiro, CPF 111.444.777-35, residente na Avenida do Teste, 88, São Paulo - SP."))).toEqual(expect.arrayContaining(["Uirapuru Cavalcanti Nery", "111.444.777-35"]));
  });

  it("finds a Korean whose name begins like a word of the form, and a day of birth without a title or on two lines", () => {
    expect(hidden(typed("관리비 고지서", "2026년 11월분", "동호수 | 3동 204호", "입주자 | 이상민", "납부마감일 | 2026-12-28", "납부하실 금액 | 98,400원"))).toContain("이상민");
    expect(hidden(typed("예시커피", "000-12-04178 대표 한도윤", "2026-12-05 18:21", "아메리카노 | 4,500", "합계 | 4,500"))).toContain("한도윤");
    expect(hidden(typed("여행자보험 가입증명서", "계약자 | 이하은", "피보험자 | 이하은 (1992.04.17)", "보험기간 | 2027.01.09 ~ 2027.01.13"))).toEqual(expect.arrayContaining(["이하은", "1992.04.17"]));
    const degree = hidden(typed("UNIVERSIDADE AMOSTRA", "CERTIDÃO DE CONCLUSÃO DE CURSO", "Certifica-se que Marta Oliveira Pinto, nascida a 17 de abril de", "1992, concluiu nesta Universidade, em 15 de julho de 2025, a licenciatura em Design.", "Lisboa, 11 de dezembro de 2026"));
    expect(degree).toEqual(expect.arrayContaining(["17 de abril de", "1992"]));
    expect(degree.join(" ")).not.toMatch(/julho|dezembro/);
  });

  it("finds the child on the bill of a kindergarten, who wrote a letter, and the owner under the name of a workshop", () => {
    expect(hidden(typed("12월 교육비 납부 안내", "원아명 | 한지우 (새싹반)", "납부금액 | 186,000원", "납부기한 | 2026년 12월 24일"))).toContain("한지우");
    expect(hidden(typed("임대차 계약 갱신 안내", "수신 : 한지우 님", "발신 : 오하늘", "안녕하세요. 계약이 2027년 2월 28일에 만료될 예정입니다.", "2026년 12월 12일"))).toEqual(expect.arrayContaining(["한지우", "오하늘"]));
    expect(hidden(typed("Taller Muestra", "FACTURA C", "de Ramiro Vera Ríos", "Fecha de Emisión: 09/12/2026", "Condición frente al IVA | Responsable Inscripto", "Importe Total: $ 83.500,00")).join(" ")).toContain("Ramiro Vera Ríos");
  });

  it("follows an address over the end of the line, and takes no sentence for one", () => {
    const pages = typed("CONTRATO DE ARRENDAMENTO", "João Silva Santos, NIF 999999990, residente na Rua do", "Lago, 8, 3000-000 Coimbra, adiante designado por SENHORIO; e a renda mensal é de 850,00 €.");
    expect(hidden(pages)).toEqual(expect.arrayContaining(["João Silva Santos", "999999990"]));
    expect(kinds(typed("COMUNE DI VILLAESEMPIO", "Avviso di pagamento TARI 2026 - saldo", "Il contratto avrà termine il 30 giugno 2027", "La Conduttrice", "Scadenza: 28/12/2026")).address).toBeUndefined();
  });

  it("does not give a firm for a person", () => {
    const names = kinds(typed("Factura", "Cliente: Comercial Modelo S.A. de C.V.", "Fornecedor: Móveis Exemplo Ltda", "RFC: EKU9003173C9", "Total $11,600.00")).name ?? [];
    expect(names).toEqual([]);
  });
});
