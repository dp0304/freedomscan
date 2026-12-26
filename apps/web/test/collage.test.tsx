import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { planCollage } from "@freedomscan/studio/compose/collage";
import { CollageDesk, lookFrom, optionsOf, settled, sizeOf } from "../src/features/tools/collage.ts";
import { installCanvas, jpegHead } from "./canvas.ts";
import { renderApp } from "./helpers.tsx";

installCanvas();
/** Sheets are drawn away from the page: here only their size counts. */
(globalThis as Record<string, unknown>).OffscreenCanvas = class {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    [this.width, this.height] = [width, height];
  }
  getContext() {
    return new Proxy({ canvas: this, getTransform: () => ({ a: 10, b: 0, c: 0, d: 10, e: 0, f: 0 }), measureText: (s: string) => ({ width: s.length * 2, actualBoundingBoxAscent: 1, actualBoundingBoxDescent: 0 }) }, { get: (o, k) => (k in o ? o[k as "canvas"] : () => undefined), set: () => true });
  }
  async convertToBlob() {
    return new Blob([jpegHead(this.width, this.height) as BlobPart], { type: "image/jpeg" });
  }
};

const SIZES: Record<string, [number, number]> = { wide: [4000, 3000], tall: [3000, 4000], card: [1600, 1010] };
const opened = vi.hoisted(() => [] as { name: string; side: number }[]);
vi.mock("../src/lib/codec.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/codec.ts")>()),
  blobToCanvas: async (file: File, side: number) => {
    const name = file.name.replace(/\..*$/, "");
    const [w, h] = SIZES[name] ?? [];
    if (!w || !h) throw new Error("not a picture");
    opened.push({ name, side });
    const k = Math.min(1, side / Math.max(w, h));
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [Math.round(w * k), Math.round(h * k)];
    return canvas;
  },
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array; mime?: string }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string, mime?: string) => void saved.push({ name, bytes, ...(mime ? { mime } : {}) }),
}));
beforeEach(() => {
  saved.length = 0;
  opened.length = 0;
});

const photo = (name: string) => new File(["x"], `${name}.jpg`, { type: "image/jpeg" });
const plain = lookFrom(null, "a4");

describe("how it looks", () => {
  it("takes what was chosen the last time, as far as it makes sense", () => {
    expect(lookFrom({ layout: "g4", paper: "a5", margin: 0, gap: 99, background: "#123456", numbers: true }, "letter")).toEqual({ ...plain, layout: "g4", paper: "a5", margin: 0, gap: 5, background: "#FFFFFF", numbers: true });
    expect(lookFrom({ layout: "g5", paper: "a0" }, "letter")).toEqual({ ...plain, paper: "letter" });
  });

  it("keeps the sheet as it is while pictures only change places", () => {
    const sizes = Object.values(SIZES).flatMap(([width, height]) => [{ width, height }, { width, height }]);
    const chosen = planCollage(sizes, optionsOf(plain));
    for (let by = 1; by < sizes.length; by++) {
      const { layout, orientation, perSheet } = planCollage([...sizes.slice(by), ...sizes.slice(0, by)], settled(plain, chosen));
      expect({ layout, orientation, perSheet }).toEqual({ layout: chosen.layout, orientation: chosen.orientation, perSheet: chosen.perSheet });
    }
  });
});

