/** What the comparison found: the list on the left, both papers beside each other on the right. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Change, ChangeSide } from "@freedomscan/core/compare";
import { BottomSheet, Button, cx, FilterChip, Icon, SegmentedControl, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { PageHeader } from "../../components/PageHeader.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { downloadBytes, safeFileName } from "../../lib/download.ts";
import { watchNear } from "../../lib/near.ts";
import { useMediaQuery } from "../../lib/useMediaQuery.ts";
import type { Compared } from "./CompareTool.tsx";
import { type Mark, Papers, type PapersHandle, tone, type Which } from "./Papers.tsx";
import { around, type Sheets, useSheets } from "./sheets.ts";
import { areApart, asText, blanksAsOne, countsOf, countsSaid, leftOut, listed, type Listed, numberOf, numbersSaid, pageOf, type Sort } from "./told.ts";
import { pairsOf } from "./together.ts";
import { silentOf, spotsOf } from "./work.ts";

const NONE: ReadonlySet<string> = new Set();
const NOWHERE: Compared["comparison"]["over"] = [];
const ZOOM = { least: 0.5, most: 4, step: 1.25 };
/** So many doubtful ones are shown without being asked for. */
const FEW = 3;
/** What the bar at the lower edge of the papers covers. */
const BAR = 64;

const plus = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => new Set([...set, id]);

