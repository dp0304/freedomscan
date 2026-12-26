import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { HandoffEvent, HandoffSession } from "@freedomscan/schema";
import { Banner, Button, Dialog, Icon, Spinner, useToast } from "@freedomscan/ui";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { Scene } from "../components/Art.tsx";
import { AccountRequired, useErrorText } from "../components/states.tsx";
import { displayPath } from "../components/folders.tsx";
import { useI18n } from "../i18n/index.tsx";
import { prepareDocument, saveDocument } from "../features/upload/ingest.ts";
import { readQuietly } from "../features/upload/recognize.ts";
import { copyText } from "../lib/copy.ts";
import { ApiRequestError } from "../lib/errors.ts";
import { QrCode } from "../lib/qr.tsx";

type Phase = "starting" | "waiting" | "connected" | "done" | "expired" | "failed" | "account" | "noServer";

type FileEvent = Extract<HandoffEvent, { kind: "file" }>;
interface Received {
  file: FileEvent;
  savedTo?: string;
  error?: string;
}

const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
/** `EventSource.CLOSED`: the browser won't try again by itself. */
const CLOSED = 2;
/** An address that only the computer itself can open. */
const onlyHere = (url: string) => /^(localhost|127\.|\[?::1)/.test(new URL(url).hostname);

/** Without a server the phone hands its scans over itself, on the same Wi-Fi. */
function OverTheNetwork({ onServer }: { onServer: () => void }) {
  const { t } = useI18n();
  return (
    <div className="handoff-lan" data-hue="sky">
      <div className="handoff-lan__card">
        <div>
          <h3 className="handoff-lan__title">{t("handoff.lan.title")}</h3>
          <ol className="handoff-lan__steps">
            <li>{t("handoff.lan.scan")}</li>
            <li>{t("handoff.lan.send")}</li>
            <li>{t("handoff.lan.open")}</li>
          </ol>
        </div>
        <Scene name="send_pc" className="handoff-lan__art" />
      </div>
      <p className="field-note">
        <Icon name="lock" size={14} /> {t("handoff.lan.private")}
      </p>
      <p className="handoff-lan__server">
        {t("handoff.server.body")}{" "}
        <button type="button" className="text-link" onClick={onServer}>
          {t("handoff.server.action")}
        </button>
      </p>
    </div>
  );
}

/**
 * "Scan with phone" (§8.18): the server creates a one-time session, the phone opens the QR URL,
 * and files stream back to this window over Server-Sent Events.
 * Works without an account (§8.2.3): anonymous sessions are one-time and short-lived, so local mode
 * only needs a server address. Received files are saved wherever the library lives.
 *
 * `onClose(true)`: the phone is still at work. Closed like this the window only hides, and what comes is saved.
 */
export default function ScanWithPhoneDialog({ open, onClose, onOver }: { open: boolean; onClose: (goesOn: boolean) => void; onOver?: () => void }) {
  const { t, locale, fmt } = useI18n();
  const { api, config, publicClient, data, prefs } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const errorText = useErrorText();
  const [phase, setPhase] = useState<Phase>("starting");
  const [session, setSession] = useState<HandoffSession | null>(null);
  const [received, setReceived] = useState<Received[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Ends the session that is running. */
  const stop = useRef<() => void>(() => {});
  /** One file after the other: a long scan takes the memory of the browser as it is. */
  const line = useRef<Promise<void>>(Promise.resolve());

  const client = api ?? (config.apiBaseUrl ? publicClient(config.apiBaseUrl) : null);

  const importFile = useCallback(
    async (ev: FileEvent) => {
      const note = (more: Omit<Received, "file">) => setReceived((r) => (r.some((x) => x.file.fileId === ev.fileId) ? r.map((x) => (x.file.fileId === ev.fileId ? { file: ev, ...more } : x)) : [...r, { file: ev, ...more }]));
      note({});
      // Fetched right away, whatever is still being read: the server keeps it for minutes only. Without a link they are over.
      const coming = client && ev.downloadUrl ? client.file(ev.downloadUrl) : Promise.reject(new ApiRequestError(410, "gone", "The file is gone"));
      const before = line.current;
      const mine = coming.then((bytes) => before.then(() => keep(bytes)));
      line.current = mine.then(() => {}, () => {});
      async function keep(bytes: Uint8Array) {
        const file = new File([bytes as BlobPart], ev.fileName, { type: MIME[/\.(\w+)$/.exec(ev.fileName)?.[1]?.toLowerCase() ?? ""] ?? MIME.pdf! });
        const folders = await data.listFolders();
        const input = await prepareDocument(file, { locale, region: config.region, folders, read: readQuietly(prefs.readText) });
        const doc = await saveDocument(data, { ...input, source: { kind: "phone_handoff", originalFileName: ev.fileName } }, t("doc.readText.version"));
        const path = displayPath(doc.folderPath, t("misc.pathSep"));
        note({ savedTo: path });
        const { rule } = doc;
        toast.show({
          message: t(rule ? "ru.saved.by" : "saved.to", { path }),
          tone: "success",
          ...(rule ? { durationMs: 8000, action: { label: t("ru.offer.show"), onClick: () => navigate(paths.rules({ edit: rule.id })) } } : {}),
        });
      }
      try {
        await mine;
      } catch (e) {
        note({ error: errorText(e) });
      }
    },
    [client, config.region, data, locale, navigate, prefs.readText, t, toast, errorText],
  );

  const start = useCallback(async () => {
    stop.current();
    let running = true;
    let es: EventSource | null = null;
    stop.current = () => {
      running = false;
      es?.close();
    };
    setReceived([]);
    setError(null);
    if (!client) {
      setPhase("noServer");
      return;
    }
    setPhase("starting");
    try {
      const s = await client.call("POST /v1/handoff");
      if (!running) return;
      setSession(s);
      setPhase("waiting");
      if (typeof EventSource === "undefined") return;
      const seen = new Set<string>();
      let lost = 0;
      const listen = () => {
        const source = (es = new EventSource(client.url("GET /v1/handoff/:id/events", { params: { id: s.id }, query: { secret: s.secret } })));
        // Every event goes by its kind. After a break the server tells all of them again.
        const on = <K extends HandoffEvent["kind"]>(kind: K, act: (ev: Extract<HandoffEvent, { kind: K }>) => void) =>
          source.addEventListener(kind, (m) => {
            lost = 0;
            act(JSON.parse(m.data as string) as Extract<HandoffEvent, { kind: K }>);
          });
        on("connected", () => setPhase("connected"));
        on("file", (ev) => {
          setPhase("connected");
          if (seen.has(ev.fileId)) return;
          seen.add(ev.fileId);
          void importFile(ev);
        });
        on("done", () => {
          source.close();
          setPhase("done");
        });
        // A break in the line heals by itself. Only what the server refuses stays closed: then it is over, or it is just starting again.
        source.onerror = () => {
          if (source.readyState !== CLOSED || !running) return;
          if (++lost > 5) setPhase("expired");
          else setTimeout(() => running && listen(), 2000);
        };
      };
      listen();
    } catch (e) {
      if (!running) return;
      if (e instanceof ApiRequestError && (e.status === 401 || e.status === 403)) setPhase("account");
      else {
        setError(errorText(e));
        setPhase("failed");
      }
    }
  }, [client, importFile, errorText]);

  useEffect(() => {
    void start();
    return () => stop.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A code that nobody scans is over after some minutes. With a phone at the other end the server goes on.
  useEffect(() => {
    if (!session || phase !== "waiting") return;
    const id = setTimeout(() => setPhase("expired"), Math.max(0, Date.parse(session.expiresAt) - Date.now()));
    return () => clearTimeout(id);
  }, [session, phase]);
  useEffect(() => {
    if (phase === "expired") stop.current();
  }, [phase]);

  // Behind the page there is nobody to say "Done" to.
  const busy = received.some((r) => !r.savedTo && !r.error);
  useEffect(() => {
    if (!open && !busy && (phase === "done" || phase === "expired")) onOver?.();
  }, [open, busy, phase, onOver]);
  const close = () => onClose(phase === "connected" || busy);

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t("handoff.title")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        phase === "done" ? (
          <Button variant="primary" onClick={close}>
            {t("act.done")}
          </Button>
        ) : undefined
      }
    >
      {phase === "noServer" ? (
        <OverTheNetwork onServer={() => (onClose(false), navigate(paths.signIn(pathname + search)))} />
      ) : phase === "account" ? (
        <AccountRequired feature={t("shell.scanWithPhone")} headingLevel={3} />
      ) : (
        <div className="handoff">
          <div className="handoff__qr">
            <svg className="handoff__corners" viewBox="0 0 100 100" fill="none" aria-hidden="true" preserveAspectRatio="none">
              <path d="M2 18V8a6 6 0 0 1 6-6h10M82 2h10a6 6 0 0 1 6 6v10M98 82v10a6 6 0 0 1-6 6H82M18 98H8a6 6 0 0 1-6-6V82" vectorEffect="non-scaling-stroke" />
            </svg>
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
            {phase === "connected" ? <p className="field-note">{t("handoff.behind")}</p> : null}
            {/* (a server at home may be reached without it) */}
            {session?.url.startsWith("https:") ? (
              <p className="field-note">
                <Icon name="lock" size={14} /> {t("handoff.encrypted")}
              </p>
            ) : null}
            {session && (phase === "waiting" || phase === "connected") ? (
              <Button
                variant="text"
                size="sm"
                icon="copy"
                onClick={() => {
                  void copyText(session.url).then(() => toast.show({ message: t("act.copied") }), () => undefined);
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
      {session && phase === "waiting" && onlyHere(session.url) ? <Banner tone="warning">{t("handoff.portalLocal")}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {received.length ? (
        <section aria-label={t("handoff.received")}>
          <h3 className="section-header__title">{t("handoff.received")}</h3>
          <ul className="file-list">
            {received.map((r) => (
              <li key={r.file.fileId} className="file-list__item">
                <Icon name={r.error ? "error" : r.savedTo ? "success" : "document"} size={18} />
                <span className="file-list__name">{t("handoff.receivedFile", { name: r.file.fileName, count: r.file.pages })}</span>
                <span className="field-note">{r.error ? r.error : r.savedTo ? t("saved.to", { path: r.savedTo }) : t("handoff.saving")}</span>
                {r.error && r.file.downloadUrl ? (
                  <Button size="sm" variant="text" onClick={() => void importFile(r.file)}>
                    {t("shell.retry")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Dialog>
  );
}
