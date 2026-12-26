import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
import type { EmergencyAccess, Family, FamilyRole, Folder } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Dialog, EmptyState, ListRow, SelectField, Switch, TextField, useToast } from "@freedomscan/ui";
import { useAccount, useServices } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { displayPath } from "../../components/folders.tsx";
import { AccountRequired, ErrorState, Loading, useErrorText, useSubmit } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { ApiRequestError } from "../../lib/errors.ts";
import { ConfirmDialog } from "../documents/dialogs.tsx";

type Member = Family["members"][number];

/** Who shares folders with whom. The server's mails lead here: an invitation, and somebody asking for access in an emergency. */
export function FamilySection() {
  const { t } = useI18n();
  const account = useAccount();
  const { data } = useServices();
  const [params, setParams] = useSearchParams();
  const family = useData(async () => (account ? account.api.call("GET /v1/family") : null), [account?.api]);
  const { busy, error, submit } = useSubmit();
  const invite = params.get("invite");
  if (!account) return <AccountRequired feature={t("settings.section.family")} art={<EmptyScene name="delivered" hue="cobalt" />} />;
  if (family.error) return <ErrorState error={family.error} onRetry={family.reload} />;
  if (family.loading && !family.data) return <Loading inline />;
  /** Shared folders come and go with it. */
  const changed = () => data.changed();
  return (
    <div className="form-stack">
      <p>{t("settings.family.intro")}</p>
      {invite ? (
        <Invitation
          token={invite}
          onDone={() => {
            setParams({}, { replace: true });
            changed();
          }}
        />
      ) : null}
      {family.data ? (
        <Members family={family.data} onChanged={changed} />
      ) : invite ? null : (
        <>
          <EmptyState
            illustration="none"
            title={t("settings.family.none")}
            headingLevel={3}
            action={{ label: t("settings.family.create"), onClick: () => void (busy || submit(() => account.api.call("POST /v1/family").then(changed))) }}
          />
          {error ? <Banner tone="error">{error}</Banner> : null}
        </>
      )}
    </div>
  );
}

function Invitation({ token, onDone }: { token: string; onDone: () => void }) {
  const { t } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.call("POST /v1/family/join", { body: { inviteToken: token } });
      toast.show({ message: t("settings.family.joined"), tone: "success" });
      onDone();
    } catch (e) {
      const status = e instanceof ApiRequestError && e.code !== "quota_exceeded" ? e.status : 0;
      setError(status === 404 ? t("settings.family.join.gone") : status === 410 ? t("settings.family.join.old") : status === 403 ? t("settings.family.join.other") : status === 409 ? t("settings.family.join.already") : errorText(e));
      setBusy(false);
    }
  };
  return (
    <section className="ai-connect" aria-label={t("settings.family.joinTitle")}>
      <h2 className="section-header__title">{t("settings.family.joinTitle")}</h2>
      <p>{t("settings.family.joinBody")}</p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <div className="form-actions">
        <Button variant="secondary" onClick={onDone}>
          {t("act.cancel")}
        </Button>
        <Button variant="primary" loading={busy} onClick={() => void join()}>
          {t("settings.family.join")}
        </Button>
      </div>
    </section>
  );
}

