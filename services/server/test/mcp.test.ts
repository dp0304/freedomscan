import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { listFormFields } from "@freedomscan/pdf";
import { runJobs } from "../src/jobs/index.ts";
import { isPrivateAddress, publicFetch } from "../src/util/public-net.ts";
import { form, hidden, Jar } from "./connect.ts";
import { formPdf, makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

/** Full OAuth 2.1 dance: DCR → authorize → login → consent → token. */
async function connect(e: TestEnv, email: string, levels: (folders: { id: string; path: string }[]) => Record<string, string>, resource = "http://api.test/mcp") {
  const reg = await e.app.request("/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude" }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = await reg.json();
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const jar = new Jar();
  const q = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "xyz", code_challenge: challenge, code_challenge_method: "S256", resource });
  const loginPage = await e.app.request(`/oauth/authorize?${q}`);
  jar.take(loginPage);
  const html = await loginPage.text();
  expect(loginPage.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  const request = hidden(html, "request")!;
  const csrf = hidden(html, "csrf")!;
  await form(e, "/oauth/login", { request, csrf, target: email }, jar);
  const code = e.mail.mails.at(-1)!.meta!.code!;
  const loggedIn = await form(e, "/oauth/login", { request, csrf, target: email, code }, jar);
  expect(loggedIn.status).toBe(303);
  const consent = await e.app.request(loggedIn.headers.get("location")!, { headers: { cookie: jar.header() } });
  const consentHtml = await consent.text();
  expect(consentHtml).toContain("Claude");
  const folderIds = [...consentHtml.matchAll(/name="level_([^"]+)"/g)].map((m) => m[1]!);
  const me = await e.login(email);
  const folders = (await e.ok("GET", "/v1/folders", { token: me.token })).filter((f: { id: string }) => folderIds.includes(f.id));
  const allow = await form(e, "/oauth/consent", { request, csrf, decision: "allow", duration: "30d", ...levels(folders) }, jar);
  expect(allow.status).toBe(303);
  const back = new URL(allow.headers.get("location")!);
  expect(back.origin + back.pathname).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("xyz");
  const tok = await e.app.request("/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id, redirect_uri: REDIRECT }).toString(),
  });
  expect(tok.status).toBe(200);
  const tokens = await tok.json();
  const replay = () =>
    e.app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id }).toString(),
    });
  return { client_id, tokens, userToken: me.token, replay };
}

async function rpc(e: TestEnv, token: string | null, method: string, params: unknown) {
  const res = await e.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res;
}

