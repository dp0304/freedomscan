import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { unzipSync } from "fflate";
import { countObjects, type CountResult, type RgbaImage } from "@freedomscan/imaging";
import { CountDesk } from "../src/features/tools/count.ts";
import { countBook, countedKinds, countText } from "../src/features/tools/countOut.ts";
import { alikeTally, areaFrom, countOf, inRows, marksOf, named, newTally, tapped, totalOf, withCut, withFinds, withKind, withoutKind } from "../src/features/tools/tally.ts";
import { CUT, findAlike, LEAST, ranked, type Find } from "../src/lib/scan/count.ts";
import { canvasOf, installCanvas } from "./canvas.ts";
import { renderApp } from "./helpers.tsx";

installCanvas();

const [W, H, R] = [720, 480, 22];
/** Where the coins lie: four rows of six, the last row without its last two. */
const COINS = Array.from({ length: 22 }, (_, i) => ({ x: 90 + (i % 6) * 104 + ((i * 7) % 5), y: 70 + Math.floor(i / 6) * 108 + ((i * 3) % 5) }));
/** Bright coins on a dark table with grain. */
const table = (coins = COINS): RgbaImage => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  let seed = 11;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.min(...coins.map((c) => Math.hypot(c.x - x, c.y - y)));
      const [r, g, b] = d < R ? (d > R - 4 ? [226, 220, 206] : [186, 178, 160]) : d < R + 2 ? [66, 48, 36] : [118, 84, 60];
      const grain = (next() + next() - 1) * 9;
      data.set([r + grain, g + grain, b + grain], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
};
const at = (i: number) => ({ x: COINS[i]!.x / W, y: COINS[i]!.y / W });

vi.mock("../src/lib/codec.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/codec.ts")>()),
  blobToCanvas: async (file: File) => {
    if (file.name === "broken.jpg") throw new Error("not a picture");
    return canvasOf(table(file.name === "few.jpg" ? COINS.slice(0, 9) : COINS));
  },
}));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array; mime?: string }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string, mime?: string) => void saved.push({ name, bytes, ...(mime ? { mime } : {}) }),
}));
beforeEach(() => {
  saved.length = 0;
});

const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const find = (x: number, y: number, score = 0.9): Find => ({ x, y, r: 0.05, score });
const start = () => withFinds(newTally(), 1, { example: { x: 0.1, y: 0.1, r: 0.05 }, found: [find(0.5, 0.11), find(0.1, 0.1, 1), find(0.3, 0.09), find(0.1, 0.3), find(0.3, 0.3, 0.42)], clear: 1 });

describe("finding what looks alike", () => {
  it("finds the coins from a place on one of them or a box around it, in widths of the photo", () => {
    for (const example of [{ x: at(8).x + 0.005, y: at(8).y - 0.005 }, { x0: at(8).x - 0.033, y0: at(8).y - 0.033, x1: at(8).x + 0.033, y1: at(8).y + 0.033 }]) {
      const { found, example: own } = findAlike(countObjects, table(), example);
      expect(found.filter((f) => f.score >= CUT)).toHaveLength(COINS.length);
      expect(Math.hypot(own.x - at(8).x, own.y - at(8).y)).toBeLessThan(0.01);
      expect(own.r * W).toBeCloseTo(R, -1);
    }
  });

  it("puts the limit between sure and unsure in the middle of the slider, wherever it was", () => {
    const list = ranked([find(0.1, 0, 0.98), find(0.2, 0, 0.7), find(0.4, 0, 0.66)], [find(0.6, 0, 0.6), find(0.8, 0, 0.5)], { x: 0.2, y: 0.01, r: 0.05 });
    expect(list.filter((f) => f.score >= CUT).map((f) => f.x).sort()).toEqual([0.1, 0.2, 0.4]);
    expect(list.at(-1)).toMatchObject({ x: 0.8, score: LEAST });
    expect(list.find((f) => f.x === 0.2)!.score).toBe(1); // the one that was picked
    expect(list.find((f) => f.x === 0.4)!.score).toBeLessThan(0.6);
  });

  it("counts the picked one in any case, and takes a bare table for nothing", () => {
    const nothing: CountResult = { objects: [], unsure: [], clear: 0, example: null };
    const small: RgbaImage = { width: 100, height: 50, data: new Uint8ClampedArray(100 * 50 * 4) };
    expect(findAlike(() => nothing, small, { x: 0.5, y: 0.2 })).toEqual({ example: { x: 0.5, y: 0.2, r: 0.025 }, found: [{ x: 0.5, y: 0.2, r: 0.025, score: 1 }], clear: 0 });
    const everywhere = Array.from({ length: 3001 }, (_, i) => ({ x: i % 100, y: i / 100, radius: 1, long: 1, across: 1, angle: 0, score: 0.9 }));
    expect(findAlike(() => ({ objects: everywhere, unsure: [], clear: 0.9, example: { x: 5, y: 5, radius: 1 } }), small, { x: 0.05, y: 0.05 }).found).toHaveLength(1);
  });
});

