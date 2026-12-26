import { describe, expect, it } from "vitest";
import { detectPii, detectPrivate, privateMayHide, personNames, type PrivateKind } from "../src/index.ts";
import { NOW, PASSPORT, page } from "./fixtures.ts";

const found = (text: string, o: Parameters<typeof detectPrivate>[1] = {}) => {
  const out: Partial<Record<PrivateKind, string[]>> = {};
  for (const m of detectPrivate([page(text)], { now: NOW, region: "intl-us", ...o })) (out[m.kind] ??= []).push(m.text);
  return out;
};

describe("detectPrivate", () => {
  it("reads an identity card, also when a digit of the number was misread", () => {
    const front = "姓名王曉明\n性别男民族汉\n出生1949年12月31日\n住址北京市东城区范例路12号\n3栋1202室\n公民身份号码 110105194912310021";
    expect(found(front)).toEqual({
      name: ["王曉明"],
      birth_date: ["1949年12月31日"],
      address: ["北京市东城区范例路12号", "3栋1202室"],
      cn_resident_id: ["110105194912310021"],
    });
    expect(detectPii(front, { now: NOW }).some((m) => m.kind === "cn_resident_id")).toBe(false);
    expect(found("姓名\t陳語彤\n出生\n年月日\t民國 89 年 1 月 1 日\n統一編號 A223456780\n住址 臺北市信義區範例路二段 123 號 4 樓之 1")).toMatchObject({
      name: ["陳語彤"],
      tw_national_id: ["A223456780"],
      address: ["臺北市信義區範例路二段 123 號 4 樓之 1"],
    });
  });

  it("knows labels that are set wide apart", () => {
    expect(found("姓\t名\t王曉明\n性\t别\t男\t民族\t汉\n出\t生\t1949年12月31日\n住\t址\t北京市东城区范例路12号\n3栋1202室")).toEqual({
      name: ["王曉明"],
      birth_date: ["1949年12月31日"],
      address: ["北京市东城区范例路12号", "3栋1202室"],
    });
  });

  it("takes the whole zone at the foot of a passport and what it says from the page above", () => {
    const hits = detectPrivate([page(`姓/Surname\n艾 ERIKSSON\n名/Given names\nANNA MARIA\nDate of birth\n12 AUG 1974\n${PASSPORT}`)], { now: NOW });
    const of = (k: PrivateKind) => hits.filter((h) => h.kind === k).map((h) => h.text);
    expect(of("mrz")).toHaveLength(2);
    expect(of("name")).toEqual(expect.arrayContaining(["ERIKSSON", "ANNA MARIA"]));
    expect(of("birth_date")).toContain("12 AUG 1974");
  });

  it("keeps numbers apart from the address before them", () => {
    expect(found("地址、电话：示例市样本路1号010-11112222")).toEqual({ address: ["示例市样本路1号"], phone: ["010-11112222"] });
    expect(found("地址：高雄市鼓山區測試街 5 號　聯絡電話：0912-345-678")).toEqual({ address: ["高雄市鼓山區測試街 5 號"], phone: ["0912-345-678"] });
  });

  it("knows addresses of other countries, over two lines too", () => {
    expect(found("Ship to\nJane Doe\n55 Placeholder Avenue, Apt 4\nSpringfield, TX 75001\nTotal 12.00")).toEqual({ address: ["55 Placeholder Avenue, Apt 4", "Springfield, TX 75001"] });
    expect(found("Muster GmbH, Beispielstraße 14, 10115 Berlin").address).toEqual(["Beispielstraße 14, 10115 Berlin"]);
    expect(found("E-mail address: a@example.com")).toEqual({ email: ["a@example.com"] });
  });

  it("finds numbers that a label calls one", () => {
    expect(found("Driver License No: D1234567\n健保卡號：0000 1234 5678\n卡号 6222 0212 3456 7891")).toEqual({ id_number: ["D1234567", "0000 1234 5678"], credit_card: ["6222 0212 3456 7891"] });
  });

  it("finds a name again wherever it stands", () => {
    const pages = [page("承租人：王小明\n出租人：李大華"), page("王小明 應於每月五日前付款。", 2)];
    expect(detectPrivate(pages, { now: NOW }).map((m) => [m.page, m.text])).toEqual([
      [1, "王小明"],
      [1, "李大華"],
      [2, "王小明"],
    ]);
  });

  it("says for which papers it isn't enough", () => {
    const page = (text: string) => [{ page: 1, text, lines: [] }];
    expect(privateMayHide(page("Договор найма жилого помещения\nНаниматель: Громова Анна Сергеевна"))).toBe(true);
    expect(privateMayHide(page("姓名 王小明\n電話 0912-345-678"))).toBe(false);
    expect(privateMayHide(page("Glucose 5.2 mmol/L, 12 µg/l, Ω"))).toBe(false);
  });
  it("leaves ordinary text alone", () => {
    expect(found("第一條 服務內容\n甲方：範例股份有限公司\n本合約自 2026 年 1 月 1 日起生效，總價 120,000 元。\n訂單編號 AB-20260101-0001\nInvoice No. INV-10023")).toEqual({});
  });
});

describe("names", () => {
  it("in a column of a table", () => {
    expect(personNames("学号\t姓名\t语文\t备注\n2024001\t甲一\t88\n2024002\t乙二\t84\n平均\t\t86")).toEqual(["甲一", "乙二"]);
    expect(personNames("姓名\t樣本一\t性別\t女\n電話\t02-1234-5678\t職稱\t工程師")).toEqual(["樣本一"]);
  });
  it("behind a label, not the next label", () => {
    expect(personNames("出租人：王小明\n承租人：李大華 電話：0912-345-678")).toEqual(["王小明", "李大華"]);
    expect(personNames("甲方代表簽名：\n日期：2026年12月1日")).toEqual([]);
    expect(personNames("Tenant: Jane Q. Doe\nLandlord: Sample Homes LLC")).toEqual(["Jane Q. Doe"]);
  });
});
