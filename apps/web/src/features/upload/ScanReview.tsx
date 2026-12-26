/**
 * "Scan look" — the review step for photos before they are saved (§8.3 step 1): each photo is
 * flattened, then the person picks a filter from live previews, turns the one-tap fix on or off
 * (the fixes it applied are listed, those to the paper itself first), fine-tunes brightness / contrast / sharpness, rotates, and can
 * apply the look to every page. All work runs in the scan worker on a ≈ 1400 px copy; the full
 * 3200 px page is processed once, on save, with exactly these choices.
 *
 * When the outline detector finds nothing, or is unsure (`reliable === false`), the corner editor
 * opens for that page instead of silently keeping the whole photo; a blurry photo gets a gentle
 * note with a way to pick another one.
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { AutoFixId, FilterMode, ResolvedFilter, RgbaImage } from "@freedomscan/imaging";
import { Button, Icon, Slider, Spinner, Switch } from "@freedomscan/ui";
import { CompareButton } from "../../components/CompareButton.tsx";
import { BlurNote, CornerDialog, type CornerMode } from "../../components/CornerEditor.tsx";
import { PaperSketch } from "../../components/DocThumb.tsx";
import { Scroller } from "../../components/Scroller.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { releaseScans, scan, scanKey } from "../../lib/scan/client.ts";
import {
  defaultScanSettings,
  FULL_FRAME,
  isFullFrame,
  isNeutral,
  NEUTRAL_ADJUST,
  quadKey,
  rotateBy,
  SCAN_FILTERS,
  SCAN_FIXES,
  sheetFixes,
  type Detection,
  type NormQuad,
  type ScanSettings,
  type SheetFix,
  type SheetFound,
} from "../../lib/scan/helpers.ts";
import "./review.css";

export interface ReviewedPhoto {
  file: File;
  key: string;
  settings: ScanSettings;
  /** Decisions made on the preview (null = let the full page decide). */
  sheet: SheetFound | null;
  applied: AutoFixId[][] | null;
  resolved: ResolvedFilter[] | null;
  photo: (boolean | null)[] | null;
}

export interface ScanReviewHandle {
  collect(): ReviewedPhoto[];
}

interface PageState {
  key: string;
  file: File;
  status: "loading" | "ready" | "error";
  found: boolean;
  spread: boolean;
  detection: Detection | null;
  blurry: boolean;
  /** The corner editor was shown for this page (opened by itself, or by the person). */
  cornersSeen: boolean;
  settings: ScanSettings;
  /** Preview decisions and the settings they were made for. */
  sheet: SheetFound | null;
  applied: AutoFixId[][] | null;
  resolved: ResolvedFilter[] | null;
  photo: (boolean | null)[] | null;
  decidedFor: string | null;
  thumb: string | null;
}

/** The settings that change what the fixes decide, and with the filter what "auto" does. */
const fixesKey = (s: ScanSettings) => `${s.crop}|${s.book}|${s.quad ? quadKey(s.quad) : ""}|${s.fix}|${s.flat}|${s.filter === "original" ? "own" : "look"}|`;
const decisionKey = (s: ScanSettings) => `${fixesKey(s)}${s.filter}`;
/** The look that goes to every page. */
type Look = Pick<ScanSettings, "filter" | "fix" | "flat" | "adjust">;
const lookOf = ({ filter, fix, flat, adjust }: ScanSettings): Look => ({ filter, fix, flat, adjust: { ...adjust } });

/** No outline, or one the detector is unsure of: ask with the corner editor. */
const unsure = (p: PageState) => p.status === "ready" && (!p.detection || !p.detection.reliable);

/** Pages a photo becomes: two for a book spread. */
export const sheetCount = (p: { settings: ScanSettings }) => (p.settings.book ? 2 : 1);

function newPage(file: File): PageState {
  return {
    key: scanKey("upload"),
    file,
    status: "loading",
    found: false,
    spread: false,
    detection: null,
    blurry: false,
    cornersSeen: false,
    settings: defaultScanSettings(),
    sheet: null,
    applied: null,
    resolved: null,
    photo: null,
    decidedFor: null,
    thumb: null,
  };
}

