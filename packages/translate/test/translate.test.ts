import { datesIn } from "../src/text/dates.ts";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createTranslator, filesOf, Model, type Pack, type Packed, tongueOf } from "../src/index.ts";
import { PLAIN, RELAXED } from "../src/nmt/kernels.ts";
import { kernelModule, makeKernels } from "../src/nmt/wasm.ts";

/** A network that says what the test wants, to see what is made of it. */
const saying = (say: (text: string) => string, asked: string[] = []): Model => ({ length: (s: string) => s.split(" ").length, say: (s: string) => (asked.push(s), { text: say(s), sure: 0, ended: true }) }) as unknown as Model;
const one = async (say: (text: string) => string, text: string, to = "zh-Hant", asked: string[] = []): Promise<{ text: string; skipped?: boolean }> => {
  const [r] = await createTranslator(async () => saying(say, asked)).translate([{ id: "a", text }], { to });
  return r!;
};

describe("what the network gets and what is made of its answer", () => {
  it("never lets a wrong amount through", async () => {
    const r = await one(() => "每月租金為1,580美元。", "The monthly rent is $1,850 for the flat.");
    expect(r).toEqual({ id: "a", text: "The monthly rent is $1,850 for the flat.", skipped: true });
  });
  it("asks a second time with everything taken out that must stay", async () => {
    const asked: string[] = [];
    const r = await one((s) => (s.includes("X1") ? "每月租金為X1。" : "每月租金為一千元。"), "The monthly rent is $1,850.", "zh-Hant", asked);
    expect(asked).toEqual(["The monthly rent is $1,850.", "The monthly rent is X1."]);
    expect(r.text).toBe("每月租金為$1,850。");
  });
  it("then a clause at a time", async () => {
    const r = await one((s) => (s.includes("late") && s.includes("fee") ? "什麼都沒有" : s.includes("$40") ? "費用為$40" : "若您遲到"), "If you are late, the fee is $40.");
    expect(r.text).toBe("若您遲到，費用為$40。");
  });
  it("never lets a \"not\" get lost", async () => {
    expect(await one(() => "請在車內吸菸。", "Do not smoke in the car.")).toEqual({ id: "a", text: "Do not smoke in the car.", skipped: true });
  });
  it("throws away broken letters", async () => {
    expect((await one(() => "請將\uFFFD門關上。", "Please close the door.")).skipped).toBe(true);
    expect((await one(() => "☕ 請將門關上。", "Please close the door.")).skipped).toBe(true);
  });
  it("hides codes, addresses and names from the network", async () => {
    const asked: string[] = [];
    const r = await one((s) => s.replace("Please send", "請將").replace(" to ", "寄至"), "Please send INV-2026/118 to billing@example.com", "zh-Hant", asked);
    expect(asked).toEqual(["Please send X1 to X2"]);
    expect(r.text).toBe("請將INV-2026/118寄至billing@example.com");
  });
  it("never guesses which number of a date is the month", async () => {
    const own = async (text: string, say: (s: string) => string) => (await one(say, text)).text;
    // The network makes a 14th month of it.
    expect(await own("Please pay by 14/03/2026.", (s) => (s.includes("X1") ? "請於X1前付款。" : "請於2026年14月03日前付款。"))).toBe("請於2026年3月14日前付款。");
    expect(await own("Please pay by 05/04/2026.", (s) => (s.includes("X1") ? "請於X1前付款。" : "請於2026年5月4日前付款。"))).toBe("請於05/04/2026前付款。");
  });
  it("takes the parts of a footer each by itself", async () => {
    const asked: string[] = [];
    const t = createTranslator(async () => saying((s) => `<${s}>`, asked));
    const [r] = await t.translate([{ id: "a", text: "Beispiel Haustechnik GmbH · USt-IdNr.: DE000123452 · Musterweg 7 · Seite 1 von 2" }], { to: "zh-Hant", from: "de" });
    expect(r!.text).toBe("Beispiel Haustechnik GmbH · 統一編號：DE000123452 · Musterweg 7 · 第1頁，共2頁");
    expect(asked).toEqual([]);
  });
  it("doesn't bother it with set phrases, numbers and codes", async () => {
    const asked: string[] = [];
    const blocks = ["Total amount", "NT$1,200", "Contract No. LA-2026-0417", "2 nights"].map((text, i) => ({ id: String(i), text }));
    const said = await createTranslator(async () => saying(() => "?", asked)).translate(blocks, { to: "zh-Hant", from: "en" });
    expect(said.map((s) => s.text)).toEqual(["總計", "NT$1,200", "合約編號：LA-2026-0417", "2晚"]);
    expect(asked).toEqual([]);
  });
  it("knows who is who in a contract", async () => {
    const t = createTranslator(async () => saying(() => "The Lesser"));
    const said = await t.translate(["承租人（乙方）：00-000-0000", "出租人（甲方）"].map((text, i) => ({ id: String(i), text })), { to: "en", from: "zh-Hant" });
    expect(said.map((x) => x.text)).toEqual(["Tenant (Party B): 00-000-0000", "Landlord (Party A)"]);
  });
  it("knows November from eleven months", async () => {
    const say = async (text: string, to: string, from: string) => (await createTranslator(async () => saying((s) => s)).translate([{ id: "a", text }], { to, from }))[0]!.text;
    expect(await say("11月分電費", "en", "zh-Hant")).toBe("Electricity bill, November");
    expect(await say("2026年11月份薪資", "en", "zh-Hant")).toBe("Salary, November 2026");
    expect(await say("4月分給与", "zh-Hant", "ja")).toBe("4月薪資");
    // The network sees that a day stands there, and it comes back as a month.
    expect(await say("11月から営業", "en", "ja")).toContain("November");
    expect(datesIn("11月、2026年11月分、3個月、3月內、1月2次", "zh").map((d) => [d.year, d.month])).toEqual([[undefined, 11], [2026, 11]]);
  });
  it("never leaves the number of a clause to the network", async () => {
    const asked: string[] = [];
    const t = createTranslator(async () => saying((s) => s, asked));
    const said = await t.translate(["第十二條", "第三條", "第二十一条", "依第十二條之規定辦理。"].map((text, i) => ({ id: String(i), text })), { to: "en", from: "zh-Hant" });
    // It had made Article XI of the twelfth, and "Third" of the third.
    expect(said.slice(0, 3).map((x) => x.text)).toEqual(["Article 12", "Article 3", "Article 21"]);
    expect(asked).toEqual([expect.stringMatching(/第12[條条]/)]);
  });
  it("ends a line with a sum in it the way sentences end there", async () => {
    const say = async (text: string, to: string) => (await createTranslator(async () => saying(() => "?")).translate([{ id: "a", text }], { to, from: "en" }))[0]!.text;
    expect([await say("Total due: $45.20.", "zh-Hant"), await say("Total due: $45.20.", "ja"), await say("Total due: $45.20", "zh-Hant")]).toEqual(["應付總額：$45.20。", expect.stringMatching(/\$45\.20。$/), "應付總額：$45.20"]);
  });
  it("reads the rows of receipts and forms", async () => {
    const all = async (lines: string[], to: string) => (await createTranslator(async () => saying((s) => `<${s}>`)).translate(lines.map((text, i) => ({ id: String(i), text })), { to })).map((s) => s.text);
    expect(await all(["新臺幣1,234元整", "找零 20", "滷肉飯 小$35 大$50", "姓名：王小明 性別：男 出生日期：75年3月5日"], "en")).toEqual(["NT$1,234", "Change 20", "Braised pork rice Small $35 Large $50", expect.stringMatching(/^Name: .* {2}Sex: Male {2}Date of birth: March 5, 1986$/)]);
    expect(await all(["Subtotal 45.00", "Name: John Smith Date of birth: 5 March 1986", "Monday to Friday 9:00 a.m."], "zh-Hant")).toEqual(["小計 45.00", "姓名：John Smith  出生日期：1986年3月5日", expect.stringContaining("<Monday to Friday")]);
  });
  it("reads the years of Taiwan where the page is from there", async () => {
    const all = async (lines: string[]) => (await createTranslator(async () => saying((s) => `<${s}>`)).translate(lines.map((text, i) => ({ id: String(i), text })), { to: "en" })).map((s) => s.text);
    expect(await all(["填表日期：115年3月2日", "115/03/09", "新臺幣壹萬伍仟元整"])).toEqual(["Date filled in: March 2, 2026", "March 9, 2026", "NT$15,000"]);
    expect((await all(["填表日期：115年3月2日", "电话号码"]))[0]).not.toContain("2026");
    expect((await one((s) => `<${s}>`, "(小寫) ¥15500.00", "en")).text).toBe("(amount in figures) ¥15500.00");
  });
  it("knows from the other pages what kind of paper it is", async () => {
    const page = [{ id: "a", text: "填表日期：115年3月2日" }];
    const say = async (around?: string) => (await createTranslator(async () => saying((s) => `<${s}>`)).translate(page, { to: "en", from: "zh-Hans", ...(around ? { around } : {}) }))[0]!.text;
    expect(await say()).not.toContain("2026");
    expect(await say("统一編號 12345675\n填表日期：115年3月2日")).toBe("Date filled in: March 2, 2026");
  });
  it("tells what a paper is in, the script of Chinese too", () => {
    const of = (...lines: string[]) => tongueOf(lines.map((text) => ({ text })));
    expect([of("請於每月五日前繳納租金"), of("请于每月五日前缴纳租金"), of("本日はご利用いただき"), of("The rent is due on the fifth"), of("Rechnungsnummer", "Menge", "Einzelpreis"), of("1,234.00", "2026")]).toEqual(["zh-Hant", "zh-Hans", "ja", "en", "de", null]);
  });
  it("takes what can be ticked each by itself", async () => {
    expect((await one((s) => `<${s}>`, "□事假 ☑特休 □病假", "en")).text).toBe("□ Personal leave  ☑ Annual leave  □ Sick leave");
    expect((await one((s) => `<${s}>`, "☐ Yes ☑ No ☐ Not applicable", "zh-Hant")).text).toBe("☐是  ☑否  ☐不適用");
  });
  it("puts labels in one breath behind each other", async () => {
    expect((await one((s) => `<${s}>`, "姓名、出生日期、電話", "en")).text).toBe("Name, date of birth, phone");
    expect((await one((s) => `<${s}>`, "姓名、電話", "ja")).text).toBe("氏名、電話");
  });
  it("calls the parties of a lease the same from the first line to the last", async () => {
    const t = createTranslator(async () => saying((s) => (s.startsWith("The Tenant") ? "房客需支付租金。" : "租戶不得轉租。")));
    const said = await t.translate([{ id: "0", text: "This lease binds both." }, { id: "1", text: "The Tenant pays the rent." }, { id: "2", text: "No sublease by the tenant." }], { to: "zh-Hant" });
    expect(said.slice(1).map((s) => s.text)).toEqual(["承租人需支付租金。", "承租人不得轉租。"]);
  });
  it("changes only the script between the two kinds of Chinese", async () => {
    const t = createTranslator(async () => null);
    expect(t.needs("zh-Hant", "zh-Hans")).toEqual([]);
    expect((await t.translate([{ id: "a", text: "請列印檔案" }], { to: "zh-Hans" }))[0]!.text).toBe("请打印文件");
  });
  it("tells what is done, in order, and stops when it is told to", async () => {
    const stop = new AbortController();
    const seen: string[] = [];
    const shares: number[] = [];
    const work = createTranslator(async () => saying((s) => `${s}了`)).translate(
      ["The first line here", "The second line here", "The third line here"].map((text, i) => ({ id: String(i), text })),
      { to: "zh-Hant", signal: stop.signal, onProgress: (v) => shares.push(v), onPart: (s) => (seen.push(s.id), s.id === "1" && stop.abort()) },
    );
    await expect(work).rejects.toThrow();
    expect(seen).toEqual(["0", "1"]);
    expect(shares.every((v, i) => i === 0 || v > shares[i - 1]!)).toBe(true);
  });
  it("works with the packs that are there for what the paper seems to be in", async () => {
    const asked: Pack[] = [];
    const only = createTranslator(async (pack) => (asked.push(pack), pack === "en-zh" ? saying((s) => s.replace(/Paper tray ?/, "紙匣").replace("Account", "帳戶")) : null));
    // Hardly any words, one of them in many languages.
    const page = ["Paper tray A4", "Total", "Account", "4"].map((text, i) => ({ id: String(i), text }));
    expect((await only.translate(page, { to: "zh-Hant", likely: "en" })).map((r) => r.text)).toEqual(["紙匣A4", "總計", "帳戶", "4"]);
    expect((await only.translate(page, { to: "zh-Hant" })).some((r) => r.skipped)).toBe(false);
    expect(new Set(asked)).toEqual(new Set(["en-zh"]));
    // The labels of a form say what it is in.
    asked.length = 0;
    await only.translate(["Rechnungsnummer", "Menge", "Einzelpreis"].map((text, i) => ({ id: String(i), text })), { to: "zh-Hant" });
    expect(asked[0]).toBe("de-en");
  });
  it("counts in units, and how long something took", async () => {
    const say = async (text: string, to = "en") => (await one(() => "?", text, to)).text;
    expect(await Promise.all(["台", "箱", "3日0時", "共 2 日 4 時", "合計 380元"].map((s) => say(s)))).toEqual(["unit", "box", "3 days 0 hours", "Total 2 days 4 hours", "Total $380"]);
    expect(await say("(小寫) ¥15500.00")).toBe("(amount in figures) ¥15500.00");
  });
  it("says so when a pack isn't there", async () => {
    expect(await createTranslator(async () => null).translate([{ id: "a", text: "Please close the door." }], { to: "ja" })).toEqual([{ id: "a", text: "Please close the door.", skipped: true }]);
  });
});

