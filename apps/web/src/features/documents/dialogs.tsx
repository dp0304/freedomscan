import { useState } from "react";
import { LIMITS, type Folder } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Dialog, TextField } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { FolderSelect } from "../../components/folders.tsx";
import { FarLine, type Far } from "../../components/Many.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";

/** `far`, here and below: there while many documents are worked on. Closing the dialog would not end that. */
export function MoveDialog({ open, count, folders, initial, far = null, onClose, onMove }: { open: boolean; count: number; folders: Folder[]; initial?: string; far?: Far | null; onClose: () => void; onMove: (folderId: string) => Promise<void> }) {
  const { t } = useI18n();
  const { data } = useServices();
  const [dest, setDest] = useState(initial ?? folders[0]?.id ?? "");
  /** The name of a folder that is made on the way, inside the chosen one. */
  const [fresh, setFresh] = useState<string | null>(null);
  const { busy, error, submit } = useSubmit();
  const name = fresh?.trim() ?? "";
  const ready = fresh === null ? Boolean(dest) : Boolean(name);
  const go = () =>
    submit(async () => {
      if (fresh === null) return onMove(dest);
      const same = folders.find((f) => (f.parentId ?? "") === dest && f.name.toLowerCase() === name.toLowerCase());
      const folder = same ?? (await data.createFolder({ name, parentId: dest || null }));
      // It is there now, also when the moving has to be tried again.
      setDest(folder.id);
      setFresh(null);
      await onMove(folder.id);
    });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!far}
      title={t("docs.moveDialogTitle", { count })}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <FarLine far={far} />
          <Button variant="secondary" disabled={far !== null} onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void go()}>
            {t("act.move")}
          </Button>
        </>
      }
    >
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void go();
        }}
      >
        {fresh === null ? null : <TextField label={t("docs.folderName")} value={fresh} onChange={(e) => setFresh(e.currentTarget.value)} maxLength={LIMITS.folderName} autoFocus />}
        <FolderSelect folders={folders} value={dest} onChange={setDest} label={t(fresh === null ? "docs.moveTo" : "docs.parentFolder")} includeRoot={fresh !== null} />
        <Button
          variant="text"
          size="sm"
          {...(fresh === null ? { icon: "plus" as const } : {})}
          onClick={() => {
            setFresh(fresh === null ? "" : null);
            if (!dest) setDest(initial ?? folders[0]?.id ?? "");
          }}
        >
          {t(fresh === null ? "act.newFolder" : "docs.existingFolder")}
        </Button>
        {error ? <Banner tone="error">{error}</Banner> : null}
      </form>
    </Dialog>
  );
}

export function TagDialog({ open, count, suggestions, far = null, onClose, onTag }: { open: boolean; count: number; suggestions: string[]; far?: Far | null; onClose: () => void; onTag: (tag: string) => Promise<void> }) {
  const { t } = useI18n();
  const [tag, setTag] = useState("");
  const { busy, error, submit } = useSubmit();
  const add = () => {
    const v = tag.trim().replace(/^#/, "");
    if (v) void submit(() => onTag(v));
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!far}
      title={t("docs.tagDialogTitle", { count })}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <FarLine far={far} />
          <Button variant="secondary" disabled={far !== null} onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!tag.trim()} onClick={add}>
            {t("act.tag")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <TextField label={t("docs.tagName")} value={tag} onChange={(e) => setTag(e.currentTarget.value)} maxLength={LIMITS.tag} error={error ?? undefined} list="tag-suggestions" autoComplete="off" data-autofocus="" />
        <datalist id="tag-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </form>
    </Dialog>
  );
}

export interface FolderInput {
  name: string;
  parentId: string | null;
  sensitive: boolean;
}

/** A new folder, or `folder` with its name, its place and whether it is sensitive. */
export function FolderDialog({ open, folders, folder, parentId, onClose, onSave }: { open: boolean; folders: Folder[]; folder?: Folder; parentId: string | null; onClose: () => void; onSave: (input: FolderInput) => Promise<void> }) {
  const { t } = useI18n();
  const [name, setName] = useState(folder?.name ?? "");
  const [parent, setParent] = useState(parentId ?? "");
  const [sensitive, setSensitive] = useState(folder?.sensitive ?? false);
  const { busy, error, submit } = useSubmit();
  // It can't go into itself, and a shared library keeps its folders.
  const places = folder ? folders.filter((f) => f.libraryId === folder.libraryId) : folders;
  const inside = folder ? places.filter((f) => f.id === folder.id || f.path.startsWith(`${folder.path}/`)).map((f) => f.id) : [];
  const save = () => {
    if (name.trim()) void submit(() => onSave({ name: name.trim(), parentId: parent || null, sensitive }));
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(folder ? "docs.editFolder" : "docs.newFolderTitle")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!name.trim()} onClick={save}>
            {t(folder ? "act.save" : "act.create")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="form-stack"
      >
        <TextField label={t("docs.folderName")} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={LIMITS.folderName} error={error ?? undefined} data-autofocus="" />
        <FolderSelect folders={places} value={parent} onChange={setParent} label={t("docs.parentFolder")} includeRoot disabledIds={inside} />
        <Checkbox label={t("docs.sensitiveFolder")} description={t("docs.sensitiveFolderHint")} checked={sensitive} onChange={setSensitive} />
      </form>
    </Dialog>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel, danger, far = null, onClose, onConfirm }: { open: boolean; title: string; body?: string; confirmLabel: string; danger?: boolean; far?: Far | null; onClose: () => void; onConfirm: () => Promise<void> | void }) {
  const { t } = useI18n();
  const { busy, error, submit } = useSubmit();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!far}
      title={title}
      description={body}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <FarLine far={far} />
          <Button variant="secondary" disabled={far !== null} onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            onClick={() => void submit(onConfirm)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}
