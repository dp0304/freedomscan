/**
 * Papers in Cyrillic, Greek, Arabic, Devanagari and Thai: some of the made-up ones of `packages/ocr/bench/papers`, as the
 * readers return them from a photo or as they are printed, and what the words, digits, calendars and signs for money of
 * these scripts need on their own.
 */
import { describe, expect, it, vi } from "vitest";
import { classifyDocument, detectPrivate, extractFields, personNames, processCapture, SearchIndex, findWord, searchFold, searchVariants, tokenize, type IndexedDocument, type OcrPage, type PrivateKind } from "../src/index.ts";
import { withOwnLetters, bareText, ownLetters, westernDigits, writingOf } from "../src/scripts/letters.ts";
import { Book, words } from "../src/scripts/find.ts";
import { findDates } from "../src/util/dates.ts";
import { findMoney } from "../src/util/money.ts";
import { toDocLines } from "../src/util/ocr.ts";
import { fold1to1 } from "../src/util/text.ts";
import { isPaperTitle, withoutPaperTitle } from "../src/util/title.ts";
import { subjectId } from "../src/subjects.ts";
import { isPersonName } from "../src/extract/names.ts";
import { cleanName, withoutDetails } from "../src/extract/shared.ts";
import { SCRIPT_PAPERS, type ScriptPaper } from "./script-papers.ts";

const now = new Date("2026-12-20T04:00:00Z");
const asPages = (lines: ScriptPaper["lines"]): OcrPage[] => [{ page: 1, text: lines.map((l) => l[0]).join("\n"), lines: lines.map(([text, ...box]) => ({ text, box, words: [] })) }];
/** Lines below each other, without places on the page. */
const typed = (...lines: string[]): OcrPage[] => [{ page: 1, text: lines.join("\n"), lines: [] }];
const read = (pages: OcrPage[], locale: "en" | "zh-Hant" = "en") => processCapture({ pages, locale, region: "intl-us", now, utcOffsetMinutes: 480 });
const values = (fields: { key: string; value: unknown; currency?: string }[]): Record<string, unknown> => Object.fromEntries(fields.map((f) => [f.key, f.currency ? `${f.value} ${f.currency}` : f.value]));
const has = (list: string, text: string): boolean => words(list).test(bareText(fold1to1(text)));

describe("papers in other scripts", () => {
  it.each(SCRIPT_PAPERS.map((f) => [`${f.id} (${f.take})`, f] as const))("%s", (_, f) => {
    const r = processCapture({ pages: asPages(f.lines), locale: f.locale, region: "intl-us", now, utcOffsetMinutes: 480 });
    expect(r.classification.type).toBe(f.type);
    expect(r.fileName).toBe(f.name);
    expect(values(r.meta.fields)).toMatchObject(f.fields);
  });

  it("knows the language of the paper", () => {
    const languages = Object.fromEntries(SCRIPT_PAPERS.map((f) => [f.id.slice(0, 2), read(asPages(f.lines)).meta.language]));
    expect(languages).toEqual(Object.fromEntries(["ru", "uk", "bg", "sr", "mk", "be", "kk", "ky", "mn", "el", "ar", "fa", "hi", "mr", "ne", "th"].map((l) => [l, l])));
  });

  it("asks about what a camera made of Arabic noughts, or leaves it out", () => {
    const lease = typed("عقد إيجار شقة سكنية", "البند الثاني: القيمة الإيجارية الشهرية . . • 1 جنيه تدفع مقدما أول كل شهر.", "البند الثالث: مدة هذا العقد سنة واحدة تبدأ من ١ فبراير ٢٠٢٧ وتنتهي في ٣١ يناير ٢٠٢٨.");
    const fields = values(extractFields({ type: "lease", pages: lease, locale: "en", region: "intl-us", now }));
    expect(fields.monthlyRent).toBeUndefined();
    expect(fields.startDate).toBe("2027-02-01");
  });

  it("takes a sign with a telephone number for no business card, but the card of a person", () => {
    expect(classifyDocument({ pages: typed("АПТЕКА", "Ежедневно 8:00–22:00", "тел. 8 (000) 000-41-70"), now }).type).toBe("other");
    expect(classifyDocument({ pages: typed("ร้านขายยาตัวอย่าง", "เปิดทุกวัน 8.00-20.00 น.", "โทร. 02-000-4170"), now }).type).toBe("other");
    expect(classifyDocument({ pages: typed("Смирнов Олег Игоревич", "Генеральный директор", "ООО «Северный ветер»", "+7 000 000-41-70", "smirnov@example.com"), now }).type).toBe("business_card");
  });
});

/** Rows of a paper with their cells parted by "|", set out as they are printed; Arabic and Persian from the right. */
function table(rtl: boolean, ...rows: string[]): OcrPage[] {
  const pitch = Math.min(0.04, 0.9 / rows.length);
  const lines = rows.flatMap((row, i) => {
    const cells = row.split("|").map((c) => c.trim());
    const y = 0.04 + i * pitch;
    return cells.flatMap((text, k) => {
      if (!text) return [];
      const width = Math.min(0.84 / cells.length - 0.01, 0.011 * [...text].length + 0.01);
      const x = 0.08 + (0.84 * k) / cells.length;
      return [{ text, box: (rtl ? [1 - x - width, y, 1 - x, y + pitch * 0.6] : [x, y, x + width, y + pitch * 0.6]) as [number, number, number, number], words: [] }];
    });
  });
  return [{ page: 1, text: lines.map((l) => l.text).join("\n"), lines }];
}

const fieldsOf = (pages: OcrPage[]) => values(read(pages).meta.fields);

