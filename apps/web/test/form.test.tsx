import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPage } from "@freedomscan/ocr";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import { extractText, imagesToPdf, listFormFields } from "@freedomscan/pdf";
import { editionOf, type RegionCode } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { dropStep, firstStep, layersIn, NOTHING, placed, shiftOf, step, stepBack, stepForward, withAnswer, withBlank, withShift, withSignature } from "../src/features/tools/form/answers.ts";
import { tickWords } from "../src/features/tools/form/look.ts";
import enMessages from "../src/i18n/locales/en/index.ts";
import { buildMiniPdf, textWidth } from "../src/lib/miniPdf.ts";
import { installCanvas, jpegHead } from "./canvas.ts";
import { localConfig, pdfFile, samplePdf } from "./helpers.tsx";

/** What the page looks like: there is no canvas to draw it on here. White, until a test says more. */
const paper = vi.hoisted(() => ({ pixels: null as { width: number; height: number; data: Uint8ClampedArray } | null }));
vi.mock("../src/lib/forms/find.ts", async () => {
  const { findBlanks } = await import("@freedomscan/ocr/blanks");
  type Blanks = typeof import("../src/lib/forms/find.ts").blanksOn;
  const blanksOn: Blanks = async (_pdf, { page, width, height, lines }, fields, region) => {
    const pixels = paper.pixels ?? { width: 600, height: 800, data: new Uint8ClampedArray(600 * 800 * 4).fill(255) };
    return findBlanks({ page, width, height, lines, pixels, ...(fields.length ? { fields } : {}) }, { region });
  };
  return { blanksOn };
});
/** The browser's text reader, without its networks. */
vi.mock("../src/lib/read/reader.ts", () => ({ readerState: async () => ({ kind: "missing", bytes: 29_438_547 }), prepareReader: vi.fn() }));
const saved = vi.hoisted(() => [] as { name: string; bytes: Uint8Array }[]);
vi.mock("../src/lib/download.ts", async (original) => ({
  ...(await original<typeof import("../src/lib/download.ts")>()),
  downloadBytes: (bytes: Uint8Array, name: string) => void saved.push({ name, bytes }),
}));

/** A transform that changes nothing. */
const SAME = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse: () => SAME, multiply: () => SAME } as unknown as DOMMatrix;

beforeAll(() => {
  installCanvas();
  // Letters leave a mark: a signature without any ink is none.
  const plain = HTMLCanvasElement.prototype.getContext as unknown as () => CanvasRenderingContext2D;
  const more = ["save", "restore", "scale", "transform", "setTransform", "resetTransform", "moveTo", "lineTo", "quadraticCurveTo", "bezierCurveTo", "arcTo", "closePath", "rect", "ellipse", "clip", "clearRect", "strokeRect", "strokeText"];
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    const g = Object.assign(plain.call(this), Object.fromEntries(more.map((name) => [name, () => undefined])));
    const mark = { width: 60, height: 20, data: new Uint8ClampedArray(60 * 20 * 4).fill(255) } as unknown as ImageData;
    return Object.assign(g, { getTransform: () => SAME, fillText: (_text: string, x: number, y: number) => g.putImageData(mark, Math.round(x), Math.round(y)) });
  } as unknown as HTMLCanvasElement["getContext"];
  vi.stubGlobal(
    "Image",
    class {
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
});
beforeEach(() => {
  paper.pixels = null;
  saved.length = 0;
});

function open(path: string, { region = "intl-us", store = new MemoryStore() }: { region?: RegionCode; store?: MemoryStore } = {}) {
  render(<App initialEntries={[path]} config={{ ...localConfig, region, edition: editionOf(region) }} locale="en" messages={enMessages} store={store} initialPrefs={{ onboarded: true }} />);
  return store;
}
async function upload(file: File, opts?: Parameters<typeof open>[1]) {
  const user = userEvent.setup();
  open("/tools/fill-form", opts);
  await user.upload(await screen.findByTestId("tool-file-input"), [file]);
  return user;
}
const onPage = () =>
  waitFor(() => {
    const pages = document.querySelector<HTMLElement>(".form-pages");
    expect(pages).not.toBeNull();
    return within(pages!);
  });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** Closes the form and takes the file it became. */
async function finish(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button("Finish"));
  await user.click(await screen.findByRole("button", { name: "Download" }, { timeout: 8000 }));
  return saved.at(-1)!;
}
const pictures = (bytes: Uint8Array) => (new TextDecoder("latin1").decode(bytes).match(/\/Subtype\s*\/Image/g) ?? []).length;

