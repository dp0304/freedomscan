import type { ClosedKind } from "../api/errors.ts";
import { useApp } from "../context.ts";
import type { MessageKey } from "../i18n/types.ts";
import { Button, Spinner } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { PageShell, type FooterKind } from "./Layout.tsx";

export type ClosedState = ClosedKind | "error";

const COPY: Record<ClosedState, { title: MessageKey; body: MessageKey; anon?: MessageKey }> = {
  expired: { title: "closed.expired.title", body: "closed.expired.body", anon: "closed.expired.bodyAnon" },
  full: { title: "closed.full.title", body: "closed.full.body", anon: "closed.expired.bodyAnon" },
  revoked: { title: "closed.revoked.title", body: "closed.revoked.body", anon: "closed.expired.bodyAnon" },
  not_found: { title: "closed.notFound.title", body: "closed.notFound.body" },
  error: { title: "closed.error.title", body: "closed.error.body" },
};

/** Friendly dead-end: what happened, what to do next. Never a raw error (§12.10, §13.17). */
export function ClosedPage({
  kind,
  owner,
  footer = "cta",
  onRetry,
  title,
  body,
}: {
  kind: ClosedState;
  owner?: string;
  footer?: FooterKind;
  onRetry?: () => void;
  title?: string;
  body?: string;
}) {
  const { t } = useApp().i18n;
  const copy = COPY[kind];
  const bodyText = body ?? (owner || !copy.anon ? t(copy.body, { owner: owner ?? "" }) : t(copy.anon));
  return (
    <PageShell footer={footer}>
      <section className="closed" aria-labelledby="closed-title">
        <Icon name={kind === "error" ? "offline" : kind === "not_found" ? "info" : "lock"} size={48} className="closed-icon" />
        <h1 id="closed-title" className="title">
          {title ?? t(copy.title)}
        </h1>
        <p className="lead">{bodyText}</p>
        {onRetry ? (
          <Button variant="secondary" icon="retake" onClick={onRetry}>
            {t("common.tryAgain")}
          </Button>
        ) : null}
      </section>
    </PageShell>
  );
}

export function LoadingPage({ footer = "cta" }: { footer?: FooterKind }) {
  const { t } = useApp().i18n;
  return (
    <PageShell footer={footer}>
      <div className="loading-block">
        <Spinner label={t("common.loading")} />
      </div>
    </PageShell>
  );
}