describe("values in the ways papers set them out", () => {
  it("takes the sum behind tax or a discount, whatever the one before it is called", () => {
    const arabic = ["فاتورة", "مؤسسة النخيل للمقاولات", "رقم الفاتورة: 1188", "التاريخ: 01/12/2026", "أعمال دهان | 3,200.00", "المجموع | 3,200.00", "الضريبة | 160.00", "المبلغ الإجمالي | 3,360.00 درهم"];
    expect(fieldsOf(table(true, ...arabic)).amount).toBe("3360 AED");
    const persian = ["فاکتور فروش", "فروشگاه لوازم خانگی مثال", "شماره فاکتور: ۱۱۸", "تاریخ: ۱۴۰۵/۰۹/۱۴", "یخچال | ۸۵٬۰۰۰٬۰۰۰", "جمع کل | ۸۵٬۰۰۰٬۰۰۰", "تخفیف | ۵٬۰۰۰٬۰۰۰", "مبلغ نهایی | ۸۰٬۰۰۰٬۰۰۰ تومان"];
    expect(fieldsOf(table(true, ...persian)).amount).toBe("80000000 IRT");
  });

  it("takes the last of three amounts in the row of the total", () => {
    const f = fieldsOf(table(false, "Счет-фактура № 88 от 30 ноября 2026 г.", "Продавец: ООО «Пример Сервис»", "Покупатель: ООО «Образец Плюс»", "Наименование | Кол-во | Цена | Сумма без НДС | НДС 20% | Сумма с НДС", "Обслуживание | 1 | 10 000,00 | 10 000,00 | 2 000,00 | 12 000,00", "Всего к оплате | | | 10 000,00 | 2 000,00 | 12 000,00"));
    expect(f).toMatchObject({ amount: "12000 RUB", invoiceNumber: "88" });
  });

  it("files the receipt of a taxi as a receipt", () => {
    const r = read(table(false, "ИП Орлов П. А.", "КВИТАНЦИЯ на оплату пользования легковым такси", "№ 000417", "Дата 04.12.2026", "Стоимость поездки 640 руб. 00 коп.", "Подпись водителя ________"));
    expect([r.classification.type, values(r.meta.fields).total]).toEqual(["receipt", "640 RUB"]);
  });

  it("takes the receiver of a receipt for the one who was paid", () => {
    expect(fieldsOf(table(true, "رسید دریافت وجه", "گیرنده وجه", "خیاطی نمونه", "مبلغ: ۸۵۰٬۰۰۰ تومان", "تاریخ: ۱۴۰۵/۰۹/۱۴"))).toMatchObject({ vendor: "خیاطی نمونه", total: "850000 IRT" });
  });

  it.each([
    ["ar", ["نموذج باي", "تمت عملية التحويل بنجاح", "1,250.00 جنيه", "من | محمود السيد", "إلى | كريم عبد الله", "البنك | البنك النموذجي", "رقم العملية | 000000004170", "التاريخ | 3 ديسمبر 2026 09:41 م"], { vendor: "كريم عبد الله", total: "1250 EGP", date: "2026-12-03" }],
    ["ru", ["ПримерБанк", "Чек по операции", "04.12.2026 18:22:07", "Операция | Перевод клиенту банка", "ФИО получателя | Мария Петровна И.", "Счёт отправителя | **** 0417", "Сумма перевода | 3 500,00 ₽"], { vendor: "Мария Петровна И", total: "3500 RUB" }],
    ["th", ["โอนเงินสำเร็จ", "4 ธ.ค. 2569 18:22", "จาก | นาย สมชาย ตัวอย่าง", "ธนาคารตัวอย่าง | xxx-x-x0417-x", "ไปยัง | นางสาว กานดา ใจดี", "จำนวนเงิน | 1,250.00 บาท"], { vendor: "นางสาว กานดา ใจดี", total: "1250 THB" }],
    ["fa", ["رسید انتقال وجه", "تراکنش موفق", "مبلغ | ۲٬۵۰۰٬۰۰۰ ریال", "به نام مبدا | علی رضایی", "نام گیرنده | سارا کریمی", "تاریخ | ۱۴۰۵/۰۹/۱۴"], { vendor: "سارا کریمی", total: "2500000 IRR" }],
  ] as const)("says who got the money of a transfer, not the bank (%s)", (tongue, rows, expected) => {
    const r = read(table(tongue === "ar" || tongue === "fa", ...rows));
    expect(r.classification.type).toBe("receipt");
    expect(values(r.meta.fields)).toMatchObject(expected);
  });

  it.each([
    ["ru", ["ГАРАНТИЙНЫЙ ТАЛОН № 0417", "Изделие: | Электрический чайник", "Модель: | ЭЧ-1704", "Серийный | 00ПР0004417", "номер:", "Дата продажи: | 28.11.2026", "Гарантийный | 24 месяца", "срок:", "Фирма-продавец: | ООО «ПРИМЕР-ТЕХНИКА», г. Примерск, ул.", "Подпись продавца ______ М.П."], { product: "Электрический чайник", model: "ЭЧ-1704", serialNumber: "00ПР0004417", purchaseDate: "2026-11-28", warrantyExpiry: "2028-11-28", purchasePlace: "ООО «ПРИМЕР-ТЕХНИКА»" }],
    ["uk", ["ГАРАНТІЙНИЙ ТАЛОН", "Найменування товару: Пральна машина", "Модель: WM-6014 Серійний номер: 000417-88", "Дата продажу: 05 грудня 2026 р.", "Гарантійний термін: 12 місяців", "Продавець: ТОВ «Зразок Техно»"], { product: "Пральна машина", model: "WM-6014", serialNumber: "000417-88", purchaseDate: "2026-12-05", warrantyExpiry: "2027-12-05", purchasePlace: "ТОВ «Зразок Техно»" }],
    ["el", ["ΚΑΡΤΑ ΕΓΓΥΗΣΗΣ", "ΥΠΟΔΕΙΓΜΑ ΗΛΕΚΤΡΙΚΑ Α.Ε.", "Προϊόν: Πλυντήριο ρούχων", "Μοντέλο: PL-700", "Ημερομηνία αγοράς: 05/12/2026", "Διάρκεια εγγύησης: 2 έτη"], { product: "Πλυντήριο ρούχων", brand: "ΥΠΟΔΕΙΓΜΑ ΗΛΕΚΤΡΙΚΑ Α.Ε.", model: "PL-700", warrantyExpiry: "2028-12-05" }],
    ["ar", ["شهادة ضمان", "المنتج: | ثلاجة", "الموديل: | RF-450", "الرقم التسلسلي: | SN-0004417", "تاريخ الشراء: | 5/12/2026", "مدة الضمان: | سنتان"], { product: "ثلاجة", model: "RF-450", serialNumber: "SN-0004417", purchaseDate: "2026-12-05", warrantyExpiry: "2028-12-05" }],
    ["fa", ["کارت گارانتی", "نام محصول: | جاروبرقی", "شماره سریال: | ۰۰۰۴۱۷۸۸", "تاریخ خرید: | ۱۴۰۵/۰۹/۱۴", "مدت گارانتی: | ۱۸ ماه", "فروشنده: | فروشگاه الگو"], { product: "جاروبرقی", serialNumber: "00041788", warrantyExpiry: "2028-06-05", purchasePlace: "فروشگاه الگو" }],
    ["hi", ["वारंटी कार्ड", "उत्पाद का नाम: मिक्सर ग्राइंडर", "सीरियल नंबर: 0004417A", "खरीद की तिथि: 05/12/2026", "वारंटी अवधि: 2 वर्ष", "विक्रेता: आदर्श इलेक्ट्रॉनिक्स"], { product: "मिक्सर ग्राइंडर", serialNumber: "0004417A", warrantyExpiry: "2028-12-05", purchasePlace: "आदर्श इलेक्ट्रॉनिक्स" }],
    ["th", ["ใบรับประกันสินค้า", "ชื่อสินค้า: พัดลมตั้งพื้น", "รุ่น: FN-16", "วันที่ซื้อ: 5 ธันวาคม 2569", "ระยะเวลารับประกัน: 3 ปี", "ซื้อจากร้าน: ร้านตัวอย่างการไฟฟ้า"], { product: "พัดลมตั้งพื้น", model: "FN-16", purchaseDate: "2026-12-05", warrantyExpiry: "2029-12-05", purchasePlace: "ร้านตัวอย่างการไฟฟ้า" }],
  ] as const)("counts when a warranty ends (%s)", (tongue, rows, expected) => {
    const r = read(table(tongue === "ar" || tongue === "fa", ...rows));
    expect(r.classification.type).toBe("warranty");
    expect(values(r.meta.fields)).toMatchObject(expected);
    // Who has sold a thing did not make it, and the title of a box is no brand.
    if (tongue !== "el") expect(values(r.meta.fields).brand).toBeUndefined();
  });

  it("asks about the numbers on a warranty that was photographed: ЭЧ-1704 comes back as 34-1704", () => {
    const card = table(false, "ГАРАНТИЙНЫЙ ТАЛОН № 0417", "Изделие: | Электрический чайник", "Модель: | 34-1704", "Серийный | 00P0004417", "номер:", "Дата продажи: | 28.11.2026", "Гарантийный | 24 месяца", "cpok:");
    const photo = card.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, words: [{ text: l.text, box: l.box!, confidence: 0.97 }] })) }));
    const certain = (pages: OcrPage[]) => Object.fromEntries(read(pages).meta.fields.map((f) => [f.key, (f.confidence ?? 0) >= 0.85]));
    expect(certain(photo)).toMatchObject({ model: false, serialNumber: false, purchaseDate: true });
    expect(certain(card)).toMatchObject({ model: true, serialNumber: true });
    // The lower half of "Гарантийный срок:" was read in Latin letters.
    expect(fieldsOf(photo).warrantyExpiry).toBe("2028-11-28");
  });

  it("takes a sentence that begins with \"product\" for no name of one", () => {
    expect(fieldsOf(table(false, "ГАРАНТИЙНЫЙ ТАЛОН", "Изделие проверено, к внешнему виду претензий не имею", "Изделие | Утюг паровой", "Дата продажи | 28.11.2026", "Срок гарантии | 1 год"))).toMatchObject({ product: "Утюг паровой", warrantyExpiry: "2027-11-28" });
  });

  it("files a Russian certificate of income by its year, its form and who has paid", () => {
    const r = read(table(false, "СПРАВКА О ДОХОДАХ И СУММАХ НАЛОГА", "ФИЗИЧЕСКОГО ЛИЦА", "за 2026 год от 16.12.2026", "1. Данные о налоговом агенте", "Телефон 8 (000) 000-41-70 ИНН 0000000417 КПП 000000000", "Налоговый агент ООО «Образец Плюс»", "2. Данные о физическом лице – получателе дохода", "ИНН в Российской Федерации 000000000417", "Месяц | Код дохода | Сумма дохода", "01 | 2000 | 90 000,00", "02 | 2000 | 90 000,00", "03 | 2000 | 97 200,00", "Общая сумма дохода | 277 200,00", "Налоговый агент: Громова Л. А."));
    expect(r.classification.type).toBe("tax_form");
    // "2000" stands there most often and is the number for wages; the shorter ИНН is that of the firm.
    expect(values(r.meta.fields)).toMatchObject({ formType: "Справка о доходах", taxYear: 2026, payer: "ООО «Образец Плюс»", taxpayerId: "000000000417", amount: "277200 RUB" });
    const thai = values(read(table(false, "หนังสือรับรองการหักภาษี ณ ที่จ่าย", "ผู้มีหน้าที่หักภาษี ณ ที่จ่าย: บริษัท ตัวอย่าง จำกัด", "เลขประจำตัวผู้เสียภาษี 0 0000 00000 41 7", "ประจำปีภาษี 2569")).meta.fields);
    expect(thai).toMatchObject({ formType: "หนังสือรับรองการหักภาษี ณ ที่จ่าย", taxYear: 2026, payer: "บริษัท ตัวอย่าง จำกัด" });
    expect(values(read(table(false, "ΠΡΑΞΗ ΔΙΟΙΚΗΤΙΚΟΥ ΠΡΟΣΔΙΟΡΙΣΜΟΥ ΦΟΡΟΥ", "ΦΟΡΟΛΟΓΙΚΟΥ ΕΤΟΥΣ 2025", "Α.Φ.Μ. 000000417")).meta.fields)).toMatchObject({ formType: "Εκκαθαριστικό", taxYear: 2025, taxpayerId: "000000417" });
  });

  it("keeps the word for a firm at the head of its name on a pay slip", () => {
    expect(fieldsOf(table(true, "شركة النموذج للتجارة ذ.م.م", "قسيمة راتب", "الشهر: نوفمبر 2026", "اسم الموظف: سارة أحمد حسن", "إجمالي الراتب | 12,800.00", "صافي الراتب | 12,500.00 درهم", "تاريخ الدفع: 30/11/2026"))).toMatchObject({ employer: "شركة النموذج للتجارة ذ.م.م", netPay: "12500 AED" });
    expect(fieldsOf(table(true, "قسيمة راتب", "الشركة: النموذج للتجارة", "الشهر: نوفمبر 2026", "صافي الراتب | 12,500.00 درهم")).employer).toBe("النموذج للتجارة");
  });

  it("reads who has treated whom, where and when", () => {
    // The day a patient went home, not the one on which they came.
    expect(fieldsOf(table(false, "ГБУЗ «Примерская городская больница № 1»", "ВЫПИСНОЙ ЭПИКРИЗ № 0417", "Пациент: Орлов Пётр Андреевич, 14.03.1990 г. р.", "Находился на стационарном лечении с 24.11.2026 по 04.12.2026", "Лечащий врач: Белова Е. Н.", "Дата выписки: 04.12.2026"))).toMatchObject({ institution: "ГБУЗ «Примерская городская больница № 1»", date: "2026-12-04" });
    expect(fieldsOf(table(false, "ใบรับรองแพทย์", "สถานที่ตรวจ คลินิกตัวอย่างการแพทย์", "วันที่ 2 เดือน ธันวาคม พ.ศ. 2569", "ข้าพเจ้า นายแพทย์ ตัวอย่าง ใจดี ได้ตรวจร่างกาย นาย สมชาย ตัวอย่าง", "วินิจฉัยว่า ไข้หวัดใหญ่"))).toMatchObject({ institution: "คลินิกตัวอย่างการแพทย์", date: "2026-12-02", physician: "นายแพทย์ ตัวอย่าง ใจดี" });
    expect(fieldsOf(typed("آزمایشگاه تشخیص طبی نمونه", "جواب آزمایش", "پزشک معالج: دکتر محمد رضایی شماره پذیرش: ۰۰۴۱۷", "تاریخ پذیرش: ۱۴۰۵/۰۹/۱۰")).physician).toBe("دکتر محمد رضایی");
  });

  it.each([
    ["lab_result", "ООО «Лаборатория Пример»", "РЕЗУЛЬТАТЫ ЛАБОРАТОРНЫХ ИССЛЕДОВАНИЙ", "Гемоглобин 132 г/л"],
    ["discharge_summary", "ГБУЗ «Примерская городская больница № 1»", "ВЫПИСНОЙ ЭПИКРИЗ № 0417", "Анализ крови без особенностей"],
    ["diagnosis", "КНП «Зразкова лікарня»", "МЕДИЧНИЙ ВИСНОВОК", "Діагноз: ГРВІ"],
    ["prescription", "ΙΑΤΡΕΙΟ ΥΠΟΔΕΙΓΜΑ", "ΣΥΝΤΑΓΗ", "Αμοξικιλλίνη 500 mg"],
    ["imaging", "مركز النموذج للأشعة", "تقرير الأشعة السينية", "الصدر سليم"],
    ["lab_result", "آزمایشگاه تشخیص طبی نمونه", "جواب آزمایش", "هموگلوبین ۱۳٫۲"],
    ["visit_summary", "नमूना जिला चिकित्सालय", "ओपीडी पर्ची", "रोगी का नाम: राहुल वर्मा"],
    ["vaccination", "โรงพยาบาลตัวอย่าง", "ใบรับรองการฉีดวัคซีน", "ชื่อ นาย สมชาย ตัวอย่าง"],
  ])("says what kind of medical paper it is: %s, %s", (kind, ...lines) => {
    expect(values(extractFields({ type: "medical_record", pages: typed(...lines), locale: "en", region: "intl-us", now })).kind).toBe(kind);
  });

  it("files a report of marks as a certificate, not as an exam", () => {
    const r = read(table(false, "नमूना माध्यमिक शिक्षा मंडल", "अंक पत्र", "हाई स्कूल परीक्षा 2026", "छात्र का नाम: राहुल वर्मा", "पिता का नाम: महेश वर्मा", "विषय | पूर्णांक | प्राप्तांक", "हिंदी | 100 | 78", "गणित | 100 | 85", "दिनांक: 28/05/2026"));
    expect(r.classification.type).toBe("certificate");
    expect(values(r.meta.fields)).toMatchObject({ name: "अंक पत्र", issuer: "नमूना माध्यमिक शिक्षा मंडल", holder: "राहुल वर्मा", date: "2026-05-28" });
    expect(classifyDocument({ pages: typed("كشف درجات", "اسم الطالب: كريم عبد الله", "المادة الدرجة", "اللغة العربية 78"), now }).type).toBe("certificate");
    expect(classifyDocument({ pages: typed("प्रश्न पत्र", "विषय: गणित", "पूर्णांक: 100", "सभी प्रश्न अनिवार्य हैं"), now }).type).toBe("exam_paper");
  });

  it("takes the line where the receiver signs for no name of a shop", () => {
    expect(fieldsOf(table(false, "आदर्श बाल विद्या मंदिर", "नमूनापुर, मध्य प्रदेश", "शुल्क रसीद", "रसीद सं.: 417 | दिनांक: 05/12/2026", "शिक्षण शुल्क | 1,200.00", "परीक्षा शुल्क | 300.00", "कुल | 1,500.00", "भुगतान का प्रकार: नकद", "प्राप्तकर्ता के हस्ताक्षर"))).toMatchObject({ vendor: "आदर्श बाल विद्या मंदिर", total: "1500 INR" });
  });

  it("reads licences with numbered boxes and with titles", () => {
    expect(fieldsOf(table(false, "ВОДИТЕЛЬСКОЕ УДОСТОВЕРЕНИЕ RUS", "1. ОРЛОВ", "ORLOV", "2. ПЁТР АНДРЕЕВИЧ", "PETR ANDREEVICH", "3. 14.03.1990 Г. ПРИМЕРСК", "4a) 05.06.2021 | 4b) 05.06.2031", "4c) ГИБДД 0000", "5. 00 00 000417", "8. ПРИМЕРСКАЯ ОБЛ.", "9. B, B1, M"))).toMatchObject({ name: "Орлов Пётр Андреевич", birthDate: "1990-03-14", expiryDate: "2031-06-05", licenseNumber: "00 00 000417" });
    expect(fieldsOf(table(false, "ΕΛΛΗΝΙΚΗ ΔΗΜΟΚΡΑΤΙΑ", "ΑΔΕΙΑ ΟΔΗΓΗΣΗΣ", "1. ΑΛΕΞΙΟΥ", "2. ΜΑΡΙΑ", "3. 09.08.1988 ΠΑΤΡΑ", "4a. 01.02.2024 | 4b. 01.02.2039", "5. 000000417", "9. AM, B1, B"))).toMatchObject({ name: "Μαρια Αλεξιου", birthDate: "1988-08-09", expiryDate: "2039-02-01", licenseNumber: "000000417" });
    expect(fieldsOf(table(true, "جمهوری اسلامی ایران", "گواهینامه رانندگی", "نام: | سارا", "نام خانوادگی: | کریمی", "تاریخ تولد: | ۱۳۷۱/۰۶/۱۵", "شماره گواهینامه: | ۰۰۰۴۱۷۰۰۸۸", "تاریخ صدور: | ۱۴۰۱/۰۳/۱۵", "تاریخ اعتبار: | ۱۴۱۱/۰۳/۱۵"))).toMatchObject({ name: "سارا کریمی", birthDate: "1992-09-06", licenseNumber: "0004170088", expiryDate: "2032-06-04" });
    expect(fieldsOf(table(false, "ใบอนุญาตขับรถยนต์ส่วนบุคคล Private Car Driving Licence", "ฉบับที่ No. 69000417", "ชื่อ นาย สมชาย ตัวอย่าง", "เกิดวันที่ 14 มีนาคม 2533", "วันอนุญาต 5 มิถุนายน 2567 Issue Date 5 June 2024", "วันสิ้นอายุ 14 มีนาคม 2572 Expiry Date 14 March 2029"))).toMatchObject({ name: "นาย สมชาย ตัวอย่าง", licenseNumber: "69000417", expiryDate: "2029-03-14" });
  });

  it.each([
    ["ru", ["ООО «ПРИМЕР ДИЗАЙН»", "Орлов Пётр Андреевич", "ведущий дизайнер", "+7 000 000-04-17", "orlov@example.com | example.com", "г. Примерск, ул. Образцовая, д. 7, офис 12"], { name: "Орлов Пётр Андреевич", title: "ведущий дизайнер", company: "ООО «ПРИМЕР ДИЗАЙН»", email: "orlov@example.com", website: "example.com", address: "г. Примерск, ул. Образцовая, д. 7, офис 12" }],
    ["ar", ["شركة النموذج للاستشارات", "م. خالد عبد الرحمن", "مدير المشاريع", "جوال: 000 000 0417", "khaled@example.com", "الرياض، حي النموذج، شارع المثال 12"], { name: "م. خالد عبد الرحمن", title: "مدير المشاريع", company: "شركة النموذج للاستشارات", address: "الرياض، حي النموذج، شارع المثال 12" }],
    ["th", ["บริษัท ตัวอย่างดีไซน์ จำกัด", "สมชาย ใจดี", "ผู้จัดการฝ่ายขาย", "โทร. 02-000-0417 มือถือ 080-000-0417", "somchai@example.com", "99/9 ถนนตัวอย่าง แขวงตัวอย่าง เขตตัวอย่าง กรุงเทพฯ 10000"], { name: "สมชาย ใจดี", title: "ผู้จัดการฝ่ายขาย", company: "บริษัท ตัวอย่างดีไซน์ จำกัด", phone: "02-000-0417" }],
  ] as const)("reads a business card: who, what, for whom and where (%s)", (tongue, rows, expected) => {
    const r = read(table(tongue === "ar", ...rows));
    expect(r.classification.type).toBe("business_card");
    expect(values(r.meta.fields)).toMatchObject(expected);
  });

  it("knows a Thai licence by its English title when the Thai one could not be read", () => {
    const lines = ["luanynnusaguainuynna Private Car Driving Licence", "auun No. 69000417", "ชื่อ นาย สมชาย ตัวอย่าง", "Name Mr. Somchai Tuayang", "เกิดวันที่ 14 มีนาคม 2533", "Birth Date 14 March 1990", "เลขประจำตัวประชาชน 0 0000 00000 41 7", "นายทะเบียน"];
    expect(classifyDocument({ pages: typed(...lines), now }).type).toBe("drivers_license");
    // In the middle of a letter the words are not what the paper is.
    expect(classifyDocument({ pages: typed("เรียน ผู้จัดการ", "ข้าพเจ้าขอแจ้งว่า", "ได้ส่งสำเนา driving licence มาพร้อมกับจดหมายฉบับนี้แล้ว", "ขอแสดงความนับถือ"), now }).type).toBe("other");
  });

  it("asks about an Arabic telephone number: its groups may run from either side", () => {
    expect(read(table(true, "شركة النموذج للاستشارات", "خالد عبد الرحمن", "مدير المشاريع", "جوال: 000 000 0417", "khaled@example.com")).meta.fields.find((f) => f.key === "phone")?.needsReview).toBe(true);
  });

  it("tells Persian from Arabic when the photo was read with Arabic letters, and writes it in its own", () => {
    const r = read(table(true, "رسيد كارت به كارت", "بانك نمونه", "انتقال وجه با موفقيت انجام شد", "نام گيرنده: | سارا كريمي", "مبلغ: | ۲٬۵۰۰٬۰۰۰ ريال", "تاريخ: | ۱۴۰۵/۰۹/۱۲"));
    expect(r.meta.language).toBe("fa");
    expect(values(r.meta.fields)).toMatchObject({ vendor: "سارا کریمی", total: "2500000 IRR", date: "2026-12-03" });
  });

  it("reads \"2026 р.\" as a year on a paper in Ukrainian, and its hryvnias as what they are", () => {
    const f = fieldsOf(table(false, "ТОВ «БУДСЕРВІС»", "РАХУНОК-ФАКТУРА № СФ-0417", "від 27 листопада 2026 р.", "Платник: ФОП Іваненко П. С.", "Послуги з монтажу | 5 000,00", "ПДВ: | 1 000,00", "Всього з ПДВ: | 6 000,00", "Всього на суму: Шість тисяч гривень 00 копійок"));
    expect(f).toMatchObject({ amount: "6000 UAH", issueDate: "2026-11-27", invoiceNumber: "СФ-0417" });
    expect(findMoney("Оплачено 27.11.2026, сумма 500 р.").at(-1)?.currency).toBe("RUB");
  });

  it("does not let a firm bill itself: the name in the customer's box is the customer's", () => {
    const heading = (second: string, gap: number): OcrPage[] => {
      const lines = ([[0.08, 0.06, "ΤΕΧΝΙΚΗ ΔΕΙΓΜΑ Α.Ε."], [0.75, 0.06, "ΤΙΜΟΛΟΓΙΟ"], [0.08, 0.12, "Λεωφ. Υποδείγματος 45, 000 00 Αθήνα"], [0.58, 0.13, "Σειρά: Α Αριθμός: 0417"], [0.58, 0.16, "Ημερομηνία έκδοσης: 27/11/2026"], [0.08, 0.22, "ΣΤΟΙΧΕΙΑ"], [0.08 + 0.088 + gap, 0.22, second], [0.08, 0.25, "Επωνυμία:"], [0.2, 0.25, "ΕΜΠΟΡΙΚΗ ΥΠΟΔΕΙΓΜΑ Ο.Ε."], [0.57, 0.43, "Πληρωτέο ποσό"], [0.84, 0.43, "657,20 €"]] as [number, number, string][])
        .map(([x, y, text]) => ({ text, box: [x, y, x + 0.011 * text.length, y + 0.014] as [number, number, number, number], words: [] }));
      return [{ page: 1, text: lines.map((l) => l.text).join("\n"), lines }];
    };
    // The heading came back in two pieces, and once more with its second word misread.
    for (const pages of [heading("ΠΕΛΑΤΗ", 0.01), heading("ΠEAATH", 0.01)]) expect(fieldsOf(pages)).toMatchObject({ issuer: "ΤΕΧΝΙΚΗ ΔΕΙΓΜΑ Α.Ε.", amount: "657.2 EUR" });
    expect(fieldsOf(heading("ΠΕΛΑΤΗ", 0.01)).recipient).toBe("ΕΜΠΟΡΙΚΗ ΥΠΟΔΕΙΓΜΑ Ο.Ε.");
  });

  it("keeps the letters in front of the number of an invoice", () => {
    expect(fieldsOf(table(true, "فاتورة ضريبية", "شركة الخليج النموذجية للتجارة ذ.م.م", "رقم الفاتورة: INV-2026-0417 | التاريخ: 27/11/2026", "الإجمالي شامل الضريبة | 1,050.00 درهم"))).toMatchObject({ invoiceNumber: "INV-2026-0417", issueDate: "2026-11-27" });
  });

  it("takes a word like \"firm\" in the middle of a name for a part of it", () => {
    const f = fieldsOf(table(false, "ΔΗΜΟΤΙΚΗ ΕΠΙΧΕΙΡΗΣΗ ΥΔΡΕΥΣΗΣ ΑΠΟΧΕΤΕΥΣΗΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ", "ΛΟΓΑΡΙΑΣΜΟΣ ΥΔΡΕΥΣΗΣ - ΑΠΟΧΕΤΕΥΣΗΣ", "Κωδικός Καταναλωτή: 0004417", "Περίοδος Κατανάλωσης: 01/09/2026 - 31/10/2026", "Λήξη Πληρωμής: 10/12/2026", "ΠΛΗΡΩΤΕΟ ΠΟΣΟ: | 31,83 €"));
    expect(f).toMatchObject({ institution: "ΔΗΜΟΤΙΚΗ ΕΠΙΧΕΙΡΗΣΗ ΥΔΡΕΥΣΗΣ ΑΠΟΧΕΤΕΥΣΗΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ", accountNumber: "0004417", amountDue: "31.83 EUR" });
  });

  it("reads a period when the reader lost a letter of the word between its days", () => {
    const bill = (between: string) => fieldsOf(table(true, "شرکت توزیع نیروی برق نمونه", "قبض برق", "شماره اشتراک | ۰۰۴۱۷۰۸۸", `دوره مصرف | از ۱۴۰۵/۰۸/۰۱ ${between} ۱۴۰۵/۰۸/۳۰`, "مبلغ قابل پرداخت | ۷۹۲,۰۰۰ ریال", "مهلت پرداخت | ۱۴۰۵/۱۰/۰۵"));
    for (const between of ["تا", "ت"]) expect(bill(between)).toMatchObject({ period: "2026-10-23/2026-11-21", dueDate: "2026-12-26", amountDue: "792000 IRR" });
  });

  it("reads a period with the time of day in it", () => {
    expect(fieldsOf(table(false, "ΑΣΦΑΛΙΣΤΙΚΗ ΕΤΑΙΡΙΑ ΥΠΟΔΕΙΓΜΑ Α.Ε.Γ.Α.", "ΑΣΦΑΛΙΣΤΗΡΙΟ ΣΥΜΒΟΛΑΙΟ ΑΥΤΟΚΙΝΗΤΟΥ", "Αριθμός Συμβολαίου: 30-0004417", "Διάρκεια Ασφάλισης: Από 01/01/2027 12:00 Έως 01/07/2027 12:00", "Λήπτης της Ασφάλισης: ΔΗΜΗΤΡΙΟΥ ΕΛΕΝΗ")).period).toBe("2027-01-01/2027-07-01");
    expect(fieldsOf(table(false, "СТРАХОВОЙ ПОЛИС ОСАГО", "Серия ХХХ № 0000000417", "Страховщик: АО «ПРИМЕР СТРАХОВАНИЕ»", "Срок страхования с 00 ч. 00 мин. 01.01.2027 г. по 24 ч. 00 мин. 31.12.2027 г.", "Страхователь: Орлов Пётр Андреевич"))).toMatchObject({ period: "2027-01-01/2027-12-31", policyNumber: "ХХХ 0000000417" });
  });

  it("knows the balances of a statement by their days", () => {
    const f = fieldsOf(table(false, "АО «ПРИМЕРБАНК»", "Выписка по счету дебетовой карты", "Номер счета | 40817 810 0 0000 0004417", "Период: 01.11.2026 — 30.11.2026", "Остаток на 01.11.2026 | 12 500,00 ₽", "Пополнения | 85 000,00 ₽", "Списания | 64 120,50 ₽", "Остаток на 30.11.2026 | 33 379,50 ₽"));
    expect(f).toMatchObject({ openingBalance: "12500 RUB", closingBalance: "33379.5 RUB" });
    // An IBAN that came back in two pieces ends with the second.
    expect(fieldsOf(table(false, "ΤΡΑΠΕΖΑ ΥΠΟΔΕΙΓΜΑ Α.Ε.", "Αντίγραφο κίνησης λογαριασμού", "IBAN: GR00 0000 | 0000 0000 0000 0004 417", "Περίοδος: 01/11/2026 - 30/11/2026", "Προηγούμενο υπόλοιπο | 1.840,22 €", "Νέο υπόλοιπο | 2.503,77 €")).accountLast4).toBe("4417");
  });

  it("takes the only amount of a receipt or contract without a word for it, and asks", () => {
    const rent = read(table(false, "किराया रसीद", "रसीद क्र. 12", "दिनांक: 05/12/2026", "श्री रमेश शर्मा से नवंबर 2026 माह का मकान किराया", "₹ 8,500/- (आठ हज़ार पाँच सौ रुपये मात्र) नकद प्राप्त किया।", "मकान मालिक: महेश गुप्ता")).meta.fields.find((f) => f.key === "total");
    expect(rent).toMatchObject({ value: 8500, currency: "INR", needsReview: true });
    const work = read(table(true, "عقد تقديم خدمات", "إنه في يوم السبت الموافق 5/12/2026 تم الاتفاق بين كل من:", "1- شركة النموذج للبرمجيات، ويمثلها السيد/ كريم عبد الله (طرف أول)", "2- السيد/ محمود السيد إبراهيم (طرف ثان)", "البند الأول: مدة العقد سنة ميلادية تبدأ من 1/1/2027 وتنتهي في 31/12/2027", "البند الثاني: يلتزم الطرف الأول بسداد مبلغ 60,000 جنيه مصري مقابل الخدمات")).meta.fields;
    expect(values(work)).toMatchObject({ parties: ["شركة النموذج للبرمجيات", "محمود السيد إبراهيم"], amount: "60000 EGP" });
    expect(work.find((f) => f.key === "amount")!.needsReview).toBe(true);
  });

  it("finds the doctor behind a speciality and the number in the corner of a Greek card", () => {
    expect(fieldsOf(table(false, "ООО «ЛАБОРАТОРИЯ ПРИМЕР»", "Результаты исследований", "Пациент: Иванова М. П.", "Дата взятия биоматериала: 02.12.2026", "Гемоглобин | 132 | г/л", "Врач КЛД: Белова Е. Н.")).physician).toBe("Белова Е. Н.");
    expect(fieldsOf(table(false, "ΕΛΛΗΝΙΚΗ ΔΗΜΟΚΡΑΤΙΑ", "ΔΕΛΤΙΟ ΤΑΥΤΟΤΗΤΑΣ", "ΑΧ 000417", "ΕΠΩΝΥΜΟ", "ΔΗΜΗΤΡΙΟΥ", "ΟΝΟΜΑ", "ΕΛΕΝΗ", "ΗΜΕΡΟΜΗΝΙΑ ΓΕΝΝΗΣΗΣ", "09-08-1988")).idNumber).toBe("ΑΧ 000417");
  });

  it.each([
    ["ar", ["أكاديمية المثال للتدريب", "شهادة إتمام دورة", "تشهد أكاديمية المثال للتدريب بأن", "السيدة / سارة أحمد حسن", "قد أتمت بنجاح دورة \"مبادئ المحاسبة\"", "التاريخ: 5 ديسمبر 2026"], { name: "شهادة إتمام دورة", issuer: "أكاديمية المثال للتدريب", holder: "سارة أحمد حسن" }],
    ["fa", ["جمهوری اسلامی ایران", "گواهی شرکت در کارگاه", "گواهی می‌شود آقای امیر رضایی با کد ملی ۰۰۰۰۰۰۰۴۱۷ در کارگاه آموزشی", "«ایمنی کار»", "که در تاریخ ۱۴۰۵/۰۹/۰۴ برگزار گردید شرکت نموده است.", "موسسه آموزشی مثال"], { name: "گواهی شرکت در کارگاه", issuer: "موسسه آموزشی مثال", holder: "آقای امیر رضایی" }],
    ["uk", ["Прикладський державний університет", "СВІДОЦТВО", "про підвищення кваліфікації", "СП 00000417/0088-26", "Бондар Олена Василівна", "з 02 листопада 2026 р. по 27 листопада 2026 р.", "підвищила кваліфікацію за програмою «Цифрова педагогіка»", "Ректор | І. Мельник", "28 листопада 2026 р."], { name: "СВІДОЦТВО про підвищення кваліфікації", holder: "Бондар Олена Василівна" }],
    ["uk", ["СЕРТИФІКАТ", "№ 0417/26", "ГО «Освіта для всіх»", "Цей сертифікат засвідчує, що", "Коваленко Олена Іванівна", "прослухала курс «Основи медіаграмотності»", "Дата видачі: 05.12.2026"], { name: "СЕРТИФІКАТ", issuer: "ГО «Освіта для всіх»", holder: "Коваленко Олена Іванівна" }],
  ] as const)("says who got which certificate from whom (%s)", (tongue, rows, expected) => {
    expect(fieldsOf(table(tongue === "ar" || tongue === "fa", ...rows))).toMatchObject(expected);
  });

  it("takes the tax of the whole receipt, not that under every item", () => {
    const slip = ["ООО «АПТЕКА ПРИМЕР»", "г. Примерск, пр-т Образцовый, 21", "ИНН 0000000417", "КАССОВЫЙ ЧЕК № 88", "1. Парацетамол таб. 500мг №20", "1 шт × 64,00 | 64,00", "НДС 10% | 5,82", "2. Бинт стерильный 5м×10см", "2 шт × 45,50 | 91,00", "НДС 10% | 8,27", "ИТОГ | 155,00", "БЕЗНАЛИЧНЫМИ | 155,00", "СУММА НДС 10% | 14,09", "Дата: 04.12.26 | Время: 09:12"];
    expect(fieldsOf(table(false, ...slip))).toMatchObject({ total: "155 RUB", tax: "14.09 RUB", paymentMethod: "Card" });
    // Without a line for the sum, what stands under the items makes it.
    for (const word of ["BEZНАЛИЧНЫМИ", "БЕ3НАЛИЧНЫМИ"]) expect(fieldsOf(table(false, ...slip.map((l) => l.replace("БЕЗНАЛИЧНЫМИ", word)))).paymentMethod, word).toBe("Card");
  });

  it("names who a birth certificate is for, who gave it out and when", () => {
    const russian = table(false, "СВИДЕТЕЛЬСТВО О РОЖДЕНИИ", "Фамилия | Иванова", "Имя, отчество | Дарья Олеговна", "Дата рождения | 09.08.2021", "Место рождения | г. Примерск, Россия", "Отец | Иванов Олег Сергеевич", "Мать | Иванова Мария Петровна", "о чём 17 августа 2021 года составлена запись акта о рождении № 000417000000000000417", "Место государственной регистрации: Отдел ЗАГС администрации г.", "Примерска", "Дата выдачи «19» августа 2021 г.", "Руководитель органа ____________ Громова Л. А.");
    expect(fieldsOf(russian)).toMatchObject({ holder: "Иванова Дарья Олеговна", issuer: "Отдел ЗАГС администрации г. Примерска", date: "2021-08-19" });
    const greek = table(false, "ΔΗΜΟΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ | Παράδειγμα, 02/12/2026", "ΠΙΣΤΟΠΟΙΗΤΙΚΟ ΓΕΝΝΗΣΗΣ", "ΕΠΩΝΥΜΟ: | ΑΛΕΞΙΟΥ", "ΟΝΟΜΑ: | ΝΙΚΟΛΑΟΣ", "ΟΝΟΜΑ ΠΑΤΡΟΣ: | ΓΕΩΡΓΙΟΣ", "ΟΝΟΜΑ ΜΗΤΡΟΣ: | ΜΑΡΙΑ", "ΗΜΕΡΟΜΗΝΙΑ ΓΕΝΝΗΣΗΣ: | 14/03/2019", "Ο ΔΗΜΑΡΧΟΣ");
    expect(fieldsOf(greek)).toMatchObject({ holder: "Νικολαος Αλεξιου", date: "2026-12-02", issuer: "ΔΗΜΟΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ" });
    const hindi = table(false, "भारत सरकार", "नमूना नगर निगम", "जन्म प्रमाण पत्र", "नाम: | आराध्या शर्मा", "जन्म तिथि: | 09/08/2021", "पिता का नाम: | राहुल शर्मा", "माता का नाम: | सुनीता शर्मा", "पंजीकरण संख्या: | 0417/2021", "पंजीकरण तिथि: | 17/08/2021", "जारी करने की तिथि: | 01/12/2026");
    expect(fieldsOf(hindi)).toMatchObject({ holder: "आराध्या शर्मा", date: "2026-12-01" });
  });

  it("does not take what a certificate is for for whom it is about", () => {
    const f = fieldsOf(table(false, "ООО «Пример Сервис»", "СПРАВКА", "Дана Орлову Петру Андреевичу в том, что он работает в ООО «Пример Сервис» с 1 марта 2020 года в должности инженера.", "Справка дана для предъявления по месту требования.", "Генеральный директор | Л. Громова", "4 декабря 2026 г."));
    expect(f).toMatchObject({ holder: "Орлову Петру Андреевичу", date: "2026-12-04" });
    expect(fieldsOf(table(false, "ТОВ «Зразок Торг»", "ДОВІДКА", "Довідка видана для пред'явлення за місцем вимоги.", "Директор | І. Мельник", "4 грудня 2026 р.")).holder).toBeUndefined();
  });

  it("finds the number that stands alone under the title of a policy", () => {
    const f = fieldsOf(table(false, "ПРАТ «СТРАХОВА КОМПАНІЯ ЗРАЗОК»", "ПОЛІС", "обов’язкового страхування цивільно-правової відповідальності власників наземних транспортних засобів", "№ EP-000000417", "1. Строк дії: | з 00:00 «01» січня 2027 р. до 24:00 «31» грудня 2027 р.", "2. Страхувальник: | Мельник Ігор Петрович", "РНОКПП: | 0000000417", "5. Розмір страхового платежу: | 2 840,00 грн"));
    expect(f).toMatchObject({ policyNumber: "EP-000000417", insured: "Мельник Ігор Петрович", premium: "2840 UAH" });
  });

  it("reads the sums of pay slips under all their names, and whom a paper from work is about", () => {
    expect(fieldsOf(table(false, "नमूना उद्योग प्राइवेट लिमिटेड", "वेतन पर्ची - नवंबर 2026", "कर्मचारी का नाम: | राहुल शर्मा", "मूल वेतन | 32,000.00", "मकान किराया भत्ता | 12,800.00", "कुल आय | 44,800.00", "भविष्य निधि | 3,840.00", "कुल कटौती | 3,840.00", "शुद्ध देय वेतन | ₹ 40,960.00"))).toMatchObject({ employer: "नमूना उद्योग प्राइवेट लिमिटेड", grossPay: "44800 INR", netPay: "40960 INR" });
    expect(fieldsOf(table(false, "บริษัท ตัวอย่างขนส่ง จำกัด", "หนังสือรับรองการทำงาน", "วันที่ 2 ธันวาคม 2569", "หนังสือฉบับนี้ให้ไว้เพื่อรับรองว่า นางสาวสมหญิง ใจดี เป็นพนักงานของบริษัทฯ ตำแหน่ง เจ้าหน้าที่บัญชี", "ตั้งแต่วันที่ 1 มีนาคม 2565 จนถึงปัจจุบัน"))).toMatchObject({ holder: "นางสาวสมหญิง ใจดี", issuer: "บริษัท ตัวอย่างขนส่ง จำกัด", date: "2026-12-02" });
  });

  it("takes an amount between two signs of number for the money it is", () => {
    expect(fieldsOf(table(true, "مؤسسة النموذج للصيانة | رقم السند: 0417", "الرياض - حي المثال | التاريخ: 03/12/2026 م", "سند قبض", "استلمنا من المكرم / خالد عبد الله المثالي", "مبلغا وقدره: ألف ومئتان ريال سعودي فقط لا غير | #1,200.00# ريال", "وذلك مقابل: صيانة مكيفات"))).toMatchObject({ vendor: "مؤسسة النموذج للصيانة", total: "1200 SAR", date: "2026-12-03" });
  });

  it("puts a title together that was read word by word, and leaves the cells of a table apart", () => {
    const word = (text: string, x0: number, x1: number, y: number, h = 0.02) => ({ text, box: [x0, y, x1, y + h] as [number, number, number, number], words: [] });
    const title = [word("Видаткова", 0.1, 0.25, 0.1), word("накладна", 0.26, 0.39, 0.1), word("№ 417", 0.4, 0.48, 0.1), word("від", 0.49, 0.53, 0.1), word("03 грудня", 0.54, 0.68, 0.1), word("2026 р.", 0.69, 0.79, 0.1)];
    const body = [word("Постачальник:", 0.1, 0.25, 0.16), word("ТОВ «Зразок Торг»", 0.32, 0.55, 0.16), word("Покупець:", 0.1, 0.22, 0.2), word("ФОП Бондар Олена Василівна", 0.32, 0.65, 0.2), word("Усього з ПДВ:", 0.5, 0.65, 0.5), word("4 350,00 грн", 0.75, 0.9, 0.5)];
    const lines = [...title, ...body];
    const f = fieldsOf([{ page: 1, text: lines.map((l) => l.text).join("\n"), lines }]);
    expect(f).toMatchObject({ invoiceNumber: "417", issueDate: "2026-12-03", issuer: "ТОВ «Зразок Торг»", amount: "4350 UAH" });
    const cells = [word("Оклад", 0.1, 0.18, 0.1), word("90 000,00", 0.19, 0.3, 0.1), word("НДФЛ", 0.31, 0.38, 0.1), word("11 700,00", 0.39, 0.5, 0.1)];
    expect(toDocLines([{ page: 1, text: cells.map((l) => l.text).join("\n"), lines: cells }]).map((l) => l.text)).toEqual(["Оклад", "90 000,00", "НДФЛ", "11 700,00"]);
  });

  it("takes nobody's name from the lines to sign and stamp", () => {
    const f = fieldsOf(table(true, "صورتحساب فروش کالا و خدمات", "شماره سریال: ۱۱۸", "تاریخ: ۱۴۰۵/۰۹/۱۴", "مشخصات فروشنده", "نام شخص حقیقی/حقوقی: شرکت نمونه پرداز (سهامی خاص)", "مشخصات خریدار", "نام شخص حقیقی/حقوقی: بازرگانی الگو", "جمع کل | ۵۰٬۰۰۰٬۰۰۰", "مالیات و عوارض ارزش افزوده | ۵٬۰۰۰٬۰۰۰", "جمع مبلغ کل بعلاوه مالیات و عوارض | ۵۵٬۰۰۰٬۰۰۰ ریال", "مهر و امضای فروشنده | مهر و امضای خریدار"));
    expect(f).toMatchObject({ issuer: "شرکت نمونه پرداز (سهامی خاص)", recipient: "بازرگانی الگو", amount: "55000000 IRR" });
  });

  it("ends the name of a party where its address begins", () => {
    const f = fieldsOf(table(true, "عقد عمل محدد المدة", "أولا: شركة المثال للتجارة والتوزيع ش.م.م ومقرها 14 شارع النموذج، القاهرة (طرف أول)", "ثانيا: السيد/ أحمد سمير المثال، بطاقة رقم قومي 00000000000417 (طرف ثان)", "البند الثاني: مدة هذا العقد سنة تبدأ من 1/1/2027 وتنتهي في 31/12/2027."));
    expect(f.parties).toEqual(["شركة المثال للتجارة والتوزيع ش.م.م", "أحمد سمير المثال"]);
  });

  it("keeps the letters of a card's number, and takes no number or month for a shop", () => {
    expect(fieldsOf(table(false, "ΕΛΛΗΝΙΚΗ ΔΗΜΟΚΡΑΤΙΑ | HELLENIC REPUBLIC", "ΔΕΛΤΙΟ ΤΑΥΤΟΤΗΤΑΣ | IDENTITY CARD", "Επώνυμο/Surname", "ΑΛΕΞΙΟΥ", "Όνομα/Given name", "ΜΑΡΙΑ", "Αριθμός Δελτίου/ID Card number", "ΑΒ0000417")).idNumber).toBe("ΑΒ0000417");
    const rent = fieldsOf(table(false, "मकान किराया रसीद", "क्रमांक: 7 | दिनांक: 01-12-2026", "माह: नवंबर 2026", "राशि: ₹ 9,000/-", "शब्दों में: नौ हज़ार रुपये मात्र"));
    expect(rent.total).toBe("9000 INR");
    expect(rent.vendor ?? "").not.toMatch(/^\d|नवंबर/);
  });

  it("takes the name of a card in its own letters, and the doctor without the speciality", () => {
    expect(fieldsOf(table(false, "УКРАЇНА / UKRAINE", "ПАСПОРТ / PASSPORT", "Прізвище/Surname", "КОВАЛЬ/KOVAL", "Ім'я/Given names", "МАРІЯ/MARIIA", "Дата народження/Date of birth", "14.03.1990")).name).toBe("Коваль Марія");
    expect(fieldsOf(table(false, "ΙΑΤΡΙΚΗ ΣΥΝΤΑΓΗ", "Ιατρός: Παπαδάκη Άννα, Παθολόγος", "Ασθενής: Δημητρίου Ελένη", "Ημερομηνία: 03/12/2026", "Διάγνωση: Οξεία βρογχίτιδα")).physician).toBe("Παπαδάκη Άννα");
  });

  it("files a bill for water in Serbian as a bill", () => {
    expect(read(table(false, "ЈКП «ПРИМЕР ВОДОВОД»", "РАЧУН ЗА ВОДУ", "Корисник: Марко Примеровић", "Шифра корисника: 0000417", "Период: 01.11.2026 - 30.11.2026", "ЗА УПЛАТУ | 1.364,00 РСД", "Рок плаћања: 20.12.2026")).classification.type).toBe("bill");
  });

  it("knows the title of a Hindi form and to whom a Russian one goes", () => {
    expect(fieldsOf(table(false, "राजकीय उच्च विद्यालय, नमूनापुर", "प्रवेश फॉर्म", "छात्र का नाम: ____________", "पिता का नाम: ____________", "जन्म तिथि: ____________", "पता: ____________")).formName).toBe("प्रवेश फॉर्म");
    expect(cleanName("В ООО «Пример Сервис»")).toBe("ООО «Пример Сервис»");
    expect(cleanName("В гостях у сказки")).toBe("В гостях у сказки");
  });

  it("joins the title of a form with what it is about", () => {
    expect(fieldsOf(table(false, "Директору МБОУ «Школа № 0»", "от Ивановой Марии Петровны", "ЗАЯВЛЕНИЕ", "о предоставлении государственной услуги", "Прошу предоставить услугу: ________", "Дата: ________ Подпись: ________")).formName).toBe("ЗАЯВЛЕНИЕ о предоставлении государственной услуги");
  });
});

