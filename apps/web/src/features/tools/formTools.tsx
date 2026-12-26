/** Filling in a form: its blanks light up on the page, a data card fills them, and the rest is typed right where it belongs. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { CardKey } from "@freedomscan/core";
import { valueOf } from "@freedomscan/core/cards";
import { isFilled } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { ProfileCard } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Icon, SegmentedControl, Spinner, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ReadingPanel } from "../../components/Reading.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { useMediaQuery } from "../../lib/useMediaQuery.ts";
import { CardDialog } from "../cards/CardDialog.tsx";
import { CardFace } from "../cards/CardsSection.tsx";
import { useCards } from "../cards/useCards.ts";
import { useCardWords } from "../cards/words.ts";
import { Bench, PanelActions } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import type { Ink } from "./form/answers.ts";
import { BlankHelp } from "./form/BlankHelp.tsx";
import { BlankList } from "./form/BlankList.tsx";
import { filledPdf } from "./form/formOut.ts";
import { fieldOf, FinishedForm, FormPaper } from "./form/FormPaper.tsx";
import { SignDialog } from "./form/SignDialog.tsx";
import { useForm } from "./form/useForm.ts";
import { useBlankName } from "./form/words.ts";
import "./form/form.css";

const INKS = { black: "#111827", blue: "#12329b" } as const;

export function FillFormTool() {
  const [src, setSrc] = useState<PdfSource | null>(null);
  return (
    <ToolLayout id="fill-form">
      {src ? <FormBench src={src} onChange={() => setSrc(null)} /> : <PdfPicker photos onPick={([s]) => setSrc(s ?? null)} />}
    </ToolLayout>
  );
}

function FormBench({ src, onChange }: { src: PdfSource; onChange: () => void }) {
  const { t, fmt, locale } = useI18n();
  const { config } = useServices();
  const toast = useToast();
  const words = useCardWords();
  const opts = useMemo(() => ({ region: config.region, locale, today: isoDate(new Date()) }), [config.region, locale]);
  const form = useForm(src, opts);
  const latest = useRef(form);
  latest.current = form;
  const nameOf = useBlankName(form);
  const cards = useCards();
  const { run, busy, error } = useToolRunner();
  const [open, setOpen] = useState<string | null>(null);
  const [mine, setMine] = useState<ProfileCard | null>(null);
  const [dialog, setDialog] = useState<{ wanted: readonly CardKey[] } | null>(null);
  const [signing, setSigning] = useState<FoundBlank | null>(null);
  const [lastInk, setLastInk] = useState<Ink | null>(null);
  const [ink, setInk] = useState<keyof typeof INKS>("blue");
  const [flat, setFlat] = useState(false);
  const [out, setOut] = useState<ToolOutput | null>(null);
  const narrow = useMediaQuery("(max-width: 1099px)");
  const [listed, setListed] = useState<boolean | null>(null);
  const pages = useRef<HTMLOListElement>(null);
  const finishing = useRef<HTMLButtonElement>(null);
  /** The blank that gets the hands as soon as it is there. */
  const wanted = useRef<string | null>(null);
  const looking = form.busy;
  const { filled, all } = form.count;

  const focusOn = (name: string) => {
    const field = fieldOf(pages.current, name);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  };
  useEffect(() => {
    if (!wanted.current) return;
    fieldOf(pages.current, wanted.current)?.focus({ preventScroll: true });
    wanted.current = null;
  });
  const show = (name: string | null) => {
    if (name === open) return;
    const left = form.all.find((b) => b.name === open);
    form.settle();
    // Clicked, thought better of it: no empty blank stays behind.
    if (left && !form.blanks.includes(left) && !isFilled(form.valueOf(left))) form.drop(left);
    setOpen(name);
  };
  const next = (from: FoundBlank | null, by: 1 | -1 = 1) => {
    const to = form.next(from, by);
    if (to) focusOn(to.name);
    else finishing.current?.focus();
  };
  const nextEmpty = () => {
    const line = form.blanks.filter((b) => b.kind !== "checkbox" && !b.again);
    const at = line.findIndex((b) => b.name === open);
    const empty = (b: FoundBlank) => !isFilled(form.valueOf(b));
    const to = line.slice(at + 1).find(empty) ?? line.find(empty);
    if (to) focusOn(to.name);
  };

  const fill = (card: ProfileCard) => {
    setMine(card);
    const count = form.apply(card);
    if (count) toast.show({ message: t("form.card.done", { count }), tone: "success", action: { label: t("act.undo"), onClick: () => latest.current.undo?.() } });
    else if (!looking) toast.show({ message: t("form.card.none") });
  };
  // Pages that are found later are filled from the same card.
  const found = form.blanks.length;
  useEffect(() => {
    if (looking && mine) latest.current.apply(mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found]);

  const finish = () =>
    run(async () => {
      const { fields, all: blanks, answers, pageOf, read } = form;
      const bytes = await filledPdf({ bytes: src.bytes, fields: fields ?? [], blanks, answers, pageOf, read, color: INKS[ink], flat });
      // Filled in a bit further it is still the same form.
      const suffix = ` (${t("tools.fill-form.suffix")})`;
      setOut({ name: `${src.name.endsWith(suffix) ? src.name : src.name + suffix}.pdf`, bytes, mime: "application/pdf", pages: src.pages });
    });

  // A passport knows neither the telephone nor the address: what was typed for them is asked for once, when the form is done.
  const used = cards?.find((c) => c.id === mine?.id) ?? null;
  const news = useMemo(() => (dialog || (out && cards && (used || !cards.length)) ? latest.current.news(used) : []), [out, cards, used, dialog]);
  const missing = form.missing.filter((k) => !used || !valueOf(used, k));
  const known = useMemo(() => Object.fromEntries(news.map((o) => [o.key, o.value])), [news]);
  const kept = (card: ProfileCard) => {
    if (!out) return fill(card);
    setMine(card);
    toast.show({ message: t("cards.kept"), tone: "success" });
  };

  const sideways = form.sheets.filter((s) => s.status === "sideways").map((s) => s.n);
  const onPaper = form.all.some((b) => b.field === undefined) || form.answers.signed.size > 0;
  const list = listed ?? narrow;
  const cardKind = form.begun ? "secondary" : "primary";

  return (
    <Bench
      id="fill-form"
      source={src}
      onChange={onChange}
      busy={busy}
      stage={
        out ? (
          <FinishedForm bytes={out.bytes} pages={src.pages} />
        ) : (
          <FormPaper
            ref={pages}
            form={form}
            bytes={src.bytes}
            color={INKS[ink]}
            open={open}
            onOpen={show}
            onNext={next}
            onSign={setSigning}
            onAdd={(page, x, y) => void (wanted.current = form.add(page, x, y).name)}
            help={(b) => <BlankHelp key={b.name} form={form} b={b} cards={cards ?? []} mine={mine ?? cards?.[0] ?? null} doubt={form.doubts.find((d) => d.blank === b)?.doubt} onBack={() => fieldOf(pages.current, b.name)?.focus({ preventScroll: true })} onGone={() => setOpen(null)} />}
          />
        )
      }
    >
      {out ? (
        <>
          <ToolResult outputs={[out]} of={src} />
          {news.length ? (
            <div className="form-missing">
              <p>{t("form.news", { names: fmt.list(news.map((o) => words.nameOf(o.key))) })}</p>
              <Button size="sm" variant="text" icon="idCard" onClick={() => setDialog({ wanted: news.map((o) => o.key) })}>
                {t(used ? "form.missing.add" : "cards.new")}
              </Button>
            </div>
          ) : null}
          <Button variant="text" onClick={() => setOut(null)}>
            {t("tools.common.adjust")}
          </Button>
        </>
      ) : (
        <>
          <ReadingPanel reading={form.reading} declineLabel={t("form.unread")} />
          <section className="form-state" aria-live="polite">
            {looking && !form.reading.step ? (
              <p className="form-state__looking">
                <Spinner size={16} /> {t("form.looking")}
              </p>
            ) : null}
            {all ? (
              <>
                <div className="form-state__row">
                  <h2>{form.begun || filled ? t("form.count", { filled, all }) : t("form.found", { count: all })}</h2>
                  <Button size="sm" variant="text" iconEnd="chevronRight" disabled={filled === all} onClick={nextEmpty}>
                    {t("form.next")}
                  </Button>
                </div>
                <span className="form-state__bar" aria-hidden="true">
                  <span style={{ width: `${(100 * filled) / all}%` }} />
                </span>
                {form.begun ? null : <p className="form-state__hint">{t("form.found.hint")}</p>}
              </>
            ) : looking ? null : (
              <>
                <h2>{t("form.none")}</h2>
                <p className="form-state__hint">{t("form.none.hint")}</p>
              </>
            )}
          </section>
          {sideways.length ? (
            <Banner tone="info">
              {t("form.sideways", { n: fmt.list(sideways.map(String)) })}{" "}
              <Link className="text-link" to={paths.tool("pages")}>
                {t("form.sideways.turn")}
              </Link>
            </Banner>
          ) : null}

          {all && cards ? (
            <section className="form-cards">
              {cards.length > 1 ? (
                <>
                  <h3>{t("form.whose")}</h3>
                  <ul className="form-persons">
                    {cards.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="form-person" data-hue="teal" data-used={mine?.id === c.id || undefined} onClick={() => fill(c)}>
                          <CardFace card={c} />
                          <span className="form-person__name">{c.displayName || t(`cards.relation.${c.relation}`)}</span>
                          <span className="form-person__who">{t(`cards.relation.${c.relation}`)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <PanelActions>
                  <Button variant={cardKind} icon="idCard" onClick={() => (cards[0] ? fill(cards[0]) : setDialog({ wanted: [] }))}>
                    {t(mine ? "form.card.again" : "form.card")}
                  </Button>
                  {mine ? null : <p className="form-state__hint">{t("form.card.hint")}</p>}
                </PanelActions>
              )}
              {missing.length && mine ? (
                <div className="form-missing">
                  <p>{t("form.missing", { names: fmt.list(missing.map(words.nameOf)) })}</p>
                  <Button size="sm" variant="text" icon="plus" onClick={() => setDialog({ wanted: missing })}>
                    {t("form.missing.add")}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {form.doubts.length ? (
            <section className="form-doubts">
              <h3>
                <Icon name="warning" size={16} /> {t("form.check")}
              </h3>
              <ul>
                {form.doubts.map(({ blank, doubt }) => (
                  <li key={blank.name}>
                    <button type="button" onClick={() => focusOn(blank.name)}>
                      <span>{nameOf(blank)}</span>
                      <small>{t(`form.doubt.${doubt}`)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="form-tools">
            <Button size="sm" variant="ghost" icon="undo" iconOnly aria-label={t("act.undo")} disabled={!form.undo} onClick={() => form.undo?.()} />
            <Button size="sm" variant="ghost" icon="redo" iconOnly aria-label={t("act.redo")} disabled={!form.redo} onClick={() => form.redo?.()} />
            <Button size="sm" variant="ghost" icon="text" onClick={() => void (wanted.current = form.add(form.all.find((b) => b.name === open)?.page ?? 1, 0.36, 0.45).name)}>
              {t("form.free.add")}
            </Button>
          </div>
          {onPaper && form.begun ? (
            <SegmentedControl
              size="sm"
              label={t("form.ink")}
              value={ink}
              onChange={setInk}
              options={[
                { value: "blue", label: t("form.ink.blue") },
                { value: "black", label: t("form.ink.black") },
              ]}
            />
          ) : null}
          {form.all.length ? (
            <details className="form-list" open={list} onToggle={(e) => setListed(e.currentTarget.open)}>
              <summary>
                <Icon name="chevronRight" size={16} />
                {t("tools.fill-form.list")}
              </summary>
              {list ? <BlankList form={form} onSign={setSigning} /> : null}
            </details>
          ) : null}
          {form.fillable ? <Checkbox label={t("tools.fill-form.flatten")} description={t("tools.fill-form.flattenHint")} checked={flat} onChange={setFlat} /> : null}
          <ToolStatus error={form.error ?? error} />
          <PanelActions>
            <Button ref={finishing} variant={form.begun ? "primary" : "secondary"} icon="check" loading={busy} disabled={!form.begun} onClick={() => void finish()}>
              {t("form.finish")}
            </Button>
          </PanelActions>
        </>
      )}
      <CardDialog open={dialog !== null} card={used} cards={cards ?? []} wanted={dialog?.wanted ?? []} known={known} onClose={() => setDialog(null)} onKept={kept} />
      <SignDialog
        open={signing !== null}
        name={signing ? nameOf(signing) : ""}
        signed={signing !== null && isFilled(form.valueOf(signing))}
        last={lastInk}
        onClose={() => setSigning(null)}
        onRemove={() => {
          form.write(signing!, false);
          setSigning(null);
        }}
        onUse={(picture) => {
          setLastInk(picture);
          form.sign(signing!, picture);
          setSigning(null);
        }}
      />
    </Bench>
  );
}
