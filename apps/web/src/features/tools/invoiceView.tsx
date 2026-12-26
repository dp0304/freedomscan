/**
 * Invoices as numbers: the pile as a list, and each of them as a form beside its page. What is in doubt is asked
 * about where it stands, one after the other; Enter says that it is right.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Invoice } from "@freedomscan/ocr";
import { type Doubt, fieldsOf, INVOICE_FIELDS, type InvoiceField, isEmpty, noteFor, parseAmount, sumsOf, typeOf, valueOf } from "@freedomscan/ocr/finance";
import { Button, Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { glide } from "./board.tsx";
import { type Finance, type Sheet, type Slip, type Slips, slipsOf, type Work } from "./finance.ts";
import { PageThumb } from "./pageView.tsx";

/** A value the way it is written here: money with its currency, dates in words. */
function useSay(): (v: Invoice, id: InvoiceField) => string | null {
  const { fmt } = useI18n();
  return (v, id) => {
    const x = valueOf(v, id)?.value;
    if (x === undefined) return null;
    return typeof x === "number" ? fmt.money(x, v.currency) : typeOf(id) === "date" ? fmt.date(x, "medium") : x;
  };
}

/** What they come to, by currency. */
export function Sums({ slips }: { slips: readonly Slip[] }) {
  const { t, fmt } = useI18n();
  const sums = sumsOf(slips.map((s) => s.invoice));
  return (
    <section className="scan-section fi-sums">
      <p className="fi-sums__label">{[t("fi.f.total"), t("fi.count", { count: slips.length })].join(" · ")}</p>
      {sums.map((s) => (
        <p key={s.currency} className="fi-sums__one">
          <strong>{fmt.money(s.total, s.currency)}</strong>
          {s.tax ? <span>{t("fi.tax", { amount: fmt.money(s.tax, s.currency) })}</span> : null}
        </p>
      ))}
    </section>
  );
}

