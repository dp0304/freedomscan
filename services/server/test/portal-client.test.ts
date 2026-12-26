/**
 * The portal's own client on the real server, with the web app on the other side: what somebody sends by link has to
 * arrive, and what somebody shares has to open. Both go through a `fetch` with a browser's rules.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InboxLink, Submission, type InboxLinkCreate, type ShareLinkCreate } from "@freedomscan/schema";
import { closedKindOf, waitMinutes, type PortalError } from "../../../apps/portal/src/api/errors.ts";
import { createHttpApi } from "../../../apps/portal/src/api/http.ts";
import type { PortalApi, UploadFile } from "../../../apps/portal/src/api/types.ts";
import { runSubmission, type PlannedFile } from "../../../apps/portal/src/inbox/submission.ts";
import { browserFetch, PORTAL, signInWeb, type BrowserOptions, type Web } from "./browser.ts";
import { makeEnv, samplePdf, type TestEnv } from "./helpers.ts";
import { runJobs } from "../src/jobs/index.ts";
import { ApiClient } from "../../../apps/web/src/api/client.ts";

const MINUTE = 60_000;
/** The address of the house, where nobody knows the name the server was set up with. */
const LAN = "http://192.168.1.20:8787";
let env: TestEnv;
let web: Web;
beforeEach(async () => {
  env = makeEnv();
  web = await signInWeb(env);
  await web.api.call("PATCH /v1/me", { body: { displayName: "林怡君" } });
});
afterEach(() => env.close());

/** The page somebody opens with a link. */
const visitor = (o: BrowserOptions & { baseUrl?: string } = {}): PortalApi & { fetch: typeof fetch } => {
  const fetch = browserFetch(env, PORTAL, o);
  return { ...createHttpApi({ baseUrl: o.baseUrl ?? "http://api.test", fetch, createXhr: () => null }), fetch };
};
const failure = (p: Promise<unknown>) => p.then(() => expect.fail("this should have been refused"), (e: PortalError) => e);
const blob = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
const pdf = (lines: string[], fileName: string): UploadFile => ({ blob: blob(samplePdf(lines), "application/pdf"), fileName, mimeType: "application/pdf", pages: 1 });
/** 1 × 1 pixel. */
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const inbox = async () => (await web.data.listFolders()).find((f) => f.systemKey === "inbox")!;
async function storedDocument(title: string, lines = [title]) {
  return web.data.createDocument({ file: blob(samplePdf(lines), "application/pdf"), fileName: `${title}.pdf`, title, type: "contract", folderId: (await inbox()).id, pages: 1, source: { kind: "upload" } });
}
const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!;

