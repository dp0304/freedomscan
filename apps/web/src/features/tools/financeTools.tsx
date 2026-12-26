/**
 * Invoices and bank statements to Excel. All of it happens in this browser (finance.ts): the files are read, what
 * they say is checked against itself, and what doesn't add up can be put right before it goes into the table.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { doubles, type InvoiceField, valueOf } from "@freedomscan/ocr/finance";
import { Banner, Button, Dialog, Icon, ProgressBar, Spinner } from "@freedomscan/ui";
import { paths, type ToolId } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { Bench, PanelActions, StagePager } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useToolRunner, type PdfSource } from "./common.tsx";
import { type Account, accountsOf, askOf, Finance, type FinanceKind, pendingOf, rowId, shelf, type Sheet, type Slip, slipsOf, type Work } from "./finance.ts";
import { type Books, outputOf } from "./financeOut.ts";
import { InvoiceForm, Pile, Sums } from "./invoiceView.tsx";
import { type Mark, PageView } from "./pageView.tsx";
import { DownloadAsk, DownloadBroken, DownloadProgress, StageBar } from "./stageBar.tsx";
import { AccountPicker, Bookings, Summary, useAccountName } from "./statementView.tsx";
import "./finance.css";

const TOOL = { invoice: "invoice-to-excel", statement: "statement-to-excel" } as const satisfies Record<FinanceKind, ToolId>;

export const InvoiceToExcelTool = () => <FinanceTool kind="invoice" />;
export const StatementToExcelTool = () => <FinanceTool kind="statement" />;

function FinanceTool({ kind }: { kind: FinanceKind }) {
  const { t, locale } = useI18n();
  const { config } = useServices();
  const [finance, setFinance] = useState<Finance | null>(() => (shelf.finance?.kind === kind ? shelf.finance : null));
  const start = (sources: PdfSource[], photos: File[]) => {
    const files = [...sources.map((s) => s.name), ...photos.map((p) => baseName(p.name))];
    setFinance(new Finance({ sources, photos }, files.length > 1 ? t("fi.files", { name: files[0]!, count: files.length - 1 }) : files[0]!, kind, { locale, region: config.region }));
  };
  const View = kind === "invoice" ? Invoices : Statements;
  return (
    <ToolLayout id={TOOL[kind]}>
      {finance ? <FinanceBench finance={finance} onChange={() => setFinance(null)} View={View} /> : <PdfPicker multiple photos="untouched" label={t(`fi.drop.${kind}`)} hint={t("fi.drop.hint")} onPick={start} />}
    </ToolLayout>
  );
}

interface ViewProps {
  finance: Finance;
  work: Work;
  /** Other files; asks first when something would be lost. */
  onChange: () => void;
  /** What stands in the way of reading, or nothing. */
  bar: ReactNode;
}

function FinanceBench({ finance, onChange, View }: { finance: Finance; onChange: () => void; View: (props: ViewProps) => ReactNode }) {
  const { t, fmt } = useI18n();
  const work = useSyncExternalStore(finance.subscribe, finance.get);
  const [leaving, setLeaving] = useState(false);
  const { unsaved } = work;
  useEffect(() => {
    shelf.finance = null;
    finance.start();
    return () => {
      finance.stop();
      if (finance.get().unsaved) shelf.finance = finance;
    };
  }, [finance]);
  useEffect(() => {
    if (!unsaved) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [unsaved]);

  const ask = askOf(work);
  const bar =
    ask > 0 ? (
      <DownloadAsk art={finance.kind} title={t("fi.ask", { size: fmt.bytes(ask) })} body={t("fi.ask.body")} yes={t("read.ask.yes")} onYes={() => finance.agree()} />
    ) : work.broken !== null ? (
      <DownloadBroken onRetry={() => finance.retry()} />
    ) : work.fetching ? (
      <DownloadProgress label={t("read.loading")} done={work.fetching.done} onStop={() => finance.decline()} />
    ) : null;
  return (
    <>
      <View finance={finance} work={work} onChange={() => (unsaved ? setLeaving(true) : onChange())} bar={bar} />
      <Dialog
        open={leaving}
        onClose={() => setLeaving(false)}
        title={t("fi.leave")}
        description={t("fi.leave.body")}
        closeLabel={t("shell.close")}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLeaving(false)}>
              {t("fi.leave.no")}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                finance.saved();
                onChange();
              }}
            >
              {t("fi.leave.yes")}
            </Button>
          </>
        }
      />
    </>
  );
}

