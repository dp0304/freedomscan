import { useRef, useState } from "react";
import { LIMITS, type InboxLink } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Dialog, SelectField, TextField } from "@freedomscan/ui";
import { useAccount, useServices } from "../../app/services.tsx";
import { FolderSelect } from "../../components/folders.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { addDays } from "../../lib/dates.ts";
import { LinkField, NameNote } from "./shared.tsx";

interface Item {
  id: string;
  name: string;
  required: boolean;
}

/** Asking somebody for papers: what for, which ones, where they go. Afterwards the link to send. */
export function NewRequestDialog({ onClose, onMade }: { onClose: () => void; onMade: () => void }) {
  const { t, fmt } = useI18n();
  const { api } = useAccount()!;
  const { me } = useServices();
  const folders = useData((ds) => ds.listFolders(), []);
  const { busy, error, submit } = useSubmit();
  const count = useRef(1);
  const list = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [items, setItems] = useState<Item[]>([{ id: "item-1", name: "", required: true }]);
  const [days, setDays] = useState("7");
  const [folderId, setFolderId] = useState("");
  const [verify, setVerify] = useState(false);
  const [link, setLink] = useState<InboxLink | null>(null);
  const inbox = folders.data?.find((f) => f.systemKey === "inbox");
  const asked = items.filter((i) => i.name.trim());

  const change = (id: string, more: Partial<Item>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...more } : i)));
  const add = () => {
    if (items.length >= LIMITS.requestItems) return;
    setItems((all) => [...all, { id: `item-${++count.current}`, name: "", required: true }]);
    requestAnimationFrame(() => [...(list.current?.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])') ?? [])].at(-1)?.focus());
  };
  const create = () =>
    submit(async () => {
      const destinationFolderId = folderId || inbox?.id;
      if (!name.trim() || !asked.length || !destinationFolderId) return;
      setLink(
        await api.call("POST /v1/inbox-links", {
          body: {
            name: name.trim(),
            items: asked.map((i) => ({ ...i, name: i.name.trim() })),
            destinationFolderId,
            expiresAt: addDays(new Date(), Number(days)).toISOString(),
            verification: verify ? "email" : "none",
            notifyOnSubmission: true,
          },
        }),
      );
      onMade();
    });

  if (link) {
    return (
      <Dialog open onClose={onClose} title={link.name} closeLabel={t("shell.close")} size="md">
        <div className="form-stack">
          <Banner tone="success">{t("links.inbox.created", { date: fmt.date(link.expiresAt) })}</Banner>
          <LinkField url={link.url} />
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("links.inbox.new")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || !asked.length || !folders.data} onClick={() => void create()}>
            {t("links.inbox.create")}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <TextField label={t("links.inbox.name")} placeholder={t("links.inbox.namePlaceholder")} maxLength={LIMITS.requestName} value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus="" />
        <div role="group" aria-label={t("links.inbox.items")} ref={list}>
          <h3 className="section-header__title">{t("links.inbox.items")}</h3>
          {items.map((i, n) => (
            <div key={i.id} className="ask-item">
              <TextField
                label={t("links.inbox.item", { n: n + 1 })}
                hideLabel
                placeholder={n ? undefined : t("links.inbox.itemPlaceholder")}
                maxLength={LIMITS.requestItemName}
                value={i.name}
                onChange={(e) => change(i.id, { name: e.currentTarget.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (i.name.trim()) add();
                }}
              />
              <Checkbox label={t("links.inbox.required")} checked={i.required} onChange={(required) => change(i.id, { required })} />
              <Button variant="ghost" icon="close" iconOnly size="sm" disabled={items.length === 1} onClick={() => setItems((all) => all.filter((x) => x.id !== i.id))}>
                {t("links.inbox.removeItem")}
              </Button>
            </div>
          ))}
          {items.length < LIMITS.requestItems ? (
            <Button variant="text" icon="plus" size="sm" onClick={add}>
              {t("links.inbox.addItem")}
            </Button>
          ) : null}
        </div>
        <SelectField
          label={t("links.inbox.days")}
          value={days}
          onChange={(e) => setDays(e.currentTarget.value)}
          options={[3, 7, 14, 30, 90].map((d) => ({ value: String(d), label: t("doc.share.days", { count: d }) }))}
        />
        {folders.data ? <FolderSelect folders={folders.data} value={folderId || (inbox?.id ?? "")} onChange={setFolderId} label={t("links.inbox.folder")} /> : null}
        {/* The code for it goes by mail: from a server that sends none, nobody could ever send anything. */}
        {me?.sendsMail === false ? null : <Checkbox label={t("links.inbox.verify")} checked={verify} onChange={setVerify} />}
        <p className="field-note">{t("links.inbox.sorted")}</p>
        <NameNote text="links.inbox.yourName" />
        {error ? <Banner tone="error">{error}</Banner> : null}
      </div>
    </Dialog>
  );
}
