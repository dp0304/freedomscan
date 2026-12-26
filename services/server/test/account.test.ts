import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";
import { runJobs } from "../src/jobs/index.ts";
import type { Logger } from "../src/util/logger.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** Signing in and staying signed in, devices, leaving, and what somebody who sets a server up gets to know. */

let env: TestEnv;
afterEach(() => env?.close());

describe("signing in", () => {
  it("goes on as long as the device is used, and ends when it was away for the whole time", async () => {
    env = makeEnv({ env: { SESSION_TTL_DAYS: "90" } });
    const { token } = await env.login("dana@example.com");
    // A phone that is used every month: after 90 days it used to be locked out, and could only come back by e-mail.
    for (let i = 0; i < 12; i++) {
      env.clock.advanceDays(30);
      await env.ok("GET", "/v1/me", { token });
    }
    env.clock.advanceDays(91);
    expect((await env.call("GET", "/v1/me", { token })).status).toBe(401);
  });

  it("can be for some people only, and tells the others where nobody else sees it", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true", SIGN_UP_ALLOWED: "Dana@example.com, *@family.example" } });
    const start = async (email: string) => {
      const answer = await env.ok("POST", "/v1/auth/email/start", { json: { email } });
      expect(answer).toEqual({ ok: true });
      return env.mail.mails.at(-1)!;
    };
    const { token } = await env.login("dana@example.com");
    await env.login("kid@family.example");
    const refused = await start("stranger@example.com");
    expect(refused).toMatchObject({ to: "stranger@example.com", subject: "You can’t sign in to api.test yet" });
    expect(refused.meta?.code).toBeUndefined();
    expect((await env.call("POST", "/v1/auth/email/verify", { json: { email: "stranger@example.com", code: "123456", deviceName: "x" } })).status).toBe(400);
    // `*@family.example` is not everything that ends like it.
    expect((await start("mallory@notfamily.example")).meta?.code).toBeUndefined();
    // Somebody on the list may bring their family.
    await env.ok("POST", "/v1/family", { token });
    await env.ok("POST", "/v1/family/invites", { token, json: { emailOrPhone: "stranger@example.com", role: "viewer" } });
    await env.login("stranger@example.com");
  });

  it("lists the devices by the names they gave, and signs one out from another", async () => {
    env = makeEnv();
    const names = ["Chrome · Mac", "Pixel 9"];
    const tokens: string[] = [];
    for (const deviceName of names) {
      await env.ok("POST", "/v1/auth/email/start", { json: { email: "dana@example.com" } });
      const code = env.mail.mails.at(-1)!.meta!.code!;
      tokens.push((await env.ok("POST", "/v1/auth/email/verify", { json: { email: "dana@example.com", code, deviceName, platform: "web" } })).token);
    }
    const devices = await env.ok<{ id: string; name: string; current?: boolean }[]>("GET", "/v1/devices", { token: tokens[0] });
    expect(devices.map((d) => d.name).sort()).toEqual([...names].sort());
    expect(devices.find((d) => d.current)!.name).toBe("Chrome · Mac");
    await env.ok("DELETE", `/v1/devices/${devices.find((d) => !d.current)!.id}`, { token: tokens[0] });
    expect((await env.call("GET", "/v1/me", { token: tokens[1] })).status).toBe(401);
    // A version says from which device it came.
    const doc = await env.ok("POST", "/v1/documents", { token: tokens[0], form: uploadForm(samplePdf(), metaFor({ id: "018f3333-0000-7000-8000-000000000001", title: "Lease" })) });
    await env.ok("PATCH", `/v1/documents/${doc.id}`, { token: tokens[0], json: { title: "Lease 2027" } });
    expect((await env.ok("GET", `/v1/documents/${doc.id}`, { token: tokens[0] })).versions[0].author).toMatchObject({ kind: "user", device: "Chrome · Mac" });
  });

  it("says before anybody waits for a mail that the code is in the log", async () => {
    env = makeEnv();
    expect(await env.ok("GET", "/v1/config")).toMatchObject({ loginMethods: expect.arrayContaining(["email_link"]), codesInLog: ["email_link"] });
    env.close();
    env = makeEnv({ env: { MAIL_TRANSPORT: "webhook", MAIL_WEBHOOK_URL: "http://127.0.0.1:9/mail" } });
    expect((await env.ok("GET", "/v1/config")).codesInLog).toEqual([]);
  });
});

describe("leaving", () => {
  it("can be taken back for 30 days, and then takes everything along", async () => {
    env = makeEnv();
    const { token } = await env.login("dana@example.com");
    const put = () => env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Rent"]), metaFor({ id: "018f3333-0000-7000-8000-000000000002", title: "Rent" })) });
    await put();
    const { deletionScheduledAt } = await env.ok("DELETE", "/v1/me", { token });
    expect(deletionScheduledAt).toBe("2027-01-20T10:00:00.000Z");
    await env.flush();
    const mail = env.mail.mails.at(-1)!;
    // Whose server it is, and where one can still change one's mind.
    expect(mail.text).toContain("api.test");
    expect(mail.text).toContain("http://app.test/settings/account");
    expect((await env.ok("POST", "/v1/me/keep", { token })).account.deletionScheduledAt).toBeNull();
    env.clock.advanceDays(31);
    await runJobs(env.deps);
    expect((await env.ok("GET", "/v1/documents", { token })).items).toHaveLength(1);

    await env.ok("DELETE", "/v1/me", { token });
    env.clock.advanceDays(31);
    await runJobs(env.deps);
    expect((await env.call("GET", "/v1/me", { token })).status).toBe(401);
    expect(env.deps.db.get("SELECT COUNT(*) AS n FROM documents")).toEqual({ n: 0 });
  });
});

describe("a web app at another address", () => {
  const ask = (e: TestEnv, origin: string) => Promise.resolve(e.app.request("/v1/config", { headers: { origin } })).then((r) => r.headers.get("access-control-allow-origin"));

  it("is let in when the settings name it, next to the usual ones", async () => {
    env = makeEnv({ env: { APP_BASE_URL: "https://docs.example.org/app", CORS_ORIGINS: "http://192.168.1.20:8080, http://nas:8080/" } });
    for (const origin of ["https://docs.example.org", "http://portal.test", "http://192.168.1.20:8080", "http://nas:8080"]) expect(await ask(env, origin), origin).toBe(origin);
    expect(await ask(env, "https://evil.example")).toBeNull();
    expect(() => loadConfig({ CORS_ORIGINS: "docs.example.org" })).toThrow(ConfigError);
  });

  it("is named in the log when it is refused, once", async () => {
    const said: unknown[][] = [];
    const log: Logger = { debug() {}, info() {}, error() {}, warn: (msg, fields) => said.push([msg, fields]) };
    env = makeEnv({ overrides: { log } });
    for (let i = 0; i < 3; i++) await ask(env, "http://192.168.1.20:8080");
    expect(said).toContainEqual([expect.stringContaining("CORS_ORIGINS"), { origin: "http://192.168.1.20:8080" }]);
    expect(said.filter(([message]) => (message as string).includes("CORS_ORIGINS"))).toHaveLength(1);
  });
});
