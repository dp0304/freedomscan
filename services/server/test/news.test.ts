import { afterEach, describe, expect, it } from "vitest";
import { AppNotification } from "@freedomscan/schema";
import { claimProposal, mcpContextFor, revokeAiClient, type AiClientRow } from "../src/services/aiclients.ts";
import { cleanup, fireReminders, mistakeDigests, runJobs } from "../src/jobs/index.ts";
import { createDataSource, createNotifier } from "../src/mcp/index.ts";
import { createQuotaStore } from "../src/services/ai.ts";
import { listNotifications, notify } from "../src/services/notifications.ts";
import { createClient, upsertGrant } from "./connect.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** What the bell in the web app shows. */

let env: TestEnv;
afterEach(() => env?.close());

const news = async (token: string, unread = false) => (await env.ok<unknown[]>("GET", `/v1/notifications${unread ? "?unread=true" : ""}`, { token })).map((n) => AppNotification.parse(n));

const upload = (token: string, id: string, title: string, folderId?: string) =>
  env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf([title]), metaFor({ id, title }), folderId ? { folderId } : {}) });

/** Papers asked for by link, sent by somebody who wants a copy. */
async function receive(token: string, folderId: string, sendCopyTo?: string) {
  const link = await env.ok("POST", "/v1/inbox-links", {
    token,
    json: { name: "Lease papers", items: [{ id: "id", name: "Photo ID", required: true }], destinationFolderId: folderId, expiresAt: "2027-01-31T00:00:00Z", verification: "none", notifyOnSubmission: true },
  });
  const t = new URL(link.url).pathname.split("/").pop()!;
  const sub = await env.ok("POST", `/v1/public/inbox/${t}/submissions`, { json: { senderName: "Jane Doe", ...(sendCopyTo ? { email: sendCopyTo } : {}) } });
  const headers = { "X-Upload-Token": sub.uploadToken };
  const file = new FormData();
  file.append("itemId", "id");
  file.append("file", new Blob([samplePdf(["ID"]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), "id.pdf");
  await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/files`, { form: file, headers });
  await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/submit`, { json: sendCopyTo ? { sendCopyTo } : {}, headers });
  return link;
}

async function family() {
  const owner = await env.login("owner@example.com");
  env.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", owner.accountId);
  const fam = await env.ok("POST", "/v1/family", { token: owner.token });
  const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: owner.token, json: { emailOrPhone: "mei@example.com", role: "editor" } });
  const mei = await env.login("mei@example.com");
  await env.ok("PATCH", "/v1/me", { token: mei.token, json: { displayName: "Mei" } });
  await env.ok("POST", "/v1/family/join", { token: mei.token, json: { inviteToken: new URL(inviteUrl).searchParams.get("invite") } });
  const shared = (await env.ok("GET", "/v1/folders", { token: mei.token })).find((f: { libraryId: string }) => f.libraryId === fam.libraryId);
  return { owner, mei, shared };
}

