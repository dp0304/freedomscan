import type { ProfileCard } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { CARD_KEYS, displayValue, draftsOf, inOrder, maskedValue, needsConsent, newCard, parseCards, personsOf, textOf, valueOf as cardValue, withValues, wrongValue } from "../src/forms/profile.ts";
import { type BlankValue, changedFields, choiceValue, countBlanks, emptyValues, hasFields, heldBy, isFillable, isStarted, neighbour, newsFor, planCard, type SheetBlank, shownText, titleOf, twinsOf, typedValue } from "../src/forms/sheet.ts";
import { type FormBlank, readForm } from "../src/index.ts";

const blank = (name: string, label: string, more: Partial<SheetBlank> = {}): SheetBlank => ({ name, label, kind: "text", page: 1, ...more });

const NOW = "2026-12-24T12:00:00.000Z";
const MING: ProfileCard = withValues(newCard("self", "c1", NOW), [{ key: "fullName", value: "張小明" }, { key: "sex", value: "M" }, { key: "phone", value: "0912-345-678" }, { key: "birthDate", value: "1990-01-05" }], NOW);
const TW = { region: "TW", locale: "zh-Hant", today: "2026-12-24" } as const;

describe("the card on the form", () => {
  const form: SheetBlank[] = [
    blank("p1f0", "姓名"),
    blank("p1f1", "男", { kind: "checkbox", group: "g", question: "性別" }),
    blank("p1f2", "女", { kind: "checkbox", group: "g", question: "性別" }),
    blank("p1f3", "電話"),
    blank("p1f4", "職業"),
    blank("p1f5", "出生日期", { units: ["year", "month", "day"], hint: "民國" }),
    blank("p1f6", "簽名", { kind: "signature" }),
  ];
  const none = new Map<string, BlankValue>();

  it("fills what it knows and says what it lacks", () => {
    const plan = planCard(form, none, MING, TW);
    expect(plan.fills.map((f) => [f.blank.name, f.value])).toEqual([["p1f0", "張小明"], ["p1f1", true], ["p1f3", "0912-345-678"], ["p1f5", ["79", "1", "5"]]]);
    expect(plan.missing).toEqual(["occupation"]);
  });

  it("leaves alone what the user wrote or ticked", () => {
    const plan = planCard(form, new Map<string, BlankValue>([["p1f0", "張大明"], ["p1f2", true]]), MING, TW);
    expect(plan.fills.map((f) => f.blank.name)).toEqual(["p1f3", "p1f5"]);
  });

  it("counts a question once", () => {
    expect(countBlanks(form, none)).toEqual({ all: 6, filled: 0 });
    expect(countBlanks(form, new Map<string, BlankValue>([["p1f2", true], ["p1f0", "張"], ["p1f5", ["", "", ""]]]))).toEqual({ all: 6, filled: 2 });
  });

  it("goes from blank to blank, past the boxes", () => {
    expect(neighbour(form, "p1f0", 1)?.name).toBe("p1f3");
    expect(neighbour(form, "p1f3", -1)?.name).toBe("p1f0");
    expect(neighbour(form, "p1f2", 1)?.name).toBe("p1f3");
    expect(neighbour(form, "p1f6", 1)).toBeNull();
    expect(neighbour(form, null, 1)?.name).toBe("p1f0");
  });

  it("shows the parts of a date in one field, and takes them apart again", () => {
    const born = form[5]!;
    expect(shownText(["79", "1", "5"])).toBe("79/1/5");
    expect(typedValue(born, "79/1/5")).toEqual(["79", "1", "5"]);
    expect(typedValue(born, "民國 79 年 1 月")).toEqual(["民國", "79", "年"]);
    expect(shownText(typedValue(born, "79/1"))).toBe("79/1");
  });

  it("knows what was typed and is not on the card yet", () => {
    const typed = new Map<string, BlankValue>([["p1f0", "張小明"], ["p1f1", true], ["p1f4", "護理師"]]);
    expect(newsFor(form, typed, MING, TW).map((o) => [o.key, o.value])).toEqual([["occupation", "護理師"]]);
  });

  it("names a blank the way the form does", () => {
    expect(titleOf({ kind: "text", label: "姓名：" })).toBe("姓名");
    expect(titleOf({ kind: "checkbox", label: "男", question: "性別" })).toBe("性別：男");
    expect(titleOf({ kind: "text", section: "Emergency contact" })).toBe("Emergency contact");
    expect(choiceValue(form[5]!, { value: "79年1月5日", parts: ["79", "1", "5"] })).toEqual(["79", "1", "5"]);
    expect(readForm(form, TW)[0]!.asks).toBe("name");
  });
});

