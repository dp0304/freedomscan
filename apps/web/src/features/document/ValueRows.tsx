/** What a paper says, line by line: look where it stands, say that it is right, write what it really is, add what nobody found. */
import { useEffect, useRef, useState } from "react";
import { confidenceLevel, DOCUMENT_FIELDS, type DocumentDetail, type Field } from "@freedomscan/schema";
import { fieldValueCodes, fieldValueLabel } from "@freedomscan/i18n/core";
import { Icon } from "@freedomscan/ui";
import * as core from "@freedomscan/core";
import { useServices } from "../../app/services.tsx";
import { dayLabel } from "../../components/docFacts.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { Row } from "./rows.tsx";
import type { useCorrections } from "./useCorrections.ts";
import { ValueEditor, type Kept, type Offer } from "./ValueEditor.tsx";
import { amountsOnPages, askKind, currencyFor, daysOnPages, definitionOf, editText, inOrder, isEmptyValue, typedValue, type PageText } from "./value.ts";

export function maskFieldValue(value: string): string {
  return core.maskValue(value, 4);
}

export const isSensitiveField = (type: DocumentDetail["type"], key: string): boolean => Boolean(definitionOf(type, key)?.sensitive);

/** Somebody still has to look at it. */
export const isOpen = (f: Field): boolean => !f.confirmed && (Boolean(f.needsReview) || confidenceLevel(f.confidence) !== "high");

export type Corrections = ReturnType<typeof useCorrections>;

/** One line of the panel is written at a time; afterwards the cursor is back on the line it came from. */
export function useEditing(start: string | null = null) {
  const [editing, setEditing] = useState(start);
  const back = useRef<string | null>(null);
  const home = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing !== null || back.current === null) return;
    const line = home.current?.querySelector(`[data-row="${CSS.escape(back.current)}"]`);
    // (a value that was just taken away has no line any more: then on to the names of what can be added)
    (line?.querySelector<HTMLElement>(".info-pen, .rem-row__main") ?? home.current?.querySelector<HTMLElement>(`[data-add="${CSS.escape(back.current)}"]`))?.focus({ preventScroll: true });
    back.current = null;
  });
  return {
    home,
    editing,
    open: (name: string) => setEditing(name),
    /** `left`: the cursor has gone somewhere else already. */
    close: (name: string, left: boolean) => {
      if (!left) back.current = name;
      setEditing((now) => (now === name ? null : now));
    },
  };
}

/** The same for the values: while one is written, its place on the page is lit. */
export function useValueEditing(activeField: string | null, onSelectField?: (field: Field | null) => void) {
  const { home, editing, open, close } = useEditing();
  /** The place was lit for the editor, not by the reader. */
  const lit = useRef(false);
  return {
    home,
    editing,
    edit: (key: string, f?: Field) => {
      if (onSelectField && activeField !== key) {
        lit.current = Boolean(f?.box);
        onSelectField(f?.box ? f : null);
      }
      open(key);
    },
    end: (key: string, left: boolean) => {
      if (lit.current && activeField === key) onSelectField?.(null);
      lit.current = false;
      close(key, left);
    },
  };
}

/** The text of the pages, asked for once it is needed. */
export function usePages(doc: Pick<DocumentDetail, "id" | "versionNumber">): () => Promise<PageText[]> {
  const { data } = useServices();
  const known = useRef<{ of: string; text: Promise<PageText[]> } | null>(null);
  return () => {
    const of = `${doc.id}/${doc.versionNumber}`;
    if (known.current?.of !== of) known.current = { of, text: data.getDocumentText(doc.id).catch(() => []) };
    return known.current.text;
  };
}

