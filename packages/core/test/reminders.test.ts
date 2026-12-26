import { describe, expect, it } from "vitest";
import type { Field, ReminderSpec } from "@freedomscan/schema";
import { calendarFile, matchReminders, remindersAfter } from "../src/index.ts";
import { utf8Length } from "../src/util/text.ts";

const now = new Date("2026-12-16T10:00:00+08:00");
const opts = { now, utcOffsetMinutes: 480 };
const f = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 0.95 });
const own = (title: string | undefined, dueDate: string, more: Partial<ReminderSpec> = {}): ReminderSpec => ({ kind: "custom", ...(title ? { title } : {}), dueDate, leadTimes: [{ days: 1 }], enabled: true, ...more });
const passport = (expiryDate: string | null, reminders: ReminderSpec[] = []) => ({ type: "passport" as const, fields: [f("name", "ANNA WANG"), f("expiryDate", expiryDate)], documentDate: null, reminders });

describe("remindersAfter", () => {
  it("moves the reminder of a date with the date, and keeps what was set on it", () => {
    const before = passport("2031-05-31", [{ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-31", leadTimes: [{ months: 3 }], enabled: false }, own("Photos first", "2030-01-05")]);
    const [expiry, mine, ...more] = remindersAfter(before, passport("2032-05-31"), opts);
    expect(expiry).toMatchObject({ kind: "passport_expiry", dueDate: "2032-05-31", leadTimes: [{ months: 3 }], enabled: false });
    expect(mine).toEqual(before.reminders[1]);
    expect(more).toEqual([]);
  });

  it("drops it with the date, and makes one for a date that was missing", () => {
    const before = passport("2031-05-31", [{ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-31", leadTimes: [{ months: 9 }], enabled: true }, own(undefined, "2027-01-05")]);
    expect(remindersAfter(before, passport(null), opts)).toEqual([before.reminders[1]]);
    expect(remindersAfter(passport(null, [before.reminders[1]!]), passport("2031-05-31"), opts).map((r) => [r.kind, r.dueDate])).toEqual([["passport_expiry", "2031-05-31"], ["custom", "2027-01-05"]]);
  });

  it("keeps a reminder whose day is over while its date stays", () => {
    const passed = passport("2026-11-30", [{ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2026-11-30", leadTimes: [{ days: 7 }], enabled: true }]);
    expect(remindersAfter(passed, { ...passed, fields: [...passed.fields, f("sex", "F")] }, opts)).toEqual(passed.reminders);
    // Another kind of paper: its dates mean something else.
    expect(remindersAfter(passed, { ...passed, type: "receipt" }, opts)).toEqual([]);
  });

  it("takes a new list, but no other day for a date that stands on the paper", () => {
    const before = passport("2031-05-31", [{ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-31", leadTimes: [{ months: 9 }, { months: 6 }], enabled: true }, own("Photos first", "2027-01-05")]);
    const wanted: ReminderSpec[] = [{ ...before.reminders[0]!, dueDate: "2029-01-01", leadTimes: [{ months: 1 }] }, own("Photos first", "2027-02-05"), own(undefined, "2027-02-05")];
    expect(remindersAfter(before, before, { ...opts, wanted })).toEqual([{ ...before.reminders[0]!, leadTimes: [{ months: 1 }] }, wanted[1], wanted[2]]);
    // One that comes from the paper cannot be thrown away, only switched off.
    expect(remindersAfter(before, before, { ...opts, wanted: [] })).toEqual([before.reminders[0]]);
  });
});

describe("matchReminders", () => {
  const had = [
    { id: "a", kind: "passport_expiry", fieldKey: "expiryDate", title: "Passport", dueDate: "2031-05-31" },
    { id: "b", kind: "custom", title: "Photos first", dueDate: "2027-01-05" },
    { id: "c", kind: "custom", title: "Passport", dueDate: "2027-01-05" },
    { id: "d", kind: "custom", title: "Call the office", dueDate: "2027-03-01" },
  ];
  const ids = (specs: ReminderSpec[], title = "Passport") => matchReminders(specs, had, title).map((r) => r?.id);

  it("knows each of several own ones again, in any order", () => {
    expect(ids([own("Call the office", "2027-03-01"), own(undefined, "2027-01-05"), own("Photos first", "2027-01-05"), { kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2031-05-31", leadTimes: [], enabled: true }])).toEqual(["d", "c", "b", "a"]);
  });

  it("follows other words, another day, and a new one", () => {
    expect(ids([own("Photos first", "2027-01-09"), own("Call Ms. Lin", "2027-03-01"), own(undefined, "2027-01-05"), own("Pack", "2027-06-01")])).toEqual(["b", "d", "c", undefined]);
    expect(ids([{ kind: "passport_expiry", fieldKey: "expiryDate", dueDate: "2032-05-31", leadTimes: [], enabled: true }])).toEqual(["a"]);
  });
});

describe("calendarFile", () => {
  const file = (days: Parameters<typeof calendarFile>[0], name?: string) => calendarFile(days, { now, host: "example.org", ...(name ? { name } : {}) });

  it("writes a whole day that rings at nine, months counted by the calendar", () => {
    const text = file([{ id: "a", day: "2027-03-31", title: "Contract ends", leadTimes: [{ months: 1 }, { days: 1 }, { days: 0 }], url: "https://example.org/d/1" }]);
    expect(text).toContain("UID:a@example.org\r\nDTSTAMP:20261216T020000Z\r\nDTSTART;VALUE=DATE:20270331\r\nDTEND;VALUE=DATE:20270401\r\nSUMMARY:Contract ends\r\nURL:https://example.org/d/1\r\n");
    // A month before the 31st of March is the 28th of February: 31 days, at nine.
    expect([...text.matchAll(/TRIGGER:(.*)\r\n/g)].map((m) => m[1])).toEqual(["-P30DT15H", "-PT15H", "PT9H"]);
    expect(text).not.toContain("X-WR-CALNAME");
  });

  it("escapes what has a meaning in such a file, and folds long lines between characters", () => {
    const title = "續約前，先向三家保險公司各要一份報價，再和現在的保單比較保障範圍; then decide, please";
    const text = file([{ id: "a", day: "2027-01-05", title, note: "Two\nlines" }], "Freedomscan");
    expect(text).toContain("X-WR-CALNAME:Freedomscan\r\n");
    expect(text).toContain("DESCRIPTION:Two\\nlines\r\n");
    for (const line of text.split("\r\n")) expect(utf8Length(line), line).toBeLessThanOrEqual(75);
    expect(text.replace(/\r\n /g, "")).toContain("保障範圍\\; then decide\\, please\r\n");
  });
});
