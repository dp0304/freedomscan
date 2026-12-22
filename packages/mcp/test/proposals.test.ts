import { describe, expect, it } from "vitest";
import { callTool, executeProposal } from "../src/index.ts";
import { ctx, grant, setup, text } from "./fixtures.ts";

const S = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;

describe("save_document", () => {
  it("propose level: creates a proposal, pushes it, and saves only after approval", async () => {
    const { opts, dataSource, notifier } = setup();
    const c = ctx(grant({ f_home: "propose" }));
    const r = S(await callTool(c, opts, "save_document", { title: "Shopping list", folderPath: "home", content: "Milk\nEggs" }));
    expect(r.status).toBe("pending_confirmation");
    expect(dataSource.documents.size).toBe(6);
    const p = notifier.sent[0]!;
    expect(p).toMatchObject({ id: r.proposalId, kind: "save_document", summary: "Claude wants to add 1 document to Home", clientId: "cl_claude" });
    expect(p.diff.find((d) => d.label === "Title")?.after).toBe("Shopping list");

    const { result } = await dataSource.decideProposal(c, r.proposalId, "approve");
    expect(result).toMatchObject({ tool: "save_document", versionNumber: 1, path: "Home" });
    expect(dataSource.documents.size).toBe(7);
    expect(dataSource.proposals.get(r.proposalId)?.status).toBe("approved");
  });

  it("write level: saves immediately", async () => {
    const { opts, dataSource, notifier } = setup();
    const r = S(await callTool(ctx(grant({ f_home: "write" })), opts, "save_document", { title: "Note", folderId: "f_bills", content: "x" }));
    expect(r).toMatchObject({ status: "applied", versionNumber: 1, message: "Saved to Home/Bills" });
    expect(dataSource.documents.get(r.documentId)?.summary.folderId).toBe("f_bills");
    expect(notifier.sent).toEqual([]);
  });

  it("a rejected proposal changes nothing", async () => {
    const { opts, dataSource } = setup();
    const c = ctx(grant({ f_home: "propose" }));
    const r = S(await callTool(c, opts, "save_document", { title: "x", folderId: "f_home", content: "y" }));
    await dataSource.decideProposal(c, r.proposalId, "reject");
    expect(dataSource.documents.size).toBe(6);
    // apply_edit only applies edit proposals; others are confirmed in the app.
    const w = ctx(grant({ f_home: "write" }));
    expect(text(await callTool(w, opts, "apply_edit", { proposalId: r.proposalId }))).toMatch(/Only edit proposals/);
    // A rejected edit proposal reports "rejected" and is never applied.
    const e = S(await callTool(w, opts, "propose_edit", { documentId: "d_receipt", action: { kind: "rename", title: "nope" } }));
    await dataSource.decideProposal(w, e.proposalId, "reject");
    expect(S(await callTool(w, opts, "apply_edit", { proposalId: e.proposalId })).status).toBe("rejected");
    expect(dataSource.documents.get("d_receipt")?.summary.title).toBe("Coffee receipt");
  });

  it("a notifier failure does not fail the call (the proposal is in the app's list)", async () => {
    const { opts, dataSource, errors } = setup({ notifier: { requestConfirmation: () => Promise.reject(new Error("apns")) } });
    const r = await callTool(ctx(grant({ f_home: "propose" })), opts, "save_document", { title: "x", folderId: "f_home", content: "y" });
    expect(S(r).status).toBe("pending_confirmation");
    expect(dataSource.proposals.size).toBe(1);
    expect(errors.map((e) => e.stage)).toContain("notify");
  });
});