export function ValueRows({
  corrections,
  editor: { home, editing, edit, end },
  activeField,
  onSelectField,
  pages,
  canAdd,
}: {
  corrections: Corrections;
  editor: ReturnType<typeof useValueEditing>;
  activeField: string | null;
  onSelectField?: ((field: Field | null) => void) | undefined;
  pages: () => Promise<PageText[]>;
  canAdd: boolean;
}) {
  const { t, labels, fmt, locale } = useI18n();
  const { config } = useServices();
  const { shown: doc, correct, confirm } = corrections;
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const about = { locale, region: config.region };

  const reveal = (key: string) => {
    const next = new Set(revealed);
    if (!next.delete(key)) next.add(key);
    setRevealed(next);
  };
  const line = (key: string, f?: Field) => {
    const type = doc.type;
    const kind = askKind(type, key, f?.value);
    const label = labels.field(key, type);
    const amount = kind === "money";
    const currency = f?.currency;
    const offers =
      kind === "date"
        ? async (): Promise<Offer[]> => daysOnPages(await pages(), key, { ...about, except: f?.value ?? null }).map((d) => ({ ...d, label: dayLabel(String(d.value), locale) }))
        : amount
          ? async (): Promise<Offer[]> => {
              const text = await pages();
              const own = currency ?? currencyFor(type, doc.fields, text.map((p) => p.text).join("\n"), about);
              const total = key === "tax" ? doc.fields.find((x) => x.key === "total" || x.key === "amount")?.value : undefined;
              return amountsOnPages(text, { ...about, except: f?.value ?? null, ...(typeof total === "number" ? { below: total } : {}) }).map((a) => ({ value: a.value, page: a.page, currency: own, label: fmt.money(Number(a.value), own) }));
            }
          : undefined;
    const kept = async ({ value, page, currency: other, left }: Kept) => {
      end(key, left);
      const money = amount && typeof value === "number" ? (other ?? currency ?? currencyFor(type, doc.fields, (await pages()).map((p) => p.text).join("\n"), about)) : undefined;
      await correct({ key, value, ...(page !== undefined ? { page } : {}), ...(money && money !== currency ? { currency: money } : {}) });
    };
    return (
      <ValueEditor
        key={key}
        label={label}
        kind={kind}
        value={f?.value}
        text={editText(type, key, f?.value, locale)}
        read={(text) => typedValue(type, key, text, locale, f?.value)}
        choices={fieldValueCodes(type, key).map((value) => ({ value, label: fieldValueLabel(type, key, value, locale) ?? value }))}
        sign={amount && currency ? fmt.money(0, currency).replace(/[\d.,\s\u00a0\u202f]/g, "") : undefined}
        offers={offers}
        onKeep={(k) => void kept(k)}
        onDrop={(left) => end(key, left)}
      />
    );
  };

  const rows = inOrder(doc.type, doc.fields).filter((f) => !isEmptyValue(f.value));
  const missing = (DOCUMENT_FIELDS[doc.type] ?? []).filter((d) => !rows.some((f) => f.key === d.key));
  const adding = editing !== null && missing.some((d) => d.key === editing) ? editing : null;
  if (!rows.length && !canAdd) return <p className="info-none">{t("doc.noFields")}</p>;

  return (
    <>
      {rows.length ? null : <p className="info-none">{t("doc.noFields")}</p>}
      <div className="info-rows" ref={home}>
        {rows.map((f) => {
          if (editing === f.key) return line(f.key, f);
          const label = labels.field(f.key, doc.type);
          const secret = isSensitiveField(doc.type, f.key) && typeof f.value === "string";
          const hidden = secret && !revealed.has(f.key);
          const unsure = isOpen(f);
          return (
            <Row
              key={f.key}
              name={f.key}
              label={label}
              open={unsure}
              // What cannot be seen cannot be corrected either. (Nothing on a paper is just yes or no.)
              onEdit={hidden || typeof f.value === "boolean" ? undefined : () => edit(f.key, f)}
              {...(onSelectField && f.box ? { pick: { active: activeField === f.key, title: t("fieldRow.showSource"), onPick: () => onSelectField(activeField === f.key ? null : f) } } : {})}
              action={
                secret || unsure ? (
                  <>
                    {secret ? (
                      <button type="button" className="info-eye" onClick={() => reveal(f.key)} aria-pressed={!hidden} aria-label={`${t(hidden ? "fieldRow.show" : "fieldRow.hide")}: ${label}`}>
                        <Icon name={hidden ? "eye" : "eyeOff"} size={16} />
                      </button>
                    ) : null}
                    {unsure ? (
                      <button type="button" className="info-ok" onClick={() => void confirm([f.key])}>
                        {t("fieldRow.ok")}
                        <span className="fs-visually-hidden">: {label}</span>
                      </button>
                    ) : null}
                  </>
                ) : null
              }
            >
              {hidden ? maskFieldValue(String(f.value)) : fmt.fieldValue(f, doc.type, core.countryOf)}
              {unsure ? <span className="fs-visually-hidden"> ({t("docs.badge.review")})</span> : null}
            </Row>
          );
        })}
        {adding ? line(adding) : null}
        {canAdd && missing.some((d) => d.key !== adding) ? (
          <div className="info-add">
            <span className="info-add__lead">
              <Icon name="plus" size={14} strokeWidth={2} />
              <span className="fs-visually-hidden">{t("doc.addField")}</span>
            </span>
            {missing
              .filter((d) => d.key !== adding)
              .map((d) => (
                <button key={d.key} type="button" className="info-add__one" data-add={d.key} onClick={() => edit(d.key)}>
                  {labels.field(d.key, doc.type)}
                </button>
              ))}
          </div>
        ) : null}
      </div>
    </>
  );
}
