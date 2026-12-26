import { useState } from "react";
import { Link } from "react-router";
import { PermissionLevel, type AiClient, type AiGrant, type AuditEvent, type Folder, type GrantDuration } from "@freedomscan/schema";
import { Button, ListRow, MenuButton, SelectField, Switch, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { AccountRequired, ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { folderIcon } from "../../shell/Sidebar.tsx";
import { ConfirmDialog } from "../documents/dialogs.tsx";
import { useWaitingRequests } from "../requests/waiting.ts";

type Client = AiClient & { grant: AiGrant; callsToday: number };

/** Where an AI elsewhere finds the library: the address to paste into its settings. */
function ConnectAi({ url }: { url: string }) {
  const { t } = useI18n();
  const toast = useToast();
  // (Not copied: the address is there to be marked.)
  const copy = () => copyText(url).then(() => toast.show({ message: t("act.copied"), tone: "success" }), () => undefined);
  return (
    <section className="ai-connect">
      <h3 className="section-header__title">{t("settings.ai.connect")}</h3>
      <p>{t("settings.ai.connect.hint")}</p>
      <div className="ai-connect__address">
        <code>{url}</code>
        <Button size="sm" variant="secondary" icon="copy" onClick={() => void copy()}>
          {t("settings.ai.connect.copy")}
        </Button>
      </div>
      {url.startsWith("https:") ? null : <p className="field-note">{t("settings.ai.connect.near")}</p>}
    </section>
  );
}

const HOUR = 3_600_000;
/** The end of a permission as it was chosen: a change of a folder must not turn "until I disconnect it" into 30 days. */
const durationOf = (g: AiGrant): GrantDuration => {
  if (g.expiresAt === null) return "forever";
  const left = Date.parse(g.expiresAt) - Date.now();
  return left > 0 && left <= HOUR ? "1h" : "30d";
};

export function AiSection() {
  const { t } = useI18n();
  const account = useAccount();
  const toast = useToast();
  const clients = useData(async () => (account ? account.api.call("GET /v1/ai/clients") : null), [account?.api]);
  const waiting = useWaitingRequests();
  const [open, setOpen] = useState<Client | "all" | null>(null);
  if (!account) return <AccountRequired feature={t("settings.section.ai")} art={<EmptyScene name="ai" hue="violet" />} />;
  const connected = (clients.data ?? []).filter((c) => !c.revokedAt);
  const close = () => setOpen(null);
  return (
    <div className="form-stack">
      <p>{t("settings.ai.intro")}</p>
      <ListRow title={t("requests.title")} leadingIcon="inbox" meta={waiting ? t("requests.waiting", { count: waiting }) : t("requests.none")} renderLink={(p) => <Link to={paths.requests()} {...p} />} />
      {clients.loading && !clients.data ? <Loading inline /> : null}
      {clients.error ? <ErrorState error={clients.error} onRetry={clients.reload} /> : null}
      {connected.map((c) => (
        <ClientCard key={c.id} client={c} onChanged={clients.reload} onDisconnect={() => setOpen(c)} />
      ))}
      <ConnectAi url={`${account.api.baseUrl}/mcp`} />
      <Audit />
      {connected.length > 1 ? (
        <div className="form-actions">
          <Button variant="danger-quiet" onClick={() => setOpen("all")}>
            {t("settings.ai.revokeAll")}
          </Button>
        </div>
      ) : null}
      {open === "all" ? (
        <ConfirmDialog
          open
          danger
          title={t("settings.ai.revokeAll")}
          body={t("settings.ai.revokeAllConfirm")}
          confirmLabel={t("settings.ai.revokeAll")}
          onClose={close}
          onConfirm={async () => {
            const { revoked } = await account.api.call("DELETE /v1/ai/clients");
            close();
            toast.show({ message: t("settings.ai.revoked", { count: revoked }), tone: "success" });
            clients.reload();
          }}
        />
      ) : open ? (
        <ConfirmDialog
          open
          danger
          title={t("settings.ai.disconnectTitle", { client: open.name })}
          body={t("settings.ai.disconnectBody")}
          confirmLabel={t("settings.ai.revoke")}
          onClose={close}
          onConfirm={async () => {
            await account.api.call("DELETE /v1/ai/clients/:id", { params: { id: open.id } });
            close();
            toast.show({ message: t("settings.ai.disconnected", { client: open.name }), tone: "success" });
            clients.reload();
          }}
        />
      ) : null}
    </div>
  );
}

/** What an AI may do in most folders: those that nobody thinks of one by one. */
function usualLevel(folders: readonly Folder[], levelOf: (f: Folder) => PermissionLevel): PermissionLevel {
  const n = new Map<PermissionLevel, number>();
  for (const f of folders) n.set(levelOf(f), (n.get(levelOf(f)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "hidden";
}

/**
 * What an AI may do in the folders. A library has a dozen and more: those with the same answer share one line,
 * and only a sensitive one, or one with an answer of its own, has a line for itself.
 */
function FolderLevels({ folders, grant, onChange }: { folders: Folder[]; grant: AiGrant; onChange: (folders: AiGrant["folders"]) => void }) {
  const { t, fmt, labels } = useI18n();
  /** Taken out of the shared line, though the answer is still the same. */
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set());
  const levelOf = (f: Folder) => grant.folders.find((g) => g.folderId === f.id)?.level ?? grant.defaultLevel;
  const plain = folders.filter((f) => !f.sensitive);
  const usual = usualLevel(plain, levelOf);
  const shared = plain.filter((f) => levelOf(f) === usual && !apart.has(f.id));
  const own = folders.filter((f) => !shared.includes(f));
  const set = (some: Folder[], level: PermissionLevel) => {
    const ids = new Set(some.map((f) => f.id));
    onChange([...grant.folders.filter((g) => !ids.has(g.folderId)), ...some.map((f) => ({ folderId: f.id, level }))]);
  };
  const level = (label: string, some: Folder[], value: PermissionLevel) => (
    <SelectField hideLabel label={label} value={value} options={PermissionLevel.options.map((l) => ({ value: l, label: labels.permission(l) }))} onChange={(e) => set(some, e.currentTarget.value as PermissionLevel)} />
  );
  const NAMED = 3;
  const names = shared.map((f) => f.name);
  const title = names.length > NAMED + 1 ? t("settings.ai.folders", { names: fmt.list(names.slice(0, NAMED)), more: names.length - NAMED }) : fmt.list(names);
  return (
    <ul className="row-list">
      {shared.length ? (
        <li>
          <ListRow leadingIcon="folder" title={title} trailing={level(title, shared, usual)} />
        </li>
      ) : null}
      {own.map((f) => (
        <li key={f.id}>
          <ListRow leadingIcon={folderIcon(f)} title={f.name} meta={f.sensitive ? t("nav.sensitive") : undefined} trailing={level(f.name, [f], levelOf(f))} />
        </li>
      ))}
      {shared.length > 1 ? (
        <li>
          <MenuButton
            label={t("settings.ai.apart")}
            text={t("settings.ai.apart")}
            icon="plus"
            iconOnly={false}
            size="sm"
            variant="text"
            items={shared.map((f) => ({ id: f.id, label: f.name, icon: folderIcon(f), onSelect: () => setApart(new Set([...apart, f.id])) }))}
          />
        </li>
      ) : null}
    </ul>
  );
}

/** One AI: for how long it may come, what it may do in the folders, and the two permissions beside those. */
function ClientCard({ client: c, onChanged, onDisconnect }: { client: Client; onChanged: () => void; onDisconnect: () => void }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const folders = useData((ds) => ds.listFolders(), []);
  const ended = c.grant.expiresAt !== null && Date.parse(c.grant.expiresAt) <= Date.now();
  const duration = durationOf(c.grant);

  /** Everything else stays as it is, only the time starts again. */
  const grant = async (change: Partial<Pick<AiGrant, "folders" | "profileCards" | "shareLinks">> & { duration?: GrantDuration }) => {
    const { folders, defaultLevel, profileCards, shareLinks } = { ...c.grant, ...change };
    try {
      await api.call("PUT /v1/ai/clients/:id/grant", { params: { id: c.id }, body: { folders, defaultLevel, profileCards, shareLinks, duration: change.duration ?? duration } });
      toast.show({ message: t("settings.ai.saved"), tone: "success" });
      onChanged();
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };

  const until = c.grant.expiresAt === null ? t("settings.ai.noExpiry") : t(ended ? "settings.ai.ended" : "settings.ai.expires", { date: duration === "1h" && !ended ? fmt.time(c.grant.expiresAt) : fmt.date(c.grant.expiresAt) });
  return (
    <section className="ai-client" aria-label={c.name}>
      <ListRow
        title={c.name}
        leadingIcon="sparkle"
        meta={[until, t("settings.ai.callsToday", { count: c.callsToday })].join(" · ")}
        trailing={
          <Button size="sm" variant="text" onClick={onDisconnect} aria-label={`${t("settings.ai.revoke")}: ${c.name}`}>
            {t("settings.ai.revoke")}
          </Button>
        }
      />
      {ended ? (
        <div className="form-actions">
          <Button size="sm" variant="secondary" onClick={() => void grant({ duration: "30d" })}>
            {t("settings.ai.allowAgain")}
          </Button>
        </div>
      ) : (
        <ListRow
          leadingIcon="clock"
          title={t("settings.ai.duration")}
          trailing={
            <SelectField
              hideLabel
              label={t("settings.ai.duration")}
              value={duration}
              options={(["1h", "30d", "forever"] as const).map((d) => ({ value: d, label: t(`settings.ai.duration.${d}`) }))}
              onChange={(e) => void grant({ duration: e.currentTarget.value as GrantDuration })}
            />
          }
        />
      )}
      <h3 className="section-header__title">{t("settings.ai.permissionsFor", { client: c.name })}</h3>
      {folders.error ? <ErrorState error={folders.error} onRetry={folders.reload} /> : null}
      {folders.data ? <FolderLevels folders={folders.data.filter((f) => !f.parentId)} grant={c.grant} onChange={(folders) => void grant({ folders })} /> : null}
      <Switch label={t("settings.ai.cards")} description={t("settings.ai.cards.hint")} checked={c.grant.profileCards} onChange={(profileCards) => void grant({ profileCards })} />
      <Switch label={t("settings.ai.links")} description={t("settings.ai.links.hint")} checked={c.grant.shareLinks} onChange={(shareLinks) => void grant({ shareLinks })} />
    </section>
  );
}

const DID = ["search_documents", "get_document", "list_folders", "list_reminders", "save_document", "propose_edit", "apply_edit", "fill_form", "create_share_link", "create_packet"] as const;
const didKey = (action: string): MessageKey => `settings.ai.did.${action.startsWith("proposal.approve") ? "approved" : ((DID as readonly string[]).includes(action) ? action : "other")}` as MessageKey;
const FIRST = 8;

/** What the AIs did, in words. The newest hundred; a document is named when it was about one. */
function Audit() {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const audit = useData(() => api.call("GET /v1/audit", { query: {} }), [api]);
  const [all, setAll] = useState(false);
  const items = audit.data?.items ?? [];
  const shown = all ? items : items.slice(0, FIRST);
  const about = [...new Set(shown.flatMap((e) => (e.documentIds.length === 1 ? e.documentIds : [])))];
  const titles = useData(async (ds) => new Map(await Promise.all(about.map(async (id) => [id, await ds.getDocument(id).then((d) => d.title, () => null)] as const))), [about.join()]);
  const documents = (e: AuditEvent) => {
    const [first] = e.documentIds;
    if (!first) return null;
    const title = e.documentIds.length === 1 ? titles.data?.get(first) : null;
    if (title) return <Link to={paths.doc(first)}>{title}</Link>;
    return <span>{t("settings.ai.auditDocs", { count: e.documentIds.length })}</span>;
  };
  return (
    <>
      <h3 className="section-header__title">{t("settings.ai.audit")}</h3>
      {audit.error ? <ErrorState error={audit.error} onRetry={audit.reload} /> : null}
      {audit.data && !items.length ? <p className="muted">{t("settings.ai.auditEmpty")}</p> : null}
      <ul className="plain-list audit-list">
        {shown.map((e) => (
          <li key={e.id}>
            <span className="audit-list__what">
              {t(didKey(e.action))}
              {e.outcome === "ok" ? null : <span className="audit-list__failed">{t(`settings.ai.outcome.${e.outcome}`)}</span>}
              {documents(e)}
            </span>
            <span className="audit-list__time">{[...(e.actor.kind === "ai" && e.actor.name ? [e.actor.name] : []), fmt.dateTime(e.at)].join(" · ")}</span>
          </li>
        ))}
      </ul>
      {!all && items.length > FIRST ? (
        <div className="form-actions">
          <Button size="sm" variant="text" onClick={() => setAll(true)}>
            {t("nav.showAll", { count: fmt.number(items.length) })}
          </Button>
        </div>
      ) : null}
    </>
  );
}
