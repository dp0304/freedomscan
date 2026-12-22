import type { Hono } from "hono";
import type { LoginMethod, PlanPrice } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AppEnv } from "../http/util.ts";
import { SERVER_VERSION } from "../version.ts";

/** Login methods this deployment offers: explicit env override → self-host defaults → region profile. */
export function loginMethods(deps: AppDeps): LoginMethod[] {
  if (deps.config.loginMethods.length) return deps.config.loginMethods;
  if (deps.config.selfHosted) {
    const m: LoginMethod[] = ["email_link"];
    if (deps.config.edition === "cn" || deps.config.sms.transport === "webhook") m.push("phone_sms");
    return m;
  }
  return deps.policy.loginMethods;
}

export function planPrices(deps: AppDeps): PlanPrice[] {
  if (deps.config.selfHosted) {
    return [{ plan: "selfhost", currency: deps.policy.plans[0]?.currency ?? "USD", monthly: 0, yearly: 0 }];
  }
  return deps.policy.plans;
}

export function systemRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  app.get("/v1/health", (c) => c.json({ ok: true as const, region: deps.config.region, version: SERVER_VERSION }));

  app.get("/v1/config", (c) =>
    c.json({
      region: deps.config.region,
      edition: deps.config.edition,
      selfHosted: deps.config.selfHosted,
      loginMethods: loginMethods(deps),
      storageKinds: deps.policy.storageKinds,
      plans: planPrices(deps),
    }),
  );
}
