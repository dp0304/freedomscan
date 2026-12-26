import { appLink, type AppNotification, type Locale, type NotificationChannel, type NotificationKind } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type AccountRow } from "../db/rows.ts";
import { t } from "../i18n/messages.ts";
import { errorFields } from "../util/logger.ts";
import { newId } from "../util/ids.ts";
import { addMs, iso, isoDate } from "../util/time.ts";

/**
 * Notification outbox (App. H). A notification is stored (the web app lists it) and one delivery row per
 * external channel is queued; `flushOutbox` delivers with retries (exponential backoff, 6 tries). Mails and
 * text messages that belong to no notification wait in `outgoing_messages` and go out the same way.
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
  mail_failed: ["in_app"], // (never by mail)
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
  /** What it is about: one of `appLink`. */
  link: string;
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
      n.link,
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

/**
 * A mail or text message to somebody without an account here, or about the account itself. It waits until it is out, and
 * the account hears when it never goes out. `subject` is what it is called then; a text message has none of its own.
 */
export function sendLater(deps: AppDeps, accountId: string, m: { channel: "email" | "sms"; address: string; subject: string; text: string; link: string }): void {
  deps.db.run(
    "INSERT INTO outgoing_messages (id, account_id, channel, address, subject, text, link, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    newId(),
    accountId,
    m.channel,
    m.address,
    m.subject,
    m.text,
    m.link,
    iso(deps.clock.now()),
  );
  if (deps.autoFlush) deps.background.run("outbox", () => flushOutbox(deps));
}

const inFlight = new WeakMap<AppDeps, Promise<number>>();

