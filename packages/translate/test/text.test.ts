import { describe, expect, it } from "vitest";
import { mainland, scriptOf, taiwanese } from "../src/chinese/index.ts";
import { bytesOf, filesOf, packs, route } from "../src/models.ts";
import { bullet, calm, clean, finish } from "../src/text/clean.ts";
import { datesIn } from "../src/text/dates.ts";
import { languageOf } from "../src/text/language.ts";
import { isBilingual, people, withAccents } from "../src/text/names.ts";
import { isShort, phrase, phraseCount } from "../src/text/phrases.ts";
import { placesIn, protectedIn, putBack, standIn } from "../src/text/protect.ts";
import { pieces, sentences } from "../src/text/sentences.ts";
import { words } from "../src/text/words.ts";

describe("lines from a scan", () => {
  it("become sentences again", () => {
    expect(clean("The Tenant shall pay the agree-\nment fee\nin advance.")).toBe("The Tenant shall pay the agreement fee in advance.");
    expect(clean("承租人應於每月\n5日前支付")).toBe("承租人應於每月5日前支付");
    expect(clean("姓　名")).toBe("姓名");
    expect(clean("1½ tablets, ¾ cup")).toBe("1 1/2 tablets, 3/4 cup");
    expect(calm("TERMS AND CONDITIONS")).toEqual({ text: "Terms and conditions", loud: true });
    expect(calm("DE000123452, IBAN DE89 3704 0044, BIC COBADEFFXXX").text).toBe("DE000123452, IBAN DE89 3704 0044, BIC COBADEFFXXX");
    expect(bullet("(2) Do not use")).toEqual(["(2) ", "Do not use"]);
  });
  it("are cut where a sentence ends", () => {
    expect(sentences("Contract No. LA-2026-0417 was signed by Mr. Lee. It ends at 5 p.m. on Friday.")).toEqual(["Contract No. LA-2026-0417 was signed by Mr. Lee.", "It ends at 5 p.m. on Friday."]);
    expect(sentences("請小心。地面濕滑！")).toEqual(["請小心。", "地面濕滑！"]);
    expect(pieces("a b, c d", (s) => s.length, 5)).toEqual(["a b,", "c d"]);
  });
  it("get the marks of their language", () => {
    expect(finish("請小心, 地面濕滑.", "Be careful, wet floor.", "zh-Hant")).toBe("請小心，地面濕滑。");
    expect(finish('(the "Landlord") signs', "", "zh-Hans")).toContain("“Landlord”");
  });
});

describe("names", () => {
  // Pieces of a network's vocabulary: words are one, names more, fewer with a capital.
  const words = new Set(["the", "tenant", "shall", "pay", "general", "manager", "summer", "sale", "green", "park", "and", "hotel", "rose", "check", "desk", "grace", "period"]);
  const length = (w: string): number => (words.has(w.toLowerCase()) ? 1 : /^\p{Lu}/u.test(w) ? 2 : 3);
  it("are found by what the network doesn't know, and by first names", () => {
    expect(people("The Tenant and Takeshi Yamamoto shall pay General Manager Rebecca Lindqvist.", length)).toEqual(["Takeshi Yamamoto", "Rebecca Lindqvist"]);
    expect(people("Rose Green and Min-jun Park", length)).toEqual(["Rose Green", "Min-jun Park"]);
    for (const s of ["Summer Sale", "General Manager", "Grace Period", "Check-in Desk", "Rembrandt Hotel", "Hong Kong"]) expect(people(s, length)).toEqual([]);
  });
  it("keep their accents, and stand alone when a line has both languages", () => {
    expect(withAccents("Lucia Fernandez signed.", "Lucía Fernández firmó.")).toBe("Lucía Fernández signed.");
    expect(isBilingual("姓/Surname", "en", "zh")).toBe(true);
    expect(isBilingual("Meeting with 王小明 at 3pm", "en", "zh")).toBe(false);
  });
});

describe("the language of a line", () => {
  it("is that of the page unless it looks like another one", () => {
    expect(languageOf("Contract No. LA-2026-0417", "en")).toBe("en");
    // "A4" is no Portuguese article, and "com" in an address no preposition.
    expect(languageOf("Scanner stand\nPaper tray A4, large\nService contract, 12 months\nTotal\nAccount\nInvoice\nQuantity\nPrice")).toBe("en");
    expect(languageOf("Write to office@example.com or see www.example.com")).toBe("en");
    // A form has hardly a sentence: its labels tell.
    expect(languageOf("Rechnung\nMenge\nBetrag", undefined, { de: 3 })).toBe("de");
    expect(languageOf("Bitte beachten Sie die Hausordnung.", "en")).toBe("de");
    expect(languageOf("Menu del giorno", "it")).toBe("it");
    expect(languageOf("本契約", "ja")).toBe("ja");
    expect(languageOf("門市營業時間為上午", "ja")).toBe("zh");
  });
});

