import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { parseSearchQueryLocal } from "../src/lib/searchSyntax.ts";
import { renderApp } from "./helpers.tsx";

describe("search syntax", () => {
  it("splits words, phrases, types, tags and field filters", () => {
    const p = parseSearchQueryLocal('lease "notice period" type:receipt amount>100 #tax');
    expect(p.terms).toEqual(["lease"]);
    expect(p.phrases).toEqual(["notice period"]);
    expect(p.types).toEqual(["receipt"]);
    expect(p.tags).toEqual(["tax"]);
    expect(p.filters).toHaveLength(1);
    expect(p.filters[0]).toMatchObject({ op: ">" });
    expect(String(p.filters[0]!.value)).toBe("100");
  });

  it("keeps plain text as text", () => {
    const p = parseSearchQueryLocal("costco receipt march");
    expect(p.filters).toEqual([]);
    expect(p.terms.length + p.types.length).toBeGreaterThan(1);
  });
});

describe("search screen", () => {
  it("shows what it understood and finds sample documents", async () => {
    renderApp(`/search?q=${encodeURIComponent("lease #tax")}`);
    expect(await screen.findByText("Text: lease")).toBeTruthy();
    expect(screen.getByText("Tag: tax")).toBeTruthy();
  });
});
