/** What every rule gets and returns. */
import type { Locale, RegionCode } from "@freedomscan/schema";
import type { Doc } from "./pages.ts";
import type { ReasonLang, Reasons } from "./reasons.ts";
import type { ProofKind, ProofSeverity, TextSpan } from "./types.ts";

export interface RuleContext {
  doc: Doc;
  locale?: Locale;
  region?: RegionCode;
  now: Date;
  lang: ReasonLang;
  r: Reasons;
}

export interface Finding {
  page: number;
  start: number;
  end: number;
  after: string | null;
  kind: ProofKind;
  severity: ProofSeverity;
  reason: string;
  confidence: number;
  options?: string[];
  related?: TextSpan[];
}

export type Rule = (c: RuleContext) => Finding[];
