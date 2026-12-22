import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import {
  DOCUMENT_SCHEMA_VERSION,
  SIGNED_URL_TTL_SECONDS,
  type DocumentMeta,
  type DocumentType,
  type Field,
  type Locale,
  type Proposal,
} from "@freedomscan/schema";
import {
  executeProposal,
  publicHttpsUrlProblem,
  SlidingWindowAnomalyMonitor,
  type AuditSink,
  type ConfirmationNotifier,
  type McpContext,
  type McpDataSource,
  type ProposalResult,
  type RateLimiter,
} from "@freedomscan/mcp";
import type { AppDeps } from "../context.ts";
import type { DocumentRow } from "../db/rows.ts";
import { ApiFail, fail } from "../http/errors.ts";
import { LibraryUnavailable } from "../lib/adapt.ts";
import { t } from "../i18n/messages.ts";
import { tokenHash } from "../util/crypto.ts";
import { newId } from "../util/ids.ts";
import { iso, isoDate, monthKey } from "../util/time.ts";
import { claimProposal, mcpContextFor, recordAudit, toProposal, type AiClientRow, type ProposalRow } from "../services/aiclients.ts";
import { createDocumentFromPdf, currentMeta, documentText, getRow, patchDocument, signFileUrl, toSummary } from "../services/documents.ts";
import { folderPath, loadScope, requireFolder, type Scope } from "../services/folders.ts";
import { notify } from "../services/notifications.ts";
import { createPacket } from "../services/packets.ts";
import { listProfileCards } from "../services/personal.ts";
import { limitsFor, loadAccount, nextDayIso } from "../services/plans.ts";
import { listReminders } from "../services/reminders.ts";
import { needlesOf, normalizeForSearch, runSearch, snippetsFor } from "../services/search.ts";
import { createShareLink } from "../services/sharing.ts";

void monthKey;

function scopeFor(deps: AppDeps, ctx: McpContext): Scope {
  const account = loadAccount(deps, ctx.accountId);
  if (!account) throw fail.notFound("Account");
  return loadScope(deps, account);
}

function docInScope(deps: AppDeps, scope: Scope, id: string): DocumentRow | null {
  const row = getRow(deps, id);
  if (!row || row.trashed_at || !scope.folders.has(row.folder_id)) return null;
  return row;
}

const aiAuthor = (ctx: McpContext) => ({ kind: "ai" as const, aiClientId: ctx.client.id, name: ctx.client.name });

// ---------------------------------------------------------------------------------------------
// Safe fetch for save_document { sourceUrl }: https only, every resolved address must be public
// (checked at connect time via `lookup`, so DNS rebinding can't slip a private IP in), ≤3 redirects.
// ---------------------------------------------------------------------------------------------
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96]] as const) {
  // (no ::ffff:0:0/96 rule: BlockList matches every IPv4 address against it — mapped addresses are unwrapped below)
  PRIVATE.addSubnet(net, bits, "ipv6");
}

export function isPrivateAddress(address: string): boolean {
  const fam = isIP(address);
  if (fam === 4) return PRIVATE.check(address, "ipv4");
  if (fam === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return PRIVATE.check(mapped[1]!, "ipv4");
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return PRIVATE.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, "ipv4");
    }
    return PRIVATE.check(address, "ipv6");
  }
  return true;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
