import { useState } from "react";
import type { Folder } from "@freedomscan/schema";
import { Button, Checkbox, Dialog, TextField } from "@freedomscan/ui";
import { FolderSelect } from "../../components/folders.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { errorMessage } from "../../lib/errors.ts";

export function MoveDialog({ open, count, folders, initial, onClose, onMove }: { open: boolean; count: number; folders: Folder[]; initial?: string; onClose: () => void; onMove: (folderId: string) => Promise<void> }) {
  const { t } = useI18n();
  const [dest, setDest] = useState(initial ?? folders[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("docs.moveDialogTitle", { count })}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!dest}
            onClick={async () => {
              setBusy(true);
              try {
                await onMove(dest);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("act.move")}
          </Button>
        </>
      }
    >
      <FolderSelect folders={folders} value={dest} onChange={setDest} label={t("docs.moveTo")} />
    </Dialog>
  );
}

export function TagDialog({ open, count, suggestions, onClose, onTag }: { open: boolean; count: number; suggestions: string[]; onClose: () => void; onTag: (tag: string) => Promise<void> }) {
  const { t } = useI18n();
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const v = tag.trim().replace(/^#/, "");
    if (!v) return;
    setBusy(true);
    try {
      await onTag(v);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("docs.tagDialogTitle", { count })}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!tag.trim()} onClick={() => void submit()}>
            {t("act.tag")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField label={t("docs.tagName")} value={tag} onChange={(e) => setTag(e.currentTarget.value)} list="tag-suggestions" autoComplete="off" data-autofocus="" />
        <datalist id="tag-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </form>
    </Dialog>
  );
}

export function NewFolderDialog({ open, folders, parentId, onClose, onCreate }: { open: boolean; folders: Folder[]; parentId: string | null; onClose: () => void; onCreate: (input: { name: string; parentId: string | null; sensitive: boolean }) => Promise<void> }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [parent, setParent] = useState(parentId ?? "");
  const [sensitive, setSensitive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: name.trim(), parentId: parent || null, sensitive });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("docs.newFolderTitle")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void submit()}>
            {t("act.create")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="form-stack"
      >
        <TextField label={t("docs.folderName")} value={name} onChange={(e) => setName(e.currentTarget.value)} error={error ?? undefined} data-autofocus="" />
        <FolderSelect folders={folders} value={parent} onChange={setParent} label={t("docs.parentFolder")} includeRoot />
        <Checkbox label={t("docs.sensitiveFolder")} description={t("docs.sensitiveFolderHint")} checked={sensitive} onChange={setSensitive} />
      </form>
    </Dialog>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, danger, onClose, onConfirm }: { open: boolean; title: string; body?: string; confirmLabel: string; danger?: boolean; onClose: () => void; onConfirm: () => Promise<void> | void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={body}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
