import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { DOCUMENT_TYPES, type DocumentDetail, type DocumentType, type Field, type VersionInfo } from "@freedomscan/schema";
import { Button, Icon, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { docTypeFace } from "../../components/doc-types.ts";
import { dayLabel } from "../../components/docFacts.tsx";
import { displayPath } from "../../components/folders.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { RuleLink } from "../rules/RuleLink.tsx";
import { RemindersGroup } from "./RemindersGroup.tsx";
import { Group, Row } from "./rows.tsx";
import { useCorrections } from "./useCorrections.ts";
import { daysOnPages } from "./value.ts";
import { ValueEditor } from "./ValueEditor.tsx";
import { isOpen, useEditing, usePages, useValueEditing, ValueRows } from "./ValueRows.tsx";
import "./info.css";

/**
 * Document info panel (§13.9): what the paper is, what it says (click → highlight the place on the
 * page; the pen → write what it really is), what to be reminded of, where it is filed, its versions.
 */
export function InfoPanel({
  doc,
  activeField,
  onSelectField,
  onMove,
  onAsk,
  remind = null,
  compact = false,
}: {
  doc: DocumentDetail;
  activeField?: string | null;
  onSelectField?: (field: Field | null) => void;
  onMove?: () => void;
  onAsk?: () => void;
  /** The reminder to start with, "new" for another one. */
  remind?: string | null;
  compact?: boolean;
}) {
  const { t, labels, fmt, locale } = useI18n();
  const { data, account, config } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const corrections = useCorrections(doc);
  const { shown, confirm, setDate, setKind } = corrections;
  const values = useValueEditing(activeField ?? null, onSelectField);
  const facts = useEditing();
  const pages = usePages(doc);
  const [newTag, setNewTag] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const sep = t("misc.pathSep");

  const save = async (key: string, fn: () => Promise<unknown>, message?: string) => {
    setBusy(key);
    try {
      await fn();
      if (message) toast.show({ message, tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const addTag = (e: FormEvent) => {
    e.preventDefault();
    const tag = newTag.trim().replace(/^#/, "");
    if (!tag || doc.tags.includes(tag)) return;
    setNewTag("");
    void save("tags", () => data.updateDocument(doc.id, { tags: [...doc.tags, tag] }));
  };

  const removeTag = (tag: string) => {
    const before = doc.tags;
    void save("tags", async () => {
      await data.updateDocument(doc.id, { tags: doc.tags.filter((x) => x !== tag) });
      toast.show({ message: t("doc.removeTag", { tag }), action: { label: t("act.undo"), onClick: () => void data.updateDocument(doc.id, { tags: before }) } });
    });
  };

  const changeType = (type: DocumentType) => void setKind(type, pages);

  const restore = (v: VersionInfo) =>
    save(`ver-${v.number}`, async () => {
      const next = await data.restoreVersion(doc.id, v.number);
      toast.show({ message: t("doc.restored", { n: v.number, m: next.versionNumber }), tone: "success" });
    });

  /** The sources write this one in English. */
  const reasonText = (reason: string) => {
    const n = /^Restored version (\d+)$/.exec(reason)?.[1];
    return n ? t("doc.restoredFrom", { n }) : reason;
  };

  const authorText = (v: VersionInfo) => {
    const { kind, name, device, accountId } = v.author;
    // In a shared folder others work on it, too.
    const mine = kind === "user" && (!accountId || accountId === account?.id);
    const who = kind === "user" && !mine ? (name ?? t("doc.author.member")) : t(`doc.author.${kind}` as MessageKey);
    const detail = kind === "user" ? device : (name ?? device);
    return detail ? t("doc.authorWith", { who, detail }) : who;
  };

  const needsReview = shown.fields.some((f) => isOpen(f) && f.value !== null);
  const typeUnsure = shown.type === doc.type && (doc.typeConfidence ?? 1) < 0.85;
  const day = shown.documentDate ?? doc.capturedAt;
  const summary = [dayLabel(day, locale), t("docs.pages", { count: doc.pages }), ...(doc.sizeBytes === undefined ? [] : [fmt.bytes(doc.sizeBytes)])];
  const face = docTypeFace(shown.type);
  const versions = [...doc.versions].sort((a, b) => b.number - a.number);

  return (
    <div className="info-panel">
      <div className="info-face">
        <span className="info-face__art">
          <ArtIcon name={face.art} size={36} />
        </span>
        <div className="info-face__text">
          <label className="info-type">
            <span className="fs-visually-hidden">{t("doc.changeType")}</span>
            <select value={shown.type} onChange={(e) => changeType(e.currentTarget.value as DocumentType)}>
              {DOCUMENT_TYPES.map((ty) => (
                <option key={ty} value={ty}>
                  {labels.docType(ty)}
                </option>
              ))}
            </select>
            <span className="info-type__name" aria-hidden="true">
              {labels.docType(shown.type)}
              <Icon name="chevronDown" size={16} strokeWidth={2} />
            </span>
          </label>
          <p className="info-face__facts">{summary.join(" · ")}</p>
          {typeUnsure ? (
            <p className="info-face__open">
              {t(doc.type === "other" ? "doc.typePick" : "doc.typeGuess")}
              {doc.type === "other" ? null : (
                <button type="button" className="info-ok" onClick={() => changeType(doc.type)}>
                  {t("fieldRow.confirm")}
                </button>
              )}
            </p>
          ) : null}
        </div>
      </div>

      <Group
        id={`info-fields-${doc.id}`}
        title={t("doc.fields")}
        action={
          needsReview ? (
            <Button size="sm" variant="text" onClick={() => void save("confirm-all", () => confirm())} loading={busy === "confirm-all"}>
              {t("doc.confirmAll")}
            </Button>
          ) : null
        }
      >
        <ValueRows corrections={corrections} editor={values} activeField={activeField ?? null} onSelectField={onSelectField} pages={pages} canAdd={!compact} />
        {needsReview ? <p className="info-hint">{t("doc.fieldsNeedReview")}</p> : null}
      </Group>

      <RemindersGroup doc={doc} start={remind} save={corrections.save} pages={pages} canAdd={!compact} onFixDay={(key) => values.edit(key, shown.fields.find((f) => f.key === key))} />

      <Group id={`info-details-${doc.id}`} title={t("doc.details")}>
        <div className="info-rows" ref={facts.home}>
          {facts.editing === "date" ? (
            <ValueEditor
              label={t("doc.documentDate")}
              kind="date"
              value={shown.documentDate}
              offers={async () => daysOnPages(await pages(), "date", { locale, region: config.region, except: shown.documentDate }).map((d) => ({ ...d, label: dayLabel(String(d.value), locale) }))}
              onKeep={({ value, left }) => (facts.close("date", left), void setDate(typeof value === "string" ? value : null))}
              onDrop={(left) => facts.close("date", left)}
            />
          ) : (
            <Row name="date" label={t("doc.documentDate")} dim={!shown.documentDate} onEdit={() => facts.open("date")}>
              {shown.documentDate ? fmt.date(shown.documentDate) : t("doc.noDate")}
            </Row>
          )}
          <Row
            label={t("doc.folder")}
            action={
              onMove ? (
                <button type="button" className="info-ok info-ok--plain" onClick={onMove}>
                  {t("act.change")}
                </button>
              ) : null
            }
          >
            <Link className="text-link" to={paths.folder(doc.folderId)}>
              {displayPath(doc.folderPath, sep)}
            </Link>
            {compact ? null : <RuleLink doc={doc} />}
          </Row>
          {compact && !doc.tags.length ? null : (
            <Row label={t("doc.tags")}>
              <span className="info-tags">
                {doc.tags.map((tag) => (
                  <span key={tag} className="info-tag">
                    {tag}
                    <button type="button" aria-label={t("doc.removeTag", { tag })} onClick={() => removeTag(tag)}>
                      <Icon name="close" size={12} strokeWidth={2} />
                    </button>
                  </span>
                ))}
                {compact ? null : (
                  <form className="info-tags__new" onSubmit={addTag}>
                    <Icon name="plus" size={14} strokeWidth={2} />
                    <input aria-label={t("doc.addTag")} value={newTag} onChange={(e) => setNewTag(e.currentTarget.value)} placeholder={t("doc.addTag")} enterKeyHint="done" />
                    {newTag.trim() ? (
                      <button type="submit" className="info-ok">
                        {t("act.addTag")}
                      </button>
                    ) : null}
                  </form>
                )}
              </span>
            </Row>
          )}
          <Row label={t("doc.capturedAt")}>{fmt.dateTime(doc.capturedAt)}</Row>
          {/* (without an account no AI can read anything, and none that is connected is no news here) */}
          {account && (doc.sensitivity === "sensitive" || doc.aiAccess.length) ? (
            <Row label={t("doc.aiAccess")}>
              {doc.sensitivity === "sensitive" ? t("doc.aiHiddenSensitive") : doc.aiAccess.map((a) => <span key={a.clientId} className="info-row__line">{t("doc.aiCan", { client: a.clientName, level: labels.permission(a.level) })}</span>)}
            </Row>
          ) : null}
        </div>
      </Group>

      {onAsk ? (
        <Button variant="secondary" icon="chat" block onClick={onAsk}>
          {t("doc.ask")}
        </Button>
      ) : null}

      {!compact && versions.length > 1 ? (
        <Group id={`info-ver-${doc.id}`} title={t("doc.versions")}>
          <ol className="version-list">
            {versions.map((v) => (
              <li key={v.number} className="version">
                <div className="version__head">
                  <strong>{v.label ?? t("doc.versionN", { n: v.number })}</strong>
                  {v.number === doc.versionNumber ? (
                    <span className="version__now">{t("doc.versionLatest")}</span>
                  ) : (
                    <span className="version__acts">
                      <Link className="info-ok info-ok--plain" to={paths.versions(doc.id, v.number, doc.versionNumber)}>
                        {t("compare.short")}
                        <span className="fs-visually-hidden">: {t("doc.versionN", { n: v.number })}</span>
                      </Link>
                      <button type="button" className="info-ok info-ok--plain" disabled={busy === `ver-${v.number}`} onClick={() => void restore(v)} title={t("doc.restoreHint")}>
                        {t("act.restore")}
                        <span className="fs-visually-hidden">: {t("doc.versionN", { n: v.number })}</span>
                      </button>
                    </span>
                  )}
                </div>
                <div className="version__meta">
                  {t("doc.versionBy", { author: authorText(v), time: fmt.dateTime(v.createdAt) })}
                  {v.reason ? <span className="version__reason">{reasonText(v.reason)}</span> : null}
                </div>
              </li>
            ))}
          </ol>
        </Group>
      ) : null}
    </div>
  );
}
