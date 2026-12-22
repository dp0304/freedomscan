import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PortalError } from "../src/api/errors.ts";
import HandoffPage, { handoffFileName } from "../src/handoff/HandoffPage.tsx";
import { demoApi, fakePage, fakeUpload, msg, renderWithApp } from "./helpers.tsx";

vi.mock("../src/capture/pages.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/pages.ts")>()),
  pagesFromFiles: vi.fn(async (files: File[]) => ({ pages: files.map((f) => fakePage({ name: f.name })), problems: [], skipped: 0 })),
}));
vi.mock("../src/capture/buildPdf.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/buildPdf.ts")>()),
  warmPdfLibrary: () => undefined,
  buildUploads: vi.fn(async (name: string, pages: unknown[]) => ({ files: [fakeUpload(name, pages.length)], usedFallback: false })),
}));

function pick(...names: string[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]')!;
  fireEvent.change(input, { target: { files: names.map((n) => new File(["jpeg"], n, { type: "image/jpeg" })) } });
}

describe("phone hand-off", () => {
  it("scans pages, sends them to the computer (retrying a dropped upload), and finishes", async () => {
    const api = demoApi();
    const realUpload = api.uploadHandoffFile.bind(api);
    let dropped = false;
    const upload = vi.spyOn(api, "uploadHandoffFile").mockImplementation(async (...args) => {
      if (!dropped) {
        dropped = true;
        throw new PortalError("network", "connection dropped");
      }
      return realUpload(...args);
    });
    const finish = vi.spyOn(api, "finishHandoff");
    renderWithApp(<HandoffPage id="demo" />, { api });

    expect(await screen.findByRole("heading", { name: msg("handoff.title") })).toBeTruthy();
    pick("p1.jpg", "p2.jpg");
    fireEvent.click(await screen.findByRole("button", { name: msg("handoff.send", { count: 2 }) }));

    expect(await screen.findByRole("heading", { name: msg("handoff.sent.title") }, { timeout: 4000 })).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[0]?.[0]).toBe("demo");

    fireEvent.click(screen.getByRole("button", { name: msg("handoff.finish") }));
    expect(await screen.findByRole("heading", { name: msg("handoff.finished.title") })).toBeTruthy();
    expect(finish).toHaveBeenCalledWith("demo");
  });

  it("explains an expired QR code", async () => {
    renderWithApp(<HandoffPage id="demo-expired" />);
    expect(await screen.findByRole("heading", { name: msg("handoff.invalid.title") })).toBeTruthy();
  });

  it("names the file after the scan time", () => {
    expect(handoffFileName(new Date(2026, 11, 21, 9, 5))).toBe("Scan 2026-12-21 0905");
  });
});
