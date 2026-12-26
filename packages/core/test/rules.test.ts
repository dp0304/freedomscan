import { describe, expect, it } from "vitest";
import type { DocumentType, Field, FilingRule, RuleCondition } from "@freedomscan/schema";
import {
  amountOf,
  commonNames,
  conditionMatches,
  evaluateRules,
  knownPeople,
  knownSenders,
  nameMeant,
  NOTHING_ASKED,
  personMatches,
  proposalKey,
  ruleAsks,
  ruleConditions,
  ruleLike,
  ruleMatches,
  sameSender,
  senderKey,
  senderMatches,
  senderOf,
  suggestRule,
  withNewRule,
  type FiledByHand,
  type RuleAsks,
  type RuleSubject,
} from "../src/index.ts";

const f = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 0.95 });
const paper = (type: DocumentType, fields: Record<string, Field["value"]> = {}, more: Partial<RuleSubject> = {}): RuleSubject => ({ type, title: "", text: "", tags: [], fields: Object.entries(fields).map(([k, v]) => f(k, v)), ...more });
const asks = (a: Partial<RuleAsks>): RuleAsks => ({ ...NOTHING_ASKED, ...a });
const rule = (a: Partial<RuleAsks>, more: Partial<FilingRule> = {}): FilingRule => ({ id: "r", name: "r", order: 0, enabled: true, match: "all", conditions: ruleConditions(asks(a)), action: { moveToFolderId: "x" }, ...more });

