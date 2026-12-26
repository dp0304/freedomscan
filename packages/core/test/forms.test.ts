import { describe, expect, it } from "vitest";
import { cardChoices, dateFor, fillFromCard, isOpenForm, readForm, takesDate, type FormBlank, type FormCard } from "../src/forms/index.ts";

/** Rows of blanks, top to bottom; "a|b" stand on one line. */
function form(rows: (string | Partial<FormBlank> | (string | Partial<FormBlank>)[])[], more: { section?: string } = {}): FormBlank[] {
  const out: FormBlank[] = [];
  rows.forEach((r, y) => {
    const cells = Array.isArray(r) ? r : typeof r === "string" ? r.split("|") : [r];
    cells.forEach((c, x) => {
      const w = 0.9 / cells.length;
      out.push({ name: `f${out.length}`, kind: "text", page: 1, box: [0.05 + x * w, 0.05 + y * 0.04, 0.03 + (x + 1) * w, 0.08 + y * 0.04], ...more, ...(typeof c === "string" ? { label: c.trim() } : c) });
    });
  });
  return out;
}

const values = (o: Record<string, string>): FormCard["values"] => Object.entries(o).map(([key, value]) => ({ key: key as never, value }));

const MING: FormCard = {
  relation: "self",
  values: values({ fullName: "張小明", latinName: "CHANG, HSIAO-MING", birthDate: "1990-01-05", sex: "M", nationality: "TWN", idNumber: "A123456789", passportNumber: "301234567", passportExpiry: "2031-08-20", passportIssueDate: "2021-08-20", phone: "0912-345-678", email: "ming@example.com", address: "106臺北市大安區和平東路一段10號5樓", employer: "晨光有限公司", occupation: "工程師" }),
};
const ANNA: FormCard = {
  relation: "self",
  values: values({ fullName: "Anna Maria Miller", birthDate: "1985-11-03", sex: "F", nationality: "USA", idNumber: "111-22-3333", phone: "(415) 555-0134", email: "anna@example.com", address: "2570 24th Street Apt 4, Springfield, IL 62704", employer: "Northwind LLC", occupation: "Nurse", driversLicenseNumber: "D123-4567-8901", driversLicenseExpiry: "2029-11-03", passportNumber: "C01234567", passportExpiry: "2033-02-01" }),
};
const JONAS: FormCard = {
  relation: "self",
  values: values({ fullName: "Jonas Müller", birthDate: "1979-07-24", sex: "M", nationality: "DEU", idNumber: "L01X00T47", phone: "+49 151 23456789", email: "jonas@example.org", address: "Lindenstraße 12a, 10969 Berlin", birthPlace: "Köln", occupation: "Tischler" }),
};

const TW = { region: "TW", locale: "zh-Hant", today: "2026-12-24" } as const;
const US = { region: "US", locale: "en", today: "2026-12-24" } as const;
const DE = { region: "DE", locale: "de", today: "2026-12-24" } as const;

const filled = (fields: FormBlank[], card: FormCard, opts: Parameters<typeof fillFromCard>[2]) => Object.fromEntries(fillFromCard(fields, card, opts).map((r, i) => [`${fields[i]!.section ? `${fields[i]!.section}: ` : ""}${fields[i]!.label ?? fields[i]!.name}`, r.value]));

