import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTranslator, messageArguments, parseMessage } from "@freedomscan/i18n";
import { callTool, say } from "@freedomscan/mcp";
import { LOCALES, type EditAction, type Locale } from "@freedomscan/schema";
import { CATALOGS } from "../src/i18n/catalogs/index.ts";
import { t, type MessageKey } from "../src/i18n/messages.ts";
import { runJobs } from "../src/jobs/index.ts";
import { createAuditSink, createDataSource, createNotifier, createRateLimiter } from "../src/mcp/index.ts";
import { mcpContextFor, type AiClientRow } from "../src/services/aiclients.ts";
import { createClient, upsertGrant } from "./connect.ts";
import { makeEnv, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

/** The product speaks ten languages, and so does what the server writes by itself: mails, news, and words in documents. */
const keys = Object.keys(CATALOGS.en) as MessageKey[];
const other = LOCALES.filter((l) => l !== "en");
const problems = (locale: Locale, wrong: (text: string, key: MessageKey) => boolean) => keys.filter((k) => wrong(CATALOGS[locale][k], k));

let env: TestEnv;
afterEach(() => env?.close());

describe("the server's own texts", () => {
  it.each(LOCALES)("%s has all of them, with the same places to fill in", (locale) => {
    expect(Object.keys(CATALOGS[locale])).toEqual(keys);
    expect(problems(locale, (text) => !text.trim() || (parseMessage(text), false))).toEqual([]);
    expect(problems(locale, (text, k) => messageArguments(text).join() !== messageArguments(CATALOGS.en[k]).join())).toEqual([]);
  });

  it.each(other)("%s is no English in disguise", (locale) => {
    // Words that are the same there; lines that only put two things together have none.
    const same = ["Freedomscan", "Account: {who}", "Code", "Document", "Email", "Questions"];
    expect(problems(locale, (text, k) => /\p{L}{3}/u.test(text.replace(/\{\w+\}/g, "")) && text === CATALOGS.en[k] && !same.includes(text))).toEqual([]);
  });

  it("keeps to the marks and spaces of each language", () => {
    for (const locale of LOCALES) expect(problems(locale, (text) => /!|！|\.\.\.|--/.test(text)), locale).toEqual([]);
    // A straight apostrophe is part of the format of messages; a text message keeps it, because ’ would double its price.
    for (const locale of LOCALES) expect(problems(locale, (text, k) => /['"]/.test(text) && !k.endsWith(".sms")), locale).toEqual([]);
    expect(problems("fr", (text) => /[^\u202F][?;]|[^\u00A0][:%]|«[^\u00A0]|[^\u00A0]»/.test(text.replace(/\{[^{}]*, (plural|select),/g, "").replace(/https?:/g, "")))).toEqual([]);
    expect(problems("zh-Hant", (text) => /[“”]|[扫设档们这个说时网盘机页载删线码证储务动关开发单选应该从记产门题书号类级报账]/.test(text))).toEqual([]);
    expect(problems("zh-Hans", (text) => /[「」]|[掃設檔們這個說時網盤機頁載刪線碼證儲務動關開發單選應該從記產門題書號類級報帳]/.test(text))).toEqual([]);
    // A date ends with 日 there, and no space follows that.
    for (const locale of ["zh-Hant", "zh-Hans"] as const) expect(problems(locale, (text) => /\{date\} [一-龯]/.test(text)), locale).toEqual([]);
    expect(problems("de", (text) => /[”]|\bSie\b|\bIhre?/.test(text))).toEqual([]);
    // Japanese puts no space between its own signs and Latin letters.
    expect(problems("ja", (text) => /[ぁ-んァ-ヶ一-龯] [A-Za-z{0-9]|[A-Za-z}0-9] [ぁ-んァ-ヶ一-龯]/.test(text))).toEqual([]);
    // Korean particles change with the sound before them, which nobody knows of a name.
    expect(problems("ko", (text) => /\}[은는이가을를과와](?![가-힣])/.test(text))).toEqual([]);
    // An Italian article would have to change with the number: "l’8 gennaio".
    expect(problems("it", (text) => /\b(il|al|dal|del|nel) \{/i.test(text))).toEqual([]);
  });

  it("has a code in one text message, whatever it costs per message", () => {
    const gsm = /^[@£$¥èéùìòÇ\nØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà]*$/;
    for (const locale of LOCALES) {
      for (const key of ["login.sms", "verify.sms"] as const) {
        const text = t(locale, key, { code: "123456" });
        expect(text, locale).toContain("123456");
        expect(text.length, `${locale}: ${text}`).toBeLessThanOrEqual(gsm.test(text) ? 160 : 70);
      }
    }
  });

  it("uses every one of them", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === "catalogs" ? [] : f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]));
    const code = files(join(import.meta.dirname, "../src")).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(keys.filter((k) => !code.includes(`"${k}"`) && !code.includes(`\`${k.replace(/[^.]+$/, "")}\${`))).toEqual([]);
  });

  it("falls back to English for a language it doesn't know", () => {
    expect(t(undefined, "version.moved")).toBe("Moved");
    expect(t("xx" as Locale, "version.moved")).toBe("Moved");
  });
});

describe("in the language of the account", () => {
  /** Somebody who signs in with an app in that language. */
  const account = async (locale: Locale, server: Record<string, string> = {}): Promise<{ token: string; accountId: string }> => {
    env = makeEnv({ env: server, writes: `${Object.values(CATALOGS[locale]).join("")}${createTranslator(locale).t("ai.disclaimer")}` });
    const email = "somebody@example.org";
    await env.ok("POST", "/v1/auth/email/start", { json: { email, locale } });
    const mail = env.mail.mails.at(-1)!;
    expect(mail.subject).toBe(CATALOGS[locale]["login.subject"]);
    expect(mail.text).toBe(t(locale, "login.body", { code: mail.meta!.code! }));
    const s = await env.ok("POST", "/v1/auth/email/verify", { json: { email, code: mail.meta!.code, deviceName: "Test" } });
    expect(s.account.locale).toBe(locale);
    return { token: s.token, accountId: s.account.id };
  };
  const add = (token: string, name: string) => env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf([name]), undefined, {}, `${name}.pdf`) });
  const reasons = async (token: string, id: string): Promise<string[]> => (await env.ok("GET", `/v1/documents/${id}`, { token })).versions.map((v: { reason?: string }) => v.reason ?? "");

  it.each(LOCALES)("%s: what arrived through a link, by app and by mail", async (locale) => {
    const { token } = await account(locale);
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Flat 3", parentId: null } });
    const link = await env.ok("POST", "/v1/inbox-links", { token, json: { name: "Papers", items: [{ id: "a", name: "Payslip", required: true }], destinationFolderId: folder.id, expiresAt: "2027-01-31T00:00:00Z", verification: "none", notifyOnSubmission: true } });
    const path = `/v1/public/inbox/${link.url.split("/").pop()}/submissions`;
    const sub = await env.ok("POST", path, { json: { senderName: "Kim" } });
    const headers = { "X-Upload-Token": sub.uploadToken };
    for (const n of [1, 2]) {
      const form = new FormData();
      form.append("itemId", "a");
      form.append("file", new Blob([samplePdf([`Payslip ${n}`]) as BlobPart]), `${n}.pdf`);
      await env.ok("POST", `${path}/${sub.submissionId}/files`, { form, headers });
    }
    await env.ok("POST", `${path}/${sub.submissionId}/submit`, { json: {}, headers });
    await env.flush();
    const { title, body } = (await env.ok("GET", "/v1/notifications", { token }))[0];
    expect(title).toBe(t(locale, "inbox.received.title", { name: "Papers" }));
    expect(body).toBe(t(locale, "inbox.received.body", { sender: "Kim", count: 2, folder: "Flat 3/Kim" }));
    expect(body).toMatch(/Kim.*2/);
    expect(body).not.toMatch(locale === "en" ? /[{}]/ : /[{}]|sent|Saved/);
    expect(env.mail.mails.at(-1)).toMatchObject({ subject: title, text: expect.stringContaining(body) });
  });

  it.each(LOCALES)("%s: what a version changed", async (locale) => {
    const { token, accountId } = await account(locale);
    const doc = await add(token, "Lease");
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Flat 3", parentId: null } });
    await env.ok("POST", "/v1/documents/batch", { token, json: { ids: [doc.id], action: "move", folderId: folder.id } });
    await env.ok("POST", "/v1/documents/batch", { token, json: { ids: [doc.id], action: "tag", addTags: ["2026"] } });
    expect((await reasons(token, doc.id))[0]).toBe(`${t(locale, "version.moved")} · ${t(locale, "version.tags")}`);

    const ctx = { accountId, now: env.clock.now(), plan: "free", client: { id: "01JAICLIENT000000000000000", name: "Claude", kind: "claude" }, grant: {} } as never;
    const ai = createDataSource(env.deps);
    for (const [action, key] of [
      [{ kind: "rename", title: "Lease 2027" }, "version.ai.renamed"],
      [{ kind: "tag", add: ["flat"], remove: [] }, "version.ai.tags"],
      [{ kind: "append_text_page", text: "Signed." }, "version.ai.page"],
    ] as [EditAction, MessageKey][]) {
      await ai.applyEdit(ctx, doc.id, action);
      expect((await reasons(token, doc.id))[0]).toBe(t(locale, key));
    }
    if (locale !== "en") expect((await reasons(token, doc.id)).join()).not.toMatch(/by AI|Moved|changed/);
  });

  it.each(LOCALES)("%s: what an AI asks for, and what it wrote", async (locale) => {
    const { token, accountId } = await account(locale);
    const folder = await env.ok("POST", "/v1/folders", { token, json: { name: "Flat 3", parentId: null } });
    const doc = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Dana Miller lives here"]), undefined, { folderId: folder.id }, "Lease.pdf") });
    const claude = createClient(env, accountId);
    upsertGrant(env, claude, [{ folderId: folder.id, level: "propose" }]);
    const ctx = mcpContextFor(env.deps, env.deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ?", claude)!);
    const opts = { dataSource: createDataSource(env.deps), audit: createAuditSink(env.deps), rateLimiter: createRateLimiter(env.deps), notifier: createNotifier(env.deps) };
    const answer = await callTool(ctx, opts, "propose_edit", { documentId: doc.id, action: { kind: "redact", targets: ["Dana Miller"], saveAsNewDocument: true } });
    expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();

    const [told] = await env.ok("GET", "/v1/notifications", { token });
    const sentence = say(locale, "wantsRedact", { who: "Claude", title: "Lease" });
    expect(told).toMatchObject({ kind: "ai_write_request", title: t(locale, "ai.write.title", { client: "Claude" }), body: sentence });
    const [asked] = await env.ok("GET", "/v1/proposals?status=pending", { token });
    expect(asked).toMatchObject({ summary: sentence, diff: [
      { label: say(locale, "redact"), after: say(locale, "placeOnce", { what: "Dana Miller", pages: 1 }) },
      { label: say(locale, "saveAs"), after: say(locale, "newCopy") },
    ] });

    const { documentId, saveError } = await env.ok("POST", "/v1/ai/tasks", { token, json: { task: "summarize", scope: { kind: "document", id: doc.id }, saveAsDocument: true } });
    expect(saveError).toBeUndefined();
    expect((await env.ok("GET", `/v1/documents/${documentId}`, { token })).title).toBe(`${t(locale, "ai.task.summarize")} - Lease`);
  });

  it("the plan by its name", async () => {
    const { accountId } = await account("de", { SELF_HOSTED: "false" });
    env.deps.db.run("UPDATE accounts SET plan = 'family', auto_renew = 1, plan_renews_at = ? WHERE id = ?", "2026-12-24T10:00:00.000Z", accountId);
    env.deps.policy.legal.autoRenewNoticeDays = 7;
    await runJobs(env.deps);
    expect(env.deps.db.all<{ title: string; body: string }>("SELECT title, body FROM notifications WHERE kind = 'auto_renew_notice'")).toEqual([
      { title: "Dein Tarif verlängert sich am 24. Dezember 2026", body: expect.stringContaining("Dein Tarif „Familie“ verlängert sich am 24. Dezember 2026 automatisch.") },
    ]);
  });
});
