/**
 * 消除: a stamp, a word, a line or a stain goes off a page as soon as it is painted over, boxed or
 * clicked. Photos and PDFs. There is nothing to confirm; undo brings it back, and the next mark
 * need not wait for the last.
 */
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from "react";
import type { Point } from "@freedomscan/imaging";
import { Banner, Button, Icon, SegmentedControl, Spinner } from "@freedomscan/ui";
import { CompareButton } from "../../components/CompareButton.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { baseName, downloadBytes } from "../../lib/download.ts";
import type { EraseMark } from "../../lib/scan/pictures.ts";
import { Bench, PanelActions, StagePager } from "./bench.tsx";
import { Board, CanvasView, pointOn, ZoomButtons } from "./board.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useSaveToLibrary, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { EraseDesk, erasedPdf, erasePages } from "./erase.ts";
import "./pictures.css";

interface Picked {
  sources: PdfSource[];
  photos: File[];
}

export function EraseTool() {
  const { t } = useI18n();
  const [picked, setPicked] = useState<Picked | null>(null);
  return (
    <ToolLayout id="erase">
      {picked ? <EraseBench picked={picked} onChange={() => setPicked(null)} /> : <PdfPicker photos="untouched" hint={t("tools.erase.dropHint")} onPick={(sources, photos) => setPicked({ sources, photos })} />}
    </ToolLayout>
  );
}

type Tool = "brush" | "box";
/** Width of the brush, in thousandths of the page. Enlarged, the page is painted on more finely. */
const BRUSH = { min: 10, max: 90, start: 30 };

function EraseBench({ picked, onChange }: { picked: Picked; onChange: () => void }) {
  const { t } = useI18n();
  const desk = useMemo(() => new EraseDesk(erasePages(picked.sources, picked.photos)), [picked]);
  const { pages, at, canvas, opening, failed, marks, missed } = useSyncExternalStore(desk.subscribe, desk.get);
  const [tool, setTool] = useState<Tool>("brush");
  const [size, setSize] = useState(BRUSH.start);
  const [zoom, setZoom] = useState(1);
  const [comparing, setComparing] = useState(false);
  const { run, busy, error } = useToolRunner();
  const { save, saving } = useSaveToLibrary();
  const name = picked.sources[0]?.name ?? baseName(picked.photos[0]!.name);
  const page = pages[at]!;
  const { gone, undone } = page;
  const changed = pages.filter((p) => p.gone.length).length;
  /** One photo is given back as one, everything else as a PDF. */
  const single = pages.length === 1 && page.source instanceof File;

  useEffect(() => {
    desk.show(0);
    return () => desk.close();
  }, [desk]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z" || (e.target as HTMLElement).closest?.("input:not([type=range]), textarea, dialog")) return;
      e.preventDefault();
      if (e.shiftKey) desk.redo();
      else desk.undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [desk]);

  const compare = (on: boolean) => {
    if (on === comparing) return;
    setComparing(on);
    desk.compare(on);
  };
  const finish = (as: "picture" | "pdf", use: (o: ToolOutput) => unknown) =>
    void run(async () => {
      const done = await desk.finish();
      const file = `${name} (${t("tools.erase.suffix")})`;
      const picture = done[0]!.finished;
      if (as === "picture" && picture) return void (await use({ name: `${file}.${picture.mimeType === "image/png" ? "png" : "jpg"}`, bytes: picture.bytes, mime: picture.mimeType }));
      await use({ name: `${file}.pdf`, bytes: await erasedPdf(done, name), mime: "application/pdf", pages: done.length });
    });

  return (
    <Bench
      id="erase"
      source={{ name, pages: pages.length }}
      onChange={onChange}
      busy={opening}
      stage={
        <div className="exam-stage">
          {failed ? (
            <p className="board board--failed">
              <Icon name="warning" size={28} />
              {t("tools.erase.failed")}
            </p>
          ) : canvas ? (
            <Board width={canvas.width} height={canvas.height} zoom={zoom} onZoom={setZoom}>
              <CanvasView canvas={canvas} label={t("tools.erase.page", { page: at + 1 })} stamp={comparing || gone} />
              <Marks
                width={canvas.width}
                height={canvas.height}
                marks={marks}
                tool={opening || comparing ? null : tool}
                radius={Math.max(1, ((size / 1000) * canvas.width) / 2 / zoom)}
                onMark={(m) => desk.mark(m)}
              />
            </Board>
          ) : (
            <p className="board board--opening" role="status">
              <Spinner size={18} /> {t("tools.erase.opening")}
            </p>
          )}
          <div className="exam-bar">
            {tool === "brush" ? (
              <div className="exam-bar__size">
                <span className="exam-bar__dot" />
                <input
                  type="range"
                  className="fs-slider__input"
                  aria-label={t("tools.exam-clean.brushSize")}
                  min={BRUSH.min}
                  max={BRUSH.max}
                  step={2}
                  value={size}
                  style={{ "--fs-slider-from": "0%", "--fs-slider-to": `${((size - BRUSH.min) / (BRUSH.max - BRUSH.min)) * 100}%` } as CSSProperties}
                  onChange={(e) => setSize(Number(e.currentTarget.value))}
                />
                <span className="exam-bar__dot exam-bar__dot--large" />
              </div>
            ) : null}
            <div className="exam-bar__row">
              <SegmentedControl
                size="sm"
                label={t("tools.erase.tool")}
                value={tool}
                onChange={setTool}
                options={[
                  { value: "brush", label: t("tools.erase.brush") },
                  { value: "box", label: t("tools.erase.box") },
                ]}
              />
              <div className="exam-bar__tools">
                <Button size="sm" variant="ghost" icon="undo" iconOnly disabled={!gone.length || comparing} onClick={() => desk.undo()}>
                  {t("act.undo")}
                </Button>
                <Button size="sm" variant="ghost" icon="redo" iconOnly disabled={!undone.length || comparing} onClick={() => desk.redo()}>
                  {t("act.redo")}
                </Button>
              </div>
              <ZoomButtons zoom={zoom} onZoom={setZoom} />
              <StagePager page={at + 1} pages={pages.length} onPage={(n) => desk.show(n - 1)} />
            </div>
          </div>
        </div>
      }
    >
      <section className="scan-section" aria-live="polite">
        <p className="scan-section__note">{t(tool === "box" ? "tools.erase.boxHint" : "tools.erase.brushHint")}</p>
        {missed ? (
          <p className="board-note board-note--missed">
            <Icon name="info" size={16} /> {t("tools.erase.missed")}
          </p>
        ) : marks.length ? (
          <p className="board-note">
            <Spinner size={16} /> {t("tools.erase.working")}
          </p>
        ) : gone.length ? (
          <p className="board-note board-note--done">
            <Icon name="check" size={16} strokeWidth={2.2} /> {t("tools.erase.places", { count: gone.length })}
          </p>
        ) : null}
        {gone.length ? <CompareButton on={comparing} onChange={compare} original={t("tools.exam-clean.original")} className="board-compare" /> : null}
        {pages.length > 1 && changed ? <p className="scan-section__note">{t("tools.erase.pages", { count: changed })}</p> : null}
      </section>
      {failed ? <Banner tone="error" title={t("tools.erase.failed")} action={{ label: t("shell.retry"), onClick: () => desk.show(at) }} /> : null}
      <ToolStatus error={error} />
      <PanelActions>
        <Button variant="primary" icon="download" disabled={!changed} loading={busy && !saving} onClick={() => finish(single ? "picture" : "pdf", (o) => downloadBytes(o.bytes, o.name, o.mime))}>
          {t(single ? "tools.picture.download" : "tools.picture.downloadPdf")}
        </Button>
        <Button variant="secondary" icon="folder" disabled={!changed} loading={!!saving} onClick={() => finish("pdf", save)}>
          {t("tools.common.saveToLibrary")}
        </Button>
      </PanelActions>
    </Bench>
  );
}

