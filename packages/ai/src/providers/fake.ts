import type { Edition } from "@freedomscan/schema";
import { AiProviderError, type AiErrorKind } from "../errors.ts";
import type { AiProvider, CompletionRequest, CompletionResult, DataRegion } from "../types.ts";

export interface FakeProviderOptions {
  id?: string;
  name?: string;
  edition?: Edition;
  dataRegions?: DataRegion[];
  models?: { small: string; large: string };
  reply?: (req: CompletionRequest) => string;
  fail?: boolean | ((req: CompletionRequest) => boolean);
  /** Error kind used when `fail` applies (default "server", HTTP 503). */
  failKind?: AiErrorKind;
}

export interface FakeProvider extends AiProvider {
  /** Every request received, in order (for assertions). */
  readonly calls: CompletionRequest[];
}

/**
 * Default deterministic reply: cites the first document and page found in the prompt, so demos
 * and tests exercise the citation path without a model.
 */
function defaultReply(req: CompletionRequest): string {
  const last = req.messages[req.messages.length - 1]?.content ?? "";
  const doc = /<document id="([^"]+)"[^>]*>/.exec(last);
  if (doc) {
    const after = last.slice(doc.index);
    const page = /^\[p\.(\d+)\]$/m.exec(after);
    return `Deterministic answer from ${req.model}. [[doc:${doc[1]} p.${page ? page[1] : "1"}]]`;
  }
  return `Deterministic answer from ${req.model}.`;
}

/** Deterministic provider for tests, demos and self-host without keys. */
export function fakeProvider(opts: FakeProviderOptions = {}): FakeProvider {
  const id = opts.id ?? "fake";
  const calls: CompletionRequest[] = [];
  return {
    id,
    name: opts.name ?? "Fake (deterministic)",
    edition: opts.edition ?? "intl",
    models: opts.models ?? { small: "fake-small", large: "fake-large" },
    dataRegions: opts.dataRegions ?? ["us", "eu", "cn"],
    calls,
    async complete(req: CompletionRequest): Promise<CompletionResult> {
      calls.push(req);
      if (req.signal?.aborted) throw new AiProviderError(id, "aborted", "Request was cancelled");
      const shouldFail = typeof opts.fail === "function" ? opts.fail(req) : opts.fail === true;
      if (shouldFail) {
        const kind = opts.failKind ?? "server";
        throw new AiProviderError(id, kind, `${id}: simulated ${kind} failure`, { status: kind === "server" ? 503 : undefined });
      }
      const text = (opts.reply ?? defaultReply)(req);
      if (req.onText) {
        // In pieces, like a real stream, and with room for a cancel in between.
        for (let i = 0; i < text.length; i += 24) {
          await Promise.resolve();
          if (req.signal?.aborted) throw new AiProviderError(id, "aborted", "Request was cancelled");
          req.onText(text.slice(i, i + 24));
        }
      }
      return { text, model: req.model, provider: id, inputTokens: 0, outputTokens: 0, stopReason: "end_turn" };
    },
  };
}