describe("contracts clause by clause", () => {
  const fieldsOfLease = (pages: OcrPage[]) => values(extractFields({ type: "lease", pages, locale: "en", region: "intl-us", now }));
  const lease = (...lines: string[]) => fieldsOfLease(typed(...lines));

  it("tells rent, deposit and fine by the word next to the amount", () => {
    const f = lease("ДОГОВОР НАЙМА ЖИЛОГО ПОМЕЩЕНИЯ", "1. Плата за наём составляет 45 000 рублей в месяц.", "2. Наниматель вносит 90 000 рублей в качестве залога.", "3. За просрочку взимается штраф 500 рублей.");
    expect(f).toMatchObject({ monthlyRent: "45000 RUB", deposit: "90000 RUB" });
  });

  it("counts the month from a rent by the year, and asks", () => {
    const fields = extractFields({ type: "lease", pages: typed("عقد إيجار", "المؤجر: شركة المثال العقارية", "القيمة الإيجارية السنوية: 60,000 درهم", "التأمين: 3,000 درهم"), locale: "en", region: "intl-us", now });
    expect(values(fields)).toMatchObject({ monthlyRent: "5000 AED", deposit: "3000 AED" });
    expect(fields.find((f) => f.key === "monthlyRent")!.needsReview).toBe(true);
    expect(lease("Договор аренды квартиры", "Арендная плата 45 000 рублей в месяц, срок аренды 1 год.").monthlyRent).toBe("45000 RUB");
  });

  it("asks about days that do not fit the length of the lease", () => {
    const end = (day: string) => extractFields({ type: "lease", pages: typed("عقد إيجار شقة سكنية", `البند الثالث: مدة هذا العقد سنة واحدة تبدأ من 1/2/2027 وتنتهي في ${day}.`), locale: "en", region: "intl-us", now }).find((f) => f.key === "endDate");
    expect(end("31/1/2028")!.value).toBe("2028-01-31");
    expect(end("31/1/2028")!.needsReview).toBeFalsy();
    expect(end("30/1/2029")).toMatchObject({ value: "2029-01-30", needsReview: true });
  });

  it("ends the address with its sentence, and before the next title", () => {
    expect(fieldsOfLease(table(false, "ΜΙΣΘΩΤΗΡΙΟ ΚΑΤΟΙΚΙΑΣ", "Ο πρώτος εκμισθώνει στη δεύτερη το διαμέρισμα επί της οδού Υποδείγματος 7, Πάτρα.", "Η διάρκεια της μίσθωσης ορίζεται από 1/1/2027 έως 31/12/2029.")).address).toBe("Υποδείγματος 7, Πάτρα");
    expect(fieldsOfLease(table(false, "สัญญาเช่าห้องพัก", "สถานที่เช่า: ห้องเลขที่ 7 อาคารตัวอย่าง 14 ถนนตัวอย่าง กรุงเทพมหานคร", "ระยะเวลาเช่า 1 ปี ตั้งแต่วันที่ 1 ธันวาคม 2569 ถึงวันที่ 30 พฤศจิกายน 2570", "ค่าเช่าเดือนละ 6,500 บาท")).address).toBe("ห้องเลขที่ 7 อาคารตัวอย่าง 14 ถนนตัวอย่าง กรุงเทพมหานคร");
  });

  it("counts the end from the length of the lease, and asks", () => {
    const fields = extractFields({ type: "lease", pages: typed("ДОГОВОР НАЙМА КВАРТИРЫ", "1. Срок найма — 11 месяцев, начало аренды 1 февраля 2027 г."), locale: "en", region: "intl-us", now });
    expect(values(fields)).toMatchObject({ startDate: "2027-02-01", endDate: "2027-12-31" });
    expect(fields.find((f) => f.key === "endDate")!.confidence).toBeLessThan(0.85);
  });

  it("knows a contract that begins with its signing and names only its last day", () => {
    const f = fieldsOf(table(false, "ДОГОВІР ПІДРЯДУ № 17", "м. Зразків | 02 грудня 2026 року", "Товариство з обмеженою відповідальністю «Зразкові Вікна» (надалі — Замовник), в особі директора Мельника Ігоря Петровича, з однієї сторони, та фізична особа-", "підприємець Ткаченко Андрій Олегович (надалі — Підрядник), з іншої сторони, уклали цей Договір про таке:", "1. Вартість робіт становить 48 000,00 грн без ПДВ.", "2. Договір набирає чинності з дня підписання і діє до 31 березня 2027 року."));
    expect(f).toMatchObject({ parties: ["Товариство з обмеженою відповідальністю «Зразкові Вікна»", "Ткаченко Андрій Олегович"], effectiveDate: "2026-12-02", expiryDate: "2027-03-31", amount: "48000 UAH" });
  });

  it("names those who sell and buy, without title, father and number", () => {
    const f = fieldsOf(table(true, "مبایعه‌نامه", "تاریخ: ۱۴۰۵/۰۹/۱۴ | شماره: ۴۱۷", "ماده ۱ - طرفین قرارداد", "فروشنده: آقای رضا احمدی فرزند حسین به شماره ملی ۰۰۰۰۰۰۰۴۱۷ ساکن تهران، خیابان نمونه، پلاک ۷", "خریدار: خانم سارا کریمی فرزند علی به شماره ملی ۰۰۰۰۰۰۰۰۸۸ ساکن تهران", "ماده ۲ - ثمن معامله", "ثمن معامله مبلغ ۸٬۵۰۰٬۰۰۰٬۰۰۰ ریال تعیین شد."));
    expect(f).toMatchObject({ title: "مبایعه‌نامه", parties: ["رضا احمدی", "سارا کریمی"], effectiveDate: "2026-12-05", amount: "8500000000 IRR" });
    // No two letters of "सुनीता" stand next to each other without a vowel sign.
    expect(fieldsOf(table(false, "विक्रय अनुबंध पत्र", "यह अनुबंध आज दिनांक 02/12/2026 को निम्न पक्षों के बीच किया गया:", "प्रथम पक्ष (विक्रेता): श्री महेश गुप्ता, निवासी 14, नमूना नगर, जयपुर", "द्वितीय पक्ष (क्रेता): श्रीमती सुनीता, निवासी 7, आदर्श कॉलोनी, जयपुर", "1. कार का कुल मूल्य ₹ 2,40,000/- तय हुआ है।")).parties).toEqual(["महेश गुप्ता", "सुनीता"]);
  });

  it("reads a lease that is a table: names under their heading, the rent by the year", () => {
    expect(fieldsOf(table(false, "ΑΠΟΔΕΙΚΤΙΚΟ ΥΠΟΒΟΛΗΣ ΔΗΛΩΣΗΣ ΠΛΗΡΟΦΟΡΙΑΚΩΝ", "ΣΤΟΙΧΕΙΩΝ ΜΙΣΘΩΣΗΣ ΑΚΙΝΗΤΗΣ ΠΕΡΙΟΥΣΙΑΣ", "ΣΤΟΙΧΕΙΑ ΕΚΜΙΣΘΩΤΗ", "Α.Φ.Μ. | Ονοματεπώνυμο / Επωνυμία | Ποσοστό", "000000417 | ΑΛΕΞΙΟΥ ΜΑΡΙΑ | 100%", "ΣΤΟΙΧΕΙΑ ΜΙΣΘΩΤΗ", "Α.Φ.Μ. | Ονοματεπώνυμο / Επωνυμία", "000000088 | ΔΗΜΗΤΡΙΟΥ ΕΛΕΝΗ", "ΣΤΟΙΧΕΙΑ ΑΚΙΝΗΤΟΥ", "Διεύθυνση Ακινήτου: | ΥΠΟΔΕΙΓΜΑΤΟΣ 7, 00000 ΠΑΤΡΑ", "Διάρκεια Μίσθωσης: | 01/12/2026 ωζ 30/11/2029", "Μηνιαίο Μίσθωμα: | 480,00 €"))).toMatchObject({ landlord: "ΑΛΕΞΙΟΥ ΜΑΡΙΑ", address: "ΥΠΟΔΕΙΓΜΑΤΟΣ 7, 00000 ΠΑΤΡΑ", startDate: "2026-12-01", endDate: "2029-11-30", monthlyRent: "480 EUR" });
    const gulf = read(table(true, "عقد إيجار موحد", "UNIFIED TENANCY CONTRACT", "اسم المؤجر ord's NameاLand | شركة المثال للعقارات ذ.م.م", "اسم المستأجر Tenant’s Name | سارة أحمد حسن", "موقع العقار Location | المدينة النموذجية، شارع 14، برج المثال، وحدة 417", "مدة العقد Contract Period | من 01/01/2027 إلى 31/12/2027", "الإيجار السنوي Annual Rent | 84,000.00 درهم", "مبلغ التأمين Security Deposit | 4,200.00 درهم", "توقيع المؤجر ____ | توقيع المستأجر ____")).meta.fields;
    expect(values(gulf)).toMatchObject({ landlord: "شركة المثال للعقارات ذ.م.م", address: "المدينة النموذجية، شارع 14، برج المثال، وحدة 417", startDate: "2027-01-01", endDate: "2027-12-31", monthlyRent: "7000 AED", deposit: "4200 AED" });
    expect(gulf.find((x) => x.key === "monthlyRent")!.needsReview).toBe(true);
  });

  it("reads a lease from Morocco: \"as the one who lets\", \"the opening of January\"", () => {
    const f = fieldsOf(table(true, "عقد كراء محل معد للسكنى", "السيد: يوسف المثالي، الحامل لبطاقة التعريف الوطنية رقم X000417، الساكن بـ 5 زنقة النموذج، الرباط، بصفته مكريا من جهة،", "والسيدة: سلمى النموذجي، الحاملة لبطاقة التعريف الوطنية رقم X000088، بصفتها مكترية من جهة أخرى.", "الفصل الأول: يكري الطرف الأول للطرف الثاني الشقة الكائنة بـ 14 شارع المثال، الطابق الثاني، الرباط.", "الفصل الثاني: مدة الكراء سنة واحدة تبتدئ من فاتح يناير 2027 وتنتهي في 31 دجنبر 2027.", "الفصل الثالث: حددت السومة الكرائية الشهرية في مبلغ 3.500,00 درهم."));
    expect(f).toMatchObject({ landlord: "يوسف المثالي", startDate: "2027-01-01", endDate: "2027-12-31" });
  });

  it("reads who lets when the photo lost a quotation mark", () => {
    expect(lease("ΙΔΙΩΤΙΚΟ ΣΥΜΦΩΝΗΤΙΚΟ ΜΙΣΘΩΣΗΣ", "α) του Γεωργίου Παπαδάκη του Νικολάου, κατοίκου Πάτρας, που στο εξής θα καλείται εκμισθωτής», και", "β) της Μαρίας Αλεξίου του Ιωάννη, που στο εξής θα καλείται «μισθώτρια»").landlord).toBe("Γεωργίου Παπαδάκη");
  });

  it("names firm and person where a point, a bracket or half a pair of quotation marks is gone", () => {
    const greek = table(false, "ΣΥΜΒΑΣΗ ΕΡΓΑΣΙΑΣ ΟΡΙΣΜΕΝΟΥ ΧΡΟΝΟΥ", "Στην Πάτρα σήμερα, 1 Δεκεμβρίου 2026, μεταξύ των κάτωθι συμβαλλομένων:", "1. Της εταιρείας με την επωνυμία «ΥΠΟΔΕΙΓΜΑ ΜΕΤΑΦΟΡΕΣ Α.Ε.», που εδρεύει στην Πάτρα, με ΑΦΜ 000000417, η οποία στο εξής θα καλείται «Εργοδότης», και", "2 Της Μαρίας Αλεξίου του Γεωργίου, κατοίκου Πάτρας, με ΑΔΤ ΑΑ 000417, η οποία στο εξής θα καλείται «Εργαζόμενη»,", "συμφωνήθηκαν τα ακόλουθα:", "Άρθρο 2. Η διάρκεια της σύμβασης ορίζεται από 07/12/2026 έως 06/12/2027.", "Άρθρο 3. Οι μηνιαίες μικτές αποδοχές ορίζονται σε 1.150,00 €.");
    expect(fieldsOf(greek)).toMatchObject({ parties: ["ΥΠΟΔΕΙΓΜΑ ΜΕΤΑΦΟΡΕΣ Α.Ε.", "Μαρίας Αλεξίου"], expiryDate: "2027-12-06", amount: "1150 EUR" });
    // The photo ran the words together and dropped the brackets around who is who.
    const arabic = table(true, "عقد عمل محدد المدة", "إنه في يوم الثلاثاء الموافق 01/12/2026 تم الاتفاق بين كل من:", "الطرف الأول (صاحب العمل: شركة المثال للخدمات اللوجستية ذ.م.م، ومقرها دبي، ويمثلها السيد/ خالد المثالي بصفته المدير العام.", "الطرفالثانيالعامل: السيدة/ ليلى حسن إبراهيم، الجنسية: مصرية", "البند الثاني: مدة هذا العقد سنتان تبدأ من 07/12/2026 وتنتهي في 06/12/2028.", "البند الثالث: يتقاضى الطرف الثاني راتبا شهريا إجماليا قدره 9,500 درهم.");
    expect(fieldsOf(arabic)).toMatchObject({ parties: ["شركة المثال للخدمات اللوجستية ذ.م.م", "ليلى حسن إبراهيم"], expiryDate: "2028-12-06", amount: "9500 AED" });
    const thai = table(false, "สัญญาจ้างแรงงาน", "ทำที่ บริษัท ตัวอย่างขนส่ง จำกัด", "วันที่ 1 ธันวาคม พ.ศ. 2569", "สัญญาฉบับนี้ทำขึ้นระหว่าง บริษัท ตัวอย่างขนส่ง จำกัด โดย นายประเสริฐ ตัวอย่าง กรรมการผู้จัดการ ซึ่งต่อไปนี้เรียกว่า “นายจ้าง” ฝ่ายหนึ่ง", "กับ นางสาวสมหญิง ใจดี อยู่บ้านเลขที่ 14 ถนนตัวอย่าง ซึ่งต่อไปนี้เรียกว่า “ลูกจ้าง” อีกฝ่ายหนึ่ง");
    expect((fieldsOf(thai).parties as string[])[0]).toBe("บริษัท ตัวอย่างขนส่ง จำกัด");
  });

  it.each([
    ["ru", "Сторона вправе расторгнуть договор, письменно уведомив другую сторону не менее чем за 30 (тридцать) календарных дней.", 30],
    ["ru", "О расторжении предупреждают за месяц.", 30],
    ["uk", "Сторона попереджає про це іншу сторону за два місяці.", 60],
    ["el", "Η μισθώτρια μπορεί να καταγγείλει τη μίσθωση με προειδοποίηση τριών μηνών.", 90],
    ["ar", "على من يرغب في إنهاء العقد إخطار الطرف الآخر قبل شهرين على الأقل.", 60],
    ["hi", "कोई भी पक्ष एक महीने की लिखित सूचना देकर अनुबंध समाप्त कर सकता है।", 30],
    ["th", "ต้องแจ้งให้อีกฝ่ายทราบล่วงหน้าไม่น้อยกว่า ๓๐ วัน", 30],
  ])("finds the notice in a sentence (%s)", (_, sentence, days) => {
    expect(lease(sentence as string).noticePeriodDays).toBe(days);
  });
});

