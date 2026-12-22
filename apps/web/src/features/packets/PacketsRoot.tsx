import { useEffect, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router";
import type { Packet, PacketItem, PacketTemplate } from "@freedomscan/schema";
import { Badge, Button, Dialog, EmptyState, Icon, ListRow, SelectField, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ComingSoon, ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isNotImplemented } from "../../lib/errors.ts";
import { downloadBytes, safeFileName } from "../../lib/download.ts";
import { useShell } from "../../shell/ShellContext.tsx";

const STATUS_ICON = { found: "success", missing: "error", expired: "warning", partial: "warning" } as const;
const STATUS_TONE = { found: "success", missing: "danger", expired: "warning", partial: "warning" } as const;

function NewPacketDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { data, config } = useServices();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [templates, setTemplates] = useState<PacketTemplate[] | null>(null);
  const [soon, setSoon] = useState(false);
  const [choice, setChoice] = useState("");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void import("@freedomscan/regions")
      .then((r) => r.listPacketTemplates({ edition: config.edition }))
      .then((list) => {
        setTemplates(list);
        setChoice(list[0]?.id ?? "");
      })
      .catch((e: unknown) => {
        if (isNotImplemented(e)) setSoon(true);
        setTemplates([]);
      });
  }, [config.edition]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await data.createPacket(choice ? { templateId: choice } : { purpose: purpose.trim() });
      onClose();
      navigate(paths.packet(p.id));
    } catch (e) {
      if (isNotImplemented(e)) setSoon(true);
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("packets.new")}
      closeLabel={t("shell.close")}
      size="md"
      footer={
        soon ? undefined : (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t("act.cancel")}
            </Button>
            <Button variant="primary" loading={busy} disabled={!choice && !purpose.trim()} onClick={() => void create()}>
              {t("packets.create")}
            </Button>
          </>
        )
      }
    >
      {soon ? (
        <ComingSoon feature={t("packets.title")} headingLevel={3} />
      ) : !templates ? (
        <Loading inline />
      ) : (
        <div className="form-stack">
          {templates.length ? (
            <SelectField
              label={t("packets.template")}
              value={choice}
              onChange={(e) => setChoice(e.currentTarget.value)}
              options={[...templates.map((tp) => ({ value: tp.id, label: tp.title })), { value: "", label: t("packets.fromSentence") }]}
            />
          ) : null}
          {!choice ? <TextField label={t("packets.fromSentence")} value={purpose} onChange={(e) => setPurpose(e.currentTarget.value)} /> : null}
          {error ? <p className="field-error">{error}</p> : null}
        </div>
      )}
    </Dialog>
  );
}

function PacketList() {
  const { t, fmt } = useI18n();
  const packets = useData((ds) => ds.listPackets(), []);
  const [creating, setCreating] = useState(false);
  return (
    <div className="page page--narrow">
      <PageHeader
        title={t("packets.title")}
        subtitle={t("packets.intro")}
        actions={
          <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
            {t("packets.new")}
          </Button>
        }
      />
      {packets.loading && !packets.data ? <Loading /> : null}
      {packets.error ? <ErrorState error={packets.error} onRetry={packets.reload} /> : null}
      {packets.data?.length === 0 ? (
        <EmptyState illustration="inbox" title={t("packets.empty")} action={{ label: t("packets.new"), icon: "plus", onClick: () => setCreating(true) }} />
      ) : null}
      <ul className="row-list">
        {(packets.data ?? []).map((p) => (
          <li key={p.id}>
            <ListRow
              title={p.title}
              leadingIcon="packet"
              meta={`${t("packets.progress", { found: p.items.filter((i) => i.status === "found").length, total: p.items.length })} · ${fmt.date(p.updatedAt)}`}
              renderLink={(props) => <Link to={paths.packet(p.id)} {...props} />}
            />
          </li>
        ))}
      </ul>
      {creating ? <NewPacketDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function ItemRow({ item, onAdd }: { item: PacketItem; onAdd: () => void }) {
  const { t } = useI18n();
  return (
    <li className={`packet-item packet-item--${item.status}`}>
      <Icon name={STATUS_ICON[item.status]} size={20} />
      <span className="packet-item__label">{item.label}</span>
      <Badge tone={STATUS_TONE[item.status]}>{t(`packets.status.${item.status}` as MessageKey)}</Badge>
      {item.detail ? <span className="field-note">{item.detail}</span> : null}
      <span className="packet-item__docs">
        {item.documentIds.map((id) => (
          <Link key={id} to={paths.doc(id)} className="text-link">
            <Icon name="document" size={14} />
          </Link>
        ))}
      </span>
      {item.status !== "found" ? (
        <Button size="sm" variant="secondary" icon="plus" onClick={onAdd}>
          {t("packets.scanMissing")}
        </Button>
      ) : null}
    </li>
  );
}

function PacketDetail() {
  const { id = "" } = useParams();
  const { t, fmt } = useI18n();
  const { data } = useServices();
  const shell = useShell();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const packet = useData((ds) => ds.getPacket(id), [id]);
  const [busy, setBusy] = useState<string | null>(null);

  if (packet.error) return <ErrorState error={packet.error} onRetry={packet.reload} />;
  if (!packet.data) return <Loading />;
  const p: Packet = packet.data;
  const found = p.items.filter((i) => i.status === "found");

  const exportPdf = async () => {
    setBusy("export");
    try {
      const pdf = await import("@freedomscan/pdf");
      const files = await Promise.all(found.flatMap((i) => i.documentIds).map((d) => data.getDocumentFile(d)));
      const merged = await pdf.mergePdfs(files);
      const name = safeFileName(p.title);
      downloadBytes(merged, name);
      toast.show({ message: t("packets.exported", { name }), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e, t("packets.export")), tone: isNotImplemented(e) ? "neutral" : "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page page--narrow">
      <PageHeader
        title={p.title}
        subtitle={t("packets.progress", { found: found.length, total: p.items.length })}
        back={{ to: paths.packets, label: t("packets.title") }}
        actions={
          <>
            <Button variant="secondary" icon="sync" loading={busy === "refresh"} onClick={() => void data.refreshPacket(p.id).catch((e) => toast.show({ message: errorText(e), tone: "error" }))}>
              {t("packets.refresh")}
            </Button>
            <Button variant="primary" icon="download" disabled={!found.length} loading={busy === "export"} onClick={() => void exportPdf()}>
              {t("packets.export")}
            </Button>
          </>
        }
      />
      <ul className="packet-items">
        {p.items.map((item) => (
          <ItemRow key={item.requirementId} item={item} onAdd={() => shell.openUpload()} />
        ))}
      </ul>
      <h2 className="section-header__title">{t("packets.history")}</h2>
      {p.outputs.length === 0 ? <p className="muted">{t("packets.noHistory")}</p> : null}
      <ul className="plain-list">
        {p.outputs.map((o, i) => (
          <li key={i}>
            {fmt.dateTime(o.at)} · {o.method}
            {o.recipient ? ` · ${o.recipient}` : ""}
          </li>
        ))}
      </ul>
      <div className="form-actions">
        <Button
          variant="text"
          icon="trash"
          onClick={async () => {
            try {
              await data.deletePacket(p.id);
              navigate(paths.packets);
            } catch (e) {
              toast.show({ message: errorText(e), tone: "error" });
            }
          }}
        >
          {t("packets.delete")}
        </Button>
      </div>
    </div>
  );
}

export default function PacketsRoot() {
  return (
    <Routes>
      <Route index element={<PacketList />} />
      <Route path=":id" element={<PacketDetail />} />
    </Routes>
  );
}
