import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Device } from "@freedomscan/schema";
import { Button, Dialog, EmptyState, ListRow, TextField, useToast } from "@freedomscan/ui";
import type { ApiClient } from "../../api/client.ts";
import { paths } from "../../app/paths.ts";
import type { StoredSession } from "../../app/prefs.ts";
import { useAccount, useServices } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { ErrorState, useErrorText, useSubmit } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { ConfirmDialog } from "../documents/dialogs.tsx";
import { TimeZone } from "./TimeZone.tsx";

/** Who is signed in, on which devices, and how to leave. */
export function AccountSection() {
  const { t } = useI18n();
  const account = useAccount();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (account) return <SignedIn {...account} />;
  return (
    <EmptyState
      art={<EmptyScene name="send_pc" hue="sky" />}
      title={t("settings.account.local")}
      description={t("settings.account.localHint")}
      action={{ label: t("shell.signIn"), icon: "login", onClick: () => navigate(paths.signIn(pathname)) }}
    />
  );
}

function SignedIn({ api, session }: { api: ApiClient; session: StoredSession }) {
  const { t, fmt, labels } = useI18n();
  const { me, signOut, refreshMe } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const devices = useData(() => api.call("GET /v1/devices"), [api]);
  const [open, setOpen] = useState<"name" | "delete" | { device: Device } | null>(null);
  const a = me?.account ?? session.session.account;
  const host = new URL(session.serverUrl).host;
  const who = a.email ?? a.phone ?? a.displayName;
  const close = () => setOpen(null);

  return (
    <div className="form-stack">
      <ListRow
        title={a.displayName}
        leadingIcon="user"
        meta={[who, host, ...(me && !me.selfHosted ? [t("settings.account.plan", { plan: labels.plan(a.plan) })] : [])].join(" · ")}
        trailing={
          <span className="row-actions">
            <Button size="sm" variant="ghost" onClick={() => setOpen("name")}>
              {t("settings.account.changeName")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void signOut()}>
              {t("shell.signOut")}
            </Button>
          </span>
        }
      />

      {a.timeZone ? <TimeZone api={api} zone={a.timeZone} /> : null}

      <h2 className="section-header__title">{t("settings.account.devices")}</h2>
      {devices.error ? <ErrorState error={devices.error} onRetry={devices.reload} /> : null}
      <ul className="row-list">
        {(devices.data ?? []).map((d) => (
          <li key={d.id}>
            <ListRow
              title={d.name}
              leadingIcon={d.platform === "ios" || d.platform === "android" ? "phone" : "monitor"}
              meta={d.current ? t("settings.account.thisDevice") : t("settings.account.lastUsed", { date: fmt.dateTime(d.lastSeenAt) })}
              trailing={
                d.current ? null : (
                  <Button size="sm" variant="text" onClick={() => setOpen({ device: d })} aria-label={`${t("shell.signOut")}: ${d.name}`}>
                    {t("shell.signOut")}
                  </Button>
                )
              }
            />
          </li>
        ))}
      </ul>

      {a.deletionScheduledAt ? null : (
        <ListRow
          className="settings-card__last"
          leadingIcon="trash"
          title={t("settings.account.delete")}
          meta={t("settings.account.deleteHint", { host })}
          trailing={
            <Button size="sm" variant="danger-quiet" onClick={() => setOpen("delete")}>
              {t("settings.account.delete")}
            </Button>
          }
        />
      )}

      {open === "name" ? (
        <NameDialog
          name={a.displayName}
          onClose={close}
          onSave={async (displayName) => {
            await refreshMe(await api.call("PATCH /v1/me", { body: { displayName } }));
            close();
            toast.show({ message: t("settings.account.nameSaved"), tone: "success" });
          }}
        />
      ) : null}
      {open === "delete" ? (
        <ConfirmDialog
          open
          danger
          title={t("settings.account.deleteTitle")}
          body={t("settings.account.deleteBody", { who, host })}
          confirmLabel={t("settings.account.delete")}
          onClose={close}
          onConfirm={async () => {
            await api.call("DELETE /v1/me");
            close();
            await refreshMe().catch((e: unknown) => toast.show({ message: errorText(e), tone: "error" }));
          }}
        />
      ) : null}
      {typeof open === "object" && open ? (
        <ConfirmDialog
          open
          title={t("settings.account.deviceOutTitle", { device: open.device.name })}
          body={t("settings.account.deviceOutBody")}
          confirmLabel={t("shell.signOut")}
          onClose={close}
          onConfirm={async () => {
            await api.call("DELETE /v1/devices/:id", { params: { id: open.device.id } });
            close();
            devices.reload();
            toast.show({ message: t("settings.account.deviceGone", { device: open.device.name }), tone: "success" });
          }}
        />
      ) : null}
    </div>
  );
}

function NameDialog({ name, onClose, onSave }: { name: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const { t } = useI18n();
  const [value, setValue] = useState(name);
  const { busy, error, submit } = useSubmit();
  const save = () => {
    if (value.trim()) void submit(() => onSave(value.trim()));
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("settings.account.changeName")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={save}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <TextField label={t("settings.account.name")} hint={t("settings.account.nameHint")} maxLength={80} autoComplete="name" value={value} onChange={(e) => setValue(e.currentTarget.value)} error={error ?? undefined} data-autofocus="" />
      </form>
    </Dialog>
  );
}
