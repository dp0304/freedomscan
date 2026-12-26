import type { DocumentType, Field } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { cardOffers, fillFromCard, learnFromForm, type FormBlank, type FormCard } from "../src/forms/index.ts";
import { page } from "./fixtures.ts";

const fields = (o: Record<string, string>, confidence = 0.95): Field[] => Object.entries(o).map(([key, value]) => ({ key, value, confidence }));
const offers = (type: DocumentType, o: Record<string, string>, text?: string) => cardOffers({ type, fields: fields(o), ...(text ? { pages: [page(text)] } : {}) });
const plain = (list: ReturnType<typeof cardOffers>) => Object.fromEntries(list.map((x) => [x.key, x.value]));

/** An invented passport with check digits that are right. */
const TW_PASSPORT = `
護照 PASSPORT
姓名 Name
張小明
CHANG, HSIAO-MING
P<TWNCHANG<<HSIAO<MING<<<<<<<<<<<<<<<<<<<<<<
3012345673TWN9001058M3108204A123456789<<<<42
`;

describe("a card from the papers in the wallet", () => {
  it("takes both names of a passport from Taiwan", () => {
    const got = plain(offers("passport", { name: "張小明", passportNumber: "301234567", nationality: "TWN", birthDate: "1990-01-05", sex: "M", issueDate: "2021-08-20", expiryDate: "2031-08-20" }, TW_PASSPORT));
    expect(got).toEqual({ fullName: "張小明", familyName: "張", givenName: "小明", latinName: "CHANG, HSIAO-MING", birthDate: "1990-01-05", sex: "M", nationality: "TWN", passportNumber: "301234567", passportIssueDate: "2021-08-20", passportExpiry: "2031-08-20" });
  });

  it("knows which part of a name in Latin letters is the family's", () => {
    const got = plain(offers("passport", { name: "Anna Maria Eriksson", passportNumber: "L898902C3" }, "PASSPORT\nP<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10"));
    expect(got).toMatchObject({ fullName: "Anna Maria Eriksson", familyName: "Eriksson", givenName: "Anna Maria" });
  });

  it("takes number, address and nationality from an identity card", () => {
    const tw = offers("id_card", { name: "張小明", idNumber: "A123456789", birthDate: "1990-01-05", sex: "M", address: "臺北市大安區和平東路一段10號5樓" });
    expect(plain(tw)).toMatchObject({ idNumber: "A123456789", nationality: "TWN", address: "臺北市大安區和平東路一段10號5樓" });
    expect(tw.find((x) => x.key === "idNumber")!.sensitive).toBe(true);
    expect(tw.find((x) => x.key === "address")!.sensitive).toBe(false);
    expect(plain(offers("id_card", { name: "李华", idNumber: "11010519491231002X" }))).toMatchObject({ nationality: "CHN" });
    // A resident who is a citizen of another country: the card doesn't say of which.
    expect(plain(offers("id_card", { name: "Anna Miller", idNumber: "A800000014" }))).not.toHaveProperty("nationality");
  });

  it("takes the licence number, and nothing from other papers", () => {
    expect(plain(offers("drivers_license", { name: "Anna Miller", licenseNumber: "D123-4567-8901", expiryDate: "2029-11-03" }))).toMatchObject({ driversLicenseNumber: "D123-4567-8901", driversLicenseExpiry: "2029-11-03" });
    expect(offers("receipt", { name: "Anna Miller" })).toEqual([]);
  });

  it("a value that somebody confirmed is certain", () => {
    const [name] = cardOffers({ type: "id_card", fields: [{ key: "name", value: "Anna Miller", confidence: 0.4, confirmed: true }] });
    expect(name).toMatchObject({ key: "fullName", confidence: 1 });
  });
});

