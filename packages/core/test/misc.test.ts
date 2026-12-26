import { describe, expect, it } from "vitest";
import { DocumentMeta, type FilingRule, type Field } from "@freedomscan/schema";
import {
  contentHash,
  defaultFolderKeyFor,
  dueMistakes,
  evaluateRules,
  findDuplicates,
  fireDates,
  generateReminders,
  hammingDistance,
  isUlid,
  leadTimeDate,
  mistakeFields,
  mistakeTitle,
  newId,
  nextFireDate,
  normalizeText,
  planDefaultFolders,
  processCapture,
  scheduleReview,
  simhash,
  suggestRule,
  toCsvIndex,
  toSidecarMarkdown,
  ulidTime,
  type MistakeDraft,
  type MoveEvent,
  type RuleSubject,
} from "../src/index.ts";
import { COSTCO, LEASE, NOW, PASSPORT, PGE_BILL, W2, page } from "./fixtures.ts";

const f = (key: string, value: Field["value"], currency?: string): Field => ({ key, value, confidence: 0.95, ...(currency ? { currency } : {}) });

describe("dedupe", () => {
  it("normalizes text and hashes it", () => {
    expect(normalizeText("  Ｈｅｌｌｏ,  WORLD!  Café—ok ")).toBe("hello world cafe ok");
    expect(normalizeText("全家 便利商店！")).toBe("全家 便利商店");
    expect(contentHash("Hello, World")).toBe(contentHash("hello world"));
  });

  it("simhash: identical after normalization, close for light OCR noise, far for other documents", () => {
    const a = simhash(COSTCO);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(simhash(COSTCO.toUpperCase().replace(/ +/g, " "))).toBe(a);
    expect(hammingDistance(simhash(W2), simhash(W2.replace("Wages", "Wagcs")))).toBeLessThanOrEqual(3);
    expect(hammingDistance(a, simhash(LEASE))).toBeGreaterThan(10);
    expect(hammingDistance("ffffffffffffffff", "0000000000000000")).toBe(64);
    expect(simhash("")).toBe("0000000000000000");
  });

  it("findDuplicates: exact by content hash, then near by distance", () => {
    const fp = simhash(W2);
    const hits = findDuplicates({ fingerprint: fp, contentHash: "h1" }, [
      { id: "same", contentHash: "h1", fingerprint: "0000000000000001" },
      { id: "rescan", fingerprint: simhash(W2.replace("Wages", "Wagcs")) },
      { id: "other", fingerprint: simhash(LEASE) },
    ]);
    expect(hits.map((h) => [h.id, h.kind])).toEqual([["same", "exact"], ["rescan", "near"]]);
  });
});

