import type { HueName } from "@freedomscan/ui/tokens";
import type { ReactNode } from "react";
import type { ClosedKind } from "../api/errors.ts";
import { useApp } from "../context.ts";
import type { MessageKey } from "../i18n/types.ts";
import { Stage, type SceneArt } from "./Art.tsx";
import { Button, Spinner } from "./controls.tsx";
import { PageShell, type FooterKind } from "./Layout.tsx";

export type ClosedState = ClosedKind | "error";

const COPY: Record<ClosedState, { title: MessageKey; body: MessageKey; anon?: MessageKey; scene: SceneArt; hue: HueName }> = {
  expired: { title: "closed.expired.title", body: "closed.expired.body", anon: "closed.expired.bodyAnon", scene: "link_expired", hue: "amber" },
  full: { title: "closed.full.title", body: "closed.full.body", anon: "closed.expired.bodyAnon", scene: "packet", hue: "teal" },
  revoked: { title: "closed.revoked.title", body: "closed.revoked.body", anon: "closed.expired.bodyAnon", scene: "encrypt", hue: "amber" },
  not_found: { title: "closed.notFound.title", body: "closed.notFound.body", scene: "link_missing", hue: "sky" },
  error: { title: "closed.error.title", body: "closed.error.body", scene: "offline", hue: "ink" },
};

/** One thing to say: a picture, a title, a sentence and what to do next. */
export function MessagePage({ scene, hue, title, body, children, footer = "cta" }: { scene: SceneArt; hue: HueName; title: string; body: string; children?: ReactNode; footer?: FooterKind }) {
  return (
    <PageShell footer={footer}>
      <section className="message" aria-labelledby="message-title">
        <Stage scene={scene} hue={hue} />
        <h1 id="message-title" className="title">
          {title}
        </h1>
        <p className="lead">{body}</p>
        {children}
      </section>
    </PageShell>
  );
}

/** Friendly dead-end: what happened, what to do next. Never a raw error (§12.10, §13.17). */
export function ClosedPage({
  kind,
  owner,
  footer,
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
    <MessagePage scene={copy.scene} hue={copy.hue} title={title ?? t(copy.title)} body={bodyText} footer={footer}>
      {onRetry ? (
        <Button icon="retake" onClick={onRetry}>
          {t("common.tryAgain")}
        </Button>
      ) : null}
    </MessagePage>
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
