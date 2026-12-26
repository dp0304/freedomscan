import { useEffect, useMemo, useRef, useState } from "react";
import { COMPRESS_TARGETS_BYTES } from "@freedomscan/schema";
import type { CompressResult, PageOp, SplitSpec } from "@freedomscan/pdf";
import { Banner, Button, Checkbox, Dialog, Icon, SegmentedControl, SelectField, Slider, TextField } from "@freedomscan/ui";
import { tk } from "../../app/paths.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { baseName } from "../../lib/download.ts";
import { createZip } from "../../lib/zip.ts";
import { jpegPagesToPdf } from "../../lib/jpegPdf.ts";
import { Bench, onStage, PageImage, PanelActions, PdfPages, useFirstPage, usePageDrawer, usePreview, type PageGroup } from "./bench.tsx";
import { ImageCover, moved, OrderGrid } from "./order.tsx";
import { FileDrop, PdfPicker, renderDeps, textPainter, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { WatermarkField } from "./watermarkField.tsx";

const pdfLib = () => import("@freedomscan/pdf");

function PdfCover({ source }: { source: PdfSource }) {
  const { t } = useI18n();
  const drawer = usePageDrawer(source.bytes);
  return (
    <>
      <span className="order-card__paper">
        <PageImage drawer={drawer} page={1} width={150} />
      </span>
      <span className="order-card__name">{source.name}</span>
      <span className="order-card__meta">{t("docs.pages", { count: source.pages })}</span>
    </>
  );
}

// ------------------------------------------------------------------------------------- merge
export function MergeTool() {
  const { t, fmt } = useI18n();
  const [list, setList] = useState<PdfSource[]>([]);
  const [adding, setAdding] = useState(false);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error } = useToolRunner();
  const change = (next: PdfSource[]) => {
    setList(next);
    setOut(null);
  };
  const add = (more: PdfSource[]) => {
    change([...list, ...more]);
    setAdding(false);
  };
  const pages = list.reduce((n, s) => n + s.pages, 0);
  const merge = () =>
    run(async () => {
      const pdf = await pdfLib();
      const bytes = await pdf.mergePdfs(list.map((s) => s.bytes));
      setOut([{ name: `${list[0]?.name ?? "merged"} (${t("tools.merge.suffix")}).pdf`, bytes, mime: "application/pdf", pages }]);
    });
  return (
    <ToolLayout id="merge">
      {!list.length ? (
        <PdfPicker multiple photos onPick={add} />
      ) : (
        <div className="tool-bench">
          <aside className="tool-panel" aria-label={t(tk("merge", "title"))}>
            <div className="panel-count">
              <strong>{t("tools.merge.count", { count: list.length })}</strong>
              <span>{`${t("docs.pages", { count: pages })} · ${fmt.bytes(list.reduce((n, s) => n + s.bytes.byteLength, 0))}`}</span>
            </div>
            {list.length === 1 ? <p className="scan-section__note">{t("tools.merge.needTwo")}</p> : <p className="scan-section__note">{t("tools.merge.drag")}</p>}
            <ToolStatus error={error} />
            {out ? (
              <ToolResult outputs={out} />
            ) : (
              <PanelActions>
                <Button variant="primary" icon="layers" disabled={list.length < 2} loading={busy} onClick={() => void merge()}>
                  {t("tools.merge.run")}
                </Button>
              </PanelActions>
            )}
            <Button variant="text" onClick={() => change([])}>
              {t("tools.common.startOver")}
            </Button>
          </aside>
          <div className="tool-stage">
            <OrderGrid items={list} onChange={change} name={(s) => s.name} card={(s) => <PdfCover source={s} />} onAdd={() => setAdding(true)} addLabel={t("tools.merge.add")} label={t("tools.merge.order")} />
          </div>
        </div>
      )}
      <Dialog open={adding} onClose={() => setAdding(false)} title={t("tools.merge.add")} closeLabel={t("shell.close")} size="lg">
        <PdfPicker multiple photos onPick={add} />
      </Dialog>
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
  const { run, busy, error, setError } = useToolRunner();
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
      setOut(files.length > 1 ? [{ name: `${src.name}.zip`, bytes: createZip(files), mime: "application/zip" }, ...files] : files);
    });
  // What comes out, as it is set right now.
  const groups = useMemo((): PageGroup[] => {
    const total = src?.pages ?? 0;
    const size = mode === "each" ? 1 : Math.max(1, Number(n) || 1);
    const parts: [number, number][] = mode === "ranges" ? (parseRanges(ranges, total) ?? []) : Array.from({ length: Math.ceil(total / size) }, (_, i) => [i * size + 1, Math.min(total, (i + 1) * size)]);
    return parts.map(([a, b], i) => ({ label: t("tools.split.part", { n: i + 1 }), pages: Array.from({ length: b - a + 1 }, (_, k) => a + k) }));
  }, [src, mode, n, ranges, t]);
  const reset = () => setOut(null);

  return (
    <ToolLayout id="split">
      {!src ? (
        <PdfPicker onPick={(s) => (setSrc(s[0] ?? null), reset())} />
      ) : (
        <Bench id="split" source={src} onChange={() => (setSrc(null), reset())} busy={busy} stage={<PdfPages bytes={src.bytes} pages={src.pages} {...(groups.length ? { groups } : {})} />}>
          <section className="scan-section">
            <SegmentedControl
              label={t("tools.split.mode")}
              value={mode}
              onChange={(m) => (setMode(m), reset())}
              options={[
                { value: "each", label: t("tools.split.each") },
                { value: "everyN", label: t("tools.split.everyN") },
                { value: "ranges", label: t("tools.split.ranges") },
              ]}
            />
            {mode === "everyN" ? <TextField label={t("tools.split.n")} type="number" min={1} max={src.pages} value={n} onChange={(e) => (setN(e.currentTarget.value), reset())} /> : null}
            {mode === "ranges" ? <TextField label={t("tools.split.rangesLabel")} hint={t("tools.split.rangesHint")} value={ranges} onChange={(e) => (setRanges(e.currentTarget.value), reset())} /> : null}
          </section>
          <ToolStatus error={error} />
          {out ? (
            <ToolResult outputs={out} />
          ) : (
            <PanelActions>
              <Button variant="primary" icon="scissors" disabled={groups.length === 1 && groups[0]!.pages.length === src.pages} loading={busy} onClick={() => void split()}>
                {groups.length > 1 ? t("tools.split.runInto", { count: groups.length }) : t("tools.split.run")}
              </Button>
            </PanelActions>
          )}
        </Bench>
      )}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------------- compress
/** Limits that ask something of the file. */
const limitsBelow = (size: number) => COMPRESS_TARGETS_BYTES.filter((b) => b < size);

export function CompressTool() {
  const { t, fmt } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [target, setTarget] = useState("preset:balanced");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  /** The limit was not reached: why, and what may help. */
  const [missed, setMissed] = useState<Pick<CompressResult, "reasonCode" | "suggestionCodes"> | null>(null);
  const [view, setView] = useState<"before" | "after">("after");
  const { run, busy, error } = useToolRunner();
  const compress = () =>
    run(async () => {
      if (!src) return;
      const pdf = await pdfLib();
      const deps = await renderDeps();
      const tgt = target.startsWith("preset:") ? { preset: target.slice(7) as "high" | "balanced" | "smallest" } : { maxBytes: Number(target) };
      const res = await pdf.compressPdf(src.bytes, tgt, deps);
      setOut([{ name: `${src.name} (${fmt.bytes(res.bytes)}).pdf`, bytes: res.pdf, mime: "application/pdf", pages: src.pages }]);
      setMissed(res.achieved ? null : res);
    });
  const reset = () => {
    setOut(null);
    setMissed(null);
    setView("after");
  };
  const pick = (s: PdfSource | null) => {
    setSrc(s);
    reset();
    const limit = s && limitsBelow(s.bytes.byteLength).at(-1);
    setTarget(limit ? String(limit) : "preset:balanced");
  };
  const made = out?.[0];
  return (
    <ToolLayout id="compress">
      {!src ? (
        <PdfPicker onPick={(s) => pick(s[0] ?? null)} />
      ) : (
        <Bench id="compress" source={src} onChange={() => pick(null)} busy={busy} stage={<PdfPages bytes={made && view === "after" ? made.bytes : src.bytes} pages={src.pages} />}>
          <section className="scan-section">
            <SelectField
              label={t("tools.compress.target")}
              value={target}
              onChange={(e) => (setTarget(e.currentTarget.value), reset())}
              options={[
                ...limitsBelow(src.bytes.byteLength).map((b) => ({ value: String(b), label: t("tools.compress.under", { size: fmt.bytes(b) }) })),
                { value: "preset:high", label: t("tools.compress.presetHigh") },
                { value: "preset:balanced", label: t("tools.compress.presetBalanced") },
                { value: "preset:smallest", label: t("tools.compress.presetSmallest") },
              ]}
            />
          </section>
          {made ? (
            <section className="scan-section">
              <div className="size-change">
                <span>{fmt.bytes(src.bytes.byteLength)}</span>
                <Icon name="arrowRight" size={16} />
                <strong>{fmt.bytes(made.bytes.byteLength)}</strong>
                <span className="size-change__bar" aria-hidden="true">
                  <span style={{ width: `${Math.max(2, Math.min(100, (made.bytes.byteLength / src.bytes.byteLength) * 100))}%` }} />
                </span>
              </div>
              <SegmentedControl
                label={t("tools.common.view")}
                value={view}
                onChange={setView}
                options={[
                  { value: "before", label: t("tools.compress.before") },
                  { value: "after", label: t("tools.compress.after") },
                ]}
              />
            </section>
          ) : null}
          <ToolStatus error={error} />
          {out ? (
            <ToolResult
              outputs={out}
              of={src}
              note={
                missed ? (
                  <Banner tone="warning">
                    {missed.reasonCode === "nothing_to_compress" ? t("tools.compress.noPictures") : t("tools.compress.notReached", { size: fmt.bytes(Number(target) || 0) })}
                    {missed.suggestionCodes?.length ? (
                      <ul>
                        {missed.suggestionCodes.map((c) => (
                          <li key={c}>{t(`tools.compress.tip.${c}` as MessageKey)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </Banner>
                ) : null
              }
            />
          ) : (
            <PanelActions>
              <Button variant="primary" icon="compress" loading={busy} onClick={() => void compress()}>
                {t("tools.compress.run")}
              </Button>
            </PanelActions>
          )}
        </Bench>
      )}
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
  const more = useRef<HTMLInputElement>(null);
  const { run, busy, error } = useToolRunner();
  const change = (next: File[]) => {
    setFiles(next);
    setOut(null);
  };
  const make = () =>
    run(async () => {
      const { photoPages } = await import("../upload/ingest.ts");
      const images = [];
      for (const f of files) images.push(...(await photoPages(f, { cleanup })));
      const title = baseName(files[0]?.name ?? "images");
      const bytes = jpegPagesToPdf(images, title, paper);
      setOut([{ name: `${title}.pdf`, bytes, mime: "application/pdf", pages: images.length }]);
    });
  return (
    <ToolLayout id="images-to-pdf">
      {!files.length ? (
        <FileDrop accept="image/*,.heic,.heif" multiple label={t("tools.images-to-pdf.drop")} onFiles={change} />
      ) : (
        <div className="tool-bench">
          <aside className="tool-panel" aria-label={t(tk("images-to-pdf", "title"))}>
            <div className="panel-count">
              <strong>{t("tools.images-to-pdf.count", { count: files.length })}</strong>
              {files.length > 1 ? <span>{t("tools.merge.drag")}</span> : null}
            </div>
            <section className="scan-section">
              <SegmentedControl
                label={t("tools.images-to-pdf.paper")}
                value={paper}
                onChange={(p) => (setPaper(p), setOut(null))}
                options={[
                  { value: "fit", label: t("tools.images-to-pdf.fit") },
                  { value: "A4", label: "A4" },
                  { value: "Letter", label: "Letter" },
                ]}
              />
              <Checkbox label={t("upload.cleanup")} checked={cleanup} onChange={(on) => (setCleanup(on), setOut(null))} />
            </section>
            <ToolStatus error={error} />
            {out ? (
              <ToolResult outputs={out} />
            ) : (
              <PanelActions>
                <Button variant="primary" icon="document" loading={busy} onClick={() => void make()}>
                  {t("tools.images-to-pdf.run")}
                </Button>
              </PanelActions>
            )}
            <Button variant="text" onClick={() => change([])}>
              {t("tools.common.startOver")}
            </Button>
          </aside>
          <div className="tool-stage">
            <OrderGrid items={files} onChange={change} name={(f) => f.name} card={(f) => <ImageCover file={f} />} onAdd={() => more.current?.click()} addLabel={t("tools.images-to-pdf.add")} label={t("tools.merge.order")} />
            <input
              ref={more}
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              hidden
              aria-label={t("tools.images-to-pdf.add")}
              onChange={(e) => {
                const list = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                if (list.length) change([...files, ...list]);
              }}
            />
          </div>
        </div>
      )}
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
  const { run, busy, error } = useToolRunner();
  const convert = () =>
    run(async () => {
      if (!src) return;
      const ext = format === "png" ? "png" : "jpg";
      const mime = format === "png" ? "image/png" : "image/jpeg";
      const pdf = await pdfLib();
      const images = await pdf.pdfToImages(src.bytes, { dpi: Number(dpi), format, quality: 0.9 }, await renderDeps());
      const files = images.map((im) => ({ name: `${src.name}-${String(im.page).padStart(2, "0")}.${ext}`, bytes: im.bytes, mime }));
      setOut(files.length > 1 ? [{ name: `${src.name}-images.zip`, bytes: createZip(files), mime: "application/zip" }, ...files] : files);
    });
  return (
    <ToolLayout id="pdf-to-images">
      {!src ? (
        <PdfPicker onPick={(s) => (setSrc(s[0] ?? null), setOut(null))} />
      ) : (
        <Bench id="pdf-to-images" source={src} onChange={() => (setSrc(null), setOut(null))} busy={busy} stage={<PdfPages bytes={src.bytes} pages={src.pages} />}>
          <section className="scan-section">
            <SegmentedControl
              label={t("tools.pdf-to-images.format")}
              value={format}
              onChange={(f) => (setFormat(f), setOut(null))}
              options={[
                { value: "jpeg", label: "JPG" },
                { value: "png", label: "PNG" },
              ]}
            />
            <SelectField
              label={t("tools.pdf-to-images.dpi")}
              value={dpi}
              onChange={(e) => (setDpi(e.currentTarget.value), setOut(null))}
              options={["72", "150", "300"].map((d) => ({ value: d, label: `${d} dpi` }))}
            />
          </section>
          <ToolStatus error={error} />
          {out ? (
            <ToolResult outputs={out} />
          ) : (
            <PanelActions>
              <Button variant="primary" icon="image" loading={busy} onClick={() => void convert()}>
                {t("tools.pdf-to-images.run")}
              </Button>
            </PanelActions>
          )}
        </Bench>
      )}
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
  const { run, busy, error } = useToolRunner();
  const words = text.trim();
  const mark = async (bytes: Uint8Array) => (await pdfLib()).addWatermark(bytes, { text: words, opacity: opacity / 100, angleDeg: 35, tiled, paint: await textPainter() });
  const first = useFirstPage(src);
  const shown = usePreview(first, words ? mark : null, `${words}|${opacity}|${tiled}`);
  const apply = () =>
    run(async () => {
      if (!src || !words) return;
      setOut([{ name: `${src.name} (${t("tools.watermark.suffix")}).pdf`, bytes: await mark(src.bytes), mime: "application/pdf", pages: src.pages }]);
    });
  return (
    <ToolLayout id="watermark">
      {!src ? (
        <PdfPicker onPick={(s) => (setSrc(s[0] ?? null), setOut(null))} />
      ) : (
        <Bench id="watermark" source={src} onChange={() => (setSrc(null), setOut(null))} busy={busy} stage={shown ? <PdfPages bytes={shown} pages={1} /> : null}>
          <form
            className="scan-section"
            onChange={() => setOut(null)}
            onSubmit={(e) => {
              e.preventDefault();
              void apply();
            }}
          >
            <WatermarkField
              label={t("tools.watermark.text")}
              placeholder={t("tools.watermark.placeholder", { date: isoDate(new Date()) })}
              value={text}
              onChange={(v) => {
                setText(v);
                setOut(null);
              }}
            />
            <Slider label={t("tools.watermark.opacity")} min={10} max={60} value={opacity} format={(v) => `${v}%`} onChange={setOpacity} />
            <Checkbox label={t("tools.watermark.tiled")} checked={tiled} onChange={setTiled} />
            <ToolStatus error={error} />
            {out ? null : (
              <PanelActions>
                <Button type="submit" variant="primary" icon="droplet" disabled={!words} loading={busy}>
                  {t("tools.watermark.run")}
                </Button>
              </PanelActions>
            )}
          </form>
          {out ? <ToolResult outputs={out} of={src} /> : null}
        </Bench>
      )}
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

export function PagesTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [pages, setPages] = useState<PageState[]>([]);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error } = useToolRunner();
  useEffect(() => {
    setPages(src ? Array.from({ length: src.pages }, (_, i) => ({ original: i + 1, rotation: 0, deleted: false })) : []);
    setOut(null);
  }, [src]);
  const ops = useMemo(() => pageOps(pages), [pages]);
  const save = () =>
    run(async () => {
      if (!src || !ops.length) return;
      const pdf = await pdfLib();
      const bytes = await pdf.editPages(src.bytes, ops);
      setOut([{ name: `${src.name}.pdf`, bytes, mime: "application/pdf", pages: pages.filter((p) => !p.deleted).length }]);
    });
  return (
    <ToolLayout id="pages">
      {!src ? (
        <PdfPicker onPick={(s) => setSrc(s[0] ?? null)} />
      ) : (
        <Bench id="pages" source={src} onChange={() => setSrc(null)} busy={busy} stage={<PageSorter bytes={src.bytes} pages={pages} onChange={(next) => (setPages(next), setOut(null))} />}>
          <p className="scan-section__note">{t("tools.pages.hint")}</p>
          <ToolStatus error={error} />
          {out ? (
            <ToolResult outputs={out} of={src} />
          ) : (
            <PanelActions>
              <Button variant="primary" icon="check" disabled={!ops.length || pages.every((p) => p.deleted)} loading={busy} onClick={() => void save()}>
                {t("tools.pages.run")}
              </Button>
            </PanelActions>
          )}
        </Bench>
      )}
    </ToolLayout>
  );
}

/** Pages to drag, turn and take out; every button also works without a mouse. */
function PageSorter({ bytes, pages, onChange }: { bytes: Uint8Array; pages: PageState[]; onChange: (pages: PageState[]) => void }) {
  const { t } = useI18n();
  const drawer = usePageDrawer(bytes);
  const [held, setHeld] = useState<number | null>(null);
  const update = (i: number, patch: Partial<PageState>) => onChange(pages.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <ol className="stage-pages stage-pages--sort" style={onStage(pages.length)}>
      {pages.map((p, i) => (
        <li
          key={p.original}
          className={`stage-page${p.deleted ? " stage-page--gone" : ""}${held === i ? " order-card--held" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            setHeld(i);
          }}
          onDragOver={(e) => {
            if (held === null) return;
            e.preventDefault();
            if (held === i) return;
            onChange(moved(pages, held, i));
            setHeld(i);
          }}
          onDrop={(e) => e.preventDefault()}
          onDragEnd={() => setHeld(null)}
        >
          <PageImage drawer={drawer} page={p.original} width={300} rotation={p.rotation} label={t("tools.pages.pageLabel", { n: p.original })} />
          <span className="stage-page__n">{p.deleted ? t("tools.pages.deleted") : p.original}</span>
          <span className="stage-page__tools">
            <Button size="sm" variant="text" icon="arrowLeft" iconOnly disabled={i === 0} onClick={() => onChange(moved(pages, i, i - 1))}>
              {t("tools.pages.moveLeft", { n: p.original })}
            </Button>
            <Button size="sm" variant="text" icon="rotate" iconOnly onClick={() => update(i, { rotation: ((p.rotation + 90) % 360) as PageState["rotation"] })}>
              {t("tools.pages.rotate", { n: p.original })}
            </Button>
            <Button size="sm" variant="text" icon={p.deleted ? "undo" : "trash"} iconOnly onClick={() => update(i, { deleted: !p.deleted })}>
              {p.deleted ? t("tools.pages.restore", { n: p.original }) : t("tools.pages.delete", { n: p.original })}
            </Button>
            <Button size="sm" variant="text" icon="arrowRight" iconOnly disabled={i === pages.length - 1} onClick={() => onChange(moved(pages, i, i + 1))}>
              {t("tools.pages.moveRight", { n: p.original })}
            </Button>
          </span>
        </li>
      ))}
    </ol>
  );
}