describe("names of shops and senders", () => {
  it.each([
    ["COSTCO WHOLESALE #481", "Costco"],
    ["C0STCO WHOLESALE", "Costco"],
    ["1KEA Taipei", "IKEA"],
    ["WA1MART SUPERCENTER", "Walmart"],
    ["C O S T C O", "costco"],
    ["UBER EATS", "Uber"],
    ["UBER B.V.", "uber"],
    ["7 ELEVEN", "7-Eleven"],
    ["MCDONALDS", "McDonald’s"],
    ["家乐福 重庆店", "家樂福"],
    ["臺灣電力股份有限公司", "台灣電力"],
    ["全聯福利中心 中壢店", "全聯"],
    ["Ｃｏｓｔｃｏ", "costco"],
    ["Pão de Açúcar", "pao de acucar"],
    ["The HP Store", "HP"],
  ])("%s is %s", (on, wanted) => expect(senderMatches(on, wanted)).toBe(true));

  it.each([
    ["好市多", "Costco"],
    ["Costco Wholesale", "好市多"],
    ["開市客", "Costco"],
    ["統一超商股份有限公司", "7-ELEVEN"],
    ["全家", "FamilyMart"],
    ["悠旅生活事業股份有限公司", "星巴克"],
    ["麦当劳", "McDonald's"],
    ["台電", "台灣電力公司"],
  ])("%s is the same company as %s", (on, wanted) => expect(senderMatches(on, wanted)).toBe(true));

  it.each([
    ["Suberg GmbH", "Uber"],
    ["HPE Services", "HP"],
    ["Wattson Electric", "Watsons"],
    ["Didier Martin", "滴滴"],
    ["全家福照相館", "FamilyMart"],
    ["Milton Keynes", "Hilton"],
    ["國泰世華銀行", "國泰人壽"],
    ["", "Uber"],
    ["Uber", ""],
  ])("%s is not %s", (on, wanted) => expect(senderMatches(on, wanted)).toBe(false));

  it("finds the name that stands for several spellings", () => {
    expect(commonNames(["COSTCO WHOLESALE #481", "Costco", "COSTCO WHOLESALE"])).toEqual(["Costco"]);
    expect(commonNames(["老王牛肉麵 中山店", "老王牛肉麵（信義）"])).toEqual(["老王牛肉麵"]);
    expect(commonNames(["好市多股份有限公司"])).toEqual(["好市多"]);
    expect(commonNames(["Acme Tools, Inc."])).toEqual(["Acme Tools"]);
    expect(commonNames(["Uber", "Bolt"])).toEqual(["Uber", "Bolt"]);
    // What kind of paper it is often stands beside the name and was read along with it.
    expect(commonNames(["晴光診所 初診病歷表"])).toEqual(["晴光診所"]);
    expect(commonNames(["Example Trading INVOICE"])).toEqual(["Example Trading"]);
    expect(commonNames(["收據"])).toEqual(["收據"]);
    // Red stamps lie across the name.
    expect(senderOf(paper("invoice", { vendor: "发票专用章" }))).toBeNull();
    expect(senderOf(paper("receipt", { vendor: "名" }))).toBeNull();
    expect(senderOf(paper("receipt", { vendor: "HP" }))).toBe("HP");
    expect(senderOf(paper("invoice", { vendor: "發票 專用章", issuer: "示例科技" }))).toBe("示例科技");
    expect(commonNames(["  ", "#12"])).toEqual([]);
  });

  it("offers the names that are on papers, each once and the most frequent first", () => {
    const papers = [
      paper("receipt", { vendor: "COSTCO WHOLESALE #481" }),
      paper("receipt", { vendor: "晴光診所 收據" }),
      paper("receipt", { vendor: "好市多" }),
      paper("invoice", { vendor: "发票专用章", recipient: "範例設計有限公司" }),
      paper("invoice", { vendor: "Example Trading Ltd.", recipient: "Ada Chen" }),
      paper("bill", { recipient: "CHEN, ADA" }),
      paper("form", { name: "名" }),
      paper("business_card", { name: "Somebody Else" }),
    ];
    expect(knownSenders(papers).map((k) => k.count)).toEqual([2, 1, 1]);
    expect(knownSenders(papers).slice(1).map((k) => k.name)).toEqual(["Example Trading", "晴光診所"]);
    expect(knownPeople(papers)).toEqual([{ name: "Ada Chen", count: 2 }]);
    // Two papers to the same company: that is one the user has to do with.
    expect(knownPeople([...papers, papers[3]!], ["王小明", "Ada Chen"])).toEqual([
      { name: "王小明", count: 0 },
      { name: "Ada Chen", count: 2 },
      { name: "範例設計有限公司", count: 2 },
    ]);
  });

  it("finds a name while somebody types, by any of its spellings", () => {
    const [costco] = knownSenders([paper("receipt", { vendor: "COSTCO WHOLESALE #481" }), paper("receipt", { vendor: "好市多" })]);
    expect(costco).toEqual({ name: "好市多", count: 2, also: ["COSTCO WHOLESALE"] });
    const meant = (typed: string) => nameMeant(typed, costco!.name, costco!.also);
    expect(meant("")).toBe("好市多");
    expect(meant("好市")).toBe("好市多");
    // What is shown says why it is there: papers call it that.
    expect(meant("cos")).toBe("COSTCO WHOLESALE");
    expect(meant("whole sale")).toBe("COSTCO WHOLESALE");
    // Taiwan's own name of the company stands on none of them.
    expect(meant("开市客")).toBe("好市多");
    expect(meant("uber")).toBeNull();
    expect(nameMeant("报帐", "報帳")).toBe("報帳");
    expect(nameMeant("mueller", "Bäckerei Müller")).toBeNull();
    expect(nameMeant("muller", "Bäckerei Müller")).toBe("Bäckerei Müller");
  });

  it("gives all spellings one key, and strangers another", () => {
    expect(senderKey("COSTCO WHOLESALE #481")).toBe(senderKey("好市多"));
    expect(senderKey("老王牛肉麵 中山店")).toBe(senderKey("老王牛肉麵 信義分店"));
    expect(senderKey("國泰世華")).not.toBe(senderKey("國泰人壽"));
    expect(sameSender("Acme Tools", "ACME TOOLS LTD")).toBe(true);
  });

  it("knows a person in any order", () => {
    expect(personMatches("WANG, XIAO-MING", "Xiaoming Wang")).toBe(true);
    expect(personMatches("Anna Maria Schmidt", "Anna Schmidt")).toBe(true);
    expect(personMatches("王小明 先生", "王小明")).toBe(true);
    expect(personMatches("陈美丽", "陳美麗")).toBe(true);
    expect(personMatches("Joann Leeds", "Ann Lee")).toBe(false);
    expect(personMatches("Julian Smith", "An Li")).toBe(false);
  });
});

