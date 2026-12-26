import type { BrushStroke, Quad } from "@freedomscan/imaging";
import type { JpegPage } from "@freedomscan/pdf/photos";
import type { Locale } from "@freedomscan/schema";
import { type PointerEvent as ReactPointerEvent, useEffect, useId, useRef, useState } from "react";
import { counted, fmt, formatSize, plural } from "../i18n/format.ts";
import type { ExamUi, PagesUi, SharedUi } from "../i18n/types.ts";
import type { Picture } from "../lib/browser/picture.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { defaultPaper, outputName } from "../lib/files.ts";
import type { AskOptions } from "../lib/jobs/client.ts";
import type { ExamWish, InkPixels, Photo, Sheet } from "../lib/photo/engine.ts";
import { imageDpiForPaper, moveItem } from "../lib/pure.ts";
import { BLACK_INK_PROBE_SIDE, type InkHint, type Rotation, fullQuad, inkHint, insetQuad, isFullFrame, turn, unrotatePoint } from "../lib/scan.ts";
import { Icon } from "./shared/Icon.tsx";
import { type CornerCheck, type CornerSource, type EditorState, useFresh, useReading } from "./shared/capture.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { ChoosePhoto, CornerEditor, FetchingNote, PageNote } from "./shared/corners.tsx";
import { nextId, pagesToPdf, work } from "./shared/engine.ts";
import { PageStrip, Slider, Stage } from "./shared/scan.tsx";
import { cantOpen, useTask } from "./shared/useTask.ts";
import { useWriting } from "./shared/useWriting.ts";

/**
 * Exam / worksheet cleaner (§8.6 拍试卷 / 去手写): flatten the photo, then `cleanExamPaper` on the
 * unfiltered page removes what is written, highlighter and (unless kept) red grading marks,
 * whitens the paper and deepens the print. A brush touches up what's left (`applyBrush`: erase
 * paints paper, restore brings the print back).
 *
 * A small network tells what is written (`useWriting`). It comes with the first photo; when that
 * takes long, the page is cleaned by the colour of the ink first and once more when it is here.
 *
 * The page is cleaned at full resolution, away from this page's thread (`work`, lib/photo/engine.ts); the preview
 * shows a ≤ 1600 px copy of that result, so what you see is what downloads. Brush strokes are kept in
 * full-resolution page coordinates and drawn onto the preview copy scaled.
 *
 * Where there is no network, black ink stays by default (by its colour it looks like print). After
 * cleaning, a cheap probe (black-ink removal on a ≤ 1200 px copy, no whitening) tells whether black
 * answers are probably left, and a hint points to the experimental option and the brush. With the
 * option on, any black handwriting it found means some may be left. Corner checking and the blur
 * note work as in photo → scan.
 */
export interface ExamCleanerProps {
  locale: Locale;
  ui: SharedUi;
  t: ExamUi;
  pages: PagesUi;
  appUrl: string | null;
}

type Paper = "A4" | "Letter" | "fit";
type Tool = "erase" | "restore";
type Show = "cleaned" | "original";

interface ExamPage {
  id: string;
  name: string;
  file: Photo;
  /** Size of the decoded photo: the corners' coordinate space. */
  photoW: number;
  photoH: number;
  outline: Quad | null;
  quad: Quad | null;
  how: CornerSource;
  check: CornerCheck | null;
  blurry: boolean;
  /** Size of the flattened page, which touch-ups are drawn on. */
  flatWidth: number;
  flatHeight: number;
  rotation: Rotation;
  /** Touch-ups in pixels of the flattened page (before rotation). */
  strokes: BrushStroke[];
}

const sheetOf = (p: Pick<ExamPage, "id" | "file" | "quad">): Sheet => ({ id: p.id, photo: p.file, quad: p.quad });

interface Options {
  /** "answers" mode: keep red-pen marking. */
  keepRed: boolean;
  keepPencil: boolean;
  /** Experimental black-ink removal, for when there is no network. */
  blackInk: boolean;
}

