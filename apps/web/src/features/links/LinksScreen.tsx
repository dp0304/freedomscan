import { useState } from "react";
import { useSearchParams } from "react-router";
import { INBOX_STAGING_MAX_DAYS } from "@freedomscan/schema";
import { Badge, Button, Checkbox, Dialog, EmptyState, ListRow, SegmentedControl, SelectField, TextAreaField, TextField, useToast } from "@freedomscan/ui";
import { useAccount } from "../../app/services.tsx";
import { FolderSelect } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { AccountRequired, ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { addDays } from "../../lib/dates.ts";

function copy(text: string, done: () => void) {
  void navigator.clipboard?.writeText(text).then(done, done);
}

function ShareLinks() {
  const { t, fmt } = useI18n();
  const account = useAccount()!;
  const toast = useToast();
  const links = useData(() => account.api.call("GET /v1/share-links"), [account.api]);
  if (links.error) return <ErrorState error={links.error} onRetry={links.reload} />;
  if (!links.data) return <Loading inline />;
  return (
    <>
      <p>{t("links.share.intro")}</p>
      {links.data.length === 0 ? <EmptyState illustration="none" title={t("links.share.empty")} headingLevel={3} /> : null}
      <ul className="row-list">
        {links.data.map((l) => (
          <li key={l.id}>
            <ListRow
              title={l.url}
              leadingIcon="link"
              meta={`${t("links.share.expires", { date: fmt.date(l.expiresAt) })} · ${t("links.share.views", { count: l.viewCount })}`}
              badges={l.revokedAt ? <Badge>{t("links.share.revoked")}</Badge> : null}
              trailing={
                l.revokedAt ? null : (
                  <span className="row-actions">
                    <Button size="sm" variant="text" icon="copy" onClick={() => copy(l.url, () => toast.show({ message: t("act.copied") }))}>
                      {t("links.copy")}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await account.api.call("DELETE /v1/share-links/:id", { params: { id: l.id } });
                        links.reload();
                      }}
                    >
                      {t("links.share.revoke")}
                    </Button>
                  </span>
                )
              }
            />
          </li>
        ))}
      </ul>
    </>
  );
}

function InboxLinks() {
  const { t, fmt } = useI18n();
  const account = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const links = useData(() => account.api.call("GET /v1/inbox-links"), [account.api]);
  const folders = useData((ds) => ds.listFolders(), []);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [items, setItems] = useState("");
  const [days, setDays] = useState("7");
  const [folderId, setFolderId] = useState("");
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const lines = items.split("\n").map((s) => s.trim()).filter(Boolean);
    const dest = folderId || folders.data?.find((f) => f.systemKey === "inbox")?.id;
    if (!name.trim() || !lines.length || !dest) return;
    setBusy(true);
    try {
      const link = await account.api.call("POST /v1/inbox-links", {
        body: {
          name: name.trim(),
          items: lines.map((l, i) => ({ id: `item-${i + 1}`, name: l, required: true })),
          destinationFolderId: dest,
          expiresAt: addDays(new Date(), Number(days)).toISOString(),
          verification: verify ? "email" : "none",
          notifyOnSubmission: true,
        },
      });
      setOpen(false);
      copy(link.url, () => toast.show({ message: t("links.inbox.created"), tone: "success" }));
      links.reload();
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (links.error) return <ErrorState error={links.error} onRetry={links.reload} />;
  return (
    <>
      <p>{t("links.inbox.intro")}</p>
      <div className="form-actions">
        <Button variant="primary" icon="plus" onClick={() => setOpen(true)}>
          {t("links.inbox.new")}
        </Button>
      </div>
      {!links.data ? <Loading inline /> : null}
      {links.data?.length === 0 ? <EmptyState illustration="inbox" title={t("links.inbox.empty")} headingLevel={3} /> : null}
      <ul className="row-list">
        {(links.data ?? []).map((l) => (
          <li key={l.id}>
            <ListRow
              title={l.name}
              leadingIcon="inbox"
              meta={t("links.inbox.submissions", { date: fmt.date(l.expiresAt) })}
              trailing={
                <span className="row-actions">
                  <Button size="sm" variant="text" icon="copy" onClick={() => copy(l.url, () => toast.show({ message: t("act.copied") }))}>
                    {t("links.copy")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await account.api.call("DELETE /v1/inbox-links/:id", { params: { id: l.id } });
                      links.reload();
                    }}
                  >
                    {t("links.inbox.delete")}
                  </Button>
                </span>
              }
            />
          </li>
        ))}
      </ul>
      {open ? (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={t("links.inbox.new")}
          closeLabel={t("shell.close")}
          size="md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t("act.cancel")}
              </Button>
              <Button variant="primary" loading={busy} disabled={!name.trim() || !items.trim()} onClick={() => void create()}>
                {t("links.inbox.create")}
              </Button>
            </>
          }
        >
          <div className="form-stack">
            <TextField label={t("links.inbox.name")} placeholder={t("links.inbox.namePlaceholder")} value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus="" />
            <TextAreaField label={t("links.inbox.items")} placeholder={t("links.inbox.itemsPlaceholder")} rows={4} value={items} onChange={(e) => setItems(e.currentTarget.value)} />
            <SelectField
              label={t("links.inbox.days")}
              value={days}
              onChange={(e) => setDays(e.currentTarget.value)}
              options={[3, 7, 14, 30].map((d) => ({ value: String(d), label: t("doc.share.days", { count: d }) }))}
            />
            {folders.data ? <FolderSelect folders={folders.data} value={folderId} onChange={setFolderId} label={t("links.inbox.folder")} emptyOption={folders.data.find((f) => f.systemKey === "inbox")?.name ?? ""} /> : null}
            <Checkbox label={t("links.inbox.verify")} checked={verify} onChange={setVerify} />
            <p className="field-note">{t("handoff.encrypted")} · {INBOX_STAGING_MAX_DAYS}</p>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

/** Send & receive (§8.11 share links, §8.12 request links). Both need an account (server). */
export default function LinksScreen() {
  const { t } = useI18n();
  const account = useAccount();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "inbox" ? "inbox" : "share";
  return (
    <div className="page page--narrow">
      <PageHeader title={t("links.title")} />
      <SegmentedControl
        label={t("links.title")}
        value={tab}
        onChange={(v) => setParams({ tab: v })}
        options={[
          { value: "share", label: t("links.tab.share"), icon: "share" },
          { value: "inbox", label: t("links.tab.inbox"), icon: "inbox" },
        ]}
      />
      <div className="tab-panel">{!account ? <AccountRequired feature={tab === "share" ? t("links.tab.share") : t("links.tab.inbox")} /> : tab === "share" ? <ShareLinks /> : <InboxLinks />}</div>
    </div>
  );
}