// ------------------------------------------------------------------------------------- shared by both
/** How far the reading is, and what couldn't be read. */
function Reading({ finance, work, held }: { finance: Finance; work: Work; held: boolean }) {
  const { t, fmt } = useI18n();
  const failed = work.sheets.filter((s) => s.failed).length;
  const pending = pendingOf(work);
  const total = work.sheets.length;
  return (
    <>
      {failed ? work.reader?.kind === "none" ? <Banner tone="warning">{t("tools.translate.noReader")}</Banner> : <Banner tone="error" title={t("fi.failed", { count: failed })} action={{ label: t("shell.retry"), onClick: () => finance.retry() }} /> : null}
      {pending && total > 1 && !held ? <ProgressBar label={t("read.reading")} value={total - pending} max={total} valueText={`${fmt.number(total - pending)} / ${fmt.number(total)}`} /> : null}
    </>
  );
}

function Downloads({ finance, books, ready, look }: { finance: Finance; books: Books; ready: boolean; /** There is something left to check. */ look: boolean }) {
  const { t, locale } = useI18n();
  const { run, busy, error } = useToolRunner();
  const files = new Set(finance.get().sheets.map((s) => (s.source instanceof File ? s.source : s.source.pdf))).size;
  const today = new Date();
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const title = files > 1 ? `${t(finance.kind === "invoice" ? "fi.kind.invoice" : "fi.st.title")} ${day}` : finance.name;
  const titles = { field: (id: InvoiceField | "currency") => t(`fi.f.${id}`), columns: [t("fi.f.date"), t("fi.st.time"), t("fi.st.what"), t("fi.st.who"), t("fi.st.amount"), t("fi.st.rest"), t("fi.f.remarks"), t("fi.st.ref")] };
  const save = (format: "xlsx" | "csv") =>
    void run(async () => {
      const o = await outputOf(format, books, { title, locale, titles });
      downloadBytes(o.bytes, o.name, o.mime);
      finance.saved();
    });
  return (
    <section className="scan-section">
      {look ? <p className="scan-section__note">{t("fi.colour")}</p> : null}
      <ToolStatus error={error} />
      <PanelActions>
        <Button variant="primary" icon="download" disabled={!ready} loading={busy} onClick={() => save("xlsx")}>
          {t("fi.save")}
        </Button>
        <Button variant="secondary" disabled={!ready || busy} onClick={() => save("csv")}>
          {t("fi.csv")}
        </Button>
      </PanelActions>
    </section>
  );
}

/** The same pages in the other tool; nothing is read twice. */
function useOther(finance: Finance): { label: string; go: () => void } {
  const { t } = useI18n();
  const navigate = useNavigate();
  const other = finance.kind === "invoice" ? "statement" : "invoice";
  return {
    label: t(`fi.as.${other}`),
    go: () => {
      finance.as(other);
      shelf.finance = finance;
      navigate(paths.tool(TOOL[other]));
    },
  };
}

/** Nothing on these pages is what this tool looks for. */
function Nothing({ finance }: { finance: Finance }) {
  const { t } = useI18n();
  const other = useOther(finance);
  return (
    <section className="fi-nothing" role="status">
      <p>{t(`fi.nothing.${finance.kind}`)}</p>
      <Button variant="secondary" onClick={other.go}>
        {other.label}
      </Button>
    </section>
  );
}