describe("what a whole form tells", () => {
  it("a person alone before a blank is a name, a row of signers is not", () => {
    expect(fillFromCard(form(["申請人", "身分證字號"]), MING, TW).map((x) => [x.value, x.sure])).toEqual([["張小明", false], ["A123456789", true]]);
    expect(fillFromCard(form(["部門", "報銷人|部門主管|會計"]), MING, TW).every((x) => x.value === null)).toBe(true);
    expect(fillFromCard(form([{ label: "立同意書人", hint: "（簽章）" }]), MING, TW)[0]).toMatchObject({ asks: "signature", value: null });
    expect(fillFromCard(form(["Il/La sottoscritto/a", "Codice fiscale"]), JONAS, DE)[0]!.value).toBe("Jonas Müller");
    // "your" and 「個人」 say whose, not who.
    expect(fillFromCard(form(["Your", "個人"]), ANNA, US).map((x) => x.value)).toEqual([null, null]);
  });

  it("the name as in the passport is not the passport's number", () => {
    expect(filled(form(["英文姓名（同護照）"]), MING, TW)).toEqual({ "英文姓名（同護照）": "CHANG, HSIAO-MING" });
  });

  it("two sides of a contract", () => {
    const f = form(["甲方（出租人）|乙方（承租人）", "身分證字號|身分證字號", "聯絡電話|聯絡電話"]);
    expect(fillFromCard(f, MING, TW).slice(2).map((x) => x.value)).toEqual([null, "A123456789", null, "0912-345-678"]);
    // One below the other: nobody knows whose it is, and the landlord's number is never the tenant's.
    expect(fillFromCard(form(["出租人", "身分證字號", "地址"]), MING, TW).map((x) => x.value)).toEqual([null, null, null]);
  });

  it("the date beside one's own signature, below a part about somebody else", () => {
    const f = [...form(["Name|Phone"], { section: "References" }), ...form(["", "", "Applicant signature|Date"], { section: "References" }).slice(2)];
    f.forEach((x, i) => (x.name = `n${i}`));
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual([null, null, null, "12/24/2026"]);
    const one = form(["Policy number", "Signature|Date"], { section: "Insurance" });
    expect(fillFromCard(one, ANNA, US).at(-1)).toMatchObject({ value: "12/24/2026", sure: false, doubt: "today" });
  });

  it("the date of the form beside those of a list, and the one below a contract", () => {
    const f = form(["日期|部門", "日期|品名|金額", "日期|品名|金額", "日期|品名|金額"]);
    expect(fillFromCard(f, MING, TW).map((x) => x.value)).toEqual(["2026年12月24日", ...Array(10).fill(null)]);
    const day = form([{ label: "中華民國", units: ["year", "month", "day"] }]);
    expect(fillFromCard(day, MING, TW)[0]).toMatchObject({ asks: "today", parts: ["115", "12", "24"], sure: false });
  });

  it("years of one form are counted in one way", () => {
    const f = form(["出生年月日", { label: "申請日期", hint: "中華民國", units: ["year", "month", "day"] }]);
    expect(fillFromCard(f, MING, TW)[0]!.value).toBe("民國79年1月5日");
    expect(fillFromCard(form(["出生年月日（西元）", { label: "申請日期", hint: "中華民國", units: ["year", "month", "day"] }]), MING, TW)[0]!.value).toBe("1990年1月5日");
  });

  it("a date in three fields of a PDF is one date", () => {
    // Beside each of them stands what the finder of blanks made of 「中華民國　年　月　日」.
    expect(fillFromCard(form(["中華民國 年|中華民國 月|中華民國 日"]), MING, TW).map((x) => [x.asks, x.value, x.sure])).toEqual([["today", "115", false], ["today", "12", false], ["today", "24", false]]);
    expect(fillFromCard(form(["出生年月日", { label: "申請日期 年", hint: "中華民國" }, { label: "申請日期 月", hint: "中華民國" }]), MING, TW).map((x) => x.value)).toEqual(["民國79年1月5日", "115", "12"]);
    // Three cells for a year are for one of these.
    expect(fillFromCard(form(["出生年月日", { label: "申請日期 年", maxLength: 3, cells: true }]), MING, TW).map((x) => x.value)).toEqual(["民國79年1月5日", "115"]);
  });

  it("more forms than one in a file", () => {
    const on = (page: number, section: string, rows: Parameters<typeof form>[0]) => form(rows, section ? { section } : {}).map((f) => ({ ...f, page, name: `p${page}${f.name}` }));
    // Every page has its writer's hand, whatever title stands above it, and starts with their name.
    const f = [...on(1, "Patient", ["Last name|First name"]), ...on(1, "Insurance", ["", "", "Policy number", "Signature|Date"]).slice(2), ...on(2, "", ["", "", "", "Name (as shown on your identity document)", "Business name, if different", "Signature of member|Date"]).slice(3)];
    const r = fillFromCard(f, ANNA, US);
    expect(r.map((x) => x.value)).toEqual(["Miller", "Anna Maria", null, null, "12/24/2026", "Anna Maria Miller", null, null, "12/24/2026"]);
    expect(r[5]).toMatchObject({ sure: false, doubt: "label" });
    // The pages of two people have one hand each as well, and the title says whose.
    const two = [...on(1, "Tenant", ["Name", "Signature|Date"]), ...on(2, "Landlord", ["Name", "Signature|Date"])];
    expect(fillFromCard(two, ANNA, US).map((x) => x.value)).toEqual(["Anna Maria Miller", null, "12/24/2026", null, null, null]);
  });

  it("an address described at length is asked for once", () => {
    const r = fillFromCard(form(["Address (number, street, and apt. or suite no.)", "City, state, and ZIP code"]), ANNA, US).map((x) => x.value);
    expect(r).toEqual(["2570 24th Street, Apt 4", "Springfield, IL 62704"]);
    expect(fillFromCard(form(["Domicilio (calle, número, piso)", "Código postal"]), JONAS, DE)[0]!.value).toBe("Lindenstraße 12a");
    expect(fillFromCard(form(["Requester's name and address (optional)"]), ANNA, US)[0]!.value).toBeNull();
  });

  it("a title that could not be read may name somebody else", () => {
    expect(fillFromCard(form(["姓名|電話"], { section: "\ufffd" }), MING, TW).map((x) => [x.value, x.whose])).toEqual([[null, "unclear"], [null, "unclear"]]);
  });

  it("nothing of today among earlier jobs", () => {
    const f = [...form(["Name"], { section: "Applicant" }), ...form(["Company|Phone", "Address"], { section: "Employment History" })];
    f.forEach((x, i) => (x.name = `n${i}`));
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual(["Anna Maria Miller", null, null, null]);
    expect(fillFromCard(form(["公司名稱|職稱"], { section: "工作經歷" }), MING, TW).map((x) => x.value)).toEqual([null, null]);
  });

  it("behind a second name stands a second person", () => {
    expect(fillFromCard(form(["姓名|手機", "姓名|電話"]), MING, TW).map((x) => x.value)).toEqual(["張小明", "0912-345-678", null, null]);
  });

  it("\"Nom\" and \"Name\" alone may be either", () => {
    expect(fillFromCard(form(["Nom", "Adresse"]), JONAS, { region: "FR", locale: "fr", today: "2026-12-24" })[0]).toMatchObject({ value: "Jonas Müller", sure: false });
    expect(fillFromCard(form(["Name", "Geburtsdatum", "Straße", "Telefon", "Vorname"]), JONAS, DE).map((x) => x.value).filter((_, i) => i % 4 === 0)).toEqual(["Müller", "Jonas"]);
  });

  it("place and day of birth in one sentence", () => {
    const at = (rows: string[]) => fillFromCard(form(rows), JONAS, DE).map((x) => x.value);
    expect(at(["Il/La sottoscritto/a", "nato/a a|il"])).toEqual(["Jonas Müller", "Köln", "24/07/1979"]);
    expect(at(["Nom et prénom", "né(e) le|à"])).toEqual(["Müller Jonas", "24/07/1979", "Köln"]);
    expect(at(["Name, Vorname", "geboren am|in"])).toEqual(["Müller, Jonas", "24.07.1979", "Köln"]);
    // The place and the day of the signature are something else.
    expect(at(["Nome e cognome", "Luogo|il"]).at(-1)).toBeNull();
  });

  it("two family names where people have them", () => {
    const f = form(["Apellidos", "Nombre"]);
    const lucia = (nationality: string, fullName = "Lucía García López"): FormCard => ({ relation: "self", values: values({ fullName, nationality }) });
    const ES = { region: "ES", locale: "es", today: "2026-12-24" } as const;
    expect(fillFromCard(f, lucia("ESP"), ES).map((x) => [x.value, x.sure])).toEqual([["García López", false], ["Lucía", false]]);
    expect(fillFromCard(f, lucia("MEX", "Ana María de la Cruz Pérez"), ES).map((x) => x.value)).toEqual(["de la Cruz Pérez", "Ana María"]);
    expect(fillFromCard(f, lucia("USA", "Anna Maria Miller"), ES).map((x) => x.value)).toEqual(["Miller", "Anna Maria"]);
  });

  it("an arrival card is written in the language of the passport", () => {
    expect(fillFromCard(form(["Passport No. 護照號碼", "Nationality 國籍"]), MING, TW).map((x) => x.value)).toEqual(["301234567", "Taiwanese"]);
  });
});

