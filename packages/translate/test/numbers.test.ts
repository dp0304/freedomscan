import { describe, expect, it } from "vitest";
import { figures } from "../src/text/clean.ts";
import { invents, monthsOf } from "../src/text/dates.ts";
import { keepsDenial } from "../src/text/denial.ts";
import { check, factsOf } from "../src/text/facts.ts";
import { numberGuard } from "../src/text/guard.ts";
import { digits, readAmount, wordFor, writeAmount, type Lang } from "../src/text/numbers.ts";
import { END } from "../src/nmt/network.ts";

/** What a translation becomes after it was compared with its original; null when a number is lost. */
const checked = (source: string, from: Lang, said: string, to: Lang): string | null => {
  const r = check(said, factsOf(source, from, to), to);
  return r.missing.length === 0 ? r.text : null;
};

describe("numbers a scanner takes for letters", () => {
  it("reads old-style figures as figures", () => {
    expect(figures("The rent is $1,85o.oo, a deposit of $3,70o.0o within 3o days.", "en")).toBe("The rent is $1,850.00, a deposit of $3,700.00 within 30 days.");
    expect(figures("from 1O:3O on 5 May 2O26", "en")).toBe("from 10:30 on 5 May 2026");
    expect(figures("3o天內付清$2,l50", "zh")).toBe("30天內付清$2,150");
  });
  it("leaves alone what may be a word, a unit or a code", () => {
    for (const s of ["Oil 5l", "code 5I3-O7", "2 of 3 items", "4K"]) expect(figures(s, "en")).toBe(s);
    expect(figures("1o de enero", "es")).toBe("1o de enero");
  });
});

describe("currencies", () => {
  it("are not taken for each other", () => {
    expect(checked("The rent is R$ 1,850.00.", "en", "租金為$1,850.00。", "zh")).toBe("租金為1,850.00巴西雷亞爾。");
    expect(checked("The fare is A$45.50.", "en", "票價為$45.50。", "zh")).toBe("票價為45.50澳幣。");
    expect(checked("費用為NT$500。", "zh", "The fee is $500.", "en")).toBe("The fee is NT$500.");
  });
});

describe("numbers as words", () => {
  it("become figures where they count something", () => {
    expect(digits("Take one tablet twice a day for ten days", "en")).toBe("Take 1 tablet 2 times a day for 10 days");
    expect(digits("a period of twenty-four (24) months", "en")).toBe("a period of 24 months");
    expect(digits("每日兩次，每次一錠", "zh")).toBe("每日2次，每次1錠");
    expect(digits("貳萬捌仟伍佰元整", "zh")).toBe("28,500元整");
    expect(digits("3億2,000万円", "ja")).toBe("320,000,000円");
    // Tenths and hundredths of a sum have names of their own.
    expect(digits("捌仟伍佰玖拾玖元玖角壹分", "zh")).toBe("8599.91元");
    expect(digits("拾元零伍分", "zh")).toBe("10.05元");
    expect(digits("3元5角", "zh")).toBe("3.50元");
    expect(digits("10元3分鐘", "zh")).toBe("10元3分鐘");
    // How long someone was away, unless a month says that it is a date.
    expect(digits("共3日4時", "zh")).toBe("共3天4小時");
    expect(digits("3月3日4時", "zh")).toBe("3月3日4:00");
  });
  it("knows the calendars of Taiwan and Japan", () => {
    expect(digits("中華民國一一四年十二月二十三日", "zh")).toBe("2025年12月23日");
    expect(digits("民國一百一十五年", "zh")).toBe("2026年");
    expect(digits("令和8年3月1日", "ja")).toBe("2026年3月1日");
    expect(digits("三月份的帳單", "zh")).toBe("三月份的帳單");
  });
  it("tells a time of the day from a duration", () => {
    expect(digits("9時から18時まで、3時間", "ja")).toBe("9:00から18:00まで、3時間");
    expect(digits("上午9點至晚上10點半，以下三點", "zh")).toBe("上午9:00至晚上10:30，以下三點");
  });
  it("are found again when the network writes them out", () => {
    expect(wordFor(25, "en")!.test("at least twenty-five minutes")).toBe(true);
    expect(wordFor(20, "en")!.test("at least twenty-five minutes")).toBe(false);
    expect(wordFor(24, "zh")!.test("二十四小時")).toBe(true);
  });
});

describe("amounts in each language", () => {
  it("are read and written with the marks of the place", () => {
    const a = readAmount("1.250,00", "de")!;
    expect([writeAmount(a, "en"), writeAmount(a, "fr"), writeAmount(a, "zh")]).toEqual(["1,250.00", "1 250,00", "1,250.00"]);
    expect(readAmount("1.2.3", "en")).toBeNull();
  });
});

