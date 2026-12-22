import type { AppNotification, Locale, NotificationChannel, NotificationKind } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { errorFields } from "../util/logger.ts";
import { newId } from "../util/ids.ts";
import { addMs, iso } from "../util/time.ts";

/**
 * Notification outbox (App. H). A notification is stored (in-app list) and one delivery row per
 * external channel is queued; `flushOutbox` delivers with retries (exponential backoff, 6 tries).
 */
export const DEFAULT_CHANNELS: Record<NotificationKind, NotificationChannel[]> = {
  reminder_due: ["push"],
  mistake_review: ["push"],
  inbox_submission: ["push", "email"],
  inbox_missing_items: ["push"],
  sync_failed: ["push"],
  sync_conflict: ["in_app"],
  ai_write_request: ["push"],
  ai_connected: ["push", "email"],
  ai_anomaly: ["push", "email"],
  storage_almost_full: ["in_app"],
  ai_quota_almost_used: ["in_app"],
  family_new_document: ["in_app"],
  emergency_access_requested: ["push", "email"],
  emergency_access_granted: ["push", "email"],
  auto_renew_notice: ["push", "sms"],
  cold_storage_warning: ["email"],
  weekly_digest: ["email"],
};

interface NotificationRow {
  id: string;
  account_id: string;
  kind: string;
  title: string;
  body: string;
  channels: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

export function toNotification(r: NotificationRow): AppNotification {
  return {
    id: r.id,
    kind: r.kind as NotificationKind,
    title: r.title,
    body: r.body,
    channels: parseJson<NotificationChannel[]>(r.channels, []),
    createdAt: r.created_at,
    readAt: r.read_at,
    ...(r.link ? { link: r.link } : {}),
  };
}

export interface NotifyInput {
  kind: NotificationKind;
  title: string;
  body: string;
  link?: string;
  channels?: NotificationChannel[];
  /** Same key for the same account → stored once (idempotent jobs). */
  dedupeKey?: string;
}

/** Queues a notification; returns its id (or null when deduplicated). */
export function notify(deps: AppDeps, accountId: string, n: NotifyInput): string | null {
  const now = deps.clock.now();
  const channels = n.channels ?? DEFAULT_CHANNELS[n.kind];
  const id = newId();
  const inserted = deps.db.tx(() => {
    const r = deps.db.run(
      `INSERT INTO notifications (id, account_id, kind, title, body, channels, link, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      id,
      accountId,
      n.kind,
      n.title.slice(0, 200),
      n.body.slice(0, 2000),
      JSON.stringify(channels),
      n.link ?? null,
      n.dedupeKey ?? null,
      iso(now),
    );
    if (!r.changes) return false;
    for (const ch of channels) {
      if (ch === "in_app") continue;
      deps.db.run(
        "INSERT INTO notification_deliveries (notification_id, channel, status, next_attempt_at) VALUES (?, ?, 'pending', ?)",
        id,
        ch,
        iso(now),
      );
    }
    return true;
  });
  if (!inserted) return null;
  if (deps.autoFlush) deps.background.run("outbox", () => flushOutbox(deps));
  return id;
}

const inFlight = new WeakMap<AppDeps, Promise<number>>();

/** Deliver due notifications. Safe to call concurrently (single flight per app). Returns deliveries attempted. */
export function flushOutbox(deps: AppDeps): Promise<number> {
  const running = inFlight.get(deps);
  if (running) return running;
  const p = (async () => {
    let attempted = 0;
    try {
      const now = deps.clock.now();
      const due = deps.db.all<{ id: number; notification_id: string; channel: string; attempts: number }>(
        "SELECT id, notification_id, channel, attempts FROM notification_deliveries WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT 200",
        iso(now),
      );
      for (const d of due) {
        attempted++;
        const n = deps.db.get<NotificationRow>("SELECT * FROM notifications WHERE id = ?", d.notification_id);
        const account = n ? deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", n.account_id) : undefined;
        if (!n || !account) {
          deps.db.run("UPDATE notification_deliveries SET status = 'skipped' WHERE id = ?", d.id);
          continue;
        }
        try {
          const skipped = await deliver(deps, d.channel as NotificationChannel, n, account);
          deps.db.run(
            "UPDATE notification_deliveries SET status = ?, attempts = ?, sent_at = ? WHERE id = ?",
            skipped ? "skipped" : "sent",
            d.attempts + 1,
            iso(deps.clock.now()),
            d.id,
          );
        } catch (err) {
          const attempts = d.attempts + 1;
          deps.log.warn("notification delivery failed", { channel: d.channel, attempts, ...errorFields(err) });
          deps.db.run(
            "UPDATE notification_deliveries SET status = ?, attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?",
            attempts >= 6 ? "failed" : "pending",
            attempts,
            (err as Error).message?.slice(0, 200) ?? "error",
            iso(addMs(deps.clock.now(), 30_000 * 2 ** attempts)),
            d.id,
          );
        }
      }
    } catch (err) {
      deps.log.error("outbox flush failed", errorFields(err));
    }
    return attempted;
  })();
  inFlight.set(deps, p);
  const clear = () => {
    if (inFlight.get(deps) === p) inFlight.delete(deps);
  };
  p.then(clear, clear);
  return p;
}

/** Returns true when the channel can't be used for this account (no address / no device). */
async function deliver(deps: AppDeps, channel: NotificationChannel, n: NotificationRow, a: AccountRow): Promise<boolean> {
  const link = n.link ? `${deps.config.appBaseUrl}${n.link}` : undefined;
  if (channel === "email") {
    if (!a.email) return true;
    await deps.mailer.send({ to: a.email, subject: n.title, text: link ? `${n.body}\n\n${link}` : n.body });
    return false;
  }
  if (channel === "sms") {
    if (!a.phone) return true;
    await deps.sms.send({ to: a.phone, text: `${n.title}: ${n.body}`.slice(0, 300) });
    return false;
  }
  if (channel === "push") {
    const tokens = deps.db.all<{ token: string; platform: string }>("SELECT token, platform FROM push_tokens WHERE account_id = ?", a.id);
    if (!tokens.length) return true;
    await deps.push.send({ tokens, title: n.title, body: n.body, link });
    return false;
  }
  return true;
}

export function listNotifications(deps: AppDeps, accountId: string): AppNotification[] {
  return deps.db
    .all<NotificationRow>("SELECT * FROM notifications WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT 100", accountId)
    .map(toNotification);
}

export function markRead(deps: AppDeps, accountId: string, id: string): void {
  const r = deps.db.run("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND account_id = ?", iso(deps.clock.now()), id, accountId);
  if (!r.changes) throw fail.notFound("Notification");
}

export function savePushToken(deps: AppDeps, accountId: string, token: string, platform: string): void {
  const now = iso(deps.clock.now());
  deps.db.run(
    `INSERT INTO push_tokens (token, account_id, platform, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET account_id = excluded.account_id, platform = excluded.platform, updated_at = excluded.updated_at`,
    token,
    accountId,
    platform,
    now,
    now,
  );
}

export function accountLocale(a: AccountRow): Locale {
  return a.locale as Locale;
}