describe("what a label asks for", () => {
  const LABELS: [string, string][] = [
    // en
    ["Full name", "name"], ["Name", "name"], ["Your name (please print)", "name"], ["Last name", "familyName"], ["Surname / Family name", "familyName"], ["First name", "givenName"], ["Given name(s)", "givenName"],
    ["Date of birth (DD/MM/YYYY)", "birthDate"], ["D.O.B.", "birthDate"], ["Applicant's date of birth", "birthDate"], ["Sex", "sex"], ["Nationality", "nationality"], ["Place of birth", "birthPlace"],
    ["Home address", "address"], ["Mailing address", "address"], ["ZIP code", "postalCode"], ["City", "city"], ["City, State, ZIP", "cityLine"], ["City or town, state, and ZIP code", "cityLine"], ["Daytime phone", "phone"], ["Mobile phone no.", "mobile"], ["E-mail address", "email"],
    ["Passport No.", "passportNumber"], ["Passport #", "passportNumber"], ["Passport expiration date", "passportExpiry"], ["Social Security Number", "idNumber"], ["Driver's License Number", "licenseNumber"], ["Occupation", "occupation"], ["Current employer", "employer"], ["Signature", "signature"], ["Signature of applicant", "signature"], ["Date signed", "today"],
    // zh-Hant
    ["姓名", "name"], ["姓　　名：", "name"], ["申請人姓名", "name"], ["中文姓名", "name"], ["英文姓名（同護照）", "latinName"], ["出生年月日", "birthDate"], ["出生日期（民國）", "birthDate"], ["性別", "sex"], ["國籍", "nationality"], ["身分證字號", "idNumber"], ["國民身分證統一編號", "idNumber"], ["護照號碼", "passportNumber"], ["戶籍地址", "address"], ["通訊地址", "address"], ["聯絡電話", "phone"], ["行動電話", "mobile"], ["電子郵件信箱", "email"], ["服務單位", "employer"], ["職業", "occupation"], ["申請人簽章", "signature"], ["填表日期", "today"], ["郵遞區號", "postalCode"], ["緊急聯絡人關係", "relationship"],
    // zh-Hans
    ["出生日期", "birthDate"], ["性别", "sex"], ["身份证号码", "idNumber"], ["联系电话", "phone"], ["手机号码", "mobile"], ["家庭住址", "address"], ["电子邮箱", "email"], ["工作单位", "employer"], ["姓名拼音", "latinName"], ["护照有效期", "passportExpiry"], ["本人签名", "signature"], ["申请日期", "today"],
    // ja
    ["氏名", "name"], ["お名前", "name"], ["フリガナ", "nameReading"], ["生年月日", "birthDate"], ["ご住所", "address"], ["電話番号", "phone"], ["携帯電話番号", "mobile"], ["メールアドレス", "email"], ["勤務先", "employer"], ["ご職業", "occupation"], ["旅券番号", "passportNumber"], ["都道府県", "state"], ["記入日", "today"],
    // ko
    ["성명", "name"], ["성명(영문)", "latinName"], ["생년월일", "birthDate"], ["주민등록번호", "idNumber"], ["휴대전화", "mobile"], ["주소", "address"], ["여권번호", "passportNumber"], ["국적", "nationality"], ["신청인 서명", "signature"], ["우편번호", "postalCode"],
    // de
    ["Vorname", "givenName"], ["Familienname", "familyName"], ["Name, Vorname", "name"], ["Geburtsdatum", "birthDate"], ["Geburtsort", "birthPlace"], ["Straße, Hausnummer", "street"], ["PLZ, Ort", "cityLine"], ["Postleitzahl", "postalCode"], ["Wohnort", "city"], ["Telefonnummer", "phone"], ["Staatsangehörigkeit", "nationality"], ["Unterschrift des Antragstellers", "signature"], ["Reisepass-Nr.", "passportNumber"], ["Beruf", "occupation"], ["Geschlecht", "sex"],
    // fr
    ["Nom de famille", "familyName"], ["Prénom(s)", "givenName"], ["Nom et prénom", "name"], ["Date de naissance", "birthDate"], ["Lieu de naissance", "birthPlace"], ["Adresse postale", "address"], ["Code postal", "postalCode"], ["N° de téléphone", "phone"], ["Courriel", "email"], ["Nationalité", "nationality"], ["N° de passeport", "passportNumber"], ["Profession", "occupation"],
    // es
    ["Nombre y apellidos", "name"], ["Apellidos", "familyName"], ["Fecha de nacimiento", "birthDate"], ["Domicilio", "address"], ["Código postal", "postalCode"], ["Teléfono móvil", "mobile"], ["Correo electrónico", "email"], ["DNI/NIE", "idNumber"], ["Nº de pasaporte", "passportNumber"], ["Firma del solicitante", "signature"], ["Localidad", "city"],
    // it
    ["Cognome", "familyName"], ["Nome e cognome", "name"], ["Data di nascita", "birthDate"], ["Luogo di nascita", "birthPlace"], ["Codice fiscale", "idNumber"], ["Indirizzo di residenza", "address"], ["CAP", "postalCode"], ["Cellulare", "mobile"], ["Cittadinanza", "nationality"], ["Firma del richiedente", "signature"],
    // pt
    ["Nome completo", "name"], ["Data de nascimento", "birthDate"], ["Morada", "address"], ["Endereço residencial", "address"], ["Código postal", "postalCode"], ["Telemóvel", "mobile"], ["Nacionalidade", "nationality"], ["País", "country"], ["Profissão", "occupation"], ["Assinatura do requerente", "signature"], ["Validade do passaporte", "passportExpiry"],
  ];
  const locales: Record<string, string> = {};
  it.each(LABELS)("%s → %s", (label, asks) => {
    void locales;
    // Beside one label of its own language, so that the language is known.
    const [r] = readForm([{ name: "a", kind: "text", label }]);
    expect(r!.asks).toBe(asks);
  });

  it.each(["File name", "Name of course", "Bank name", "Product", "寵物姓名", "戶長姓名", "Number of children", "公司名稱及地址", "網址", "Kontonummer", "Date of last visit", "請假日期", "Account number", "學號", "Vehicle registration number", "會員編號", "Policy number", "Room number"])("asks nothing of the person: %s", (label) => {
    const [r] = fillFromCard([{ name: "a", kind: "text", label }], MING, TW);
    const [a] = fillFromCard([{ name: "a", kind: "text", label }], ANNA, US);
    expect([r!.value, a!.value]).toEqual([null, null]);
  });
});

