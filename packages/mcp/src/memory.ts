import {
  PLAN_LIMITS,
  SENSITIVE_DOCUMENT_TYPES,
  type AuditEvent,
  type CreatePacketInput,
  type CreatePacketOutput,
  type CreateShareLinkInput,
  type DocumentSummary,
  type DocumentType,
  type EditAction,
  type Field,
  type FieldFilter,
  type FillFormInput,
  type Folder,
  type ListRemindersInput,
  type PlanId,
  type ProfileCard,
  type Proposal,
  type Reminder,
  type SaveDocumentInput,
  type SearchDocumentsInput,
} from "@freedomscan/schema";
import { ToolError } from "./handlers.ts";
import { maskOf, sensitiveValues } from "./wrap.ts";
import { executeProposal, type ProposalResult } from "./proposals.ts";
import type {
  AuditSink,
  ConfirmationNotifier,
  DataSearchHit,
  DocumentRecord,
  McpContext,
  McpDataSource,
  RateLimiter,
} from "./types.ts";

/**
 * In-memory implementations for tests, demos and self-host development. Single account,
 * single process, nothing persisted. services/server implements the same interfaces on the
 * database and object storage.
 */

// ---------------------------------------------------------------------------
// Audit, rate limit, notifications
// ---------------------------------------------------------------------------

export class MemoryAuditSink implements AuditSink {
  readonly events: Omit<AuditEvent, "id">[] = [];
  record(event: Omit<AuditEvent, "id">): Promise<void> {
    this.events.push(structuredClone(event));
    return Promise.resolve();
  }
}

function nextUtcMidnight(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

/**
 * Calls per account per UTC day: PLAN_LIMITS[plan].mcpCallsPerDay (Free 100; null = unlimited).
 * Refused calls do not count. Pass `limits` to override per plan (e.g. a self-host operator cap).
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly counts = new Map<string, { day: string; count: number }>();

  constructor(private readonly limits: Partial<Record<PlanId, number | null>> = {}) {}

  limitFor(plan: PlanId): number | null {
    return plan in this.limits ? (this.limits[plan] ?? null) : PLAN_LIMITS[plan].mcpCallsPerDay;
  }

  hit(ctx: McpContext): Promise<{ allowed: boolean; remaining: number | null; resetAt: string }> {
    const day = ctx.now.toISOString().slice(0, 10);
    const resetAt = nextUtcMidnight(ctx.now);
    let c = this.counts.get(ctx.accountId);
    if (!c || c.day !== day) {
      c = { day, count: 0 };
      this.counts.set(ctx.accountId, c);
    }
    const limit = this.limitFor(ctx.plan);
    if (limit === null) {
      c.count++;
      return Promise.resolve({ allowed: true, remaining: null, resetAt });
    }
    if (c.count >= limit) return Promise.resolve({ allowed: false, remaining: 0, resetAt });
    c.count++;
    return Promise.resolve({ allowed: true, remaining: limit - c.count, resetAt });
  }

  /** Calls counted today (UTC) for an account. */
  callsToday(accountId: string, now: Date = new Date()): number {
    const c = this.counts.get(accountId);
    return c && c.day === now.toISOString().slice(0, 10) ? c.count : 0;
  }
}

/** Records confirmation requests instead of pushing them to a phone. */
export class MemoryNotifier implements ConfirmationNotifier {
  readonly sent: Proposal[] = [];
  requestConfirmation(_ctx: McpContext, proposal: Proposal): Promise<void> {
    this.sent.push(structuredClone(proposal));
    return Promise.resolve();
  }
}

// ---------------------------------------------------------------------------
// Data source
// ---------------------------------------------------------------------------

export interface PacketTemplateSeed {
  id: string;
  title: string;
  requirements: { label: string; docTypes: DocumentType[]; minCount?: number }[];
}

export interface InMemorySeed {
  folders?: Folder[];
  documents?: DocumentRecord[];
  reminders?: Reminder[];
  profileCards?: ProfileCard[];
  packetTemplates?: PacketTemplateSeed[];
  /** Base for fake PDF and share URLs (default https://files.freedomscan.invalid). */
  baseUrl?: string;
}

export interface VersionRecord {
  versionNumber: number;
  change: string;
  at: string;
}