describe("filing", () => {
  it("default folders per type and mode, with fallbacks", () => {
    expect(defaultFolderKeyFor({ type: "receipt" })).toBe("finance_receipts");
    expect(defaultFolderKeyFor({ type: "business_card" })).toBeNull();
    expect(defaultFolderKeyFor({ type: "other", mode: "kids_art" })).toBe("family_artwork");
    expect(defaultFolderKeyFor({ type: "receipt", available: ["inbox", "archive", "work", "work_expense_receipts"] })).toBe("work_expense_receipts");
    expect(defaultFolderKeyFor({ type: "tax_form", available: ["inbox", "tax"] })).toBe("tax");
    expect(defaultFolderKeyFor({ type: "lease", available: ["inbox"] })).toBe("inbox");
  });

  it("plans folders for use cases (inbox + archive always, deduped, year folders)", () => {
    const plan = planDefaultFolders(["household", "applications"], { year: 2026 });
    const keys = plan.map((p) => p.key);
    expect(keys.slice(0, 2)).toEqual(["inbox", "archive"]);
    expect(keys.filter((k) => k === "ids")).toHaveLength(1);
    expect(plan.find((p) => p.key === "tax_year")).toEqual({ key: "tax_year", parent: "tax", sensitive: true, shared: false, isYear: true, year: 2026 });
    expect(plan.find((p) => p.key === "family_shared")?.shared).toBe(true);
    expect(planDefaultFolders([], { year: 2026 }).map((p) => p.key)).toEqual(["inbox", "archive"]);
  });

  const costco: RuleSubject = { type: "receipt", title: "Receipt COSTCO WHOLESALE 83.20", text: "costco wholesale", fields: [f("vendor", "COSTCO WHOLESALE"), f("total", 83.2, "USD")], tags: ["Groceries"] };
  const rule = (id: string, order: number, match: "all" | "any", conditions: FilingRule["conditions"], enabled = true): FilingRule => ({ id, name: id, order, enabled, match, conditions, action: { moveToFolderId: `f-${id}` } });

  it("evaluates rules in order with all/any and case-insensitive operators", () => {
    const rules = [
      rule("big", 2, "all", [{ field: "type", op: "eq", value: "receipt" }, { field: "total", op: "gt", value: 50 }]),
      rule("costco", 1, "all", [{ field: "vendor", op: "contains", value: "costco" }]),
      rule("disabled", 0, "any", [{ field: "type", op: "eq", value: "receipt" }], false),
      rule("tag", 3, "any", [{ field: "tags", op: "eq", value: "groceries" }, { field: "title", op: "contains", value: "nothing" }]),
    ];
    expect(evaluateRules(costco, rules)?.id).toBe("costco");
    expect(evaluateRules(costco, rules.filter((r) => r.id !== "costco"))?.id).toBe("big");
    expect(evaluateRules({ ...costco, fields: [f("total", 10)] }, rules.slice(2))?.id).toBe("tag");
    expect(evaluateRules(costco, [rule("x", 0, "all", [{ field: "dueDate", op: "exists" }])])).toBeNull();
    expect(evaluateRules(costco, [rule("x", 0, "all", [{ field: "total", op: "lte", value: "83.2" }])])?.id).toBe("x");
  });

  it("suggests a rule after three consistent moves (§8.8.5)", () => {
    const move = (vendor: string, to: string, at: string): MoveEvent => ({ subject: { ...costco, fields: [f("vendor", vendor)] }, toFolderId: to, at });
    const history = [move("COSTCO WHOLESALE #481", "home", "2026-01-01T00:00:00Z"), move("Costco", "home", "2026-02-01T00:00:00Z")];
    expect(suggestRule(history)).toBeNull();
    const s = suggestRule([...history, move("COSTCO WHOLESALE", "home", "2026-03-01T00:00:00Z"), move("Safeway", "home", "2026-03-02T00:00:00Z")])!;
    expect(s.action.moveToFolderId).toBe("home");
    expect(s.conditions).toEqual([{ field: "type", op: "eq", value: "receipt" }, { field: "party", op: "contains", value: "Costco" }]);
    expect(evaluateRules(costco, [s])?.id).toBe(s.id);
    expect(suggestRule([...history, move("Costco", "home", "2026-03-01T00:00:00Z")], { existing: [s] })).toBeNull();
  });
});

