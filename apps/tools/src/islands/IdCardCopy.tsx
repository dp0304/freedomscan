import type { CopyWarningCode, Quad } from "@freedomscan/imaging";
import type { JpegPage } from "@freedomscan/pdf/photos";
import type { Locale } from "@freedomscan/schema";
import { useEffect, useId, useRef, useState } from "react";
import { counted, fmt, formatSize } from "../i18n/format.ts";
import type { CopiesUi, PagesUi, SharedUi } from "../i18n/types.ts";
import type { Picture } from "../lib/browser/picture.ts";
import { MIME, downloadBytes } from "../lib/browser/download.ts";
import { defaultPaper, outputName, withJpegDpi } from "../lib/files.ts";
import type { Card, CopySheets, CopyWish } from "../lib/photo/cards.ts";
import type { AskOptions } from "../lib/jobs/client.ts";
import type { Photo } from "../lib/photo/engine.ts";
import { moveItem } from "../lib/pure.ts";
import {
  COPY_LOOKS,
  CUSTOM_MM,
  type CopyDocChoice,
  type CopyLook,
  type Rotation,
  expectFor,
  formatMm,
  fullQuad,
  groupRuns,
  insetQuad,
  isCardSize,
  isFullFrame,
  mmField,
  parseCustomSize,
  parseMm,
  turn,
} from "../lib/scan.ts";
import { Icon } from "./shared/Icon.tsx";
import { type CornerCheck, type CornerSource, type EditorState, useFresh, useReading } from "./shared/capture.ts";
import { Banner, ChoiceChips, DownloadButton, FilePicker, KeepInLibrary, PrivacyInline, StatusLine } from "./shared/components.tsx";
import { ChoosePhoto, CornerEditor, PageNote } from "./shared/corners.tsx";
import { nextId, pagesToPdf, work } from "./shared/engine.ts";
import { Paper } from "./shared/scan.tsx";
import { cantOpen, useTask } from "./shared/useTask.ts";

/**
 * True-size copies (§8.7): ID cards front and back, passport photo pages, licences, visas… on
 * A4 / Letter at their physical size (@freedomscan/imaging `layoutCopies`), with a gray outline
 * that marks the real size and an optional diagonal watermark.
 *
 * Each photo is flattened (edges + perspective, with the shape prior of its document type) and, when
 * it has a machine-readable zone, turned upright by it. A passport photo page is found straight from
 * its MRZ (`passportDataPageQuad`: ICAO print position, sides snapped to the page edges) and warped at
 * 125 : 88, from the raw photo, whether the photo shows the page or the whole open booklet; no outline
 * detection or corner check then. Otherwise a missing or unreliable outline opens the corner editor.
 * Two cards are put front above back (`orderCardSides`).
 *
 * The page is laid out live at 300 dpi, so the preview is exactly what downloads; the pixels are worked on away from
 * this page's thread (`work`, lib/photo/cards.ts).
 */

/** One entry of the document-type picker (resolved and localized at build time). */
export interface CopyDocOption {
  id: CopyDocChoice;
  name: string;
  /** Localized group label (an `<optgroup>`); consecutive options share it. */
  group: string;
  widthMm: number;
  heightMm: number;
  /** "85.6 × 54 mm"; empty for "custom". */
  sizeLabel: string;
  /** false: a commonly used size, not checked against an issuing specification. */
  verified: boolean;
}

export interface IdCardCopyProps {
  locale: Locale;
  ui: SharedUi;
  t: CopiesUi;
  pages: PagesUi;
  appUrl: string | null;
  docs: CopyDocOption[];
  defaultDoc: CopyDocChoice;
  /** Under the picker: what to photograph (ID card page vs passport page). */
  note: string;
}

type PaperSize = "A4" | "Letter";
type Side = "front" | "back" | "unknown";

/** Document type of one photo, with the custom-size fields (text as typed + last usable size). */
interface DocState {
  doc: CopyDocChoice;
  customW: string;
  customH: string;
  custom: { width: number; height: number };
}

interface Item extends DocState {
  id: string;
  fileName: string;
  file: Photo;
  /** Size of the decoded photo: the corners' coordinate space. */
  photoW: number;
  photoH: number;
  /** Detected outline (screen order), or null: where the corner editor starts. */
  outline: Quad | null;
  /** Corners in use (screen order); null = the whole photo. */
  quad: Quad | null;
  how: CornerSource;
  check: CornerCheck | null;
  blurry: boolean;
  /** Clockwise turn that makes the document upright, from its MRZ (0 without one). */
  upright: Rotation;
  /** The flattened document is taller than wide. */
  tall: boolean;
  thumb: Picture;
  side: Side;
  rotation: Rotation;
}

