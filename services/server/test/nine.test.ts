import { afterEach, describe, expect, it } from "vitest";
import type { Reminder } from "@freedomscan/schema";
import { fireReminders, mistakeDigests } from "../src/jobs/index.ts";
import { atHour, dayIn, isTimeZone } from "../src/util/time.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** Nine o'clock where the user is, not where the server stands (in these tests: in Greenwich). */

let env: TestEnv;
afterEach(() => env?.close());

describe("the clock on the wall", () => {
  it("knows nine in the morning everywhere, in summer and in winter", () => {
    const nine = (day: string, zone: string) => atHour(day, 9, zone).toISOString();
    expect(nine("2027-01-05", "Asia/Taipei")).toBe("2027-01-05T01:00:00.000Z");
    expect(nine("2027-01-05", "America/New_York")).toBe("2027-01-05T14:00:00.000Z");
    expect(nine("2027-07-05", "America/New_York")).toBe("2027-07-05T13:00:00.000Z");
    // The very days on which the clocks are changed, a few hours before nine.
    expect(nine("2027-03-14", "America/New_York")).toBe("2027-03-14T13:00:00.000Z");
    expect(nine("2027-11-07", "America/New_York")).toBe("2027-11-07T14:00:00.000Z");
    expect(nine("2027-03-28", "Europe/Berlin")).toBe("2027-03-28T07:00:00.000Z");
    // Not whole hours, half an hour of summer time, and the first place on earth to see the morning.
    expect(nine("2027-01-05", "Asia/Kolkata")).toBe("2027-01-05T03:30:00.000Z");
    expect(nine("2027-04-04", "Australia/Lord_Howe")).toBe("2027-04-03T22:30:00.000Z");
    expect(nine("2027-01-05", "Pacific/Kiritimati")).toBe("2027-01-04T19:00:00.000Z");
    expect(nine("2027-01-05", "UTC")).toBe("2027-01-05T09:00:00.000Z");
  });

  it("knows which day it is there", () => {
    const at = new Date("2026-12-31T16:30:00.000Z");
    expect(["Asia/Taipei", "UTC", "America/New_York", "Pacific/Kiritimati"].map((z) => dayIn(z, at))).toEqual(["2027-01-01", "2026-12-31", "2026-12-31", "2027-01-01"]);
    expect(dayIn("Asia/Taipei", new Date("2026-12-31T15:59:59.999Z"))).toBe("2026-12-31");
  });

  it("tells a time zone from a word", () => {
    expect(["Asia/Taipei", "America/Argentina/Buenos_Aires", "UTC"].every(isTimeZone)).toBe(true);
    expect(["", "Taipei", "Mars/Olympus", "Asia/Taipei; DROP TABLE accounts"].some(isTimeZone)).toBe(false);
  });
});

/** Two people of one family. */
async function family(): Promise<{ mum: { token: string; accountId: string }; kid: { token: string; accountId: string } }> {
  const mum = await env.login("mum@example.com");
  const kid = await env.login("kid@example.com");
  env.deps.db.run("UPDATE accounts SET plan = 'family' WHERE id = ?", mum.accountId);
  await env.ok("POST", "/v1/family", { token: mum.token });
  const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: mum.token, json: { emailOrPhone: "kid@example.com", role: "viewer" } });
  await env.ok("POST", "/v1/family/join", { token: kid.token, json: { inviteToken: new URL(inviteUrl).searchParams.get("invite") } });
  return { mum, kid };
}