describe("conditions in terms of a paper", () => {
  it("asks for one of several kinds", () => {
    const r = rule({ kinds: ["receipt", "invoice"] });
    expect(ruleMatches(paper("receipt"), r)).toBe(true);
    expect(ruleMatches(paper("invoice"), r)).toBe(true);
    expect(ruleMatches(paper("bill"), r)).toBe(false);
  });

  it("finds the sender whatever the kind of paper calls it", () => {
    const r = rule({ senders: ["Uber", "台灣電力"] });
    expect(ruleMatches(paper("receipt", { vendor: "UBER *TRIP" }), r)).toBe(true);
    expect(ruleMatches(paper("invoice", { issuer: "Uber B.V." }), r)).toBe(true);
    expect(ruleMatches(paper("bill", { institution: "臺灣電力公司" }), r)).toBe(true);
    expect(ruleMatches(paper("other", { sender: "Uber Support" }), r)).toBe(true);
    expect(ruleMatches(paper("contract", { parties: ["Anna Schmidt", "Uber B.V."] }), r)).toBe(true);
    expect(ruleMatches(paper("receipt", { vendor: "Bolt" }), r)).toBe(false);
  });

  it("takes the title only where a sender should stand and none could be read", () => {
    const r = rule({ senders: ["Uber"] });
    expect(ruleMatches(paper("receipt", {}, { title: "Uber 機場" }), r)).toBe(true);
    expect(ruleMatches(paper("receipt", { vendor: "Bolt" }, { title: "wie Uber" }), r)).toBe(false);
    expect(ruleMatches(paper("notes", {}, { title: "Uber or Bolt?" }), r)).toBe(false);
  });

  it("compares the sum that counts on each kind of paper", () => {
    expect(amountOf(paper("receipt", { tax: 5, total: 83.2 }))).toBe(83.2);
    const r = rule({ from: 50, to: 200 });
    expect(ruleMatches(paper("receipt", { total: 83.2 }), r)).toBe(true);
    expect(ruleMatches(paper("bill", { amountDue: 200 }), r)).toBe(true);
    expect(ruleMatches(paper("pay_stub", { grossPay: 900, netPay: 150 }), r)).toBe(true);
    expect(ruleMatches(paper("insurance_policy", { premium: 49.99 }), r)).toBe(false);
    expect(ruleMatches(paper("receipt"), r)).toBe(false);
    expect(ruleMatches(paper("receipt", { total: 1e6 }), rule({ from: 1000 }))).toBe(true);
    expect(ruleMatches(paper("receipt", { total: 1000.5 }), rule({ to: 1000 }))).toBe(false);
    expect(conditionMatches(paper("invoice", { amount: 120 }), { field: "amount", op: "gte", value: 100 })).toBe(true);
    expect(conditionMatches(paper("invoice", { amount: 120 }), { field: "amount", op: "lt", value: 100 })).toBe(false);
  });

  it("finds words in the title and the text, in either script, but not inside other words", () => {
    const has = (words: string, text: string, title = "") => ruleMatches(paper("other", {}, { text, title }), rule({ words: [words] }));
    expect(has("Nebenkosten", "Ihre NEBENKOSTEN 2025")).toBe(true);
    expect(has("rent", "monthly rental")).toBe(true);
    expect(has("rent", "ask your parents")).toBe(false);
    expect(has("管理費", "社区管理费 收据")).toBe(true);
    expect(has("管理費", "管 理 費")).toBe(true);
    expect(has("Kita", "", "Kita Rechnung")).toBe(true);
  });

  it("knows whose card it is, and that a business card names somebody else", () => {
    const r = rule({ people: ["王小明", "Xiaoming Wang"] });
    expect(ruleMatches(paper("passport", { name: "WANG, XIAO-MING" }), r)).toBe(true);
    expect(ruleMatches(paper("insurance_card", { insured: "王小明" }), r)).toBe(true);
    expect(ruleMatches(paper("passport", { name: "WANG, MEI-LI" }), r)).toBe(false);
    expect(ruleMatches(paper("business_card", { name: "王小明" }), r)).toBe(false);
  });

  it("one line of several is enough when it is asked for that way", () => {
    const r = rule({ senders: ["Uber"], from: 1000 }, { match: "any" });
    expect(ruleMatches(paper("receipt", { vendor: "Uber", total: 3 }), r)).toBe(true);
    expect(ruleMatches(paper("receipt", { vendor: "Bolt", total: 3000 }), r)).toBe(true);
    expect(ruleMatches(paper("receipt", { vendor: "Bolt", total: 3 }), r)).toBe(false);
    // From and to are one line: 5 is neither "from 10" nor "to 3".
    expect(ruleMatches(paper("receipt", { total: 5 }), rule({ from: 10, to: 20, words: ["x"] }, { match: "any" }))).toBe(false);
  });
});