export function ResultView({ done, busy, onSwap, onBack }: { done: Compared; busy: boolean; onSwap: () => void; onBack: () => void }) {
  const { t, fmt, locale } = useI18n();
  const toast = useToast();
  const errorText = useErrorText();
  const { a, b, papers, comparison } = done;
  const { changes } = comparison;
  const narrow = useMediaQuery("(max-width: 900px)");
  const sheets = { a: useSheets(a.bytes), b: useSheets(b.bytes) };
  const [judged, setJudged] = useState({ same: NONE, real: NONE });
  const [sort, setSort] = useState<Sort | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [one, setOne] = useState<Which>("b");
  const [listOpen, setListOpen] = useState(false);
  const [anyway, setAnyway] = useState(false);
  const [making, setMaking] = useState(false);
  /** On this paper the other one is shown while somebody holds the key, the button or the paper itself. */
  const [held, setHeld] = useState<Which | null>(null);
  const desk = useRef<PapersHandle>(null);

  // Other papers, or the same two the other way round: what was looked at before says nothing about them.
  const [of, setOf] = useState(comparison);
  if (of !== comparison) {
    setOf(comparison);
    setJudged({ same: NONE, real: NONE });
    setSort(null);
    setChosen(null);
    setAnyway(false);
  }

  const apart = !anyway && areApart(comparison);
  const list = useMemo(() => listed(apart ? [] : changes, judged), [apart, changes, judged]);
  const counts = useMemo(() => countsOf(list.sure), [list]);
  const wanted = sort && counts.has(sort) ? sort : null;
  /** The number of a difference stays the same whatever is filtered out. */
  const marks = useMemo((): Mark[] => {
    const all = [...list.sure, ...list.doubtful].map((change, i) => ({ change, n: i + 1 }));
    return wanted ? all.filter((m) => m.change.of === wanted) : all;
  }, [list, wanted]);
  /** Clauses that only got another number: nobody goes through them one by one, but they can be looked at. */
  const quiet = useMemo((): Mark[] => (wanted ? [] : list.numbers.map((change) => ({ change, n: null }))), [list, wanted]);
  const onPaper = useMemo(() => [...marks, ...quiet], [marks, quiet]);
  const pairs = useMemo(() => pairsOf(papers.a.pages, papers.b.pages, changes), [papers, changes]);
  const at = marks.findIndex((m) => m.change.id === chosen);

  const go = useCallback(
    (id: string, calm = false) => {
      setChosen(id);
      const change = changes.find((c) => c.id === id);
      if (!change) return;
      // On a phone the paper is shown that has something there.
      setOne((old) => (!change[old].text ? (old === "a" ? "b" : "a") : old));
      desk.current?.show(change, calm);
    },
    [changes],
  );
  const step = useCallback(
    (by: 1 | -1) => {
      const next = marks[at < 0 ? (by > 0 ? 0 : marks.length - 1) : (at + by + marks.length) % marks.length];
      if (next) go(next.change.id);
    },
    [marks, at, go],
  );
  const over = apart ? NOWHERE : comparison.over;
  /** Where the other paper appears: in the place of the later one, or of the only one there is room for. */
  const here: Which = narrow ? one : "b";
  const keysNow = useRef({ step, hold: () => {} });
  keysNow.current = { step, hold: () => over.length && setHeld(here) };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!["ArrowDown", "ArrowUp", " "].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog, [role=menu], [role=radiogroup], [contenteditable]")) return;
      if (e.key === " ") {
        // Another button takes the space bar for itself.
        if (e.target instanceof Element && e.target.closest("button:not(.cmp-hold), a, [role=button]")) return;
        e.preventDefault();
        if (!e.repeat) keysNow.current.hold();
        return;
      }
      e.preventDefault();
      keysNow.current.step(e.key === "ArrowDown" ? 1 : -1);
    };
    const letGo = (e: Event) => {
      if (e.type === "blur" || (e as KeyboardEvent).key === " ") setHeld(null);
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("keyup", letGo);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("keyup", letGo);
      window.removeEventListener("blur", letGo);
    };
  }, []);

  /** "The same" takes one off the list; the next one stands ready. */
  const judge = (id: string, as: "same" | "real") => {
    setJudged((old) => ({ ...old, [as]: plus(old[as], id) }));
    if (as === "same" && chosen === id) setChosen(null);
  };

  /** Two versions of one document have one name: then it is the number that tells them apart. */
  const own = a.documentId !== undefined && a.documentId === b.documentId ? a.documentId : null;
  const nameOf = (s: Compared["a"]) => (own && s.version ? `${t("doc.versionN", { n: s.version })}${t("compare.sep")}${s.name}` : s.name);
  const names = { a: nameOf(a), b: nameOf(b) };
  const notes = leftOut(papers, t, fmt.list);
  const copy = async () => {
    try {
      await copyText(asText({ names, list, data: done.data, notes, t, join: fmt.list }));
      toast.show({ message: t("compare.copied"), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  const report = async () => {
    if (!sheets.a || !sheets.b) return;
    setMaking(true);
    try {
      const { reportOf } = await import("./report.ts");
      const bytes = await reportOf({ names, papers, sheets: { a: sheets.a, b: sheets.b }, list, summary: countsSaid(list.sure, t, fmt.list), numbers: numbersSaid(list.numbers, t, fmt.list), data: done.data, notes, t, locale, day: fmt.date(new Date()) });
      downloadBytes(bytes, safeFileName(t("compare.report.file", { name: b.name })));
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setMaking(false);
    }
  };

  const now = onPaper.find((m) => m.change.id === chosen);
  const strangers = apart ? <Strangers alike={comparison.alike} onBack={onBack} onAnyway={() => setAnyway(true)} /> : null;
  const found = (
    <Found
      done={done}
      list={list}
      apart={apart}
      sort={wanted}
      onSort={setSort}
      marks={marks}
      quiet={quiet}
      chosen={chosen}
      cleared={judged.same.size}
      sheets={sheets}
      notes={notes}
      strangers={strangers}
      onChoose={(id) => {
        setListOpen(false);
        go(id);
      }}
      onJudge={judge}
    />
  );
  const arrows = (
    <>
      <Button size="sm" variant="ghost" iconOnly icon="chevronUp" disabled={!marks.length} onClick={() => step(-1)}>
        {t("compare.previous")}
      </Button>
      <span className="cmp-bar__at" aria-live="polite">
        {t("compare.at", { n: at < 0 ? "–" : at + 1, total: marks.length })}
      </span>
      <Button size="sm" variant="ghost" iconOnly icon="chevronDown" disabled={!marks.length} onClick={() => step(1)}>
        {t("compare.next")}
      </Button>
    </>
  );
  const letGo = () => setHeld(null);
  const hold = over.length ? (
    <Button
      className="cmp-hold"
      size="sm"
      variant="ghost"
      icon="eye"
      aria-pressed={held !== null}
      title={t("compare.hold.hint")}
      onPointerDown={(e) => {
        if (e.button) return;
        // (letting go counts wherever the pointer is by then)
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setHeld(here);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onContextMenu={(e) => e.preventDefault()}
    >
      {t("compare.hold")}
    </Button>
  ) : null;
  /** What stands on this side at the moment. */
  const shown = (which: Which): Which => (held === which ? (which === "a" ? "b" : "a") : which);
  const zoomTo = (z: number) => setZoom(Math.min(ZOOM.most, Math.max(ZOOM.least, z)));
  return (
    <div className="page page--compare" data-hue="violet">
      <PageHeader
        title={t("tools.compare.title")}
        back={own ? { to: paths.doc(own), label: b.name } : { to: paths.tools, label: t("nav.tools") }}
        actions={[
          // (where they are two different papers it is the main button below)
          ...(apart ? [] : [{ id: "other", label: t("compare.apart.change"), icon: "upload" as const, variant: "ghost" as const, onSelect: onBack }]),
          ...(list.sure.length + list.doubtful.length + list.numbers.length ? [{ id: "copy", label: t("compare.copy"), icon: "copy" as const, onSelect: () => void copy() }] : []),
          ...(apart ? [] : [{ id: "report", label: t("compare.report"), icon: "download" as const, variant: "primary" as const, loading: making, onSelect: () => void report() }]),
        ]}
      />
      {narrow ? null : <aside className="cmp-side-list">{found}</aside>}
      <div className={cx("cmp-desk", busy && "cmp-desk--busy")}>
        {narrow ? (
          <div className="cmp-switch">
            <SegmentedControl
              size="sm"
              label={t("compare.version")}
              value={shown(one)}
              onChange={setOne}
              options={[
                { value: "a", label: t("compare.before") },
                { value: "b", label: t("compare.after") },
              ]}
            />
            <span className="cmp-switch__name">{names[shown(one)]}</span>
            <Button size="sm" variant="ghost" iconOnly icon="sort" onClick={onSwap}>
              {t("compare.swap")}
            </Button>
          </div>
        ) : (
          <header className="cmp-heads">
            <Head side="a" which={shown("a")} names={names} />
            <Button className="cmp-swap cmp-swap--small" size="sm" variant="secondary" iconOnly icon="sort" onClick={onSwap}>
              {t("compare.swap")}
            </Button>
            <Head side="b" which={shown("b")} names={names} />
          </header>
        )}
        {sheets.a && sheets.b ? (
          <Papers
            ref={desk}
            a={{ name: names.a, sheets: sheets.a, sizes: papers.a.sizes }}
            b={{ name: names.b, sheets: sheets.b, sizes: papers.b.sizes }}
            pairs={pairs}
            over={over}
            held={held}
            onHold={setHeld}
            marks={onPaper}
            chosen={chosen}
            onChoose={go}
            only={narrow ? one : null}
            zoom={zoom}
            onZoom={zoomTo}
            below={narrow ? 0 : BAR}
          />
        ) : (
          <div className="cmp-papers" />
        )}
        {narrow && apart ? (
          <div className="cmp-dock" role="status">
            <Verdict list={list} apart brief />
            {strangers}
          </div>
        ) : narrow ? (
          <div className="cmp-dock">
            <button type="button" className="cmp-dock__now" onClick={() => setListOpen(true)}>
              {!now ? <Verdict list={list} apart={apart} brief /> : now.n === null ? <NumberRow change={now.change} /> : <Row mark={now} brief />}
            </button>
            <div className="cmp-dock__bar">
              <Button size="sm" variant="secondary" icon="list" onClick={() => setListOpen(true)}>
                {t("compare.showList")}
              </Button>
              {hold}
              {marks.length ? <span className="cmp-dock__go">{arrows}</span> : null}
            </div>
          </div>
        ) : (
          <div className="cmp-bar" role="toolbar" aria-label={t("compare.list")}>
            {marks.length ? (
              <>
                {arrows}
                <span className="cmp-bar__line" aria-hidden="true" />
              </>
            ) : null}
            <Button size="sm" variant="ghost" iconOnly icon="zoomOut" disabled={zoom <= ZOOM.least} onClick={() => zoomTo(zoom / ZOOM.step)}>
              {t("compare.zoomOut")}
            </Button>
            <button type="button" className="cmp-bar__zoom" onClick={() => setZoom(1)}>
              {fmt.number(zoom, { style: "percent" })}
            </button>
            <Button size="sm" variant="ghost" iconOnly icon="zoomIn" disabled={zoom >= ZOOM.most} onClick={() => zoomTo(zoom * ZOOM.step)}>
              {t("compare.zoomIn")}
            </Button>
            {hold ? (
              <>
                <span className="cmp-bar__line" aria-hidden="true" />
                {hold}
              </>
            ) : null}
          </div>
        )}
      </div>
      {narrow ? (
        <BottomSheet open={listOpen} onClose={() => setListOpen(false)} title={t("compare.list")} closeLabel={t("shell.close")}>
          {found}
        </BottomSheet>
      ) : null}
    </div>
  );
}

/** `side`: where it stands. `which`: what is shown there. */
function Head({ side, which, names }: { side: Which; which: Which; names: { a: string; b: string } }) {
  const { t } = useI18n();
  return (
    <div className={`cmp-head cmp-head--${side}`}>
      <span className={`cmp-side cmp-side--${which}`}>{t(which === "a" ? "compare.before" : "compare.after")}</span>
      <span className="cmp-head__name" title={names[which]}>
        {names[which]}
      </span>
    </div>
  );
}

/** The answer in large letters. */
function Verdict({ list, apart, brief = false }: { list: Listed; apart: boolean; brief?: boolean }) {
  const { t, fmt } = useI18n();
  const { sure, doubtful, numbers } = list;
  const none = !apart && !sure.length;
  /** What else there is to see, where the list is not in sight. */
  const more = !brief ? null : doubtful.length ? t("compare.doubt", { count: doubtful.length }) : numbers.length ? t("compare.numbers", { count: numbers.length }) : null;
  const title = apart ? t("compare.apart") : !none ? t("compare.found", { count: sure.length }) : doubtful.length ? t("compare.none.sure") : t("compare.none");
  const icon = apart ? "warning" : none ? "success" : null;
  return (
    <span className={cx("cmp-verdict", none && "cmp-verdict--none", apart && "cmp-verdict--apart", brief && "cmp-verdict--brief")}>
      {icon ? <Icon name={icon} size={brief ? 20 : 26} /> : null}
      <span className="cmp-verdict__text">
        <span className="cmp-verdict__title">{title}</span>
        {!none && !apart ? <span className="cmp-verdict__counts">{countsSaid(sure, t, fmt.list)}</span> : more ? <span className="cmp-verdict__counts">{more}</span> : null}
      </span>
    </span>
  );
}

/** Rather the wrong file than another version: said before a hundred differences are listed. */
function Strangers({ alike, onBack, onAnyway }: { alike: number; onBack: () => void; onAnyway: () => void }) {
  const { t, fmt } = useI18n();
  return (
    <>
      <p className="cmp-found__body">{t("compare.apart.body", { percent: fmt.number(Math.max(0, alike), { style: "percent" }) })}</p>
      <div className="cmp-found__actions">
        <Button variant="primary" onClick={onBack}>
          {t("compare.apart.change")}
        </Button>
        <Button variant="ghost" onClick={onAnyway}>
          {t("compare.apart.show")}
        </Button>
      </div>
    </>
  );
}

/** Everything beside the papers: the answer, the list, the doubtful ones, the numbers of clauses, and what was not looked at. */
function Found({
  done,
  list,
  apart,
  sort,
  onSort,
  marks,
  quiet,
  chosen,
  cleared,
  sheets,
  notes,
  strangers,
  onChoose,
  onJudge,
}: {
  done: Compared;
  list: Listed;
  apart: boolean;
  sort: Sort | null;
  onSort: (sort: Sort | null) => void;
  marks: readonly Mark[];
  /** Only the number of a clause. */
  quiet: readonly Mark[];
  chosen: string | null;
  cleared: number;
  sheets: { a: Sheets | null; b: Sheets | null };
  /** What was not compared. */
  notes: readonly string[];
  /** What to do when they are two different papers. */
  strangers: ReactNode;
  onChoose: (id: string) => void;
  onJudge: (id: string, as: "same" | "real") => void;
}) {
  const { t } = useI18n();
  const { papers, comparison } = done;
  const counts = countsOf(list.sure);
  const doubtful = new Set(list.doubtful.map((c) => c.id));
  const sure = marks.filter((m) => !doubtful.has(m.change.id));
  const open = marks.filter((m) => doubtful.has(m.change.id));
  // A few stand open: a glance decides. Many of them (a poor photo) would bury what is certain; whoever comes to one with the arrows sees them.
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  const shown = unfolded ?? (open.length <= FEW || !sure.length);
  const inside = chosen !== null && doubtful.has(chosen);
  useEffect(() => {
    if (inside) setUnfolded(true);
  }, [inside, chosen]);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const isNumber = quiet.some((m) => m.change.id === chosen);
  useEffect(() => {
    if (isNumber) setNumbersOpen(true);
  }, [isNumber, chosen]);
  return (
    <div className="cmp-found">
      <div className="cmp-found__head" role="status">
        <Verdict list={list} apart={apart} />
        {strangers}
        {!strangers && !list.sure.length && !list.doubtful.length ? (
          <p className="cmp-found__body">{t(list.numbers.length ? "compare.none.numbers" : "compare.none.body", { words: comparison.words.b, a: papers.a.pages.length - silentOf(papers.a).length, b: papers.b.pages.length - silentOf(papers.b).length })}</p>
        ) : null}
        {counts.size > 1 ? (
          <div className="cmp-found__filter" role="group" aria-label={t("compare.filter")}>
            {[...counts].map(([s, count]) => (
              <FilterChip key={s} selected={sort === s} count={count} onChange={(on) => onSort(on ? s : null)}>
                {t(`compare.of.${s}`)}
              </FilterChip>
            ))}
          </div>
        ) : null}
      </div>
      {sure.length ? (
        <ol className="cmp-list" aria-label={t("compare.list")}>
          {sure.map((m) => (
            <Line key={m.change.id} mark={m} on={m.change.id === chosen} onChoose={onChoose} />
          ))}
        </ol>
      ) : null}
      {open.length ? (
        <Group id="cmp-doubts" title={t("compare.doubt", { count: open.length })} body={t("compare.doubt.body")} open={shown} onOpen={setUnfolded}>
          <ol className="cmp-doubts__list">
            {open.map((m) => (
              <Doubt key={m.change.id} mark={m} on={m.change.id === chosen} sheets={sheets} done={done} onChoose={onChoose} onJudge={onJudge} />
            ))}
          </ol>
        </Group>
      ) : null}
      {quiet.length ? (
        <Group id="cmp-numbers" title={t("compare.numbers", { count: quiet.length })} body={t("compare.numbers.body")} open={numbersOpen} onOpen={setNumbersOpen}>
          <ol className="cmp-numbers">
            {quiet.map(({ change }) => (
              <NumberLine key={change.id} change={change} on={change.id === chosen} onChoose={onChoose} />
            ))}
          </ol>
        </Group>
      ) : null}
      {done.data.length ? (
        <section className="cmp-data" aria-labelledby="cmp-data">
          <h2 id="cmp-data" className="cmp-data__title">
            {t("compare.data")}
          </h2>
          <dl>
            {done.data.map((d) => (
              <div key={d.key}>
                <dt>{d.label}</dt>
                <dd className="cmp-said">
                  {d.a ? <del>{d.a}</del> : <span className="cmp-said__around">{t("compare.data.none")}</span>}
                  <span className="cmp-said__to" aria-hidden="true">
                    →
                  </span>
                  {d.b ? <ins>{d.b}</ins> : <span className="cmp-said__around">{t("compare.data.none")}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <footer className="cmp-found__foot">
        {[...(cleared ? [t("compare.doubt.cleared", { count: cleared })] : []), ...notes].map((note) => (
          <p key={note} className="cmp-note">
            <Icon name="info" size={16} /> <span>{note}</span>
          </p>
        ))}
      </footer>
    </div>
  );
}

/** What is no plain difference lies in a tray of its own, below the list. */
function Group({ id, title, body, open, onOpen, children }: { id: string; title: string; body: string; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  return (
    <section className="cmp-group" aria-labelledby={id}>
      <h2 id={id} className="cmp-group__title">
        <button type="button" aria-expanded={open} onClick={() => onOpen(!open)}>
          <span>{title}</span>
          <Icon name="chevronDown" size={18} />
        </button>
      </h2>
      {open ? (
        <>
          <p className="cmp-group__body">{body}</p>
          {children}
        </>
      ) : null}
    </section>
  );
}

/** A long piece is cut where the eye has enough of it. */
const few = (s: string, most: number, from: "start" | "end"): string => {
  const line = blanksAsOne(s);
  const letters = [...line];
  if (letters.length <= most) return line;
  return from === "end" ? `…${letters.slice(-most).join("")}` : `${letters.slice(0, most).join("")}…`;
};

/** So many letters, old and new, fit in a line of the narrowest list. */
const PAIR = 14;

/** The words before and after, in the sentence they stand in. */
function Said({ change, whole }: { change: Change; whole: boolean }) {
  const { a, b, kind } = change;
  const side: ChangeSide = kind === "removed" ? a : b;
  const most = whole ? 600 : 90;
  const old = few(a.text, most, "start");
  const now = few(b.text, most, "start");
  return (
    <span className="cmp-said">
      <span className="cmp-said__around">{few(side.before, 16, "end")}</span>
      {/* 二 → 三 is read at one glance: no line ends in the middle of it. */}
      <span className={cx(kind === "changed" && old.length + now.length <= PAIR && "cmp-said__pair")}>
        {a.text && kind !== "moved" ? <del>{old}</del> : null}
        {kind === "changed" ? (
          <span className="cmp-said__to" aria-hidden="true">
            →
          </span>
        ) : null}
        {b.text ? kind === "moved" ? <span className="moved">{now}</span> : <ins>{now}</ins> : null}
      </span>
      <span className="cmp-said__around">{few(side.after, 16, "start")}</span>
    </span>
  );
}

function Row({ mark: { change, n }, on = false, brief = false }: { mark: Mark; on?: boolean; brief?: boolean }) {
  const { t } = useI18n();
  const { a, b } = pageOf(change);
  return (
    <>
      <span className={cx("cmp-n", tone(change))} aria-hidden="true">
        {n}
      </span>
      <span className="cmp-row__text">
        <span className="cmp-row__facts">
          {t(`compare.kind.${change.kind}`)}
          {t("compare.sep")}
          {t(`compare.of.${change.of}`)}
          {t("compare.sep")}
          {a === b || change.kind !== "moved" ? t("compare.onPage", { page: change.kind === "removed" ? a : b }) : t("compare.onPages", { a, b })}
        </span>
        <Said change={change} whole={on && !brief} />
      </span>
    </>
  );
}

function Line({ mark, on, onChoose }: { mark: Mark; on: boolean; onChoose: (id: string) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  // Going through them with the keys: the list goes along.
  useEffect(() => {
    if (on) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [on]);
  return (
    <li ref={ref}>
      <button type="button" className={cx("cmp-row", on && "cmp-row--on")} aria-current={on || undefined} onClick={() => onChoose(mark.change.id)}>
        <Row mark={mark} on={on} />
      </button>
    </li>
  );
}

/** 第七條 → 第六條, and how the clause begins. */
function NumberRow({ change }: { change: Change }) {
  const { t } = useI18n();
  const { old, now, text } = numberOf(change);
  return (
    <span className="cmp-number">
      <span className="cmp-number__said">
        {old} → {now}
      </span>
      <span className="cmp-number__page">{t("compare.onPage", { page: pageOf(change).b })}</span>
      {text ? <span className="cmp-number__text">{text}</span> : null}
    </span>
  );
}

function NumberLine({ change, on, onChoose }: { change: Change; on: boolean; onChoose: (id: string) => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [on]);
  return (
    <li ref={ref}>
      <button type="button" className={cx("cmp-numbers__row", on && "cmp-numbers__row--on")} aria-current={on || undefined} onClick={() => onChoose(change.id)}>
        <NumberRow change={change} />
      </button>
    </li>
  );
}

function Doubt({
  mark,
  on,
  sheets,
  done,
  onChoose,
  onJudge,
}: {
  mark: Mark;
  on: boolean;
  sheets: { a: Sheets | null; b: Sheets | null };
  done: Compared;
  onChoose: (id: string) => void;
  onJudge: (id: string, as: "same" | "real") => void;
}) {
  const { t } = useI18n();
  const { change } = mark;
  const ref = useRef<HTMLLIElement>(null);
  const spots = useMemo(() => spotsOf(change, done.papers), [change, done]);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [on]);
  return (
    <li ref={ref} className={cx("cmp-doubt", on && "cmp-doubt--on")}>
      <button type="button" className="cmp-doubt__open" aria-current={on || undefined} onClick={() => onChoose(change.id)}>
        <span className={cx("cmp-n", tone(change))} aria-hidden="true">
          {mark.n}
        </span>
        <Said change={change} whole={on} />
      </button>
      {(["a", "b"] as const).map((which) => (
        <Piece key={which} which={which} side={change[which]} sheets={sheets[which]} spots={spots} />
      ))}
      <div className="cmp-doubt__answer">
        <Button size="sm" variant="secondary" icon="check" onClick={() => onJudge(change.id, "same")}>
          {t("compare.doubt.same")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onJudge(change.id, "real")}>
          {t("compare.doubt.real")}
        </Button>
      </div>
    </li>
  );
}

/** Of the enlarged piece of a page. */
const PIECE = { height: 52, line: 22 };

/** The place on the paper, enlarged. It is drawn when it comes near. */
function Piece({ which, side, sheets, spots }: { which: Which; side: ChangeSide; sheets: Sheets | null; spots: ReturnType<typeof spotsOf> }) {
  const { t } = useI18n();
  const host = useRef<HTMLSpanElement>(null);
  const [mark, setMark] = useState<{ left: string; width: string; top: string; height: string } | null>(null);
  const place = side.places[0];
  useEffect(() => {
    const el = host.current;
    if (!el || !place || !sheets) return;
    let off = false;
    const draw = async () => {
      const width = el.clientWidth;
      if (!width) return;
      const box = around(spots, { width, height: PIECE.height }, PIECE.line)[which];
      if (!box) return;
      const canvas = await sheets.piece(place.page, box, width * Math.min(2, devicePixelRatio || 1));
      if (off) return;
      el.replaceChildren(canvas);
      const share = (n: number, k: 0 | 1) => `${(((n - box[k]) / (box[k + 2]! - box[k]!)) * 100).toFixed(2)}%`;
      setMark({ left: share(place.box[0], 0), top: share(place.box[1], 1), width: `calc(${share(place.box[2], 0)} - ${share(place.box[0], 0)})`, height: `calc(${share(place.box[3], 1)} - ${share(place.box[1], 1)})` });
    };
    const leave = watchNear(el, 200, (near) => {
      if (!near) return;
      leave();
      draw().catch(() => undefined);
    });
    return () => {
      off = true;
      leave();
    };
  }, [place, spots, sheets, which]);
  const label = t(which === "a" ? "compare.before" : "compare.after");
  return (
    <span className="cmp-piece">
      <span className="cmp-piece__side">{label}</span>
      <span className="cmp-piece__paper">
        <span ref={host} className="cmp-piece__host" role="img" aria-label={`${label}: ${side.text}`} />
        {mark ? <span className="cmp-piece__mark" style={mark} /> : null}
      </span>
    </span>
  );
}
