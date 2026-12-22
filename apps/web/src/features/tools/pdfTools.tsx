import { useEffect, useMemo, useState } from "react";
import { COMPRESS_TARGETS_BYTES } from "@freedomscan/schema";
import type { PageOp, SplitSpec } from "@freedomscan/pdf";
import { Banner, Button, Checkbox, Icon, SegmentedControl, SelectField, TextField } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { createZip } from "../../lib/zip.ts";
import { buildMiniPdf } from "../../lib/miniPdf.ts";
import { FileDrop, PdfPicker, renderDeps, tk, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

const pdfLib = () => import("@freedomscan/pdf");

function SourceLine({ source, onClear }: { source: PdfSource; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="tool-source">
      <Icon name="document" size={18} />
      <span className="tool-source__name">{source.name}</span>
      <span className="field-note">{t("docs.pages", { count: source.pages })}</span>
      <Button size="sm" variant="text" onClick={onClear}>
        {t("act.change")}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------------------------- merge
export function MergeTool() {
  const { t } = useI18n();
  const [list, setList] = useState<PdfSource[]>([]);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const move = (i: number, d: -1 | 1) =>
    setList((l) => {
      const n = [...l];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });
  const merge = () =>
    run(async () => {
      const pdf = await pdfLib();
      const bytes = await pdf.mergePdfs(list.map((s) => s.bytes));
      setOut([{ name: `${list[0]?.name ?? "merged"} (${t("tools.merge.suffix")}).pdf`, bytes, mime: "application/pdf", pages: list.reduce((n, s) => n + s.pages, 0) }]);
    });
  return (
    <ToolLayout id="merge">
      <PdfPicker multiple onPick={(s) => setList((l) => [...l, ...s])} />
      {list.length ? (
        <ol className="tool-list" aria-label={t("tools.merge.order")}>
          {list.map((s, i) => (
            <li key={`${s.name}-${i}`} className="tool-list__item">
              <span className="tool-list__index">{i + 1}</span>
              <span className="tool-list__name">{s.name}</span>
              <span className="field-note">{t("docs.pages", { count: s.pages })}</span>
              <Button size="sm" variant="text" icon="arrowUp" iconOnly disabled={i === 0} onClick={() => move(i, -1)}>
                {`${t("tools.merge.moveUp")}: ${s.name}`}
              </Button>
              <Button size="sm" variant="text" icon="arrowDown" iconOnly disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                {`${t("tools.merge.moveDown")}: ${s.name}`}
              </Button>
              <Button size="sm" variant="text" icon="close" iconOnly onClick={() => setList((l) => l.filter((_, j) => j !== i))}>
                {`${t("act.remove")}: ${s.name}`}
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {list.length === 1 ? <p className="field-note">{t("tools.merge.needTwo")}</p> : null}
      <div className="tool-actions">
        <Button variant="primary" icon="layers" disabled={list.length < 2} loading={busy} onClick={() => void merge()}>
          {t("tools.merge.run")}
        </Button>
      </div>
      <ToolStatus soon={soon} error={error} feature={t(tk("merge", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- split
export function parseRanges(input: string, pages: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (const part of input.split(/[,，;\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-–~]\s*(\d+))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b > pages) return null;
    out.push([a, b]);
  }
  return out.length ? out : null;
}

export function SplitTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [mode, setMode] = useState<"each" | "everyN" | "ranges">("each");
  const [n, setN] = useState("2");
  const [ranges, setRanges] = useState("");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon, setError } = useToolRunner();
  const split = () =>
    run(async () => {
      if (!src) return;
      let spec: SplitSpec;
      if (mode === "each") spec = { everyN: 1 };
      else if (mode === "everyN") spec = { everyN: Math.max(1, Number(n) || 1) };
      else {
        const r = parseRanges(ranges, src.pages);
        if (!r) {
          setError(t("tools.split.invalid"));
          return;
        }
        spec = { ranges: r };
      }
      const pdf = await pdfLib();
      const parts = await pdf.splitPdf(src.bytes, spec);
      const files = parts.map((bytes, i) => ({ name: `${src.name} (${i + 1}).pdf`, bytes, mime: "application/pdf" }));
      setOut(files.length > 1 ? [...files, { name: `${src.name}.zip`, bytes: createZip(files), mime: "application/zip" }] : files);
    });
  return (
    <ToolLayout id="split">
      {src ? <SourceLine source={src} onClear={() => setSrc(null)} /> : <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />}
      {src ? (
        <div className="tool-options">
          <SegmentedControl
            label={t("tools.split.mode")}
            value={mode}
            onChange={setMode}
            options={[
              { value: "each", label: t("tools.split.each") },
              { value: "everyN", label: t("tools.split.everyN") },
              { value: "ranges", label: t("tools.split.ranges") },
            ]}
          />
          {mode === "everyN" ? <TextField label={t("tools.split.n")} type="number" min={1} max={src.pages} value={n} onChange={(e) => setN(e.currentTarget.value)} /> : null}
          {mode === "ranges" ? <TextField label={t("tools.split.rangesLabel")} hint={t("tools.split.rangesHint")} value={ranges} onChange={(e) => setRanges(e.currentTarget.value)} /> : null}
          <div className="tool-actions">
            <Button variant="primary" icon="scissors" loading={busy} onClick={() => void split()}>
              {t("tools.split.run")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("split", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- compress
export function CompressTool() {
  const { t, fmt } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [target, setTarget] = useState<string>(String(COMPRESS_TARGETS_BYTES[1]));
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string; tips?: string[] } | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const compress = () =>
    run(async () => {
      if (!src) return;
      const pdf = await pdfLib();
      const deps = await renderDeps();
      const tgt = target.startsWith("preset:") ? { preset: target.slice(7) as "high" | "balanced" | "smallest" } : { maxBytes: Number(target) };
      const res = await pdf.compressPdf(src.bytes, tgt, deps);
      setOut([{ name: `${src.name} (${fmt.bytes(res.bytes)}).pdf`, bytes: res.pdf, mime: "application/pdf", pages: src.pages }]);
      setNote(
        res.achieved
          ? { ok: true, text: t("tools.compress.done", { after: fmt.bytes(res.bytes), before: fmt.bytes(src.bytes.byteLength) }) }
          : { ok: false, text: res.reason ?? t("tools.compress.notReached", { size: fmt.bytes(Number(target) || 0) }), ...(res.suggestions ? { tips: res.suggestions } : {}) },
      );
    });
  return (
    <ToolLayout id="compress">
      {src ? <SourceLine source={src} onClear={() => setSrc(null)} /> : <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />}
      {src ? (
        <div className="tool-options">
          <p className="field-note">{t("tools.compress.current", { size: fmt.bytes(src.bytes.byteLength) })}</p>
          <SelectField
            label={t("tools.compress.target")}
            value={target}
            onChange={(e) => setTarget(e.currentTarget.value)}
            options={[
              ...COMPRESS_TARGETS_BYTES.map((b) => ({ value: String(b), label: t("tools.compress.under", { size: fmt.bytes(b) }) })),
              { value: "preset:high", label: t("tools.compress.presetHigh") },
              { value: "preset:balanced", label: t("tools.compress.presetBalanced") },
              { value: "preset:smallest", label: t("tools.compress.presetSmallest") },
            ]}
          />
          <div className="tool-actions">
            <Button variant="primary" icon="compress" loading={busy} onClick={() => void compress()}>
              {t("tools.compress.run")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("compress", "title"))} />
      {out ? (
        <ToolResult
          outputs={out}
          note={
            note ? (
              <Banner tone={note.ok ? "success" : "warning"}>
                {note.text}
                {note.tips?.length ? (
                  <ul>
                    {note.tips.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                ) : null}
              </Banner>
            ) : null
          }
        />
      ) : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- images → PDF
export function ImagesToPdfTool() {
  const { t } = useI18n();
  const [files, setFiles] = useState<File[]>([]);
  const [paper, setPaper] = useState<"fit" | "A4" | "Letter">("fit");
  const [cleanup, setCleanup] = useState(false);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const make = () =>
    run(async () => {
      const { imageFileToJpeg, blobToBytes, rgbaToBlob } = await import("../../lib/codec.ts");
      const images: { bytes: Uint8Array; width: number; height: number }[] = [];
      for (const f of files) {
        const j = await imageFileToJpeg(f);
        if (cleanup) {
          try {
            const imaging = await import("@freedomscan/imaging");
            let img = j.rgba;
            const quad = imaging.detectDocument(img);
            if (quad && quad.confidence >= 0.6) img = imaging.warpPerspective(img, quad.quad);
            img = imaging.applyFilter(img, "auto");
            images.push({ bytes: await blobToBytes(await rgbaToBlob(img, "image/jpeg", 0.88)), width: img.width, height: img.height });
            continue;
          } catch {
            // fall through with the original
          }
        }
        images.push({ bytes: j.bytes, width: j.width, height: j.height });
      }
      let bytes: Uint8Array;
      try {
        const pdf = await pdfLib();
        bytes = await pdf.imagesToPdf(
          images.map((i) => ({ image: { bytes: i.bytes, mimeType: "image/jpeg" as const, width: i.width, height: i.height, dpi: 200 }, size: paper })),
          { title: files[0]?.name.replace(/\.[^.]+$/, "") ?? "images" },
        );
      } catch {
        bytes = buildMiniPdf(images.map((i) => ({ kind: "image" as const, jpeg: i.bytes, widthPx: i.width, heightPx: i.height, widthPt: (i.width / 200) * 72, heightPt: (i.height / 200) * 72 }))).bytes;
      }
      setOut([{ name: `${files[0]?.name.replace(/\.[^.]+$/, "") ?? "images"}.pdf`, bytes, mime: "application/pdf", pages: images.length }]);
    });
  return (
    <ToolLayout id="images-to-pdf">
      <FileDrop accept="image/*,.heic,.heif" multiple label={t("tools.images-to-pdf.drop")} onFiles={(f) => setFiles((l) => [...l, ...f])} />
      {files.length ? (
        <ol className="tool-list">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="tool-list__item">
              <span className="tool-list__index">{i + 1}</span>
              <span className="tool-list__name">{f.name}</span>
              <Button size="sm" variant="text" icon="close" iconOnly onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}>
                {`${t("act.remove")}: ${f.name}`}
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="tool-options">
        <SegmentedControl
          label={t("tools.images-to-pdf.paper")}
          value={paper}
          onChange={setPaper}
          options={[
            { value: "fit", label: t("tools.images-to-pdf.fit") },
            { value: "A4", label: "A4" },
            { value: "Letter", label: "Letter" },
          ]}
        />
        <Checkbox label={t("upload.cleanup")} checked={cleanup} onChange={setCleanup} />
        <div className="tool-actions">
          <Button variant="primary" icon="document" disabled={!files.length} loading={busy} onClick={() => void make()}>
            {t("tools.images-to-pdf.run")}
          </Button>
        </div>
      </div>
      <ToolStatus soon={soon} error={error} feature={t(tk("images-to-pdf", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- PDF → images
export function PdfToImagesTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [format, setFormat] = useState<"jpeg" | "png">("jpeg");
  const [dpi, setDpi] = useState("150");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const convert = () =>
    run(async () => {
      if (!src) return;
      const ext = format === "png" ? "png" : "jpg";
      const mime = format === "png" ? "image/png" : "image/jpeg";
      let images: { page: number; bytes: Uint8Array }[];
      try {
        const pdf = await pdfLib();
        images = await pdf.pdfToImages(src.bytes, { dpi: Number(dpi), format, quality: 0.9 }, await renderDeps());
      } catch {
        // Render with pdf.js directly (same result, no library needed).
        const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
        const { canvasToBlob, blobToBytes } = await import("../../lib/codec.ts");
        const doc = await openPdf(src.bytes);
        images = [];
        try {
          for (let p = 1; p <= doc.numPages; p++) {
            const { canvas } = await renderPageToCanvas(doc, p, Number(dpi) / 72);
            images.push({ page: p, bytes: await blobToBytes(await canvasToBlob(canvas, mime, 0.9)) });
          }
        } finally {
          void doc.loadingTask.destroy();
        }
      }
      const files = images.map((im) => ({ name: `${src.name}-${String(im.page).padStart(2, "0")}.${ext}`, bytes: im.bytes, mime }));
      setOut(files.length > 1 ? [{ name: `${src.name}-images.zip`, bytes: createZip(files), mime: "application/zip" }, ...files] : files);
    });
  return (
    <ToolLayout id="pdf-to-images">
      {src ? <SourceLine source={src} onClear={() => setSrc(null)} /> : <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />}
      {src ? (
        <div className="tool-options">
          <SegmentedControl
            label={t("tools.pdf-to-images.format")}
            value={format}
            onChange={setFormat}
            options={[
              { value: "jpeg", label: "JPG" },
              { value: "png", label: "PNG" },
            ]}
          />
          <SelectField
            label={t("tools.pdf-to-images.dpi")}
            value={dpi}
            onChange={(e) => setDpi(e.currentTarget.value)}
            options={["72", "150", "300"].map((d) => ({ value: d, label: `${d} dpi` }))}
          />
          <div className="tool-actions">
            <Button variant="primary" icon="image" loading={busy} onClick={() => void convert()}>
              {t("tools.pdf-to-images.run")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("pdf-to-images", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- watermark
export function WatermarkTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [text, setText] = useState("");
  const [opacity, setOpacity] = useState(25);
  const [tiled, setTiled] = useState(true);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const apply = () =>
    run(async () => {
      if (!src || !text.trim()) return;
      const pdf = await pdfLib();
      const bytes = await pdf.addWatermark(src.bytes, { text: text.trim(), opacity: opacity / 100, angleDeg: 35, tiled });
      setOut([{ name: `${src.name} (${t("tools.watermark.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });
  return (
    <ToolLayout id="watermark">
      {src ? <SourceLine source={src} onClear={() => setSrc(null)} /> : <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />}
      {src ? (
        <div className="tool-options">
          <TextField label={t("tools.watermark.text")} placeholder={t("tools.watermark.placeholder", { date: isoDate(new Date()) })} value={text} onChange={(e) => setText(e.currentTarget.value)} />
          <label className="range-field">
            <span>{t("tools.watermark.opacity")}</span>
            <input type="range" min={10} max={60} value={opacity} onChange={(e) => setOpacity(Number(e.currentTarget.value))} aria-valuetext={`${opacity}%`} />
            <span className="field-note">{opacity}%</span>
          </label>
          <Checkbox label={t("tools.watermark.tiled")} checked={tiled} onChange={setTiled} />
          <div className="tool-actions">
            <Button variant="primary" icon="droplet" disabled={!text.trim()} loading={busy} onClick={() => void apply()}>
              {t("tools.watermark.run")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("watermark", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- page edit
interface PageState {
  original: number;
  rotation: 0 | 90 | 180 | 270;
  deleted: boolean;
}

/** Final page sequence → library ops: rotate (original numbers) → delete → reorder (post-delete numbers). */
export function pageOps(pages: PageState[]): PageOp[] {
  const ops: PageOp[] = [];
  for (const deg of [90, 180, 270] as const) {
    const list = pages.filter((p) => p.rotation === deg).map((p) => p.original);
    if (list.length) ops.push({ op: "rotate", pages: list, degrees: deg });
  }
  const deleted = pages.filter((p) => p.deleted).map((p) => p.original);
  if (deleted.length) ops.push({ op: "delete", pages: deleted });
  const kept = pages.filter((p) => !p.deleted);
  const remaining = [...kept].sort((a, b) => a.original - b.original).map((p) => p.original);
  const order = kept.map((p) => remaining.indexOf(p.original) + 1);
  if (order.some((v, i) => v !== i + 1)) ops.push({ op: "reorder", order });
  return ops;
}

function PageThumb({ bytes, page, rotation }: { bytes: Uint8Array; page: number; rotation: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { openPdf, renderPageToCanvas } = await import("../../lib/pdfjs.ts");
      const doc = await openPdf(bytes);
      try {
        const p = await doc.getPage(page);
        const { canvas } = await renderPageToCanvas(doc, page, 140 / p.getViewport({ scale: 1 }).width);
        if (!cancelled) setUrl(canvas.toDataURL("image/jpeg", 0.7));
      } finally {
        void doc.loadingTask.destroy();
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bytes, page]);
  return <span className="page-thumb">{url ? <img src={url} alt="" style={{ transform: `rotate(${rotation}deg)` }} /> : <Icon name="document" size={28} />}</span>;
}

export function PagesTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [pages, setPages] = useState<PageState[]>([]);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  useEffect(() => {
    setPages(src ? Array.from({ length: src.pages }, (_, i) => ({ original: i + 1, rotation: 0, deleted: false })) : []);
    setOut(null);
  }, [src]);
  const ops = useMemo(() => pageOps(pages), [pages]);
  const update = (i: number, patch: Partial<PageState>) => setPages((l) => l.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const move = (i: number, d: -1 | 1) =>
    setPages((l) => {
      const n = [...l];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });
  const save = () =>
    run(async () => {
      if (!src || !ops.length) return;
      const pdf = await pdfLib();
      const bytes = await pdf.editPages(src.bytes, ops);
      setOut([{ name: `${src.name}.pdf`, bytes, mime: "application/pdf", pages: pages.filter((p) => !p.deleted).length }]);
    });
  return (
    <ToolLayout id="pages">
      {src ? <SourceLine source={src} onClear={() => setSrc(null)} /> : <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />}
      {src ? (
        <>
          <ol className="page-grid">
            {pages.map((p, i) => (
              <li key={p.original} className={`page-grid__item${p.deleted ? " page-grid__item--deleted" : ""}`}>
                <PageThumb bytes={src.bytes} page={p.original} rotation={p.rotation} />
                <span className="page-grid__label">
                  {t("tools.pages.pageLabel", { n: p.original })}
                  {p.deleted ? ` · ${t("tools.pages.deleted")}` : ""}
                </span>
                <span className="page-grid__actions">
                  <Button size="sm" variant="text" icon="arrowLeft" iconOnly disabled={i === 0} onClick={() => move(i, -1)}>
                    {t("tools.pages.moveLeft", { n: p.original })}
                  </Button>
                  <Button size="sm" variant="text" icon="rotate" iconOnly onClick={() => update(i, { rotation: ((p.rotation + 90) % 360) as PageState["rotation"] })}>
                    {t("tools.pages.rotate", { n: p.original })}
                  </Button>
                  <Button size="sm" variant="text" icon={p.deleted ? "undo" : "trash"} iconOnly onClick={() => update(i, { deleted: !p.deleted })}>
                    {p.deleted ? t("tools.pages.restore", { n: p.original }) : t("tools.pages.delete", { n: p.original })}
                  </Button>
                  <Button size="sm" variant="text" icon="arrowRight" iconOnly disabled={i === pages.length - 1} onClick={() => move(i, 1)}>
                    {t("tools.pages.moveRight", { n: p.original })}
                  </Button>
                </span>
              </li>
            ))}
          </ol>
          <div className="tool-actions">
            <Button variant="primary" icon="check" disabled={!ops.length || pages.every((p) => p.deleted)} loading={busy} onClick={() => void save()}>
              {t("tools.pages.run")}
            </Button>
          </div>
        </>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("pages", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}
