import type { InboxItem, PublicInboxView } from "@freedomscan/schema";
import { useState } from "react";
import { useApp } from "../context.ts";
import { Stage } from "../ui/Art.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { Banner, Button } from "../ui/controls.tsx";
import { ExternalLink } from "../ui/Layout.tsx";

/** Items whose content is sensitive personal information under PIPL (§9.1, §9.4). */
const SENSITIVE_MODES = new Set<NonNullable<InboxItem["suggestedMode"]>>(["id_card", "passport", "medical_record", "tax_form", "insurance_card"]);

export function sensitiveItems(items: InboxItem[]): InboxItem[] {
  return items.filter((i) => i.suggestedMode && SENSITIVE_MODES.has(i.suggestedMode));
}

/**
 * CN edition consent (§9.4, §12.6 "consent screen"): plain-language notice before anything is
 * collected; agree and disagree equally prominent; sensitive personal information needs its own tick.
 */
export function ConsentView({ view, onAgree }: { view: PublicInboxView; onAgree(): void }) {
  const { env, i18n } = useApp();
  const { t } = i18n;
  const [declined, setDeclined] = useState(false);
  const [sensitiveOk, setSensitiveOk] = useState(false);
  const [missingTick, setMissingTick] = useState(false);
  const sensitive = sensitiveItems(view.items);
  const contact =
    view.verification === "phone" ? t("consent.contactPhone") : view.verification === "email" ? t("consent.contactEmail") : t("consent.contactNone");

  if (declined) {
    return (
      <section className="message" aria-labelledby="consent-title">
        <Stage scene="packet" hue="teal" />
        <h1 id="consent-title" className="title">
          {t("consent.title")}
        </h1>
        <p className="lead">{t("consent.declined")}</p>
        <Button variant="secondary" onClick={() => setDeclined(false)}>
          {t("consent.reconsider")}
        </Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="consent-title">
      <header className="intro">
        <Avatar name={view.ownerDisplayName} size={48} />
        <div className="intro-text">
          <h1 id="consent-title" className="title">
            {t("consent.title")}
          </h1>
          <p className="intro-meta">{t("inbox.title", { owner: view.ownerDisplayName })}</p>
        </div>
      </header>
      <p className="lead">{t("consent.body", { contact, owner: view.ownerDisplayName })}</p>
      {sensitive.length > 0 ? (
        <label className="check card">
          <input
            type="checkbox"
            checked={sensitiveOk}
            onChange={(e) => {
              setSensitiveOk(e.target.checked);
              setMissingTick(false);
            }}
          />
          <span>{t("consent.sensitive", { items: sensitive.map((i) => i.name).join(i18n.locale.startsWith("zh") ? "、" : ", ") })}</span>
        </label>
      ) : null}
      {missingTick ? <Banner tone="warning">{t("consent.sensitiveRequired")}</Banner> : null}
      {env.privacyUrl ? (
        <p>
          <ExternalLink href={env.privacyUrl}>{t("consent.policy")}</ExternalLink>
        </p>
      ) : null}
      <div className="button-row equal">
        <Button variant="secondary" onClick={() => setDeclined(true)}>
          {t("consent.disagree")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            if (sensitive.length > 0 && !sensitiveOk) {
              setMissingTick(true);
              return;
            }
            onAgree();
          }}
        >
          {t("consent.agree")}
        </Button>
      </div>
    </section>
  );
}
