import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Room } from "../src/http/room.ts";
import { createSyncLib } from "../src/lib/sync.ts";
import { makeEnv, samplePdf, type TestEnv } from "./helpers.ts";

/** What people without an account can do to a server, and where that ends. */

let env: TestEnv;
afterEach(() => env?.close());

describe("limits by address", () => {
  /** How many mails with a code one caller gets until they have to wait; `from`: what stands in the header each time. */
  async function mails(trust: string, from: (n: number) => Record<string, string>): Promise<number> {
    env?.close();
    env = makeEnv({ env: { TRUST_PROXY: trust } });
    for (let n = 0; n < 45; n++) {
      const res = await env.call("POST", "/v1/auth/email/start", { json: { email: `p${n}@example.com` }, headers: from(n) });
      if (res.status === 429) return n;
      expect(res.status).toBe(200);
    }
    return Infinity;
  }
  const forwarded = (...list: string[]) => ({ "x-forwarded-for": list.join(", ") });

  it("count the caller that the own proxy names, not what the caller has written before it", async () => {
    expect(await mails("true", (n) => forwarded(`203.0.113.${n}`, "198.51.100.7"))).toBe(30);
    // Without a proxy the header counts for nothing.
    expect(await mails("false", (n) => forwarded(`203.0.113.${n}`))).toBe(30);
    expect(await mails("true", (n) => forwarded(`203.0.113.${n}`))).toBe(Infinity);
  });

  it("behind two proxies count whom the first one names", async () => {
    // (a CDN, and the nginx of the server, which names the CDN)
    expect(await mails("2", (n) => forwarded(`203.0.113.${n}`, "192.0.2.1"))).toBe(Infinity);
    expect(await mails("2", (n) => forwarded(`10.9.8.${n}`, "203.0.113.5", "192.0.2.1"))).toBe(30);
    expect(await mails("2", () => forwarded("203.0.113.5"))).toBe(30);
  });

  it("take a home with its many addresses of the new kind for one", async () => {
    const hex = (n: number) => (n + 1).toString(16);
    expect(await mails("true", (n) => forwarded(`2001:db8:12:34:${hex(n)}::${hex(n)}`))).toBe(30);
    expect(await mails("true", (n) => forwarded(n % 2 ? `[2001:DB8:0012:34::${hex(n)}]:4711` : `2001:db8:12:34::${hex(n)}`))).toBe(30);
    expect(await mails("true", (n) => forwarded(`2001:db8:12:${hex(n)}::1`))).toBe(Infinity);
    // The old kind written as the new one is still the old one.
    expect(await mails("true", (n) => forwarded(n % 2 ? "::ffff:203.0.113.5" : "203.0.113.5:4711"))).toBe(30);
  });
});

/** Something that is sent in pieces, and never comes to an end by itself. */
function flood(first = "", of = " ") {
  let pieces = 0;
  const piece = new Uint8Array(16 * 1024).fill(of.charCodeAt(0));
  const body = new ReadableStream<Uint8Array>({ pull: (out) => out.enqueue(pieces++ ? piece : new TextEncoder().encode(first)) }, { highWaterMark: 0 });
  return { body, pieces: () => pieces };
}
const send = (path: string, body: BodyInit, headers: Record<string, string> = {}, method = "POST") =>
  Promise.resolve(env.app.request(path, { method, headers, body, duplex: "half" } as RequestInit));
const JSON_TYPE = { "content-type": "application/json" };

