/** What an app remembers of papers somebody has put in their place, what it proposes from that, and how it says it (§8.8.5). */
import { describe, expect, it } from "vitest";
import type { DocumentType, Field, FilingRule } from "@freedomscan/schema";
import {
  applyRule,
  askedNow,
  exampleRules,
  handAfter,
  isUsualPlace,
  noHabits,
  noteOf,
  NOTHING_ASKED,
  offerText,
  parseHabits,
  proposalAfter,
  ruleConditions,
  ruledAfter,
  ruleText,
  turnedDown,
  withMoves,
  withoutMoves,
  type FiledPaper,
  type FilingHabits,
  type FilingPlace,
  type RuleAsks,
  type RuleWords,
} from "../src/index.ts";

const fields = (vendor?: string): Field[] => (vendor ? [{ key: "vendor", value: vendor, confidence: 0.9 }] : []);
const rule = (a: Partial<RuleAsks>, more: Partial<FilingRule> = {}): FilingRule => ({ id: "r", name: "r", order: 0, enabled: true, match: "all", conditions: ruleConditions({ ...NOTHING_ASKED, ...a }), action: { moveToFolderId: "x" }, ...more });
let clock = 0;
const move = (h: FilingHabits, id: string, vendor: string | undefined, to: string, type: DocumentType = "receipt"): FilingHabits => ({ ...h, moves: withMoves(h.moves, [noteOf({ id, type, fields: fields(vendor) }, to, new Date(2026, 0, 1, 0, clock++).toISOString())]) });
const three = (to = "home") => ["a", "b", "c"].reduce((h, id) => move(h, id, "Costco", to), noHabits());

describe("what is remembered", () => {
  it("survives a damaged file", () => {
    expect(parseHabits(null)).toEqual(noHabits());
    expect(parseHabits("x")).toEqual(noHabits());
    const good = noteOf({ id: "a", type: "receipt", fields: fields("Costco") }, "home", "2026-01-01T00:00:00.000Z");
    expect(parseHabits({ moves: [good, null, { id: 1 }], no: ["k", 3], asked: { k: 3, l: "x" }, hand: "x", ruled: { a: "home", b: 1 } })).toEqual({ moves: [good], no: ["k"], asked: { k: 3 }, hand: [], ruled: { a: "home" } });
  });

  it("is the last word about each paper", () => {
    const h = move(move(noHabits(), "a", "Costco", "home"), "a", "Costco", "work");
    expect(h.moves.map((m) => [m.id, m.sender, m.to])).toEqual([["a", "Costco", "work"]]);
  });

  it("goes back with a move that is taken back, and leaves the rest", () => {
    const before = { ...move(noHabits(), "a", "Costco", "home"), ruled: { a: "home", z: "tax" }, hand: ["b"] };
    let now: FilingHabits = move(move(before, "a", "Costco", "work"), "b", "Costco", "work");
    now = { ...now, ruled: ruledAfter(now.ruled, [{ id: "a", at: null }, { id: "b", at: null }]), hand: handAfter(now.hand, [{ id: "a", usual: false }, { id: "b", usual: false }]) };
    const later = move(now, "c", "Costco", "work");
    const back = withoutMoves(later, before, ["a", "b"]);
    expect(back.moves.map((m) => [m.id, m.to])).toEqual([["a", "home"], ["c", "work"]]);
    expect(back.ruled).toEqual({ z: "tax", a: "home" });
    expect(back.hand).toEqual(["b"]);
  });

  it("does not grow for ever", () => {
    let h = noHabits();
    for (let i = 0; i < 260; i++) h = move(h, `d${i}`, "Costco", "home");
    expect(h.moves).toHaveLength(200);
    expect(h.moves[0]!.id).toBe("d60");
  });
});

