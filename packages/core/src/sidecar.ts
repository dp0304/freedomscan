/** `.md` sidecars (§8.9.2) and the CSV index for "export all" (§8.9.7). */
import { DOCUMENT_FIELDS, type DocumentMeta, type Field } from "@freedomscan/schema";
import { maskValue, redactText } from "./pii.ts";

const PLAIN = /^[A-Za-z0-9\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af][A-Za-z0-9\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af _./&-]*$/;
const RESERVED = /^(?:true|false|yes|no|on|off|null|~|y|n)$/i;

/** YAML scalar: plain when unambiguous, otherwise a JSON (= YAML double-quoted) string. */
export function yamlScalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const numberLike = /^[-+.]?(?:\d[\d_]*)?(?:\.\d*)?(?:e[-+]?\d+)?$/i.test(s) || /^0[xo]/i.test(s) || /^\d{1,2}:\d{2}/.test(s) || /^\d{4}-\d{2}-\d{2}[T ]/.test(s);
  if (PLAIN.test(s) && !RESERVED.test(s) && !numberLike && !/^[.-]/.test(s) && !/\s$/.test(s) && !/: |#/.test(s)) return s;
  return JSON.stringify(s);
}

function yamlValue(v: Field["value"]): string {
  return Array.isArray(v) ? `[${v.map(yamlScalar).join(", ")}]` : yamlScalar(v);
}

function sensitiveKeys(meta: DocumentMeta): Set<string> {
  return new Set((DOCUMENT_FIELDS[meta.type] ?? []).filter((d) => d.sensitive).map((d) => d.key));
}

function shown(meta: DocumentMeta, f: Field, includeSensitive: boolean, sens: Set<string>): Field["value"] {
  if (includeSensitive || !sens.has(f.key) || f.value === null || typeof f.value === "number" || typeof f.value === "boolean") return f.value;
  return Array.isArray(f.value) ? f.value.map((x) => maskValue(x)) : maskValue(String(f.value));
}

/**
 * `.md` sidecar: YAML front matter (fields) + full text (§8.9.2). Sensitive field values are masked
 * and sensitive documents' text is redacted unless `includeSensitive` is set.
 */
export function toSidecarMarkdown(meta: DocumentMeta, pages: { page: number; text: string }[], opts: { includeSensitive?: boolean } = {}): string {
  const inc = !!opts.includeSensitive;
  const sens = sensitiveKeys(meta);
  const lines: string[] = ["---"];
  lines.push(`schema: ${yamlScalar(meta.schema)}`);
  lines.push(`id: ${yamlScalar(meta.id)}`);
  lines.push(`title: ${yamlScalar(meta.title)}`);
  lines.push(`type: ${meta.type}`);
  if (meta.documentDate) lines.push(`date: ${meta.documentDate}`);
  lines.push(`captured: ${yamlScalar(meta.capturedAt)}`);
  lines.push(`folder: ${yamlScalar(meta.folder)}`);
  lines.push(`tags: [${(meta.tags ?? []).map(yamlScalar).join(", ")}]`);
  lines.push(`sensitivity: ${meta.sensitivity}`);
  lines.push(`pages: ${meta.pages}`);
  if (meta.language) lines.push(`language: ${yamlScalar(meta.language)}`);
  if (meta.fields?.length) {
    lines.push("fields:");
    for (const f of meta.fields) {
      lines.push(`  ${f.key}: ${yamlValue(shown(meta, f, inc, sens))}`);
      if (f.currency) lines.push(`  ${f.key}_currency: ${f.currency}`);
    }
  }
  if (meta.reminders?.length) {
    lines.push("reminders:");
    for (const r of meta.reminders) {
      lines.push(`  - kind: ${r.kind}`);
      lines.push(`    due: ${r.dueDate}`);
      if (r.fieldKey) lines.push(`    field: ${yamlScalar(r.fieldKey)}`);
      if (r.enabled === false) lines.push("    enabled: false");
    }
  }
  lines.push("---", "", `# ${meta.title}`, "");
  const redact = meta.sensitivity === "sensitive" && !inc;
  for (const p of [...pages].sort((a, b) => a.page - b.page)) {
    lines.push(`## Page ${p.page}`, "");
    const text = (redact ? redactText(p.text ?? "", { region: meta.region }) : p.text ?? "").replace(/\r\n?/g, "\n").trimEnd();
    lines.push(text, "");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const AMOUNT_KEYS = ["total", "amount", "amountDue", "netPay", "monthlyRent", "premium", "closingBalance"];
const PARTY_KEYS = ["vendor", "issuer", "institution", "bank", "employer", "payer", "insurer", "landlord", "company"];
const EXPIRY_KEYS = ["expiryDate", "validUntil", "warrantyExpiry", "renewalDate", "dueDate"];

/** RFC 4180 field; values starting with = + - @ are prefixed with ' to defuse spreadsheet formulas. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV index for "export all" (§8.9.7). CRLF line endings; sensitive field values masked. */
export function toCsvIndex(metas: DocumentMeta[], opts: { includeSensitive?: boolean; bom?: boolean } = {}): string {
  const header = ["id", "title", "type", "documentDate", "folder", "tags", "sensitivity", "pages", "capturedAt", "amount", "currency", "counterparty", "expires", "fields"];
  const rows = [header.join(",")];
  for (const m of metas) {
    const sens = sensitiveKeys(m);
    const get = (keys: string[]) => keys.map((k) => m.fields.find((f) => f.key === k)).find((f) => f && f.value !== null && f.value !== "");
    const amount = get(AMOUNT_KEYS);
    const party = get(PARTY_KEYS);
    const exp = get(EXPIRY_KEYS);
    const fields: Record<string, unknown> = {};
    for (const f of m.fields) fields[f.key] = shown(m, f, !!opts.includeSensitive, sens);
    rows.push(
      [
        m.id, m.title, m.type, m.documentDate ?? "", m.folder, (m.tags ?? []).join("; "), m.sensitivity, m.pages, m.capturedAt,
        typeof amount?.value === "number" ? amount.value : "", amount?.currency ?? "", party ? String(party.value) : "", exp ? String(exp.value) : "",
        m.fields.length ? JSON.stringify(fields) : "",
      ].map(csvCell).join(","),
    );
  }
  return (opts.bom ? "\ufeff" : "") + rows.join("\r\n") + "\r\n";
}