describe("how much somebody may send", () => {
  const start = (more: number) => JSON.stringify({ email: "kim@example.org" }) + " ".repeat(more);

  it("is little for who has no account, whether they say how much it is or not", async () => {
    env = makeEnv();
    expect((await send("/v1/auth/email/start", start(60_000), JSON_TYPE)).status).toBe(200);
    const res = await send("/v1/auth/email/start", start(70_000), JSON_TYPE);
    expect([res.status, (await res.json()).error]).toEqual([413, expect.objectContaining({ code: "validation" })]);
    // Told that it is too much, nothing of it is read. Not told, no more than what is allowed.
    const told = flood(start(0));
    expect((await send("/v1/auth/email/start", told.body, { ...JSON_TYPE, "content-length": "70000" })).status).toBe(413);
    expect(told.pieces()).toBe(0);
    for (const path of ["/v1/auth/email/start", "/v1/public/share/made-up/unlock", "/oauth/register", "/oauth/login", "/oauth/token", "/oauth/consent"]) {
      const endless = flood("{");
      const { status } = await send(path, endless.body, JSON_TYPE);
      expect([path, status, endless.pieces() <= 7]).toEqual([path, 413, true]);
    }
  });

  it("is enough for long lists with an account", async () => {
    env = makeEnv();
    const { token } = await env.login("kim@example.org");
    const signedIn = { ...JSON_TYPE, authorization: `Bearer ${token}` };
    const name = (more: number) => JSON.stringify({ displayName: "Kim" }) + " ".repeat(more);
    expect((await send("/v1/me", name(5_000_000), signedIn, "PATCH")).status).toBe(200);
    expect((await send("/v1/me", name(17 * 1024 * 1024), signedIn, "PATCH")).status).toBe(413);
    const endless = flood(name(0));
    expect((await send("/v1/me", endless.body, signedIn, "PATCH")).status).toBe(413);
    expect(endless.pieces()).toBeLessThan(1100);
  });

  it("is nothing where nobody waits for a file", async () => {
    env = makeEnv();
    const { token } = await env.login("desk@example.com");
    const [inbox] = (await env.ok("GET", "/v1/folders", { token })) as { id: string }[];
    const link = await env.ok("POST", "/v1/inbox-links", {
      token,
      json: { name: "Papers", items: [{ id: "a", name: "Lease", required: true }], destinationFolderId: inbox!.id, expiresAt: "2027-01-01T00:00:00Z", verification: "none", notifyOnSubmission: false },
    });
    const at = `/v1/public/inbox/${link.url.split("/r/")[1]}/submissions`;
    const session = await env.ok("POST", at, { json: { senderName: "Kim" } });
    const over = await env.ok("POST", "/v1/handoff", { token });
    await env.ok("POST", `/v1/public/handoff/${over.id}/done`);

    const type = { "content-type": "multipart/form-data; boundary=b" };
    const upload = '--b\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n';
    for (const [path, headers] of [
      ["/v1/public/handoff/0123456789abcdefghijkl/files", {}],
      [`/v1/public/handoff/${over.id}/files`, {}],
      ["/v1/public/inbox/made-up/submissions/made-up/files", { "x-upload-token": "made-up" }],
      [`${at}/made-up/files`, { "x-upload-token": session.uploadToken }],
      [`${at}/${session.submissionId}/files`, {}],
      [`${at}/${session.submissionId}/files`, { "x-upload-token": "made-up" }],
    ] as [string, Record<string, string>][]) {
      const file = flood(upload, "x");
      const { status } = await send(path, file.body, { ...type, ...headers });
      expect([path, status >= 400 && status < 413, file.pieces()]).toEqual([path, true, 0]);
    }
    // Where somebody waits for it, a file ends at its limit.
    const mine = await env.ok("POST", "/v1/handoff", { token });
    env.deps.config.maxUploadBytes = 1024 * 1024;
    for (const more of [{}, { "content-length": "9000000" }] as Record<string, string>[]) {
      const file = flood(upload, "x");
      const res = await send(`/v1/public/handoff/${mine.id}/files`, file.body, { ...type, ...more });
      expect([res.status, (await res.json()).error.details]).toEqual([413, { maxBytes: 1024 * 1024 }]);
      expect(file.pieces()).toBeLessThan("content-length" in more ? 1 : 200);
    }
  });

  it("waits outside while the server is full of files of others", async () => {
    env = makeEnv({ overrides: { strangersRoom: new Room(10_000_000, 30) } });
    const { token } = await env.login("desk@example.com");
    const { id } = await env.ok("POST", "/v1/handoff", { token });
    const form = () => {
      const f = new FormData();
      f.append("file", new File([samplePdf(["One"]) as BlobPart], "scan.pdf"));
      return f;
    };
    let leave!: () => void;
    const others = env.deps.strangersRoom.within("203.0.113.9", 10_000_000, () => new Promise<void>((go) => (leave = go)));
    const full = await env.call("POST", `/v1/public/handoff/${id}/files`, { form: form() });
    expect([full.status, full.headers.get("retry-after"), (await full.json()).error.code]).toEqual([503, "5", "internal"]);
    leave();
    await others;
    await env.ok("POST", `/v1/public/handoff/${id}/files`, { form: form() });
  });
});

