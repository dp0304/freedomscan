import { MISTAKE_REVIEW_INTERVAL_DAYS, type Box, type Mistake, type MistakeCause, type ProfileCard, type ProfileValue } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { addDays, iso, isoDate, parseIsoDate } from "../util/time.ts";
import { dayFor } from "./days.ts";
import { requireDocument } from "./documents.ts";
import type { Scope } from "./folders.ts";

// ---------------------------------------------------------------------------------------------
// Mistakes (§8.6) — spaced review 1/3/7/14/30 days. A question is a document of type "mistake" now; these are the ones
// that were framed as a place on their paper, and they go on.
// ---------------------------------------------------------------------------------------------
interface MistakeRow {
  id: string;
  account_id: string;
  document_id: string;
  page: number;
  box: string;
  subject: string;
  knowledge_point: string | null;
  cause: string | null;
  difficulty: number | null;
  status: string;
  step: number;
  next_review_date: string | null;
  image_url: string | null;
  created_at: string;
}

function toMistake(r: MistakeRow): Mistake {
  return {
    id: r.id,
    documentId: r.document_id,
    page: r.page,
    box: parseJson<Box>(r.box, [0, 0, 1, 1]),
    subject: r.subject,
    ...(r.knowledge_point ? { knowledgePoint: r.knowledge_point } : {}),
    ...(r.cause ? { cause: r.cause as MistakeCause } : {}),
    ...(r.difficulty ? { difficulty: r.difficulty } : {}),
    status: r.status as Mistake["status"],
    step: r.step,
    nextReviewDate: r.next_review_date,
    createdAt: r.created_at,
    ...(r.image_url ? { imageUrl: r.image_url } : {}),
  };
}

export function listMistakes(deps: AppDeps, accountId: string, q: { subject?: string; due?: boolean }): Mistake[] {
  const where = ["account_id = ?"];
  const params: string[] = [accountId];
  if (q.subject) {
    where.push("subject = ?");
    params.push(q.subject);
  }
  if (q.due) {
    where.push("next_review_date IS NOT NULL AND next_review_date <= ?");
    params.push(dayFor(deps, accountId));
  }
  return deps.db.all<MistakeRow>(`SELECT * FROM mistakes WHERE ${where.join(" AND ")} ORDER BY next_review_date NULLS LAST, created_at DESC LIMIT 2000`, ...params).map(toMistake);
}