/** Every invoice as a row, in the order of the pages; pages that aren't read yet, or say nothing, stand in their place. */
export function Pile({ finance, work, found: { slips, blank, out }, onOpen }: { finance: Finance; work: Work; found: Slips; onOpen: (id: string) => void }) {
  const { t, fmt } = useI18n();
  const say = useSay();
  const files = new Set(work.sheets.map((s) => (s.source instanceof File ? null : s.source.pdf))).size;
  const nameOf = ({ source }: Sheet) => (source instanceof File ? source.name : [files > 1 ? source.pdf.name : null, t("fi.page", { page: source.page })].filter(Boolean).join(" · "));
  const at = new Map(slips.map((s, i) => [s.id, i]));
  const left = new Map(out.map((s) => [s.id, s]));
  const inside = new Set([...slips, ...out].flatMap((s) => s.pages.slice(1).map((p) => p.key)));
  const none = new Map(blank.flatMap((s) => s.pages.map((p, i) => [p.key, i ? null : s] as const)));

  const row = (s: Slip, n: number) => {
    const twin = s.twin !== null;
    return (
      <li key={s.id} className="fi-slip">
        <button type="button" className="fi-slip__main" onClick={() => onOpen(s.id)}>
          <span className="fi-slip__n">{fmt.number(n + 1)}</span>
          <PageThumb sheet={s.pages[0]!} />
          <span className="fi-slip__text">
            <span className="fi-slip__name">{say(s.invoice, "seller") ?? (s.found ? t(`fi.kind.${s.invoice.kind}`) : nameOf(s.pages[0]!))}</span>
            <span className="fi-slip__meta">{[say(s.invoice, "date"), say(s.invoice, "number")].filter(Boolean).join(" · ") || t(`fi.kind.${s.invoice.kind}`)}</span>
            {twin || s.doubts.length ? (
              <span className="fi-slip__doubt">
                <Icon name="warning" size={14} />
                {twin ? t("fi.twice", { index: s.twin! + 1 }) : t("fi.look", { count: s.doubts.length })}
              </span>
            ) : null}
          </span>
          <span className="fi-slip__good">{twin || s.doubts.length ? null : <Icon name="check" size={18} title={t("fi.good.short")} />}</span>
          <span className="fi-slip__sum">{say(s.invoice, "total") ?? "—"}</span>
        </button>
        {twin ? (
          <Button size="sm" variant="secondary" className="fi-slip__do" onClick={() => finance.leaveOut(s.id, true)}>
            {t("fi.out")}
          </Button>
        ) : null}
      </li>
    );
  };
  return (
    <ul className="fi-pile">
      {work.sheets.map((sheet) => {
        const n = at.get(sheet.key);
        if (n !== undefined) return row(slips[n]!, n);
        if (inside.has(sheet.key)) return null;
        const gone = left.get(sheet.key);
        const done = work.at[sheet.key];
        const empty = none.get(sheet.key);
        const state = gone ? t("fi.out.is") : sheet.failed ? t("fi.failed.one") : none.has(sheet.key) ? t("fi.blank") : done !== undefined ? `${t("read.reading")} ${fmt.number(done, { style: "percent" })}` : t("fi.wait");
        return (
          <li key={sheet.key} className="fi-slip fi-slip--quiet">
            <div className="fi-slip__main">
              <span className="fi-slip__n" />
              <PageThumb sheet={sheet} working={done !== undefined} />
              <span className="fi-slip__text">
                <span className="fi-slip__name">{(gone && say(gone.invoice, "seller")) ?? nameOf(sheet)}</span>
                <span className="fi-slip__meta">{state}</span>
              </span>
              <span className="fi-slip__good" />
              {gone ? <span className="fi-slip__sum">{say(gone.invoice, "total")}</span> : null}
            </div>
            {gone ? (
              <Button size="sm" variant="secondary" className="fi-slip__do" onClick={() => finance.leaveOut(gone.id, false)}>
                {t("fi.out.undo")}
              </Button>
            ) : sheet.failed ? (
              <Button size="sm" variant="secondary" className="fi-slip__do" onClick={() => finance.retry()}>
                {t("shell.retry")}
              </Button>
            ) : empty ? (
              <Button size="sm" variant="secondary" className="fi-slip__do" onClick={() => onOpen(empty.id)}>
                {t("fi.fill")}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------------------------------ one of them
/** Fields side by side: short ones that belong together. */
const ROWS: readonly (readonly InvoiceField[])[] = [["number", "code"], ["date", "dueDate"], ["seller"], ["sellerId"], ["buyer"], ["buyerId"], ["subtotal", "tax"], ["total"], ["checkCode"], ["remarks"]];
/** The fields that start a group. */
const STARTS: readonly InvoiceField[] = ["seller", "subtotal", "checkCode"];
const ORDER: readonly InvoiceField[] = INVOICE_FIELDS.map((f) => f.id);

/** What money it is in. The code is the button, the browser's own list opens on it. */
function Money({ value, currencies, onPick }: { value: string; currencies: readonly string[]; onPick: (currency: string) => void }) {
  const { t, locale } = useI18n();
  const names = useMemo(() => new Intl.DisplayNames(locale, { type: "currency" }), [locale]);
  return (
    <span className="fi-currency">
      <span aria-hidden="true">
        {value}
        <Icon name="chevronDown" size={16} />
      </span>
      <select aria-label={t("fi.f.currency")} value={value} onChange={(e) => onPick(e.currentTarget.value)}>
        {(currencies.includes(value) ? currencies : [value, ...currencies]).map((code) => (
          <option key={code} value={code}>
            {`${code} ${names.of(code)}`}
          </option>
        ))}
      </select>
    </span>
  );
}

/** The invoice as a form. `field`: what is asked about now, on the page beside it too. */
export function InvoiceForm({ finance, slip, currencies, field, onField }: { finance: Finance; slip: Slip; currencies: readonly string[]; field: InvoiceField | null; /** null: nothing is left to ask. */ onField: (field: InvoiceField | null) => void }) {
  const { t, fmt } = useI18n();
  const touch = useTouchDevice();
  const form = useRef<HTMLFormElement>(null);
  const { invoice: v, doubts } = slip;
  const shown = new Set(fieldsOf(v));
  const good = v.checks.filter((c) => c.ok).map((c) => t(`fi.good.${c.id}`));

  useEffect(() => {
    if (!field) return;
    const input = form.current?.querySelector<HTMLElement>(`[name="${field}"]`);
    // A keyboard that comes up by itself hides half of a phone.
    if (input && !touch && document.activeElement !== input) input.focus({ preventScroll: true });
    input?.closest(".fi-field")?.scrollIntoView?.({ block: "nearest", behavior: glide() });
  }, [field, slip.id, touch]);

  /** A field is settled, with a value or as it is: the next one in doubt is asked about. */
  const settle = (id: InvoiceField, value?: string | number | null | true) => {
    const now = () => slipsOf(finance.get()).slips.find((s) => s.id === slip.id)?.doubts ?? [];
    if (value !== undefined) finance.noteInvoice(slip.id, value === true ? { [id]: true } : noteFor(slip, id, value));
    else if (now().some((d) => d.field === id)) finance.noteInvoice(slip.id, { [id]: true });
    const rest = now();
    onField((rest.find((d) => ORDER.indexOf(d.field) > ORDER.indexOf(id)) ?? rest[0])?.field ?? null);
  };

  return (
    <form ref={form} className="fi-form" onSubmit={(e) => e.preventDefault()} autoComplete="off">
      <div className="fi-form__kind">
        <p>{t(`fi.kind.${v.kind}`)}</p>
        <Money value={v.currency} currencies={currencies} onPick={(currency) => finance.noteInvoice(slip.id, { currency })} />
      </div>
      {isEmpty(v) ? <p className="fi-form__why">{t("fi.blank.why")}</p> : null}
      {ROWS.map((ids) => ids.filter((id) => shown.has(id))).map((ids) =>
        ids.length ? (
          <div key={ids[0]} className={`fi-form__row${STARTS.includes(ids[0]!) ? " fi-form__row--group" : ""}`} style={{ gridTemplateColumns: `repeat(${ids.length}, minmax(0, 1fr))` }}>
            {ids.map((id) => (
              <Field key={`${slip.id} ${id}`} id={id} invoice={v} doubt={doubts.some((d) => d.field === id)} onChoose={() => onField(id)} onNote={(value) => finance.noteInvoice(slip.id, noteFor(slip, id, value))} onEnter={() => settle(id)} />
            ))}
            {ids.map((id) => {
              const doubt = doubts.find((d) => d.field === id);
              return doubt ? <Question key={id} doubt={doubt} invoice={v} open={field === id} onAnswer={(value) => settle(id, value)} /> : null;
            })}
          </div>
        ) : null,
      )}
      {v.items.length ? (
        <details className="fi-items">
          <summary>
            {t("fi.items")} <span>{fmt.number(v.items.length)}</span>
            <Icon name="chevronDown" size={18} />
          </summary>
          <ul>
            {v.items.map((x, i) => (
              <li key={i}>
                <span className="fi-items__name">{x.name}</span>
                <span className="fi-items__sum">{x.amount !== undefined ? fmt.money(x.amount, v.currency) : ""}</span>
                {x.quantity !== undefined || x.spec ? <span className="fi-items__more">{[x.spec, x.quantity !== undefined ? `${fmt.number(x.quantity)}${x.unit ? ` ${x.unit}` : ""}${x.unitPrice !== undefined ? ` × ${fmt.number(x.unitPrice, { maximumFractionDigits: 6 })}` : ""}` : null].filter(Boolean).join(" · ")}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {good.length ? (
        <p className="fi-good">
          <Icon name="success" size={18} />
          {t("fi.good", { list: good.join(t("fi.and")) })}
        </p>
      ) : null}
    </form>
  );
}

/** One value of it. What is typed counts when somebody leaves the field or presses Enter; Escape takes it back. */
function Field({ id, invoice: v, doubt, onChoose, onNote, onEnter }: { id: InvoiceField; invoice: Invoice; doubt: boolean; onChoose: () => void; onNote: (value: string | number | null) => void; onEnter: () => void }) {
  const { t, fmt } = useI18n();
  const type = typeOf(id);
  const found = valueOf(v, id)?.value;
  const plain = typeof found === "number" ? fmt.number(found, { minimumFractionDigits: Number.isInteger(found) && /^(JPY|KRW|TWD|VND)$/.test(v.currency) ? 0 : 2, maximumFractionDigits: 4 }) : (found ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const shown = draft ?? plain;
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
  }, [shown]);

  /** False: it can't be a value of this field. */
  const commit = (): boolean => {
    if (draft === null) return true;
    const text = draft.trim();
    const value = text === "" ? null : type === "money" ? parseAmount(text) : text;
    if (text !== "" && value === null) {
      setWrong(true);
      return false;
    }
    setDraft(null);
    setWrong(false);
    if (value !== (found ?? null)) onNote(value);
    return true;
  };
  const common = {
    id: `fi-${id}`,
    name: id,
    value: shown,
    "aria-invalid": wrong || undefined,
    "aria-describedby": doubt ? `fi-why-${id}` : undefined,
    className: `fs-input${type === "money" ? " fi-money" : ""}`,
    onFocus: onChoose,
    onBlur: () => void commit(),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Escape" && draft !== null) {
        e.stopPropagation();
        setDraft(null);
        setWrong(false);
      }
      // The Enter that ends a word in an input method isn't an answer yet.
      if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (commit()) onEnter();
    },
  };
  const change = (text: string) => {
    setDraft(text);
    setWrong(false);
  };
  return (
    <div className={`fi-field${doubt ? " fi-field--doubt" : ""}`}>
      <label htmlFor={`fi-${id}`}>{t(`fi.f.${id}`)}</label>
      {type === "text" && !/Id$|^(number|code|checkCode)$/.test(id) ? (
        <textarea ref={area} rows={1} placeholder={t("fi.empty")} {...common} onChange={(e) => change(e.currentTarget.value)} />
      ) : (
        <input type={type === "date" ? "date" : "text"} inputMode={type === "money" ? "decimal" : undefined} spellCheck={false} autoCapitalize="none" placeholder={t("fi.empty")} {...common} onChange={(e) => change(e.currentTarget.value)} />
      )}
      {wrong ? <p className="fi-field__wrong">{t("fi.e.number")}</p> : null}
    </div>
  );
}

/** Why somebody should look at a value, and the answers when it is its turn. */
function Question({ doubt, invoice: v, open, onAnswer }: { doubt: Doubt; invoice: Invoice; open: boolean; onAnswer: (value: string | number | null | true) => void }) {
  const { t, fmt } = useI18n();
  const check = v.checks.find((c) => c.id === doubt.why && !c.ok);
  const say = (x: number | string | undefined) => (typeof x === "number" ? fmt.money(x, v.currency) : (x ?? ""));
  // The words on an invoice are hard to misread.
  const better = doubt.why === "words_match_total" && typeof check?.expected === "number" ? check.expected : null;
  return (
    <div className="fi-ask">
      <p id={`fi-why-${doubt.field}`}>
        <Icon name="warning" size={16} />
        {t(`fi.why.${doubt.why}`, { expected: say(check?.expected), actual: say(check?.actual), read: doubt.read ?? "" })}
      </p>
      {open ? (
        <div className="fi-ask__do">
          {better !== null ? (
            <Button size="sm" variant="tonal" onClick={() => onAnswer(better)}>
              {t("fi.use", { value: say(better) })}
            </Button>
          ) : null}
          {doubt.why === "corrected" && doubt.read ? (
            <Button size="sm" variant="secondary" onClick={() => onAnswer(doubt.read!)}>
              {t("fi.asRead")}
            </Button>
          ) : null}
          <Button size="sm" variant={better === null ? "tonal" : "secondary"} icon="check" onClick={() => onAnswer(true)}>
            {t(doubt.why === "missing" ? "fi.none" : "fi.right")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