describe("somebody else's blanks stay empty", () => {
  it("emergency contact, on the same row and on the next ones", () => {
    const f = form(["姓名|性別|出生日期", "緊急聯絡人|關係|電話", "地址", "身分證字號"]);
    const r = filled(f, MING, TW);
    expect(r).toMatchObject({ 姓名: "張小明", 性別: "男", 緊急聯絡人: null, 關係: null, 電話: null, 地址: null, 身分證字號: "A123456789" });
  });

  it("a phone before the contact is one's own", () => {
    const r = filled(form(["姓名|電話", "緊急聯絡人|電話"]), MING, TW);
    expect(r["姓名"]).toBe("張小明");
    expect(fillFromCard(form(["姓名|電話", "緊急聯絡人|電話"]), MING, TW).map((x) => x.value)).toEqual(["張小明", "0912-345-678", null, null]);
  });

  it("the parts of a form with a title", () => {
    const f = [...form(["Name|Phone", "Address"], { section: "Patient information" }), ...form(["Name|Phone", "Address"], { section: "Emergency contact" }), ...form(["Name|Date|Signature"], { section: "For office use only" })];
    f.forEach((x, i) => (x.name = `n${i}`));
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual(["Anna Maria Miller", "(415) 555-0134", "2570 24th Street Apt 4, Springfield, IL 62704", null, null, null, null, null, null]);
  });

  it.each([
    ["Father's name", ANNA, US], ["Name of spouse", ANNA, US], ["Employer's phone", ANNA, US], ["Employer address", ANNA, US], ["Beneficiary name", ANNA, US], ["Name of physician", ANNA, US], ["Landlord's address", ANNA, US], ["Phone (work)", ANNA, US], ["Mother's maiden name", ANNA, US], ["Witness signature", ANNA, US], ["Emergency phone number", ANNA, US],
    ["父親姓名", MING, TW], ["家長簽名", MING, TW], ["法定代理人姓名", MING, TW], ["公司地址", MING, TW], ["公司電話", MING, TW], ["受益人身分證字號", MING, TW], ["推薦人姓名", MING, TW], ["職務代理人", MING, TW], ["承辦人", MING, TW], ["房東電話", MING, TW], ["監護人電話", MING, TW],
    ["Name des Vermieters", JONAS, DE], ["Telefon des Arbeitgebers", JONAS, DE], ["Name der Mutter", JONAS, DE], ["Geburtsname", JONAS, DE], ["Notfallkontakt", JONAS, DE],
    ["保護者氏名", MING, TW], ["緊急連絡先", MING, TW], ["보호자 성명", MING, TW], ["Nom du représentant légal", JONAS, DE], ["Teléfono de la empresa", JONAS, DE], ["Nome del padre", JONAS, DE], ["Nome do cônjuge", JONAS, DE],
  ] as const)("%s", (label, card, opts) => {
    // Among others, as on a form.
    const f = form(["Email", label]);
    expect(fillFromCard(f, card, opts)[1]!.value).toBeNull();
  });

  it("the second of two equal labels", () => {
    const f = form(["姓名|電話", "姓名|電話"]);
    expect(fillFromCard(f, MING, TW).map((x) => x.value)).toEqual(["張小明", "0912-345-678", null, null]);
  });

  it("but not when both say whose they are", () => {
    const f = form(["申請人姓名", "職業", "申請人姓名|申請人簽名"]);
    expect(fillFromCard(f, MING, TW).map((x) => x.value)).toEqual(["張小明", "工程師", "張小明", null]);
  });

  it("a list of people is not about one of them", () => {
    const f = form(["Name|Phone", "Name|Phone", "Name|Phone", "Name|Phone"]);
    expect(fillFromCard(f, ANNA, US).every((x) => x.value === null)).toBe(true);
  });

  it("a table of relatives without a title", () => {
    const f = form(["姓名", "姓名|關係|年齡|職業", "姓名|關係|年齡|職業"]);
    expect(fillFromCard(f, MING, TW).map((x) => x.value)).toEqual(["張小明", ...Array(8).fill(null)]);
  });

  it("the pupil is not the parent who holds the pen", () => {
    const f = form(["學生姓名|出生日期", "家長姓名|電話"]);
    expect(fillFromCard(f, MING, TW).map((x) => x.value)).toEqual([null, null, null, null]);
    const child: FormCard = { relation: "child", values: values({ fullName: "張小安", birthDate: "2018-05-02" }) };
    expect(fillFromCard(f, child, TW).map((x) => x.value)).toEqual(["張小安", "2018年5月2日", null, null]);
  });
});