describe("guessing a code", () => {
  const from = (ip: string) => ({ headers: { "x-forwarded-for": ip } });
  const email = "kim@example.org";
  const right = () => env.mail.mails.findLast((m) => m.to === email && m.meta?.code)!.meta!.code!;
  const wrong = () => (right() === "123456" ? "654321" : "123456");
  const ask = (ip: string) => env.call("POST", "/v1/auth/email/start", { json: { email }, ...from(ip) });
  const tryIt = (ip: string, code: string) => env.call("POST", "/v1/auth/email/verify", { json: { email, code, deviceName: "Test" }, ...from(ip) });
  /** Guesses with new codes until no more are taken; how many. */
  async function guess(ip: string): Promise<number> {
    for (let n = 0; ; ) {
      env.clock.advance(15 * 60_000);
      if ((await ask(ip)).status === 429) return n;
      for (let i = 0; i < 5; i++) if ((await tryIt(ip, wrong())).status === 400) n++;
    }
  }

  it("ends for a day after thirty from one address, and for that address only", async () => {
    env = makeEnv({ env: { TRUST_PROXY: "true" } });
    expect(await guess("203.0.113.5")).toBe(30);
    // Kim asks at home and signs in there; the other one could not even with the right code.
    expect((await ask("198.51.100.7")).status).toBe(200);
    const late = await tryIt("203.0.113.5", right());
    expect(late.status).toBe(429);
    expect(Number(late.headers.get("retry-after"))).toBeGreaterThan(20 * 3600);
    expect((await tryIt("198.51.100.7", right())).status).toBe(200);
    env.clock.advanceDays(1);
    expect((await ask("203.0.113.5")).status).toBe(200);
    expect((await tryIt("203.0.113.5", right())).status).toBe(200);
  });

  it("ends for everybody after many from many addresses", async () => {
    env = makeEnv({ env: { TRUST_PROXY: "true" } });
    let all = 0;
    for (let i = 0; i < 12; i++) {
      all += await guess(`203.0.113.${i}`);
      if (all >= 150) break;
      env.clock.advance(60_000);
    }
    expect(all).toBe(150);
    expect((await ask("198.51.100.7")).status).toBe(429);
    env.clock.advanceDays(1);
    expect((await ask("198.51.100.7")).status).toBe(200);
    expect((await tryIt("198.51.100.7", right())).status).toBe(200);
  });

  it("counts by whom it is for: the codes of others are not touched", async () => {
    env = makeEnv({ env: { TRUST_PROXY: "true" } });
    await guess("203.0.113.5");
    await env.ok("POST", "/v1/auth/email/start", { json: { email: "lee@example.org" }, ...from("203.0.113.5") });
    await env.ok("POST", "/v1/auth/email/verify", { json: { email: "lee@example.org", code: env.mail.mails.at(-1)!.meta!.code!, deviceName: "Test" }, ...from("203.0.113.5") });
  });
});

