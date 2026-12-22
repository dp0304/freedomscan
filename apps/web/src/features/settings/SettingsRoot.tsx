import { useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { LOCALES, PLAN_LIMITS, PermissionLevel, UseCase, type PlanId, type ProfileCard } from "@freedomscan/schema";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  FilterChip,
  Icon,
  ListRow,
  PlanCard,
  PlanGrid,
  RadioGroup,
  SelectField,
  SyncStatus,
  TextField,
  useToast,
} from "@freedomscan/ui";
import { normalizeServerUrl, saveServerUrl } from "../../app/config.ts";
import { paths, SETTINGS_SECTIONS, type SettingsSection } from "../../app/paths.ts";
import { useAccount, useServices } from "../../app/services.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { AccountRequired, ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { COMPLETE_LOCALES, localeEndonym } from "../../i18n/locales.ts";
import { downloadBytes, safeFileName } from "../../lib/download.ts";
import { createZip } from "../../lib/zip.ts";
import { ConfirmDialog } from "../documents/dialogs.tsx";

const sk = (s: SettingsSection) => `settings.section.${s}` as MessageKey;

function AccountSection() {
  const { t, labels } = useI18n();
  const { session, signOut, config } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const [server, setServer] = useState(config.apiBaseUrl ?? "");
  if (session) {
    const a = session.session.account;
    return (
      <div className="form-stack">
        <p>{t("settings.account.signedIn", { name: a.displayName })}</p>
        <p className="field-note">
          {a.email ?? a.phone} · {new URL(session.serverUrl).host} · {t("settings.account.plan", { plan: labels.plan(a.plan) })}
        </p>
        <div className="form-actions">
          <Button variant="secondary" icon="logout" onClick={() => void signOut()}>
            {t("shell.signOut")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="form-stack">
      <Banner tone="info" title={t("settings.account.local")}>
        {t("settings.account.localHint")}
      </Banner>
      <div className="form-actions">
        <Button variant="primary" icon="login" onClick={() => navigate(`${paths.welcome}?step=signin`)}>
          {t("shell.signIn")}
        </Button>
      </div>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const url = normalizeServerUrl(server);
          saveServerUrl(url);
          toast.show({ message: t("settings.account.serverSaved"), tone: "success" });
        }}
      >
        <TextField label={t("settings.account.server")} hint={t("settings.account.serverHint")} inputMode="url" value={server} onChange={(e) => setServer(e.currentTarget.value)} placeholder="https://" />
        <div className="form-actions">
          <Button type="submit" variant="secondary">
            {t("settings.account.saveServer")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function StorageSection() {
  const { t, fmt, labels } = useI18n();
  const syncLabels = { local: labels.sync("local"), syncing: labels.sync("syncing"), synced: labels.sync("synced"), offline: labels.sync("offline"), conflict: labels.sync("conflict"), failed: labels.sync("failed") };
  const { data, persistent } = useServices();
  const account = useAccount();
  const toast = useToast();
  const errorText = useErrorText();
  const docs = useData(async (ds) => (await ds.listDocuments({ limit: 5000 })).items, []);
  const targets = useData(async () => (account ? account.api.call("GET /v1/storage/targets") : null), [account?.api]);
  const [busy, setBusy] = useState(false);
  const total = (docs.data ?? []).reduce((n, d) => n + (d.sizeBytes ?? 0), 0);

  const exportAll = async () => {
    setBusy(true);
    try {
      const files: { name: string; bytes: Uint8Array }[] = [];
      const used = new Set<string>();
      for (const d of docs.data ?? []) {
        let name = `${d.folderPath ? `${d.folderPath}/` : ""}${safeFileName(d.title)}`;
        for (let i = 2; used.has(name); i++) name = name.replace(/( \(\d+\))?\.pdf$/, ` (${i}).pdf`);
        used.add(name);
        files.push({ name, bytes: await data.getDocumentFile(d.id) });
      }
      downloadBytes(createZip(files), `freedomscan-export-${new Date().toISOString().slice(0, 10)}.zip`, "application/zip");
      toast.show({ message: t("settings.storage.exported", { count: files.length }), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-stack">
      <h2 className="section-header__title">{t("settings.storage.where")}</h2>
      {data.kind === "local" ? (
        <>
          <ListRow title={t("settings.storage.browser")} leadingIcon="monitor" meta={t("settings.storage.browserHint")} trailing={<SyncStatus state="local" labels={syncLabels} />} />
          {!persistent ? <Banner tone="warning">{t("settings.storage.notPersistent")}</Banner> : null}
        </>
      ) : null}
      {account ? (
        <>
          <h3 className="section-header__title">{t("settings.storage.targets")}</h3>
          {targets.error ? <ErrorState error={targets.error} onRetry={targets.reload} /> : null}
          {targets.data?.length === 0 ? <p className="muted">{t("settings.storage.noTargets")}</p> : null}
          <ul className="row-list">
            {(targets.data ?? []).map((tg) => (
              <li key={tg.id}>
                <ListRow
                  title={`${labels.storage(tg.kind)}${tg.accountLabel ? ` · ${tg.accountLabel}` : ""}`}
                  leadingIcon="cloud"
                  meta={`${tg.rootPath} · ${t("settings.storage.remote")}: ${tg.remoteAccessEnabled ? t("misc.yes") : t("misc.no")}`}
                  trailing={<SyncStatus state={tg.syncState} labels={syncLabels} />}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {docs.data ? <p className="field-note">{t("settings.storage.count", { count: docs.data.length, size: fmt.bytes(total) })}</p> : null}
      <p className="field-note">{t("settings.storage.versions")}</p>
      <div className="form-actions">
        <Button variant="secondary" icon="download" loading={busy} disabled={!docs.data?.length} onClick={() => void exportAll()}>
          {t("settings.storage.export")}
        </Button>
      </div>
      <p className="field-note">{t("settings.storage.exportHint")}</p>
    </div>
  );
}

function AiSection() {
  const { t, labels, fmt } = useI18n();
  const account = useAccount();
  const toast = useToast();
  const errorText = useErrorText();
  const clients = useData(async () => (account ? account.api.call("GET /v1/ai/clients") : null), [account?.api]);
  const folders = useData((ds) => ds.listFolders(), []);
  const audit = useData(async () => (account ? account.api.call("GET /v1/audit", { query: {} }) : null), [account?.api]);
  const [confirm, setConfirm] = useState(false);
  if (!account) return <AccountRequired feature={t(sk("ai"))} />;
  const levels = PermissionLevel.options.map((l) => ({ value: l, label: labels.permission(l) }));
  return (
    <div className="form-stack">
      <p>{t("settings.ai.intro")}</p>
      {clients.loading && !clients.data ? <Loading inline /> : null}
      {clients.error ? <ErrorState error={clients.error} onRetry={clients.reload} /> : null}
      {clients.data?.length === 0 ? <p className="muted">{t("settings.ai.none")}</p> : null}
      {(clients.data ?? []).map((c) => (
        <section key={c.id} className="ai-client" aria-label={c.name}>
          <ListRow
            title={c.name}
            leadingIcon="sparkle"
            meta={`${t("settings.ai.callsToday", { count: c.callsToday })} · ${c.grant.expiresAt ? t("settings.ai.expires", { date: fmt.date(c.grant.expiresAt) }) : t("settings.ai.noExpiry")}`}
            trailing={
              <Button
                size="sm"
                variant="text"
                onClick={async () => {
                  await account.api.call("DELETE /v1/ai/clients/:id", { params: { id: c.id } });
                  clients.reload();
                }}
              >
                {t("settings.ai.revoke")}
              </Button>
            }
          />
          <h3 className="section-header__title">{t("settings.ai.permissionsFor", { client: c.name })}</h3>
          {(folders.data ?? [])
            .filter((f) => !f.parentId)
            .map((f) => {
              const level = c.grant.folders.find((g) => g.folderId === f.id)?.level ?? c.grant.defaultLevel;
              return (
                <SelectField
                  key={f.id}
                  label={`${f.name}${f.sensitive ? ` · ${t("nav.sensitive")}` : ""}`}
                  value={level}
                  options={levels}
                  onChange={async (e) => {
                    const lvl = e.currentTarget.value as PermissionLevel;
                    try {
                      await account.api.call("PUT /v1/ai/clients/:id/grant", {
                        params: { id: c.id },
                        body: {
                          folders: [...c.grant.folders.filter((g) => g.folderId !== f.id), { folderId: f.id, level: lvl }],
                          defaultLevel: c.grant.defaultLevel,
                          profileCards: c.grant.profileCards,
                          shareLinks: c.grant.shareLinks,
                          duration: "30d",
                        },
                      });
                      toast.show({ message: t("settings.ai.saved"), tone: "success" });
                      clients.reload();
                    } catch (err) {
                      toast.show({ message: errorText(err), tone: "error" });
                    }
                  }}
                />
              );
            })}
        </section>
      ))}
      <h3 className="section-header__title">{t("settings.ai.audit")}</h3>
      {audit.data?.items.length === 0 ? <p className="muted">{t("settings.ai.auditEmpty")}</p> : null}
      <ul className="plain-list audit-list">
        {(audit.data?.items ?? []).slice(0, 20).map((ev) => (
          <li key={ev.id}>
            <span className="audit-list__time">{fmt.dateTime(ev.at)}</span> {ev.action}
            {ev.detail ? ` · ${ev.detail}` : ""}
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <Button variant="danger" icon="lock" onClick={() => setConfirm(true)}>
          {t("settings.ai.revokeAll")}
        </Button>
      </div>
      {confirm ? (
        <ConfirmDialog
          open
          title={t("settings.ai.revokeAll")}
          body={t("settings.ai.revokeAllConfirm")}
          confirmLabel={t("settings.ai.revokeAll")}
          danger
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            const r = await account.api.call("DELETE /v1/ai/clients");
            setConfirm(false);
            toast.show({ message: t("settings.ai.revoked", { count: r.revoked }), tone: "success" });
            clients.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function PlansSection() {
  const { t, labels, fmt } = useI18n();
  const account = useAccount();
  const navigate = useNavigate();
  const prices = useData(async () => (account ? account.api.call("GET /v1/plans") : null), [account?.api]);
  const [cancelInfo, setCancelInfo] = useState(false);
  const current: PlanId = account?.session.session.account.plan ?? "free";
  const price = (plan: PlanId) => prices.data?.find((p) => p.plan === plan);
  const money = (minor: number | null | undefined, currency: string) => (minor == null ? null : fmt.money(minor / 100, currency));
  const features = (plan: PlanId) => {
    const l = PLAN_LIMITS[plan];
    const out: string[] = [];
    if (plan === "selfhost") return [t("settings.plans.selfhost")];
    if (l.storageBytes) out.push(t("settings.plans.storage", { size: fmt.bytes(l.storageBytes) }));
    if (l.aiPagesPerMonth) out.push(t("settings.plans.ai", { count: fmt.number(l.aiPagesPerMonth) }));
    out.push(l.members > 1 ? t("settings.plans.members", { count: l.members }) : l.mcpCallsPerDay ? t("settings.plans.mcp", { count: l.mcpCallsPerDay }) : t("settings.plans.mcpUnlimited"));
    return out;
  };
  const choose = (plan: PlanId) => {
    if (!account) navigate(`${paths.welcome}?step=signin`);
    else
      void account.api
        .call("POST /v1/billing/checkout", { body: { plan, period: "yearly" } })
        .then((r) => location.assign(r.checkoutUrl))
        .catch(() => undefined);
  };
  return (
    <>
      <PlanGrid
        header={t("settings.plans.header")}
        footer={
          <p className="field-note">
            {t("settings.plans.trial")}{" "}
            <button type="button" className="text-link" onClick={() => setCancelInfo(true)}>
              {t("settings.plans.howToCancel")}
            </button>
          </p>
        }
      >
        {(["free", "plus", "family"] as const).map((plan) => {
          const p = price(plan);
          const yearly = p ? money(p.yearly, p.currency) : null;
          const monthly = p ? money(p.monthly, p.currency) : null;
          return (
            <PlanCard
              key={plan}
              name={labels.plan(plan)}
              price={plan === "free" ? t("settings.plans.free") : yearly ? t("settings.plans.perYear", { price: yearly }) : "—"}
              priceNote={monthly ? t("settings.plans.perMonth", { price: monthly }) : undefined}
              features={features(plan)}
              current={plan === current}
              currentLabel={t("doc.versionLatest")}
              choices={plan === "free" || plan === current ? [] : [{ label: t("settings.plans.choose", { plan: labels.plan(plan) }), onClick: () => choose(plan) }]}
              cancelLabel={t("settings.plans.howToCancel")}
              onCancelInfo={() => setCancelInfo(true)}
            />
          );
        })}
      </PlanGrid>
      {cancelInfo ? (
        <Dialog open onClose={() => setCancelInfo(false)} title={t("settings.plans.howToCancel")} closeLabel={t("shell.close")} size="sm">
          <p>{t("settings.plans.cancelBody")}</p>
        </Dialog>
      ) : null}
    </>
  );
}

function FamilySection() {
  const { t } = useI18n();
  const account = useAccount();
  const toast = useToast();
  const errorText = useErrorText();
  const family = useData(async () => (account ? account.api.call("GET /v1/family") : null), [account?.api]);
  const [who, setWho] = useState("");
  const [role, setRole] = useState<"editor" | "viewer">("viewer");
  if (!account) return <AccountRequired feature={t(sk("family"))} />;
  if (family.error) return <ErrorState error={family.error} onRetry={family.reload} />;
  if (family.loading && !family.data) return <Loading inline />;
  const f = family.data;
  return (
    <div className="form-stack">
      <p>{t("settings.family.intro")}</p>
      {!f ? (
        <EmptyState
          illustration="none"
          title={t("settings.family.none")}
          headingLevel={3}
          action={{ label: t("settings.family.create"), onClick: () => void account.api.call("POST /v1/family").then(() => family.reload()) }}
        />
      ) : (
        <>
          <h3 className="section-header__title">{t("settings.family.members", { count: f.members.length })}</h3>
          <ul className="row-list">
            {f.members.map((m) => (
              <li key={m.accountId}>
                <ListRow title={m.displayName} leadingIcon="user" meta={t(`settings.family.role.${m.role}` as MessageKey)} />
              </li>
            ))}
          </ul>
          <p className="field-note">
            {t("settings.family.emergency")}: {f.emergencyAccess.length ? f.emergencyAccess.length : t("settings.family.emergencyNone")}
          </p>
          <form
            className="form-row"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const r = await account.api.call("POST /v1/family/invites", { body: { emailOrPhone: who.trim(), role } });
                await navigator.clipboard?.writeText(r.inviteUrl);
                toast.show({ message: t("settings.family.inviteCreated"), tone: "success" });
                setWho("");
              } catch (err) {
                toast.show({ message: errorText(err), tone: "error" });
              }
            }}
          >
            <TextField label={t("settings.family.inviteWho")} value={who} onChange={(e) => setWho(e.currentTarget.value)} />
            <SelectField
              label={t("settings.family.inviteRole")}
              value={role}
              onChange={(e) => setRole(e.currentTarget.value as "editor" | "viewer")}
              options={[
                { value: "viewer", label: t("settings.family.role.viewer") },
                { value: "editor", label: t("settings.family.role.editor") },
              ]}
            />
            <Button type="submit" variant="primary" icon="mail" disabled={!who.trim()}>
              {t("settings.family.invite")}
            </Button>
          </form>
        </>
      )}
    </div>
  );
}

function ProfileCardsSection() {
  const { t } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const cards = useData((ds) => ds.listProfileCards(), []);
  const [name, setName] = useState("");
  const [relation, setRelation] = useState<ProfileCard["relation"]>("self");
  const relations: ProfileCard["relation"][] = ["self", "spouse", "child", "parent", "other"];
  return (
    <div className="form-stack">
      <p>{t("settings.cards.intro")}</p>
      {cards.data?.length === 0 ? <p className="muted">{t("settings.cards.empty")}</p> : null}
      <ul className="row-list">
        {(cards.data ?? []).map((c) => (
          <li key={c.id}>
            <ListRow
              title={c.displayName}
              leadingIcon="idCard"
              meta={`${t(`settings.cards.relation.${c.relation}` as MessageKey)} · ${t("settings.cards.values", { count: c.values.length })}`}
              trailing={
                <Button size="sm" variant="text" icon="trash" iconOnly onClick={() => void data.deleteProfileCard(c.id)}>
                  {`${t("settings.cards.delete")}: ${c.displayName}`}
                </Button>
              }
            />
          </li>
        ))}
      </ul>
      <form
        className="form-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          await data.createProfileCard({ displayName: name.trim(), relation, values: [] });
          setName("");
          toast.show({ message: t("settings.cards.created"), tone: "success" });
        }}
      >
        <TextField label={t("settings.cards.name")} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <SelectField
          label={t("settings.cards.relation")}
          value={relation}
          onChange={(e) => setRelation(e.currentTarget.value as ProfileCard["relation"])}
          options={relations.map((r) => ({ value: r, label: t(`settings.cards.relation.${r}` as MessageKey) }))}
        />
        <Button type="submit" variant="primary" icon="plus" disabled={!name.trim()}>
          {t("settings.cards.add")}
        </Button>
      </form>
    </div>
  );
}

function HomeSection() {
  const { t, labels } = useI18n();
  const { prefs, updatePrefs, local } = useServices();
  const toast = useToast();
  return (
    <div className="form-stack">
      <p>{t("settings.home.intro")}</p>
      <div className="chip-row chip-row--large" role="group" aria-label={t(sk("home"))}>
        {UseCase.options.map((u) => (
          <FilterChip
            key={u}
            selected={prefs.uses.includes(u)}
            onChange={(on) => {
              const uses = on ? [...prefs.uses, u] : prefs.uses.filter((x) => x !== u);
              updatePrefs({ uses, homeShortcuts: null });
              if (local) void local.applyUses(uses);
              toast.show({ message: t("settings.home.saved") });
            }}
          >
            {labels.useCase(u)}
          </FilterChip>
        ))}
      </div>
    </div>
  );
}

function LanguageSection() {
  const { t, locale } = useI18n();
  const { setLocale } = useServices();
  return (
    <div className="form-stack">
      <p>{t("settings.language.intro")}</p>
      <RadioGroup
        label={t(sk("language"))}
        hideLabel
        value={locale}
        onChange={(l) => void setLocale(l)}
        options={LOCALES.map((l) => ({ value: l, label: localeEndonym(l), ...(COMPLETE_LOCALES.includes(l) ? {} : { description: t("settings.language.partial") }) }))}
      />
    </div>
  );
}

function AppearanceSection() {
  const { t } = useI18n();
  const { prefs, updatePrefs } = useServices();
  return (
    <RadioGroup
      label={t("settings.appearance.theme")}
      value={prefs.theme}
      onChange={(theme) => updatePrefs({ theme })}
      options={[
        { value: "system", label: t("settings.appearance.system") },
        { value: "light", label: t("settings.appearance.light") },
        { value: "dark", label: t("settings.appearance.dark") },
      ]}
    />
  );
}

function PrivacySection() {
  const { t, fmt } = useI18n();
  const { prefs, config } = useServices();
  return (
    <div className="form-stack">
      <p>{t("settings.privacy.intro")}</p>
      {config.edition === "cn" ? (
        <p>{t("settings.privacy.consent", { state: prefs.consentAt ? t("settings.privacy.consentGiven", { date: fmt.date(prefs.consentAt) }) : t("settings.privacy.consentNone") })}</p>
      ) : null}
      <p>
        <a className="text-link" href="https://github.com/freedomscan" rel="noopener noreferrer" target="_blank">
          {t("settings.privacy.sourceCode")} <Icon name="external" size={14} />
        </a>
      </p>
    </div>
  );
}

const SECTIONS: Record<SettingsSection, () => React.ReactNode> = {
  account: () => <AccountSection />,
  storage: () => <StorageSection />,
  ai: () => <AiSection />,
  plans: () => <PlansSection />,
  family: () => <FamilySection />,
  "profile-cards": () => <ProfileCardsSection />,
  home: () => <HomeSection />,
  language: () => <LanguageSection />,
  appearance: () => <AppearanceSection />,
  privacy: () => <PrivacySection />,
};

function SectionPage({ id }: { id: SettingsSection }) {
  const { t } = useI18n();
  return (
    <div className="settings-content">
      <PageHeader title={t(sk(id))} back={{ to: paths.settings(), label: t("settings.title") }} />
      {SECTIONS[id]()}
    </div>
  );
}

function SettingsIndex() {
  const { t } = useI18n();
  return (
    <div className="settings-content">
      <PageHeader title={t("settings.title")} />
      <ul className="row-list">
        {SETTINGS_SECTIONS.map((s) => (
          <li key={s.id}>
            <ListRow title={t(sk(s.id))} leadingIcon={s.icon} renderLink={(p) => <Link to={paths.settings(s.id)} {...p} />} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SettingsRoot() {
  const { t } = useI18n();
  return (
    <div className="page page--settings">
      <nav className="settings-nav" aria-label={t("settings.title")}>
        <ul>
          {SETTINGS_SECTIONS.map((s) => (
            <li key={s.id}>
              <NavLink to={paths.settings(s.id)} className="nav-item">
                <Icon name={s.icon} size={18} />
                <span className="nav-item__label">{t(sk(s.id))}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Routes>
        <Route index element={<SettingsIndex />} />
        {SETTINGS_SECTIONS.map((s) => (
          <Route key={s.id} path={s.id} element={<SectionPage id={s.id} />} />
        ))}
        <Route path="*" element={<Navigate to={paths.settings()} replace />} />
      </Routes>
    </div>
  );
}
