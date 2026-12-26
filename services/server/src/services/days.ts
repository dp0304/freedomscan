import type { AppDeps } from "../context.ts";
import { dayIn } from "../util/time.ts";

/**
 * Where people are. A server stands anywhere, usually set to UTC; "today", "tomorrow" and nine in the morning are those
 * of the person. The app that is open tells the time zone (`PATCH /v1/me`); until then the server's own counts.
 */
export function zoneOf(deps: AppDeps, accountId: string): string {
  return deps.db.get<{ time_zone: string | null }>("SELECT time_zone FROM accounts WHERE id = ?", accountId)?.time_zone ?? deps.config.timeZone;
}

/** `YYYY-MM-DD`: which day it is for them, now or at another moment. */
export function dayFor(deps: AppDeps, accountId: string, at: Date | string = deps.clock.now()): string {
  return dayIn(zoneOf(deps, accountId), new Date(at));
}
