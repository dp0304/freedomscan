import { afterEach, describe, expect, it } from "vitest";
import { EICAR_TEST_STRING } from "../src/scan/hooks.ts";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

async function ownerWithDoc(e: TestEnv, email = "owner@example.com") {
  const { token, accountId } = await e.login(email);
  const doc = await e.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Shared page"]), undefined, {}, "Tax return.pdf") });
  return { token, accountId, doc };
}

const tokenOf = (url: string) => url.split("/").pop()!;

describe("share links (§8.11)", () => {
  it("password lifecycle: locked view → wrong password logged → unlock → file → revoke", async () => {
    env = makeEnv();
    const { token, doc } = await ownerWithDoc(env);
    const link = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 7, password: "correct horse", allowDownload: false } });
    expect(link).toMatchObject({ hasPassword: true, allowDownload: false, revokedAt: null, viewCount: 0 });
    expect(link.extractionCode).toBeUndefined();
    expect(link.token.length).toBeGreaterThanOrEqual(43); // 256-bit
    const t = tokenOf(link.url);
    const view = await env.ok("GET", `/v1/public/share/${t}`);
    expect(view).toMatchObject({ locked: true, lockKind: "password", poweredBy: true });
    expect(view.documents).toBeUndefined();
    expect(view.title).not.toContain("Tax"); // titles stay hidden until unlocked

    const bad = await env.call("POST", `/v1/public/share/${t}/unlock`, { json: { password: "nope" } });
    expect(bad.status).toBe(403);
    expect((await bad.json()).error.code).toBe("password_required");
    const open = await env.ok("POST", `/v1/public/share/${t}/unlock`, { json: { password: "correct horse" } });
    expect(open.locked).toBe(false);
    expect(open.documents[0]).toMatchObject({ id: doc.id, title: "Tax return" });
    const filePath = new URL(open.documents[0].fileUrl).pathname;
    expect((await env.call("GET", filePath)).status).toBe(200);
    expect((await env.call("GET", `${filePath}?download=1`)).status).toBe(403); // downloads off

    const log = await env.ok("GET", `/v1/share-links/${link.id}/access`, { token });
    expect(log.map((e: { action: string }) => e.action)).toEqual(["view", "unlock_failed"]);

    await env.ok("DELETE", `/v1/share-links/${link.id}`, { token });
    expect((await env.call("GET", `/v1/public/share/${t}`)).status).toBe(410);
    expect((await env.call("GET", filePath)).status).toBe(410);
    expect((await env.call("GET", "/v1/public/share/doesnotexist0000000000")).status).toBe(404);
  });

  it("expires; free plan caps expiry at 7 days and the number of active links", async () => {
    env = makeEnv();
    const { token, doc } = await ownerWithDoc(env);
    const tooLong = await env.call("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 30, allowDownload: true } });
    expect(tooLong.status).toBe(403);
    expect((await tooLong.json()).error.code).toBe("quota_exceeded");
    const link = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 1, allowDownload: true } });
    const view = await env.ok("GET", `/v1/public/share/${tokenOf(link.url)}`);
    expect(view.locked).toBe(false);
    expect((await env.call("GET", `${new URL(view.documents[0].fileUrl).pathname}?download=1`)).status).toBe(200);
    for (let i = 0; i < 9; i++) await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 1, allowDownload: true } });
    expect((await env.call("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 1, allowDownload: true } })).status).toBe(403);
    env.clock.advanceDays(2);
    expect((await env.call("GET", `/v1/public/share/${tokenOf(link.url)}`)).status).toBe(410);
    // expired links no longer count against the limit
    await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 1, allowDownload: true } });
  });

  it("cn edition adds a 4-character extraction code by default", async () => {
    env = makeEnv({ env: { REGION: "cn" } });
    const { token } = await env.loginPhone("13900139000");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "合同.pdf") });
    const link = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 3, allowDownload: false } });
    expect(link.extractionCode).toMatch(/^[a-z0-9]{4}$/);
    const t = tokenOf(link.url);
    expect((await env.ok("GET", `/v1/public/share/${t}`)).lockKind).toBe("extraction_code");
    expect((await env.call("POST", `/v1/public/share/${t}/unlock`, { json: { extractionCode: "zzzz" } })).status).toBe(403);
    const open = await env.ok("POST", `/v1/public/share/${t}/unlock`, { json: { extractionCode: link.extractionCode.toUpperCase() } });
    expect(open.documents).toHaveLength(1);
    const off = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 3, allowDownload: false, extractionCode: false } });
    expect(off.extractionCode).toBeUndefined();
  });

  it("email verification lock sends a code and logs the verified address", async () => {
    env = makeEnv();
    const { token, doc } = await ownerWithDoc(env);
    const link = await env.ok("POST", "/v1/share-links", { token, json: { documentIds: [doc.id], expiresInDays: 7, allowDownload: true, requireEmailVerification: true } });
    const t = tokenOf(link.url);
    const first = await env.ok("POST", `/v1/public/share/${t}/unlock`, { json: { email: "viewer@example.com" } });
    expect(first).toMatchObject({ locked: true, lockKind: "email" }); // = code sent
    expect(first.documents).toBeUndefined();
    const wrong = await env.call("POST", `/v1/public/share/${t}/unlock`, { json: { email: "viewer@example.com", emailCode: "000000" } });
    expect(wrong.status).toBe(403);
    const code = env.mail.mails.at(-1)!.meta!.code!;
    const open = await env.ok("POST", `/v1/public/share/${t}/unlock`, { json: { email: "viewer@example.com", emailCode: code } });
    expect(open.documents).toHaveLength(1);
    const log = await env.ok("GET", `/v1/share-links/${link.id}/access`, { token });
    expect(log[0]).toMatchObject({ action: "view", verifiedEmail: "viewer@example.com" });
  });
});