describe("languages that share their letters with a larger one", () => {
  const lease = (...lines: string[]) => read(typed(...lines));

  it.each([
    ["bill", "mk", ["СМЕТКА ЗА ЕЛЕКТРИЧНА ЕНЕРГИЈА", "Рок за плаќање 28.12.2026", "Вкупно за плаќање 1.417,00 ден."]],
    ["bill", "mn", ["ЦАХИЛГААНЫ ТӨЛБӨРИЙН НЭХЭМЖЛЭХ", "Төлөх дүн 41,700₮"]],
    ["bill", "ky", ["ЭЛЕКТР ЭНЕРГИЯСЫ ҮЧҮН ЭСЕП", "Төлөөгө 387,71 сом"]],
    ["lease", "mk", ["ДОГОВОР ЗА ЗАКУП НА СТАН", "Закуподавач: Марија Петровска", "Закупец: Иван Стојанов"]],
    ["lease", "mr", ["भाडेकरार", "मालक: राजेश देशमुख", "भाडेकरू: अनिल पाटील"]],
    ["lease", "ne", ["घरभाडा सम्झौता", "घरधनी: हरि प्रसाद शर्मा", "भाडामा बस्ने: सरिता श्रेष्ठ"]],
    ["receipt", "be", ["ФІСКАЛЬНЫ ЧЭК", "Малако 4,30", "РАЗАМ ДА АПЛАТЫ 14,35"]],
  ] as const)("files a %s in %s", (type, language, lines) => {
    const r = read(typed(...lines));
    expect([r.classification.type, r.meta.language]).toEqual([type, language]);
  });

  it("asks about a rouble that only the language suggests, and knows the one of Belarus by its tax number", () => {
    const slip = (...more: string[]) => read(table(false, "ООО «ПРИМЕР ПРОДУКТЫ»", ...more, "КАССОВЫЙ ЧЕК", "Молоко | 4,30", "ИТОГО К ОПЛАТЕ | 14,35", "03.12.2026 14:05")).meta.fields;
    expect(slip().find((f) => f.key === "currency")).toMatchObject({ value: "RUB", needsReview: true });
    expect(values(slip("УНП 000000417"))).toMatchObject({ total: "14.35 BYN", currency: "BYN" });
  });

  it("takes the money a Bulgarian receipt was paid in, before and after the euro", () => {
    const slip = (year: string, ...sums: string[]) => fieldsOf(table(false, "„ПРИМЕР ХРАНИ“ ЕООД", "ЕИК 000000417", "ФИСКАЛЕН БОН", "ХЛЯБ | 4,90", ...sums, `03.12.${year} 14:05`));
    expect(slip("2026", "ОБЩА СУМА В ЛЕВА | 9,58", "ОБЩА СУМА В ЕВРО | 4,90").total).toBe("4.9 EUR");
    expect(slip("2025", "ОБЩА СУМА BGN | 9,58", "ОБЩА СУМА EUR | 4,90").total).toBe("9.58 BGN");
    // The codes as a camera returns them, half in Cyrillic letters.
    expect(slip("2026", "ОБЩА СУМА | 9,58 ВGН", "ОБЩА СУМА | 4,90 ЕUР").total).toBe("4.9 EUR");
  });

  it("reads the sign of the tögrög, which comes back as that of the euro", () => {
    expect(fieldsOf(table(false, "ЖИШЭЭ ХҮНС ХХК", "БОРЛУУЛАЛТЫН БАРИМТ", "Огноо: 2026-12-03 14:05", "Талх | 3,600", "Нийт дүн | 12,000.00€")).total).toBe("12000 MNT");
  });

  it("reads days with the year in front, as Kazakh, Kyrgyz and Mongolian write them", () => {
    for (const text of ["2026 жылғы 3 желтоқсан", "2026 ж. 3 желтоқсан", "2026-жылдын 3-декабры", "2026 оны 12 дугаар сарын 3", "2026 оны 12-р сарын 03-ны өдөр", "3 снежня 2026 г.", "3. децембар 2026. године", "३ डिसेंबर २०२६"]) expect(findDates(westernDigits(text)).map((d) => d.iso), text).toEqual(["2026-12-03"]);
  });

  it("does not take a Nepali year for one of ours", () => {
    const r = read(typed("नमुना नगरपालिका", "बसोबास प्रमाणपत्र", "मिति: २०८३/०८/१७", "श्री हरि प्रसाद शर्मा यस नगरपालिकामा बसोबास गर्दै आउनुभएको छ।"));
    expect(r.meta.fields.find((f) => f.key === "date")).toBeUndefined();
    expect(r.fileName).not.toContain("2083");
  });

  it("puts a sum together that came back in two parts, and noughts that came back as letters", () => {
    const row = (y: number, ...cells: [string, number, number][]) => cells.map(([text, from, to]) => [text, from, y, to, y + 0.02] as ScriptPaper["lines"][number]);
    const slip = asPages([...row(0.03, ["„Образец Плюс“ ООД", 0.1, 0.4]), ...row(0.08, ["ФИШ ЗА ЗАПЛАТА", 0.35, 0.65]), ...row(0.13, ["Месец: ноември 2026 г.", 0.1, 0.4]), ...row(0.18, ["Брутно възнаграждение: 1 620,00 EUR", 0.1, 0.55]), ...row(0.23, ["Сума за получаване: 1", 0.1, 0.35], ["257,08 EUR", 0.357, 0.48])]);
    expect(fieldsOf(slip)).toMatchObject({ grossPay: "1620 EUR", netPay: "1257.08 EUR" });
    const bill = fieldsOf(table(false, "ЕЛЕКТРОПРИВРЕДА ПРИМЕР АД", "РАЧУН ЗА ЕЛЕКТРИЧНУ ЕНЕРГИЈУ", "Обрачунски период | 01.11.2026. - 30.11.2026.", "ЕД број | 000оо04170", "Рок плаћања | 28.12.2026.", "ЗА УПЛАТУ | 3.275,97 РСД"));
    expect(bill).toMatchObject({ accountNumber: "0000004170", period: "2026-11-01/2026-11-30", amountDue: "3275.97 RSD" });
  });

  it("names a certificate by its whole title", () => {
    expect(fieldsOf(typed("РЕПУБЛИКА БЪЛГАРИЯ", "ОБЩИНА ПРИМЕРОВО", "УДОСТОВЕРЕНИЕ ЗА НАСТОЯЩ АДРЕС", "№ 417 / 03.12.2026 г.", "Настоящото се издава на Мария Иванова Петрова, в уверение на това, че лицето има настоящ адрес: гр. Примерово, ул. Образцова 12.")).name).toBe("УДОСТОВЕРЕНИЕ ЗА НАСТОЯЩ АДРЕС");
  });

  it("reads who lets in Bulgarian without quotation marks, and a month in one word", () => {
    const r = lease("ДОГОВОР ЗА НАЕМ НА НЕДВИЖИМ ИМОТ", "Днес, 25.11.2026 г., в гр. Примерово между:", "1. Мария Иванова Петрова, ЕГН 0000000417, наричана по-долу НАЕМОДАТЕЛ, и", "2. Георги Димитров Стоянов, ЕГН 0000000418, наричан по-долу НАЕМАТЕЛ, се сключи настоящият договор:", "Чл. 1. НАЕМОДАТЕЛЯТ предоставя на НАЕМАТЕЛЯ апартамент в гр. Примерово, ул. Образцова 12, ап. 7.", "Чл. 2. Договорът се сключва за срок от една година, считано от 01.12.2026 г. до 30.11.2027 г.", "Чл. 3. Месечният наем е 450 евро.", "Чл. 5. Договорът може да бъде прекратен с едномесечно писмено предизвестие.");
    expect(values(r.meta.fields)).toMatchObject({ landlord: "Мария Иванова Петрова", monthlyRent: "450 EUR", noticePeriodDays: 30 });
  });

  it.each([
    ["Kazakh", "Сәрсенов Арман Болатұлы", "Үлгі қаласы, Мысал көшесі, 12-үй, 7-пәтер", ["ПӘТЕРДІ ЖАЛҒА БЕРУ ШАРТЫ", "Бұдан әрі «Жалға беруші» деп аталатын Сәрсенов Арман Болатұлы және бұдан әрі «Жалға алушы» деп аталатын Омарова Әлия Қайратқызы осы шартты жасасты.", "1. Жалға беруші Үлгі қаласы, Мысал көшесі, 12-үй, 7-пәтер мекенжайында орналасқан пәтерді жалға береді.", "2. Айлық жалдау ақысы 180 000 теңгені құрайды."]],
    ["Kyrgyz", "Асанов Бакыт", "Үлгү шаары, Мисал көчөсү, 12-үй, 7-батир", ["БАТИРДИ ИЖАРАГА БЕРҮҮ КЕЛИШИМИ", "Мындан ары «Ижарага берүүчү» деп аталуучу Асанов Бакыт жана мындан ары «Ижарачы» деп аталуучу Осмонова Айгүл төмөнкү келишимди түзүштү.", "1. Ижарага берүүчү Үлгү шаары, Мисал көчөсү, 12-үй, 7-батир дарегинде жайгашкан батирди ижарага берет."]],
    ["Marathi", "राजेश विठ्ठल देशमुख", "12, साई अपार्टमेंट, गांधी नगर, नमुनापूर", ["भाडेकरारनामा", "घरमालक: श्री राजेश विठ्ठल देशमुख", "भाडेकरू: श्रीमती सुनीता महेश पाटील", "1. घरमालक यांनी त्यांची 12, साई अपार्टमेंट, गांधी नगर, नमुनापूर येथील सदनिका भाडेकरू यांना दिली आहे."]],
    ["Hindi", "महेश चंद्र गुप्ता", "14, गाँधी नगर, नमूनापुर", ["किराया अनुबंध", "मकान मालिक: श्री महेश चंद्र गुप्ता, 3, नेहरू मार्ग, नमूनापुर में स्थित मकान के स्वामी", "किरायेदार: श्रीमती सुनीता वर्मा", "1. मकान मालिक अपना फ्लैट, जो 14, गाँधी नगर, नमूनापुर में स्थित है, किरायेदार को किराये पर देता है।"]],
  ] as const)("reads names and addresses that stand in front of their word: %s", (_, landlord, address, lines) => {
    expect(values(lease(...lines).meta.fields)).toMatchObject({ landlord, address });
  });

  it("takes a surname with initials for a person: \"Г.\" and \"Д.\" also stand for town and house", () => {
    for (const name of ["Громова Г. С.", "Г. С. Громова", "Иванов Д. П.", "К. М. Орлов", "Қасымова Г. С."]) expect(isPersonName(name), name).toBe(true);
    for (const place of ["г. Примерск", "д. 12", "ул. Образцовая"]) expect(isPersonName(place), place).toBe(false);
  });

  it("finds words written with letters the reader or the keyboard does not have", () => {
    for (const [a, b] of [["Қазақстан", "Казакстан"], ["Үлгі", "Улгі"], ["ДРЖАВЉАНСТВО", "држављанство"], ["Љубљана", "Лублана"], ["Ғылым", "гылым"]] as const) expect(searchFold(a), a).toBe(searchFold(b));
  });
});

