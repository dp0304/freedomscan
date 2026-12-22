import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { isPrivateAddress } from "../src/mcp/index.ts";
import { makeEnv, metaFor, samplePdf, uploadForm, type TestEnv } from "./helpers.ts";

let env: TestEnv;
afterEach(() => env?.close());

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

class Jar {
  private cookies = new Map<string, string>();
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      this.cookies.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
  }
  header() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function form(e: TestEnv, path: string, fields: Record<string, string>, jar: Jar) {
  const res = await e.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: jar.header() },
    body: new URLSearchParams(fields).toString(),
  });
  jar.take(res);
  return res;
}

const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1];

/** Full OAuth 2.1 dance: DCR → authorize → login → consent → token. */
async function connect(e: TestEnv, email: string, levels: (folders: { id: string; path: string }[]) => Record<string, string>) {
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
  const q = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "xyz", code_challenge: challenge, code_challenge_method: "S256", resource: "http://api.test/mcp" });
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
});
