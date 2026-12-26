/**
 * Exam paper → blank paper (§8.6, §13.7, 試卷去手寫): everything written goes, or only the answers with
 * the red-pen marking kept. Photos and PDFs with any number of pages. The page is the result, always:
 * paper as it was / blank is one tap, and a brush takes off what is left or brings print back.
 *
 * Writing is told from print by a network that runs in this browser. Where it can't (no download, an
 * old browser) ink is judged by its colour and shape: black pen stays then, and the panel says so.
 */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { BrushStroke } from "@freedomscan/imaging";
import { Banner, Button, Checkbox, Dialog, Icon, ProgressBar, SegmentedControl, Spinner } from "@freedomscan/ui";
import { BlurNote, CornerDialog, type CornerMode } from "../../components/CornerEditor.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { baseName, downloadBytes, openBytes } from "../../lib/download.ts";
import { isFullFrame, sheetFixes } from "../../lib/scan/helpers.ts";
import { Bench, PanelActions, StagePager } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useSaveToLibrary, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { blankOf, blankPaper, removedInks, useExamPaper, type ExamChoice, type ExamPage, type InkKind } from "./exam.ts";

interface Picked {
  sources: PdfSource[];
  photos: File[];
}

export function ExamCleanTool() {
  const { t } = useI18n();
  const [picked, setPicked] = useState<Picked | null>(null);
  return (
    <ToolLayout id="exam-clean">
      {picked ? (
        <ExamBench picked={picked} onChange={() => setPicked(null)} />
      ) : (
        <PdfPicker multiple photos="untouched" label={t("tools.exam-clean.drop")} hint={t("tools.exam-clean.dropHint")} onPick={(sources, photos) => setPicked({ sources, photos })} />
      )}
    </ToolLayout>
  );
}

const INK_LABEL: Record<InkKind, MessageKey> = {
  pen: "tools.exam-clean.ink.pen",
  red: "tools.exam-clean.ink.red",
  pencil: "tools.exam-clean.ink.pencil",
  highlighter: "tools.exam-clean.ink.highlighter",
};

type Brush = BrushStroke["action"];

