/**
 * Built-in AI (§8.17): estimate → ask / tasks over a document, folder or the whole library.
 * The router from @freedomscan/ai does provider choice, fallback, the sensitive-document gate and
 * quota (checked before, consumed after a successful call); this module turns the user's scope
 * into document context, keeps quota in the database, and saves results as new documents.
 *
 * Privacy: prompts and document text are never logged — only provider attempt metadata.
 */
import type { AiTask, QuotaStore } from "@freedomscan/ai";
import {
  appLink,
  DOCUMENT_SCHEMA_VERSION,
  type AiAnswer,
  type AiEstimate,
  type AiScope,
  type AiTaskKind,
  type ApiError,
  type DocumentMeta,
  type DocumentType,
  type Locale,
  type VersionAuthor,
} from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow, DocumentRow } from "../db/rows.ts";
import { ApiFail, fail, fromPdfError } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import type { AiRouterLike } from "../lib/ai.ts";
import { newId } from "../util/ids.ts";
import { iso, monthKey } from "../util/time.ts";
import { createDocumentFromPdf, documentText, requireDocument } from "./documents.ts";
import { canWrite, ensureSystemFolder, folderSubtree, loadScope, requireFolder, type Scope } from "./folders.ts";
import { notify } from "./notifications.ts";
import { aiPagesUsed, ALMOST, limitsFor, loadAccount, usagePool } from "./plans.ts";

/** Most recently changed documents considered for folder/library scopes (the router then picks relevant pages). */
const MAX_SCOPE_DOCUMENTS = 100;

type DocContext = Extract<AiTask, { kind: "ask" }>["documents"][number];

export interface AiTaskBody {
  task: Exclude<AiTaskKind, "ask">;
  scope: AiScope;
  targetLanguage?: string;
  consentSensitive?: boolean;
  saveAsDocument?: boolean;
  /** Extensions: `explain` question, `compare` second document, `hq_convert` target, `draft_reply` instructions, `summarize` length. */
  question?: string;
  otherDocumentId?: string;
  target?: "docx" | "xlsx" | "markdown";
  instructions?: string;
  length?: "short" | "long";
  locale?: Locale;
}

// --- quota on the database ----------------------------------------------------------------------

/**
 * Pages per month from the plan (pooled across a family), then purchased top-up pages.
 * Every page used is recorded in `ai_usage`; the part beyond the monthly allowance is also
 * taken from the account's top-up balance. null = unlimited (self-hosted / unlimited plans).
 */
export function createQuotaStore(deps: AppDeps): QuotaStore {
  const state = (accountId: string) => {
    const account = loadAccount(deps, accountId);
    if (!account) throw fail.unauthorized();
    const { plan, limits } = limitsFor(deps, account);
    const used = aiPagesUsed(deps, usagePool(deps, account, plan), deps.clock.now());
    return { account, limit: limits.aiPagesPerMonth, used };
  };
  return {
    async remaining(accountId) {
      const { account, limit, used } = state(accountId);
      if (limit === null) return null;
      return Math.max(0, limit - used) + Math.max(0, account.ai_topup_pages);
    },
    async consume(accountId, pages) {
      const n = Math.max(0, Math.ceil(pages));
      if (!n) return;
      deps.db.tx(() => {
        const { account, limit, used } = state(accountId);
        deps.db.run(
          `INSERT INTO ai_usage (account_id, period, pages) VALUES (?, ?, ?)
           ON CONFLICT (account_id, period) DO UPDATE SET pages = pages + excluded.pages`,
          account.id,
          monthKey(deps.clock.now()),
          n,
        );
        if (limit === null) return;
        const beyond = Math.max(0, used + n - limit) - Math.max(0, used - limit);
        if (beyond > 0) deps.db.run("UPDATE accounts SET ai_topup_pages = max(0, ai_topup_pages - ?) WHERE id = ?", beyond, account.id);
        if (used + n < limit * ALMOST || account.ai_topup_pages > beyond) return;
        const locale = account.locale as Locale;
        notify(deps, account.id, {
          kind: "ai_quota_almost_used",
          title: t(locale, "ai.quota.title"),
          body: t(locale, "ai.quota.body", { left: Math.max(0, limit - used - n) }),
          link: appLink.plans,
          dedupeKey: `ai-quota:${monthKey(deps.clock.now())}`,
        });
      });
    },
  };
}

const routers = new WeakMap<AppDeps, AiRouterLike>();

function routerFor(deps: AppDeps): AiRouterLike {
  let r = routers.get(deps);
  if (!r) {
    r = deps.libs.ai.createRouter({
      quota: createQuotaStore(deps),
      preferDataRegion: deps.config.region === "intl-eu" ? "eu" : deps.config.region === "cn" ? "cn" : undefined,
      sensitivePolicy: "ask",
      logger: (a) => (a.ok ? deps.log.info("ai attempt", { ...a }) : deps.log.warn("ai attempt failed", { ...a })),
    });
    routers.set(deps, r);
  }
  return r;
}

