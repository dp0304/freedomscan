import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocumentDetail, FilingRule, Folder } from "@freedomscan/schema";
import { signInWeb } from "./browser.ts";
import { createClient, upsertGrant } from "./connect.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** What becomes of the papers of a library: folders that go, files that come in from elsewhere, copies. */

let env: TestEnv;
let token: string;
let accountId: string;
let n = 0;
const nextId = () => `018f1111-0000-7000-8000-${String(++n).padStart(12, "0")}`;

const folder = (name: string, parentId: string | null = null, sensitive = false) => env.ok<Folder>("POST", "/v1/folders", { token, json: { name, parentId, sensitive } });
const folders = () => env.ok<Folder[]>("GET", "/v1/folders", { token });
const document = (id: string) => env.ok<DocumentDetail>("GET", `/v1/documents/${id}`, { token });
const put = (title: string, folderId?: string, text = "x") =>
  env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf([text], title), metaFor({ id: nextId(), title }), { text: JSON.stringify([{ page: 1, text }]), ...(folderId ? { folderId } : {}) }) });

beforeEach(async () => {
  env = makeEnv();
  ({ token, accountId } = await env.login("library@example.com"));
});
afterEach(() => env.close());

describe("an app that is newer than the server", () => {
  const later = { schema: "freedomscan.document/1.3", type: "boarding_pass", reminders: [{ kind: "gate_closes", dueDate: "2027-01-02", leadTimes: [{ days: 1 }] }, { kind: "return_by", dueDate: "2027-01-03", leadTimes: [{ days: 1 }] }] };

  it("may send its papers all the same: what the server doesn't know yet is left out", async () => {
    const whole = await env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Gate 12"]), { ...metaFor({ id: nextId(), title: "To Lisbon" }), ...later }) });
    expect(whole).toMatchObject({ title: "To Lisbon", type: "other", reminders: [{ kind: "return_by" }] });
    const draft = await env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Gate 13"]), { ...later, title: "Back home" }) });
    expect(draft).toMatchObject({ title: "Back home", type: "other", reminders: [{ kind: "return_by" }] });
    expect((await env.call("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Gate 14"]), { ...later, schema: "freedomscan.document/2.0" }) })).status).toBe(400);
  });
});