describe("data cards", () => {
  const field = (key: string, value: string, confidence = 0.95) => ({ key, value, confidence, source: "ocr" as const });
  const passport = { id: "d1", type: "passport" as const, capturedAt: "2026-11-02T08:00:00.000Z", meta: { fields: [field("name", "CHANG, HSIAO-MING"), field("birthDate", "1990-01-05"), field("passportNumber", "300123456"), field("expiryDate", "2031-05-01")] } };
  const card = { id: "d2", type: "id_card" as const, capturedAt: "2026-12-01T08:00:00.000Z", meta: { fields: [field("name", "張小明"), field("idNumber", "A123456789"), field("birthDate", "1990-01-05", 0.6), field("address", "臺北市大安區和平東路一段10號")] } };

  it("are made from the papers of a person, each value with its source", () => {
    const d = draftsOf([card, passport] as never);
    expect(Object.fromEntries(d.map((x) => [x.key, x.value]))).toMatchObject({ fullName: "張小明", latinName: "CHANG, HSIAO-MING", passportNumber: "300123456", idNumber: "A123456789", address: "臺北市大安區和平東路一段10號" });
    expect(d.find((x) => x.key === "idNumber")).toMatchObject({ documentId: "d2", date: "2026-12-01" });
    // The better reading of the two, from the passport.
    expect(d.find((x) => x.key === "birthDate")).toMatchObject({ documentId: "d1", confidence: 0.95 });
    expect(d.map((x) => x.key)).toEqual(CARD_KEYS.filter((k) => d.some((x) => x.key === k)));
  });

  it("puts the papers of one person together", () => {
    const child = { id: "d3", meta: { fields: [field("name", "張小華"), field("birthDate", "2018-03-04")] } };
    const licence = { id: "d4", meta: { fields: [field("name", "張 小明")] } };
    const all = personsOf([passport, child, card, licence] as never) as unknown as { name: string; papers: { id: string }[] }[];
    expect(all.map((p) => [p.name, p.papers.map((x) => x.id)])).toEqual([["張小明", ["d1", "d2", "d4"]], ["張小華", ["d3"]]]);
  });

  it("keep what was confirmed, once for each key, and lose what was emptied", () => {
    const a = withValues(newCard("spouse", "c2", NOW), draftsOf([card] as never), NOW);
    expect(a.displayName).toBe("張小明");
    expect(cardValue(a, "idNumber")).toMatchObject({ sensitive: true, sourceDocumentId: "d2", sourceDate: "2026-12-01", confirmedAt: NOW });
    const b = withValues(a, [{ key: "idNumber", value: "B123456780" }, { key: "address", value: " " }], NOW);
    expect(textOf(cardValue(b, "idNumber"))).toBe("B123456780");
    // Typed by hand: the paper it once came from says something else.
    expect(cardValue(b, "idNumber")?.sourceDocumentId).toBeUndefined();
    expect(cardValue(b, "address")).toBeUndefined();
  });

  it("ask separately before the first number in the edition for China", () => {
    const fresh = newCard("self", "c", NOW);
    expect(needsConsent("cn", fresh, ["fullName", "idNumber"])).toBe(true);
    expect(needsConsent("cn", fresh, ["fullName"])).toBe(false);
    expect(needsConsent("cn", { sensitiveConsentAt: NOW }, ["idNumber"])).toBe(false);
    expect(needsConsent("intl-us", fresh, ["idNumber"])).toBe(false);
  });

  it("show numbers masked and days, sexes and countries in words", () => {
    expect(maskedValue("idNumber", "A123456789")).toBe("•••••6789");
    expect(maskedValue("phone", "0912-345-678")).toBe("0912-345-678");
    const words = { date: (d: string) => `<${d}>`, sex: (s: "M" | "F") => (s === "M" ? "男" : "女"), country: (c: string) => (c === "TW" ? "臺灣" : null) };
    expect([displayValue("birthDate", "1990-01-05", words), displayValue("sex", "M", words), displayValue("nationality", "TWN", words), displayValue("nationality", "Atlantis", words)]).toEqual(["<1990-01-05>", "男", "臺灣", "Atlantis"]);
  });

  it("say what cannot be right", () => {
    expect([wrongValue("birthDate", "1990-01-05"), wrongValue("birthDate", "5.1.90"), wrongValue("email", "a@b"), wrongValue("email", "a@b.tw"), wrongValue("phone", "")]).toEqual([null, "date", "email", null, null]);
  });

  it("survive a damaged entry in their file", () => {
    const file = JSON.stringify({ v: 1, cards: [MING, { id: 3 }, null] });
    expect(parseCards(file)).toEqual([MING]);
    expect(parseCards(null)).toEqual([]);
    expect(inOrder([{ ...MING, id: "x", relation: "child" }, MING]).map((c) => c.relation)).toEqual(["self", "child"]);
  });
});