async function tool(e: TestEnv, token: string, name: string, args: unknown) {
  const res = await rpc(e, token, "tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.result as { content: { text: string }[]; structuredContent?: any; isError?: boolean };
}

describe("remote MCP + OAuth 2.1 (§8.18)", () => {
  it("advertises metadata and answers 401 with resource_metadata", async () => {
    env = makeEnv();
    const meta = await env.ok("GET", "/.well-known/oauth-authorization-server");
    expect(meta).toMatchObject({ issuer: "http://api.test", code_challenge_methods_supported: ["S256"], registration_endpoint: "http://api.test/oauth/register" });
    const pr = await env.ok("GET", "/.well-known/oauth-protected-resource/mcp");
    expect(pr).toMatchObject({ resource: "http://api.test/mcp", authorization_servers: ["http://api.test"] });
    const res = await rpc(env, null, "tools/list", {});
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('resource_metadata="http://api.test/.well-known/oauth-protected-resource/mcp"');
    expect((await rpc(env, "fsa_bogus", "tools/list", {})).status).toBe(401);
  });

  it("rejects bad registrations and unregistered redirect URIs", async () => {
    env = makeEnv();
    const bad = await env.app.request("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) });
    expect(bad.status).toBe(400);
    const res = await env.app.request("/oauth/authorize?response_type=code&client_id=nope&redirect_uri=https%3A%2F%2Fevil.example%2F");
    expect(res.status).toBe(400); // error page, never a redirect
  });

  it("answers a broken request for a token with the error that belongs to it", async () => {
    env = makeEnv();
    const { client_id, client_secret } = await env.ok("POST", "/oauth/register", { json: { redirect_uris: [REDIRECT], client_name: "Claude", token_endpoint_auth_method: "client_secret_basic" }, status: 201 });
    const basic = (s: string) => `Basic ${Buffer.from(s).toString("base64")}`;
    const ask = async (body: string, headers: Record<string, string> = {}) => {
      const res = await env.app.request("/oauth/token", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
      return [res.status, (await res.json()).error, res.headers.get("www-authenticate")];
    };
    const known = { authorization: basic(`${client_id}:${client_secret}`) };
    for (const body of ["", "{", "null"]) expect([body, ...(await ask(body, known))]).toEqual([body, 400, "invalid_request", null]);
    expect(await ask('{"grant_type":"authorization_code","code":null,"code_verifier":7}', known)).toEqual([400, "invalid_request", null]);
    expect(await ask('{"grant_type":["refresh_token"]}', known)).toEqual([400, "unsupported_grant_type", null]);
    // Who it is comes first: the header says so when it was the header.
    for (const said of [basic("%:%"), basic(`${client_id}:wrong`), basic(client_id), "Basic !"]) expect([said, ...(await ask("{}", { authorization: said }))]).toEqual([said, 401, "invalid_client", 'Basic realm="Freedomscan"']);
    expect(await ask(JSON.stringify({ client_id, client_secret: "wrong" }))).toEqual([401, "invalid_client", null]);
  });

  it("gives a token for /mcp to an app that names the server only", async () => {
    env = makeEnv();
    for (const [i, resource] of ["http://api.test", "http://api.test/", "http://api.test/mcp/"].entries()) {
      const { tokens } = await connect(env, `p${i}@example.com`, () => ({}), resource);
      expect([resource, (await rpc(env, tokens.access_token, "tools/list", {})).status]).toEqual([resource, 200]);
    }
    const { client_id } = await env.ok("POST", "/oauth/register", { json: { redirect_uris: [REDIRECT] }, status: 201 });
    const other = await env.app.request(`/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, code_challenge: "a".repeat(43), code_challenge_method: "S256", resource: "https://other.example/mcp" })}`);
    expect(new URL(other.headers.get("location")!).searchParams.get("error")).toBe("invalid_target");
  });

  it("forgets apps that nobody has connected in three months", async () => {
    env = makeEnv();
    const { client_id: used } = await connect(env, "used@example.com", () => ({}));
    await env.ok("POST", "/oauth/register", { json: { redirect_uris: [REDIRECT], client_name: "Looked in once" }, status: 201 });
    env.clock.advanceDays(89);
    await runJobs(env.deps);
    expect(env.deps.db.all("SELECT id FROM oauth_clients")).toHaveLength(2);
    env.clock.advanceDays(2);
    await runJobs(env.deps);
    expect(env.deps.db.all("SELECT id FROM oauth_clients")).toEqual([{ id: used }]);
  });

  it("OAuth → search/get within granted folders only → proposals → refresh rotation → revoke", async () => {
    env = makeEnv();
    const { token } = await env.login("ai@example.com");
    const tax = await env.ok("POST", "/v1/folders", { token, json: { name: "Tax", parentId: null } });
    const priv = await env.ok("POST", "/v1/folders", { token, json: { name: "Private", parentId: null } });
    const text = (s: string) => JSON.stringify([{ page: 1, text: s }]);
    const w2 = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "01JW2000000000000000000000", title: "W-2 2026", type: "other" }), { folderId: tax.id, text: text("Employer Maple Corp wages 85000") }) });
    await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "01JDIARY000000000000000000", title: "Diary" }), { folderId: priv.id, text: text("Maple tree in the garden") }) });

    const { client_id, tokens } = await connect(env, "ai@example.com", (folders) => {
      const out: Record<string, string> = {};
      for (const f of folders) if (f.path === "Tax") out[`level_${f.id}`] = "propose";
      return out;
    });
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600 });

    const listed = await tool(env, tokens.access_token, "list_folders", {});
    expect(JSON.stringify(listed)).toContain("Tax");
    expect(JSON.stringify(listed)).not.toContain("Private");
    const found = await tool(env, tokens.access_token, "search_documents", { query: "maple" });
    const s = JSON.stringify(found);
    expect(s).toContain(w2.id);
    expect(s).not.toContain("01JDIARY000000000000000000");
    const doc = await tool(env, tokens.access_token, "get_document", { id: w2.id });
    expect(JSON.stringify(doc)).toContain("85000");
    const hidden = await tool(env, tokens.access_token, "get_document", { id: "01JDIARY000000000000000000" });
    expect(hidden.isError).toBe(true);

    // propose level → edit waits for the user's approval
    const proposed = await tool(env, tokens.access_token, "propose_edit", { documentId: w2.id, action: { kind: "rename", title: "W-2 2026 (Maple Corp)" } });
    expect(JSON.stringify(proposed)).toContain("pending");
    const pending = await env.ok("GET", "/v1/proposals?status=pending", { token });
    expect(pending).toHaveLength(1);
    const approved = await env.ok("POST", `/v1/proposals/${pending[0].id}/approve`, { token });
    expect(approved).toMatchObject({ status: "approved", resultVersion: 2 });
    expect((await env.ok("GET", `/v1/documents/${w2.id}`, { token })).title).toBe("W-2 2026 (Maple Corp)");
    expect((await env.call("POST", `/v1/proposals/${pending[0].id}/approve`, { token })).status).toBe(409); // never twice
    const v = (await env.ok("GET", `/v1/documents/${w2.id}`, { token })).versions[0];
    expect(v.author).toMatchObject({ kind: "ai", name: "Claude" });

    const audit = await env.ok("GET", "/v1/audit", { token });
    expect(audit.items.length).toBeGreaterThan(3);
    expect(JSON.stringify(audit)).not.toContain("85000"); // no document content in the audit log
    const clients = await env.ok("GET", "/v1/ai/clients", { token });
    expect(clients[0]).toMatchObject({ name: "Claude", kind: "claude" });
    expect(clients[0].callsToday).toBeGreaterThan(0);

    // refresh rotation; reusing an old refresh token revokes the chain
    const refresh = (rt: string) =>
      env.app.request("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt, client_id }).toString(),
      });
    const r1 = await refresh(tokens.refresh_token);
    expect(r1.status).toBe(200);
    const t1 = await r1.json();
    expect((await refresh(tokens.refresh_token)).status).toBe(400);
    expect((await rpc(env, t1.access_token, "tools/list", {})).status).toBe(401); // chain revoked

    // a fresh connection, then revoke it from settings → 401
    const again = await connect(env, "ai@example.com", () => ({}));
    expect((await rpc(env, again.tokens.access_token, "tools/list", {})).status).toBe(200);
    // replaying an authorization code fails and revokes what it issued (RFC 6749 §4.1.2)
    expect((await again.replay()).status).toBe(400);
    expect((await rpc(env, again.tokens.access_token, "tools/list", {})).status).toBe(401);
    env.clock.advance(16 * 60_000); // sign-in code rate limit window
    const third = await connect(env, "ai@example.com", () => ({}));
    const all = await env.ok("GET", "/v1/ai/clients", { token });
    await env.ok("DELETE", `/v1/ai/clients/${all[0].id}`, { token });
    expect((await rpc(env, third.tokens.access_token, "tools/list", {})).status).toBe(401);
  });

  it("fills in a form from a data card: the AI never sees the values, the user sees the page before saying yes", async () => {
    env = makeEnv();
    const { token } = await env.login("form@example.com");
    const at = "2026-12-21T09:00:00.000Z";
    const value = (key: string, v: string, sensitive = false) => ({ key, value: v, sensitive, confirmedAt: at });
    const card = await env.ok("POST", "/v1/profile-cards", {
      token,
      json: { relation: "self", displayName: "Dana", values: [value("fullName", "Dana Placeholder"), value("birthDate", "1990-05-03"), value("email", "dana@example.com"), value("passportNumber", "X12345678", true)] },
    });
    const file = formPdf([
      { name: "f1_01[0]", label: "Full name" },
      { name: "f1_02[0]", label: "Date of birth (MM/DD/YYYY)" },
      { name: "f1_03[0]", label: "Passport number" },
      { name: "f1_04[0]", label: "Occupation" },
      { name: "f1_05[0]", label: "Emergency contact name" },
      { name: "f1_06[0]", label: "Purpose of visit", max: 20 },
    ]);
    const visa = await env.ok("POST", "/v1/documents", { token, form: uploadForm(file, metaFor({ id: "01JFORM0000000000000000000", title: "Visa form", type: "form" })) });
    const scan = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(), metaFor({ id: "01JSCAN0000000000000000000", title: "Clinic form", type: "form" })) });

    const { client_id, tokens } = await connect(env, "form@example.com", (folders) => Object.fromEntries(folders.map((f) => [`level_${f.id}`, "propose"])));
    const fill = (documentId: string, overrides?: Record<string, string>) => tool(env, tokens.access_token, "fill_form", { documentId, profileCardId: card.id, ...(overrides ? { overrides } : {}) });
    expect((await fill(visa.id)).isError).toBe(true); // cards are a permission of their own
    const [client] = await env.ok("GET", "/v1/ai/clients", { token });
    const folders = (await env.ok("GET", "/v1/folders", { token })).map((f: { id: string }) => ({ folderId: f.id, level: "propose" }));
    await env.ok("PUT", `/v1/ai/clients/${client.id}/grant`, { token, json: { folders, profileCards: true, duration: "30d" } });
    expect(client_id).toBeTruthy();

    const said = await fill(visa.id);
    const text = JSON.stringify(said);
    expect(said.isError).toBeFalsy();
    expect(text).toContain("Purpose of visit");
    expect(text).toContain("Occupation");
    expect([text.includes("Placeholder"), text.includes("X12345678"), text.includes("1990")]).toEqual([false, false, false]);

    // Asked again with what was missing: one request is left, not two.
    const wrong = await fill(visa.id, { "Purpose of trip": "Holiday" });
    expect([wrong.isError, JSON.stringify(wrong).includes("Purpose of visit")]).toEqual([true, true]);
    await fill(visa.id, { "Purpose of visit": "Holiday", occupation: "Baker" });
    const pending = await env.ok("GET", "/v1/proposals?status=pending", { token });
    expect(pending).toHaveLength(1);
    const rows = JSON.stringify(pending[0].diff);
    expect(rows).toContain("Full name, Date of birth");
    expect([rows.includes("Placeholder"), rows.includes("X12345678")]).toEqual([false, false]);

    const filled = { "f1_01[0]": "Dana Placeholder", "f1_02[0]": "05/03/1990", "f1_03[0]": "X12345678", "f1_04[0]": "Baker", "f1_05[0]": undefined, "f1_06[0]": "Holiday" };
    const valuesOf = async (res: Response) => Object.fromEntries((await listFormFields(new Uint8Array(await res.arrayBuffer()))).map((f) => [f.name, f.value || undefined]));
    const preview = await env.call("GET", `/v1/proposals/${pending[0].id}/preview`, { token });
    expect([preview.status, preview.headers.get("content-type"), preview.headers.get("cache-control")]).toEqual([200, "application/pdf", "no-store"]);
    expect(await valuesOf(preview)).toEqual(filled);
    expect((await env.ok("GET", `/v1/documents/${visa.id}`, { token })).versionNumber).toBe(1); // looking changes nothing
    const other = await env.login("someone@example.com");
    expect((await env.call("GET", `/v1/proposals/${pending[0].id}/preview`, { token: other.token })).status).toBe(404);

    expect(await env.ok("POST", `/v1/proposals/${pending[0].id}/approve`, { token })).toMatchObject({ status: "approved", resultVersion: 2 });
    const stored = await env.ok("GET", `/v1/documents/${visa.id}/file`, { token });
    expect(await valuesOf(await env.call("GET", new URL(stored.url).pathname))).toEqual(filled);
    expect((await env.ok("GET", "/v1/search?q=Baker%20Placeholder", { token })).hits.map((h: { document: { id: string } }) => h.document.id)).toEqual([visa.id]);
    expect((await env.call("GET", `/v1/proposals/${pending[0].id}/preview`, { token })).status).toBe(409);
    // Nor does it read there what is on the card, now that it is on the page.
    const again = await tool(env, tokens.access_token, "get_document", { id: visa.id });
    expect([again.isError, again.content[0]!.text]).toEqual([true, `Document not found: ${visa.id}`]);
    expect((await tool(env, tokens.access_token, "search_documents", { query: "Baker" })).structuredContent.results).toEqual([]);

    const flat = await fill(scan.id);
    expect([flat.isError, JSON.stringify(flat).includes("open it there")]).toEqual([true, true]);
  });

  it("a number that is masked for an AI can't be found out by asking for it", async () => {
    env = makeEnv();
    const { token } = await env.login("bills@example.com");
    const NUMBER = "4417382905";
    const bills = await env.ok("POST", "/v1/folders", { token, json: { name: "Bills", parentId: null } });
    const fields = [
      { key: "accountNumber", value: NUMBER, confidence: 1 },
      { key: "notes", value: `customer ${NUMBER}`, confidence: 1 },
      { key: "amount", value: 1234, confidence: 1 },
    ];
    const pages = samplePdf(["Waterworks", `Account 4417-3829-05`, "Amount due 1234.00"]);
    const bill = await env.ok("POST", "/v1/documents", { token, form: uploadForm(pages, metaFor({ id: "01JBILL0000000000000000000", title: `Water ${NUMBER}`, type: "bill", tags: ["house", `no ${NUMBER}`], fields }), { folderId: bills.id }) });
    const other = await env.ok("POST", "/v1/documents", { token, form: uploadForm(samplePdf(["Waterworks", "A letter about pipes"]), metaFor({ id: "01JLETTER00000000000000000", title: "Water letter", type: "notes" }), { folderId: bills.id }) });
    const { tokens } = await connect(env, "bills@example.com", (folders) => Object.fromEntries(folders.filter((f) => f.path === "Bills").map((f) => [`level_${f.id}`, "write"])));
    // The free plan allows a hundred calls a day; whoever guesses digits doesn't get far with that, but a server of one's own has no limit.
    env.deps.db.run("UPDATE accounts SET plan = 'plus', plan_renews_at = '2030-01-01T00:00:00.000Z'");
    const ai = (name: string, args: unknown) => tool(env, tokens.access_token, name, args);
    const find = async (query: string, more = {}) => (await ai("search_documents", { query, ...more })).structuredContent.results as { id: string; title: string }[];
    const ids = async (query: string, more = {}) => (await find(query, more)).map((r) => r.id);

    expect((await find("waterworks")).map((r) => r.title).sort()).toEqual(["Water letter", "Water •••• 2905"]);
    expect(await ids("2905")).toEqual([bill.id]);
    for (let d = 0; d <= 9; d++) expect(await ids(`${d}2905`)).toEqual([]);
    expect(await ids(NUMBER)).toEqual([]);
    expect(await ids(`waterworks ${NUMBER}`)).toEqual(await ids("waterworks 1111111111"));
    // Left out by it, or by a wrong one: the same.
    expect(await ids(`waterworks -${NUMBER}`)).toEqual(await ids("waterworks -1111111111"));
    for (const op of ["=", "~"]) expect(await ids("", { fields: [{ key: "accountNumber", op, value: "44173829" }] })).toEqual([]);
    expect(await ids("", { fields: [{ key: "amount", op: ">", value: 1000 }] })).toEqual([bill.id]);
    // The person themselves finds it, of course.
    expect((await env.ok("GET", `/v1/search?q=${NUMBER}`, { token })).hits.map((h: { document: { id: string } }) => h.document.id)).toEqual([bill.id]);

    const seen = (await ai("get_document", { id: bill.id })).structuredContent;
    const all = JSON.stringify(seen);
    expect([all.includes("4417"), seen.title, seen.tags, seen.pdfUrl]).toEqual([false, "Water •••• 2905", ["house", "no •••• 2905"], undefined]);

    // Taken out of the data it would be a number like any other: that is the person's to decide, and it stays hidden.
    const cut = await ai("apply_edit", { documentId: bill.id, action: { kind: "set_fields", fields: { accountNumber: null } } });
    expect(cut.structuredContent.status).toBe("pending_confirmation");
    await env.ok("POST", `/v1/proposals/${cut.structuredContent.proposalId}/approve`, { token });
    const after = (await ai("get_document", { id: bill.id })).structuredContent;
    expect([after.versionNumber, JSON.stringify(after).includes("4417"), after.pdfUrl]).toEqual([2, false, undefined]);
    expect(await ids("44173829")).toEqual([]);
    expect(other.id).toBeTruthy();

    // Amounts are read in the language of the person the AI works for.
    expect(await ids("amount>1.233")).toEqual([bill.id]);
    await env.ok("PATCH", "/v1/me", { token, json: { locale: "de" } });
    expect(await ids("betrag>1.233")).toEqual([bill.id]);
    expect(await ids("betrag>1.235")).toEqual([]);
  });

  it("free plan: 100 MCP calls per day", async () => {
    env = makeEnv();
    await env.login("quota@example.com");
    const { tokens } = await connect(env, "quota@example.com", () => ({}));
    const acct = env.deps.db.get<{ id: string }>("SELECT id FROM accounts WHERE email = ?", "quota@example.com")!;
    env.deps.db.run("INSERT INTO mcp_usage (account_id, day, calls) VALUES (?, ?, 100)", acct.id, "2026-12-21");
    const r = await tool(env, tokens.access_token, "list_folders", {});
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).toMatch(/limit|quota/i);
  });

  it("blocks private and loopback addresses for URL fetches", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "::1", "fe80::1", "::ffff:10.0.0.1", "fd00::1", "100.64.0.1"]) expect(isPrivateAddress(a)).toBe(true);
    for (const a of ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946", "8.8.8.8"]) expect(isPrivateAddress(a)).toBe(false);
  });

  it("a drive on this server's own network can only be connected on a self-hosted server", async () => {
    for (const url of ["http://example.com/dav", "https://127.0.0.1/dav", "https://localhost/dav", "https://10.0.0.5:5006/", "https://[64:ff9b::7f00:1]/"]) await expect(publicFetch(url, { method: "PROPFIND" })).rejects.toThrow();
    let asked = "";
    const { createServer } = await import("node:http");
    const nas = createServer((req, res) => {
      asked = `${req.method} ${req.url}`;
      res.writeHead(207, { "content-type": "application/xml" }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/Freedomscan/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`);
    });
    await new Promise<void>((done) => nas.listen(0, "127.0.0.1", done));
    const { port } = nas.address() as { port: number };
    const body = { kind: "webdav", credentials: { url: `http://127.0.0.1:${port}/dav`, username: "u", password: "p" } };
    try {
      for (const [selfHosted, status] of [["false", 400], ["true", 200]] as const) {
        env = makeEnv({ env: { SELF_HOSTED: selfHosted } });
        const { token } = await env.login("nas@example.com");
        const res = await env.call("POST", "/v1/storage/targets", { token, json: body });
        expect([selfHosted, res.status, asked !== ""]).toEqual([selfHosted, status, selfHosted === "true"]);
        if (selfHosted === "false") env.close();
      }
    } finally {
      nas.close();
    }
  });
});
