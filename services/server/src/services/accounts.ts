import {
  appLink,
  USE_CASE_CAMERA_MODE,
  USE_CASE_SHORTCUTS,
  type Account,
  type Device,
  type Locale,
  type MeResponse,
  type Platform,
  type Session,
  type UseCase,
  type UseProfile,
} from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow, DeviceRow, SessionRow } from "../db/rows.ts";
import { parseJson } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { HOUR } from "../http/rate-limit.ts";
import { t } from "../i18n/messages.ts";
import { tokenHash } from "../util/crypto.ts";
import { newId, randomToken } from "../util/ids.ts";
import { addDays, isTimeZone, iso } from "../util/time.ts";
import { issueCode } from "./codes.ts";
import { dayFor } from "./days.ts";
import { ensureSystemFolder } from "./folders.ts";
import { sendLater } from "./notifications.ts";
import { effectivePlan, usage } from "./plans.ts";
import { planAgain } from "./reminders.ts";

export const SESSION_PREFIX = "fss_";

export function toAccount(deps: AppDeps, a: AccountRow): Account {
  return {
    id: a.id,
    region: deps.config.region,
    displayName: a.display_name,
    ...(a.email ? { email: a.email } : {}),
    ...(a.phone ? { phone: a.phone } : {}),
    locale: a.locale as Locale,
    timeZone: a.time_zone,
    plan: effectivePlan(deps, a),
    trialEndsAt: a.trial_ends_at,
    createdAt: a.created_at,
    deletionScheduledAt: a.deletion_scheduled_at,
  };
}

export function buildUseProfile(uses: UseCase[]): UseProfile {
  const shortcuts = [...new Set(uses.flatMap((u) => USE_CASE_SHORTCUTS[u]))];
  const all = Object.values(USE_CASE_SHORTCUTS).flat();
  return {
    uses,
    shortcuts: shortcuts.slice(0, 8),
    moreShortcuts: [...shortcuts.slice(8), ...all.filter((s) => !shortcuts.includes(s))],
    cameraDefaultMode: uses.length ? USE_CASE_CAMERA_MODE[uses[0]!] : "document",
  };
}

export function meResponse(deps: AppDeps, a: AccountRow): MeResponse {
  return {
    account: toAccount(deps, a),
    libraryId: a.personal_library_id,
    usage: usage(deps, a),
    useProfile: parseJson<UseProfile | null>(a.use_profile, null),
    region: deps.config.region,
    edition: deps.config.edition,
    selfHosted: deps.config.selfHosted,
    sendsMail: deps.config.mail.transport !== "console",
  };
}

type Address = { email: string } | { phone: string };

const accountOf = (deps: AppDeps, by: Address): AccountRow | undefined =>
  "email" in by
    ? deps.db.get<AccountRow>("SELECT * FROM accounts WHERE email = ?", by.email)
    : deps.db.get<AccountRow>("SELECT * FROM accounts WHERE phone = ?", by.phone);

/** With `SIGN_UP_ALLOWED`: who is on the list, who has an account already, and whom somebody invited into their family. */
function mayEnter(deps: AppDeps, by: Address): boolean {
  const allowed = deps.config.signUpAllowed;
  const own = "email" in by ? by.email : by.phone;
  if (!allowed.length || allowed.some((x) => x === own || (x.startsWith("*@") && own.endsWith(x.slice(1)))) || accountOf(deps, by)) return true;
  return Boolean(deps.db.get("SELECT 1 FROM family_invites WHERE target = ? AND used_at IS NULL AND expires_at > ?", own, iso(deps.clock.now())));
}

/**
 * Sends the code to sign in with. An address that may not enter gets a word about that instead: the answer to the
 * request is the same, so nobody can find out which addresses have an account here.
 */
export async function sendLoginCode(deps: AppDeps, by: Address, locale: Locale, ip: string): Promise<void> {
  if (!mayEnter(deps, by)) {
    // Somebody could have this word sent to a thousand people who never heard of this server.
    if (!deps.limiter.hit("login:closed", 20, HOUR).allowed) return;
    const server = new URL(deps.config.publicBaseUrl).host;
    if ("email" in by) await deps.mailer.send({ to: by.email, subject: t(locale, "login.closed.subject", { server }), text: t(locale, "login.closed.body", { server }) });
    else await deps.sms.send({ to: by.phone, text: t(locale, "login.closed.sms", { server }) });
    return;
  }
  const code = issueCode(deps, "login", "email" in by ? by.email : by.phone, ip, { locale });
  if ("email" in by) await deps.mailer.send({ to: by.email, subject: t(locale, "login.subject"), text: t(locale, "login.body", { code }), meta: { code } });
  else await deps.sms.send({ to: by.phone, text: t(locale, "login.sms", { code }), meta: { code } });
}

