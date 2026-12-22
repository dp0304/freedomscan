import type { Context, MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppDeps } from "../context.ts";
import { resolveSession, type AuthInfo } from "../services/accounts.ts";
import { fail } from "./errors.ts";

export type AppEnv = { Variables: { auth: AuthInfo; requestId: string } };
export type Ctx = Context<AppEnv>;

function issues(err: z.ZodError) {
  // Paths + messages only — never echo submitted values (they may contain PII).
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message }));
}

export function parseOrFail<T extends z.ZodType>(schema: T, data: unknown, what = "request"): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw fail.validation(`The ${what} is not valid.`, { issues: issues(r.error) });
  return r.data;
}

export async function jsonBody<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const text = await c.req.text();
  let data: unknown = undefined;
  if (text.trim() !== "") {
    try {
      data = JSON.parse(text);
    } catch {
      throw fail.validation("The request body is not valid JSON.");
    }
  }
  return parseOrFail(schema, data, "request body");
}

export function query<T extends z.ZodType>(c: Ctx, schema: T): z.infer<T> {
  return parseOrFail(schema, c.req.query(), "query");
}

/** "true"/"false"/"1"/"0" query booleans. */
export const qBool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1")
  .optional();
export const qInt = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(min).max(max))
    .optional();

export function requireAuth(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
    if (!m) throw fail.unauthorized();
    const info = resolveSession(deps, m[1]!);
    if (!info) throw fail.unauthorized("Your session has expired. Sign in again.");
    c.set("auth", info);
    await next();
  };
}

export function clientIp(c: Ctx, deps: AppDeps): string {
  if (deps.config.trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0]!.trim().slice(0, 64);
    const real = c.req.header("x-real-ip");
    if (real) return real.trim().slice(0, 64);
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? "local";
}

/** Approximate region only ("US-CA" / "DE"), from CDN geo headers — IPs are never stored (§8.11). */
export function approxRegion(c: Ctx, deps: AppDeps): string | undefined {
  let country: string | undefined;
  for (const h of deps.config.geo.countryHeaders) {
    const v = c.req.header(h)?.trim().toUpperCase();
    if (v && /^[A-Z]{2}$/.test(v) && v !== "XX" && v !== "T1") {
      country = v;
      break;
    }
  }
  if (!country) return undefined;
  for (const h of deps.config.geo.subdivisionHeaders) {
    const v = c.req.header(h)?.trim().toUpperCase();
    if (v && /^[A-Z0-9]{1,3}$/.test(v)) return `${country}-${v}`;
  }
  return country;
}

export function publicUrl(deps: AppDeps, path: string): string {
  return `${deps.config.publicBaseUrl}${path}`;
}

/** RFC 6266 / 5987 Content-Disposition with a UTF-8 file name. */
export function contentDisposition(kind: "inline" | "attachment", fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

/** Validated path parameter (ids are opaque `[A-Za-z0-9_-]{1,64}`). */
export function idParam(c: Ctx, name = "id"): string {
  return parseOrFail(Id, c.req.param(name), "path");
}
