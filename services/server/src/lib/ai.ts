import * as ai from "@freedomscan/ai";
import type { AiProvider, AiResult, AiTask, QuotaStore } from "@freedomscan/ai";
import type { AiEstimate, Edition } from "@freedomscan/schema";
import type { ServerConfig } from "../config.ts";
import type { RegionPolicy } from "./regions.ts";

export interface AiRouterLike {
  estimate(task: AiTask, ctx: { accountId: string }): Promise<AiEstimate>;
  run(task: AiTask, ctx: { accountId: string; consentSensitive?: boolean; signal?: AbortSignal }): Promise<AiResult>;
}

/** Provider attempt log entry — metadata only (no prompt or document text). */
export interface AiAttempt {
  provider: string;
  ok: boolean;
  ms: number;
  error?: string;
  kind?: string;
  model?: string;
  tier?: string;
}

export interface AiRouterOptions {
  quota: QuotaStore;
  preferDataRegion?: "us" | "eu" | "cn";
  sensitivePolicy?: "ask" | "device_only";
  logger?: (attempt: AiAttempt) => void;
}

export interface AiLib {
  /**
   * Builds a router over the configured providers (fake provider when no keys are set). Keep one
   * router per process so provider cool-downs after failures carry across requests.
   */
  createRouter(opts: AiRouterOptions): AiRouterLike;
  readonly errors: {
    QuotaExceededError: typeof ai.QuotaExceededError;
    SensitiveConsentRequiredError: typeof ai.SensitiveConsentRequiredError;
    SensitiveDeviceOnlyError: typeof ai.SensitiveDeviceOnlyError;
    AllProvidersFailedError: typeof ai.AllProvidersFailedError;
    AiInputError: typeof ai.AiInputError;
    AiProviderError: typeof ai.AiProviderError;
  };
}

type KeyName = keyof ServerConfig["ai"]["keys"];
/** Regional entries of one company share its key ("openai-eu" → OPENAI_API_KEY). */
const keyName = (providerId: string) => providerId.replace(/-(?:us|eu|cn)$/, "") as KeyName;

function buildProviders(config: ServerConfig, policy: RegionPolicy): AiProvider[] {
  const edition: Edition = policy.edition;
  if (config.ai.forceFake) return [ai.fakeProvider({ edition })];
  const out: AiProvider[] = [];
  for (const entry of policy.ai.providers) {
    const apiKey = config.ai.keys[keyName(entry.id)];
    if (!apiKey) continue;
    const base = { apiKey, baseUrl: entry.baseUrl, models: entry.models };
    if (entry.kind === "anthropic") out.push(ai.anthropicProvider(base));
    else if (entry.kind === "openai") out.push(ai.openaiProvider(base));
    else if (entry.kind === "gemini") out.push(ai.geminiProvider(base));
    else out.push(ai.openaiCompatibleProvider({ ...base, id: entry.id, name: entry.name, edition, dataRegions: entry.dataRegions }));
  }
  if (out.length === 0) out.push(ai.fakeProvider({ edition }));
  return out;
}

export function createAiLib(config: ServerConfig, policy: RegionPolicy): AiLib {
  let providers: AiProvider[] | null = null;
  const getProviders = () => (providers ??= buildProviders(config, policy));
  return {
    createRouter({ quota, preferDataRegion, sensitivePolicy, logger }) {
      let router: ai.AiRouter | null = null;
      const make = () =>
        (router ??= new ai.AiRouter({
          edition: policy.edition,
          providers: getProviders(),
          order: config.ai.order.length ? config.ai.order : policy.ai.defaultOrder.length ? policy.ai.defaultOrder : undefined,
          quota,
          preferDataRegion,
          sensitivePolicy,
          logger: logger
            ? (e) => logger({ provider: e.provider, ok: e.ok, ms: e.ms, error: e.error, kind: e.kind, model: e.model, tier: e.tier })
            : undefined,
        }));
      return {
        estimate: async (task, ctx) => make().estimate(task, ctx),
        run: async (task, ctx) => make().run(task, ctx),
      };
    },
    errors: {
      QuotaExceededError: ai.QuotaExceededError,
      SensitiveConsentRequiredError: ai.SensitiveConsentRequiredError,
      SensitiveDeviceOnlyError: ai.SensitiveDeviceOnlyError,
      AllProvidersFailedError: ai.AllProvidersFailedError,
      AiInputError: ai.AiInputError,
      AiProviderError: ai.AiProviderError,
    },
  };
}
