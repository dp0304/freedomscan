import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "@freedomscan/i18n";
import { LOCALES, PermissionLevel } from "@freedomscan/schema";
import { t } from "../src/i18n/messages.ts";
import { COLOURS } from "../src/oauth/pages.ts";
import { form, hidden, Jar } from "./connect.ts";
import { makeEnv, type TestEnv } from "./helpers.ts";

/** What somebody sees who connects an AI app: the server draws these pages by itself. */
let env: TestEnv;
afterEach(() => env?.close());
/** A server that sends its mails, as opposed to one that writes them into its log. */
const SENDS = { MAIL_TRANSPORT: "webhook", MAIL_WEBHOOK_URL: "https://mail.test/send" };

const plain = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "\n").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** An app that sends somebody here, whose browser wants `language`. */
async function arrive(language = "en", name = "Claude", address = "https://claude.ai/api/mcp/auth_callback") {
  const app = await env.ok("POST", "/oauth/register", { json: { redirect_uris: [address], client_name: name }, status: 201 });
  const jar = new Jar();
  const q = new URLSearchParams({ response_type: "code", client_id: app.client_id, code_challenge: "a".repeat(43), code_challenge_method: "S256" });
  const open = async (path: string) => {
    const res = await env.app.request(path, { headers: { "accept-language": language, cookie: jar.header() } });
    jar.take(res);
    return { status: res.status, html: await res.text(), headers: res.headers };
  };
  const first = await open(`/oauth/authorize?${q}`);
  const [request, csrf] = [hidden(first.html, "request")!, hidden(first.html, "csrf")!];
  const send = async (path: string, fields: Record<string, string>) => {
    const res = await form(env, path, { request, csrf, ...fields }, jar, { "accept-language": language });
    return { status: res.status, html: await res.text(), to: res.headers.get("location") };
  };
  return { first, open, send, request, jar };
}

const signIn = async (who: Awaited<ReturnType<typeof arrive>>, target = "kim@example.org") => {
  await who.send("/oauth/login", { target });
  const { to } = await who.send("/oauth/login", { target, code: env.mail.mails.at(-1)!.meta!.code! });
  return who.open(to!);
};

