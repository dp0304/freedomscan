import type { Hono } from "hono";
import { z } from "zod";
import { LIMITS } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { approxRegion, clientIp, Id, idParam, jsonBody, requireAuth, type AppEnv } from "../http/util.ts";
import { loadScope } from "../services/folders.ts";
import { createShareLink, listShareLinks, publicShareView, reportShare, revokeShareLink, shareAccessLog, unlockShare } from "../services/sharing.ts";

export const ShareLinkCreateBody = z.object({
  documentIds: z.array(Id).min(1).max(LIMITS.shareDocuments),
  pages: z.record(Id, z.array(z.int().min(1).max(100_000)).min(1).max(5000)).optional(),
  expiresInDays: z.int().min(1).max(3650),
  password: z.string().min(LIMITS.sharePassword.min).max(LIMITS.sharePassword.max).optional(),
  extractionCode: z.boolean().optional(),
  allowDownload: z.boolean(),
  watermarkText: z.string().max(LIMITS.shareNote).optional(),
  requireEmailVerification: z.boolean().optional(),
});

export function sharingRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  app.get("/v1/share-links", auth, (c) => c.json(listShareLinks(deps, c.var.auth.account.id)));
  app.post("/v1/share-links", auth, async (c) => {
    const body = await jsonBody(c, ShareLinkCreateBody);
    return c.json(await createShareLink(deps, loadScope(deps, c.var.auth.account), body));
  });
  app.delete("/v1/share-links/:id", auth, (c) => {
    revokeShareLink(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });
  app.get("/v1/share-links/:id/access", auth, (c) => c.json(shareAccessLog(deps, c.var.auth.account.id, idParam(c))));

  // --- Public (no account) ---------------------------------------------------------------------
  app.get("/v1/public/share/:token", (c) => {
    deps.limiter.enforce(`public:share:${clientIp(c, deps)}`, 120, 60_000);
    return c.json(publicShareView(deps, c.req.param("token"), approxRegion(c, deps)));
  });
  app.post("/v1/public/share/:token/unlock", async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        password: z.string().max(LIMITS.sharePassword.max).optional(),
        extractionCode: z.string().max(16).optional(),
        email: z.string().max(254).optional(),
        emailCode: z.string().max(12).optional(),
      }),
    );
    return c.json(await unlockShare(deps, c.req.param("token"), body, { ip: clientIp(c, deps), region: approxRegion(c, deps) }));
  });
  app.post("/v1/public/share/:token/report", async (c) => {
    const body = await jsonBody(c, z.object({ reason: z.string().trim().min(1).max(2000) }));
    reportShare(deps, c.req.param("token"), body.reason, clientIp(c, deps));
    return c.json({ ok: true as const });
  });
}