type Mode = "all" | "answers";

const BRUSH_PX = { min: 8, max: 64, initial: 24 } as const;
/** Live stroke colours on the white paper preview (not theme colours: the paper is always white). */
const STROKE_RGBA: Record<Tool, string> = { erase: "rgba(46, 91, 255, 0.38)", restore: "rgba(18, 140, 74, 0.38)" };

const optionsKey = (o: Options) => `${o.keepRed ? 1 : 0}${o.keepPencil ? 1 : 0}${o.blackInk ? 1 : 0}`;

export default function ExamCleaner(props: ExamCleanerProps) {
  const { locale, ui, t } = props;
  const p = props.pages;
  const task = useTask(ui);
  const [pages, setPages] = useState<ExamPage[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [opts, setOpts] = useState<Options>({ keepRed: false, keepPencil: false, blackInk: false });
  const [show, setShow] = useState<Show>("cleaned");
  const [tool, setTool] = useState<Tool | null>(null);
  const [brushPx, setBrushPx] = useState<number>(BRUSH_PX.initial);
  const [paper, setPaper] = useState<Paper>("A4");
  /** What the probe for black ink found, by page and options. */
  const [probed, setProbed] = useState<{ key: string; hint: InkHint } | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, { key: string; image: Picture }>>({});
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  /** Somebody has turned to a page since the last photos were added: it stays in front. */
  const chosen = useRef(false);
  const overlay = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef<{ points: { x: number; y: number }[]; pointer: number } | null>(null);
  /** The stroke just drawn, until the page has it. */
  const drawn = useRef<{ points: { x: number; y: number }[] } | null>(null);
  const modeName = useId();
  const allHintId = useId();
  const answersHintId = useId();
  const blackInkHintId = useId();

  useEffect(() => setPaper(defaultPaper(navigator.languages ?? [navigator.language])), []);

  const page = pages.find((x) => x.id === selected) ?? null;
  const pageIndex = page ? pages.indexOf(page) : -1;
  const writing = useWriting(!!page && !page.check);
  const net = writing.state === "ready";
  const waiting = writing.state === "wait";
  /** How the pages are cleaned right now. */
  const how = `${optionsKey(opts)}${net ? "+" : ""}`;
  const key = page ? `${page.id}|${how}` : "";
  const changed = () => setPdfBytes(null);
  const wishFor = (pg: ExamPage): ExamWish => ({ sheet: sheetOf(pg), ...opts, net, strokes: pg.strokes, rotation: pg.rotation });

  // The selected page: cleaned (with touch-ups) or as photographed, turned.
  const stage = useFresh(
    page && !page.check && (show === "original" || !waiting) ? `${key}|${show}` : null,
    page ? `${page.strokes.length}|${page.rotation}` : "",
    page && wishFor(page),
    async (wish, ask): Promise<{ picture: Picture; pixels?: InkPixels }> => {
      if (!wish) throw new Error("no page");
      return show === "original" ? { picture: await work("uncleaned", wish, ask) } : work("clean", wish, ask);
    },
    task.fail,
  );
  const cleaned = show === "cleaned" && stage.of === `${key}|cleaned` ? stage.value : null;

  // Black ink stays where there is no network: a cheap probe on a small copy says whether black answers are likely left.
  const alone = writing.state === "none";
  const needsProbe = alone && !opts.blackInk && !!cleaned && probed?.key !== key;
  useEffect(() => {
    if (!needsProbe || !page) return;
    const stop = new AbortController();
    void work("probe", { ...wishFor(page), side: BLACK_INK_PROBE_SIDE }, { signal: stop.signal }).then(
      (pixels) => setProbed({ key, hint: inkHint(false, pixels) }),
      () => undefined,
    );
    return () => stop.abort();
  }, [needsProbe, key]);
  const inkLeft: InkHint = !alone || !cleaned ? null : opts.blackInk ? inkHint(true, cleaned.pixels ?? null) : probed?.key === key ? probed.hint : null;

  // Page thumbnails (cleaned at thumbnail size, one after the other).
  useEffect(() => {
    if (waiting) return;
    const stop = new AbortController();
    void (async () => {
      for (const pg of pages) {
        const k = `${how}|${pg.rotation}|${pg.strokes.length}`;
        if (thumbs[pg.id]?.key === k) continue;
        try {
          const image = await work("cleanThumb", wishFor(pg), { signal: stop.signal });
          if (stop.signal.aborted) return;
          setThumbs((prev) => ({ ...prev, [pg.id]: { key: k, image } }));
        } catch {
          if (stop.signal.aborted) return; // else the page keeps its skeleton, and the large preview says what is wrong
        }
      }
    })();
    return () => stop.abort();
  }, [pages, how, waiting]);

  /** A photo file → a page. An unsure or missing outline is used for now and flagged for checking. */
  async function readPage(file: File, ask: AskOptions): Promise<ExamPage> {
    const id = nextId("pg");
    const photo: Photo = { id: nextId("photo"), file };
    const { width, height, outline, check, blurry, flatWidth, flatHeight } = await work("read", { id, photo, judge: false, measure: false }, ask);
    return { id, name: file.name, file: photo, photoW: width, photoH: height, outline, quad: outline, how: outline ? "detected" : "whole", check, blurry, flatWidth, flatHeight, rotation: 0, strokes: [] };
  }

  const reading = useReading<ExamPage>(ui, locale, {
    read: readPage,
    add(next, first) {
      setPages((prev) => [...prev, next]);
      setSelected((now) => (now === null || (first && !chosen.current) ? next.id : now));
    },
    end(added) {
      // Whoever has not turned to a page yet is shown the one whose corners need checking.
      const unsure = added.find((x) => x.check);
      if (unsure && !chosen.current) setSelected(unsure.id);
    },
  });

  function onFiles(files: File[]) {
    changed();
    writing.begin();
    if (!reading.now) chosen.current = false;
    reading.take(files);
  }
  function select(id: string) {
    chosen.current = true;
    setSelected(id);
  }

  async function replacePhoto(pg: ExamPage, file: File) {
    changed();
    const next = await task.run(async (progress, job) => {
      progress(ui.steps.open);
      return readPage(file, { signal: job.signal, onMark: job.part(0, 1), rank: 1 }).catch((e) => Promise.reject(cantOpen(e, file.name, ui)));
    });
    if (!next) return;
    setEditor(null);
    setPages((prev) => prev.map((x) => (x.id === pg.id ? next : x)));
    setSelected(next.id);
  }

  // The corner editor opens by itself on a page whose corners need checking; leaving the page closes it.
  useEffect(() => {
    if (editor && editor.id !== page?.id) setEditor(null);
    if (page?.check && editor?.id !== page.id && !task.busy) void openEditor(page, false);
  }, [page?.id, page?.check, task.busy]);

  const editorFor = useRef<string | null>(null);
  editorFor.current = page?.id ?? null;
  async function openEditor(pg: ExamPage, manual: boolean) {
    try {
      const photo = await work("photo", { photo: pg.file }, { rank: 0 });
      if (editorFor.current !== pg.id) return;
      setTool(null);
      setEditor({ id: pg.id, photo, manual });
    } catch (err) {
      task.fail(cantOpen(err, pg.name, ui));
    }
  }

  /** Apply the editor's corners: flatten again (new page id; touch-ups belonged to the old crop). */
  async function applyCorners(pg: ExamPage, q: Quad) {
    changed();
    const next = await task.run(async (progress, job): Promise<ExamPage> => {
      progress(counted(p.preparing, pages.indexOf(pg) + 1, pages.length, ui.working));
      const whole = isFullFrame(q, pg.photoW, pg.photoH);
      const page: ExamPage = { ...pg, id: nextId("pg"), quad: whole ? null : q, how: whole ? "whole" : "manual", check: null, strokes: [] };
      const { flatWidth, flatHeight } = await work("cut", { sheet: sheetOf(page), judge: false, measure: false }, { signal: job.signal, onMark: job.part(0, 1), rank: 0 });
      return { ...page, flatWidth, flatHeight };
    });
    if (!next) return;
    setEditor(null);
    setPages((prev) => prev.map((x) => (x.id === pg.id ? next : x)));
    setSelected(pages.find((x) => x.id !== pg.id && x.check)?.id ?? next.id);
  }

  function updatePage(id: string, patch: Partial<ExamPage>) {
    setPages((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    changed();
  }

  function removePage(id: string) {
    const i = pages.findIndex((x) => x.id === id);
    const rest = pages.filter((x) => x.id !== id);
    setPages(rest);
    setSelected(rest[Math.min(i, rest.length - 1)]?.id ?? null);
    setThumbs(({ [id]: _, ...others }) => others);
    if (editor?.id === id) setEditor(null);
    changed();
  }

  function startOver() {
    reading.clear();
    setPages([]);
    setSelected(null);
    setThumbs({});
    setTool(null);
    setEditor(null);
    setPdfBytes(null);
    task.reset();
  }

  function setOption(patch: Partial<Options>) {
    setOpts((o) => ({ ...o, ...patch }));
    setShow("cleaned");
    changed();
  }

  async function makePdf() {
    if (pages.length === 0) return;
    const out = await task.run(async (progress, job) => {
      const sheets: JpegPage[] = [];
      for (const [i, pg] of pages.entries()) {
        progress(counted(t.cleaning, i + 1, pages.length, ui.working));
        const { bytes, width, height } = await work("cleanPage", { ...wishFor(pg), quality: 0.88 }, { signal: job.signal, onMark: job.part(i, pages.length), rank: 1 });
        sheets.push({ bytes, dpi: imageDpiForPaper(width, height, paper), size: paper });
      }
      return pagesToPdf(sheets, pages[0]?.name);
    });
    if (out) {
      setPdfBytes(out);
      downloadBytes(out, outputName(pages[0]?.name ?? "worksheet", "clean", "pdf"), MIME.pdf);
    }
  }

  async function downloadJpg(pg: ExamPage, index: number) {
    const file = await task.run(async (progress, job) => {
      progress(counted(p.preparing, index + 1, pages.length, ui.working));
      return work("cleanPage", { ...wishFor(pg), quality: 0.92 }, { signal: job.signal, onMark: job.part(0, 1), rank: 1 });
    });
    if (file) downloadBytes(file.bytes, outputName(pg.name, `clean-${index + 1}`, "jpg"), MIME.jpg);
  }

  // ---- Brush ----------------------------------------------------------------------------------

  const stageImage = page && stage.of?.startsWith(`${page.id}|`) ? (stage.value?.picture ?? null) : null;
  const brushOn = tool !== null && !!cleaned;
  useEffect(() => {
    drawn.current = null;
    paintOverlay();
  }, [stage.value]);

  function overlayContext(): CanvasRenderingContext2D | null {
    const c = overlay.current;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function paintOverlay(hover?: { x: number; y: number }) {
    const ctx = overlayContext();
    const c = overlay.current;
    if (!ctx || !c) return;
    ctx.clearRect(0, 0, c.width, c.height);
    for (const d of [drawn.current, drawing.current]) {
      if (!d || !tool || d.points.length === 0) continue;
      ctx.strokeStyle = STROKE_RGBA[tool];
      ctx.fillStyle = STROKE_RGBA[tool];
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = brushPx;
      ctx.beginPath();
      const [first, ...rest] = d.points;
      if (first) {
        ctx.moveTo(first.x, first.y);
        if (rest.length === 0) ctx.lineTo(first.x + 0.01, first.y);
        for (const pt of rest) ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      }
    }
    if (hover) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(16, 24, 40, 0.75)";
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, brushPx / 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, brushPx / 2 + 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const local = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!brushOn || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = { points: [local(e)], pointer: e.pointerId };
    paintOverlay();
  }

  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!brushOn) return;
    const pt = local(e);
    const d = drawing.current;
    if (d && d.pointer === e.pointerId) {
      const last = d.points[d.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) d.points.push(pt);
    }
    paintOverlay(e.pointerType === "mouse" ? pt : undefined);
  }

  function onPointerUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    const d = drawing.current;
    drawing.current = null;
    drawn.current = d;
    const box = e.currentTarget.getBoundingClientRect();
    paintOverlay(e.pointerType === "mouse" && e.type === "pointerup" ? local(e) : undefined);
    if (!d || !page || !tool || !stageImage || box.width <= 0) return;
    // Overlay CSS px → shown (turned) preview px → unturned preview px → full-resolution page px.
    const shownPerCss = stageImage.width / box.width;
    const [width, height] = page.rotation % 180 ? [stageImage.height, stageImage.width] : [stageImage.width, stageImage.height];
    const toFlat = page.flatWidth / width;
    const points = d.points.map((pt) => {
      const q = unrotatePoint({ x: pt.x * shownPerCss, y: pt.y * shownPerCss }, page.rotation, width, height);
      return { x: q.x * toFlat, y: q.y * toFlat };
    });
    const radius = (brushPx / 2) * shownPerCss * toFlat;
    updatePage(page.id, { strokes: [...page.strokes, { points, radius, action: tool }] });
  }

  // ---- View -----------------------------------------------------------------------------------

  const busy = task.busy;
  const pageLabel = page ? fmt(p.pageOf, { n: pageIndex + 1, total: pages.length }) : "";
  const stageBusy = !!page && (stage.busy || waiting || !!page.check);
  const editing = !!page && editor?.id === page.id;
  /** Downloads wait while any page's corners still need checking, and for the photos that are still read. */
  const pending = pages.some((x) => x.check);
  const coming = reading.now ? reading.now.total - reading.now.n + 1 : 0;
  const corners = p.corners;
  const mode: Mode = opts.keepRed ? "answers" : "all";
  const useBrush = () => {
    setShow("cleaned");
    setTool("erase");
  };

  return (
    <div className="tool-ui">
      {pages.length === 0 ? (
        <FilePicker
          accept="image/*"
          multiple
          camera
          label={ui.chooseFiles}
          cameraLabel={ui.takePhoto}
          hint={ui.dropHint}
          note={t.tip}
          onFiles={onFiles}
          disabled={busy}
        />
      ) : (
        <div className={`scan-editor no-looks${editing ? " is-cornering" : ""}`}>
          <div className="scan-main">
            {page && editing && editor ? (
              <CornerEditor
                key={editor.id}
                ui={corners}
                label={pageLabel}
                photo={editor.photo}
                width={page.photoW}
                height={page.photoH}
                start={page.outline ?? insetQuad(page.photoW, page.photoH)}
                current={editor.manual ? (page.quad ?? fullQuad(page.photoW, page.photoH)) : undefined}
                reason={editor.manual ? undefined : (page.check ?? undefined)}
                busy={busy}
                note={page.blurry ? <PageNote action={<ChoosePhoto label={p.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(page, f)} />}>{p.blurry}</PageNote> : undefined}
                onApply={(q) => void applyCorners(page, q)}
                onCancel={editor.manual ? () => setEditor(null) : undefined}
              />
            ) : (
              <Stage
                image={page?.check ? null : stageImage}
                label={`${pageLabel} — ${show === "original" ? t.original : t.cleaned}`}
                busy={stageBusy}
                overlay={
                  <canvas
                    ref={overlay}
                    className={`brush-layer${brushOn ? " is-active" : ""}`}
                    aria-hidden="true"
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                    onPointerLeave={() => {
                      if (!drawing.current) paintOverlay();
                    }}
                  />
                }
              />
            )}
            {page && !editing && (
              <>
                <div className="stage-bar">
                  <p className="stage-caption">
                    <strong>{pageLabel}</strong>
                    {!page.check && (
                      <span className="stage-status">
                        <Icon name={page.how === "whole" ? "info" : "check"} size={16} />
                        {page.how === "manual" ? corners.applied : page.how === "whole" ? corners.wholeUsed : p.edgesFound}
                      </span>
                    )}
                    <button type="button" className="btn btn-text btn-small corner-open" disabled={busy} onClick={() => void openEditor(page, true)}>
                      <Icon name="corners" size={18} />
                      {corners.adjust}
                    </button>
                  </p>
                  <div className="page-tools" role="group" aria-label={pageLabel}>
                    <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => updatePage(page.id, { rotation: turn(page.rotation) })}>
                      <Icon name="rotate" />
                      {ui.rotate}
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={busy || pageIndex === 0}
                      aria-label={p.moveEarlier}
                      title={p.moveEarlier}
                      onClick={() => {
                        setPages((prev) => moveItem(prev, page.id, -1));
                        changed();
                      }}
                    >
                      <Icon name="left" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={busy || pageIndex === pages.length - 1}
                      aria-label={p.moveLater}
                      title={p.moveLater}
                      onClick={() => {
                        setPages((prev) => moveItem(prev, page.id, 1));
                        changed();
                      }}
                    >
                      <Icon name="right" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      disabled={busy || !!page.check}
                      aria-label={ui.downloadJpg}
                      title={ui.downloadJpg}
                      onClick={() => void downloadJpg(page, pageIndex)}
                    >
                      <Icon name="download" />
                      JPG
                    </button>
                    <button type="button" className="icon-btn" disabled={busy} aria-label={`${ui.remove}: ${pageLabel}`} title={ui.remove} onClick={() => removePage(page.id)}>
                      <Icon name="close" />
                    </button>
                  </div>
                </div>
                {writing.state === "late" && <FetchingNote text={ui.loadingWriting} progress={writing.progress} locale={locale} />}
                {inkLeft && (
                  <PageNote
                    action={
                      tool !== "erase" ? (
                        <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={useBrush}>
                          <Icon name="eraser" size={18} />
                          {t.useBrush}
                        </button>
                      ) : undefined
                    }
                  >
                    {inkLeft === "likely" ? t.blackInkLikely : t.blackInkLeft}
                  </PageNote>
                )}
                {page.blurry && (
                  <PageNote action={<ChoosePhoto label={p.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(page, f)} />}>{p.blurry}</PageNote>
                )}
              </>
            )}
          </div>

          <div className="scan-side">
            <fieldset className="side-group" disabled={busy}>
              <legend>{t.options}</legend>
              <div className="radio-list">
                <label className="radio-row">
                  <input type="radio" name={modeName} value="all" checked={mode === "all"} aria-describedby={allHintId} onChange={() => setOption({ keepRed: false })} />
                  <span>{t.all}</span>
                  <span className="field-hint" id={allHintId}>
                    {t.allHint}
                  </span>
                </label>
                <label className="radio-row">
                  <input
                    type="radio"
                    name={modeName}
                    value="answers"
                    checked={mode === "answers"}
                    aria-describedby={answersHintId}
                    onChange={() => setOption({ keepRed: true })}
                  />
                  <span>{t.answers}</span>
                  <span className="field-hint" id={answersHintId}>
                    {t.answersHint}
                  </span>
                </label>
              </div>
              <div className="check-list">
                <label className="check-row">
                  <input type="checkbox" checked={opts.keepPencil} onChange={(e) => setOption({ keepPencil: e.currentTarget.checked })} />
                  <span>{t.keepPencil}</span>
                </label>
                {writing.state === "none" && (
                  <>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={opts.blackInk}
                        aria-describedby={blackInkHintId}
                        onChange={(e) => setOption({ blackInk: e.currentTarget.checked })}
                      />
                      <span>{t.blackInk}</span>
                    </label>
                    <p className="field-hint check-hint" id={blackInkHintId}>
                      {t.blackInkHint}
                    </p>
                  </>
                )}
              </div>
            </fieldset>

            <ChoiceChips<Show>
              legend={t.show}
              value={show}
              disabled={busy}
              onChange={(v) => {
                setShow(v);
                if (v === "original") setTool(null);
              }}
              options={[
                { value: "cleaned", label: t.cleaned },
                { value: "original", label: t.original },
              ]}
            />

            <fieldset className="side-group brush" disabled={busy || !page}>
              <legend>{t.brush}</legend>
              <div className="tool-toggle" role="group" aria-label={t.brush}>
                {(["erase", "restore"] as const).map((x) => (
                  <button
                    key={x}
                    type="button"
                    className={`chip chip-toggle${tool === x ? " is-selected" : ""}`}
                    aria-pressed={tool === x}
                    onClick={() => {
                      setTool(tool === x ? null : x);
                      setShow("cleaned");
                    }}
                  >
                    <Icon name={x === "erase" ? "eraser" : "brush"} size={18} />
                    {x === "erase" ? t.erase : t.restore}
                  </button>
                ))}
              </div>
              <Slider
                label={t.brushSize}
                min={BRUSH_PX.min}
                max={BRUSH_PX.max}
                step={4}
                value={brushPx}
                display={`${brushPx} px`}
                onChange={setBrushPx}
              />
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  disabled={!page || page.strokes.length === 0}
                  onClick={() => page && updatePage(page.id, { strokes: page.strokes.slice(0, -1) })}
                >
                  <Icon name="undo" size={18} />
                  {t.undo}
                </button>
                <button
                  type="button"
                  className="btn btn-text btn-small"
                  disabled={!page || page.strokes.length === 0}
                  onClick={() => page && updatePage(page.id, { strokes: [] })}
                >
                  {t.clearTouchUps}
                </button>
              </div>
              <p className="field-hint">{t.brushHint}</p>
            </fieldset>
          </div>

          <div className="scan-pages">
            <h3 className="group-title">{plural(locale, pages.length, ui.pages)}</h3>
            <PageStrip
              label={plural(locale, pages.length, ui.pages)}
              pages={pages.map((x) => ({ id: x.id, thumb: thumbs[x.id]?.image ?? null, warning: x.check ? corners.needsCheck : undefined }))}
              selected={selected}
              showLabel={(n) => fmt(p.showPage, { n })}
              onSelect={select}
              coming={coming}
              trailing={<FilePicker accept="image/*" multiple camera compact label={ui.addMore} cameraLabel={ui.takePhoto} onFiles={onFiles} disabled={busy} />}
            />
          </div>

          <div className="scan-output">
            <ChoiceChips<Paper>
              legend={ui.paperSize}
              value={paper}
              disabled={busy}
              onChange={(v) => {
                setPaper(v);
                changed();
              }}
              options={[
                { value: "A4", label: ui.paperA4 },
                { value: "Letter", label: ui.paperLetter },
                { value: "fit", label: ui.paperFit },
              ]}
            />
            {pending && (
              <p className="copy-note is-warn">
                <Icon name="warn" size={18} />
                <span>{corners.pending}</span>
              </p>
            )}
            <div className="actions">
              <DownloadButton label={ui.downloadPdf} onClick={() => void makePdf()} disabled={busy || pending || coming > 0} />
              <button type="button" className="btn btn-text" disabled={busy} onClick={startOver}>
                {ui.startOver}
              </button>
            </div>
          </div>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} onStop={task.stop} reading={reading} readingWords={p.reading} />
      {pdfBytes && pages[0] && (
        <div className="result stack">
          <Banner tone="success">
            <p>
              {fmt(ui.ready, { name: outputName(pages[0].name, "clean", "pdf") })} {formatSize(pdfBytes.length, locale)}
            </p>
          </Banner>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
