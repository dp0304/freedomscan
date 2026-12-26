import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PhotoOptions } from "../src/capture/cleanup.ts";
import { DecodeError } from "../src/capture/photoErrors.ts";
import { PageCollector } from "../src/capture/PageCollector.tsx";
import type { MadePhoto } from "../src/capture/photo.ts";
import type { CapturedPage } from "../src/capture/types.ts";
import { fakePage, msg, renderWithApp } from "./helpers.tsx";

/** Photos on their way, as the test ends them. */
interface Way {
  name: string;
  opts: PhotoOptions;
  done(made?: MadePhoto): void;
  fail(why: Error): void;
}
let ways: Way[] = [];
vi.mock("../src/capture/cleanup.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/cleanup.ts")>()),
  warmUp: () => undefined,
  photoToPage: (file: File, _wish: unknown, opts: PhotoOptions) =>
    new Promise<MadePhoto>((done, fail) => {
      ways.push({ name: file.name, opts, done: (made = { plain: { blob: file, width: 100, height: 140 }, scan: null }) => done(made), fail });
      opts.signal?.addEventListener("abort", () => fail(Object.assign(new Error("stopped"), { name: "AbortError" })));
    }),
}));

function Item({ maxPages = null, start = [] }: { maxPages?: number | null; start?: CapturedPage[] }) {
  const [pages, setPages] = useState<CapturedPage[]>(start);
  return (
    <PageCollector
      pages={pages}
      maxPages={maxPages}
      camera={{ open: false }}
      onCamera={() => undefined}
      onAdd={(p) => setPages((cur) => [...cur, ...p])}
      onRemove={(p) => setPages((cur) => cur.filter((x) => x.id !== p.id))}
      onRestore={() => undefined}
      onReplace={(id, page) => setPages((cur) => cur.map((x) => (x.id === id ? page : x)))}
      face={{ scene: "hero", hue: "cobalt" }}
      action={pages.length ? <button type="button">{`Use ${pages.length}`}</button> : null}
    />
  );
}

const pick = (...names: string[]) =>
  fireEvent.change(document.querySelector('input[type="file"][multiple]')!, { target: { files: names.map((n) => new File([n], n, { type: n.endsWith(".HEIC") ? "" : "image/jpeg" })) } });
/** The photo that is worked on ends, well or not. */
async function end(name: string, how?: MadePhoto | Error) {
  await waitFor(() => expect(ways.map((w) => w.name)).toContain(name));
  const way = ways.find((w) => w.name === name)!;
  ways = ways.filter((w) => w !== way);
  await act(async () => (how instanceof Error ? way.fail(how) : way.done(how)));
}
const thumbs = () => document.querySelectorAll(".thumb:not(.thumb-busy)").length;
const said = () => document.querySelector(".reading")?.textContent ?? "";

beforeEach(() => {
  ways = [];
});

describe("picking photos", () => {
  it("shows every page as soon as it is there; what is picked meanwhile waits its turn, and no page is left out", async () => {
    renderWithApp(<Item />);
    pick("a.jpg", "b.jpg");
    expect(said()).toContain(msg("item.reading", { n: 1, total: 2 }));
    pick("c.jpg");
    expect(said()).toContain(msg("item.reading", { n: 1, total: 3 }));
    await end("a.jpg");
    expect(thumbs()).toBe(1);
    expect(said()).toContain(msg("item.reading", { n: 2, total: 3 }));
    // One after the other, and nothing to press that would leave out the others.
    expect(ways.map((w) => w.name)).toEqual(["b.jpg"]);
    expect(screen.queryByRole("button", { name: "Use 1" })).toBeNull();
    await end("b.jpg");
    await end("c.jpg");
    expect(thumbs()).toBe(3);
    expect(said()).toBe("");
    expect(screen.getByRole("button", { name: "Use 3" })).toBeTruthy();
  });

  it("says what is being done and how far it is, with the photo to look at meanwhile", async () => {
    renderWithApp(<Item />);
    pick("a.jpg", "b.jpg");
    await end("a.jpg");
    await waitFor(() => expect(ways).toHaveLength(1));
    const { opts } = ways[0]!;
    act(() => opts.plain!({ blob: new Blob(["b"]), width: 100, height: 140 }));
    expect(document.querySelector(".thumb-busy img")).toBeTruthy();
    act(() => void opts.step!("clean"));
    expect(said()).toContain(msg("item.step.clean"));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("75");
  });

  it("stops at once: the pages that are there stay, the others are not read", async () => {
    renderWithApp(<Item />);
    pick("a.jpg", "b.jpg", "c.jpg");
    await end("a.jpg");
    await waitFor(() => expect(ways).toHaveLength(1));
    const { signal } = ways[0]!.opts;
    fireEvent.click(screen.getByRole("button", { name: msg("item.stop") }));
    expect(signal!.aborted).toBe(true);
    expect(said()).toBe("");
    expect(screen.getByRole("button", { name: "Use 1" })).toBeTruthy();
    await act(async () => undefined);
    expect(ways.map((w) => w.name)).toEqual(["b.jpg"]);
    // …and it takes the next ones.
    pick("d.jpg");
    await end("d.jpg");
    expect(thumbs()).toBe(2);
  });

  it("names what can't be opened, says what to do about an iPhone's photo, and reads the rest", async () => {
    renderWithApp(<Item />);
    pick("IMG_1.HEIC", "broken.jpg", "b.jpg");
    await end("IMG_1.HEIC", new DecodeError("heic"));
    await end("broken.jpg", new DecodeError("jpeg"));
    await end("b.jpg");
    expect(thumbs()).toBe(1);
    expect(screen.getByText(msg("item.heic", { name: "IMG_1.HEIC" }))).toBeTruthy();
    expect(screen.getByText(msg("item.fileUnreadable", { name: "broken.jpg" }))).toBeTruthy();
  });

  it("tells about several iPhone photos in one sentence: they all need the same thing done", async () => {
    renderWithApp(<Item />);
    const names = Array.from({ length: 6 }, (_, i) => `IMG_${i + 1}.HEIC`);
    pick(...names, "broken.jpg");
    for (const name of names) await end(name, new DecodeError("heic"));
    await end("broken.jpg", new DecodeError("jpeg"));
    expect(screen.getByText(msg("item.heicMany", { names: "IMG_1.HEIC, IMG_2.HEIC, IMG_3.HEIC…" }))).toBeTruthy();
    expect(screen.getByText(msg("item.fileUnreadable", { name: "broken.jpg" }))).toBeTruthy();
    expect(document.body.textContent!.match(/Safari/g)).toHaveLength(1);
  });

  it("keeps to the number of pages an item takes, also with what is picked later", async () => {
    renderWithApp(<Item maxPages={3} start={[fakePage()]} />);
    pick("a.jpg");
    pick("b.jpg", "c.jpg", "d.jpg");
    await end("a.jpg");
    await end("b.jpg");
    await waitFor(() => expect(said()).toBe(""));
    expect(thumbs()).toBe(3);
    expect(ways).toEqual([]);
    expect(screen.getByText(msg("item.someSkipped", { count: 2, max: 3 }))).toBeTruthy();
  });
});
