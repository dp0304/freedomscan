import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/app/paths.ts";
import { findTools } from "../src/features/tools/find.ts";
import { createI18nValue } from "../src/i18n/index.tsx";
import { loadAppMessages } from "../src/i18n/messages.ts";
import { renderApp } from "./helpers.tsx";

const finder = async (locale: "en" | "zh-Hant" | "zh-Hans") => {
  const { t } = createI18nValue(locale, await loadAppMessages(locale));
  return (query: string) => findTools(query, t).map((tool) => tool.id);
};

describe("the search of the toolbox", () => {
  it("finds a tool by its name first, then by other words, then by what it does", async () => {
    const find = await finder("en");
    expect(find("watermark")[0]).toBe("watermark");
    expect(find("watermark")).toContain("erase");
    expect(find("mosaic")).toEqual(["redact"]);
    expect(find("ocr")).toEqual(["extract-text"]);
    expect(find("pdf word")[0]).toBe("pdf-to-word");
    expect(find("coffee")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });

  it("takes letters only from the start of a word", async () => {
    const find = await finder("en");
    expect(find("id")).toContain("id-card");
    // "grid", "side" and the like are not it.
    expect(find("id")).not.toContain("collage");
  });

  it("finds Traditional by Simplified and the other way round, and English names in Chinese", async () => {
    const hant = await finder("zh-Hant");
    expect(hant("发票")).toContain("invoice-to-excel");
    expect(hant("打碼")).toEqual(["redact"]);
    expect(hant("watermark")).toContain("watermark");
    const hans = await finder("zh-Hans");
    expect(hans("發票")).toContain("invoice-to-excel");
    expect(hans("身份证")).toContain("id-card");
  });

  it("knows every tool by at least one other word", async () => {
    for (const locale of ["en", "zh-Hant", "zh-Hans"] as const) {
      const messages = await loadAppMessages(locale);
      for (const tool of TOOLS) expect(messages[`tools.${tool.id}.words`], `${locale} ${tool.id}`).toBeTruthy();
    }
  });
});

describe("the toolbox", () => {
  it("shows what was found and goes there with Enter", async () => {
    const user = userEvent.setup();
    renderApp("/tools");
    const box = await screen.findByRole("searchbox", { name: "Find a tool" });
    expect(screen.getByRole("heading", { level: 2, name: "PDF" })).toBeTruthy();
    await user.type(box, "censor");
    expect(screen.queryByRole("heading", { level: 2, name: "PDF" })).toBeNull();
    const main = screen.getByRole("main");
    expect(within(main).getAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/tools/")).map((a) => a.getAttribute("href"))).toEqual(["/tools/redact"]);
    await user.type(box, "{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "Redact" })).toBeTruthy();
  });

  it("says so when nothing fits, and Escape brings the sections back", async () => {
    renderApp("/tools");
    const box = await screen.findByRole("searchbox", { name: "Find a tool" });
    fireEvent.change(box, { target: { value: "coffee" } });
    expect(screen.getByRole("status").textContent).toContain("coffee");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.getByRole("heading", { level: 2, name: "PDF" })).toBeTruthy();
  });

  it("goes to a section out of a search", async () => {
    renderApp("/tools");
    const box = await screen.findByRole("searchbox", { name: "Find a tool" });
    fireEvent.change(box, { target: { value: "merge" } });
    const bar = screen.getByRole("navigation", { name: "Kinds of tools" });
    fireEvent.click(within(bar).getAllByRole("button")[2]!);
    await waitFor(() => expect(within(bar).getAllByRole("button")[2]!.getAttribute("aria-current")).toBe("true"));
    expect((box as HTMLInputElement).value).toBe("");
  });
});
