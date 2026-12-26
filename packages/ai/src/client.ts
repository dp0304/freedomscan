import type { Edition, Locale } from "@freedomscan/schema";
import type { z } from "zod";
import type {
  AiClient,
  AiClientOptions,
  AiFeatureFlags,
  AiInputs,
  AiMeta,
  AiOutputs,
  AiOutputWarning,
  AiTaskName,
  LocalText,
  ProcessedIn,
  SendPreview,
  TaskOptions,
  WithMeta,
} from "./client-types.ts";
import { contextOf, pickModel, providerFor, resolveConnection, runsElsewhere, type ResolvedConnection } from "./connection.ts";
import { privacyOf, type Privacy } from "./consent.ts";
import { AiProviderError, FeatureDisabledError, SensitiveConsentRequiredError, SensitiveDeviceOnlyError, type AiErrorKind } from "./errors.ts";
import { explainError } from "./explain.ts";
import { readFormula } from "./features/formula.ts";
import { coedit, proofread } from "./features/proof.ts";
import { ask, suggestName, summarize } from "./features/read.ts";
import { grade, practice, solve } from "./features/study.ts";
import { explainTampering } from "./features/tamper.ts";
import { translate } from "./features/translate.ts";
import type { JsonCall, SendPlan, Task, TaskContext, TaskRun, TextCall } from "./features/types.ts";
import { beautify, polish } from "./features/write.ts";
import { fitTo, readJson, shapeOf, speaksOf } from "./json.ts";
import { promptLang } from "./prompt-text.ts";
import { pause } from "./providers/anthropic.ts";
import { fill, NOTICE, say } from "./texts.ts";
import type { AiProvider, ChatMessage, CompletionRequest, CompletionResult } from "./types.ts";

/**
 * The user's own key or own model, called from the phone or the browser: one place that asks for
 * consent, streams, retries, reads the answers and says what was sent where. What each task asks for
 * and makes of the answer is in `features/`.
 */

export const TASKS: { readonly [K in AiTaskName]: Task<K> } = { translate, solve, practice, grade, proofread, polish, coedit, beautify, summarize, ask, explainTampering, suggestName, readFormula };

/** Solving and marking homework is regulated in mainland China: that edition leaves both out. */
export function aiFeatures(edition: Edition = "intl"): AiFeatureFlags {
  return { solve: edition !== "cn", grade: edition !== "cn" };
}

/** Hints without the answer are help with learning, not a finished answer: they are always possible. */
export function assertFeature<K extends AiTaskName>(name: K, input: AiInputs[K], features: AiFeatureFlags): void {
  if (name === "grade" && !features.grade) throw new FeatureDisabledError(name);
  if (name === "solve" && !features.solve && (input as AiInputs["solve"]).detail !== "hints") throw new FeatureDisabledError(name);
}

const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_PARTIAL_MS = 80;
const PARALLEL = 3;
/** Room for a long answer and the thinking before it; models with a small window get half of it. */
const MAX_OUTPUT = 16_000;
/** So many parts may fail for different reasons before the rest is given up. */
const MAX_FAILURES = 3;

/** After one of these the next part would fail the same way. */
const HOPELESS: ReadonlySet<AiErrorKind> = new Set<AiErrorKind>(["auth", "billing", "region", "bad_address", "not_found", "no_images", "network", "rate_limit", "overloaded", "aborted"]);

/** How long to wait before the same call again; null = it is no use. */
function retryDelay(e: unknown, attempt: number, local: boolean): number | null {
  if (!(e instanceof AiProviderError) || attempt > (e.kind === "rate_limit" ? 3 : 2)) return null;
  switch (e.kind) {
    case "rate_limit":
      // "Try again in an hour" is for the user to read, not for us to wait. Most limits are per
      // minute; when nothing is said, 3 + 12 + 27 seconds get past that.
      return e.retryAfterMs === undefined ? attempt * attempt * 3000 : e.retryAfterMs <= 30_000 ? e.retryAfterMs : null;
    case "overloaded":
    case "server":
      return e.retryAfterMs !== undefined && e.retryAfterMs <= 20_000 ? e.retryAfterMs : attempt * 1500;
    case "network":
      // A computer at home that does not answer is switched off.
      return local || attempt > 1 ? null : 800;
    default:
      return null;
  }
}

