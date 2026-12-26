import type { Hono } from "hono";
import { z } from "zod";
import { Box, IsoDate, IsoDateTime, LeadTime, MISTAKE_REVIEW_INTERVAL_DAYS, MistakeCause, ProfileValue, ReviewStatus, type Locale } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { Id, idParam, jsonBody, qBool, qInt, query, requireAuth, type AppEnv, type Ctx } from "../http/util.ts";
import { resolveSession } from "../services/accounts.ts";
import { patchReminder } from "../services/documents.ts";
import { loadScope } from "../services/folders.ts";
import { createMistake, createProfileCard, deleteMistake, deleteProfileCard, listMistakes, listProfileCards, reviewMistake, updateProfileCard } from "../services/personal.ts";
import { loadAccount } from "../services/plans.ts";
import { listReminders, remindersIcs } from "../services/reminders.ts";
import { safeEqual } from "../util/crypto.ts";
import { userAuthor } from "./library.ts";

/** ICS feed token: `<accountId>.<sig>` — HMAC over the account's rotating feed secret (§8.15). */
export function feedToken(deps: AppDeps, a: AccountRow): string {
  return `${a.id}.${deps.keyring.sign(`ics:${a.id}:${a.feed_secret}`)}`;
}

function accountFromFeed(deps: AppDeps, token: string): AccountRow | null {
  const dot = token.indexOf(".");
  if (dot < 1 || token.length > 300) return null;
  const a = loadAccount(deps, token.slice(0, dot));
  if (!a) return null;
  return safeEqual(feedToken(deps, a), token) ? a : null;
}

export function personalRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  const readable = (c: Ctx) => new Set(loadScope(deps, c.var.auth.account).folders.keys());

  // --- Reminders (§8.15) ---------------------------------------------------------------------
  app.get("/v1/reminders", auth, (c) => {
    const q = query(c, z.object({ withinDays: qInt(0, 3650) }));
    return c.json(listReminders(deps, c.var.auth.account.id, readable(c), q.withinDays));
  });
  app.patch("/v1/reminders/:id", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        enabled: z.boolean().optional(),
        leadTimes: z.array(LeadTime).max(10).optional(),
        assigneeAccountIds: z.array(Id).max(6).optional(),
        dueDate: IsoDate.optional(),
      }),
    );
    return c.json(await patchReminder(deps, loadScope(deps, c.var.auth.account), idParam(c), body, userAuthor(c)));
  });

  /** iCalendar: `Authorization: Bearer` or `?feed=<token>` (calendar apps can't send headers). */
  app.get("/v1/reminders.ics", async (c) => {
    let account: AccountRow | null = null;
    const feed = c.req.query("feed");
    if (feed) account = accountFromFeed(deps, feed);
    else {
      const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
      account = m ? (resolveSession(deps, m[1]!)?.account ?? null) : null;
      if (account) c.header("X-Feed-Url", `${deps.config.publicBaseUrl}/v1/reminders.ics?feed=${encodeURIComponent(feedToken(deps, account))}`);
    }
    if (!account) throw fail.unauthorized();
    const reminders = listReminders(deps, account.id, new Set(loadScope(deps, account).folders.keys()));
    return c.body(remindersIcs(deps, { id: account.id, locale: account.locale as Locale }, reminders), 200, { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=300" });
  });

  // --- Study (§8.6) ----------------------------------------------------------------------------
  app.get("/v1/mistakes", auth, (c) => {
    const q = query(c, z.object({ subject: z.string().max(100).optional(), due: qBool }));
    return c.json(listMistakes(deps, c.var.auth.account.id, q));
  });
  app.post("/v1/mistakes", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        documentId: Id,
        page: z.int().min(1).max(100_000),
        box: Box,
        subject: z.string().trim().min(1).max(100),
        knowledgePoint: z.string().max(300).optional(),
        cause: MistakeCause.optional(),
        difficulty: z.int().min(1).max(5).optional(),
        imageUrl: z.string().max(2000).optional(),
        status: ReviewStatus.optional(),
        step: z.int().min(0).max(MISTAKE_REVIEW_INTERVAL_DAYS.length).optional(),
        nextReviewDate: IsoDate.nullable().optional(),
        createdAt: IsoDateTime.optional(),
      }),
    );
    return c.json(createMistake(deps, loadScope(deps, c.var.auth.account), body));
  });
  app.post("/v1/mistakes/:id/review", auth, async (c) => {
    const body = await jsonBody(c, z.object({ outcome: z.enum(["again", "good", "mastered"]) }));
    return c.json(reviewMistake(deps, c.var.auth.account.id, idParam(c), body.outcome));
  });
  app.delete("/v1/mistakes/:id", auth, (c) => {
    deleteMistake(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });

  // --- Profile cards (§8.14) -------------------------------------------------------------------
  const Values = z.array(ProfileValue).max(60);
  const CardBody = z.object({
    relation: z.enum(["self", "spouse", "child", "parent", "other"]),
    /** Empty until the card has a name on it: an address alone is a card, too. */
    displayName: z.string().trim().max(120),
    values: Values,
    sensitiveConsentAt: IsoDateTime.nullable().optional(),
  });
  app.get("/v1/profile-cards", auth, (c) => c.json(listProfileCards(deps, c.var.auth.account.id)));
  app.post("/v1/profile-cards", auth, async (c) => c.json(createProfileCard(deps, c.var.auth.account.id, await jsonBody(c, CardBody))));
  app.patch("/v1/profile-cards/:id", auth, async (c) => {
    const body = await jsonBody(c, CardBody.partial().extend({ updatedAt: z.string().optional() }));
    return c.json(updateProfileCard(deps, c.var.auth.account.id, idParam(c), body));
  });
  app.delete("/v1/profile-cards/:id", auth, (c) => {
    deleteProfileCard(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });
}
