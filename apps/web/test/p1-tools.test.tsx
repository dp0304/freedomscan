import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiClient } from "../src/api/client.ts";
import { ApiDataSource } from "../src/data/api-source.ts";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

const ICAO_SPECIMEN = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10";

describe("text tools", () => {
  it("reads a passport's machine-readable lines and checks them", async () => {
    const user = userEvent.setup();
    renderApp("/tools/passport");
    await user.type(await screen.findByLabelText(/Or type the two lines/), ICAO_SPECIMEN);
    await user.click(screen.getByRole("button", { name: "Read" }));
    expect(await screen.findByText("ERIKSSON")).toBeTruthy();
    expect(screen.getByText("Check digits OK")).toBeTruthy();
  });

  it("copies the text layer out of a PDF", async () => {
    const user = userEvent.setup();
    renderApp("/tools/extract-text");
    await user.upload(await screen.findByTestId("tool-file-input"), [pdfFile("notes.pdf", samplePdf(["Photosynthesis needs light"]))]);
    const box = (await screen.findByLabelText("Result", { selector: "textarea" }, { timeout: 5000 })) as HTMLTextAreaElement;
    expect(box.value).toContain("Photosynthesis needs light");
  });

  it("asks to sign in before translating in local mode", async () => {
    renderApp("/tools/translate-document");
    expect(await screen.findByText("This needs an account")).toBeTruthy();
  });
});

describe("scan with phone", () => {
  it("explains that only a server address is needed when none is set", async () => {
    const user = userEvent.setup();
    renderApp("/documents");
    await user.click(await screen.findByRole("button", { name: "Scan with phone" }));
    expect(await screen.findByText(/No account is needed/)).toBeTruthy();
  });
});

describe("mistake book data", () => {
  it("schedules, lists and reviews mistakes in local mode", async () => {
    const ds = new LocalDataSource({ store: new MemoryStore(), locale: "en", labels: { folderKey: (k: string) => k, docType: (d: string) => d } as never });
    await ds.init();
    const doc = (await ds.listDocuments()).items[0]!;
    const m = await ds.createMistake({ documentId: doc.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "Math" });
    expect(m.status).toBe("new");
    expect(m.nextReviewDate).toBeTruthy();
    expect(await ds.listMistakes()).toHaveLength(1);
    const next = await ds.reviewMistake(m.id, "mastered");
    expect(next.status).toBe("mastered");
  });
});

describe("api data source", () => {
  it("deletes packets and purges trash through the new routes", async () => {
    const calls: string[] = [];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const ds = new ApiDataSource(new ApiClient({ baseUrl: "https://api.example.test", fetch: fetchStub }));
    await ds.purgeDocument("doc1");
    await ds.deletePacket("pk1");
    expect(calls).toEqual(["DELETE /v1/trash/doc1", "DELETE /v1/packets/pk1"]);
  });
});