describe("what is new", () => {
  it("is told until somebody has looked, several at a time", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    const ids = ["1", "2", "3"].map((n) => (env.clock.advance(1000), notify(env.deps, accountId, { kind: "ai_connected", title: `News ${n}`, body: "…", link: "/settings/ai" })!));
    expect((await news(token, true)).map((n) => n.title)).toEqual(["News 3", "News 2", "News 1"]);

    await env.ok("POST", "/v1/notifications/read", { token, json: { ids: [ids[2], ids[0], "018f0000-0000-7000-8000-00000000abcd"] } });
    expect((await news(token, true)).map((n) => n.title)).toEqual(["News 2"]);
    // The list keeps all of them, and when they were seen.
    expect((await news(token)).map((n) => [n.title, !!n.readAt])).toEqual([["News 3", true], ["News 2", false], ["News 1", true]]);
    // One at a time, as clients of last month do it.
    await env.ok("POST", `/v1/notifications/${ids[1]}/read`, { token });
    expect(await news(token, true)).toEqual([]);

    // Nobody reads what is somebody else's.
    const other = await env.login("eve@example.com");
    const own = notify(env.deps, accountId, { kind: "ai_connected", title: "Private", body: "…", link: "/settings/ai" })!;
    await env.ok("POST", "/v1/notifications/read", { token: other.token, json: { ids: [own] } });
    expect((await env.call("POST", `/v1/notifications/${own}/read`, { token: other.token })).status).toBe(404);
    expect((await news(token, true)).map((n) => n.title)).toEqual(["Private"]);
  });

  it("counts as many as the list shows: the latest hundred, for a year", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    for (let i = 0; i < 130; i++) notify(env.deps, accountId, { kind: "ai_anomaly", title: `${i}`, body: "…", link: "/settings/ai" });
    expect(await news(token)).toHaveLength(100);
    const unread = await news(token, true);
    expect(unread).toHaveLength(100);
    await env.ok("POST", "/v1/notifications/read", { token, json: { ids: unread.map((n) => n.id) } });
    expect(await news(token, true)).toEqual([]);

    env.clock.advanceDays(364);
    await cleanup(env.deps);
    expect(listNotifications(env.deps, accountId)).toHaveLength(100);
    env.clock.advanceDays(1);
    await cleanup(env.deps);
    expect(listNotifications(env.deps, accountId)).toEqual([]);
  });

  it("leads to the reminders when one belongs to no document", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    await upload(token, "018f1111-0000-7000-8000-000000000001", "Lease");
    env.deps.db.run(
      "INSERT INTO reminders (id, account_id, kind, title, due_date, lead_times, next_fire_at, enabled, updated_at, created_at) VALUES ('r1', ?, 'custom', 'Water the plants', '2026-12-21', '[]', '2026-12-21T09:00:00.000Z', 1, '2026-12-21T09:00:00.000Z', '2026-12-21T09:00:00.000Z')",
      accountId,
    );
    fireReminders(env.deps);
    expect(await news(token)).toEqual([expect.objectContaining({ kind: "reminder_due", title: "Water the plants", body: "December 21, 2026", link: "/reminders" })]);
  });

  it("goes with the document it was about", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    const doc = await upload(token, "018f1111-0000-7000-8000-000000000002", "Divorce papers");
    notify(env.deps, accountId, { kind: "reminder_due", title: "Divorce papers", body: "…", link: `/d/${doc.id}` });
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    expect(await news(token)).toHaveLength(1); // (it can still come back from the trash)
    await env.ok("DELETE", `/v1/trash/${doc.id}`, { token });
    expect(await news(token)).toEqual([]);
  });

  it("has one line about mistakes to review, not one for every day", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("kid@example.com");
    const doc = await upload(token, "018f1111-0000-7000-8000-000000000003", "Maths");
    const add = () => env.ok("POST", "/v1/mistakes", { token, json: { documentId: doc.id, page: 1, box: [0, 0, 1, 1], subject: "maths" } });
    await add();
    env.deps.db.run("UPDATE mistakes SET next_review_date = '2026-12-21' WHERE account_id = ?", accountId);
    mistakeDigests(env.deps);
    mistakeDigests(env.deps);
    expect((await news(token)).map((n) => n.body)).toEqual(["1 question is due today."]);
    await add();
    env.deps.db.run("UPDATE mistakes SET next_review_date = '2026-12-22' WHERE account_id = ?", accountId);
    env.clock.advanceDays(1);
    mistakeDigests(env.deps);
    expect((await news(token)).map((n) => n.body)).toEqual(["2 questions are due today."]);
  });
});

describe("the request of an AI", () => {
  const ask = async (accountId: string, clientId: string, documentId: string, kind: "edit" | "fill_form" = "edit") => {
    const ctx = mcpContextFor(env.deps, env.deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ?", clientId)!);
    const p = await createDataSource(env.deps).createProposal(ctx, { accountId, clientId, clientName: "Claude", kind, summary: "Claude wants to rename “Lease”", documentId, diff: [], payload: null } as never);
    await createNotifier(env.deps).requestConfirmation(ctx, p);
    return p;
  };

  it("is no news any more once it is answered, wherever that was", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    const doc = await upload(token, "018f1111-0000-7000-8000-000000000004", "Lease");
    const claude = createClient(env, accountId);
    upsertGrant(env, claude, []);
    const first = await ask(accountId, claude, doc.id);
    const second = await ask(accountId, claude, doc.id);
    expect((await news(token, true)).map((n) => n.link)).toEqual(expect.arrayContaining([`/proposals/${first.id}`, `/proposals/${second.id}`]));
    await env.ok("POST", `/v1/proposals/${first.id}/reject`, { token });
    expect((await news(token, true)).map((n) => n.link)).toEqual([`/proposals/${second.id}`]);
    claimProposal(env.deps, accountId, second.id, "approved");
    expect(await news(token, true)).toEqual([]);

    // The same form filled in again answers the first request.
    const form = await ask(accountId, claude, doc.id, "fill_form");
    const better = await ask(accountId, claude, doc.id, "fill_form");
    expect((await news(token, true)).map((n) => n.link)).toEqual([`/proposals/${better.id}`]);
    expect((await news(token)).map((n) => n.link)).toContain(`/proposals/${form.id}`);
    // Nobody has to answer an AI that is no longer connected.
    revokeAiClient(env.deps, accountId, claude);
    expect(await news(token, true)).toEqual([]);
  });
});

