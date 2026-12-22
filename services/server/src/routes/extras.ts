import type { Hono } from "hono";
import type { AppDeps } from "../context.ts";
import type { AppEnv } from "../http/util.ts";
import { oauthRoutes } from "../oauth/index.ts";
import { aiRoutes } from "./ai.ts";
import { connectionRoutes } from "./connections.ts";
import { inboxRoutes } from "./inbox.ts";
import { moreRoutes } from "./more.ts";
import { sharingRoutes } from "./sharing.ts";

/** P1/P2 feature routes (links, family, hand-off, AI, OAuth, MCP), registered after the core API. */
export function extraRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  sharingRoutes(app, deps);
  inboxRoutes(app, deps);
  aiRoutes(app, deps);
  connectionRoutes(app, deps);
  moreRoutes(app, deps);
  oauthRoutes(app, deps);
}
