import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { editionOf } from "@freedomscan/schema";
import type { AppConfig } from "../src/app/config.ts";
import { MemoryStore } from "../src/data/store.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

const china: AppConfig = { apiBaseUrl: null, region: "cn", edition: editionOf("cn") };
const PASSPORT = ["PASSPORT", "Type P  Country code UTO", "Passport No. L898902C3", "Surname ERIKSSON", "Given names ANNA MARIA", "Date of expiry 15 APR 2032", "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", "L898902C36UTO7408122F3204159ZE184226B<<<<<10"];
const TITLE = "Keep papers with sensitive information?";

function open(config?: AppConfig) {
  const store = new MemoryStore();
  const user = userEvent.setup();
  const { unmount } = renderApp("/documents", { store, prefs: { readText: false }, ...(config ? { config } : {}) });
  const add = async (name: string, lines: string[]) => {
    if (!screen.queryByTestId("upload-input")) await user.click((await screen.findAllByRole("button", { name: "Upload" }))[0]!);
    await user.upload(await screen.findByTestId("upload-input"), [pdfFile(name, samplePdf(lines))]);
    await user.click(screen.getByRole("button", { name: "Save" }));
  };
  const kept = async () => (await store.getAll<{ id: string; type: string }>("documents")).filter((d) => !d.id.startsWith("sample_")).map((d) => d.type);
  return { user, add, kept, unmount };
}

describe("papers with sensitive information in the China edition", () => {
  it("are kept only after somebody has agreed to it, once", async () => {
    const { user, add, kept } = open(china);
    await add("Passport.pdf", PASSPORT);
    const dialog = await screen.findByRole("dialog", { name: TITLE });
    expect(within(dialog).getByText(/^They stay in this browser/)).toBeTruthy();
    expect(await kept()).toEqual([]);
    // No: nothing is kept, and the dialog says why. The file is still there for another try.
    await user.click(within(dialog).getByRole("button", { name: "Don't keep them" }));
    expect(await screen.findByText("Passport.pdf couldn't be added: You didn't agree to keeping it, so it wasn't kept.")).toBeTruthy();
    expect(await kept()).toEqual([]);
    await new Promise((r) => setTimeout(r, 2100));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(within(await screen.findByRole("dialog", { name: TITLE })).getByRole("button", { name: "Agree and keep" }));
    await waitFor(async () => expect(await kept()).toEqual(["passport"]));
    // Asked once.
    await add("Second.pdf", PASSPORT);
    await waitFor(async () => expect(await kept()).toEqual(["passport", "passport"]));
    expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull();
  });

  it("other papers, and other editions, raise no question", async () => {
    const receipt = ["SUNLIGHT MARKET", "Date: 2026-03-14", "SUBTOTAL 80.00", "TAX 3.20", "TOTAL 83.20", "VISA ****1234"];
    const there = open(china);
    await there.add("Receipt.pdf", receipt);
    await waitFor(async () => expect(await there.kept()).toEqual(["receipt"]));
    there.unmount();
    const here = open();
    await here.add("Passport.pdf", PASSPORT);
    await waitFor(async () => expect(await here.kept()).toEqual(["passport"]));
  });

  it("can be taken back in the settings", async () => {
    const user = userEvent.setup();
    renderApp("/settings/privacy", { config: china, prefs: { sensitiveConsent: { here: "2026-12-25T10:00:00.000Z" } } });
    const row = (await screen.findByText("Papers with sensitive information")).closest("li")!;
    expect(row.textContent).toContain("given on Dec 25, 2026");
    await user.click(within(row).getByRole("button", { name: "Withdraw" }));
    expect(row.textContent).toContain("you are asked before the first one is kept");
  });
});
