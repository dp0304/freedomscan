import { describe, expect, it } from "vitest";
import {
  billablePages,
  extractJson,
  involvesSensitive,
  parseClassification,
  parseOrganizationSuggestions,
  parseSplitQuestions,
  selectRelevantPages,
  tierFor,
  tokenize,
  type AiTask,
} from "../src/index.ts";
import { doc } from "./helpers.ts";

const pages = (n: number) => Array.from({ length: n }, (_, i) => `page ${i + 1} text`);

describe("billablePages (§8.3)", () => {
  it("Q&A bills the pages read, minimum 1", () => {
    expect(billablePages({ kind: "ask", question: "q", documents: [doc("a", pages(3)), doc("b", pages(2))] })).toBe(5);
    expect(billablePages({ kind: "ask", question: "q", documents: [] })).toBe(1);
  });

  it("translation and HQ conversion bill the pages processed; blank pages are free", () => {
    expect(billablePages({ kind: "translate", document: doc("a", pages(12)), targetLanguage: "fr" })).toBe(12);
    expect(billablePages({ kind: "hq_convert", document: doc("a", ["x", "  ", "y"]), target: "docx" })).toBe(2);
  });

  it("compare bills both documents; classify and organization suggestions cost 1", () => {
    expect(billablePages({ kind: "compare", a: doc("a", pages(2)), b: doc("b", pages(3)) })).toBe(5);
    expect(billablePages({ kind: "classify", text: "long text" })).toBe(1);
    expect(billablePages({ kind: "suggest_organization", documents: [{ id: "a", title: "t", type: "receipt", folder: "Inbox" }] })).toBe(1);
  });
});

describe("tierFor (§8.17 table)", () => {
  it("routes small and large tasks", () => {
    const d = doc("a", pages(2));
    const small: AiTask[] = [
      { kind: "classify", text: "x" },
      { kind: "split_questions", document: d },
      { kind: "suggest_organization", documents: [] },
      { kind: "summarize", documents: [d], length: "short" },
      { kind: "outline", document: d },
    ];
    const large: AiTask[] = [
      { kind: "ask", question: "q", documents: [d] },
      { kind: "explain", question: "q", documents: [d] },
      { kind: "compare", a: d, b: d },
      { kind: "translate", document: d, targetLanguage: "ja" },
      { kind: "hq_convert", document: d, target: "xlsx" },
      { kind: "table_extract", document: d },
      { kind: "draft_reply", document: d },
      { kind: "summarize", documents: [d], length: "long" },
      { kind: "summarize", documents: [doc("long", pages(11))] },
    ];
    for (const t of small) expect(tierFor(t), t.kind).toBe("small");
    for (const t of large) expect(tierFor(t), t.kind).toBe("large");
  });
});

describe("involvesSensitive", () => {
  it("is true when any document in scope is sensitive", () => {
    expect(involvesSensitive({ kind: "compare", a: doc("a", ["x"]), b: doc("b", ["y"], { sensitive: true }) })).toBe(true);
    expect(involvesSensitive({ kind: "classify", text: "passport" })).toBe(false);
  });
});

