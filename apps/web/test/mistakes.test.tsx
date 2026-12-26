/** The mistake book: questions framed here and questions that came from the phone are one book. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { extractText, getPdfInfo } from "@freedomscan/pdf";
import type { Box, Field } from "@freedomscan/schema";
import { MathText, mathParts } from "../src/components/MathText.tsx";
import { LocalDataSource } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { addDays, isoDate } from "../src/lib/dates.ts";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";
import { changeQuestion, comingUp, inkBounds, keepQuestion, questionOfDocument, questionOfNote, readBook, removeQuestion, reviewedFields, subjectChoices, subjectKey, subjectsOf, wordsIn } from "../src/features/tools/mistakes.ts";
import { canvasOf, installCanvas } from "./canvas.ts";
import { pdfFile, renderApp, samplePdf } from "./helpers.tsx";

installCanvas({ copies: true });
/** A page as it is drawn: white paper with black bars, which are parts of the page: the two lines of the exam below. */
const LINES = vi.hoisted(() => [254, 354].map((y): [number, number, number, number] => [72 / 612, y / 792, 200 / 612, (y + 12) / 792]));
const sheet = vi.hoisted(() => ({ ink: LINES }));
vi.mock("../src/lib/pdfjs.ts", async (original) => {
  const real = await original<typeof import("../src/lib/pdfjs.ts")>();
  const renderPageToCanvas: typeof real.renderPageToCanvas = async (pdf, n, scale, _canvas, { part: [x0, y0, x1, y1] = [0, 0, 1, 1] } = {}) => {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale });
    const [width, height] = [Math.ceil((x1 - x0) * viewport.width), Math.ceil((y1 - y0) * viewport.height)];
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [a, b, c, d] of sheet.ink) {
      const [left, right] = [a, c].map((x) => Math.min(width, Math.max(0, Math.round((x - x0) * viewport.width))));
      const [top, bottom] = [b, d].map((y) => Math.min(height, Math.max(0, Math.round((y - y0) * viewport.height))));
      for (let y = top!; y < bottom!; y++) data.fill(0, (y * width + left!) * 4, (y * width + right!) * 4);
    }
    const canvas = canvasOf({ width, height, data });
    return { canvas, ctx: canvas.getContext("2d")!, viewport, page };
  };
  // (the other build of pdf.js wants a browser)
  const openPdf: typeof real.openPdf = async (bytes) => (await import("pdfjs-dist/legacy/build/pdf.mjs")).getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pageDrawer: typeof real.pageDrawer = () => ({ pages: async () => 2, draw: async (page) => ({ url: `blob:page-${page}`, aspect: 792 / 612, points: 612 }), close: () => undefined });
  return { ...real, openPdf, pageDrawer, renderPageToCanvas };
});

/** The reader for photos: what it makes of a picture. null: nobody has fetched it into this browser. */
const reader = vi.hoisted(() => ({ makes: null as unknown, asked: [] as string[] }));
vi.mock("../src/lib/read/reader.ts", () => ({
  readerState: async () => ({ kind: reader.makes ? "stored" : "missing", bytes: 1 }),
  useReaderState: () => null,
  prepareReader: async () => void reader.asked.push("fetch"),
  forgetReader: async () => undefined,
  readPicture: async (picture: { width: number; height: number }) => (reader.asked.push(`${picture.width} x ${picture.height}`), reader.makes),
}));

afterEach(() => {
  vi.restoreAllMocks();
  sheet.ink = LINES;
  Object.assign(reader, { makes: null, asked: [] });
});

const day = (n: number) => isoDate(addDays(new Date(), n));
const known = (key: string, value: Field["value"]): Field => ({ key, value, confidence: 1, confirmed: true });
/** As the phone writes them (its src/lib/study/mistakes.ts). */
const PHONE = [
  known("subject", "Math"),
  known("knowledgePoint", "Dividing fractions"),
  known("cause", "not_understood"),
  known("reviewStatus", "reviewing"),
  known("reviewStep", 1),
  known("nextReviewDate", day(0)),
  known("answer", "$\\frac{1}{8}$ m"),
  known("explanation", "Six parts: divide by 6."),
  known("source", "Mid-term, p. 2"),
];

