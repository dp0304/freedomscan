import { useState } from "react";
import { Banner, Button, ListRow, ProgressBar, SyncStatus, useToast } from "@freedomscan/ui";
import { useAccount, useServices } from "../../app/services.tsx";
import { ErrorState, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { KEEP_VERSIONS } from "../../data/local-source.ts";
import { useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { downloadBytes, openDownload, safeFileName } from "../../lib/download.ts";
import { createZip } from "../../lib/zip.ts";
import { MoveHere } from "./MoveHere.tsx";
import { OfflineRows } from "./OfflineRows.tsx";

/** Where the documents are, how much room they take, and taking all of them along. */
export function StorageSection() {
  return (
    <div className="form-stack">
      {useAccount() ? <OnServer /> : <InBrowser />}
      <OfflineRows />
    </div>
  );
}

function InBrowser() {
  const { t, fmt } = useI18n();
  const { data, persistent } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const docs = useData((ds) => ds.allDocuments(), []);
  const [busy, setBusy] = useState(false);
  const amount = t("settings.storage.count", { count: docs.data?.length ?? 0, size: fmt.bytes((docs.data ?? []).reduce((n, d) => n + (d.sizeBytes ?? 0), 0)) });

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
      downloadBytes(createZip(files), `freedomscan-export-${isoDate(new Date())}.zip`, "application/zip");
      toast.show({ message: t("settings.storage.exported", { count: files.length }), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 className="section-header__title">{t("settings.storage.where")}</h2>
      <ListRow title={t("settings.storage.browser")} leadingIcon="monitor" meta={[...(docs.data ? [amount] : []), t("settings.storage.browserHint")].join(" · ")} />
      {!persistent ? <Banner tone="warning">{t("settings.storage.notPersistent")}</Banner> : null}
      <ExportRow hint={[t("settings.storage.exportHint"), t("settings.storage.exportFirst")].join(" · ")} busy={busy} disabled={!docs.data?.length} onExport={exportAll} />
      <ListRow title={t("settings.storage.versions")} leadingIcon="history" meta={t("settings.storage.versionsHint", { count: KEEP_VERSIONS })} />
    </>
  );
}

function OnServer() {
  const { t, fmt, labels } = useI18n();
  const { me } = useServices();
  const { api, session } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const targets = useData(() => api.call("GET /v1/storage/targets"), [api]);
  const [busy, setBusy] = useState(false);
  const syncLabels = { local: labels.sync("local"), syncing: labels.sync("syncing"), synced: labels.sync("synced"), offline: labels.sync("offline"), conflict: labels.sync("conflict"), failed: labels.sync("failed") };
  const usage = me?.usage;
  const limit = usage?.storageLimitBytes ?? null;
  const used = usage ? (limit === null ? t("settings.storage.used", { size: fmt.bytes(usage.storageBytes) }) : t("settings.storage.usedOf", { size: fmt.bytes(usage.storageBytes), limit: fmt.bytes(limit) })) : undefined;
  /** Drives of the user that the server may read; the server itself is the first in the list. */
  const drives = (targets.data ?? []).filter((d) => d.id !== "server");

  /** The server packs while the browser downloads, so that a large library fits, too. */
  const exportAll = async () => {
    setBusy(true);
    try {
      const { jobId } = await api.call("POST /v1/export");
      let job = await api.call("GET /v1/export/:jobId", { params: { jobId } });
      while (job.status === "pending") {
        await new Promise((r) => setTimeout(r, 1000));
        job = await api.call("GET /v1/export/:jobId", { params: { jobId } });
      }
      if (!job.downloadUrl) throw new Error(t("err.server"));
      openDownload(api.link(job.downloadUrl));
      toast.show({ message: t("settings.storage.exportStarted"), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2 className="section-header__title">{t("settings.storage.where")}</h2>
      <ListRow title={t("settings.storage.server", { host: new URL(session.serverUrl).host })} leadingIcon="server" meta={used} />
      {usage && limit !== null ? <ProgressBar value={Math.min(usage.storageBytes, limit)} max={limit} label={t("settings.section.storage")} valueText={used} /> : null}
      {usage?.readOnly ? <Banner tone="warning">{t("settings.storage.full")}</Banner> : null}
      <MoveHere />
      <ExportRow hint={t("settings.storage.exportServerHint")} busy={busy} onExport={exportAll} />
      {targets.error ? <ErrorState error={targets.error} onRetry={targets.reload} /> : null}
      {drives.length ? (
        <>
          <h3 className="section-header__title">{t("settings.storage.targets")}</h3>
          <ul className="row-list">
            {drives.map((d) => (
              <li key={d.id}>
                <ListRow
                  title={`${labels.storage(d.kind)}${d.accountLabel ? ` · ${d.accountLabel}` : ""}`}
                  leadingIcon="cloud"
                  meta={`${d.rootPath} · ${t("settings.storage.remote")}: ${d.remoteAccessEnabled ? t("misc.yes") : t("misc.no")}`}
                  trailing={<SyncStatus state={d.syncState} labels={syncLabels} />}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

function ExportRow({ hint, busy, disabled = false, onExport }: { hint: string; busy: boolean; disabled?: boolean; onExport: () => Promise<void> }) {
  const { t } = useI18n();
  return (
    <ListRow
      title={t("settings.storage.export")}
      leadingIcon="download"
      meta={hint}
      trailing={
        <Button size="sm" variant="secondary" loading={busy} disabled={disabled} onClick={() => void onExport()}>
          {t("act.export")}
        </Button>
      }
    />
  );
}
