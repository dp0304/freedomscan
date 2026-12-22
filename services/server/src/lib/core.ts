import * as core from "@freedomscan/core";
import type { ParsedQuery, PlannedFolder, RuleSubject, PacketCandidate, ReviewOutcome } from "@freedomscan/core";
import {
  ALWAYS_CREATED_FOLDERS,
  DEFAULT_REMINDER_LEAD_TIMES,
  DOCUMENT_FIELDS,
  DocumentType,
  MAX_FILE_NAME_LENGTH,
  MISTAKE_REVIEW_INTERVAL_DAYS,
  PACKET_STALE_DEFAULT_DAYS,
  REMINDERS_OFF_BY_DEFAULT,
  SENSITIVE_DOCUMENT_TYPES,
  SENSITIVE_FOLDER_KEYS,
  USE_CASE_FOLDERS,
  type DefaultFolderSpec,
  type DocumentMeta,
  type FieldFilter,
  type FilingRule,
  type Mistake,
  type PacketItem,
  type PacketTemplate,
  type ReminderSpec,
  type RuleCondition,
  type Sensitivity,
  type UseCase,
} from "@freedomscan/schema";
import { withFallback } from "./adapt.ts";
import { addDays, addMonths, isoDate, parseIsoDate } from "../util/time.ts";

/** The subset of @freedomscan/core the server uses — real implementation first, small fallbacks second. */
export interface CoreLib {
  planDefaultFolders(uses: UseCase[], year: number): PlannedFolder[];
  parseSearchQuery(q: string): ParsedQuery;
  evaluateRules(subject: RuleSubject, rules: FilingRule[]): FilingRule | null;
  generateReminders(doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">, now: Date): ReminderSpec[];
  nextFireDate(spec: ReminderSpec, now: Date): Date | null;
  scheduleReview(
    m: Pick<Mistake, "status" | "step" | "nextReviewDate">,
    outcome: ReviewOutcome,
    now: Date,
  ): Pick<Mistake, "status" | "step" | "nextReviewDate">;
  matchPacket(template: PacketTemplate, docs: PacketCandidate[], now: Date): PacketItem[];
  defaultSensitivity(type: DocumentType, folderSensitive: boolean): Sensitivity;
  sanitizeFileName(name: string, maxLength?: number): string;
  uniqueFileName(name: string, taken: Iterable<string>): string;
  toCsvIndex(metas: DocumentMeta[]): string;
  maskValue(value: string, visible?: number): string;
}

// ---------------------------------------------------------------------------------------------
// Fallbacks (used only while @freedomscan/core is a stub)
// ---------------------------------------------------------------------------------------------

export function planDefaultFoldersFallback(uses: UseCase[]): PlannedFolder[] {
  const out: PlannedFolder[] = [];
  const seen = new Set<string>();
  const add = (s: DefaultFolderSpec) => {
    if (seen.has(s.key)) return;
    seen.add(s.key);
    out.push({
      key: s.key,
      parent: s.parent ?? null,
      sensitive: !!s.sensitive || SENSITIVE_FOLDER_KEYS.has(s.key),
      shared: !!s.shared,
      isYear: !!s.isYear,
    });
  };
  ALWAYS_CREATED_FOLDERS.forEach(add);
  for (const u of uses) USE_CASE_FOLDERS[u].forEach(add);
  return out;
}

const FILTER_RE = /^([A-Za-z_][\w.]*)(>=|<=|!=|:|>|<|=)(.+)$/;

export function parseSearchQueryFallback(q: string): ParsedQuery {
  const out: ParsedQuery = { text: "", terms: [], phrases: [], filters: [], types: [], folders: [], tags: [] };
  const rest: string[] = [];
  for (const m of q.matchAll(/"([^"]*)"|(\S+)/g)) {
    if (m[1] !== undefined) {
      const p = m[1].trim();
      if (p) out.phrases.push(p);
      continue;
    }
    const tok = m[2]!;
    const f = FILTER_RE.exec(tok);
    if (!f) {
      rest.push(tok);
      continue;
    }
    const key = f[1]!;
    const op = f[2]!;
    const raw = f[3]!.replace(/^"|"$/g, "");
    const lk = key.toLowerCase();
    if (op === ":" && lk === "type" && DocumentType.safeParse(raw).success) out.types.push(raw as DocumentType);
    else if (op === ":" && (lk === "tag" || lk === "tags")) out.tags.push(raw);
    else if (op === ":" && (lk === "folder" || lk === "in")) out.folders.push(raw);
    else {
      const num = Number(raw);
      const isNum = raw.trim() !== "" && Number.isFinite(num);
      const fop: FieldFilter["op"] = op === ":" ? (isNum ? "=" : "~") : (op as FieldFilter["op"]);
      out.filters.push({ key, op: fop, value: isNum && fop !== "~" ? num : raw });
    }
  }
  out.terms = rest;
  out.text = rest.join(" ");
  return out;
}

