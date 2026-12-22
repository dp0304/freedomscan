import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import {
  confidenceLevel,
  DOCUMENT_FIELDS,
  DocumentType,
  type DocumentDetail,
  type Field,
  type LeadTime,
  type Reminder,
  type VersionInfo,
} from "@freedomscan/schema";
import { Badge, Button, FieldRow, FilterChip, Icon, SelectField, Switch, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { tryLibSync } from "../../lib/errors.ts";
import * as core from "@freedomscan/core";

function maskLocal(value: string): string {
  const visible = value.replace(/\s/g, "").slice(-4);
  return `•••• ${visible}`;
}

export function maskFieldValue(value: string): string {
  return tryLibSync(() => core.maskValue(value, 4), () => maskLocal(value));
}

export function isSensitiveField(type: DocumentDetail["type"], key: string): boolean {
  return Boolean(DOCUMENT_FIELDS[type]?.find((f) => f.key === key)?.sensitive);
}

function Section({ id, title, children, action }: { id: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="info-section" aria-labelledby={id}>
      <div className="info-section__head">
        <h2 id={id} className="info-section__title">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Document info panel (§13.9): type, fields with confidence (click → highlight the source box),
 * tags, folder, reminders, versions with restore, AI access, details.
 */
export function InfoPanel({
  doc,
  activeField,
  onSelectField,
  onMove,
  onAsk,
  compact = false,
}: {
  doc: DocumentDetail;
  activeField?: string | null;
  onSelectField?: (field: Field | null) => void;
  onMove?: () => void;
  onAsk?: () => void;
  compact?: boolean;
}) {
  const { t, labels, fmt } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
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

  const confirmField = (field: Field) =>
    save(
      `field-${field.key}`,
      () => data.updateDocument(doc.id, { fields: doc.fields.map((f) => (f.key === field.key ? { ...f, confirmed: true, needsReview: false } : f)) }),
      t("doc.fieldConfirmed", { label: labels.field(field.key) }),
    );

  const confirmAll = () =>
    save("confirm-all", () => data.updateDocument(doc.id, { fields: doc.fields.map((f) => ({ ...f, confirmed: true, needsReview: false })), needsReview: false }));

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

  const changeType = (type: DocumentType) => void save("type", () => data.updateDocument(doc.id, { type }));

  const toggleReminder = (r: Reminder, enabled: boolean) => void save(`rem-${r.id}`, () => data.updateReminder(r.id, { enabled }));

  const restore = (v: VersionInfo) =>
    save(`ver-${v.number}`, async () => {
      const next = await data.restoreVersion(doc.id, v.number);
      toast.show({ message: t("doc.restored", { n: v.number, m: next.versionNumber }), tone: "success" });
    });

  const leadText = (leads: LeadTime[]) =>
    leads
      .map((l) => (l.months ? t("doc.leadMonths", { count: l.months }) : t("doc.leadDays", { count: l.days ?? 0 })))
      .join(", ");

  const authorText = (v: VersionInfo) => {
    const who = t(`doc.author.${v.author.kind}` as MessageKey);
    const detail = v.author.name ?? v.author.device;
    return detail ? t("doc.authorWith", { who, detail }) : who;
  };

  const needsReview = doc.fields.some((f) => f.needsReview && !f.confirmed);
  const typeUnsure = (doc.typeConfidence ?? 1) < 0.85;
  const versions = [...doc.versions].sort((a, b) => b.number - a.number);

  return (
    <div className={`info-panel${compact ? " info-panel--compact" : ""}`}>
      <Section id={`info-type-${doc.id}`} title={t("doc.type")}>
        <div className="info-type">
          <span className="info-type__value">{labels.docType(doc.type)}</span>
          {typeUnsure ? (
            <Badge tone={confidenceLevel(doc.typeConfidence ?? 0) === "low" ? "warning" : "neutral"}>
              {t("doc.typeConfidence", { percent: Math.round((doc.typeConfidence ?? 0) * 100) })}
            </Badge>
          ) : null}
        </div>
        {typeUnsure && !compact ? (
          <SelectField
            label={t("doc.changeType")}
            value={doc.type}
            onChange={(e) => changeType(e.currentTarget.value as DocumentType)}
            options={DocumentType.options.map((ty) => ({ value: ty, label: labels.docType(ty) }))}
          />
        ) : null}
      </Section>

      <Section
        id={`info-fields-${doc.id}`}
        title={t("doc.fields")}
        action={
          needsReview ? (
            <Button size="sm" variant="text" icon="check" onClick={() => void confirmAll()} loading={busy === "confirm-all"}>
              {t("doc.confirmAll")}
            </Button>
          ) : null
        }
      >
        {needsReview ? <p className="info-note info-note--warning">{t("doc.fieldsNeedReview")}</p> : null}
        {doc.fields.length === 0 ? <p className="muted">{t("doc.noFields")}</p> : null}
        <div className="field-list">
          {doc.fields.map((f) => {
            const text = fmt.fieldValue(f, doc.type);
            const sensitive = isSensitiveField(doc.type, f.key) && typeof f.value === "string";
            return (
              <FieldRow
                key={f.key}
                label={labels.field(f.key)}
                value={text}
                confidence={f.confidence}
                confirmed={Boolean(f.confirmed)}
                {...(sensitive
                  ? {
                      masked: {
                        masked: maskFieldValue(String(f.value)),
                        revealed: revealed.has(f.key),
                        onToggle: () =>
                          setRevealed((s) => {
                            const n = new Set(s);
                            if (n.has(f.key)) n.delete(f.key);
                            else n.add(f.key);
                            return n;
                          }),
                      },
                    }
                  : {})}
                {...(onSelectField && f.box ? { onSelect: () => onSelectField(activeField === f.key ? null : f), active: activeField === f.key } : {})}
                {...((f.needsReview || confidenceLevel(f.confidence) !== "high") && !f.confirmed ? { onConfirm: () => void confirmField(f) } : {})}
                labels={{ pleaseConfirm: t("docs.badge.review") }}
              />
            );
          })}
        </div>
      </Section>

      <Section id={`info-tags-${doc.id}`} title={t("doc.tags")}>
        <div className="chip-row">
          {doc.tags.length === 0 ? <span className="muted">{t("doc.noTags")}</span> : null}
          {doc.tags.map((tag) => (
            <FilterChip key={tag} selected={false} onRemove={() => removeTag(tag)} removeLabel={t("doc.removeTag", { tag })} icon="tag">
              {tag}
            </FilterChip>
          ))}
        </div>
        {!compact ? (
          <form className="inline-form" onSubmit={addTag}>
            <label className="fs-visually-hidden" htmlFor={`tag-input-${doc.id}`}>
              {t("doc.addTag")}
            </label>
            <input id={`tag-input-${doc.id}`} className="inline-form__input" value={newTag} onChange={(e) => setNewTag(e.currentTarget.value)} placeholder={t("doc.addTag")} />
            <Button size="sm" variant="secondary" type="submit" disabled={!newTag.trim()}>
              {t("act.addTag")}
            </Button>
          </form>
        ) : null}
      </Section>

      <Section
        id={`info-folder-${doc.id}`}
        title={t("doc.folder")}
        action={
          onMove ? (
            <Button size="sm" variant="text" onClick={onMove}>
              {t("act.change")}
            </Button>
          ) : null
        }
      >
        <Link className="text-link info-folder" to={paths.folder(doc.folderId)}>
          <Icon name="folder" size={16} /> {displayPath(doc.folderPath, sep)}
        </Link>
      </Section>

      <Section id={`info-rem-${doc.id}`} title={t("doc.reminders")}>
        {doc.reminders.length === 0 ? <p className="muted">{t("doc.noReminders")}</p> : null}
        {doc.reminders.map((r) => (
          <div key={r.id} className="info-reminder">
            <Switch
              checked={r.enabled}
              onChange={(on) => toggleReminder(r, on)}
              label={`${labels.reminder(r.kind)} · ${fmt.date(r.dueDate)}`}
              description={r.leadTimes.length ? t("doc.leadTimes", { leads: leadText(r.leadTimes) }) : undefined}
              onLabel={t("doc.reminderOn")}
              offLabel={t("doc.reminderOff")}
            />
          </div>
        ))}
      </Section>

      {!compact ? (
        <Section id={`info-ver-${doc.id}`} title={t("doc.versions")}>
          <ol className="version-list">
            {versions.map((v) => (
              <li key={v.number} className="version">
                <div className="version__head">
                  <strong>{t("doc.versionN", { n: v.number })}</strong>
                  {v.label ? <Badge>{v.label}</Badge> : null}
                  {v.number === doc.versionNumber ? <Badge tone="primary">{t("doc.versionLatest")}</Badge> : null}
                </div>
                <div className="version__meta">{t("doc.versionBy", { author: authorText(v), time: fmt.dateTime(v.createdAt) })}</div>
                {v.reason ? <div className="version__reason">{v.reason}</div> : null}
                {v.number !== doc.versionNumber ? (
                  <Button size="sm" variant="text" icon="history" loading={busy === `ver-${v.number}`} onClick={() => void restore(v)} title={t("doc.restoreHint")}>
                    {t("doc.restoreVersion", { n: v.number })}
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      <Section id={`info-ai-${doc.id}`} title={t("doc.aiAccess")}>
        {doc.sensitivity === "sensitive" ? (
          <p className="info-ai">
            <Icon name="eyeOff" size={16} /> {t("doc.aiHiddenSensitive")}
          </p>
        ) : doc.aiAccess.length === 0 ? (
          <p className="info-ai muted">
            <Icon name="sparkle" size={16} /> {t("doc.aiNoClients")}
          </p>
        ) : (
          <ul className="plain-list">
            {doc.aiAccess.map((a) => (
              <li key={a.clientId} className="info-ai">
                <Icon name="sparkle" size={16} /> {t("doc.aiCan", { client: a.clientName, level: labels.permission(a.level) })}
              </li>
            ))}
          </ul>
        )}
        {onAsk ? (
          <Button variant="secondary" icon="chat" block onClick={onAsk}>
            {t("doc.ask")}
          </Button>
        ) : null}
      </Section>

      {!compact ? (
        <Section id={`info-details-${doc.id}`} title={t("doc.details")}>
          <dl className="details-list">
            <dt>{t("doc.documentDate")}</dt>
            <dd>{doc.documentDate ? fmt.date(doc.documentDate) : t("misc.none")}</dd>
            <dt>{t("doc.capturedAt")}</dt>
            <dd>{fmt.dateTime(doc.capturedAt)}</dd>
            <dt>{t("doc.pagesCount")}</dt>
            <dd>{doc.pages}</dd>
            {doc.sizeBytes !== undefined ? (
              <>
                <dt>{t("doc.size")}</dt>
                <dd>{fmt.bytes(doc.sizeBytes)}</dd>
              </>
            ) : null}
          </dl>
        </Section>
      ) : null}
    </div>
  );
}