/** A page of print with a line to write on behind every label, and what it looks like. */
function printed(rows: readonly (readonly [label: string, x: number, y: number, to: number])[]): File {
  const [width, height, k] = [600, 800, 2];
  const data = new Uint8ClampedArray(width * k * height * k * 4).fill(255);
  const lines = rows.map(([text, x, y, to]) => ({ text, from: x + textWidth(text, 13) + 6, x, y, to }));
  for (const l of lines) for (let y = 2 * l.y + 2; y < 2 * l.y + 4; y++) for (let x = Math.round(2 * l.from); x < 2 * l.to; x++) data.fill(20, (y * width * k + x) * 4, (y * width * k + x) * 4 + 3);
  paper.pixels = { width: width * k, height: height * k, data };
  const { bytes } = buildMiniPdf([{ widthPt: width, heightPt: height, lines: [{ text: "Library card", size: 22, at: { x: 230, y: 80 } }, ...lines.map((l) => ({ text: l.text, size: 13, at: { x: l.x, y: l.y } }))] }]);
  return pdfFile("library.pdf", bytes);
}
const LIBRARY = [
  ["Name", 60, 160, 300],
  ["Phone", 320, 160, 540],
  ["Date of birth", 60, 200, 300],
  ["Email", 320, 200, 540],
  ["Signature", 60, 300, 300],
] as const;

/** One page with two text fields (the second one with a label), a checkbox and a place to sign. `print`: the words behind the box. */
function formFile(print = ""): File {
  const words = `BT /Helv 12 Tf 82 503 Td (${print}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R 7 0 R] /DR << /Font << /Helv 8 0 R >> >> /DA (/Helv 0 Tf 0 g) >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Annots [4 0 R 5 0 R 6 0 R 7 0 R] /Resources << /Font << /Helv 8 0 R >> >>${print ? " /Contents 10 0 R" : ""} >>`,
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (form.given_name[0]) /Rect [60 600 300 624] /P 3 0 R /F 4 >>",
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (f2) /TU (City) /Rect [60 700 300 724] /P 3 0 R /F 4 >>",
    "<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree) /Rect [60 500 76 516] /P 3 0 R /F 4 /AS /Off /AP << /N << /Yes 9 0 R /Off 9 0 R >> >> >>",
    "<< /Type /Annot /Subtype /Widget /FT /Sig /T (signature) /Rect [60 400 300 440] /P 3 0 R /F 4 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] /Length 0 >>\nstream\n\nendstream",
    ...(print ? [`<< /Length ${words.length} >>\nstream\n${words}\nendstream`] : []),
  ];
  let text = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const start = text.length;
    text += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdfFile("form.pdf", new TextEncoder().encode(text));
}