describe("connecting an AI app", () => {
  it.each(LOCALES)("%s: every page is in the language of whoever reads it", async (locale) => {
    env = makeEnv({ env: SENDS });
    const word = createTranslator(locale).t;
    const who = await arrive(locale);
    expect(who.first.html).toContain(`<html lang="${locale}">`);
    for (const key of ["login.title", "login.email", "login.send"] as const) expect(plain(who.first.html)).toContain(t(locale, key));
    const sent = await who.send("/oauth/login", { target: "kim@example.org" });
    expect(plain(sent.html)).toContain(t(locale, "login.code_sent", { target: "kim@example.org" }));

    const page = plain((await signIn(who)).html);
    expect(page).toContain(t(locale, "consent.title", { client: "Claude" }));
    expect(page).toContain(t(locale, "consent.rules", { propose: word("permission.propose") }));
    for (const level of PermissionLevel.options) expect(page).toContain(word(`permission.${level}`));
    for (const key of ["common.allow", "common.deny", "permission.duration.30d", "ai.thirdPartyNotice"] as const) expect(page).toContain(word(key));
    expect(page).not.toMatch(/[{}]|undefined/);
    if (locale !== "en") expect(page).not.toMatch(/\b(Folders|Allow|Deny|Access|Choose|Profile cards)\b/);
  });

  it("says what is wrong: the address, the code, or too many tries", async () => {
    env = makeEnv();
    const who = await arrive();
    const said = (html: string) => /role="alert"[^>]*>([^<]+)</.exec(html)?.[1];
    const address = await who.send("/oauth/login", { target: "kim" });
    expect(said(address.html)).toBe("Enter a valid email address.");
    expect(address.html).toContain('value="kim"');
    expect(said((await who.send("/oauth/login", { target: "kim@example.org" })).html)).toBeUndefined();
    const wrong = await who.send("/oauth/login", { target: "kim@example.org", code: "000000" });
    expect(said(wrong.html)).toBe("That code isn’t right. Please check it and try again.");
    // The code of before still counts: an empty field sends no other one.
    const mails = env.mail.mails.length;
    expect(said((await who.send("/oauth/login", { target: "kim@example.org", code: "" })).html)).toBe("That code isn’t right. Please check it and try again.");
    expect(env.mail.mails).toHaveLength(mails);
    for (let i = 0; i < 4; i++) await who.send("/oauth/login", { target: "kim@example.org", code: "", again: "1" });
    expect(env.mail.mails).toHaveLength(mails + 4);
    const enough = await who.send("/oauth/login", { target: "kim@example.org", code: "", again: "1" });
    expect(said(enough.html)).toBe("Too many requests. Please wait a moment and try again.");
    expect(enough.html).toContain('name="code"');
  });

  it("stays a page when the message can't go out", async () => {
    env = makeEnv({ overrides: { mailer: { send: async () => Promise.reject(new Error("no route to the mail server")) } } });
    const who = await arrive();
    const res = await who.send("/oauth/login", { target: "kim@example.org" });
    expect(res.status).toBe(200);
    expect(plain(res.html)).toContain("Something went wrong. Please try again.");
    expect(res.html).toContain('name="target"');
  });

  it("says where the code is on a server that sends no mail", async () => {
    env = makeEnv({ env: { SELF_HOSTED: "true", MAIL_TRANSPORT: "console" } });
    const who = await arrive();
    expect(plain((await who.send("/oauth/login", { target: "kim@example.org" })).html)).toContain("This server sends no messages. The code for kim@example.org is in its log");
  });

  it("lets somebody else sign in on the same browser", async () => {
    env = makeEnv();
    const who = await arrive();
    expect(plain((await signIn(who)).html)).toContain("Account: kim@example.org");
    const out = await who.send("/oauth/login", { other: "1" });
    expect(plain(out.html)).toContain("Sign in to continue");
    // Not for this page alone: the way back doesn't lead to the account of before either.
    expect(plain((await who.open(`/oauth/authorize?request=${who.request}`)).html)).toContain("Sign in to continue");
    expect(env.deps.db.all("SELECT 1 FROM sessions WHERE kind = 'oauth_web'")).toEqual([]);
    expect(plain((await signIn(who, "lee@example.org")).html)).toContain("Account: lee@example.org");
  });

  it("names the sign-in in the list of devices", async () => {
    env = makeEnv();
    await signIn(await arrive("de"));
    const { accountId } = env.deps.db.get<{ accountId: string }>("SELECT id AS accountId FROM accounts")!;
    expect(env.deps.db.all("SELECT name FROM devices WHERE account_id = ?", accountId)).toEqual([{ name: "Anmeldung, um Claude zu verbinden" }]);
  });

  it("shows a name as it is, whatever is in it", async () => {
    env = makeEnv();
    const who = await arrive("en", '<img src=x onerror="alert(1)">');
    for (const { html } of [who.first, await signIn(who)]) {
      expect(html).not.toContain("<img");
      expect(plain(html)).toContain('<img src=x onerror="alert(1)">');
    }
    expect(who.first.headers.get("content-security-policy")).toMatch(/^default-src 'none'; style-src 'nonce-[^']+'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/);
  });

  it("says where the app really is, whatever it calls itself", async () => {
    env = makeEnv();
    const box = (html: string) => /<div class="(from[^"]*)">([\s\S]*?)<\/div>/.exec(html)!.slice(1).map((s) => plain(s).replace(/\s+/g, " ").trim());
    const here = "The app runs on this device. Go on only if you have just started it yourself.";
    for (const [address, look, said] of [
      ["https://claude.ai/api/mcp/auth_callback", "from", "The app’s address: claude.ai"],
      ["https://claude.ai.example.net/api/mcp/auth_callback", "from odd", "The app’s address: claude.ai.example.net Any app can call itself “Claude”. Go on only if this is the address you expect."],
      ["http://localhost:6274/callback", "from odd", here],
      ["http://127.0.0.1:33418/", "from odd", here],
    ] as const) {
      const who = await arrive("en", "Claude", address);
      // On both pages: where somebody signs in, and where they say yes.
      for (const { html } of [who.first, await signIn(who)]) expect([address, ...box(html)]).toEqual([address, look, said]);
    }
    expect(env.deps.db.all("SELECT kind, count(*) AS n FROM oauth_clients GROUP BY kind ORDER BY kind")).toEqual([{ kind: "claude", n: 1 }, { kind: "other", n: 3 }]);
  });

  it("isn't written down again and again for somebody who only opens it", async () => {
    env = makeEnv();
    const who = await arrive();
    const { client_id } = env.deps.db.get<{ client_id: string }>("SELECT client_id FROM oauth_requests")!;
    const q = new URLSearchParams({ response_type: "code", client_id, code_challenge: "a".repeat(43), code_challenge_method: "S256" });
    for (let n = 1; n < 60; n++) expect((await who.open(`/oauth/authorize?${q}`)).status).toBe(200);
    const enough = await who.open(`/oauth/authorize?${q}`);
    expect([enough.status, plain(enough.html)]).toEqual([429, expect.stringContaining("Too many requests. Please wait a moment and try again.")]);
    expect(env.deps.db.get<{ n: number }>("SELECT count(*) AS n FROM oauth_requests")!.n).toBe(60);
    // Who is in the middle of it goes on.
    expect(plain((await signIn(who)).html)).toContain("Account: kim@example.org");
    env.clock.advance(3_600_000);
    expect((await who.open(`/oauth/authorize?${q}`)).status).toBe(200);
  });

  it("says so when there were too many wrong codes today", async () => {
    env = makeEnv();
    const who = await arrive();
    const said = (html: string) => /role="alert"[^>]*>([^<]+)</.exec(html)?.[1];
    const target = "kim@example.org";
    const guess = async () => {
      await who.send("/oauth/login", { target });
      const right = env.mail.mails.at(-1)!.meta!.code!;
      const answers = [];
      for (let i = 0; i < 5; i++) answers.push(said((await who.send("/oauth/login", { target, code: right === "123456" ? "654321" : "123456" })).html));
      return { right, answers };
    };
    for (let n = 0; n < 6; n++) {
      expect((await guess()).answers).toEqual(Array(5).fill("That code isn’t right. Please check it and try again."));
      // (longer than such a page is good for)
      env.clock.advance(15 * 60_000);
      env.deps.db.run("UPDATE oauth_requests SET expires_at = ?", new Date(env.clock.ms + 3_600_000).toISOString());
    }
    const mails = env.mail.mails.length;
    expect(said((await who.send("/oauth/login", { target })).html)).toBe("Too many requests. Please wait a moment and try again.");
    expect(env.mail.mails).toHaveLength(mails);
  });

  it("tells what to do about a link that is no good any more", async () => {
    env = makeEnv();
    for (const path of ["/oauth/authorize?request=0123456789abcdef", "/oauth/authorize?client_id=nobody"]) {
      const res = await env.app.request(path, { headers: { "accept-language": "fr" } });
      expect(res.status).toBe(400);
      expect(plain(await res.text())).toContain("Retournez dans l’app que vous voulez connecter et recommencez.");
    }
  });

  it("has the colours of the apps", () => {
    const css = readFileSync(new URL("../../../packages/ui/src/tokens.css", import.meta.url), "utf8");
    const [light, dark] = [css.slice(0, css.indexOf("@media (prefers-color-scheme: dark)")), css.slice(css.indexOf("@media (prefers-color-scheme: dark)"), css.indexOf(".fs-dark"))];
    const token = (part: string, name: string) => new RegExp(`--fs-${name}: ([^;]+);`).exec(part)?.[1];
    expect(COLOURS.light).toEqual(Object.fromEntries(Object.keys(COLOURS.light).map((k) => [k, token(light, k)])));
    expect(COLOURS.dark).toEqual(Object.fromEntries(Object.keys(COLOURS.dark).map((k) => [k, token(dark, k)])));
  });
});