describe("a folder is deleted", () => {
  it("moves its papers to the inbox, those in the trash too, and leaves nothing private open", async () => {
    const trip = await folder("旅行");
    const lisbon = await folder("里斯本", trip.id, true);
    const ticket = await put("機票", trip.id, "登機門 B12");
    const passport = await put("護照影本", lisbon.id);
    const old = await put("舊機票", trip.id);
    await env.ok("DELETE", `/v1/documents/${old.id}`, { token });
    const before = await env.ok("GET", "/v1/sync/changes", { token });

    expect(await env.ok("DELETE", `/v1/folders/${trip.id}`, { token })).toEqual({ moved: 2 });
    const left = await folders();
    const inbox = left.find((f) => f.systemKey === "inbox")!;
    expect(left.map((f) => f.id)).not.toContain(trip.id);
    expect(left.map((f) => f.id)).not.toContain(lisbon.id);
    expect((await document(ticket.id)).folderId).toBe(inbox.id);
    // It was in a private folder. Out in the inbox it stays a private paper, also after the next change.
    expect(await document(passport.id)).toMatchObject({ folderId: inbox.id, sensitivity: "sensitive" });
    await env.ok("PATCH", `/v1/documents/${passport.id}`, { token, json: { title: "護照" } });
    expect((await document(passport.id)).sensitivity).toBe("sensitive");

    // The search knows the new place.
    expect((await env.ok("GET", `/v1/search?${new URLSearchParams({ q: "登機門" })}`, { token })).hits[0].document.folderPath).toBe(inbox.path);
    expect((await env.ok("GET", `/v1/search?${new URLSearchParams({ q: "資料夾:旅行" })}`, { token })).hits).toEqual([]);

    // From the trash it comes back into the inbox.
    expect((await env.ok("GET", "/v1/trash", { token })).map((d: { id: string }) => d.id)).toEqual([old.id]);
    expect((await env.ok("POST", `/v1/documents/${old.id}/restore`, { token })).folderPath).toBe(inbox.path);

    // A phone that has not asked since hears of all of it.
    const { changes } = await env.ok("GET", `/v1/sync/changes?cursor=${before.cursor}`, { token });
    expect(changes.filter((c: { documentId: string }) => c.documentId === ticket.id).at(-1)).toMatchObject({ kind: "upsert", folderPath: inbox.path });
  });

  it("tells a phone that comes later what happened in the folder", async () => {
    const f = await folder("Old flat");
    const doc = await put("Lease", f.id);
    const { cursor } = await env.ok("GET", "/v1/sync/changes", { token });
    await env.ok("DELETE", `/v1/documents/${doc.id}`, { token });
    await env.ok("DELETE", `/v1/trash/${doc.id}`, { token });
    await env.ok("DELETE", `/v1/folders/${f.id}`, { token });
    const { changes } = await env.ok("GET", `/v1/sync/changes?cursor=${cursor}`, { token });
    expect(changes.map((c: { kind: string; documentId: string }) => [c.kind, c.documentId])).toEqual([
      ["trash", doc.id],
      ["purge", doc.id],
    ]);
  });

  it("is taken out of the rules, the permissions of an AI and a link for collecting papers", async () => {
    const [gone, stays] = [await folder("Gone"), await folder("Stays")];
    const rule = (id: string, action: object) => ({ id, name: id, order: 0, enabled: true, match: "all", conditions: [{ field: "title", op: "contains", value: "bill" }], action });
    await env.ok("PUT", "/v1/rules", { token, json: [rule(nextId(), { moveToFolderId: gone.id }), rule(nextId(), { moveToFolderId: gone.id, addTags: ["bill"] }), rule(nextId(), { moveToFolderId: stays.id })] });
    const client = createClient(env, accountId);
    upsertGrant(env, client, [
      { folderId: gone.id, level: "read" },
      { folderId: stays.id, level: "titles" },
    ]);
    await env.ok("DELETE", `/v1/folders/${gone.id}`, { token });

    // A rule doesn't go with its folder: it waits for another one, switched off, or goes on with its tags.
    const rules = await env.ok<FilingRule[]>("GET", "/v1/rules", { token });
    expect(rules.map((r) => [r.enabled, r.action])).toEqual([
      [false, {}],
      [true, { addTags: ["bill"] }],
      [true, { moveToFolderId: stays.id }],
    ]);
    // It is saved again as it is: before, every later change of these was refused.
    expect(await env.ok("PUT", "/v1/rules", { token, json: rules })).toEqual(rules);
    const [ai] = await env.ok("GET", "/v1/ai/clients", { token });
    expect(ai.grant.folders).toEqual([{ folderId: stays.id, level: "titles" }]);
    await env.ok("PUT", `/v1/ai/clients/${client}/grant`, { token, json: { folders: ai.grant.folders, duration: "30d" } });
  });

  it("stays when papers are filed into it automatically, and when it belongs to somebody else", async () => {
    const inbox = await env.ok<Folder>("POST", "/v1/folders/defaults/inbox", { token, json: { locale: "zh-Hant", year: 2026 } });
    const around = await folder("Around");
    await env.ok("PATCH", `/v1/folders/${inbox.id}`, { token, json: { parentId: around.id } });
    for (const id of [inbox.id, around.id]) {
      const res = await env.call("DELETE", `/v1/folders/${id}`, { token });
      expect(res.status).toBe(409);
      expect((await res.json()).error.details).toEqual({ reason: "folder_in_use" });
    }
    const other = await env.login("other@example.com");
    expect((await env.call("DELETE", `/v1/folders/${around.id}`, { token: other.token })).status).toBe(404);
  });
});