async function library() {
  const store = new MemoryStore();
  const ds = new LocalDataSource({ store, locale: "en", labels: { folderKey: (k: string) => (k === "mistakes" ? "Mistake book" : k), docType: (d: string) => d } as never });
  await ds.init();
  const [paper] = (await ds.listDocuments()).items;
  return { store, ds, paper: paper! };
}
const fromPhone = async (ds: LocalDataSource, fields = PHONE) => {
  const folder = (await ds.listFolders()).find((f) => f.systemKey === "mistakes")!;
  return ds.createDocument({ file: pdfFile("q.pdf"), fileName: "q.pdf", title: "Math Dividing fractions", type: "mistake", folderId: folder.id, pages: 1, fields, source: { kind: "camera" } });
};

describe("the book", () => {
  it("knows one subject by all its names, and offers the ones that are used first", () => {
    expect(["數學", "Math", "math ", "数学"].map(subjectKey)).toEqual(["math", "math", "math", "math"]);
    expect(subjectKey("Origami")).toBe("Origami");
    const all = ["Origami", "science", "science", ""].map((subject) => ({ subject }));
    expect(subjectsOf(all)).toEqual([
      { key: "science", count: 2 },
      { key: "Origami", count: 1 },
    ]);
    expect(subjectChoices(all).slice(0, 3)).toEqual(["science", "Origami", "math"]);
  });

  it("counts what was left over as today's, and nothing that is known", () => {
    const q = (nextReviewDate: string | null, status: "new" | "reviewing" | "mastered" = "reviewing") => ({ status, step: 1, nextReviewDate });
    const days = comingUp([q("2026-12-20"), q("2026-12-25"), q("2026-12-27"), q("2026-12-27"), q("2027-01-20"), q(null, "mastered")], "2026-12-25", 4);
    expect(days).toEqual([
      { day: "2026-12-25", count: 2 },
      { day: "2026-12-26", count: 0 },
      { day: "2026-12-27", count: 2 },
      { day: "2026-12-28", count: 0 },
    ]);
  });

  it("reads a question of the phone, and writes a review the way the phone does", () => {
    const q = questionOfDocument({ id: "d1", capturedAt: "2026-12-01T08:00:00.000Z", versionNumber: 3, fields: PHONE });
    expect(q).toMatchObject({ id: "d1", documentId: "d1", page: 1, box: null, subject: "math", point: "Dividing fractions", cause: "not_understood", status: "reviewing", step: 1, nextReviewDate: day(0), answer: "$\\frac{1}{8}$ m" });
    const after = reviewedFields(q, "good", new Date());
    const value = (key: string) => after.filter((f) => f.key === key).map((f) => f.value);
    expect([value("reviewStatus"), value("reviewStep"), value("nextReviewDate")]).toEqual([["reviewing"], [2], [day(7)]]);
    expect(value("source")).toEqual(["Mid-term, p. 2"]);
    expect(after).toHaveLength(PHONE.length);
  });

  it("asks for a question that came without a day, or without anything", () => {
    const q = questionOfDocument({ id: "d1", capturedAt: "2026-12-01T08:00:00.000Z", versionNumber: 1, fields: [] });
    expect(q).toMatchObject({ subject: "", cause: null, status: "new", step: 0, nextReviewDate: "2026-12-01" });
  });

  it("holds both kinds, and asks for the fields of a document only once", async () => {
    const { ds, paper } = await library();
    await ds.createMistake({ documentId: paper.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "english" });
    const doc = await fromPhone(ds);
    const asked = vi.spyOn(ds, "getDocument");
    const read = new Map();
    const book = await readBook(ds, read);
    expect(book.map((q) => [q.subject, q.documentId, q.own !== null])).toEqual([
      ["math", doc.id, true],
      ["english", paper.id, false],
    ]);
    await readBook(ds, read);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("a question as a picture", () => {
  const page = (width: number, height: number, paper: (x: number, y: number) => number, ink: [number, number, number, number][]) => {
    const px = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) px.fill(ink.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d) ? 40 : paper(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    return px;
  };
  it("is as large as what stands in the frame", () => {
    const lines: [number, number, number, number][] = [[20, 10, 80, 13], [20, 20, 50, 23]];
    expect(inkBounds(page(200, 50, () => 255, lines), 200, 50)).toEqual([0.1, 0.2, 0.4, 0.46]);
    // On a photo the paper is grey, darker to one side, and there is dust.
    expect(inkBounds(page(200, 50, (x) => 214 - x / 12, [...lines, [180, 45, 181, 46]]), 200, 50)).toEqual([0.1, 0.2, 0.4, 0.46]);
    expect(inkBounds(page(200, 50, () => 250, []), 200, 50)).toBeNull();
    // A shadow is no writing, unless somebody asks for the faintest line.
    const faint = page(200, 50, (x, y) => (y > 19 && y < 22 && x > 19 && x < 100 ? 232 : 250), []);
    expect([inkBounds(faint, 200, 50), inkBounds(faint, 200, 50, 10)]).toEqual([null, [0.1, 0.4, 0.5, 0.44]]);
  });
});

/** Two pages of an exam: letter paper, a line of 12 points at a third of it, and another one below. */
const EXAM = buildMiniPdf(
  [
    ["1. What is 7 times 8?", "2. Name three planets."],
    ["3. 12 + 30 =", "4. Who wrote Faust?"],
  ].map((lines) => ({ lines: lines.map((text, i) => ({ text, size: 12, at: { x: 72, y: 264 + i * 100 } })) })),
).bytes;
const near = (box: readonly number[], to: readonly number[]) => box.forEach((v, i) => expect(v).toBeCloseTo(to[i]!, 2));

describe("a question framed here", () => {
  const o = { locale: "en", edition: "intl", untitled: "Mistake" } as const;
  const keep = async (...args: Parameters<typeof keepQuestion>) => (await keepQuestion(...args))!;
  const about = { subject: "math", point: "Times tables、 Seven", cause: "careless", source: "Mid-term · Page 1" } as const;

  it("is a document like one of the phone: the question on a page of its size, its words behind it, and the rest in the fields", async () => {
    const { ds } = await library();
    // (it has room around the line)
    const frame: Box = [0.05, 0.28, 0.6, 0.38];
    const doc = await keep(ds, EXAM, { page: 1, frame, ...about }, o);

    expect(doc).toMatchObject({ title: "Math Times tables", type: "mistake", pages: 1, documentDate: day(0), needsReview: false, versionNumber: 1 });
    expect((await ds.listFolders()).find((f) => f.id === doc.folderId)!.systemKey).toBe("mistakes");
    expect(doc.fields.map((f) => [f.key, f.value])).toEqual([
      ["subject", "Math"],
      ["knowledgePoint", "Times tables, Seven"],
      ["cause", "careless"],
      ["reviewStatus", "new"],
      ["reviewStep", 0],
      ["nextReviewDate", day(1)],
      ["question", "1. What is 7 times 8?"],
      ["source", "Mid-term · Page 1"],
    ]);
    expect(doc.reminders).toMatchObject([{ kind: "mistake_review", fieldKey: "nextReviewDate", dueDate: day(1), enabled: true }]);
    expect((await ds.search({ q: "times" })).hits.map((h) => h.document.id)).toContain(doc.id);

    const file = await ds.getDocumentFile(doc.id);
    const { pages: [page] } = await getPdfInfo(file);
    // 128 × 12 points of ink, and 8 more on every side.
    expect([page!.widthPt, page!.heightPt].map(Math.round)).toEqual([144, 28]);
    const [read] = await extractText(file);
    expect(read!.text.trim()).toBe("1. What is 7 times 8?");
    // The words lie where they are seen: 8 points from the edge, give or take one.
    expect(Math.abs(read!.words[0]!.box[0] * page!.widthPt - 8)).toBeLessThan(1);
  });

  it("goes into the folder of the book, which is made when there is none yet", async () => {
    const store = new MemoryStore();
    const ds = new LocalDataSource({ store, locale: "en", uses: [], seedSamples: false, labels: { folderKey: (k: string) => (k === "mistakes" ? "Mistake book" : k), docType: (d: string) => d } as never });
    expect((await ds.listFolders()).some((f) => f.systemKey === "mistakes")).toBe(false);
    const doc = await keep(ds, EXAM, { page: 2, frame: [0.05, 0.4, 0.6, 0.5], ...about, point: "", cause: null }, o);
    expect(doc.folderPath).toContain("Mistake book");
    // Nothing is known of it but its subject and its words.
    expect(doc.title).toBe("Math 4. Who wrote Faust");
    expect(doc.fields.some((f) => f.key === "cause" || f.key === "knowledgePoint")).toBe(false);
    expect(await ds.allDocuments()).toHaveLength(1);
  });

  it("knows the answer to a plain sum, as the phone does, and not in the edition where nobody may say it", async () => {
    const { ds } = await library();
    const sum = { page: 2, frame: [0.05, 0.28, 0.6, 0.38] as Box, ...about };
    const answer = async (edition: "intl" | "cn") => (await keep(ds, EXAM, sum, { ...o, edition })).fields.find((f) => f.key === "answer")?.value;
    expect(await answer("intl")).toBe("42");
    expect(await answer("cn")).toBeUndefined();
  });

  it("on a photo is read when this browser has its reader, and nobody waits for a download", async () => {
    const { ds } = await library();
    const photo = buildMiniPdf([{ lines: [] }]).bytes;
    const framed = { page: 1, frame: [0.05, 0.28, 0.6, 0.38] as Box, ...about, point: "" };
    const unread = await keep(ds, photo, framed, o);
    expect([unread.title, reader.asked]).toEqual(["Math", []]);
    expect(unread.fields.some((f) => f.key === "question")).toBe(false);

    const { openDocument } = await vi.importActual<typeof import("../src/lib/read/document.ts")>("../src/lib/read/document.ts");
    const said = await openDocument(buildMiniPdf([{ widthPt: 144, heightPt: 28, lines: [{ text: "7. Name two rivers.", size: 12, at: { x: 8, y: 18 } }] }]).bytes);
    await said.close();
    reader.makes = said.document.pages[0]!;
    const read = await keep(ds, photo, framed, o);
    // It gets the question as it is kept, 144 × 28 points at 300 dpi, not the whole page.
    expect(reader.asked.at(-1)).toBe("600 x 117");
    expect([read.title, read.fields.find((f) => f.key === "question")?.value]).toEqual(["Math 7. Name two rivers", "7. Name two rivers."]);
    expect((await extractText(await ds.getDocumentFile(read.id)))[0]!.text.trim()).toBe("7. Name two rivers.");
  });

  it("is nothing when nothing stands in the frame", async () => {
    const { ds } = await library();
    const before = (await ds.allDocuments()).length;
    expect(await keepQuestion(ds, EXAM, { page: 1, frame: [0.05, 0.6, 0.6, 0.7], ...about }, o)).toBeNull();
    expect(await ds.allDocuments()).toHaveLength(before);
  });

  it("has the words that are in the frame, not those beside it", () => {
    const word = (text: string, ...box: Box) => ({ text, box });
    const words = [word("above", 0.1, 0.1, 0.2, 0.12), word("half", 0.18, 0.3, 0.26, 0.32), word("most", 0.15, 0.3, 0.24, 0.32), word("in", 0.3, 0.3, 0.4, 0.32), word("beside", 0.6, 0.3, 0.8, 0.32)];
    const kept = wordsIn(words, [0.2, 0.25, 0.55, 0.4], [0.2, 0.28, 0.4, 0.34]);
    expect(kept.map((w) => w.text)).toEqual(["half", "in"]);
    near(kept[0]!.box, [0, 1 / 3, 0.3, 2 / 3]);
    near(kept[1]!.box, [0.5, 1 / 3, 1, 2 / 3]);
  });

  it("goes into the trash and comes back; a note beside a paper is away, and comes back as it was", async () => {
    const { ds, paper } = await library();
    const doc = await fromPhone(ds);
    const note = await ds.createMistake({ documentId: paper.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "english", knowledgePoint: "Tenses", status: "reviewing", step: 2, nextReviewDate: day(5), createdAt: "2026-12-01T08:00:00.000Z" });
    const [asDocument, asNote] = [questionOfDocument(doc), questionOfNote(note)];
    const back = [await removeQuestion(ds, asDocument), await removeQuestion(ds, asNote)];
    expect(await readBook(ds, new Map())).toEqual([]);
    expect((await ds.listTrash()).map((d) => d.id)).toEqual([doc.id]);
    expect((await ds.getDocument(paper.id)).trashedAt).toBeNull();
    for (const undo of back) await undo();
    const { id: _, ...was } = note;
    expect(await ds.listMistakes()).toEqual([expect.objectContaining(was)]);
    expect((await readBook(ds, new Map())).map((q) => q.point)).toEqual(["Dividing fractions", "Tenses"]);
  });

  it("is put right in the book: its name follows, unless somebody has given it another one", async () => {
    const { ds, paper } = await library();
    const to = { subject: "physics", point: "Levers", cause: "misread" } as const;
    const doc = await fromPhone(ds);
    await changeQuestion(ds, new Map(), questionOfDocument(doc), to, o);
    const now = await ds.getDocument(doc.id);
    expect(now.title).toBe("Physics Levers");
    expect(questionOfDocument(now)).toMatchObject({ ...to, step: 1, nextReviewDate: day(0), answer: "$\\frac{1}{8}$ m" });
    expect(now.fields.filter((f) => f.key === "subject")).toHaveLength(1);
    expect(now.reminders.map((r) => r.dueDate)).toEqual([day(0)]);

    await ds.updateDocument(doc.id, { title: "The one with the see-saw" });
    await changeQuestion(ds, new Map(), questionOfDocument(await ds.getDocument(doc.id)), { ...to, cause: null, point: "" }, o);
    const later = await ds.getDocument(doc.id);
    expect([later.title, questionOfDocument(later).cause, questionOfDocument(later).point]).toEqual(["The one with the see-saw", null, ""]);

    const note = await ds.createMistake({ documentId: paper.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "english", knowledgePoint: "Tenses", step: 2, status: "reviewing" });
    await changeQuestion(ds, new Map(), questionOfNote(note), { ...to, point: "" }, o);
    const { knowledgePoint: _point, id: _id, ...kept } = note;
    expect(await ds.listMistakes()).toEqual([{ ...kept, id: expect.any(String), subject: "physics", cause: "misread" }]);
  });
});

describe("the mistake book tool", () => {
  it("begins with a paper, not with zeros", async () => {
    renderApp("/tools/mistake-book");
    expect(await screen.findByText("Drop an exam paper here")).toBeTruthy();
    expect(screen.queryByText(/of 0/)).toBeNull();
  });

  it("asks for what is due, from here and from the phone, until nothing is left today", async () => {
    const { store, ds, paper } = await library();
    await ds.createMistake({ documentId: paper.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "english" });
    const notes = (await store.get<object[]>("meta", "mistakes"))!;
    await store.put("meta", "mistakes", notes.map((m) => ({ ...m, nextReviewDate: day(-1) })));
    const doc = await fromPhone(ds);

    const user = userEvent.setup();
    renderApp("/tools/mistake-book", { store });
    expect(await screen.findByText("2 questions to review today")).toBeTruthy();
    const due = () => within(screen.getByRole("complementary", { name: "Due for review" }));
    expect(due().getByText("English")).toBeTruthy();
    // It has no answer to look at; the button says when it comes back.
    expect(due().queryByRole("button", { name: "Show the answer" })).toBeNull();
    await user.click(due().getByRole("button", { name: "Got it wrong again tomorrow" }));

    expect(await screen.findByText("1 question to review today")).toBeTruthy();
    expect(due().getByText("Math")).toBeTruthy();
    expect(screen.queryByText("Six parts: divide by 6.")).toBeNull();
    await user.click(due().getByRole("button", { name: "Show the answer" }));
    expect(screen.getByText("Six parts: divide by 6.")).toBeTruthy();
    await user.click(due().getByRole("button", { name: "Got it right again in 7 days" }));

    expect(await screen.findByText("All done for today")).toBeTruthy();
    const said = new Map((await ds.getDocument(doc.id)).fields.map((f) => [f.key, f.value]));
    expect([said.get("reviewStep"), said.get("nextReviewDate"), said.get("explanation")]).toEqual([2, day(7), "Six parts: divide by 6."]);
    expect((await ds.listMistakes())[0]).toMatchObject({ step: 0, nextReviewDate: day(1) });
    expect(screen.getAllByRole("link", { name: /Math|English/ })).toHaveLength(2);
  });

  it("says so when the book can't be read, instead of showing nothing", async () => {
    vi.spyOn(LocalDataSource.prototype, "listMistakes").mockRejectedValueOnce(new Error("The disk is gone"));
    const user = userEvent.setup();
    renderApp("/tools/mistake-book");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Drop an exam paper here")).toBeTruthy();
  });

  it("is where the sidebar leads to; its folder stands in the tree once a question lies in it", async () => {
    const { store, ds } = await library();
    const { unmount } = renderApp("/", { store });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(within(nav).getAllByRole("link", { name: "Mistake book" })).toHaveLength(1));
    expect(within(nav).getByRole("link", { name: "Mistake book" }).getAttribute("href")).toBe("/tools/mistake-book");
    unmount();
    await fromPhone(ds);
    renderApp("/", { store });
    const again = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.setup().click(await within(again).findByRole("button", { name: /^Show all/ }));
    await waitFor(() => expect(within(again).getAllByRole("link", { name: /^Mistake book/ }).map((a) => a.getAttribute("href")!.split("=")[0])).toEqual(["/documents?folder", "/tools/mistake-book"]));
  });

  /** Frames a part of the page that is open. */
  const frame = ([x0, y0, x1, y1]: Box) => {
    const page = document.querySelector<HTMLElement>(".box-editor")!;
    page.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) });
    const at = (type: string, x: number, y: number) => page.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x * 1000, clientY: y * 1000, pointerId: 1 }));
    at("pointerdown", x0, y0);
    at("pointermove", x1, y1);
    at("pointerup", x1, y1);
  };
  const marks = () => document.querySelectorAll(".mb-taken").length;

  it("makes a document of a framed question, and leaves the paper on this device where it is", async () => {
    const { store, ds } = await library();
    const user = userEvent.setup();
    renderApp("/tools/mistake-book", { store });
    await user.upload(await screen.findByTestId("tool-file-input"), pdfFile("Exam.pdf", EXAM));
    expect(await screen.findByText("Drag a box around the question you got wrong.")).toBeTruthy();
    const add = () => screen.getByRole<HTMLButtonElement>("button", { name: "Add to mistake book" });
    expect(add().disabled).toBe(true);
    await waitFor(() => expect(document.querySelector(".box-editor img")).toBeTruthy());
    frame([0.05, 0.28, 0.6, 0.38]);
    expect(await screen.findByText("Question framed")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Math" }));
    await user.click(screen.getByRole("button", { name: "Careless" }));
    // A frame around bare paper is a slip: it used to become a white card in the book.
    frame([0.05, 0.6, 0.6, 0.7]);
    await user.click(add());
    expect((await screen.findByText("There is nothing in the frame. Drag it around the question.")).closest("[role=alert]")).toBeTruthy();
    frame([0.05, 0.28, 0.6, 0.38]);
    await user.click(add());
    // The next one can follow; what this visit has taken is ticked on the page it was on.
    expect(await screen.findByRole("button", { name: "Done (1 added)" })).toBeTruthy();
    expect(marks()).toBe(1);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(marks()).toBe(0));
    frame([0.05, 0.4, 0.6, 0.5]);
    await screen.findByText("Question framed");
    await user.click(add());
    expect(await screen.findByRole("button", { name: "Done (2 added)" })).toBeTruthy();

    // Another paper in between, and the first one again: it is still marked.
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.upload(await screen.findByTestId("tool-file-input"), pdfFile("Other.pdf", samplePdf(["Something else"])));
    await waitFor(() => expect(document.querySelector(".box-editor img")).toBeTruthy());
    expect(marks()).toBe(0);
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.upload(await screen.findByTestId("tool-file-input"), pdfFile("Exam.pdf", EXAM));
    await waitFor(() => expect(marks()).toBe(1));

    await user.click(screen.getByRole("button", { name: "Back to the book" }));
    expect(await screen.findByText("Nothing to review today")).toBeTruthy();
    // The exam is not in the library, no note stands beside any paper: two questions, which are documents.
    expect(await ds.listMistakes()).toEqual([]);
    const mine = await ds.ownDocuments();
    expect(mine.map((d) => [d.type, d.title])).toEqual([
      ["mistake", "Math 1. What is 7 times"],
      ["mistake", "Math 4. Who wrote Faust"],
    ]);
    const source = async (id: string) => (await ds.getDocument(id)).fields.find((f) => f.key === "source")?.value;
    expect(await Promise.all(mine.map((d) => source(d.id)))).toEqual(["Exam · Page 1", "Exam · Page 2"]);
  });

  it("offers no question of the book as a paper to take questions from", async () => {
    const { store, ds } = await library();
    await fromPhone(ds);
    renderApp("/tools/mistake-book?add=1", { store });
    await screen.findByText("Drop an exam paper here");
    await waitFor(() => expect(document.querySelectorAll(".library-pick__grid > li").length).toBeGreaterThan(5));
    expect(screen.queryByRole("button", { name: "Math Dividing fractions" })).toBeNull();
  });

  it("throws a question away and brings it back, from its card and while it is being reviewed", async () => {
    const { store, ds, paper } = await library();
    const doc = await fromPhone(ds);
    await ds.createMistake({ documentId: paper.id, page: 1, box: [0.1, 0.1, 0.9, 0.3], subject: "english", status: "reviewing", step: 1, nextReviewDate: day(0) });
    const user = userEvent.setup();
    renderApp("/tools/mistake-book", { store });
    expect(await screen.findByText("2 questions to review today")).toBeTruthy();
    const due = () => within(screen.getByRole("complementary", { name: "Due for review" }));
    const cards = () => within(screen.getByRole("region", { name: "All mistakes" }));

    // The note beside a paper, from its card: it has no trash to go to.
    await user.click(cards().getByRole("button", { name: "More: English" }));
    expect(screen.queryByRole("menuitem", { name: "Move to Trash" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(await screen.findByText("Question removed")).toBeTruthy();
    expect(await screen.findByText("1 question to review today")).toBeTruthy();
    await waitFor(async () => expect(await ds.listMistakes()).toEqual([]));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("2 questions to review today")).toBeTruthy();
    expect(await ds.listMistakes()).toMatchObject([{ subject: "english", step: 1, nextReviewDate: day(0) }]);

    // The document, while it is asked for. The next question is there at once.
    while (!due().queryByText("Math")) await user.click(due().getByRole("button", { name: /^Got it wrong/ }));
    await user.click(due().getByRole("button", { name: "More: Math · Dividing fractions" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to Trash" }));
    expect(await screen.findByText("Question moved to Trash")).toBeTruthy();
    expect((await ds.listTrash()).map((d) => d.id)).toEqual([doc.id]);
    await waitFor(() => expect(cards().queryByRole("link", { name: /Math/ })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await cards().findByRole("link", { name: /Math/ })).toBeTruthy();
    expect(await ds.listTrash()).toEqual([]);
  });

  it("keeps a question in sight that could not be thrown away", async () => {
    const { store, ds } = await library();
    await fromPhone(ds);
    vi.spyOn(LocalDataSource.prototype, "trashDocument").mockRejectedValue(new Error("The disk is full"));
    const user = userEvent.setup();
    renderApp("/tools/mistake-book", { store });
    const cards = within(await screen.findByRole("region", { name: "All mistakes" }));
    await user.click(cards.getByRole("button", { name: "More: Math · Dividing fractions" }));
    await user.click(screen.getByRole("menuitem", { name: "Move to Trash" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(await cards.findByRole("link", { name: /Math/ })).toBeTruthy();
    expect(screen.queryByText("Question moved to Trash")).toBeNull();
  });

  it("puts subject, topic and cause right without leaving the book", async () => {
    const { store, ds } = await library();
    const doc = await fromPhone(ds);
    const user = userEvent.setup();
    renderApp("/tools/mistake-book", { store });
    await user.click(within(await screen.findByRole("region", { name: "All mistakes" })).getByRole("button", { name: "More: Math · Dividing fractions" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit details" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit details" }));
    expect(dialog.getByRole<HTMLInputElement>("textbox", { name: "Subject" }).value).toBe("Math");
    expect(dialog.getByRole("button", { name: "Didn't understand" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(dialog.getByRole("button", { name: "Science" }));
    await user.clear(dialog.getByRole("textbox", { name: "Topic (optional)" }));
    await user.type(dialog.getByRole("textbox", { name: "Topic (optional)" }), "Fractions");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit details" })).toBeNull());
    expect((await ds.getDocument(doc.id)).title).toBe("Science Fractions");
    // The card says it, and so does the question that is due.
    expect(await screen.findByRole("link", { name: /Science · Fractions/ })).toBeTruthy();
    expect(within(screen.getByRole("complementary", { name: "Due for review" })).getByText("Fractions")).toBeTruthy();
  });
});

describe("text with formulas", () => {
  it("knows a formula from the price of something", () => {
    expect(mathParts("It is $\\frac{1}{8}$ m")).toEqual([
      { text: "It is ", tex: false },
      { text: "\\frac{1}{8}", tex: true },
      { text: " m", tex: false },
    ]);
    expect(mathParts("From $5 to $7")).toEqual([{ text: "From $5 to $7", tex: false }]);
    expect(mathParts("\\(a+b\\) and \\[c^2\\] and $$d$$").filter((p) => p.tex).map((p) => p.text)).toEqual(["a+b", "c^2", "d"]);
  });

  it("sets it like a book", async () => {
    render(
      <p>
        <MathText>{"It is $\\frac{1}{8}$ m"}</MathText>
      </p>,
    );
    await waitFor(() => expect(document.querySelector(".katex")).toBeTruthy());
    expect(document.querySelector("mfrac")).toBeTruthy();
  });
});