function subjectValue(s: RuleSubject, field: string): unknown {
  switch (field) {
    case "type":
      return s.type;
    case "folder":
      return s.folderId;
    case "title":
      return s.title;
    case "text":
      return s.text;
    case "tag":
    case "tags":
      return s.tags;
    default:
      return s.fields.find((f) => f.key === field)?.value ?? undefined;
  }
}

function cmp(a: unknown, b: unknown): number | null {
  const na = typeof a === "number" ? a : typeof a === "string" && a.trim() !== "" ? Number(a) : NaN;
  const nb = typeof b === "number" ? b : typeof b === "string" && b.trim() !== "" ? Number(b) : NaN;
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  return null;
}

function evalCondition(s: RuleSubject, c: RuleCondition): boolean {
  const v = subjectValue(s, c.field);
  if (c.op === "exists") return v !== undefined && v !== null && v !== "";
  if (v === undefined || v === null) return c.op === "neq";
  const values = Array.isArray(v) ? v : [v];
  const target = c.value;
  const lower = (x: unknown) => String(x).toLocaleLowerCase();
  const any = (pred: (x: unknown) => boolean) => values.some(pred);
  const order = (test: (r: number) => boolean) =>
    any((x) => {
      const r = cmp(x, target);
      return r !== null && test(r);
    });
  switch (c.op) {
    case "eq":
      return any((x) => lower(x) === lower(target));
    case "neq":
      return !any((x) => lower(x) === lower(target));
    case "contains":
      return any((x) => lower(x).includes(lower(target)));
    case "gt":
      return order((r) => r > 0);
    case "gte":
      return order((r) => r >= 0);
    case "lt":
      return order((r) => r < 0);
    case "lte":
      return order((r) => r <= 0);
  }
}

