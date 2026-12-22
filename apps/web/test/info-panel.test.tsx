import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { ToastProvider } from "@freedomscan/ui";
import { ServicesProvider } from "../src/app/services.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { useData } from "../src/data/hooks.ts";
import { enMessages } from "../src/i18n/messages.ts";
import { InfoPanel, maskFieldValue } from "../src/features/document/InfoPanel.tsx";
import { localConfig, samplePdf } from "./helpers.tsx";

const labels = { folderKey: (key: string) => key, docType: (type: string) => type };

function Harness({ id }: { id: string }) {
  const doc = useData((ds) => ds.getDocument(id), [id]);
  return doc.data ? <InfoPanel doc={doc.data} /> : null;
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
    await screen.findByText("Fields");
    expect(screen.queryByText("X1234567")).toBeNull();
    expect(screen.getByText(maskFieldValue("X1234567"))).toBeTruthy();
  });

  it("confirms a low-confidence field", async () => {
    const user = userEvent.setup();
    const { ds, id } = await setup();
    const confirm = await screen.findByRole("button", { name: /Looks right/ });
    await user.click(confirm);
    await waitFor(async () => {
      const doc = await ds.getDocument(id);
      expect(doc.fields.find((f) => f.key === "passportNumber")?.confirmed).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /Looks right/ })).toBeNull());
  });
});