function safeLookup(hostname: string, options: object, cb: LookupCb): void {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 0);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return cb(Object.assign(new Error("blocked address"), { code: "EBLOCKED" }), "", 0);
    if ((options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

export async function fetchPublicFile(rawUrl: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string }> {
  let url = rawUrl;
  for (let hop = 0; hop < 4; hop++) {
    const problem = publicHttpsUrlProblem(url);
    if (problem) throw fail.validation(`The URL can't be used: ${problem}`);
    const res = await new Promise<{ status: number; location?: string; contentType: string; bytes: Uint8Array }>((resolve, reject) => {
      const req = httpsRequest(url, { method: "GET", lookup: safeLookup as never, timeout: 15_000, headers: { "user-agent": "Freedomscan/1.0", accept: "application/pdf,text/plain;q=0.8" } }, (r) => {
        const status = r.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          r.resume();
          return resolve({ status, location: r.headers.location, contentType: "", bytes: new Uint8Array() });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        r.on("data", (ch: Buffer) => {
          size += ch.length;
          if (size > maxBytes) {
            req.destroy(new Error("too large"));
            return;
          }
          chunks.push(ch);
        });
        r.on("end", () => resolve({ status, contentType: String(r.headers["content-type"] ?? ""), bytes: new Uint8Array(Buffer.concat(chunks)) }));
        r.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", reject);
      req.end();
    }).catch((err: Error) => {
      throw fail.validation(err.message === "too large" ? "The file at that URL is too large." : "The URL could not be fetched.");
    });
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = new URL(res.location, url).toString();
      continue;
    }
    if (res.status !== 200) throw fail.validation(`The URL returned HTTP ${res.status}.`);
    return { bytes: res.bytes, contentType: res.contentType };
  }
  throw fail.validation("Too many redirects.");
}

// ---------------------------------------------------------------------------------------------
// Data source
// ---------------------------------------------------------------------------------------------
export function createDataSource(deps: AppDeps): McpDataSource {
  const ds: McpDataSource = {
    async listFolders(ctx) {
      const scope = scopeFor(deps, ctx);
      const { listFolders } = await import("../services/folders.ts");
      return listFolders(scope);
    },

    async search(ctx, input, folderIds, options) {
      const scope = scopeFor(deps, ctx);
      const allowed = folderIds.filter((id) => scope.folders.has(id));
      const parsed = deps.libs.core.parseSearchQuery(input.query ?? "");
      const titleOnly = new Set(options?.titleOnlyFolderIds ?? []);
      const sensitiveOk = new Set(options?.sensitiveFolderIds ?? []);
      const needles = needlesOf(parsed);
      const scored = runSearch(deps, {
        parsed,
        folderIds: allowed,
        types: input.types,
        extraFilters: input.fields,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
      });
      const hits = [];
      for (const s of scored) {
        const r = s.row;
        if (r.sensitivity === "sensitive" && !sensitiveOk.has(r.folder_id)) continue;
        const titlesOnly = titleOnly.has(r.folder_id);
        if (titlesOnly) {
          // "titles" access: match the title only — never text or fields
          if (input.fields?.length || parsed.filters.length) continue;
          const title = normalizeForSearch(r.title);
          if (!needles.every((n) => title.includes(n))) continue;
        }
        const snip = titlesOnly ? undefined : snippetsFor(deps, r.id, s.needles, 1)[0];
        hits.push({
          id: r.id,
          title: r.title,
          type: r.type as DocumentType,
          documentDate: r.document_date,
          folderId: r.folder_id,
          folderPath: scope.folders.get(r.folder_id)?.path ?? "",
          sensitivity: r.sensitivity as DocumentRow["sensitivity"] as never,
          ...(snip ? { snippet: snip.text, page: snip.page } : {}),
        });
        if (hits.length >= (input.limit ?? 10)) break;
      }
      return hits;
    },

    async getDocument(ctx, id) {
      const scope = scopeFor(deps, ctx);
      const row = docInScope(deps, scope, id);
      if (!row) return null;
      const path = scope.folders.get(row.folder_id)!.path;
      return { summary: toSummary(row, path), fields: currentMeta(deps, row, path).fields, pages: documentText(deps, row.id) };
    },

    async getDocumentSummaries(ctx, ids) {
      const scope = scopeFor(deps, ctx);
      return ids.flatMap((id) => {
        const row = docInScope(deps, scope, id);
        return row ? [toSummary(row, scope.folders.get(row.folder_id)!.path)] : [];
      });
    },

    async signedPdfUrl(ctx, id, ttlSeconds) {
      const scope = scopeFor(deps, ctx);
      const row = docInScope(deps, scope, id);
      if (!row) throw fail.notFound("Document");
      return signFileUrl(deps, { k: "doc", d: row.id, v: row.current_version }, Math.min(ttlSeconds, SIGNED_URL_TTL_SECONDS));
    },

    async listReminders(ctx, input, folderIds) {
      const list = listReminders(deps, ctx.accountId, new Set(folderIds), input.withinDays);
      return input.kinds?.length ? list.filter((r) => input.kinds!.includes(r.kind)) : list;
    },

    async saveDocument(ctx, input, folderId) {
      const scope = scopeFor(deps, ctx);
      requireFolder(scope, folderId, "write");
      let bytes: Uint8Array;
      if (input.sourceUrl) {
        const got = await fetchPublicFile(input.sourceUrl, deps.config.maxUploadBytes);
        if (Buffer.from(got.bytes.subarray(0, 5)).toString("latin1") === "%PDF-") bytes = got.bytes;
        else if (/^text\/plain/i.test(got.contentType)) bytes = await deps.libs.pdf.textToPdf({ title: input.title, markdown: Buffer.from(got.bytes).toString("utf8").slice(0, 200_000) });
        else throw fail.validation("Only PDF or plain-text URLs can be saved.");
      } else {
        const lines = Object.entries(input.fields ?? {}).map(([k, v]) => `- **${k}**: ${String(v)}`);
        const markdown = [input.content ?? "", lines.length ? `\n${lines.join("\n")}` : ""].join("\n").trim();
        bytes = await deps.libs.pdf.textToPdf({ title: input.title, markdown });
      }
      const now = deps.clock.now();
      const fields: Field[] = Object.entries(input.fields ?? {}).map(([key, value]) => ({ key: key.slice(0, 100), value, confidence: 0.9, needsReview: true }));
      const meta: DocumentMeta = {
        schema: DOCUMENT_SCHEMA_VERSION,
        id: newId(now.getTime()),
        region: deps.config.region,
        title: input.title,
        type: input.type ?? "other",
        capturedAt: iso(now),
        source: { kind: "ai", aiClientId: ctx.client.id, ...(input.sourceUrl ? { originalFileName: input.sourceUrl.slice(0, 200) } : {}) },
        folder: "",
        tags: [...new Set((input.tags ?? []).map((x) => x.trim()).filter(Boolean))].slice(0, 30),
        sensitivity: "normal",
        pages: 0,
        fields,
        reminders: [],
        version: { number: 1, author: aiAuthor(ctx), createdAt: iso(now) },
        typeConfidence: input.type ? 0.9 : 0,
      };
      const row = await createDocumentFromPdf(deps, scope, { bytes, metaOverride: meta, folderId, applyRules: false, author: aiAuthor(ctx) });
      return { documentId: row.id, versionNumber: row.current_version, path: folderPath(deps, row.folder_id) };
    },

    async applyEdit(ctx, documentId, action) {
      const scope = scopeFor(deps, ctx);
      const row = docInScope(deps, scope, documentId);
      if (!row) throw fail.notFound("Document");
      const author = aiAuthor(ctx);
      let out: DocumentRow;
      if (action.kind === "rename") out = await patchDocument(deps, scope, row.id, { title: action.title, reason: "Renamed by AI" }, author);
      else if (action.kind === "move") out = await patchDocument(deps, scope, row.id, { folderId: action.folderId, reason: "Moved by AI" }, author);
      else if (action.kind === "tag") {
        const tags = new Set(JSON.parse(row.tags) as string[]);
        for (const x of action.add ?? []) tags.add(x.trim());
        for (const x of action.remove ?? []) tags.delete(x.trim());
        tags.delete("");
        out = await patchDocument(deps, scope, row.id, { tags: [...tags], reason: "Tags changed by AI" }, author);
      } else if (action.kind === "set_fields") {
        const fields = new Map(currentMeta(deps, row).fields.map((f) => [f.key, f]));
        for (const [key, value] of Object.entries(action.fields)) {
          if (value === null) fields.delete(key);
          else fields.set(key, { ...(fields.get(key) ?? {}), key, value, confidence: 1, confirmed: false, needsReview: false });
        }
        out = await patchDocument(deps, scope, row.id, { fields: [...fields.values()], reason: "Fields set by AI" }, author);
      } else throw new LibraryUnavailable("pdf.redact", "Redaction through AI connections is not available on this server yet.");
      return { versionNumber: out.current_version };
    },

    async fillForm() {
      throw new LibraryUnavailable("pdf.fillForm", "Form filling through AI connections is not available on this server yet.");
    },

    async createShareLink(ctx, input) {
      const link = await createShareLink(deps, scopeFor(deps, ctx), { ...input, allowDownload: input.allowDownload ?? true }, { clientId: ctx.client.id });
      return { url: link.url, expiresAt: link.expiresAt };
    },

    async createPacket(ctx, input) {
      const p = createPacket(deps, scopeFor(deps, ctx), input);
      return { packetId: p.id, title: p.title, items: p.items.map((i) => ({ label: i.label, status: i.status, documentIds: i.documentIds })) };
    },

    async createProposal(ctx, p) {
      const id = newId();
      deps.db.run(
        `INSERT INTO proposals (id, account_id, client_id, client_name, kind, summary, document_id, target_folder_id, diff, payload, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        id,
        ctx.accountId,
        p.clientId,
        p.clientName,
        p.kind,
        p.summary.slice(0, 500),
        p.documentId ?? null,
        p.targetFolderId ?? null,
        JSON.stringify(p.diff),
        JSON.stringify(p.payload ?? null),
        iso(deps.clock.now()),
      );
      return toProposal(deps.db.get<ProposalRow>("SELECT * FROM proposals WHERE id = ?", id)!);
    },

    async getProposal(ctx, id) {
      const r = deps.db.get<ProposalRow>("SELECT * FROM proposals WHERE id = ? AND account_id = ?", id, ctx.accountId);
      return r ? toProposal(r) : null;
    },

    async resolveProposal(ctx, id, update) {
      return claimProposal(deps, ctx.accountId, id, update.status, update.resultVersion);
    },

    async getProfileCard(ctx, id) {
      return listProfileCards(deps, ctx.accountId).find((c) => c.id === id) ?? null;
    },
  };
  return ds;
}

export function createAuditSink(deps: AppDeps): AuditSink {
  return {
    async record(event) {
      const clientId = event.actor.kind === "ai" ? event.actor.id : undefined;
      const owner = clientId ? deps.db.get<{ account_id: string }>("SELECT account_id FROM ai_clients WHERE id = ?", clientId) : undefined;
      if (!owner) return;
      recordAudit(deps, owner.account_id, event, clientId);
    },
  };
}

export function createRateLimiter(deps: AppDeps): RateLimiter {
  return {
    async hit(ctx) {
      const now = deps.clock.now();
      const account = loadAccount(deps, ctx.accountId);
      const limit = account ? limitsFor(deps, account).limits.mcpCallsPerDay : 0;
      const day = isoDate(now);
      const used = deps.db.get<{ calls: number }>("SELECT calls FROM mcp_usage WHERE account_id = ? AND day = ?", ctx.accountId, day)?.calls ?? 0;
      const resetAt = nextDayIso(now);
      if (limit !== null && used >= limit) return { allowed: false, remaining: 0, resetAt };
      deps.db.run(
        "INSERT INTO mcp_usage (account_id, day, calls) VALUES (?, ?, 1) ON CONFLICT(account_id, day) DO UPDATE SET calls = calls + 1",
        ctx.accountId,
        day,
      );
      return { allowed: true, remaining: limit === null ? null : limit - used - 1, resetAt };
    },
  };
}

export function createNotifier(deps: AppDeps): ConfirmationNotifier {
  return {
    async requestConfirmation(ctx, proposal) {
      const locale = (loadAccount(deps, ctx.accountId)?.locale ?? deps.policy.defaultLocale) as Locale;
      notify(deps, ctx.accountId, {
        kind: "ai_write_request",
        title: t(locale, "ai.write.title", { client: ctx.client.name }),
        body: proposal.summary,
        link: `/proposals/${proposal.id}`,
      });
    },
  };
}

/** Resolves `Authorization: Bearer <access token>` (issued by our OAuth server) to an MCP context. */
export function authenticateBearer(deps: AppDeps, header: string | null | undefined): McpContext | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  if (!m || m[1]!.length > 200) return null;
  const tok = deps.db.get<{ ai_client_id: string; expires_at: string | null; revoked_at: string | null; resource: string | null }>(
    "SELECT ai_client_id, expires_at, revoked_at, resource FROM oauth_tokens WHERE token_hash = ? AND kind = 'access'",
    tokenHash(m[1]!),
  );
  const now = deps.clock.now();
  if (!tok || tok.revoked_at || (tok.expires_at && Date.parse(tok.expires_at) <= now.getTime())) return null;
  if (tok.resource && tok.resource !== mcpResourceUrl(deps)) return null;
  const client = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ? AND revoked_at IS NULL", tok.ai_client_id);
  if (!client) return null;
  if (!client.last_used_at || now.getTime() - Date.parse(client.last_used_at) > 60_000) {
    deps.db.run("UPDATE ai_clients SET last_used_at = ? WHERE id = ?", iso(now), client.id);
  }
  return mcpContextFor(deps, client);
}

export const mcpResourceUrl = (deps: AppDeps) => `${deps.config.publicBaseUrl}/mcp`;

/** The remote MCP endpoint (§8.18): Streamable HTTP, stateless, bearer-authenticated. */
export function createMcpEndpoint(deps: AppDeps): ((req: Request) => Promise<Response>) | null {
  return deps.libs.mcp.createHandler({
    dataSource: createDataSource(deps),
    audit: createAuditSink(deps),
    rateLimiter: createRateLimiter(deps),
    notifier: createNotifier(deps),
    anomaly: new SlidingWindowAnomalyMonitor({
      onAnomaly: (ctx, ev) => {
        const locale = (loadAccount(deps, ctx.accountId)?.locale ?? deps.policy.defaultLocale) as Locale;
        notify(deps, ctx.accountId, {
          kind: "ai_anomaly",
          title: t(locale, "ai.anomaly.title"),
          body: t(locale, "ai.anomaly.body", { client: ev.clientName, count: String(ev.documentCount) }),
          link: "/settings/ai",
          dedupeKey: `anomaly:${ev.clientId}:${iso(deps.clock.now()).slice(0, 15)}`,
        });
      },
    }),
    authenticate: async (req) => authenticateBearer(deps, req.headers.get("authorization")),
    resourceMetadataUrl: `${deps.config.publicBaseUrl}/.well-known/oauth-protected-resource/mcp`,
    onError: (err, info) => {
      if (err instanceof ApiFail || err instanceof LibraryUnavailable) return;
      deps.log.error("mcp tool error", { tool: info.tool, stage: info.stage, error: err instanceof Error ? err.name : "unknown" });
    },
  });
}

/** POST /v1/proposals/:id/approve — claim (pending → approved) first, then apply; roll back on failure. */
export async function approveProposal(deps: AppDeps, accountId: string, id: string): Promise<Proposal> {
  const pending = deps.db.get<ProposalRow>("SELECT * FROM proposals WHERE id = ? AND account_id = ?", id, accountId);
  if (!pending) throw fail.notFound("Proposal");
  const client = deps.db.get<AiClientRow>("SELECT * FROM ai_clients WHERE id = ?", pending.client_id);
  if (!client || client.revoked_at) throw fail.gone("This AI connection was revoked.");
  const claimed = claimProposal(deps, accountId, id, "approved");
  if (!claimed) throw fail.conflict("This proposal was already decided.", { status: pending.status });
  let result: ProposalResult;
  try {
    // The user approved it, so it runs with the user's own authority on the AI client's behalf.
    result = await executeProposal(createDataSource(deps), mcpContextFor(deps, client), claimed);
  } catch (err) {
    deps.db.run("UPDATE proposals SET status = 'pending', decided_at = NULL WHERE id = ? AND status = 'approved'", id);
    throw err;
  }
  const version = "versionNumber" in result ? (result.versionNumber as number) : null;
  if (version !== null) deps.db.run("UPDATE proposals SET result_version = ? WHERE id = ?", version, id);
  recordAudit(deps, accountId, {
    at: iso(deps.clock.now()),
    actor: { kind: "user", id: accountId },
    action: `proposal.approve.${claimed.kind}`,
    documentIds: "documentId" in result && typeof result.documentId === "string" ? [result.documentId] : [],
    folderIds: [],
    outcome: "ok",
  }, client.id);
  return toProposal(deps.db.get<ProposalRow>("SELECT * FROM proposals WHERE id = ?", id)!);
}

export function rejectProposal(deps: AppDeps, accountId: string, id: string): Proposal {
  if (!deps.db.get("SELECT 1 AS x FROM proposals WHERE id = ? AND account_id = ?", id, accountId)) throw fail.notFound("Proposal");
  const r = claimProposal(deps, accountId, id, "rejected");
  if (!r) throw fail.conflict("This proposal was already decided.");
  return r;
}

export { mcpContextFor };