/** Two reminders of a document: a day before and on the day. */
async function lease(token: string, dueDate: string, assignees?: string[]): Promise<Reminder> {
  const reminders = [{ kind: "custom", title: "Move out", dueDate, leadTimes: [{ days: 1 }, { days: 0 }], enabled: true, ...(assignees ? { assignees } : {}) }];
  await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "01JNINE000000000000000000A", title: "Lease", reminders } as never)) });
  return (await env.ok<Reminder[]>("GET", "/v1/reminders", { token }))[0]!;
}
const nextOf = async (token: string) => (await env.ok<Reminder[]>("GET", "/v1/reminders", { token }))[0]!.nextFireAt;
const zone = (token: string, timeZone: string) => env.ok("PATCH", "/v1/me", { token, json: { timeZone } });
const rung = (accountId?: string) =>
  env.deps.db.all<{ account_id: string; created_at: string }>("SELECT account_id, created_at FROM notifications WHERE kind = 'reminder_due' ORDER BY created_at, account_id").filter((n) => !accountId || n.account_id === accountId).map((n) => n.created_at);
/** Lets the time pass in steps of a quarter of an hour, with the job that runs all the time. */
function until(moment: string): void {
  while (env.clock.ms < Date.parse(moment)) {
    env.clock.ms = Math.min(env.clock.ms + 15 * 60_000, Date.parse(moment));
    fireReminders(env.deps);
  }
}

describe("reminders at nine in the morning", () => {
  it("asks for the time zone of an account, and takes only one that exists", async () => {
    env = makeEnv();
    const { token } = await env.login("dana@example.com");
    // null, not missing: a client learns from it that this server wants to know.
    expect((await env.ok("GET", "/v1/me", { token })).account.timeZone).toBeNull();
    expect((await zone(token, "Asia/Taipei")).account.timeZone).toBe("Asia/Taipei");
    await env.ok("PATCH", "/v1/me", { token, json: { timeZone: "Mars/Olympus" }, status: 400 });
    await env.ok("PATCH", "/v1/me", { token, json: { displayName: "Dana" } });
    expect((await env.ok("GET", "/v1/me", { token })).account).toMatchObject({ displayName: "Dana", timeZone: "Asia/Taipei" });
  });

  it("come at nine where the account is; without a time zone at nine where the server is", async () => {
    env = makeEnv({ env: { TZ: "Europe/Berlin" } });
    const { token } = await env.login("dana@example.com");
    expect((await lease(token, "2026-12-24")).nextFireAt).toBe("2026-12-23T08:00:00.000Z");
    await zone(token, "Asia/Taipei");
    expect(await nextOf(token)).toBe("2026-12-23T01:00:00.000Z");
    // The clocks change between the day before and the day itself.
    await zone(token, "America/New_York");
    const [r] = await env.ok<Reminder[]>("GET", "/v1/reminders", { token });
    await env.ok("PATCH", `/v1/reminders/${r!.id}`, { token, json: { dueDate: "2027-03-14" } });
    expect(await nextOf(token)).toBe("2027-03-13T14:00:00.000Z");
    until("2027-03-15T00:00:00.000Z");
    expect(rung()).toEqual(["2027-03-13T14:00:00.000Z", "2027-03-14T13:00:00.000Z"]);
    expect(await nextOf(token)).toBeNull();
  });

  it("lose nothing and ring once when somebody's clock changes", async () => {
    env = makeEnv(); // 2026-12-21, 10:00
    const { token } = await env.login("dana@example.com");
    await lease(token, "2026-12-23");
    until("2026-12-22T04:00:00.000Z"); // noon in Taipei; nine in the server's clock is still to come
    expect(rung()).toEqual([]);
    await zone(token, "Asia/Taipei");
    until("2026-12-22T04:15:00.000Z"); // that of the morning comes at once
    expect(rung()).toEqual(["2026-12-22T04:15:00.000Z"]);
    // Off to New York, where nine o'clock of the same day is still ahead: they have heard of it.
    await zone(token, "America/New_York");
    until("2026-12-23T13:45:00.000Z");
    expect(rung()).toHaveLength(1);
    until("2026-12-24T14:00:00.000Z");
    expect(rung()).toEqual(["2026-12-22T04:15:00.000Z", "2026-12-23T14:00:00.000Z"]);
  });

  it("come to each of a family when it is nine there", async () => {
    env = makeEnv();
    const { mum, kid } = await family();
    await zone(mum.token, "Asia/Taipei");
    await zone(kid.token, "America/Toronto");
    expect((await lease(mum.token, "2026-12-23", [kid.accountId])).nextFireAt).toBe("2026-12-22T01:00:00.000Z");
    until("2026-12-24T00:00:00.000Z");
    expect(rung(mum.accountId)).toEqual(["2026-12-22T01:00:00.000Z", "2026-12-23T01:00:00.000Z"]);
    expect(rung(kid.accountId)).toEqual(["2026-12-22T14:00:00.000Z", "2026-12-23T14:00:00.000Z"]);
  });
});

