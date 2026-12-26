import { useState } from "react";
import { Link } from "react-router";
import type { ShareAccessEvent, ShareLink } from "@freedomscan/schema";
import { Badge, Button, Dialog, EmptyState, ListRow, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { ConfirmDialog } from "../documents/dialogs.tsx";
import { LinkField } from "./shared.tsx";

type State = "open" | "stopped" | "expired";
const stateOf = (l: ShareLink): State => (l.revokedAt ? "stopped" : Date.parse(l.expiresAt) <= Date.now() ? "expired" : "open");
const DID: Record<ShareAccessEvent["action"], MessageKey> = { view: "links.log.view", download: "links.log.download", unlock_failed: "links.log.wrong" };

/** What somebody shares, by the name of the documents: who can still open it, and who did. */
export function ShareLinks() {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const links = useData(() => api.call("GET /v1/share-links"), [api]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (links.error && !links.data) return <ErrorState error={links.error} onRetry={links.reload} />;
  if (!links.data) return <Loading inline />;
  const open = links.data.filter((l) => stateOf(l) === "open");
  const ended = links.data.filter((l) => stateOf(l) !== "open");
  const shown = links.data.find((l) => l.id === openId);
  const name = (l: ShareLink) => {
    const [first, ...more] = l.titles ?? [];
    return first === undefined ? t("links.share.gone") : more.length ? t("links.share.more", { title: first, count: more.length }) : first;
  };
  const rows = (list: ShareLink[]) => (
    <ul className="row-list row-list--card">
      {list.map((l) => {
        const state = stateOf(l);
        return (
          <li key={l.id}>
            <ListRow
              title={name(l)}
              leadingIcon="link"
              meta={[
                state === "open" ? t("links.share.expires", { date: fmt.date(l.expiresAt) }) : t("links.share.made", { date: fmt.date(l.createdAt) }),
                t("links.share.views", { count: l.viewCount }),
                ...(l.hasPassword ? [t("links.share.password")] : []),
              ].join(" · ")}
              badges={state === "open" ? null : <Badge>{t(state === "stopped" ? "links.share.revoked" : "links.share.ended")}</Badge>}
              onOpen={() => setOpenId(l.id)}
            />
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      {open.length ? <p className="page-intro__text">{t("links.share.intro")}</p> : null}
      {open.length ? rows(open) : <EmptyState art={<EmptyScene name="send_pc" hue="sky" />} title={t("links.share.empty")} description={t("links.share.emptyHint")} headingLevel={3} />}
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
      {shown ? <ShareLinkDialog link={shown} title={name(shown)} onClose={() => setOpenId(null)} onStopped={links.reload} /> : null}
    </>
  );
}

/** One link: the address, what holds for it, and who opened it. */
function ShareLinkDialog({ link: l, title, onClose, onStopped }: { link: ShareLink; title: string; onClose: () => void; onStopped: () => void }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const log = useData(() => api.call("GET /v1/share-links/:id/access", { params: { id: l.id } }), [api, l.id]);
  const [stopping, setStopping] = useState(false);
  const state = stateOf(l);
  const facts = [
    state === "open" ? t("links.share.expires", { date: fmt.date(l.expiresAt) }) : t(state === "stopped" ? "links.share.stoppedOn" : "links.share.endedOn", { date: fmt.date(l.revokedAt ?? l.expiresAt) }),
    ...(l.hasPassword ? [t("links.share.password")] : []),
    ...(l.requireEmailVerification ? [t("links.share.confirmed")] : []),
    ...(l.allowDownload ? [] : [t("links.share.viewOnly")]),
    ...(l.watermarkText ? [t("links.share.note", { text: l.watermarkText })] : []),
  ];
  if (stopping) {
    return (
      <ConfirmDialog
        open
        danger
        title={t("links.share.stopTitle")}
        body={t("links.share.stopBody")}
        confirmLabel={t("links.share.revoke")}
        onClose={() => setStopping(false)}
        onConfirm={async () => {
          await api.call("DELETE /v1/share-links/:id", { params: { id: l.id } });
          toast.show({ message: t("links.share.stopped"), tone: "success" });
          onStopped();
          onClose();
        }}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={facts.join(" · ")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        state === "open" ? (
          <Button variant="danger-quiet" onClick={() => setStopping(true)}>
            {t("links.share.revoke")}
          </Button>
        ) : undefined
      }
    >
      <div className="form-stack">
        {state === "open" ? (
          <LinkField url={l.url} text={l.extractionCode ? `${l.url}\n${t("doc.share.extractionCode", { code: l.extractionCode })}` : l.url}>
            {l.extractionCode ? <p>{t("doc.share.extractionCode", { code: l.extractionCode })}</p> : null}
          </LinkField>
        ) : null}
        <section aria-label={t("links.share.documents")}>
          <h3 className="section-header__title">{t("links.share.documents")}</h3>
          <ul className="file-list">
            {(l.titles ?? []).length === l.documentIds.length ? (
              l.documentIds.map((id, i) => (
                <li key={id} className="file-list__item">
                  <Link className="file-list__name" to={paths.doc(id)}>
                    {l.titles![i]}
                  </Link>
                </li>
              ))
            ) : (
              <li className="file-list__item">{(l.titles ?? []).length ? fmt.list(l.titles!) : t("links.share.gone")}</li>
            )}
          </ul>
        </section>
        <section aria-label={t("links.log")}>
          <h3 className="section-header__title">{t("links.log")}</h3>
          {log.error ? <ErrorState error={log.error} onRetry={log.reload} /> : null}
          {!log.data ? log.error ? null : <Loading inline /> : log.data.length ? (
            <ul className="file-list">
              {log.data.slice(0, 50).map((e, i) => (
                <li key={i} className="file-list__item">
                  <span className="file-list__name">{[t(DID[e.action]), e.verifiedEmail, e.approxRegion].filter(Boolean).join(" · ")}</span>
                  <span className="field-note">{fmt.dateTime(e.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{t("links.log.empty")}</p>
          )}
        </section>
      </div>
    </Dialog>
  );
}