describe("what no translation may touch", () => {
  const kept = (s: string, from: "en" | "zh" = "en"): string[] => protectedIn(s, from, from === "en" ? "zh" : "en").map((x) => x.say);
  it("is found", () => {
    expect(kept("Write to help.desk@example.com or see www.example.com/a?b=1.")).toEqual(["help.desk@example.com", "www.example.com/a?b=1"]);
    expect(kept("Invoice INV-2026/118 to account 185-618291-312, call 02-2345-6789.")).toEqual(["INV-2026/118", "185-618291-312", "02-2345-6789"]);
    expect(kept("the apartment at 48 Maple Street, Flat 6B, for Mr. Daniel Whitmore")).toEqual(["48 Maple Street, Flat 6B", "Daniel Whitmore"]);
    expect(kept("a rent of $1,8S0.00")).toEqual(["$1,8S0.00"]);
  });
  it("leaves out measures and dates", () => {
    expect(kept("Take 5ml on 2026-03-05 at 10am, the 3rd time")).toEqual([]);
  });
  it("finds firms, streets and towns in other languages", () => {
    const places = (s: string, from: "de" | "fr" | "es" | "it" | "pt"): string[] => placesIn(s, from).map((p) => p.say).sort();
    expect(places("Beispiel Haustechnik GmbH, Musterweg 7, 00000 Musterstadt", "de")).toEqual(["00000 Musterstadt", "Beispiel Haustechnik GmbH", "Musterweg 7"]);
    expect(places("Bitte an die Rechnung vom 12 denken", "de")).toEqual([]);
    expect(places("Le bien est situé 12 rue de la République, 69002 Lyon", "fr")).toEqual(["12 rue de la République", "69002 Lyon"]);
    expect(places("La vivienda en Calle Mayor, 5, 28013 Madrid", "es")).toEqual(["28013 Madrid", "Calle Mayor, 5"]);
    expect(places("Abita in Via Giuseppe Verdi 21, 20121 Milano", "it")).toEqual(["20121 Milano", "Via Giuseppe Verdi 21"]);
    expect(places("Morada: Rua das Flores, 12, 1200-195 Lisboa", "pt")).toEqual(["1200-195 Lisboa", "Rua das Flores, 12"]);
  });
  it("keeps the last figures of a card", () => {
    expect(kept("Paid with card **** **** **** 4242, thank you")).toEqual(["**** **** **** 4242"]);
  });
  it("keeps how large a thing is", () => {
    expect(kept("Raised bed, 200 x 100 cm, 45 cm high")).toEqual(["200 × 100 cm"]);
    expect(kept("Screw M6 x 40 and a sheet of 21x29.7cm")).toEqual(["M6 × 40", "21 × 29.7cm"]);
    expect(protectedIn("Tuch, 1,5 x 2 m", "de", "zh").map((x) => x.say)).toEqual(["1.5 × 2 m"]);
    expect(kept("take 3 x daily, 2x a week, room 12 x")).toEqual([]);
  });
  it("comes back once each, or the sentence is not used", () => {
    const { text, stands } = standIn("See A-17 and B-2.", protectedIn("See A-17 and B-2.", "en", "zh"));
    expect(text).toBe("See X1 and X2.");
    expect(putBack("請見X2和X1。", stands)).toBe("請見B-2和A-17。");
    expect(putBack("請見X1。", stands)).toBeNull();
    expect(putBack("請見X1、X1和X2。", stands)).toBeNull();
    expect(putBack("From X1X2", ["March 9, 2026", "9:00 a.m."])).toBe("From March 9, 2026 9:00 a.m.");
  });
});