export interface ShareLinkRecord {
  id: string;
  url: string;
  documentIds: string[];
  expiresAt: string;
  hasPassword: boolean;
  allowDownload: boolean;
}

/** Sentence → requirements, for `create_packet { purpose }` (the real server uses the AI router). */
const PURPOSE_RULES: { match: RegExp; title: string; requirements: PacketTemplateSeed["requirements"] }[] = [
  {
    match: /visa|immigra|travel|签证|簽證|ビザ/i,
    title: "Visa application",
    requirements: [
      { label: "Passport", docTypes: ["passport"] },
      { label: "Photo ID", docTypes: ["id_card", "drivers_license"] },
      { label: "Bank statements (3 months)", docTypes: ["bank_statement"], minCount: 3 },
    ],
  },
  {
    match: /mortgage|loan|rent|apartment|lease|贷款|貸款|租/i,
    title: "Rental / loan application",
    requirements: [
      { label: "Photo ID", docTypes: ["id_card", "drivers_license", "passport"] },
      { label: "Pay stubs (2 most recent)", docTypes: ["pay_stub"], minCount: 2 },
      { label: "Tax return", docTypes: ["tax_form"] },
      { label: "Bank statements (2 months)", docTypes: ["bank_statement"], minCount: 2 },
    ],
  },
  {
    match: /tax|报税|報稅|確定申告/i,
    title: "Tax filing",
    requirements: [
      { label: "Tax forms", docTypes: ["tax_form"] },
      { label: "Receipts", docTypes: ["receipt", "invoice"] },
    ],
  },
];

const PII_PATTERNS: Record<string, RegExp> = {
  ssn: /\b\d{3}-\d{2}-\d{4}\b/g,
  email: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  phone: /\+?\d[\d\s().-]{7,}\d/g,
};

const REDACTED = "█████";

function normalize(s: string): string {
  return s.normalize("NFKC").toLowerCase();
}

function fieldText(v: Field["value"]): string {
  if (v === null) return "";
  return Array.isArray(v) ? v.join(" ") : String(v);
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return undefined;
}

function matchField(fields: Field[], f: FieldFilter): boolean {
  const field = fields.find((x) => x.key === f.key);
  if (!field || field.value === null) return false;
  if (f.op === "~") return normalize(fieldText(field.value)).includes(normalize(String(f.value)));
  const a = asNumber(field.value);
  const b = asNumber(f.value);
  const cmp = a !== undefined && b !== undefined ? a - b : fieldText(field.value).localeCompare(String(f.value));
  switch (f.op) {
    case "=":
      return cmp === 0;
    case "!=":
      return cmp !== 0;
    case ">":
      return cmp > 0;
    case ">=":
      return cmp >= 0;
    case "<":
      return cmp < 0;
    case "<=":
      return cmp <= 0;
  }
}