describe("a message that can't be sent", () => {
  /** A mail server that is down until somebody repairs it. */
  function withMailServer() {
    const state = { down: false };
    env = makeEnv();
    const send = env.mail.send.bind(env.mail);
    env.deps.mailer = { send: async (m) => (state.down ? Promise.reject(new Error("mail server is down")) : send(m)) };
    return state;
  }
  /** The jobs every minute, for that many minutes. */
  const minutes = async (n: number) => {
    for (let i = 0; i < n; i++) {
      env.clock.advance(60_000);
      await env.flush();
    }
  };

  it("waits for the mail server, and is sent once", async () => {
    const server = withMailServer();
    const { token } = await env.login("dana@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Tenants", parentId: null } });
    server.down = true;
    await receive(token, folder.id, "jane@example.com");
    await env.flush();
    await minutes(4);
    expect(env.mail.mails.filter((m) => m.to === "jane@example.com")).toEqual([]);
    server.down = false;
    await minutes(10);
    expect(env.mail.mails.filter((m) => m.to === "jane@example.com").map((m) => m.subject)).toEqual(["What you sent for “Lease papers”"]);
    expect(env.mail.mails.filter((m) => m.subject === "New files for “Lease papers”")).toHaveLength(1);
    expect(env.deps.db.all("SELECT * FROM outgoing_messages")).toEqual([]);
    expect((await news(token)).map((n) => n.kind)).toEqual(["inbox_submission"]);
  });

  it("is told in the app after half an hour, and never by mail", async () => {
    const server = withMailServer();
    const { token } = await env.login("dana@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Tenants", parentId: null } });
    server.down = true;
    await receive(token, folder.id, "jane@example.com");
    await env.flush();
    await minutes(29);
    expect((await news(token)).map((n) => n.kind)).toEqual(["inbox_submission"]);
    await minutes(5);
    const failed = (await news(token)).filter((n) => n.kind === "mail_failed");
    expect(failed.map((n) => n.body).sort()).toEqual([
      "To dana@example.com: New files for “Lease papers”. Check the address in your account, or tell the person who runs the server.",
      "To jane@example.com: What you sent for “Lease papers”. Please let them know another way.",
    ]);
    // One leads to one's own address, the other to what was sent.
    const folders = await env.ok("GET", "/v1/folders", { token });
    const jane = folders.find((f: { path: string }) => f.path === "Tenants/Jane Doe");
    expect(failed.map((n) => n.link).sort()).toEqual([`/documents?folder=${jane.id}`, "/settings/account"]);
    expect(failed.every((n) => n.channels.join() === "in_app")).toBe(true);

    // The next mail to the same dead address on that day is no other news.
    const calls = env.deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications")!.n;
    notify(env.deps, env.deps.db.get<{ id: string }>("SELECT id FROM accounts WHERE email = 'dana@example.com'")!.id, { kind: "ai_connected", title: "Claude is connected", body: "…", link: "/settings/ai" });
    await env.flush();
    await minutes(40);
    expect(env.deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications")!.n).toBe(calls + 1);
  });

  it("is no reason to lose an invitation: its address is there to be passed on", async () => {
    const server = withMailServer();
    const owner = await env.login("owner@example.com");
    env.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", owner.accountId);
    await env.ok("POST", "/v1/family", { token: owner.token });
    server.down = true;
    const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: owner.token, json: { emailOrPhone: "mei@example.com", role: "viewer" } });
    expect(inviteUrl).toContain("/settings/family?invite=");
    await env.flush();
    await minutes(34);
    expect((await news(owner.token)).map((n) => [n.kind, n.link])).toEqual([["mail_failed", "/settings/family"]]);
  });
});

