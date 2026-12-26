import type { AiEstimate, Citation, Edition } from "@freedomscan/schema";
import { detectNotFound, parseCitationsDetailed } from "./citations.ts";
import {
  AiInputError,
  AiProviderError,
  AllProvidersFailedError,
  QuotaExceededError,
  SensitiveConsentRequiredError,
  SensitiveDeviceOnlyError,
  type AiErrorKind,
} from "./errors.ts";
import { buildPrompt, citesSources, mayBeNotFound } from "./prompts.ts";
import type { QuotaStore } from "./quota.ts";
import { selectRelevantPages, type PageSelectionOptions } from "./selection.ts";
import { billablePages, contentPages, hasPageInput, sensitiveDocumentIds, taskDocuments, tierFor } from "./tasks.ts";
import type { AiProvider, AiResult, AiTask, AiWarning, ChatMessage, CompletionResult, DataRegion, Tier } from "./types.ts";

export interface OnDeviceModel {
  /** e.g. "apple-foundation-models"; reported as `AiResult.model`. */
  readonly id?: string;
  canHandle(task: AiTask): boolean;
  run(task: AiTask): Promise<string>;
}

/** One provider attempt, for logs and the monthly cost check (§8.17 rule 6). */
export interface AiAttemptLog {
  provider: string;
  ok: boolean;
  ms: number;
  error?: string;
  kind?: AiErrorKind;
  model?: string;
  tier?: Tier;
}

export interface RouterOptions {
  edition: Edition;
  providers: AiProvider[];
  /** Provider ids in preference order (quality/price/speed/regulation, §8.17 rule 1). */
  order?: string[];
  quota: QuotaStore;
  onDevice?: OnDeviceModel;
  /** "device_only" = never send sensitive docs to cloud (user setting). */
  sensitivePolicy?: "ask" | "device_only";
  /** Prefer EU-processing providers (intl-eu accounts). */
  preferDataRegion?: DataRegion;
  logger?: (e: AiAttemptLog) => void;
  /** Use ONLY providers processing in `preferDataRegion` (default false = prefer, then fall back). */
  requireDataRegion?: boolean;
  /** Relevant-page selection limits for Q&A over large scopes. */
  selection?: PageSelectionOptions;
  /**
   * After a provider fails it is tried last for a while: `retryable` failures (429/5xx/timeouts)
   * for 30 s, configuration failures (bad key, billing, unknown model) for 5 min. It is still
   * tried as a last resort, so this never makes things worse — it only saves latency.
   */
  cooldownMs?: { retryable?: number; nonRetryable?: number };
  /** Clock for cooldowns and timings (tests). */
  now?: () => number;
}

export interface RunContext {
  accountId: string;
  consentSensitive?: boolean;
  signal?: AbortSignal;
  /** Do not use the on-device model (e.g. the user asked for the cloud model after an on-device failure). */
  skipOnDevice?: boolean;
}

export interface RouterEstimate extends AiEstimate {
  tier: Tier;
  /** Sensitive documents in scope while the user's setting is "on-device only" and the device can't do it. */
  deviceOnlyBlocked: boolean;
  sensitiveDocumentIds: string[];
}

/** Cloud tasks whose output can be long get more room; short-answer tasks less. */
function maxTokensFor(task: AiTask): number {
  switch (task.kind) {
    case "classify":
      return 4096;
    case "split_questions":
    case "suggest_organization":
      return 8192;
    default:
      return 16_000;
  }
}

/** Failures that say nothing about the provider's health. */
const REQUEST_FAULTS: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>(["refusal", "bad_request", "aborted", "no_images", "too_long"]);

const NOT_FOUND_FALLBACK_TEXT = "The selected documents don't contain this information.";

