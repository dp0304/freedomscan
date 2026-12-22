import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { Box } from "@freedomscan/schema";
import { Banner, Button, Icon, SelectField, useToast } from "@freedomscan/ui";
import { paths, type ToolId } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { displayPath } from "../../components/folders.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { ComingSoon, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isNotImplemented } from "../../lib/errors.ts";
import { isPdfError } from "@freedomscan/pdf";
import { downloadBytes } from "../../lib/download.ts";
import { estimatePageCount } from "../../lib/miniPdf.ts";

export const tk = (id: ToolId, part: "title" | "desc") => `tools.${id}.${part}` as MessageKey;

/** Page frame for a tool: title, one-line description, "runs in this browser" note. */
export function ToolLayout({ id, children }: { id: ToolId; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="page page--tool">
      <PageHeader title={t(tk(id, "title"))} subtitle={t(tk(id, "desc"))} back={{ to: paths.tools, label: t("nav.tools") }} />
      <p className="tool-privacy">
        <Icon name="lock" size={16} /> {t("tools.common.private")}
      </p>
      {children}
    </div>
  );
}

/** Drop area + file chooser. Marks drops as handled so the global upload overlay ignores them. */
export function FileDrop({
  accept,
  multiple = false,
  onFiles,
  label,
  hint,
}: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  label: string;
  hint?: string;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`dropzone dropzone--tool${over ? " dropzone--over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        (e.nativeEvent as DragEvent & { fsHandled?: boolean }).fsHandled = true;
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      <Icon name="upload" size={28} />
      <p className="dropzone__title">{label}</p>
      {hint ? <p className="dropzone__hint">{hint}</p> : null}
      <Button variant="secondary" onClick={() => ref.current?.click()}>
        {t("upload.choose")}
      </Button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        aria-label={label}
        data-testid="tool-file-input"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}

export interface PdfSource {
  name: string;
  bytes: Uint8Array;
  pages: number;
  /** Library document this came from (for "save as new version"). */
  documentId?: string;
}

async function toSource(file: File): Promise<PdfSource> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let pages = estimatePageCount(bytes);
  try {
    const pdf = await import("@freedomscan/pdf");
    pages = (await pdf.getPdfInfo(bytes)).pageCount;
  } catch {
    // keep the estimate
  }
  return { name: file.name.replace(/\.pdf$/i, ""), bytes, pages };
}

/** Pick PDFs from this device or from the library. `?doc=<id>` preselects a library document. */
export function PdfPicker({ multiple = false, onPick, label }: { multiple?: boolean; onPick: (sources: PdfSource[]) => void; label?: string }) {
  const { t } = useI18n();
  const { data } = useServices();
  const docs = useData(async (ds) => (await ds.listDocuments({ sort: "captured_at", limit: 300 })).items, []);
  const [choice, setChoice] = useState("");
  const pickedFromUrl = useRef(false);

  const fromLibrary = useCallback(
    async (id: string) => {
      const d = docs.data?.find((x) => x.id === id) ?? (await data.getDocument(id));
      const bytes = await data.getDocumentFile(id);
      onPick([{ name: d.title, bytes, pages: d.pages, documentId: id }]);
    },
    [data, docs.data, onPick],
  );

  useEffect(() => {
    const id = new URLSearchParams(location.search).get("doc");
    if (id && !pickedFromUrl.current) {
      pickedFromUrl.current = true;
      void fromLibrary(id).catch(() => undefined);
    }
  }, [fromLibrary]);

  return (
    <div className="pdf-picker">
      <FileDrop
        accept="application/pdf,.pdf"
        multiple={multiple}
        label={label ?? (multiple ? t("tools.common.dropPdfs") : t("tools.common.dropPdf"))}
        onFiles={(files) => void Promise.all(files.map(toSource)).then(onPick)}
      />
      {docs.data?.length ? (
        <div className="pdf-picker__library">
          <SelectField
            label={t("tools.common.fromLibrary")}
            value={choice}
            onChange={(e) => {
              const id = e.currentTarget.value;
              setChoice("");
              if (id) void fromLibrary(id);
            }}
            options={[{ value: "", label: t("tools.common.chooseDocument") }, ...docs.data.map((d) => ({ value: d.id, label: d.title }))]}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Runs a library call; "not implemented" becomes a calm coming-soon state instead of an error. */
const PDF_ERROR_KEYS = {
  invalid_pdf: "tools.error.invalid_pdf",
  encrypted: "tools.error.encrypted",
  wrong_password: "tools.error.wrong_password",
  font_required: "tools.error.font_required",
  page_out_of_range: "tools.error.page_out_of_range",
} as const satisfies Record<string, MessageKey>;

export function useToolRunner() {
  const { t } = useI18n();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [soon, setSoon] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        if (isNotImplemented(e)) setSoon(true);
        else if (isPdfError(e) && e.code in PDF_ERROR_KEYS) setError(t(PDF_ERROR_KEYS[e.code as keyof typeof PDF_ERROR_KEYS]));
        else setError(errorText(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [errorText, t],
  );
  return { run, busy, error, soon, setError };
}

export function ToolStatus({ soon, error, feature }: { soon: boolean; error: string | null; feature: string }) {
  if (soon) return <ComingSoon feature={feature} headingLevel={2} />;
  if (error) return <Banner tone="error">{error}</Banner>;
  return null;
}

export interface ToolOutput {
  name: string;
  bytes: Uint8Array;
  mime: string;
  /** Pages, for saving PDFs to the library. */
  pages?: number;
}

/** Result card: download, and for PDFs "Save to library" with the toast saying where it went. */
export function ToolResult({ outputs, note }: { outputs: ToolOutput[]; note?: ReactNode }) {
  const { t, fmt, locale } = useI18n();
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

  return (
    <section className="tool-result" aria-label={t("tools.common.result")}>
      <h2 className="section-header__title">{t("tools.common.result")}</h2>
      {note}
      <ul className="file-list">
        {outputs.map((o) => (
          <li key={o.name} className="file-list__item">
            <Icon name={o.mime === "application/pdf" ? "document" : o.mime === "application/zip" ? "layers" : "image"} size={18} />
            <span className="file-list__name">{o.name}</span>
            <span className="field-note">{fmt.bytes(o.bytes.byteLength)}</span>
            <Button size="sm" variant="primary" icon="download" onClick={() => downloadBytes(o.bytes, o.name, o.mime)}>
              {t("act.download")}
            </Button>
            {o.mime === "application/pdf" ? (
              <Button size="sm" variant="secondary" icon="folder" loading={saving === o.name} onClick={() => void save(o)}>
                {t("tools.common.saveToLibrary")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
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

/** Page image (data URL) of a PDF page for previews, via pdf.js. */
export function usePagePreview(bytes: Uint8Array | null, page: number, width = 600) {
  const [url, setUrl] = useState<string | null>(null);
  const [aspect, setAspect] = useState(1.294);
  useEffect(() => {
    if (!bytes) return;
    let cancelled = false;
    (async () => {
      const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
      const doc = await openPdf(bytes);
      try {
        const p = await doc.getPage(page);
        const base = p.getViewport({ scale: 1 });
        const { canvas } = await renderPageToCanvas(doc, page, width / base.width);
        if (!cancelled) {
          setAspect(base.height / base.width);
          setUrl(canvas.toDataURL("image/jpeg", 0.85));
        }
      } finally {
        void doc.loadingTask.destroy();
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bytes, page, width]);
  return { url, aspect };
}

/**
 * Draw rectangles over an image (redaction areas, the face box, signature placement).
 * Boxes are normalized [x0, y0, x1, y1], origin top-left (App. C).
 */
export function BoxEditor({
  src,
  aspect,
  boxes,
  onChange,
  single = false,
  label,
  tone = "primary",
}: {
  src: string | null;
  aspect: number;
  boxes: Box[];
  onChange: (boxes: Box[]) => void;
  single?: boolean;
  label: string;
  tone?: "primary" | "danger";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Box | null>(null);
  const start = useRef<[number, number] | null>(null);
  const pos = (e: ReactPointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const norm = (a: [number, number], b: [number, number]): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  return (
    <div className="box-editor">
      <div
        ref={ref}
        className={`box-editor__surface box-editor__surface--${tone}`}
        style={{ aspectRatio: `${1 / aspect}` }}
        role="img"
        aria-label={label}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          start.current = pos(e);
          setDraft(norm(start.current, start.current));
        }}
        onPointerMove={(e) => {
          if (start.current) setDraft(norm(start.current, pos(e)));
        }}
        onPointerUp={(e) => {
          if (!start.current) return;
          const b = norm(start.current, pos(e));
          start.current = null;
          setDraft(null);
          if (b[2] - b[0] > 0.01 && b[3] - b[1] > 0.01) onChange(single ? [b] : [...boxes, b]);
        }}
      >
        {src ? <img src={src} alt="" draggable={false} /> : null}
        {[...boxes, ...(draft ? [draft] : [])].map((b, i) => (
          <span
            key={i}
            className="box-editor__box"
            style={{ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${(b[2] - b[0]) * 100}%`, height: `${(b[3] - b[1]) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}
