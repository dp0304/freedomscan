import { DocumentMeta } from "@freedomscan/schema";
import { embedDocumentMeta, readDocumentMeta } from "@freedomscan/pdf";
import { samePages } from "@freedomscan/pdf/same";
import { sanitizeFileName } from "@freedomscan/core";
import { cloudDocPath, createProvider, type LocalDocRecord, MemoryLocalStore, SyncEngine } from "@freedomscan/sync";
import { afterEach, describe, expect, it } from "vitest";
import { makeEnv, metaFor, samplePdf, type TestEnv } from "./helpers.ts";

/** What the phone app does with a server of one's own: its sync engine, over the server's real routes. */

const BASE = "http://api.test";
const id = (n: number) => `01JPHONE0000000000000000${String(n).padStart(2, "0")}`;

async function sha256(bytes: Uint8Array): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)).toString("hex");
}

/** A PDF as a phone writes it: with a text layer and its own document.json. */
const phonePdf = (n: number, lines: string[], over: Partial<DocumentMeta> = {}) =>
  embedDocumentMeta(samplePdf(lines), metaFor({ id: id(n), title: "Scan", ...over }));

class Phone {
  readonly store = new MemoryLocalStore();
  readonly engine: SyncEngine;
  constructor(
    env: TestEnv,
    token: string,
    name: string,
    readonly asked: string[] = [],
  ) {
    const fetchImpl: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      this.asked.push(`${req.method} ${new URL(req.url).pathname}`);
      return env.app.fetch(req);
    };
    this.engine = new SyncEngine({
      provider: createProvider({ kind: "self_hosted", rootPath: "/" }, { baseUrl: BASE, accessToken: token }, { fetch: fetchImpl, retries: 0 } as never),
      local: this.store,
      root: "/",
      deviceName: name,
      now: env.clock.now,
      readDocumentId: async (pdf) => (await readDocumentMeta(pdf))?.id ?? null,
    });
  }
  /** The app saves a document: a new one, or the next version. */
  async save(n: number, path: string, pdf: Uint8Array): Promise<void> {
    const old = await this.store.get(id(n));
    await this.store.writeFile(id(n), pdf);
    const now = "2026-12-21T10:00:00.000Z";
    await this.store.put({ ...(old ?? { documentId: id(n), versionNumber: 0 }), path, contentHash: await sha256(pdf), versionNumber: (old?.versionNumber ?? 0) + 1, syncState: "local", updatedAt: now, dirty: true } as LocalDocRecord);
  }
  sync = () => this.engine.syncOnce();
  get = (n: number) => this.store.get(id(n));
  async meta(n: number) {
    return readDocumentMeta((await this.store.readFile(id(n)))!);
  }
  async paths(): Promise<string[]> {
    return (await this.store.all()).filter((r) => !r.trashedAt).map((r) => r.path).sort();
  }
}

/** Two people, the second in the family of the first. */
async function family(env: TestEnv, role: "viewer" | "editor") {
  const a = await env.login("own@example.com");
  const b = await env.login("kid@example.com");
  const fam = await env.ok("POST", "/v1/family", { token: a.token });
  const { inviteUrl } = await env.ok("POST", "/v1/family/invites", { token: a.token, json: { emailOrPhone: "kid@example.com", role } });
  await env.ok("POST", "/v1/family/join", { token: b.token, json: { inviteToken: new URL(inviteUrl).searchParams.get("invite")! } });
  const folder = (await env.ok("GET", "/v1/folders", { token: a.token })).find((f: { libraryId: string }) => f.libraryId === fam.libraryId) as { id: string; path: string };
  return { a, b, folder };
}

