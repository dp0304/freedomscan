import type { Hono } from "hono";
import { z } from "zod";
import { Locale } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { HOUR, MINUTE } from "../http/rate-limit.ts";
import { Id, jsonBody, requireAuth, type AppEnv, type Ctx } from "../http/util.ts";
import { askAi, estimateAi, runAiTask } from "../services/ai.ts";
import { userAuthor } from "./library.ts";

const TaskKind = z.enum([
  "ask",
  "summarize",
  "translate",
  "outline",
  "explain",
  "compare",
  "table_extract",
  "hq_convert",
  "split_questions",
  "suggest_organization",
  "draft_reply",
]);
const Scope = z.object({ kind: z.enum(["document", "folder", "library"]), id: Id.optional() });
const Language = z.string().trim().min(2).max(40);

/** Built-in AI (§8.17). Usage is billed in pages; prompts and answers are never logged. */
export function aiRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  const limit = (c: Ctx) => {
    deps.limiter.enforce(`ai:min:${c.var.auth.account.id}`, 20, MINUTE);
    deps.limiter.enforce(`ai:hour:${c.var.auth.account.id}`, 300, HOUR);
  };

  app.post("/v1/ai/estimate", auth, async (c) => {
    const body = await jsonBody(c, z.object({ task: TaskKind, scope: Scope, targetLanguage: Language.optional(), otherDocumentId: Id.optional() }));
    return c.json(await estimateAi(deps, c.var.auth.account, body));
  });

  app.post("/v1/ai/ask", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({ scope: Scope, question: z.string().trim().min(1).max(2000), consentSensitive: z.boolean().optional(), locale: Locale.optional() }),
    );
    limit(c);
    return c.json(await askAi(deps, c.var.auth.account, body, c.req.raw.signal));
  });

  app.post("/v1/ai/tasks", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        task: TaskKind.exclude(["ask"]),
        scope: Scope,
        targetLanguage: Language.optional(),
        consentSensitive: z.boolean().optional(),
        saveAsDocument: z.boolean().optional(),
        question: z.string().trim().max(2000).optional(),
        otherDocumentId: Id.optional(),
        target: z.enum(["docx", "xlsx", "markdown"]).optional(),
        instructions: z.string().trim().max(2000).optional(),
        length: z.enum(["short", "long"]).optional(),
        locale: Locale.optional(),
      }),
    );
    limit(c);
    return c.json(await runAiTask(deps, c.var.auth.account, userAuthor(c), body, c.req.raw.signal));
  });
}
