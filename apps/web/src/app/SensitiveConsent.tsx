import { useEffect, useRef, useState } from "react";
import { SENSITIVE_DOCUMENT_TYPES } from "@freedomscan/schema";
import { ConsentDialog } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";
import { nowIso } from "../lib/dates.ts";
import { NotAgreedError } from "../lib/errors.ts";
import { useServices } from "./services.tsx";

/** Whoever says no to the first of ten papers that come together is not asked nine more times. */
const NO_LASTS_MS = 2000;

/** Who agreed to it: somebody with an account, or whoever uses this browser without one. */
export const consentKey = (session: { session: { account: { id: string } } } | null): string => session?.session.account.id ?? "here";

/**
 * China edition: ID papers, medical records, bank papers … are kept only after somebody has agreed to that by itself, apart
 * from everything else. Asked before the first of them, once for this browser and once for an account: there they lie elsewhere.
 */
export function SensitiveConsent() {
  const { t } = useI18n();
  const { data, session, prefs, updatePrefs } = useServices();
  const key = consentKey(session);
  const agreed = Boolean(prefs.sensitiveConsent[key]);
  const [asking, setAsking] = useState(false);
  /** The open question: everything that is to be kept meanwhile waits for the same answer. */
  const question = useRef<{ answer: Promise<boolean>; give: (yes: boolean) => void } | null>(null);
  const refusedAt = useRef(-NO_LASTS_MS);

  useEffect(() => {
    if (agreed) return;
    data.beforeKeeping = async ({ type }) => {
      if (!SENSITIVE_DOCUMENT_TYPES.has(type)) return;
      if (performance.now() - refusedAt.current < NO_LASTS_MS) {
        refusedAt.current = performance.now();
        throw new NotAgreedError();
      }
      if (!question.current) {
        let give!: (yes: boolean) => void;
        question.current = { answer: new Promise<boolean>((resolve) => (give = resolve)), give };
        setAsking(true);
      }
      if (!(await question.current.answer)) throw new NotAgreedError();
    };
    return () => {
      data.beforeKeeping = undefined;
    };
  }, [data, agreed]);

  const answer = (yes: boolean) => {
    setAsking(false);
    if (yes) updatePrefs({ sensitiveConsent: { ...prefs.sensitiveConsent, [key]: nowIso() } });
    else refusedAt.current = performance.now();
    question.current?.give(yes);
    question.current = null;
  };

  return (
    <ConsentDialog open={asking} title={t("consent.papers")} agreeLabel={t("cards.consent.yes")} disagreeLabel={t("consent.papers.no")} onAgree={() => answer(true)} onDisagree={() => answer(false)}>
      <p>{t("consent.papers.what")}</p>
      <p>{t(data.kind === "local" ? "cards.consent.here" : "consent.papers.account")}</p>
      <p>{t("cards.consent.end")}</p>
    </ConsentDialog>
  );
}
