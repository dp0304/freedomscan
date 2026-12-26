/**
 * True-size copies (證件影本, §8.7) and customs / travel papers (海關／通關文件).
 *
 * Each photo is flattened in the scan worker (docLoad): the document is found and straightened,
 * a passport is turned upright from its machine-readable zone and its data page cut out of a
 * photo of the open booklet, and a card's side (portrait / emblem) is measured so a front and a
 * back come out front first. The copies are laid out at real size with layoutCopies (A4 or
 * Letter, 300 dpi, a canvas watermark) and saved as one PDF plus JPG pages. Customs papers add
 * carbon-copy forms (cleanCarbonForm: tinted paper → white, red seals kept) and other paperwork
 * (the automatic look: white paper, crisp print, seals and signatures in their colour).
 *
 * A photo without a clear outline (none found, or `reliable === false`) opens the corner editor —
 * one at a time — instead of silently copying the whole photo; a blurry photo gets a note with a
 * way to pick another.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DOCUMENT_SIZES_MM, type CopyWarning, type DocumentKind, type DocumentSizeId } from "@freedomscan/imaging";
import { Button, Icon, SegmentedControl, SelectField, Spinner } from "@freedomscan/ui";
import { tk } from "../../app/paths.ts";
import { BlurNote, CornerDialog, type CornerMode } from "../../components/CornerEditor.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { rgbaToDataUrl } from "../../lib/codec.ts";
import { homePaper } from "../../lib/country.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { releaseScans, scan, scanKey } from "../../lib/scan/client.ts";
import type { DocLoadResult, DocLook } from "../../lib/scan/engine.ts";
import {
  CARD_SIZE_IDS,
  COPY_LOOKS,
  COPY_SIZE_ORDER,
  guessSizeId,
  pageDpi,
  rotateBy,
  sheetFixes,
  sourceDpiAt,
  TRAVEL_SIZE_ORDER,
  type CopyLook,
  type NormQuad,
  type Rotation,
  type SheetFound,
} from "../../lib/scan/helpers.ts";
import { FileDrop, ToolLayout, ToolResult, ToolStatus, useToolRunner, type ToolOutput } from "./common.tsx";
import { WatermarkField } from "./watermarkField.tsx";

/** "copy" = placed at true size; the others are whole pages (customs). */
type Kind = "copy" | "carbon" | "paper";

interface DocItem {
  key: string;
  name: string;
  file: File;
  status: "loading" | "ready" | "error";
  width: number;
  height: number;
  found: boolean;
  mrz: DocLoadResult["mrz"];
  dataPage: boolean;
  side: DocLoadResult["side"];
  sideScore: number;
  paperTint: number;
  sizeId: DocumentSizeId;
  kind: Kind;
  rotation: Rotation;
  /** No outline or an unsure one (the corner editor is offered / opened). */
  needsCorners: boolean;
  cornersSeen: boolean;
  /** Corners set by hand. */
  quad: NormQuad | null;
  /** What was put right on the card or the paper, unless it is to stay as it was photographed. */
  sheet: SheetFound;
  asItWas: boolean;
  blurry: boolean;
  /** The type / kind was picked by hand (kept when the photo is re-flattened). */
  userType: boolean;
  /** Bumped when the flattened page changes (re-cropped / replaced): thumbnails follow. */
  rev: number;
}

const PREVIEW_DPI = 60;
const COPY_DPI = 300;
/** Paper tint (autoFix colour-cast) from which a page counts as pink / yellow carbon paper. */
const CARBON_TINT = 0.1;

const SIZE_KEYS: Partial<Record<string, MessageKey>> = Object.fromEntries(
  COPY_SIZE_ORDER.map((id) => [id, `copies.size.${id}` as MessageKey]),
);

/** Picker ids: the given order first, then anything the library added since. */
function sizeIds(order: readonly DocumentSizeId[]): DocumentSizeId[] {
  const all = Object.keys(DOCUMENT_SIZES_MM) as DocumentSizeId[];
  return [...order.filter((id) => id in DOCUMENT_SIZES_MM), ...all.filter((id) => !order.includes(id))];
}

