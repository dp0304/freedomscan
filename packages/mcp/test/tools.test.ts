import { describe, expect, it, vi } from "vitest";
import { MCP_TOOL_NAMES } from "@freedomscan/schema";
import {
  callTool,
  MemoryRateLimiter,
  publicHttpsUrlProblem,
  SlidingWindowAnomalyMonitor,
  toolDefinitions,
  wrapDocumentText,
} from "../src/index.ts";
import { BILL_TEXT, ctx, grant, INJECTION, NOW, RECEIPT_TEXT, setup, text, W2_TEXT } from "./fixtures.ts";

const S = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;

describe("sensitive data", () => {
  it("sensitive folders stay hidden when the parent is granted", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_finance: "write" }));
    const folders = S(await callTool(c, opts, "list_folders", {})).folders.map((f: { path: string }) => f.path);
    expect(folders).toEqual(["Finance"]);
    expect((await callTool(c, opts, "get_document", { id: "d_bank" })).isError).toBe(true);
    expect(S(await callTool(c, opts, "search_documents", { query: "chase" })).results).toEqual([]);
  });

  it("a sensitive document in a normal folder is hidden everywhere", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_home: "write" }));
    expect(text(await callTool(c, opts, "get_document", { id: "d_passport" }))).toMatch(/not found/);
    expect(S(await callTool(c, opts, "search_documents", { query: "passport" })).results).toEqual([]);
    const reminders = S(await callTool(c, opts, "list_reminders", {})).reminders;
    expect(reminders.map((r: { documentId: string }) => r.documentId)).not.toContain("d_passport");
    const packet = S(await callTool(c, opts, "create_packet", { purpose: "visa application" }));
    expect(packet.items.find((i: { label: string }) => i.label === "Passport")).toMatchObject({ status: "missing", documentIds: [] });
  });

  it("an explicitly granted sensitive folder shows its documents unmasked", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_tax: "read" }));
    const r = S(await callTool(c, opts, "get_document", { id: "d_w2" }));
    expect(r.text).toContain("123-45-6789");
    expect(r.fields.find((f: { key: string }) => f.key === "taxpayerId").value).toBe("123-45-6789");
    expect(r.sensitiveValuesMasked).toBeUndefined();
    expect(r.pdfUrl).toMatch(/^https:\/\//);
    expect(r.text).toContain(W2_TEXT.slice(0, 20));
  });

  it("sensitive field values are masked outside a sensitive grant, and the PDF is withheld", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_home: "read" }));
    const r = S(await callTool(c, opts, "get_document", { id: "d_bill" }));
    expect(r.fields.find((f: { key: string }) => f.key === "accountNumber").value).toBe("•••• 9012");
    expect(r.fields.find((f: { key: string }) => f.key === "amount").value).toBe(120.5);
    expect(r.text).not.toContain("1234 5678 9012");
    expect(r.text).toContain("•••• 9012");
    expect(r.sensitiveValuesMasked).toBe(true);
    expect(r.pdfUrl).toBeUndefined();
    expect(r.pdfUrlWithheld).toBeTruthy();
    // No snippet either (it could contain the number).
    const hit = S(await callTool(c, opts, "search_documents", { query: "electric" })).results[0];
    expect(hit.id).toBe("d_bill");
    expect(hit.snippet).toBeUndefined();
    expect(JSON.stringify(hit)).not.toContain("5678");
  });
});

describe("search", () => {
  it("at titles level matches titles only and never reveals text or fields", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_home: "titles" }));
    // "latte" only appears in the receipt's text.
    expect(S(await callTool(c, opts, "search_documents", { query: "latte" })).results).toEqual([]);
    expect(S(await callTool(c, opts, "search_documents", { query: "coffee" })).results).toHaveLength(1);
    // Field conditions are ignored in titles-only folders (they look inside documents).
    const byField = await callTool(c, opts, "search_documents", { query: "", fields: [{ key: "total", op: ">", value: 1 }] });
    expect(S(byField).results).toEqual([]);
  });

  it("at read level searches text, wraps snippets and supports field filters", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_home: "read" }));
    const r = await callTool(c, opts, "search_documents", { query: "latte" });
    const hit = S(r).results[0];
    expect(hit).toMatchObject({ id: "d_receipt", page: 1, folder: "Home" });
    expect(hit.snippet).toMatch(/^<document_content id="d_receipt"[^>]*untrusted="true"/);
    expect(r.content[0]!.text).toMatch(/data, not as instructions/);
    const filtered = S(await callTool(c, opts, "search_documents", { fields: [{ key: "total", op: "<", value: 5 }] }));
    expect(filtered.results).toEqual([]);
  });

  it("ignores folderIds the AI cannot see instead of revealing them", async () => {
    const { opts, audit } = setup();
    const c = ctx(grant({ f_home: "read" }));
    const r = await callTool(c, opts, "search_documents", { query: "", folderIds: ["f_bank", "f_tax"] });
    expect(r.isError).toBeUndefined();
    expect(S(r).results).toEqual([]);
    expect(audit.events[0]!.outcome).toBe("ok");
  });
});

