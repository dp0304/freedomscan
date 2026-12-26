import { afterEach, describe, expect, it } from "vitest";
import type { ListedReminder, Mistake, ReminderSpec } from "@freedomscan/schema";
import { fireReminders, mistakeDigests } from "../src/jobs/index.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/**
 * The mistake book (§8.6). A question is a document of type "mistake"; browsers of last month framed some as notes on a
 * page of the paper (`/v1/mistakes`), and those go on. Whatever it is, the server speaks once a day for all of them.
 */

let env: TestEnv;
afterEach(() => env?.close());

let made = 0;
/** A question as the phone sends it. Its reminder comes from `nextReviewDate`, unless `reminders` says something else. */
async function question(token: string, day: string | null, over: { title?: string; folderId?: string; status?: string; reminders?: Partial<ReminderSpec>[] } = {}): Promise<{ id: string }> {
  const id = `018f2222-0000-7000-8000-${String(++made).padStart(12, "0")}`;
  const known = (key: string, value: string | number | null) => ({ key, value, confidence: 1, confirmed: true });
  const fields = [known("subject", "Math"), known("reviewStatus", over.status ?? "new"), known("reviewStep", 0), known("nextReviewDate", day)];
  const reminders = (over.reminders ?? []).map((r) => ({ kind: "mistake_review", fieldKey: "nextReviewDate", dueDate: day, leadTimes: [{ days: 0 }], enabled: true, ...r }));
  const meta = metaFor({ id, title: over.title ?? "Math fractions", type: "mistake", fields, reminders } as never);
  return env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["What is 7 times 8?"]), meta, over.folderId ? { folderId: over.folderId } : {}) });
}

/** One of last month: a place on a paper. */
async function note(token: string, documentId: string, nextReviewDate?: string): Promise<Mistake> {
  return env.ok("POST", "/v1/mistakes", { token, json: { documentId, page: 1, box: [0.1, 0.1, 0.5, 0.2], subject: "Math", ...(nextReviewDate ? { nextReviewDate } : {}) } });
}

const exam = (token: string): Promise<{ id: string }> => env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Exam"]), undefined, {}, "Exam.pdf") });

/** What the bell shows, and what the job would have sent to the phone. */
const heard = (accountId: string) => env.deps.db.all<{ kind: string; body: string; link: string }>("SELECT kind, body, link FROM notifications WHERE account_id = ? ORDER BY created_at, id", accountId).map((n) => `${n.kind}: ${n.body}`);

/** Lets the time pass in steps of a quarter of an hour, with the jobs that run all the time. */
function until(moment: string): void {
  while (env.clock.ms < Date.parse(moment)) {
    env.clock.ms = Math.min(env.clock.ms + 15 * 60_000, Date.parse(moment));
    fireReminders(env.deps);
    mistakeDigests(env.deps);
  }
}

describe("a note in the mistake book", () => {
  it("can be thrown away by whoever made it, once", async () => {
    env = makeEnv();
    const kid = await env.login("kid@example.com");
    const other = await env.login("other@example.com");
    const paper = await exam(kid.token);
    const [first, second] = [await note(kid.token, paper.id), await note(kid.token, paper.id)];

    expect((await env.call("DELETE", `/v1/mistakes/${first!.id}`, { token: other.token })).status).toBe(404);
    expect((await env.call("DELETE", `/v1/mistakes/${first!.id}`)).status).toBe(401);
    expect(await env.ok("GET", "/v1/mistakes", { token: kid.token })).toHaveLength(2);

    expect(await env.ok("DELETE", `/v1/mistakes/${first!.id}`, { token: kid.token })).toEqual({ ok: true });
    expect((await env.ok<Mistake[]>("GET", "/v1/mistakes", { token: kid.token })).map((m) => m.id)).toEqual([second!.id]);
    expect((await env.call("DELETE", `/v1/mistakes/${first!.id}`, { token: kid.token })).status).toBe(404);
    expect((await env.call("POST", `/v1/mistakes/${first!.id}/review`, { token: kid.token, json: { outcome: "good" } })).status).toBe(404);
    // The paper stays.
    expect((await env.ok("GET", `/v1/documents/${paper.id}`, { token: kid.token })).id).toBe(paper.id);

    // "Undo" puts it back as far as it was.
    const { id: _id, ...rest } = first!;
    const back = await env.ok<Mistake>("POST", "/v1/mistakes", { token: kid.token, json: { ...rest, status: "reviewing", step: 2, nextReviewDate: "2026-12-28" } });
    expect(back).toMatchObject({ page: 1, box: [0.1, 0.1, 0.5, 0.2], subject: "Math", status: "reviewing", step: 2, nextReviewDate: "2026-12-28", createdAt: first!.createdAt });
  });
});