describe("a document shared by link", () => {
  const share = async (over: Partial<ShareLinkCreate> = {}) => {
    const doc = await storedDocument("租賃契約書");
    return web.api.call("POST /v1/share-links", { body: { documentIds: [doc.id], expiresInDays: 7, allowDownload: true, requireEmailVerification: false, ...over } });
  };

  it("opens, tells whose it is, and stays readable while the page is open", async () => {
    const link = await share({ watermarkText: "Only for the bank 2026-12-24" });
    const page = visitor();
    const view = await page.getShare(link.token);
    expect(view).toMatchObject({ title: "租賃契約書", ownerDisplayName: "林怡君", locked: false, documentCount: 1, allowDownload: true, watermarkText: "Only for the bank 2026-12-24" });
    env.clock.advance(3 * 60 * MINUTE);
    const file = await page.fetch(view.documents![0]!.fileUrl);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    await page.reportShare(link.token, "privacy: 這是我的合約");
    // Taken back, the same page has nothing any more.
    await web.api.call("DELETE /v1/share-links/:id", { params: { id: link.id } });
    expect((await page.fetch(view.documents![0]!.fileUrl)).status).toBe(410);
    expect(closedKindOf(await failure(page.getShare(link.token)))).toBe("expired");
  });

  it("opens under the address the page uses, also for a server that believes to be somewhere else", async () => {
    const link = await share();
    const page = visitor({ baseUrl: LAN, reachable: [LAN] });
    const view = await page.getShare(link.token);
    expect(view.documents![0]!.fileUrl.startsWith(`${LAN}/v1/files/`)).toBe(true);
    expect((await page.fetch(view.documents![0]!.fileUrl)).status).toBe(200);
  });

  it("with a password and a confirmed address: one lock after the other, and nothing of it counts as a wrong try", async () => {
    const link = await share({ password: "月亮1225", requireEmailVerification: true });
    const page = visitor();
    const closed = await page.getShare(link.token);
    expect(closed).toMatchObject({ locked: true, lockKind: "password", documentCount: 1 });
    expect(closed.title).not.toContain("租賃");
    expect(await failure(page.unlockShare(link.token, { password: "1111" }))).toMatchObject({ code: "password_required", details: { lockKind: "password" } });
    expect(await failure(page.unlockShare(link.token, { password: "月亮1225" }))).toMatchObject({ code: "verification_required", details: { lockKind: "email", missing: true } });
    expect(await page.unlockShare(link.token, { password: "月亮1225", email: "Wang@Example.com" })).toMatchObject({ locked: true, lockKind: "email" });
    const code = env.mail.mails.at(-1)!;
    expect(code.to).toBe("wang@example.com");
    const open = await page.unlockShare(link.token, { password: "月亮1225", email: "Wang@Example.com", emailCode: code.meta!.code! });
    expect(open).toMatchObject({ locked: false, title: "租賃契約書" });
    const log = await web.api.call("GET /v1/share-links/:id/access", { params: { id: link.id } });
    expect(log.map((e) => e.action)).toEqual(["view", "unlock_failed"]);
    expect(log[0]!.verifiedEmail).toBe("wang@example.com");
  });

  it("with an extraction code and a password, as in the mainland edition", async () => {
    const link = await share({ password: "1225", extractionCode: true });
    const page = visitor();
    expect(await page.getShare(link.token)).toMatchObject({ locked: true, lockKind: "extraction_code" });
    expect(await failure(page.unlockShare(link.token, { extractionCode: link.extractionCode! }))).toMatchObject({ details: { lockKind: "password", missing: true } });
    expect((await page.unlockShare(link.token, { extractionCode: link.extractionCode!, password: "1225" })).locked).toBe(false);
    expect((await web.api.call("GET /v1/share-links/:id/access", { params: { id: link.id } })).map((e) => e.action)).toEqual(["view"]);
  });

  it("says after ten wrong passwords how long to wait", async () => {
    const link = await share({ password: "1225" });
    const page = visitor();
    for (let i = 0; i < 10; i++) await failure(page.unlockShare(link.token, { password: `no${i}` }));
    const e = await failure(page.unlockShare(link.token, { password: "1225" }));
    expect(e.code).toBe("rate_limited");
    expect(waitMinutes(e)).toBe(15);
  });
});