export const filterLabel = (mode: FilterMode) => `scan.filter.${mode}` as MessageKey;
export const fixLabel = (id: AutoFixId | SheetFix) => `scan.fix.${id}` as MessageKey;

function draw(canvas: HTMLCanvasElement | null | undefined, img: RgbaImage | undefined) {
  if (!canvas || !img) return;
  if (canvas.width !== img.width) canvas.width = img.width;
  if (canvas.height !== img.height) canvas.height = img.height;
  canvas.getContext("2d")?.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
}

function thumbUrl(img: RgbaImage, width = 112): string {
  const src = document.createElement("canvas");
  draw(src, img);
  const out = document.createElement("canvas");
  out.width = width;
  out.height = Math.max(1, Math.round((img.height / img.width) * width));
  const ctx = out.getContext("2d");
  if (!ctx) return "";
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, out.width, out.height);
  return out.toDataURL("image/jpeg", 0.82);
}

const signed = (v: number) => {
  const n = Math.round(v * 100);
  return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
};

export function ScanReview({
  files,
  ref,
  onReplace,
  onSheets,
}: {
  files: File[];
  ref?: Ref<ScanReviewHandle>;
  /** A photo was swapped for another one (blurry → "Choose another photo"). */
  onReplace?: (from: File, to: File) => void;
  /** Pages the photos make right now (book spreads count twice). */
  onSheets?: (count: number) => void;
}) {
  const { t } = useI18n();
  const [pages, setPages] = useState<PageState[]>(() => files.map(newPage));
  const [current, setCurrent] = useState(0);
  const [corners, setCorners] = useState<{ key: string; mode: CornerMode } | null>(null);
  const [working, setWorking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const currentRef = useRef(current);
  currentRef.current = current;
  /** The look last applied to all pages (pages still loading pick it up). */
  const sharedLook = useRef<Look | null>(null);
  const stage = useRef<(HTMLCanvasElement | null)[]>([]);
  const thumbCanvases = useRef(new Map<FilterMode, HTMLCanvasElement | null>());
  const lastImages = useRef<RgbaImage[]>([]);
  const filterRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const page = pages[current];

  const patchPage = useCallback((key: string, patch: Partial<PageState>) => {
    setPages((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      collect: () =>
        pagesRef.current.map((p) => {
          const fresh = p.decidedFor === decisionKey(p.settings);
          return { file: p.file, key: p.key, settings: p.settings, sheet: fresh ? p.sheet : null, applied: fresh ? p.applied : null, resolved: fresh ? p.resolved : null, photo: fresh ? p.photo : null };
        }),
    }),
    [],
  );

  /** Flatten one photo, then make its filmstrip thumbnail. */
  const prepareOne = useCallback(
    async (p: PageState, alive: () => boolean) => {
      try {
        const r = await scan("prepare", { key: p.key, source: p.file });
        if (!alive()) return;
        const settings = { ...p.settings, filter: r.defaultFilter, ...(sharedLook.current ? { ...sharedLook.current, adjust: { ...sharedLook.current.adjust } } : {}) };
        patchPage(p.key, { status: "ready", found: r.found, spread: r.spread, detection: r.detection, blurry: r.blurry, settings });
        const prev = await scan("preview", { key: p.key, source: p.file, settings });
        if (!alive()) return;
        patchPage(p.key, { thumb: thumbUrl(prev.images[0]!), sheet: prev.sheet, applied: prev.applied, resolved: prev.resolved, photo: prev.photo, decidedFor: decisionKey(settings) });
      } catch {
        if (alive()) patchPage(p.key, { status: "error" });
      }
    },
    [patchPage],
  );

  // Every photo once, in order. Keys of replaced photos are released with the rest.
  const allKeys = useRef(new Set<string>());
  const runId = useRef(0);
  useEffect(() => {
    const id = ++runId.current;
    const alive = () => runId.current === id;
    const keys = allKeys.current;
    for (const p of pagesRef.current) keys.add(p.key);
    (async () => {
      for (const p of pagesRef.current) {
        if (!alive()) return;
        if (pagesRef.current.some((x) => x.key === p.key)) await prepareOne(p, alive);
      }
    })();
    return () => {
      runId.current += 1;
      releaseScans([...keys]);
    };
  }, [prepareOne]);

  const replacePhoto = (file: File) => {
    const old = pagesRef.current[currentRef.current];
    if (!old) return;
    const fresh = newPage(file);
    allKeys.current.add(fresh.key);
    releaseScans([old.key]);
    setPages((list) => list.map((p) => (p.key === old.key ? fresh : p)));
    onReplace?.(old.file, file);
    const id = runId.current;
    void prepareOne(fresh, () => runId.current === id);
  };

  // The page count for the save button.
  const sheets = pages.reduce((n, p) => n + sheetCount(p), 0);
  useEffect(() => onSheets?.(sheets), [sheets, onSheets]);

  // No outline, or an unsure one: open the corner editor the first time the page is shown.
  useEffect(() => {
    const p = pagesRef.current[currentRef.current];
    if (!p || p.cornersSeen || !unsure(p)) return;
    patchPage(p.key, { cornersSeen: true });
    setCorners({ key: p.key, mode: "check" });
  }, [page?.key, page?.status, patchPage]);

  const applyCorners = (quad: NormQuad) => {
    const p = pagesRef.current.find((x) => x.key === corners?.key);
    setCorners(null);
    if (!p) return;
    const settings: ScanSettings = isFullFrame(quad) ? { ...p.settings, crop: "photo", quad: null } : { ...p.settings, crop: "page", quad };
    patchPage(p.key, { settings, cornersSeen: true });
  };

  // Live preview of the current page: one request in flight, the newest settings win.
  const queue = useRef<{ running: boolean; next: null | { key: string; file: File; settings: ScanSettings; thumbs: boolean } }>({ running: false, next: null });
  const thumbsFor = useRef<string | null>(null);

  const pump = useCallback(async () => {
    const q = queue.current;
    if (q.running) return;
    q.running = true;
    setWorking(true);
    while (q.next) {
      const job = q.next;
      q.next = null;
      try {
        const r = await scan("preview", { key: job.key, source: job.file, settings: job.settings, thumbs: job.thumbs });
        const live = pagesRef.current[currentRef.current];
        if (!live || live.key !== job.key) continue;
        lastImages.current = r.images;
        r.images.forEach((img, i) => draw(stage.current[i], img));
        if (r.thumbs) for (const th of r.thumbs) draw(thumbCanvases.current.get(th.mode), th.image);
        patchPage(job.key, { sheet: r.sheet, applied: r.applied, resolved: r.resolved, photo: r.photo, decidedFor: decisionKey(job.settings), thumb: thumbUrl(r.images[0]!) });
      } catch {
        // A failed preview leaves the last good one on screen.
      }
    }
    q.running = false;
    setWorking(false);
  }, [patchPage]);

  // Handwriting is told by its colour at first, and by the network as soon as that is here.
  const writing = page?.settings.filter === "no_handwriting";
  const [network, setNetwork] = useState(false);
  useEffect(() => {
    if (!writing || network) return;
    let gone = false;
    void import("../../lib/read/writing.ts").then(async (m) => {
      const ok = await m.prepareWriting();
      if (!gone) setNetwork(ok);
    });
    return () => {
      gone = true;
    };
  }, [writing, network]);

  const settingsJson = page ? JSON.stringify(page.settings) : "";
  useEffect(() => {
    if (!page || page.status !== "ready") return;
    const s = page.settings;
    const thumbKey = `${page.key}|${decisionKey(s)}|${s.rotation}`;
    const thumbs = thumbsFor.current !== thumbKey;
    thumbsFor.current = thumbKey;
    queue.current.next = { key: page.key, file: page.file, settings: s, thumbs };
    void pump();
    // settingsJson stands in for page.settings (a new object on every render of the list).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.key, page?.status, settingsJson, writing && network, pump]);

  const update = (patch: Partial<ScanSettings>) => {
    if (!page) return;
    patchPage(page.key, { settings: { ...page.settings, ...patch } });
  };

  const applyToAll = () => {
    if (!page) return;
    const look = lookOf(page.settings);
    sharedLook.current = look;
    const others = pages.filter((p) => p.key !== page.key && p.status === "ready");
    setPages((list) => list.map((p) => (p.key === page.key ? p : { ...p, settings: { ...p.settings, ...look, adjust: { ...look.adjust } } })));
    void (async () => {
      for (const p of others) {
        const settings = { ...p.settings, ...look, adjust: { ...look.adjust } };
        try {
          const r = await scan("preview", { key: p.key, source: p.file, settings });
          patchPage(p.key, { thumb: thumbUrl(r.images[0]!), sheet: r.sheet, applied: r.applied, resolved: r.resolved, photo: r.photo, decidedFor: decisionKey(settings) });
        } catch {
          // keep the old thumbnail
        }
      }
    })();
  };

  const compare = async (on: boolean) => {
    if (!page || page.status !== "ready") return;
    setComparing(on);
    if (!on) {
      lastImages.current.forEach((img, i) => draw(stage.current[i], img));
      return;
    }
    try {
      const r = await scan("preview", { key: page.key, source: page.file, settings: page.settings, original: true });
      r.images.forEach((img, i) => draw(stage.current[i], img));
    } catch {
      setComparing(false);
    }
  };

  const onFilterKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (index + delta + SCAN_FILTERS.length) % SCAN_FILTERS.length;
    pickFilter(next);
    filterRefs.current[next]?.focus();
  };

  /** The neighbours of the look just chosen come into view: the next one to try is one tap away. */
  const pickFilter = (index: number) => {
    update({ filter: SCAN_FILTERS[index] });
    filterRefs.current[index]?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });
  };

  if (!page) return null;
  const s = page.settings;
  /** The photo's own light and colours: only the paper itself is put right. */
  const untouched = s.filter === "original";
  const pageSheets = sheetCount(page);
  const ready = page.status === "ready";
  const decided = page.decidedFor?.startsWith(fixesKey(s)) === true;
  const applied = decided && page.applied ? [...sheetFixes(page.sheet), ...SCAN_FIXES.filter((id) => page.applied!.some((ids) => ids.includes(id)))] : null;
  // By itself it is part of the one-tap fix; an open book is bent in its own way, which is what "book spread" is for.
  const flatten = s.flat === "always" || (s.flat === "auto" && s.fix && !page.spread);
  const whole = s.crop === "photo" || (!!s.quad && isFullFrame(s.quad)) || (!s.quad && (page.detection?.whole || (!page.found && page.cornersSeen)));
  const outline: { tone: "ok" | "warn" | "plain"; icon: "check" | "warning" | "info"; text: string } =
    s.quad && !whole
      ? { tone: "ok", icon: "check", text: t("scan.corners.manual") }
      : whole
        ? { tone: "plain", icon: "info", text: t("scan.corners.wholeUsed") }
        : unsure(page)
          ? { tone: "warn", icon: "warning", text: t("scan.corners.check") }
          : { tone: "ok", icon: "check", text: t("scan.found") };
  const cornerPage = corners ? pages.find((p) => p.key === corners.key) : undefined;

  return (
    <div className={`scan-review${pages.length > 1 ? " scan-review--multi" : ""}`}>
      {pages.length > 1 ? (
        <ol className="scan-review__strip" aria-label={t("scan.pages")}>
          {pages.map((p, i) => (
            <li key={p.key}>
              <button
                type="button"
                className={`scan-strip-item${i === current ? " scan-strip-item--on" : ""}`}
                aria-current={i === current ? "true" : undefined}
                aria-label={`${t("scan.pageOf", { n: i + 1, total: pages.length })}${unsure(p) && !p.cornersSeen ? ` · ${t("scan.corners.check")}` : ""}`}
                onClick={() => setCurrent(i)}
              >
                <span className="scan-strip-item__paper">
                  {p.thumb ? <img src={p.thumb} alt="" /> : <PaperSketch doc={{ type: "other", title: p.file.name }} />}
                  {p.status === "loading" ? <Spinner size={16} /> : null}
                  {unsure(p) && !p.cornersSeen ? (
                    <span className="scan-strip-item__flag" aria-hidden="true">
                      <Icon name="warning" size={12} strokeWidth={2.4} />
                    </span>
                  ) : null}
                </span>
                <span className="scan-strip-item__n">{i + 1}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}

      <div className="scan-review__stage" aria-busy={!ready || working}>
        {ready ? (
          <div
            className={`scan-review__sheets scan-review__sheets--${pageSheets}`}
            role="img"
            aria-label={`${t("scan.pageOf", { n: current + 1, total: pages.length })} · ${comparing ? t("scan.showingOriginal") : t(filterLabel(s.filter))}`}
          >
            {Array.from({ length: pageSheets }, (_, i) => (
              <canvas
                key={`${page.key}-${i}-${pageSheets}`}
                ref={(el) => {
                  stage.current[i] = el;
                }}
                className="scan-review__paper"
                width={0}
                height={0}
              />
            ))}
          </div>
        ) : page.status === "error" ? (
          <p className="scan-review__note">
            <Icon name="warning" size={18} /> {t("scan.failed")}
          </p>
        ) : (
          <div className="scan-review__loading">
            <span className="scan-review__ghost">
              <PaperSketch doc={{ type: "other", title: page.file.name }} />
            </span>
            <span className="scan-review__loading-label">
              <Spinner size={16} /> {t("scan.preparing")}
            </span>
          </div>
        )}
        {ready ? (
          <div className="scan-review__overlay">
            {working ? (
              <span className="scan-review__busy">
                <Spinner size={16} label={t("shell.loading")} />
              </span>
            ) : null}
            <div className="scan-tools" role="group" aria-label={t("scan.page")}>
              <Button size="sm" variant="ghost" icon="rotate" iconOnly className="scan-rotate-left" onClick={() => update({ rotation: rotateBy(s.rotation, -90) })}>
                {t("scan.rotateLeft")}
              </Button>
              <Button size="sm" variant="ghost" icon="rotate" iconOnly onClick={() => update({ rotation: rotateBy(s.rotation, 90) })}>
                {t("scan.rotateRight")}
              </Button>
              <Button size="sm" variant="ghost" icon="scissors" onClick={() => setCorners({ key: page.key, mode: "adjust" })}>
                {t("scan.corners.adjust")}
              </Button>
              <CompareButton on={comparing} onChange={(on) => void compare(on)} original={t("scan.showingOriginal")} />
            </div>
          </div>
        ) : null}
      </div>

      <aside className="scan-review__panel" aria-label={t("scan.title")}>
        <p className="scan-review__status">
          {pages.length > 1 ? <span>{t("scan.pageOf", { n: current + 1, total: pages.length })}</span> : null}
          {ready ? (
            <span className={`scan-review__found${outline.tone === "ok" ? "" : outline.tone === "warn" ? " scan-review__found--warn" : " scan-review__found--no"}`}>
              <Icon name={outline.icon} size={14} strokeWidth={2.2} />
              {outline.text}
            </span>
          ) : null}
        </p>
        {ready && page.blurry ? <BlurNote onReplace={replacePhoto} /> : null}

        <section className="scan-section" aria-labelledby={`${page.key}-fix`}>
          <Switch
            label={
              <span className="scan-section__switch-label" id={`${page.key}-fix`}>
                <Icon name="wand" size={18} /> {t("scan.fix")}
              </span>
            }
            description={t(untouched ? "scan.fixOriginal" : "scan.fixHint")}
            checked={s.fix}
            disabled={!ready}
            onChange={(fix) => update({ fix })}
          />
          {s.fix && ready && applied ? (
            applied.length ? (
              <ul className="fix-chips" aria-label={t("scan.fixApplied")}>
                {applied.map((id) => (
                  <li key={id} className="fix-chip">
                    <Icon name="check" size={12} strokeWidth={2.4} />
                    {t(fixLabel(id))}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="scan-section__note">{t("scan.fixNone")}</p>
            )
          ) : null}
        </section>

        <section className="scan-section scan-review__filters">
          <h3 className="scan-section__title" id={`${page.key}-filters`}>
            {t("scan.filters")}
          </h3>
          <Scroller className="scan-filter-strip" role="radiogroup" aria-labelledby={`${page.key}-filters`}>
            {SCAN_FILTERS.map((mode, i) => {
              const on = s.filter === mode;
              return (
                <button
                  key={mode}
                  ref={(el) => {
                    filterRefs.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  disabled={!ready}
                  className={`scan-filter${on ? " scan-filter--on" : ""}`}
                  onClick={() => pickFilter(i)}
                  onKeyDown={(e) => onFilterKey(e, i)}
                >
                  <span className="scan-filter__well">
                    <canvas
                      ref={(el) => {
                        thumbCanvases.current.set(mode, el);
                      }}
                      className="scan-filter__thumb"
                      width={0}
                      height={0}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="scan-filter__name">{t(filterLabel(mode))}</span>
                </button>
              );
            })}
          </Scroller>
        </section>

        <section className="scan-section" aria-labelledby={`${page.key}-adjust`}>
          <div className="scan-section__head">
            <h3 className="scan-section__title" id={`${page.key}-adjust`}>
              {t("scan.adjust")}
            </h3>
            {!isNeutral(s.adjust) ? (
              <Button size="sm" variant="text" onClick={() => update({ adjust: { ...NEUTRAL_ADJUST } })}>
                {t("scan.reset")}
              </Button>
            ) : null}
          </div>
          <Slider label={t("scan.brightness")} min={-1} max={1} step={0.05} value={s.adjust.brightness} format={signed} disabled={!ready} onChange={(brightness) => update({ adjust: { ...s.adjust, brightness } })} />
          <Slider label={t("scan.contrast")} min={-1} max={1} step={0.05} value={s.adjust.contrast} format={signed} disabled={!ready} onChange={(contrast) => update({ adjust: { ...s.adjust, contrast } })} />
          <Slider label={t("scan.sharpness")} min={0} max={1} step={0.05} value={s.adjust.sharpness} format={(v) => String(Math.round(v * 100))} disabled={!ready} onChange={(sharpness) => update({ adjust: { ...s.adjust, sharpness } })} />
        </section>

        <section className="scan-section" aria-label={t("scan.page")}>
          {s.book ? null : (
            <Switch
              label={t("scan.flat")}
              description={t(flatten && decided && !page.sheet?.bow ? "scan.flatAlready" : "scan.flatHint")}
              checked={flatten}
              disabled={!ready}
              onChange={(on) => update({ flat: on ? "always" : "never" })}
            />
          )}
          <Switch
            label={t("scan.book")}
            description={t("scan.bookHint")}
            checked={s.book}
            disabled={!ready}
            onChange={(book) => update({ book })}
          />
          {page.spread && !s.book ? (
            <p className="scan-section__note">
              <Icon name="book" size={14} /> {t("scan.bookSuggest")}
            </p>
          ) : null}
        </section>

        {pages.length > 1 ? (
          <Button variant="secondary" icon="layers" block disabled={!ready} onClick={applyToAll}>
            {t("scan.applyAll")}
          </Button>
        ) : null}
      </aside>

      <CornerDialog
        open={!!cornerPage}
        photoKey={cornerPage?.key ?? null}
        current={cornerPage ? (cornerPage.settings.crop === "photo" ? FULL_FRAME : cornerPage.settings.quad) : null}
        mode={corners?.mode ?? "adjust"}
        onApply={applyCorners}
        onClose={() => setCorners(null)}
      />
    </div>
  );
}
