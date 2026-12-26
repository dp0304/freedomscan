/** Somebody used the web app without an account, and then signs in: what the browser has kept goes to the real server. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalDataSource } from "../../../apps/web/src/data/local-source.ts";
import { howMany, moveIn, type Moved, type Step } from "../../../apps/web/src/data/move.ts";
import { MemoryStore } from "../../../apps/web/src/data/store.ts";
import { signInWeb, type Web } from "./browser.ts";
import { makeEnv, samplePdf, type TestEnv } from "./helpers.ts";

let env: TestEnv;
let web: Web;
let browser: LocalDataSource;
const labels = { folderKey: (key: string, year?: number) => (key === "taxes_year" ? String(year) : `本機 ${key}`), docType: (type: string) => type };
const pdf = (line: string) => new Blob([samplePdf([line]) as Uint8Array<ArrayBuffer>], { type: "application/pdf" });

beforeEach(async () => {
  env = makeEnv();
  web = await signInWeb(env);
  browser = new LocalDataSource({ store: new MemoryStore(), locale: "zh-Hant", labels });
  await browser.init();
});
afterEach(() => env.close());

const inbox = async () => (await browser.listFolders()).find((f) => f.systemKey === "inbox")!;
const add = async (title: string, folderId: string, over: Partial<Parameters<LocalDataSource["createDocument"]>[0]> = {}) =>
  browser.createDocument({ file: pdf(title), fileName: `${title}.pdf`, title, type: "receipt", folderId, pages: 1, source: { kind: "upload", originalFileName: `${title}.jpg` }, ...over });
const ME = "me";
const move = (to = web.data, steps?: (step: Step) => void) => moveIn(browser, to, ME, steps);
/** The server, which goes away as soon as somebody asks it for `what`. */
const without = (what: keyof Web["data"]) =>
  new Proxy(web.data, {
    get(target, key) {
      const own: unknown = Reflect.get(target, key, target);
      return key === what ? () => Promise.reject(new Error("gone")) : typeof own === "function" ? own.bind(target) : own;
    },
  });
/** Only the numbers that are not nothing, and the names of what stayed. */
const told = ({ moved, stayed }: Moved) => ({ ...Object.fromEntries(Object.entries(moved).filter(([, n]) => n)), ...(stayed.length ? { stayed: stayed.map((x) => x.name) } : {}) });

