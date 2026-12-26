/**
 * P 圖檢測: the page with numbered places, a verdict that promises nothing, and for each place what was
 * seen there and why it may be harmless. Nothing found is no seal of approval, and doesn't look like one.
 */
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { Box } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import { Banner, Button, Icon, ProgressBar, Spinner, type IconName } from "@freedomscan/ui";
import { useI18n, type I18nValue } from "../../i18n/index.tsx";
import { blobToBytes, canvasToBlob } from "../../lib/codec.ts";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { pageDpi } from "../../lib/scan/helpers.ts";
import { Bench, PanelActions, StagePager } from "./bench.tsx";
import { Board, CanvasView, glide, ZoomButtons } from "./board.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useToolRunner, type PdfSource } from "./common.tsx";
import { pageSources } from "./pagePictures.ts";
import { TamperDesk, type Cuts } from "./tamper.ts";
import { markedPage } from "./tamperOut.ts";
import { notesOf, numbered, type FileNote, type Spot, type Why } from "./tamperReport.ts";
import "./pictures.css";

interface Picked {
  sources: PdfSource[];
  photos: File[];
}
type T = I18nValue["t"];

export function TamperTool() {
  const { t } = useI18n();
  const [picked, setPicked] = useState<Picked | null>(null);
  return (
    <ToolLayout id="tamper">
      {picked ? <TamperBench picked={picked} onChange={() => setPicked(null)} /> : <PdfPicker photos="untouched" hint={t("tools.tamper.dropHint")} onPick={(sources, photos) => setPicked({ sources, photos })} />}
    </ToolLayout>
  );
}

const reason = (t: T, why: Why): string => t(`tools.tamper.why.${why}`);
/** "12,000 → 92,000"; one side alone when there was nothing, or nothing is left. */
const wordsOf = (s: Spot): string => (s.before && s.after ? `${s.before} → ${s.after}` : (s.before ?? s.after ?? ""));

/** Long side of the page on the marked copy. */
const MARKED_SIDE = 2600;