describe("papers collected by link", () => {
  const ask = async (over: Partial<InboxLinkCreate> = {}) =>
    web.api.call("POST /v1/inbox-links", {
      body: {
        name: "租屋申請資料",
        items: [
          { id: "item-1", name: "身分證正反面", required: true, suggestedMode: "id_card", maxPages: 2 },
          { id: "item-2", name: "在職證明", required: true },
          { id: "item-3", name: "前房東推薦信", required: false },
        ],
        destinationFolderId: (await inbox()).id,
        expiresAt: "2027-01-20T10:00:00.000Z",
        verification: "none",
        notifyOnSubmission: true,
        ...over,
      },
    });
  const papers = (): PlannedFile[] => [
    { key: "item-1#1", itemId: "item-1", file: pdf(["ID card"], "身分證正反面.pdf") },
    { key: "item-2#1", itemId: "item-2", file: pdf(["Employment"], "在職證明 #1 (掃描).pdf") },
    { key: "item-3#1", itemId: "item-3", file: { blob: blob(png, "image/png"), fileName: "推薦信.png", mimeType: "image/png", pages: 1 } },
  ];

  it("arrive as documents in a folder with the sender's name", async () => {
    const link = await ask();
    const page = visitor();
    expect(await page.getInbox(link.token)).toMatchObject({ name: "租屋申請資料", ownerDisplayName: "林怡君", closed: false, verification: "none", canSendCopy: false });
    const steps: number[] = [];
    const { submission } = await runSubmission(page, link.token, { senderName: "陳小明" }, papers(), { onProgress: (p) => steps.push(p.fraction) });
    as(submission);
    expect(steps.at(-1)).toBe(1);
    const folder = (await web.data.listFolders()).find((f) => f.name === "陳小明")!;
    expect(folder.parentId).toBe((await inbox()).id);
    const docs = (await web.data.listDocuments({ folderId: folder.id })).items;
    expect(docs.map((d) => d.title).sort()).toEqual(["前房東推薦信 - 陳小明", "在職證明 - 陳小明", "身分證正反面 - 陳小明"].sort());
    // The owner finds them from the link, too, and a message that says so.
    const [seen] = await web.api.call("GET /v1/inbox-links/:id/submissions", { params: { id: link.id } });
    expect(seen!.files.map((f) => f.documentId).sort()).toEqual(docs.map((d) => d.id).sort());
    expect((await web.api.call("GET /v1/inbox-links"))[0]).toMatchObject({ submissionCount: 1 });
    const note = env.deps.db.get<{ body: string }>("SELECT body FROM notifications ORDER BY created_at DESC LIMIT 1")!;
    expect(note.body).toContain("陳小明");
  });

  it("with a confirmed address, and a copy of the list for the sender", async () => {
    env.close();
    env = makeEnv({ env: { MAIL_TRANSPORT: "webhook", MAIL_WEBHOOK_URL: "https://mail.example.com/send" } });
    web = await signInWeb(env);
    const link = await ask({ verification: "email" });
    const page = visitor();
    expect(await page.getInbox(link.token)).toMatchObject({ verification: "email", canSendCopy: true });
    await page.startInboxVerification(link.token, { email: "Chen@example.com" });
    const code = env.mail.mails.at(-1)!.meta!.code!;
    const wrong = code === "111111" ? "222222" : "111111";
    const body = { senderName: "陳小明", email: "Chen@example.com", sendCopyTo: "Chen@example.com" };
    await expect(runSubmission(page, link.token, { ...body, verificationCode: wrong }, papers())).rejects.toMatchObject({ stage: "create", cause: { code: "verification_required" } });
    const { submission } = await runSubmission(page, link.token, { ...body, verificationCode: code }, papers());
    expect(submission).toMatchObject({ verified: true, senderEmail: "chen@example.com", status: "submitted" });
    await env.flush();
    expect(env.mail.mails.find((m) => m.to === "chen@example.com" && m.text.includes("在職證明"))).toBeTruthy();
  });

  it("are there once although the answer to one upload was lost", async () => {
    const link = await ask({ items: [{ id: "item-1", name: "在職證明", required: true }] });
    const page = visitor();
    let lost = 0;
    const shaky: PortalApi = {
      ...page,
      async uploadSubmissionFile(...args) {
        const res = await page.uploadSubmissionFile(...args);
        if (!lost++) await visitor({ offline: () => true }).getInbox(link.token);
        return res;
      },
    };
    const { submission } = await runSubmission(shaky, link.token, { senderName: "陳小明" }, [papers()[1]!].map((f) => ({ ...f, itemId: "item-1" })), { retry: { sleep: async () => {} } });
    expect(lost).toBe(2);
    expect(submission.files).toHaveLength(1);
    expect((await web.data.listDocuments({})).items.map((d) => d.title)).toEqual(["在職證明 - 陳小明"]);
  });

  it("are refused with a reason the page can say in its own language", async () => {
    const link = await ask();
    const page = visitor();
    const { submissionId, uploadToken } = await page.createSubmission(link.token, { senderName: "陳小明" });
    const send = (file: UploadFile, item = "item-2") => failure(page.uploadSubmissionFile(link.token, submissionId, uploadToken, item, file));
    expect(await send({ ...pdf([], "大.pdf"), blob: new Blob([new Uint8Array(26 * 1024 * 1024)]) })).toMatchObject({ status: 413, code: "validation" });
    expect(await send({ ...pdf([], "信.docx"), blob: new Blob(["PK…"]) })).toMatchObject({ status: 415 });
    const unfinished = await failure(page.submitSubmission(link.token, submissionId, uploadToken, {}));
    expect(unfinished).toMatchObject({ code: "validation" });
  });

  it("closes when it was closed, is over or has got what it takes", async () => {
    const page = visitor();
    const one = await ask({ maxSubmissions: 1 });
    await runSubmission(page, one.token, { senderName: "陳小明" }, papers());
    expect(await page.getInbox(one.token)).toMatchObject({ closed: true, closedReason: "full" });
    expect(closedKindOf(await failure(page.createSubmission(one.token, { senderName: "另一人" })))).toBe("full");
    const two = await ask();
    await web.api.call("DELETE /v1/inbox-links/:id", { params: { id: two.id } });
    expect(await page.getInbox(two.token)).toMatchObject({ closed: true, closedReason: "revoked" });
    const three = InboxLink.parse(await ask());
    env.clock.advanceDays(40);
    expect(await page.getInbox(three.token)).toMatchObject({ closed: true, closedReason: "expired" });
    expect(closedKindOf(await failure(page.getInbox("x".repeat(43))))).toBe("not_found");
  });

  it("the owner gets a message for whoever has not sent everything", async () => {
    const link = await ask({ items: [{ id: "a", name: "身分證", required: true }, { id: "b", name: "存摺", required: false }] });
    await runSubmission(visitor(), link.token, { senderName: "陳小明" }, [{ ...papers()[0]!, itemId: "a" }]);
    const [s] = await web.api.call("GET /v1/inbox-links/:id/submissions", { params: { id: link.id } });
    expect((await web.api.call("POST /v1/inbox-links/:id/nudge", { params: { id: link.id }, body: { submissionId: s!.id } })).message).toBeTruthy();
  });

  const as = (value: unknown) => expect(Submission.parse(value)).toEqual(value);
});