const AGAIN: LocalText = {
  en: "That was not usable. Answer again with only the JSON object in the form given above, complete, with nothing before or after it.",
  "zh-Hant": "這個回答無法使用。請重新回答：只輸出上面格式的完整 JSON 物件，前後不要有其他文字。",
  "zh-Hans": "这个回答无法使用。请重新回答：只输出上面格式的完整 JSON 对象，前后不要有其他文字。",
};

/** Open models write their thoughts into the answer. */
function withoutThoughts(text: string): string {
  const end = text.lastIndexOf("</think>");
  if (end >= 0) return text.slice(end + 8).trimStart();
  return /^\s*<think>/.test(text) ? "" : text;
}

/** An answer that was cut off: its last list item may be half a truth ("NT$1,2"). */
function withoutTail<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const lists = Object.entries(value).filter(([, v]) => Array.isArray(v) && v.length > 0);
  const last = lists[lists.length - 1];
  return last ? { ...value, [last[0]]: (last[1] as unknown[]).slice(0, -1) } : value;
}

interface Prepared {
  r: ResolvedConnection;
  context: TaskContext;
  plan: SendPlan;
  privacy: Privacy;
  /** It leaves the user's own network. */
  leaves: boolean;
}

export function createAiClient(options: AiClientOptions): AiClient {
  const features: AiFeatureFlags = { ...aiFeatures(options.edition), ...options.features };
  const policy = options.sensitivePolicy ?? "ask";
  let resolved: ResolvedConnection | undefined;
  let adapter: AiProvider | undefined;
  const connection = (): ResolvedConnection => (resolved ??= resolveConnection(options.connection));
  // Kept for the life of the client: it remembers what the server accepts.
  const provider = (): AiProvider => (adapter ??= options.provider ?? providerFor(connection(), { fetch: options.fetch, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, edition: options.edition }));

  function prepare<K extends AiTaskName>(name: K, input: AiInputs[K], locale: Locale, quality: "fast" | "best" | undefined, blind = false): Prepared {
    const task = TASKS[name] as Task<K>;
    const r = connection();
    const wanted = !blind && !!(input as { images?: unknown[] }).images?.length;
    const want = { quality: quality ?? task.quality(input), images: wanted };
    let pictures = wanted;
    let model: string;
    try {
      model = pickModel(r, want);
    } catch (e) {
      if (!wanted || !withoutPictures(e, name, input)) throw e;
      pictures = false;
      model = pickModel(r, { ...want, images: false });
    }
    const context: TaskContext = { locale, model, context: contextOf(r, model), local: r.local, solving: features.solve, pictures };
    const plan = task.plan(input, context);
    return { r, context, plan, privacy: privacyOf(name, input, plan.text, plan.documentIds), leaves: !r.local || runsElsewhere(r, model) };
  }

  /** The model cannot see, and the recognised text is enough to go on. */
  function withoutPictures<K extends AiTaskName>(e: unknown, name: K, input: AiInputs[K]): boolean {
    return e instanceof AiProviderError && e.kind === "no_images" && !!(TASKS[name] as Task<K>).withoutPictures?.(input);
  }

  function preview<K extends AiTaskName>(name: K, input: AiInputs[K], o: { quality?: "fast" | "best"; locale?: Locale } = {}): SendPreview {
    const locale = o.locale ?? options.locale ?? "en";
    const task = TASKS[name] as Task<K>;
    const out: SendPreview = { provider: "", host: "", processedIn: "unknown", local: false, encrypted: true, model: "", images: 0, characters: 0, calls: 0, offline: false, sensitive: false, personalData: [], needsConsent: false, text: "" };
    try {
      assertFeature(name, input, features);
      task.check(input);
      if (task.offline?.(input, { locale })) return { ...out, processedIn: "own", local: true, offline: true, text: say(locale, WORDS.nothing) };
      const r = connection();
      Object.assign(out, { provider: say(locale, r.preset.name), host: r.host, processedIn: r.processedIn, local: r.local, encrypted: r.encrypted });
      const p = prepare(name, input, locale, o.quality);
      const elsewhere = r.local && p.leaves;
      Object.assign(out, {
        model: p.context.model,
        images: p.plan.images.length,
        characters: p.plan.text.length,
        calls: p.plan.calls,
        sensitive: p.privacy.sensitive,
        personalData: p.privacy.personalData,
        needsConsent: p.privacy.sensitive && p.leaves && policy === "ask",
        ...(elsewhere ? { local: false, processedIn: "unknown" as const } : {}),
      });
      out.text = describe(out, r, locale);
      if (p.privacy.sensitive && policy === "device_only") throw new SensitiveDeviceOnlyError(p.privacy.documentIds);
      provider();
    } catch (e) {
      out.blocked = explainError(e, locale);
    }
    return out;
  }

  async function run<K extends AiTaskName>(name: K, input: AiInputs[K], o: TaskOptions<AiOutputs[K]> = {}): Promise<WithMeta<AiOutputs[K]>> {
    const locale = o.locale ?? options.locale ?? "en";
    const task = TASKS[name] as Task<K>;
    assertFeature(name, input, features);
    task.check(input);
    const rules = task.offline?.(input, { locale });
    if (rules) return { ...rules, meta: { aiGenerated: false, notice: "", provider: "none", model: "none", usage: { calls: 0 }, warnings: [] } };
    const p = prepare(name, input, locale, o.quality);
    if (p.privacy.sensitive && policy === "device_only") throw new SensitiveDeviceOnlyError(p.privacy.documentIds);
    if (p.privacy.sensitive && p.leaves && !o.consentSensitive) throw new SensitiveConsentRequiredError(p.privacy.documentIds);
    try {
      return await execute(task, input, p, o);
    } catch (e) {
      // Only the server knew that this model is blind.
      if (!p.context.pictures || !withoutPictures(e, name, input)) throw e;
      return execute(task, input, prepare(name, input, locale, o.quality, true), o);
    }
  }

  async function execute<K extends AiTaskName>(task: Task<K>, input: AiInputs[K], p: Prepared, o: TaskOptions<AiOutputs[K]>): Promise<WithMeta<AiOutputs[K]>> {
    const { r, context } = p;
    const { locale, model } = context;
    const service = provider();
    const every = options.partialMs ?? DEFAULT_PARTIAL_MS;
    const warnings = new Set<AiOutputWarning>();
    const usage: AiMeta["usage"] = { calls: 0 };
    let thrown: { error: unknown } | undefined;
    let lastPartial = 0;
    /** Calls back to the screen. A mistake there ends the task as itself, not as a "network error". */
    const tell = (callback: () => void): void => {
      if (o.signal?.aborted || thrown) return;
      try {
        callback();
      } catch (error) {
        thrown = { error };
        throw error;
      }
    };
    const cancelled = (): AiProviderError => new AiProviderError(service.id, "aborted", "Request was cancelled");
    const check = (): void => {
      if (o.signal?.aborted) throw cancelled();
    };

    async function request(req: Omit<CompletionRequest, "model" | "signal" | "onText">, soFar?: (text: string) => void): Promise<CompletionResult> {
      for (let attempt = 1; ; attempt++) {
        check();
        let text = "";
        usage.calls++;
        try {
          const result = await service.complete({
            ...req,
            maxTokens: req.maxTokens ?? Math.min(MAX_OUTPUT, Math.floor(context.context / 2)),
            model,
            signal: o.signal,
            // Always streamed: a connection on which something arrives is not cut, and "nothing for 90 s" means something.
            onText(piece) {
              text += piece;
              const now = Date.now();
              if (!soFar || !o.onPartial || now - lastPartial < every) return;
              lastPartial = now;
              soFar(text);
            },
          });
          if (result.inputTokens !== undefined) usage.inputTokens = (usage.inputTokens ?? 0) + result.inputTokens;
          if (result.outputTokens !== undefined) usage.outputTokens = (usage.outputTokens ?? 0) + result.outputTokens;
          if (result.truncated) warnings.add("truncated");
          return result;
        } catch (e) {
          if (thrown) throw thrown.error;
          check();
          const wait = retryDelay(e, attempt, r.local);
          if (wait === null) throw e;
          await pause(wait, o.signal);
        }
      }
    }

    async function json<S extends z.ZodType>(call: JsonCall<S>): Promise<z.infer<S>> {
      const shape = shapeOf(call.schema);
      const parse = (text: string): { value: z.infer<S>; complete: boolean } | undefined => {
        const loose = readJson(text);
        const fitted = loose && speaksOf(shape, loose.value) ? call.schema.safeParse(fitTo(shape, loose.value)) : undefined;
        return fitted?.success ? { value: fitted.data, complete: loose!.complete } : undefined;
      };
      const messages: ChatMessage[] = [{ role: "user", content: call.user, ...(call.images?.length ? { images: call.images.map(({ mime, base64 }) => ({ mime, base64 })) } : {}) }];
      for (let round = 1; ; round++) {
        const result = await request({ system: call.system, messages, json: { name: call.name, schema: shape }, effort: call.effort, maxTokens: call.maxTokens }, (text) => {
          const so = parse(text);
          if (so) call.onPartial?.(so.value, so.complete);
        });
        const answer = parse(result.text);
        const usable = !!answer && (!call.valid || call.valid(answer.value));
        if (usable && answer.complete) return answer.value;
        // Cut off by its limit, or never closed even when asked again: what is there is worth more than nothing.
        if (usable && (result.truncated || round === 2)) {
          if (!result.truncated) warnings.add("incomplete");
          return withoutTail(answer.value);
        }
        if (round === 2) throw new AiProviderError(service.id, "invalid_response", `${service.id}: the answer has not the form asked for`, { detail: result.text.trim().slice(0, 200) });
        messages.push({ role: "assistant", content: result.text.trim().slice(0, 1500) || "{}" }, { role: "user", content: AGAIN[promptLang(locale)] });
      }
    }

    async function text(call: TextCall): Promise<string> {
      const messages: ChatMessage[] = (call.history ?? []).flatMap((h): ChatMessage[] => [
        { role: "user", content: h.question },
        { role: "assistant", content: h.answer },
      ]);
      messages.push({ role: "user", content: call.user });
      const result = await request({ system: call.system, messages, effort: call.effort, maxTokens: call.maxTokens }, (soFar) => {
        const visible = withoutThoughts(soFar);
        if (visible) call.onPartial?.(visible);
      });
      const answer = withoutThoughts(result.text).trim();
      if (!answer) throw new AiProviderError(service.id, "invalid_response", `${service.id}: empty answer`);
      return answer;
    }

    async function each<T, R>(parts: readonly T[], fn: (part: T, index: number) => Promise<R>): Promise<(R | undefined)[]> {
      const results: (R | undefined)[] = parts.map(() => undefined);
      let next = 0;
      let done = 0;
      let failure: { error: unknown } | undefined;
      let failures = 0;
      let hopeless = false;
      const worker = async (): Promise<void> => {
        while (next < parts.length && !hopeless) {
          const i = next++;
          try {
            results[i] = await fn(parts[i]!, i);
            done++;
          } catch (error) {
            failure ??= { error };
            if (!(error instanceof AiProviderError) || HOPELESS.has(error.kind) || ++failures >= MAX_FAILURES) hopeless = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(r.local ? 1 : PARALLEL, parts.length) }, worker));
      check();
      if (thrown) throw thrown.error;
      // What is done stays: twenty pages out of thirty are better than an error message.
      if (failure && done === 0) throw failure.error;
      if (failure) warnings.add("incomplete");
      return results;
    }

    const hands: TaskRun<AiOutputs[K]> = {
      ...context,
      json,
      text,
      each,
      emit: (partial) => tell(() => o.onPartial?.(partial)),
      progress: (done, total) => tell(() => o.onProgress?.(done, total)),
      warn: (w) => void warnings.add(w),
      stopped: () => !!o.signal?.aborted,
    };
    const result = await task.run(input, hands);
    check();
    if (thrown) throw (thrown as { error: unknown }).error;
    return { ...result, meta: { aiGenerated: true, notice: NOTICE[locale], provider: say(locale, r.preset.name), model, usage, warnings: [...warnings] } };
  }

  return {
    connection: options.connection,
    features,
    run,
    preview,
    translate: (input, o) => run("translate", input, o),
    solve: (input, o) => run("solve", input, o),
    practice: (input, o) => run("practice", input, o),
    grade: (input, o) => run("grade", input, o),
    proofread: (input, o) => run("proofread", input, o),
    polish: (input, o) => run("polish", input, o),
    coedit: (input, o) => run("coedit", input, o),
    beautify: (input, o) => run("beautify", input, o),
    summarize: (input, o) => run("summarize", input, o),
    ask: (input, o) => run("ask", input, o),
    explainTampering: (input, o) => run("explainTampering", input, o),
    suggestName: (input, o) => run("suggestName", input, o),
    readFormula: (input, o) => run("readFormula", input, o),
  };
}

