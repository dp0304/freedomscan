import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Box, DocumentSummary, Field } from "@freedomscan/schema";
import { Banner, Button, DocumentCard, Icon, Spinner, TextField, useToast } from "@freedomscan/ui";
import { paths, tk, toolInfo, type ToolId, type ToolInfo } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { DocFacts, nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { DropZone } from "../../components/DropZone.tsx";
import { displayPath } from "../../components/folders.tsx";
import { Place, usePlaceHeight } from "../../components/LongList.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isUnder, said } from "@freedomscan/pdf/said";
import { isPdfError } from "@freedomscan/pdf/setup";
import { isImageFile, isPdfFile } from "../../lib/codec.ts";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { estimatePageCount } from "../../lib/miniPdf.ts";
import { openPdf } from "../../lib/pdfjs.ts";

/** The tool whose page is open: gives the drop zone its picture. */
const CurrentTool = createContext<ToolInfo | undefined>(undefined);

/** The document of the address (`?doc=<id>`) that the open tool got already: "another file" and "add more" start empty. */
const HandedOver = createContext<RefObject<string | null>>({ current: null });

/** Page frame for a tool: its picture, one line about it, and the note that it runs in this browser. */
export function ToolLayout({ id, privacy, children }: { id: ToolId; /** Where its files go, of a tool that keeps something of them on a server. */ privacy?: string | undefined; children: ReactNode }) {
  const { t } = useI18n();
  const info = toolInfo(id);
  const handedOver = useRef<string | null>(null);
  return (
    <div className="page page--tool" data-hue={info?.hue}>
      <PageHeader title={t(tk(id, "title"))} back={{ to: paths.tools, label: t("nav.tools") }}>
        <div className="tool-intro">
          {info ? <ArtIcon name={info.art} size={56} /> : null}
          <div className="tool-intro__text">
            <p className="tool-intro__desc">{t(tk(id, "desc"))}</p>
            <p className="tool-privacy">
              <Icon name="lock" size={14} strokeWidth={2} /> {privacy ?? t("tools.common.private")}
            </p>
          </div>
        </div>
      </PageHeader>
      <CurrentTool value={info}>
        <HandedOver value={handedOver}>{children}</HandedOver>
      </CurrentTool>
    </div>
  );
}

/** Where a tool takes its files: the drop zone with the picture of what the tool gives back. */
export function FileDrop(props: Omit<ComponentProps<typeof DropZone>, "scene" | "children">) {
  return <DropZone {...props} scene={use(CurrentTool)?.scene} />;
}

export interface PdfSource {
  name: string;
  bytes: Uint8Array;
  pages: number;
  /** Library document this came from (for "save as new version"), and which of its versions. */
  documentId?: string;
  version?: number;
  /** It opens only with a password. */
  locked?: boolean;
}

async function sourceOf(name: string, bytes: Uint8Array, from: Pick<PdfSource, "documentId" | "version"> = {}): Promise<PdfSource> {
  const base = { name, bytes, ...from };
  try {
    const { pageCount, encrypted } = await (await import("@freedomscan/pdf")).getPdfInfo(bytes);
    return { ...base, pages: pageCount, ...(encrypted ? { locked: true } : {}) };
  } catch (e) {
    // Refused here, before a blank page stands for it above a button that fails.
    const pages = await pagesSeen(bytes);
    if (!pages) throw e;
    return { ...base, pages };
  }
}

/** The viewer puts up with more than the library does. 0: it can't open the file either. */
async function pagesSeen(bytes: Uint8Array): Promise<number> {
  try {
    const doc = await openPdf(bytes);
    const pages = doc.numPages;
    await doc.loadingTask.destroy();
    return pages;
  } catch {
    return 0;
  }
}

/** The file without its password. The empty one opens files that only forbid things. */
async function unlocked(source: PdfSource, password: string): Promise<PdfSource> {
  const { locked: _, ...rest } = source;
  const pdf = await import("@freedomscan/pdf");
  const bytes = await pdf.decryptPdf(source.bytes, password);
  // (closed, it does not say how many pages it has)
  return { ...rest, bytes, pages: source.pages || (await pdf.getPdfInfo(bytes)).pageCount };
}

/** A PDF from this device. */
export const toSource = async (file: File) => sourceOf(file.name.replace(/\.pdf$/i, ""), new Uint8Array(await file.arrayBuffer()));

const isPhoto = (f: File) => isImageFile(f) && !isPdfFile(f);

/** Photos are cut out and flattened, and all of them make one document. */
async function photoSource(photos: File[]): Promise<PdfSource> {
  const { photosToPdf } = await import("../upload/ingest.ts");
  const name = baseName(photos[0]!.name);
  return { name, ...(await photosToPdf(photos, name)) };
}

/** A file with a password is opened before the tool gets to see it. */
function Unlock({ source, onOpen, onCancel }: { source: PdfSource; onOpen: (source: PdfSource) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const { run, busy, error } = useToolRunner();
  return (
    <form
      className="unlock"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => onOpen(await unlocked(source, password)));
      }}
    >
      <Icon name="lock" size={28} />
      <h2 className="unlock__title">{t("tools.locked.title", { name: source.name })}</h2>
      <TextField
        label={t("tools.protect.password")}
        type="password"
        reveal={{ show: t("act.showPassword"), hide: t("act.hidePassword") }}
        autoComplete="off"
        autoFocus
        value={password}
        onChange={(e) => setPassword(e.currentTarget.value)}
        {...(error ? { error } : { hint: t("tools.locked.note") })}
      />
      <div className="tool-actions">
        <Button type="submit" variant="primary" disabled={!password} loading={busy}>
          {t("act.open")}
        </Button>
        <Button variant="text" onClick={onCancel}>
          {t("act.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Documents shown before "show all". */
const LIBRARY_FIRST = 12;
const NOTHING: { whole: boolean; all: DocumentSummary[] } = { whole: false, all: [] };

interface PickOptions {
  /** Pictures too: made into a document, or handed over just as they are ("untouched"). */
  photos?: boolean | "untouched";
  locked?: boolean;
  onPick: (sources: PdfSource[], photos: File[]) => void;
}

/** Files on their way to a tool: opened, made of photos, and with a password only after somebody has typed it (`unlock`). */
export function usePick({ photos = false, locked = false, onPick }: PickOptions) {
  const { data } = useServices();
  const { t, fmt } = useI18n();
  const toast = useToast();
  /** What was picked, while one of the files still wants its password. */
  const [waiting, setWaiting] = useState<{ sources: PdfSource[]; photos: File[] } | null>(null);
  const { run, busy, error } = useToolRunner();

  const take = async (sources: PdfSource[], pictures: File[] = []) => {
    const open = locked ? sources : await Promise.all(sources.map((s) => (s.locked ? unlocked(s, "").catch(() => s) : s)));
    if (!locked && open.some((s) => s.locked)) return setWaiting({ sources: open, photos: pictures });
    setWaiting(null);
    onPick(open, pictures);
  };
  /** `version`: not the latest one. */
  const fromLibrary = (id: string, version?: number) =>
    run(async () => {
      const d = await data.getDocument(id);
      const of = version ?? d.versionNumber;
      await take([await sourceOf(d.title, await data.getDocumentFile(id, version), { documentId: id, version: of })]);
    });
  const fromFiles = (files: File[]) =>
    run(async () => {
      const pictures = files.filter(isPhoto);
      const others = files.filter((f) => !isPhoto(f));
      const opened = await Promise.allSettled(others.map(toSource));
      const sources = opened.flatMap((o) => (o.status === "fulfilled" ? [o.value] : []));
      const refused = opened.flatMap((o, i) => (o.status === "rejected" ? [{ name: others[i]!.name, why: o.reason as unknown }] : []));
      if (refused.length && !sources.length && !pictures.length) throw refused[0]!.why;
      // One damaged file among many is no reason to choose all the others again.
      if (refused.length) toast.show({ message: t("upload.failed", { name: fmt.list(refused.map((r) => r.name)), reason: t("err.unreadable") }), tone: "error" });
      if (photos === "untouched") return take(sources, pictures);
      await take(pictures.length ? [...sources, await photoSource(pictures)] : sources);
    });
  const closed = waiting?.sources.find((s) => s.locked);
  const unlock =
    waiting && closed ? (
      <Unlock key={waiting.sources.indexOf(closed)} source={closed} onOpen={(s) => void take(waiting.sources.map((x) => (x === closed ? s : x)), waiting.photos)} onCancel={() => setWaiting(null)} />
    ) : null;
  return { fromFiles, fromLibrary, busy, error, unlock };
}

/** The document of the address (`?doc=<id>`), once: "another file" and "add more" start empty. */
export function useHandedOver(open: (id: string, search: URLSearchParams) => void): void {
  const { search } = useLocation();
  const handedOver = use(HandedOver);
  useEffect(() => {
    const params = new URLSearchParams(search);
    const id = params.get("doc");
    if (id && handedOver.current !== id) {
      handedOver.current = id;
      open(id, params);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** The library as paper thumbnails: the file is often already here. `fits`: which documents are something for this tool. */
export function LibraryPick({ title, fits, onOpen }: { title?: string; fits?: ((doc: DocumentSummary) => boolean) | undefined; onOpen: (id: string) => void }) {
  const { t, fmt } = useI18n();
  const docs = useData<typeof NOTHING>(async (ds, show) => {
    const some = (list: DocumentSummary[]) => (fits ? list.filter(fits) : list);
    // (of a long list on its way from a server the newest ones are there first)
    return { whole: true, all: some(await ds.allDocuments({ sort: "captured_at" }, (first) => show({ whole: false, all: some(first) }))) };
  }, []);
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const { whole, all } = docs.data ?? NOTHING;
  const wanted = filter.trim().toLowerCase();
  const found = useMemo(() => (wanted ? all.filter((d) => d.title.toLowerCase().includes(wanted)) : all), [all, wanted]);
  const shown = showAll || wanted ? found : found.slice(0, LIBRARY_FIRST);
  const places = usePlaceHeight(shown.length > LIBRARY_FIRST);
  if (!all.length) return null;
  return (
    <section className="library-pick" aria-labelledby="library-pick">
      <div className="library-pick__head">
        <h2 id="library-pick" className="section-header__title">
          {title ?? t("tools.common.fromLibrary")}
        </h2>
        {all.length > LIBRARY_FIRST ? (
          <TextField label={t("tools.common.filterLibrary")} hideLabel icon="search" type="search" placeholder={t("tools.common.filterLibrary")} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />
        ) : null}
      </div>
      {shown.length ? (
        <ul className="library-pick__grid" ref={places}>
          {shown.map((d, i) => (
            <Place key={d.id} at={i}>
              {() => <DocumentCard title={d.title} name={nameBeside(d.title, d.documentDate ?? d.capturedAt)} meta={<DocFacts doc={d} date={d.documentDate ?? d.capturedAt} review={false} />} thumbnail={<DocThumb doc={d} />} onOpen={() => onOpen(d.id)} />}
            </Place>
          ))}
        </ul>
      ) : whole ? (
        <p className="muted">{t("tools.common.noneFound")}</p>
      ) : null}
      {whole && shown.length < found.length ? (
        <Button variant="secondary" onClick={() => setShowAll(true)}>
          {t("tools.common.showAll", { count: fmt.number(found.length) })}
        </Button>
      ) : null}
    </section>
  );
}

interface PickerProps extends PickOptions {
  multiple?: boolean;
  label?: string;
  hint?: string;
  /** Which documents of the library are offered; without it all of them. */
  fits?: (doc: DocumentSummary) => boolean;
}

/** What a file chooser takes. */
export const PDFS = "application/pdf,.pdf";
export const PDFS_AND_PHOTOS = `${PDFS},image/*,.heic,.heif`;

/**
 * Pick PDFs (with `photos`, pictures too) from this device or from the library. `?doc=<id>` preselects a library
 * document. Files with a password are opened first, or handed over as they are with `locked`.
 */
export function PdfPicker({ multiple = false, photos = false, locked = false, onPick, label, hint, fits }: PickerProps) {
  const { t } = useI18n();
  const { fromFiles, fromLibrary, busy, error, unlock } = usePick({ photos, locked, onPick });
  useHandedOver((id) => void fromLibrary(id));
  return (
    <div className="pdf-picker">
      {busy ? (
        <div className="tool-loading">
          <Spinner size={18} /> {t("tools.common.opening")}
        </div>
      ) : (
        (unlock ?? (
          <FileDrop
            accept={photos ? PDFS_AND_PHOTOS : PDFS}
            multiple={multiple || !!photos}
            label={label ?? t(photos ? "tools.common.dropAny" : multiple ? "tools.common.dropPdfs" : "tools.common.dropPdf")}
            {...(hint ? { hint } : {})}
            onFiles={(files) => void fromFiles(files)}
          />
        ))
      )}
      <ToolStatus error={error} />
      {unlock ? null : <LibraryPick fits={fits} onOpen={(id) => void fromLibrary(id)} />}
    </div>
  );
}

const PDF_ERROR_KEYS = {
  invalid_pdf: "tools.error.invalid_pdf",
  encrypted: "tools.error.encrypted",
  wrong_password: "tools.error.wrong_password",
  font_required: "tools.error.font_required",
  page_out_of_range: "tools.error.page_out_of_range",
  unsupported_image: "tools.error.unsupported_image",
} as const satisfies Record<string, MessageKey>;

/** Runs a tool's work: busy while it runs, and an error people can act on when it fails. */
export function useToolRunner() {
  const { t } = useI18n();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        if (isPdfError(e) && e.code in PDF_ERROR_KEYS) setError(t(PDF_ERROR_KEYS[e.code as keyof typeof PDF_ERROR_KEYS]));
        else setError(errorText(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [errorText, t],
  );
  return { run, busy, error, setError };
}

export function ToolStatus({ error }: { error: string | null }) {
  return error ? <Banner tone="error">{error}</Banner> : null;
}

export interface ToolOutput {
  name: string;
  bytes: Uint8Array;
  mime: string;
  /** Pages, for saving PDFs to the library. */
  pages?: number;
}

/** "Save to documents", with the toast saying where it went. `saving`: the name of the file it is at. */
export function useSaveToLibrary() {
  const { t, locale } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (o: ToolOutput) => {
    setSaving(o.name);
    try {
      const folders = await data.listFolders();
      const inbox = folders.find((f) => f.systemKey === "inbox") ?? folders[0];
      if (!inbox) return;
      const doc = await data.createDocument({
        file: new Blob([o.bytes as BlobPart], { type: o.mime }),
        fileName: o.name,
        title: o.name.replace(/\.pdf$/i, ""),
        type: "other",
        folderId: inbox.id,
        pages: o.pages ?? estimatePageCount(o.bytes),
        source: { kind: "upload", originalFileName: o.name },
        language: locale,
      });
      toast.show({
        message: t("saved.to", { path: displayPath(doc.folderPath, t("misc.pathSep")) }),
        tone: "success",
        action: { label: t("act.open"), onClick: () => navigate(paths.doc(doc.id)) },
      });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setSaving(null);
    }
  };
  return { save, saving };
}

const pagesSaid = (text: { text: string }[]) => text.map((p) => said(p.text.split(/\s+/).map((w) => ({ text: w })), p.text));

/**
 * The finished file as the next version of the document it was made from. `blackedOut` says which places of the pages
 * nobody can read any more: what stood there is no longer among the details of the document either.
 */
function useKeepVersion(of: PdfSource | undefined, blackedOut?: (page: number, box: Box) => boolean) {
  const { t } = useI18n();
  const { data } = useServices();
  const tool = use(CurrentTool);
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [state, setState] = useState<"open" | "busy" | "kept">("open");
  if (!of?.documentId || !tool) return null;
  const id = of.documentId;
  const keep = async ({ bytes, pages }: ToolOutput) => {
    setState("busy");
    try {
      const { extractText } = await import("@freedomscan/pdf");
      const text = (await extractText(bytes)).flatMap(({ page, text: x }) => (x.trim() ? [{ page, text: x }] : []));
      const before = blackedOut ? await data.getDocumentText(id) : [];
      const doc = await data.addVersion(id, {
        file: new Blob([bytes as BlobPart], { type: "application/pdf" }),
        reason: t(tk(tool.id, "title")),
        ...(of.version ? { basedOn: of.version } : {}),
        ...(pages ? { pages } : {}),
        // Without text of its own the file says nothing: what was read on these pages still holds, unless they are others now.
        ...(text.length || blackedOut || tool.id === "pages" ? { text } : {}),
      });
      if (blackedOut) {
        const [then, now] = [pagesSaid(before), pagesSaid(text)];
        const hidden = (value: Field["value"], here = false) => isUnder(value, then, (test) => Promise.resolve(now.some(test)), here);
        const left: Field[] = [];
        for (const f of doc.fields) if (!(await hidden(f.value, Boolean(f.page && f.box && blackedOut(f.page, f.box))))) left.push(f);
        const dateGone = Boolean(doc.documentDate && (await hidden(doc.documentDate)));
        if (dateGone || left.length < doc.fields.length) await data.updateDocument(id, { fields: left, ...(dateGone ? { documentDate: null } : {}) });
      }
      setState("kept");
      toast.show({ message: t("tools.common.versionSaved"), tone: "success", action: { label: t("act.open"), onClick: () => navigate(paths.doc(id)) } });
    } catch (e) {
      setState("open");
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  return { keep, state };
}

/**
 * The finished files, the most useful one first: download, and for PDFs "Save to documents". `of`: the document it was
 * made from, if it was one of the library: the result can take its place.
 */
export function ToolResult({ outputs, note, of, blackedOut }: { outputs: ToolOutput[]; note?: ReactNode; of?: PdfSource; blackedOut?: (page: number, box: Box) => boolean }) {
  const { t, fmt } = useI18n();
  const { save, saving } = useSaveToLibrary();
  const version = useKeepVersion(of, blackedOut);
  const ref = useRef<HTMLElement>(null);
  // On a phone the settings are longer than the screen.
  useEffect(() => {
    // Newer browsers return a promise here, which must not become the effect's clean-up.
    void ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [outputs]);

  const [main, ...rest] = outputs;
  if (!main) return null;
  return (
    <section ref={ref} className="tool-result" aria-label={t("tools.common.result")}>
      <h2 className="tool-result__title">
        <Icon name="success" size={18} /> {t("tools.common.done")}
      </h2>
      {note}
      <div className="tool-result__main">
        <p className="tool-result__name">{main.name}</p>
        <p className="field-note">{fmt.bytes(main.bytes.byteLength)}</p>
        <div className="tool-actions tool-actions--panel">
          <Button variant="primary" icon="download" onClick={() => downloadBytes(main.bytes, main.name, main.mime)}>
            {t("act.download")}
          </Button>
          {version ? (
            <Button variant="secondary" icon="history" loading={version.state === "busy"} disabled={version.state === "kept"} onClick={() => void version.keep(main)}>
              {t("tools.common.saveVersion")}
            </Button>
          ) : null}
          {main.mime === "application/pdf" ? (
            <Button variant="secondary" icon="folder" loading={saving === main.name} onClick={() => void save(main)}>
              {t("tools.common.saveToLibrary")}
            </Button>
          ) : null}
        </div>
      </div>
      {rest.length ? (
        <ul className="tool-result__more">
          {rest.map((o) => (
            <li key={o.name}>
              <span className="tool-result__name">{o.name}</span>
              <span className="field-note">{fmt.bytes(o.bytes.byteLength)}</span>
              {o.mime === "application/pdf" ? (
                <Button size="sm" variant="text" icon="folder" iconOnly loading={saving === o.name} onClick={() => void save(o)}>
                  {`${t("tools.common.saveToLibrary")}: ${o.name}`}
                </Button>
              ) : null}
              <Button size="sm" variant="text" icon="download" iconOnly onClick={() => downloadBytes(o.bytes, o.name, o.mime)}>
                {`${t("act.download")}: ${o.name}`}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Render deps for @freedomscan/pdf (pdf.js rasterizer + canvas codec), created on demand. */
export async function renderDeps() {
  const [{ createPdfjsRasterizer }, { createCanvasCodec }] = await Promise.all([
    import("@freedomscan/pdf/pdfjs"),
    import("@freedomscan/pdf/canvas-codec"),
  ]);
  return { rasterizer: createPdfjsRasterizer(), codec: createCanvasCodec() };
}

/** Text in scripts the PDF fonts don't have is written by the browser, as a picture. */
export async function textPainter() {
  return (await import("@freedomscan/pdf/canvas-text")).createTextPainter();
}