function asProviderError(provider: string, e: unknown): AiProviderError {
  if (e instanceof AiProviderError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  return new AiProviderError(provider, "server", `${provider}: ${msg}`, { cause: e });
}

export class AiRouter {
  private readonly opts: RouterOptions;
  private readonly health = new Map<string, number>();
  private readonly now: () => number;

  constructor(opts: RouterOptions) {
    this.opts = opts;
    this.now = opts.now ?? Date.now;
  }

  /** Relevant-page selection + blank-page removal: exactly what would be sent and billed. */
  prepare<T extends AiTask>(task: T): T {
    return selectRelevantPages(task, this.opts.selection);
  }

  /** Providers in the order they would be tried right now (edition, preference, data region, health). */
  providerOrder(): AiProvider[] {
    const order = this.opts.order ?? [];
    const rank = (p: AiProvider) => {
      const i = order.indexOf(p.id);
      return i === -1 ? order.length : i;
    };
    let list = this.opts.providers
      .filter((p) => p.edition === this.opts.edition)
      .map((p, i) => ({ p, i }))
      .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
      .map((x) => x.p);
    const region = this.opts.preferDataRegion;
    if (region) {
      const inRegion = list.filter((p) => p.dataRegions.includes(region));
      list = this.opts.requireDataRegion ? inRegion : [...inRegion, ...list.filter((p) => !p.dataRegions.includes(region))];
    }
    const now = this.now();
    const until = (p: AiProvider) => this.health.get(p.id) ?? 0;
    const healthy = list.filter((p) => until(p) <= now);
    const cooling = list.filter((p) => until(p) > now).sort((a, b) => until(a) - until(b));
    return [...healthy, ...cooling];
  }

  /** The providers currently in use, for the privacy page (§8.17 rule 3). */
  activeProviders(): { id: string; name: string; dataRegions: DataRegion[] }[] {
    return this.providerOrder().map((p) => ({ id: p.id, name: p.name, dataRegions: [...p.dataRegions] }));
  }

  /** "This will use 12 pages, 38 left this month" — always shown before running (§8.3). */
  async estimate(task: AiTask, ctx: { accountId: string; skipOnDevice?: boolean }): Promise<RouterEstimate> {
    const prepared = this.prepare(task);
    const onDevicePossible = !!this.opts.onDevice && this.opts.onDevice.canHandle(prepared);
    const useOnDevice = onDevicePossible && !ctx.skipOnDevice;
    const empty = hasPageInput(prepared) && contentPages(prepared) === 0;
    const sensitiveIds = sensitiveDocumentIds(prepared);
    const goesToCloud = !useOnDevice && !empty;
    const sensitiveToCloud = goesToCloud && sensitiveIds.length > 0;
    const deviceOnlyBlocked = sensitiveToCloud && this.opts.sensitivePolicy === "device_only";
    return {
      pages: goesToCloud ? billablePages(prepared) : 0,
      remainingThisMonth: await this.opts.quota.remaining(ctx.accountId),
      needsSensitiveConsent: sensitiveToCloud && !deviceOnlyBlocked,
      onDevicePossible,
      tier: useOnDevice ? "on_device" : tierFor(prepared),
      deviceOnlyBlocked,
      sensitiveDocumentIds: sensitiveIds,
    };
  }

  /** Consent gate → on-device → tier → provider with fallback → meter → citations. */
  async run(task: AiTask, ctx: RunContext): Promise<AiResult> {
    if (ctx.signal?.aborted) throw new AiProviderError("router", "aborted", "Request was cancelled");
    const prepared = this.prepare(task);
    const onDevice = this.opts.onDevice;
    const useOnDevice = !ctx.skipOnDevice && !!onDevice && onDevice.canHandle(prepared);

    // 1. Sensitive documents (§8.17, §14.5): ask before cloud AI, or device only.
    const sensitiveIds = sensitiveDocumentIds(prepared);
    if (sensitiveIds.length > 0 && !useOnDevice) {
      if (this.opts.sensitivePolicy === "device_only") throw new SensitiveDeviceOnlyError(sensitiveIds);
      if (!ctx.consentSensitive) throw new SensitiveConsentRequiredError(sensitiveIds);
    }

    // 2. Nothing to read: say "not found" honestly instead of asking a model (and bill nothing).
    if (hasPageInput(prepared) && contentPages(prepared) === 0) {
      if (prepared.kind === "ask" || prepared.kind === "explain") {
        return {
          text: NOT_FOUND_FALLBACK_TEXT,
          citations: [],
          notFound: true,
          pagesUsed: 0,
          provider: "none",
          model: "none",
          tier: tierFor(prepared),
          aiGenerated: true,
          documentsUsed: [],
        };
      }
      throw new AiInputError("The selected document has no text to process");
    }

    // 3. On-device model: free, no quota (§8.17 table).
    if (useOnDevice) {
      const text = await onDevice!.run(prepared);
      return this.finish(prepared, { text }, { provider: "on_device", model: onDevice!.id ?? "on_device", tier: "on_device", pagesUsed: 0 });
    }

    // 4. Quota BEFORE calling (§8.3).
    const tier = tierFor(prepared) as Exclude<Tier, "on_device">;
    const pages = billablePages(prepared);
    const remaining = await this.opts.quota.remaining(ctx.accountId);
    if (remaining !== null && remaining < pages) throw new QuotaExceededError(pages, remaining);

    // 5. Providers with fallback, then meter AFTER success.
    const prompt = buildPrompt(prepared);
    const res = await this.complete(tier, prompt, maxTokensFor(prepared), ctx.signal);
    await this.opts.quota.consume(ctx.accountId, pages);
    return this.finish(prepared, res, { provider: res.provider, model: res.model, tier, pagesUsed: pages });
  }

  private async complete(
    tier: "small" | "large",
    prompt: { system: string; messages: ChatMessage[] },
    maxTokens: number,
    signal: AbortSignal | undefined,
  ): Promise<CompletionResult> {
    const providers = this.providerOrder();
    if (providers.length === 0) throw new AllProvidersFailedError([]);
    const attempts: { provider: string; error: string }[] = [];
    for (const p of providers) {
      if (signal?.aborted) throw new AiProviderError(p.id, "aborted", "Request was cancelled");
      const model = p.models[tier];
      const t0 = this.now();
      try {
        const res = await p.complete({
          model,
          system: prompt.system,
          messages: prompt.messages,
          maxTokens,
          signal,
          // Small-tier work (classification, splitting, short summaries) needs little reasoning.
          effort: tier === "small" ? "low" : undefined,
        });
        this.health.delete(p.id);
        this.log({ provider: p.id, ok: true, ms: this.now() - t0, model: res.model, tier });
        return res;
      } catch (e) {
        const err = asProviderError(p.id, e);
        this.log({ provider: p.id, ok: false, ms: this.now() - t0, error: err.message, kind: err.kind, model, tier });
        if (err.kind === "aborted" || signal?.aborted) throw err;
        this.cooldown(p.id, err);
        attempts.push({ provider: p.id, error: err.message });
      }
    }
    throw new AllProvidersFailedError(attempts);
  }

  private cooldown(id: string, err: AiProviderError): void {
    if (REQUEST_FAULTS.has(err.kind)) return;
    const base = err.retryable ? (this.opts.cooldownMs?.retryable ?? 30_000) : (this.opts.cooldownMs?.nonRetryable ?? 300_000);
    // At most ten minutes: a server that says "tomorrow" may have been given new credit by then.
    this.health.set(id, this.now() + Math.max(base, Math.min(err.retryAfterMs ?? 0, 600_000)));
  }

  private log(e: AiAttemptLog): void {
    try {
      this.opts.logger?.(e);
    } catch {
      /* a broken logger must not break answers */
    }
  }

  private finish(
    task: AiTask,
    completion: { text: string; truncated?: boolean },
    meta: { provider: string; model: string; tier: Tier; pagesUsed: number },
  ): AiResult {
    let text = completion.text.trim();
    let notFound = false;
    let citations: Citation[] = [];
    const warnings: AiWarning[] = [];
    if (mayBeNotFound(task)) {
      const nf = detectNotFound(text);
      notFound = nf.notFound;
      text = nf.text;
    }
    if (citesSources(task)) {
      const parsed = parseCitationsDetailed(text, taskDocuments(task));
      text = parsed.text;
      citations = parsed.citations;
      if (parsed.dropped > 0) warnings.push("citations_dropped");
      if (!notFound && citations.length === 0 && (task.kind === "ask" || task.kind === "explain")) warnings.push("no_citations");
    }
    if (notFound && !text) text = NOT_FOUND_FALLBACK_TEXT;
    if (completion.truncated) warnings.push("truncated");

    const used = new Map<string, Set<number>>();
    for (const d of taskDocuments(task)) {
      const s = used.get(d.id) ?? new Set<number>();
      for (const p of d.pages) s.add(p.page);
      used.set(d.id, s);
    }
    const result: AiResult = {
      text,
      citations,
      notFound,
      pagesUsed: meta.pagesUsed,
      provider: meta.provider,
      model: meta.model,
      tier: meta.tier,
      aiGenerated: true,
    };
    if (warnings.length > 0) result.warnings = warnings;
    if (used.size > 0) result.documentsUsed = [...used].map(([id, pages]) => ({ id, pages: [...pages].sort((a, b) => a - b) }));
    return result;
  }
}