/** The sheets as shown, and which items are on them. */
interface Layout extends CopySheets {
  ids: string[];
}

const DPI = 300;
/** A watermark is typed, not chosen. */
const TYPING_MS = 250;
/** Swap two cards only when the side evidence is clear (`orderCardSides` confidence). */
const ORDER_MIN_CONFIDENCE = 0.2;

const cardOf = ({ id, file, quad, how, upright }: Item): Card => ({ id, photo: file, quad, how, upright });

function sizeOf(state: DocState, docs: CopyDocOption[]): { width: number; height: number } {
  if (state.doc === "custom") return state.custom;
  const d = docs.find((x) => x.id === state.doc);
  return d ? { width: d.widthMm, height: d.heightMm } : state.custom;
}

function initialDoc(choice: CopyDocChoice, docs: CopyDocOption[]): DocState {
  const d = docs.find((x) => x.id === choice && x.id !== "custom") ?? docs[0];
  const width = d?.widthMm || 85.6;
  const height = d?.heightMm || 54;
  return { doc: choice, customW: mmField(width), customH: mmField(height), custom: { width, height } };
}

/** Choosing "custom" starts from the size of the type chosen before. */
function chooseDoc(state: DocState, doc: CopyDocChoice, docs: CopyDocOption[]): DocState {
  if (doc !== "custom" || state.doc === "custom") return { ...state, doc };
  const s = sizeOf(state, docs);
  return { doc, customW: mmField(s.width), customH: mmField(s.height), custom: s };
}

function typeCustom(state: DocState, customW: string, customH: string): DocState {
  return { ...state, customW, customH, custom: parseCustomSize(customW, customH) ?? state.custom };
}

/** Two sentences in one line: no space between them in Chinese and Japanese. */
const joinSentences = (locale: string, a: string, b: string) => (/^(zh|ja)/.test(locale) ? `${a}${b}` : `${a} ${b}`);

const isPassportDoc = (doc: CopyDocChoice) => doc === "passport" || doc === "id3";

const isCardDoc = (state: DocState, docs: CopyDocOption[]) => {
  const s = sizeOf(state, docs);
  return isCardSize({ widthMm: s.width, heightMm: s.height });
};