describe("the comparison after a translation", () => {
  it("lets a right one through", () => {
    expect(checked("The rent is $1,850.00, due on 5 May 2026.", "en", "租金為1,850.00美元，於2026年5月5日到期。", "zh")).toBe("租金為$1,850.00，於2026年5月5日到期。");
  });
  it("refuses a sum that changed, was lost or came from nowhere", () => {
    expect(checked("Pay $1,850.00 now.", "en", "請立即支付1,580.00美元。", "zh")).toBeNull();
    expect(checked("Pay $1,850.00 now.", "en", "請立即付款。", "zh")).toBeNull();
    expect(checked("Pay $45 in 45 days.", "en", "45天內付款。", "zh")).toBeNull();
  });
  it("refuses another month or day", () => {
    expect(checked("until 31 March 2028", "en", "至2028年5月31日", "zh")).toBeNull();
    expect(checked("2026年3月5日前", "zh", "before May 3, 2026", "en")).toBeNull();
    expect(checked("2026年3月5日前", "zh", "before March 5, 2026", "en")).toBe("before March 5, 2026");
  });
  it("puts the currency and the measure right", () => {
    expect(checked("年費NT$1,200", "zh", "an annual fee of $1,200", "en")).toBe("an annual fee of NT$1,200");
    expect(checked("Add 250 ml of water.", "en", "加入250克水。", "zh")).toBe("加入250毫升水。");
  });
  it("keeps noon and midnight apart", () => {
    expect(checked("closed from 10:00 p.m.", "en", "上午10:00起關閉", "zh")).toBe("晚上10:00起關閉");
    expect(checked("開放至22:05", "zh", "open until 22:05 a.m. daily", "en")).toBe("open until 22:05 daily");
  });
  it("takes no duration for a time of the day", () => {
    expect(checked("The last bus is at 3:30.", "en", "最終バスは3分30秒です。", "ja")).toBeNull();
    expect(checked("The last bus is at 3:30.", "en", "最終バスは3時30分です。", "ja")).toBe("最終バスは3時30分です。");
    expect(checked("1:15から", "ja", "1小時15分起", "zh")).toBeNull();
  });
  it("takes the 5th of every month for a day, not for five days", () => {
    expect(factsOf("每月5日前支付", "zh", "en").map((f) => [f.say, f.measure])).toEqual([["5th", undefined]]);
    expect(factsOf("5日內支付", "zh", "en").map((f) => [f.say, f.measure])).toEqual([["5 days", "day"]]);
    expect(factsOf("第3月台", "zh", "en").map((f) => f.measure)).toEqual([undefined]);
  });
});

describe("months", () => {
  it("must not come from nowhere", () => {
    expect(invents("by the 5th of January", "en", monthsOf("每月5日前", "zh"))).toBe(true);
    expect(invents("Banks in March", "en", monthsOf("三月份的帳單", "zh"))).toBe(false);
    expect(invents("May I come in?", "en", monthsOf("我可以進來嗎？", "zh"))).toBe(false);
    expect(invents("3個月內", "zh", monthsOf("within 3 months", "en"))).toBe(false);
  });
});

describe("what is forbidden", () => {
  it("stays forbidden", () => {
    expect(keepsDenial("孕婦不得使用。", "zh", "Pregnant women may use it.", "en")).toBe(false);
    expect(keepsDenial("孕婦不得使用。", "zh", "Pregnant women may not use it.", "en")).toBe(true);
    // Not needed is not forbidden.
    expect(keepsDenial("Do not double the dose.", "en", "用量を倍にする必要はありません。", "ja")).toBe(false);
    expect(keepsDenial("Visitors need not register.", "en", "訪客無需登記。", "zh")).toBe(true);
    expect(keepsDenial("Nicht rauchen", "de", "請勿吸菸", "zh")).toBe(true);
  });
});

describe("the guard while the network writes", () => {
  const pieces = ["", "1", ",", "850", "85", "0", ".", "00", "x", "9"];
  const start = (numbers: string[]) => {
    const g = numberGuard((id) => pieces[id]!, numbers, "X");
    return { may: (s: string) => g.may(pieces.indexOf(s)), write: (...all: string[]) => all.forEach((s) => g.wrote(pieces.indexOf(s))), end: () => g.may(END) };
  };
  it("lets only numbers of the sentence be written, to the end", () => {
    const g = start(["1,850.00"]);
    expect([g.may("1"), g.may("9"), g.may("x")]).toEqual([true, false, true]);
    g.write("1", ",", "85");
    expect([g.may("0"), g.may("9"), g.may("x"), g.end()]).toEqual([true, false, false, false]);
    g.write("0", ".", "00");
    expect([g.may("0"), g.end()]).toEqual([false, true]);
    g.write("x");
    // Once is once.
    expect(g.may("1")).toBe(false);
  });
});