describe("school", () => {
  it.each([
    ["Math", ["Контрольная работа по математике № 4", "8 класс", "Вариант 2", "1. Решите уравнение: 2x + 5 = 17."]],
    ["Physics", ["Контрольна робота з фізики", "9 клас", "Варіант 1", "1. Обчисліть силу тяжіння."]],
    ["Geography", ["Контролни рад из географије", "6. разред", "1. Који је главни град Норвешке?"]],
    ["Math", ["ΔΙΑΓΩΝΙΣΜΑ ΣΤΑ ΜΑΘΗΜΑΤΙΚΑ", "Τάξη: Β΄ Γυμνασίου", "ΘΕΜΑ 1ο", "1. Να λύσετε την εξίσωση."]],
    ["Math", ["اختبار الشهر الأول في مادة الرياضيات", "الصف الثامن", "التاريخ: 05/12/2026", "السؤال الأول: أوجد ناتج ما يلي"]],
    // The word for history is the one for the date, too.
    ["History", ["اختبار مادة التاريخ", "الصف التاسع", "التاريخ: 05/12/2026", "السؤال الأول: اذكر أسباب الثورة"]],
    ["Math", ["آزمون درس ریاضی", "پایه هشتم", "تاریخ: ۱۴۰۵/۰۹/۱۴", "۱- معادله زیر را حل کنید."]],
    ["Science", ["घटक चाचणी", "विषय: विज्ञान", "इयत्ता: 7 वी", "प्रश्न 1. रिकाम्या जागा भरा."]],
    ["Math", ["ข้อสอบวิชาคณิตศาสตร์", "ชั้นมัธยมศึกษาปีที่ 2", "1. จงแก้สมการต่อไปนี้"]],
    // The language of the country is called as people there call it.
    ["Русский язык", ["Контрольная работа по русскому языку", "5 «Б» класс", "1. Вставьте пропущенные буквы."]],
    ["ภาษาไทย", ["แบบทดสอบภาษาไทย ชั้นประถมศึกษาปีที่ 5", "จงเลือกคำตอบที่ถูกต้อง", "1. ข้อใดเป็นคำนาม"]],
  ] as const)("names an exam by its subject: %s", (subject, lines) => {
    const r = read(typed(...lines));
    expect(r.classification.type).toBe("exam_paper");
    expect(values(r.meta.fields).subject).toBe(subject);
    expect(r.fileName).toContain(`${subject} Exam`);
  });

  it("takes no person for physics", () => {
    expect(subjectId("Физика")).toBe("physics");
    expect(subjectId("Φυσική")).toBe("physics");
    expect(subjectId("физическое лицо")).toBeUndefined();
  });
});

it("reads a day with the time grown onto its year, on any paper", () => {
  expect(values(read(typed("CORNER STORE", "RECEIPT", "03.12.202608:15", "Milk 4,90", "TOTAL 4,90 EUR")).meta.fields).date).toBe("2026-12-03");
});