describe("selectRelevantPages", () => {
  it("leaves small scopes alone (except blank pages)", () => {
    const t: AiTask = { kind: "ask", question: "q", documents: [doc("a", ["one", "", "three"])] };
    const s = selectRelevantPages(t);
    expect(s.kind === "ask" && s.documents[0]!.pages.map((p) => p.page)).toEqual([1, 3]);
  });

  it("ranks pages by relevance within the page budget, deterministic", () => {
    const docs = Array.from({ length: 12 }, (_, i) => doc(`r${i}`, [`Supermarket receipt ${i}`, `Bananas apples milk ${i}`]));
    docs.push(doc("water", ["Water utility", "Water bill amount due 54.20 EUR"], { title: "Water bill" }));
    const t: AiTask = { kind: "ask", question: "How much is my water bill?", documents: docs };
    const a = selectRelevantPages(t, { maxPages: 4 });
    const b = selectRelevantPages(t, { maxPages: 4 });
    expect(a).toEqual(b);
    if (a.kind !== "ask") throw new Error("kind");
    expect(a.documents.map((d) => d.id)).toEqual(["water"]);
    expect(a.documents[0]!.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(billablePages(a)).toBe(2);
  });

  it("falls back to the first pages when nothing matches", () => {
    const docs = Array.from({ length: 30 }, (_, i) => doc(`d${i}`, [`alpha ${i}`]));
    const s = selectRelevantPages({ kind: "ask", question: "zzz qqq", documents: docs }, { maxPages: 10, fallbackPages: 3 });
    expect(s.kind === "ask" && s.documents.map((d) => d.id)).toEqual(["d0", "d1", "d2"]);
  });

  it("respects the character budget", () => {
    const big = "renewal ".repeat(5000);
    const docs = Array.from({ length: 25 }, (_, i) => doc(`d${i}`, [big]));
    const s = selectRelevantPages({ kind: "ask", question: "renewal", documents: docs }, { maxChars: 100_000 });
    if (s.kind !== "ask") throw new Error("kind");
    const chars = s.documents.flatMap((d) => d.pages).reduce((n, p) => n + p.text.length, 0);
    expect(chars).toBeLessThanOrEqual(100_000);
    expect(s.documents.length).toBe(2);
  });

  it("finds CJK matches without word segmentation", () => {
    const docs = Array.from({ length: 25 }, (_, i) => doc(`d${i}`, [`超市收據 ${i}`]));
    docs.push(doc("car", ["汽車保險 續保日期 2027年1月15日"]));
    const s = selectRelevantPages({ kind: "ask", question: "我的車險什麼時候續保？", documents: docs }, { maxPages: 2 });
    expect(s.kind === "ask" && s.documents[0]!.id).toBe("car");
  });
});

describe("tokenize", () => {
  it("handles Latin words, numbers, CJK bigrams and drops stopwords/hiragana", () => {
    expect(tokenize("When does my Car insurance renew in 2027?")).toEqual(["car", "insurance", "renew", "2027"]);
    expect(tokenize("自動車保険の更新")).toEqual(["自動", "動車", "車保", "保険", "更新"]);
    expect(tokenize("ＡＢＣ１２３")).toEqual(["abc123"]);
  });
});

describe("output parsers", () => {
  it("extractJson finds fenced or embedded JSON", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":[1,2,{"b":"}"}]} done')).toEqual({ a: [1, 2, { b: "}" }] });
    expect(extractJson("no json")).toBeUndefined();
  });

  it("parseSplitQuestions keeps only whitelisted fields — answers never survive (§8.6)", () => {
    const out = parseSplitQuestions(
      JSON.stringify({
        questions: [
          { number: "1", page: 1, text: "Solve x+2=5", subject: "Math", knowledgePoints: ["Linear equations"], answer: "x=3", solution: "subtract 2" },
          { number: 2, page: "two", text: "  Name the capital of France  ", knowledgePoints: "geo" },
          { text: "" },
        ],
      }),
    );
    expect(out).toEqual([
      { number: "1", page: 1, text: "Solve x+2=5", subject: "Math", knowledgePoints: ["Linear equations"] },
      { number: "2", page: null, text: "Name the capital of France", knowledgePoints: [] },
    ]);
    expect(JSON.stringify(out)).not.toContain("x=3");
  });

  it("parseClassification validates the type", () => {
    expect(parseClassification('{"type":"receipt","confidence":0.93}')).toEqual({ type: "receipt", confidence: 0.93 });
    expect(parseClassification('{"type":"spaceship","confidence":1}')).toEqual({ type: "other", confidence: 0 });
    expect(parseClassification('{"type":"passport","confidence":7}')).toEqual({ type: "passport", confidence: 1 });
  });

  it("parseOrganizationSuggestions drops invented document ids", () => {
    const res = parseOrganizationSuggestions(
      JSON.stringify({
        folders: [{ path: "Finance/Bills", documentIds: ["a", "ghost"], reason: "monthly bills" }],
        rules: [{ name: "Bills", description: "type is bill → Finance/Bills" }],
        duplicates: [["a", "b"], ["a", "ghost"]],
        missing: ["Electricity bill for 2026-12"],
      }),
      ["a", "b"],
    );
    expect(res).toEqual({
      folders: [{ path: "Finance/Bills", documentIds: ["a"], reason: "monthly bills" }],
      rules: [{ name: "Bills", description: "type is bill → Finance/Bills" }],
      duplicates: [["a", "b"]],
      missing: ["Electricity bill for 2026-12"],
    });
  });
});
