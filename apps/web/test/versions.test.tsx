import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Field } from "@freedomscan/schema";
import { ToastProvider } from "@freedomscan/ui";
import { ServicesProvider } from "../src/app/services.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { ToolLayout, ToolResult, type PdfSource } from "../src/features/tools/common.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, renderApp, samplePdf } from "./helpers.tsx";

const labels = { folderKey: (key: string) => key, docType: (type: string) => type };
const pdf = (lines: string[]) => new Blob([samplePdf(lines) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
const field = (key: string, value: string, box?: Field["box"]): Field => ({ key, value, confidence: 0.9, page: 1, ...(box ? { box } : {}) });

async function library() {
  const store = new MemoryStore();
  const ds = new LocalDataSource({ store, locale: "en", labels, seedSamples: false });
  const folderId = (await ds.listFolders()).find((f) => f.systemKey === "inbox")!.id;
  const doc = await ds.createDocument({
    file: pdf(["Alice Example", "SSN 111-22-3333", "Card 4111 1111"]),
    fileName: "letter.pdf",
    title: "Letter",
    type: "other",
    folderId,
    pages: 1,
    source: { kind: "upload" },
    documentDate: "1988-03-05",
    text: [{ page: 1, text: "Alice Example SSN 111-22-3333 Card 4111 1111 born 5 March 1988" }],
    fields: [field("sender", "Alice Example", [0.1, 0.1, 0.4, 0.12]), field("idNumber", "111-22-3333", [0.1, 0.2, 0.4, 0.22]), field("card", "4111 1111"), field("birthDate", "1988-03-05"), field("subject", "A letter")],
  });
  return { store, ds, doc };
}

describe("what a tool made of a stored document", () => {
  const result = (ds: LocalDataSource, of: PdfSource | undefined, blackedOut?: (page: number, box: readonly number[]) => boolean) =>
    render(
      <ServicesProvider config={localConfig} locale="en" messages={enMessages} dataSource={ds} initialPrefs={{ onboarded: true }}>
        <ToastProvider label="Notifications" dismissLabel="Dismiss">
          <MemoryRouter>
            <ToolLayout id="redact">
              <ToolResult outputs={[{ name: "Letter.pdf", bytes: samplePdf(["Alice Example"]), mime: "application/pdf", pages: 1 }]} {...(of ? { of } : {})} {...(blackedOut ? { blackedOut } : {})} />
            </ToolLayout>
          </MemoryRouter>
        </ToastProvider>
      </ServicesProvider>,
    );
  const source = (id: string, version = 1): PdfSource => ({ name: "Letter", bytes: new Uint8Array(), pages: 1, documentId: id, version });

  it("becomes its next version, and what was blacked out is nowhere else either", async () => {
    const user = userEvent.setup();
    const { ds, doc } = await library();
    result(ds, source(doc.id), (page, box) => page === 1 && box[1]! > 0.15);
    await user.click(await screen.findByRole("button", { name: "Save as a new version" }));
    expect(await screen.findByText("Saved. The version before is still there.")).toBeTruthy();
    const now = await ds.getDocument(doc.id);
    expect(now.versions.map((v) => v.reason)).toEqual([undefined, "Redact"]);
    // One stood under a black box; of the others nobody knew where they stood, but the pages don't say them any more.
    expect(now.fields.map((f) => f.key)).toEqual(["sender", "subject"]);
    expect(now.documentDate).toBeNull();
    expect(await ds.getDocumentText(doc.id)).toEqual([{ page: 1, text: "Alice Example" }]);
    expect((await ds.search({ q: "111-22-3333" })).hits).toEqual([]);
    expect((screen.getByRole("button", { name: "Save as a new version" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not write over what was done in another window meanwhile", async () => {
    const user = userEvent.setup();
    const { ds, doc } = await library();
    result(ds, source(doc.id));
    await ds.addVersion(doc.id, { file: pdf(["Turned"]), reason: "Turned in another window" });
    await user.click(await screen.findByRole("button", { name: "Save as a new version" }));
    expect(await screen.findByText(/changed/i)).toBeTruthy();
    expect((await ds.getDocument(doc.id)).versions.at(-1)!.reason).toBe("Turned in another window");
  });

  it("is a document of its own when the file came from the computer", async () => {
    const { ds } = await library();
    result(ds, undefined);
    expect(await screen.findByRole("button", { name: "Save to documents" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save as a new version" })).toBeNull();
  });

  it("is offered by the tools that change pages", async () => {
    const user = userEvent.setup();
    const { store, ds, doc } = await library();
    await store.put("meta", "initialized", true);
    renderApp("/tools/watermark", { store });
    await user.click((await screen.findAllByRole("button", { name: /Letter/ }))[0]!);
    await user.type(await screen.findByLabelText("Watermark text"), "Only for the bank");
    fireEvent.submit(screen.getByLabelText("Watermark text").closest("form")!);
    await user.click(await screen.findByRole("button", { name: "Save as a new version" }, { timeout: 10_000 }));
    await waitFor(async () => expect((await ds.getDocument(doc.id)).versionNumber).toBe(2));
    expect((await ds.getDocument(doc.id)).versions.at(-1)!.reason).toBe(enMessages["tools.watermark.title"]);
  });
});

describe("a document in this browser", () => {
  it("that somebody has checked stays checked when it gets another name", async () => {
    const { ds, doc } = await library();
    await ds.updateDocument(doc.id, { fields: [{ ...field("total", "12"), needsReview: true }] });
    expect((await ds.getDocument(doc.id)).needsReview).toBe(true);
    await ds.updateDocument(doc.id, { needsReview: false });
    expect((await ds.updateDocument(doc.id, { title: "Another name" })).needsReview).toBe(false);
  });
});
