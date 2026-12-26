import { afterEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { ReactNode } from "react";
import { page } from "../src/app/routes.tsx";
import { ServicesProvider } from "../src/app/services.tsx";
import { useErrorText } from "../src/components/states.tsx";
import { MemoryStore } from "../src/data/store.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { localConfig, renderApp } from "./helpers.tsx";

vi.mock("../src/features/trash/TrashScreen.tsx", () => ({
  default: () => {
    throw new Error("a fault on this page");
  },
}));

afterEach(() => vi.restoreAllMocks());

const wrapper = ({ children }: { children: ReactNode }) => (
  <ServicesProvider config={localConfig} locale="en" messages={enMessages} store={new MemoryStore()}>
    {children}
  </ServicesProvider>
);

describe("a part of the app that does not load", () => {
  it("says so in words, whatever the browser calls it", async () => {
    const { result } = renderHook(() => useErrorText(), { wrapper });
    await waitFor(() => expect(result.current).toBeTypeOf("function"));
    for (const said of [
      "Failed to fetch dynamically imported module: http://nas.local:8787/assets/src-BrK9.js",
      "error loading dynamically imported module: http://nas.local:8787/assets/src-BrK9.js",
      "Importing a module script failed.",
      "Unable to preload CSS for /assets/collage-1.css",
    ])
      expect(result.current(new TypeError(said))).toBe("A part of the app didn't load. Check your connection, or reload the page.");
  });

  it("asks for the page again when somebody wants it, without losing the rest", async () => {
    const user = userEvent.setup();
    let away = true;
    const load = vi.fn(async () => {
      if (away) throw new TypeError("Failed to fetch dynamically imported module: /assets/x.js");
      return { default: () => <h1>Here it is</h1> };
    });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RouterProvider router={createMemoryRouter([{ path: "/", lazy: page(load), hydrateFallbackElement: <p>wait</p> }])} />, { wrapper });
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("This page didn't load")).toBeTruthy();
    expect(screen.getByText("Check your connection, or reload the page.")).toBeTruthy();
    away = false;
    await user.click(again);
    expect(await screen.findByRole("heading", { name: "Here it is" })).toBeTruthy();
  });

  it("keeps the way to the other pages when one of them breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderApp("/trash");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Settings/ }).length).toBeGreaterThan(0);
  });
});
