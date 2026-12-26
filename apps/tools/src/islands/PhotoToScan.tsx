import type { Quad } from "@freedomscan/imaging";
import type { JpegPage } from "@freedomscan/pdf/photos";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { counted, fmt, formatSize, plural } from "../i18n/format.ts";
import type { CarbonUi, PhotoToScanUi, SharedUi } from "../i18n/types.ts";
import type { Picture } from "../lib/browser/picture.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import type { AskOptions } from "../lib/jobs/client.ts";
import { defaultPaper, outputName } from "../lib/files.ts";
import type { Judged, LookWish, Photo, Sheet } from "../lib/photo/engine.ts";
import { imageDpiForPaper, moveItem } from "../lib/pure.ts";
import {
  type Adjustments,
  FILTER_IDS,
  type FixId,
  FIX_IDS,
  type LookId,
  NO_ADJUSTMENTS,
  type Rotation,
  chosenFixes,
  fullQuad,
  insetQuad,
  isFullFrame,
  isNeutral,
  signed,
  turn,
} from "../lib/scan.ts";
import { Icon } from "./shared/Icon.tsx";
import { type CornerCheck, type CornerSource, type EditorState, useFresh, useReading } from "./shared/capture.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { ChoosePhoto, CornerEditor, FetchingNote, PageNote } from "./shared/corners.tsx";
import { nextId, pagesToPdf, work } from "./shared/engine.ts";
import { LookStrip, PageStrip, Slider, Stage } from "./shared/scan.tsx";
import { cantOpen, useTask } from "./shared/useTask.ts";
import { useWriting } from "./shared/useWriting.ts";

/**
 * Photo → scanned PDF/JPG (§8.2.1 edges + perspective, §8.3 step 1 looks, one-tap fixes, §8.19).
 *
 * The pixels are worked on elsewhere (`work`, lib/photo/engine.ts): this page keeps what is known about every photo and
 * the choices made, and shows what comes back. The large preview comes from a ≤ 1600 px copy, look tiles and page
 * thumbnails from a ≤ 400 px one; the full page is made once, for the file, with exactly the choices made on the
 * copies: "auto" resolved and photograph or page decided on the full page when it is read, one-tap fixes measured on
 * the full page and replayed with `force`/`skip`.
 *
 * Photos appear one by one as they are read, and more can be added meanwhile.
 *
 * When `detectDocument` finds no outline, or one it marks unreliable, the corner editor opens instead
 * of trusting it; "Adjust corners" opens it on any page. A blurry photo gets a gentle note.
 *
 * The look that takes the handwriting off fetches a small network that tells it from print
 * (`useWriting`); the ink's colour has to do until it is here.
 *
 * `carbon` (the carbon-copy / customs-form page) adds the `cleanCarbonForm` look first and selects it.
 */
export interface PhotoToScanProps {
  locale: Locale;
  ui: SharedUi;
  t: PhotoToScanUi;
  appUrl: string | null;
  carbon?: CarbonUi;
}

type Paper = "A4" | "Letter" | "fit";

interface Page extends Judged {
  id: string;
  name: string;
  file: Photo;
  /** Size of the decoded photo: the corners' coordinate space. */
  photoW: number;
  photoH: number;
  /** Detected outline (reliable or not), or null: where the corner editor starts. */
  outline: Quad | null;
  /** Corners in use; null = the whole photo. */
  quad: Quad | null;
  how: CornerSource;
  /** Set while the corners still need checking (the editor opens). */
  check: CornerCheck | null;
  blurry: boolean;
  rotation: Rotation;
}

const sheetOf = (p: Page): Sheet => ({ id: p.id, photo: p.file, quad: p.quad });