describe("the day it is there", () => {
  it("counts for mistakes: what is due, the next look at one, and one line at nine", async () => {
    env = makeEnv();
    const { token, accountId } = await env.login("kid@example.com");
    await zone(token, "Asia/Taipei");
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), undefined, {}, "Exam.pdf") });
    env.clock.ms = Date.parse("2026-12-21T17:00:00.000Z"); // one in the morning of the 22nd
    const m = await env.ok("POST", "/v1/mistakes", { token, json: { documentId: doc.id, page: 1, box: [0, 0, 1, 1], subject: "maths" } });
    expect(m.nextReviewDate).toBe("2026-12-23");

    const lines = () => env.deps.db.all<{ created_at: string }>("SELECT created_at FROM notifications WHERE account_id = ? AND kind = 'mistake_review'", accountId).map((n) => n.created_at);
    env.clock.ms = Date.parse("2026-12-22T15:59:00.000Z");
    expect(await env.ok("GET", "/v1/mistakes?due=true", { token })).toHaveLength(0);
    env.clock.ms = Date.parse("2026-12-22T16:01:00.000Z"); // the 23rd there, the night before nine
    expect(await env.ok("GET", "/v1/mistakes?due=true", { token })).toHaveLength(1);
    mistakeDigests(env.deps);
    expect(lines()).toEqual([]);
    env.clock.ms = Date.parse("2026-12-23T01:00:00.000Z");
    mistakeDigests(env.deps);
    mistakeDigests(env.deps);
    expect(lines()).toEqual(["2026-12-23T01:00:00.000Z"]);

    env.clock.ms = Date.parse("2026-12-23T16:30:00.000Z"); // the 24th
    expect((await env.ok("POST", `/v1/mistakes/${m.id}/review`, { token, json: { outcome: "good" } })).nextReviewDate).toBe("2026-12-27");
  });

  it("counts for the dates of a document: today is not over yet", async () => {
    env = makeEnv({ env: { TZ: "Asia/Taipei" } });
    const { token } = await env.login("dana@example.com");
    await zone(token, "America/Los_Angeles");
    env.clock.ms = Date.parse("2026-12-22T02:00:00.000Z"); // the 21st, six in the evening
    const meta = metaFor({ id: "01JNINE000000000000000000B", title: "Ticket", type: "receipt", fields: [{ key: "returnBy", value: "2026-12-21", confidence: 0.99, confirmed: true }] } as never);
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), meta) });
    expect((await env.ok<Reminder[]>("GET", "/v1/reminders", { token })).map((r) => r.dueDate)).toEqual(["2026-12-21"]);
  });
});

describe("somebody who left the family", () => {
  it("hears nothing more about its papers", async () => {
    env = makeEnv();
    const { mum, kid } = await family();
    await lease(mum.token, "2026-12-23", [kid.accountId]);
    until("2026-12-22T23:00:00.000Z");
    expect(rung(kid.accountId)).toHaveLength(1);
    await env.ok("DELETE", `/v1/family/members/${kid.accountId}`, { token: mum.token });
    until("2026-12-24T23:00:00.000Z");
    expect(rung(kid.accountId)).toHaveLength(1);
    expect(rung(mum.accountId)).toHaveLength(2);
  });
});