describe("a filing rule and the folder somebody has chosen", () => {
  /** Rides go to Work with a tag, whatever else is on the paper. */
  const rides = async () => {
    const work = await folder("Work");
    const rule: FilingRule = { id: nextId(), name: "", order: 0, enabled: true, match: "all", conditions: [{ field: "title", op: "contains", value: "ride" }], action: { moveToFolderId: work.id, addTags: ["expenses"] } };
    await env.ok("PUT", "/v1/rules", { token, json: [rule] });
  };
  const at = (d: Pick<DocumentDetail, "folderPath" | "tags">) => [d.folderPath, d.tags];

  it("the folder wins, wherever it is named; the rule files what has none", async () => {
    await rides();
    const [car, inbox] = [await folder("Car"), await env.ok<Folder>("POST", "/v1/folders/defaults/inbox", { token, json: { locale: "en", year: 2026 } })];
    const add = async (parts: Record<string, string>, meta?: unknown) => at(await env.ok<DocumentDetail>("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["12.40"]), meta, parts, "Ride.pdf") }));
    const filed = ["Work", ["expenses"]];
    expect(await add({})).toEqual(filed);
    expect(await add({ folderId: car.id })).toEqual(["Car", []]);
    // As a phone of last week sends it, and one that says it has decided already.
    expect(await add({}, { title: "Ride", folderId: car.id })).toEqual(["Car", []]);
    expect(await add({ applyRules: "false" })).toEqual([inbox.path, []]);
    // An app that has only looked at the kind of paper leaves the last word to the rules.
    expect(await add({ applyRules: "true" }, { title: "Ride", folderId: car.id })).toEqual(filed);
    // It comes from another library and lay in a folder there; in the inbox nobody had put it anywhere yet.
    expect(await add({}, metaFor({ id: nextId(), title: "Ride", folder: "Trips/Lisbon" }))).toEqual(["Trips/Lisbon", []]);
    expect(await add({}, metaFor({ id: nextId(), title: "Ride", folder: inbox.path }))).toEqual(filed);
  });

  it("the web app: a folder somebody chose holds, the one it suggests for the kind of paper gives way", async () => {
    const { data } = await signInWeb(env, "web@example.com");
    const [work, receipts] = [await data.createFolder({ name: "Work", parentId: null }), await data.defaultFolder("finance_receipts", 2026)];
    await data.saveRules([{ id: nextId(), name: "", order: 0, enabled: true, match: "all", conditions: [{ field: "title", op: "contains", value: "ride" }], action: { moveToFolderId: work.id } }]);
    const add = async (filed?: boolean) => {
      const file = new Blob([samplePdf(["12.40"]) as BlobPart], { type: "application/pdf" });
      return (await data.createDocument({ file, fileName: "Ride.pdf", title: "Ride", type: "receipt", pages: 1, folderId: receipts.id, source: { kind: "upload" }, ...(filed ? { filed } : {}) })).folderPath;
    };
    expect([await add(), await add(true)]).toEqual(["Work", receipts.path]);
  });

  it("an import keeps the folders its papers come in, and the rules file the rest", async () => {
    await rides();
    const bring = async (name: string, paths: Record<string, Uint8Array>) => {
      const form = new FormData();
      form.append("files[]", new Blob([(await env.deps.libs.sync.createZip(Object.entries(paths).map(([path, bytes]) => ({ path, bytes })))) as BlobPart]), name);
      expect(await env.ok("POST", "/v1/import", { token, form })).toMatchObject({ imported: Object.keys(paths).length, failed: [] });
      const { items } = await env.ok<{ items: DocumentDetail[] }>("GET", "/v1/documents", { token });
      return Object.fromEntries(items.map((d) => [d.title, at(d)]));
    };
    const known = await env.deps.libs.pdf.embedDocumentMeta(samplePdf(["3"]), metaFor({ id: nextId(), title: "Ride 3", folder: "Old car" }));
    // One folder around everything is what the archive was made from, and says nothing about any of the papers.
    const first = await bring("Scans.zip", { "Scans/Ride 1.pdf": samplePdf(["1"]), "Scans/Taxes/2025/Ride 2.pdf": samplePdf(["2"]), "Scans/Taxes/Ride 3.pdf": known, "Scans/Letter.pdf": samplePdf(["4"]) });
    const inbox = (await folders()).find((f) => f.systemKey === "inbox")!.path;
    expect(first).toEqual({ "Ride 1": ["Work", ["expenses"]], "Ride 2": ["Taxes/2025", []], "Ride 3": ["Old car", []], Letter: [inbox, []] });
    // Folders side by side are folders of the library: one that is there already, or a new one with a name that every place takes.
    const second = await bring("All.zip", { "taxes/Ride 5.pdf": samplePdf(["5"]), "Cars: 2026/Ride 6.pdf": samplePdf(["6"]) });
    expect([second["Ride 5"], second["Ride 6"]]).toEqual([["Taxes", []], ["Cars- 2026", []]]);
  });
});