describe("a proposal after a move", () => {
  it("comes with the third paper, not while a rule does it already, and never after a no", () => {
    const h = three();
    const p = proposalAfter(h, [])!;
    expect(p).toMatchObject({ papers: 3, rule: { action: { moveToFolderId: "home" } } });
    expect(proposalAfter(h, [{ ...p.rule, enabled: true }])).toBeNull();
    expect(proposalAfter(move(turnedDown(askedNow(h, p), p), "d", "Costco", "home"), [])).toBeNull();
  });

  it("does not ask about the folder where the app puts such papers anyway", () => {
    const usual = (to: { systemKey: "finance_receipts" | "inbox" } | undefined) => (type: DocumentType) => isUsualPlace(type, to);
    expect(proposalAfter(three("receipts"), [], usual({ systemKey: "finance_receipts" }))).toBeNull();
    expect(proposalAfter(three("home"), [], usual(undefined))).not.toBeNull();
    // Papers of all sorts from one sender: the app would put only some of them there. (What it does not know goes to the inbox.)
    const sorts = (["receipt", "invoice", "other"] as DocumentType[]).reduce((h, type, i) => move(h, `d${i}`, "Costco", "x", type), noHabits());
    expect(proposalAfter(sorts, [], usual({ systemKey: "finance_receipts" }))?.rule.conditions.map((c) => c.field)).toEqual(["party"]);
    expect(proposalAfter(sorts, [], usual({ systemKey: "inbox" }))).toBeNull();
  });

  it("comes again after two more papers when nobody answered, three times at most", () => {
    let h = noHabits();
    const shown: number[] = [];
    for (let i = 1; i <= 20; i++) {
      h = move(h, `d${i}`, "Costco", "home");
      const p = proposalAfter(h, []);
      if (!p) continue;
      shown.push(i);
      h = askedNow(h, p);
    }
    expect(shown).toEqual([3, 5, 7]);
  });
});

describe("a rule and a new paper", () => {
  it("gives it the folder and the tags, and leaves it when the folder is gone", () => {
    const paper = { title: "R", folderId: "inbox", tags: ["a"], sensitivity: "normal" as const };
    const r = rule({ kinds: ["receipt"] }, { action: { moveToFolderId: "work", addTags: ["a", "b"] } });
    expect(applyRule(paper, r, () => true)).toEqual({ ...paper, folderId: "work", tags: ["a", "b"] });
    expect(applyRule(paper, r, () => false)).toEqual({ ...paper, tags: ["a", "b"] });
    expect(applyRule(paper, rule({}, { action: { rename: "New", setSensitivity: "sensitive" } }), () => true)).toEqual({ ...paper, title: "New", sensitivity: "sensitive" });
  });
});

describe("where a paper lies by itself", () => {
  it("is the folder of its kind, one of a year in it, or the inbox", () => {
    const [inbox, receipts, year, own] = [{ systemKey: "inbox" as const }, { systemKey: "finance_receipts" as const }, {}, {}];
    expect([isUsualPlace("receipt", receipts), isUsualPlace("receipt", year, receipts), isUsualPlace("contract", inbox), isUsualPlace("receipt", own), isUsualPlace("contract", receipts), isUsualPlace("receipt", undefined)]).toEqual([true, true, true, false, false, false]);
  });
});

