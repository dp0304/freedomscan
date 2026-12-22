import type { Hono } from "hono";
import { z } from "zod";
import { Locale, Platform, type LoginMethod } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { HOUR, MINUTE } from "../http/rate-limit.ts";
import { clientIp, jsonBody, requireAuth, type AppEnv, type Ctx } from "../http/util.ts";
import { t } from "../i18n/messages.ts";
import { createSession, findOrCreateAccount, revokeSession } from "../services/accounts.ts";
import { checkCode, codeFailure, issueCode, normalizeEmail, normalizePhone } from "../services/codes.ts";
import { sha256Hex } from "../util/crypto.ts";
import { loginMethods } from "./system.ts";

/** §8.20 accounts: e-mail code (intl), SMS code (cn). OAuth providers and passkeys need provider setup (501). */

export function guessPlatform(ua: string | undefined): Platform {
  const s = ua ?? "";
  if (/iPhone|iPad|iOS/i.test(s)) return "ios";
  if (/Android/i.test(s)) return "android";
  if (/HarmonyOS/i.test(s)) return "harmony";
  return "web";
}

const DeviceFields = { deviceName: z.string().trim().min(1).max(80), platform: Platform.optional() };

export function authRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const need = (m: LoginMethod, label: string) => {
    if (!loginMethods(deps).includes(m)) throw fail.forbidden(`${label} sign-in isn't offered on this server.`);
  };
  const negotiated = (c: Ctx, requested?: Locale): Locale => {
    if (requested && deps.policy.locales.includes(requested)) return requested;
    return deps.libs.i18n.negotiateLocale(c.req.header("accept-language"), deps.policy.locales);
  };

  app.post("/v1/auth/email/start", async (c) => {
    need("email_link", "Email");
    const body = await jsonBody(c, z.object({ email: z.string().max(254), locale: Locale.optional() }));
    const email = normalizeEmail(body.email);
    deps.limiter.enforce(`auth:start:ip:${clientIp(c, deps)}`, 30, HOUR);
    deps.limiter.enforce(`auth:start:to:${sha256Hex(email)}`, 5, 15 * MINUTE);
    const locale = negotiated(c, body.locale);
    const code = issueCode(deps, "login", email, { locale });
    await deps.mailer.send({ to: email, subject: t(locale, "login.subject"), text: t(locale, "login.body", { code }), meta: { code } });
    return c.json({ ok: true as const });
  });

  app.post("/v1/auth/email/verify", async (c) => {
    need("email_link", "Email");
    const body = await jsonBody(c, z.object({ email: z.string().max(254), code: z.string().trim().min(4).max(12), ...DeviceFields }));
    const email = normalizeEmail(body.email);
    deps.limiter.enforce(`auth:verify:ip:${clientIp(c, deps)}`, 60, HOUR);
    deps.limiter.enforce(`auth:verify:to:${sha256Hex(email)}`, 10, 15 * MINUTE);
    const r = checkCode(deps, "login", email, body.code);
    if (!r.ok) throw codeFailure(r.reason);
    const locale = Locale.safeParse(r.data.locale).data ?? deps.policy.defaultLocale;
    const { account } = findOrCreateAccount(deps, { email }, locale);
    return c.json(createSession(deps, account, { name: body.deviceName, platform: body.platform ?? guessPlatform(c.req.header("user-agent")) }));
  });

  app.post("/v1/auth/sms/start", async (c) => {
    need("phone_sms", "SMS");
    const body = await jsonBody(c, z.object({ phone: z.string().max(32), locale: Locale.optional() }));
    const phone = normalizePhone(body.phone, deps.config.region);
    deps.limiter.enforce(`auth:start:ip:${clientIp(c, deps)}`, 30, HOUR);
    deps.limiter.enforce(`auth:start:to:${sha256Hex(phone)}`, 5, 15 * MINUTE);
    const locale = negotiated(c, body.locale);
    const code = issueCode(deps, "login", phone, { locale });
    await deps.sms.send({ to: phone, text: t(locale, "login.sms", { code }), meta: { code } });
    return c.json({ ok: true as const });
  });

  app.post("/v1/auth/sms/verify", async (c) => {
    need("phone_sms", "SMS");
    const body = await jsonBody(c, z.object({ phone: z.string().max(32), code: z.string().trim().min(4).max(12), ...DeviceFields }));
    const phone = normalizePhone(body.phone, deps.config.region);
    deps.limiter.enforce(`auth:verify:ip:${clientIp(c, deps)}`, 60, HOUR);
    deps.limiter.enforce(`auth:verify:to:${sha256Hex(phone)}`, 10, 15 * MINUTE);
    const r = checkCode(deps, "login", phone, body.code);
    if (!r.ok) throw codeFailure(r.reason);
    const locale = Locale.safeParse(r.data.locale).data ?? deps.policy.defaultLocale;
    const { account } = findOrCreateAccount(deps, { phone }, locale);
    return c.json(createSession(deps, account, { name: body.deviceName, platform: body.platform ?? guessPlatform(c.req.header("user-agent")) }));
  });

  app.post("/v1/auth/oauth/:provider", async (c) => {
    const provider = c.req.param("provider");
    if (!["apple", "google", "wechat"].includes(provider)) throw fail.notFound("Sign-in provider");
    need(provider as LoginMethod, provider);
    throw fail.notImplemented(`auth.${provider}`, `Sign in with ${provider} needs provider credentials and is not available on this server yet.`);
  });

  app.post("/v1/auth/passkey/options", () => {
    throw fail.notImplemented("auth.passkey", "Passkeys are not available on this server yet.");
  });
  app.post("/v1/auth/passkey/verify", () => {
    throw fail.notImplemented("auth.passkey", "Passkeys are not available on this server yet.");
  });

  app.post("/v1/auth/logout", requireAuth(deps), (c) => {
    revokeSession(deps, c.var.auth.sessionHash);
    return c.json({ ok: true as const });
  });
}