describe("the pictures", () => {
  const names = (desk: CollageDesk) => desk.get().items.map((i) => i.name).join(" ");
  const desk = async (...files: string[]) => {
    const d = new CollageDesk();
    d.add(files.map(photo));
    await waitFor(() => expect(d.get().waiting).toBe(0));
    return d;
  };

  it("keeps their order, and tells which one can't be opened", async () => {
    const d = await desk("wide", "torn", "tall");
    expect(names(d)).toBe("wide tall");
    expect(d.get().broken).toEqual(["torn"]);
  });

  it("goes back step by step, a picture that is dragged across others in one", async () => {
    const d = await desk("wide", "tall", "card");
    const [wide, tall, card] = d.get().items.map((i) => i.id) as [number, number, number];
    d.move(card, 1, "drag-1");
    d.move(card, 0, "drag-1");
    d.turn(tall);
    d.drop(wide);
    expect(names(d)).toBe("card tall");
    expect(sizeOf(d.get().items[1]!)).toMatchObject({ width: 1000, height: 750 });
    // What comes later is also there after a step back.
    d.add([photo("wide")]);
    await waitFor(() => expect(names(d)).toBe("card tall wide"));
    d.undo();
    expect(names(d)).toBe("card wide tall wide");
    d.undo();
    d.undo();
    expect(names(d)).toBe("wide tall card wide");
    expect(d.get()).toMatchObject({ undoable: false, redoable: true });
    d.redo();
    d.redo();
    d.redo();
    expect(names(d)).toBe("card tall wide");
    d.move(card, 9);
    expect(names(d)).toBe("card tall wide");
  });

  it("opens each one as large as its place on the paper needs it", async () => {
    const d = await desk("tall", "wide");
    d.turn(d.get().items[1]!.id);
    const look = { ...plain, layout: "g1" as const, way: "portrait" as const };
    const plan = planCollage(d.get().items.map(sizeOf), settled(look, planCollage(d.get().items.map(sizeOf), optionsOf(look))));
    opened.length = 0;
    const [tall, wide] = d.pictures(plan, 300);
    expect(await tall!.load()).toMatchObject({ width: 2245, height: 2993 }); // 190 mm of a sheet with margins of 10
    expect(await wide!.load()).toMatchObject({ width: 2245, height: 2993 }); // on its side
    expect(opened.map((o) => o.side)).toEqual([2993, 2993]);
  });
});

describe("the page", () => {
  const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
  const pics = () => [...document.querySelectorAll("[data-pic]")].map((e) => e.getAttribute("aria-label"));
  const open = async (...names: string[]) => {
    const user = userEvent.setup();
    renderApp("/tools/collage");
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), names.map(photo));
    await waitFor(() => expect(pics()).toHaveLength(names.length));
    return user;
  };

  it("puts pictures on a sheet of paper that can be printed", async () => {
    const user = await open("wide", "tall", "card");
    screen.getByText("3 pictures on 1 sheet");
    await user.click(screen.getByRole("radio", { name: "A4" }));
    await user.click(screen.getByRole("radio", { name: "1 a page" }));
    await user.click(screen.getByRole("radio", { name: "Portrait" }));
    screen.getByText("3 pictures on 3 sheets");
    await user.click(button("Download PDF"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toBe("wide (collage).pdf");
    const text = new TextDecoder("latin1").decode(saved[0]!.bytes);
    expect(text.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(3);
    const [, w, h] = text.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)!;
    expect([Number(w), Number(h)].map(Math.round)).toEqual([595, 842]);
    await user.click(button("Save as pictures"));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]!.name).toBe("wide (collage).zip");
  });

  it("turns, moves and removes the picture that was picked", async () => {
    const user = await open("wide", "tall", "card");
    expect(button("Turn right").disabled).toBe(true);
    fireEvent.click(document.querySelector('[data-pic="1"]')!);
    expect(button("Move forward").disabled).toBe(true);
    await user.click(button("Move back"));
    expect(pics()).toEqual(["Picture 1: tall", "Picture 2: wide", "Picture 3: card"]);
    await user.click(button("Turn right"));
    expect(document.querySelector('[data-pic="1"] > span')!.className).toContain("aside");
    await user.click(button("Remove"));
    expect(pics()).toHaveLength(2);
    expect(button("Turn right").disabled).toBe(true);
    await user.click(button("Undo"));
    expect(pics()).toHaveLength(3);
    // The same with the keyboard.
    fireEvent.keyDown(document.querySelector('[data-pic="3"]')!, { key: "ArrowLeft" });
    expect(pics()[1]).toBe("Picture 2: card");
  });

  it("remembers how it was laid out, and says what can't be opened", async () => {
    const user = userEvent.setup();
    renderApp("/tools/collage", { prefs: { collage: { layout: "g2", paper: "a5" } } });
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), ["wide", "torn", "tall", "card"].map(photo));
    await screen.findByText("Can’t be opened: torn");
    const tiles = within(screen.getByRole("radiogroup", { name: "Layout" }));
    expect(tiles.getByRole("radio", { checked: true }).textContent).toBe("2 a page");
    expect(screen.getByRole("radio", { name: "A5" }).getAttribute("aria-checked")).toBe("true");
    screen.getByText("3 pictures on 2 sheets");
  });
});