describe("the tally of a photo", () => {
  it("numbers row by row, and keeps what was added at the end", () => {
    expect(marksOf(start(), 1).map((m) => [m.x, m.y])).toEqual([[0.1, 0.1], [0.3, 0.09], [0.5, 0.11], [0.1, 0.3]]);
    expect(inRows([find(0.4, 0.2), find(0.2, 0.22), find(0.1, 0.5)]).map((m) => m.x)).toEqual([0.2, 0.4, 0.1]);
    expect(marksOf(tapped(start(), { x: 0.8, y: 0.02 }, 0.02), 1).at(-1)).toMatchObject({ x: 0.8, y: 0.02 });
  });

  it("adds and removes with taps", () => {
    let t = tapped(start(), { x: 0.31, y: 0.1 }, 0.02);
    expect(countOf(t, 1)).toBe(3);
    t = tapped(t, { x: 0.31, y: 0.1 }, 0.02); // back again
    expect(countOf(t, 1)).toBe(4);
    t = tapped(t, { x: 0.32, y: 0.31 }, 0.02); // not sure before: its own place is used
    expect(marksOf(t, 1).at(-1)).toEqual({ x: 0.3, y: 0.3, r: 0.05 });
    expect(countOf(tapped(t, { x: 0.3, y: 0.3 }, 0.02), 1)).toBe(4);
    expect(tapped(newTally(), { x: 0.3, y: 0.3 }, 0.02)).toEqual(newTally()); // nothing picked yet
    expect(countOf(withCut(start(), 1, LEAST), 1)).toBe(5);
  });

  it("counts nothing twice, and only what lies inside of the area", () => {
    let t = withFinds(withKind(start()), 2, { example: { x: 0.7, y: 0.4, r: 0.05 }, found: [find(0.7, 0.4), find(0.1, 0.1)], clear: 1 });
    expect([countOf(t, 1), countOf(t, 2), totalOf(t)]).toEqual([4, 1, 5]);
    t = { ...t, area: [{ x: 0, y: 0 }, { x: 0.4, y: 0 }, { x: 0.4, y: 0.2 }, { x: 0, y: 0.2 }] };
    expect([countOf(t, 1), countOf(t, 2)]).toEqual([2, 0]);
    expect(withoutKind(t, 2)).toMatchObject({ active: 1, kinds: [{ id: 1 }] });
    expect(withoutKind(withoutKind(t, 2), 1).kinds).toHaveLength(1);
    const ring = Array.from({ length: 20 }, (_, i) => ({ x: 0.5 + 0.2 * Math.cos(i / 3), y: 0.4 + 0.2 * Math.sin(i / 3) }));
    expect(areaFrom(ring)!.length).toBeGreaterThan(10);
    expect(areaFrom(ring.slice(0, 3))).toBeNull();
    expect(areaFrom(Array.from({ length: 20 }, (_, i) => ({ x: i / 40, y: 0.3 })))).toBeNull(); // a stroke
  });

  it("gives another photo the same kinds, with nothing counted yet", () => {
    expect(alikeTally(named(withKind(start()), 2, "Boxes")).kinds).toMatchObject([{ id: 1, name: "", example: null, found: [] }, { id: 2, name: "Boxes", example: null }]);
  });
});

