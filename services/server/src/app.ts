import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { ZodError } from "zod";
import type { ApiError } from "@freedomscan/schema";
import type { AppDeps } from "./context.ts";
import { ApiFail, fail, fromPdfError } from "./http/errors.ts";
import { parseOrFail, type AppEnv } from "./http/util.ts";
import { accountRoutes } from "./routes/account.ts";
import { authRoutes } from "./routes/auth.ts";
import { extraRoutes } from "./routes/extras.ts";
import { fileRoutes } from "./routes/files.ts";
import { libraryRoutes } from "./routes/library.ts";
import { personalRoutes } from "./routes/personal.ts";
import { siteRoutes } from "./routes/site.ts";
import { systemRoutes } from "./routes/system.ts";
import { RegionCode } from "@freedomscan/schema";
import { randomToken } from "./util/ids.ts";
import { errorFields } from "./util/logger.ts";

/** Paths any origin may call (no cookies/credentials): signed file links, MCP, OAuth endpoints, metadata. */
const OPEN_CORS = [/^\/v1\/files\//, /^\/mcp(\/|$)/, /^\/oauth\/(register|token)$/, /^\/\.well-known\//];

function toFail(err: unknown): ApiFail | null {
  if (err instanceof ApiFail) return err;
  const pdfFail = fromPdfError(err);
  if (pdfFail) return pdfFail;
  if (err instanceof ZodError) {
    return fail.validation("The request is not valid.", { issues: err.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })) });
  }
  if (err instanceof HTTPException) {
    const status = err.status;
    if (status === 413) return new ApiFail(413, "validation", "The request is too large.");
    if (status === 401) return fail.unauthorized();
    if (status === 403) return fail.forbidden();
    if (status === 404) return fail.notFound();
    if (status < 500) return new ApiFail(status, "validation", "The request is not valid.");
  }
  return null;
}

/** Builds the HTTP app. Tests call this with in-memory deps and use `app.request()`. */
export function createApp(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  // Served over HTTPS (behind TLS termination): tell browsers to never use plain HTTP (§8.2.3, §9.5).
  const hsts = deps.config.publicBaseUrl.startsWith("https://");
  /** Said once each, for whoever sets a server up: the browser only says that it could not reach the server. */
  const strangers = new Set<string>();
  const appCors = cors({
    origin: (origin, c) => {
      if (deps.config.corsOrigins.includes(origin)) return origin;
      // (a page that came from this server itself needs no permission, by whatever address somebody opened it)
      const own = origin.replace(/^https?:\/\//, "") === c.req.header("host");
      if (origin && !own && strangers.size < 20 && !strangers.has(origin)) {
        strangers.add(origin);
        deps.log.warn("a web page at another address was refused: name it in APP_BASE_URL, PORTAL_BASE_URL or CORS_ORIGINS if it is yours", { origin });
      }
      return null;
    },
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type", "If-Match", "X-Upload-Token", "X-Freedomscan-Region", "Accept-Language"],
    exposeHeaders: ["ETag", "Retry-After", "X-Request-Id", "X-Feed-Url"],
    maxAge: 600,
  });
  const openCors = cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type", "Mcp-Session-Id", "Mcp-Protocol-Version"], exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id"], maxAge: 600 });

  // Request id + access log. Logs the route *pattern* — never raw paths (tokens) or bodies (PII).
  app.use("*", async (c, next) => {
    const started = performance.now();
    const requestId = randomToken(9);
    c.set("requestId", requestId);
    await next();
    c.header("X-Request-Id", requestId);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    if (hsts) c.header("Strict-Transport-Security", "max-age=31536000");
    if (!c.res.headers.has("X-Frame-Options")) c.header("X-Frame-Options", "DENY");
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
    let route = "unmatched";
    try {
      route = routePath(c, -1) || "unmatched";
    } catch {
      /* no route */
    }
    deps.log.info("request", { requestId, method: c.req.method, route, status: c.res.status, ms: Math.round(performance.now() - started) });
  });

  app.use("*", async (c, next) => {
    const path = c.req.path;
    return OPEN_CORS.some((re) => re.test(path)) ? openCors(c, next) : appCors(c, next);
  });

  // One deployment = one region (§4.1): a client pinned to another region gets 409, never data. A server that somebody
  // runs for themselves is there for every edition of the app.
  app.use("/v1/*", async (c, next) => {
    const want = c.req.header("x-freedomscan-region");
    if (want && want !== deps.config.region && !deps.config.selfHosted) {
      const code = parseOrFail(RegionCode, want, "X-Freedomscan-Region header");
      throw fail.regionMismatch(deps.config.region, code);
    }
    await next();
  });

  systemRoutes(app, deps);
  authRoutes(app, deps);
  accountRoutes(app, deps);
  libraryRoutes(app, deps);
  personalRoutes(app, deps);
  fileRoutes(app, deps);
  extraRoutes(app, deps);
  siteRoutes(app, deps);

  app.notFound((c) => c.json<ApiError>(fail.notFound("This endpoint").body(), 404));

  app.onError((err, c) => {
    const f = toFail(err);
    if (f) {
      if (f.status === 501) deps.log.warn("feature not available", { feature: (f.details as { feature?: string } | undefined)?.feature });
      for (const [k, v] of Object.entries(f.headers ?? {})) c.header(k, v);
      return c.json(f.body(), f.status as 400);
    }
    deps.log.error("unhandled error", { requestId: c.var.requestId, ...errorFields(err) });
    return c.json(fail.internal().body(), 500);
  });

  return app;
}