describe("the fields of a PDF", () => {
  const at = (page: number, box: [number, number, number, number], option?: string) => ({ page, box, ...(option ? { option } : {}) });
  const FIELDS: FormBlank[] = [
    { name: "f1_01", kind: "text", value: "Anna", places: [at(1, [0.2, 0.1, 0.5, 0.12]), at(2, [0.2, 0.05, 0.5, 0.07])] },
    { name: "f1_02", kind: "text", places: [at(1, [0.2, 0.2, 0.5, 0.22])] },
    { name: "c1", kind: "checkbox", value: true, places: [at(2, [0.1, 0.3, 0.12, 0.32])] },
    { name: "sex", kind: "radio", value: "F", options: ["M", "F"], places: [at(1, [0.2, 0.3, 0.22, 0.32], "M"), at(1, [0.3, 0.3, 0.32, 0.32], "F")] },
    { name: "country", kind: "dropdown", value: "", options: ["", "Taiwan", "Japan"], places: [at(1, [0.2, 0.4, 0.5, 0.42])] },
    { name: "no", kind: "text", value: "7", readOnly: true, places: [at(1, [0.7, 0.05, 0.9, 0.07])] },
    { name: "print", kind: "button", places: [at(1, [0.7, 0.9, 0.9, 0.95])] },
  ];
  const of = (name: string, field: string, more: Partial<SheetBlank> = {}) => blank(name, field, { field, ...more });
  const BLANKS = [
    of("p1x1", "f1_01"),
    of("p2x1-1", "f1_01", { page: 2, again: true }),
    of("p1x2", "f1_02"),
    of("p2x3", "c1", { page: 2, kind: "checkbox" }),
    of("p1x4", "sex", { kind: "checkbox", option: "M", group: "p1x4" }),
    of("p1x4-1", "sex", { kind: "checkbox", option: "F", group: "p1x4" }),
    of("p1x5", "country", { kind: "dropdown", options: ["", "Taiwan", "Japan"] }),
  ];
  const now = (changes: Record<string, BlankValue>) => (b: SheetBlank) => changes[b.name] ?? heldBy(b, FIELDS);

  it("makes a form of a file only when somebody can answer in it", () => {
    expect(isFillable(FIELDS)).toBe(true);
    expect(isFillable(FIELDS.filter((f) => f.kind === "button" || f.readOnly))).toBe(false);
    expect(isFillable([{ name: "a", kind: "text" }])).toBe(false);
  });

  it("are on their pages", () => {
    expect([1, 2, 3].map((n) => hasFields(FIELDS, n))).toEqual([true, true, false]);
  });

  it("start with what the file says", () => {
    expect(BLANKS.map((b) => heldBy(b, FIELDS))).toEqual(["Anna", "Anna", "", true, false, true, ""]);
    expect([1, 2, 3].map((n) => isStarted(FIELDS, n))).toEqual([true, true, false]);
    // What nobody may change stays in the picture and in its place.
    expect(isStarted(FIELDS.filter((f) => f.readOnly), 1)).toBe(false);
    expect(emptyValues(FIELDS)).toEqual({ f1_01: "", c1: false, sex: "" });
  });

  it("write only what is new, and draw only the pages that show it", () => {
    expect(changedFields(FIELDS, BLANKS, now({}))).toEqual({ values: {}, pages: [] });
    expect(changedFields(FIELDS, BLANKS, now({ p1x2: "Main St 5\nBerlin" }))).toEqual({ values: { f1_02: "Main St 5 Berlin" }, pages: [0] });
    expect(changedFields(FIELDS, BLANKS, now({ p1x1: "" }))).toEqual({ values: { f1_01: "" }, pages: [0, 1] });
    expect(changedFields(FIELDS, BLANKS, now({ p2x3: false, p1x4: true, "p1x4-1": false, p1x5: "Japan" }))).toEqual({ values: { c1: false, sex: "M", country: "Japan" }, pages: [0, 1] });
    // None of the two.
    expect(changedFields(FIELDS, BLANKS, now({ "p1x4-1": false })).values).toEqual({ sex: "" });
  });

  it("a signature in a field for text stays on the page", () => {
    expect(changedFields(FIELDS, BLANKS, now({ p1x2: true })).values).toEqual({});
  });

  it("every place of a field shows the same", () => {
    expect(twinsOf(BLANKS[0]!, BLANKS).map((b) => b.name)).toEqual(["p2x1-1"]);
    expect(twinsOf(BLANKS[1]!, BLANKS).map((b) => b.name)).toEqual(["p1x1"]);
    // The options of one question are no such places, and blanks on paper have none.
    expect(twinsOf(BLANKS[4]!, BLANKS)).toEqual([]);
    expect(twinsOf(blank("p1f1", "Name"), BLANKS)).toEqual([]);
    expect(countBlanks(BLANKS, new Map(BLANKS.map((b) => [b.name, heldBy(b, FIELDS)]))).all).toBe(5);
  });
});