function Members({ family: f, onChanged }: { family: Family; onChanged: () => void }) {
  const { t } = useI18n();
  const { api, session } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const [leaving, setLeaving] = useState<Member | null>(null);
  const folders = useData((ds) => ds.listFolders(), []);
  const { me: account } = useServices();
  const me = session.session.account.id;
  const mine = f.members.find((m) => m.accountId === me);
  const manager = mine?.role === "manager";
  const owner = f.ownerAccountId;
  const roles = (["viewer", "editor", "manager"] as const).map((r) => ({ value: r, label: t(`settings.family.role.${r}`) }));
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      onChanged();
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  // What can be shared is one's own; the family's library is everybody's already.
  const own = (folders.data ?? []).filter((x) => x.libraryId === account?.libraryId);
  const shared = new Set(f.sharedFolderIds);
  /** Whole branches from the top, and what was shared by itself further down. */
  const shareable = own.filter((x) => !x.parentId || shared.has(x.id));
  return (
    <>
      <h2 className="section-header__title">{t("settings.family.members", { count: f.members.length })}</h2>
      <ul className="row-list">
        {f.members.map((m) => (
          <li key={m.accountId}>
            <ListRow
              title={m.accountId === me ? t("settings.family.you", { name: m.displayName }) : m.displayName}
              leadingIcon="user"
              meta={manager && m.accountId !== owner ? undefined : t(`settings.family.role.${m.role}`)}
              trailing={
                m.accountId === owner ? null : (
                  <span className="row-actions">
                    {manager ? (
                      <SelectField hideLabel label={t("settings.family.roleOf", { name: m.displayName })} value={m.role} options={roles} onChange={(e) => void attempt(() => api.call("PATCH /v1/family/members/:accountId", { params: { accountId: m.accountId }, body: { role: e.currentTarget.value as FamilyRole } }))} />
                    ) : null}
                    {manager || m.accountId === me ? (
                      <Button size="sm" variant="text" onClick={() => setLeaving(m)}>
                        {t(m.accountId === me ? "settings.family.leave" : "act.remove")}
                      </Button>
                    ) : null}
                  </span>
                )
              }
            />
          </li>
        ))}
      </ul>
      {manager ? <Invite /> : null}
      {mine?.role !== "viewer" && shareable.length ? (
        <>
          <h2 className="section-header__title">{t("settings.family.shared")}</h2>
          <p className="field-note">{t("settings.family.sharedHint")}</p>
          {shareable.map((x) => (
            <Switch
              key={x.id}
              label={x.parentId ? displayPath(x.path, t("misc.pathSep")) : x.name}
              checked={shared.has(x.id)}
              onChange={(on) => void attempt(() => api.call("PUT /v1/family/shared-folders", { body: { folderIds: shareable.filter((o) => (o.id === x.id ? on : shared.has(o.id))).map((o) => o.id) } }))}
            />
          ))}
        </>
      ) : null}
      <Emergency family={f} me={me} folders={own.filter((x) => !x.parentId)} onChanged={onChanged} />
      {leaving ? (
        <ConfirmDialog
          open
          danger
          title={leaving.accountId === me ? t("settings.family.leaveTitle") : t("settings.family.removeTitle", { name: leaving.displayName })}
          body={leaving.accountId === me ? t("settings.family.leaveBody") : t("settings.family.removeBody", { name: leaving.displayName })}
          confirmLabel={t(leaving.accountId === me ? "settings.family.leave" : "act.remove")}
          onClose={() => setLeaving(null)}
          onConfirm={async () => {
            await api.call("DELETE /v1/family/members/:accountId", { params: { accountId: leaving.accountId } });
            setLeaving(null);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

/** The server sends the invitation by itself if it can; the link works for that person only, wherever it is pasted. */
function Invite() {
  const { t } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const [who, setWho] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("viewer");
  const [made, setMade] = useState<{ who: string; url: string } | null>(null);
  const { busy, error, submit } = useSubmit();
  const invite = (e: FormEvent) => {
    e.preventDefault();
    void submit(async () => {
      const { inviteUrl } = await api.call("POST /v1/family/invites", { body: { emailOrPhone: who.trim(), role } });
      setMade({ who: who.trim(), url: inviteUrl });
      setWho("");
    });
  };
  const copy = (url: string) => copyText(url).then(() => toast.show({ message: t("act.copied"), tone: "success" }), () => undefined);
  return (
    <>
      <form className="form-row" onSubmit={invite}>
        <TextField label={t("settings.family.inviteWho")} value={who} onChange={(e) => setWho(e.currentTarget.value)} autoCapitalize="none" autoComplete="off" error={error ?? undefined} />
        <SelectField
          label={t("settings.family.inviteRole")}
          value={role}
          onChange={(e) => setRole(e.currentTarget.value as "editor" | "viewer")}
          options={(["viewer", "editor"] as const).map((r) => ({ value: r, label: t(`settings.family.role.${r}`) }))}
        />
        <Button type="submit" variant="primary" icon="mail" loading={busy} disabled={!who.trim()}>
          {t("settings.family.invite")}
        </Button>
      </form>
      {made ? (
        <section className="ai-connect" aria-label={t("settings.family.inviteLink")}>
          <h3 className="section-header__title" role="status">
            {t("settings.family.inviteCreated")}
          </h3>
          <div className="ai-connect__address">
            <code>{made.url}</code>
            <Button size="sm" variant="secondary" icon="copy" onClick={() => void copy(made.url)}>
              {t("links.copy")}
            </Button>
          </div>
          <p className="field-note">{t("settings.family.inviteFor", { who: made.who })}</p>
        </section>
      ) : null}
    </>
  );
}

const WAITING_DAYS = [1, 3, 7, 14, 30];

/** Somebody who can see one's documents when one can't be asked, after a time in which one could have said no. */
function Emergency({ family: f, me, folders, onChanged }: { family: Family; me: string; folders: Folder[]; onChanged: () => void }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const others = f.members.filter((m) => m.accountId !== me);
  const nameOf = (id: string | undefined) => f.members.find((m) => m.accountId === id)?.displayName ?? "";
  const mine = f.emergencyAccess.filter((e) => e.ownerAccountId === me);
  const theirs = f.emergencyAccess.filter((e) => e.ownerAccountId !== me);
  if (!others.length && !f.emergencyAccess.length) return null;
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      onChanged();
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  const decide = (e: EmergencyAccess, decision: "deny" | "revoke") => attempt(() => api.call("POST /v1/family/emergency-access/decide", { body: { trusteeAccountId: e.trusteeAccountId, decision } }));
  return (
    <>
      <h2 className="section-header__title">{t("settings.family.emergency")}</h2>
      <p className="field-note">{t("settings.family.emergencyHint")}</p>
      {mine.map((e) => {
        const name = nameOf(e.trusteeAccountId);
        const status = e.request?.status;
        if (status === "pending" || status === "granted")
          return (
            <Banner
              key={e.trusteeAccountId}
              tone="warning"
              action={{ label: t(status === "pending" ? "settings.family.emergencyDeny" : "settings.family.emergencyEnd"), onClick: () => void decide(e, status === "pending" ? "deny" : "revoke") }}
            >
              {status === "pending" ? t("settings.family.emergencyAsked", { name, date: fmt.date(e.request!.grantsAt) }) : t("settings.family.emergencyOpen", { name })}
            </Banner>
          );
        return (
          <ListRow
            key={e.trusteeAccountId}
            leadingIcon="shield"
            title={name}
            meta={t("settings.family.emergencyMine", { name, days: t("settings.family.emergencyDays", { count: e.waitingDays }) })}
            trailing={
              <Button size="sm" variant="text" onClick={() => void attempt(() => api.call("PUT /v1/family/emergency-access", { body: null }))}>
                {t("settings.family.emergencyOff")}
              </Button>
            }
          />
        );
      })}
      {!mine.length && others.length ? (
        <div className="form-actions">
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            {t("settings.family.emergencyAdd")}
          </Button>
        </div>
      ) : null}
      {theirs.map((e) => {
        const name = nameOf(e.ownerAccountId);
        const status = e.request?.status;
        const text =
          status === "pending"
            ? t("settings.family.emergencyWaiting", { name, date: fmt.date(e.request!.grantsAt) })
            : status === "granted"
              ? t("settings.family.emergencyHave", { name })
              : status === "denied" || status === "revoked"
                ? t("settings.family.emergencyDenied", { name })
                : t("settings.family.emergencyTheirs", { name });
        return (
          <ListRow
            key={e.ownerAccountId}
            leadingIcon="shield"
            title={name}
            meta={text}
            trailing={
              status === "pending" || status === "granted" ? null : (
                <Button size="sm" variant="secondary" onClick={() => void attempt(() => api.call("POST /v1/family/emergency-access/request", { body: { ownerAccountId: e.ownerAccountId! } }))}>
                  {t("settings.family.emergencyAsk")}
                </Button>
              )
            }
          />
        );
      })}
      {open ? (
        <EmergencyDialog
          others={others}
          folders={folders}
          onClose={() => setOpen(false)}
          onSave={async (body) => {
            await api.call("PUT /v1/family/emergency-access", { body });
            setOpen(false);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}

function EmergencyDialog({ others, folders, onClose, onSave }: { others: Member[]; folders: Folder[]; onClose: () => void; onSave: (body: { trusteeAccountId: string; folderIds: string[]; waitingDays: number }) => Promise<void> }) {
  const { t } = useI18n();
  const [who, setWho] = useState(others[0]?.accountId ?? "");
  const [days, setDays] = useState(7);
  const [chosen, setChosen] = useState(() => new Set(folders.map((x) => x.id)));
  const { busy, error, submit } = useSubmit();
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("settings.family.emergency")}
      description={t("settings.family.emergencyHint")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!who || !chosen.size} onClick={() => void submit(() => onSave({ trusteeAccountId: who, folderIds: [...chosen], waitingDays: days }))}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <SelectField label={t("settings.family.emergencyWho")} value={who} onChange={(e) => setWho(e.currentTarget.value)} options={others.map((m) => ({ value: m.accountId, label: m.displayName }))} />
        <SelectField label={t("settings.family.emergencyWait")} value={String(days)} onChange={(e) => setDays(Number(e.currentTarget.value))} options={WAITING_DAYS.map((d) => ({ value: String(d), label: t("settings.family.emergencyDays", { count: d }) }))} />
        <div role="group" aria-label={t("nav.folders")}>
          {folders.map((x) => (
            <Checkbox
              key={x.id}
              label={x.name}
              checked={chosen.has(x.id)}
              onChange={(on) =>
                setChosen((before) => {
                  const next = new Set(before);
                  if (on) next.add(x.id);
                  else next.delete(x.id);
                  return next;
                })
              }
            />
          ))}
        </div>
        {error ? <Banner tone="error">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}