describe("in the notation of the form", () => {
  const born = (f: Partial<FormBlank>, card = MING, opts: Parameters<typeof fillFromCard>[2] = TW) => fillFromCard([{ name: "a", kind: "text", ...f }], card, opts)[0]!;

  it("dates", () => {
    expect(born({ label: "Date of birth (MM/DD/YYYY)" }).value).toBe("01/05/1990");
    expect(born({ label: "Date of birth", hint: "DD.MM.YYYY" }).value).toBe("05.01.1990");
    expect(born({ label: "Geburtsdatum (TT.MM.JJJJ)" }, JONAS, DE).value).toBe("24.07.1979");
    expect(born({ label: "Date de naissance (JJ/MM/AAAA)" }).value).toBe("05/01/1990");
    expect(born({ label: "Fecha de nacimiento (dd/mm/aaaa)" }).value).toBe("05/01/1990");
    expect(born({ label: "Data di nascita (gg/mm/aaaa)" }).value).toBe("05/01/1990");
    expect(born({ label: "出生日期（YYYY/MM/DD）" }).value).toBe("1990/01/05");
    expect(born({ label: "出生年月日（民國）" }).value).toBe("79年1月5日");
    expect(born({ label: "Date of birth" }, ANNA, US).value).toBe("11/03/1985");
    // Nobody can tell 05/01 from 01/05 on an English form in Taiwan.
    expect(born({ label: "Date of birth" }).value).toBe("5 Jan 1990");
    expect(born({ label: "生年月日" }).value).toBe("1990年1月5日");
  });

  it("dates in cells and in parts", () => {
    expect(born({ label: "Date of birth", maxLength: 8, cells: true }, ANNA, US).value).toBe("11031985");
    expect(born({ label: "出生日期", maxLength: 8, cells: true }).value).toBe("19900105");
    expect(born({ label: "出生日期", maxLength: 7, cells: true }).value).toBe("0790105");
    expect(born({ label: "Geburtsdatum", maxLength: 10 }, JONAS, DE).value).toBe("24.07.1979");
    expect(born({ label: "出生日期", units: ["year", "month", "day"] }).parts).toEqual(["1990", "1", "5"]);
    expect(born({ label: "出生日期", hint: "民國", units: ["year", "month", "day"] }).parts).toEqual(["79", "1", "5"]);
    expect(born({ label: "生年月日", units: ["era", "year", "month", "day"] }).parts).toEqual(["平成", "2", "1", "5"]);
    expect(born({ label: "Date of birth", units: ["month", "day", "year"] }, ANNA, US).parts).toEqual(["11", "3", "1985"]);
  });

  it("dates in three fields, some with lists", () => {
    const months = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const f = form([[{ label: "Date of birth: Month", kind: "dropdown", options: months }, { label: "Day", maxLength: 2 }, { label: "Year", maxLength: 4 }]]);
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual(["November", "03", "1985"]);
    const p = ["DOB_MM", "DOB_DD", "DOB_YYYY"].map((name): FormBlank => ({ name, kind: "text" }));
    expect(fillFromCard(p, ANNA, US).map((x) => x.value)).toEqual(["11", "3", "1985"]);
  });

  it("sex as word, letter, box or option", () => {
    expect(born({ label: "性別" }).value).toBe("男");
    expect(born({ label: "Sex", maxLength: 1 }).value).toBe("M");
    expect(born({ label: "Geschlecht" }, JONAS, DE).value).toBe("männlich");
    expect(born({ label: "Gender", kind: "dropdown", options: ["", "Female", "Male", "Other"] }).value).toBe("Male");
    expect(born({ label: "Sex", kind: "radio", options: ["0", "1"], optionLabels: ["女 Female", "男 Male"] }).value).toBe("1");
    const boxes = form([["男", "女"].map((label) => ({ label, kind: "checkbox" as const, group: "g", question: "性別" }))]);
    expect(fillFromCard(boxes, MING, TW).map((x) => x.value)).toEqual([true, null]);
    const loose = form([[{ label: "Male", kind: "checkbox" }, { label: "Female", kind: "checkbox" }]]);
    expect(fillFromCard(loose, ANNA, US).map((x) => x.value)).toEqual([null, true]);
  });

  it("names whole and in parts", () => {
    expect(filled(form(["姓|名"]), MING, TW)).toEqual({ 姓: "張", 名: "小明" });
    expect(filled(form(["Last name|First name|M.I."]), ANNA, US)).toEqual({ "Last name": "Miller", "First name": "Anna", "M.I.": "M" });
    expect(filled(form(["Last name|First name"]), ANNA, US)).toEqual({ "Last name": "Miller", "First name": "Anna Maria" });
    expect(born({ label: "Name (Last, First)" }, ANNA, US).value).toBe("Miller, Anna Maria");
    expect(filled(form(["Name|Vorname"]), JONAS, DE)).toEqual({ Name: "Müller", Vorname: "Jonas" });
    expect(born({ label: "Name, Vorname" }, JONAS, DE).value).toBe("Müller, Jonas");
    // A form in English gets the name of the passport, and says so when the card has none.
    expect(filled(form(["Family name|Given names"]), MING, TW)).toEqual({ "Family name": "Chang", "Given names": "Hsiao-Ming" });
    const { values: v } = MING;
    const [r] = fillFromCard(form(["Full name"]), { values: v.filter((x) => x.key !== "latinName") }, TW);
    expect(r).toMatchObject({ value: null, missing: "latinName" });
    // An arrival card in two languages.
    expect(fillFromCard(form(["姓 Family name|名 Given name", "護照號碼 Passport No."]), MING, TW).map((x) => x.value)).toEqual(["Chang", "Hsiao-Ming", "301234567"]);
  });

  it("an American address in its parts", () => {
    expect(filled(form(["Address", "City|State|ZIP Code"]), ANNA, US)).toEqual({ Address: "2570 24th Street, Apt 4", City: "Springfield", State: "IL", "ZIP Code": "62704" });
    expect(filled(form(["Street address|Apt", "City, State, ZIP"]), ANNA, US)).toEqual({ "Street address": "2570 24th Street", Apt: "Apt 4", "City, State, ZIP": "Springfield, IL 62704" });
    expect(born({ label: "Home address" }, ANNA, US).value).toBe("2570 24th Street Apt 4, Springfield, IL 62704");
    expect(fillFromCard(form(["Street", [{ label: "City" }, { label: "State", kind: "dropdown", options: ["", "Idaho", "Illinois", "Indiana"] }]]), ANNA, US)[2]!.value).toBe("Illinois");
  });

  it("addresses of other countries", () => {
    expect(filled(form(["Straße|Hausnr.", "PLZ|Ort"]), JONAS, DE)).toEqual({ Straße: "Lindenstraße", "Hausnr.": "12a", PLZ: "10969", Ort: "Berlin" });
    expect(filled(form(["Anschrift (Straße, Hausnummer)", "PLZ, Wohnort"]), JONAS, DE)).toMatchObject({ "PLZ, Wohnort": "10969 Berlin" });
    expect(filled(form(["郵遞區號|地址"]), MING, TW)).toEqual({ 郵遞區號: "106", 地址: "臺北市大安區和平東路一段10號5樓" });
    expect(filled(form(["縣市|鄉鎮市區", "街道"]), MING, TW)).toEqual({ 縣市: "臺北市", 鄉鎮市區: "大安區", 街道: "和平東路一段10號5樓" });
    const ja: FormCard = { values: values({ fullName: "山田 太郎", address: "〒150-0002 東京都渋谷区渋谷2丁目1-1 青山ビル301" }) };
    expect(filled(form(["郵便番号|都道府県|市区町村", "番地"]), ja, { locale: "ja", region: "JP" })).toEqual({ 郵便番号: "150-0002", 都道府県: "東京都", 市区町村: "渋谷区", 番地: "渋谷2丁目1-1 青山ビル301" });
    const cn: FormCard = { values: values({ address: "浙江省杭州市西湖区文三路100号", idNumber: "11010519491231002X" }) };
    expect(filled(form(["省|市|区县", "详细地址"]), cn, { locale: "zh-Hans", region: "CN" })).toMatchObject({ 省: "浙江省", 市: "杭州市", 区县: "西湖区" });
  });

  it("nationality in the language of the form", () => {
    expect(born({ label: "Nationality" }).value).toBe("Taiwanese");
    expect(born({ label: "國籍" }).value).toBe("臺灣");
    expect(born({ label: "Staatsangehörigkeit" }, JONAS, DE).value).toBe("deutsch");
    expect(born({ label: "Nationalité" }, JONAS, DE).value).toBe("allemande");
    expect(born({ label: "Nationality", kind: "dropdown", options: ["Japan", "Taiwan", "United States"] }, ANNA, US).value).toBe("United States");
  });

  it("numbers of papers", () => {
    expect(born({ label: "身分證字號" }).value).toBe("A123456789");
    expect(born({ label: "Social Security Number" }, ANNA, US).value).toBe("111-22-3333");
    expect(born({ label: "Social Security Number", maxLength: 9, cells: true }, ANNA, US).value).toBe("111223333");
    // The number of another country's card is not what is asked for.
    expect(born({ label: "Social Security Number" }).value).toBeNull();
    expect(born({ label: "身分證字號" }, ANNA, US).value).toBeNull();
    expect(born({ label: "Codice fiscale" }, JONAS, DE).value).toBeNull();
    // An expiry date belongs to the paper before it.
    expect(filled(form(["護照號碼|有效期限"]), MING, TW)).toEqual({ 護照號碼: "301234567", 有效期限: "2031年8月20日" });
    expect(filled(form(["Credit card number|Expiration date"]), MING, TW)).toEqual({ "Credit card number": null, "Expiration date": null });
    expect(filled(form(["Passport No.|Date of issue|Date of expiry"]), MING, { ...TW, region: "GB" })).toEqual({ "Passport No.": "301234567", "Date of issue": "20/08/2021", "Date of expiry": "20/08/2031" });
  });

  it("telephones", () => {
    expect(filled(form(["手機|市內電話"]), MING, TW)).toEqual({ 手機: "0912-345-678", 市內電話: null });
    expect(born({ label: "手機號碼", maxLength: 10, cells: true }).value).toBe("0912345678");
    expect(born({ label: "聯絡電話" }).value).toBe("0912-345-678");
    // Beside the mobile number the other one is that at home.
    expect(filled(form(["電話|手機"]), MING, TW)).toEqual({ 電話: null, 手機: "0912-345-678" });
  });

  it("today, and nothing is signed", () => {
    const r = fillFromCard(form(["申請人簽章|日期"]), MING, TW);
    expect(r.map((x) => x.value)).toEqual([null, "2026年12月24日"]);
    expect(r[1]).toMatchObject({ key: "today", sure: false, doubt: "today" });
    expect(born({ label: "填表日期", units: ["year", "month", "day"], hint: "中華民國" }).parts).toEqual(["115", "12", "24"]);
  });
});

