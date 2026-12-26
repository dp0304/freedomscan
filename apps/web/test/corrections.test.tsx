import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import type { DocumentDetail, DocumentType, Field } from "@freedomscan/schema";
import { ToastProvider } from "@freedomscan/ui";
import { ServicesProvider } from "../src/app/services.tsx";
import { useData } from "../src/data/hooks.ts";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { InfoPanel } from "../src/features/document/InfoPanel.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, samplePdf } from "./helpers.tsx";

function Harness({ id, remind }: { id: string; remind: string | null }) {
  const doc = useData((ds) => ds.getDocument(id), [id]);
  const [lit, setLit] = useState<string | null>(null);
  return doc.data ? (
    <>
      <InfoPanel doc={doc.data} remind={remind} activeField={lit} onSelectField={(f) => setLit(f?.key ?? null)} />
      <output>{lit ?? "nothing lit"}</output>
    </>
  ) : null;
}

// (new browsers say with a promise when they have scrolled: an effect must not hand it to React)
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never;
});

type Paper = { type: DocumentType; title?: string; fields: Field[]; documentDate?: string | null; pages?: string[] };
const receipt: Paper = {
  type: "receipt",
  fields: [
    { key: "vendor", value: "Costco", confidence: 0.98, page: 1 },
    { key: "date", value: "2026-12-14", confidence: 0.96, page: 1 },
    { key: "total", value: 88.2, currency: "USD", confidence: 0.6, needsReview: true, page: 1, box: [0.5, 0.6, 0.8, 0.65] },
    { key: "tax", value: 6.4, currency: "USD", confidence: 0.95, page: 1 },
  ],
  documentDate: "2026-12-14",
  pages: ["COSTCO 12/14/2026", "TOTAL $83.20", "TAX $6.40"],
};
const passport: Paper = {
  type: "passport",
  fields: [
    { key: "name", value: "ANNA WANG", confidence: 0.97, page: 1 },
    { key: "passportNumber", value: "X1234567", confidence: 0.97, page: 1 },
    { key: "nationality", value: "USA", confidence: 0.97, page: 1 },
    { key: "sex", value: "M", confidence: 0.97, page: 1 },
  ],
  pages: ["PASSPORT", "Date of issue 02 MAY 2021", "Date of expiry 02 MAY 2031"],
};

