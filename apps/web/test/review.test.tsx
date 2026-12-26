import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./helpers.tsx";

/** The scan engine, as far as the review of a photo needs it. */
const engine = vi.hoisted(() => ({
  calls: [] as { op: string; arg: Record<string, any> }[],
  /** What it finds on the paper, when it is asked to repair it. */
  paper: {} as Record<string, unknown>,
  fixes: ["shadows"],
  spread: false,
  jpeg: (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]),
}));
vi.mock("../src/lib/scan/client.ts", () => {
  let n = 0;
  return {
    scanKey: (prefix: string) => `${prefix}-${++n}`,
    releaseScans: vi.fn(),
    scan: async (op: string, arg: Record<string, any>) => {
      engine.calls.push({ op, arg });
      const image = { width: 10, height: 14, data: new Uint8ClampedArray(560) };
      if (op === "prepare") return { found: true, confidence: 1, detection: { quad: [], confidence: 1, reliable: true, edgeSupport: null, whole: false }, blurry: false, width: 1000, height: 1414, defaultFilter: "auto", spread: engine.spread, timings: {} };
      if (op === "preview") {
        const { fix, flat, filter } = arg.settings;
        const { bow, ...rest } = engine.paper;
        const sheet = { ...(fix ? rest : {}), ...(bow && (flat === "always" || (flat === "auto" && fix)) ? { bow } : {}) };
        return { images: [image], sheet, applied: [fix && filter !== "original" ? engine.fixes : []], resolved: null, photo: [null], timings: {} };
      }
      return { pages: [{ bytes: engine.jpeg(1000, 1414), width: 1000, height: 1414 }], timings: {} };
    },
  };
});

beforeEach(() => void Object.assign(engine, { calls: [], paper: {}, fixes: ["shadows"], spread: false }));

const previews = () => engine.calls.filter((c) => c.op === "preview").map((c) => c.arg.settings);
const told = () => within(screen.getByRole("list", { name: "Fixes applied" })).getAllByRole("listitem").map((li) => li.textContent);
const flatten = () => screen.getByRole("switch", { name: /Flatten bent paper/ });
const fix = () => screen.getByRole<HTMLButtonElement>("switch", { name: /One-tap fix/ });
const on = (el: HTMLElement) => el.getAttribute("aria-checked") === "true";

async function review() {
  const user = userEvent.setup();
  renderApp("/", { prefs: { readText: false } });
  await user.click(await screen.findByRole("button", { name: "Choose photos or PDFs" }, { timeout: 10_000 }));
  await user.upload(await screen.findByTestId("upload-input", {}, { timeout: 10_000 }), new File([engine.jpeg(10, 14) as BlobPart], "Letter.jpg", { type: "image/jpeg" }));
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("switch", { name: /One-tap fix/ }, { timeout: 10_000 });
  return user;
}

describe("the files somebody chose", () => {
  it("shows each of them, also two of one name, and takes away the right one", async () => {
    const user = userEvent.setup();
    renderApp("/", { prefs: { readText: false } });
    await user.click(await screen.findByRole("button", { name: "Choose photos or PDFs" }, { timeout: 10_000 }));
    const input = await screen.findByTestId("upload-input", {}, { timeout: 10_000 });
    const photo = (name: string) => new File([engine.jpeg(10, 14) as BlobPart], name, { type: "image/jpeg" });
    await user.upload(input, [photo("image.jpg"), photo("image.jpg"), new File(["%PDF-1.7"], "bill.pdf", { type: "application/pdf" })]);
    const names = () => within(screen.getByRole("list", { name: /3 files|2 files|1 file/ })).getAllByRole("listitem").map((li) => li.querySelector("[title]")!.textContent);
    expect(names()).toEqual(["image.jpg", "image.jpg", "bill.pdf"]);
    await user.click(screen.getAllByRole("button", { name: "Remove: image.jpg" })[0]!);
    expect(names()).toEqual(["image.jpg", "bill.pdf"]);
  });
});

describe("the review of a photo", () => {
  it("tells what was done to the paper, takes it back, and stores what it showed", async () => {
    engine.paper = { fingers: true, bow: 0.012 };
    const user = await review();
    await waitFor(() => expect(told()).toEqual(["Fingers removed", "Bent paper flattened", "Shadows removed"]));
    expect(on(flatten())).toBe(true);

    await user.click(flatten());
    await waitFor(() => expect(told()).toEqual(["Fingers removed", "Shadows removed"]));
    expect(previews().at(-1)).toMatchObject({ fix: true, flat: "never" });

    await user.click(flatten());
    await waitFor(() => expect(told()).toContain("Bent paper flattened"));
    await user.click(screen.getByRole("button", { name: "Save 1 document" }));
    await waitFor(() => expect(engine.calls.some((c) => c.op === "render")).toBe(true));
    expect(engine.calls.find((c) => c.op === "render")!.arg).toMatchObject({ settings: { flat: "always" }, sheet: { fingers: true, bow: 0.012 }, applied: [["shadows"]] });
  });

  it("repairs the paper in the photo's own colours too, and nothing with the fix off", async () => {
    engine.paper = { fingers: true, bow: 0.012 };
    const user = await review();
    await waitFor(() => expect(told()).toHaveLength(3));
    await user.click(screen.getByRole("radio", { name: "Original" }));
    await waitFor(() => expect(told()).toEqual(["Fingers removed", "Bent paper flattened"]));
    expect(fix().disabled).toBe(false);
    screen.getByText(/Only fingers, dark edges and bends are taken out/);

    await user.click(fix());
    await waitFor(() => expect(screen.queryByRole("list", { name: "Fixes applied" })).toBeNull());
    expect(on(flatten())).toBe(false);
  });

  it("says that a page is flat already", async () => {
    engine.fixes = [];
    await review();
    await screen.findByText("This page needed no fixes.");
    screen.getByText("This page is flat already.");
    expect(on(flatten())).toBe(true);
  });

  it("does not promise to flatten an open book", async () => {
    engine.spread = true;
    const user = await review();
    await screen.findByText("This photo looks like an open book.");
    expect(on(flatten())).toBe(false);
    await user.click(screen.getByRole("switch", { name: /Book spread/ }));
    expect(screen.queryByRole("switch", { name: /Flatten bent paper/ })).toBeNull();
  });
});
