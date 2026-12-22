import { MCP_TOOL_INPUTS, PLAN_LIMITS, type AuditEvent, type McpToolName } from "@freedomscan/schema";
import type { z } from "zod";
import {
  applyEdit,
  createPacket,
  createShareLink,
  fillForm,
  getDocument,
  listFolders,
  listReminders,
  proposeEdit,
  saveDocument,
  searchDocuments,
  SETTINGS_HINT,
  ToolError,
  type Env,
  type Outcome,
} from "./handlers.ts";
import { AccessResolver, grantExpired } from "./permissions.ts";
import { isToolName } from "./tool-defs.ts";
import type { FreedomscanMcpOptions, McpContext, ToolCallResult } from "./types.ts";

/**
 * The transport-independent core (§8.18, App. F): every MCP tool call goes through `callTool`.
 *
 *   1. connection checks — revoked client, grant/client mismatch, expired grant → denied
 *   2. rate limit (counts every call that gets this far, valid or not)   → rate_limited
 *   3. unknown tool (there is no delete tool)                            → denied
 *   4. argument validation against MCP_TOOL_INPUTS                      → error
 *   5. permission checks + the tool itself (handlers.ts)                → ok | denied | error
 *   6. one audit event per call, whatever the outcome, with ids only — never document content
 *
 * Errors are returned as `isError` tool results (the model can read them and explain to the
 * user), not thrown. Hidden and nonexistent documents produce the same "not found" message.
 */

const READ_ONLY: ReadonlySet<McpToolName> = new Set(["search_documents", "get_document", "list_folders", "list_reminders", "create_packet"]);

type Handler = (env: Env, input: never) => Promise<Outcome>;

const HANDLERS: Record<McpToolName, Handler> = {
  search_documents: searchDocuments,
  get_document: getDocument,
  list_folders: listFolders,
  list_reminders: listReminders,
  save_document: saveDocument,
  propose_edit: proposeEdit,
  apply_edit: applyEdit,
  fill_form: fillForm,
  create_share_link: createShareLink,
  create_packet: createPacket,
};

function errorResult(message: string): ToolCallResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function successResult(outcome: Outcome): ToolCallResult {
  const content: ToolCallResult["content"] = [];
  if (outcome.notice) content.push({ type: "text", text: outcome.notice });
  // Structured content plus its JSON serialization, as the MCP spec recommends for compatibility.
  content.push({ type: "text", text: JSON.stringify(outcome.structured, null, 2) });
  return { content, structuredContent: outcome.structured };
}

/** zod issues as "path: message" lines. Messages describe the expected shape, never echo values. */
function describeIssues(error: z.ZodError): { text: string; paths: string } {
  const lines = error.issues.slice(0, 10).map((i) => `- ${i.path.length ? i.path.join(".") : "(arguments)"}: ${i.message}`);
  const paths = [...new Set(error.issues.map((i) => (i.path.length ? i.path.join(".") : "(arguments)")))].slice(0, 10).join(", ");
  return { text: lines.join("\n"), paths };
}

