/**
 * 拼圖: pages and photos on one sheet, or on as many as they need. The sheets on the screen are the ones
 * that come out of the printer; pictures are put in order right on them.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { collageSheets, planCollage } from "@freedomscan/studio/compose/collage";
import { Banner, Button, Checkbox, Icon, SegmentedControl, Slider, Spinner } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isImageFile, isPdfFile } from "../../lib/codec.ts";
import { homePaper } from "../../lib/country.ts";
import { downloadBytes, openBytes } from "../../lib/download.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { createZip } from "../../lib/zip.ts";
import { Bench, PanelActions } from "./bench.tsx";
import { BACKGROUNDS, BORDERS, CollageDesk, dpiOf, LAYOUTS, lookFrom, MOST_GAP, MOST_MARGIN, optionsOf, PAPERS, perSheet, settled, sizeOf, WAYS, type CollageLook, type LayoutId } from "./collage.ts";
import { CollageBoard, PlanDrawing } from "./collageBoard.tsx";
import { PdfPicker, toSource, ToolLayout, ToolStatus, useSaveToLibrary, useToolRunner, type ToolOutput } from "./common.tsx";
import { pageSources, type PageSource } from "./pagePictures.ts";
import "./pictures.css";
import "./collage.css";

export function CollageTool() {
  const { t } = useI18n();
  const [picked, setPicked] = useState<PageSource[] | null>(null);
  return (
    <ToolLayout id="collage">
      {picked ? (
        <CollageBench sources={picked} onChange={() => setPicked(null)} />
      ) : (
        <PdfPicker multiple photos="untouched" hint={t("tools.collage.dropHint")} onPick={(sources, photos) => setPicked(pageSources(sources, photos))} />
      )}
    </ToolLayout>
  );
}

function CollageBench({ sources, onChange }: { sources: PageSource[]; onChange: () => void }) {
  const { t, fmt } = useI18n();
  const { prefs, updatePrefs } = useServices();
  const desk = useMemo(() => new CollageDesk(), [sources]);
  const { items, waiting, broken, undoable, redoable } = useSyncExternalStore(desk.subscribe, desk.get);
  const [look, setLook] = useState(() => lookFrom(prefs.collage, homePaper()));
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const { run, busy, error } = useToolRunner();
  const { save, saving } = useSaveToLibrary();
  const touch = useTouchDevice();

  useEffect(() => {
    desk.add(sources);
    return () => desk.close();
  }, [desk]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input:not([type=range]):not([type=checkbox]), textarea, dialog")) return;
      if (e.key === "Escape") setPickedId(null);
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) desk.redo();
      else desk.undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [desk]);

  const change = (part: Partial<CollageLook>) => {
    const next = { ...look, ...part };
    setLook(next);
    updatePrefs({ collage: next });
  };

  const sizes = items.map(sizeOf);
  const shape = sizes.map((s) => (s.width / s.height).toFixed(3)).join();
  // What "automatic" comes to depends on the pictures and not on their order: a sheet that turned on its side while a picture is dragged across it would be another sheet.
  const chosen = useMemo(() => planCollage(sizes, optionsOf(look)), [shape.split(",").sort().join(), look]);
  const plan = useMemo(() => planCollage(sizes, settled(look, chosen)), [shape, look, chosen]);
  /** What each layout does with these pictures; the spaces are drawn wide enough to be seen. */
  const layouts = useMemo(() => LAYOUTS.map((id) => ({ id, plan: planCollage(sizes.slice(0, 9), optionsOf({ ...look, layout: id, margin: 12, gap: 9, numbers: false, pageNumbers: false })) })), [shape, look.paper, look.way]);

  const at = items.findIndex((i) => i.id === pickedId);
  const first = items[0]?.name ?? "";
  const title = `${(sources[0] instanceof File ? first : sources[0]?.pdf.name) || first} (${t("tools.collage.suffix")})`;
  const several = plan.sheets.length > 1;

  const make = async (): Promise<JpegPage[]> => {
    const dpi = dpiOf(plan);
    const out: JpegPage[] = [];
    setDone(0);
    try {
      for await (const sheet of collageSheets(desk.pictures(plan, dpi), { ...settled(look, chosen), dpi })) {
        const blob = await sheet.canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
        out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width: sheet.canvas.width, height: sheet.canvas.height, dpi: sheet.canvas.width / (sheet.widthMm / 25.4) });
        setDone(out.length);
      }
    } finally {
      setDone(null);
    }
    return out;
  };
  const pdf = (use: (o: ToolOutput) => unknown) =>
    void run(async () => {
      const pages = await make();
      await use({ name: `${title}.pdf`, bytes: jpegPagesToPdf(pages, title), mime: "application/pdf", pages: pages.length });
    });
  const pictures = () =>
    void run(async () => {
      const pages = await make();
      if (pages.length === 1) return downloadBytes(pages[0]!.bytes, `${title}.jpg`, "image/jpeg");
      const digits = String(pages.length).length;
      downloadBytes(createZip(pages.map((p, i) => ({ name: `${title} ${String(i + 1).padStart(digits, "0")}.jpg`, bytes: p.bytes }))), `${title}.zip`, "application/zip");
    });

  const layoutName = (id: LayoutId) => {
    const per = perSheet(id);
    return per ? t("tools.collage.per", { count: per }) : t(`tools.collage.${id as "auto" | "mosaic" | "hero" | "masonry"}`);
  };
  const paperName = (p: CollageLook["paper"]) => (p === "square" ? t("tools.collage.square") : p === "4x6" ? "4×6" : p === "letter" ? "Letter" : p.toUpperCase());
  const mm = (v: number) => `${fmt.number(Math.round(v))} mm`;
  const idle = !items.length || waiting > 0;

  return (
    <Bench
      id="collage"
      source={{ name: sources[0] instanceof File ? sources[0].name : (sources[0]?.pdf.name ?? ""), pages: items.length, meta: t("tools.collage.count", { pictures: items.length, sheets: plan.sheets.length }) }}
      onChange={onChange}
      busy={waiting > 0 || busy}
      stage={
        <div className={`collage-stage${several ? " collage-stage--several" : ""}`}>
          <div className="collage-head">
            {waiting ? (
              <p role="status">
                <Spinner size={16} /> {t("tools.collage.opening", { count: waiting })}
              </p>
            ) : (
              <p>{t(touch ? "tools.collage.hintTouch" : "tools.collage.hint")}</p>
            )}
          </div>
          {items.length ? (
            <CollageBoard items={items} plan={plan} look={look} picked={pickedId} onPick={setPickedId} onMove={(id, to, tag) => desk.move(id, to, tag)} onTurn={(id) => desk.turn(id)} onDrop={(id) => desk.drop(id)} />
          ) : (
            <div className="collage-sheets" style={{ "--aspect": plan.heightMm / plan.widthMm } as CSSProperties}>
              <div className="collage-sheet" style={{ aspectRatio: `${plan.widthMm} / ${plan.heightMm}` }} />
            </div>
          )}
          <div className="exam-bar">
            <div className="exam-bar__row">
              <div className="exam-bar__tools">
                <Button size="sm" variant="ghost" icon="undo" iconOnly disabled={!undoable} onClick={() => desk.undo()}>
                  {t("act.undo")}
                </Button>
                <Button size="sm" variant="ghost" icon="redo" iconOnly disabled={!redoable} onClick={() => desk.redo()}>
                  {t("act.redo")}
                </Button>
              </div>
              <div className="exam-bar__tools" role="group" aria-label={t("tools.collage.one")}>
                <Button size="sm" variant="ghost" icon="arrowLeft" iconOnly disabled={at < 1} onClick={() => desk.move(pickedId!, at - 1)}>
                  {t("tools.collage.earlier")}
                </Button>
                <Button size="sm" variant="ghost" icon="arrowRight" iconOnly disabled={at < 0 || at === items.length - 1} onClick={() => desk.move(pickedId!, at + 1)}>
                  {t("tools.collage.later")}
                </Button>
                <Button size="sm" variant="ghost" icon="rotate" iconOnly disabled={at < 0} onClick={() => desk.turn(pickedId!)}>
                  {t("tools.collage.turn")}
                </Button>
                <Button size="sm" variant="ghost" icon="trash" iconOnly disabled={at < 0} onClick={() => desk.drop(pickedId!)}>
                  {t("act.remove")}
                </Button>
              </div>
              <div className="exam-bar__tools">
                <AddPictures onAdd={(more) => desk.add(more)} />
              </div>
            </div>
          </div>
        </div>
      }
    >
      <section className="scan-section" aria-labelledby="collage-layout">
        <h2 className="scan-section__title" id="collage-layout">
          {t("tools.collage.layout")}
        </h2>
        <div className="layout-tiles" role="radiogroup" aria-labelledby="collage-layout">
          {layouts.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={look.layout === l.id} className="layout-tile" onClick={() => change({ layout: l.id })}>
              <PlanDrawing plan={l.plan} />
              <span>{layoutName(l.id)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="scan-section" aria-labelledby="collage-paper">
        <h2 className="scan-section__title" id="collage-paper">
          {t("tools.collage.paper")}
        </h2>
        <SegmentedControl size="sm" label={t("tools.collage.paper")} value={look.paper} onChange={(paper) => change({ paper })} options={PAPERS.map((value) => ({ value, label: paperName(value) }))} />
        {look.paper === "square" ? null : <SegmentedControl size="sm" label={t("tools.collage.way")} value={look.way} onChange={(way) => change({ way })} options={WAYS.map((value) => ({ value, label: t(`tools.collage.way.${value}`) }))} />}
      </section>

      <details className="scan-section panel-more">
        <summary>
          {t("tools.collage.more")}
          <Icon name="chevronDown" size={18} />
        </summary>
        <div className="panel-more__body">
          <Slider label={t("tools.collage.margin")} min={0} max={MOST_MARGIN} step={1} value={look.margin} format={mm} onChange={(margin) => change({ margin })} />
          <Slider label={t("tools.collage.gap")} min={0} max={MOST_GAP} step={1} value={look.gap} format={mm} onChange={(gap) => change({ gap })} />
          <SegmentedControl size="sm" label={t("tools.collage.border")} value={look.border} onChange={(border) => change({ border })} options={BORDERS.map((value) => ({ value, label: t(`tools.collage.border.${value}`) }))} />
          <div className="paper-colors" role="radiogroup" aria-label={t("tools.collage.back")}>
            {(Object.keys(BACKGROUNDS) as CollageLook["background"][]).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={look.background === c} aria-label={t(`tools.collage.color.${BACKGROUNDS[c]}` as MessageKey)} title={t(`tools.collage.color.${BACKGROUNDS[c]}` as MessageKey)} className="paper-color" style={{ background: c }} onClick={() => change({ background: c })} />
            ))}
          </div>
          <Checkbox label={t("tools.collage.numbers")} checked={look.numbers} onChange={(numbers) => change({ numbers })} />
          <Checkbox label={t("tools.collage.pageNumbers")} checked={look.pageNumbers} onChange={(pageNumbers) => change({ pageNumbers })} />
        </div>
      </details>

      {broken.length ? <Banner tone="warning">{t("tools.collage.broken", { names: fmt.list([...broken]) })}</Banner> : null}
      <ToolStatus error={error} />
      <PanelActions>
        <Button variant="primary" icon="download" disabled={idle} loading={busy && !saving} onClick={() => pdf((o) => downloadBytes(o.bytes, o.name, o.mime))}>
          {done !== null && several ? t("tools.collage.making", { n: done + 1, total: plan.sheets.length }) : t("tools.picture.downloadPdf")}
        </Button>
        <Button variant="secondary" icon="print" disabled={idle || busy} onClick={() => pdf((o) => openBytes(o.bytes))}>
          {t("act.print")}
        </Button>
        <div className="collage-out">
          <Button variant="text" icon="image" disabled={idle || busy} onClick={pictures}>
            {t("tools.collage.jpg")}
          </Button>
          <Button variant="text" icon="folder" disabled={idle || busy} loading={!!saving} onClick={() => pdf(save)}>
            {t("tools.common.saveToLibrary")}
          </Button>
        </div>
      </PanelActions>
    </Bench>
  );
}

/** More photos and PDFs, after those that are there. */
function AddPictures({ onAdd }: { onAdd: (sources: PageSource[]) => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const { run, busy } = useToolRunner();
  return (
    <>
      <Button size="sm" variant="ghost" icon="plus" loading={busy} onClick={() => input.current?.click()}>
        {t("tools.collage.add")}
      </Button>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf,image/*,.heic,.heif"
        multiple
        hidden
        aria-label={t("tools.collage.add")}
        data-testid="collage-more"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          void run(async () => onAdd(pageSources(await Promise.all(files.filter(isPdfFile).map(toSource)), files.filter((f) => isImageFile(f) && !isPdfFile(f)))));
        }}
      />
    </>
  );
}