describe("the two builds of the kernels", () => {
  it("count the same, to the last bit", () => {
    const results = [RELAXED, PLAIN].flatMap((code) => {
      const bytes = Uint8Array.from(atob(code), (c) => c.charCodeAt(0));
      if (!WebAssembly.validate(bytes)) return [];
      const memory = new WebAssembly.Memory({ initial: 2 });
      const k = makeKernels(memory, new WebAssembly.Module(bytes));
      const at = new Int8Array(memory.buffer);
      // Three rows of 32, eight columns.
      for (let i = 0; i < 32 * 11; i++) at[i] = ((i * 7919) % 255) - 127;
      k.affine(0, 96, 1024, 2048, 3, 32, 8, 0.01);
      return [[...new Float32Array(memory.buffer, 2048, 24)]];
    });
    expect(results.at(-1)!.some((x) => x !== 0)).toBe(true);
    for (const r of results) expect(r).toEqual(results[0]);
    expect(kernelModule().module).toBeInstanceOf(WebAssembly.Module);
  });
});

const folder = new URL("../models/", import.meta.url);
const load = async (pack: Pack): Promise<Model | null> => {
  const files = Object.fromEntries(filesOf(pack).map((f) => [f.name, { data: new Uint8Array(readFileSync(new URL(`${pack}/${f.name}.zst`, folder))), size: f.size }])) as Record<"network" | "source" | "target", Packed>;
  return Model.load(files, !/-(?:zh|ja|ko)$/.test(pack));
};
// `node scripts/fetch-models.ts en-zh zh-en`
describe.skipIf(!existsSync(new URL("en-zh/network.zst", folder)) || !existsSync(new URL("zh-en/network.zst", folder)))("with the real networks", () => {
  it("translates a letter both ways and keeps every number", { timeout: 30_000 }, async () => {
    const t = createTranslator(load);
    const [a] = await t.translate([{ id: "a", text: "Please transfer $1,85o.oo to account 185-618291-312 by 5 March 2026." }], { to: "zh-Hant" });
    expect(a!.text).toMatch(/^(?=.*\$1,850\.00)(?=.*185-618291-312)(?=.*2026年3月5日).*[請帳]/u);
    // Names, codes and the foot of a passport stay as they are printed.
    const same = ["UTO", "WHITMORE", "WHITMORE, DANIEL", "Rebecca Lindqvist", "TAKESHI YAMAMOTO", "Min-jun Park", "JUDITH CRANE", "Harbour View Properties Ltd.", "P<UTOYANGBEN<<CESHI<SPECIMEN<<<<<<"];
    const card = await t.translate([...same, "01 JAN 2000", "姓/Surname", "样本 YANGBEN", "Whitmore must leave the flat.", "The parcel was delivered to Rose Green.", "Summer Sale", "Check-in Desk"].map((text, i) => ({ id: String(i), text })), { to: "zh-Hant", from: "en" });
    expect(card.slice(0, same.length).map((x) => x.text)).toEqual(same);
    expect(card.slice(same.length).map((x) => x.text)).toEqual(["2000年1月1日", "姓/Surname", "樣本 YANGBEN", expect.stringMatching(/^Whitmore必須/), expect.stringContaining("Rose Green"), "夏季促銷", expect.stringMatching(/^\p{Script=Han}+$/u)]);
    const [b] = await t.translate([{ id: "b", text: "請於2026年4月1日前將新臺幣1,800元匯入帳號185-618291-312。" }], { to: "en" });
    expect(b!.text).toMatch(/^(?=.*185-618291-312)(?=.*April 1, 2026)(?=.*NT\$1,800).*transfer/iu);
  });
});
