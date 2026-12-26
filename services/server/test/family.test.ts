import { afterEach, describe, expect, it } from "vitest";
import type { DocumentDetail, FilingRule, Folder } from "@freedomscan/schema";
import { fireReminders, runJobs } from "../src/jobs/index.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

async function family(e: TestEnv) {
  const owner = await e.login("owner@example.com");
  e.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", owner.accountId);
  const fam = await e.ok("POST", "/v1/family", { token: owner.token });
  const join = async (email: string, role: string) => {
    const { inviteUrl } = await e.ok("POST", "/v1/family/invites", { token: owner.token, json: { emailOrPhone: email, role } });
    const member = await e.login(email);
    const token = new URL(inviteUrl).searchParams.get("invite")!;
    await e.ok("POST", "/v1/family/join", { token: member.token, json: { inviteToken: token } });
    return member;
  };
  return { owner, fam, join };
}

describe("family (§8.16, App. G)", () => {
  it("needs the Family plan; free accounts get 402", async () => {
    env = makeEnv();
    const { token } = await env.login("free@example.com");
    const r = await env.call("POST", "/v1/family", { token });
    expect(r.status).toBe(402);
    expect((await r.json()).error.code).toBe("payment_required");
    expect(await env.ok("GET", "/v1/family", { token })).toBeNull();
  });

  it("invites are bound to the address; roles control writing; members get the family plan", async () => {
    env = makeEnv();
    const { owner, fam, join } = await family(env);
    expect(fam.members).toHaveLength(1);
    const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: owner.token, json: { emailOrPhone: "kid@example.com", role: "viewer" } });
    const stranger = await env.login("stranger@example.com");
    const inviteToken = new URL(inviteUrl).searchParams.get("invite")!;
    expect((await env.call("POST", "/v1/family/join", { token: stranger.token, json: { inviteToken } })).status).toBe(403);
    const kid = await env.login("kid@example.com");
    const joined = await env.ok("POST", "/v1/family/join", { token: kid.token, json: { inviteToken } });
    expect(joined.members.map((m: { role: string }) => m.role)).toEqual(["manager", "viewer"]);
    expect((await env.call("POST", "/v1/family/join", { token: kid.token, json: { inviteToken } })).status).toBe(404); // single use
    const editor = await join("partner@example.com", "editor");

    expect((await env.ok("GET", "/v1/me", { token: kid.token })).account.plan).toBe("family");
    const famFolder = (await env.ok("GET", "/v1/folders", { token: kid.token })).find((f: { libraryId: string }) => f.libraryId === fam.libraryId);
    expect(famFolder).toBeTruthy();
    // editor can add to the family library, viewer can't
    const doc = await env.ok("POST", "/v1/documents", { token: editor.token, form: uploadForm(samplePdf(), undefined, { folderId: famFolder.id }, "Insurance.pdf") });
    expect((await env.call("POST", "/v1/documents", { token: kid.token, form: uploadForm(samplePdf(), undefined, { folderId: famFolder.id }) })).status).toBe(403);
    expect((await env.ok("GET", `/v1/documents/${doc.id}`, { token: kid.token })).title).toBe("Insurance");
    expect((await env.call("DELETE", `/v1/documents/${doc.id}`, { token: kid.token })).status).toBe(403);
    // the family pools storage: the upload counts against the owner's family plan
    expect((await env.ok("GET", "/v1/usage", { token: owner.token })).storageBytes).toBeGreaterThan(0);
    // only managers manage members
    expect((await env.call("POST", "/v1/family/invites", { token: editor.token, json: { emailOrPhone: "x@example.com", role: "viewer" } })).status).toBe(403);
    await env.ok("PATCH", `/v1/family/members/${kid.accountId}`, { token: owner.token, json: { role: "editor" } });
    expect((await env.call("PATCH", `/v1/family/members/${owner.accountId}`, { token: owner.token, json: { role: "viewer" } })).status).toBe(403);
    // sharing personal folders with the family
    const mine = await env.ok("POST", "/v1/folders", { token: editor.token, json: { name: "Car", parentId: null } });
    const shared = await env.ok("PUT", "/v1/family/shared-folders", { token: editor.token, json: { folderIds: [mine.id] } });
    expect(shared.sharedFolderIds).toEqual([mine.id]);
    expect((await env.ok("GET", "/v1/folders", { token: kid.token })).some((f: { id: string }) => f.id === mine.id)).toBe(true);
    // leaving removes access
    await env.ok("DELETE", `/v1/family/members/${kid.accountId}`, { token: kid.token });
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: kid.token })).status).toBe(404);
    expect((await env.ok("GET", "/v1/me", { token: kid.token })).account.plan).toBe("free");
  });

  it("somebody who left keeps their rules: one for a folder of the family no longer locks the others, nor stands in their way", async () => {
    env = makeEnv();
    const { fam, join } = await family(env);
    const { token, accountId } = await join("partner@example.com", "editor");
    const theirs = (await env.ok<Folder[]>("GET", "/v1/folders", { token })).find((f) => f.libraryId === fam.libraryId)!;
    const mine = await env.ok<Folder>("POST", "/v1/folders", { token, json: { name: "Car", parentId: null } });
    const rule = (id: string, order: number, to: string, more: Partial<FilingRule["action"]> = {}): FilingRule => ({ id, name: id, order, enabled: true, match: "all", conditions: [{ field: "title", op: "contains", value: "insurance" }], action: { moveToFolderId: to, ...more } });
    const rules = [rule("family", 0, theirs.id), rule("mine", 1, mine.id)];
    await env.ok("PUT", "/v1/rules", { token, json: rules });
    const add = async () => (await env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Policy"]), undefined, {}, "Insurance.pdf") })).folderPath;
    expect(await add()).toBe(theirs.path);
    await env.ok("DELETE", `/v1/family/members/${accountId}`, { token });

    // Refused before, whatever was changed: "moves documents to a folder you can't write to".
    const renamed = [rules[0]!, { ...rules[1]!, name: "Car" }];
    expect(await env.ok("PUT", "/v1/rules", { token, json: renamed })).toEqual(renamed);
    expect((await env.call("PUT", "/v1/rules", { token, json: [...renamed, rule("new", 2, theirs.id)] })).status).toBe(400);
    // It can file nothing any more, so the next one that fits does.
    expect(await add()).toBe("Car");
    // One that still has something to do does that.
    await env.ok("PUT", "/v1/rules", { token, json: [rule("family", 0, theirs.id, { addTags: ["policy"] }), rules[1]!] });
    const tagged = await env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Policy 2"]), undefined, {}, "Insurance.pdf") });
    expect([tagged.folderId === mine.id, tagged.tags]).toEqual([false, ["policy"]]);
  });

  it("emergency access: active only after the waiting period unless denied; owner can revoke", async () => {
    env = makeEnv();
    const { owner, join } = await family(env);
    const trustee = await join("sister@example.com", "viewer");
    const will = await env.ok("POST", "/v1/folders", { token: owner.token, json: { name: "Will", parentId: null } });
    const doc = await env.ok("POST", "/v1/documents", { token: owner.token, form: uploadForm(samplePdf(), undefined, { folderId: will.id }, "Testament.pdf") });
    await env.ok("PUT", "/v1/family/emergency-access", { token: owner.token, json: { trusteeAccountId: trustee.accountId, folderIds: [will.id], waitingDays: 7 } });
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: trustee.token })).status).toBe(404);

    const req = await env.ok("POST", "/v1/family/emergency-access/request", { token: trustee.token, json: { ownerAccountId: owner.accountId } });
    expect(req.emergencyAccess[0]).toMatchObject({ ownerAccountId: owner.accountId, request: { status: "pending" } });
    await env.flush();
    expect(env.mail.mails.some((m) => m.to === "owner@example.com")).toBe(true); // owner is told
    env.clock.advanceDays(3);
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: trustee.token })).status).toBe(404);
    // denied during the waiting period → never active
    await env.ok("POST", "/v1/family/emergency-access/decide", { token: owner.token, json: { trusteeAccountId: trustee.accountId, decision: "deny" } });
    env.clock.advanceDays(10);
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: trustee.token })).status).toBe(404);

    // asked again and not denied → readable after 7 days (read-only), job marks it granted
    await env.ok("POST", "/v1/family/emergency-access/request", { token: trustee.token, json: { ownerAccountId: owner.accountId } });
    env.clock.advanceDays(7);
    expect((await env.ok("GET", `/v1/documents/${doc.id}`, { token: trustee.token })).title).toBe("Testament");
    expect((await env.call("PATCH", `/v1/documents/${doc.id}`, { token: trustee.token, json: { title: "x" } })).status).toBe(403);
    expect((await runJobs(env.deps)).emergencyGranted).toBe(1);
    await env.ok("POST", "/v1/family/emergency-access/decide", { token: owner.token, json: { trusteeAccountId: trustee.accountId, decision: "revoke" } });
    expect((await env.call("GET", `/v1/documents/${doc.id}`, { token: trustee.token })).status).toBe(404);
  });
});

