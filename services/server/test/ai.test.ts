import { afterEach, describe, expect, it } from "vitest";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

describe("built-in AI (fake provider, no keys configured)", () => {
  it("estimate → ask with citations; pages are billed and shown in usage", async () => {
    env = makeEnv();
    const { token } = await env.login("ai@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Rent is 1200 per month"]), undefined, {}, "Lease.pdf") });
    const scope = { kind: "document", id: doc.id };

    const est = await env.ok("POST", "/v1/ai/estimate", { token, json: { task: "ask", scope } });
    expect(est).toEqual({ pages: 1, remainingThisMonth: 50, needsSensitiveConsent: false, onDevicePossible: false });

    const ans = await env.ok("POST", "/v1/ai/ask", { token, json: { scope, question: "What is the rent?" } });
    expect(ans).toMatchObject({ aiGenerated: true, notFound: false, pagesUsed: 1, provider: "fake" });
    expect(ans.citations).toEqual([expect.objectContaining({ documentId: doc.id, page: 1 })]);
    expect((await env.ok("GET", "/v1/usage", { token })).aiPagesUsed).toBe(1);

    // other accounts can't use someone else's document as scope
    const other = await env.login("other@example.com");
    const denied = await env.call("POST", "/v1/ai/ask", { token: other.token, json: { scope, question: "?" } });
    expect(denied.status).toBe(404);
    const bad = await env.call("POST", "/v1/ai/tasks", { token, json: { task: "translate", scope: { kind: "library" } } });
    expect(bad.status).toBe(400);
  });

  it("sensitive documents need consent before cloud AI; quota runs out with 403 quota_exceeded", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("private@example.com");
    const vault = await env.ok("POST", "/v1/folders", { token, json: { name: "Medical", parentId: null, sensitive: true } });
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Diagnosis"]), undefined, { folderId: vault.id }, "Lab.pdf") });

    const est = await env.ok("POST", "/v1/ai/estimate", { token, json: { task: "summarize", scope: { kind: "library" } } });
    expect(est.needsSensitiveConsent).toBe(true);
    const refused = await env.call("POST", "/v1/ai/tasks", { token, json: { task: "summarize", scope: { kind: "library" } } });
    expect(refused.status).toBe(403);
    const err = (await refused.json()).error;
    expect(err.details).toEqual({ reason: "sensitive_consent_required", documentIds: [doc.id] });
    expect((await env.ok("GET", "/v1/usage", { token })).aiPagesUsed).toBe(0);

    const okRun = await env.ok("POST", "/v1/ai/tasks", { token, json: { task: "summarize", scope: { kind: "library" }, consentSensitive: true } });
    expect(okRun).toMatchObject({ aiGenerated: true, pagesUsed: 1 });

    // use up the free monthly allowance (50) and 1 of 2 top-up pages: the next call needs 1, has 1
    env.deps.db.run("UPDATE ai_usage SET pages = 50 WHERE account_id = ?", accountId);
    env.deps.db.run("UPDATE accounts SET ai_topup_pages = 1 WHERE id = ?", accountId);
    await env.ok("POST", "/v1/ai/tasks", { token, json: { task: "outline", scope: { kind: "document", id: doc.id }, consentSensitive: true } });
    const usage = await env.ok("GET", "/v1/usage", { token });
    expect(usage.aiTopUpPages).toBe(0);
    const over = await env.call("POST", "/v1/ai/ask", { token, json: { scope: { kind: "document", id: doc.id }, question: "?", consentSensitive: true } });
    expect(over.status).toBe(403);
    expect((await over.json()).error).toMatchObject({ code: "quota_exceeded", details: { needed: 1, remaining: 0 } });

    // a new month resets the allowance
    env.clock.advance(15 * 24 * 3600_000);
    await env.ok("POST", "/v1/ai/ask", { token, json: { scope: { kind: "document", id: doc.id }, question: "?", consentSensitive: true } });
  });

  it("saveAsDocument stores the result as a new sensitive-aware PDF next to the source", async () => {
    env = makeEnv();
    const { token } = await env.login("save@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Work", parentId: null } });
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Quarterly numbers"]), undefined, { folderId: folder.id }, "Report.pdf") });
    const r = await env.ok("POST", "/v1/ai/tasks", { token, json: { task: "summarize", scope: { kind: "document", id: doc.id }, saveAsDocument: true } });
    expect(r.documentId).toBeTruthy();
    const saved = await env.ok("GET", `/v1/documents/${r.documentId}`, { token });
    expect(saved).toMatchObject({ title: "Summary - Report", folderId: folder.id, sensitivity: "normal" });
    expect(saved.tags).toContain("ai");
    const text = await env.ok("GET", `/v1/documents/${r.documentId}/text`, { token });
    expect(text.pages[0].text).toContain("Deterministic answer");

    // compare needs two documents
    const two = await env.call("POST", "/v1/ai/tasks", { token, json: { task: "compare", scope: { kind: "document", id: doc.id } } });
    expect(two.status).toBe(400);
    const cmp = await env.ok("POST", "/v1/ai/tasks", { token, json: { task: "compare", scope: { kind: "document", id: doc.id }, otherDocumentId: r.documentId } });
    expect(cmp.aiGenerated).toBe(true);
  });
});
