import { useState } from "react";
import { Link } from "react-router";
import type { InboxLink, Submission } from "@freedomscan/schema";
import { Badge, Button, Dialog, EmptyState, ListRow, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { PageActions } from "../../components/PageHeader.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { ConfirmDialog } from "../documents/dialogs.tsx";
import { NewRequestDialog } from "./NewRequestDialog.tsx";
import { LinkField } from "./shared.tsx";

type State = "open" | "closed" | "expired" | "full";
const stateOf = (l: InboxLink): State =>
  l.revokedAt ? "closed" : Date.parse(l.expiresAt) <= Date.now() ? "expired" : l.maxSubmissions !== null && l.submissionCount >= l.maxSubmissions ? "full" : "open";

/** Papers that others are asked for: what is still open, and who has sent what. */
export function InboxLinks() {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const links = useData(() => api.call("GET /v1/inbox-links"), [api]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [all, setAll] = useState(false);
  if (links.error && !links.data) return <ErrorState error={links.error} onRetry={links.reload} />;
  const open = (links.data ?? []).filter((l) => stateOf(l) === "open");
  const ended = (links.data ?? []).filter((l) => stateOf(l) !== "open");
  const shown = links.data?.find((l) => l.id === openId);
  const rows = (list: InboxLink[]) => (
    <ul className="row-list row-list--card">
      {list.map((l) => {
        const state = stateOf(l);
        return (
          <li key={l.id}>
            <ListRow
              title={l.name}
              leadingIcon="inbox"
              meta={[state === "open" ? t("links.inbox.submissions", { date: fmt.date(l.expiresAt) }) : t("links.share.made", { date: fmt.date(l.createdAt) }), t("links.inbox.count", { count: l.submissionCount })].join(" · ")}
              badges={state === "open" ? null : <Badge>{t(`links.inbox.state.${state}`)}</Badge>}
              onOpen={() => setOpenId(l.id)}
            />
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      {open.length ? (
        <>
          <PageActions actions={[{ id: "ask", label: t("links.inbox.new"), icon: "plus", variant: "primary", onSelect: () => setAsking(true) }]} />
          <p className="page-intro__text">{t("links.inbox.intro")}</p>
        </>
      ) : null}
      {!links.data ? <Loading inline /> : open.length ? rows(open) : <EmptyState art={<EmptyScene name="import_files" hue="amber" />} title={t("links.inbox.empty")} description={t("links.inbox.intro")} action={{ label: t("links.inbox.new"), icon: "plus", onClick: () => setAsking(true) }} />}
      {ended.length ? (
        <>
          <div className="form-actions">
            <Button variant="text" onClick={() => setAll((v) => !v)} aria-expanded={all}>
              {t(all ? "links.hideEnded" : "links.showEnded", { count: ended.length })}
            </Button>
          </div>
          {all ? rows(ended) : null}
        </>
      ) : null}
      {asking ? <NewRequestDialog onClose={() => setAsking(false)} onMade={links.reload} /> : null}
      {shown ? <RequestDialog link={shown} onClose={() => setOpenId(null)} onClosed={links.reload} /> : null}
    </>
  );
}

/** One request: the address, what was asked for, who has sent it. */
function RequestDialog({ link: l, onClose, onClosed }: { link: InboxLink; onClose: () => void; onClosed: () => void }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const sent = useData(() => api.call("GET /v1/inbox-links/:id/submissions", { params: { id: l.id } }), [api, l.id]);
  const [closing, setClosing] = useState(false);
  const state = stateOf(l);
  if (closing) {
    return (
      <ConfirmDialog
        open
        danger
        title={t("links.inbox.closeTitle")}
        body={t("links.inbox.closeBody")}
        confirmLabel={t("links.inbox.delete")}
        onClose={() => setClosing(false)}
        onConfirm={async () => {
          await api.call("DELETE /v1/inbox-links/:id", { params: { id: l.id } });
          toast.show({ message: t("links.inbox.closed"), tone: "success" });
          onClosed();
          onClose();
        }}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={l.name}
      description={state === "open" ? t("links.inbox.submissions", { date: fmt.date(l.expiresAt) }) : t(`links.inbox.state.${state}`)}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        state === "open" ? (
          <Button variant="danger-quiet" onClick={() => setClosing(true)}>
            {t("links.inbox.delete")}
          </Button>
        ) : undefined
      }
    >
      <div className="form-stack">
        {state === "open" ? <LinkField url={l.url} /> : null}
        <section aria-label={t("links.inbox.received")}>
          <h3 className="section-header__title">{t("links.inbox.received")}</h3>
          {sent.error ? <ErrorState error={sent.error} onRetry={sent.reload} /> : null}
          {!sent.data ? sent.error ? null : <Loading inline /> : sent.data.length ? sent.data.map((s) => <Sent key={s.id} link={l} submission={s} />) : <p className="muted">{t("links.inbox.nothing")}</p>}
        </section>
        <section aria-label={t("links.inbox.items")}>
          <h3 className="section-header__title">{t("links.inbox.items")}</h3>
          <ul className="file-list">
            {l.items.map((i) => (
              <li key={i.id} className="file-list__item">
                <span className="file-list__name">{i.name}</span>
                {i.required ? null : <span className="field-note">{t("links.inbox.optional")}</span>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}

/** What one person has sent, each paper leading to its document, and a message for what is missing. */
function Sent({ link, submission: s }: { link: InboxLink; submission: Submission }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const files = s.files.filter((f) => f.scanStatus === "clean");
  const missing = link.items.filter((i) => !files.some((f) => f.itemId === i.id));
  const remind = async () => {
    try {
      const { message } = await api.call("POST /v1/inbox-links/:id/nudge", { params: { id: link.id }, body: { submissionId: s.id } });
      await copyText(message);
      toast.show({ message: t("links.inbox.nudged"), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  return (
    <div className="sent">
      <p className="sent__who">
        <strong>{s.senderName}</strong> {[s.senderEmail ?? s.senderPhone, s.verified ? t("links.inbox.verified") : null, fmt.dateTime(s.submittedAt ?? s.createdAt)].filter(Boolean).join(" · ")}
      </p>
      <ul className="file-list">
        {files.map((f, i) => (
          <li key={i} className="file-list__item">
            {f.documentId ? (
              <Link className="file-list__name" to={paths.doc(f.documentId)}>
                {link.items.find((x) => x.id === f.itemId)?.name ?? f.fileName}
              </Link>
            ) : (
              <span className="file-list__name">{f.fileName}</span>
            )}
            <span className="field-note">{t("handoff.receivedFile", { name: fmt.bytes(f.sizeBytes), count: f.pages })}</span>
          </li>
        ))}
      </ul>
      {missing.length ? (
        <p className="field-note">
          {t("links.inbox.missing", { items: fmt.list(missing.map((i) => i.name)) })}{" "}
          {stateOf(link) === "open" && missing.some((i) => i.required) ? (
            <button type="button" className="text-link" onClick={() => void remind()}>
              {t("links.inbox.nudge")}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