describe("documents that were kept in the browser", () => {
  it("arrive with everything that is known about them, their versions and folders; samples stay out", async () => {
    const work = await browser.createFolder({ name: "工作", parentId: null });
    const trips = await browser.createFolder({ name: "出差 2026", parentId: work.id, sensitive: true });
    const receipt = await add("高鐵車票", trips.id, {
      file: pdf("Taiwan High Speed Rail"),
      fields: [{ key: "total", value: 1490, currency: "TWD", confidence: 0.9, confirmed: true }],
      tags: ["報帳"],
      documentDate: "2026-11-03",
      capturedAt: "2026-11-04T08:00:00.000Z",
      language: "zh-Hant",
      typeConfidence: 0.95,
      versionLabel: "原稿",
      text: [{ page: 1, text: "台灣高鐵 1490" }],
      reminders: [{ kind: "return_by", dueDate: "2027-02-01", leadTimes: [{ days: 7 }], enabled: true, title: "高鐵車票", nextFireAt: null }],
    });
    await browser.addVersion(receipt.id, { file: pdf("Smaller"), reason: "壓縮", label: "小檔" });
    await add("合約", (await inbox()).id, { type: "contract" });

    const steps: Step[] = [];
    expect(told(await move(web.data, (step) => steps.push(step)))).toEqual({ documents: 2 });
    expect(steps).toEqual([
      { thing: "documents", n: 1, part: 0 },
      { thing: "documents", n: 2, part: 0.5 },
    ]);
    const there = (await web.data.listDocuments({ limit: 100 })).items;
    expect(there.map((d) => d.title).sort()).toEqual(["合約", "高鐵車票"]);
    const moved = await web.data.getDocument(there.find((d) => d.title === "高鐵車票")!.id);
    expect(moved).toMatchObject({ folderPath: "工作/出差 2026", type: "receipt", documentDate: "2026-11-03", capturedAt: "2026-11-04T08:00:00.000Z", tags: ["報帳"], sensitivity: "sensitive", needsReview: false, versionNumber: 2 });
    expect(moved.fields[0]).toMatchObject({ key: "total", value: 1490, confirmed: true });
    expect(moved.versions.map((v) => [v.label, v.reason])).toEqual([["小檔", "壓縮"], ["原稿", undefined]]);
    expect(moved.reminders).toHaveLength(1);
    const printed = async (version: number) => (await env.deps.libs.pdf.extractText(await web.data.getDocumentFile(moved.id, version)))![0]!.text;
    expect([await printed(1), await printed(2)]).toEqual(["Taiwan High Speed Rail", "Smaller"]);
    expect((await web.data.search({ q: "高鐵" })).hits.map((h) => h.document.id)).toEqual([moved.id]);
    expect((await web.data.getDocument(there.find((d) => d.title === "合約")!.id)).folderId).toBe((await web.data.listFolders()).find((f) => f.systemKey === "inbox")!.id);

    // Here they lie in the trash, and only the samples are left.
    expect(await browser.ownDocuments()).toEqual([]);
    expect((await browser.listTrash()).map((d) => d.title).sort()).toEqual(["合約", "高鐵車票"]);
    expect(told(await move())).toEqual({});
  });

  it("are there once although the server went away in between", async () => {
    const at = (await inbox()).id;
    const first = await add("一", at);
    await browser.addVersion(first.id, { file: pdf("Second"), reason: "旋轉" });
    await add("二", at);
    await expect(move(without("addVersion"))).rejects.toThrow("gone");
    expect((await browser.ownDocuments()).map((d) => d.title)).toEqual(["一", "二"]);
    expect(told(await move())).toEqual({ documents: 2 });
    expect((await web.data.listDocuments({ limit: 100 })).items.map((d) => d.title).sort()).toEqual(["一", "二"].sort());
  });

  it("stay when the server doesn't take them, and the others go", async () => {
    const at = (await inbox()).id;
    await add("壞掉的檔案", at, { file: new Blob(["no PDF at all"], { type: "application/pdf" }) });
    await add("好的檔案", at);
    expect(told(await move())).toEqual({ documents: 1, stayed: ["壞掉的檔案"] });
    expect((await browser.ownDocuments()).map((d) => d.title)).toEqual(["壞掉的檔案"]);
  });

  it("keep the days of their versions, their own reminders and the folder they are in, whatever the rules there say", async () => {
    const clock = { now: new Date("2026-03-01T08:00:00Z") };
    browser = new LocalDataSource({ store: new MemoryStore(), locale: "zh-Hant", labels, now: () => clock.now });
    await browser.init();
    const work = await browser.createFolder({ name: "工作", parentId: null });
    await browser.createFolder({ name: "空的", parentId: work.id });
    const doc = await add("租約", work.id, { type: "contract", fields: [{ key: "endDate", value: "2027-06-30", confidence: 1, confirmed: true }] });
    await browser.updateDocument(doc.id, { reminders: [{ kind: "custom", title: "問房東續約", dueDate: "2027-05-01", leadTimes: [{ days: 3 }], enabled: true }] });
    clock.now = new Date("2026-04-02T09:30:00Z");
    await browser.addVersion(doc.id, { file: pdf("Signed"), reason: "簽名" });
    // On the server a rule sends contracts elsewhere: what comes in new, not what somebody has put in its place.
    const other = await web.data.createFolder({ name: "合約", parentId: null });
    await web.api.call("PUT /v1/rules", { body: [{ id: "r1", name: "合約", order: 0, enabled: true, match: "all", conditions: [{ field: "type", op: "eq", value: "contract" }], action: { moveToFolderId: other.id } }] });

    expect(told(await move())).toEqual({ documents: 1 });
    const there = (await web.data.allDocuments())[0]!;
    expect(there.folderPath).toBe("工作");
    expect((await web.data.listFolders()).map((f) => f.path)).toContain("工作/空的");
    const { versions, reminders } = await web.data.getDocument(there.id);
    expect(versions.map((v) => [v.number, v.createdAt])).toEqual([
      [2, "2026-04-02T09:30:00.000Z"],
      [1, "2026-03-01T08:00:00.000Z"],
    ]);
    expect(reminders.filter((r) => r.kind === "custom")).toMatchObject([{ title: "問房東續約", dueDate: "2027-05-01", leadTimes: [{ days: 3 }], enabled: true }]);
  });
});