export default function IdCardCopy(props: IdCardCopyProps) {
  const { locale, ui, t, docs } = props;
  const pagesUi = props.pages;
  const task = useTask(ui);
  const [items, setItems] = useState<Item[]>([]);
  const [firstDoc, setFirstDoc] = useState<DocState>(() => initialDoc(props.defaultDoc, docs));
  const [look, setLook] = useState<CopyLook>("auto");
  const [paper, setPaper] = useState<PaperSize>("A4");
  const [watermark, setWatermark] = useState("");
  /** The same, once the typing stops. */
  const [wm, setWm] = useState("");
  const [ordered, setOrdered] = useState(false);
  const [pdfSize, setPdfSize] = useState<number | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const userOrdered = useRef(false);
  const watermarkId = useId();
  const watermarkHintId = useId();

  useEffect(() => setPaper(defaultPaper(navigator.languages ?? [navigator.language])), []);

  const busy = task.busy;
  const latest = useRef(items);
  latest.current = items;
  useEffect(() => {
    const typed = setTimeout(() => setWm(watermark.trim()), TYPING_MS);
    return () => clearTimeout(typed);
  }, [watermark]);

  /**
   * A photo file → an item. A passport page comes straight from its MRZ when it has a TD3 one; any
   * other photo is flattened along its detected outline (with the document type's shape prior), and
   * an unsure or missing outline is used for now and flagged for the corner editor.
   */
  async function readItem(file: File, doc: DocState, opts: AskOptions): Promise<Item> {
    const id = nextId("doc");
    const photo: Photo = { id: nextId("photo"), file };
    const { width, height, ...seen } = await work("readCard", { id, photo, expect: expectFor(doc.doc, sizeOf(doc, docs)), passport: isPassportDoc(doc.doc) }, opts);
    return { doc: doc.doc, customW: doc.customW, customH: doc.customH, custom: doc.custom, id, fileName: file.name, file: photo, photoW: width, photoH: height, rotation: 0, ...seen };
  }

  const reading = useReading<Item>(ui, locale, {
    read(file, opts) {
      return readItem(file, latest.current.at(-1) ?? firstDoc, opts);
    },
    add(next) {
      latest.current = [...latest.current, next];
      setItems((prev) => [...prev, next]);
    },
    async end() {
      // Two cards: front above back, the usual photocopy (unless the user has ordered them).
      const [a, b, more] = latest.current;
      if (userOrdered.current || more || !a || !b || !isCardDoc(a, docs) || !isCardDoc(b, docs)) return;
      const r = await work("orderCards", { cards: [cardOf(a), cardOf(b)] }).catch(() => null);
      if (latest.current.map((x) => x.id).join() !== `${a.id},${b.id}`) return;
      if (r?.swapped && r.confidence >= ORDER_MIN_CONFIDENCE) setItems([b, a]);
      setOrdered([a.side, b.side].sort().join() === "back,front");
    },
  });

  // The sheets at print resolution. Photos come in twos, front and back: they are laid out once all are read.
  const wish: CopyWish = {
    items: items.map((it) => ({ card: cardOf(it), rotation: it.rotation, mm: sizeOf(it, docs), ...(it.doc === "custom" ? {} : { sizeId: it.doc }) })),
    look,
    paper: paper === "A4" ? "a4" : "letter",
    watermark: wm,
  };
  const layoutKey = JSON.stringify([wish.items.map(({ card, ...rest }) => [card.id, rest]), look, paper, wm]);
  const fresh = useFresh(
    items.length && !reading.now ? layoutKey : null,
    "",
    { wish, ids: items.map((it) => it.id) },
    async ({ wish, ids }, opts): Promise<Layout> => ({ ids, ...(await work("copies", wish, opts)) }),
    task.fail,
  );
  const layout = items.length ? fresh.value : null;
  const building = fresh.busy || !!reading.now;
  useEffect(() => setPdfSize(null), [layoutKey]);
  const thumbOf = (it: Item): Picture => layout?.thumbs[layout.ids.indexOf(it.id)] ?? it.thumb;
  const warningsOf = (it: Item): CopyWarningCode[] => (layout ? [...new Set(layout.warnings.filter((w) => layout.ids[w.item] === it.id).map((w) => w.code))] : []);
  const sizeLabelOf = (it: Item): string => {
    const mm = sizeOf(it, docs);
    const option = docs.find((d) => d.id === it.doc);
    return it.doc === "custom" || !option ? formatMm(mm.width, mm.height, locale) : option.sizeLabel;
  };

  /** "Choose another photo": the item is read again from the new file, same place and type. */
  async function replacePhoto(it: Item, file: File) {
    const next = await task.run(async (progress, job) => {
      progress(ui.steps.open);
      return readItem(file, it, { signal: job.signal, onMark: job.part(0, 1), rank: 1 }).catch((e) => Promise.reject(cantOpen(e, file.name, ui)));
    });
    if (!next) return;
    setEditor(null);
    setItems((prev) => prev.map((x) => (x.id === it.id ? next : x)));
    task.reset();
  }

  // The corner editor opens by itself for the first photo whose corners need checking.
  useEffect(() => {
    if (task.busy) return;
    if (editor && !items.some((x) => x.id === editor.id)) {
      setEditor(null);
      return;
    }
    if (editor) return;
    const next = items.find((x) => x.check);
    if (next) void openEditor(next, false);
  }, [items, task.busy, editor]);

  async function openEditor(it: Item, manual: boolean) {
    try {
      const photo = await work("photo", { photo: it.file }, { rank: 0 });
      if (latest.current.some((x) => x.id === it.id)) setEditor({ id: it.id, photo, manual });
    } catch (err) {
      task.fail(cantOpen(err, it.fileName, ui));
    }
  }

  /** Apply the editor's corners: flatten again, turn upright (new id, so the copy is prepared again). */
  async function applyCorners(it: Item, q: Quad) {
    const next = await task.run(async (_, job): Promise<Item> => {
      const whole = isFullFrame(q, it.photoW, it.photoH);
      const item: Item = { ...it, id: nextId("doc"), quad: whole ? null : q, how: whole ? "whole" : "manual", check: null };
      return { ...item, ...(await work("cutCard", { card: cardOf(item) }, { signal: job.signal, onMark: job.part(0, 1), rank: 0 })) };
    });
    if (!next) return;
    setItems((prev) => prev.map((x) => (x.id === it.id ? next : x)));
    setEditor(null);
    task.reset();
  }

  function update(id: string, patch: Partial<Item>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function move(id: string, delta: -1 | 1) {
    userOrdered.current = true;
    setOrdered(false);
    setItems((prev) => moveItem(prev, id, delta));
  }

  function remove(id: string) {
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  function startOver() {
    reading.clear();
    setItems([]);
    setOrdered(false);
    setPdfSize(null);
    setEditor(null);
    userOrdered.current = false;
    task.reset();
  }

  const baseName = items[0]?.fileName ?? "copy";
  const fileName = (ext: "pdf" | "jpg", page?: number) => outputName(baseName, page ? `copy-${page}` : "copy", ext);

  const sheetCount = layout?.previews.length ?? 0;
  async function sheetJpeg(page: number, opts: AskOptions): Promise<Uint8Array> {
    const bytes = await work("copySheet", { ...wish, page }, opts);
    if (!bytes) throw new Error(`no sheet ${page}`);
    return bytes;
  }

  async function downloadPdf() {
    const bytes = await task.run(async (progress, job) => {
      const sheets: JpegPage[] = [];
      for (let i = 0; i < sheetCount; i++) {
        progress(counted(pagesUi.preparing, i + 1, sheetCount, ui.working));
        sheets.push({ bytes: await sheetJpeg(i, { signal: job.signal, onMark: job.part(i, sheetCount), rank: 1 }), dpi: DPI, size: paper });
      }
      return pagesToPdf(sheets, baseName);
    });
    if (bytes) {
      setPdfSize(bytes.length);
      downloadBytes(bytes, fileName("pdf"), MIME.pdf);
    }
  }

  async function downloadJpg(index: number) {
    const bytes = await task.run(async (_, job) => withJpegDpi(await sheetJpeg(index, { signal: job.signal, onMark: job.part(0, 1), rank: 1 }), DPI));
    if (bytes) downloadBytes(bytes, fileName("jpg", sheetCount > 1 ? index + 1 : undefined), MIME.jpg);
  }

  const itemLabel = (it: Item, i: number) => {
    if (isCardDoc(it, docs) && it.side !== "unknown") return it.side === "front" ? t.front : t.back;
    return fmt(t.itemN, { n: i + 1 });
  };
  const sheets = layout?.previews ?? [];
  const sheetLabel = (i: number) => (sheets.length > 1 ? fmt(pagesUi.pageOf, { n: i + 1, total: sheets.length }) : ui.preview);
  const corners = pagesUi.corners;
  const editing = editor ? items.find((x) => x.id === editor.id) : undefined;
  const editingIndex = editing ? items.indexOf(editing) : -1;
  /** Downloads wait while any photo's corners still need checking. */
  const pending = items.some((x) => x.check);

  return (
    <div className="tool-ui">
      {items.length === 0 ? (
        <div className="stack">
          <DocPicker label={t.docType} t={t} docs={docs} state={firstDoc} disabled={busy} onChange={setFirstDoc} />
          <FilePicker
            accept="image/*"
            multiple
            camera
            label={ui.chooseFiles}
            cameraLabel={ui.takePhoto}
            hint={ui.dropHint}
            note={props.note}
            onFiles={reading.take}
            disabled={busy}
          />
        </div>
      ) : editing && editor ? (
        <div className="copies-cornering">
          <CornerEditor
            key={editor.id}
            ui={corners}
            label={itemLabel(editing, editingIndex)}
            photo={editor.photo}
            width={editing.photoW}
            height={editing.photoH}
            start={editing.outline ?? insetQuad(editing.photoW, editing.photoH)}
            current={editor.manual ? (editing.quad ?? fullQuad(editing.photoW, editing.photoH)) : undefined}
            reason={editor.manual ? undefined : (editing.check ?? undefined)}
            busy={busy}
            note={
              editing.blurry ? (
                <PageNote action={<ChoosePhoto label={pagesUi.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(editing, f)} />}>
                  {pagesUi.blurry}
                </PageNote>
              ) : undefined
            }
            onApply={(q) => void applyCorners(editing, q)}
            onCancel={editor.manual ? () => setEditor(null) : undefined}
          />
        </div>
      ) : (
        <div className="copies">
          <div className="copies-setup">
            {ordered && (
              <p className="copy-note">
                <Icon name="info" size={18} />
                <span>{t.ordered}</span>
              </p>
            )}
            <ol className="copy-items">
              {items.map((it, i) => {
                const label = itemLabel(it, i);
                const notes: { tone: "info" | "warn"; text: string }[] = [];
                if (it.check) notes.push({ tone: "warn", text: corners.needsCheck });
                if (it.how === "mrz") notes.push({ tone: "info", text: t.dataPage });
                if (it.how === "manual") notes.push({ tone: "info", text: corners.applied });
                if (it.how === "whole") notes.push({ tone: "info", text: corners.wholeUsed });
                if (it.upright !== 0) notes.push({ tone: "info", text: t.turned });
                // A passport not found by its MRZ and taller than wide: most likely the whole open booklet.
                if (isPassportDoc(it.doc) && it.how !== "mrz" && it.tall) notes.push({ tone: "warn", text: t.booklet });
                for (const code of warningsOf(it)) {
                  notes.push({ tone: code === "unverified_size" ? "info" : "warn", text: fmt(t.warnings[code], { name: label, size: sizeLabelOf(it) }) });
                }
                return (
                  <li key={it.id} className="copy-item">
                    <div className="copy-thumb">
                      <Paper image={thumbOf(it)} />
                    </div>
                    <div className="copy-main">
                      <div className="copy-head">
                        <p className="copy-title">
                          {label}
                          {label !== fmt(t.itemN, { n: i + 1 }) && <span className="visually-hidden"> ({fmt(t.itemN, { n: i + 1 })})</span>}
                        </p>
                        <div className="copy-tools" role="group" aria-label={label}>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy}
                            aria-label={`${corners.adjust}: ${label}`}
                            title={corners.adjust}
                            onClick={() => void openEditor(it, true)}
                          >
                            <Icon name="corners" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy}
                            aria-label={`${ui.rotate}: ${label}`}
                            title={ui.rotate}
                            onClick={() => update(it.id, { rotation: turn(it.rotation) })}
                          >
                            <Icon name="rotate" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy || i === 0}
                            aria-label={`${ui.moveUp}: ${label}`}
                            title={ui.moveUp}
                            onClick={() => move(it.id, -1)}
                          >
                            <Icon name="up" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy || i === items.length - 1}
                            aria-label={`${ui.moveDown}: ${label}`}
                            title={ui.moveDown}
                            onClick={() => move(it.id, 1)}
                          >
                            <Icon name="down" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            disabled={busy}
                            aria-label={`${ui.remove}: ${label}`}
                            title={ui.remove}
                            onClick={() => remove(it.id)}
                          >
                            <Icon name="close" />
                          </button>
                        </div>
                      </div>
                      <DocPicker label={t.docType} t={t} docs={docs} state={it} disabled={busy} onChange={(s) => update(it.id, s)} />
                      {(notes.length > 0 || it.blurry) && (
                        <ul className="copy-notes">
                          {notes.map((n) => (
                            <li key={n.text} className={`copy-note is-${n.tone}`}>
                              <Icon name={n.tone === "warn" ? "warn" : "info"} size={18} />
                              <span>{n.text}</span>
                            </li>
                          ))}
                          {it.blurry && (
                            <li>
                              <PageNote action={<ChoosePhoto label={pagesUi.chooseAnother} disabled={busy} onFile={(f) => void replacePhoto(it, f)} />}>
                                {pagesUi.blurry}
                              </PageNote>
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            <FilePicker
              accept="image/*"
              multiple
              camera
              compact
              label={ui.addMore}
              cameraLabel={ui.takePhoto}
              onFiles={reading.take}
              disabled={busy}
            />
            <ChoiceChips<CopyLook>
              legend={t.look}
              value={look}
              disabled={busy}
              onChange={setLook}
              options={COPY_LOOKS.map((l) => ({ value: l, label: ui.filters[l] }))}
            />
            <div className="field">
              <label htmlFor={watermarkId}>{t.watermark}</label>
              <input
                id={watermarkId}
                type="text"
                className="input"
                value={watermark}
                maxLength={80}
                placeholder={t.watermarkPlaceholder}
                aria-describedby={watermarkHintId}
                onChange={(e) => setWatermark(e.currentTarget.value)}
              />
              <p className="field-hint" id={watermarkHintId}>
                {t.watermarkHint}
              </p>
            </div>
            <ChoiceChips<PaperSize>
              legend={ui.paperSize}
              value={paper}
              disabled={busy}
              onChange={setPaper}
              options={[
                { value: "A4", label: ui.paperA4 },
                { value: "Letter", label: ui.paperLetter },
              ]}
            />
          </div>

          <section className="copies-preview" aria-label={ui.preview}>
            <div className="sheets" aria-busy={building}>
              {sheets.length === 0 ? (
                <figure className="sheet">
                  <Paper image={null} className={paper === "A4" ? "sheet-a4" : "sheet-letter"} />
                </figure>
              ) : (
                sheets.map((img, i) => (
                  <figure key={i} className="sheet">
                    <Paper image={img} label={sheetLabel(i)} />
                    {sheets.length > 1 && <figcaption aria-hidden="true">{sheetLabel(i)}</figcaption>}
                  </figure>
                ))
              )}
              {building && (
                <span className="stage-busy" aria-hidden="true">
                  <span className="spinner" />
                </span>
              )}
            </div>
            <p className="copy-note">
              <Icon name="info" size={18} />
              <span>{joinSentences(locale, t.outline, t.printNote)}</span>
            </p>
            {pending && (
              <p className="copy-note is-warn">
                <Icon name="warn" size={18} />
                <span>{corners.pending}</span>
              </p>
            )}
            <div className="actions">
              <DownloadButton label={ui.downloadPdf} onClick={() => void downloadPdf()} disabled={busy || building || !layout || pending} />
              {sheets.map((_, i, all) => (
                <DownloadButton
                  key={i}
                  secondary
                  label={all.length > 1 ? fmt(t.downloadPageJpg, { n: i + 1 }) : ui.downloadJpg}
                  onClick={() => void downloadJpg(i)}
                  disabled={busy || building || pending}
                />
              ))}
              <button type="button" className="btn btn-text" disabled={busy} onClick={startOver}>
                {ui.startOver}
              </button>
            </div>
          </section>
        </div>
      )}
      <StatusLine status={task.status} ui={ui} onStop={task.stop} reading={reading} readingWords={pagesUi.reading} />
      {pdfSize !== null && (
        <div className="result stack">
          <Banner tone="success">
            <p>
              {fmt(ui.ready, { name: fileName("pdf") })} {formatSize(pdfSize, locale)}
            </p>
          </Banner>
          <KeepInLibrary ui={ui} appUrl={props.appUrl} />
        </div>
      )}
      <PrivacyInline ui={ui} />
    </div>
  );
}

/** Document-type `<select>` (grouped) with the two millimetre fields for a custom size. */
function DocPicker(props: {
  label: string;
  t: CopiesUi;
  docs: CopyDocOption[];
  state: DocState;
  disabled?: boolean;
  onChange(next: DocState): void;
}) {
  const { t, docs, state } = props;
  const selectId = useId();
  const wId = useId();
  const hId = useId();
  const sizeId = useId();
  const w = parseMm(state.customW) !== null;
  const h = parseMm(state.customH) !== null;
  const current = docs.find((d) => d.id === state.doc);
  return (
    <div className="doc-picker">
      <div className="field">
        <label htmlFor={selectId}>{props.label}</label>
        <select
          id={selectId}
          className="input select"
          value={state.doc}
          aria-describedby={current?.sizeLabel ? sizeId : undefined}
          disabled={props.disabled}
          onChange={(e) => props.onChange(chooseDoc(state, e.currentTarget.value as CopyDocChoice, docs))}
        >
          {groupRuns(docs).map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.items.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {current?.sizeLabel && (
          <p className="doc-size" id={sizeId}>
            {current.sizeLabel}
          </p>
        )}
      </div>
      {state.doc === "custom" && (
        <div className="custom-size">
          <div className="field">
            <label htmlFor={wId}>{t.widthMm}</label>
            <input
              id={wId}
              type="text"
              inputMode="decimal"
              className="input input-mm"
              value={state.customW}
              aria-invalid={!w}
              disabled={props.disabled}
              placeholder={`${CUSTOM_MM.min}–${CUSTOM_MM.max}`}
              onChange={(e) => props.onChange(typeCustom(state, e.currentTarget.value, state.customH))}
            />
          </div>
          <span className="custom-times" aria-hidden="true">
            ×
          </span>
          <div className="field">
            <label htmlFor={hId}>{t.heightMm}</label>
            <input
              id={hId}
              type="text"
              inputMode="decimal"
              className="input input-mm"
              value={state.customH}
              aria-invalid={!h}
              disabled={props.disabled}
              placeholder={`${CUSTOM_MM.min}–${CUSTOM_MM.max}`}
              onChange={(e) => props.onChange(typeCustom(state, state.customW, e.currentTarget.value))}
            />
          </div>
        </div>
      )}
    </div>
  );
}