describe("how sure it is", () => {
  it("names what deserves a look", () => {
    const [a, b] = fillFromCard(form(["戶籍地址", "通訊地址"]), MING, TW);
    expect(a).toMatchObject({ sure: true, key: "address" });
    expect(b).toMatchObject({ sure: false, doubt: "kind", value: "106臺北市大安區和平東路一段10號5樓" });
    expect(fillFromCard(form(["Tenant's name"]), ANNA, US)[0]).toMatchObject({ value: "Anna Maria Miller", sure: false, doubt: "person" });
  });

  it("says what the card lacks", () => {
    const r = fillFromCard(form(["姓名|電話|職業"]), { values: values({ fullName: "王大文" }) }, TW);
    expect(r.map((x) => x.missing)).toEqual([undefined, "phone", "occupation"]);
  });

  it("leaves alone what is filled in or locked", () => {
    const f: FormBlank[] = [{ name: "a", kind: "text", label: "Name", value: "Someone" }, { name: "b", kind: "text", label: "Email", readOnly: true }];
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual([null, null]);
  });
});

describe("names that are for programs", () => {
  it("reads what they say", () => {
    const f = ["form1[0].#subform[0].Applicant.txtFirstName[0]", "topmostSubform[0].Page1[0].LastName[0]", "EmergencyContact.Name", "EmergencyContact.Phone", "dob", "emailAddress", "zip_code", "Name_2", "f1_02[0]", "Text7", "Given Name Text Box"].map((name): FormBlank => ({ name, kind: "text" }));
    expect(fillFromCard(f, ANNA, US).map((x) => x.value)).toEqual(["Anna Maria", "Miller", null, null, "11/03/1985", "anna@example.com", "62704", null, null, null, null]);
  });
});