// --- scope → document context -------------------------------------------------------------------

interface ScopedDoc {
  ctx: DocContext;
  row: DocumentRow;
  path: string;
  writable: boolean;
}

function toScoped(deps: AppDeps, scope: Scope, row: DocumentRow): ScopedDoc {
  const folder = scope.folders.get(row.folder_id)!;
  return {
    row,
    path: folder.path,
    writable: canWrite(folder.role),
    ctx: {
      id: row.id,
      title: row.title,
      type: row.type as DocumentType,
      sensitive: row.sensitivity === "sensitive" || folder.sensitive,
      pages: documentText(deps, row.id).filter((p) => p.text.trim()),
    },
  };
}

function scopeDocuments(deps: AppDeps, scope: Scope, s: AiScope): ScopedDoc[] {
  if (s.kind === "document") {
    if (!s.id) throw fail.validation("Choose a document.");
    return [toScoped(deps, scope, requireDocument(deps, scope, s.id).row)];
  }
  let folderIds: string[];
  if (s.kind === "folder") {
    if (!s.id) throw fail.validation("Choose a folder.");
    requireFolder(scope, s.id);
    folderIds = folderSubtree(scope, s.id);
  } else {
    folderIds = [...scope.folders.keys()];
  }
  if (!folderIds.length) return [];
  const rows = deps.db.all<DocumentRow>(
    `SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${folderIds.map(() => "?").join(",")})
     ORDER BY updated_at DESC LIMIT ${MAX_SCOPE_DOCUMENTS}`,
    ...folderIds,
  );
  return rows.map((r) => toScoped(deps, scope, r));
}

function single(docs: ScopedDoc[], scope: AiScope): ScopedDoc {
  if (scope.kind !== "document" || docs.length !== 1) throw fail.validation("This task works on one document. Choose a document.");
  return docs[0]!;
}

function buildTask(
  kind: AiTaskKind,
  docs: ScopedDoc[],
  body: Omit<AiTaskBody, "task"> & { question?: string },
  locale: Locale,
  extra: { other?: ScopedDoc },
): AiTask {
  if (!docs.length) throw fail.validation("There are no documents here yet.");
  const documents = docs.map((d) => d.ctx);
  switch (kind) {
    case "ask":
      return { kind, question: body.question ?? "", documents, locale };
    case "explain":
      return { kind, question: body.question?.trim() || "Explain this in plain language.", documents, locale };
    case "summarize":
      return { kind, documents, length: body.length, locale };
    case "translate": {
      if (!body.targetLanguage) throw fail.validation("Choose a language to translate into.");
      return { kind, document: single(docs, body.scope).ctx, targetLanguage: body.targetLanguage };
    }
    case "outline":
      return { kind, document: single(docs, body.scope).ctx, locale };
    case "compare": {
      const [a, b] = extra.other ? [single(docs, body.scope), extra.other] : docs.length === 2 ? [docs[0]!, docs[1]!] : [];
      if (!a || !b) throw fail.validation("Choose two documents to compare.");
      if (a.row.id === b.row.id) throw fail.validation("Choose two different documents to compare.");
      return { kind, a: a.ctx, b: b.ctx, locale };
    }
    case "table_extract":
      return { kind, document: single(docs, body.scope).ctx };
    case "hq_convert":
      return { kind, document: single(docs, body.scope).ctx, target: body.target ?? "markdown" };
    case "split_questions":
      return { kind, document: single(docs, body.scope).ctx };
    case "suggest_organization":
      return { kind, documents: docs.map((d) => ({ id: d.row.id, title: d.row.title, type: d.ctx.type, folder: d.path })), locale };
    case "draft_reply":
      return { kind, document: single(docs, body.scope).ctx, instructions: body.instructions, locale };
  }
}

/** Library errors → API errors with plain copy and machine-readable details. */
async function guard<T>(deps: AppDeps, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const E = deps.libs.ai.errors;
    if (err instanceof E.QuotaExceededError) {
      throw fail.planLimit("You don't have enough AI pages left this month. Top up or wait for next month.", {
        needed: err.needed,
        remaining: err.remaining,
      });
    }
    if (err instanceof E.SensitiveConsentRequiredError) {
      throw fail.forbidden("This includes sensitive documents. Confirm that you want to send them to cloud AI.", {
        reason: "sensitive_consent_required",
        documentIds: err.documentIds,
      });
    }
    if (err instanceof E.SensitiveDeviceOnlyError) {
      throw fail.forbidden("Sensitive documents are set to on-device AI only, and this task can't run on the device.", {
        reason: "sensitive_device_only",
        documentIds: err.documentIds,
      });
    }
    if (err instanceof E.AiInputError) throw fail.validation(err.message);
    if (err instanceof E.AllProvidersFailedError || err instanceof E.AiProviderError) {
      throw new ApiFail(503, "internal", "AI is unavailable right now. Please try again in a few minutes.", { reason: "ai_unavailable" }, { "Retry-After": "30" });
    }
    throw err;
  }
}