/** A page that is being read, with a light going down on it. */
function ReadingPage({ finance, work, bar, at = 0, nothing }: { finance: Finance; work: Work; bar: ReactNode; at?: number; nothing: boolean }) {
  const { t, fmt } = useI18n();
  const [page, setPage] = useState(at);
  const sheet = work.sheets[Math.min(page, work.sheets.length - 1)]!;
  const done = work.at[sheet.key];
  const doing = !bar && !sheet.read && !sheet.failed;
  useEffect(() => finance.look(page), [finance, page]);
  return (
    <div className="exam-stage fi-page">
      <PageView sheet={sheet} working={doing} label={t("fi.page", { page: page + 1 })} />
      {bar || doing || nothing || work.sheets.length > 1 ? (
        <StageBar wide={bar !== null || nothing}>
          {bar ?? (nothing ? <Nothing finance={finance} /> : null)}
          {doing || work.sheets.length > 1 ? (
            <div className="exam-bar__row">
              {doing ? (
                <span className="exam-bar__wait" role="status">
                  <Spinner size={16} /> {`${t("read.reading")}${done ? ` ${fmt.number(done, { style: "percent" })}` : "…"}`}
                </span>
              ) : null}
              <StagePager page={page + 1} pages={work.sheets.length} onPage={(n) => setPage(n - 1)} />
            </div>
          ) : null}
        </StageBar>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ invoices
function Invoices({ finance, work, onChange, bar }: ViewProps) {
  const { t, fmt } = useI18n();
  const other = useOther(finance);
  const { sheets, invoices, gone, home } = work;
  const found = useMemo(() => slipsOf({ sheets, invoices, gone, home }), [sheets, invoices, gone, home]);
  const { slips, blank } = found;
  const [open, setOpen] = useState<{ id: string; field: InvoiceField | null } | null>(null);
  const pending = pendingOf(work);
  const failed = sheets.some((s) => s.failed);
  const nothing = pending === 0 && slips.length === 0 && found.out.length === 0;
  /** There is nothing to choose from: no list. */
  const alone = slips.length === 1 && pending === 0 && !failed && blank.length === 0 && found.out.length === 0 ? slips[0]! : null;
  const doubted = slips.filter((s) => s.doubts.length);
  const slip = [...slips, ...blank].find((s) => s.id === open?.id) ?? alone;
  // Where nothing was read, the total is what counts.
  const show = (s: Slip | undefined) => setOpen(s ? { id: s.id, field: s.doubts[0]?.field ?? (s.found ? null : "total") } : null);
  // The only one there is begins with its first question too.
  const field = !slip ? null : open?.id === slip.id ? open.field : (slip.doubts[0]?.field ?? null);

  if (slip) {
    /** -1: a page without an invoice isn't one of them yet. */
    const at = slips.indexOf(slip);
    const later = [...slips.slice(at + 1), ...slips.slice(0, at)].find((s) => s.doubts.length);
    return (
      <OneInvoice
        key={slip.id}
        finance={finance}
        work={work}
        slip={slip}
        currencies={found.currencies}
        twin={slip.twin !== null ? (doubles(slips.map((s) => s.invoice)).get(at) ?? null) : null}
        field={field}
        onField={(f) => setOpen({ id: slip.id, field: f })}
        head={
          alone ? null : (
            <div className="fi-nav">
              <Button size="sm" variant="text" icon="chevronLeft" onClick={() => setOpen(null)}>
                {t("fi.all")}
              </Button>
              {at < 0 ? null : (
                <div className="fi-nav__steps">
                  <Button size="sm" variant="ghost" icon="chevronLeft" iconOnly disabled={at === 0} onClick={() => show(slips[at - 1])}>
                    {t("fi.prev")}
                  </Button>
                  <span aria-live="polite">{`${fmt.number(at + 1)} / ${fmt.number(slips.length)}`}</span>
                  <Button size="sm" variant="ghost" icon="chevronRight" iconOnly disabled={at === slips.length - 1} onClick={() => show(slips[at + 1])}>
                    {t("fi.following")}
                  </Button>
                </div>
              )}
            </div>
          )
        }
        onChange={onChange}
        foot={
          alone ? (
            <Downloads finance={finance} books={{ slips }} ready look={slip.doubts.length > 0} />
          ) : (
            <div className="fi-foot">
              {slip.doubts.length === 0 && later ? (
                <Button key="next" iconEnd="chevronRight" onClick={() => show(later)}>
                  {t("fi.next")}
                </Button>
              ) : (
                <Button key="all" variant={slip.doubts.length ? "secondary" : "primary"} onClick={() => setOpen(null)}>
                  {t("fi.all")}
                </Button>
              )}
            </div>
          )
        }
      />
    );
  }
  const single = sheets.length === 1 || nothing;
  return (
    <Bench
      id="invoice-to-excel"
      source={{ name: finance.name, pages: sheets.length }}
      onChange={onChange}
      busy={pending > 0}
      stage={
        single ? (
          <ReadingPage finance={finance} work={work} bar={bar} nothing={nothing && !failed} />
        ) : (
          <div className="fi-pile-stage">
            {pending === 0 && slips.length ? (
              <div className={`fi-status${doubted.length ? " fi-status--doubt" : ""}`} role="status">
                <Icon name={doubted.length ? "warning" : "success"} size={20} />
                <p>{doubted.length ? t("fi.look", { count: doubted.reduce((n, s) => n + s.doubts.length, 0) }) : t(blank.length ? "fi.done.rest" : "fi.done")}</p>
                {doubted.length ? (
                  <Button size="sm" variant="tonal" iconEnd="chevronRight" onClick={() => show(doubted[0])}>
                    {t("fi.check")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <Pile finance={finance} work={work} found={found} onOpen={(id) => show([...slips, ...blank].find((s) => s.id === id))} />
            {bar ? <StageBar wide>{bar}</StageBar> : null}
          </div>
        )
      }
    >
      {slips.length ? <Sums slips={slips} /> : null}
      <Reading finance={finance} work={work} held={bar !== null} />
      {bar && !slips.length ? null : <Downloads finance={finance} books={{ slips }} ready={pending === 0 && slips.length > 0} look={pending === 0 && doubted.length > 0} />}
      {pending === 0 && slips.length ? (
        <Button size="sm" variant="text" className="fi-other" onClick={other.go}>
          {other.label}
        </Button>
      ) : null}
    </Bench>
  );
}

function OneInvoice({ finance, work, slip, currencies, twin, field, onField, head, foot, onChange }: { finance: Finance; work: Work; slip: Slip; currencies: readonly string[]; twin: number | null; field: InvoiceField | null; onField: (field: InvoiceField | null) => void; /** null: it is the only one. */ head: ReactNode; foot: ReactNode; onChange: () => void }) {
  const { t } = useI18n();
  const { invoice, pages, doubts } = slip;
  const value = field ? valueOf(invoice, field) : undefined;
  const [turned, setTurned] = useState<{ field: InvoiceField | null; page: number } | null>(null);
  // A question turns to its page; the pager to any other.
  const page = Math.min(turned && turned.field === field ? turned.page : (value?.page ?? turned?.page ?? 1), pages.length);
  const sheet: Sheet = pages[page - 1]!;
  const index = work.sheets.indexOf(sheet);
  useEffect(() => finance.look(Math.max(0, index)), [finance, index]);
  const marks = useMemo(
    () =>
      (["number", "code", "date", "dueDate", "seller", "sellerId", "buyer", "buyerId", "subtotal", "tax", "total", "checkCode", "remarks"] as const).flatMap((id): Mark[] => {
        const f = valueOf(invoice, id);
        return f?.box && f.page === page ? [{ id, box: f.box, doubt: doubts.some((d) => d.field === id) }] : [];
      }),
    [invoice, doubts, page],
  );
  const choose = useCallback((id: string) => onField(id as InvoiceField), [onField]);
  // The last answer leads on: Enter goes to what comes next.
  const [asked, setAsked] = useState(doubts.length > 0 || !slip.found);
  useEffect(() => {
    if (doubts.length) return setAsked(true);
    if (asked && field === null) document.querySelector<HTMLElement>(".fi-foot > .fs-btn")?.focus({ preventScroll: true });
  }, [doubts.length, asked, field]);
  const body = (
    <>
      {twin !== null ? (
        <Banner tone="warning" action={{ label: t("fi.out"), onClick: () => finance.leaveOut(slip.id, true) }}>
          {t("fi.twice", { index: twin + 1 })}
        </Banner>
      ) : null}
      <InvoiceForm finance={finance} slip={slip} currencies={currencies} field={field} onField={onField} />
      {foot}
    </>
  );
  const stage = (
    <div className="fi-page">
      <PageView sheet={sheet} marks={marks} chosen={field} onChoose={choose} label={t("fi.page", { page })} />
      {pages.length > 1 ? (
        <StageBar>
          <StagePager page={page} pages={pages.length} onPage={(n) => setTurned({ field, page: n })} />
        </StageBar>
      ) : null}
    </div>
  );
  return (
    <div className="fi-one">
      {head ? (
        <div className="tool-bench">
          <aside className="tool-panel" aria-label={t(`fi.kind.${invoice.kind}`)}>
            {head}
            {body}
          </aside>
          <div className="tool-stage">{stage}</div>
        </div>
      ) : (
        <Bench id="invoice-to-excel" source={{ name: finance.name, pages: work.sheets.length }} onChange={onChange} stage={stage}>
          {body}
        </Bench>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------- statements
function Statements({ finance, work, onChange, bar }: ViewProps) {
  const { t } = useI18n();
  const other = useOther(finance);
  const nameOf = useAccountName();
  const { sheets, rows } = work;
  const accounts = useMemo(() => accountsOf({ sheets, rows }), [sheets, rows]);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const pending = pendingOf(work);
  const nothing = pending === 0 && accounts.length === 0;
  const account: Account | undefined = accounts.find((a) => a.id === picked) ?? accounts[0];
  const flagged = accounts.reduce((n, a) => n + a.statement.flagged, 0);
  const s = account?.statement;
  const check = () => {
    const a = account?.statement.flagged ? account : accounts.find((x) => x.statement.flagged)!;
    setPicked(a.id);
    const r = a.statement.rows.find((x) => x.issues.length)!;
    setOpen(rowId(a.pages, r));
  };
  return (
    <Bench
      id="statement-to-excel"
      source={{ name: finance.name, pages: sheets.length }}
      onChange={onChange}
      busy={pending > 0}
      stage={
        account ? (
          <>
            <Bookings key={account.id} finance={finance} account={account} open={open} onOpen={setOpen} />
            {bar ? <StageBar wide>{bar}</StageBar> : null}
          </>
        ) : (
          <ReadingPage finance={finance} work={work} bar={bar} nothing={nothing && !sheets.some((x) => x.failed)} />
        )
      }
    >
      {accounts.length > 1 ? (
        <section className="scan-section" aria-label={nameOf(account!)}>
          <AccountPicker
            accounts={accounts}
            at={account!}
            onPick={(id) => {
              setPicked(id);
              setOpen(null);
            }}
          />
        </section>
      ) : null}
      {account ? <Summary account={account} plain={accounts.length > 1} /> : null}
      {s && pending === 0 ? (
        flagged ? (
          <div className="fi-status fi-status--doubt" role="status">
            <Icon name="warning" size={20} />
            <p>{t("fi.look", { count: flagged })}</p>
            <Button size="sm" variant="tonal" iconEnd="chevronRight" onClick={check}>
              {t("fi.check")}
            </Button>
          </div>
        ) : accounts.every((a) => a.statement.checks.length > 0 && a.statement.checks.every((c) => c.ok)) ? (
          <p className="fi-good">
            <Icon name="success" size={18} />
            {t("fi.st.fits")}
          </p>
        ) : null
      ) : null}
      <Reading finance={finance} work={work} held={bar !== null} />
      {bar && !account ? null : <Downloads finance={finance} books={{ accounts }} ready={pending === 0 && accounts.length > 0} look={pending === 0 && flagged > 0} />}
      {pending === 0 && account ? (
        <Button size="sm" variant="text" className="fi-other" onClick={other.go}>
          {other.label}
        </Button>
      ) : null}
    </Bench>
  );
}
