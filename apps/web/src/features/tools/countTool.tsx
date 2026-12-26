/**
 * 拍照計數: one thing is picked, the others are found. Dots with numbers to check, a tap adds or removes
 * one; several kinds, an area that counts, and as many photos as somebody has. It leaves as the photo
 * with its dots, as a table, or as a line of text.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Banner, Button, Icon, SegmentedControl, Slider, Spinner, useToast } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { blobToBytes, canvasToBlob, isImageFile } from "../../lib/codec.ts";
import { copyText } from "../../lib/copy.ts";
import { isoDate } from "../../lib/dates.ts";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { jpegPagesToPdf, type JpegPage } from "../../lib/jpegPdf.ts";
import { LEAST } from "../../lib/scan/count.ts";
import { pageDpi } from "../../lib/scan/helpers.ts";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { Bench, PanelActions } from "./bench.tsx";
import { Board, CanvasView, glide, ZoomButtons } from "./board.tsx";
import { FileDrop, ToolLayout, ToolStatus, useSaveToLibrary, useToolRunner, type ToolOutput } from "./common.tsx";
import { CountDesk, type CountPhoto } from "./count.ts";
import { CountMarks, KindMark } from "./countMarks.tsx";
import { countBook, countedKinds, countedPhoto, countText, type CountRow } from "./countOut.ts";
import { activeOf, begun, countOf, MOST_KINDS, totalOf, type Kind, type Tally } from "./tally.ts";
import "./pictures.css";
import "./count.css";

const PHOTOS = "image/*,.heic,.heif";

export function CountTool() {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<File[] | null>(null);
  return (
    <ToolLayout id="count">
      {photos ? (
        <CountBench photos={photos} onChange={() => setPhotos(null)} />
      ) : (
        <FileDrop accept={PHOTOS} multiple label={t("tools.count.drop")} hint={t("tools.count.dropHint")} onFiles={(files) => files.some(isImageFile) && setPhotos(files.filter(isImageFile))} />
      )}
    </ToolLayout>
  );
}

/** Around the size a thing was picked with, in octaves. */
const SIZE = 1.2;

