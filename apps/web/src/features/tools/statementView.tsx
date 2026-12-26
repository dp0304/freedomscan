/**
 * A bank statement as numbers: what came in and went out, the balance over time, and every booking as a row. A row
 * opens in place, with its line from the page above the values.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BankStatement, StatementRow } from "@freedomscan/ocr";
import { curveOf, parseAmount, type RowEdit, type RowFilter, rowsOf, signed } from "@freedomscan/ocr/finance";
import { Button, Icon, SegmentedControl, TextField, useToast } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { watchNear } from "../../lib/near.ts";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { BalanceCurve } from "./balanceCurve.tsx";
import { glide } from "./board.tsx";
import { type Account, accountsOf, type Finance, rowId } from "./finance.ts";
import { RowStrip } from "./pageView.tsx";

type Money = (n: number, sign?: boolean) => string;
/** Whole amounts without cents only when the statement has none at all. */
export function useMoney(s: BankStatement): Money {
  const { fmt } = useI18n();
  const whole = useMemo(() => s.rows.every((r) => [r.debit, r.credit, r.balance].every((n) => n === undefined || Number.isInteger(n))), [s]);
  return useCallback(
    (n, sign = false) => {
      const digits = whole ? 0 : 2;
      return `${sign && n > 0 ? "+" : n < 0 ? "−" : ""}${fmt.number(Math.abs(n), { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
    },
    [fmt, whole],
  );
}

/** "Sample Bank ···1234" */
export function useAccountName(): (a: Account) => string {
  const { t } = useI18n();
  return ({ statement: s }) => {
    const number = s.account?.value.replace(/\s/g, "");
    return [s.bank?.value ?? t("fi.st.title"), number ? `···${number.slice(-4)}` : null].filter(Boolean).join(" ");
  };
}
function usePeriod(): (s: BankStatement) => string {
  const { fmt } = useI18n();
  return (s) => {
    const days = [s.periodStart?.value, s.periodEnd?.value].filter((d): d is string => Boolean(d)).map((d) => fmt.date(d, "medium"));
    return [[...new Set(days)].join(" – "), s.currency].filter(Boolean).join(" · ");
  };
}

/** Which of several statements is shown. */
export function AccountPicker({ accounts, at, onPick }: { accounts: readonly Account[]; at: Account; onPick: (id: string) => void }) {
  const { fmt } = useI18n();
  const nameOf = useAccountName();
  const periodOf = usePeriod();
  return (
    <ul className="fi-accounts">
      {accounts.map((a) => (
        <li key={a.id}>
          <button type="button" aria-pressed={a.id === at.id} onClick={() => onPick(a.id)}>
            <span className="fi-accounts__name">{nameOf(a)}</span>
            <span className="fi-accounts__days">{periodOf(a.statement)}</span>
            {a.statement.flagged ? (
              <span className="fi-accounts__look">
                <Icon name="warning" size={14} />
                {fmt.number(a.statement.flagged)}
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The statement at a glance. */
export function Summary({ account, plain = false }: { account: Account; /** Its name stands above already. */ plain?: boolean }) {
  const { t } = useI18n();
  const nameOf = useAccountName();
  const periodOf = usePeriod();
  const { statement: s } = account;
  const money = useMoney(s);
  const curve = useMemo(() => curveOf(s), [s]);
  const sides = [
    ["fi.st.in", s.totals.credit, s.totals.creditCount],
    ["fi.st.out", s.totals.debit, s.totals.debitCount],
  ] as const;
  return (
    <section className="scan-section fi-summary">
      {plain ? null : (
        <div>
          <p className="fi-summary__name">{nameOf(account)}</p>
          <p className="fi-summary__days">{periodOf(s)}</p>
        </div>
      )}
      <dl className="fi-summary__sides">
        {sides.map(([label, sum, count]) => (
          <div key={label}>
            <dt>
              {t(label)} · {t("fi.st.count", { count })}
            </dt>
            <dd>{money(sum)}</dd>
          </div>
        ))}
      </dl>
      {curve.length > 1 ? <BalanceCurve points={curve} money={money} /> : null}
    </section>
  );
}

/** Rows drawn at first, and with every step down the page. */
const STEP = 200;

export function Bookings({ finance, account, open, onOpen }: { finance: Finance; account: Account; open: string | null; onOpen: (id: string | null) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { statement: s, pages } = account;
  const money = useMoney(s);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const end = useRef<HTMLLIElement>(null);
  const now: RowFilter = filter === "doubt" && s.flagged === 0 ? "all" : filter;
  const rows = useMemo(() => {
    const found = new Set(rowsOf(s, now, query));
    // The open one stays where it is, also when it doesn't match any more.
    return s.rows.filter((r) => found.has(r) || rowId(pages, r) === open);
  }, [s, pages, now, query, open]);
  const at = open === null ? -1 : rows.findIndex((r) => rowId(pages, r) === open);
  const shown = rows.slice(0, Math.max(limit, at + 20));
  const more = shown.length < rows.length;
  useEffect(() => {
    if (!more || !end.current) return;
    return watchNear(end.current, 800, (near) => near && setLimit((n) => Math.max(n, shown.length) + STEP));
  }, [more, shown.length]);

  /** Done with a booking: the next one in doubt opens, if this was one. */
  const settle = useCallback(
    (id: string, edit: RowEdit | null, doubt: boolean) => {
      if (edit) finance.noteRow(id, edit);
      if (edit?.gone) toast.show({ message: t("fi.st.dropped"), action: { label: t("act.undo"), onClick: () => finance.noteRow(id, { gone: false }) } });
      if (!doubt) return onOpen(null);
      const fresh = accountsOf(finance.get()).find((a) => a.id === account.id);
      const all = fresh?.statement.rows.map((r) => ({ id: rowId(fresh.pages, r), bad: r.issues.length > 0 })) ?? [];
      const from = account.statement.rows.findIndex((r) => rowId(account.pages, r) === id);
      onOpen((all.slice(Math.max(0, from)).find((r) => r.bad && r.id !== id) ?? all.find((r) => r.bad && r.id !== id))?.id ?? null);
    },
    [finance, account, onOpen, toast, t],
  );
  const toggle = useCallback((id: string, isOpen: boolean) => onOpen(isOpen ? null : id), [onOpen]);
  const wide = Math.max(8, ...s.rows.map((r) => money(signed(r) ?? 0, true).length));
  const rest = Math.max(0, ...s.rows.map((r) => (r.balance === undefined ? 0 : money(r.balance).length)));

  return (
    <div className="fi-ledger" style={{ "--sum": `${wide + 1}ch`, "--rest": rest ? `${rest + 1}ch` : "0px" } as React.CSSProperties}>
      <div className="fi-ledger__bar">
        {s.rows.length > 8 ? <TextField label={t("fi.st.search")} hideLabel icon="search" type="search" placeholder={t("fi.st.search")} value={query} onChange={(e) => setQuery(e.currentTarget.value)} /> : null}
        <SegmentedControl size="sm" label={t("tools.common.view")} value={now} onChange={setFilter} options={(["all", "in", "out", ...(s.flagged ? (["doubt"] as const) : [])] as RowFilter[]).map((value) => ({ value, label: value === "doubt" ? t("fi.look", { count: s.flagged }) : t(`fi.st.f.${value}`) }))} />
      </div>
      {rows.length ? (
        <ul className="fi-ledger__rows">
          {shown.map((r, i) => {
            const id = rowId(pages, r);
            return <Booking key={`${id} ${r.cells.length}`} id={id} row={r} day={i === 0 || r.date !== shown[i - 1]!.date} money={money} open={i === at} finance={finance} account={account} onToggle={toggle} onSettle={settle} />;
          })}
          {more ? <li ref={end} className="fi-ledger__more" /> : null}
        </ul>
      ) : (
        <p className="fi-ledger__none">{t("fi.st.none")}</p>
      )}
    </div>
  );
}

interface BookingProps {
  id: string;
  row: StatementRow;
  /** The first of its day carries the date. */
  day: boolean;
  money: Money;
  open: boolean;
  finance: Finance;
  account: Account;
  onToggle: (id: string, open: boolean) => void;
  onSettle: (id: string, edit: RowEdit | null, doubt: boolean) => void;
}
const same = (a: StatementRow, b: StatementRow): boolean => a === b || (["date", "summary", "counterparty", "memo", "debit", "credit", "balance", "expectedBalance"] as const).every((k) => a[k] === b[k]) && a.issues.join() === b.issues.join();
/** A correction makes all rows anew; only those that say something else are drawn again. */
const Booking = memo(
  function Booking({ id, row: r, day, money, open, finance, account, onToggle, onSettle }: BookingProps) {
    const { t, fmt } = useI18n();
    const ref = useRef<HTMLLIElement>(null);
    const amount = signed(r);
    const what = r.counterparty || r.summary || r.memo || "—";
    const more = r.counterparty && r.summary ? r.summary : r.memo && r.memo !== what ? r.memo : null;
    const issue = r.issues[0];
    useEffect(() => {
      if (open) ref.current?.scrollIntoView?.({ block: "nearest", behavior: glide() });
    }, [open]);
    return (
      <li ref={ref} className={`fi-booking${open ? " fi-booking--open" : ""}`}>
        <button type="button" className="fi-booking__main" aria-expanded={open} onClick={() => onToggle(id, open)}>
          <span className="fi-booking__day">{(day || open) && r.date ? `${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8, 10))}` : ""}</span>
          <span className="fi-booking__text">
            <span className="fi-booking__what">{what}</span>
            {issue ? (
              <span className="fi-booking__why">
                <Icon name="warning" size={14} />
                {t(`fi.st.why.${issue}.s`)}
              </span>
            ) : more ? (
              <span className="fi-booking__more">{more}</span>
            ) : null}
          </span>
          <span className={`fi-booking__sum${amount !== undefined && amount > 0 ? " fi-booking__sum--in" : ""}`}>{amount !== undefined ? money(amount, true) : "—"}</span>
          <span className="fi-booking__rest">{r.balance !== undefined ? money(r.balance) : ""}</span>
        </button>
        {open ? <BookingForm key={id} row={r} money={money} finance={finance} account={account} label={[r.date ? fmt.date(r.date, "medium") : null, what].filter(Boolean).join(" · ")} onDone={(edit) => onSettle(id, edit, r.issues.length > 0)} onClose={() => onToggle(id, true)} /> : null}
      </li>
    );
  },
  (a, b) => a.id === b.id && a.day === b.day && a.open === b.open && a.money === b.money && a.onSettle === b.onSettle && a.onToggle === b.onToggle && (a.open ? a.row === b.row && a.account === b.account : same(a.row, b.row)),
);

function BookingForm({ row: r, money, finance, account, label, onDone, onClose }: { row: StatementRow; money: Money; finance: Finance; account: Account; label: string; onDone: (edit: RowEdit | null) => void; onClose: () => void }) {
  const { t } = useI18n();
  const touch = useTouchDevice();
  const sheet = account.pages[r.page - 1]!;
  const plain = (n: number | undefined) => (n === undefined ? "" : `${n < 0 ? "-" : ""}${money(Math.abs(n))}`);
  const [way, setWay] = useState<"in" | "out">(r.credit !== undefined ? "in" : "out");
  const [amount, setAmount] = useState(plain(r.debit ?? r.credit));
  const [balance, setBalance] = useState(plain(r.balance));
  const [date, setDate] = useState(r.date ?? "");
  const [who, setWho] = useState(r.counterparty ?? "");
  const [what, setWhat] = useState(r.summary ?? "");
  const [sum, rest] = [parseAmount(amount), parseAmount(balance)];
  const bad = { amount: amount.trim() !== "" && (sum === null || sum < 0), balance: balance.trim() !== "" && rest === null };
  const doubt = r.issues[0];
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!touch) box.current?.querySelector<HTMLElement>(".fi-booking__amount input")?.focus({ preventScroll: true });
  }, [touch]);

  const save = () => {
    if (bad.amount || bad.balance) return;
    const next = sum === null ? undefined : way === "out" ? -sum : sum;
    const edit: RowEdit = {
      ...(date && date !== r.date ? { date } : {}),
      ...(next !== undefined && next !== signed(r) ? { amount: next } : {}),
      ...(rest !== (r.balance ?? null) ? { balance: rest } : {}),
      ...(what.trim() !== (r.summary ?? "") ? { summary: what.trim() } : {}),
      ...(who.trim() !== (r.counterparty ?? "") ? { counterparty: who.trim() } : {}),
      // Whoever leaves a row in doubt this way has looked at it.
      ...(doubt ? { ok: true } : {}),
    };
    onDone(Object.keys(edit).length ? edit : null);
  };
  return (
    <form
      ref={box}
      className="fi-booking__form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <RowStrip sheet={sheet} box={r.box} label={label} onNeed={() => void finance.pictureOf(sheet).catch(() => undefined)} />
      {doubt ? (
        <div className="fi-ask">
          <p>
            <Icon name="warning" size={16} />
            {t(`fi.st.why.${doubt}`, { amount: r.expectedBalance !== undefined ? money(r.expectedBalance) : "" })}
          </p>
          <div className="fi-ask__do">
            {r.expectedBalance !== undefined ? (
              <Button size="sm" variant="tonal" onClick={() => onDone({ balance: r.expectedBalance! })}>
                {t("fi.use", { value: money(r.expectedBalance) })}
              </Button>
            ) : null}
            <Button size="sm" variant={r.expectedBalance === undefined ? "tonal" : "secondary"} icon="check" onClick={() => onDone({ ok: true })}>
              {t("fi.right")}
            </Button>
          </div>
        </div>
      ) : null}
      <div className="fi-booking__fields">
        <SegmentedControl
          label={t("fi.st.amount")}
          value={way}
          onChange={setWay}
          options={[
            { value: "out", label: t("fi.st.out") },
            { value: "in", label: t("fi.st.in") },
          ]}
        />
        <TextField className="fi-booking__amount" label={t("fi.st.amount")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} {...(bad.amount ? { error: t("fi.e.number") } : {})} />
        <TextField label={t("fi.st.rest")} inputMode="decimal" value={balance} onChange={(e) => setBalance(e.currentTarget.value)} {...(bad.balance ? { error: t("fi.e.number") } : {})} />
        <TextField label={t("fi.f.date")} type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
        <TextField className="fi-booking__wide" label={t("fi.st.who")} value={who} onChange={(e) => setWho(e.currentTarget.value)} />
        <TextField className="fi-booking__wide" label={t("fi.st.what")} value={what} onChange={(e) => setWhat(e.currentTarget.value)} />
      </div>
      <div className="fi-booking__do">
        <Button size="sm" variant="ghost" icon="trash" onClick={() => onDone({ gone: true })}>
          {t("act.remove")}
        </Button>
        <Button size="sm" variant="secondary" onClick={onClose}>
          {t("act.cancel")}
        </Button>
        <Button size="sm" variant="secondary" type="submit" disabled={bad.amount || bad.balance}>
          {t("act.done")}
        </Button>
      </div>
    </form>
  );
}