function accountLocale(a: AccountRow, override?: Locale): Locale {
  return override ?? (a.locale as Locale);
}

function otherDocument(deps: AppDeps, scope: Scope, id: string | undefined): ScopedDoc | undefined {
  return id ? toScoped(deps, scope, requireDocument(deps, scope, id).row) : undefined;
}

// --- public operations ----------------------------------------------------------------------------

export async function estimateAi(
  deps: AppDeps,
  account: AccountRow,
  body: { task: AiTaskKind; scope: AiScope; targetLanguage?: string; otherDocumentId?: string },
): Promise<AiEstimate> {
  const scope = loadScope(deps, account);
  const docs = scopeDocuments(deps, scope, body.scope);
  const task = buildTask(body.task, docs, { ...body, question: "?" }, accountLocale(account), { other: otherDocument(deps, scope, body.otherDocumentId) });
  const est = await guard(deps, () => routerFor(deps).estimate(task, { accountId: account.id }));
  return {
    pages: est.pages,
    remainingThisMonth: est.remainingThisMonth,
    needsSensitiveConsent: est.needsSensitiveConsent,
    onDevicePossible: est.onDevicePossible,
  };
}

export async function askAi(
  deps: AppDeps,
  account: AccountRow,
  body: { scope: AiScope; question: string; consentSensitive?: boolean; locale?: Locale },
  signal?: AbortSignal,
): Promise<AiAnswer> {
  const scope = loadScope(deps, account);
  const docs = scopeDocuments(deps, scope, body.scope);
  const task = buildTask("ask", docs, body, accountLocale(account, body.locale), {});
  const r = await guard(deps, () => routerFor(deps).run(task, { accountId: account.id, consentSensitive: body.consentSensitive === true, signal }));
  return { text: r.text, citations: r.citations, notFound: r.notFound, pagesUsed: r.pagesUsed, provider: r.provider, aiGenerated: true };
}

export async function runAiTask(
  deps: AppDeps,
  account: AccountRow,
  author: VersionAuthor,
  body: AiTaskBody,
  signal?: AbortSignal,
): Promise<{ text: string; documentId?: string; pagesUsed: number; provider: string; aiGenerated: true; saveError?: ApiError["error"] }> {
  const scope = loadScope(deps, account);
  const docs = scopeDocuments(deps, scope, body.scope);
  const other = otherDocument(deps, scope, body.otherDocumentId);
  const task = buildTask(body.task, docs, body, accountLocale(account, body.locale), { other });
  const r = await guard(deps, () => routerFor(deps).run(task, { accountId: account.id, consentSensitive: body.consentSensitive === true, signal }));
  const out = { text: r.text, pagesUsed: r.pagesUsed, provider: r.provider, aiGenerated: true as const };
  if (!body.saveAsDocument || !r.text.trim()) return out;

  // Save next to the source when the user can write there, otherwise in the personal inbox.
  const source = body.scope.kind === "document" ? docs[0]! : undefined;
  let folderId: string;
  if (source?.writable) folderId = source.row.folder_id;
  else if (body.scope.kind === "folder" && body.scope.id && canWrite(requireFolder(scope, body.scope.id).role)) folderId = body.scope.id;
  else folderId = ensureSystemFolder(deps, scope.personalLibraryId, "inbox", account.locale as Locale).id;

  const theirs = account.locale as Locale;
  const label = t(theirs, `ai.task.${body.task}`);
  const title = (source ? `${label} - ${source.row.title}` : label).slice(0, 200);
  const sensitive = docs.some((d) => d.ctx.sensitive) || !!other?.ctx.sensitive;
  const markdown = `*${deps.libs.i18n.word("ai.disclaimer", theirs)} (${r.provider})*\n\n${r.text}`;
  const now = deps.clock.now();
  const meta: DocumentMeta = {
    schema: DOCUMENT_SCHEMA_VERSION,
    id: newId(now.getTime()),
    region: deps.config.region,
    title,
    type: "other",
    capturedAt: iso(now),
    source: { kind: "ai" },
    folder: "",
    tags: ["ai"],
    sensitivity: sensitive ? "sensitive" : "normal",
    pages: 0,
    fields: [],
    reminders: [],
    version: { number: 1, author, createdAt: iso(now) },
    typeConfidence: 0,
  };
  try {
    const bytes = await deps.libs.pdf.textToPdf({ title, markdown });
    const scopeNow = scope.folders.has(folderId) ? scope : loadScope(deps, account);
    const row = await createDocumentFromPdf(deps, scopeNow, { bytes, metaOverride: meta, folderId, applyRules: false, author, text: [{ page: 1, text: r.text }] });
    return { ...out, documentId: row.id };
  } catch (err) {
    // The pages are already billed: never lose the answer because saving failed (font missing,
    // storage full, …). Return it with the reason instead.
    const f = err instanceof ApiFail ? err : fromPdfError(err);
    if (!f) throw err;
    deps.log.warn("ai result not saved", { status: f.status, code: f.code });
    return { ...out, saveError: f.body().error };
  }
}