describe("what is offered for a blank", () => {
  it("starts with what it asks for", () => {
    const f = form(["姓名|電話", "姓名"]);
    const c = cardChoices(f, "f2", MING, TW);
    expect(c[0]).toEqual({ key: "fullName", value: "張小明", fits: true });
    expect(c.find((x) => x.key === "phone")?.fits).toBe(false);
    expect(c.map((x) => x.key)).toEqual(expect.arrayContaining(["phone", "email", "idNumber", "passportNumber", "address"]));
    expect(cardChoices(form(["出生日期"]), "f0", MING, TW).map((x) => x.key)).toEqual(["birthDate", "passportExpiry", "passportIssueDate", "today"]);
  });
});

describe("labels as American authorities print them", () => {
  const card: FormCard = { relation: "self", values: values({ fullName: "Anna Maria Miller", familyName: "Miller", givenName: "Anna Maria", address: "2570 24th Street Apt 4, Springfield, IL 62704", idNumber: "111-22-4444", phone: "217 555 0100", occupation: "Nurse", nationality: "USA" }) };
  const put = (f: FormBlank[], c: FormCard = card) => fillFromCard(f, c, US).map((x) => x.value);

  it("the first name with the first letter of the second, if there is one", () => {
    expect(put(form(["First name and middle initial|Last name"]))).toEqual(["Anna M", "Miller"]);
    expect(put(form(["Your first name and middle initial|Last name"]), { values: values({ fullName: "Ming Wang", familyName: "Wang", givenName: "Ming" }) })).toEqual(["Ming", "Wang"]);
  });

  it("the whole name stands as the card has it, unless the last one is asked for first", () => {
    const own: FormCard = { values: values({ fullName: "Wang Ming", familyName: "Wang", givenName: "Ming" }) };
    expect(put(form(["Name of entity/individual"]), own)).toEqual(["Wang Ming"]);
    expect(put(form(["Name (last, first)"]), own)).toEqual(["Wang, Ming"]);
    expect(put(form(["Name"]), { values: values({ fullName: "Anna M. Miller Jr.", familyName: "Miller", givenName: "Anna" }) })).toEqual(["Anna M. Miller Jr."]);
  });

  it("an address in Chinese on a form in English is all the card has, and marked", () => {
    const own: FormCard = { values: values({ latinName: "WANG, HSIAO-MING", address: "106臺北市大安區和平東路一段10號5樓", employer: "晨光有限公司" }) };
    const [name, address, employer] = fillFromCard(form(["Name", "Address", "Employer"]), own, US);
    expect(name).toMatchObject({ value: "Hsiao-Ming Wang", sure: true });
    expect(address).toMatchObject({ value: "106臺北市大安區和平東路一段10號5樓", sure: false, doubt: "kind" });
    expect(employer).toMatchObject({ value: "晨光有限公司", sure: false, doubt: "kind" });
    // Where the form speaks Chinese as well it belongs there.
    expect(fillFromCard(form(["姓名", "Address"]), own, TW)[1]).toMatchObject({ sure: true });
  });

  it("a box never asks for more on the card, but for the one that says man or woman", () => {
    const box = (label: string, question: string): FormBlank => ({ name: label, label, question, kind: "checkbox", group: question });
    const lacks = (f: FormBlank) => fillFromCard([f], { values: values({ fullName: "Anna Miller" }) }, US)[0]!.missing;
    expect(lacks(box("", "Occupation"))).toBeUndefined();
    expect(lacks(box("Female", "Sex"))).toBe("sex");
  });

  it("explanations behind a name don't hide it", () => {
    for (const label of ["Name of entity/individual. An entry is required. (For a sole proprietor or disregarded entity, enter the owner’s name on line 1.)", "Name shown on tax return", "Name (as shown on your income tax return)"]) expect(put(form([label])), label).toEqual(["Anna Maria Miller"]);
    expect(put(form(["Business name/disregarded entity name, if different from above"]))).toEqual([null]);
  });

  it("name and address on one line", () => {
    expect(fillFromCard(form(["Current name, address (including apt., room, suite, or inmate no.), city, state, and ZIP code"]), card, US)[0]).toMatchObject({ value: "Anna Maria Miller, 2570 24th Street Apt 4, Springfield, IL 62704", sure: false });
  });

  it("remarks in brackets change nothing, and the second person of a joint return is not the one on the card", () => {
    expect(put(form(["Current name, address (including apt., room, suite, or inmate no.), city, state, and ZIP code (see instructions)"]))).toEqual(["Anna Maria Miller, 2570 24th Street Apt 4, Springfield, IL 62704"]);
    expect(put(form(["First social security number on tax return (see instructions)", "Second social security number or individual taxpayer identification number if joint tax return"]))).toEqual(["111-22-4444", null]);
  });

  it("a social security number in three fields", () => {
    const part = (label: string, maxLength: number, x: number): FormBlank => ({ name: `f${x}`, label, kind: "text", maxLength, page: 1, box: [x, 0.4, x + 0.1, 0.42] });
    expect(put([part("Social security number", 3, 0.6), part("Social security number", 2, 0.72), part("", 4, 0.84)])).toEqual(["111", "22", "4444"]);
    // Three fields that are something else stay empty.
    expect(put([part("Employer identification number", 2, 0.6), part("", 7, 0.72)])).toEqual([null, null]);
  });

  it("no box is ticked because of a word in its question", () => {
    const box = (label: string, question: string): FormBlank => ({ name: label, label, question, kind: "checkbox", group: "g1", page: 1, box: [0.9, 0.5, 0.92, 0.51] });
    expect(put([box("Signatory attests that he/she has read the attestation clause", "Signature date")])).toEqual([null]);
    expect(put([box("The higher paying job", "Occupation")])).toEqual([null]);
  });
});