// ---------------------------------------------------------------------------------------------
// What is sent, in words
// ---------------------------------------------------------------------------------------------

const t = (en: string, hant: string, hans: string): LocalText => ({ en, "zh-Hant": hant, "zh-Hans": hans });

const WORDS = {
  nothing: t("Done on this device. Nothing is sent.", "在這台裝置上完成，不會送出任何內容。", "在本设备上完成，不会发送任何内容。"),
  characters: t("{n} characters of text", " {n} 個字", " {n} 个字"),
  pictures: t("{n} pictures", " {n} 張圖片", " {n} 张图片"),
  picture: t("one picture", " 1 張圖片", " 1 张图片"),
  and: t(" and ", "和", "和"),
  to: t("{what} will be sent to {p} ({host}){place}{calls}.", "將{what}送到 {p}（{host}）{place}{calls}。", "将{what}发送到 {p}（{host}）{place}{calls}。"),
  own: t("{what} will be sent to your own computer ({host}) and stay in your network.", "將{what}送到你自己的電腦（{host}），不會離開你的網路。", "将{what}发送到你自己的电脑（{host}），不会离开你的网络。"),
  calls: t(", in {n} requests", "，分 {n} 次送出", "，分 {n} 次发送"),
  plain: t(" The connection is not encrypted: use it only in a network you trust.", "連線沒有加密，請只在信任的網路使用。", "连接没有加密，请只在信任的网络使用。"),
  trains: t(" On its free plan, what you send may be used to improve its products.", "使用免費方案時，送出的內容可能被用來改進它的產品。", "使用免费方案时，发送的内容可能被用来改进它的产品。"),
  cloud: t(" This model runs in the cloud of its maker, not on your computer.", "這個模型在開發者的雲端執行，不在你的電腦上。", "这个模型在开发者的云端运行，不在你的电脑上。"),
} as const;

