import * as ai from "@freedomscan/ai";
import type { AiProvider, AiResult, AiTask, QuotaStore } from "@freedomscan/ai";
import type { AiEstimate, Edition } from "@freedomscan/schema";
import type { ServerConfig } from "../config.ts";
import type { RegionPolicy } from "./regions.ts";
import { probe, requireLib } from "./adapt.ts";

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
  available(): Promise<boolean>;
  /**
   * Builds a router over the configured providers (fake provider when no keys are set). Keep one
   * router per process so provider cool-downs after failures carry across requests.
   */
  createRouter(opts: AiRouterOptions): AiRouterLike;
  providerNames(): string[];
  readonly errors: {
    QuotaExceededError: typeof ai.QuotaExceededError;
    SensitiveConsentRequiredError: typeof ai.SensitiveConsentRequiredError;
    SensitiveDeviceOnlyError: typeof ai.SensitiveDeviceOnlyError;
    AllProvidersFailedError: typeof ai.AllProvidersFailedError;
    AiInputError: typeof ai.AiInputError;
    AiProviderError: typeof ai.AiProviderError;
  };
}

const KEY_FOR: Record<string, keyof ServerConfig["ai"]["keys"]> = {
  anthropic: "anthropic",
  claude: "anthropic",
  openai: "openai",
  gemini: "gemini",
  google: "gemini",
  deepseek: "deepseek",
  qwen: "qwen",
  dashscope: "qwen",
  doubao: "doubao",
  ark: "doubao",
  kimi: "kimi",
  moonshot: "kimi",
};

function buildProviders(config: ServerConfig, policy: RegionPolicy): AiProvider[] {
  const edition: Edition = policy.edition;
  if (config.ai.forceFake) return [ai.fakeProvider({ edition })];
  const out: AiProvider[] = [];
  for (const entry of policy.ai.providers) {
    const keyName = KEY_FOR[entry.id.toLowerCase()] ?? KEY_FOR[entry.kind];
    const apiKey = keyName ? config.ai.keys[keyName] : undefined;
    if (!apiKey) continue;
    const base = { apiKey, baseUrl: entry.baseUrl, models: entry.models };
    if (entry.kind === "anthropic") out.push(ai.anthropicProvider(base));
    else if (entry.kind === "openai") out.push(ai.openaiProvider(base));
    else if (entry.kind === "gemini") out.push(ai.geminiProvider(base));
    else out.push(ai.openaiCompatibleProvider({ ...base, id: entry.id, name: entry.name, edition, dataRegions: entry.dataRegions }));
  }
  // Region profile not available yet (fallback policy): intl can still use the documented defaults.
  if (out.length === 0 && edition === "intl") {
    if (config.ai.keys.anthropic) out.push(ai.anthropicProvider({ apiKey: config.ai.keys.anthropic }));
    if (config.ai.keys.openai) out.push(ai.openaiProvider({ apiKey: config.ai.keys.openai }));
    if (config.ai.keys.gemini) out.push(ai.geminiProvider({ apiKey: config.ai.keys.gemini }));
  }
  if (out.length === 0) out.push(ai.fakeProvider({ edition }));
  return out;
}

export function createAiLib(config: ServerConfig, policy: RegionPolicy): AiLib {
  let providers: AiProvider[] | null = null;
  const getProviders = () => (providers ??= buildProviders(config, policy));
  let avail: Promise<boolean> | null = null;
  return {
    available: () => (avail ??= probe(() => ai.fakeProvider({ edition: policy.edition }))),
    providerNames: () => {
      try {
        return getProviders().map((p) => p.name);
      } catch {
        return [];
      }
    },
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
        estimate: (task, ctx) => requireLib("ai.AiRouter.estimate", () => make().estimate(task, ctx)),
        run: (task, ctx) => requireLib("ai.AiRouter.run", () => make().run(task, ctx)),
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
