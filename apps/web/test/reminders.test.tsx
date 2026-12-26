import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ListedReminder, ReminderSpec } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { addDays, isoDate } from "../src/lib/dates.ts";
import { leadChoices, leadText } from "../src/lib/reminders.ts";
import { createI18nValue } from "../src/i18n/index.tsx";
import { localConfig, renderApp, samplePdf } from "./helpers.tsx";
import { fakeServer, Refused, signedIn } from "./server.ts";

const inDays = (n: number) => isoDate(addDays(new Date(), n));
const own = (days: number, title?: string, more: Partial<ReminderSpec> = {}): ReminderSpec => ({ kind: "custom", ...(title ? { title } : {}), dueDate: inDays(days), leadTimes: [{ days: 1 }], enabled: true, ...more });

/** What the page hands to the browser as a file. */
const saved: { name: string; text: Promise<string> }[] = [];
beforeEach(() => {
  saved.length = 0;
  const blobs = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
    const url = `blob:${blobs.size}`;
    blobs.set(url, b as Blob);
    return url;
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.getAttribute("href") ?? "");
    if (blob) saved.push({ name: this.download, text: blob.text() });
  });
});
afterEach(() => void vi.restoreAllMocks());

async function library(papers: { title: string; reminders?: ReminderSpec[] }[]) {
  const store = new MemoryStore();
  const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (key: string) => key, docType: (type: string) => type } as never, seedSamples: false });
  await ds.init();
  const ids: string[] = [];
  for (const { title, reminders } of papers) {
    const doc = await ds.createDocument({ file: new Blob([samplePdf([title]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), fileName: "a.pdf", title, type: "contract", folderId: (await ds.listFolders())[0]!.id, pages: 1, fields: [], documentDate: null, source: { kind: "upload" } } as never);
    ids.push(doc.id);
    if (reminders) await ds.updateDocument(doc.id, { reminders });
  }
  return { store, ds, ids };
}
/** Questions of the mistake book, each a document of its own; `days`: when it is their turn. */
async function questions(ds: LocalDataSource, days: readonly number[]) {
  for (const [i, n] of days.entries()) {
    const fields = [{ key: "subject", value: "Math", confidence: 1, confirmed: true }, { key: "nextReviewDate", value: inDays(n), confidence: 1, confirmed: true }];
    const reminders = [{ kind: "mistake_review", fieldKey: "nextReviewDate", dueDate: inDays(n), leadTimes: [{ days: 0 }], enabled: true }];
    await ds.createDocument({ file: new Blob([samplePdf(["7 x 8"]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), fileName: "q.pdf", title: `Math ${i + 1}`, type: "mistake", folderId: (await ds.listFolders())[0]!.id, pages: 1, fields, reminders, documentDate: null, source: { kind: "upload" } } as never);
  }
}
const part = (name: RegExp) => screen.getByRole("region", { name });
const titles = (name: RegExp) => within(part(name)).getAllByRole("link").map((a) => a.textContent);

describe("the page with all reminders, in a browser alone", () => {
  it("lists what comes soon, what comes later and what is over, each with its document", async () => {
    const { store, ids } = await library([
      { title: "Office lease", reminders: [own(45, "Compare prices"), own(12), own(-3, "Send the photos")] },
      { title: "Internet contract", reminders: [own(5, "Cancel it"), own(0, "Call them")] },
    ]);
    renderApp("/reminders", { store });
    await screen.findByRole("heading", { name: "Reminders" });
    await screen.findByText("Cancel it");
    expect(titles(/^Next 30 days/)).toEqual([expect.stringContaining("Call them"), expect.stringContaining("Cancel it"), expect.stringContaining("Custom reminder")]);
    expect(titles(/^Later/)).toEqual([expect.stringContaining("Compare prices")]);
    expect(titles(/^Passed/)).toEqual([expect.stringContaining("Send the photos")]);
    expect(within(part(/^Later/)).getByText("Office lease")).toBeTruthy();
    expect(within(part(/^Later/)).getByText("1 day before")).toBeTruthy();
    // To the document, with that reminder open.
    const { reminders } = await new LocalDataSource({ store, locale: "en", labels: {} as never, seedSamples: false }).getDocument(ids[1]!);
    expect(within(part(/^Next/)).getByRole("link", { name: /Cancel it/ }).getAttribute("href")).toBe(`/d/${ids[1]}?reminder=${reminders.find((r) => r.title === "Cancel it")!.id}`);
    // What is over goes into no calendar.
    expect(within(part(/^Passed/)).queryByRole("button")).toBeNull();
  });

  it("puts one of them, or all that are to come, into the calendar that rings", async () => {
    const user = userEvent.setup();
    const { store } = await library([{ title: "Office lease", reminders: [own(45, "Compare prices"), own(12), own(-3, "Send the photos")] }]);
    renderApp("/reminders", { store });
    await user.click(await screen.findByRole("button", { name: "Add to calendar: Compare prices" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe("Compare prices.ics");
    const one = await saved[0]!.text;
    expect(one).toContain("SUMMARY:Compare prices\r\n");
    expect(one).toContain("DESCRIPTION:From the document “Office lease”\r\n");
    expect(one).toContain(`DTSTART;VALUE=DATE:${inDays(45).replace(/-/g, "")}\r\n`);
    await user.click(screen.getByRole("button", { name: "Add all to calendar" }));
    await waitFor(() => expect(saved).toHaveLength(2));
    const all = await saved[1]!.text;
    expect([...all.matchAll(/SUMMARY:(.*)\r\n/g)].map((m) => m[1])).toEqual(["Custom reminder: Office lease", "Compare prices"]);
  });

  it("starts a new one with the document it is about", async () => {
    const user = userEvent.setup();
    const { store } = await library([{ title: "Office lease", reminders: [own(45, "Compare prices")] }, { title: "Internet contract" }]);
    renderApp("/reminders", { store });
    await user.click(await screen.findByRole("button", { name: "Add a reminder" }));
    const dialog = await screen.findByRole("dialog", { name: "Which document is it about?" });
    await within(dialog).findByText("Office lease");
    await user.type(within(dialog).getByRole("searchbox"), "inter");
    expect(within(dialog).queryByText("Office lease")).toBeNull();
    await user.click(within(dialog).getByRole("link", { name: /Internet contract/ }));
    // The panel of that document, with the form open.
    expect(await screen.findByRole("form", { name: "New reminder" })).toBeTruthy();
  });

  it("says what belongs here while there is nothing", async () => {
    const { store } = await library([]);
    renderApp("/reminders", { store });
    expect(await screen.findByText("Nothing to remember yet")).toBeTruthy();
    // Without a document there is nothing a reminder could belong to.
    expect(screen.queryByRole("button", { name: "Add a reminder" })).toBeNull();
  });

  it("is reached from the start page, which names the next ones only", async () => {
    const user = userEvent.setup();
    const { store } = await library([{ title: "Office lease", reminders: [own(20, "Compare prices"), own(-3, "Send the photos")] }]);
    renderApp("/", { store });
    const card = await screen.findByRole("region", { name: /^Coming up/ });
    expect(within(card).getByRole("link", { name: /Compare prices/ })).toBeTruthy();
    expect(within(card).queryByText(/Send the photos/)).toBeNull();
    await user.click(within(card).getByRole("link", { name: "See all" }));
    expect(await screen.findByRole("heading", { name: "Reminders" })).toBeTruthy();
  });
});

describe("questions of the mistake book", () => {
  /** Five wait today, two of them since a while and one as a note on its paper; one comes in three days, one after the next thirty. */
  async function book() {
    const { store, ds, ids } = await library([{ title: "Office lease", reminders: [own(5, "Cancel it")] }]);
    await questions(ds, [0, 0, -2, -9, 3, 40]);
    await ds.createMistake({ documentId: ids[0]!, page: 1, box: [0, 0, 1, 1], subject: "math", nextReviewDate: inDays(-1) });
    await ds.createMistake({ documentId: ids[0]!, page: 1, box: [0, 0, 1, 1], subject: "math", nextReviewDate: null, status: "mastered" });
    return store;
  }

  it("are one line a day that opens the book, and what was missed is for today", async () => {
    renderApp("/reminders", { store: await book() });
    await screen.findByText("Cancel it");
    const line = (name: RegExp) => within(part(name)).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]);
    expect(line(/^Next 30 days/)).toEqual([["Mistake review", "/tools/mistake-book"], ["Mistake review", "/tools/mistake-book"], ["Cancel it", expect.stringMatching(/^\/d\//)]]);
    expect(within(part(/^Next 30 days/)).getAllByText(/^\d questions?$/).map((e) => e.textContent)).toEqual(["5 questions", "1 question"]);
    expect(line(/^Later/)).toEqual([["Mistake review", "/tools/mistake-book"]]);
    // Nothing of it is over, whenever it should have been.
    expect(screen.queryByRole("region", { name: /^Passed/ })).toBeNull();
  });

  it("go into the calendar as one entry a day", async () => {
    const user = userEvent.setup();
    renderApp("/reminders", { store: await book() });
    await user.click(await screen.findByRole("button", { name: "Add all to calendar" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    const all = await saved[0]!.text;
    const day = (n: number) => inDays(n).replace(/-/g, "");
    expect([...all.matchAll(/DTSTART;VALUE=DATE:(\d+)|SUMMARY:(.*)\r\n/g)].map((m) => m[1] ?? m[2])).toEqual([day(0), "Mistake review: 5 questions", day(3), "Mistake review: 1 question", day(5), "Cancel it", day(40), "Mistake review: 1 question"]);
    expect(all).toContain(`URL:${location.origin}/tools/mistake-book\r\n`);
    await user.click(screen.getAllByRole("button", { name: "Add to calendar: Mistake review" })[1]!);
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]!.name).toBe("Mistake review- 1 question.ics");
    expect(await saved[1]!.text).toContain(`UID:mistakes-${inDays(3)}@`);
  });

  it("are one line on the start page: the next ones", async () => {
    renderApp("/", { store: await book() });
    const card = await screen.findByRole("region", { name: /^Coming up/ });
    const lines = within(card).getAllByRole("listitem").map((li) => li.textContent);
    expect(lines).toEqual([expect.stringMatching(/^Mistake review5 questions · .*today$/), expect.stringContaining("Cancel it")]);
    expect(within(card).getByRole("link", { name: "Mistake review" }).getAttribute("href")).toBe("/tools/mistake-book");
  });

  it("don't stand among the papers that expire", async () => {
    renderApp("/documents?expiring=1", { store: await book() });
    expect(await screen.findByRole("button", { name: /^Office lease/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Math/ })).toBeNull();
  });
});

describe("the page with all reminders, with a server", () => {
  const listed = (id: string, days: number, title: string, more: Partial<ListedReminder> = {}): ListedReminder => ({ id, documentId: "doc-1", kind: "custom", title, dueDate: inDays(days), leadTimes: [{ days: 1 }], enabled: true, nextFireAt: null, documentTitle: "Office lease", documentType: "contract", ...more });
  const open = (server: ReturnType<typeof fakeServer>) => render(<App initialEntries={["/reminders"]} config={localConfig} locale="en" messages={enMessages} initialPrefs={{ onboarded: true }} initialSession={signedIn} fetchImpl={server.fetchImpl} />);

  it("switches one off, and says so when that did not work", async () => {
    const user = userEvent.setup();
    let fails = false;
    const list = [listed("r1", 5, "Compare prices")];
    const server = fakeServer({
      "GET /v1/reminders": () => list,
      "PATCH /v1/reminders/r1": ({ body }) => {
        if (fails) throw new Refused(500, "internal");
        list[0] = { ...list[0]!, enabled: (body as { enabled: boolean }).enabled };
        return list[0];
      },
    });
    open(server);
    const toggle = await screen.findByRole("switch", { name: /^Compare prices/ });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(toggle);
    await waitFor(() => expect(screen.getByRole("switch", { name: /^Compare prices/ }).getAttribute("aria-checked")).toBe("false"));
    expect(server.of("PATCH /v1/reminders/r1").map((c) => c.body)).toEqual([{ enabled: false }]);
    fails = true;
    await user.click(screen.getByRole("switch", { name: /^Compare prices/ }));
    await waitFor(() => expect(screen.getByRole("switch", { name: /^Compare prices/ }).getAttribute("aria-checked")).toBe("false"));
    expect(server.of("PATCH /v1/reminders/r1")).toHaveLength(2);
  });

  it("counts the questions whose reminder is on, and has no switch for all of them", async () => {
    const q = (id: string, days: number, enabled = true) => listed(id, days, "Math", { documentId: id, kind: "mistake_review", fieldKey: "nextReviewDate", documentTitle: "Math", documentType: "mistake", leadTimes: [{ days: 0 }], enabled });
    const server = fakeServer({ "GET /v1/reminders": [listed("r1", 5, "Compare prices"), q("q1", 0), q("q2", -4), q("q3", 0, false)], "GET /v1/mistakes": [] });
    open(server);
    expect((await screen.findByRole("link", { name: "Mistake review" })).getAttribute("href")).toBe("/tools/mistake-book");
    expect(screen.getByText("2 questions")).toBeTruthy();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.queryByRole("region", { name: /^Passed/ })).toBeNull();
  });

  it("offers the address of the feed to the calendar, and with it what to keep to oneself", async () => {
    const server = fakeServer({ "GET /v1/reminders": [listed("r1", 5, "Compare prices")], "GET /v1/reminders.ics": () => new Response("BEGIN:VCALENDAR", { headers: { "X-Feed-Url": "https://docs.example.org/v1/reminders.ics?feed=abc" } }) });
    open(server);
    const subscribe = await screen.findByRole("link", { name: "Subscribe" });
    expect(subscribe.getAttribute("href")).toBe("webcal://docs.example.org/v1/reminders.ics?feed=abc");
    expect(screen.getByText(/keep it to yourself/)).toBeTruthy();
    // Here a switch says whether it rings; the calendar has all of them already.
    expect(screen.queryByRole("button", { name: /^Add to calendar/ })).toBeNull();
  });
});

describe("how long before", () => {
  it("reads as somebody would say it", () => {
    const i18n = createI18nValue("en", enMessages);
    expect(leadText([{ months: 6 }, { months: 9 }], i18n)).toBe("9 and 6 months before");
    expect(leadText([{ days: 1 }, { days: 30 }, { days: 7 }], i18n)).toBe("30, 7 and 1 day before");
    expect(leadText([{ days: 0 }, { days: 1 }], i18n)).toBe("1 day before, on the day");
    expect(leadText([], i18n)).toBe("");
  });

  it("offers months only for papers that take months, and what was chosen before", () => {
    expect(leadChoices("custom", []).at(-1)).toEqual({ days: 60 });
    expect(leadChoices("passport_expiry", []).filter((l) => l.months).map((l) => l.months)).toEqual([3, 6, 9]);
    expect(leadChoices("custom", [{ days: 45 }])).toContainEqual({ days: 45 });
  });
});