export function createMistake(
  deps: AppDeps,
  scope: Scope,
  body: Omit<Mistake, "id" | "createdAt" | "status" | "step" | "nextReviewDate"> & Partial<Pick<Mistake, "createdAt" | "status" | "step" | "nextReviewDate">>,
): Mistake {
  const { row } = requireDocument(deps, scope, body.documentId, "read");
  if (row.pages > 0 && body.page > row.pages) throw fail.validation("The page is outside the document.");
  const now = deps.clock.now();
  const r: MistakeRow = {
    id: newId(),
    account_id: scope.account.id,
    document_id: row.id,
    page: body.page,
    box: JSON.stringify(body.box),
    subject: body.subject.trim().slice(0, 100),
    knowledge_point: body.knowledgePoint?.trim().slice(0, 300) || null,
    cause: body.cause ?? null,
    difficulty: body.difficulty ?? null,
    status: body.status ?? "new",
    step: body.step ?? 0,
    next_review_date: body.nextReviewDate !== undefined ? body.nextReviewDate : isoDate(addDays(parseIsoDate(dayFor(deps, scope.account.id)), MISTAKE_REVIEW_INTERVAL_DAYS[0]!)),
    image_url: body.imageUrl ?? null,
    created_at: body.createdAt ?? iso(now),
  };
  deps.db.run(
    `INSERT INTO mistakes (id, account_id, document_id, page, box, subject, knowledge_point, cause, difficulty, status, step, next_review_date, image_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.id, r.account_id, r.document_id, r.page, r.box, r.subject, r.knowledge_point, r.cause, r.difficulty, r.status, r.step, r.next_review_date, r.image_url, r.created_at,
  );
  return toMistake(r);
}

export function reviewMistake(deps: AppDeps, accountId: string, id: string, outcome: "again" | "good" | "mastered"): Mistake {
  const r = deps.db.get<MistakeRow>("SELECT * FROM mistakes WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Mistake");
  const next = deps.libs.core.scheduleReview(
    { status: r.status as Mistake["status"], step: r.step, nextReviewDate: r.next_review_date },
    outcome,
    dayFor(deps, accountId),
  );
  deps.db.run("UPDATE mistakes SET status = ?, step = ?, next_review_date = ? WHERE id = ?", next.status, next.step, next.nextReviewDate, id);
  return toMistake({ ...r, status: next.status, step: next.step, next_review_date: next.nextReviewDate });
}

export function deleteMistake(deps: AppDeps, accountId: string, id: string): void {
  if (!deps.db.run("DELETE FROM mistakes WHERE id = ? AND account_id = ?", id, accountId).changes) throw fail.notFound("Mistake");
}

// ---------------------------------------------------------------------------------------------
// Profile cards (§8.14) — names and values are encrypted at rest; CN needs separate consent.
// ---------------------------------------------------------------------------------------------
interface CardRow {
  id: string;
  account_id: string;
  relation: string;
  display_name_enc: string;
  values_enc: string;
  sensitive_consent_at: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_CARDS = 20;

function openCard(deps: AppDeps, r: CardRow): ProfileCard {
  const aad = `profile:${r.id}`;
  return {
    id: r.id,
    relation: r.relation as ProfileCard["relation"],
    displayName: deps.keyring.openString(r.display_name_enc, aad),
    values: JSON.parse(deps.keyring.openString(r.values_enc, aad)) as ProfileValue[],
    sensitiveConsentAt: r.sensitive_consent_at,
    updatedAt: r.updated_at,
  };
}

function assertConsent(deps: AppDeps, values: ProfileValue[], consentAt: string | null | undefined): void {
  if (deps.policy.edition !== "cn") return;
  if (values.some((v) => v.sensitive) && !consentAt) {
    // PIPL: sensitive personal information needs its own, separate consent (§8.14).
    throw fail.forbidden("Storing sensitive personal information needs your separate consent first.", { reason: "sensitive_consent_required" });
  }
}

export function listProfileCards(deps: AppDeps, accountId: string): ProfileCard[] {
  return deps.db.all<CardRow>("SELECT * FROM profile_cards WHERE account_id = ? ORDER BY created_at", accountId).map((r) => openCard(deps, r));
}

export function createProfileCard(deps: AppDeps, accountId: string, body: Omit<ProfileCard, "id" | "updatedAt">): ProfileCard {
  const n = deps.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM profile_cards WHERE account_id = ?", accountId)?.n ?? 0;
  if (n >= MAX_CARDS) throw fail.planLimit(`You can keep up to ${MAX_CARDS} profile cards.`);
  assertConsent(deps, body.values, body.sensitiveConsentAt);
  const id = newId();
  const now = iso(deps.clock.now());
  const aad = `profile:${id}`;
  deps.db.run(
    "INSERT INTO profile_cards (id, account_id, relation, display_name_enc, values_enc, sensitive_consent_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    accountId,
    body.relation,
    deps.keyring.sealString(body.displayName.trim(), aad),
    deps.keyring.sealString(JSON.stringify(body.values), aad),
    body.sensitiveConsentAt ?? null,
    now,
    now,
  );
  return openCard(deps, deps.db.get<CardRow>("SELECT * FROM profile_cards WHERE id = ?", id)!);
}

export function updateProfileCard(deps: AppDeps, accountId: string, id: string, patch: Partial<Omit<ProfileCard, "id">>): ProfileCard {
  const r = deps.db.get<CardRow>("SELECT * FROM profile_cards WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Profile card");
  const cur = openCard(deps, r);
  const next: ProfileCard = {
    ...cur,
    ...(patch.relation ? { relation: patch.relation } : {}),
    ...(patch.displayName !== undefined ? { displayName: patch.displayName.trim() } : {}),
    ...(patch.values ? { values: patch.values } : {}),
    ...(patch.sensitiveConsentAt !== undefined ? { sensitiveConsentAt: patch.sensitiveConsentAt } : {}),
  };
  assertConsent(deps, next.values, next.sensitiveConsentAt);
  const now = iso(deps.clock.now());
  const aad = `profile:${id}`;
  deps.db.run(
    "UPDATE profile_cards SET relation = ?, display_name_enc = ?, values_enc = ?, sensitive_consent_at = ?, updated_at = ? WHERE id = ?",
    next.relation,
    deps.keyring.sealString(next.displayName, aad),
    deps.keyring.sealString(JSON.stringify(next.values), aad),
    next.sensitiveConsentAt ?? null,
    now,
    id,
  );
  return { ...next, updatedAt: now };
}

export function deleteProfileCard(deps: AppDeps, accountId: string, id: string): void {
  if (!deps.db.run("DELETE FROM profile_cards WHERE id = ? AND account_id = ?", id, accountId).changes) throw fail.notFound("Profile card");
}