describe("news in the family", () => {
  it("tells the others about new documents, once for each person, folder and day", async () => {
    env = makeEnv();
    const { owner, mei, shared } = await family();
    await upload(mei.token, "018f1111-0000-7000-8000-000000000011", "Electricity", shared.id);
    await upload(mei.token, "018f1111-0000-7000-8000-000000000012", "Water", shared.id);
    const told = await news(owner.token);
    expect(told).toEqual([expect.objectContaining({ kind: "family_new_document", title: `New in “${shared.name}”`, body: "Mei added documents.", link: `/documents?folder=${shared.id}`, channels: ["in_app"] })]);
    expect(await news(mei.token)).toEqual([]); // she knows

    // Seen in the morning; there is more in the afternoon.
    await env.ok("POST", "/v1/notifications/read", { token: owner.token, json: { ids: [told[0]!.id] } });
    env.clock.advance(3 * 3600_000);
    await upload(mei.token, "018f1111-0000-7000-8000-000000000013", "Gas", shared.id);
    const again = await news(owner.token, true);
    expect(again.map((n) => n.id)).toEqual([told[0]!.id]);
    expect(again[0]!.createdAt).toBe("2026-12-21T13:00:00.000Z");

    // What is her own is nobody's business, and what changes in a document is not new.
    await env.ok("POST", "/v1/notifications/read", { token: owner.token, json: { ids: [told[0]!.id] } });
    await upload(mei.token, "018f1111-0000-7000-8000-000000000014", "Diary");
    await env.ok("PATCH", "/v1/documents/018f1111-0000-7000-8000-000000000013", { token: mei.token, json: { title: "Gas 2026" } });
    expect(await news(owner.token, true)).toEqual([]);
  });
});

describe("before something runs out", () => {
  it("says two days before a link closes that nothing has come", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true" } });
    const { token } = await env.login("dana@example.com");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Tenants", parentId: null } });
    const link = async (name: string, expiresAt: string, notifyOnSubmission = true) => {
      const l = await env.ok("POST", "/v1/inbox-links", { token, json: { name, items: [{ id: "id", name: "Photo ID", required: true }], destinationFolderId: folder.id, expiresAt, verification: "none", notifyOnSubmission } });
      return new URL(l.url).pathname.split("/").pop()!;
    };
    await receive(token, folder.id); // (answered)
    const begun = await link("Lease", "2026-12-31T10:00:00Z");
    await link("Taxes", "2026-12-31T10:00:00Z");
    await link("Quiet", "2026-12-31T10:00:00Z", false);
    env.clock.advanceDays(7);
    await env.ok("POST", `/v1/public/inbox/${begun}/submissions`, { json: { senderName: "Jane Doe" } });
    expect((await runJobs(env.deps)).emptyInboxLinks).toBe(0);
    env.clock.advanceDays(1);
    await link("Made today", "2026-12-30T10:00:00Z"); // somebody who gives a day knows that it is short
    expect((await runJobs(env.deps)).emptyInboxLinks).toBe(2);
    expect((await runJobs(env.deps)).emptyInboxLinks).toBe(0);
    const told = (await news(token)).filter((n) => n.kind === "inbox_missing_items");
    expect(told.map((n) => [n.title, n.body, n.link]).sort()).toEqual([
      ["“Lease” closes soon", "Jane Doe has started but hasn’t sent it yet. The link works until December 31, 2026.", "/links?tab=inbox"],
      ["“Taxes” closes soon", "Nothing has come in yet. The link works until December 31, 2026.", "/links?tab=inbox"],
    ]);
  });

  it("says once a month that the space or the AI pages of a plan are nearly used up", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("dana@example.com");
    const doc = await upload(token, "018f1111-0000-7000-8000-000000000021", "First");
    expect(await news(token)).toEqual([]);
    const limit = (await env.ok("GET", "/v1/usage", { token })).storageLimitBytes;
    env.deps.db.run("UPDATE stored_files SET bytes = ? WHERE key = (SELECT blob_key FROM document_versions WHERE document_id = ?)", Math.ceil(limit * 0.95), doc.id);
    await upload(token, "018f1111-0000-7000-8000-000000000022", "Second");
    await upload(token, "018f1111-0000-7000-8000-000000000023", "Third");
    expect(await news(token)).toEqual([expect.objectContaining({ kind: "storage_almost_full", link: "/settings/storage", body: expect.stringContaining("95%") })]);

    const pages = (await env.ok("GET", "/v1/usage", { token })).aiPagesLimit;
    const quota = createQuotaStore(env.deps);
    await quota.consume(accountId, Math.floor(pages * 0.8));
    expect((await news(token)).filter((n) => n.kind === "ai_quota_almost_used")).toEqual([]);
    await quota.consume(accountId, Math.ceil(pages * 0.2) - 1);
    await quota.consume(accountId, 1);
    expect((await news(token)).filter((n) => n.kind === "ai_quota_almost_used")).toEqual([
      expect.objectContaining({ link: "/settings/plans", body: "1 page is left this month. Everything on your own device goes on working." }),
    ]);
  });
});