describe("what a form taught the card", () => {
  const blank = (label: string, more: Partial<FormBlank> = {}, y = 0): FormBlank => ({ name: label, label, kind: "text", page: 1, box: [0.3, 0.1 + y * 0.05, 0.9, 0.14 + y * 0.05], ...more });
  const learn = (labels: string[], typed: Record<string, string>, card: FormCard = { values: [] }, region = "TW") => plain(learnFromForm(labels.map((l, y) => blank(l, {}, y)), typed, card, { region, locale: region === "TW" ? "zh-Hant" : "en", today: "2026-12-24" }));

  it("keeps what is about the person", () => {
    expect(learn(["姓名", "出生日期", "手機號碼", "電子郵件", "職業"], { 姓名: "王大文", 出生日期: "民國79年1月5日", 手機號碼: "0912-345-678", 電子郵件: "wang@example.com", 職業: "教師" })).toEqual({ fullName: "王大文", birthDate: "1990-01-05", phone: "0912-345-678", email: "wang@example.com", occupation: "教師" });
  });

  it("tells the telephone at home from the one in the pocket", () => {
    expect(learn(["聯絡電話", "手機"], { 聯絡電話: "02-2700-1234", 手機: "0912-345-678" })).toEqual({ homePhone: "02-2700-1234", phone: "0912-345-678" });
    expect(learn(["電話"], { 電話: "0912-345-678" })).toEqual({ phone: "0912-345-678" });
  });

  it("takes no value that landed in the wrong blank", () => {
    expect(learn(["姓名", "職業", "身分證字號", "通訊地址"], { 姓名: "0912-345-678", 職業: "123", 身分證字號: "同上", 通訊地址: "—" })).toEqual({});
  });

  it("reads a date the way its blank is written", () => {
    expect(learn(["Date of birth (MM/DD/YYYY)"], { "Date of birth (MM/DD/YYYY)": "03/04/1990" }, undefined, "US")).toEqual({ birthDate: "1990-03-04" });
    expect(learn(["Date of birth (DD/MM/YYYY)"], { "Date of birth (DD/MM/YYYY)": "03/04/1990" }, undefined, "GB")).toEqual({ birthDate: "1990-04-03" });
  });

  it("puts a name in Latin letters beside the one in Chinese", () => {
    expect(learn(["Full name"], { "Full name": "Wang Ta-Wen" }, { values: [{ key: "fullName", value: "王大文" }] }, "GB")).toEqual({ latinName: "Wang Ta-Wen" });
  });

  it("makes one address of its parts", () => {
    expect(learn(["Street address", "City", "State", "ZIP code"], { "Street address": "2570 24th Street Apt 4", City: "Springfield", State: "IL", "ZIP code": "62704" }, undefined, "US")).toEqual({ address: "2570 24th Street Apt 4, Springfield, IL 62704" });
  });

  it("keeps nothing about somebody else, nothing that is known, nothing of the wrong shape", () => {
    expect(learn(["姓名", "緊急聯絡人姓名", "緊急聯絡人電話"], { 緊急聯絡人姓名: "李美美", 緊急聯絡人電話: "0987-654-321" })).toEqual({});
    expect(learn(["姓名", "電話"], { 姓名: "王小文", 電話: "無" }, { values: [{ key: "fullName", value: "王大文" }] })).toEqual({});
    expect(learn(["訂單編號", "備註"], { 訂單編號: "12345678", 備註: "請下午送" })).toEqual({});
  });

  it("what it keeps fills the next form", () => {
    const next = learn(["Name", "Date of birth", "Email"], { Name: "Anna Miller", "Date of birth": "11/03/1985", Email: "anna@example.com" }, undefined, "US");
    const card: FormCard = { values: Object.entries(next).map(([key, value]) => ({ key: key as never, value })) };
    expect(fillFromCard([blank("Full name"), blank("Date of birth (YYYY-MM-DD)", {}, 1), blank("E-mail", {}, 2)], card, { region: "US", locale: "en" }).map((x) => x.value)).toEqual(["Anna Miller", "1985-11-03", "anna@example.com"]);
  });
});