describe("edits", () => {
  it("propose_edit always creates a proposal, even with write access; approval applies it", async () => {
    const { opts, dataSource } = setup();
    const c = ctx(grant({ f_home: "write" }));
    const r = S(await callTool(c, opts, "propose_edit", { documentId: "d_receipt", action: { kind: "tag", add: ["food"] }, reason: "groceries" }));
    expect(r.status).toBe("pending_confirmation");
    expect(dataSource.documents.get("d_receipt")?.summary.tags).toEqual([]);
    const p = dataSource.proposals.get(r.proposalId)!;
    expect(p.diff[0]).toEqual({ label: "Tags", before: null, after: "food" });
    await dataSource.decideProposal(c, p.id, "approve");
    expect(dataSource.documents.get("d_receipt")?.summary).toMatchObject({ tags: ["food"], versionNumber: 2 });
  });

  it("apply_edit with write applies directly and creates a new version", async () => {
    const { opts, dataSource } = setup();
    const r = S(await callTool(ctx(grant({ f_home: "write" })), opts, "apply_edit", { documentId: "d_receipt", action: { kind: "rename", title: "Latte" } }));
    expect(r).toMatchObject({ status: "applied", versionNumber: 2, documentId: "d_receipt" });
    expect(dataSource.documents.get("d_receipt")?.summary.title).toBe("Latte");
  });

  it("apply_edit { proposalId } claims a pending proposal once", async () => {
    const { opts, dataSource } = setup();
    const c = ctx(grant({ f_home: "write" }));
    const proposed = S(await callTool(c, opts, "propose_edit", { documentId: "d_receipt", action: { kind: "append_text_page", text: "Note" } }));
    const applied = S(await callTool(c, opts, "apply_edit", { proposalId: proposed.proposalId }));
    expect(applied).toMatchObject({ status: "applied", versionNumber: 2, proposalId: proposed.proposalId });
    expect(dataSource.proposals.get(proposed.proposalId)?.status).toBe("approved");
    // Applying again (or approving in the app) does not apply it twice.
    const again = S(await callTool(c, opts, "apply_edit", { proposalId: proposed.proposalId }));
    expect(again.status).toBe("applied");
    expect(dataSource.documents.get("d_receipt")?.pages).toHaveLength(2);
    await expect(dataSource.decideProposal(c, proposed.proposalId, "approve")).rejects.toThrow(/already/);
  });

  it("apply_edit { proposalId } of another AI client is not found", async () => {
    const { opts, dataSource } = setup();
    const c = ctx(grant({ f_home: "write" }));
    const p = await dataSource.createProposal(c, {
      clientId: "cl_other",
      clientName: "Other",
      kind: "edit",
      summary: "x",
      documentId: "d_receipt",
      diff: [],
      payload: { tool: "edit", documentId: "d_receipt", action: { kind: "rename", title: "pwned" } },
    });
    const r = await callTool(c, opts, "apply_edit", { proposalId: p.id });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Proposal not found/);
    expect(dataSource.documents.get("d_receipt")?.summary.title).toBe("Coffee receipt");
  });

  it("redaction always needs confirmation, even with write access", async () => {
    const { opts, dataSource } = setup();
    const c = ctx(grant({ f_home: "write" }));
    const r = S(await callTool(c, opts, "apply_edit", { documentId: "d_bill", action: { kind: "redact", targets: ["accountNumber"] } }));
    expect(r.status).toBe("pending_confirmation");
    expect(dataSource.proposals.get(r.proposalId)?.kind).toBe("redact");
    expect(dataSource.documents.size).toBe(6);
    const { result } = await dataSource.decideProposal(c, r.proposalId, "approve");
    const copy = dataSource.documents.get((result as { documentId: string }).documentId)!;
    expect(copy.summary.title).toBe("Electric bill March 2026 (redacted)");
    expect(copy.pages[0]!.text).not.toContain("1234 5678 9012");
    expect(dataSource.documents.get("d_bill")!.pages[0]!.text).toContain("1234 5678 9012"); // original kept
  });

  it("moving needs the level on both the source and the target folder", async () => {
    const { opts, dataSource } = setup();
    const move = { documentId: "d_receipt", action: { kind: "move", folderId: "f_work" } };
    const denied = await callTool(ctx(grant({ f_home: "write", f_work: "read" })), opts, "apply_edit", move);
    expect(denied.isError).toBe(true);
    expect(text(denied)).toMatch(/Work/);
    const hiddenTarget = await callTool(ctx(grant({ f_home: "write" })), opts, "apply_edit", move);
    expect(text(hiddenTarget)).toMatch(/Folder not found/);
    const intoSensitive = await callTool(ctx(grant({ f_home: "write", f_finance: "write" })), opts, "apply_edit", {
      documentId: "d_receipt",
      action: { kind: "move", folderId: "f_bank" },
    });
    expect(text(intoSensitive)).toMatch(/Folder not found/);
    const ok = S(await callTool(ctx(grant({ f_home: "write", f_work: "write" })), opts, "apply_edit", move));
    expect(ok.status).toBe("applied");
    expect(dataSource.documents.get("d_receipt")?.summary.folderPath).toBe("Work");
    // propose_edit needs propose on both.
    const p = S(await callTool(ctx(grant({ f_work: "propose", f_home: "propose" })), opts, "propose_edit", {
      documentId: "d_receipt",
      action: { kind: "move", folderId: "f_home" },
    }));
    expect(p.status).toBe("pending_confirmation");
  });

  it("reorder_pages must be a permutation of all pages", async () => {
    const { opts } = setup();
    const c = ctx(grant({ f_work: "write" }));
    const bad = await callTool(c, opts, "apply_edit", { documentId: "d_contract", action: { kind: "reorder_pages", order: [1, 1, 2] } });
    expect(text(bad)).toMatch(/every page exactly once/);
    const ok = S(await callTool(c, opts, "apply_edit", { documentId: "d_contract", action: { kind: "reorder_pages", order: [3, 1, 2] } }));
    expect(ok.status).toBe("applied");
  });
});

