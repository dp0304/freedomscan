import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { appLink, PermissionLevel, type FolderGrant, type Locale } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow } from "../db/rows.ts";
import { HOUR, MINUTE } from "../http/rate-limit.ts";
import { ApiFail } from "../http/errors.ts";
import { clientIp, type AppEnv, type Ctx } from "../http/util.ts";
import { t } from "../i18n/messages.ts";
import { mcpResourceUrl } from "../mcp/index.ts";
import { createSession, findOrCreateAccount, resolveSession, revokeSession, sendLoginCode } from "../services/accounts.ts";
import { saveGrant, type AiClientRow } from "../services/aiclients.ts";
import { checkCode, normalizeEmail, normalizePhone } from "../services/codes.ts";
import { listFolders, loadScope } from "../services/folders.ts";
import { notify } from "../services/notifications.ts";
import { safeEqual, tokenHash } from "../util/crypto.ts";
import { newId, randomToken } from "../util/ids.ts";
import { errorFields } from "../util/logger.ts";
import { addDays, addMs, iso } from "../util/time.ts";
import { dayFor } from "../services/days.ts";
import { codesInLog, loginMethods } from "../routes/system.ts";
import { brokenMain, consentMain, pageOf, signInMain, type Applicant, type SignInState } from "./pages.ts";

/**
 * OAuth 2.1 for remote MCP (§8.18.2): RFC 8414 metadata, RFC 9728 protected-resource metadata,
 * RFC 7591 dynamic client registration, authorization code + PKCE (S256 only) with a server-rendered
 * login + consent page, rotating refresh tokens (reuse → whole chain revoked). Tokens are opaque and
 * stored hashed.
 */
const ACCESS_TTL_MS = HOUR;
const REFRESH_TTL_DAYS = 90;
const CODE_TTL_MS = 5 * MINUTE;
const REQUEST_TTL_MS = 15 * MINUTE;
/** What apps and browsers send here is short, but for the list of all folders with what an app may do in each. */
const MOST_SENT = 64 * 1024;
const MOST_FOLDERS = 2 * 1024 * 1024;
const SESSION_COOKIE = "fs_oauth";
const CSRF_COOKIE = "fs_csrf";

interface ClientRow {
  id: string;
  secret_hash: string | null;
  name: string;
  kind: string;
  redirect_uris: string;
  auth_method: string;
  client_uri: string | null;
  created_at: string;
}
interface RequestRow {
  id: string;
  client_id: string;
  redirect_uri: string;
  state: string | null;
  code_challenge: string;
  resource: string | null;
  scope: string | null;
  created_at: string;
  expires_at: string;
}

export function isAllowedRedirect(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && LOCAL.includes(u.hostname);
}

/** Told by where the answers go. The name says nothing: any app may call itself "Claude". */
function clientKind(uris: string[]): "claude" | "chatgpt" | "other" {
  const all = (...domains: string[]) => uris.every((u) => domains.some((d) => `.${new URL(u).hostname}`.endsWith(`.${d}`)));
  if (all("claude.ai", "claude.com", "anthropic.com")) return "claude";
  if (all("chatgpt.com", "openai.com")) return "chatgpt";
  return "other";
}

const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

function applicant(client: ClientRow, redirectUri: string): Applicant {
  const { host, hostname } = new URL(redirectUri);
  return { name: client.name, host: LOCAL.includes(hostname) ? null : host, known: clientKind([redirectUri]) !== "other" };
}

const pkceS256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

function oauthError(status: number, error: string, description?: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error, ...(description ? { error_description: description } : {}) }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", pragma: "no-cache", ...headers },
  });
}

/** The two names in an `Authorization: Basic …` header (RFC 6749 §2.3.1); null when it is broken. */
function basicAuth(header: string): { id: string; secret: string } | null {
  const [id, ...secret] = Buffer.from(header, "base64").toString("utf8").split(":");
  try {
    return { id: decodeURIComponent(id!), secret: decodeURIComponent(secret.join(":")) };
  } catch {
    return null;
  }
}