describe("reminders (§8.15)", () => {
  it("passport expiry: 9 and 6 calendar months ahead", () => {
    const [r] = generateReminders({ type: "passport", fields: [f("expiryDate", "2031-05-31")], documentDate: null }, { now: NOW });
    expect(r).toEqual({ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-31", leadTimes: [{ months: 9 }, { months: 6 }], enabled: true });
    expect(leadTimeDate("2031-05-31", { months: 9 })).toBe("2030-08-31");
    expect(leadTimeDate("2031-05-31", { months: 6 })).toBe("2030-11-30");
    expect(nextFireDate(r!, NOW, { utcOffsetMinutes: 0 })?.toISOString()).toBe("2030-08-31T09:00:00.000Z");
    expect(nextFireDate(r!, new Date("2030-09-01T00:00:00Z"), { utcOffsetMinutes: 0 })?.toISOString()).toBe("2030-11-30T09:00:00.000Z");
    expect(nextFireDate(r!, new Date("2030-12-01T00:00:00Z"))).toBeNull();
    expect(nextFireDate({ ...r!, enabled: false }, NOW)).toBeNull();
  });

  it("skips past dates and keeps return-by reminders off by default", () => {
    expect(generateReminders({ type: "passport", fields: [f("expiryDate", "2012-04-15")], documentDate: null }, { now: NOW })).toEqual([]);
    const [ret] = generateReminders({ type: "receipt", fields: [f("returnBy", "2027-01-15")], documentDate: "2026-12-16" }, { now: NOW });
    expect(ret).toMatchObject({ kind: "return_by", enabled: false });
    const lease = processCapture({ pages: [page(LEASE)], locale: "en", region: "intl-us", now: new Date("2026-06-01T12:00:00Z") });
    expect(lease.meta.reminders.map((x) => [x.kind, x.dueDate])).toEqual([["contract_expiry", "2026-12-31"], ["contract_notice", "2026-11-01"]]);
  });

  it("a contract that only has an end is remembered a month and a week before", () => {
    const [r, ...more] = generateReminders({ type: "contract", fields: [f("expiryDate", "2027-03-31")], documentDate: null }, { now: NOW });
    expect(more).toEqual([]);
    expect(r).toMatchObject({ kind: "contract_expiry", fieldKey: "expiryDate", leadTimes: [{ days: 30 }, { days: 7 }], enabled: true });
    expect(fireDates(r!, NOW, { utcOffsetMinutes: 0 }).map((d) => d.toISOString())).toEqual(["2027-03-01T09:00:00.000Z", "2027-03-24T09:00:00.000Z"]);
    expect(fireDates(r!, new Date("2027-03-02T00:00:00Z"), { utcOffsetMinutes: 0 })).toHaveLength(1);
    expect(fireDates({ ...r!, enabled: false }, NOW)).toEqual([]);
  });

  it("what the user turned off or wants to know earlier stays when the fields are read again", () => {
    const before = [
      { kind: "payment_due" as const, fieldKey: "dueDate", leadTimes: [{ days: 3 }], enabled: false },
      { kind: "id_expiry" as const, fieldKey: "expiryDate", leadTimes: [{ days: 1 }], enabled: false },
    ];
    const [bill] = generateReminders({ type: "bill", fields: [f("dueDate", "2027-01-20")], documentDate: null }, { now: NOW, before });
    expect(bill).toMatchObject({ dueDate: "2027-01-20", leadTimes: [{ days: 3 }], enabled: false });
    // Another kind of document: its own defaults.
    const [passport] = generateReminders({ type: "passport", fields: [f("expiryDate", "2031-05-31")], documentDate: null }, { now: NOW, before });
    expect(passport).toMatchObject({ leadTimes: [{ months: 9 }, { months: 6 }], enabled: true });
  });
});

describe("mistakes (§8.6)", () => {
  it("1/3/7/14/30 then mastered; again resets", () => {
    let m = { status: "new" as const, step: 0, nextReviewDate: "2026-12-22" } as Parameters<typeof scheduleReview>[0];
    m = scheduleReview(m, "good", "2026-12-22");
    expect(m).toEqual({ status: "reviewing", step: 1, nextReviewDate: "2026-12-25" });
    m = scheduleReview(m, "good", "2026-12-25");
    expect(m.nextReviewDate).toBe("2027-01-01");
    m = scheduleReview(m, "again", new Date(2027, 0, 1, 12));
    expect(m).toEqual({ status: "reviewing", step: 0, nextReviewDate: "2027-01-02" });
    for (const d of ["2027-01-02", "2027-01-05", "2027-01-12", "2027-01-26"]) m = scheduleReview(m, "good", d);
    expect(m).toEqual({ status: "reviewing", step: 4, nextReviewDate: "2027-02-25" });
    expect(scheduleReview(m, "good", "2027-02-25")).toMatchObject({ status: "mastered", nextReviewDate: null });
    expect(scheduleReview({ status: "new", step: 0, nextReviewDate: "2026-12-22" }, "mastered")).toMatchObject({ status: "mastered", nextReviewDate: null });
  });

  it("dueMistakes", () => {
    const list = [
      { id: "a", status: "reviewing" as const, nextReviewDate: "2026-12-20" },
      { id: "b", status: "new" as const, nextReviewDate: "2026-12-22" },
      { id: "c", status: "mastered" as const, nextReviewDate: null },
      { id: "d", status: "new" as const, nextReviewDate: "2026-12-19" },
    ];
    expect(dueMistakes(list, "2026-12-21").map((m) => m.id)).toEqual(["d", "a"]);
  });

  it("keeps everything about a question in fields that need no second look", () => {
    const now = new Date(2026, 11, 23, 10);
    const fields = mistakeFields({ subject: "math", points: ["分數", " 通分 ", " "], cause: "careless", question: " 1/2 + 1/3\n", answer: "5/6", explanation: "", source: "期中考 · 第 2 頁" }, "zh-Hant", now);
    expect(fields.map((x) => [x.key, x.value])).toEqual([
      ["subject", "數學"],
      ["knowledgePoint", "分數, 通分"],
      ["cause", "careless"],
      ["reviewStatus", "new"],
      ["reviewStep", 0],
      ["nextReviewDate", "2026-12-24"],
      ["question", "1/2 + 1/3"],
      ["answer", "5/6"],
      ["source", "期中考 · 第 2 頁"],
    ]);
    expect(fields.every((x) => x.confidence === 1 && x.confirmed)).toBe(true);
    // A word of one's own stays as it is, and nothing known is nothing but the plan.
    expect(mistakeFields({ subject: "Latin" }, "de", now)[0]!.value).toBe("Latin");
    expect(mistakeFields({}, "en", now).map((x) => x.key)).toEqual(["reviewStatus", "reviewStep", "nextReviewDate"]);
    // This date is what the reminder is made from.
    expect(generateReminders({ type: "mistake", fields, documentDate: null }, { now })).toEqual([expect.objectContaining({ kind: "mistake_review", fieldKey: "nextReviewDate", dueDate: "2026-12-24" })]);
  });

  it("names a question by subject and topic, else by its first words", () => {
    const title = (m: MistakeDraft) => mistakeTitle(m, "zh-Hant", "錯題");
    expect(title({ subject: "math", points: ["分數", "通分"], question: "1/2 + 1/3" })).toBe("數學 分數");
    expect(title({ subject: "math", question: "小明有 12 顆蘋果，\n分給 4 個人，每個人有幾顆？" })).toBe("數學 小明有 12 顆蘋果， 分給 4 個");
    expect(title({ question: "$\\frac{1}{2} + \\frac{1}{3}$ = ?" })).toBe("1 2 + 1 3 = ?");
    expect(title({ subject: "Latin" })).toBe("Latin");
    expect(title({ points: [" "], question: " " })).toBe("錯題");
  });
});

describe("ids, sidecars and CSV", () => {
  it("newId: 26-char Crockford ULIDs, monotonic within a millisecond", () => {
    const t = new Date("2026-12-21T00:00:00.000Z");
    const ids = Array.from({ length: 50 }, () => newId(t));
    expect(ids.every(isUlid)).toBe(true);
    expect(ids.every((id) => id.length === 26 && /^[0-9A-HJKMNP-TV-Z]+$/.test(id))).toBe(true);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(50);
    expect(ulidTime(ids[0]!)).toBe(t.getTime());
    expect(newId(new Date(t.getTime() + 1)) > ids[49]!).toBe(true);
  });

  it("markdown sidecar: front matter, masked sensitive fields, per-page text", () => {
    const pp = processCapture({ pages: [page(PASSPORT)], locale: "en", region: "intl-us", now: NOW, id: "01JPASSPORT" });
    const md = toSidecarMarkdown(pp.meta, [{ page: 1, text: "Passport No. L898902C3" }]);
    expect(md.startsWith("---\nschema: freedomscan.document/1.0\nid: 01JPASSPORT\n")).toBe(true);
    expect(md).toContain("type: passport");
    expect(md).toContain("passportNumber: \"•••••02C3\"");
    expect(md).not.toContain("L898902C3");
    expect(md).toContain("## Page 1");
    expect(toSidecarMarkdown(pp.meta, [{ page: 1, text: "L898902C3" }], { includeSensitive: true })).toContain("passportNumber: L898902C3");
    const bill = processCapture({ pages: [page(PGE_BILL)], locale: "en", region: "intl-us", now: NOW, id: "01JBILL" });
    const billMd = toSidecarMarkdown(bill.meta, [{ page: 1, text: PGE_BILL }]);
    expect(billMd).toContain("  amountDue: 117.42\n  amountDue_currency: USD");
    expect(billMd).toContain("title: PG&E Bill\n");
  });

  it("CSV index: RFC 4180 quoting, CRLF, formula guard", () => {
    const r = processCapture({ pages: [page(COSTCO)], locale: "en", region: "intl-us", now: NOW, id: "01JCOSTCO" });
    const meta = DocumentMeta.parse({ ...r.meta, title: 'Costco, "bulk"', tags: ["=cmd()"] });
    const csv = toCsvIndex([meta]);
    const [header, row] = csv.split("\r\n");
    expect(header).toBe("id,title,type,documentDate,folder,tags,sensitivity,pages,capturedAt,amount,currency,counterparty,expires,fields");
    expect(row!.startsWith('01JCOSTCO,"Costco, ""bulk""",receipt,2026-03-14,Finance/Receipts/2026,\'=cmd(),normal,1,')).toBe(true);
    expect(row).toContain(",83.2,USD,Costco,,");
    const lease = processCapture({ pages: [page(LEASE)], locale: "en", region: "intl-us", now: NOW, id: "01JLEASE" });
    expect(toCsvIndex([lease.meta])).toContain(",2400,USD,Oak Properties LLC,2026-12-31,");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