/** A pointer that moved less than this on the screen has clicked. */
const CLICK = 4;

/** What was marked and is not gone yet, and the mark that is being made. */
function Marks({ width, height, marks, tool, radius, onMark }: { width: number; height: number; marks: readonly EraseMark[]; tool: Tool | null; radius: number; onMark: (mark: EraseMark) => void }) {
  const ring = useRef<HTMLSpanElement>(null);
  const drawing = useRef<{ x: number; y: number; far: boolean; points: Point[] } | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const on = (e: PointerEvent<SVGSVGElement>, at: { clientX: number; clientY: number } = e) => pointOn(e.currentTarget, at, width, height);

  const markOf = ({ points, far }: { far: boolean; points: Point[] }): EraseMark => {
    const a = points[0]!;
    const b = points.at(-1)!;
    if (!far) return { kind: "tap", at: a, radius };
    if (tool === "box") return { kind: "box", box: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) } };
    return { kind: "brush", points, radius };
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!tool || e.button !== 0 || !e.isPrimary) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = { x: e.clientX, y: e.clientY, far: false, points: [on(e)] };
    redraw();
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (ring.current && e.pointerType !== "touch") {
      const { x, y } = on(e);
      ring.current.style.left = `${(x / width) * 100}%`;
      ring.current.style.top = `${(y / height) * 100}%`;
      ring.current.hidden = false;
    }
    const d = drawing.current;
    if (!d || !e.isPrimary) return;
    const passed = e.nativeEvent.getCoalescedEvents?.() ?? [];
    d.points.push(...(passed.length ? passed : [e]).map((p) => on(e, p)));
    d.far ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK;
    redraw();
  };
  const end = (keep: boolean) => {
    const d = drawing.current;
    drawing.current = null;
    if (d && keep) onMark(markOf(d));
    redraw();
  };

  return (
    <>
      <svg
        className={`board__marks${tool ? ` board__marks--${tool}` : ""}`}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => end(true)}
        onPointerCancel={() => end(false)}
        onPointerLeave={() => ring.current && (ring.current.hidden = true)}
      >
        {marks.map((m, i) => (
          <MarkShape key={i} mark={m} />
        ))}
        {drawing.current ? <MarkShape mark={markOf(drawing.current)} /> : null}
      </svg>
      {tool === "brush" ? <span ref={ring} className="exam-ring" style={{ width: `${((radius * 2) / width) * 100}%` }} hidden /> : null}
    </>
  );
}

function MarkShape({ mark }: { mark: EraseMark }) {
  if (mark.kind === "tap") return <circle cx={mark.at.x} cy={mark.at.y} r={mark.radius} className="board__dab" />;
  if (mark.kind === "box") return <rect {...mark.box} className="board__box" />;
  return <polyline points={mark.points.map((p) => `${p.x},${p.y}`).join(" ")} strokeWidth={mark.radius * 2} className="board__stroke" />;
}