function redirectWith(uri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

export function oauthRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const issuer = deps.config.publicBaseUrl;
  const secureCookies = issuer.startsWith("https://");

  app.use("/oauth/*", (c, next) => {
    const maxSize = c.req.path === "/oauth/consent" && webAccount(c) ? MOST_FOLDERS : MOST_SENT;
    return bodyLimit({ maxSize, onError: () => oauthError(413, "invalid_request", "The request is too large.") })(c, next);
  });

  // --- Metadata --------------------------------------------------------------------------------
  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      scopes_supported: ["mcp"],
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${deps.config.appBaseUrl}/help/ai`,
    }),
  );
  const resourceMeta = (c: Ctx) =>
    c.json({
      resource: mcpResourceUrl(deps),
      authorization_servers: [issuer],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
      resource_name: deps.policy.edition === "cn" ? "自由扫描" : "Freedomscan",
    });
  app.get("/.well-known/oauth-protected-resource", resourceMeta);
  app.get("/.well-known/oauth-protected-resource/mcp", resourceMeta);

  // --- Dynamic client registration (RFC 7591) ---------------------------------------------------
  app.post("/oauth/register", async (c) => {
    try {
      deps.limiter.enforce(`oauth:register:${clientIp(c, deps)}`, 20, HOUR);
    } catch {
      return oauthError(429, "slow_down");
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return oauthError(400, "invalid_client_metadata", "Body must be JSON.");
    }
    const r = z
      .object({
        redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
        client_name: z.string().max(200).optional(),
        client_uri: z.string().max(2000).optional(),
        token_endpoint_auth_method: z.enum(["none", "client_secret_post", "client_secret_basic"]).default("none"),
        grant_types: z.array(z.string()).optional(),
        response_types: z.array(z.string()).optional(),
      })
      .safeParse(body);
    if (!r.success) return oauthError(400, "invalid_client_metadata");
    if (!r.data.redirect_uris.every(isAllowedRedirect)) return oauthError(400, "invalid_redirect_uri", "Redirect URIs must be https (or http on localhost).");
    const grants = r.data.grant_types ?? ["authorization_code", "refresh_token"];
    if (grants.some((g) => !["authorization_code", "refresh_token"].includes(g))) return oauthError(400, "invalid_client_metadata", "Unsupported grant type.");
    const id = `fsc_${randomToken(16)}`;
    const secret = r.data.token_endpoint_auth_method === "none" ? null : `fscs_${randomToken(32)}`;
    const name = (r.data.client_name ?? "AI assistant").trim().slice(0, 100) || "AI assistant";
    const now = deps.clock.now();
    deps.db.run(
      "INSERT INTO oauth_clients (id, secret_hash, name, kind, redirect_uris, auth_method, client_uri, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      secret ? tokenHash(secret) : null,
      name,
      clientKind(r.data.redirect_uris),
      JSON.stringify(r.data.redirect_uris),
      r.data.token_endpoint_auth_method,
      r.data.client_uri ?? null,
      iso(now),
    );
    return c.json(
      {
        client_id: id,
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_id_issued_at: Math.floor(now.getTime() / 1000),
        client_name: name,
        redirect_uris: r.data.redirect_uris,
        token_endpoint_auth_method: r.data.token_endpoint_auth_method,
        grant_types: grants,
        response_types: ["code"],
      },
      201,
    );
  });

  // --- Authorization: login + consent pages ------------------------------------------------------
  const localeOf = (c: Ctx, account?: AccountRow | null): Locale =>
    (account?.locale as Locale | undefined) ?? deps.libs.i18n.negotiateLocale(c.req.header("accept-language"), deps.policy.locales);

  const page = (c: Ctx, locale: Locale, title: string, main: ReturnType<typeof brokenMain>, opts: { wide?: boolean; formOrigin?: string; status?: 200 | 400 | 429 } = {}) => {
    const nonce = randomToken(16);
    c.header(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; form-action 'self'${opts.formOrigin ? ` ${opts.formOrigin}` : ""}; frame-ancestors 'none'; base-uri 'none'`,
    );
    c.header("X-Frame-Options", "DENY");
    c.header("Cache-Control", "no-store");
    return c.html(pageOf({ locale, title, host: new URL(issuer).host, nonce, wide: opts.wide, main }), opts.status ?? 200);
  };

  const errorPage = (c: Ctx, locale: Locale) => page(c, locale, t(locale, "error.title"), brokenMain(locale), { status: 400 });
  const waitPage = (c: Ctx, locale: Locale) => page(c, locale, t(locale, "error.title"), brokenMain(locale, deps.libs.i18n.word("error.rateLimited", locale)), { status: 429 });

  const loadRequest = (id: string | undefined): { req: RequestRow; client: ClientRow } | null => {
    if (!id || !/^[A-Za-z0-9_-]{10,64}$/.test(id)) return null;
    const req = deps.db.get<RequestRow>("SELECT * FROM oauth_requests WHERE id = ?", id);
    if (!req || Date.parse(req.expires_at) <= deps.clock.now().getTime()) return null;
    const client = deps.db.get<ClientRow>("SELECT * FROM oauth_clients WHERE id = ?", req.client_id);
    return client ? { req, client } : null;
  };

  const webAccount = (c: Ctx): AccountRow | null => {
    const tok = getCookie(c, SESSION_COOKIE);
    return tok ? (resolveSession(deps, tok, ["oauth_web"])?.account ?? null) : null;
  };

  const csrfToken = (c: Ctx): string => {
    let v = getCookie(c, CSRF_COOKIE);
    if (!v || !/^[A-Za-z0-9_-]{20,64}$/.test(v)) {
      v = randomToken(24);
      setCookie(c, CSRF_COOKIE, v, { httpOnly: true, secure: secureCookies, sameSite: "Strict", path: "/oauth", maxAge: 3600 });
    }
    return v;
  };
  const csrfOk = (c: Ctx, form: string | undefined) => {
    const v = getCookie(c, CSRF_COOKIE);
    return !!v && !!form && safeEqual(v, form);
  };

  const loginPage = (c: Ctx, r: { req: RequestRow; client: ClientRow }, locale: Locale, state: SignInState = {}) => {
    const methods = loginMethods(deps);
    const by = { email: methods.includes("email_link"), phone: methods.includes("phone_sms") };
    return page(c, locale, t(locale, "login.title"), signInMain(deps, { locale, app: applicant(r.client, r.req.redirect_uri), request: r.req.id, csrf: csrfToken(c), by, ...state }));
  };

  const consentPage = (c: Ctx, r: { req: RequestRow; client: ClientRow }, account: AccountRow) => {
    const locale = localeOf(c, account);
    const scope = loadScope(deps, account);
    const main = consentMain(deps, {
      locale,
      app: applicant(r.client, r.req.redirect_uri),
      request: r.req.id,
      csrf: csrfToken(c),
      who: account.email ?? account.phone ?? account.display_name,
      folders: listFolders(scope).map((f) => ({ id: f.id, path: f.path, sensitive: !!scope.folders.get(f.id)?.sensitive })),
    });
    // The answer leads back to the app, and a browser asks for that where the form is.
    return page(c, locale, t(locale, "consent.title", { client: r.client.name }), main, { wide: true, formOrigin: new URL(r.req.redirect_uri).origin });
  };

  app.get("/oauth/authorize", (c) => {
    const q = c.req.query();
    const locale = localeOf(c);
    // Resuming after login: ?request=<id>
    if (q.request) {
      const r = loadRequest(q.request);
      if (!r) return errorPage(c, locale);
      const account = webAccount(c);
      return account ? consentPage(c, r, account) : loginPage(c, r, locale);
    }
    const client = q.client_id ? deps.db.get<ClientRow>("SELECT * FROM oauth_clients WHERE id = ?", q.client_id) : undefined;
    const uris = client ? (JSON.parse(client.redirect_uris) as string[]) : [];
    const redirectUri = q.redirect_uri ?? (uris.length === 1 ? uris[0] : undefined);
    // Never redirect to an unregistered URI: show an error page instead.
    if (!client || !redirectUri || !uris.includes(redirectUri)) return errorPage(c, locale);
    const back = (error: string, description: string) => c.redirect(redirectWith(redirectUri, { error, error_description: description, state: q.state, iss: issuer }), 302);
    if (q.response_type !== "code") return back("unsupported_response_type", "response_type must be code");
    if (!q.code_challenge || q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) {
      return back("invalid_request", "PKCE with S256 is required");
    }
    // (some apps name the server instead of its /mcp; there is nothing else here that a token could be for)
    const wanted = q.resource?.replace(/\/+$/, "");
    if (wanted && wanted !== mcpResourceUrl(deps) && wanted !== issuer) return back("invalid_target", "Unknown resource");
    // Every one of these is written down, and anybody may ask.
    if (!deps.limiter.hit(`oauth:authorize:${clientIp(c, deps)}`, 60, HOUR).allowed) return waitPage(c, locale);
    const id = randomToken(24);
    const now = deps.clock.now();
    deps.db.run(
      "INSERT INTO oauth_requests (id, client_id, redirect_uri, state, code_challenge, resource, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      client.id,
      redirectUri,
      q.state?.slice(0, 500) ?? null,
      q.code_challenge,
      mcpResourceUrl(deps),
      q.scope?.slice(0, 200) ?? null,
      iso(now),
      iso(addMs(now, REQUEST_TTL_MS)),
    );
    const r = loadRequest(id)!;
    const account = webAccount(c);
    return account ? consentPage(c, r, account) : loginPage(c, r, locale);
  });

  app.post("/oauth/login", async (c) => {
    const form = await c.req.parseBody();
    const str = (k: string) => (typeof form[k] === "string" ? (form[k] as string).trim() : undefined);
    const locale = localeOf(c);
    const r = loadRequest(str("request"));
    if (!r || !csrfOk(c, str("csrf"))) return errorPage(c, locale);
    if (str("other")) {
      // Somebody else is signed in here.
      const tok = getCookie(c, SESSION_COOKIE);
      const old = tok ? resolveSession(deps, tok, ["oauth_web"]) : null;
      if (old) revokeSession(deps, old.sessionHash);
      deleteCookie(c, SESSION_COOKIE, { secure: secureCookies, path: "/oauth" });
      return loginPage(c, r, locale);
    }
    const raw = str("target") ?? "";
    const methods = loginMethods(deps);
    const phoneLogin = methods.includes("phone_sms") && (!raw.includes("@") || !methods.includes("email_link"));
    const by = phoneLogin ? "phone" : "email";
    const sent = codesInLog(deps).includes(phoneLogin ? "phone_sms" : "email_link") ? "log" : "message";
    let target: string;
    try {
      target = phoneLogin ? normalizePhone(raw, deps.config.region) : normalizeEmail(raw);
    } catch {
      return loginPage(c, r, locale, { target: raw, trouble: by });
    }
    const code = str("again") ? undefined : str("code");
    const allowed = (key: string, times: number, ms: number) => {
      try {
        deps.limiter.enforce(key, times, ms);
        return true;
      } catch {
        return false;
      }
    };
    if (!allowed(`oauth:login:${clientIp(c, deps)}`, 30, HOUR)) return loginPage(c, r, locale, { target: raw, ...(code ? { sent } : {}), trouble: "wait" });
    if (!code) {
      // An empty code, where one was asked for: nothing to send once more.
      if (form.code !== undefined && !str("again")) return loginPage(c, r, locale, { target: raw, sent, trouble: "code" });
      if (!allowed(`auth:start:to:${tokenHash(target)}`, 5, 15 * MINUTE)) return loginPage(c, r, locale, { target: raw, ...(str("again") ? { sent } : {}), trouble: "wait" });
      try {
        await sendLoginCode(deps, phoneLogin ? { phone: target } : { email: target }, locale, clientIp(c, deps));
      } catch (err) {
        if (err instanceof ApiFail && err.code === "rate_limited") return loginPage(c, r, locale, { target: raw, trouble: "wait" });
        deps.log.error("sign-in code not sent", errorFields(err));
        return loginPage(c, r, locale, { target: raw, ...(str("again") ? { sent } : {}), trouble: "failed" });
      }
      return loginPage(c, r, locale, { target: raw, sent });
    }
    const check = checkCode(deps, "login", target, code, clientIp(c, deps));
    if (!check.ok) return loginPage(c, r, locale, { target: raw, sent, trouble: check.reason === "wait" ? "wait" : "code" });
    const { account } = findOrCreateAccount(deps, phoneLogin ? { phone: target } : { email: target }, locale);
    const s = createSession(deps, account, { name: t(account.locale as Locale, "session.connect", { client: r.client.name }), platform: "web" }, "oauth_web");
    setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: secureCookies, sameSite: "Lax", path: "/oauth", maxAge: 86_400 });
    return c.redirect(`/oauth/authorize?request=${encodeURIComponent(r.req.id)}`, 303);
  });

  app.post("/oauth/consent", async (c) => {
    const form = await c.req.parseBody();
    const str = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : undefined);
    const locale = localeOf(c);
    const r = loadRequest(str("request"));
    const account = webAccount(c);
    if (!r || !account || !csrfOk(c, str("csrf"))) return errorPage(c, locale);
    deps.db.run("DELETE FROM oauth_requests WHERE id = ?", r.req.id); // single use
    if (str("decision") !== "allow") {
      return c.redirect(redirectWith(r.req.redirect_uri, { error: "access_denied", state: r.req.state, iss: issuer }), 303);
    }
    const scope = loadScope(deps, account);
    const folders: FolderGrant[] = [];
    for (const [k, v] of Object.entries(form)) {
      if (!k.startsWith("level_") || typeof v !== "string") continue;
      const folderId = k.slice(6);
      const level = PermissionLevel.safeParse(v);
      if (level.success && level.data !== "hidden" && scope.folders.has(folderId)) folders.push({ folderId, level: level.data });
    }
    const duration = (["1h", "30d", "forever"] as const).find((d) => d === str("duration")) ?? "30d";
    const now = deps.clock.now();
    let client = deps.db.get<AiClientRow>(
      "SELECT * FROM ai_clients WHERE account_id = ? AND oauth_client_id = ? AND revoked_at IS NULL",
      account.id,
      r.client.id,
    );
    if (!client) {
      const id = newId();
      deps.db.run(
        "INSERT INTO ai_clients (id, account_id, oauth_client_id, name, kind, connected_at) VALUES (?, ?, ?, ?, ?, ?)",
        id,
        account.id,
        r.client.id,
        r.client.name,
        r.client.kind,
        iso(now),
      );
      client = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ?", id)!;
    }
    const grant = saveGrant(deps, scope, client.id, { folders, defaultLevel: "hidden", profileCards: str("profile_cards") === "1", shareLinks: str("share_links") === "1", duration });
    const code = randomToken(32);
    deps.db.run(
      "INSERT INTO oauth_codes (code_hash, client_id, account_id, ai_client_id, redirect_uri, code_challenge, resource, scope, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      tokenHash(code),
      r.client.id,
      account.id,
      client.id,
      r.req.redirect_uri,
      r.req.code_challenge,
      r.req.resource,
      r.req.scope,
      iso(addMs(now, CODE_TTL_MS)),
    );
    const theirs = account.locale as Locale;
    const date = grant.expiresAt ? deps.libs.i18n.formatDay(dayFor(deps, account.id, grant.expiresAt), theirs) : "";
    notify(deps, account.id, {
      kind: "ai_connected",
      title: t(theirs, "ai.connected.title", { client: client.name }),
      body: t(theirs, "ai.connected.body", { client: client.name, duration, date }),
      link: appLink.ai,
    });
    return c.redirect(redirectWith(r.req.redirect_uri, { code, state: r.req.state, iss: issuer }), 303);
  });

  // --- Token endpoint --------------------------------------------------------------------------
  app.post("/oauth/token", async (c) => {
    const p: Record<string, string> = {};
    const ct = c.req.header("content-type") ?? "";
    try {
      const sent: unknown = ct.includes("application/json") ? await c.req.json() : await c.req.parseBody();
      for (const [k, v] of Object.entries(sent as object)) if (typeof v === "string") p[k] = v;
    } catch {
      return oauthError(400, "invalid_request");
    }
    try {
      deps.limiter.enforce(`oauth:token:${clientIp(c, deps)}`, 120, MINUTE);
    } catch {
      return oauthError(429, "slow_down");
    }
    // client authentication: none (public, PKCE) / client_secret_post / client_secret_basic
    const header = /^Basic\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const said = header ? basicAuth(header) : { id: p.client_id, secret: p.client_secret };
    const client = said?.id ? deps.db.get<ClientRow>("SELECT * FROM oauth_clients WHERE id = ?", said.id) : undefined;
    if (!client || (client.secret_hash && !(said?.secret && safeEqual(tokenHash(said.secret), client.secret_hash)))) {
      return oauthError(401, "invalid_client", undefined, header ? { "www-authenticate": 'Basic realm="Freedomscan"' } : {});
    }

    const now = deps.clock.now();
    const issue = (aiClientId: string, accountId: string, chainId: string, resource: string | null, scope: string | null) => {
      const access = `fsa_${randomToken(32)}`;
      const refresh = `fsr_${randomToken(32)}`;
      const add = (tok: string, kind: string, expires: Date) =>
        deps.db.run(
          "INSERT INTO oauth_tokens (token_hash, kind, client_id, account_id, ai_client_id, chain_id, scope, resource, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          tokenHash(tok),
          kind,
          client.id,
          accountId,
          aiClientId,
          chainId,
          scope,
          resource,
          iso(expires),
          iso(now),
        );
      deps.db.tx(() => {
        add(access, "access", addMs(now, ACCESS_TTL_MS));
        add(refresh, "refresh", addDays(now, REFRESH_TTL_DAYS));
      });
      return c.json(
        { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refresh, scope: scope ?? "mcp" },
        200,
        { "Cache-Control": "no-store", Pragma: "no-cache" },
      );
    };

    if (p.grant_type === "authorization_code") {
      if (!p.code || !p.code_verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier)) return oauthError(400, "invalid_request", "code and code_verifier are required");
      const hash = tokenHash(p.code);
      const row = deps.db.get<{ client_id: string; account_id: string; ai_client_id: string; redirect_uri: string; code_challenge: string; resource: string | null; scope: string | null; expires_at: string; used_at: string | null }>(
        "SELECT * FROM oauth_codes WHERE code_hash = ?",
        hash,
      );
      if (!row || row.client_id !== client.id) return oauthError(400, "invalid_grant");
      if (row.used_at) {
        // code replay → revoke everything issued for this connection (RFC 6819 §4.4.1.1)
        deps.db.run("UPDATE oauth_tokens SET revoked_at = coalesce(revoked_at, ?) WHERE ai_client_id = ?", iso(now), row.ai_client_id);
        return oauthError(400, "invalid_grant");
      }
      if (Date.parse(row.expires_at) <= now.getTime()) return oauthError(400, "invalid_grant", "code expired");
      if (p.redirect_uri && p.redirect_uri !== row.redirect_uri) return oauthError(400, "invalid_grant", "redirect_uri mismatch");
      if (!safeEqual(pkceS256(p.code_verifier), row.code_challenge)) return oauthError(400, "invalid_grant", "PKCE verification failed");
      if (!deps.db.run("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL", iso(now), hash).changes) return oauthError(400, "invalid_grant");
      const ai = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ? AND revoked_at IS NULL", row.ai_client_id);
      if (!ai) return oauthError(400, "invalid_grant");
      return issue(ai.id, row.account_id, newId(), row.resource, row.scope);
    }

    if (p.grant_type === "refresh_token") {
      if (!p.refresh_token) return oauthError(400, "invalid_request");
      const hash = tokenHash(p.refresh_token);
      const row = deps.db.get<{ client_id: string; account_id: string; ai_client_id: string; chain_id: string; resource: string | null; scope: string | null; expires_at: string | null; used_at: string | null; revoked_at: string | null }>(
        "SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'",
        hash,
      );
      if (!row || row.client_id !== client.id) return oauthError(400, "invalid_grant");
      if (row.used_at || row.revoked_at) {
        // refresh token reuse → the chain is compromised: revoke all of it
        deps.db.run("UPDATE oauth_tokens SET revoked_at = coalesce(revoked_at, ?) WHERE chain_id = ?", iso(now), row.chain_id);
        return oauthError(400, "invalid_grant");
      }
      if (row.expires_at && Date.parse(row.expires_at) <= now.getTime()) return oauthError(400, "invalid_grant", "refresh token expired");
      const ai = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ? AND revoked_at IS NULL", row.ai_client_id);
      if (!ai) return oauthError(400, "invalid_grant");
      if (!deps.db.run("UPDATE oauth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL", iso(now), hash).changes) return oauthError(400, "invalid_grant");
      return issue(ai.id, row.account_id, row.chain_id, row.resource, row.scope);
    }
    return oauthError(400, "unsupported_grant_type");
  });
}

export { ApiFail };