describe("examples for somebody without rules", () => {
  const places: FilingPlace[] = [
    { key: "in", name: "Inbox", parent: null, systemKey: "inbox" },
    { key: "f", name: "Finance", parent: null, systemKey: "finance" },
    { key: "r", name: "Receipts", parent: "f", systemKey: "finance_receipts" },
    { key: "y", name: "2026", parent: "r" },
    { key: "h", name: "Home", parent: null },
  ];
  let n = 0;
  const paper = (vendor: string, folder: string): FiledPaper => ({ id: `p${++n}`, type: "receipt", title: "R", tags: [], fields: fields(vendor), capturedAt: new Date(2026, 0, n).toISOString(), folder });

  it("are what was sorted by hand first, then a folder for the shop with the most papers", () => {
    const papers = [paper("Costco", "h"), paper("COSTCO WHOLESALE", "h"), paper("Uber", "y"), paper("Uber", "y"), paper("Uber", "r"), paper("Starbucks", "r")];
    const [first, second, ...rest] = exampleRules(papers, places);
    expect(first).toMatchObject({ papers: 2, rule: { action: { moveToFolderId: "h" } } });
    expect(first!.fresh).toBeUndefined();
    // (beside the folders of the years)
    expect(second).toMatchObject({ papers: 3, fresh: { name: "Uber", under: "r" }, rule: { action: { moveToFolderId: "r/Uber" } } });
    expect(rest).toEqual([]);
    // Its folder may be there already, and what somebody has is not proposed.
    const there = [...places, { key: "u", name: "uber", parent: "r" }];
    expect(exampleRules(papers, there)[1]).toMatchObject({ rule: { action: { moveToFolderId: "u" } } });
    expect(exampleRules(papers, there, { existing: [first!.rule] })).toHaveLength(1);
    expect(exampleRules(papers, places, { declined: [second!.key] })).toHaveLength(1);
  });
});

describe("the sentence", () => {
  const TEXT: Record<string, string> = {
    "ru.s.or": "{a} or {b}", "ru.s.quote": "{text}", "ru.s.word": "“{text}”", "ru.s.shop": "from {names}", "ru.s.sender": "sent by {names}", "ru.s.both": "{kind} {from}", "ru.s.words": "with {words}",
    "ru.s.amount": "{amount}", "ru.s.from": "{from} or more", "ru.s.to": "up to {to}", "ru.s.between": "{from} to {to}", "ru.s.people": "of {names}", "ru.s.others": "{count} more", "ru.s.and": ", ", "ru.s.either": ", or ",
    "ru.offer": "Put {what} in {name}?", "ru.offer.both": "every {kind} from {sender}", "ru.offer.sender": "all from {sender}", "ru.offer.kind": "all of this kind ({kind})",
  };
  const words = (locale = "en"): RuleWords => ({
    locale,
    t: (key, params = {}) => TEXT[key]!.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name])),
    docType: (type) => ({ receipt: "Receipt", bill: "Bill", id_card: "ID card" } as Record<string, string>)[type] ?? type,
    number: (value) => String(value),
  });

  it("says what a paper has to be", () => {
    const r = rule({ kinds: ["receipt", "bill"], senders: ["Uber"], words: ["travel"], from: 50, people: ["Ada"] });
    expect(ruleText(words(), rule({ kinds: ["receipt"], senders: ["Uber", "Bolt"] }))).toBe("Receipt from Uber or Bolt");
    expect(ruleText(words(), r)).toBe("Receipt or bill sent by Uber, 50 or more, with “travel”, of Ada");
    expect(ruleText(words(), { ...r, match: "any" })).toBe("Receipt or bill, or sent by Uber, or 50 or more, or with “travel”, or of Ada");
    expect(ruleText(words(), rule({ from: 50, to: 90 }))).toBe("50 to 90");
    expect(ruleText(words(), rule({ kinds: ["id_card"], others: [{ field: "tag", op: "eq", value: "x" }] }))).toBe("ID card, 1 more");
  });

  it("asks after a move, with a space only beside Latin letters in Chinese", () => {
    expect(offerText(words(), rule({ kinds: ["receipt"], senders: ["Costco"] }), "Home")).toBe("Put every receipt from Costco in Home?");
    expect(offerText(words(), rule({ kinds: ["id_card"] }), "Home")).toBe("Put all of this kind (ID card) in Home?");
    expect(offerText(words("zh-Hant"), rule({ senders: ["Costco"] }), "住家")).toBe("Put all from  Costco  in 住家?");
    expect(offerText(words("zh-Hant"), rule({ senders: ["全聯"] }), "住家")).toBe("Put all from 全聯 in 住家?");
  });
});