describe("inbox links (§8.12)", () => {
  async function setupInbox(e: TestEnv, extra: Record<string, unknown> = {}) {
    const { token, accountId } = await e.login("landlord@example.com");
    const folder = await e.ok("POST", "/v1/folders", { token, json: { name: "Applicants", parentId: null } });
    const link = await e.ok("POST", "/v1/inbox-links", {
      token,
      json: {
        name: "Rental application",
        items: [
          { id: "id", name: "Photo ID", required: true, suggestedMode: "id_card" },
          { id: "pay", name: "Pay stub", required: true },
          { id: "ref", name: "Reference letter", required: false },
        ],
        destinationFolderId: folder.id,
        expiresAt: "2027-01-31T00:00:00Z",
        verification: "email",
        notifyOnSubmission: true,
        ...extra,
      },
    });
    return { token, accountId, folder, link, t: tokenOf(link.url) };
  }

  function fileForm(bytes: Uint8Array | string, itemId: string, name = "upload.pdf") {
    const f = new FormData();
    f.append("itemId", itemId);
    f.append("file", new Blob([bytes as BlobPart]), name);
    return f;
  }

  it("create → public view → verify → upload → submit → files land named in destination", async () => {
    env = makeEnv();
    const { token, folder, link, t } = await setupInbox(env);
    expect(link.url).toBe(`http://portal.test/r/${t}`);
    const view = await env.ok("GET", `/v1/public/inbox/${t}`);
    expect(view).toMatchObject({ name: "Rental application", ownerDisplayName: expect.any(String), verification: "email", closed: false });

    // verification is required
    expect((await env.call("POST", `/v1/public/inbox/${t}/submissions`, { json: { senderName: "Jane Doe", email: "jane@example.com" } })).status).toBe(403);
    await env.ok("POST", `/v1/public/inbox/${t}/verify/start`, { json: { email: "jane@example.com" } });
    const code = env.mail.mails.at(-1)!.meta!.code!;
    const sub = await env.ok("POST", `/v1/public/inbox/${t}/submissions`, { json: { senderName: "Jane Doe", email: "jane@example.com", verificationCode: code } });
    const up = (form: FormData, uploadToken = sub.uploadToken) =>
      env.call("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/files`, { form, headers: { "X-Upload-Token": uploadToken } });

    expect((await up(fileForm(samplePdf(), "id"), "wrong-token")).status).toBe(403);
    expect((await up(fileForm("just text", "id", "a.txt"))).status).toBe(415);
    const infected = await up(fileForm(`%PDF-1.4\n${EICAR_TEST_STRING}\n%%EOF`, "id", "eicar.pdf"));
    expect(infected.status).toBe(422);
    expect((await up(fileForm(samplePdf(["ID"]), "id", "passport.pdf"))).status).toBe(200);
    const early = await env.call("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/submit`, { json: {}, headers: { "X-Upload-Token": sub.uploadToken } });
    expect(early.status).toBe(400); // pay stub missing
    expect((await early.json()).error.details.missingItems).toEqual(["pay"]);
    const nudge = await env.ok("POST", `/v1/inbox-links/${link.id}/nudge`, { token, json: { submissionId: sub.submissionId } });
    expect(nudge.message).toContain("Pay stub");

    await up(fileForm(samplePdf(["Pay 1"]), "pay", "jan.pdf"));
    await up(fileForm(samplePdf(["Pay 2"]), "pay", "feb.pdf"));
    const done = await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/submit`, {
      json: { sendCopyTo: "jane@example.com" },
      headers: { "X-Upload-Token": sub.uploadToken },
    });
    expect(done.status).toBe("submitted");
    expect(done.files.filter((f: { documentId?: string }) => f.documentId)).toHaveLength(3);
    expect(done.files.find((f: { scanStatus: string }) => f.scanStatus === "infected")).toBeTruthy();

    const folders = await env.ok("GET", "/v1/folders", { token });
    const janeFolder = folders.find((f: { path: string }) => f.path === "Applicants/Jane Doe");
    expect(janeFolder.parentId).toBe(folder.id);
    const docs = await env.ok("GET", `/v1/documents?folderId=${janeFolder.id}&sort=title`, { token });
    expect(docs.items.map((d: { title: string }) => d.title)).toEqual(["Pay stub 1 - Jane Doe", "Pay stub 2 - Jane Doe", "Photo ID - Jane Doe"]);
    const photo = docs.items.find((d: { title: string }) => d.title.startsWith("Photo"));
    expect(photo.type).toBe("id_card");

    await env.flush();
    expect(env.mail.mails.some((m) => m.to === "jane@example.com" && m.subject.includes("Rental application"))).toBe(true);
    const notes = await env.ok("GET", "/v1/notifications", { token });
    expect(notes[0]).toMatchObject({ kind: "inbox_submission" });
    const subs = await env.ok("GET", `/v1/inbox-links/${link.id}/submissions`, { token });
    expect(subs).toHaveLength(1);
    expect((await env.ok("GET", "/v1/inbox-links", { token }))[0].submissionCount).toBe(1);

    // the submission can't be re-submitted or extended
    expect((await up(fileForm(samplePdf(), "ref"))).status).toBe(409);
  });

  it("closed links: revoked, expired, full; free plan allows 3 active links", async () => {
    env = makeEnv();
    const { token, link, t } = await setupInbox(env, { verification: "none", maxSubmissions: 1, items: [{ id: "a", name: "Anything", required: true }] });
    const sub = await env.ok("POST", `/v1/public/inbox/${t}/submissions`, { json: { senderName: "Bob" } });
    await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/files`, {
      form: fileForm(samplePdf(), "a"),
      headers: { "X-Upload-Token": sub.uploadToken },
    });
    await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/submit`, { json: {}, headers: { "X-Upload-Token": sub.uploadToken } });
    expect(await env.ok("GET", `/v1/public/inbox/${t}`)).toMatchObject({ closed: true, closedReason: "full" });
    const late = await env.call("POST", `/v1/public/inbox/${t}/submissions`, { json: { senderName: "Late" } });
    expect(late.status).toBe(403);
    expect((await late.json()).error.code).toBe("quota_exceeded"); // full
    // a retried submit is idempotent
    const retry = await env.ok("POST", `/v1/public/inbox/${t}/submissions/${sub.submissionId}/submit`, { json: {}, headers: { "X-Upload-Token": sub.uploadToken } });
    expect(retry.status).toBe("submitted");

    const folders = await env.ok("GET", "/v1/folders", { token });
    const mk = () =>
      env.call("POST", "/v1/inbox-links", {
        token,
        json: { name: "More", items: [{ id: "x", name: "X", required: true }], destinationFolderId: folders[0].id, expiresAt: "2027-01-01T00:00:00Z", verification: "none", notifyOnSubmission: false },
      });
    expect((await mk()).status).toBe(200);
    expect((await mk()).status).toBe(200);
    expect((await mk()).status).toBe(403); // 4th active link on free
    await env.ok("DELETE", `/v1/inbox-links/${link.id}`, { token });
    expect(await env.ok("GET", `/v1/public/inbox/${t}`)).toMatchObject({ closed: true, closedReason: "revoked" });
    env.clock.advanceDays(60);
    const all = await env.ok("GET", "/v1/inbox-links", { token });
    const other = all.find((l: { id: string }) => l.id !== link.id);
    expect(await env.ok("GET", `/v1/public/inbox/${tokenOf(other.url)}`)).toMatchObject({ closed: true, closedReason: "expired" });
  });
});