describe("scanned with the phone for the computer", () => {
  /** What the computer hears, by the name of the event: a browser gives nothing else to its listeners. */
  async function heard(h: { id: string; secret: string }, count: number) {
    const res = await browserFetch(env, "http://app.test")(web.api.url("GET /v1/handoff/:id/events", { params: { id: h.id }, query: { secret: h.secret } }));
    expect(res.status).toBe(200);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    const events: { name: string; data: Record<string, string> }[] = [];
    while (events.length < count) {
      const { value, done } = await reader.read();
      if (done) break;
      text += value;
      const parts = text.split("\n\n");
      text = parts.pop()!;
      for (const p of parts) {
        const line = (k: string) => p.split("\n").find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2) ?? "";
        if (line("event") !== "ping") events.push({ name: line("event"), data: JSON.parse(line("data")) as Record<string, string> });
      }
    }
    await reader.cancel();
    return events;
  }

  it.each(["signed in", "without an account"])("arrives, %s, also when fifty pages take longer than the code lasts", async (who) => {
    const desk = who === "signed in" ? web.api : visitorOnTheWeb();
    const h = await desk.call("POST /v1/handoff");
    const id = tokenOf(h.url);
    expect(h.url).toBe(`${PORTAL}/h/${id}`);
    const phone = visitor();
    expect((await phone.getHandoff(id)).valid).toBe(true);
    env.clock.advance(40 * MINUTE);
    await runJobs(env.deps);
    await phone.uploadHandoffFile(id, pdf(["Page"], "Scan 2026-12-24 1405.pdf"));
    // The answer was lost, and the phone sent it again.
    await phone.uploadHandoffFile(id, pdf(["Page"], "Scan 2026-12-24 1405.pdf"));
    env.clock.advance(40 * MINUTE);
    await runJobs(env.deps);
    await phone.uploadHandoffFile(id, pdf(["More"], "掃描 2.pdf"));
    await phone.finishHandoff(id);
    const events = await heard(h, 4);
    expect(events.map((e) => e.name)).toEqual(["connected", "file", "file", "done"]);
    expect(events.map((e) => e.data.fileName)).toEqual([undefined, "Scan 2026-12-24 1405.pdf", "掃描 2.pdf", undefined]);
    for (const e of events.slice(1, 3)) expect(Buffer.from(await desk.file(e.data.downloadUrl!)).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await phone.getHandoff(id)).valid).toBe(false);
    expect(closedKindOf(await failure(phone.uploadHandoffFile(id, pdf(["Late"], "late.pdf"))))).toBe("expired");
  });

  it("a code that nobody scanned is over after its minutes", async () => {
    const h = await web.api.call("POST /v1/handoff");
    env.clock.advance(16 * MINUTE);
    expect((await visitor().getHandoff(tokenOf(h.url))).valid).toBe(false);
  });

  /** The web app without a session. */
  const visitorOnTheWeb = () => new ApiClient({ baseUrl: "http://api.test", fetch: browserFetch(env, "http://app.test") });
});
