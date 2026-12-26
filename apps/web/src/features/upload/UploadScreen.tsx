import { useEffect } from "react";
import { Button } from "@freedomscan/ui";
import { DropZone } from "../../components/DropZone.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useScanAction, useShell } from "../../shell/ShellContext.tsx";

interface LaunchParams {
  files: { getFile(): Promise<File> }[];
}

/** /upload: where "Open with" of the installed app arrives with its files. */
export default function UploadScreen() {
  const { t } = useI18n();
  const shell = useShell();
  const scan = useScanAction();

  useEffect(() => {
    const queue = (window as Window & { launchQueue?: { setConsumer(cb: (p: LaunchParams) => void): void } }).launchQueue;
    queue?.setConsumer(async (p) => {
      const files = await Promise.all(p.files.map((h) => h.getFile()));
      if (files.length) shell.openUpload({ files });
    });
  }, [shell]);

  return (
    <div className="page page--tool" data-hue="cobalt">
      <PageHeader title={t("upload.title")} />
      <DropZone accept="application/pdf,.pdf,image/*,.heic,.heif" multiple label={t("upload.drop")} hint={t("upload.accepts")} scene="import_files" onFiles={(files) => shell.openUpload({ files })}>
        <Button variant="secondary" icon={scan.icon} onClick={scan.onClick}>
          {scan.label}
        </Button>
      </DropZone>
    </div>
  );
}
