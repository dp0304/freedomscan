import { describe, expect, it } from "vitest";
import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ToastProvider } from "@freedomscan/ui";
import { ServicesProvider } from "../src/app/services.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { useData } from "../src/data/hooks.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { InfoPanel } from "../src/features/document/InfoPanel.tsx";
import { maskFieldValue } from "../src/features/document/ValueRows.tsx";
import { localConfig, samplePdf } from "./helpers.tsx";

const labels = { folderKey: (key: string) => key, docType: (type: string) => type };

function Harness({ id }: { id: string }) {
  const doc = useData((ds) => ds.getDocument(id), [id]);
  const [field, setField] = useState<string | null>(null);
  return doc.data ? <InfoPanel doc={doc.data} activeField={field} onSelectField={(f) => setField(f?.key ?? null)} /> : null;
}

async function setup() {
  const ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: labels as never, seedSamples: false });
  await ds.init();
  const folder = (await ds.listFolders())[0]!;
  const created = await ds.createDocument({
    file: new Blob([samplePdf(["PASSPORT", "X1234567"]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }),
    fileName: "passport.pdf",
    title: "Passport",
    type: "passport",
    folderId: folder.id,
    pages: 1,
    fields: [
      { key: "passportNumber", value: "X1234567", confidence: 0.62, needsReview: true, page: 1, box: [0.1, 0.1, 0.4, 0.15] },
      { key: "expiryDate", value: "2031-05-02", confidence: 0.97, page: 1 },
    ],
    documentDate: null,
    source: { kind: "upload" },
    sensitivity: "sensitive",
  } as never);
  render(
    <ServicesProvider config={localConfig} locale="en" messages={enMessages} dataSource={ds} initialPrefs={{ onboarded: true }}>
      <ToastProvider>
        <MemoryRouter>
          <Harness id={created.id} />
        </MemoryRouter>
      </ToastProvider>
    </ServicesProvider>,
  );
  return { ds, id: created.id };
}

describe("document info panel", () => {
  it("masks sensitive values", async () => {
    await setup();
    await screen.findByText("Key facts");
    expect(screen.queryByText("X1234567")).toBeNull();
    expect(screen.getByText(maskFieldValue("X1234567"))).toBeTruthy();
  });

  it("confirms a low-confidence field", async () => {
    const user = userEvent.setup();
    const { ds, id } = await setup();
    const confirm = await screen.findByRole("button", { name: /^OK.*Passport number/ });
    await user.click(confirm);
    await waitFor(async () => {
      const doc = await ds.getDocument(id);
      expect(doc.fields.find((f) => f.key === "passportNumber")?.confirmed).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^OK/ })).toBeNull());
  });

  it("shows a masked value when asked", async () => {
    const user = userEvent.setup();
    await setup();
    await user.click(await screen.findByRole("button", { name: "Show: Passport number" }));
    expect(screen.getByText("X1234567")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Hide: Passport number" }));
    expect(screen.queryByText("X1234567")).toBeNull();
  });

  it("shows where a value stands on the page, and stops when asked again", async () => {
    const user = userEvent.setup();
    await setup();
    const row = await screen.findByRole("button", { name: /^Passport number/ });
    expect(row.getAttribute("aria-pressed")).toBe("false");
    await user.click(row);
    expect(row.getAttribute("aria-pressed")).toBe("true");
    await user.click(row);
    expect(row.getAttribute("aria-pressed")).toBe("false");
    // Nothing to show for a value without a place.
    expect(screen.queryByRole("button", { name: /^Expiry date/ })).toBeNull();
  });

  it("changes the kind of paper, also when it was sure of it", async () => {
    const user = userEvent.setup();
    const { ds, id } = await setup();
    await user.selectOptions(await screen.findByRole("combobox", { name: "Document type" }), "contract");
    await waitFor(async () => expect((await ds.getDocument(id)).type).toBe("contract"));
  });

  it("says who else changed a document in a shared folder", async () => {
    const { ds, id } = await setup();
    const doc = await ds.getDocument(id);
    const own = doc.versions[0]!;
    ds.getDocument = async () => ({ ...doc, versionNumber: 2, versions: [own, { ...own, number: 2, author: { kind: "user", accountId: "acc-lin", name: "Lin", device: "Chrome" } }] });
    ds.changed();
    expect(await screen.findByText(/^Lin \/ Chrome · /)).toBeTruthy();
    // The one before is still the reader's own.
    expect(screen.getByText(/^Me( \/ .+)? · /)).toBeTruthy();
  });

  it("adds a tag and takes it away", async () => {
    const user = userEvent.setup();
    const { ds, id } = await setup();
    // The button comes with the first letter: nothing stands there that cannot be used.
    expect(screen.queryByRole("button", { name: "Add tag" })).toBeNull();
    await user.type(await screen.findByRole("textbox", { name: "Add tag" }), "#travel{Enter}");
    await waitFor(async () => expect((await ds.getDocument(id)).tags).toEqual(["travel"]));
    await user.click(await screen.findByRole("button", { name: "Remove tag travel" }));
    await waitFor(async () => expect((await ds.getDocument(id)).tags).toEqual([]));
  });
});