describe("questions that wait", () => {
  it("are one line a day, whatever they are kept as, and never one for each", async () => {
    env = makeEnv(); // 2026-12-21, 10:00
    const { token, accountId } = await env.login("kid@example.com");
    const paper = await exam(token);
    await question(token, "2026-12-22");
    await question(token, "2026-12-22");
    await note(token, paper.id); // (tomorrow as well)
    // None of these waits: switched off, known, in the trash, not yet.
    await question(token, "2026-12-22", { reminders: [{ enabled: false }] });
    await question(token, null, { status: "mastered" });
    await env.ok("DELETE", `/v1/documents/${(await question(token, "2026-12-22")).id}`, { token });
    await question(token, "2026-12-24");

    until("2026-12-22T08:45:00.000Z");
    expect(heard(accountId)).toEqual([]);
    until("2026-12-22T23:00:00.000Z");
    expect(heard(accountId)).toEqual(["mistake_review: 3 questions are due today."]);
    // Nobody looked at them: they wait on the next day, and yesterday's line goes.
    until("2026-12-23T12:00:00.000Z");
    expect(heard(accountId)).toEqual(["mistake_review: 3 questions are due today."]);
    until("2026-12-24T12:00:00.000Z");
    expect(heard(accountId)).toEqual(["mistake_review: 4 questions are due today."]);
    // What is about something else rings as before.
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "018f3333-0000-7000-8000-000000000001", title: "Ticket", type: "receipt", reminders: [{ kind: "custom", title: "Pick up", dueDate: "2026-12-25", leadTimes: [{ days: 0 }], enabled: true }] } as never)) });
    until("2026-12-25T12:00:00.000Z");
    expect(heard(accountId)).toEqual(expect.arrayContaining(["reminder_due: Ticket · December 25, 2026", "mistake_review: 4 questions are due today."]));
    expect(heard(accountId)).toHaveLength(2);
  });

  it("say nothing on a day on which none is left", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("kid@example.com");
    const q = await question(token, "2026-12-22");
    // Reviewed on the phone before nine, and sent.
    await env.ok("PATCH", `/v1/documents/${q.id}`, { token, json: { fields: [{ key: "subject", value: "Math", confidence: 1, confirmed: true }, { key: "reviewStatus", value: "reviewing", confidence: 1, confirmed: true }, { key: "reviewStep", value: 1, confidence: 1, confirmed: true }, { key: "nextReviewDate", value: "2026-12-25", confidence: 1, confirmed: true }] } });
    until("2026-12-24T20:00:00.000Z");
    expect(heard(accountId)).toEqual([]);
    until("2026-12-25T09:00:00.000Z");
    expect(heard(accountId)).toEqual(["mistake_review: 1 question is due today."]);
  });

  it("belong to whom they remind: nobody hears of what only somebody else can open", async () => {
    env = makeEnv();
    const mum = await env.login("mum@example.com");
    const kid = await env.login("kid@example.com");
    env.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", mum.accountId);
    const fam = await env.ok("POST", "/v1/family", { token: mum.token });
    const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: mum.token, json: { emailOrPhone: "kid@example.com", role: "editor" } });
    await env.ok("POST", "/v1/family/join", { token: kid.token, json: { inviteToken: new URL(inviteUrl).searchParams.get("invite") } });
    const shared = (await env.ok<{ id: string; libraryId: string }[]>("GET", "/v1/folders", { token: mum.token })).find((f) => f.libraryId === fam.libraryId)!;

    // For both of them in the folder of the family; only the mother's there; the child's name on one in her own library.
    await question(mum.token, "2026-12-22", { folderId: shared.id, reminders: [{ assignees: [kid.accountId] }] });
    await question(mum.token, "2026-12-22", { folderId: shared.id });
    await question(mum.token, "2026-12-22", { reminders: [{ assignees: [kid.accountId] }] });
    until("2026-12-22T09:00:00.000Z");
    expect(heard(mum.accountId).filter((l) => l.startsWith("mistake"))).toEqual(["mistake_review: 3 questions are due today."]);
    expect(heard(kid.accountId).filter((l) => l.startsWith("mistake"))).toEqual(["mistake_review: 1 question is due today."]);
  });

  it("come at nine where the person is", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("kid@example.com");
    await env.ok("PATCH", "/v1/me", { token, json: { timeZone: "Asia/Taipei", locale: "zh-Hant" } });
    await question(token, "2026-12-22");
    until("2026-12-22T00:45:00.000Z");
    expect(heard(accountId)).toEqual([]);
    until("2026-12-22T01:00:00.000Z");
    expect(heard(accountId)).toEqual(["mistake_review: 今天有 1 題要複習。"]);
  });
});