describe("what leaves the tool", () => {
  const words = { sheet: "Count things", photo: "Photo", name: "Name", count: "Count", total: "Total", locale: "en" };
  const sheet = (book: Uint8Array) => new TextDecoder().decode(unzipSync(book)["xl/worksheets/sheet1.xml"]);

  it("is a table with a sum that Excel works out by itself", async () => {
    const two = sheet(await countBook([{ photo: "Shelf 3", name: "Boxes", count: 12 }, { photo: "Shelf 4", name: "Tins", count: 30 }], words));
    expect(two).toContain("<f>SUM(C2:C3)</f><v>42</v>");
    expect(two).toContain("Shelf 3");
    // Nobody gave names: no column without anything in it.
    const plain = sheet(await countBook([{ photo: "Shelf 3", name: "", count: 12 }], words));
    expect(plain).toContain("<f>SUM(B2:B2)</f><v>12</v>");
    expect(plain).not.toContain(">Name<");
  });

  it("names kinds only when there are several, or somebody did", () => {
    const kind = (n: number) => `Kind ${n}`;
    expect(countedKinds(start(), kind).map((k) => [k.name, k.marks.length])).toEqual([["", 4]]);
    const two = withFinds(withKind(start()), 2, { example: { x: 0.7, y: 0.4, r: 0.05 }, found: [find(0.7, 0.4)], clear: 1 });
    expect(countedKinds(named(two, 1, " Pipes "), kind).map((k) => [k.name, k.marks.length])).toEqual([["Pipes", 4], ["Kind 2", 1]]);
    const total = (n: number) => `${n} in all`;
    expect(countText([{ photo: "a", kinds: [{ name: "Pipes", count: 4 }] }], total)).toBe("Pipes 4");
    expect(countText([{ photo: "a", kinds: [{ name: "Pipes", count: 4 }, { name: "Bars", count: 2 }] }, { photo: "b", kinds: [{ name: "", count: 5 }] }], total)).toBe("a  Pipes 4, Bars 2  = 6\nb  5\n11 in all");
  });
});

describe("the desk", () => {
  const ready = (desk: CountDesk) => waitFor(() => expect(desk.get()).toMatchObject({ opening: false }));

  it("leads back through everything, to the photo it happened on, and leaves names alone", async () => {
    const desk = new CountDesk([photo("a.jpg"), photo("few.jpg")]);
    desk.show(0);
    await ready(desk);
    await desk.look(at(3));
    expect(totalOf(desk.get().tallies[0]!)).toBe(COINS.length);
    desk.tap(at(5), 0.01);
    desk.show(1);
    await ready(desk);
    await desk.look(at(3));
    desk.name(1, "Coins");
    expect(desk.get().tallies.map(totalOf)).toEqual([COINS.length - 1, 9]);
    desk.undo();
    desk.undo();
    await ready(desk);
    expect(desk.get()).toMatchObject({ at: 0, redoable: true });
    expect(desk.get().tallies.map(totalOf)).toEqual([COINS.length, 0]);
    expect(desk.get().tallies.map((t) => t.kinds[0]!.name)).toEqual(["Coins", "Coins"]);
    desk.redo();
    desk.redo();
    await ready(desk);
    expect(desk.get()).toMatchObject({ at: 1, redoable: false });
    expect(desk.get().tallies.map(totalOf)).toEqual([COINS.length - 1, 9]);
    desk.close();
  });

  it("takes a slider that is drawn along for one step", async () => {
    const desk = new CountDesk([photo("a.jpg")]);
    desk.show(0);
    await ready(desk);
    await desk.look(at(3));
    for (const v of [0.6, 0.7, 0.8]) desk.cut(v);
    desk.undo();
    expect(desk.get().tallies[0]!.kinds[0]!.cut).toBe(CUT);
    desk.undo();
    expect(desk.get()).toMatchObject({ undoable: false, tallies: [{ kinds: [{ example: null }] }] });
    desk.close();
  });

  it("goes on after the engine has lost the photo, and with photos that came or went", async () => {
    const { releaseScans } = await import("../src/lib/scan/client.ts");
    const desk = new CountDesk([photo("a.jpg")]);
    desk.show(0);
    await ready(desk);
    await desk.look(at(3));
    releaseScans([(desk as unknown as { key: string }).key]);
    await desk.look({ ...at(3), r: 0.03 }, true);
    expect(desk.get()).toMatchObject({ broke: false, pending: null });
    desk.add([photo("few.jpg")]);
    await ready(desk);
    expect(desk.get()).toMatchObject({ at: 1, photos: [{ name: "a" }, { name: "few" }] });
    await desk.look(at(3));
    desk.drop(0);
    expect(desk.get()).toMatchObject({ at: 0, photos: [{ name: "few" }] });
    desk.undo();
    expect(desk.get().tallies.map(totalOf)).toEqual([0]);
    desk.close();
  });
});

