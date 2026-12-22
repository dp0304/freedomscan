import { useEffect } from "react";
import { EmptyState } from "@freedomscan/ui";
import { PageHeader } from "../../components/PageHeader.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useShell } from "../../shell/ShellContext.tsx";

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}

/** /upload — target of the PWA file handler ("Open with Freedomscan") and of the Upload button. */
export default function UploadScreen() {
  const { t } = useI18n();
  const shell = useShell();

  useEffect(() => {
    const queue = (window as Window & { launchQueue?: { setConsumer(cb: (p: LaunchParams) => void): void } }).launchQueue;
    queue?.setConsumer(async (p) => {
      const files = await Promise.all(p.files.map((h) => h.getFile()));
      if (files.length) shell.openUpload({ files });
    });
  }, [shell]);

  return (
    <div className="page page--narrow">
      <PageHeader title={t("upload.title")} />
      <EmptyState
        illustration="documents"
        title={t("upload.drop")}
        description={`${t("upload.accepts")} · ${t("upload.dropHint")}`}
        action={{ label: t("upload.choose"), icon: "upload", onClick: () => shell.openUpload() }}
        secondaryActions={[{ label: t("shell.scanWithPhone"), icon: "qr", onClick: () => shell.openHandoff() }]}
      />
    </div>
  );
}