describe("everything else that was kept in the browser", () => {
  const card = { relation: "self" as const, displayName: "王小明" };
  const value = (key: "address" | "phone" | "fullName", text: string, confirmedAt: string, sourceDocumentId?: string) => ({ key, value: text, sensitive: false, confirmedAt, ...(sourceDocumentId ? { sourceDocumentId } : {}) });

  it("goes with the documents it is about: cards, searches, packets and the mistake book with its progress", async () => {
    const exam = await add("數學考卷", (await inbox()).id, { type: "exam_paper" });
    const passport = await add("護照", (await inbox()).id, { type: "passport" });
    await browser.createProfileCard({ ...card, values: [value("fullName", "王小明", "2026-10-01T00:00:00.000Z", passport.id), value("phone", "0912345678", "2026-10-01T00:00:00.000Z")] });
    await browser.createSmartFolder({ name: "咖啡", query: "類型:收據 咖啡" });
    const packet = await browser.createPacket({ templateId: "us-rental-application" });
    const wrong = await browser.createMistake({ documentId: exam.id, page: 1, box: [0.1, 0.2, 0.9, 0.4], subject: "math", knowledgePoint: "分數" });
    const reviewed = await browser.reviewMistake(wrong.id, "good");

    expect(howMany(await browser.own(ME))).toEqual({ documents: 2, cards: 1, searches: 1, packets: 1, mistakes: 1 });
    expect(told(await move())).toEqual({ documents: 2, cards: 1, searches: 1, packets: 1, mistakes: 1 });

    const at = new Map((await web.data.allDocuments()).map((d) => [d.title, d.id]));
    expect(await web.data.listProfileCards()).toMatchObject([{ ...card, values: [{ key: "fullName", value: "王小明", sourceDocumentId: at.get("護照") }, { key: "phone", value: "0912345678" }] }]);
    expect(await web.data.listSmartFolders()).toMatchObject([{ name: "咖啡", query: "類型:收據 咖啡" }]);
    expect(await web.data.listPackets()).toMatchObject([{ templateId: packet.templateId, title: packet.title }]);
    const { id: _, ...rest } = reviewed;
    expect(rest).toMatchObject({ status: "reviewing", step: 1 });
    expect(await web.data.listMistakes()).toMatchObject([{ ...rest, documentId: at.get("數學考卷") }]);

    // Nothing of it is left here, and nothing goes twice.
    expect(howMany(await browser.own(ME))).toEqual({ documents: 0, cards: 0, searches: 0, packets: 0, mistakes: 0 });
    expect(told(await move())).toEqual({});
  });

  it("goes later when the server went away after the documents, and still finds them", async () => {
    const exam = await add("數學考卷", (await inbox()).id, { type: "exam_paper" });
    await browser.createProfileCard({ ...card, values: [value("address", "台北市", "2026-10-01T00:00:00.000Z", exam.id)] });
    await browser.createMistake({ documentId: exam.id, page: 1, box: [0, 0, 1, 0.5], subject: "math" });
    await expect(move(without("createProfileCard"))).rejects.toThrow("gone");
    expect(howMany(await browser.own(ME))).toEqual({ documents: 0, cards: 1, searches: 0, packets: 0, mistakes: 1 });
    // For another account the paper isn't there, and a question without its paper is none.
    expect(howMany(await browser.own("somebody else"))).toMatchObject({ mistakes: 0 });
    expect(told(await move())).toEqual({ cards: 1, mistakes: 1 });
    const there = (await web.data.allDocuments())[0]!.id;
    expect((await web.data.listProfileCards())[0]!.values[0]!.sourceDocumentId).toBe(there);
    expect((await web.data.listMistakes())[0]!.documentId).toBe(there);
  });

  it("joins what is there already: one card for a person, one search", async () => {
    await web.data.createProfileCard({ ...card, values: [value("address", "舊地址", "2026-01-01T00:00:00.000Z"), value("phone", "0987654321", "2026-12-01T00:00:00.000Z")] });
    await web.data.createSmartFolder({ name: "咖啡", query: "咖啡" });
    await browser.createProfileCard({ relation: "self", displayName: " 王小明 ", values: [value("fullName", "王小明", "2026-10-01T00:00:00.000Z"), value("address", "新地址", "2026-10-01T00:00:00.000Z"), value("phone", "0900000000", "2026-10-01T00:00:00.000Z")] });
    await browser.createProfileCard({ relation: "self", displayName: "", values: [value("address", "沒有名字的卡", "2026-10-01T00:00:00.000Z")] });
    await browser.createSmartFolder({ name: "咖啡", query: "咖啡" });
    expect(told(await move())).toEqual({ cards: 2, searches: 1 });
    const cards = await web.data.listProfileCards();
    expect(cards.map((c) => c.displayName)).toEqual(["王小明", ""]);
    expect(Object.fromEntries(cards[0]!.values.map((v) => [v.key, v.value]))).toEqual({ address: "新地址", phone: "0987654321", fullName: "王小明" });
    expect(await web.data.listSmartFolders()).toHaveLength(1);
  });

  it("finds a folder that has another name there", async () => {
    const receipts = await browser.defaultFolder("finance_receipts", 2026);
    const theirs = await web.data.defaultFolder("finance_receipts", 2026);
    const { path } = await web.data.updateFolder(theirs.id, { name: "My receipts" });
    expect(receipts.path).toBe("本機 finance/本機 finance_receipts");
    await browser.createSmartFolder({ name: "貴的", query: `資料夾:"${receipts.path}" 金額>1000` });
    await browser.createSmartFolder({ name: "別處", query: "資料夾:沒有這個 收據" });
    await move();
    expect((await web.data.listSmartFolders()).map((s) => s.query).sort()).toEqual([`資料夾:"${path}" 金額>1000`, "資料夾:沒有這個 收據"].sort());
  });

  it("leaves out what is only about the samples", async () => {
    browser = new LocalDataSource({ store: new MemoryStore(), locale: "zh-Hant", labels });
    await browser.init();
    const sample = (await browser.allDocuments())[0]!;
    await browser.createMistake({ documentId: sample.id, page: 1, box: [0, 0, 1, 1], subject: "math" });
    await browser.createProfileCard({ ...card, values: [value("fullName", "陳雅婷", "2026-10-01T00:00:00.000Z", sample.id)] });
    expect(howMany(await browser.own(ME))).toEqual({ documents: 0, cards: 0, searches: 0, packets: 0, mistakes: 0 });
    // Somebody who has written something on that card means it.
    await browser.createProfileCard({ relation: "child", displayName: "小美", values: [value("fullName", "小美", "2026-10-01T00:00:00.000Z", sample.id), value("phone", "02", "2026-10-01T00:00:00.000Z")] });
    expect(howMany(await browser.own(ME))).toMatchObject({ cards: 1 });
  });

  it("stays when the server doesn't take it, and the rest goes", async () => {
    for (let i = 0; i < 20; i++) await web.data.createProfileCard({ relation: "other", displayName: `${i}`, values: [] });
    await browser.createProfileCard({ ...card, values: [value("phone", "0912345678", "2026-10-01T00:00:00.000Z")] });
    await browser.createSmartFolder({ name: "咖啡", query: "咖啡" });
    expect(told(await move())).toEqual({ searches: 1, stayed: ["王小明"] });
    expect(howMany(await browser.own(ME))).toMatchObject({ cards: 1, searches: 0 });
  });
});