export default function PhotoToScan(props: PhotoToScanProps) {
  const { locale, ui, t, carbon } = props;
  const task = useTask(ui);
  const looks: LookId[] = carbon ? ["carbon", ...FILTER_IDS] : [...FILTER_IDS];
  const lookName = (l: LookId) => (l === "carbon" ? (carbon?.carbon ?? l) : ui.filters[l]);

  const [pages, setPages] = useState<Page[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [look, setLook] = useState<LookId>(carbon ? "carbon" : "auto");
  const [fixOn, setFixOn] = useState(false);
  const [fixOff, setFixOff] = useState<ReadonlySet<FixId>>(() => new Set());
  const [specks, setSpecks] = useState(false);
  const [adjust, setAdjust] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [paper, setPaper] = useState<Paper>("A4");
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [tiles, setTiles] = useState<{ key: string; images: Partial<Record<LookId, Picture>> } | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, { key: string; image: Picture }>>({});
  const [editor, setEditor] = useState<EditorState | null>(null);
  const fixOnRef = useRef(fixOn);
  fixOnRef.current = fixOn;
  /** Somebody has turned to a page since the last photos were added: it stays in front. */
  const chosen = useRef(false);

  useEffect(() => setPaper(defaultPaper(navigator.languages ?? [navigator.language])), []);

  const page = pages.find((p) => p.id === selected) ?? null;
  const pageIndex = page ? pages.indexOf(page) : -1;
  const fixesFor = (p: Page): FixId[] => (fixOn && p.measured ? chosenFixes(p.measured, fixOff, specks) : []);
  const fixes = page ? fixesFor(page) : [];
  const fixKey = fixes.join("+");
  const unwritten = look === "no_handwriting";
  const writing = useWriting(unwritten && !!page);
  const net = unwritten && writing.state === "ready";
  const waiting = unwritten && writing.state === "wait";
  const tilesKey = page ? `${page.id}|${fixKey}` : "";
  const changed = () => setPdfBytes(null);
  const wishFor = (p: Page): LookWish => ({ sheet: sheetOf(p), look, fixes: fixesFor(p), auto: p.auto, photo: p.photo, net, rotation: p.rotation });

  const somePage = pages.length > 0;
  useEffect(() => {
    if (unwritten && somePage) writing.begin();
  }, [unwritten, somePage, pages]);

  // The selected page: fixes, look, adjustments and turn on the copy, live.
  const stage = useFresh(
    page && !waiting && !page.check ? `${page.id}|${fixKey}|${look}${net ? "+" : ""}` : null,
    page ? `${JSON.stringify(adjust)}|${page.rotation}` : "",
    page && { ...wishFor(page), adjust },
    (wish, opts) => (wish ? work("look", wish, opts) : Promise.reject(new Error("no page"))),
    task.fail,
  );

  // Look tiles for the selected page, one after the other.
  useEffect(() => {
    if (!page || page.check) return;
    const stop = new AbortController();
    void (async () => {
      const images: Partial<Record<LookId, Picture>> = {};
      for (const l of looks) {
        try {
          images[l] = await work("tile", { ...wishFor(page), look: l, net: false, rotation: 0 }, { signal: stop.signal });
        } catch {
          if (stop.signal.aborted) return;
          continue; // a look that fails on a tiny copy just keeps its skeleton
        }
        if (stop.signal.aborted) return;
        setTiles({ key: tilesKey, images: { ...images } });
      }
    })();
    return () => stop.abort();
  }, [tilesKey, page?.check]);

  // Page thumbnails: every page with the current fixes, look and rotation.
  useEffect(() => {
    if (waiting) return;
    const stop = new AbortController();
    void (async () => {
      for (const p of pages) {
        const key = `${fixesFor(p).join("+")}|${look}${net ? "+" : ""}|${p.rotation}`;
        if (thumbs[p.id]?.key === key) continue;
        try {
          const image = await work("thumb", wishFor(p), { signal: stop.signal });
          if (stop.signal.aborted) return;
          setThumbs((prev) => ({ ...prev, [p.id]: { key, image } }));
        } catch {
          if (stop.signal.aborted) return; // else the page keeps its skeleton, and the large preview says what is wrong
        }
      }
    })();
    return () => stop.abort();
  }, [pages, look, net, waiting, fixOn, fixOff, specks]);

  /** A photo file → a page. An unsure or missing outline is used for now and flagged for checking. */
  async function readPage(file: File, opts: AskOptions): Promise<Page> {
    const id = nextId("pg");
    const photo: Photo = { id: nextId("photo"), file };
    const seen = await work("read", { id, photo, judge: true, measure: fixOnRef.current }, opts);
    return {
      id,
      name: file.name,
      file: photo,
      photoW: seen.width,
      photoH: seen.height,
      outline: seen.outline,
      quad: seen.outline,
      how: seen.outline ? "detected" : "whole",
      check: seen.check,
      blurry: seen.blurry,
      rotation: 0,
      auto: seen.auto ?? "original",
      photo: seen.photo,
      measured: seen.measured ?? null,
    };
  }

  const reading = useReading<Page>(ui, locale, {
    read: readPage,
    add(next, first) {
      setPages((prev) => [...prev, next]);
      setSelected((now) => (now === null || (first && !chosen.current) ? next.id : now));
    },
    end(added) {
      // Whoever has not turned to a page yet is shown the one whose corners need checking.
      const unsure = added.find((p) => p.check);
      if (unsure && !chosen.current) setSelected(unsure.id);
    },
  });

  function onFiles(files: File[]) {
    changed();
    if (!reading.now) chosen.current = false;
    reading.take(files);
  }
  function select(id: string) {
    chosen.current = true;
    setSelected(id);
  }

  /** "Choose another photo": the page is read again from the new file, in the same place. */
  async function replacePhoto(p: Page, file: File) {
    changed();
    const next = await task.run(async (progress, job) => {
      progress(ui.steps.open);
      return readPage(file, { signal: job.signal, onMark: job.part(0, 1), rank: 1 }).catch((e) => Promise.reject(cantOpen(e, file.name, ui)));
    });
    if (!next) return;
    setEditor(null);
    setPages((prev) => prev.map((x) => (x.id === p.id ? next : x)));
    setSelected(next.id);
  }

  // The corner editor opens by itself on a page whose corners need checking; leaving the page closes it.
  useEffect(() => {
    if (editor && editor.id !== page?.id) setEditor(null);
    if (page?.check && editor?.id !== page.id && !task.busy) void openEditor(page, false);
  }, [page?.id, page?.check, task.busy]);

  const editorFor = useRef<string | null>(null);
  editorFor.current = page?.id ?? null;
  async function openEditor(p: Page, manual: boolean) {
    try {
      const photo = await work("photo", { photo: p.file }, { rank: 0 });
      if (editorFor.current === p.id) setEditor({ id: p.id, photo, manual });
    } catch (err) {
      task.fail(cantOpen(err, p.name, ui));
    }
  }

  /** Apply the editor's corners: straighten the photo again (a new page id, so previews refresh). */
  async function applyCorners(p: Page, q: Quad) {
    changed();
    const next = await task.run(async (progress, job): Promise<Page> => {
      progress(counted(t.preparing, pages.indexOf(p) + 1, pages.length, ui.working));
      const whole = isFullFrame(q, p.photoW, p.photoH);
      const page: Page = { ...p, id: nextId("pg"), quad: whole ? null : q, how: whole ? "whole" : "manual", check: null };
      const { auto = p.auto, photo, measured = null } = await work("cut", { sheet: sheetOf(page), judge: true, measure: fixOnRef.current }, { signal: job.signal, onMark: job.part(0, 1), rank: 0 });
      return { ...page, auto, photo, measured };
    });
    if (!next) return;
    setEditor(null);
    setPages((prev) => prev.map((x) => (x.id === p.id ? next : x)));
    // Next page that still needs its corners checked, else stay on this one.
    setSelected(pages.find((x) => x.id !== p.id && x.check)?.id ?? next.id);
  }

  async function toggleFix() {
    changed();
    if (fixOn) {
      setFixOn(false);
      return;
    }
    const need = pages.filter((p) => p.measured === null);
    if (need.length > 0) {
      const found = await task.run(async (progress, job) => {
        const out = new Map<string, FixId[]>();
        for (const [i, p] of need.entries()) {
          progress(fmt(t.fixChecking, { n: i + 1, total: need.length }));
          job.part(i, need.length)({ step: "look", from: 0, to: 1 });
          out.set(p.id, await work("measure", { sheet: sheetOf(p), photo: p.photo }, { signal: job.signal, rank: 1 }));
        }
        return out;
      });
      if (!found) return;
      setPages((prev) => prev.map((p) => (found.has(p.id) ? { ...p, measured: found.get(p.id) ?? [] } : p)));
    }
    setFixOn(true);
  }

  function toggleOneFix(id: FixId) {
    changed();
    if (id === "specks") {
      setSpecks((v) => !v);
      return;
    }
    setFixOff((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function makePdf() {
    if (pages.length === 0) return;
    const out = await task.run(async (progress, job) => {
      const sheets: JpegPage[] = [];
      for (const [i, p] of pages.entries()) {
        progress(counted(t.preparing, i + 1, pages.length, ui.working));
        const { bytes, width, height } = await work("page", { ...wishFor(p), adjust, quality: 0.85 }, { signal: job.signal, onMark: job.part(i, pages.length), rank: 1 });
        sheets.push({ bytes, dpi: imageDpiForPaper(width, height, paper), size: paper });
      }
      return pagesToPdf(sheets, pages[0]?.name);
    });
    if (out) {
      setPdfBytes(out);
      downloadBytes(out, outputName(pages[0]?.name ?? "scan", "scan", "pdf"), MIME.pdf);
    }
  }

  async function downloadJpg(p: Page, index: number) {
    const file = await task.run(async (progress, job) => {
      progress(counted(t.preparing, index + 1, pages.length, ui.working));
      return work("page", { ...wishFor(p), adjust, quality: 0.92 }, { signal: job.signal, onMark: job.part(0, 1), rank: 1 });
    });
    if (file) downloadBytes(file.bytes, outputName(p.name, `scan-${index + 1}`, "jpg"), MIME.jpg);
  }

  function updatePage(id: string, patch: Partial<Page>) {
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    changed();
  }

  function removePage(id: string) {
    const i = pages.findIndex((p) => p.id === id);
    const rest = pages.filter((p) => p.id !== id);
    setPages(rest);
    setSelected(rest[Math.min(i, rest.length - 1)]?.id ?? null);
    setThumbs(({ [id]: _, ...others }) => others);
    if (editor?.id === id) setEditor(null);
    if (rest.length === 0) setTiles(null);
    changed();
  }

  function startOver() {
    reading.clear();
    setPages([]);
    setSelected(null);
    setTiles(null);
    setThumbs({});
    setEditor(null);
    setAdjust(NO_ADJUSTMENTS);
    setPdfBytes(null);
    task.reset();
  }

  const busy = task.busy;
  const tileImages = tiles?.key === tilesKey ? tiles.images : {};
  const stageReady = page && stage.of?.startsWith(`${page.id}|`) ? stage.value : null;
  const pageLabel = page ? fmt(t.pageOf, { n: pageIndex + 1, total: pages.length }) : "";
  const fixChips = page?.measured ? FIX_IDS.filter((f) => f === "specks" || page.measured?.includes(f)) : [];
  const anyDetected = !!page?.measured?.length;
  const editing = !!page && editor?.id === page.id;
  /** Downloads wait while any page's corners still need checking, and for the photos that are still read. */
  const pending = pages.some((p) => p.check);
  const coming = reading.now ? reading.now.total - reading.now.n + 1 : 0;
  const corners = t.corners;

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
          note={carbon?.tip ?? t.tip}
          onFiles={onFiles}
          disabled={busy}
        />
      ) : (
        <div className={`scan-editor${editing ? " is-cornering" : ""}`}>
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
                note={page.blurry ? <PageNote action={<ChoosePhoto label={t.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(page, f)} />}>{t.blurry}</PageNote> : undefined}
                onApply={(q) => void applyCorners(page, q)}
                onCancel={editor.manual ? () => setEditor(null) : undefined}
              />
            ) : (
              <Stage image={page?.check ? null : stageReady} label={`${pageLabel} — ${ui.preview}`} busy={stage.busy || waiting || !!page?.check} />
            )}
            {page && !editing && (
              <>
                <div className="stage-bar">
                  <p className="stage-caption">
                    <strong>{pageLabel}</strong>
                    {!page.check && (
                      <span className="stage-status">
                        <Icon name={page.how === "whole" ? "info" : "check"} size={16} />
                        {page.how === "manual" ? corners.applied : page.how === "whole" ? corners.wholeUsed : t.edgesFound}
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
                      aria-label={t.moveEarlier}
                      title={t.moveEarlier}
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
                      aria-label={t.moveLater}
                      title={t.moveLater}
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
                {unwritten && writing.state === "late" && <FetchingNote text={ui.loadingWriting} progress={writing.progress} locale={locale} />}
                {page.blurry && (
                  <PageNote action={<ChoosePhoto label={t.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(page, f)} />}>{t.blurry}</PageNote>
                )}
              </>
            )}
          </div>

          <div className="scan-side">
            <section className="side-group" aria-label={t.fix}>
              <button type="button" className={`btn fix-toggle${fixOn ? " is-on" : ""}`} aria-pressed={fixOn} disabled={busy} onClick={() => void toggleFix()}>
                <Icon name={fixOn ? "check" : "sparkle"} />
                {t.fix}
              </button>
              <p className="field-hint">{t.fixHint}</p>
              {fixOn && page?.measured && (
                <div className="fix-result">
                  <p className="fix-title">{anyDetected ? t.fixApplied : t.fixNone}</p>
                  <div className="chips" role="group" aria-label={t.fixApplied}>
                    {fixChips.map((f) => {
                      const on = fixes.includes(f);
                      return (
                        <button key={f} type="button" className={`chip chip-toggle${on ? " is-selected" : ""}`} aria-pressed={on} disabled={busy} onClick={() => toggleOneFix(f)}>
                          <Icon name={on ? "check" : "plus"} size={16} />
                          {t.fixes[f]}
                        </button>
                      );
                    })}
                  </div>
                  <p className="field-hint">{t.fixChipsHint}</p>
                </div>
              )}
            </section>
            <fieldset className="side-group adjust" disabled={busy}>
              <legend>{t.adjust}</legend>
              <button
                type="button"
                className="btn btn-text btn-small adjust-reset"
                disabled={isNeutral(adjust)}
                onClick={() => {
                  setAdjust(NO_ADJUSTMENTS);
                  changed();
                }}
              >
                <Icon name="reset" size={18} />
                {t.reset}
              </button>
              <Slider label={t.brightness} min={-100} max={100} step={5} value={adjust.brightness} display={signed(adjust.brightness)} onChange={(v) => (setAdjust((a) => ({ ...a, brightness: v })), changed())} />
              <Slider label={t.contrast} min={-100} max={100} step={5} value={adjust.contrast} display={signed(adjust.contrast)} onChange={(v) => (setAdjust((a) => ({ ...a, contrast: v })), changed())} />
              <Slider label={t.sharpness} min={0} max={100} step={5} value={adjust.sharpness} display={String(adjust.sharpness)} onChange={(v) => (setAdjust((a) => ({ ...a, sharpness: v })), changed())} />
            </fieldset>
          </div>

          <LookStrip<LookId>
            legend={t.look}
            hint={pages.length > 1 ? t.lookHint : undefined}
            value={look}
            disabled={busy}
            onChange={(v) => {
              setLook(v);
              changed();
            }}
            options={looks.map((l) => ({ value: l, label: lookName(l), thumb: tileImages[l] ?? null }))}
            footer={look === "auto" && page ? <p className="look-note">{fmt(t.autoPicked, { name: ui.filters[page.auto] })}</p> : undefined}
          />

          <div className="scan-pages">
            <h3 className="group-title">{plural(locale, pages.length, ui.pages)}</h3>
            <PageStrip
              label={plural(locale, pages.length, ui.pages)}
              pages={pages.map((p) => ({ id: p.id, thumb: thumbs[p.id]?.image ?? null, warning: p.check ? corners.needsCheck : undefined }))}
              selected={selected}
              showLabel={(n) => fmt(t.showPage, { n })}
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
      <StatusLine status={task.status} ui={ui} onStop={task.stop} reading={reading} readingWords={t.reading} />
      {pdfBytes && pages[0] && (
        <div className="result stack">
          <Banner tone="success">
            <p>
              {fmt(ui.ready, { name: outputName(pages[0].name, "scan", "pdf") })} {formatSize(pdfBytes.length, locale)}
            </p>
          </Banner>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}