describe("a rule as a form", () => {
  it("comes back as it was filled in", () => {
    const a = asks({ kinds: ["receipt", "invoice"], senders: ["Uber", "好市多"], words: ["travel"], people: ["王小明"], from: 10.5, to: null });
    expect(ruleAsks({ match: "all", conditions: ruleConditions(a) })).toEqual(a);
    expect(ruleConditions(NOTHING_ASKED)).toEqual([]);
    expect(ruleConditions(asks({ senders: ["  ", "A|B"] }))).toEqual([{ field: "party", op: "contains", value: "A B" }]);
  });

  it("shows what an agent wrote over the API, and keeps what it has no line for", () => {
    const conditions: RuleCondition[] = [
      { field: "type", op: "eq", value: "receipt" },
      { field: "vendor", op: "contains", value: "Uber" },
      { field: "issuer", op: "contains", value: "Uber" },
      { field: "total", op: "gte", value: 20 },
      { field: "dueDate", op: "exists" },
    ];
    const a = ruleAsks({ match: "all", conditions });
    expect(a).toMatchObject({ kinds: ["receipt"], senders: ["Uber"], from: 20, to: null });
    expect(a.others).toEqual([conditions[2], conditions[4]]);
    expect(ruleConditions(a).slice(-2)).toEqual([conditions[2], conditions[4]]);
    expect(ruleAsks({ match: "any", conditions: conditions.slice(1, 3) }).senders).toEqual(["Uber"]);
  });

  it("puts the exception before the general case, whichever came first", () => {
    const general = rule({ kinds: ["receipt"] }, { id: "general", action: { moveToFolderId: "receipts" } });
    const costco = rule({ kinds: ["receipt"], senders: ["Costco"] }, { id: "costco", action: { moveToFolderId: "home" } });
    const paid = paper("receipt", { vendor: "Costco" });
    for (const list of [withNewRule([general], costco), withNewRule([costco], general)]) {
      expect(list.map((r) => [r.id, r.order])).toEqual([["costco", 0], ["general", 1]]);
      expect(evaluateRules(paid, list)?.id).toBe("costco");
    }
    // Of two that ask for as much the newer one wins.
    expect(withNewRule([costco, { ...general, order: 1 }], { ...costco, id: "newer" }).map((r) => r.id)).toEqual(["newer", "costco", "general"]);
    expect(withNewRule([costco], { ...costco, enabled: false })).toHaveLength(1);
  });
});