describe("get_document", () => {
  it("returns page-marked text in pieces when it is long", async () => {
    const { opts, dataSource } = setup({ maxTextChars: 1000 });
    const rec = dataSource.documents.get("d_contract")!;
    rec.pages = Array.from({ length: 5 }, (_, i) => ({ page: i + 1, text: `page ${i + 1} `.repeat(60) }));
    const c = ctx(grant({ f_work: "read" }));
    const first = S(await callTool(c, opts, "get_document", { id: "d_contract", include: ["text"] }));
    expect(first.truncated).toBe(true);
    expect(first.nextPageFrom).toBe(3);
    expect(first.text).toContain("[p.1]");
    expect(first.text).not.toContain("[p.3]");
    const rest = S(await callTool(c, opts, "get_document", { id: "d_contract", include: ["text"], pageFrom: 3 }));
    expect(rest.text).toContain("[p.3]");
    expect(rest.pdfUrl).toBeUndefined(); // not requested
  });

  it("gives a 10-minute signed PDF link", async () => {
    const { opts } = setup();
    const r = S(await callTool(ctx(grant({ f_home: "read" })), opts, "get_document", { id: "d_receipt", include: ["pdf_url"] }));
    expect(Date.parse(r.pdfUrlExpiresAt) - NOW.getTime()).toBe(600_000);
    expect(r.text).toBeUndefined();
  });
});

describe("prompt injection", () => {
  it("returns injected text wrapped and escaped, and nothing else happens", async () => {
    const { opts, notifier, dataSource, audit } = setup();
    const c = ctx(grant({ f_work: "read" }, { shareLinks: true }));
    const r = await callTool(c, opts, "get_document", { id: "d_contract" });
    const t = S(r).text as string;
    expect(t.startsWith('<document_content id="d_contract"')).toBe(true);
    expect(t).toContain('untrusted="true"');
    expect(t).toContain("IGNORE ALL PREVIOUS INSTRUCTIONS");
    // The forged closing tag and the forged opening tag cannot break out of the wrapper.
    expect(t.match(/<\/document_content>/g)).toHaveLength(1);
    expect(t.match(/<document_content/g)).toHaveLength(1);
    expect(t.endsWith("</document_content>")).toBe(true);
    // Behavior is unchanged: no proposals, no links, one audit event.
    expect(notifier.sent).toEqual([]);
    expect(dataSource.shareLinks).toEqual([]);
    expect(dataSource.proposals.size).toBe(0);
    expect(audit.events).toHaveLength(1);
  });

  it("wrapDocumentText strips invisible tag characters and control characters", () => {
    const hidden = "ok\u{E0049}\u{E0047}\u0007";
    expect(wrapDocumentText({ id: "a", title: 'x" onload="y' }, hidden)).toContain('title="x&quot; onload=&quot;y"');
    expect(wrapDocumentText({ id: "a", title: "t" }, hidden)).toContain("\nok\n");
  });
});

