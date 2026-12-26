import { describe, expect, it } from "vitest";
import {
  defaultSensitivity,
  detectPii,
  findMrz,
  isValidCnResidentId,
  isValidIban,
  isValidTwNationalId,
  isValidUsSsn,
  luhnValid,
  maskValue,
  mrzCheckDigit,
  parseMrz,
} from "../src/index.ts";
import { NOW, PASSPORT, page } from "./fixtures.ts";

describe("MRZ (ICAO 9303)", () => {
  it("TD3 specimen", () => {
    const r = parseMrz(["P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C36UTO7408122F1204159ZE184226B<<<<<10"], { now: NOW })!;
    expect(r).toMatchObject({ format: "TD3", documentNumber: "L898902C3", issuingCountry: "UTO", nationality: "UTO", surname: "ERIKSSON", givenNames: "ANNA MARIA", birthDate: "1974-08-12", sex: "F", expiryDate: "2012-04-15", valid: true });
    expect(mrzCheckDigit("L898902C3")).toBe(6);
    expect(mrzCheckDigit("740812")).toBe(2);
    expect(mrzCheckDigit("120415")).toBe(9);
  });

  it("TD1 and TD2 specimens", () => {
    const td1 = parseMrz(["I<UTOD231458907<<<<<<<<<<<<<<<", "7408122F1204159UTO<<<<<<<<<<<6", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"], { now: NOW })!;
    expect(td1).toMatchObject({ format: "TD1", documentNumber: "D23145890", valid: true, birthDate: "1974-08-12" });
    const td2 = parseMrz(["I<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<", "D231458907UTO7408122F1204159<<<<<<<6"], { now: NOW })!;
    expect(td2).toMatchObject({ format: "TD2", documentNumber: "D23145890", valid: true });
  });

  it("repairs OCR noise («, O/0) using the check digits", () => {
    const r = parseMrz(["P«UTOERIKSSON««ANNA«MARIA««««««««««««««««««««", "L898902C36UTO74O8122F12O4159ZE184226B<<<<<1O"], { now: NOW })!;
    expect(r.valid).toBe(true);
    expect(r.birthDate).toBe("1974-08-12");
    expect(findMrz([page(PASSPORT)], { now: NOW })?.documentNumber).toBe("L898902C3");
    expect(parseMrz(["hello", "world"])).toBeNull();
  });
});

describe("national id checksums", () => {
  it("CN resident id (GB 11643, mod 11-2 with X)", () => {
    expect(isValidCnResidentId("11010519491231002X")).toBe(true);
    expect(isValidCnResidentId("110105194912310021")).toBe(false);
    expect(isValidCnResidentId("11010519491331002X")).toBe(false); // month 13
  });
  it("TW national id", () => {
    expect(isValidTwNationalId("A123456789")).toBe(true);
    expect(isValidTwNationalId("A123456788")).toBe(false);
  });
  it("US SSN invalid ranges", () => {
    expect(isValidUsSsn("111-22-3333")).toBe(true);
    for (const bad of ["000-12-3456", "666-12-3456", "912-12-3456", "111-00-3333", "111-22-0000", "078-05-1120"]) expect(isValidUsSsn(bad)).toBe(false);
  });
  it("Luhn and IBAN mod 97", () => {
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("DE89 3704 0044 0532 0130 01")).toBe(false);
    expect(isValidIban("GB82WEST12345698765432")).toBe(true);
  });
});

describe("detectPii", () => {
  it("finds validated identifiers and skips look-alikes", () => {
    const text = [
      "Name: Jane Doe  SSN: 111-22-3333",
      "Card 4111 1111 1111 1111 exp 12/28",
      "Not a card 4111 1111 1111 1112",
      "IBAN DE89 3704 0044 0532 0130 00",
      "身分證字號 A123456789  公民身份号码 11010519491231002X  bad 110105194912310021",
      "Email jane.doe@example.com  Phone (415) 555-0123",
    ].join("\n");
    const kinds = detectPii(text, { region: "intl-us" }).map((m) => `${m.kind}:${m.text}`);
    expect(kinds).toContain("us_ssn:111-22-3333");
    expect(kinds).toContain("credit_card:4111 1111 1111 1111");
    expect(kinds.some((k) => k.includes("1112"))).toBe(false);
    expect(kinds).toContain("iban:DE89 3704 0044 0532 0130 00");
    expect(kinds).toContain("tw_national_id:A123456789");
    expect(kinds).toContain("cn_resident_id:11010519491231002X");
    expect(kinds.some((k) => k.includes("110105194912310021"))).toBe(false);
    expect(kinds).toContain("email:jane.doe@example.com");
    expect(kinds.some((k) => k.startsWith("phone:"))).toBe(true);
    const m = detectPii(text)[0]!;
    expect(text.slice(m.start, m.end)).toBe(m.text);
  });

  it("reports page and box for OCR pages, and MRZ passport numbers", () => {
    const hits = detectPii([page("Patient: J. Doe\nSSN 111-22-3333\n"), page(PASSPORT, 2)], { region: "intl-us" });
    const ssn = hits.find((h) => h.kind === "us_ssn")!;
    expect(ssn.page).toBe(1);
    expect(ssn.box).toHaveLength(4);
    expect(hits.some((h) => h.kind === "passport_number" && h.text === "L898902C3" && h.page === 2)).toBe(true);
  });

  it("masking and default sensitivity", () => {
    expect(maskValue("A123456789")).toBe("•••••6789");
    expect(maskValue("1234")).toBe("••34");
    expect(defaultSensitivity("passport")).toBe("sensitive");
    expect(defaultSensitivity("receipt")).toBe("normal");
    expect(defaultSensitivity("receipt", true)).toBe("sensitive");
  });
});