describe("a name in the other script", () => {
  const card: FormCard = { relation: "self", values: values({ fullName: "Anna Maria Miller", familyName: "Miller", givenName: "Anna Maria", passportNumber: "X1234567", birthDate: "1985-11-03" }) };
  it("goes on a form in Chinese when there is no other, marked", () => {
    expect(fillFromCard(form(["姓名"]), card, TW)[0]).toMatchObject({ value: "Anna Maria Miller", sure: false, doubt: "kind", key: "fullName" });
    // The other way round it is asked for: characters do not belong on a form in English.
    expect(fillFromCard(form(["Full name"]), { values: values({ fullName: "張小明" }) }, US)[0]).toMatchObject({ value: null, missing: "latinName" });
  });
  it("comes before values of another sort", () => {
    expect(cardChoices(form(["Full name"]), "f0", card, US).slice(0, 3).map((c) => c.value)).toEqual(["Anna Maria Miller", "Miller", "Anna Maria"]);
    expect(cardChoices(form(["姓名|電話"]), "f1", MING, TW).slice(0, 2).map((c) => c.key)).toEqual(["phone", "email"]);
  });
});

describe("a blank for somebody else", () => {
  it("takes a name first, also when it does not say so", () => {
    for (const label of ["緊急聯絡人", "監護人"]) expect(cardChoices(form([label]), "f0", MING, TW)[0], label).toMatchObject({ key: "fullName", value: "張小明", fits: true });
    expect(cardChoices(form(["Emergency contact"]), "f0", MING, US)[0]).toMatchObject({ key: "latinName", fits: true });
    // Then how to reach them; a birthday or the number of an identity card is nobody's emergency contact.
    expect(cardChoices(form(["緊急聯絡人"]), "f0", MING, TW).map((c) => [c.key, c.fits])).toEqual([["fullName", true], ["latinName", true], ["phone", false], ["email", false]]);
    // Where somebody lives is not told by the passport they have.
    expect(cardChoices(form(["通訊地址"]), "f0", { values: [{ key: "fullName", value: "張小明" }, { key: "nationality", value: "TWN" }, { key: "birthPlace", value: "高雄市" }] }, TW).filter((c) => c.fits)).toEqual([]);
    // What nobody understands still fits nothing.
    expect(cardChoices(form(["貴賓編號"]), "f0", MING, TW).every((c) => !c.fits)).toBe(true);
  });
});

describe("a day from the calendar", () => {
  it("is written the way the blank wants it", () => {
    expect(dateFor(form(["預約日期"]), "f0", "2027-01-05", TW)?.value).toBe("2027年1月5日");
    expect(dateFor(form(["Appointment date (MM/DD/YYYY)"]), "f0", "2027-01-05", US)?.value).toBe("01/05/2027");
    expect(dateFor([{ name: "f0", kind: "text", label: "預產期", units: ["year", "month", "day"], hint: "民國" }], "f0", "2027-01-05", TW)?.parts).toEqual(["116", "1", "5"]);
  });

  it("is offered where a day is asked for", () => {
    const f = form(["預約日期", "姓名", "Date of last visit", "日薪"]);
    expect(f.map((b) => takesDate(b))).toEqual([true, false, true, false]);
    expect(takesDate({ name: "x", kind: "text", units: ["year", "month"] })).toBe(true);
    expect(takesDate({ name: "x", kind: "text", label: "生日" }, "birthDate")).toBe(true);
  });
});

describe("the text of a form that waits to be filled in", () => {
  it("is known by its questions without answers", () => {
    expect(isOpenForm("晴光診所　初診病歷表\n請以正楷填寫\n姓　名\n身分證字號\n出生日期\n民國　年　月　日\n性別\n□男　□女\n聯絡電話\n電子郵件\n通訊地址\n病患簽名：\n日期：")).toBe(true);
    expect(isOpenForm("Application for Employment\nLast Name\nFirst Name\nPhone Number\nStreet Address\nEmail\nCity\nState\nZip Code\nApplicant Signature\nDate")).toBe(true);
  });

  it("is no card, no invoice and no form with its answers", () => {
    expect(isOpenForm("Last Name\nMiller\nFirst Name\nAnna\nPhone Number\n(415) 555-0134\nStreet Address\n2570 24th Street\nEmail\nanna@example.com\nCity\nSpringfield")).toBe(false);
    expect(isOpenForm("中華民國國民身分證\n姓名\n陳小華\n出生年月日\n民國 79 年 1 月 5 日\n性別\n男\n身分證字號\nA123456789")).toBe(false);
    expect(isOpenForm("INVOICE\nBill to: Northwind LLC\nDate: 12/01/2026\nInvoice no. 1042\nTotal $120.00\nPhone: 415 555 0134\nEmail: billing@example.com")).toBe(false);
    expect(isOpenForm("")).toBe(false);
  });
});