function snippetOf(text: string, term?: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = term ? Math.max(0, flat.toLowerCase().indexOf(term)) : 0;
  const start = Math.max(0, at - 60);
  const end = Math.min(flat.length, start + 180);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class InMemoryDataSource implements McpDataSource {
  readonly folders: Folder[];
  readonly documents = new Map<string, DocumentRecord>();
  readonly reminders: Reminder[];
  readonly profileCards: ProfileCard[];
  readonly proposals = new Map<string, Proposal>();
  readonly versions = new Map<string, VersionRecord[]>();
  readonly shareLinks: ShareLinkRecord[] = [];
  readonly packets: CreatePacketOutput[] = [];
  readonly packetTemplates: PacketTemplateSeed[];
  private readonly baseUrl: string;
  private seq = 0;

  constructor(seed: InMemorySeed = {}) {
    this.folders = structuredClone(seed.folders ?? []);
    for (const d of structuredClone(seed.documents ?? [])) this.documents.set(d.summary.id, d);
    this.reminders = structuredClone(seed.reminders ?? []);
    this.profileCards = structuredClone(seed.profileCards ?? []);
    this.packetTemplates = structuredClone(seed.packetTemplates ?? []);
    this.baseUrl = (seed.baseUrl ?? "https://files.freedomscan.invalid").replace(/\/+$/, "");
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${String(this.seq).padStart(4, "0")}`;
  }

  private folderOrThrow(id: string): Folder {
    const f = this.folders.find((x) => x.id === id);
    if (!f) throw new Error(`Folder not found: ${id}`);
    return f;
  }

  private docOrThrow(id: string): DocumentRecord {
    const d = this.documents.get(id);
    if (!d || d.summary.trashedAt) throw new Error(`Document not found: ${id}`);
    return d;
  }

  private bump(rec: DocumentRecord, change: string, now: Date): number {
    rec.summary.versionNumber += 1;
    const list = this.versions.get(rec.summary.id) ?? [];
    list.push({ versionNumber: rec.summary.versionNumber, change, at: now.toISOString() });
    this.versions.set(rec.summary.id, list);
    return rec.summary.versionNumber;
  }

  listFolders(_ctx: McpContext): Promise<Folder[]> {
    return Promise.resolve(structuredClone(this.folders));
  }

  search(
    _ctx: McpContext,
    input: SearchDocumentsInput,
    folderIds: string[],
    options?: { sensitiveFolderIds: string[]; titleOnlyFolderIds?: string[] },
  ): Promise<DataSearchHit[]> {
    const inScope = new Set(folderIds);
    const titleOnly = new Set(options?.titleOnlyFolderIds ?? []);
    const sensitiveOk = options ? new Set(options.sensitiveFolderIds) : undefined;
    const terms = normalize(input.query).split(/\s+/).filter(Boolean);
    const scored: { hit: DataSearchHit; score: number }[] = [];
    for (const rec of this.documents.values()) {
      const s = rec.summary;
      if (s.trashedAt || !inScope.has(s.folderId)) continue;
      if (sensitiveOk && s.sensitivity === "sensitive" && !sensitiveOk.has(s.folderId)) continue;
      if (input.types?.length && !input.types.includes(s.type)) continue;
      if (input.dateFrom && (!s.documentDate || s.documentDate < input.dateFrom)) continue;
      if (input.dateTo && (!s.documentDate || s.documentDate > input.dateTo)) continue;
      const titlesOnly = titleOnly.has(s.folderId);
      const mask = sensitiveOk && !sensitiveOk.has(s.folderId) ? maskOf(s.type, rec.fields, rec.earlier) : null;
      const fields = mask?.fields(rec.fields) ?? rec.fields;
      if (input.fields?.length && (titlesOnly || !input.fields.every((f) => matchField(fields, f)))) continue;

      const shown = mask?.text(s.title) ?? s.title;
      const title = normalize(shown);
      const tags = mask ? s.tags.map(mask.text) : s.tags;
      const meta = titlesOnly ? "" : normalize([...tags, ...fields.map((f) => fieldText(f.value))].join(" "));
      const pages = titlesOnly ? [] : rec.pages.map((p) => (mask ? { page: p.page, text: mask.text(p.text) } : p));
      let score = 0;
      let page: number | undefined;
      let snippet: string | undefined;
      let all = true;
      for (const t of terms) {
        const inTitle = title.includes(t);
        const inMeta = meta.includes(t);
        const pageHit = pages.find((p) => normalize(p.text).includes(t));
        if (!inTitle && !inMeta && !pageHit) {
          all = false;
          break;
        }
        score += (inTitle ? 3 : 0) + (inMeta ? 1 : 0) + (pageHit ? 1 : 0);
        if (pageHit && snippet === undefined) {
          page = pageHit.page;
          snippet = snippetOf(pageHit.text, t);
        }
      }
      if (!all) continue;
      const first = [...pages].sort((a, b) => a.page - b.page)[0];
      if (snippet === undefined && first) {
        page = first.page;
        snippet = snippetOf(first.text);
      }
      const hit: DataSearchHit = {
        id: s.id,
        title: shown,
        type: s.type,
        documentDate: s.documentDate,
        folderId: s.folderId,
        folderPath: s.folderPath,
        sensitivity: s.sensitivity,
      };
      if (snippet) hit.snippet = snippet;
      if (page !== undefined) hit.page = page;
      scored.push({ hit, score });
    }
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        (b.hit.documentDate ?? "").localeCompare(a.hit.documentDate ?? "") ||
        a.hit.title.localeCompare(b.hit.title),
    );
    return Promise.resolve(scored.slice(0, input.limit).map((x) => x.hit));
  }

  getDocument(_ctx: McpContext, id: string): Promise<DocumentRecord | null> {
    const d = this.documents.get(id);
    return Promise.resolve(d ? structuredClone(d) : null);
  }

  getDocumentSummaries(_ctx: McpContext, ids: string[]): Promise<DocumentSummary[]> {
    const out: DocumentSummary[] = [];
    for (const id of new Set(ids)) {
      const d = this.documents.get(id);
      if (d) out.push(structuredClone(d.summary));
    }
    return Promise.resolve(out);
  }

  signedPdfUrl(ctx: McpContext, id: string, ttlSeconds: number): Promise<{ url: string; expiresAt: string }> {
    const expiresAt = new Date(ctx.now.getTime() + ttlSeconds * 1000).toISOString();
    const exp = Math.floor(Date.parse(expiresAt) / 1000);
    return Promise.resolve({
      url: `${this.baseUrl}/d/${encodeURIComponent(id)}.pdf?exp=${exp}&sig=${crypto.randomUUID()}`,
      expiresAt,
    });
  }

  listReminders(ctx: McpContext, input: ListRemindersInput, folderIds: string[]): Promise<Reminder[]> {
    const inScope = new Set(folderIds);
    const horizon = addDays(ctx.now.toISOString().slice(0, 10), input.withinDays);
    const kinds = input.kinds ? new Set(input.kinds) : undefined;
    const out = this.reminders.filter((r) => {
      if (!r.documentId) return false;
      const d = this.documents.get(r.documentId);
      if (!d || d.summary.trashedAt || !inScope.has(d.summary.folderId)) return false;
      return (!kinds || kinds.has(r.kind)) && r.dueDate <= horizon;
    });
    return Promise.resolve(structuredClone(out));
  }

  saveDocument(ctx: McpContext, input: SaveDocumentInput, folderId: string): Promise<{ documentId: string; versionNumber: number; path: string }> {
    const folder = this.folderOrThrow(folderId);
    const id = this.nextId("doc");
    const type: DocumentType = input.type ?? "other";
    const fields: Field[] = Object.entries(input.fields ?? {}).map(([key, value]) => ({ key, value, confidence: 1, confirmed: true }));
    // The real server renders content/fields to PDF, or fetches the URL server-side (SSRF-safe).
    const text =
      input.content ??
      (input.fields ? fields.map((f) => `${f.key}: ${fieldText(f.value)}`).join("\n") : `Saved from ${input.sourceUrl ?? ""}`);
    const pages = text.split("\f").map((t, i) => ({ page: i + 1, text: t }));
    const date = fields.find((f) => f.key === "date" || f.key.endsWith("Date"));
    const documentDate = typeof date?.value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.value) ? date.value : null;
    const summary: DocumentSummary = {
      id,
      libraryId: folder.libraryId,
      folderId: folder.id,
      folderPath: folder.path,
      title: input.title,
      type,
      documentDate,
      capturedAt: ctx.now.toISOString(),
      pages: pages.length,
      sensitivity: folder.sensitive || SENSITIVE_DOCUMENT_TYPES.has(type) ? "sensitive" : "normal",
      tags: input.tags ?? [],
      needsReview: false,
      syncState: "synced",
      versionNumber: 1,
    };
    this.documents.set(id, { summary, fields, pages });
    this.versions.set(id, [{ versionNumber: 1, change: "created", at: ctx.now.toISOString() }]);
    return Promise.resolve({ documentId: id, versionNumber: 1, path: folder.path });
  }

  applyEdit(ctx: McpContext, documentId: string, action: EditAction): Promise<{ versionNumber: number; documentId?: string }> {
    const rec = this.docOrThrow(documentId);
    const s = rec.summary;
    switch (action.kind) {
      case "rename":
        s.title = action.title;
        break;
      case "move": {
        const f = this.folderOrThrow(action.folderId);
        s.folderId = f.id;
        s.folderPath = f.path;
        s.libraryId = f.libraryId;
        break;
      }
      case "tag":
        s.tags = [...new Set([...s.tags.filter((t) => !action.remove.includes(t)), ...action.add])];
        break;
      case "set_fields":
        rec.earlier = [...new Set([...(rec.earlier ?? []), ...sensitiveValues(s.type, rec.fields)])];
        for (const [key, value] of Object.entries(action.fields)) {
          const i = rec.fields.findIndex((f) => f.key === key);
          if (value === null) {
            if (i >= 0) rec.fields.splice(i, 1);
          } else if (i >= 0) {
            rec.fields[i] = { ...rec.fields[i]!, value, confidence: 1, confirmed: true };
          } else {
            rec.fields.push({ key, value, confidence: 1, confirmed: true });
          }
        }
        break;
      case "reorder_pages": {
        const byNumber = new Map(rec.pages.map((p) => [p.page, p.text]));
        rec.pages = action.order.map((n, i) => ({ page: i + 1, text: byNumber.get(n) ?? "" }));
        break;
      }
      case "append_text_page":
        rec.pages.push({ page: rec.pages.length + 1, text: action.text });
        s.pages = rec.pages.length;
        break;
      case "redact": {
        const redacted = this.redact(rec, action.targets ?? []);
        if (action.saveAsNewDocument) {
          const id = this.nextId("doc");
          const copy: DocumentRecord = {
            summary: { ...structuredClone(s), id, title: `${s.title} (redacted)`, versionNumber: 1, capturedAt: ctx.now.toISOString() },
            fields: redacted.fields,
            pages: redacted.pages,
          };
          this.documents.set(id, copy);
          this.versions.set(id, [{ versionNumber: 1, change: `redacted copy of ${s.id}`, at: ctx.now.toISOString() }]);
          return Promise.resolve({ versionNumber: 1, documentId: id });
        }
        rec.fields = redacted.fields;
        rec.pages = redacted.pages;
        break;
      }
    }
    return Promise.resolve({ versionNumber: this.bump(rec, action.kind, ctx.now) });
  }

  private redact(rec: DocumentRecord, targets: string[]): Pick<DocumentRecord, "fields" | "pages"> {
    const secrets: string[] = [];
    const patterns: RegExp[] = [];
    const fields = structuredClone(rec.fields);
    for (const t of targets) {
      const field = fields.find((f) => f.key === t);
      if (field) {
        if (field.value !== null) secrets.push(...(Array.isArray(field.value) ? field.value : [String(field.value)]));
        field.value = null;
      } else if (PII_PATTERNS[t.toLowerCase()]) {
        patterns.push(PII_PATTERNS[t.toLowerCase()]!);
      } else if (t.trim()) {
        secrets.push(t);
      }
    }
    const pages = rec.pages.map((p) => {
      let text = p.text;
      for (const v of secrets.filter((x) => x.length > 0)) text = text.split(v).join(REDACTED);
      for (const re of patterns) text = text.replace(new RegExp(re.source, re.flags), REDACTED);
      return { page: p.page, text };
    });
    return { fields, pages };
  }

  fillForm(ctx: McpContext, input: FillFormInput): Promise<{ versionNumber: number }> {
    const rec = this.docOrThrow(input.documentId);
    const card = this.profileCards.find((c) => c.id === input.profileCardId);
    if (!card) throw new Error(`Profile card not found: ${input.profileCardId}`);
    for (const v of card.values) {
      const value = Array.isArray(v.value) ? v.value.join(", ") : v.value;
      const i = rec.fields.findIndex((f) => f.key === v.key);
      if (i >= 0) rec.fields[i] = { ...rec.fields[i]!, value, confidence: 1, confirmed: true };
    }
    for (const [key, value] of Object.entries(input.overrides ?? {})) {
      const i = rec.fields.findIndex((f) => f.key === key);
      if (i >= 0) rec.fields[i] = { ...rec.fields[i]!, value, confidence: 1, confirmed: true };
      else rec.fields.push({ key, value, confidence: 1, confirmed: true });
    }
    // What stands on the card stands in the form now.
    rec.summary.sensitivity = "sensitive";
    return Promise.resolve({ versionNumber: this.bump(rec, `filled with profile card ${card.id}`, ctx.now) });
  }

  createShareLink(ctx: McpContext, input: CreateShareLinkInput): Promise<{ url: string; expiresAt: string }> {
    for (const id of input.documentIds) this.docOrThrow(id);
    const id = this.nextId("share");
    const expiresAt = new Date(ctx.now.getTime() + input.expiresInDays * 86_400_000).toISOString();
    const url = `${this.baseUrl}/s/${id}`;
    this.shareLinks.push({
      id,
      url,
      documentIds: [...input.documentIds],
      expiresAt,
      hasPassword: input.password !== undefined,
      allowDownload: input.allowDownload,
    });
    return Promise.resolve({ url, expiresAt });
  }

  createPacket(ctx: McpContext, input: CreatePacketInput): Promise<CreatePacketOutput> {
    let title: string;
    let requirements: PacketTemplateSeed["requirements"];
    if ("templateId" in input) {
      const t = this.packetTemplates.find((x) => x.id === input.templateId);
      if (!t) throw new ToolError("error", `Unknown packet template: ${input.templateId.slice(0, 64)}`);
      title = t.title;
      requirements = t.requirements;
    } else {
      const rule = PURPOSE_RULES.find((r) => r.match.test(input.purpose));
      title = rule?.title ?? `Packet: ${input.purpose.slice(0, 60)}`;
      requirements = rule?.requirements ?? [{ label: "Photo ID", docTypes: ["id_card", "passport", "drivers_license"] }];
    }
    const today = ctx.now.toISOString().slice(0, 10);
    const docs = [...this.documents.values()].filter((d) => !d.summary.trashedAt);
    const items: CreatePacketOutput["items"] = requirements.map((req) => {
      const matches = docs
        .filter((d) => req.docTypes.includes(d.summary.type))
        .sort((a, b) => (b.summary.documentDate ?? "").localeCompare(a.summary.documentDate ?? ""));
      const valid = matches.filter((d) => {
        const exp = d.fields.find((f) => f.key === "expiryDate")?.value;
        return !(typeof exp === "string" && exp < today);
      });
      const min = req.minCount ?? 1;
      const status =
        matches.length === 0 ? "missing" : valid.length === 0 ? "expired" : valid.length < min ? "partial" : "found";
      const chosen = (valid.length > 0 ? valid : matches).slice(0, Math.max(min, 1));
      return { label: req.label, status, documentIds: chosen.map((d) => d.summary.id) };
    });
    const packet: CreatePacketOutput = { packetId: this.nextId("packet"), title, items };
    this.packets.push(structuredClone(packet));
    return Promise.resolve(packet);
  }

  createProposal(ctx: McpContext, proposal: Omit<Proposal, "id" | "status" | "createdAt" | "decidedAt">): Promise<Proposal> {
    const p: Proposal = {
      ...structuredClone(proposal),
      id: this.nextId("prop"),
      status: "pending",
      createdAt: ctx.now.toISOString(),
      decidedAt: null,
    };
    this.proposals.set(p.id, p);
    return Promise.resolve(structuredClone(p));
  }

  getProposal(_ctx: McpContext, id: string): Promise<Proposal | null> {
    const p = this.proposals.get(id);
    return Promise.resolve(p ? structuredClone(p) : null);
  }

  resolveProposal(
    ctx: McpContext,
    id: string,
    update: { status: "approved" | "rejected" | "expired"; resultVersion?: number },
  ): Promise<Proposal | null> {
    const p = this.proposals.get(id);
    if (!p || p.status !== "pending") return Promise.resolve(null);
    p.status = update.status;
    p.decidedAt = ctx.now.toISOString();
    if (update.resultVersion !== undefined) p.resultVersion = update.resultVersion;
    return Promise.resolve(structuredClone(p));
  }

  getProfileCard(_ctx: McpContext, id: string): Promise<ProfileCard | null> {
    const c = this.profileCards.find((x) => x.id === id);
    return Promise.resolve(c ? structuredClone(c) : null);
  }

  /**
   * What the app's Allow / Deny buttons do (POST /v1/proposals/:id/approve|reject): approving
   * executes the stored payload via `executeProposal` and records the resulting version.
   */
  async decideProposal(
    ctx: McpContext,
    id: string,
    decision: "approve" | "reject",
  ): Promise<{ proposal: Proposal; result?: ProposalResult }> {
    const p = this.proposals.get(id);
    if (!p) throw new Error(`Proposal not found: ${id}`);
    if (p.status !== "pending") throw new Error(`Proposal ${id} is already ${p.status}`);
    if (decision === "reject") {
      p.status = "rejected";
      p.decidedAt = ctx.now.toISOString();
      return { proposal: structuredClone(p) };
    }
    const result = await executeProposal(this, ctx, p);
    p.status = "approved";
    p.decidedAt = ctx.now.toISOString();
    if ("versionNumber" in result) p.resultVersion = result.versionNumber;
    return { proposal: structuredClone(p), result };
  }
}
