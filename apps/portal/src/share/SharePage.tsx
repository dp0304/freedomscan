import type { PublicShareView } from "@freedomscan/schema";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { closedKindOf, type ClosedKind } from "../api/errors.ts";
import { useApp } from "../context.ts";
import { useLoad } from "../lib/hooks.ts";
import { ClosedPage, LoadingPage } from "../ui/ClosedPage.tsx";
import { ArtIcon } from "../ui/Art.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { Banner, Button, Spinner } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageShell } from "../ui/Layout.tsx";
import { LockScreen } from "./LockScreen.tsx";

const Reader = lazy(() => import("./Reader.tsx"));

const REASONS = ["illegal", "fraud", "privacy", "other"] as const;
type Reason = (typeof REASONS)[number];

/** Report abuse (§8.11 CN 檢舉入口, §9.5) — shown in both editions, required in CN. */
export function ReportForm({ token }: { token: string }) {
  const { api, i18n } = useApp();
  const { t } = i18n;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<Reason>("illegal");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  if (state === "sent") {
    return (
      <p className="report-done" role="status">
        <Icon name="check" size={18} /> {t("share.report.thanks")}
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="report-link" onClick={() => setOpen(true)}>
        <Icon name="flag" size={18} />
        {t("footer.report")}
      </button>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    try {
      const text = details.trim();
      await api.reportShare(token, text ? `${reason}: ${text.slice(0, 1000)}` : reason);
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  return (
    <form className="report card" onSubmit={submit}>
      <fieldset>
        <legend className="card-title">{t("share.report.title")}</legend>
        <p className="muted small">{t("share.report.reason")}</p>
        {REASONS.map((r) => (
          <label key={r} className="check">
            <input type="radio" name="report-reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
            <span>{t(`share.report.${r}`)}</span>
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span className="field-label">{t("share.report.details")}</span>
        <textarea className="input" rows={3} value={details} maxLength={1000} onChange={(e) => setDetails(e.target.value)} />
      </label>
      {state === "failed" ? <Banner tone="error">{t("share.report.failed")}</Banner> : null}
      <div className="button-row">
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" loading={state === "sending"}>
          {t("share.report.send")}
        </Button>
      </div>
    </form>
  );
}

function SharedDocuments({ view }: { view: PublicShareView }) {
  const { env, i18n } = useApp();
  const { t } = i18n;
  const docs = view.documents ?? [];
  const [active, setActive] = useState(0);
  const doc = docs[Math.min(active, docs.length - 1)];

  return (
    <section aria-labelledby="share-title">
      <header className="intro">
        <Avatar name={view.ownerDisplayName} size={48} />
        <div className="intro-text">
          <h1 id="share-title" className="title">
            {view.title}
          </h1>
          <p className="intro-meta">
            <span>{t("share.sharedBy", { owner: view.ownerDisplayName })}</span>
            <span aria-hidden="true"> · </span>
            <span>{t("share.until", { date: i18n.formatDate(view.expiresAt, "medium") })}</span>
          </p>
        </div>
      </header>
      {!view.allowDownload ? (
        <p className="note" data-hue="ink">
          <Icon name="visibility" size={20} />
          <span>{t("share.viewOnly", { owner: view.ownerDisplayName })}</span>
        </p>
      ) : null}
      {view.watermarkText ? <p className="sr-only">{t("share.watermark", { text: view.watermarkText })}</p> : null}

      {docs.length > 1 ? (
        <nav className="doc-tabs" aria-label={t("share.documents")}>
          {docs.map((d, i) => (
            <button key={d.id} type="button" className={`doc-tab${i === active ? " is-active" : ""}`} aria-current={i === active ? "page" : undefined} onClick={() => setActive(i)}>
              <ArtIcon name="pdf" size={26} />
              <span>{d.title}</span>
              <span className="doc-tab-meta">{t("share.pages", { count: d.pages })}</span>
            </button>
          ))}
        </nav>
      ) : null}

      {doc ? (
        <Suspense
          fallback={
            <div className="loading-block">
              <Spinner label={t("share.loadingDoc")} />
            </div>
          }
        >
          {/* The server has written the note into the file, where nobody can take it off. Only the demo's files are without. */}
          <Reader key={doc.id} doc={doc} allowDownload={view.allowDownload} {...(env.demo && view.watermarkText ? { watermark: view.watermarkText } : {})} />
        </Suspense>
      ) : null}
    </section>
  );
}

/** `/s/:token` — clean share reader with lock screens (§8.11). */
export default function SharePage({ token }: { token: string }) {
  const { api } = useApp();
  const { state, reload, setState } = useLoad((signal) => api.getShare(token, signal), `share:${token}`);
  const [closed, setClosed] = useState<ClosedKind | null>(null);
  const initialCode = new URLSearchParams(window.location.search).get("pwd") ?? new URLSearchParams(window.location.search).get("code");

  if (closed) return <ClosedPage kind={closed} footer="shared" />;
  if (state.status === "loading") return <LoadingPage footer="shared" />;
  if (state.status === "error") {
    const kind = closedKindOf(state.error);
    return kind ? <ClosedPage kind={kind} footer="shared" /> : <ClosedPage kind="error" footer="shared" onRetry={reload} />;
  }
  const view = state.data;
  return (
    <PageShell footer="shared" wide={!view.locked} footerExtra={<ReportForm token={token} />}>
      {view.locked ? (
        <LockScreen token={token} view={view} initialCode={initialCode} onUnlocked={(v) => setState({ status: "ready", data: v })} onClosed={setClosed} />
      ) : (
        <SharedDocuments view={view} />
      )}
    </PageShell>
  );
}