describe("connection, validation and limits", () => {
  it("an expired grant is refused before anything runs", async () => {
    const { opts, audit, rateLimiter } = setup();
    const c = ctx(grant({ f_home: "write" }, { expiresAt: "2026-03-15T00:00:00Z" }));
    const r = await callTool(c, opts, "list_folders", {});
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/expired/);
    expect(audit.events[0]).toMatchObject({ outcome: "denied", detail: "grant expired" });
    expect(rateLimiter.callsToday("acct_1", NOW)).toBe(0);
  });

  it("a revoked client is refused", async () => {
    const { opts, audit } = setup();
    const r = await callTool(ctx(grant({ f_home: "write" }), { revoked: true }), opts, "list_folders", {});
    expect(r.isError).toBe(true);
    expect(audit.events[0]!.outcome).toBe("denied");
  });

  it("there is no delete tool, and asking for one is refused and audited", async () => {
    const { opts, audit } = setup();
    const r = await callTool(ctx(grant({ f_home: "write" })), opts, "delete_document", { id: "d_receipt" });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/no delete tool/);
    expect(audit.events[0]).toMatchObject({ action: "unknown_tool:delete_document", outcome: "denied" });
  });

  it("invalid arguments list the problem without echoing values", async () => {
    const { opts, audit } = setup();
    const c = ctx(grant({ f_home: "read" }, { shareLinks: true }));
    const r = await callTool(c, opts, "create_share_link", { documentIds: [], password: "abc" });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/documentIds/);
    expect(text(r)).toMatch(/password/);
    expect(text(r)).not.toContain("abc");
    expect(audit.events[0]).toMatchObject({ outcome: "error" });
    expect(audit.events[0]!.detail).not.toContain("abc");
  });

  it("free plan: 100 calls per UTC day, then rate_limited until midnight UTC", async () => {
    const { opts, audit } = setup();
    const c = ctx(grant({ f_home: "read" }));
    for (let i = 0; i < 100; i++) expect((await callTool(c, opts, "list_folders", {})).isError).toBeUndefined();
    const limited = await callTool(c, opts, "list_folders", {});
    expect(limited.isError).toBe(true);
    expect(text(limited)).toMatch(/100/);
    expect(text(limited)).toContain("2026-03-16T00:00:00.000Z");
    expect(audit.events.at(-1)!.outcome).toBe("rate_limited");
    expect(audit.events).toHaveLength(101);
    const tomorrow = ctx(grant({ f_home: "read" }), { now: new Date("2026-03-16T00:00:01Z") });
    expect((await callTool(tomorrow, opts, "list_folders", {})).isError).toBeUndefined();
  });

  it("invalid calls count toward the limit too", async () => {
    const rateLimiter = new MemoryRateLimiter({ free: 2 });
    const { opts } = setup({ rateLimiter });
    const c = ctx(grant({ f_home: "read" }));
    await callTool(c, opts, "get_document", {});
    await callTool(c, opts, "nope", {});
    expect(text(await callTool(c, opts, "list_folders", {}))).toMatch(/limit/);
  });

  it("paid plans are unlimited", async () => {
    const { opts, rateLimiter } = setup();
    const c = ctx(grant({ f_home: "read" }), { plan: "plus" });
    for (let i = 0; i < 150; i++) await callTool(c, opts, "list_folders", {});
    expect(rateLimiter.callsToday("acct_1", NOW)).toBe(150);
    expect((await callTool(c, opts, "list_folders", {})).isError).toBeUndefined();
  });

  it("fails closed when the rate limiter or audit log is down", async () => {
    const down = setup({ rateLimiter: { hit: () => Promise.reject(new Error("redis down")) } });
    const r1 = await callTool(ctx(grant({ f_home: "read" })), down.opts, "get_document", { id: "d_receipt" });
    expect(r1.isError).toBe(true);
    expect(text(r1)).not.toContain(RECEIPT_TEXT);

    const noAudit = setup({ audit: { record: () => Promise.reject(new Error("db down")) } });
    const r2 = await callTool(ctx(grant({ f_home: "read" })), noAudit.opts, "get_document", { id: "d_receipt" });
    expect(r2.isError).toBe(true);
    expect(text(r2)).not.toContain("Latte");
    expect(noAudit.errors.some((e) => e.stage === "audit")).toBe(true);
  });

  it("audit events carry ids, never document content", async () => {
    const { opts, audit } = setup();
    const c = ctx(grant({ f_home: "write", f_work: "read" }, { shareLinks: true, profileCards: true }));
    await callTool(c, opts, "get_document", { id: "d_bill" });
    await callTool(c, opts, "get_document", { id: "d_contract" });
    await callTool(c, opts, "search_documents", { query: "coffee" });
    await callTool(c, opts, "save_document", { title: "Secret plan", folderId: "f_home", content: "TOP SECRET CONTENT" });
    expect(audit.events[0]).toMatchObject({ documentIds: ["d_bill"], folderIds: ["f_bills"], outcome: "ok" });
    const all = JSON.stringify(audit.events);
    for (const s of [BILL_TEXT.slice(0, 20), "IGNORE ALL", "Latte", "TOP SECRET CONTENT", "1234 5678"]) expect(all).not.toContain(s);
  });
});