/** Deliver what is due. Safe to call concurrently (single flight per app). Returns deliveries attempted. */
export function flushOutbox(deps: AppDeps): Promise<number> {
  const running = inFlight.get(deps);
  if (running) return running;
  const p = (async () => {
    let attempted = 0;
    try {
      // What is queued meanwhile goes out as well. What failed is not due again for a minute, so this comes to an end.
      for (;;) {
        const n = (await deliverNotifications(deps)) + (await deliverMessages(deps));
        if (!n) break;
        attempted += n;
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

/** Attempts in all, over half an hour: the time between two of them doubles. */
const TRIES = 6;

/** `again`: when to try once more; null after the last attempt. */
type Outcome<T> = { done: T } | { error: string; again: string | null };

async function attempt<T>(deps: AppDeps, channel: string, attempts: number, send: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { done: await send() };
  } catch (err) {
    deps.log.warn("delivery failed", { channel, attempts, ...errorFields(err) });
    return { error: (err as Error).message?.slice(0, 200) ?? "error", again: attempts >= TRIES ? null : iso(addMs(deps.clock.now(), 30_000 * 2 ** attempts)) };
  }
}

async function deliverNotifications(deps: AppDeps): Promise<number> {
  const due = deps.db.all<{ id: number; notification_id: string; channel: NotificationChannel; attempts: number }>(
    "SELECT id, notification_id, channel, attempts FROM notification_deliveries WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT 200",
    iso(deps.clock.now()),
  );
  for (const d of due) {
    const n = deps.db.get<NotificationRow>("SELECT * FROM notifications WHERE id = ?", d.notification_id);
    const account = n ? deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", n.account_id) : undefined;
    if (!n || !account) {
      deps.db.run("UPDATE notification_deliveries SET status = 'skipped' WHERE id = ?", d.id);
      continue;
    }
    const attempts = d.attempts + 1;
    const r = await attempt(deps, d.channel, attempts, () => deliver(deps, d.channel, n, account));
    if ("done" in r) {
      deps.db.run("UPDATE notification_deliveries SET status = ?, attempts = ?, sent_at = ? WHERE id = ?", r.done, attempts, iso(deps.clock.now()), d.id);
      continue;
    }
    deps.db.run(
      "UPDATE notification_deliveries SET status = ?, attempts = ?, last_error = ?, next_attempt_at = COALESCE(?, next_attempt_at) WHERE id = ?",
      r.again ? "pending" : "failed",
      attempts,
      r.error,
      r.again,
      d.id,
    );
    const address = addressFor(account, d.channel);
    if (!r.again && address) tellFailure(deps, account, { address, subject: n.title, link: appLink.account });
  }
  return due.length;
}

async function deliverMessages(deps: AppDeps): Promise<number> {
  const due = deps.db.all<{ id: string; account_id: string; channel: "email" | "sms"; address: string; subject: string; text: string; link: string; attempts: number }>(
    "SELECT * FROM outgoing_messages WHERE next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT 200",
    iso(deps.clock.now()),
  );
  for (const m of due) {
    const attempts = m.attempts + 1;
    const r = await attempt(deps, m.channel, attempts, () =>
      m.channel === "email" ? deps.mailer.send({ to: m.address, subject: m.subject, text: m.text }) : deps.sms.send({ to: m.address, text: m.text }),
    );
    if ("again" in r && r.again) {
      deps.db.run("UPDATE outgoing_messages SET attempts = ?, next_attempt_at = ? WHERE id = ?", attempts, r.again, m.id);
      continue;
    }
    deps.db.run("DELETE FROM outgoing_messages WHERE id = ?", m.id);
    const account = "error" in r && deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", m.account_id);
    if (account) tellFailure(deps, account, m);
  }
  return due.length;
}

const addressFor = (a: AccountRow, channel: NotificationChannel): string | null => (channel === "email" ? a.email : channel === "sms" ? a.phone : null);

/** Somebody waits for a message that never comes, and nobody would know. */
function tellFailure(deps: AppDeps, account: AccountRow, m: { address: string; subject: string; link: string }): void {
  const locale = account.locale as Locale;
  const own = m.address === account.email || m.address === account.phone;
  notify(deps, account.id, {
    kind: "mail_failed",
    title: t(locale, "mail.failed.title"),
    body: t(locale, own ? "mail.failed.own" : "mail.failed.other", { subject: m.subject, address: m.address }),
    link: m.link,
    // When nothing goes out any more, one's own address is the same news every time.
    ...(own ? { dedupeKey: `mail-failed:${isoDate(deps.clock.now())}` } : {}),
  });
}

/** "skipped" when the channel can't be used for this account (no address / no device). */
async function deliver(deps: AppDeps, channel: NotificationChannel, n: NotificationRow, a: AccountRow): Promise<"sent" | "skipped"> {
  const link = n.link ? `${deps.config.appBaseUrl}${n.link}` : undefined;
  if (channel === "push") {
    const tokens = deps.db.all<{ token: string; platform: string }>("SELECT token, platform FROM push_tokens WHERE account_id = ?", a.id);
    if (!tokens.length) return "skipped";
    await deps.push.send({ tokens, title: n.title, body: n.body, link });
    return "sent";
  }
  const to = addressFor(a, channel);
  if (!to) return "skipped";
  if (channel === "email") await deps.mailer.send({ to, subject: n.title, text: link ? `${n.body}\n\n${link}` : n.body });
  else await deps.sms.send({ to, text: t(a.locale as Locale, "notice.sms", { title: n.title, body: n.body }).slice(0, 300) });
  return "sent";
}

/** The latest hundred; `unread`: which of them nobody has looked at yet, so that their number agrees with the list. */
export function listNotifications(deps: AppDeps, accountId: string, opts: { unread?: boolean } = {}): AppNotification[] {
  return deps.db
    .all<NotificationRow>("SELECT * FROM notifications WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT 100", accountId)
    .filter((r) => !opts.unread || !r.read_at)
    .map(toNotification);
}

/** Returns how many of them there are. */
export function markRead(deps: AppDeps, accountId: string, ids: readonly string[]): number {
  const now = iso(deps.clock.now());
  return deps.db.tx(() =>
    ids.reduce((n, id) => n + deps.db.run("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND account_id = ?", now, id, accountId).changes, 0),
  );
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