export function evaluateRulesFallback(subject: RuleSubject, rules: FilingRule[]): FilingRule | null {
  const sorted = rules.filter((r) => r.enabled).sort((a, b) => a.order - b.order);
  for (const r of sorted) {
    const results = r.conditions.map((c) => evalCondition(subject, c));
    if (r.match === "all" ? results.every(Boolean) : results.some(Boolean)) return r;
  }
  return null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function generateRemindersFallback(doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">, now: Date): ReminderSpec[] {
  const today = isoDate(now);
  const out: ReminderSpec[] = [];
  for (const def of DOCUMENT_FIELDS[doc.type] ?? []) {
    if (!def.reminder) continue;
    const field = doc.fields.find((f) => f.key === def.key);
    if (!field || typeof field.value !== "string" || !ISO_DATE.test(field.value) || field.value < today) continue;
    out.push({
      kind: def.reminder,
      fieldKey: def.key,
      dueDate: field.value,
      leadTimes: DEFAULT_REMINDER_LEAD_TIMES[def.reminder],
      enabled: !REMINDERS_OFF_BY_DEFAULT.has(def.reminder),
    });
  }
  return out;
}

/** Reminders fire at 09:00 UTC on the lead day. */
export function nextFireDateFallback(spec: ReminderSpec, now: Date): Date | null {
  const due = parseIsoDate(spec.dueDate);
  const times = (spec.leadTimes.length ? spec.leadTimes : [{ days: 0 }]).map((lt) => {
    let d = due;
    if (lt.months) d = addMonths(d, -lt.months);
    if (lt.days) d = addDays(d, -lt.days);
    return new Date(d.getTime() + 9 * 3_600_000);
  });
  const future = times.filter((t) => t.getTime() > now.getTime()).sort((a, b) => a.getTime() - b.getTime());
  return future[0] ?? null;
}

export function scheduleReviewFallback(
  m: Pick<Mistake, "status" | "step" | "nextReviewDate">,
  outcome: ReviewOutcome,
  now: Date,
): Pick<Mistake, "status" | "step" | "nextReviewDate"> {
  const iv = MISTAKE_REVIEW_INTERVAL_DAYS;
  if (outcome === "mastered") return { status: "mastered", step: m.step, nextReviewDate: null };
  if (outcome === "again") return { status: "reviewing", step: 0, nextReviewDate: isoDate(addDays(now, iv[0])) };
  const step = m.step + 1;
  if (step >= iv.length) return { status: "mastered", step: iv.length - 1, nextReviewDate: null };
  return { status: "reviewing", step, nextReviewDate: isoDate(addDays(now, iv[step]!)) };
}

const EXPIRY_KEYS = ["expiryDate", "validUntil", "warrantyExpiry", "passportExpiry"];

export function matchPacketFallback(template: PacketTemplate, docs: PacketCandidate[], now: Date): PacketItem[] {
  const today = isoDate(now);
  return template.requirements.map((r) => {
    const matches = docs.filter((d) => r.docTypes.includes(d.type));
    const dateOf = (d: PacketCandidate): string | null => {
      if (r.ageField) {
        const v = d.fields.find((f) => f.key === r.ageField)?.value;
        if (typeof v === "string" && ISO_DATE.test(v)) return v;
      }
      return d.documentDate ?? null;
    };
    const expired = (d: PacketCandidate) =>
      d.fields.some((f) => EXPIRY_KEYS.includes(f.key) && typeof f.value === "string" && ISO_DATE.test(f.value) && f.value < today);
    const maxAge = r.maxAgeDays ?? null;
    const cutoff = maxAge ? isoDate(addDays(now, -maxAge)) : null;
    const fresh = matches.filter((d) => !expired(d) && (!cutoff || ((dateOf(d) ?? "") >= cutoff)));
    const need = r.minCount ?? 1;
    const sorted = [...fresh].sort((a, b) => (dateOf(b) ?? "").localeCompare(dateOf(a) ?? ""));
    const take = sorted.slice(0, r.maxCount ?? Math.max(need, sorted.length));
    let status: PacketItem["status"];
    let detail: string | undefined;
    if (fresh.length >= need) status = "found";
    else if (fresh.length > 0) {
      status = "partial";
      detail = `found ${fresh.length} of ${need}`;
    } else if (matches.length > 0) {
      status = "expired";
      detail = cutoff ? `older than ${maxAge ?? PACKET_STALE_DEFAULT_DAYS} days or expired` : "expired";
    } else status = "missing";
    return {
      requirementId: r.id,
      label: r.label,
      status,
      documentIds: (take.length ? take : matches.slice(0, 1)).map((d) => d.id),
      ...(detail ? { detail } : {}),
    };
  });
}

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

export function sanitizeFileNameFallback(name: string, maxLength: number = MAX_FILE_NAME_LENGTH): string {
  let s = name.normalize("NFC").replace(ILLEGAL, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^[.\s]+|[.\s]+$/g, "");
  if (s.length > maxLength) s = s.slice(0, maxLength).trim();
  return s || "Untitled";
}

export function uniqueFileNameFallback(name: string, taken: Iterable<string>): string {
  const set = new Set([...taken].map((t) => t.toLocaleLowerCase()));
  if (!set.has(name.toLocaleLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const hasExt = dot > 0 && name.length - dot <= 6;
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : "";
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!set.has(candidate.toLocaleLowerCase())) return candidate;
  }
}

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsvIndexFallback(metas: DocumentMeta[]): string {
  const header = ["id", "title", "type", "documentDate", "capturedAt", "folder", "tags", "pages", "sensitivity", "version", "fields"];
  const rows = metas.map((m) =>
    [
      m.id,
      m.title,
      m.type,
      m.documentDate ?? "",
      m.capturedAt,
      m.folder,
      m.tags,
      m.pages,
      m.sensitivity,
      m.version.number,
      m.fields.map((f) => `${f.key}=${Array.isArray(f.value) ? f.value.join("|") : (f.value ?? "")}`).join("; "),
    ]
      .map(csv)
      .join(","),
  );
  return `${[header.join(","), ...rows].join("\r\n")}\r\n`;
}

export function maskValueFallback(value: string, visible = 4): string {
  if (value.length <= visible) return "•".repeat(value.length);
  return "•".repeat(value.length - visible) + value.slice(-visible);
}

// ---------------------------------------------------------------------------------------------

export function createCoreLib(): CoreLib {
  return {
    planDefaultFolders: withFallback(
      "core.planDefaultFolders",
      (uses: UseCase[], year: number) => core.planDefaultFolders(uses, { year }),
      (uses: UseCase[]) => planDefaultFoldersFallback(uses),
    ),
    parseSearchQuery: withFallback("core.parseSearchQuery", core.parseSearchQuery, parseSearchQueryFallback),
    evaluateRules: withFallback("core.evaluateRules", core.evaluateRules, evaluateRulesFallback),
    generateReminders: withFallback(
      "core.generateReminders",
      (doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">, now: Date) => core.generateReminders(doc, { now }),
      generateRemindersFallback,
    ),
    nextFireDate: withFallback("core.nextFireDate", core.nextFireDate, nextFireDateFallback),
    scheduleReview: withFallback("core.scheduleReview", core.scheduleReview, scheduleReviewFallback),
    matchPacket: withFallback(
      "core.matchPacket",
      (t: PacketTemplate, d: PacketCandidate[], now: Date) => core.matchPacket(t, d, { now }),
      matchPacketFallback,
    ),
    defaultSensitivity: withFallback("core.defaultSensitivity", core.defaultSensitivity, (type: DocumentType, folderSensitive: boolean) =>
      SENSITIVE_DOCUMENT_TYPES.has(type) || folderSensitive ? "sensitive" : "normal",
    ),
    sanitizeFileName: withFallback("core.sanitizeFileName", core.sanitizeFileName, sanitizeFileNameFallback),
    uniqueFileName: withFallback("core.uniqueFileName", core.uniqueFileName, uniqueFileNameFallback),
    toCsvIndex: withFallback("core.toCsvIndex", core.toCsvIndex, toCsvIndexFallback),
    maskValue: withFallback("core.maskValue", core.maskValue, maskValueFallback),
  };
}
