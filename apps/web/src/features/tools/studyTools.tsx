/** Study tools (§8.6): book scan (split two-page spreads) and the mistake book (spaced review). */
import { useEffect, useState } from "react";
import { MistakeCause, type Box, type Mistake } from "@freedomscan/schema";
import { Badge, Button, Checkbox, EmptyState, SelectField, TextField, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useData } from "../../data/hooks.ts";
import type { MistakeOutcome } from "../../data/types.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { blobToBytes, blobToRgba, rgbaToBlob } from "../../lib/codec.ts";
import { prepareDocument } from "../upload/ingest.ts";
import { BoxEditor, FileDrop, PdfPicker, tk, ToolLayout, ToolResult, ToolStatus, usePagePreview, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

// ------------------------------------------------------------------------------- book scan
export function BookScanTool() {
  const { t } = useI18n();
  const [files, setFiles] = useState<File[]>([]);
  const [split, setSplit] = useState(true);
  const [enhance, setEnhance] = useState(true);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  const make = () =>
    run(async () => {
      const [imaging, pdf] = await Promise.all([import("@freedomscan/imaging"), import("@freedomscan/pdf")]);
      const pages = [];
      for (const file of files) {
        const photo = await blobToRgba(file, 4000);
        for (let img of split ? imaging.splitBookSpread(photo) : [photo]) {
          if (enhance) img = imaging.applyFilter(img, "auto");
          const bytes = await blobToBytes(await rgbaToBlob(img, "image/jpeg", 0.88));
          pages.push({ image: { bytes, mimeType: "image/jpeg" as const, width: img.width, height: img.height, dpi: 200 }, size: "fit" as const });
        }
      }
      const title = files[0]?.name.replace(/\.[^.]+$/, "") ?? "book";
      const bytes = await pdf.imagesToPdf(pages, { title });
      setOut([{ name: `${title}.pdf`, bytes, mime: "application/pdf", pages: pages.length }]);
    });

  return (
    <ToolLayout id="book-scan">
      <FileDrop accept="image/jpeg,image/png,image/webp" multiple onFiles={(f) => (setFiles((old) => [...old, ...f]), setOut(null))} label={t("tools.book-scan.drop")} />
      {files.length ? (
        <div className="tool-options">
          <p className="field-note">{t("tools.book-scan.count", { count: files.length })}</p>
          <Checkbox label={t("tools.book-scan.split")} description={t("tools.book-scan.splitHint")} checked={split} onChange={setSplit} />
          <Checkbox label={t("tools.book-scan.enhance")} checked={enhance} onChange={setEnhance} />
          <div className="tool-actions">
            <Button variant="primary" icon="book" loading={busy} onClick={() => void make()}>
              {t("tools.images-to-pdf.run")}
            </Button>
            <Button variant="text" onClick={() => (setFiles([]), setOut(null))}>
              {t("act.clearSelection")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("book-scan", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ---------------------------------------------------------------------------- mistake book
/** The marked question, cropped from its page. */
function MistakeImage({ mistake }: { mistake: Mistake }) {
  const { data } = useServices();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const bytes = await data.getDocumentFile(mistake.documentId);
      const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
      const doc = await openPdf(bytes);
      try {
        const { canvas } = await renderPageToCanvas(doc, mistake.page, 2);
        const [x0, y0, x1, y1] = mistake.box;
        const w = Math.max(1, Math.round((x1 - x0) * canvas.width));
        const h = Math.max(1, Math.round((y1 - y0) * canvas.height));
        const crop = document.createElement("canvas");
        crop.width = w;
        crop.height = h;
        crop.getContext("2d")?.drawImage(canvas, x0 * canvas.width, y0 * canvas.height, w, h, 0, 0, w, h);
        if (!cancelled) setUrl(crop.toDataURL("image/png"));
      } finally {
        void doc.loadingTask.destroy();
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [data, mistake.documentId, mistake.page, mistake.box]);
  return url ? <img className="mistake__image" src={url} alt="" /> : <span className="mistake__image mistake__image--empty" />;
}

function AddMistake() {
  const { t, locale } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [page, setPage] = useState(1);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [subject, setSubject] = useState("");
  const [point, setPoint] = useState("");
  const [cause, setCause] = useState("");
  const preview = usePagePreview(src?.bytes ?? null, page);
  const { run, busy, error, soon } = useToolRunner();

  const save = () =>
    run(async () => {
      if (!src || !boxes[0] || !subject.trim()) return;
      let documentId = src.documentId;
      if (!documentId) {
        // The question is kept as a crop of a library document, so a file from this device is saved first.
        const file = new File([src.bytes as BlobPart], `${src.name}.pdf`, { type: "application/pdf" });
        const input = await prepareDocument(file, { locale, folders: await data.listFolders() });
        const doc = await data.createDocument({ ...input, source: { kind: "upload", originalFileName: file.name } });
        documentId = doc.id;
        setSrc({ ...src, documentId });
      }
      await data.createMistake({
        documentId,
        page,
        box: boxes[0],
        subject: subject.trim(),
        ...(point.trim() ? { knowledgePoint: point.trim() } : {}),
        ...(cause ? { cause: cause as MistakeCause } : {}),
      });
      setBoxes([]);
      setPoint("");
      toast.show({ message: t("tools.mistake-book.added"), tone: "success" });
    });

  return (
    <section className="tool-section" aria-labelledby="mistake-add">
      <h2 id="mistake-add" className="section-header__title">
        {t("tools.mistake-book.add")}
      </h2>
      <PdfPicker onPick={([s]) => (setSrc(s ?? null), setPage(1), setBoxes([]))} label={t("tools.mistake-book.drop")} />
      {src ? (
        <div className="tool-columns">
          <div>
            {src.pages > 1 ? (
              <SelectField
                label={t("tools.sign.page")}
                value={String(page)}
                onChange={(e) => (setPage(Number(e.target.value)), setBoxes([]))}
                options={Array.from({ length: src.pages }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
              />
            ) : null}
            <BoxEditor src={preview.url} aspect={preview.aspect} boxes={boxes} onChange={setBoxes} single label={t("tools.mistake-book.mark")} />
          </div>
          <form
            className="tool-options"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <p className="field-note">{t("tools.mistake-book.mark")}</p>
            <TextField label={t("tools.mistake-book.subject")} value={subject} onChange={(e) => setSubject(e.target.value)} required />
            <TextField label={t("tools.mistake-book.point")} value={point} onChange={(e) => setPoint(e.target.value)} />
            <SelectField
              label={t("tools.mistake-book.cause")}
              value={cause}
              onChange={(e) => setCause(e.target.value)}
              options={[{ value: "", label: "—" }, ...MistakeCause.options.map((c) => ({ value: c, label: t(`tools.mistake-book.cause.${c}` as MessageKey) }))]}
            />
            <div className="tool-actions">
              <Button type="submit" variant="primary" icon="plus" loading={busy} disabled={!boxes.length || !subject.trim()}>
                {t("tools.mistake-book.save")}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("mistake-book", "title"))} />
    </section>
  );
}

export function MistakeBookTool() {
  const { t, fmt } = useI18n();
  const { data } = useServices();
  const [showAll, setShowAll] = useState(false);
  const list = useData((ds) => ds.listMistakes(showAll ? {} : { due: true }), [showAll]);
  const { run, error, soon } = useToolRunner();
  const review = (m: Mistake, outcome: MistakeOutcome) => run(() => data.reviewMistake(m.id, outcome));

  return (
    <ToolLayout id="mistake-book">
      <section className="tool-section" aria-labelledby="mistake-review">
        <div className="section-header">
          <h2 id="mistake-review" className="section-header__title">
            {t(showAll ? "tools.mistake-book.all" : "tools.mistake-book.due")}
          </h2>
          <Button size="sm" variant="text" onClick={() => setShowAll((v) => !v)}>
            {t(showAll ? "tools.mistake-book.showDue" : "tools.mistake-book.showAll")}
          </Button>
        </div>
        {list.data && !list.data.length ? <EmptyState illustration="search" title={t(showAll ? "tools.mistake-book.empty" : "tools.mistake-book.noneDue")} /> : null}
        <ul className="row-list mistake-list">
          {list.data?.map((m) => (
            <li key={m.id} className="mistake">
              <MistakeImage mistake={m} />
              <div className="mistake__meta">
                <strong>{m.subject}</strong>
                {m.knowledgePoint ? <span className="field-note">{m.knowledgePoint}</span> : null}
                <span className="field-note">
                  {m.status === "mastered" ? <Badge tone="success">{t("tools.mistake-book.mastered")}</Badge> : null}
                  {m.nextReviewDate && m.status !== "mastered" ? t("tools.mistake-book.next", { date: fmt.date(m.nextReviewDate) }) : null}
                </span>
                {m.status !== "mastered" ? (
                  <span className="row-actions">
                    <Button size="sm" variant="secondary" onClick={() => void review(m, "again")}>
                      {t("tools.mistake-book.again")}
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => void review(m, "good")}>
                      {t("tools.mistake-book.good")}
                    </Button>
                    <Button size="sm" variant="text" onClick={() => void review(m, "mastered")}>
                      {t("tools.mistake-book.master")}
                    </Button>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        <ToolStatus soon={soon} error={error} feature={t(tk("mistake-book", "title"))} />
      </section>
      <AddMistake />
    </ToolLayout>
  );
}