function ExamBench({ picked, onChange }: { picked: Picked; onChange: () => void }) {
  const { t, fmt } = useI18n();
  const name = picked.sources[0]?.name ?? baseName(picked.photos[0]!.name);
  const [choice, setChoice] = useState<ExamChoice>({ keepRed: false, keepPencil: false, blackInk: false });
  const [at, setAt] = useState(0);
  const paper = useExamPaper(picked, choice, at);
  const { pages } = paper;
  const page = pages[Math.min(at, pages.length - 1)];
  const [view, setView] = useState<"original" | "blank">("blank");
  const [brush, setBrush] = useState<Brush | null>(null);
  const [size, setSize] = useState(0.35);
  const [adding, setAdding] = useState(false);
  const [corners, setCorners] = useState<CornerMode | null>(null);
  const asked = useRef(new Set<string>());
  const { run, busy, error } = useToolRunner();
  const { save, saving } = useSaveToLibrary();

  // No outline, or an unsure one: ask, once, about the page that is looked at.
  const unsure = !!page?.seen?.needsCorners;
  useEffect(() => {
    if (!page || !unsure || asked.current.has(page.key)) return;
    asked.current.add(page.key);
    setCorners("check");
  }, [page, unsure]);

  if (!page) return null;
  const { key, seen, made } = page;
  const painting = made && view === "blank" ? brush : null;
  const failed = pages.findIndex((p) => p.failed);
  const inks = made ? removedInks(made.stats, made.width * made.height, choice) : [];
  const waiting = paper.fetching === null ? t("tools.exam-clean.working") : t("tools.exam-clean.fetching", { percent: `${Math.round(paper.fetching * 100)}%` });

  const remove = () => {
    if (pages.length === 1) return onChange();
    paper.remove(key);
    setAt(Math.min(at, pages.length - 2));
  };
  /** The paper as one PDF, made when it is wanted. */
  const finish = (use: (o: ToolOutput) => unknown) =>
    void run(async () => {
      const file = `${name} (${t("tools.exam-clean.blank")}).pdf`;
      await use({ name: file, bytes: await blankPaper(pages, name), mime: "application/pdf", pages: pages.length });
    });

  return (
    <Bench
      id="exam-clean"
      source={{ name, pages: pages.length }}
      onChange={onChange}
      busy={paper.working === key}
      stage={
        <div className="exam-stage">
          <Outline page={page} onAdjust={() => setCorners("adjust")} />
          {seen?.blurry ? <BlurNote onReplace={(f) => paper.replace(key, f)} /> : null}
          <ExamSheet
            key={key}
            page={page}
            view={view}
            working={paper.working === key}
            brush={painting}
            radius={made ? Math.round(made.width * (0.004 + size * 0.024)) : 1}
            onStroke={(s) => paper.brush(key, [...page.strokes, s])}
          />
          <div className="exam-bar">
            {painting ? (
              <div className="exam-bar__size">
                <span className="exam-bar__dot" />
                <input
                  type="range"
                  className="fs-slider__input"
                  aria-label={t("tools.exam-clean.brushSize")}
                  min={0}
                  max={1}
                  step={0.05}
                  value={size}
                  style={{ "--fs-slider-from": "0%", "--fs-slider-to": `${size * 100}%` } as CSSProperties}
                  onChange={(e) => setSize(Number(e.currentTarget.value))}
                />
                <span className="exam-bar__dot exam-bar__dot--large" />
              </div>
            ) : null}
            <div className="exam-bar__row">
              {made ? (
                <>
                  <SegmentedControl
                    size="sm"
                    label={t("tools.exam-clean.view")}
                    value={view}
                    onChange={setView}
                    options={[
                      { value: "original", label: t("tools.exam-clean.original") },
                      { value: "blank", label: t("tools.exam-clean.blank") },
                    ]}
                  />
                  <div className="exam-bar__tools">
                    {(["erase", "restore"] as const).map((b) => (
                      <Button
                        key={b}
                        size="sm"
                        variant="ghost"
                        icon={b === "erase" ? "eraser" : "brush"}
                        aria-pressed={painting === b}
                        title={t(`tools.exam-clean.${b}Hint`)}
                        onClick={() => {
                          setBrush(painting === b ? null : b);
                          setView("blank");
                        }}
                      >
                        {t(`tools.exam-clean.${b}`)}
                      </Button>
                    ))}
                    <Button size="sm" variant="ghost" icon="undo" iconOnly disabled={!page.strokes.length} onClick={() => paper.brush(key, page.strokes.slice(0, -1))}>
                      {t("act.undo")}
                    </Button>
                  </div>
                </>
              ) : page.failed ? null : (
                <span className="exam-bar__wait" role="status">
                  <Spinner size={16} /> {waiting}
                </span>
              )}
              {pages.length > 1 ? (
                <div className="exam-bar__tools">
                  <StagePager page={at + 1} pages={pages.length} onPage={(n) => setAt(n - 1)} />
                  <Button size="sm" variant="ghost" icon="trash" iconOnly onClick={remove}>
                    {t("tools.exam-clean.removePage")}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      }
    >
      <section className="scan-section">
        <SegmentedControl
          label={t("tools.exam-clean.mode")}
          value={choice.keepRed ? "answers" : "all"}
          onChange={(m) => setChoice({ ...choice, keepRed: m === "answers" })}
          options={[
            { value: "all", label: t("tools.exam-clean.all") },
            { value: "answers", label: t("tools.exam-clean.answers") },
          ]}
        />
        <p className="scan-section__note">{t(choice.keepRed ? "tools.exam-clean.answersHint" : "tools.exam-clean.allHint")}</p>
        <Checkbox label={t("tools.exam-clean.pencil")} checked={choice.keepPencil} onChange={(keepPencil) => setChoice({ ...choice, keepPencil })} />
        {page.asItWas || sheetFixes(seen?.sheet).length ? <Checkbox label={t("scan.sheet")} checked={!page.asItWas} onChange={(on) => paper.repair(key, on)} /> : null}
        {paper.network === false ? (
          <Checkbox label={t("tools.exam-clean.blackInk")} description={t("tools.exam-clean.blackInkHint")} checked={choice.blackInk} onChange={(blackInk) => setChoice({ ...choice, blackInk })} />
        ) : null}
      </section>
      {made && !page.failed ? (
        <section className="scan-section exam-removed">
          {inks.length ? (
            <>
              <p className="scan-section__note" id="exam-removed">
                {t("tools.exam-clean.removed")}
              </p>
              <ul className="fix-chips" aria-labelledby="exam-removed">
                {inks.map((ink) => (
                  <li key={ink} className="fix-chip">
                    <Icon name="check" size={12} strokeWidth={2.4} />
                    {t(INK_LABEL[ink])}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="scan-section__note">{t("tools.exam-clean.nothing")}</p>
          )}
          {page.blackLeft ? <p className="scan-section__note">{t("tools.exam-clean.blackLeft")}</p> : null}
        </section>
      ) : null}
      {failed >= 0 ? (
        <Banner tone="error" title={t("tools.exam-clean.failed", { page: failed + 1 })} action={{ label: t("shell.retry"), onClick: () => (setAt(failed), paper.retry(pages[failed]!.key)) }} />
      ) : pages.length > 1 && !paper.ready ? (
        <ProgressBar label={paper.fetching === null ? t("tools.exam-clean.working") : waiting} value={paper.done} max={pages.length} valueText={`${fmt.number(paper.done)} / ${fmt.number(pages.length)}`} />
      ) : null}
      <ToolStatus error={error} />
      <PanelActions>
        <Button variant="primary" icon="download" disabled={!paper.ready} loading={busy && !saving} onClick={() => finish((o) => downloadBytes(o.bytes, o.name))}>
          {t("tools.exam-clean.download")}
        </Button>
        <Button variant="secondary" icon="folder" disabled={!paper.ready} loading={!!saving} onClick={() => finish(save)}>
          {t("tools.common.saveToLibrary")}
        </Button>
        <Button variant="secondary" icon="print" disabled={!paper.ready} onClick={() => finish((o) => openBytes(o.bytes))}>
          {t("act.print")}
        </Button>
      </PanelActions>
      <Button variant="text" icon="plus" onClick={() => setAdding(true)}>
        {t("tools.exam-clean.addPages")}
      </Button>
      <Dialog open={adding} onClose={() => setAdding(false)} title={t("tools.exam-clean.addPages")} closeLabel={t("shell.close")} size="lg">
        <PdfPicker
          multiple
          photos="untouched"
          label={t("tools.exam-clean.drop")}
          onPick={(sources, photos) => {
            setAdding(false);
            setAt(pages.length);
            paper.add(sources, photos);
          }}
        />
      </Dialog>
      <CornerDialog
        open={!!corners}
        photoKey={key}
        current={page.quad}
        mode={corners ?? "adjust"}
        onApply={(quad) => {
          setCorners(null);
          paper.cut(key, quad);
        }}
        onClose={() => setCorners(null)}
      />
    </Bench>
  );
}

/** How the page was cut out of its photo. Nothing about pages of a PDF: they are flat. */
function Outline({ page, onAdjust }: { page: ExamPage; onAdjust: () => void }) {
  const { t } = useI18n();
  const { seen, quad } = page;
  if (!seen || !(page.source instanceof File)) return null;
  const whole = quad ? isFullFrame(quad) : !seen.found;
  const [tone, icon, text] = whole
    ? (["no", "info", "scan.corners.wholeUsed"] as const)
    : quad
      ? (["ok", "check", "scan.corners.manual"] as const)
      : seen.needsCorners
        ? (["warn", "warning", "scan.corners.check"] as const)
        : (["ok", "check", "scan.found"] as const);
  return (
    <div className="tool-stage__status">
      <span className={`scan-review__found${tone === "ok" ? "" : ` scan-review__found--${tone}`}`}>
        <Icon name={icon} size={14} strokeWidth={2.2} />
        {t(text)}
      </span>
      {sheetFixes(seen.sheet).map((id) => (
        <span key={id} className="scan-review__found">
          <Icon name="check" size={14} strokeWidth={2.2} />
          {t(`scan.fix.${id}`)}
        </span>
      ))}
      <Button size="sm" variant="text" icon="scissors" onClick={onAdjust}>
        {t("scan.corners.adjust")}
      </Button>
    </div>
  );
}

const NONE: BrushStroke[] = [];
/** Width of the layer strokes are drawn on until they are part of the page. */
const LAYER = 1000;

/** The address of a picture, and what belongs to it. */
function usePicture<T>(blob: Blob | null, about: T): { url: string; about: T } | null {
  const [picture, setPicture] = useState<{ url: string; about: T } | null>(null);
  const latest = useRef(about);
  latest.current = about;
  useEffect(() => {
    if (!blob) return setPicture(null);
    const url = URL.createObjectURL(blob);
    setPicture({ url, about: latest.current });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return picture;
}

/** The page: as it came until it is clean, then blank or with everything on it. Strokes show at once and become part of the page a moment later. */
function ExamSheet({ page, view, working, brush, radius, onStroke }: { page: ExamPage; view: "original" | "blank"; working: boolean; brush: Brush | null; radius: number; onStroke: (stroke: BrushStroke) => void }) {
  const { t } = useI18n();
  const blank = blankOf(page);
  const before = usePicture(page.made?.before ?? page.seen?.view ?? null, null);
  const after = usePicture(blank?.picture ?? null, blank?.strokes ?? NONE);
  /** The strokes that are on the picture on screen. */
  const [on, setOn] = useState<BrushStroke[] | null>(null);
  const layer = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const drawing = useRef<BrushStroke | null>(null);
  const { width, height } = page.made ?? page.seen ?? { width: 210, height: 297 };

  const redraw = () => {
    const canvas = layer.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const css = getComputedStyle(canvas);
    const k = canvas.width / width;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.globalAlpha = 0.4;
    for (const s of [...page.strokes.filter((x) => !on?.includes(x)), ...(drawing.current ? [drawing.current] : [])]) {
      ctx.strokeStyle = css.getPropertyValue(s.action === "erase" ? "--fs-primary" : "--fs-success").trim();
      ctx.lineWidth = s.radius * 2 * k;
      ctx.beginPath();
      for (const [i, p] of s.points.entries()) {
        if (!i) ctx.moveTo(p.x * k - 0.01, p.y * k);
        ctx.lineTo(p.x * k, p.y * k);
      }
      ctx.stroke();
    }
  };
  useEffect(redraw);

  const place = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height };
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!brush || e.button !== 0 || !e.isPrimary) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = { points: [place(e)], radius, action: brush };
    redraw();
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (ring.current && e.pointerType !== "touch") {
      const { x, y } = place(e);
      ring.current.style.left = `${(x / width) * 100}%`;
      ring.current.style.top = `${(y / height) * 100}%`;
      ring.current.hidden = false;
    }
    if (!drawing.current || !e.isPrimary) return;
    const passed = e.nativeEvent.getCoalescedEvents?.() ?? [];
    drawing.current.points.push(...(passed.length ? passed : [e]).map(place));
    redraw();
  };
  const end = (keep: boolean) => {
    const stroke = drawing.current;
    drawing.current = null;
    if (stroke && keep) onStroke(stroke);
    else redraw();
  };

  return (
    <div className={`exam-sheet${working && !page.made ? " exam-sheet--working" : ""}`} style={{ aspectRatio: `${width} / ${height}` }}>
      {before ? <img src={before.url} alt={t("tools.exam-clean.original")} draggable={false} aria-hidden={on !== null && view === "blank"} /> : null}
      {after ? (
        <img className={`exam-sheet__blank${on && view === "blank" ? " exam-sheet__blank--on" : ""}`} src={after.url} alt={t("tools.exam-clean.blank")} draggable={false} aria-hidden={view === "original"} onLoad={() => setOn(after.about)} />
      ) : null}
      {page.made ? (
        <canvas
          ref={layer}
          className={brush ? "exam-sheet__brush" : undefined}
          width={LAYER}
          height={Math.round((LAYER * height) / width)}
          aria-hidden="true"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => end(true)}
          onPointerCancel={() => end(false)}
          onPointerLeave={() => ring.current && (ring.current.hidden = true)}
        />
      ) : null}
      {brush ? <span ref={ring} className={`exam-ring exam-ring--${brush}`} style={{ width: `${((radius * 2) / width) * 100}%` }} hidden /> : null}
      {page.failed ? (
        <p className="exam-sheet__failed">
          <Icon name="warning" size={28} />
          {t("tools.exam-clean.failedHere")}
        </p>
      ) : null}
    </div>
  );
}
