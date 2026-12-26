import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { createDeps } from "./context.ts";
import { runJobs } from "./jobs/index.ts";
import { errorFields } from "./util/logger.ts";
import { SERVER_VERSION } from "./version.ts";

async function main(): Promise<void> {
  let config;
  try {
    // The web app and the pages behind links, when they were built beside main.js (`build:site`).
    const site = join(import.meta.dirname, "site");
    config = loadConfig({ ...process.env, SITE_DIR: process.env["SITE_DIR"] || (existsSync(join(site, "web/index.html")) ? site : "none") });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`freedomscan-server: ${err.message}`);
      process.exit(2);
    }
    throw err;
  }
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(config.databasePath), { recursive: true, mode: 0o700 });
  const deps = createDeps(config); // opening the DB runs migrations + sets up full-text search
  const log = deps.log;
  if (config.env === "production" && config.mail.transport === "console") {
    log.warn("MAIL_TRANSPORT=console in production: sign-in codes are only written to the log", {});
  }
  if (config.env === "production") {
    for (const [name, url] of [["PUBLIC_BASE_URL", config.publicBaseUrl], ["PORTAL_BASE_URL", config.portalBaseUrl]] as const) {
      const host = new URL(url).hostname;
      if (!url.startsWith("https://") && host !== "localhost" && host !== "127.0.0.1") {
        log.warn(`${name} is not https: links, hand-off uploads and sign-in travel unencrypted`, { name });
      }
    }
  }

  const app = createApp(deps);
  // (a scanned binder over a slow line takes longer than the five minutes that Node gives a request)
  const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 30 * 60_000 } }, (info) => {
    log.info("listening", { host: config.host, port: info.port, region: config.region, edition: config.edition, selfHosted: config.selfHosted, version: SERVER_VERSION, ...(config.siteDir ? { webApp: config.appBaseUrl } : {}) });
  });

  let jobsRunning = false;
  const tick = async () => {
    if (jobsRunning) return;
    jobsRunning = true;
    try {
      await runJobs(deps);
    } catch (err) {
      log.error("jobs failed", errorFields(err));
    } finally {
      jobsRunning = false;
    }
  };
  // JOBS_INTERVAL_SECONDS=0 disables the in-process scheduler (run jobs elsewhere, e.g. one worker).
  const timer = config.jobsIntervalSeconds > 0 ? setInterval(() => void tick(), config.jobsIntervalSeconds * 1000) : null;
  timer?.unref();
  if (timer) setTimeout(() => void tick(), 2000).unref();

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("shutting down", { signal });
    if (timer) clearInterval(timer);
    server.close(() => {
      void deps.background.idle().finally(() => {
        deps.db.close();
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void main();