function nextUtcMidnight(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

function rateLimitMessage(ctx: McpContext, resetAt: string): string {
  const limit = PLAN_LIMITS[ctx.plan].mcpCallsPerDay;
  const what = limit === null ? "The fair-use limit for AI tool calls" : `The daily limit of ${limit} AI tool calls on the ${ctx.plan} plan`;
  return `${what} was reached. It resets at ${resetAt} (UTC). Freedomscan Plus has no daily limit.`;
}

/**
 * Validate args (schema MCP_TOOL_INPUTS), check rate limit + permission, run, audit.
 * `name` may be any string (it comes from the client); unknown names are refused and audited.
 */
export async function callTool(
  ctx: McpContext,
  opts: FreedomscanMcpOptions,
  name: McpToolName | (string & {}),
  args: unknown,
): Promise<ToolCallResult> {
  const audit = async (
    outcome: AuditEvent["outcome"],
    info: { documentIds?: string[]; folderIds?: string[]; detail?: string } = {},
  ): Promise<boolean> => {
    try {
      await opts.audit.record({
        at: ctx.now.toISOString(),
        actor: { kind: "ai", id: ctx.client.id, name: ctx.client.name },
        action: isToolName(name) ? name : `unknown_tool:${String(name).slice(0, 64)}`,
        documentIds: [...new Set(info.documentIds ?? [])],
        folderIds: [...new Set(info.folderIds ?? [])],
        ...(info.detail ? { detail: info.detail.slice(0, 500) } : {}),
        outcome,
      });
      return true;
    } catch (e) {
      opts.onError?.(e, { tool: String(name), stage: "audit" });
      return false;
    }
  };
  const refuse = async (
    outcome: Exclude<AuditEvent["outcome"], "ok">,
    message: string,
    info: { documentIds?: string[]; folderIds?: string[]; detail?: string } = {},
  ): Promise<ToolCallResult> => {
    await audit(outcome, info);
    return errorResult(message);
  };

  // 1. Connection checks (the HTTP layer already rejects revoked tokens; this is defense in depth).
  if (ctx.client.revokedAt) {
    return refuse("denied", "This AI connection was disconnected by the user. Reconnect it in Freedomscan → Settings → AI connections.", {
      detail: "client revoked",
    });
  }
  if (ctx.grant.clientId !== ctx.client.id) {
    return refuse("denied", "Permission denied.", { detail: "grant does not belong to this client" });
  }
  if (grantExpired(ctx.grant, ctx.now)) {
    return refuse("denied", `This AI's access to Freedomscan expired at ${ctx.grant.expiresAt}. ${SETTINGS_HINT}`, {
      detail: "grant expired",
    });
  }

  // 2. Rate limit. Fails closed: if the limiter is unavailable, nothing runs.
  let limit: Awaited<ReturnType<FreedomscanMcpOptions["rateLimiter"]["hit"]>>;
  try {
    limit = await opts.rateLimiter.hit(ctx);
  } catch (e) {
    opts.onError?.(e, { tool: String(name), stage: "rate_limit" });
    return refuse("error", "Freedomscan is temporarily unavailable. Please try again in a moment.", { detail: "rate limiter unavailable" });
  }
  if (!limit.allowed) {
    const resetAt = limit.resetAt || nextUtcMidnight(ctx.now);
    return refuse("rate_limited", rateLimitMessage(ctx, resetAt), { detail: `limit reached, resets ${resetAt}` });
  }

  // 3. Unknown tool.
  if (!isToolName(name)) {
    return refuse(
      "denied",
      `Unknown tool "${String(name).slice(0, 64)}". Available tools: ${Object.keys(HANDLERS).join(", ")}. ` +
        "There is no delete tool: AI clients cannot delete documents.",
      { detail: "unknown tool" },
    );
  }

  // 4. Arguments.
  const parsed = MCP_TOOL_INPUTS[name].safeParse(args ?? {});
  if (!parsed.success) {
    const issues = describeIssues(parsed.error);
    return refuse("error", `Invalid arguments for ${name}:\n${issues.text}`, { detail: `invalid arguments: ${issues.paths}` });
  }

  // 5. Permissions + the tool.
  let outcome: Outcome;
  try {
    const folders = await opts.dataSource.listFolders(ctx);
    const env: Env = { ctx, opts, access: new AccessResolver(ctx.grant, folders, ctx.now), tool: name };
    outcome = await HANDLERS[name](env, parsed.data as never);
  } catch (e) {
    if (e instanceof ToolError) return refuse(e.outcome, e.message, e.audit);
    opts.onError?.(e, { tool: name, stage: "execute" });
    return refuse("error", "Something went wrong in Freedomscan. Please try again later.", { detail: "internal error" });
  }

  // 6. Audit. Read results are withheld if the call cannot be logged (fail closed); a write that
  //    already happened is still reported so the AI does not repeat it.
  const logged = await audit("ok", outcome);
  if (!logged && READ_ONLY.has(name)) {
    return errorResult("Freedomscan could not complete this request right now. Please try again in a moment.");
  }

  if (opts.anomaly && outcome.documentIds.length > 0) {
    try {
      await opts.anomaly.observe(ctx, name, outcome.documentIds);
    } catch (e) {
      opts.onError?.(e, { tool: name, stage: "anomaly" });
    }
  }
  return successResult(outcome);
}