describe("fill_form and share links", () => {
  it("fill_form needs the profile-card grant and is always a proposal", async () => {
    const { opts, dataSource } = setup();
    const args = { documentId: "d_receipt", profileCardId: "pc_anna", overrides: { phone: "555-0100" } };
    const denied = await callTool(ctx(grant({ f_home: "write" })), opts, "fill_form", args);
    expect(text(denied)).toMatch(/Profile cards are not shared/);
    const r = S(await callTool(ctx(grant({ f_home: "write" }, { profileCards: true })), opts, "fill_form", args));
    expect(r.status).toBe("pending_confirmation");
    const p = dataSource.proposals.get(r.proposalId)!;
    expect(p.summary).toContain("Anna's profile card");
  });

  it("create_share_link needs the grant and read on every document; it activates only after approval", async () => {
    const { opts, dataSource } = setup();
    const args = { documentIds: ["d_receipt", "d_contract"], expiresInDays: 30, password: "hunter22" };
    expect(text(await callTool(ctx(grant({ f_home: "read", f_work: "read" })), opts, "create_share_link", args))).toMatch(/not allowed/);
    const partial = await callTool(ctx(grant({ f_home: "read" }, { shareLinks: true })), opts, "create_share_link", args);
    expect(text(partial)).toMatch(/not found: d_contract/);

    const c = ctx(grant({ f_home: "read", f_work: "read" }, { shareLinks: true }));
    const res = await callTool(c, opts, "create_share_link", args);
    const r = S(res);
    expect(r.status).toBe("pending_confirmation");
    expect(r.message).toMatch(/shortened to 7 days/); // free plan maximum
    expect(dataSource.shareLinks).toEqual([]);
    expect(JSON.stringify(res)).not.toContain("hunter22");
    const p = dataSource.proposals.get(r.proposalId)!;
    expect(JSON.stringify(p.diff)).not.toContain("hunter22");
    const { result } = await dataSource.decideProposal(c, p.id, "approve");
    expect(result).toMatchObject({ tool: "create_share_link" });
    expect(dataSource.shareLinks[0]).toMatchObject({ documentIds: ["d_receipt", "d_contract"], hasPassword: true });
    expect(Date.parse(dataSource.shareLinks[0]!.expiresAt) - c.now.getTime()).toBe(7 * 86_400_000);
  });

  it("executeProposal rejects a tampered payload", async () => {
    const { dataSource } = setup();
    const c = ctx(grant({}));
    const p = await dataSource.createProposal(c, {
      clientId: "cl_claude",
      clientName: "Claude",
      kind: "edit",
      summary: "x",
      diff: [],
      payload: { tool: "delete", documentId: "d_receipt" },
    });
    await expect(executeProposal(dataSource, c, p)).rejects.toThrow();
  });
});