describe("papers nobody had looked at before", () => {
  it("reads the sum of a café that writes no kopecks, and asks", () => {
    const r = read(table(false, "Кафе «Пример»", "Предварительный счёт № 417", "Стол 5  Официант: Ольга", "Борщ | 1 | 320", "Чай чёрный | 2 | 300", "Итого: | 1160", "Скидка 10% | -116", "К оплате: | 1044", "05.12.2026 20:15"));
    expect(r.meta.fields.find((f) => f.key === "total")).toMatchObject({ value: 1044, needsReview: true });
  });

  it("knows the riyals of a Saudi receipt by the shop's tax number, and asks about money nobody names", () => {
    const slip = (...more: string[]) => read(table(true, "صيدلية المثال", ...more, "فاتورة ضريبية مبسطة", "التاريخ: 03/12/2026 18:20", "المجموع قبل الضريبة | 46.50", "ضريبة القيمة المضافة 15% | 6.98", "الإجمالي شامل الضريبة | 53.48")).meta.fields;
    expect(values(slip("الرقم الضريبي 300000000000003")).total).toBe("53.48 SAR");
    expect(slip().find((f) => f.key === "total")).toMatchObject({ value: 53.48, needsReview: true });
  });

  it("keeps the whole name of a telephone company, and takes the account and not the telephone for its number", () => {
    const bill = fieldsOf(table(false, "บริษัท โทรคมนาคมตัวอย่าง จำกัด (มหาชน)", "ใบแจ้งค่าใช้บริการ", "หมายเลขโทรศัพท์ 08-0000-0417", "เลขที่บัญชี 0004170088", "รอบบิล 01/11/2569 - 30/11/2569", "ยอดเงินที่ต้องชำระ | 533.93 บาท", "กรุณาชำระภายในวันที่ 20/12/2569"));
    expect(bill).toMatchObject({ institution: "บริษัท โทรคมนาคมตัวอย่าง จำกัด (มหาชน)", accountNumber: "0004170088" });
  });

  it("does not take the account money was sent to for the card it was paid with", () => {
    const sent = fieldsOf(typed("Чек по операции", "5 декабря 2026 18:42:10 (МСК)", "Перевод клиенту банка", "ФИО получателя", "Анна Павловна С.", "Счёт получателя", "**** 0417", "Сумма перевода", "2 500,00 ₽"));
    expect(sent).toMatchObject({ total: "2500 RUB", date: "2026-12-05" });
    expect(sent.cardLast4).toBeUndefined();
    expect(fieldsOf(typed("โอนเงินสำเร็จ", "5 ธ.ค. 69 18:42 น.", "ไปยัง", "น.ส. สมหญิง รักดี", "พร้อมเพย์ xxx-xxx-0088", "จำนวนเงิน 350.00 บาท")).cardLast4).toBeUndefined();
  });

  it("files the slip of a restaurant in Kuwait as a receipt, though it is called an invoice there", () => {
    const r = read(table(true, "مطعم المثال", "الكويت - السالمية", "فاتورة رقم 417", "التاريخ 05/12/2026 20:10", "مشاوي مشكلة | 6.500", "عصير | 1.250", "الإجمالي | 7.750 د.ك", "كي نت | 7.750", "شكرا لزيارتكم"));
    expect(r.classification.type).toBe("receipt");
    expect(values(r.meta.fields).total).toBe("7.75 KWD");
  });

  it("knows the dirham of Morocco by its name", () => {
    expect(fieldsOf(table(true, "البنك النموذجي", "كشف الحساب", "من 01/11/2026 إلى 30/11/2026", "الرصيد السابق | 4.210,50", "الرصيد الجديد | 5.830,25", "درهم مغربي")).closingBalance).toBe("5830.25 MAD");
  });

  it("finds the child on a birth certificate, which has no title for the name", () => {
    expect(fieldsOf(typed("РОССИЙСКАЯ ФЕДЕРАЦИЯ", "СВИДЕТЕЛЬСТВО О РОЖДЕНИИ", "Орлова", "Дарья Петровна", "родилась 14.03.2019", "место рождения г. Примерск", "Отец Орлов Пётр Андреевич", "Мать Орлова Анна Сергеевна", "Дата выдачи 20.03.2019"))).toMatchObject({ holder: "Орлова Дарья Петровна", date: "2019-03-20" });
    expect(fieldsOf(typed("कार्यालय तहसीलदार, नमूनापुर", "आय प्रमाण पत्र", "प्रमाणित किया जाता है कि श्री रमेश कुमार पुत्र श्री सुरेश कुमार निवासी नमूनापुर की वार्षिक आय ₹1,80,000 है।", "जारी करने की तिथि: 02/12/2026")).holder).toBe("रमेश कुमार");
  });

  it("finds the two ends of a lease on lines of their own, in boxes, and below their titles", () => {
    const [start, end] = ["2026-12-01", "2027-11-30"];
    const leases: [boolean, ...string[]][] = [
      [false, "ДОГОВОР АРЕНДЫ КВАРТИРЫ", "Арендодатель: Орлов Дмитрий Павлович", "Дата начала аренды: 01.12.2026", "Дата окончания аренды: 30.11.2027", "Арендная плата: 45 000 руб. в месяц"],
      [false, "ДОГОВОР АРЕНДЫ КВАРТИРЫ", "Арендодатель | Орлов Дмитрий Павлович", "Начало аренды | 01.12.2026 | Окончание аренды | 30.11.2027", "Арендная плата в месяц | 45 000 руб."],
      [false, "ДОГОВОР АРЕНДЫ", "Арендодатель: ООО «Пример»", "Дата начала | Дата окончания | Арендная плата", "01.12.2026 | 30.11.2027 | 45 000 руб."],
      [false, "ДОГОВІР ОРЕНДИ КВАРТИРИ", "Орендодавець: Коваль Олена Петрівна", "Початок оренди: 01.12.2026", "Закінчення оренди: 30.11.2027", "Орендна плата: 15 000 грн на місяць"],
      [false, "ДОГОВОР ЗА НАЕМ", "Наемодател: Иван Петров", "Начална дата: 01.12.2026", "Крайна дата: 30.11.2027", "Месечен наем: 400 €"],
      [false, "ΜΙΣΘΩΤΗΡΙΟ ΣΥΜΒΟΛΑΙΟ", "Εκμισθωτής | Παπαδόπουλος Γεώργιος", "Έναρξη μίσθωσης | 01/12/2026", "Λήξη μίσθωσης | 30/11/2027", "Μηνιαίο μίσθωμα | 450,00 €"],
      [true, "عقد إيجار سكني", "المؤجر: خالد حسن إبراهيم", "تاريخ بداية الإيجار: 2026-12-01", "تاريخ نهاية الإيجار: 2027-11-30", "الأجرة الشهرية: 2,500.00 ر.س"],
      [true, "اجاره نامه مسکونی", "موجر: حسین رضایی", "تاریخ شروع: ۱۴۰۵/۰۹/۱۰", "تاریخ پایان: ۱۴۰۶/۰۹/۰۹", "اجاره ماهیانه: ۱۵۰,۰۰۰,۰۰۰ ریال"],
      [false, "किराया अनुबंध", "मकान मालिक | महेश गुप्ता", "प्रारंभ तिथि | 01/12/2026", "समाप्ति तिथि | 30/11/2027", "मासिक किराया | ₹ 12,000"],
      [false, "สัญญาเช่าบ้าน", "ผู้ให้เช่า | นายสมชาย ตัวอย่าง", "วันที่เริ่มเช่า | 1 ธันวาคม 2569", "วันที่สิ้นสุด | 30 พฤศจิกายน 2570", "ค่าเช่าต่อเดือน | 8,000 บาท"],
    ];
    for (const [rtl, ...rows] of leases) {
      const r = read(table(rtl, ...rows));
      expect({ type: r.classification.type, ...values(r.meta.fields) }, rows[0]).toMatchObject({ type: "lease", startDate: start, endDate: end });
      expect(r.meta.reminders.some((x) => x.kind === "contract_expiry"), rows[0]).toBe(true);
    }
  });

  it("does not end a lease with the day the tenant's card ends, and asks when the years do not fit", () => {
    const cards = ["بيانات المؤجر", "الاسم | خالد حسن إبراهيم", "رقم الهوية | 1000000417", "تاريخ الانتهاء | 2031-05-20", "بيانات المستأجر", "الاسم | سارة محمود علي", "رقم الهوية | 2000000417", "تاريخ الانتهاء | 2029-03-14"];
    const term = ["تاريخ بداية الإيجار | 2026-12-01", "تاريخ نهاية الإيجار | 2027-11-30"];
    for (const rows of [[...cards, ...term], [...term, ...cards], ["مدة العقد | 12 شهر", ...cards, term[0]!]]) expect(fieldsOf(table(true, "عقد إيجار سكني موحد", ...rows, "الأجرة السنوية | 30,000.00 ر.س"))).toMatchObject({ landlord: "خالد حسن إبراهيم", startDate: "2026-12-01", endDate: "2027-11-30", monthlyRent: "2500 SAR" });
    const wrong = read(table(false, "ДОГОВОР АРЕНДЫ", "Арендодатель: ООО «Пример»", "Срок аренды | 12 месяцев", "Начало аренды | 01.12.2026", "Окончание аренды | 30.11.2029", "Арендная плата | 45 000 руб."));
    expect(wrong.meta.fields.filter((f) => f.needsReview).map((f) => f.key)).toEqual(expect.arrayContaining(["startDate", "endDate"]));
    expect(fieldsOf(table(false, "ДОГОВОР АРЕНДЫ", "Арендодатель: ООО «Пример»", "Начало аренды | 01.12.2026", "Срок аренды | 11 месяцев", "Арендная плата | 45 000 руб."))).toMatchObject({ startDate: "2026-12-01", endDate: "2027-10-31" });
  });

  it("shares out a rent by the year whose word stands in front, and asks", () => {
    const rents: [boolean, number, ...string[]][] = [
      [false, 45000, "ДОГОВОР АРЕНДЫ", "Срок аренды: с 01.12.2026 по 30.11.2027", "Годовая арендная плата: 540 000 руб."],
      [false, 15000, "ДОГОВІР ОРЕНДИ", "Строк оренди: з 01.12.2026 до 30.11.2027", "Річна орендна плата: 180 000 грн"],
      [false, 450, "ΜΙΣΘΩΤΗΡΙΟ", "Διάρκεια: από 01/12/2026 έως 30/11/2029", "Ετήσιο μίσθωμα: 5.400,00 €"],
      [false, 10000, "किराया अनुबंध", "अवधि: 01/12/2026 से 31/10/2027 तक", "वार्षिक किराया: ₹ 1,20,000"],
      [true, 2500, "عقد إيجار سكني", "المؤجر: خالد حسن إبراهيم", "القيمة السنوية للإيجار: 30,000.00 ر.س"],
      [true, 10000000, "اجاره نامه", "موجر: حسین رضایی", "مبلغ سالانه اجاره: ۱۲۰,۰۰۰,۰۰۰ تومان"],
    ];
    for (const [rtl, rent, ...rows] of rents) expect(read(table(rtl, ...rows)).meta.fields.find((f) => f.key === "monthlyRent"), rows.at(-1)).toMatchObject({ value: rent, needsReview: true });
  });

  it("finds both sides and the price of a sale", () => {
    const sales: [boolean, string[], string, ...string[]][] = [
      [false, ["Орлов Пётр Андреевич", "Смирнова Анна Павловна"], "850000 RUB", "ДОГОВОР КУПЛИ-ПРОДАЖИ АВТОМОБИЛЯ", "Продавец: Орлов Пётр Андреевич", "Покупатель: Смирнова Анна Павловна", "Цена: 850 000 руб."],
      [false, ["Παπαδάκης Γεώργιος", "Αλεξίου Μαρία"], "6500 EUR", "ΙΔΙΩΤΙΚΟ ΣΥΜΦΩΝΗΤΙΚΟ ΑΓΟΡΑΠΩΛΗΣΙΑΣ ΑΥΤΟΚΙΝΗΤΟΥ", "ΣΤΟΙΧΕΙΑ ΠΩΛΗΤΗ", "Ονοματεπώνυμο | Παπαδάκης Γεώργιος", "ΣΤΟΙΧΕΙΑ ΑΓΟΡΑΣΤΗ", "Ονοματεπώνυμο | Αλεξίου Μαρία", "Τίμημα | 6.500,00 €"],
      [true, ["خالد حسن إبراهيم", "سارة محمود علي"], "42500 SAR", "عقد بيع سيارة", "بيانات البائع", "الاسم | خالد حسن إبراهيم", "بيانات المشتري", "الاسم | سارة محمود علي", "الثمن | 42,500.00 ر.س"],
      [false, ["महेश गुप्ता", "सुनीता वर्मा"], "215000 INR", "वाहन बिक्री अनुबंध", "विक्रेता: श्री महेश गुप्ता", "क्रेता: श्रीमती सुनीता वर्मा", "विक्रय मूल्य: ₹2,15,000"],
    ];
    for (const [rtl, parties, amount, ...rows] of sales) {
      const r = read(table(rtl, ...rows));
      expect({ type: r.classification.type, ...values(r.meta.fields) }, rows[0]).toMatchObject({ type: "contract", parties, amount });
    }
    expect(fieldsOf(typed("ДОГОВОР КУПЛИ-ПРОДАЖИ № 14-У", "Продавец: Орлов Пётр Андреевич")).title).toBe("Договор купли-продажи № 14-У");
  });

  it("finds the parties of a lease that is one sentence", () => {
    expect(fieldsOf(typed("किरायानामा", "यह किरायानामा आज दिनांक 25/11/2026 को श्री महेश गुप्ता (मकान मालिक) और श्री रमेश कुमार (किरायेदार) के बीच निष्पादित हुआ।", "मासिक किराया: ₹9,000")).landlord).toBe("महेश गुप्ता");
    expect(fieldsOf(typed("หนังสือสัญญาเช่าบ้าน", "ข้าพเจ้า นายประเสริฐ มั่งมี ซึ่งต่อไปนี้เรียกว่า ผู้ให้เช่า ฝ่ายหนึ่ง กับ นางสาวสมหญิง รักดี ซึ่งต่อไปนี้เรียกว่า ผู้เช่า อีกฝ่ายหนึ่ง", "ข้อ 2 ค่าเช่าเดือนละ 7,500 บาท")).landlord).toBe("นายประเสริฐ มั่งมี");
  });

  it("reads the days and the number of cards that part them with blanks or have no title for them", () => {
    expect(fieldsOf(typed("УКРАЇНА UKRAINE", "ПАСПОРТ ГРОМАДЯНИНА УКРАЇНИ IDENTITY CARD", "Прізвище/Surname", "ТКАЧЕНКО", "Ім'я/Name", "ІРИНА", "Дата народження/Date of birth 14 03 1990", "Дійсний до/Date of expiry 20 05 2031", "Документ №/Document No. 000000417"))).toMatchObject({ birthDate: "1990-03-14", expiryDate: "2031-05-20", idNumber: "000000417" });
    expect(fieldsOf(typed("РОССИЙСКАЯ ФЕДЕРАЦИЯ", "СТРАХОВОЕ СВИДЕТЕЛЬСТВО", "ОБЯЗАТЕЛЬНОГО ПЕНСИОННОГО СТРАХОВАНИЯ", "000-000-004 17", "Ф.И.О. ОРЛОВ ПЁТР АНДРЕЕВИЧ", "Дата и место рождения 14 МАРТА 1990 ГОДА", "Г. ПРИМЕРСК", "Пол мужской"))).toMatchObject({ idNumber: "000-000-004 17", birthDate: "1990-03-14" });
    expect(fieldsOf(typed("आयकर विभाग", "भारत सरकार GOVT. OF INDIA", "स्थायी लेखा संख्या कार्ड", "Permanent Account Number Card", "AAAAA0417A", "नाम / Name", "RAMESH KUMAR", "जन्म की तारीख / Date of Birth", "14/03/1990")).idNumber).toBe("AAAAA0417A");
  });

  it("does not call a letter after the one it goes to", () => {
    expect(fieldsOf(typed("Администрация г. Примерска", "Исх. № 417 от 02.12.2026", "Орлову П. А.", "Уважаемый Пётр Андреевич!", "На Ваше обращение от 20.11.2026 сообщаем, что ремонт дороги запланирован на май 2027 года.", "Глава администрации  Громова Г. С.")).title).toBe("Администрация г. Примерска");
  });

  it("files a fine as something to pay by a day, and names no driver as its institution", () => {
    const fines: [boolean, Record<string, unknown>, ...string[]][] = [
      [false, { amountDue: "1500 RUB", dueDate: "2027-02-01" }, "ПОСТАНОВЛЕНИЕ № 18810000000000000417", "по делу об административном правонарушении", "г. Примерск 03.12.2026", "Собственник транспортного средства Орлов Пётр Андреевич", "нарушение п. 10.2 ПДД РФ — превышение установленной скорости", "Назначить административный штраф в размере 1500 рублей", "Оплатить до 01.02.2027"],
      [false, { amountDue: "340 UAH", dueDate: "2026-12-23" }, "ПОСТАНОВА серія ААА № 0000417", "про накладення адміністративного стягнення", "03.12.2026", "Ткаченко Ігор Миколайович", "накласти штраф у розмірі 340 грн", "Штраф має бути сплачено не пізніше 23.12.2026"],
      [false, { amountDue: "150 EUR", dueDate: "2026-12-13", institution: "ΔΗΜΟΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ" }, "ΔΗΜΟΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ", "ΔΗΜΟΤΙΚΗ ΑΣΤΥΝΟΜΙΑ", "ΠΡΑΞΗ ΒΕΒΑΙΩΣΗΣ ΠΑΡΑΒΑΣΗΣ Αρ. 0000417", "Ημερομηνία παράβασης: 03/12/2026 ώρα 11:20", "Πρόστιμο: 150,00 €", "Πληρωτέο έως 13/12/2026"],
      [true, { amountDue: "150 EGP", dueDate: "2027-01-03", institution: "وزارة الداخلية" }, "وزارة الداخلية", "الإدارة العامة للمرور", "إخطار مخالفة مرورية رقم 0000417", "تاريخ المخالفة: 03/12/2026", "نوع المخالفة: تجاوز السرعة المقررة", "قيمة الغرامة: 150 جنيه", "يجب السداد قبل 03/01/2027"],
      [false, { amountDue: "1000 INR", dueDate: "2027-01-02" }, "यातायात पुलिस, नमूनापुर", "ई-चालान संख्या: 0000417", "दिनांक: 03/12/2026", "उल्लंघन: बिना हेलमेट वाहन चलाना", "जुर्माना राशि: ₹1,000", "भुगतान की अंतिम तिथि: 02/01/2027"],
      [false, { amountDue: "500 THB", dueDate: "2026-12-18" }, "สถานีตำรวจภูธรตัวอย่าง", "ใบสั่งเจ้าพนักงานจราจร", "วันที่กระทำผิด 3 ธันวาคม 2569 เวลา 11.20 น.", "ข้อหา ขับรถเร็วเกินอัตราที่กฎหมายกำหนด", "จำนวนค่าปรับ 500 บาท", "ชำระภายในวันที่ 18 ธันวาคม 2569"],
    ];
    for (const [rtl, fields, ...rows] of fines) {
      const r = read(table(rtl, ...rows));
      const got = values(r.meta.fields);
      expect({ type: r.classification.type, ...got }, rows[0]).toMatchObject({ type: "bill", ...fields });
      expect(got.institution, rows[0]).toBe("institution" in fields ? fields.institution : rows[0]!.startsWith("यातायात") || rows[0]!.startsWith("สถานี") ? rows[0] : undefined);
    }
  });

  it("knows the property tax of Greece", () => {
    const r = read(table(false, "ΑΝΕΞΑΡΤΗΤΗ ΑΡΧΗ ΔΗΜΟΣΙΩΝ ΕΣΟΔΩΝ", "ΕΝΙΑΙΟΣ ΦΟΡΟΣ ΙΔΙΟΚΤΗΣΙΑΣ ΑΚΙΝΗΤΩΝ (ΕΝ.Φ.Ι.Α.) ΕΤΟΥΣ 2026", "ΑΛΕΞΙΟΥ ΜΑΡΙΑ ΤΟΥ ΓΕΩΡΓΙΟΥ", "ΑΦΜ: 000000417", "ΠΟΣΟ ΠΛΗΡΩΜΗΣ | 312,40 €"));
    expect({ type: r.classification.type, ...values(r.meta.fields) }).toMatchObject({ type: "tax_form", amount: "312.4 EUR" });
  });

  it("calls a ticket a ticket, and dates it by the day one leaves", () => {
    const fields = fieldsOf(table(false, "ПОСАДОЧНИЙ ДОКУМЕНТ", "Прізвище, ім'я | Ткаченко Ірина", "Відправлення | Київ-Пас. | 14.12.2026 21:15", "Прибуття | Львів | 15.12.2026 06:40", "Вагон | 07 К | Місце | 017"));
    expect(fields).toMatchObject({ title: "ПОСАДОЧНИЙ ДОКУМЕНТ", date: "2026-12-14" });
  });

  it("finds the two ends of a policy in lines of their own", () => {
    expect(fieldsOf(typed("شرکت سهامی بیمه نمونه", "بیمه نامه شخص ثالث", "شماره بیمه نامه: ۱۴۰۵/۰۰۰۴۱۷", "بیمه گذار: رضا احمدی", "شروع: ۱۴۰۵/۰۹/۱۴", "انقضا: ۱۴۰۶/۰۹/۱۴", "حق بیمه: ۴۵,۰۰۰,۰۰۰ ریال"))).toMatchObject({ period: "2026-12-05/2027-12-05", renewalDate: "2027-12-05" });
  });

  it("files a bill for the internet from Morocco as a bill, not dated by what it is for", () => {
    const r = read(typed("شركة المثال للاتصالات", "فاتورة الأنترنيت FACTURE INTERNET", "رقم الزبون N° client 0000417", "الفترة Période 01/11/2026 - 30/11/2026", "المبلغ الواجب أداؤه Montant à payer 249,00 DH", "آخر أجل للأداء Date limite de paiement 20/12/2026"));
    expect({ type: r.classification.type, ...values(r.meta.fields) }).toMatchObject({ type: "bill", amountDue: "249 MAD", dueDate: "2026-12-20", period: "2026-11-01/2026-11-30" });
  });

  it("reads the name of a product that has no colon in front, and no title for the maker", () => {
    expect(fieldsOf(typed("ใบรับประกันสินค้า", "ชื่อสินค้า พัดลมตั้งพื้น 16 นิ้ว", "หมายเลขเครื่อง 0000417", "วันที่ซื้อ 5 ธันวาคม 2569", "ระยะเวลารับประกัน 3 ปี")).product).toBe("พัดลมตั้งพื้น 16 นิ้ว");
    expect(fieldsOf(typed("ΕΓΓΥΗΣΗ ΚΑΛΗΣ ΛΕΙΤΟΥΡΓΙΑΣ", "Προϊόν: Πλυντήριο ρούχων ΠΛ-7", "Ημερομηνία αγοράς: 05/12/2026", "Διάρκεια εγγύησης: 2 έτη")).brand).toBeUndefined();
  });

  it("knows the papers of a marriage, of a car, of a vaccination and of a post", () => {
    const kinds: [boolean, string, string, ...string[]][] = [
      [false, "other", "ДОВЕРЕННОСТЬ", "г. Примерск, пятое декабря две тысячи двадцать шестого года", "Я, Орлов Пётр Андреевич, 14.03.1990 года рождения, паспорт 0000 000417,", "настоящей доверенностью уполномочиваю Смирнову Анну Павловну получать почтовые отправления на моё имя."],
      [false, "certificate", "ΑΔΕΙΑ ΚΥΚΛΟΦΟΡΙΑΣ ΟΧΗΜΑΤΟΣ", "ΑΡΙΘΜΟΣ ΚΥΚΛΟΦΟΡΙΑΣ ΑΑΑ 0417", "ΗΜΕΡΟΜΗΝΙΑ ΠΡΩΤΗΣ ΑΔΕΙΑΣ 05/09/2018"],
      [true, "certificate", "وثيقة زواج", "الزوج | خالد حسن إبراهيم", "الزوجة | سارة محمود علي", "تاريخ عقد الزواج | 05/09/2020"],
      [true, "certificate", "رخصة سير مركبة", "رقم اللوحة | 0417", "المالك | خالد حسن إبراهيم", "تاريخ التسجيل | 05/12/2026"],
      [true, "certificate", "تعريف بالراتب", "التاريخ: 03/12/2026", "نفيدكم بأن السيد خالد حسن إبراهيم يعمل لدينا بوظيفة محاسب منذ 01/02/2020"],
      [false, "certificate", "ใบสำคัญการสมรส", "ทะเบียนที่ 417/2563", "ได้จดทะเบียนสมรสกันแล้ว เมื่อวันที่ 5 กันยายน 2563"],
    ];
    for (const [rtl, type, ...rows] of kinds) {
      const r = read(table(rtl, ...rows));
      expect(r.classification.type, rows[0]).toBe(type);
      expect(r.fileName, rows[0]).toContain(rows[0]);
    }
    expect(read(table(true, "وزارة الصحة", "شهادة تطعيم", "الاسم | سارة محمود علي", "اسم اللقاح | الإنفلونزا الموسمية", "تاريخ الجرعة | 03/12/2026")).classification.type).toBe("medical_record");
  });

  it("takes the name of a thing for nobody's name", () => {
    expect(fieldsOf(table(true, "مركز المثال للتدريب", "شهادة حضور", "الاسم | سارة محمود علي", "اسم الدورة | السلامة المهنية", "التاريخ | 03/12/2026")).holder).toBe("سارة محمود علي");
  });

  it("files a notice that a premium is due as a bill, with its day", () => {
    const r = read(typed("ใบแจ้งยอดชำระเบี้ยประกัน", "บริษัท ตัวอย่างประกันชีวิต จำกัด (มหาชน)", "เลขที่กรมธรรม์ 00000417", "วันครบกำหนดชำระ 5 มกราคม 2570", "จำนวนเงินที่ต้องชำระ 18,500.00 บาท"));
    expect({ type: r.classification.type, ...values(r.meta.fields) }).toMatchObject({ type: "bill", amountDue: "18500 THB", dueDate: "2027-01-05" });
  });

  it("files the slip of a till in the Gulf as a receipt, though it is headed tax invoice", () => {
    const till = ["سوبر ماركت المثال ذ.م.م EXAMPLE SUPERMARKET LLC", "TRN 100000000000417", "فاتورة ضريبية TAX INVOICE", "05/12/2026 18:42", "حليب Milk 1L | 6.50", "خبز Bread | 4.25", "المجموع Total AED | 10.75", "بطاقة Card | 10.75"];
    const r = read(table(true, ...till));
    expect({ type: r.classification.type, ...values(r.meta.fields) }).toMatchObject({ type: "receipt", total: "10.75 AED", paymentMethod: "Card" });
    expect(read(table(true, ...till.slice(0, 3), "العميل: شركة النموذج للتجارة", ...till.slice(3))).classification.type).toBe("invoice");
    expect(read(table(true, "مقهى المثال CAFE EXEMPLE", "05/12/2026 10:15", "قهوة Café | 2 | 24,00", "عصير Jus | 1 | 18,00", "المجموع TOTAL | 42,00 DH", "شكرا على زيارتكم Merci")).classification.type).toBe("receipt");
  });

  it("names a receipt after the numbered pharmacy, the agency and the doctor who gave it", () => {
    expect(fieldsOf(typed("АПТЕКА № 14", "КАССОВЫЙ ЧЕК", "Парацетамол 42.00", "Маска мед. 50.00", "ИТОГ 92.00", "05.12.26 18:42")).vendor).toBe("АПТЕКА № 14");
    expect(fieldsOf(typed("وكالة المثال للسفر والسياحة", "إيصال استلام رقم 417", "التاريخ: 05/12/2026", "مبلغ وقدره 1,850.00 ريال")).vendor).toBe("وكالة المثال للسفر والسياحة");
    expect(fieldsOf(typed("ΝΙΚΟΛΑΟΥ ΚΩΣΤΑΣ", "ΠΑΘΟΛΟΓΟΣ", "ΑΠΟΔΕΙΞΗ ΠΑΡΟΧΗΣ ΥΠΗΡΕΣΙΩΝ Νο 417", "Ημερομηνία 05/12/2026", "Σύνολο 50,00 €")).vendor).toBe("ΝΙΚΟΛΑΟΥ ΚΩΣΤΑΣ");
  });

  it("reads the number and the name of a health card, and takes no person for the insurer", () => {
    const fields = fieldsOf(typed("ПОЛИС ОБЯЗАТЕЛЬНОГО МЕДИЦИНСКОГО СТРАХОВАНИЯ", "0000 0000 0000 0417", "ОРЛОВ ПЁТР АНДРЕЕВИЧ", "Дата рождения 14.03.1990 Пол М"));
    expect(fields).toMatchObject({ memberId: "0000 0000 0000 0417", insured: "ОРЛОВ ПЁТР АНДРЕЕВИЧ" });
    expect(fields.insurer).toBeUndefined();
    expect(fieldsOf(table(true, "شركة المثال للتأمين", "بطاقة التأمين الصحي", "الاسم | سارة محمود علي", "رقم العضوية | 000417-01", "تاريخ الانتهاء | 30/11/2027"))).toMatchObject({ memberId: "000417-01", insured: "سارة محمود علي", validUntil: "2027-11-30" });
  });

  it("takes a slip to be paid by a day for a bill, and somebody's life for no business card", () => {
    const slip = read(typed("МБДОУ «Детский сад № 0 «Пример»»", "КВИТАНЦИЯ", "Оплата за содержание ребёнка в детском саду", "Период: декабрь 2026", "Сумма к оплате: 2 350,00 руб.", "Оплатить до 15.12.2026"));
    expect({ type: slip.classification.type, ...values(slip.meta.fields) }).toMatchObject({ type: "bill", amountDue: "2350 RUB", dueDate: "2026-12-15" });
    expect(read(typed("РЕЗЮМЕ", "Орлов Пётр Андреевич", "Телефон: +7 900 000-00-00", "E-mail: orlov@example.com", "Опыт работы", "ООО «Пример», инженер, 02.2020 — настоящее время")).classification.type).toBe("other");
  });

  it("dates a letter by the day it was written, not by the one it speaks of", () => {
    expect(fieldsOf(typed("ที่ ศธ 0000/417", "โรงเรียนตัวอย่างวิทยา", "3 ธันวาคม 2569", "เรื่อง ขอเชิญประชุมผู้ปกครอง", "เรียน ท่านผู้ปกครองนักเรียน", "ด้วยโรงเรียนกำหนดจัดประชุมผู้ปกครองในวันที่ 19 ธันวาคม 2569", "ขอแสดงความนับถือ")).date).toBe("2026-12-03");
    expect(fieldsOf(typed("Повідомлення", "Шановна Ірино Миколаївно!", "Повідомляємо, що з 01.03.2027 Вашу пенсію буде перераховано.", "03.12.2026", "З повагою, начальник управління О. Коваль")).sender).toBe("начальник управління О. Коваль");
  });

  it("keeps the word for a telephone in the name of a firm", () => {
    expect(withoutDetails("नमूना मोबाइल")).toBe("नमूना मोबाइल");
    expect(withoutDetails("नमूना स्टोर मोबाइल 00000 00417")).toBe("नमूना स्टोर");
  });

  it("keeps the point behind the last initial of a doctor", () => {
    expect(cleanName("Орлов Д. П")).toBe("Орлов Д. П.");
    expect(fieldsOf(typed("ГБУЗ «Городская больница № 0»", "ВЫПИСНОЙ ЭПИКРИЗ", "Пациент: Смирнова Анна Павловна", "Лечащий врач: Орлов Д. П.", "Дата: 03.12.2026")).physician).toBe("Орлов Д. П.");
  });
});