describe("phone hand-off (§8.2.3)", () => {
  it("create → phone connects and uploads → desktop SSE replays connected/file/done", async () => {
    env = makeEnv();
    const { token } = await env.login("desk@example.com");
    const h = await env.ok("POST", "/v1/handoff", { token });
    expect(h.url).toBe(`http://portal.test/h/${h.id}`);
    expect(await env.ok("GET", `/v1/public/handoff/${h.id}`)).toMatchObject({ valid: true });
    const f = new FormData();
    f.append("file", new Blob([samplePdf(["From phone"]) as Uint8Array<ArrayBuffer>]), "scan.pdf");
    const { fileId } = await env.ok("POST", `/v1/public/handoff/${h.id}/files`, { form: f });
    await env.ok("POST", `/v1/public/handoff/${h.id}/done`);
    expect((await env.call("GET", `/v1/handoff/${h.id}/events?secret=wrong`)).status).toBe(404);
    const res = await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret}`);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const text = await res.text();
    const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(["connected", "file", "done"]);
    expect(events[1]).toMatchObject({ fileId, fileName: "scan.pdf" });
    const dl = await env.call("GET", new URL(events[1].downloadUrl).pathname);
    expect(dl.status).toBe(200);
    expect((await env.ok("GET", `/v1/public/handoff/${h.id}`)).valid).toBe(false);
    expect((await env.call("POST", `/v1/public/handoff/${h.id}/files`, { form: f })).status).toBe(410);
  });

  /** Reads SSE `data:` events until `count` arrived, then hangs up (the session is still open). */
  async function readEvents(res: Response, count: number): Promise<{ kind: string; [k: string]: any }[]> {
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const out: { kind: string }[] = [];
    while (out.length < count) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const data = buf.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
        buf = buf.slice(i + 2);
        if (data) out.push(JSON.parse(data.slice(6)));
      }
    }
    await reader.cancel();
    return out;
  }

  const phoneFile = (lines: string[]) => {
    const f = new FormData();
    f.append("file", new Blob([samplePdf(lines) as Uint8Array<ArrayBuffer>]), "scan.pdf");
    return f;
  };

  it("works without an account: a code for 10 minutes, secret-only events, files purged at expiry", async () => {
    env = makeEnv();
    const h = await env.ok("POST", "/v1/handoff"); // no sign-in
    expect(Date.parse(h.expiresAt) - env.clock.now().getTime()).toBe(10 * 60_000);
    expect(h.id).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    expect(h.secret.length).toBeGreaterThanOrEqual(43);
    expect(env.deps.db.get<{ account_id: string | null }>("SELECT account_id FROM handoffs WHERE id = ?", h.id)?.account_id).toBeNull();
    // a stale token is refused instead of silently becoming anonymous
    expect((await env.call("POST", "/v1/handoff", { token: "fss_expired" })).status).toBe(401);

    // phone side
    expect(await env.ok("GET", `/v1/public/handoff/${h.id}`)).toMatchObject({ valid: true });
    const { fileId } = await env.ok("POST", `/v1/public/handoff/${h.id}/files`, { form: phoneFile(["Receipt"]) });
    const blobKey = `tmp/handoff/${h.id}/${fileId}`;
    expect(await env.blobs.exists(blobKey)).toBe(true);

    // desktop side: nothing without the exact secret
    expect((await env.call("GET", `/v1/handoff/${h.id}/events`)).status).toBe(404);
    expect((await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret.slice(0, -2)}xx`)).status).toBe(404);
    const events = await readEvents(await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret}`), 2);
    expect(events.map((e) => e.kind)).toEqual(["connected", "file"]);
    const download = new URL(events[1]!.downloadUrl).pathname;
    expect((await env.call("GET", download)).status).toBe(200);

    // The phone was there, so the session lasts an hour from its last sign.
    env.clock.advance(59 * 60_000);
    expect((await env.ok("GET", `/v1/public/handoff/${h.id}`)).valid).toBe(true);
    // expiry: downloads stop at once, the job deletes files and events, the link is dead
    env.clock.advance(60 * 60_000 + 1000);
    expect((await env.call("GET", download)).status).toBe(410);
    expect((await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret}`)).status).toBe(410);
    const jobs = await runJobs(env.deps);
    expect(jobs.handoffsPurged).toBe(1);
    expect(await env.blobs.exists(blobKey)).toBe(false);
    expect(env.deps.db.get("SELECT 1 AS x FROM handoff_files WHERE handoff_id = ?", h.id)).toBeUndefined();
    expect(env.deps.db.get("SELECT 1 AS x FROM handoff_events WHERE handoff_id = ?", h.id)).toBeUndefined();
    expect((await env.ok("GET", `/v1/public/handoff/${h.id}`)).valid).toBe(false);
    expect((await env.call("POST", `/v1/public/handoff/${h.id}/files`, { form: phoneFile(["Late"]) })).status).toBe(410);
  });

  it("anonymous sessions are single-use (closed by done, short grace for downloads) and rate-limited per IP", async () => {
    env = makeEnv();
    const h = await env.ok("POST", "/v1/handoff");
    const { fileId } = await env.ok("POST", `/v1/public/handoff/${h.id}/files`, { form: phoneFile(["Page"]) });
    await env.ok("POST", `/v1/public/handoff/${h.id}/done`);
    expect((await env.call("POST", `/v1/public/handoff/${h.id}/files`, { form: phoneFile(["Again"]) })).status).toBe(410);
    const res = await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret}`);
    const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(["file", "done"]);
    const download = new URL(events[0].downloadUrl).pathname;
    expect((await env.call("GET", download)).status).toBe(200); // grace after "done"

    env.clock.advance(2 * 60_000 + 1000);
    expect((await env.call("GET", download)).status).toBe(410);
    expect((await env.call("GET", `/v1/handoff/${h.id}/events?secret=${h.secret}`)).status).toBe(410);
    await runJobs(env.deps);
    expect(await env.blobs.exists(`tmp/handoff/${h.id}/${fileId}`)).toBe(false);

    // creation limit per IP: 5 per minute (the clock moved on, so the window starts again here)
    for (let i = 0; i < 5; i++) await env.ok("POST", "/v1/handoff");
    const limited = await env.call("POST", "/v1/handoff");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    // signed-in sessions keep their own (per-account) limit and 15-minute lifetime
    const { token } = await env.login("desk2@example.com");
    const mine = await env.ok("POST", "/v1/handoff", { token });
    expect(Date.parse(mine.expiresAt) - env.clock.now().getTime()).toBe(15 * 60_000);
  });
});

describe("profile cards, mistakes, reminders", () => {
  it("profile cards are encrypted at rest; cn needs separate consent for sensitive values", async () => {
    env = makeEnv({ env: { REGION: "cn" } });
    const { token } = await env.loginPhone("13700137000");
    const value = { key: "idNumber", value: "110101199003070000", sensitive: true, confirmedAt: "2026-12-20T00:00:00.000Z" };
    const denied = await env.call("POST", "/v1/profile-cards", { token, json: { relation: "self", displayName: "张三", values: [value] } });
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.details.reason).toBe("sensitive_consent_required");
    const card = await env.ok("POST", "/v1/profile-cards", { token, json: { relation: "self", displayName: "张三", values: [value], sensitiveConsentAt: "2026-12-21T09:00:00.000Z" } });
    expect(card.values[0].value).toBe("110101199003070000");
    const raw = env.deps.db.get<{ values_enc: string; display_name_enc: string }>("SELECT values_enc, display_name_enc FROM profile_cards")!;
    expect(raw.values_enc).not.toContain("110101");
    expect(raw.display_name_enc).not.toContain("张三");
  });

  it("mistake review follows 1/3/7/14/30 days; reminders feed as ICS", async () => {
    env = makeEnv();
    const { token } = await env.login("study@example.com");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "Exam.pdf") });
    const m = await env.ok("POST", "/v1/mistakes", { token, json: { documentId: doc.id, page: 1, box: [0.1, 0.1, 0.5, 0.2], subject: "Math" } });
    expect(m).toMatchObject({ status: "new", step: 0, nextReviewDate: "2026-12-22" });
    const r1 = await env.ok("POST", `/v1/mistakes/${m.id}/review`, { token, json: { outcome: "good" } });
    expect(r1).toMatchObject({ status: "reviewing", step: 1, nextReviewDate: "2026-12-24" });
    env.clock.advanceDays(3);
    expect(await env.ok("GET", "/v1/mistakes?due=true", { token })).toHaveLength(1);

    const meta = { schema: "freedomscan.document/1.0", id: "01JPASS0000000000000000000", region: "intl-us", title: "Passport", type: "passport", capturedAt: "2026-12-20T00:00:00.000Z", source: { kind: "camera" }, folder: "", tags: [], sensitivity: "sensitive", pages: 1, fields: [{ key: "expiryDate", value: "2027-06-30", confidence: 0.99, confirmed: true }], reminders: [], version: { number: 1, author: { kind: "user" }, createdAt: "2026-12-20T00:00:00.000Z" } };
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), meta) });
    const reminders = await env.ok("GET", "/v1/reminders", { token });
    expect(reminders.some((r: { dueDate: string }) => r.dueDate === "2027-06-30")).toBe(true);
    const ics = await env.call("GET", "/v1/reminders.ics", { token });
    expect(ics.headers.get("content-type")).toContain("text/calendar");
    const feedUrl = ics.headers.get("x-feed-url")!;
    const body = await ics.text();
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("DTSTART;VALUE=DATE:20270630");
    const viaFeed = await env.call("GET", new URL(feedUrl).pathname + new URL(feedUrl).search);
    expect(viaFeed.status).toBe(200);
    expect((await env.call("GET", "/v1/reminders.ics?feed=bogus.token")).status).toBe(401);
  });

  it("a reminder says what it is about, in the list, in the calendar and when it rings", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("ics@example.com");
    const stranger = await env.login("stranger@example.com");
    await env.ok("PATCH", "/v1/me", { token, json: { locale: "zh-Hant" } });
    const reminders = [
      // (a file from somewhere else can name anybody)
      { kind: "custom", dueDate: "2027-01-05", leadTimes: [{ days: 1 }, { days: 0 }], enabled: true, title: "換發護照，帶兩張照片", assignees: [stranger.accountId] },
      { kind: "custom", dueDate: "2027-01-05", leadTimes: [{ days: 7 }], enabled: false, title: "不用了" },
    ];
    const meta = metaFor({ id: "01JPASS0000000000000000001", title: "護照 王小明", type: "passport", fields: [{ key: "expiryDate", value: "2027-10-31", confidence: 0.99, confirmed: true }], reminders: [...reminders, { kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2027-10-31", leadTimes: [{ months: 9 }], enabled: true }] } as never);
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), meta) });
    expect((await env.ok("GET", "/v1/reminders", { token })).map((r: { title: string; documentTitle: string; documentType: string }) => [r.title, r.documentTitle, r.documentType])).toEqual(
      expect.arrayContaining([["換發護照，帶兩張照片", "護照 王小明", "passport"], ["不用了", "護照 王小明", "passport"], ["護照 王小明", "護照 王小明", "passport"]]),
    );

    const ics = (await (await env.call("GET", "/v1/reminders.ics", { token })).text()).replace(/\r\n /g, "");
    const events = ics.split("BEGIN:VEVENT").slice(1).map((e) => e.trim().split("\r\n"));
    expect(events).toHaveLength(2); // (the one that is off is none)
    expect(events[0]).toEqual(expect.arrayContaining(["DTSTART;VALUE=DATE:20270105", "SUMMARY:換發護照，帶兩張照片", "DESCRIPTION:文件：護照 王小明", `URL:http://app.test/d/${doc.id}`, "TRIGGER:-PT15H", "TRIGGER:PT9H"]));
    // Nine calendar months before the last of October, at nine in the morning: on January 31.
    expect(events[1]).toEqual(expect.arrayContaining(["DTSTART;VALUE=DATE:20271031", "SUMMARY:護照到期：護照 王小明", "TRIGGER:-P272DT15H"]));

    const rung = () => env.deps.db.all("SELECT account_id, title, body FROM notifications WHERE kind = 'reminder_due' ORDER BY created_at");
    env.clock.advanceDays(14);
    fireReminders(env.deps);
    const own = { account_id: accountId, title: "換發護照，帶兩張照片", body: "護照 王小明 · 2027年1月5日" };
    expect(rung()).toEqual([own]);
    env.clock.advanceDays(1);
    fireReminders(env.deps);
    env.clock.advanceDays(27);
    fireReminders(env.deps);
    expect(rung()).toEqual([own, own, { account_id: accountId, title: "護照 王小明", body: "護照到期 · 2027年10月31日" }]);
    // Asked for the next weeks, the list leaves out what is over.
    expect((await env.ok("GET", "/v1/reminders?withinDays=300", { token })).map((r: { dueDate: string }) => r.dueDate)).toEqual(["2027-10-31"]);
    expect(await env.ok("GET", "/v1/reminders", { token })).toHaveLength(3);
  });
});