async function setup(paper: Paper, remind: string | null = null) {
  const ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: { folderKey: (key: string) => key, docType: (type: string) => type } as never, seedSamples: false });
  await ds.init();
  const lines = paper.pages ?? [paper.type];
  const { id } = await ds.createDocument({
    file: new Blob([samplePdf(lines) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
    fileName: "paper.pdf",
    title: paper.title ?? "My paper",
    type: paper.type,
    folderId: (await ds.listFolders())[0]!.id,
    pages: 1,
    fields: paper.fields,
    documentDate: paper.documentDate ?? null,
    text: [{ page: 1, text: lines.join("\n") }],
    source: { kind: "upload" },
  } as never);
  render(
    <ServicesProvider config={localConfig} locale="en" messages={enMessages} dataSource={ds} initialPrefs={{ onboarded: true }}>
      <ToastProvider>
        <MemoryRouter>
          <Harness id={id} remind={remind} />
        </MemoryRouter>
      </ToastProvider>
    </ServicesProvider>,
  );
  await screen.findByText("Key facts");
  const now = () => ds.getDocument(id);
  const field = async (key: string) => (await now()).fields.find((f) => f.key === key);
  return { ds, id, user: userEvent.setup(), now, field };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const undo = async (user: ReturnType<typeof userEvent.setup>) => user.click((await screen.findAllByRole("button", { name: "Undo" })).at(-1)!);
const setDay = (name: string, day: string) => fireEvent.change(screen.getByLabelText(name, { selector: "input" }), { target: { value: day } });
const shape = (d: DocumentDetail) => d.reminders.map((r) => [r.kind, r.title, r.dueDate, r.leadTimes.map((l) => (l.months ? `${l.months}m` : `${l.days}d`)).join(" ")].join(" | "));

describe("correcting what was read", () => {
  it("writes the right value into the line, with the place on the page lit, and takes it back when asked", async () => {
    const { user, field, now } = await setup(receipt);
    await user.click(button("Edit: Total"));
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Total" });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("88.2");
    expect(screen.getByText("total", { selector: "output" })).toBeTruthy();
    await user.keyboard("83,20{Enter}");
    expect(await screen.findByText("Total changed")).toBeTruthy();
    expect(await field("total")).toEqual({ key: "total", value: 83.2, currency: "USD", confidence: 1, confirmed: true, page: 1, box: [0.5, 0.6, 0.8, 0.65] });
    expect((await now()).needsReview).toBe(false);
    // The light is out, and the cursor is where it came from.
    expect(screen.getByText("nothing lit")).toBeTruthy();
    expect(document.activeElement).toBe(button("Edit: Total"));
    expect(screen.getByText("$83.20")).toBeTruthy();
    await undo(user);
    await waitFor(async () => expect(await field("total")).toMatchObject({ value: 88.2, needsReview: true, confidence: 0.6 }));
    expect((await now()).needsReview).toBe(true);
  });

  it("says when an amount is no number, and Escape leaves everything as it was", async () => {
    const { user, field } = await setup(receipt);
    await user.click(button("Edit: Total"));
    await user.keyboard("a lot{Enter}");
    expect(screen.getByRole("alert").textContent).toBe("This is not a number. Write it like 1234.5.");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Total" })).toBeNull();
    expect((await field("total"))?.value).toBe(88.2);
  });

  it("keeps what was typed when somebody goes on to the next value", async () => {
    const { user, field } = await setup(receipt);
    await user.dblClick(screen.getByText("Costco"));
    await user.keyboard("Costco Taipei");
    await user.click(button("Edit: Tax"));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Tax" }).value).toBe("6.4");
    await waitFor(async () => expect(await field("vendor")).toMatchObject({ value: "Costco Taipei", confirmed: true }));
    // Keeping a value as it is says that it is right.
    await user.keyboard("{Enter}");
    await waitFor(async () => expect(await field("tax")).toMatchObject({ value: 6.4, confirmed: true }));
  });

  it("offers the other amounts that stand on the page", async () => {
    const { user, field } = await setup(receipt);
    await user.click(button("Edit: Total"));
    await user.click(await screen.findByRole("button", { name: "$83.20" }));
    await waitFor(async () => expect(await field("total")).toMatchObject({ value: 83.2, currency: "USD", page: 1 }));
    expect(await field("total")).not.toHaveProperty("box");
  });

  it("empties a value that is not there at all", async () => {
    const { user, field } = await setup(receipt);
    await user.click(button("Edit: Tax"));
    await user.clear(screen.getByRole("textbox", { name: "Tax" }));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Tax removed")).toBeTruthy();
    expect(await field("tax")).toMatchObject({ value: null, confirmed: true });
    // It can be added again, right there.
    expect(document.activeElement).toBe(button("Tax"));
  });

  it("has words for what is kept as a code, and takes another one", async () => {
    const { user, field } = await setup(passport);
    expect(screen.getByText("United States")).toBeTruthy();
    await user.click(button("Edit: Sex"));
    expect(screen.getByRole("radio", { name: "Male" }).getAttribute("aria-checked")).toBe("true");
    await user.keyboard("{ArrowRight}{Enter}");
    await waitFor(async () => expect((await field("sex"))?.value).not.toBe("M"));
    await user.click(button("Edit: Sex"));
    await user.click(button("Other…"));
    await user.clear(screen.getByRole("textbox", { name: "Sex" }));
    await user.keyboard("female{Enter}");
    await waitFor(async () => expect((await field("sex"))?.value).toBe("F"));
    await user.click(button("Edit: Nationality"));
    await user.clear(screen.getByRole("textbox", { name: "Nationality" }));
    await user.keyboard("Taiwan{Enter}");
    await waitFor(async () => expect((await field("nationality"))?.value).toBe("TWN"));
    expect(await screen.findByText("Taiwan")).toBeTruthy();
  });

  it("lets nobody write over a number they cannot see", async () => {
    const { user, field } = await setup(passport);
    expect(screen.queryByRole("button", { name: "Edit: Passport number" })).toBeNull();
    await user.click(button("Show: Passport number"));
    await user.click(button("Edit: Passport number"));
    await user.keyboard("X1234568{Enter}");
    await waitFor(async () => expect((await field("passportNumber"))?.value).toBe("X1234568"));
  });

  it("reads the values again when the kind of paper was wrong, and has the old ones back when asked", async () => {
    const taken: Paper = {
      type: "receipt",
      title: "2027-01-01 Receipt PG&E Energy 142.37",
      fields: [
        { key: "vendor", value: "PG&E Energy", confidence: 0.78, needsReview: true, page: 1 },
        { key: "date", value: "2027-01-01", confidence: 0.92, page: 1 },
        { key: "total", value: 142.37, currency: "USD", confidence: 0.85, page: 1 },
      ],
      documentDate: "2027-01-01",
      pages: ["PG&E Energy Statement", "Account No: 4410 2290 58-3", "Statement Date: 12/05/2026", "Amount Due: $142.37", "Due Date: 01/01/2031"],
    };
    const { user, now } = await setup(taken);
    const before = await now();
    await user.selectOptions(screen.getByRole("combobox", { name: "Document type" }), "bill");
    expect(await screen.findByText("Changed to Bill, and its values read again")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit: Due date" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit: Merchant" })).toBeNull();
    const bill = await now();
    expect(bill.type).toBe("bill");
    expect(bill.fields.map((f) => f.key)).toEqual(["institution", "accountNumber", "amountDue", "dueDate"]);
    expect(bill.title).toMatch(/PG&E Bill$/);
    expect(bill.reminders.map((r) => [r.kind, r.fieldKey, r.dueDate])).toEqual([["payment_due", "dueDate", "2031-01-01"]]);
    await undo(user);
    await waitFor(async () => expect((await now()).type).toBe("receipt"));
    expect(await now()).toMatchObject({ fields: before.fields, title: before.title, documentDate: before.documentDate, reminders: before.reminders });
  });

  it("adds what nobody found, and the reminder that comes with it", async () => {
    const { user, field, now } = await setup(passport);
    await user.click(button("Expiry date"));
    // Both days stand on the page; the later one is the one that ends something.
    await user.click(await screen.findByRole("button", { name: /May 2, 2031/ }));
    expect(await screen.findByText("Expiry date added")).toBeTruthy();
    expect(await field("expiryDate")).toMatchObject({ value: "2031-05-02", confidence: 1, confirmed: true, page: 1 });
    expect(shape(await now())).toEqual(["passport_expiry | My paper | 2031-05-02 | 9m 6m"]);
    await undo(user);
    await waitFor(async () => expect(await field("expiryDate")).toBeUndefined());
    expect((await now()).reminders).toEqual([]);
  });

  it("sets the day of the document, which it is sorted by", async () => {
    const { user, now } = await setup(passport);
    expect(screen.getByText("No date")).toBeTruthy();
    await user.click(button("Edit: Document date"));
    setDay("Document date", "2021-05-02");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Document date added")).toBeTruthy();
    expect((await now()).documentDate).toBe("2021-05-02");
    await undo(user);
    await waitFor(async () => expect((await now()).documentDate).toBeNull());
  });

  it("lets the day of the document follow the date that was corrected, and back", async () => {
    const { user, now } = await setup(receipt);
    await user.click(button("Edit: Date"));
    setDay("Date", "2026-12-04");
    await user.keyboard("{Enter}");
    await waitFor(async () => expect((await now()).documentDate).toBe("2026-12-04"));
    await undo(user);
    await waitFor(async () => expect((await now()).documentDate).toBe("2026-12-14"));
  });
});