describe("signs a photo loses", () => {
  const parties = (...lines: string[]) => values(read(typed(...lines)).meta.fields).parties;

  it("reads who signs without the colon behind the part", () => {
    expect(parties("عقد عمل محدد المدة", "إنه في يوم الثلاثاء الموافق 01/12/2026 تم الاتفاق بين كل من", "الطرف الأول (صاحب العمل) شركة المثال للخدمات اللوجستية ذ.م.م، ومقرها دبي", "الطرف الثاني (العامل) السيدة/ ليلى حسن إبراهيم، الجنسية مصرية", "البند الأول يعمل الطرف الثاني لدى الطرف الأول بوظيفة محاسبة.")).toEqual(["شركة المثال للخدمات اللوجستية ذ.م.م", "ليلى حسن إبراهيم"]);
    expect(parties("विक्रय अनुबंध पत्र", "यह अनुबंध आज दिनांक 02/12/2026 को निम्न पक्षों के बीच किया गया", "प्रथम पक्ष (विक्रेता) श्री महेश गुप्ता, निवासी 14, नमूना नगर, जयपुर", "द्वितीय पक्ष (क्रेता) श्रीमती सुनीता वर्मा, निवासी 7, आदर्श कॉलोनी, जयपुर", "1. प्रथम पक्ष अपनी कार द्वितीय पक्ष को बेचता है।")).toEqual(["महेश गुप्ता", "सुनीता वर्मा"]);
    expect(fieldsOf(typed("УГОВОР О ЗАКУПУ СТАНА", "Закуподавац Јелена Петровић", "Закупац Марко Николић", "Месечна закупнина износи 350 евра.")).landlord).toBe("Јелена Петровић");
  });

  it("takes no sentence and no part in the contract for a name", () => {
    expect(parties("ДОГОВІР ПІДРЯДУ", "ЗАМОВНИК ПРИЙНЯТИ Й ОПЛАТИТИ РОБОТУ", "ВИКОНАВЕЦЬ ВИКОНАТИ РОБОТУ В СТРОК")).toBeUndefined();
    expect(fieldsOf(typed("ΙΔΙΩΤΙΚΟ ΣΥΜΦΩΝΗΤΙΚΟ ΜΙΣΘΩΣΗΣ ΚΑΤΟΙΚΙΑΣ", "Στην Πάτρα σήμερα, 20 Ιανουαρίου 2027, μεταξύ των υπογεγραμμένων:", "α) του Γεωργίου Παπαδάκη του Νικολάου, κατοίκου Πάτρας, που στο εξής θα καλείται εκμισθωτής, και", "β) της Μαρίας Αλεξίου του Ιωάννη, που στο εξής θα καλείται μισθώτρια, συμφωνήθηκαν τα εξής:", "1. Ο εκμισθωτής εκμισθώνει στη μισθώτρια διαμέρισμα.")).landlord).toBe("Γεωργίου Παπαδάκη");
  });

  it("parts the word in front of a firm from its name", () => {
    expect(fieldsOf(table(false, "КВИТАНЦИЯ НА ОПЛАТУ КОММУНАЛЬНЫХ УСЛУГ", "Исполнитель ООО «УК Примерный дом»", "Лицевой счёт | 0004417088", "Период | ноябрь 2026", "Итого к оплате | 4 812,46 руб.")).institution).toBe("ООО «УК Примерный дом»");
  });

  it("does not take the name of the father for that of the child", () => {
    const born = table(false, "ΔΗΜΟΣ ΠΑΡΑΔΕΙΓΜΑΤΟΣ", "ΠΙΣΤΟΠΟΙΗΤΙΚΟ ΓΕΝΝΗΣΗΣ", "ΕΠΩΝΥΜΟ | ΑΛΕΞΙΟΥ", "ΟΝΟΜΑ | ΝΙΚΟΛΑΟΣ", "ΟΝΟΜΑ ΠΑΤΡΟΣ | ΓΕΩΡΓΙΟΣ", "ΟΝΟΜΑ ΜΗΤΡΟΣ | ΜΑΡΙΑ", "ΗΜΕΡΟΜΗΝΙΑ ΓΕΝΝΗΣΗΣ | 14/03/2019");
    expect(fieldsOf(born).holder).toMatch(/^(?:Νικολαος Αλεξιου|Αλεξιου Νικολαος)$/i);
  });

  it("knows the tenge in capitals and with an ending", () => {
    for (const text of ["180 000 ТЕҢГЕНІ ҚҰРАЙДЫ", "180 000 теңгені құрайды", "180 000 ТГ"]) expect(findMoney(text, { text }).map((m) => m.currency), text).toEqual(["KZT"]);
  });
});

describe("words and their borders", () => {
  it("does not find a word inside another", () => {
    expect(has("счет", "Счётчик № 0417")).toBe(false);
    expect(has("счет", "СЧЁТ № 417")).toBe(true);
    expect(has("чек", "человек")).toBe(false);
    expect(has("итог*", "Итого:")).toBe(true);
    expect(has("ποσό", "ποσότητα")).toBe(false);
    expect(has("बिल", "बिल्डिंग")).toBe(false);
    expect(has("बिल", "बिजली बिल")).toBe(true);
  });

  it("finds Arabic words with whatever has grown onto them", () => {
    for (const text of ["المجموع", "والمجموع", "بالمجموع", "للمجموع", "ا لمجموع", "المَجْمُوع"]) expect(has("مجموع", text), text).toBe(true);
    expect(has("مجموع", "مجموعة")).toBe(false);
  });

  it("finds Thai words in a line without spaces", () => {
    expect(has("ใบเสร็จรับเงิน", "ต้นฉบับใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ")).toBe(true);
    // The tone marks and ข/ช, ด/ต are what a photo loses first.
    expect(has("เลขที่ใบเสร็จ", "เลชทีใบเสรจ 0417")).toBe(true);
  });

  it("reads capitals that look alike in two alphabets", () => {
    // Every Latin letter of the first has a twin, those of the others have not.
    expect(ownLetters("cymma к оплате", "cyrl")).toBe("сумма к оплате");
    expect(ownLetters("metphta", "grek")).toBe("μετρητα");
    // "ГОТІВКА" came back as "TOTIBKA": Г and Т look alike, too.
    expect(words("готівка").test(bareText(ownLetters("totibka", "cyrl")))).toBe(true);
    expect(ownLetters("visa mir", "cyrl")).toBe("visa mir");
    expect(ownLetters("total", "grek")).toBe("total");
    expect(withOwnLetters("H. B. Громова")).toBe("Н. В. Громова");
    expect(withOwnLetters("ООО «Coffee Lab»")).toBe("ООО «Coffee Lab»");
    // Ξ comes back as the Chinese three, З as a z or a 3; neither has a twin, but the rest of the word tells.
    expect(withOwnLetters("ΝΙΚΟΛΑΟΣ AΛE三IOY")).toBe("ΝΙΚΟΛΑΟΣ ΑΛΕΞΙΟΥ");
    expect(ownLetters("беz", "cyrl")).toBe("без");
  });

  it("knows titles, names and what stands behind a name", () => {
    expect(isPaperTitle("Счёт на оплату № 417")).toBe(true);
    expect(isPaperTitle("ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ")).toBe(true);
    expect(isPaperTitle("ООО «Чек»")).toBe(false);
    expect(isPersonName("Иванова Мария Петровна")).toBe(true);
    expect(isPersonName("ул. Образцовая")).toBe(false);
    expect(isPersonName("นางสาวสมหญิง ใจดี")).toBe(true);
    expect(cleanName("ООО «Образец», ИНН 0000000417, г. Примерск")).toBe("ООО «Образец»");
    expect(cleanName("Белова Елена Николаевна ____________")).toBe("Белова Елена Николаевна");
    // The blank in front of a quotation mark is lost easily, and one of the pair as well.
    expect(cleanName("ПРАТ«Зразок»")).toBe("ПРАТ «Зразок»");
    expect(cleanName("ΥΠΟΔΕΙΓΜΑ ΜΕΤΑΦΟΡΕΣ Α.Ε.»")).toBe("ΥΠΟΔΕΙΓΜΑ ΜΕΤΑΦΟΡΕΣ Α.Ε.");
    // Residents have a club; a resident has an address.
    expect(cleanName("आदर्श अपार्टमेंट निवासी समिति")).toBe("आदर्श अपार्टमेंट निवासी समिति");
    expect(cleanName("श्री महेश चंद्र गुप्ता निवासी 3, नेहरू मार्ग")).toBe("श्री महेश चंद्र गुप्ता");
  });

  it("takes a paper for one of a script by its letters, not by a sign in it", () => {
    expect(writingOf("Hemoglobin 13.2 g/dl, Fe 41 µg/l, Ω")).toEqual({});
    expect(writingOf("Рахунок за спожиту електричну енергію, діє до сплати").tongue).toBe("uk");
    expect(writingOf("Счёт за потреблённую электроэнергию").tongue).toBe("ru");
    expect(writingOf("فاکتور فروش کالا و خدمات گاز، پرداخت نقدی").tongue).toBe("fa");
  });
});

describe("digits and calendars", () => {
  const day = (text: string, calendar?: "solar" | "buddhist") => findDates(westernDigits(text), { now, order: "DMY", ...(calendar ? { calendar } : {}) }).map((d) => d.iso);

  it("reads the digits of all scripts and keeps the length", () => {
    for (const [own, western] of [["١٬٢٣٤٫٥٠", "1,234.50"], ["۱۴۰۵/۰۹/۱۴", "1405/09/14"], ["१,२०,०००", "1,20,000"], ["๒๕๖๙", "2569"], ["12،50", "12,50"], ["الاسم، العنوان", "الاسم، العنوان"]] as const) {
      expect(westernDigits(own)).toBe(western);
      expect(westernDigits(own)).toHaveLength(own.length);
    }
  });

  it("knows the months of these languages in the form they stand in", () => {
    for (const text of ["5 декабря 2026 г.", "«05» декабря 2026 г.", "5 грудня 2026 року", "5 Δεκεμβρίου 2026", "٥ ديسمبر ٢٠٢٦", "5 دجنبر 2026", "5 दिसंबर 2026", "5 ธันวาคม 2569", "5 ธ.ค. 69", "๕ ธ.ค. ๒๕๖๙", "05.12.2026", "05/12/2569"]) {
      expect(day(text, /[\u0e00-\u0e7f]|69$/.test(text) ? "buddhist" : undefined), text).toEqual(["2026-12-05"]);
    }
  });

  it("turns Persian years into ours, leap years as well", () => {
    expect(day("۱۴۰۵/۰۹/۱۴", "solar")).toEqual(["2026-12-05"]);
    expect(day("۱۴ آذر ۱۴۰۵", "solar")).toEqual(["2026-12-05"]);
    expect(day("۱۴۰۳/۱۲/۳۰", "solar")).toEqual(["2025-03-20"]);
    expect(day("۱۴۰۴/۰۱/۰۱", "solar")).toEqual(["2025-03-21"]);
  });

  it("leaves the Islamic year to the one beside it", () => {
    expect(day("١٤٤٨/٠٦/٢٥ هـ")).toEqual([]);
    expect(day("١٤٤٨/٠٦/٢٥ هـ الموافق ٢٠٢٦/١٢/٠٥ م")).toEqual(["2026-12-05"]);
  });
});