describe("a server for a few", () => {
  it("tells people who may not enter so, but is no machine for letters to strangers", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true", SIGN_UP_ALLOWED: "anna@example.com", TRUST_PROXY: "true" } });
    const ask = async (n: number) => (await env.call("POST", "/v1/auth/email/start", { json: { email: `p${n}@example.com` }, headers: { "x-forwarded-for": `203.0.113.${n}` } })).status;
    // Nobody learns from the answer who has an account here, or whether a mail has gone out.
    for (let n = 0; n < 40; n++) expect(await ask(n)).toBe(200);
    expect(env.mail.mails).toHaveLength(20);
    expect(env.mail.mails.every((m) => !m.meta?.code)).toBe(true);
    env.clock.advance(3_600_000);
    await ask(41);
    expect(env.mail.mails).toHaveLength(21);
    expect((await env.login("anna@example.com")).token).toBeTruthy();
  });

  it("does not listen for ever to a drive that never stops talking", async () => {
    let sent = 0;
    const drive = createServer((_, res) => {
      res.writeHead(207, { "content-type": "application/xml" });
      const more = () => {
        while (!res.destroyed && res.write(Buffer.alloc(64 * 1024, " "))) sent += 64 * 1024;
        if (!res.destroyed) res.once("drain", more);
      };
      more();
    });
    await new Promise<void>((ready) => drive.listen(0, "127.0.0.1", ready));
    try {
      const { port } = drive.address() as AddressInfo;
      const began = Date.now();
      expect(await createSyncLib({ ownNetwork: true }).testConnection("webdav", "/", { url: `http://127.0.0.1:${port}/dav`, username: "u", password: "p" })).toBe(false);
      expect(Date.now() - began).toBeLessThan(10_000);
      expect(sent).toBeLessThan(40 * 1024 * 1024);
    } finally {
      drive.closeAllConnections();
      drive.close();
    }
  });
});

describe("files from a phone without an account", () => {
  const file = (line: string) => {
    const form = new FormData();
    form.append("file", new File([samplePdf([line]) as BlobPart], "scan.pdf", { type: "application/pdf" }));
    return form;
  };

  it("are kept for six hours at the longest, however busy the phone is", async () => {
    env = makeEnv();
    const h = await env.ok("POST", "/v1/handoff");
    const from = env.clock.now().getTime();
    let hours = 0;
    while ((await env.ok("GET", `/v1/public/handoff/${h.id}`)).valid && hours < 20) {
      env.clock.advance(30 * 60_000);
      hours += 0.5;
    }
    expect([hours, env.clock.now().getTime() - from]).toEqual([6, 6 * 3_600_000]);
    // Who is signed in has all day.
    const { token } = await env.login("desk@example.com");
    const mine = await env.ok("POST", "/v1/handoff", { token });
    for (let i = 0; i < 20; i++) {
      expect((await env.ok("GET", `/v1/public/handoff/${mine.id}`)).valid).toBe(true);
      env.clock.advance(30 * 60_000);
    }
  });

  it("get a part of the disk and no more, all of them together", async () => {
    env = makeEnv();
    const [one, other] = [await env.ok("POST", "/v1/handoff"), await env.ok("POST", "/v1/handoff")];
    await env.ok("POST", `/v1/public/handoff/${one.id}/files`, { form: file("One") });
    env.deps.db.run("UPDATE handoff_files SET size_bytes = ?", 2 * 1024 ** 3);
    const full = await env.call("POST", `/v1/public/handoff/${other.id}/files`, { form: file("Two") });
    expect([full.status, (await full.json()).error.code]).toEqual([507, "quota_exceeded"]);
    // That is no matter of those who are signed in.
    const { token } = await env.login("desk@example.com");
    const mine = await env.ok("POST", "/v1/handoff", { token });
    await env.ok("POST", `/v1/public/handoff/${mine.id}/files`, { form: file("Three") });
  });

  it("are not kept at all where only some people may have an account", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true", SIGN_UP_ALLOWED: "anna@example.com" } });
    expect((await env.call("POST", "/v1/handoff")).status).toBe(401);
    const { token } = await env.login("anna@example.com");
    const h = await env.ok("POST", "/v1/handoff", { token });
    await env.ok("POST", `/v1/public/handoff/${h.id}/files`, { form: file("Anna's") });
  });
});