describe("the calendar", () => {
  /** Lines of each entry. */
  const entries = async (token: string) => {
    const ics = (await (await env.call("GET", "/v1/reminders.ics", { token })).text()).replace(/\r\n /g, "");
    return ics.split("BEGIN:VEVENT").slice(1).map((e) => e.trim().split("\r\n"));
  };
  const line = (e: string[], name: string) => e.find((l) => l.startsWith(name))?.slice(name.length + 1);

  it("has one entry for the questions of a day, and what was left over is for today", async () => {
    env = makeEnv(); // 2026-12-21
    const { token } = await env.login("kid@example.com");
    const paper = await exam(token);
    await question(token, "2026-12-22");
    await question(token, "2026-12-22");
    await note(token, paper.id, "2026-12-22");
    await question(token, "2026-12-24");
    await question(token, "2026-12-24", { reminders: [{ enabled: false }] });
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "018f3333-0000-7000-8000-000000000002", title: "Passport", type: "passport", fields: [{ key: "expiryDate", value: "2027-06-30", confidence: 0.99, confirmed: true }] } as never)) });

    const now = await entries(token);
    expect(now.map((e) => [line(e, "DTSTART;VALUE=DATE"), line(e, "SUMMARY")])).toEqual([
      ["20270630", "Passport expiry: Passport"],
      ["20261222", "3 questions to review"],
      ["20261224", "1 question to review"],
    ]);
    expect(now[1]).toEqual(expect.arrayContaining(["URL:http://app.test/tools/mistake-book", "TRIGGER:PT9H"]));

    env.clock.advanceDays(2); // the 23rd, and nobody has looked at those of yesterday
    const later = await entries(token);
    expect(later.slice(1).map((e) => [line(e, "DTSTART;VALUE=DATE"), line(e, "SUMMARY")])).toEqual([["20261223", "3 questions to review"], ["20261224", "1 question to review"]]);
    // The entry of a day stays the same one, so that a calendar doesn't show it twice.
    expect(line(later[2]!, "UID")).toBe(line(now[2]!, "UID"));
    expect(new Set([...now, ...later].map((e) => line(e, "UID"))).size).toBe(4);
    // Two children can have the same day in the calendars of one phone.
    const other = await env.login("other@example.com");
    await question(other.token, "2026-12-23");
    expect(line((await entries(other.token))[0]!, "UID")).not.toBe(line(later[1]!, "UID"));

    await env.ok("PATCH", "/v1/me", { token, json: { locale: "zh-Hans" } });
    expect((await entries(token)).map((e) => line(e, "SUMMARY"))).toEqual(expect.arrayContaining(["3 道题要复习"]));
  });

  it("still lists every question of its own for the app, and among those of the next days the missed ones", async () => {
    env = makeEnv();
    const { token } = await env.login("kid@example.com");
    const a = await question(token, "2026-12-22");
    const b = await question(token, "2026-12-24");
    await question(token, "2027-06-01");
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "018f3333-0000-7000-8000-000000000003", title: "Ticket", type: "receipt", reminders: [{ kind: "custom", title: "Pick up", dueDate: "2026-12-22", leadTimes: [{ days: 0 }], enabled: true }] } as never)) });
    const listed = async (query: string) => (await env.ok<ListedReminder[]>("GET", `/v1/reminders${query}`, { token })).map((r) => [r.kind, r.dueDate]);
    expect(await listed("")).toHaveLength(4);
    env.clock.advanceDays(3); // the 24th
    expect(await listed("?withinDays=60")).toEqual([["mistake_review", "2026-12-22"], ["mistake_review", "2026-12-24"]]);
    expect((await env.ok<ListedReminder[]>("GET", "/v1/reminders?withinDays=60", { token })).map((r) => r.documentId)).toEqual([a.id, b.id]);
  });
});
