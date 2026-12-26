import { detectPii, type PiiKind } from "@freedomscan/core";
import { SENSITIVE_DOCUMENT_TYPES, type DocumentType } from "@freedomscan/schema";
import type { AiInputs, AiSource, AiTaskName } from "./client-types.ts";

/** Is this private enough to ask before it is sent (§8.17: IDs, medical, tax, bank)? */

/** Numbers that open an account or an identity. Phone numbers and addresses are on every letter: named, not asked about. */
const HIGH_RISK: ReadonlySet<PiiKind> = new Set<PiiKind>(["us_ssn", "cn_resident_id", "tw_national_id", "credit_card", "iban", "bank_account", "passport_number"]);

export interface Privacy {
  sensitive: boolean;
  /** Documents that are marked or are of a sensitive type. */
  documentIds: string[];
  personalData: { kind: PiiKind; count: number }[];
}

export function hasPrivateNumber(text: string): boolean {
  return detectPii(text).some((m) => HIGH_RISK.has(m.kind));
}

function sourcesOf<K extends AiTaskName>(task: K, input: AiInputs[K]): AiSource[] {
  if (task === "ask") return (input as AiInputs["ask"]).documents.map((d) => ({ documentId: d.id, type: d.type, sensitive: d.sensitive }));
  const { sources = [], type } = input as { sources?: AiSource[]; type?: DocumentType };
  return type ? [...sources, { type }] : sources;
}

/** `text`: what would be sent; `only`: the documents of the input that are really sent, if not all. */
export function privacyOf<K extends AiTaskName>(task: K, input: AiInputs[K], text: string, only?: readonly string[]): Privacy {
  const marked = sourcesOf(task, input).filter((s) => (s.sensitive || (s.type && SENSITIVE_DOCUMENT_TYPES.has(s.type))) && (!only || !s.documentId || only.includes(s.documentId)));
  const seen = new Map<PiiKind, Set<string>>();
  for (const m of detectPii(text)) seen.set(m.kind, (seen.get(m.kind) ?? new Set()).add(m.text));
  const personalData = [...seen].map(([kind, values]) => ({ kind, count: values.size }));
  return {
    sensitive: marked.length > 0 || personalData.some((p) => HIGH_RISK.has(p.kind)),
    documentIds: marked.flatMap((s) => (s.documentId ? [s.documentId] : [])),
    personalData,
  };
}
