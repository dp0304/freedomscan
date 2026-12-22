import type { RegionCode } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { safeEqual } from "../util/crypto.ts";
import { newId, numericCode } from "../util/ids.ts";
import { addMs, iso } from "../util/time.ts";

/**
 * One-time verification codes (login, inbox sender, share e-mail verification, OAuth sign-in).
 * Codes and targets are stored as keyed HMACs (no plaintext; a DB leak does not allow offline
 * guessing without the server key). Max 5 attempts per code, 10 minute lifetime, newest code wins.
 */
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_CODE_ATTEMPTS = 5;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

export function normalizeEmail(raw: string): string {
  const e = raw.trim().toLowerCase();
  if (e.length > 254 || !EMAIL_RE.test(e)) throw fail.validation("Enter a valid email address.");
  return e;
}

/** E.164. Mainland numbers without a country code get +86 on the CN edition. */
export function normalizePhone(raw: string, region: RegionCode): string {
  let p = raw.trim().replace(/[\s\-().]/g, "");
  if (p.startsWith("00")) p = `+${p.slice(2)}`;
  if (!p.startsWith("+")) {
    if (region === "cn" && /^1\d{10}$/.test(p)) p = `+86${p}`;
    else throw fail.validation("Enter the phone number with its country code, e.g. +1 555 0100.");
  }
  if (!/^\+[1-9]\d{6,14}$/.test(p)) throw fail.validation("Enter a valid phone number.");
  return p;
}

interface CodeRow {
  id: string;
  code_hash: string;
  data: string | null;
  attempts: number;
  expires_at: string;
}

export function issueCode(deps: AppDeps, purpose: string, target: string, data?: Record<string, unknown>): string {
  const now = deps.clock.now();
  const code = numericCode(6);
  const targetHash = deps.keyring.sign(`target:${purpose}:${target}`);
  deps.db.tx(() => {
    deps.db.run(
      "UPDATE verification_codes SET consumed_at = ? WHERE purpose = ? AND target_hash = ? AND consumed_at IS NULL",
      iso(now),
      purpose,
      targetHash,
    );
    deps.db.run(
      "INSERT INTO verification_codes (id, purpose, target_hash, code_hash, data, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
      newId(),
      purpose,
      targetHash,
      deps.keyring.sign(`code:${purpose}:${target}:${code}`),
      data ? JSON.stringify(data) : null,
      iso(addMs(now, CODE_TTL_MS)),
      iso(now),
    );
  });
  return code;
}

export type CodeCheck = { ok: true; data: Record<string, unknown> } | { ok: false; reason: "invalid" | "expired" | "too_many" };

export function checkCode(deps: AppDeps, purpose: string, target: string, code: string): CodeCheck {
  const now = deps.clock.now();
  const targetHash = deps.keyring.sign(`target:${purpose}:${target}`);
  const row = deps.db.get<CodeRow>(
    "SELECT id, code_hash, data, attempts, expires_at FROM verification_codes WHERE purpose = ? AND target_hash = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
    purpose,
    targetHash,
  );
  if (!row) return { ok: false, reason: "invalid" };
  if (Date.parse(row.expires_at) <= now.getTime()) return { ok: false, reason: "expired" };
  const attempts = row.attempts + 1;
  const good = safeEqual(row.code_hash, deps.keyring.sign(`code:${purpose}:${target}:${code.trim()}`));
  if (good) {
    deps.db.run("UPDATE verification_codes SET consumed_at = ?, attempts = ? WHERE id = ?", iso(now), attempts, row.id);
    return { ok: true, data: row.data ? (JSON.parse(row.data) as Record<string, unknown>) : {} };
  }
  if (attempts >= MAX_CODE_ATTEMPTS) {
    deps.db.run("UPDATE verification_codes SET consumed_at = ?, attempts = ? WHERE id = ?", iso(now), attempts, row.id);
    return { ok: false, reason: "too_many" };
  }
  deps.db.run("UPDATE verification_codes SET attempts = ? WHERE id = ?", attempts, row.id);
  return { ok: false, reason: "invalid" };
}

export function codeFailure(reason: "invalid" | "expired" | "too_many") {
  if (reason === "expired") return fail.validation("This code has expired. Ask for a new one.", { reason });
  if (reason === "too_many") return fail.validation("Too many wrong attempts. Ask for a new code.", { reason });
  return fail.validation("That code didn't work. Check it and try again.", { reason });
}