describe("reminders of a document", () => {
  it("adds one's own, as many as somebody likes, changes them and takes a deleted one back", async () => {
    const { user, now } = await setup(passport);
    await user.click(button("Add a reminder"));
    await user.keyboard("Have photos taken");
    // The day that is still to come stands on the page.
    await user.click(await screen.findByRole("button", { name: /May 2, 2031/ }));
    await user.click(button("7 days"));
    await user.keyboard("{Tab}");
    await user.click(button("Add a reminder"));
    expect(await screen.findByText("Reminder added")).toBeTruthy();
    expect(shape(await now())).toEqual(["custom | Have photos taken | 2031-05-02 | 7d 1d 0d"]);

    // A second one, without words: then it is about the document.
    await user.click(button("Add a reminder"));
    setDay("Day", "2030-10-01");
    await user.click(button("Add a reminder"));
    await waitFor(async () => expect((await now()).reminders).toHaveLength(2));
    const [first] = (await now()).reminders;

    await user.click(await screen.findByRole("button", { name: /^Have photos taken/ }));
    setDay("Day", "2031-04-01");
    await user.click(button("Save"));
    await waitFor(async () => expect(shape(await now())).toContain("custom | Have photos taken | 2031-04-01 | 7d 1d 0d"));
    expect(shape(await now())).toContain("custom | My paper | 2030-10-01 | 1d 0d");
    // It is still the same one: an entry in somebody's calendar moves with it.
    expect((await now()).reminders.find((r) => r.title === "Have photos taken")?.id).toBe(first!.id);

    await user.click(await screen.findByRole("button", { name: /^Have photos taken/ }));
    await user.click(button("Delete"));
    await waitFor(async () => expect((await now()).reminders).toHaveLength(1));
    await undo(user);
    await waitFor(async () => expect(shape(await now())).toContain("custom | Have photos taken | 2031-04-01 | 7d 1d 0d"));
  });

  it("asks for a day, and for when to say so", async () => {
    const { user, now } = await setup(passport, "new");
    // (it can start with the form: from the list of all reminders)
    await user.click(button("Add a reminder"));
    expect(screen.getByRole("alert").textContent).toBe("Pick a day.");
    setDay("Day", "2030-10-01");
    await user.click(button("On the day"));
    await user.click(button("1 day"));
    await user.click(button("Add a reminder"));
    expect(screen.getByRole("alert").textContent).toBe("Pick at least one.");
    expect((await now()).reminders).toEqual([]);
  });

  it("leads to the date where a reminder comes from one", async () => {
    const { user, now, field } = await setup({ ...passport, fields: [...passport.fields, { key: "expiryDate", value: "2031-05-02", confidence: 0.97 }] });
    await user.click(button("Edit: Expiry date"));
    setDay("Expiry date", "2031-05-03");
    await user.keyboard("{Enter}");
    await waitFor(async () => expect(shape(await now())).toEqual(["passport_expiry | My paper | 2031-05-03 | 9m 6m"]));
    await user.click(await screen.findByRole("button", { name: /^Passport expiry/ }));
    const form = screen.getByRole("form", { name: "Edit reminder" });
    expect(within(form).queryByLabelText("Day")).toBeNull();
    expect(within(form).queryByRole("button", { name: "Delete" })).toBeNull();
    await user.click(within(form).getByRole("button", { name: "3 months" }));
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect(shape(await now())).toEqual(["passport_expiry | My paper | 2031-05-03 | 9m 6m 3m"]));
    await user.click(await screen.findByRole("button", { name: /^Passport expiry/ }));
    await user.click(button("Correct the date"));
    expect(document.activeElement).toBe(screen.getByLabelText("Expiry date", { selector: "input" }));
    expect((await field("expiryDate"))?.value).toBe("2031-05-03");
  });
});
