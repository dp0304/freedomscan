import type { Hono } from "hono";
import { z } from "zod";
import { Locale, PlanId, UseCase } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { Id, jsonBody, requireAuth, type AppEnv } from "../http/util.ts";
import { listDevices, meResponse, patchMe, revokeDevice, scheduleDeletion } from "../services/accounts.ts";
import { listNotifications, markRead, savePushToken } from "../services/notifications.ts";
import { startTrial, usage } from "../services/plans.ts";
import { planPrices } from "./system.ts";

export function accountRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);

  app.get("/v1/me", auth, (c) => c.json(meResponse(deps, c.var.auth.account)));

  app.patch("/v1/me", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        displayName: z.string().max(200).optional(),
        locale: Locale.optional(),
        useProfile: z.object({ uses: z.array(UseCase).max(32) }).optional(),
      }),
    );
    return c.json(meResponse(deps, patchMe(deps, c.var.auth.account, body)));
  });

  app.delete("/v1/me", auth, (c) => c.json({ deletionScheduledAt: scheduleDeletion(deps, c.var.auth.account) }));

  app.get("/v1/devices", auth, (c) => c.json(listDevices(deps, c.var.auth.account.id, c.var.auth.deviceId)));
  app.delete("/v1/devices/:id", auth, (c) => {
    revokeDevice(deps, c.var.auth.account.id, Id.parse(c.req.param("id")));
    return c.json({ ok: true as const });
  });

  app.get("/v1/plans", (c) => c.json(planPrices(deps)));
  app.get("/v1/usage", auth, (c) => c.json(usage(deps, c.var.auth.account)));

  app.post("/v1/billing/checkout", auth, async (c) => {
    await jsonBody(
      c,
      z.union([z.object({ plan: PlanId, period: z.enum(["monthly", "yearly"]) }), z.object({ topUp: z.literal("ai_pages_500") })]),
    );
    if (deps.config.selfHosted) throw fail.conflict("Self-hosted servers have no plans to buy — everything is included.");
    throw fail.notImplemented("billing.checkout", "Checkout needs a payment provider and is not configured on this server.");
  });
  app.post("/v1/billing/trial", auth, (c) => c.json(startTrial(deps, c.var.auth.account)));

  app.get("/v1/notifications", auth, (c) => c.json(listNotifications(deps, c.var.auth.account.id)));
  app.post("/v1/notifications/:id/read", auth, (c) => {
    markRead(deps, c.var.auth.account.id, Id.parse(c.req.param("id")));
    return c.json({ ok: true as const });
  });
  app.post("/v1/push-tokens", auth, async (c) => {
    const body = await jsonBody(c, z.object({ token: z.string().min(8).max(4096), platform: z.enum(["ios", "android", "web"]) }));
    savePushToken(deps, c.var.auth.account.id, body.token, body.platform);
    return c.json({ ok: true as const });
  });
}
