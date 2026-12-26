import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { Proposal } from "@freedomscan/schema";
import { Badge, Button, Dialog, EmptyState, Icon, ListRow, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { PageHeader, SectionHeader } from "../../components/PageHeader.tsx";
import { AccountRequired, ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData, useDataSource } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { pageDrawer, type PageDrawer, type PagePicture } from "../../lib/pdfjs.ts";
import { requestsChanged } from "./waiting.ts";
import "./requests.css";

/** Pages shown before somebody asks for all of them. */
const FIRST_PAGES = 4;

/** Requests whose result is seen on the pages themselves. */
function changesPages(p: Proposal): boolean {
  const payload = p.payload as { tool?: string; action?: { kind?: string } } | null;
  return payload?.tool === "fill_form" || (payload?.tool === "edit" && ["redact", "reorder_pages", "append_text_page"].includes(payload.action?.kind ?? ""));
}

function PageOf({ drawer, page, onOpen }: { drawer: PageDrawer; page: number; onOpen: () => void }) {
  const { t } = useI18n();
  const [picture, setPicture] = useState<PagePicture | null>(null);
  useEffect(() => {
    let gone = false;
    drawer.draw(page, 200 * Math.min(2, window.devicePixelRatio || 1)).then((made) => gone || setPicture(made), () => undefined);
    return () => {
      gone = true;
    };
  }, [drawer, page]);
  return (
    <li>
      <button type="button" className="request-page" style={{ aspectRatio: picture ? `1 / ${picture.aspect}` : "210 / 297" }} onClick={onOpen} aria-label={t("requests.page", { page })}>
        {picture ? <img src={picture.url} alt="" /> : <span className="fs-skeleton" />}
      </button>
    </li>
  );
}

function LargePage({ drawer, page, onClose }: { drawer: PageDrawer; page: number; onClose: () => void }) {
  const { t } = useI18n();
  const [picture, setPicture] = useState<PagePicture | null>(null);
  useEffect(() => {
    let gone = false;
    drawer.draw(page, 1400).then((made) => gone || setPicture(made), () => undefined);
    return () => {
      gone = true;
    };
  }, [drawer, page]);
  return (
    <Dialog open size="lg" onClose={onClose} title={t("requests.page", { page })} closeLabel={t("shell.close")}>
      <div className="request-large" style={{ aspectRatio: picture ? `1 / ${picture.aspect}` : "210 / 297" }}>
        {picture ? <img src={picture.url} alt={t("requests.page", { page })} /> : <Loading />}
      </div>
    </Dialog>
  );
}

/** The document as it would be after a yes, made by the server from the request itself. */
function Pages({ id }: { id: string }) {
  const { t } = useI18n();
  const api = useAccount()!.api;
  const errorText = useErrorText();
  const [made, setMade] = useState<{ drawer: PageDrawer; pages: number } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    let drawer: PageDrawer | null = null;
    let gone = false;
    (async () => {
      const file = await api.call("GET /v1/proposals/:id/preview", { params: { id } });
      drawer = pageDrawer(new Uint8Array(file));
      const pages = await drawer.pages();
      if (gone) drawer.close();
      else setMade({ drawer, pages });
    })().catch((e: unknown) => gone || setFailed(e));
    return () => {
      gone = true;
      drawer?.close();
    };
  }, [api, id]);
  if (failed) return <p className="request__failed">{t("requests.pages.failed", { message: errorText(failed) })}</p>;
  const shown = made ? (all ? made.pages : Math.min(made.pages, FIRST_PAGES)) : 1;
  return (
    <section className="request__pages" aria-label={t("requests.pages")}>
      <h3 className="request__name">{t("requests.pages")}</h3>
      {made ? (
        <ul>
          {Array.from({ length: shown }, (_, i) => (
            <PageOf key={i} drawer={made.drawer} page={i + 1} onOpen={() => setOpen(i + 1)} />
          ))}
        </ul>
      ) : (
        <Loading inline />
      )}
      {made && shown < made.pages ? (
        <Button size="sm" variant="text" onClick={() => setAll(true)}>
          {t("requests.pages.more", { count: made.pages })}
        </Button>
      ) : null}
      {made && open !== null ? <LargePage drawer={made.drawer} page={open} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

function Request({ p, wanted, onDecided }: { p: Proposal; /** Somebody came here for this one. */ wanted: boolean; onDecided: (decided: Proposal) => void }) {
  const { t, fmt } = useI18n();
  const api = useAccount()!.api;
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (wanted) card.current?.scrollIntoView?.({ block: "start" });
  }, [wanted]);
  const decide = async (yes: boolean) => {
    setBusy(yes ? "allow" : "deny");
    try {
      onDecided(await api.call(yes ? "POST /v1/proposals/:id/approve" : "POST /v1/proposals/:id/reject", { params: { id: p.id } }));
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
      setBusy(null);
    }
  };
  return (
    <article ref={card} className="request" aria-labelledby={`request-${p.id}`}>
      <header className="request__head">
        <span className="request__icon" aria-hidden="true">
          <Icon name="sparkle" size={20} />
        </span>
        <div>
          <h2 id={`request-${p.id}`} className="request__title">
            {p.summary}
          </h2>
          <p className="request__when">{fmt.dateTime(p.createdAt)}</p>
        </div>
      </header>
      <dl className="request__rows">
        {p.diff.map((row, i) => (
          <div key={i}>
            <dt>{row.label}</dt>
            <dd>
              {row.before !== null ? (
                <>
                  <span className="fs-visually-hidden">{t("requests.before")}: </span>
                  <del>{row.before}</del>
                  <Icon name="arrowRight" size={14} className="request__arrow" />
                  <span className="fs-visually-hidden">{t("requests.after")}: </span>
                </>
              ) : null}
              {row.before !== null && row.after !== null ? <ins>{row.after}</ins> : <span>{row.after ?? "—"}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {changesPages(p) ? <Pages id={p.id} /> : null}
      <footer className="request__foot">
        <Button variant="secondary" icon="check" loading={busy === "allow"} disabled={busy !== null} onClick={() => void decide(true)}>
          {t("requests.allow")}
        </Button>
        <Button variant="secondary" icon="close" loading={busy === "deny"} disabled={busy !== null} onClick={() => void decide(false)}>
          {t("requests.deny")}
        </Button>
        {p.documentId ? (
          <Link className="text-link request__link" to={paths.doc(p.documentId)}>
            {t("requests.openDocument")}
          </Link>
        ) : null}
      </footer>
    </article>
  );
}

function Requests() {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const ds = useDataSource();
  const toast = useToast();
  const navigate = useNavigate();
  const { id } = useParams();
  const list = useData(() => api.call("GET /v1/proposals", { query: {} }), [api]);
  if (list.error) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;
  const waiting = list.data.filter((p) => p.status === "pending").sort((a, b) => Number(b.id === id) - Number(a.id === id));
  const decided = list.data.filter((p) => p.status !== "pending").slice(0, 30);
  const resultOf = (p: Proposal) => (p.status === "approved" ? (p.resultDocumentId ?? p.documentId) : p.documentId);
  return (
    <>
      <p className="page-intro__text">{t("requests.intro")}</p>
      {waiting.length === 0 ? <EmptyState art={<EmptyScene name="ai" hue="violet" />} title={t("requests.empty")} description={t("requests.empty.body")} headingLevel={2} /> : null}
      {waiting.map((p) => (
        <Request
          key={p.id}
          p={p}
          wanted={p.id === id}
          onDecided={(done) => {
            requestsChanged();
            if (done.status !== "approved") {
              toast.show({ message: t("requests.denied") });
              return list.reload();
            }
            const doc = resultOf(done);
            toast.show({ message: t("requests.allowed"), tone: "success", ...(doc ? { action: { label: t("requests.open"), onClick: () => void navigate(paths.doc(doc)) } } : {}) });
            ds.changed(); // names, pages and counts everywhere, this list included
          }}
        />
      ))}
      {decided.length ? (
        <section className="request-past" aria-labelledby="requests-past">
          <SectionHeader id="requests-past" title={t("requests.earlier")} />
          <ul className="row-list row-list--card">
            {decided.map((p) => {
              const doc = resultOf(p);
              return (
                <li key={p.id}>
                  <ListRow
                    title={p.summary}
                    leadingIcon={p.status === "approved" ? "check" : "close"}
                    meta={fmt.dateTime(p.decidedAt ?? p.createdAt)}
                    badges={<Badge tone={p.status === "approved" ? "success" : "neutral"}>{t(`requests.status.${p.status as "approved" | "rejected" | "expired"}`)}</Badge>}
                    {...(doc ? { renderLink: (props) => <Link to={paths.doc(doc)} {...props} /> } : {})}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export default function RequestsScreen() {
  const { t } = useI18n();
  const account = useAccount();
  return (
    <div className="page page--narrow page--requests">
      <PageHeader title={t("requests.title")} back={{ to: paths.settings("ai"), label: t("requests.settings") }} />
      {account ? <Requests /> : <AccountRequired feature={t("requests.title")} art={<EmptyScene name="ai" hue="violet" />} />}
    </div>
  );
}
