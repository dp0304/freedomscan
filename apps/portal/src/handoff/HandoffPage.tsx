import { useEffect, useRef, useState } from "react";
import { closedKindOf } from "../api/errors.ts";
import { RETRY_UPLOAD, withRetry } from "../api/retry.ts";
import { buildUploads } from "../capture/buildPdf.ts";
import { PageCollector } from "../capture/PageCollector.tsx";
import { revokePage, type CapturedPage } from "../capture/types.ts";
import { useApp } from "../context.ts";
import { useBeforeUnload, useLoad } from "../lib/hooks.ts";
import { useHistoryView } from "../lib/useHistoryView.ts";
import { Stage } from "../ui/Art.tsx";
import { ClosedPage, LoadingPage } from "../ui/ClosedPage.tsx";
import { Banner, Button } from "../ui/controls.tsx";
import { Hero } from "../ui/Hero.tsx";
import { PageShell, useFocusOnChange } from "../ui/Layout.tsx";
import { SendingCard } from "../ui/SendingCard.tsx";

/** Generous cap so a phone never runs out of memory in one batch. */
const MAX_HANDOFF_PAGES = 50;

type Phase = "collect" | "sending" | "sent" | "finished";
type Nav = { name: "collect"; camera?: boolean; retakeOf?: string };

/** File name the computer receives, e.g. "Scan 2026-12-21 1405" (dates as YYYY-MM-DD, App. B). */
export function handoffFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Scan ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}`;
}

function HandoffFlow({ id }: { id: string }) {
  const { api, i18n } = useApp();
  const { t } = i18n;
  const nav = useHistoryView<Nav>({ name: "collect" });
  const [pages, setPages] = useState<CapturedPage[]>([]);
  const [phase, setPhase] = useState<Phase>("collect");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sentPages, setSentPages] = useState(0);
  const [closed, setClosed] = useState(false);
  const sentAny = useRef(false);
  const finished = useRef(false);
  const headingRef = useFocusOnChange<HTMLHeadingElement>(phase);

  useBeforeUnload(pages.length > 0 && phase !== "finished");

  // Closed without tapping Finish: tell the computer we're done anyway (best effort).
  useEffect(() => {
    const onHide = () => {
      if (sentAny.current && !finished.current) api.finishHandoffBeacon?.(id);
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [api, id]);

  async function send() {
    setPhase("sending");
    setError(null);
    setProgress(0);
    try {
      const { files } = await buildUploads(handoffFileName(), pages, { language: i18n.locale });
      const total = files.reduce((n, f) => n + Math.max(1, f.blob.size), 0) || 1;
      let done = 0;
      for (const f of files) {
        await withRetry(
          () => api.uploadHandoffFile(id, f, { onProgress: (x) => setProgress((done + x * Math.max(1, f.blob.size)) / total) }),
          { ...RETRY_UPLOAD, waitForOnline: true },
        );
        done += Math.max(1, f.blob.size);
      }
      sentAny.current = true;
      setSentPages((n) => n + pages.reduce((c, p) => c + p.pageCount, 0));
      pages.forEach(revokePage);
      setPages([]);
      setPhase("sent");
    } catch (e) {
      if (closedKindOf(e)) {
        setClosed(true);
        return;
      }
      setError(t("handoff.failed"));
      setPhase("collect");
    }
  }

  async function finish() {
    finished.current = true;
    try {
      await withRetry(() => api.finishHandoff(id), { attempts: 3, baseMs: 800, maxMs: 4000 });
    } catch {
      /* the computer already has the files; "done" only closes its waiting screen */
    }
    setPhase("finished");
  }

  if (closed) return <ClosedPage kind="expired" title={t("handoff.invalid.title")} body={t("handoff.invalid.body")} />;

  const count = pages.reduce((n, p) => n + p.pageCount, 0);
  let body;
  if (phase === "finished") {
    body = (
      <section className="message" aria-labelledby="handoff-title">
        <Stage scene="delivered" hue="emerald" />
        <h1 id="handoff-title" className="title" tabIndex={-1} ref={headingRef}>
          {t("handoff.finished.title")}
        </h1>
        <p className="lead">{t("handoff.finished.body")}</p>
      </section>
    );
  } else if (phase === "sent") {
    body = (
      <section className="message" aria-labelledby="handoff-title">
        <Stage scene="send_pc" hue="sky" />
        <h1 id="handoff-title" className="title" tabIndex={-1} ref={headingRef}>
          {t("handoff.sent.title")}
        </h1>
        <p className="lead">{t("handoff.sent.body", { count: sentPages })}</p>
        <div className="stack-buttons">
          <Button variant="hero" block icon="check" onClick={() => void finish()}>
            {t("handoff.finish")}
          </Button>
          <Button variant="secondary" icon="camera" block onClick={() => setPhase("collect")}>
            {t("handoff.more")}
          </Button>
        </div>
      </section>
    );
  } else {
    body = (
      <section aria-labelledby="handoff-title">
        <Hero id="handoff-title" headingRef={headingRef} title={t("handoff.title")} scene="send_pc" foot={<p>{t("handoff.once")}</p>}>
          <p>{t("handoff.body")}</p>
        </Hero>
        <PageCollector
          pages={pages}
          maxPages={MAX_HANDOFF_PAGES}
          face={{ scene: "hero", hue: "cobalt" }}
          camera={{ open: Boolean(nav.view.camera), ...(nav.view.retakeOf ? { retakeOf: nav.view.retakeOf } : {}) }}
          onCamera={(c) => {
            if (c.open) nav.push({ name: "collect", camera: true, ...(c.retakeOf ? { retakeOf: c.retakeOf } : {}) });
            else if (nav.view.camera) nav.back();
          }}
          disabled={phase === "sending"}
          onAdd={(p) => setPages((cur) => [...cur, ...p].slice(0, MAX_HANDOFF_PAGES))}
          onRemove={(p) => setPages((cur) => cur.filter((x) => x.id !== p.id))}
          onRestore={(p, i) =>
            setPages((cur) => {
              const next = [...cur];
              next.splice(i, 0, p);
              return next;
            })
          }
          onReplace={(pageId, page) => setPages((cur) => cur.map((x) => (x.id === pageId ? page : x)))}
          action={
            count > 0 && phase !== "sending" ? (
              <>
                {error ? <Banner tone="error">{error}</Banner> : null}
                <Button variant="hero" block icon="computer" onClick={() => void send()}>
                  {t("handoff.send", { count })}
                </Button>
              </>
            ) : null
          }
        />
        {phase === "sending" ? <SendingCard value={progress} text={t("handoff.sending", { percent: Math.round(progress * 100) })} /> : null}
      </section>
    );
  }
  return <PageShell footer="cta">{body}</PageShell>;
}

/** `/h/:id` — the phone side of "scan with phone, computer receives it" (§8.2.3). */
export default function HandoffPage({ id }: { id: string }) {
  const { api, i18n } = useApp();
  const { t } = i18n;
  const { state, reload } = useLoad((signal) => api.getHandoff(id, signal), `handoff:${id}`);
  if (state.status === "loading") return <LoadingPage />;
  const invalid = <ClosedPage kind="expired" title={t("handoff.invalid.title")} body={t("handoff.invalid.body")} />;
  if (state.status === "error") return closedKindOf(state.error) ? invalid : <ClosedPage kind="error" onRetry={reload} />;
  if (!state.data.valid) return invalid;
  return <HandoffFlow id={id} />;
}
