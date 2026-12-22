import { useCallback, useEffect, useRef, useState } from "react";
import type { HandoffEvent, HandoffSession } from "@freedomscan/schema";
import { Banner, Button, Dialog, Icon, Spinner, useToast } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";
import { AccountRequired } from "../components/states.tsx";
import { displayPath } from "../components/folders.tsx";
import { useI18n } from "../i18n/index.tsx";
import { prepareDocument } from "../features/upload/ingest.ts";
import { ApiRequestError, errorMessage } from "../lib/errors.ts";
import { QrCode } from "../lib/qr.tsx";

type Phase = "starting" | "waiting" | "connected" | "done" | "expired" | "failed" | "account" | "noServer";

interface Received {
  fileId: string;
  name: string;
  pages: number;
  savedTo?: string;
  error?: string;
}

/**
 * "Scan with phone" (§8.18): the server creates a one-time session, the phone opens the QR URL,
 * and files stream back to this window over Server-Sent Events.
 * Works without an account (§8.2.3): anonymous sessions are one-time and short-lived, so local mode
 * only needs a server address. Received files are saved wherever the library lives.
 */
export default function ScanWithPhoneDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, fmt } = useI18n();
  const { api, config, publicClient, data } = useServices();
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>("starting");
  const [session, setSession] = useState<HandoffSession | null>(null);
  const [received, setReceived] = useState<Received[]>([]);
  const [error, setError] = useState<string | null>(null);
  const sourceRef = useRef<EventSource | null>(null);

  const client = api ?? (config.apiBaseUrl ? publicClient(config.apiBaseUrl) : null);

  const importFile = useCallback(
    async (ev: Extract<HandoffEvent, { kind: "file" }>) => {
      setReceived((r) => [...r, { fileId: ev.fileId, name: ev.fileName, pages: ev.pages }]);
      try {
        const res = await fetch(new URL(ev.downloadUrl, `${client?.baseUrl ?? location.origin}/`).toString());
        if (!res.ok) throw new Error(res.statusText);
        const blob = await res.blob();
        const file = new File([blob], ev.fileName, { type: blob.type || "application/pdf" });
        const folders = await data.listFolders();
        const input = await prepareDocument(file, { locale, folders });
        const doc = await data.createDocument({ ...input, source: { kind: "phone_handoff", originalFileName: ev.fileName } });
        const path = displayPath(doc.folderPath, t("misc.pathSep"));
        setReceived((r) => r.map((x) => (x.fileId === ev.fileId ? { ...x, savedTo: path } : x)));
        toast.show({ message: t("saved.to", { path }), tone: "success" });
      } catch (e) {
        setReceived((r) => r.map((x) => (x.fileId === ev.fileId ? { ...x, error: errorMessage(e) } : x)));
      }
    },
    [client, data, locale, t, toast],
  );

  const start = useCallback(async () => {
    sourceRef.current?.close();
    setReceived([]);
    setError(null);
    if (!client) {
      setPhase("noServer");
      return;
    }
    setPhase("starting");
    try {
      const s = await client.call("POST /v1/handoff");
      setSession(s);
      setPhase("waiting");
      if (typeof EventSource === "undefined") return;
      const es = new EventSource(client.url("GET /v1/handoff/:id/events", { params: { id: s.id }, query: { secret: s.secret } }));
      sourceRef.current = es;
      es.onmessage = (m) => {
        let ev: HandoffEvent;
        try {
          ev = JSON.parse(m.data as string) as HandoffEvent;
        } catch {
          return;
        }
        if (ev.kind === "connected") setPhase("connected");
        else if (ev.kind === "file") void importFile(ev);
        else if (ev.kind === "done") {
          setPhase("done");
          es.close();
        }
      };
      es.onerror = () => {
        if (Date.parse(s.expiresAt) < Date.now()) {
          setPhase("expired");
          es.close();
        }
      };
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 401 || e.status === 403)) setPhase("account");
      else {
        setError(e instanceof ApiRequestError && e.code === "network" ? t("err.network") : errorMessage(e));
        setPhase("failed");
      }
    }
  }, [client, importFile, t]);

  useEffect(() => {
    if (open) void start();
    return () => sourceRef.current?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Expiry timer.
  useEffect(() => {
    if (!session || phase === "done") return;
    const ms = Date.parse(session.expiresAt) - Date.now();
    const id = setTimeout(() => {
      setPhase((p) => (p === "waiting" ? "expired" : p));
    }, Math.max(0, ms));
    return () => clearTimeout(id);
  }, [session, phase]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("handoff.title")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        <Button variant={phase === "done" ? "primary" : "secondary"} onClick={onClose}>
          {t("act.done")}
        </Button>
      }
    >
      {phase === "noServer" ? (
        <Banner tone="info">{t("handoff.noServer")}</Banner>
      ) : phase === "account" ? (
        <AccountRequired feature={t("shell.scanWithPhone")} headingLevel={3} />
      ) : (
        <div className="handoff">
          <div className="handoff__qr">
            {session && (phase === "waiting" || phase === "connected") ? (
              <QrCode value={session.url} label={t("handoff.qrAlt")} />
            ) : phase === "starting" ? (
              <Spinner size={28} label={t("shell.loading")} />
            ) : (
              <Icon name={phase === "done" ? "success" : "qr"} size={48} />
            )}
          </div>
          <div className="handoff__text">
            <p>{t("handoff.body")}</p>
            <p className="handoff__status" role="status" aria-live="polite">
              {phase === "waiting" ? t("handoff.waiting") : null}
              {phase === "connected" ? t("handoff.connected") : null}
              {phase === "done" ? t("handoff.done") : null}
              {phase === "expired" ? t("handoff.expired") : null}
            </p>
            {session && phase === "waiting" ? <p className="field-note">{t("handoff.expires", { time: fmt.time(session.expiresAt) })}</p> : null}
            <p className="field-note">
              <Icon name="lock" size={14} /> {t("handoff.encrypted")}
            </p>
            {session && (phase === "waiting" || phase === "connected") ? (
              <Button
                variant="text"
                size="sm"
                icon="copy"
                onClick={() => {
                  void navigator.clipboard?.writeText(session.url);
                  toast.show({ message: t("act.copied") });
                }}
              >
                {t("handoff.copyUrl")}
              </Button>
            ) : null}
            {phase === "expired" || phase === "failed" ? (
              <Button variant="secondary" icon="sync" onClick={() => void start()}>
                {t("handoff.newCode")}
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {received.length ? (
        <section aria-label={t("handoff.received")}>
          <h3 className="section-header__title">{t("handoff.received")}</h3>
          <ul className="file-list">
            {received.map((r) => (
              <li key={r.fileId} className="file-list__item">
                <Icon name={r.error ? "error" : r.savedTo ? "success" : "document"} size={18} />
                <span className="file-list__name">{t("handoff.receivedFile", { name: r.name, count: r.pages })}</span>
                <span className="field-note">{r.error ? r.error : r.savedTo ? t("saved.to", { path: r.savedTo }) : t("handoff.saving")}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Dialog>
  );
}