describe("what was filled in", () => {
  const blank = (name: string, more: Partial<FoundBlank> = {}): FoundBlank => ({ name, page: 1, kind: "text", look: "line", label: name, box: [0.1, 0.1, 0.4, 0.13], parts: [{ box: [0.1, 0.1, 0.4, 0.13], base: 0.127 }], ...more });
  const box = (name: string, more: Partial<FoundBlank> = {}) => blank(name, { kind: "checkbox", look: "tick", ...more });

  it("one box of a question at a time, and a field is the same in all its places", () => {
    const all = [box("m", { group: "sex" }), box("f", { group: "sex" }), blank("a", { field: "city" }), blank("b", { field: "city", again: true })];
    let a = withAnswer(NOTHING, all, all[0]!, true);
    a = withAnswer(a, all, all[1]!, true);
    a = withAnswer(a, all, all[2]!, "Tainan");
    expect(Object.fromEntries(a.values)).toEqual({ m: false, f: true, a: "Tainan", b: "Tainan" });
    // The same once more is no step.
    expect(withAnswer(a, all, all[2]!, "Tainan")).toBe(a);
  });

  it("every step can be taken back, and typing is one", () => {
    const b = blank("a");
    const type = (s: ReturnType<typeof firstStep>, v: string) => step(s, withAnswer(s.now, [b], b, v), "write:a");
    let s = type(type(firstStep(NOTHING), "A"), "Al");
    expect(s.past).toHaveLength(1);
    s = step(s, withShift(s.now, b, { x: 0.1, y: 0, size: 1 }), "move:a");
    expect(shiftOf(s.now, b).x).toBe(0.1);
    s = stepBack(s);
    expect([s.now.values.get("a"), shiftOf(s.now, b).x]).toEqual(["Al", 0]);
    expect(stepBack(s).now).toBe(NOTHING);
    expect(shiftOf(stepForward(s).now, b).x).toBe(0.1);
  });

  it("an empty blank of one's own was never there", () => {
    const own = blank("own", { label: "" });
    const s = step(firstStep(NOTHING), withBlank(NOTHING, own));
    expect(dropStep(s, "own")).toMatchObject({ past: [], now: NOTHING });
    expect(dropStep(dropStep(s, "own"), "own").now).toBe(NOTHING);
    // With words in it, it can be had back.
    const written = step(s, withAnswer(s.now, [], own, "Hello"));
    const gone = dropStep(written, "own");
    expect([gone.now.free.length, gone.now.values.size, stepBack(gone).now.values.get("own")]).toEqual([0, 0, "Hello"]);
  });

  it("stays on the paper wherever it is moved", () => {
    const b = blank("a");
    const far = withShift(NOTHING, b, { x: 9, y: -9, size: 9 });
    const [x0, y0] = placed(b, shiftOf(far, b)).box;
    expect(x0).toBeLessThan(1);
    expect(y0).toBeGreaterThan(0);
    expect(shiftOf(far, b).size).toBe(3);
  });

  it("a signature is a picture until it is taken off", () => {
    const b = blank("s", { kind: "signature" });
    const page = { high: 1333, size: 16 };
    const ink = { id: "i", url: "", width: 300, height: 100 };
    expect(layersIn(NOTHING, b, page, "#000000")).toEqual([]);
    const a = withSignature(NOTHING, b, ink);
    expect(layersIn(a, b, page, "#000000")).toHaveLength(1);
    expect(withAnswer(a, [b], b, false).signed.size).toBe(0);
  });
});

describe("the words of a box to tick", () => {
  /** A line of print, ten units a sign, from `x`. */
  const line = (text: string, x: number, y = 100) => ({ text, vertical: false, bounds: [x, y, x + 10 * text.length, y + 12], spans: Array.from(text).flatMap((_, i) => [i / text.length, (i + 1) / text.length]) }) as unknown as DocPage["lines"][number];
  const box = (label: string, x: number, y = 100): FoundBlank => ({ name: label, page: 1, kind: "checkbox", look: "tick", label, box: [x / 1000, y / 1000, (x + 10) / 1000, (y + 10) / 1000], parts: [] });
  const on = (lines: DocPage["lines"], blanks: FoundBlank[]) => new Map([...tickWords(blanks, { lines, width: 1000, height: 1000 })].map(([name, [x0, , x1]]) => [name, [Math.round(x0 * 1000), Math.round(x1 * 1000)]]));

  it("stand behind it, or in front of it, and are nobody else's", () => {
    // The box is a sign of the line itself, or drawn.
    expect(on([line("飲食 □葷 □素食", 0)], [box("葷", 30), box("素食", 60)])).toEqual(new Map([["葷", [40, 50]], ["素食", [70, 90]]]));
    expect(on([line("Yes", 0), line("No", 60)], [box("Yes", 35), box("No", 85)])).toEqual(new Map([["Yes", [0, 30]], ["No", [60, 80]]]));
  });

  it("are taken as far as the first line goes, and never guessed", () => {
    expect(on([line("I agree to the", 15), line("rules", 15, 115)], [box("I agree to the rules", 0)])).toEqual(new Map([["I agree to the rules", [15, 155]]]));
    expect(on([line("Something else", 15), line("agree", 15, 300)], [box("agree", 0)])).toEqual(new Map());
  });
});