describe("a phone and a server of one's own", () => {
  let env: TestEnv;
  afterEach(() => env.close());

  async function start(over: Record<string, string> = {}) {
    env = makeEnv({ env: { SELF_HOSTED: "true", ...over } });
    const { token } = await env.login("own@example.com");
    return { token, a: new Phone(env, token, "Pixel"), b: new Phone(env, token, "iPhone") };
  }

  it("sends what was scanned, into the same folders, and another phone gets it", async () => {
    const { token, a, b } = await start();
    await a.save(1, "Contracts/Lease.pdf", await phonePdf(1, ["Lease of the flat in Elm Street"], { title: "Lease", type: "contract", folder: "Contracts" }));
    await a.save(2, "財務/收據/全聯 2026-12-20.pdf", await phonePdf(2, ["Total 199"], { title: "全聯 2026-12-20", type: "receipt", folder: "財務/收據" }));
    const sent = await a.sync();
    expect(sent.errors ?? []).toEqual([]);
    const { items } = await env.ok("GET", "/v1/documents", { token });
    expect(items.map((d: { id: string; title: string; folderPath: string; type: string }) => [d.id, d.title, d.folderPath, d.type]).sort()).toEqual([
      [id(1), "Lease", "Contracts", "contract"],
      [id(2), "全聯 2026-12-20", "財務/收據", "receipt"],
    ]);
    // Found by what stands on the page.
    expect((await env.ok("GET", "/v1/search?q=Elm", { token })).hits.map((h: { document: { id: string } }) => h.document.id)).toEqual([id(1)]);

    await b.sync();
    expect(await b.paths()).toEqual(["Contracts/Lease.pdf", "財務/收據/全聯 2026-12-20.pdf"]);
    expect((await b.meta(2))?.type).toBe("receipt");
    // Nothing to do any more: neither phone sends or fetches again.
    a.asked.length = b.asked.length = 0;
    await a.sync();
    await b.sync();
    expect([...a.asked, ...b.asked].filter((r) => !r.startsWith("GET /v1/sync/changes"))).toEqual([]);
  });

  it("a new version, a new name and another folder reach the other phone, whoever made them", async () => {
    const { token, a, b } = await start();
    await a.save(1, "Lease.pdf", await phonePdf(1, ["Page one"], { title: "Lease" }));
    await a.sync();
    await b.sync();

    // On the phone.
    await a.save(1, "Lease.pdf", await phonePdf(1, ["Page one", "signed"], { title: "Lease" }));
    await a.sync();
    await b.sync();
    expect((await b.get(1))?.contentHash).not.toBe(undefined);
    expect(Buffer.from((await b.store.readFile(id(1)))!).equals(Buffer.from((await a.store.readFile(id(1)))!)) || (await b.meta(1))?.version.number === 2).toBe(true);

    // In the browser.
    const before = (await a.store.readFile(id(1)))!;
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Home", parentId: null } });
    await env.ok("PATCH", `/v1/documents/${id(1)}`, { token, json: { title: "Lease 2027", folderId: folder.id, tags: ["flat"] } });
    await a.sync();
    await b.sync();
    expect(await a.paths()).toEqual(["Home/Lease 2027.pdf"]);
    expect(await b.paths()).toEqual(["Home/Lease 2027.pdf"]);
    expect((await a.meta(1))?.tags).toEqual(["flat"]);
    expect((await a.meta(1))?.title).toBe("Lease 2027");
    // Only what the file says about itself has changed: the phone sees that, and its pages stay editable there.
    expect(await samePages(before, (await a.store.readFile(id(1)))!)).toBe(true);
  });

  it("a paper stays where the phone has filed it: the rules of the account are the same ones, and have had their turn", async () => {
    const { token, a } = await start();
    const rules = [{ id: "01JRULE0000000000000000001", name: "Uber", order: 0, enabled: true, match: "all", conditions: [{ field: "party", op: "contains", value: "Uber" }], action: { moveToFolderId: "", addTags: ["expenses"] } }];
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Expenses", parentId: null } });
    rules[0]!.action.moveToFolderId = folder.id;
    await env.ok("PUT", "/v1/rules", { token, json: rules });
    const uber = { type: "receipt" as const, fields: [{ key: "vendor", value: "Uber", confidence: 0.95 }] };
    // Somebody has put this one with the car on the phone, whatever the rule says.
    await a.save(1, "Car/Ride.pdf", await phonePdf(1, ["Uber 12.40"], { title: "Ride", folder: "Car", ...uber }));
    expect((await a.sync()).errors ?? []).toEqual([]);
    const { items } = await env.ok("GET", "/v1/documents", { token });
    expect(items.map((d: { title: string; folderPath: string; tags: string[] }) => [d.title, d.folderPath, d.tags])).toEqual([["Ride", "Car", []]]);
    // What comes from elsewhere is filed by it.
    const form = new FormData();
    form.append("file", new Blob([(await phonePdf(2, ["Uber 9.10"], { title: "Second ride", ...uber })) as BlobPart], { type: "application/pdf" }), "Second ride.pdf");
    expect((await env.ok("POST", "/v1/documents", { token, form })) as object).toMatchObject({ folderPath: "Expenses", tags: ["expenses"] });
    await a.sync();
    expect(await a.paths()).toEqual(["Car/Ride.pdf", "Expenses/Second ride.pdf"]);
  });

  it("a title stays what it is, also when no file could be called that", async () => {
    const { token, a, b } = await start();
    const titles = ["Offer A/B: 5% off?", "合約：A | B", "con", '"Quoted" <draft>', ".hidden", "2026.12.20"];
    // The app names its files like this, and the server has to say the same, or they would rename each other's files.
    const names = titles.map((t) => `Work/${sanitizeFileName(t)}.pdf`);
    expect(titles.map((t) => cloudDocPath("Work", t))).toEqual(names.map((n) => `/${n}`));
    for (const [i, title] of titles.entries()) await a.save(i + 1, names[i]!, await phonePdf(i + 1, [title], { title }));
    await a.sync();
    expect((await env.ok("GET", "/v1/documents", { token })).items.map((d: { title: string }) => d.title).sort()).toEqual([...titles].sort());
    await b.sync();
    expect(await b.paths()).toEqual([...names].sort());
    expect((await b.meta(1))?.title).toBe(titles[0]);
    a.asked.length = 0;
    await a.sync();
    expect(a.asked.filter((r) => !r.startsWith("GET "))).toEqual([]);
    expect(await a.paths()).toEqual([...names].sort());
  });

  it("the first sync of a full phone asks once for each document", async () => {
    const { token, a, b } = await start();
    const many = 60;
    for (let n = 1; n <= many; n++) await a.save(n, `Papers/${2020 + (n % 5)}/Paper ${n}.pdf`, await phonePdf(n, [`Paper ${n}`], { title: `Paper ${n}`, folder: `Papers/${2020 + (n % 5)}` }));
    expect((await a.sync()).uploaded).toBe(many);
    expect(a.asked.filter((r) => r === "POST /v1/documents")).toHaveLength(many);
    // Beside the files only folders and the list are asked for.
    expect(a.asked.length).toBeLessThan(many + 30);
    expect((await env.ok("GET", "/v1/documents?limit=200", { token })).items).toHaveLength(many);
    expect((await b.sync()).downloaded).toBe(many);
    expect(await b.paths()).toEqual(await a.paths());
  });

  it("the trash is one for all", async () => {
    const { token, a, b } = await start();
    await a.save(1, "Papers/Old.pdf", await phonePdf(1, ["Old"], { title: "Old" }));
    await a.sync();
    await b.sync();
    const rec = (await b.get(1))!;
    await b.store.put({ ...rec, trashedAt: "2026-12-21T10:00:00.000Z", trashOrigin: "local", dirty: true });
    await b.sync();
    expect((await env.ok("GET", "/v1/documents", { token })).items).toEqual([]);
    expect((await env.ok("GET", "/v1/trash", { token })).map((d: { id: string }) => d.id)).toEqual([id(1)]);
    await a.sync();
    expect((await a.get(1))?.trashedAt).toBeTruthy();
    // Taken out of the trash in the browser: back on both.
    await env.ok("POST", `/v1/documents/${id(1)}/restore`, { token });
    await a.sync();
    await b.sync();
    expect(await a.paths()).toEqual(["Papers/Old.pdf"]);
    expect(await b.paths()).toEqual(["Papers/Old.pdf"]);

    // Deleted and taken back on a phone: the same document, no second one.
    const again = (await a.get(1))!;
    await a.store.put({ ...again, trashedAt: "2026-12-21T11:00:00.000Z", trashOrigin: "local", dirty: true });
    await a.sync();
    await b.sync();
    expect(await b.paths()).toEqual([]);
    const { trashedAt: _at, trashOrigin: _who, ...back } = (await a.get(1))!;
    await a.store.put({ ...back, dirty: true, syncState: "local" });
    await a.sync();
    await b.sync();
    expect((await env.ok("GET", "/v1/documents", { token })).items.map((d: { id: string }) => d.id)).toEqual([id(1)]);
    expect(await env.ok("GET", "/v1/trash", { token })).toEqual([]);
    expect(await a.paths()).toEqual(["Papers/Old.pdf"]);
    expect(await b.paths()).toEqual(["Papers/Old.pdf"]);
  });

  it("changed on both phones: nothing is lost", async () => {
    const { token, a, b } = await start();
    await a.save(1, "Papers/Note.pdf", await phonePdf(1, ["Note"], { title: "Note" }));
    await a.sync();
    await b.sync();
    await a.save(1, "Papers/Note.pdf", await phonePdf(1, ["Note", "from the Pixel"], { title: "Note" }));
    await b.save(1, "Papers/Note.pdf", await phonePdf(1, ["Note", "from the iPhone"], { title: "Note" }));
    for (const phone of [a, b, a]) expect((await phone.sync()).errors ?? []).toEqual([]);
    const { items } = await env.ok("GET", "/v1/documents", { token });
    expect(items).toHaveLength(2);
    const texts = await Promise.all(items.map(async (d: { id: string }) => (await env.ok("GET", `/v1/documents/${d.id}/text`, { token })).pages.map((p: { text: string }) => p.text).join(" ")));
    expect(texts.some((t) => t.includes("Pixel")) && texts.some((t) => t.includes("iPhone"))).toBe(true);
    expect(await a.paths()).toHaveLength(2);
    expect(await b.paths()).toHaveLength(2);
  });

  it("reminders are the same on the phone and in the browser, whoever changes them", async () => {
    const { token, a, b } = await start();
    const lease: Partial<DocumentMeta> = {
      title: "Lease",
      type: "contract",
      fields: [{ key: "expiryDate", value: "2027-06-30", confidence: 0.7, needsReview: true }],
      // As the phone writes them: the date on the paper, wanted earlier than usual, and two of somebody's own.
      reminders: [
        { kind: "contract_expiry", fieldKey: "expiryDate", dueDate: "2027-06-30", leadTimes: [{ days: 60 }], enabled: true },
        { kind: "custom", dueDate: "2027-02-01", leadTimes: [{ days: 1 }, { days: 0 }], enabled: true, title: "Call the landlord" },
        { kind: "custom", dueDate: "2027-03-01", leadTimes: [{ days: 7 }], enabled: false, title: "Ask for the deposit" },
      ],
    };
    await a.save(1, "Lease.pdf", await phonePdf(1, ["Lease"], lease));
    await a.sync();
    type Listed = { id: string; kind: string; title: string; dueDate: string; enabled: boolean; leadTimes: unknown; documentTitle: string };
    const list = (): Promise<Listed[]> => env.ok("GET", "/v1/reminders", { token });
    const [landlord, deposit, expiry] = await list();
    expect([landlord, deposit, expiry]).toMatchObject([
      { kind: "custom", title: "Call the landlord", dueDate: "2027-02-01", enabled: true, documentTitle: "Lease" },
      { kind: "custom", title: "Ask for the deposit", dueDate: "2027-03-01", enabled: false, documentTitle: "Lease" },
      { kind: "contract_expiry", title: "Lease", dueDate: "2027-06-30", leadTimes: [{ days: 60 }] },
    ]);

    // In the browser: the date was read wrong. How early to be told of it stays, and so do one's own.
    await env.ok("PATCH", `/v1/documents/${id(1)}`, { token, json: { title: "Flat", fields: [{ key: "expiryDate", value: "2027-07-31", confidence: 1, confirmed: true }] } });
    await b.sync();
    const [own1, own2] = lease.reminders!.slice(1);
    const moved = { ...lease.reminders![0]!, dueDate: "2027-07-31" };
    expect((await b.meta(1))?.reminders).toEqual([moved, own1, own2]);
    // They are the same ones: a calendar knows them by their ids.
    expect((await list()).map((r) => [r.id, r.title])).toEqual([[landlord!.id, "Call the landlord"], [deposit!.id, "Ask for the deposit"], [expiry!.id, "Flat"]]);

    // Another one, made in the browser; one switched on in the list; one put off on the phone.
    const more = { kind: "custom" as const, dueDate: "2027-01-15", leadTimes: [{ days: 0 }], enabled: true, title: "Pay the rent" };
    await env.ok("PATCH", `/v1/documents/${id(1)}`, { token, json: { reminders: [moved, own1, own2, more], reason: "Reminder added" } });
    await env.ok("PATCH", `/v1/reminders/${deposit!.id}`, { token, json: { enabled: true, leadTimes: [{ days: 3 }] } });
    await b.sync();
    expect((await b.meta(1))?.reminders).toEqual(expect.arrayContaining([moved, own1, { ...own2, enabled: true, leadTimes: [{ days: 3 }] }, more]));
    const onPhone = (await b.meta(1))!;
    await b.save(1, (await b.get(1))!.path, await embedDocumentMeta((await b.store.readFile(id(1)))!, { ...onPhone, reminders: [moved, { ...own1!, dueDate: "2027-02-08" }, more] }));
    await b.sync();
    expect((await list()).map((r) => [r.title, r.dueDate, r.enabled])).toEqual([
      ["Pay the rent", "2027-01-15", true],
      ["Call the landlord", "2027-02-08", true],
      ["Flat", "2027-07-31", true],
    ]);
    expect((await list())[1]!.id).toBe(landlord!.id);
    await a.sync();
    expect((await a.meta(1))?.reminders).toEqual((await b.meta(1))?.reminders);

    // The day of a reminder that comes from the paper is corrected there.
    expect((await env.call("PATCH", `/v1/reminders/${expiry!.id}`, { token, json: { dueDate: "2027-08-31" } })).status).toBe(400);
  });

  it("a server that somebody runs for themselves takes documents from every edition of the app", async () => {
    const { token, a } = await start({ REGION: "intl-us" });
    await a.save(1, "Miete.pdf", await phonePdf(1, ["Miete"], { title: "Miete", region: "intl-eu" }));
    await a.save(2, "合同.pdf", await phonePdf(2, ["hetong"], { title: "合同", region: "cn" }));
    const r = await a.sync();
    expect(r.errors ?? []).toEqual([]);
    expect((await env.ok("GET", "/v1/documents", { token })).items).toHaveLength(2);
  });

  it("keeps a family's documents in step for those who may change them, and only as long as they may", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true" } });
    const { a, b, folder } = await family(env, "viewer");
    const phone = new Phone(env, b.token, "Kid");
    const own = `${folder.path}/Insurance.pdf`;
    const parent = new Phone(env, a.token, "Pixel");
    await parent.save(1, own, await phonePdf(1, ["Policy 42"], { title: "Insurance", folder: folder.path }));
    expect((await parent.sync()).errors ?? []).toEqual([]);
    await phone.save(2, "School/Drawing.pdf", await phonePdf(2, ["A house"], { title: "Drawing", folder: "School" }));

    // Who can only look: nothing on the phone that could be changed in vain. The browser shows it.
    expect((await phone.sync()).errors ?? []).toEqual([]);
    expect(await phone.paths()).toEqual(["School/Drawing.pdf"]);
    expect((await env.ok("GET", `/v1/documents/${(await env.ok("GET", "/v1/documents", { token: b.token })).items.find((d: { title: string }) => d.title === "Insurance").id}`, { token: b.token })).title).toBe("Insurance");

    // Allowed to change them from now on: what has been there for long comes as well.
    await env.ok("PATCH", `/v1/family/members/${b.accountId}`, { token: a.token, json: { role: "editor" } });
    expect((await phone.sync()).errors ?? []).toEqual([]);
    expect(await phone.paths()).toEqual(["School/Drawing.pdf", own].sort());
    await phone.save(1, own, await phonePdf(1, ["Policy 42", "signed"], { title: "Insurance", folder: folder.path }));
    expect((await phone.sync()).errors ?? []).toEqual([]);
    await parent.sync();
    expect((await parent.get(1))?.versionNumber).toBe(2);
    expect((await parent.get(1))?.contentHash).toBe((await phone.get(1))?.contentHash);

    // Out of the family: they leave the phone (into its trash), one's own stay; nothing is deleted on the server.
    await env.ok("DELETE", `/v1/family/members/${b.accountId}`, { token: a.token });
    expect((await phone.sync()).errors ?? []).toEqual([]);
    expect(await phone.paths()).toEqual(["School/Drawing.pdf"]);
    expect((await phone.get(1))?.trashedAt).toBeTruthy();
    await phone.sync();
    await parent.sync();
    expect(await parent.paths()).toEqual([own]);
  });

  it("what was allowed to be changed and can only be looked at now leaves the phone, and does not come back", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true" } });
    const { a, b, folder } = await family(env, "editor");
    const [parent, kid] = [new Phone(env, a.token, "Pixel"), new Phone(env, b.token, "Kid")];
    await parent.save(1, `${folder.path}/Insurance.pdf`, await phonePdf(1, ["Policy 42"], { title: "Insurance", folder: folder.path }));
    await parent.sync();
    await kid.sync();
    expect(await kid.paths()).toEqual([`${folder.path}/Insurance.pdf`]);
    await env.ok("PATCH", `/v1/family/members/${b.accountId}`, { token: a.token, json: { role: "viewer" } });
    expect((await kid.sync()).errors ?? []).toEqual([]);
    expect(await kid.paths()).toEqual([]);
    // It is not asked for again and again.
    kid.asked.length = 0;
    await kid.sync();
    expect(kid.asked).toEqual(["GET /v1/sync/changes"]);
  });

  describe("several papers of one name", () => {
    /** Three receipts that are all called the same, as the app has them: with a number in the file name, not in the title. */
    const NAMES = ["Shop/收據.pdf", "Shop/收據 (2).pdf", "Shop/收據 (3).pdf"];
    const sorted = (paths: string[]) => [...paths].sort();
    const receipt = (n: number, lines = [`Receipt ${n}`], title = "收據") => phonePdf(n, lines, { title, folder: "Shop" });
    let token: string, a: Phone, b: Phone;
    const papers = async (): Promise<[string, string, string, number][]> =>
      (await env.ok("GET", "/v1/documents", { token })).items.map((d: { id: string; title: string; folderPath: string; versionNumber: number }) => [d.id, d.title, d.folderPath, d.versionNumber]).sort();
    /** Both phones, until nobody has anything new. What was written on the server meanwhile. */
    const settle = async () => {
      a.asked.length = b.asked.length = 0;
      for (const phone of [a, b, a, b]) expect((await phone.sync()).errors ?? []).toEqual([]);
      return [...a.asked, ...b.asked].filter((r) => !r.startsWith("GET "));
    };
    const rename = async (phone: Phone, n: number, path: string, title: string) => phone.save(n, path, await receipt(n, [`Receipt ${n}`], title));

    async function three() {
      ({ token, a, b } = await start());
      for (const [i, path] of NAMES.entries()) await a.save(i + 1, path, await receipt(i + 1));
      expect((await a.sync()).uploaded).toBe(3);
    }

    it("are sent once, keep their title, and nobody renames them", async () => {
      await three();
      const all = [1, 2, 3].map((n) => [id(n), "收據", "Shop", 1]);
      expect(await papers()).toEqual(all);
      expect(await settle()).toEqual([]);
      expect(await papers()).toEqual(all);
      expect(await a.paths()).toEqual(sorted(NAMES));
      // The other phone has all three, each with a place of its own.
      expect(await b.paths()).toEqual(sorted(NAMES));
      expect((await b.store.all()).map((r) => r.versionNumber)).toEqual([1, 1, 1]);
      expect((await b.meta(2))?.title).toBe("收據");
    });

    it("a new name and another folder reach the one that is meant, whoever gives them", async () => {
      await three();
      await settle();
      // In the browser.
      await env.ok("PATCH", `/v1/documents/${id(2)}`, { token, json: { title: "午餐" } });
      expect(await settle()).toEqual([]);
      for (const phone of [a, b]) {
        expect((await phone.get(2))?.path).toBe("Shop/午餐.pdf");
        expect((await phone.meta(2))?.title).toBe("午餐");
        expect(await phone.paths()).toHaveLength(3);
      }
      // On a phone, to a name that another one has by now: the number is the file's, and not the title's.
      await rename(b, 3, "Shop/午餐 (2).pdf", "午餐");
      await settle();
      expect((await papers()).map(([, title]) => title)).toEqual(["收據", "午餐", "午餐"]);
      expect((await a.get(3))?.path).toBe("Shop/午餐 (2).pdf");
      expect((await a.meta(3))?.title).toBe("午餐");
      // The two of one name go somewhere else together, and keep the names of their files.
      const before = (await papers()).map(([, , , version]) => version);
      const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Food", parentId: null } });
      for (const n of [3, 2]) await env.ok("PATCH", `/v1/documents/${id(n)}`, { token, json: { folderId: folder.id } });
      expect(await settle()).toEqual([]);
      for (const phone of [a, b]) expect([(await phone.get(2))?.path, (await phone.get(3))?.path]).toEqual(["Food/午餐.pdf", "Food/午餐 (2).pdf"]);
      expect((await papers()).map(([, , , version]) => version)).toEqual([before[0], before[1]! + 1, before[2]! + 1]);
    });

    it("a number that belongs to the title is one", async () => {
      ({ token, a, b } = await start());
      await a.save(1, "Bills/Rechnung (1).pdf", await phonePdf(1, ["1"], { title: "Rechnung (1)" }));
      await settle();
      await env.ok("PATCH", `/v1/documents/${id(1)}`, { token, json: { title: "Rechnung (2)" } });
      expect(await settle()).toEqual([]);
      expect([await a.paths(), await b.paths()]).toEqual([["Bills/Rechnung (2).pdf"], ["Bills/Rechnung (2).pdf"]]);
      await b.save(1, "Bills/Rechnung (7).pdf", await phonePdf(1, ["1"], { title: "Rechnung (7)" }));
      await settle();
      expect((await papers()).map(([, title]) => title)).toEqual(["Rechnung (7)"]);
      await b.save(1, "Bills/Rechnung.pdf", await phonePdf(1, ["1"], { title: "Rechnung" }));
      await settle();
      expect((await papers()).map(([, title]) => title)).toEqual(["Rechnung"]);
      expect((await a.meta(1))?.title).toBe("Rechnung");
    });

    it("changed on both phones: one copy more, and not two", async () => {
      await three();
      await settle();
      await a.save(2, NAMES[1]!, await receipt(2, ["Receipt 2", "from the Pixel"]));
      await b.save(2, (await b.get(2))!.path, await receipt(2, ["Receipt 2", "from the iPhone"]));
      await settle();
      expect(await papers()).toHaveLength(4);
      expect([(await a.paths()).length, (await b.paths()).length]).toEqual([4, 4]);
      const texts = await Promise.all((await papers()).map(async ([d]) => JSON.stringify(await env.ok("GET", `/v1/documents/${d}/text`, { token }))));
      expect(["Pixel", "iPhone"].map((who) => texts.filter((t) => t.includes(who)).length)).toEqual([1, 1]);
    });

    it("out of the trash again under another number: the same paper, and nothing is written", async () => {
      await three();
      await settle();
      const rec = (await a.get(2))!;
      await a.store.put({ ...rec, trashedAt: "2026-12-21T10:00:00.000Z", trashOrigin: "local" });
      await a.sync();
      await b.sync();
      expect(await papers()).toHaveLength(2);
      const { trashedAt: _at, trashOrigin: _who, ...back } = (await a.get(2))!;
      // Its old name was given away in between.
      await a.store.put({ ...back, path: "Shop/收據 (4).pdf" });
      await settle();
      expect(await papers()).toEqual([1, 2, 3].map((n) => [id(n), "收據", "Shop", 1]));
      expect((await a.get(2))?.path).toBe("Shop/收據 (4).pdf");
      expect(await b.paths()).toHaveLength(3);
    });

    it("one that comes from the browser finds its place beside one that is not sent yet", async () => {
      ({ token, a, b } = await start());
      const form = new FormData();
      form.append("file", new Blob([samplePdf(["from the browser"]) as BlobPart], { type: "application/pdf" }), "收據.pdf");
      form.append("folderId", (await env.ok("POST", "/v1/folders", { token, json: { name: "Shop", parentId: null } })).id);
      await env.ok("POST", "/v1/documents", { token, form });
      await a.save(1, NAMES[0]!, await receipt(1));
      await settle();
      expect((await papers()).map(([, title, , version]) => [title, version])).toEqual([["收據", 1], ["收據", 1]]);
      expect((await a.get(1))?.path).toBe(NAMES[0]);
      for (const phone of [a, b]) expect(await phone.paths()).toEqual(sorted(NAMES.slice(0, 2)));
    });

    it("a title that is too long for a file stays whole", async () => {
      ({ token, a, b } = await start());
      const title = "中華民國一百一十五年度".repeat(10);
      // What the app makes of it: 240 bytes, and the second one with a number.
      const cut = title.slice(0, 78);
      for (const n of [1, 2]) await a.save(n, `Tax/${cut}${n > 1 ? " (2)" : ""}.pdf`, await phonePdf(n, [`Tax ${n}`], { title }));
      await settle();
      expect((await papers()).map(([, t, , version]) => [t, version])).toEqual([[title, 1], [title, 1]]);
      expect(await a.paths()).toEqual([`Tax/${cut} (2).pdf`, `Tax/${cut}.pdf`]);
      // On the other phone the app cuts the name it is given, and tells the engine where the file lies now.
      const other = (await b.get(1))!;
      await b.store.put({ ...other, path: `Tax/${cut}.pdf` });
      expect(await settle()).toEqual([]);
      expect((await papers()).map(([, t, , version]) => [t, version])).toEqual([[title, 1], [title, 1]]);
      expect((await b.get(1))?.path).toBe(`Tax/${cut}.pdf`);
    });
  });
});