/** Find the account for a verified e-mail / phone, or sign up (personal library + Inbox + Archive). */
export function findOrCreateAccount(deps: AppDeps, by: Address, locale: Locale): { account: AccountRow; created: boolean } {
  const existing = accountOf(deps, by);
  if (existing) return { account: existing, created: false };
  const now = iso(deps.clock.now());
  const id = newId();
  const libraryId = newId();
  const displayName = "email" in by ? by.email.split("@")[0]!.slice(0, 64) : `•••${by.phone.slice(-4)}`;
  deps.db.tx(() => {
    deps.db.run("INSERT INTO libraries (id, kind, owner_account_id, created_at) VALUES (?, 'personal', ?, ?)", libraryId, id, now);
    deps.db.run(
      `INSERT INTO accounts (id, region, display_name, email, phone, locale, plan, personal_library_id, feed_secret, last_active_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      deps.config.region,
      displayName,
      "email" in by ? by.email : null,
      "phone" in by ? by.phone : null,
      locale,
      deps.config.selfHosted ? "selfhost" : "free",
      libraryId,
      randomToken(16),
      now,
      now,
    );
    ensureSystemFolder(deps, libraryId, "inbox", locale);
    ensureSystemFolder(deps, libraryId, "archive", locale);
  });
  return { account: deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", id)!, created: true };
}

export function createSession(
  deps: AppDeps,
  account: AccountRow,
  device: { name: string; platform: Platform },
  kind: "app" | "oauth_web" = "app",
): Session {
  const now = deps.clock.now();
  const token = `${SESSION_PREFIX}${randomToken(32)}`;
  const deviceId = newId();
  const ttlDays = kind === "app" ? deps.config.sessionTtlDays : 1;
  const expiresAt = iso(addDays(now, ttlDays));
  deps.db.tx(() => {
    deps.db.run(
      "INSERT INTO devices (id, account_id, name, platform, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
      deviceId,
      account.id,
      device.name.slice(0, 80) || "Device",
      device.platform,
      iso(now),
      iso(now),
    );
    deps.db.run(
      "INSERT INTO sessions (token_hash, account_id, device_id, kind, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      tokenHash(token),
      account.id,
      deviceId,
      kind,
      iso(now),
      expiresAt,
      iso(now),
    );
    // Coming back restores cold storage (§8.9.1).
    deps.db.run("UPDATE accounts SET last_active_at = ?, cold_storage_at = NULL, cold_warnings = '[]' WHERE id = ?", iso(now), account.id);
  });
  return { token, account: toAccount(deps, account), deviceId, expiresAt };
}

export interface AuthInfo {
  account: AccountRow;
  sessionHash: string;
  deviceId: string;
  deviceName: string;
  kind: string;
}

/**
 * Resolves a bearer session token. Touches last-seen at most once a minute, and with it the end moves on: only a device
 * that was away for the whole time has to sign in again (a phone can come back by e-mail code alone).
 */
export function resolveSession(deps: AppDeps, token: string, kinds: string[] = ["app"]): AuthInfo | null {
  if (!token.startsWith(SESSION_PREFIX) || token.length > 200) return null;
  const now = deps.clock.now();
  const hash = tokenHash(token);
  const s = deps.db.get<SessionRow>("SELECT * FROM sessions WHERE token_hash = ?", hash);
  if (!s || !kinds.includes(s.kind) || Date.parse(s.expires_at) <= now.getTime()) return null;
  const account = deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", s.account_id);
  if (!account) return null;
  if (now.getTime() - Date.parse(s.last_used_at) > 60_000) {
    const until = s.kind === "app" ? iso(addDays(now, deps.config.sessionTtlDays)) : s.expires_at;
    deps.db.run("UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE token_hash = ?", iso(now), until, hash);
    deps.db.run("UPDATE devices SET last_seen_at = ? WHERE id = ?", iso(now), s.device_id);
    deps.db.run("UPDATE accounts SET last_active_at = ? WHERE id = ?", iso(now), account.id);
  }
  const device = deps.db.get<{ name: string }>("SELECT name FROM devices WHERE id = ?", s.device_id);
  return { account, sessionHash: hash, deviceId: s.device_id, deviceName: device?.name ?? "", kind: s.kind };
}

export function revokeSession(deps: AppDeps, sessionHash: string): void {
  const s = deps.db.get<SessionRow>("SELECT * FROM sessions WHERE token_hash = ?", sessionHash);
  if (!s) return;
  deps.db.tx(() => {
    deps.db.run("DELETE FROM sessions WHERE token_hash = ?", sessionHash);
    deps.db.run("UPDATE devices SET revoked_at = ? WHERE id = ?", iso(deps.clock.now()), s.device_id);
  });
}

/** Where somebody is signed in: a device whose session is over is not in the list any more. */
export function listDevices(deps: AppDeps, accountId: string, currentDeviceId: string): Device[] {
  return deps.db
    .all<DeviceRow>(
      `SELECT * FROM devices WHERE account_id = ? AND revoked_at IS NULL AND id IN (SELECT device_id FROM sessions WHERE account_id = ? AND expires_at > ?)
       ORDER BY last_seen_at DESC`,
      accountId,
      accountId,
      iso(deps.clock.now()),
    )
    .map((d) => ({
      id: d.id,
      name: d.name,
      platform: d.platform as Platform,
      createdAt: d.created_at,
      lastSeenAt: d.last_seen_at,
      ...(d.id === currentDeviceId ? { current: true } : {}),
    }));
}

/** Remote sign-out of a device (§8.20). */
export function revokeDevice(deps: AppDeps, accountId: string, deviceId: string): void {
  const d = deps.db.get<DeviceRow>("SELECT * FROM devices WHERE id = ? AND account_id = ? AND revoked_at IS NULL", deviceId, accountId);
  if (!d) throw fail.notFound("Device");
  deps.db.tx(() => {
    deps.db.run("DELETE FROM sessions WHERE device_id = ?", deviceId);
    deps.db.run("UPDATE devices SET revoked_at = ? WHERE id = ?", iso(deps.clock.now()), deviceId);
  });
}

/** Deletion in 30 days (§8.9.7). Sessions stay valid so the user can still export. */
export function scheduleDeletion(deps: AppDeps, a: AccountRow): string {
  if (a.deletion_scheduled_at) return a.deletion_scheduled_at;
  const at = iso(addDays(deps.clock.now(), 30));
  deps.db.run("UPDATE accounts SET deletion_scheduled_at = ? WHERE id = ?", at, a.id);
  if (a.email) {
    const locale = a.locale as Locale;
    sendLater(deps, a.id, {
      channel: "email",
      address: a.email,
      subject: t(locale, "deletion.subject"),
      text: t(locale, "deletion.body", { date: deps.libs.i18n.formatDay(dayFor(deps, a.id, at), locale), host: new URL(deps.config.publicBaseUrl).host, url: deps.config.appBaseUrl + appLink.account }),
      link: appLink.account,
    });
  }
  return at;
}

/** Within the 30 days people can change their mind: nothing was deleted yet. */
export function keepAccount(deps: AppDeps, a: AccountRow): AccountRow {
  deps.db.run("UPDATE accounts SET deletion_scheduled_at = NULL WHERE id = ?", a.id);
  return deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", a.id)!;
}

export function patchMe(
  deps: AppDeps,
  a: AccountRow,
  body: { displayName?: string; locale?: Locale; timeZone?: string; useProfile?: { uses: UseCase[] } },
): AccountRow {
  const displayName = body.displayName?.trim();
  if (displayName !== undefined && (displayName.length < 1 || displayName.length > 80)) {
    throw fail.validation("Display name must be 1–80 characters.");
  }
  if (body.locale && !deps.policy.locales.includes(body.locale)) throw fail.validation("This language is not available in this edition.");
  if (body.timeZone !== undefined && !isTimeZone(body.timeZone)) throw fail.validation("This is not a time zone. It should look like Asia/Taipei.");
  deps.db.tx(() => {
    deps.db.run(
      "UPDATE accounts SET display_name = ?, locale = ?, time_zone = ?, use_profile = ? WHERE id = ?",
      displayName ?? a.display_name,
      body.locale ?? a.locale,
      body.timeZone ?? a.time_zone,
      body.useProfile ? JSON.stringify(buildUseProfile([...new Set(body.useProfile.uses)])) : a.use_profile,
      a.id,
    );
    if (body.timeZone !== undefined && body.timeZone !== a.time_zone) planAgain(deps, a.id);
  });
  return deps.db.get<AccountRow>("SELECT * FROM accounts WHERE id = ?", a.id)!;
}
