/** What the pages of the tools have in common, and what went wrong on them before. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BACKGROUND_RGB } from "@freedomscan/imaging";
import { Icon } from "@freedomscan/ui";
import { homeCountry, homePaper } from "../src/lib/country.ts";
import { watermarkSuggestions } from "../src/lib/scan/helpers.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

afterEach(() => vi.restoreAllMocks());

/** Chosen, not dropped: a photo nobody can open is enough for these pages. */
const choose = async (name: string) => fireEvent.change(await screen.findByTestId("tool-file-input"), { target: { files: [new File(["x"], name, { type: "image/jpeg" })] } });
const speaks = (language: string) => vi.spyOn(navigator, "language", "get").mockReturnValue(language);

describe("the paper somebody prints on", () => {
  it("is that of their country, not that of the server", () => {
    for (const [language, country, paper] of [["zh-TW", "TW", "a4"], ["zh-Hant", "TW", "a4"], ["zh-CN", "CN", "a4"], ["en-US", "US", "letter"], ["en-GB", "GB", "a4"], ["de", "DE", "a4"]] as const) {
      speaks(language);
      expect([homeCountry(), homePaper()]).toEqual([country, paper]);
    }
  });

  it.each([
    ["zh-TW", "A4"],
    ["en-US", "Letter"],
  ])("is chosen already when copies of a card are made (%s)", async (language, paper) => {
    speaks(language);
    renderApp("/tools/id-card");
    await choose("card.jpg");
    expect((await screen.findByRole("radio", { name: paper })).getAttribute("aria-checked")).toBe("true");
  });
});

describe("the buttons of a bench", () => {
  it("shows forward and back as two different arrows", () => {
    render(
      <>
        <Icon name="undo" />
        <Icon name="redo" />
      </>,
    );
    const [back, forward] = [...document.querySelectorAll("svg")].map((e) => e.innerHTML);
    expect(back).not.toBe(forward);
    // Every tool that can go forward again says so with that one.
    const tools = Object.entries(import.meta.glob<string>("../src/features/tools/*.tsx", { query: "?raw", import: "default", eager: true })).filter(([, code]) => /\.redo\b/.test(code));
    expect(tools.length).toBeGreaterThan(3);
    for (const [name, code] of tools) expect(code, name).toContain('icon="redo"');
  });

  it("offers the usual words for a watermark with a tap", async () => {
    const user = userEvent.setup();
    renderApp("/tools/watermark");
    await user.upload(await screen.findByTestId("tool-file-input"), pdfFile("Lease.pdf", samplePdf(["Lease"])));
    const words = watermarkSuggestions("en")[0]!;
    const chip = await screen.findByRole("button", { name: words });
    const field = screen.getByLabelText("Watermark text") as HTMLInputElement;
    await user.click(chip);
    expect([field.value, chip.getAttribute("aria-pressed")]).toEqual([words, "true"]);
    await user.click(chip);
    expect(field.value).toBe("");
  });
});

describe("the background of an ID photo", () => {
  it("is shown in the colour it will have, and is a choice only where the office allows more than one", async () => {
    const user = userEvent.setup();
    renderApp("/tools/id-photo");
    const kinds = (await screen.findByLabelText("Size")) as HTMLSelectElement;
    const seen = new Set<number>();
    const shown = new Set<string>();
    for (const { value } of [...kinds.options]) {
      await user.selectOptions(kinds, value);
      const choice = screen.queryByRole("group", { name: "Background" });
      seen.add(choice ? within(choice).getAllByRole("button").length : 1);
      if (choice) expect(within(choice).getAllByRole("button", { pressed: true })).toHaveLength(1);
      else expect(document.querySelectorAll(".backdrop")).toHaveLength(1);
      for (const dot of document.querySelectorAll<HTMLElement>(".backdrop__color")) shown.add(dot.style.background);
    }
    expect([...shown].sort()).toEqual(Object.values(BACKGROUND_RGB).map((rgb) => `rgb(${rgb.join(" ")})`).sort());
    expect(seen.has(1) && seen.size > 1).toBe(true);
  });
});

describe("a file that can't be read", () => {
  it("doesn't look as if it were still on its way", async () => {
    renderApp("/tools/id-card");
    await choose("torn.jpg");
    expect(await screen.findByText("torn.jpg couldn't be read.")).toBeTruthy();
    const thumb = document.querySelector(".copy-item__thumb")!;
    expect(thumb.querySelector(".fs-spinner")).toBeNull();
    expect(thumb.querySelector('[data-icon="warning"]')).toBeTruthy();
  });
});

describe("the page for formulas", () => {
  const on = (touch: boolean) => vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: touch && /hover: none/.test(query), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList);
  it("speaks of keys only where there are some", async () => {
    on(false);
    const { unmount } = renderApp("/tools/formula");
    expect(await screen.findByText(/paste a screenshot/)).toBeTruthy();
    unmount();
    on(true);
    renderApp("/tools/formula");
    await waitFor(() => expect(document.querySelector(".dropzone")).toBeTruthy());
    expect(screen.queryByText(/paste a screenshot/)).toBeNull();
  });
});