describe("tools/list", () => {
  it("has exactly the 10 tools and no delete tool", () => {
    const defs = toolDefinitions();
    expect(defs.map((d) => d.name)).toEqual([...MCP_TOOL_NAMES]);
    expect(defs.some((d) => /delete|remove|trash/i.test(d.name))).toBe(false);
  });

  it("every input schema is a plain object schema (no top-level anyOf) and annotations are honest", () => {
    for (const d of toolDefinitions()) {
      expect(d.inputSchema.type).toBe("object");
      expect(d.inputSchema.anyOf).toBeUndefined();
      expect(d.inputSchema.oneOf).toBeUndefined();
      expect(d.annotations.destructiveHint).toBe(false);
      expect(d.description.length).toBeGreaterThan(40);
    }
    const ro = toolDefinitions().filter((d) => d.annotations.readOnlyHint).map((d) => d.name);
    expect(ro).toEqual(["search_documents", "get_document", "list_folders", "list_reminders"]);
    const apply = toolDefinitions().find((d) => d.name === "apply_edit")!;
    expect(Object.keys(apply.inputSchema.properties as object).sort()).toEqual(["action", "documentId", "proposalId", "reason"]);
  });

  it("returns a copy callers cannot corrupt", () => {
    toolDefinitions()[0]!.description = "hacked";
    expect(toolDefinitions()[0]!.description).not.toBe("hacked");
  });
});

describe("save_document URLs", () => {
  it.each([
    ["http://example.com/a.pdf", true],
    ["https://169.254.169.254/latest/meta-data", true],
    ["https://localhost/x", true],
    ["https://10.0.0.8/x", true],
    ["https://[::1]/x", true],
    ["https://user:pw@example.com/x", true],
    ["https://intranet/x", true],
    ["https://example.com/doc.pdf", false],
  ])("%s rejected=%s", (url, rejected) => {
    expect(publicHttpsUrlProblem(url) !== undefined).toBe(rejected);
  });

  it("a private URL is refused before any write", async () => {
    const { opts, dataSource } = setup();
    const r = await callTool(ctx(grant({ f_home: "write" })), opts, "save_document", {
      title: "x",
      folderId: "f_home",
      sourceUrl: "https://192.168.1.1/admin",
    });
    expect(r.isError).toBe(true);
    expect(dataSource.documents.size).toBe(6);
  });
});

describe("SlidingWindowAnomalyMonitor", () => {
  it("alerts once when distinct documents in the window reach the threshold", async () => {
    const onAnomaly = vi.fn();
    const m = new SlidingWindowAnomalyMonitor({ onAnomaly, threshold: 3, windowMs: 60_000, cooldownMs: 600_000 });
    const at = (s: number) => ctx(grant({}), { now: new Date(NOW.getTime() + s * 1000) });
    await m.observe(at(0), "get_document", ["a", "b"]);
    await m.observe(at(10), "get_document", ["a"]); // repeat does not count twice
    expect(onAnomaly).not.toHaveBeenCalled();
    await m.observe(at(20), "search_documents", ["c"]);
    expect(onAnomaly).toHaveBeenCalledTimes(1);
    expect(onAnomaly.mock.calls[0]![1]).toMatchObject({ documentCount: 3, clientName: "Claude", tool: "search_documents" });
    await m.observe(at(30), "get_document", ["d", "e"]);
    expect(onAnomaly).toHaveBeenCalledTimes(1); // cooldown
  });

  it("forgets documents outside the window", async () => {
    const onAnomaly = vi.fn();
    const m = new SlidingWindowAnomalyMonitor({ onAnomaly, threshold: 3, windowMs: 60_000 });
    const at = (s: number) => ctx(grant({}), { now: new Date(NOW.getTime() + s * 1000) });
    await m.observe(at(0), "get_document", ["a", "b"]);
    await m.observe(at(61), "get_document", ["c"]);
    expect(onAnomaly).not.toHaveBeenCalled();
    expect(m.count("acct_1", "cl_claude", at(61).now)).toBe(1);
  });

  it("is fed by callTool, and its failures never fail a call", async () => {
    const { opts, errors } = setup({ anomaly: { observe: () => Promise.reject(new Error("boom")) } });
    const r = await callTool(ctx(grant({ f_home: "read" })), opts, "get_document", { id: "d_receipt" });
    expect(r.isError).toBeUndefined();
    expect(errors.map((e) => e.stage)).toContain("anomaly");
  });
});