const mm = (n: number) => (Math.round(n * 10) / 10).toString();

function useSizeLabel() {
  const { t } = useI18n();
  return useCallback(
    (id: DocumentSizeId) => {
      const s = DOCUMENT_SIZES_MM[id];
      const key = SIZE_KEYS[id];
      return `${key ? t(key) : s.label} · ${mm(s.widthMm)} × ${mm(s.heightMm)} mm`;
    },
    [t],
  );
}

const lookMode = (kind: Kind): DocLook => (kind === "carbon" ? "carbon" : kind === "paper" ? "auto" : "original");

// ------------------------------------------------------------------------------------- items

const loadedFields = (r: DocLoadResult) => ({
  status: "ready" as const,
  width: r.width,
  height: r.height,
  found: r.found,
  mrz: r.mrz,
  dataPage: r.dataPage,
  side: r.side,
  sideScore: r.sideScore,
  paperTint: r.paperTint,
  sheet: r.sheet,
});

function useDocItems(classify: (r: DocLoadResult) => Pick<DocItem, "sizeId" | "kind">, expect?: DocumentKind) {
  const [items, setItems] = useState<DocItem[]>([]);
  const [ordered, setOrdered] = useState(false);
  const keys = useRef<string[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => releaseScans(keys.current), []);

  const patch = useCallback((key: string, p: Partial<DocItem>) => setItems((list) => list.map((it) => (it.key === key ? { ...it, ...p } : it))), []);

  const add = useCallback(
    async (files: File[]) => {
      const fresh: DocItem[] = files.map((f) => ({
        key: scanKey("doc"),
        name: f.name,
        file: f,
        status: "loading",
        width: 0,
        height: 0,
        found: false,
        mrz: null,
        dataPage: false,
        side: null,
        sideScore: 0,
        paperTint: 0,
        sizeId: "id1",
        kind: "copy",
        rotation: 0,
        needsCorners: false,
        cornersSeen: false,
        quad: null,
        sheet: {},
        asItWas: false,
        blurry: false,
        userType: false,
        rev: 0,
      }));
      keys.current.push(...fresh.map((f) => f.key));
      setItems((list) => [...list, ...fresh]);
      const loaded: DocItem[] = [];
      for (const [i, file] of files.entries()) {
        const it = fresh[i]!;
        try {
          const r = await scan("docLoad", { key: it.key, source: file, ...(expect ? { expect } : {}) });
          const next: DocItem = { ...it, ...loadedFields(r), needsCorners: r.needsCorners, blurry: r.blurry, ...classify(r) };
          loaded.push(next);
          patch(it.key, next);
        } catch {
          patch(it.key, { status: "error" });
        }
      }
      // A front and a back added together: the portrait side (人像面) goes first.
      const cards = loaded.filter((x) => x.kind === "copy" && CARD_SIZE_IDS.includes(x.sizeId));
      if (cards.length === 2) {
        const [a, b] = cards as [DocItem, DocItem];
        if (b.sideScore > a.sideScore && (b.side === "front" || a.side === "back")) {
          setItems((list) => {
            const ia = list.findIndex((x) => x.key === a.key);
            const ib = list.findIndex((x) => x.key === b.key);
            if (ia < 0 || ib < 0) return list;
            const next = [...list];
            next[ia] = list[ib]!;
            next[ib] = list[ia]!;
            return next;
          });
          setOrdered(true);
        }
      }
    },
    [classify, patch, expect],
  );

  /** Flatten again: with corners set by hand, from another photo (blurry → replaced), or with the paper as it was. */
  const reload = useCallback(
    async (key: string, opts: { quad?: NormQuad; file?: File; asItWas?: boolean }) => {
      const it = itemsRef.current.find((x) => x.key === key);
      if (!it) return;
      const file = opts.file ?? it.file;
      const quad = opts.file ? null : (opts.quad ?? it.quad);
      const asItWas = opts.asItWas ?? (!opts.file && it.asItWas);
      patch(key, { status: "loading", ...(opts.file ? { file, name: file.name } : {}) });
      try {
        const r = await scan("docLoad", { key, source: file, ...(expect ? { expect } : {}), ...(quad ? { quad } : {}), repair: !asItWas });
        const fresh = { quad, asItWas, ...(opts.file ? { needsCorners: r.needsCorners, cornersSeen: false, blurry: r.blurry, userType: false } : {}) };
        patch(key, { ...loadedFields(r), ...fresh, ...(opts.file || !it.userType ? classify(r) : {}), rev: it.rev + 1 });
      } catch {
        patch(key, { status: "error" });
      }
    },
    [classify, patch, expect],
  );

  const move = useCallback((key: string, delta: -1 | 1) => {
    setItems((list) => {
      const i = list.findIndex((x) => x.key === key);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    setOrdered(false);
  }, []);

  const remove = useCallback((key: string) => {
    releaseScans([key]);
    setItems((list) => list.filter((x) => x.key !== key));
  }, []);

  const clear = useCallback(() => {
    setItems((list) => {
      releaseScans(list.map((x) => x.key));
      return [];
    });
    setOrdered(false);
  }, []);

  return { items, add, patch, reload, move, remove, clear, ordered };
}

type Docs = ReturnType<typeof useDocItems>;

/**
 * The corner editor for document photos: opens by itself for each photo without a clear outline
 * (one at a time, in order), and from a row's "Adjust corners".
 */
function useDocCorners(docs: Docs) {
  const [open, setOpen] = useState<{ key: string; mode: CornerMode } | null>(null);
  const pending = docs.items.find((x) => x.status === "ready" && x.needsCorners && !x.cornersSeen);
  useEffect(() => {
    if (open || !pending) return;
    docs.patch(pending.key, { cornersSeen: true });
    setOpen({ key: pending.key, mode: "check" });
    // pending?.key is the trigger; docs.patch is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pending?.key]);
  const item = open ? docs.items.find((x) => x.key === open.key) : undefined;
  const dialog = (
    <CornerDialog
      open={!!item}
      photoKey={item?.key ?? null}
      current={item?.quad ?? null}
      mode={open?.mode ?? "adjust"}
      onApply={(quad) => {
        setOpen(null);
        if (item) void docs.reload(item.key, { quad });
      }}
      onClose={() => setOpen(null)}
    />
  );
  return { adjust: (key: string) => setOpen({ key, mode: "adjust" }), dialog };
}

/** Thumbnail of an item in its look (straightened; customs pages cleaned). */
function useLookThumb(item: DocItem) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (item.status !== "ready") return;
    let cancelled = false;
    void scan("docLook", { key: item.key, mode: lookMode(item.kind), fix: item.kind === "paper", rotation: item.rotation, maxSide: 360 })
      .then((r) => rgbaToDataUrl(r.image, "image/jpeg"))
      .then((u) => {
        if (!cancelled) setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [item.key, item.status, item.kind, item.rotation, item.rev]);
  return url;
}

// ------------------------------------------------------------------------------------- preview

interface PreviewState {
  pages: string[];
  warnings: CopyWarning[];
  busy: boolean;
}

/** Live layout of the true-size copies at a low dpi (debounced; the newest request wins). */
function useCopiesPreview(items: DocItem[], paper: "a4" | "letter", look: CopyLook, watermark: string): PreviewState {
  const [state, setState] = useState<PreviewState>({ pages: [], warnings: [], busy: false });
  const seq = useRef(0);
  const sig = JSON.stringify([items.map((i) => [i.key, i.sizeId, i.rotation, i.rev]), paper, look, watermark.trim()]);
  useEffect(() => {
    const id = ++seq.current;
    if (!items.length) {
      setState({ pages: [], warnings: [], busy: false });
      return;
    }
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const r = await scan("copies", {
            items: items.map((it) => ({ key: it.key, sizeId: it.sizeId, rotation: it.rotation })),
            paper,
            dpi: PREVIEW_DPI,
            look: COPY_LOOKS[look],
            fix: true,
            watermark: watermark.trim(),
          });
          const pages = await Promise.all((r.images ?? []).map((img) => rgbaToDataUrl(img, "image/jpeg")));
          if (id === seq.current) setState({ pages, warnings: r.warnings, busy: false });
        } catch {
          if (id === seq.current) setState((s) => ({ ...s, busy: false }));
        }
      })();
    }, 220);
    return () => clearTimeout(timer);
    // sig stands for the inputs that change the layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return state;
}

// ------------------------------------------------------------------------------------- pieces

function ItemNotes({ item, warnings, onAdjust, onRepair }: { item: DocItem; warnings: CopyWarning[]; onAdjust: () => void; onRepair: (on: boolean) => void }) {
  const { t, fmt } = useI18n();
  const notes: { tone: "ok" | "warn"; text: string; key: string; act?: { label: string; onClick: () => void } }[] = [];
  const fixes = sheetFixes(item.sheet);
  if (item.mrz?.rotation) notes.push({ tone: "ok", key: "rot", text: t("copies.rotated") });
  if (item.dataPage) notes.push({ tone: "ok", key: "dp", text: t("copies.dataPage") });
  if (item.quad) notes.push({ tone: "ok", key: "q", text: t("scan.corners.manual") });
  else if (item.needsCorners) notes.push({ tone: "warn", key: "nf", text: t("copies.notFound"), act: { label: t("scan.corners.adjust"), onClick: onAdjust } });
  if (fixes.length) notes.push({ tone: "ok", key: "sh", text: fmt.list(fixes.map((id) => t(`scan.fix.${id}`))), act: { label: t("act.undo"), onClick: () => onRepair(false) } });
  else if (item.asItWas) notes.push({ tone: "ok", key: "sh", text: t("copies.asItWas"), act: { label: t("copies.repair"), onClick: () => onRepair(true) } });
  if (item.kind === "copy") {
    const s = DOCUMENT_SIZES_MM[item.sizeId];
    if (!s.verified) notes.push({ tone: "warn", key: "uv", text: t("copies.unverified", { size: `${mm(s.widthMm)} × ${mm(s.heightMm)}` }) });
    const rotated = item.rotation === 90 || item.rotation === 270;
    const dpi = sourceDpiAt(rotated ? item.height : item.width, rotated ? item.width : item.height, s);
    if (dpi < 0.9 * COPY_DPI) notes.push({ tone: "warn", key: "up", text: t("copies.warn.upscaled") });
    for (const w of warnings) {
      if (w.code === "aspect") notes.push({ tone: "warn", key: "as", text: t("copies.warn.aspect") });
      if (w.code === "too_large") notes.push({ tone: "warn", key: "tl", text: t("copies.warn.too_large") });
    }
  }
  if (!notes.length) return null;
  return (
    <ul className="copy-item__notes">
      {notes.map((n) => (
        <li key={n.key} className={`copy-note copy-note--${n.tone}`}>
          <Icon name={n.tone === "ok" ? "check" : "warning"} size={14} strokeWidth={2.2} />
          <span>
            {n.text}
            {n.act ? (
              <>
                {" "}
                <button type="button" className="copy-note__action" onClick={n.act.onClick}>
                  {n.act.label}
                </button>
              </>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DocRow({
  item,
  index,
  count,
  warnings,
  sizeOrder,
  withKind,
  onPatch,
  onMove,
  onRemove,
  onAdjust,
  onRepair,
  onReplace,
}: {
  item: DocItem;
  index: number;
  count: number;
  warnings: CopyWarning[];
  sizeOrder: readonly DocumentSizeId[];
  withKind: boolean;
  onPatch: (p: Partial<DocItem>) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onAdjust: () => void;
  onRepair: (on: boolean) => void;
  onReplace: (file: File) => void;
}) {
  const { t } = useI18n();
  const sizeLabel = useSizeLabel();
  const thumb = useLookThumb(item);
  const ids = useMemo(() => sizeIds(sizeOrder), [sizeOrder]);
  const ready = item.status === "ready";
  const sideBadge = item.kind === "copy" && CARD_SIZE_IDS.includes(item.sizeId) && item.side && item.side !== "unknown" ? t(item.side === "front" ? "copies.side.front" : "copies.side.back") : null;
  const mrzBadge = item.mrz?.format ? t("copies.mrz", { format: item.mrz.format }) : null;

  return (
    <li className="copy-item">
      <span className="copy-item__thumb">
        {ready && thumb ? <img src={thumb} alt="" /> : item.status === "error" ? <Icon name="warning" size={26} className="copy-item__failed" /> : <Spinner size={18} />}
        <span className="copy-item__n" aria-hidden="true">
          {index + 1}
        </span>
      </span>
      <div className="copy-item__body">
        <p className="copy-item__title">
          <span className="copy-item__name">{t("copies.item", { n: index + 1 })}</span>
          {sideBadge ? <span className="copy-badge">{sideBadge}</span> : null}
          {mrzBadge ? <span className="copy-badge copy-badge--mrz">{mrzBadge}</span> : null}
        </p>
        {item.status === "error" ? (
          <p className="copy-note copy-note--warn">
            <Icon name="warning" size={14} strokeWidth={2.2} />
            <span>{t("copies.failed", { name: item.name })}</span>
          </p>
        ) : !ready ? (
          <p className="field-note">{t("copies.loading", { name: item.name })}</p>
        ) : (
          <>
            {withKind ? (
              <SelectField
                label={t("customs.kind")}
                value={item.kind}
                onChange={(e) => onPatch({ kind: e.currentTarget.value as Kind, userType: true })}
                options={[
                  { value: "copy", label: t("customs.kind.copy") },
                  { value: "carbon", label: t("customs.kind.carbon") },
                  { value: "paper", label: t("customs.kind.paper") },
                ]}
              />
            ) : null}
            {item.kind === "copy" ? (
              <SelectField
                label={t("copies.type")}
                value={item.sizeId}
                onChange={(e) => onPatch({ sizeId: e.currentTarget.value as DocumentSizeId, userType: true })}
                options={ids.map((id) => ({ value: id, label: sizeLabel(id) }))}
              />
            ) : (
              <p className="field-note">{t(item.kind === "carbon" ? "customs.carbonHint" : "customs.paperHint")}</p>
            )}
            <ItemNotes item={item} warnings={warnings} onAdjust={onAdjust} onRepair={onRepair} />
            {item.blurry ? <BlurNote onReplace={onReplace} /> : null}
          </>
        )}
      </div>
      <div className="copy-item__actions">
        <Button size="sm" variant="text" icon="rotate" iconOnly disabled={!ready} onClick={() => onPatch({ rotation: rotateBy(item.rotation, 90) })}>
          {t("copies.rotate")}
        </Button>
        <Button size="sm" variant="text" icon="scissors" iconOnly disabled={!ready} onClick={onAdjust}>
          {t("scan.corners.adjust")}
        </Button>
        <Button size="sm" variant="text" icon="arrowUp" iconOnly disabled={index === 0} onClick={() => onMove(-1)}>
          {t("copies.moveUp")}
        </Button>
        <Button size="sm" variant="text" icon="arrowDown" iconOnly disabled={index === count - 1} onClick={() => onMove(1)}>
          {t("copies.moveDown")}
        </Button>
        <Button size="sm" variant="text" icon="close" iconOnly onClick={onRemove}>
          {t("copies.remove")}
        </Button>
      </div>
    </li>
  );
}

function PaperPreview({ pages, extra = [], busy, empty }: { pages: string[]; extra?: (string | null)[]; busy: boolean; empty: string }) {
  const { t } = useI18n();
  const all = [...pages, ...extra];
  return (
    <section className="copy-preview" aria-label={t("copies.preview")} aria-busy={busy}>
      <div className="copy-preview__head">
        <h2 className="scan-section__title">{t("copies.preview")}</h2>
        {busy ? <Spinner size={14} label={t("shell.loading")} /> : null}
      </div>
      {all.length ? (
        <ol className="copy-preview__pages">
          {all.map((src, i) => (
            <li key={i} className="copy-preview__page">
              {src ? <img src={src} alt={t("scan.pageOf", { n: i + 1, total: all.length })} /> : <Spinner size={18} />}
              <span className="copy-preview__label">{t("scan.pageOf", { n: i + 1, total: all.length })}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="copy-preview__empty">{empty}</p>
      )}
      <p className="copy-preview__note">
        <Icon name="print" size={14} /> {t("copies.trueSize")}
      </p>
    </section>
  );
}

function useCopyOptions() {
  const [paper, setPaper] = useState(homePaper);
  const [look, setLook] = useState<CopyLook>("color");
  const [watermark, setWatermark] = useState("");
  return { paper, setPaper, look, setLook, watermark, setWatermark };
}

function CopyOptions({ o }: { o: ReturnType<typeof useCopyOptions> }) {
  const { t } = useI18n();
  return (
    <div className="copy-options">
      <SegmentedControl
        label={t("copies.paper")}
        value={o.paper}
        onChange={o.setPaper}
        options={[
          { value: "a4", label: "A4" },
          { value: "letter", label: "Letter" },
        ]}
      />
      <SegmentedControl
        label={t("copies.look")}
        value={o.look}
        onChange={o.setLook}
        options={[
          { value: "color", label: t("copies.look.color") },
          { value: "photocopy", label: t("copies.look.photocopy") },
          { value: "bw", label: t("copies.look.bw") },
        ]}
      />
      <WatermarkField label={t("copies.watermark")} hint={t("copies.watermarkHint")} value={o.watermark} onChange={o.setWatermark} />
    </div>
  );
}

async function copyPages(items: DocItem[], o: ReturnType<typeof useCopyOptions>): Promise<JpegPage[]> {
  if (!items.length) return [];
  const r = await scan("copies", {
    items: items.map((it) => ({ key: it.key, sizeId: it.sizeId, rotation: it.rotation })),
    paper: o.paper,
    dpi: COPY_DPI,
    look: COPY_LOOKS[o.look],
    fix: true,
    watermark: o.watermark.trim(),
    encode: true,
  });
  return (r.pages ?? []).map((p) => ({ ...p, dpi: r.dpi }));
}

const warningsFor = (all: CopyWarning[], index: number) => all.filter((w) => w.item === index);

/** What was made is of what stood there then: after any change it goes, or somebody hands out the copy without the watermark. */
function useMade(items: DocItem[], o: ReturnType<typeof useCopyOptions>) {
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const from = JSON.stringify([o.paper, o.look, o.watermark, items.map((it) => [it.key, it.kind, it.sizeId, it.rotation, it.rev, it.status])]);
  useEffect(() => setOut(null), [from]);
  return [out, setOut] as const;
}

// ------------------------------------------------------------------------------------- ID copies

export function IdCopyTool() {
  const { t, locale } = useI18n();
  const defaultCard: DocumentSizeId = locale === "zh-Hans" ? "cn_id_card" : "id1";
  const classify = useCallback(
    (r: DocLoadResult): Pick<DocItem, "sizeId" | "kind"> => {
      const g = guessSizeId(r.width, r.height, r.mrz?.format ?? null);
      return { kind: "copy", sizeId: g === "id1" ? defaultCard : g };
    },
    [defaultCard],
  );
  const docs = useDocItems(classify, "card");
  const corners = useDocCorners(docs);
  const o = useCopyOptions();
  const ready = docs.items.filter((x) => x.status === "ready");
  const preview = useCopiesPreview(ready, o.paper, o.look, o.watermark);
  const [out, setOut] = useMade(docs.items, o);
  const { run, busy, error } = useToolRunner();
  const title = t(tk("id-card", "title"));

  const make = () =>
    run(async () => {
      const pages = await copyPages(ready, o);
      const pdf = jpegPagesToPdf(pages, title);
      setOut([
        { name: `${title}.pdf`, bytes: pdf, mime: "application/pdf", pages: pages.length },
        ...pages.map((p, i) => ({ name: pages.length > 1 ? `${title}-${i + 1}.jpg` : `${title}.jpg`, bytes: p.bytes, mime: "image/jpeg" })),
      ]);
    });

  return (
    <ToolLayout id="id-card">
      {!docs.items.length ? (
        <FileDrop accept="image/*" multiple label={t("copies.drop")} hint={t("copies.dropHint")} onFiles={(f) => void docs.add(f)} />
      ) : (
        <div className="copy-bench">
          <div className="copy-bench__main">
            <section className="copy-section" aria-labelledby="copies-items">
              <div className="scan-section__head">
                <h2 className="scan-section__title" id="copies-items">
                  {t("copies.items")}
                </h2>
                <AddMore onFiles={(f) => void docs.add(f)} />
              </div>
              {docs.ordered ? (
                <p className="copy-note copy-note--ok">
                  <Icon name="check" size={14} strokeWidth={2.2} />
                  <span>{t("copies.ordered")}</span>
                </p>
              ) : null}
              <ol className="copy-items">
                {docs.items.map((it, i) => (
                  <DocRow
                    key={it.key}
                    item={it}
                    index={i}
                    count={docs.items.length}
                    warnings={warningsFor(preview.warnings, ready.indexOf(it))}
                    sizeOrder={COPY_SIZE_ORDER}
                    withKind={false}
                    onPatch={(p) => docs.patch(it.key, p)}
                    onMove={(d) => docs.move(it.key, d)}
                    onRemove={() => docs.remove(it.key)}
                    onAdjust={() => corners.adjust(it.key)}
                    onRepair={(on) => void docs.reload(it.key, { asItWas: !on })}
                    onReplace={(file) => void docs.reload(it.key, { file })}
                  />
                ))}
              </ol>
            </section>
            <section className="copy-section" aria-label={t("copies.options")}>
              <CopyOptions o={o} />
            </section>
            <ToolStatus error={error} />
            {out ? <ToolResult outputs={out} /> : null}
            <div className="tool-actions">
              {out ? null : (
                <Button variant="primary" icon="idCard" disabled={!ready.length} loading={busy} onClick={() => void make()}>
                  {t("copies.run")}
                </Button>
              )}
              <Button variant={out ? "text" : "secondary"} onClick={docs.clear}>
                {t("tools.common.startOver")}
              </Button>
            </div>
          </div>
          <PaperPreview pages={preview.pages} busy={preview.busy} empty={t("copies.previewEmpty")} />
        </div>
      )}
      {corners.dialog}
    </ToolLayout>
  );
}

function AddMore({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size="sm" variant="secondary" icon="plus" onClick={() => ref.current?.click()}>
        {t("copies.add")}
      </Button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t("copies.add")}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

// ------------------------------------------------------------------------------------- customs

function classifyCustoms(r: DocLoadResult): Pick<DocItem, "sizeId" | "kind"> {
  if (r.mrz) return { kind: "copy", sizeId: guessSizeId(r.width, r.height, r.mrz.format) };
  const g = guessSizeId(r.width, r.height, null);
  if (g === "id1" || g === "passport") return { kind: "copy", sizeId: g };
  return { kind: r.paperTint >= CARBON_TINT ? "carbon" : "paper", sizeId: "a4" };
}

export function CustomsTool() {
  const { t } = useI18n();
  const docs = useDocItems(classifyCustoms);
  const corners = useDocCorners(docs);
  const o = useCopyOptions();
  const ready = docs.items.filter((x) => x.status === "ready");
  const copies = ready.filter((x) => x.kind === "copy");
  const pages = ready.filter((x) => x.kind !== "copy");
  const preview = useCopiesPreview(copies, o.paper, o.look, o.watermark);
  const extra = usePageLooks(pages);
  const [out, setOut] = useMade(docs.items, o);
  const { run, busy, error } = useToolRunner();
  const title = t(tk("customs", "title"));

  const make = () =>
    run(async () => {
      const list: JpegPage[] = await copyPages(copies, o);
      const copyCount = list.length;
      for (const it of pages) {
        const r = await scan("docRender", { key: it.key, mode: lookMode(it.kind), fix: it.kind === "paper", rotation: it.rotation });
        list.push({ bytes: r.bytes, width: r.width, height: r.height, dpi: pageDpi(r.width, r.height) });
      }
      const pdf = jpegPagesToPdf(list, title);
      setOut([
        { name: `${title}.pdf`, bytes: pdf, mime: "application/pdf", pages: list.length },
        ...list.slice(0, copyCount).map((p, i) => ({ name: copyCount > 1 ? `${title}-${i + 1}.jpg` : `${title}.jpg`, bytes: p.bytes, mime: "image/jpeg" })),
      ]);
    });

  return (
    <ToolLayout id="customs">
      {!docs.items.length ? (
        <FileDrop accept="image/*" multiple label={t("customs.drop")} hint={t("customs.dropHint")} onFiles={(f) => void docs.add(f)} />
      ) : (
        <div className="copy-bench">
          <div className="copy-bench__main">
            <section className="copy-section" aria-labelledby="customs-items">
              <div className="scan-section__head">
                <h2 className="scan-section__title" id="customs-items">
                  {t("copies.items")}
                </h2>
                <AddMore onFiles={(f) => void docs.add(f)} />
              </div>
              <ol className="copy-items">
                {docs.items.map((it, i) => (
                  <DocRow
                    key={it.key}
                    item={it}
                    index={i}
                    count={docs.items.length}
                    warnings={warningsFor(preview.warnings, copies.indexOf(it))}
                    sizeOrder={TRAVEL_SIZE_ORDER}
                    withKind
                    onPatch={(p) => docs.patch(it.key, p)}
                    onMove={(d) => docs.move(it.key, d)}
                    onRemove={() => docs.remove(it.key)}
                    onAdjust={() => corners.adjust(it.key)}
                    onRepair={(on) => void docs.reload(it.key, { asItWas: !on })}
                    onReplace={(file) => void docs.reload(it.key, { file })}
                  />
                ))}
              </ol>
            </section>
            {copies.length ? (
              <section className="copy-section" aria-label={t("copies.options")}>
                <CopyOptions o={o} />
              </section>
            ) : null}
            <ToolStatus error={error} />
            {out ? <ToolResult outputs={out} /> : null}
            <div className="tool-actions">
              {out ? null : (
                <Button variant="primary" icon="passport" disabled={!ready.length} loading={busy} onClick={() => void make()}>
                  {t("customs.run")}
                </Button>
              )}
              <Button variant={out ? "text" : "secondary"} onClick={docs.clear}>
                {t("tools.common.startOver")}
              </Button>
            </div>
          </div>
          <PaperPreview pages={preview.pages} extra={extra} busy={preview.busy} empty={t("copies.previewEmpty")} />
        </div>
      )}
      {corners.dialog}
    </ToolLayout>
  );
}

/** Whole-page previews of the cleaned customs pages, in order. */
function usePageLooks(items: DocItem[]): (string | null)[] {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const sig = items.map((i) => `${i.key}:${i.kind}:${i.rotation}:${i.rev}`).join("|");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const it of items) {
        try {
          const r = await scan("docLook", { key: it.key, mode: lookMode(it.kind), fix: it.kind === "paper", rotation: it.rotation, maxSide: 720 });
          const url = await rgbaToDataUrl(r.image, "image/jpeg");
          if (cancelled) return;
          setUrls((m) => ({ ...m, [`${it.key}:${it.kind}:${it.rotation}:${it.rev}`]: url }));
        } catch {
          // keep the spinner
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // sig stands for the items' look inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return items.map((it) => urls[`${it.key}:${it.kind}:${it.rotation}:${it.rev}`] ?? null);
}
