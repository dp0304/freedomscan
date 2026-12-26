import { useMemo } from "react";
import type { RuleWords } from "@freedomscan/core";
import { useI18n, type I18nValue } from "../../i18n/index.tsx";

/** The words of the app for the sentences that core makes of a rule. */
export const ruleWords = ({ locale, t, labels, fmt }: I18nValue): RuleWords => ({ locale, t, docType: labels.docType, number: fmt.number });

export function useRuleWords(): RuleWords {
  const i18n = useI18n();
  return useMemo(() => ruleWords(i18n), [i18n]);
}