const PLACES: Partial<Record<ProcessedIn, LocalText>> = {
  us: t(", processed in the USA", "，在美國處理", "，在美国处理"),
  eu: t(", processed in the EU", "，在歐盟處理", "，在欧盟处理"),
  cn: t(", processed in mainland China", "，在中國大陸處理", "，在中国大陆处理"),
  sg: t(", processed in Singapore", "，在新加坡處理", "，在新加坡处理"),
  various: t(", processed in various countries", "，在不同國家處理", "，在不同国家处理"),
};

function describe(p: SendPreview, r: ResolvedConnection, locale: Locale): string {
  const n = (x: number): string => String(x).replace(/\B(?=(\d{3})+$)/g, ",");
  const what = [p.characters > 0 && fill(say(locale, WORDS.characters), { n: n(p.characters) }), p.images > 0 && fill(say(locale, p.images === 1 ? WORDS.picture : WORDS.pictures), { n: p.images })].filter((x): x is string => !!x).join(say(locale, WORDS.and));
  const place = PLACES[p.processedIn];
  const main = fill(say(locale, p.local ? WORDS.own : WORDS.to), {
    what,
    p: p.provider,
    host: p.host,
    place: place ? say(locale, place) : "",
    calls: p.calls > 1 ? fill(say(locale, WORDS.calls), { n: p.calls }) : "",
  });
  const more = [r.local && !p.local && WORDS.cloud, !p.encrypted && WORDS.plain, r.preset.freeTierTrains && WORDS.trains].filter((x): x is LocalText => !!x);
  const all = main + more.map((m) => say(locale, m)).join("");
  return all.charAt(0).toUpperCase() + all.slice(1);
}