function CountBench({ photos: files, onChange }: { photos: File[]; onChange: () => void }) {
  const { t, fmt, locale } = useI18n();
  const desk = useMemo(() => new CountDesk(files), [files]);
  const { photos, tallies, at, canvas, drawn, opening, failed, pending, broke, undoable, redoable } = useSyncExternalStore(desk.subscribe, desk.get);
  const [zoom, setZoom] = useState(1);
  const [drawing, setDrawing] = useState(false);
  /** The size that is being tried, in octaves, until the others are looked for with it. */
  const [trying, setTrying] = useState<number | null>(null);
  const { run, busy, error } = useToolRunner();
  const { save, saving } = useSaveToLibrary();
  const toast = useToast();
  const touch = useTouchDevice();
  const more = useRef<HTMLInputElement>(null);

  useEffect(() => {
    desk.show(0);
    return () => desk.close();
  }, [desk]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input:not([type=range]), textarea, dialog")) return;
      if (e.key === "Escape") setDrawing(false);
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) desk.redo();
      else desk.undo();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [desk]);

  const photo = photos[at]!;
  const tally = tallies[at]!;
  const kind = activeOf(tally);
  const n = countOf(tally, kind.id);
  const total = totalOf(tally);
  const all = tallies.reduce((sum, x) => sum + totalOf(x), 0);
  const several = tally.kinds.length > 1;
  const nameOf = (k: Kind) => k.name.trim() || t("tools.count.kind", { n: tally.kinds.indexOf(k) + 1 });
  const octaves = kind.example ? Math.log2(kind.example.r / kind.size) : 0;
  const ready = !!canvas && drawn === photo.id && !opening;

  // The slider stands still for a moment: then it is meant.
  useEffect(() => {
    if (trying === null || !kind.example) return;
    const { x, y } = kind.example;
    const wait = setTimeout(() => {
      void desk.look({ x, y, r: kind.size * 2 ** trying }, true);
      setTrying(null);
    }, 350);
    return () => clearTimeout(wait);
  }, [trying]);

  const kindsOf = (x: Tally) => countedKinds(x, (i) => t("tools.count.kind", { n: i }));
  const counted = photos.map((p, i) => ({ photo: p, index: i, tally: tallies[i]! })).filter((p) => totalOf(p.tally) > 0);
  const day = fmt.date(new Date());
  const title = photos.length > 1 ? t("tools.count.file", { date: isoDate(new Date()) }) : `${photo.name || baseName(photo.file.name)} (${t("tools.count.suffix")})`;

  const pictures = async (): Promise<JpegPage[]> => {
    const out: JpegPage[] = [];
    for (const c of counted) {
      const kinds = kindsOf(c.tally);
      const page = countedPhoto(await desk.picture(c.index), kinds, c.tally.area, { total: t("tools.count.total", { count: totalOf(c.tally) }), foot: [[c.photo.name, day].filter(Boolean).join(" · ")] });
      out.push({ bytes: await blobToBytes(await canvasToBlob(page, "image/jpeg", 0.9)), width: page.width, height: page.height, dpi: pageDpi(page.width, page.height) });
    }
    return out;
  };
  const single = counted.length === 1;
  const finish = (as: "picture" | "pdf", use: (o: ToolOutput) => unknown) =>
    void run(async () => {
      const out = await pictures();
      if (as === "picture") return void (await use({ name: `${title}.jpg`, bytes: out[0]!.bytes, mime: "image/jpeg" }));
      await use({ name: `${title}.pdf`, bytes: jpegPagesToPdf(out, title), mime: "application/pdf", pages: out.length });
    });
  const table = () =>
    void run(async () => {
      const rows: CountRow[] = counted.flatMap((c) => kindsOf(c.tally).map((k) => ({ photo: c.photo.name, name: k.name, count: k.marks.length })));
      const bytes = await countBook(rows, { sheet: t("tools.count.title"), photo: t("tools.count.photo"), name: t("tools.count.name"), count: t("tools.count.number"), total: t("tools.count.sum"), locale });
      downloadBytes(bytes, `${title}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    });
  const copy = async () => {
    const text = countText(
      counted.map((c) => ({ photo: c.photo.name, kinds: kindsOf(c.tally).map((k) => ({ name: k.name, count: k.marks.length })) })),
      (count) => t("tools.count.total", { count }),
    );
    await copyText(text);
    toast.show({ message: t("act.copied"), tone: "success" });
  };

  const hint = !ready
    ? null
    : drawing
      ? t("tools.count.draw")
      : pending
        ? null
        : broke
          ? t("tools.count.broke")
          : !kind.example
            ? touch
              ? null
              : t("tools.count.boxHint")
            : n <= 1 && !kind.added.length
              ? t("tools.count.only")
              : kind.added.length + kind.removed.length === 0
                ? t("tools.count.edit")
                : null;

  return (
    <Bench
      id="count"
      source={{ name: photos.length > 1 ? t("tools.count.photos", { count: photos.length }) : photo.name || photo.file.name, pages: photos.length, meta: photos.length > 1 && counted.length ? t("tools.count.total", { count: all }) : fmt.bytes(photos.reduce((sum, p) => sum + p.file.size, 0)) }}
      onChange={onChange}
      busy={opening || !!pending}
      stage={
        <div className="exam-stage count-stage">
          <div className="count-head">
            {kind.example ? (
              <p className="count-head__sum" aria-live="polite">
                <strong>{fmt.number(n)}</strong>
                {several || kind.name.trim() ? (
                  <span>
                    <KindMark look={kind.look} />
                    {nameOf(kind)}
                    {several ? <small>{t("tools.count.total", { count: total })}</small> : null}
                  </span>
                ) : null}
              </p>
            ) : (
              <p className="count-head__ask">
                {pending ? <Spinner size={20} /> : <KindMark look={kind.look} size={24} />}
                {pending ? t("tools.count.finding") : kind.name.trim() ? t("tools.count.tapNamed", { name: kind.name.trim() }) : t("tools.count.tap")}
              </p>
            )}
            {pending && kind.example ? (
              <p className="count-head__hint">
                <Spinner size={14} /> {t("tools.count.finding")}
              </p>
            ) : hint ? (
              <p className="count-head__hint">{hint}</p>
            ) : null}
          </div>
          {failed ? (
            <p className="board board--failed count-board--wide">
              <Icon name="warning" size={28} />
              {t("tools.count.failed")}
            </p>
          ) : canvas ? (
            <Board width={canvas.width} height={canvas.height} zoom={zoom} onZoom={setZoom}>
              <CanvasView canvas={canvas} label={kind.example ? t("tools.count.total", { count: total }) : t("tools.count.tap")} />
              {ready ? (
                <CountMarks
                  tally={tally}
                  aspect={canvas.height / canvas.width}
                  pending={pending}
                  trying={trying === null ? null : kind.size * 2 ** trying}
                  drawing={drawing}
                  onPick={(example) => void desk.look(example)}
                  onTap={(place, reach) => desk.tap(place, reach)}
                  onArea={(line) => desk.within(line) && setDrawing(false)}
                />
              ) : null}
            </Board>
          ) : (
            <p className="board board--opening count-board--wide" role="status">
              <Spinner size={18} /> {t("tools.count.opening")}
            </p>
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
              <ZoomButtons zoom={zoom} onZoom={setZoom} />
              {photos.length === 1 ? (
                <div className="exam-bar__tools">
                  <Button size="sm" variant="ghost" icon="plus" onClick={() => more.current?.click()}>
                    {t("tools.count.add")}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
          {photos.length > 1 ? (
            <ol className="count-strip" aria-label={t("tools.count.photosTitle")}>
              {photos.map((p, i) => (
                <PhotoTile key={p.id} photo={p} count={begun(tallies[i]!) ? fmt.number(totalOf(tallies[i]!)) : null} on={i === at} onOpen={() => i === at || desk.show(i)} onName={(v) => desk.rename(i, v)} onDrop={() => desk.drop(i)} />
              ))}
              <li className="count-tile">
                <button type="button" className="count-tile__add" onClick={() => more.current?.click()}>
                  <Icon name="plus" size={20} />
                  {t("tools.count.add")}
                </button>
              </li>
            </ol>
          ) : null}
          <input
            ref={more}
            type="file"
            accept={PHOTOS}
            multiple
            hidden
            aria-label={t("tools.count.add")}
            data-testid="count-more"
            onChange={(e) => {
              const chosen = Array.from(e.currentTarget.files ?? []).filter(isImageFile);
              e.currentTarget.value = "";
              desk.add(chosen);
            }}
          />
        </div>
      }
    >
      <section className="scan-section" aria-labelledby="count-kinds">
        <h2 className="scan-section__title" id="count-kinds">
          {t("tools.count.kinds")}
        </h2>
        <ul className="count-kinds">
          {tally.kinds.map((k) => (
            <KindRow key={k.id} kind={k} label={nameOf(k)} count={k.example ? fmt.number(countOf(tally, k.id)) : null} on={k.id === kind.id} several={several} desk={desk} />
          ))}
        </ul>
        {kind.example ? (
          <div className="count-kinds__more">
            {tally.kinds.length < MOST_KINDS ? (
              <Button size="sm" variant="secondary" icon="plus" disabled={!!pending} onClick={() => desk.addKind()}>
                {t("tools.count.kindAdd")}
              </Button>
            ) : null}
            <Button size="sm" variant="text" onClick={() => desk.over()}>
              {t("tools.count.over")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="scan-section" aria-label={t("tools.count.adjust")}>
        <Slider
          label={t("tools.count.size")}
          min={-SIZE}
          max={SIZE}
          step={0.05}
          value={trying ?? Math.min(SIZE, Math.max(-SIZE, octaves))}
          format={(v) => fmt.number(2 ** v, { style: "percent", maximumFractionDigits: 0 })}
          disabled={!kind.example}
          onChange={setTrying}
        />
        <div>
          <Slider label={t("tools.count.match")} min={LEAST} max={1 - LEAST} step={0.02} value={kind.cut} format={(v) => fmt.number(v, { style: "percent", maximumFractionDigits: 0 })} disabled={!kind.example} onChange={(v) => desk.cut(v)} />
          <p className="count-ends" aria-hidden="true">
            <span>{t("tools.count.loose")}</span>
            <span>{t("tools.count.strict")}</span>
          </p>
        </div>
      </section>

      <section className="scan-section" aria-labelledby="count-area">
        <div className="scan-section__head">
          <h2 className="scan-section__title" id="count-area">
            {t("tools.count.area")}
          </h2>
          {tally.area && !drawing ? (
            <Button size="sm" variant="text" onClick={() => setDrawing(true)}>
              {t("tools.count.areaAgain")}
            </Button>
          ) : null}
        </div>
        <SegmentedControl
          size="sm"
          label={t("tools.count.area")}
          value={drawing || tally.area ? "part" : "all"}
          onChange={(v) => {
            setDrawing(v === "part");
            if (v === "all") desk.within(null);
          }}
          options={[
            { value: "all", label: t("tools.count.areaAll") },
            { value: "part", label: t("tools.count.areaPart") },
          ]}
        />
      </section>

      {failed ? <Banner tone="error" title={t("tools.count.failed")} action={{ label: t("shell.retry"), onClick: () => desk.show(at) }} /> : null}
      <ToolStatus error={error} />
      <PanelActions>
        <Button variant="primary" icon="download" disabled={!counted.length || !!pending} loading={busy && !saving} onClick={() => finish(single ? "picture" : "pdf", (o) => downloadBytes(o.bytes, o.name, o.mime))}>
          {t(single || !counted.length ? "tools.picture.download" : "tools.picture.downloadPdf")}
        </Button>
        <Button variant="secondary" icon="table" disabled={!counted.length || !!pending} onClick={table}>
          {t("tools.count.table")}
        </Button>
        <div className="count-out">
          <Button variant="text" icon="folder" disabled={!counted.length || !!pending} loading={!!saving} onClick={() => finish("pdf", save)}>
            {t("tools.common.saveToLibrary")}
          </Button>
          <Button variant="text" icon="copy" disabled={!counted.length || !!pending} onClick={() => void copy()}>
            {t("tools.count.copy")}
          </Button>
        </div>
      </PanelActions>
    </Bench>
  );
}

/** Its name can be written right here; a click anywhere else on it makes it the one that is counted. */
function KindRow({ kind: k, label, count, on, several, desk }: { kind: Kind; label: string; count: string | null; on: boolean; several: boolean; desk: CountDesk }) {
  const { t } = useI18n();
  return (
    <li className={`count-kind${on && several ? " count-kind--on" : ""}`} onClick={() => desk.pick(k.id)}>
      <KindMark look={k.look} size={18} />
      <input className="count-name" value={k.name} placeholder={several ? label : t("tools.count.nameHint")} aria-label={`${t("tools.count.name")}: ${label}`} onFocus={() => desk.pick(k.id)} onChange={(e) => desk.name(k.id, e.currentTarget.value)} />
      <span className="count-kind__n">{count ?? "–"}</span>
      {several ? (
        <Button
          size="sm"
          variant="ghost"
          icon="close"
          iconOnly
          onClick={(e) => {
            e.stopPropagation();
            desk.dropKind(k.id);
          }}
        >
          {`${t("act.remove")}: ${label}`}
        </Button>
      ) : null}
    </li>
  );
}

/** A photo in the strip below: its sum on it, its name to write under it. */
function PhotoTile({ photo, count, on, onOpen, onName, onDrop }: { photo: CountPhoto; count: string | null; on: boolean; onOpen: () => void; onName: (name: string) => void; onDrop: () => void }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const tile = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const mine = URL.createObjectURL(photo.file);
    setUrl(mine);
    return () => URL.revokeObjectURL(mine);
  }, [photo.file]);
  useEffect(() => {
    const strip = tile.current?.parentElement;
    if (!on || !strip || !tile.current) return;
    const { offsetLeft: left, offsetWidth: width } = tile.current;
    if (left < strip.scrollLeft || left + width > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: left - (strip.clientWidth - width) / 2, behavior: glide() });
  }, [on]);
  const name = photo.name || photo.file.name;
  return (
    <li ref={tile} className={`count-tile${on ? " count-tile--on" : ""}`}>
      <button type="button" className="count-tile__open" aria-label={name} aria-current={on || undefined} onClick={onOpen}>
        {url ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setUrl(null)} /> : <Icon name="image" size={20} />}
        {count ? <span className="count-tile__n">{count}</span> : null}
      </button>
      <Button size="sm" variant="ghost" icon="close" iconOnly className="count-tile__drop" onClick={onDrop}>
        {`${t("act.remove")}: ${name}`}
      </Button>
      <input className="count-name" value={photo.name} placeholder={photo.file.name} aria-label={`${t("tools.count.name")}: ${name}`} onChange={(e) => onName(e.currentTarget.value)} />
    </li>
  );
}