describe("set phrases", () => {
  it("are found in every spelling, with their numbers", () => {
    expect(phrase("RESIDENTIAL LEASE AGREEMENT", "en", "zh-Hant")).toBe("租賃契約");
    expect(phrase("统一发票", "zh-Hans", "en")).toBe("Tax invoice");
    expect(phrase("Page 2 of 7", "en", "zh-Hant")).toBe("第2頁，共7頁");
    expect(phrase("2泊3日", "ja", "zh-Hant")).toBe("3天2夜");
    expect(phrase("每日3次，每次1 1/2錠", "zh", "en")).toMatch(/^Take 1 1\/2 tablets? 3 times/);
    expect(phrase("The dog is green", "en", "zh-Hant")).toBeNull();
    expect(["1月", "2月", "12月", "13月"].map((s) => phrase(s, "ja", "en"))).toEqual(["January", "February", "December", null]);
    expect(["假別", "特休", "本期結餘", "購買方", "結餘"].map((s) => phrase(s, "zh", "en"))).toEqual(["Type of leave", "Annual leave", "Closing balance", "Buyer", "Balance"]);
  });
  it("name a paper by what it is", () => {
    // No kana in it: it passes for Chinese, where nobody says so.
    expect(["請 求 書", "領収書", "御見積書"].map((t) => phrase(t, "zh-Hant", "en"))).toEqual(["Invoice", "Receipt", "Quotation"]);
    expect(phrase("請求書", "zh-Hant", "ko")).toBe("청구서");
    expect(phrase("在職證明書", "zh-Hant", "en")).toBe("Certificate of employment");
    expect(phrase("재직증명서", "ko", "zh-Hant")).toBe("在職證明書");
    expect(phrase("Bulletin de paie", "fr", "zh-Hans")).toBe("工资单");
    // Policy, premium: not 政策 and 高級.
    expect(["Policy period", "Named Insured:", "Premium", "Personal auto policy declarations"].map((t) => phrase(t, "en", "zh-Hant"))).toEqual(["保險期間", "被保險人", "保險費", "汽車保險單摘要"]);
    expect(phrase("Versicherungsschein", "de", "ja")).toBe("保険証券");
  });
  it("have as many numbers in every language", () => {
    expect(phraseCount()).toBeGreaterThan(450);
  });
  it("are known in six more languages, both ways", () => {
    expect(["Pos.", "Bezeichnung", "Std.", "Rechnungs-Nr.:", "Seite 2 von 7"].map((s) => phrase(s, "de", "zh-Hant"))).toEqual(["項目", "說明", "小時", "發票號碼", "第2頁，共7頁"]);
    expect(phrase("Net à payer", "fr", "en")).toBe("Amount due");
    expect(phrase("임대차계약서", "ko", "ja")).toBe("賃貸借契約書");
    expect(phrase("第2頁，共7頁", "zh-Hant", "de")).toBe("Seite 2 von 7");
    expect(phrase("P.IVA", "it", "es")).toBe("NIF");
    // Every entry leads to a word in Chinese and Japanese.
    for (const { english, ways } of words()) {
      for (const to of ["zh-Hant", "zh-Hans", "ja"] as const) expect(phrase(english.replace(/#/g, "1"), "en", to), english).not.toBeNull();
      for (const list of Object.values(ways)) expect(list.length, english).toBeGreaterThan(0);
    }
  });
  it("know the dot of a short word from the end of a sentence", () => {
    expect([isShort("Qty.", "en"), isShort("Stk.", "de"), isShort("Thank you.", "en"), isShort("Danke.", "de")]).toEqual([true, true, false, false]);
  });
});

describe("dates", () => {
  const read = (s: string, lang: "en" | "de" | "fr"): string[] => datesIn(s, lang).map((d) => [d.year, d.month, d.day].join("-"));
  it("are read with slashes where only one order is possible", () => {
    expect(read("14/03/2026, 03/14/2026 and 05/05/2026", "en")).toEqual(["2026-3-14", "2026-3-14", "2026-5-5"]);
    expect(read("due 05/04/2026", "en")).toEqual([]);
    expect(read("avant le 05/04/2026", "fr")).toEqual(["2026-4-5"]);
    expect(read("bis 05.04.2026", "de")).toEqual(["2026-4-5"]);
  });
});

describe("the two ways to write Chinese", () => {
  it("take the words of the place", () => {
    expect(taiwanese("请用鼠标点击打印软件")).toBe("請用滑鼠點選列印軟體");
    expect(mainland("請將檔案列印後寄回")).toBe("请将文件打印后寄回");
    expect(mainland("保固期內，請透過客服轉帳至下列帳戶")).toBe("保修期内，请通过客服转账至下列账户");
  });
  it("doesn't take the end of one word and the start of the next for a third", () => {
    expect(mainland("3月台北分公司，辦公車輛，產品質量，滲透過程，方便當天領取")).toBe("3月台北分公司，办公车辆，产品质量，渗透过程，方便当天领取");
  });
  it("are told apart", () => {
    expect([scriptOf("請於下列時間繳費，每張300元"), scriptOf("请于下列时间缴费"), scriptOf("本日公休"), scriptOf("ABC")]).toEqual(["Hant", "Hans", null, null]);
  });
});

describe("packs", () => {
  it("lead from every language to every other", () => {
    expect(route("en", "zh-Hant")).toEqual(["en-zh"]);
    expect(route("ja", "zh-Hans")).toEqual(["ja-en", "en-zh"]);
    expect(route("zh-Hant", "zh-Hans")).toEqual([]);
    expect(route("en", "th")).toBeNull();
  });
  it("have an address, a size and a hash", () => {
    for (const p of packs) {
      for (const f of filesOf(p)) {
        expect(f.url).toMatch(/^https:\/\//);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      expect(bytesOf(p)).toBeGreaterThan(15e6);
      expect(bytesOf(p)).toBeLessThan(40e6);
    }
  });
});