describe("filling in a form", () => {
  it("into the fields of the file, right on the page", async () => {
    const user = await upload(formFile());
    const page = await onPage();
    const city = (await page.findByLabelText("City")) as HTMLInputElement;
    const name = page.getByLabelText("given name") as HTMLInputElement;
    expect(screen.getByRole("heading", { name: "4 blanks found" })).toBeTruthy();
    expect(button("Finish").disabled).toBe(true);

    // From the top of the page down, whatever the order in the file.
    await user.click(button("Next empty"));
    expect(document.activeElement).toBe(city);
    await user.type(city, "Springfield{Enter}");
    expect(document.activeElement).toBe(name);
    await user.type(name, "Alice");
    await user.click(page.getByLabelText("agree"));
    expect(screen.getByRole("heading", { name: "3 of 4 filled in" })).toBeTruthy();
    // Nothing is signed by itself.
    expect(page.getByRole("button", { name: /^Sign: / }).dataset["state"]).toBe("empty");

    const file = await finish(user);
    expect(file.name).toBe("form (filled).pdf");
    const values = Object.fromEntries((await listFormFields(file.bytes)).map((f) => [f.name, f.value]));
    expect(values).toMatchObject({ f2: "Springfield", "form.given_name[0]": "Alice", agree: true });

    // Back to the page, nothing lost.
    await user.click(button("Go on editing"));
    expect(((await onPage()).getByLabelText("City") as HTMLInputElement).value).toBe("Springfield");
  });

  it("on the lines of a page of print, with words the search finds", async () => {
    const user = await upload(printed(LIBRARY));
    const page = await onPage();
    await user.type(await page.findByLabelText("Name"), "Alice Lee");
    expect(page.getByLabelText("Signature", { exact: false }).tagName).toBe("BUTTON");
    // Where the form has nothing.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 800 } as DOMRect);
    fireEvent.click(document.querySelector(".form-ground")!, { clientX: 200, clientY: 600 });
    vi.restoreAllMocks();
    const free = await page.findByLabelText("Text");
    await waitFor(() => expect(document.activeElement).toBe(free));
    await user.type(free, "Second floor");
    const { bytes } = await finish(user);
    const [text] = await extractText(bytes);
    expect(text!.text).toContain("Library card");
    expect(text!.text).toContain("Alice Lee");
    expect(text!.text).toContain("Second floor");
    expect(pictures(bytes)).toBeGreaterThanOrEqual(2);
  });

  it("a finger beside a small box ticks it, beside a line it writes there, and elsewhere it begins a text of its own", async () => {
    await upload(formFile());
    const page = await onPage();
    const agree = (await page.findByLabelText("agree")) as HTMLInputElement;
    const ground = document.querySelector(".form-ground")!;
    // On a phone the page is 300 pixels wide, and the box eight.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 300, height: 400 } as DOMRect);
    const touch = (clientX: number, clientY: number, pointerType = "touch") => {
      fireEvent.pointerDown(ground, { pointerType });
      fireEvent.click(ground, { clientX, clientY });
    };
    touch(52, 156);
    expect(agree.checked).toBe(true);
    touch(24, 138);
    expect(agree.checked).toBe(false);
    touch(80, 58);
    const city = page.getByLabelText("City");
    expect(document.activeElement).toBe(city);
    // Beside the line somebody writes on means: enough.
    touch(80, 58);
    expect(page.queryByLabelText("Text")).toBeNull();
    fireEvent.blur(city);
    touch(52, 156);
    expect(agree.checked).toBe(true);
    // A mouse aims better: this is a place of its own, and nobody writes in a box that would have to be left first.
    touch(52, 156, "mouse");
    expect(agree.checked).toBe(true);
    vi.restoreAllMocks();
    await waitFor(() => expect(document.activeElement).toBe(page.getByLabelText("Text")));
  });

  it("the words behind a box belong to it", async () => {
    const user = await upload(formFile("Send me the news"));
    const page = await onPage();
    const news = (await page.findByLabelText("Send me the news")) as HTMLInputElement;
    const words = document.querySelector<HTMLLabelElement>(".blank-words")!;
    expect(words.control).toBe(news);
    // Where they are printed.
    expect(parseFloat(words.style.left)).toBeCloseTo((100 * 82) / 600, 0);
    expect(parseFloat(words.style.width)).toBeCloseTo((100 * textWidth("Send me the news", 12)) / 600, 0);
    await user.click(words);
    expect(news.checked).toBe(true);
    expect(page.queryByLabelText("Text")).toBeNull();
  });

  it("a click that came to nothing leaves nothing behind", async () => {
    const user = await upload(printed(LIBRARY));
    const page = await onPage();
    await page.findByLabelText("Name");
    await user.click(button("Add text"));
    await waitFor(() => expect(document.activeElement).toBe(page.getByLabelText("Text")));
    await user.click(page.getByLabelText("Phone"));
    expect(page.queryByLabelText("Text")).toBeNull();
    expect(button("Undo").disabled).toBe(true);
  });

  it("from a card made of the passport in the library, and what is not certain is named", async () => {
    const user = await upload(printed([...LIBRARY.slice(0, 4), ["Passport number", 60, 240, 300], ["Signature", 60, 300, 300], ["Date", 320, 300, 540]]));
    const page = await onPage();
    await page.findByLabelText("Name");
    await user.click(button("Fill in my details"));
    const card = within(await screen.findByRole("dialog", { name: "New card" }));
    // Looked at before it is kept: where it is from, and the number hidden until somebody wants to see it.
    expect(await card.findByText("Wang Ming")).toBeTruthy();
    expect(card.getAllByText(/^Passport, /).length).toBeGreaterThan(3);
    expect(card.queryByText("X12345678")).toBeNull();
    await user.click(card.getByRole("button", { name: "Show Passport number" }));
    expect(card.getByText("X12345678")).toBeTruthy();
    await user.click(card.getByRole("button", { name: "Keep on the card" }));

    const value = (label: string) => (page.getByLabelText(label) as HTMLInputElement).value;
    await waitFor(() => expect(value("Name")).toBe("Wang Ming"));
    // No form says here which of the numbers is the month.
    expect(value("Date of birth")).toBe("14 Mar 1990");
    expect(value("Passport number")).toBe("X12345678");
    expect(page.getByRole("button", { name: "Sign: Signature" }).dataset["state"]).toBe("empty");
    // Today is a guess: it says so, here and beside the page.
    expect(page.getByLabelText("Date").dataset["state"]).toBe("look");
    const check = within(screen.getByRole("heading", { name: "Please check" }).parentElement!);
    await user.click(check.getByRole("button", { name: /Date/ }));
    expect(document.activeElement).toBe(page.getByLabelText("Date"));

    // What the form asks for and the passport does not have, is added to the card and lands on the form.
    expect(document.querySelector(".form-missing p")!.textContent).toBe("Not on the card yet: Mobile phone, Email");
    await user.click(button("Add to the card"));
    const more = within(await screen.findByRole("dialog"));
    await user.type(more.getByLabelText("Mobile phone"), "555 0100");
    await user.click(more.getByRole("button", { name: "Keep on the card" }));
    await waitFor(() => expect(value("Phone")).toBe("555 0100"));

    // All that the card filled in goes away in one step.
    const steps = within(document.querySelector<HTMLElement>(".form-tools")!);
    await user.click(steps.getByRole("button", { name: "Undo" }));
    expect([value("Phone"), value("Name")]).toEqual(["", "Wang Ming"]);
    await user.click(steps.getByRole("button", { name: "Undo" }));
    expect(value("Name")).toBe("");
    await user.click(steps.getByRole("button", { name: "Redo" }));
    expect(value("Name")).toBe("Wang Ming");
  });

  it("what had to be typed is asked for once and kept for the next form", async () => {
    const store = new MemoryStore();
    const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (k) => k, docType: (k) => k }, seedSamples: false });
    await ds.createProfileCard({ relation: "self", displayName: "Alice Lee", values: [{ key: "fullName", value: "Alice Lee", sensitive: false, confirmedAt: "2026-01-01T00:00:00Z" }] });
    const user = await upload(printed(LIBRARY), { store });
    const page = await onPage();
    await page.findByLabelText("Name");
    await user.click(button("Fill in my details"));
    await user.type(page.getByLabelText("Phone"), "555 0100");
    // Added while the form is open: what stands on it already doesn't have to be typed again.
    await user.click(button("Add to the card"));
    const half = within(await screen.findByRole("dialog"));
    expect((half.getByLabelText("Mobile phone") as HTMLInputElement).value).toBe("555 0100");
    await user.click(half.getByRole("button", { name: "Close" }));
    await user.type(page.getByLabelText("Email"), "alice@example.org");
    await user.click(button("Finish"));
    expect(await screen.findByText("Keep for next time: Mobile phone, Email", {}, { timeout: 8000 })).toBeTruthy();
    await user.click(button("Add to the card"));
    const card = within(await screen.findByRole("dialog"));
    expect((card.getByLabelText("Email") as HTMLInputElement).value).toBe("alice@example.org");
    await user.click(card.getByRole("button", { name: "Keep on the card" }));
    await waitFor(async () => expect((await ds.listProfileCards())[0]!.values.map((v) => [v.key, v.value])).toEqual([["fullName", "Alice Lee"], ["phone", "555 0100"], ["email", "alice@example.org"]]));
    // Known now: there is nothing left to ask.
    await waitFor(() => expect(screen.queryByText(/^Keep for next time/)).toBeNull());
  });

  it("other values are one key away from the blank", async () => {
    const store = new MemoryStore();
    const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (k) => k, docType: (k) => k }, seedSamples: false });
    const at = "2026-01-01T00:00:00Z";
    const values = (name: string, phone: string) => ([["fullName", name], ["phone", phone]] as const).map(([key, value]) => ({ key, value, sensitive: false, confirmedAt: at }));
    await ds.createProfileCard({ relation: "self", displayName: "Alice Lee", values: values("Alice Lee", "555 0100") });
    await ds.createProfileCard({ relation: "child", displayName: "Ben Lee", values: values("Ben Lee", "555 0199") });
    const user = await upload(printed([...LIBRARY, ["Emergency contact", 60, 360, 400]]), { store });
    const page = await onPage();
    await page.findByLabelText("Name");
    // One card for each person: whose details go in is asked right here.
    await user.click(button(/Ben Lee/));
    await waitFor(() => expect((page.getByLabelText("Name") as HTMLInputElement).value).toBe("Ben Lee"));
    // Somebody else is not filled in unasked.
    const other = page.getByLabelText("Emergency contact") as HTMLInputElement;
    expect(other.value).toBe("");
    await user.click(other);
    expect(within(page.getByRole("group", { name: "Suggestions for Emergency contact" })).getByRole("button", { name: "Alice Lee" })).toBeTruthy();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(other.value).toBe("Alice Lee");
    expect(document.activeElement).toBe(other);
  });

  it("a line to sign asks for a signature, and it goes on the page as a picture", async () => {
    const user = await upload(printed(LIBRARY));
    const page = await onPage();
    await user.click(await page.findByRole("button", { name: "Sign: Signature" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Sign here" }));
    expect((sheet.getByRole("button", { name: "Use this signature" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(sheet.getByText("Type"));
    await user.type(sheet.getByRole("textbox"), "Alice Lee");
    await waitFor(() => expect((sheet.getByRole("button", { name: "Use this signature" }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(sheet.getByRole("button", { name: "Use this signature" }));
    expect(page.getByRole("button", { name: "Sign: Signature" }).dataset["state"]).toBe("done");
    expect(pictures((await finish(user)).bytes)).toBeGreaterThanOrEqual(1);
    // The next one is a click away, and it can be taken off again.
    await user.click(button("Go on editing"));
    await user.click(await (await onPage()).findByRole("button", { name: "Sign: Signature" }));
    const again = within(await screen.findByRole("dialog", { name: "Sign here" }));
    expect(again.getByRole("button", { name: "Use the last one again" })).toBeTruthy();
    await user.click(again.getByRole("button", { name: "Take the signature off" }));
    expect((await onPage()).getByRole("button", { name: "Sign: Signature" }).dataset["state"]).toBe("empty");
  });

  it("the filled form is a new version of the document it was", async () => {
    const store = new MemoryStore();
    const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (k) => k, docType: (k) => k }, seedSamples: false });
    const folderId = (await ds.listFolders()).find((f) => f.systemKey === "inbox")!.id;
    const file = printed(LIBRARY);
    const doc = await ds.createDocument({ file, fileName: "library.pdf", title: "Library", type: "form", folderId, pages: 1, source: { kind: "upload" }, text: [{ page: 1, text: "Library card" }], fields: [] });
    const user = userEvent.setup();
    open("/tools/fill-form", { store });
    await user.click(await screen.findByRole("button", { name: /Library/ }));
    await user.type(await (await onPage()).findByLabelText("Name"), "Alice Lee");
    await user.click(button("Finish"));
    await user.click(await screen.findByRole("button", { name: "Save as a new version" }, { timeout: 8000 }));
    await screen.findByText("Saved. The version before is still there.");
    const now = await ds.getDocument(doc.id);
    expect(now.versions.map((v) => v.reason)).toEqual([undefined, "Fill in a form"]);
    expect((await ds.search({ q: "Alice" })).hits).toHaveLength(1);
  });

  it("says so when there is nothing to fill in, and can be written on all the same", async () => {
    const user = await upload(pdfFile("letter.pdf", samplePdf(["Dear Alice,", "see you on Monday."])));
    expect(await screen.findByRole("heading", { name: "No blanks found" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fill in my details" })).toBeNull();
    await user.click(button("Add text"));
    const page = await onPage();
    await user.type(await page.findByLabelText("Text"), "Yes");
    expect((await extractText((await finish(user)).bytes))[0]!.text).toContain("Yes");
  });

  it("a page that is only a picture is read first, or written on without", async () => {
    const user = await upload(pdfFile("scan.pdf", await imagesToPdf([{ image: { bytes: jpegHead(1200, 1600), mimeType: "image/jpeg", width: 1200, height: 1600 } }])));
    await user.click(await screen.findByRole("button", { name: "Without looking" }));
    expect(await screen.findByRole("heading", { name: "No blanks found" })).toBeTruthy();
    expect(button("Add text").disabled).toBe(false);
  });
});

describe("data cards", () => {
  it("are listed with their papers, numbers hidden until asked for, and go when they are deleted", async () => {
    const user = userEvent.setup();
    open("/settings/profile-cards");
    await user.click(await screen.findByRole("button", { name: "New card" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New card" }));
    await dialog.findByText("Wang Ming");
    // Typed over, before it is kept.
    await user.click(dialog.getByRole("button", { name: "Edit: Name" }));
    await user.clear(dialog.getByLabelText("Name"));
    await user.type(dialog.getByLabelText("Name"), "王明");
    await user.click(dialog.getByRole("button", { name: "Keep on the card" }));
    expect(await screen.findByRole("heading", { name: "王明" })).toBeTruthy();
    expect(screen.queryByText("X12345678")).toBeNull();
    await user.click(button("Show Passport number"));
    expect(screen.getByText("X12345678")).toBeTruthy();
    expect((await screen.findAllByRole("link", { name: /^Passport, / }))[0]!.getAttribute("href")).toMatch(/^\/d\//);
    await user.click(button("Delete this card: 王明"));
    await user.click(within(await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))).getByRole("button", { name: "Delete this card" }));
    expect(await screen.findByText("Fill in forms with one click")).toBeTruthy();
  });

  it("in China keep the number of an identity paper only after a yes of its own", async () => {
    const user = userEvent.setup();
    const store = open("/settings/profile-cards", { region: "cn" });
    const make = async () => {
      await user.click(await screen.findByRole("button", { name: "New card" }));
      const dialog = within(await screen.findByRole("dialog", { name: "New card" }));
      await dialog.findByText("Wang Ming");
      await user.click(dialog.getByRole("button", { name: "Keep on the card" }));
      return within(await screen.findByRole("dialog", { name: "Keep ID numbers on the card?" }).catch(() => screen.findByRole("alertdialog")));
    };
    await user.click((await make()).getByRole("button", { name: "Keep the rest only" }));
    expect(await screen.findByRole("heading", { name: "Wang Ming" })).toBeTruthy();
    const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (k) => k, docType: (k) => k }, seedSamples: false });
    const [first] = await ds.listProfileCards();
    expect(first!.values.map((v) => v.key)).not.toContain("passportNumber");
    expect(first!.sensitiveConsentAt).toBeUndefined();
    await ds.deleteProfileCard(first!.id);
  });
});