describe("money", () => {
  it.each([
    ["Итого к оплате: 1 331,40 руб.", 1331.4, "RUB"],
    ["ИТОГО =371.09 ₽", 371.09, "RUB"],
    ["До сплати 245,60 грн", 245.6, "UAH"],
    ["ΣΥΝΟΛΟ 12,20 €", 12.2, "EUR"],
    ["الإجمالي ٣٠٤٫٢٠ ج.م", 304.2, "EGP"],
    ["المبلغ المستحق 1,250.00 د.إ", 1250, "AED"],
    // The rial of Persia and the one of the Saudis: the letters گ and پ tell.
    ["مبلغ کل فاکتور گاز پرداختی ۸۵,۰۰۰,۰۰۰ ریال", 85000000, "IRR"],
    ["إجمالي الفاتورة ٥٢٫٥٠ ريال", 52.5, "SAR"],
    ["कुल राशि ₹1,20,000.00", 120000, "INR"],
    // A camera takes the sign for a letter.
    ["मासिक किराया र8,500 होगा", 8500, "INR"],
    ["ค่าเช่าเดือนละ 6,500 บาท", 6500, "THB"],
  ])("%s", (text, amount, currency) => {
    const said = findMoney(westernDigits(text), { text: westernDigits(text) });
    expect(said.map((m) => [m.amount, m.currency])).toContainEqual([amount, currency]);
  });

  it.each([["المبلغ (درهم)", "AED"], ["القيمة بالريال", "SAR"], ["فقط ثلاثة آلاف ومئتا جنيه لا غير", "EGP"], ["المبلغ", "USD"]])("takes the money of an Arabic paper from the title of a column or the amount in words: %s", (title, currency) => {
    const r = read(table(true, "فاتورة", "مؤسسة النخيل للمقاولات", "رقم الفاتورة: 1188", "التاريخ: 01/12/2026", `البيان | ${title}`, "أعمال دهان | 3,200.00", "المبلغ الإجمالي | 3,200.00"));
    expect(values(r.meta.fields).amount).toBe(`3200 ${currency}`);
    // Two countries pay in dirhams and four in riyals; pounds are Egyptian.
    expect(!!r.meta.fields.find((f) => f.key === "amount")!.needsReview).toBe(currency !== "EGP");
  });
});

describe("search", () => {
  const found = (hay: string, needle: string) => findWord(searchFold(hay), searchFold(needle)).map(([a, b]) => hay.slice(a, b));

  it("finds words however they are written", () => {
    expect(found("СЧЁТ на оплату, пересчет", "счет")).toEqual(["СЧЁТ"]);
    expect(found("ΤΙΜΟΛΌΓΙΟ Πώλησης", "τιμολογιο")).toEqual(["ΤΙΜΟΛΌΓΙΟ"]);
    expect(found("ΛΟΓΑΡΙΑΣΜΟΣ", "λογαριασμός")).toEqual(["ΛΟΓΑΡΙΑΣΜΟΣ"]);
    expect(found("الْفَاتُورَةُ رقم", "فاتوره")).toEqual(["الْفَاتُورَةُ"]);
    expect(found("إيصال، أحمد", "ايصال")).toEqual(["إيصال"]);
    expect(found("علي الرضا", "على")).toEqual(["علي"]);
    expect(found("फ़रवरी २०२७", "फरवरी")).toEqual(["फ़रवरी"]);
    expect(found("ใบเสร็จรับเงิน เงินสด", "เงิน")).toEqual(["เงิน", "เงิน"]);
    expect(found("تاريخ ٢٠٢٦/١٢/٠٥ و ۲۰۲۶", "2026")).toEqual(["٢٠٢٦", "۲۰۲۶"]);
  });

  it("finds an Arabic word with and without its article", () => {
    expect(found("إجمالي الفاتورة والفاتورة وللفاتورة", "فاتورة")).toEqual(["الفاتورة", "والفاتورة", "وللفاتورة"]);
    expect(found("فاتورة رقم ٤١٧", "الفاتورة")).toEqual(["فاتورة"]);
    expect(tokenize("والفاتورة للكهرباء")).toEqual(tokenize("فاتورة كهرباء"));
  });

  it("knows all ways to write a character", () => {
    for (const [c, all] of [["ا", "أإآ"], ["ي", "ىی"], ["ه", "ة"], ["ك", "ک"], ["2", "٢۲२๒"], ["е", "ёЁЕ"], ["г", "ґҐ"], ["σ", "ςΣ"], ["α", "ἀά"]] as const) for (const x of all) expect(searchVariants(c), `${c} for ${x}`).toContain(x);
  });

  it("finds documents by a part of a Thai line, by an Arabic word and by the year", () => {
    const doc = (id: string, title: string, text: string): IndexedDocument => ({ id, title, type: "receipt", folder: "x", tags: [], fields: [], pages: [{ page: 1, text }] }) as unknown as IndexedDocument;
    const index = new SearchIndex();
    index.add(doc("th", "ใบเสร็จ", "ใบเสร็จรับเงิน ร้านตัวอย่าง ๕ ธันวาคม ๒๕๖๙"));
    index.add(doc("ar", "إيصال", "شركة المثال للكهرباء ٢٠٢٦/١٢/٠٥"));
    index.add(doc("ru", "Чек", "ООО «РОМАШКА» КАССОВЫЙ ЧЕК"));
    const ids = (q: string) => index.search(q).map((h) => h.id);
    expect(ids("ตัวอย่าง")).toEqual(["th"]);
    expect(ids("2569")).toEqual(["th"]);
    expect(ids("كهرباء")).toEqual(["ar"]);
    expect(ids("2026")).toEqual(["ar"]);
    expect(ids("ромашка")).toEqual(["ru"]);
    expect(ids('"кассовый чек"')).toEqual(["ru"]);
  });
});

describe("forms of clinics, banks and schools", () => {
  const blank = ["姓名", "性別", "出生日期　　年　月　日", "身分證字號", "地址", "電話", "緊急聯絡人", "過敏藥物", "簽名　　　　　　日期"];

  it("files an empty one as a form", () => {
    expect(read(typed("晴光診所　初診病歷表", ...blank), "zh-Hant").classification.type).toBe("form");
  });

  it("keeps a filled one, and the clinic without the title behind it", () => {
    const r = read(typed("晴光診所　初診病歷表", "姓名：林怡君　性別：女　生日：1988-08-09", "主訴：咳嗽三天", "診斷：急性上呼吸道感染", "處方：止咳藥　三日份", "醫師：陳志明", "看診日期：2026-12-03"), "zh-Hant");
    expect(r.classification.type).toBe("medical_record");
    expect(values(r.meta.fields).institution).toBe("晴光診所");
    for (const title of ["初診病歷表", "病患基本資料表", "掛號單"]) expect(withoutPaperTitle(`晴光診所${title}`)).toBe("晴光診所");
  });
});

describe("hiding personal data", () => {
  const hidden = (pages: OcrPage[], names: string[] = []) => {
    const out: Partial<Record<PrivateKind, string[]>> = {};
    for (const m of detectPrivate(pages, { now, region: "intl-us", names })) (out[m.kind] ??= []).push(m.text);
    return out;
  };

  it("reads a Russian passport and the paper of a doctor", () => {
    expect(hidden(typed("РОССИЙСКАЯ ФЕДЕРАЦИЯ", "ПАСПОРТ", "Фамилия ИВАНОВА", "Имя МАРИЯ", "Отчество ПЕТРОВНА", "Дата рождения 09.08.1988", "Место рождения Г. ПРИМЕРСК", "00 00 004417"))).toEqual({
      name: ["ИВАНОВА", "МАРИЯ", "ПЕТРОВНА"],
      birth_date: ["09.08.1988"],
      id_number: ["00 00 004417"],
    });
    expect(hidden(typed("ГБУЗ «Городская поликлиника № 0»", "000000, г. Примерск, ул. Больничная, д. 2, тел. 8 (000) 000-45-67", "СПРАВКА", "Пациент: Иванова Мария Петровна, 09.08.1988 г. р.", "СНИЛС 000-000-000 00", "Карта № 44170", "Врач: Белова Е. Н."))).toEqual({
      address: ["000000, г. Примерск, ул. Больничная, д. 2"],
      phone: ["8 (000) 000-45-67"],
      name: ["Иванова Мария Петровна", "Белова Е. Н."],
      birth_date: ["09.08.1988"],
      id_number: ["000-000-000 00", "44170"],
    });
  });

  it("finds people in a sentence, whatever case they stand in, and where they live, over two lines too", () => {
    expect(
      hidden(
        typed(
          "ДОГОВОР АРЕНДЫ КВАРТИРЫ",
          "г. Примерск 15 января 2027 г.",
          "ООО «Северный ветер» в лице генерального директора Смирнова Олега Игоревича, и гражданка Орлова Дарья Сергеевна, проживающая по адресу: г. Примерск, ул. Садовая, д. 8,",
          "кв. 41, заключили договор о сдаче квартиры общей площадью 54,3 м² на срок до 31.12.2027 г.",
          "Арендодатель ____________ Смирнов О. И.",
        ),
      ),
    ).toEqual({ name: ["Смирнова Олега Игоревича", "Орлова Дарья Сергеевна", "Смирнов О. И."], address: ["г. Примерск, ул. Садовая, д. 8", "кв. 41"] });
    expect(hidden(typed("ΙΔΙΩΤΙΚΟ ΣΥΜΦΩΝΗΤΙΚΟ ΜΙΣΘΩΣΗΣ ΚΑΤΟΙΚΙΑΣ", "α) του Γεωργίου Παπαδάκη του Νικολάου, που στο εξής θα καλείται «εκμισθωτής»,", "διαμέρισμα 65 τ.μ. που βρίσκεται στην οδό Ελιάς 14, 000 00", "Πάτρα."))).toEqual({ name: ["Γεωργίου Παπαδάκη του Νικολάου"], address: ["οδό Ελιάς 14, 000 00", "Πάτρα."] });
    expect(hidden(typed("اجاره‌نامه", "موجر: رضا احمدی فرزند حسن، ساکن تهران، خیابان بهار، پلاک ۷")).name).toEqual(["رضا احمدی فرزند حسن"]);
  });

  it("finds both halves of a card, also when one of them was read badly", () => {
    expect(hidden(typed("ПАСПОРТ ГРОМАДЯНИНА УКРАЇНИ", "Прізвище/Surname", "БОНДАР", "BONDAR", "I'/Name", "ОЛЕНА", "OLENA", "Дата народження/Date of birth", "09 08 1988", "Документ №/Document No.", "000004417"))).toEqual({
      name: ["БОНДАР", "BONDAR", "ОЛЕНА", "OLENA"],
      birth_date: ["09 08 1988"],
      id_number: ["000004417"],
    });
    expect(hidden(typed("भारत सरकार Government of India", "रमेश कुमार शर्मा", "Ramesh Kumar Sharma जन्म तिथि / DOB: 09/08/1988 पुरुष / MALE", "0000 1111 0417"), ["रमेश कुमार शर्मा"])).toEqual({
      name: ["रमेश कुमार शर्मा", "Ramesh Kumar Sharma"],
      birth_date: ["09/08/1988"],
      id_number: ["0000 1111 0417"],
    });
    expect(hidden(typed("บัตรประจำตัวประชาชน Thai National ID Card", "เลขประจำตัวประชาชน 0 0000 00004 41 7", "ชื่อตัวและชื่อสกุล น.ส. สมหญิง ใจดี", "Name Miss Somying", "Last name Jaidee", "เกิดวันที่ 9 ส.ค. 2531", "ที่อยู่ 99/9 หมู่ที่ 4 ต.ตัวอย่าง อ.เมืองตัวอย่าง"))).toMatchObject({
      name: ["น.ส. สมหญิง ใจดี", "Miss Somying", "Jaidee"],
      id_number: ["0 0000 00004 41 7"],
      birth_date: ["9 ส.ค. 2531"],
    });
  });

  it("reads Arabic bills, whose values stand to the left of their titles, and digits of every kind", () => {
    const bill = table(true, "شركة المثال لتوزيع الكهرباء", "فاتورة كهرباء", "اسم المشترك: | أحمد محمود السيد", "العنوان: | ٧ شارع الزهور، الجيزة", "رقم الحساب: | ٠٤١٧٠٠٨٨٠٠١", "المبلغ المستحق: | ٤٢٣٫٥٠ جنيه");
    expect(hidden(bill)).toEqual({ name: ["أحمد محمود السيد"], address: ["٧ شارع الزهور، الجيزة"], bank_account: ["٠٤١٧٠٠٨٨٠٠١"] });
    expect(hidden(typed("بطاقة تحقيق الشخصية", "أحمد", "محمود السيد إبراهيم", "٧ شارع الزهور", "الدقي - الجيزة", "٢ ٨٨٠٨٠٩ ٠٠ ٠٤١٧ ٠"))).toMatchObject({ address: ["٧ شارع الزهور", "الدقي - الجيزة"], id_number: ["٢ ٨٨٠٨٠٩ ٠٠ ٠٤١٧ ٠"] });
  });

  it("knows the numbered lines of a driving licence", () => {
    const licence = { name: ["ОРЛОВ", "ORLOV", "ПЁТР АНДРЕЕВИЧ", "PETR ANDREEVICH"], birth_date: ["14.03.1990"], id_number: ["00 00 000417"], address: ["ПРИМЕРСКАЯ ОБЛ."] };
    expect(hidden(typed("ВОДИТЕЛЬСКОЕ УДОСТОВЕРЕНИЕ RUS", "1.ОРЛОВ", "ORLOV", "2. ПЁТР АНДРЕЕВИЧ", "PETR ANDREEVICH", "3.14.03.1990 Г. ПРИМЕРСК", "4a) 05.06.2021\t4b) 05.06.2031", "5.00 00 000417", "8. ПРИМЕРСКАЯ ОБЛ.", "9. B, B1, M"))).toEqual(licence);
    expect(hidden(typed("FÜHRERSCHEIN BUNDESREPUBLIK DEUTSCHLAND", "1. MUSTER", "2. ERIKA", "3. 14.03.1990 BEISPIELSTADT", "4a. 05.06.2021", "5. B000000X417", "9. AM/B/L"))).toEqual({ name: ["MUSTER", "ERIKA"], birth_date: ["14.03.1990"], id_number: ["B000000X417"] });
  });

  it("leaves alone what belongs to nobody", () => {
    // The tax number of a shop, a year, the size of a flat, a unit price in capitals, "handed over by", the tax table of a receipt.
    expect(hidden(typed("ООО «Ромашка»", "ИНН 0000000000", "КАССОВЫЙ ЧЕК № 417", "05.12.2026 г. 14:32", "Молоко 80,00", "ИТОГ 80,00"))).toEqual({});
    expect(hidden(typed("СЧЁТ ЗА ЖИЛИЩНЫЕ УСЛУГИ", "Общая площадь: 54,3 м²", "Отопление 54,3 кв. м 2 150,00", "Вода, м3 12,5", "Итого 2 150,00 руб."))).toEqual({});
    expect(hidden(typed("РАЧУН ЗА ЕЛЕКТРИЧНУ ЕНЕРГИЈУ", "РАЧУН бр. 117/2026", "Ознака\tНазив\tСтопа\tПорез", "За уплату 2.144,86 дин."))).toEqual({});
    expect(hidden(typed("نموذج إقرار", "بناء على طلب المريض دون أدنى مسؤولية على المستشفى", "التاريخ: ٢٠٢٦/١٢/٠٥"))).toEqual({});
    expect(hidden(typed("ประกาศ", "ด้วยทางนิติบุคคลจะดำเนินการล้างถังเก็บน้ำของอาคารในวันเสาร์ที่ 19 ธันวาคม"))).toEqual({});
    // The fields of a document name its firm and its title as well.
    expect(hidden(typed("ООО «Ромашка»", "СЕРТИФИКАТ УЧАСТНИКА", "Благодарим за покупку в ООО «Ромашка»"), ["ООО «Ромашка»", "СЕРТИФИКАТ УЧАСТНИКА"])).toEqual({});
  });

  it("lists the people of a paper once, without what is told about them", () => {
    const names = (...lines: string[]): string[] => personNames(lines.join("\n"));
    expect(names("Орендодавець: Ткаченко Ігор Миколайович", "Орендар: Бондар Олена Василівна", "____________ Бондар О. В.")).toEqual(["Ткаченко Ігор Миколайович", "Бондар Олена Василівна", "Бондар О. В."]);
    expect(names("أولا: السيد / محمود السيد إبراهيم بطاقة رقم ٠٤١٧ (طرف أول مؤجر)", "ثانيا: السيدة / سارة أحمد حسن (طرف ثان مستأجر)")).toEqual(["محمود السيد إبراهيم", "سارة أحمد حسن"]);
    expect(names("موجر: رضا احمدی فرزند حسن، ساکن تهران", "مستأجر: زهرا کریمی فرزند علی")).toEqual(["رضا احمدی", "زهرا کریمی"]);
    expect(names("घरमालक: श्री राजेश विठ्ठल देशमुख, रा. 7, गांधी नगर")).toEqual(["श्री राजेश विठ्ठल देशमुख"]);
    expect(names("ผู้ให้เช่า: นายประเสริฐ มั่งมี อยู่บ้านเลขที่ 12 ถนนสมมติ")).toEqual(["นายประเสริฐ มั่งมี"]);
  });
});

it("makes its lists of words once, not for every paper", () => {
  const add = vi.spyOn(Book.prototype, "add");
  for (const f of SCRIPT_PAPERS) {
    const pages = asPages(f.lines);
    read(pages);
    detectPrivate(pages, { now });
  }
  // One made on the way throws away the index of all the others: a search for names once took 50 ms instead of 3.
  expect(add).not.toHaveBeenCalled();
  add.mockRestore();
});
