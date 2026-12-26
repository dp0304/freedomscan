/** Study tools (§8.6): book scan (split two-page spreads). The mistake book has a file of its own. */
import { useRef, useState } from "react";
import type { FilterMode } from "@freedomscan/imaging";
import { Button, Checkbox, Icon, ProgressBar, SelectField } from "@freedomscan/ui";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { rgbaToDataUrl } from "../../lib/codec.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { CornerDialog } from "../../components/CornerEditor.tsx";
import { releaseScans, scan, scanKey } from "../../lib/scan/client.ts";
import { pageDpi, SCAN_FILTERS, type NormQuad } from "../../lib/scan/helpers.ts";
import { onStage, PanelActions } from "./bench.tsx";
import { ImageCover, OrderGrid } from "./order.tsx";
import { FileDrop, ToolLayout, ToolResult, ToolStatus, useToolRunner, type ToolOutput } from "./common.tsx";

// ------------------------------------------------------------------------------- book scan
const PHOTOS = "image/jpeg,image/png,image/webp,image/heic,image/heif";

/**
 * Photos of an open book → flat pages: each spread is split at the gutter, flattened and cropped
 * to its own edges (flattenBookSpread: page curl, gutter shadow, fingers painted out after the
 * crop), then fixed and filtered — all in the scan worker, one photo at a time. A spread without
 * a sure outline stops for the corner editor; blurry photos are named so they can be retaken.
 */
export function BookScanTool() {
  const { t, fmt } = useI18n();
  const [files, setFiles] = useState<File[]>([]);
  const [split, setSplit] = useState(true);
  const [fingers, setFingers] = useState(true);
  const [fix, setFix] = useState(true);
  const [filter, setFilter] = useState<FilterMode>("auto");
  const [pages, setPages] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /** Photos (1-based) that came out blurry. */
  const [blurry, setBlurry] = useState<number[]>([]);
  /** The corner editor, waiting for an answer (null = keep the library's own crop). */
  const [corners, setCorners] = useState<{ key: string; answer: (quad: NormQuad | null) => void } | null>(null);
  const cornersRef = useRef(corners);
  cornersRef.current = corners;
  const ask = (key: string) => new Promise<NormQuad | null>((answer) => setCorners({ key, answer }));
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const more = useRef<HTMLInputElement>(null);
  const { run, busy, error } = useToolRunner();

  const make = () =>
    run(async () => {
      const list: (JpegPage & { url: string })[] = [];
      const blurred: number[] = [];
      setPages([]);
      setBlurry([]);
      setOut(null);
      setProgress({ done: 0, total: files.length });
      try {
        for (const [i, file] of files.entries()) {
          const key = scanKey("book");
          let r = await scan("book", { key, source: file, split, filter, fix, fingers });
          if (r.blurry) setBlurry((blurred.push(i + 1), [...blurred]));
          if (r.needsCorners) {
            const quad = await ask(key);
            if (quad) r = await scan("book", { source: file, split, filter, fix, fingers, quad });
          }
          releaseScans([key]);
          for (const p of r.pages) list.push({ bytes: p.bytes, width: p.width, height: p.height, dpi: pageDpi(p.width, p.height), url: await rgbaToDataUrl(p.preview, "image/jpeg") });
          setPages(list.map((p) => p.url));
          setProgress({ done: i + 1, total: files.length });
        }
        const title = files[0]?.name.replace(/\.[^.]+$/, "") ?? "book";
        const bytes = jpegPagesToPdf(list, title);
        setOut([{ name: `${title}.pdf`, bytes, mime: "application/pdf", pages: list.length }]);
      } finally {
        setProgress(null);
      }
    });

  const change = (next: File[]) => {
    setFiles(next);
    setOut(null);
    setPages([]);
    setBlurry([]);
  };
  /** A setting changed: what was made does not show it. */
  const set = <T,>(put: (v: T) => void) => (v: T) => {
    put(v);
    setOut(null);
    setPages([]);
  };

  return (
    <ToolLayout id="book-scan">
      {!files.length ? (
        <FileDrop accept={PHOTOS} multiple onFiles={change} label={t("tools.book-scan.drop")} hint={t("tools.book-scan.dropHint")} />
      ) : (
        <div className="tool-bench">
          <aside className="tool-panel" aria-label={t("tools.book-scan.title")}>
            <div className="panel-count">
              <strong>{t("tools.book-scan.count", { count: files.length })}</strong>
              {files.length > 1 ? <span>{t("tools.merge.drag")}</span> : null}
            </div>
            <section className="scan-section">
              <Checkbox label={t("tools.book-scan.split")} description={t("tools.book-scan.splitHint")} checked={split} onChange={set(setSplit)} />
              <Checkbox label={t("tools.book-scan.fingers")} description={t("tools.book-scan.fingersHint")} checked={fingers} onChange={set(setFingers)} />
              <Checkbox label={t("scan.fix")} description={t("scan.fixHint")} checked={fix} onChange={set(setFix)} />
              <SelectField
                label={t("scan.filters")}
                value={filter}
                onChange={(e) => set(setFilter)(e.currentTarget.value as FilterMode)}
                options={SCAN_FILTERS.map((m) => ({ value: m, label: t(`scan.filter.${m}` as MessageKey) }))}
              />
            </section>
            {blurry.length ? (
              <div className="photo-note" role="note">
                <Icon name="warning" size={16} />
                <p className="photo-note__text">{t("tools.book-scan.blurry", { list: fmt.list(blurry.map(String)) })}</p>
              </div>
            ) : null}
            <ToolStatus error={error} />
            {out ? (
              <ToolResult outputs={out} />
            ) : progress ? (
              <ProgressBar value={progress.done} max={progress.total} label={t("tools.book-scan.working", { n: Math.min(progress.done + 1, progress.total), total: progress.total })} />
            ) : (
              <PanelActions>
                <Button variant="primary" icon="book" loading={busy} onClick={() => void make()}>
                  {t("tools.images-to-pdf.run")}
                </Button>
              </PanelActions>
            )}
            <Button variant="text" disabled={busy} onClick={() => change([])}>
              {t("tools.common.startOver")}
            </Button>
          </aside>
          <div className="tool-stage" aria-busy={busy}>
            {pages.length ? (
              <ol className="stage-pages" style={onStage(pages.length)} aria-label={t("tools.book-scan.pages", { count: pages.length })}>
                {pages.map((url, i) => (
                  <li key={i} className="stage-page">
                    <span className="sheet">
                      <img src={url} alt="" />
                    </span>
                    <span className="stage-page__n">{i + 1}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <OrderGrid items={files} onChange={busy ? () => undefined : change} name={(f) => f.name} card={(f) => <ImageCover file={f} />} onAdd={() => more.current?.click()} addLabel={t("tools.book-scan.more")} label={t("tools.merge.order")} />
            )}
            <input
              ref={more}
              type="file"
              accept={PHOTOS}
              multiple
              hidden
              aria-label={t("tools.book-scan.more")}
              onChange={(e) => {
                const list = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = "";
                if (list.length) change([...files, ...list]);
              }}
            />
          </div>
        </div>
      )}
      <CornerDialog
        open={!!corners}
        photoKey={corners?.key ?? null}
        current={null}
        mode="check"
        onApply={(quad) => {
          cornersRef.current?.answer(quad);
          setCorners(null);
        }}
        onClose={() => {
          cornersRef.current?.answer(null);
          setCorners(null);
        }}
      />
    </ToolLayout>
  );
}