function TamperBench({ picked, onChange }: { picked: Picked; onChange: () => void }) {
  const { t, fmt } = useI18n();
  const desk = useMemo(() => new TamperDesk(pageSources(picked.sources, picked.photos)), [picked]);
  const { pages, at, canvas, drawn, failed, working, reading, stopped } = useSyncExternalStore(desk.subscribe, desk.get);
  const reports = useMemo(() => pages.map((p) => p.report), [pages]);
  const spots = useMemo(() => numbered(reports), [reports]);
  const notes = useMemo(() => notesOf(reports), [reports]);
  const [picking, setPicking] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [heat, setHeat] = useState(false);
  const { run, busy, error } = useToolRunner();
  const bench = useRef<HTMLDivElement>(null);
  const name = picked.sources[0]?.name ?? baseName(picked.photos[0]!.name);

  useEffect(() => {
    desk.show(0);
    desk.start();
    return () => desk.close();
  }, [desk]);

  const total = pages.length;
  const done = pages.filter((p) => p.report || p.failed).length;
  const missing = pages.filter((p) => p.failed).length;
  const waiting = working !== null;
  /** The first one is open by itself; 0: people closed them all. */
  const chosen = picking ?? spots[0]?.n ?? 0;
  const spot = spots.find((s) => s.n === chosen);
  const here = spots.filter((s) => s.page === drawn);
  const hot = pages[drawn]?.heat ?? null;

  /** `from`: where it was picked; the other side is brought into view. */
  const choose = (n: number, from: "page" | "list") => {
    setPicking(n);
    const to = spots.find((s) => s.n === n);
    if (!to) return;
    if (to.page !== at) desk.show(to.page);
    // After the card has opened.
    requestAnimationFrame(() => {
      const el = bench.current;
      const beside = (el?.querySelector(".tool-panel")?.getBoundingClientRect().right ?? 0) <= (el?.querySelector(".tool-stage")?.getBoundingClientRect().left ?? 0);
      if (from === "page") el?.querySelector(`[data-find="${n}"]`)?.scrollIntoView({ block: "nearest", behavior: glide() });
      else if (beside) el?.querySelector(`[data-spot="${n}"]`)?.scrollIntoView({ block: "nearest", behavior: glide() });
    });
  };
  const turnTo = (page: number) => {
    desk.show(page);
    const first = spots.find((s) => s.page === page);
    if (first && spot?.page !== page) setPicking(first.n);
  };

  const strong = spots.filter((s) => s.strong).length;
  /** Why nothing found says even less than usual; the list below need not repeat it. */
  const blind = spots.length ? null : (notes.find((n) => n.code === "scanned") ?? notes.find((n) => n.code === "traces_lost") ?? null);
  const told = notes.filter((n) => n !== blind);
  const title = spots.length ? t(strong ? "tools.tamper.likely" : "tools.tamper.look", { count: strong || spots.length }) : t("tools.tamper.none");
  const marked = [...new Set(spots.map((s) => s.page))];
  const download = () =>
    void run(async () => {
      const file = `${name} (${t("tools.tamper.suffix")})`;
      const out: JpegPage[] = [];
      for (const page of marked) {
        const mine = spots.filter((s) => s.page === page);
        const c = markedPage(await desk.picture(page, MARKED_SIDE), mine, {
          title,
          rows: [
            ...mine.map((s) => ({ n: s.n, strong: s.strong, text: fmt.list(s.why.map((w) => reason(t, w))), ...(wordsOf(s) ? { more: wordsOf(s) } : {}) })),
            ...(out.length === 0 && notes.length ? [{ text: t("tools.tamper.file"), more: fmt.list(notes.map((n) => noteOf(n, t, fmt).title)) }] : []),
          ],
          foot: [t("tools.tamper.foundNote"), t("tools.tamper.foot", { app: t("app.name"), date: fmt.date(new Date()) })],
        });
        out.push({ bytes: await blobToBytes(await canvasToBlob(c, "image/jpeg", 0.9)), width: c.width, height: c.height, dpi: pageDpi(c.width, c.height) });
      }
      if (out.length === 1) downloadBytes(out[0]!.bytes, `${file}.jpg`, "image/jpeg");
      else downloadBytes(jpegPagesToPdf(out, name), `${file}.pdf`, "application/pdf");
    });

  return (
    <div ref={bench}>
      <Bench
        id="tamper"
        source={{ name, pages: total }}
        onChange={onChange}
        busy={waiting}
        stage={
          <div className="exam-stage">
            {spots.length ? (
              <button type="button" className="stage-verdict" data-hue={strong ? "coral" : "amber"} onClick={() => bench.current?.querySelector(".verdict")?.scrollIntoView({ block: "start", behavior: glide() })}>
                <Icon name={strong ? "warning" : "search"} size={18} /> {title}
              </button>
            ) : null}
            {failed ? (
              <p className="board board--failed">
                <Icon name="warning" size={28} />
                {t("tools.erase.failed")}
              </p>
            ) : canvas ? (
              <Board width={canvas.width} height={canvas.height} zoom={zoom} onZoom={setZoom} look={spot && spot.page === drawn ? spot.box : null}>
                <CanvasView canvas={canvas} label={t("tools.tamper.page", { page: drawn + 1 })} />
                {heat && hot ? <img className="board__heat" src={hot.url} alt="" style={over(hot.box)} /> : null}
                {here.map((s) => (
                  <Frame key={s.n} spot={s} on={s.n === chosen} quiet={spot?.page === drawn && s.n !== chosen} bare={heat && !!hot} onChoose={() => choose(s.n, "page")} />
                ))}
                {working === drawn ? <span className="board__light" /> : null}
              </Board>
            ) : (
              <p className="board board--opening" role="status">
                <Spinner size={18} /> {t("tools.erase.opening")}
              </p>
            )}
            <div className="exam-bar">
              <div className="exam-bar__row">
                <ZoomButtons zoom={zoom} onZoom={setZoom} />
                {hot ? (
                  <Button size="sm" variant={heat ? "secondary" : "ghost"} icon={heat ? "eyeOff" : "eye"} aria-pressed={heat} onClick={() => setHeat(!heat)}>
                    {t("tools.tamper.heat")}
                  </Button>
                ) : null}
                <StagePager page={at + 1} pages={total} onPage={(n) => turnTo(n - 1)} />
              </div>
            </div>
          </div>
        }
      >
        <section className="verdict" aria-live="polite">
          {missing === total ? (
            <Verdict icon="warning" hue="coral" title={t("tools.tamper.failed", { count: missing })} />
          ) : waiting && !spots.length ? (
            <Verdict icon="search" hue="cobalt" title={total > 1 ? t("tools.tamper.busyOf", { page: working + 1, total }) : t("tools.tamper.busy")} />
          ) : spots.length ? (
            <Verdict icon={strong ? "warning" : "search"} hue={strong ? "coral" : "amber"} title={title}>
              {strong && spots.length > strong ? <p>{t("tools.tamper.more", { count: spots.length - strong })}</p> : null}
              <p>{t("tools.tamper.foundNote")}</p>
            </Verdict>
          ) : (
            <Verdict icon="search" hue="ink" title={title}>
              <p>{t(blind?.code === "scanned" ? "tools.tamper.scannedNote" : blind ? "tools.tamper.lostNote" : "tools.tamper.noneNote")}</p>
            </Verdict>
          )}
          {waiting ? (
            <div className={`verdict__progress${spots.length ? "" : " verdict__progress--bare"}`}>
              <ProgressBar label={total > 1 && spots.length ? t("tools.tamper.busyOf", { page: working + 1, total }) : t("tools.tamper.busy")} {...(total > 1 ? { value: ((done || reading * 0.9) / total) * 100 } : {})} />
              {total > 1 ? (
                <Button size="sm" variant="text" onClick={() => desk.stop()}>
                  {t("tools.tamper.stop")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {stopped && done < total ? (
            <div className="verdict__more">
              <p>{t("tools.tamper.stopped", { done, total })}</p>
              <Button size="sm" variant="secondary" onClick={() => desk.start()}>
                {t("tools.tamper.rest")}
              </Button>
            </div>
          ) : null}
        </section>
        {missing && missing < total && !waiting ? <Banner tone="warning" title={t("tools.tamper.failed", { count: missing })} action={{ label: t("shell.retry"), onClick: () => desk.start() }} /> : null}

        {spots.length ? (
          <ol className="finds" aria-label={t("tools.tamper.places")}>
            {spots.map((s, i) => (
              <Fragment key={s.n}>
                {total > 1 && s.page !== spots[i - 1]?.page ? <li className="finds__page">{t("tools.pages.pageLabel", { n: s.page + 1 })}</li> : null}
                <Find spot={s} cuts={pages[s.page]?.cuts[s.sign]} on={s.n === chosen} onChoose={() => (s.n === chosen ? setPicking(0) : choose(s.n, "list"))} />
              </Fragment>
            ))}
          </ol>
        ) : null}

        {told.length && (spots.length || !waiting) ? <FileNotes notes={told} /> : null}
        <ToolStatus error={error} />
        {spots.length ? (
          <PanelActions>
            <Button variant="primary" icon="download" loading={busy} disabled={waiting} onClick={download}>
              {t(marked.length > 1 ? "tools.tamper.downloadPages" : "tools.tamper.download")}
            </Button>
          </PanelActions>
        ) : waiting ? null : (
          <PanelActions>
            {missing === total ? (
              <Button variant="secondary" icon="sync" onClick={() => desk.start()}>
                {t("shell.retry")}
              </Button>
            ) : (
              <Button variant="secondary" icon="search" onClick={onChange}>
                {t("tools.tamper.another")}
              </Button>
            )}
          </PanelActions>
        )}
      </Bench>
    </div>
  );
}

function Verdict({ icon, hue, title, children }: { icon: IconName; hue: HueName; title: string; children?: React.ReactNode }) {
  return (
    <div className="verdict__head">
      <span className="verdict__tile" data-hue={hue}>
        <Icon name={icon} size={24} />
      </span>
      <div className="verdict__text">
        <h2 className="verdict__title">{title}</h2>
        {children}
      </div>
    </div>
  );
}

// On the page -------------------------------------------------------------------------------------

const part = (v: number) => `${(v * 100).toFixed(3)}%`;
const over = ([x0, y0, x1, y1]: Box): CSSProperties => ({ left: part(x0), top: part(y0), width: part(x1 - x0), height: part(y1 - y0) });

/** The list says the same to people who can't see the page. */
function Frame({ spot: s, on, quiet, bare, onChoose }: { spot: Spot; on: boolean; quiet: boolean; bare: boolean; onChoose: () => void }) {
  const looks = `${s.strong ? " spot--strong" : ""}${on ? " spot--on" : ""}${quiet ? " spot--quiet" : ""}${bare ? " spot--bare" : ""}`;
  return (
    <div aria-hidden="true">
      {s.twin ? <span className={`spot spot--twin${looks}`} style={over(s.twin)} onClick={onChoose} /> : null}
      <span className={`spot${looks}`} data-spot={s.n} style={over(s.box)} onClick={onChoose} />
      <span className={`spot-n${looks}`} style={{ "--x": part(s.box[0]), "--y": part(s.box[1]) } as CSSProperties} onClick={onChoose}>
        {s.n}
      </span>
    </div>
  );
}

// In the list -------------------------------------------------------------------------------------

function Find({ spot: s, cuts, on, onChoose }: { spot: Spot; cuts: Cuts | undefined; on: boolean; onChoose: () => void }) {
  const { t } = useI18n();
  const words = wordsOf(s);
  const [first, ...others] = s.why;
  /** What stood there is known; of a number in two kinds of type it is not. */
  const was = words && s.why.some((w) => w === "covered" || w === "changed");
  // Other words on top of the old ones are not how anybody hides a name.
  const harmless = first === "covered" && s.after ? s.why[1] : first;
  return (
    <li className={`find${on ? " find--on" : ""}`} data-find={s.n}>
      <button type="button" className="find__head" aria-expanded={on} onClick={onChoose}>
        <span className={`find__n${s.strong ? " find__n--strong" : ""}`}>{s.n}</span>
        <span className="find__text">
          <span className="find__why">{first ? reason(t, first) : ""}</span>
          {!on && words ? <span className="find__words">{words}</span> : null}
        </span>
        {!on && cuts ? <img className="find__near" src={cuts.near} alt="" /> : null}
        <Icon name={on ? "chevronUp" : "chevronDown"} size={18} />
      </button>
      {on ? (
        <div className="find__more">
          {cuts ? <img className="find__wide" src={cuts.wide} alt={t("tools.tamper.spot", { n: s.n, why: first ? reason(t, first) : "" })} /> : null}
          {cuts?.twin ? <img className="find__wide" src={cuts.twin} alt={t("tools.tamper.same")} /> : null}
          {was ? (
            <dl className="find__was">
              {(["before", "after"] as const).map((side) => (
                <Fragment key={side}>
                  <dt>{t(side === "before" ? "tools.tamper.was" : "tools.tamper.is")}</dt>
                  <dd className={s[side] ? undefined : "find__nothing"}>{s[side] ?? t("tools.tamper.nothing")}</dd>
                </Fragment>
              ))}
            </dl>
          ) : null}
          {first ? <p>{t(`tools.tamper.why.${first}.d`)}</p> : null}
          {others.map((w) => (
            <p key={w}>
              <strong>{reason(t, w)}</strong>
              <br />
              {t(`tools.tamper.why.${w}.d`)}
            </p>
          ))}
          {harmless ? (
            <p className="find__but">
              <Icon name="info" size={16} />
              <span>
                <strong>{t("tools.tamper.but")}</strong>
                <br />
                {t(`tools.tamper.why.${harmless}.but`)}
              </span>
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function noteOf(n: FileNote, t: T, fmt: I18nValue["fmt"]): { icon: IconName; title: string; text?: string } {
  const day = (iso: string) => fmt.date(iso.slice(0, 10));
  switch (n.code) {
    case "editor":
      return { icon: "pen", title: t("tools.tamper.note.editor", { name: n.name }), text: t("tools.tamper.note.editor.d") };
    case "changed_later":
      return { icon: "clock", title: t("tools.tamper.note.later", { date: day(n.to) }), text: n.from ? t("tools.tamper.note.later.d", { date: day(n.from) }) : t("tools.tamper.note.later.photo") };
    case "additions":
      return { icon: "layers", title: t("tools.tamper.note.additions", { count: n.count }), text: t("tools.tamper.note.additions.d") };
    case "pages_before":
      return { icon: "pages", title: t("tools.tamper.note.pages", { count: n.count }) };
    case "resaved":
      return { icon: "image", title: t("tools.tamper.note.resaved"), text: t("tools.tamper.note.resaved.d") };
    case "traces_lost":
      return { icon: "compress", title: t("tools.tamper.note.lost"), text: t("tools.tamper.note.lost.d") };
    case "signed":
      return { icon: "stamp", title: t("tools.tamper.note.signed"), text: t("tools.tamper.note.signed.d") };
    case "scanned":
      return { icon: "scan", title: t("tools.tamper.note.scanned", { app: t("app.name") }), text: t("tools.tamper.note.scanned.d") };
  }
}

function FileNotes({ notes }: { notes: readonly FileNote[] }) {
  const { t, fmt } = useI18n();
  return (
    <section className="file-notes">
      <h3 className="scan-section__title">{t("tools.tamper.file")}</h3>
      <ul>
        {notes.map((n) => {
          const { icon, title, text } = noteOf(n, t, fmt);
          return (
            <li key={title}>
              <Icon name={icon} size={20} />
              <p>
                {title}
                {text ? <span>{text}</span> : null}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