describe("rules the app proposes", () => {
  let n = 0;
  const move = (subject: RuleSubject, to: string, id = `d${++n}`): FiledByHand => ({ id, subject, toFolderId: to, at: new Date(Date.UTC(2026, 0, 1, 0, ++n)).toISOString() });
  const costco = (vendor = "Costco") => paper("receipt", { vendor });

  it("after three papers of one shop, however it is spelled", () => {
    const history = [move(costco("COSTCO WHOLESALE #481"), "home"), move(costco("好市多"), "home")];
    expect(suggestRule(history)).toBeNull();
    const r = suggestRule([...history, move(costco("C0STCO"), "home")])!;
    expect(ruleAsks(r)).toMatchObject({ kinds: ["receipt"] });
    for (const v of ["COSTCO WHOLESALE", "好市多", "Costco"]) expect(ruleMatches(costco(v), r)).toBe(true);
    expect(r.action).toEqual({ moveToFolderId: "home" });
  });

  it("one paper that was moved three times is one paper", () => {
    expect(suggestRule([move(costco(), "a", "same"), move(costco(), "b", "same"), move(costco(), "home", "same"), move(costco(), "home")])).toBeNull();
  });

  it("for a kind that names no sender, unless some of it went elsewhere", () => {
    const three = [1, 2, 3].map(() => move(paper("notes", { subject: "Math" }), "study"));
    expect(ruleAsks(suggestRule(three)!)).toMatchObject({ kinds: ["notes"], senders: [] });
    expect(suggestRule([move(paper("notes"), "work"), ...three])).toBeNull();
    // What nobody could read is no kind.
    expect(suggestRule([1, 2, 3].map(() => move(paper("other"), "study")))).toBeNull();
    // Receipts whose shop could not be read, among others that have one.
    expect(suggestRule([move(costco(), "home"), ...[1, 2, 3].map(() => move(paper("receipt"), "work"))])).toBeNull();
  });

  it("for a sender whatever its papers are, and for each kind when they go apart", () => {
    const power = (type: DocumentType) => paper(type, type === "bill" ? { institution: "台灣電力" } : { sender: "台電" });
    const r = suggestRule([move(power("bill"), "flat"), move(power("other"), "flat"), move(power("bill"), "flat")])!;
    expect(ruleAsks(r)).toMatchObject({ kinds: [], senders: ["台電"] });
    const bank = (type: DocumentType) => paper(type, { bank: "玉山銀行" });
    const apart = [1, 2, 3].flatMap(() => [move(bank("bank_statement"), "bank"), move(bank("bill"), "bills")]);
    expect(ruleAsks(suggestRule(apart, { latest: true })!)).toMatchObject({ kinds: ["bill"] });
  });

  it("asks only about what was just moved, and never again after a no", () => {
    const three = [1, 2, 3].map(() => move(costco(), "home"));
    const later = [...three, move(paper("receipt", { vendor: "Safeway" }), "home")];
    expect(suggestRule(later)).not.toBeNull();
    expect(suggestRule(later, { latest: true })).toBeNull();
    const no = proposalKey(suggestRule(three, { latest: true })!);
    expect(suggestRule([...three, move(costco("COSTCO WHOLESALE"), "home")], { latest: true, declined: [no] })).toBeNull();
    // Another folder is another question.
    const moved = [1, 2, 3].map(() => move(costco(), "food"));
    expect(suggestRule(moved, { latest: true, declined: [no] })?.action.moveToFolderId).toBe("food");
  });

  it("does not propose what a rule already does, but does when the rule goes elsewhere", () => {
    const three = [1, 2, 3].map(() => move(costco(), "home"));
    const have = suggestRule(three)!;
    expect(suggestRule(three, { existing: [have] })).toBeNull();
    expect(suggestRule(three, { existing: [{ ...have, enabled: false }] })).not.toBeNull();
    const other = { ...have, id: "old", action: { moveToFolderId: "work" } };
    const next = suggestRule(three, { existing: [other] })!;
    expect(evaluateRules(costco(), withNewRule([other], next))?.action.moveToFolderId).toBe("home");
  });

  it("prepares a rule from one paper", () => {
    expect(ruleAsks(ruleLike([costco("COSTCO WHOLESALE #12")], "home")!)).toMatchObject({ kinds: ["receipt"], senders: ["COSTCO WHOLESALE"] });
    expect(ruleLike([paper("other")], "home")).toBeNull();
  });
});