describe("the page", () => {
  const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
  const open = async (...files: File[]) => {
    const user = userEvent.setup();
    renderApp("/tools/count");
    await user.upload(await screen.findByTestId("tool-file-input", {}, { timeout: 10_000 }), files);
    return user;
  };
  const layer = () =>
    waitFor(() => {
      const el = document.querySelector<HTMLElement>(".tally");
      expect(el).not.toBeNull();
      Object.defineProperty(el!, "clientWidth", { value: W, configurable: true });
      el!.getBoundingClientRect = () => ({ left: 0, top: 0, width: W, height: H }) as DOMRect;
      return el!;
    });
  const click = async (i: number) => fireEvent.click(await layer(), { clientX: COINS[i]!.x, clientY: COINS[i]!.y });

  it("counts from one click, and gives photo, table and text", async () => {
    const user = await open(photo("Shelf 3.jpg"));
    await screen.findByText("Pick one of the things to count");
    expect(button("Download picture").disabled).toBe(true);
    await click(2);
    await waitFor(() => expect(document.querySelector(".count-head strong")!.textContent).toBe("22"), { timeout: 15_000 });
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), "Coins");
    await user.click(button("Download picture"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ name: "Shelf 3 (counted).jpg", mime: "image/jpeg" });
    await user.click(button("Download Excel table"));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]!.name).toBe("Shelf 3 (counted).xlsx");
    await user.click(button("Copy numbers"));
    expect(await navigator.clipboard.readText()).toBe("Coins 22");
    await user.click(button("Undo"));
    await screen.findByText("Pick one “Coins”");
  });

  it("counts several photos, one in view, and puts them into one PDF", async () => {
    const user = await open(photo("a.jpg"), photo("few.jpg"));
    await click(2);
    await waitFor(() => expect(document.querySelector(".count-head strong")!.textContent).toBe("22"), { timeout: 15_000 });
    await user.click(button("few"));
    await waitFor(() => expect(document.querySelector(".count-head strong")).toBeNull());
    await click(2);
    await waitFor(() => expect(document.querySelector(".count-head strong")!.textContent).toBe("9"), { timeout: 15_000 });
    screen.getByText("31 in all");
    await user.click(button("Download PDF"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.name).toMatch(/^Counts \d{4}-\d\d-\d\d\.pdf$/);
    await user.click(button("Remove: a"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "few" })).toBeNull()); // a single photo needs no strip
  });

  it("says that a photo can't be opened, and tries again", async () => {
    const user = await open(photo("broken.jpg"));
    await screen.findAllByText("This photo can’t be opened");
    await user.click(button("Try again"));
    await screen.findAllByText("This photo can’t be opened");
  });
});
