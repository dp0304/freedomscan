/**
 * Photos and PDFs in another language, the words where they stood on the page. All of it happens in this
 * browser (translate.ts). The page is the result: translation, original, or both side by side as text.
 */
import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from "react";
import { type Corner, linesAt, pieceAt } from "@freedomscan/ocr/pieces";
import { Banner, Button, Icon, ProgressBar, SegmentedControl, Spinner, useToast } from "@freedomscan/ui";
import type { ToolId } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useLoadingLabel } from "../../components/Reading.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { isScriptId, isUnread } from "../../lib/read/scripts.ts";
import { canTranslate, hasPacks } from "../../lib/translate/packs.ts";
import { isTongue, OFFERED, type Tongue, tongueName } from "../../lib/translate/tongues.ts";
import { useObjectUrl } from "../../lib/useObjectUrl.ts";
import { Bench, PanelActions, StagePager } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useSaveToLibrary, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { DownloadAsk, DownloadBroken, DownloadProgress, StageBar } from "./stageBar.tsx";
import { isSettled, type Said, saidOf, type Sheet, type Stage, stageOf, tongueFor, useTranslation } from "./translate.ts";
import { type Format, FORMATS, outputOf, textOf } from "./translateOut.ts";
import "./translate.css";

type TranslateId = Extract<ToolId, "translate-photo" | "translate-document">;
interface Picked {
  sources: PdfSource[];
  photos: File[];
}

export const TranslatePhotoTool = () => <TranslateTool id="translate-photo" />;
export const TranslateDocumentTool = () => <TranslateTool id="translate-document" />;

function TranslateTool({ id }: { id: TranslateId }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<Picked | null>(null);
  return (
    <ToolLayout id={id}>
      {!hasPacks || !canTranslate() ? (
        <Banner tone="warning">{t(hasPacks ? "tools.translate.tooOld" : "tools.translate.noPacks")}</Banner>
      ) : picked ? (
        <TranslateBench id={id} picked={picked} onChange={() => setPicked(null)} />
      ) : (
        <PdfPicker multiple photos="untouched" label={t(id === "translate-photo" ? "tools.translate.dropPhoto" : "tools.common.dropAny")} hint={t("tools.translate.dropHint")} onPick={(sources, photos) => setPicked({ sources, photos })} />
      )}
    </ToolLayout>
  );
}

type View = "translated" | "original" | "pairs";

function TranslateBench({ id, picked, onChange }: { id: TranslateId; picked: Picked; onChange: () => void }) {
  const { t, locale, fmt } = useI18n();
  const { prefs, updatePrefs } = useServices();
  const toast = useToast();
  const loadingLabel = useLoadingLabel();
  const name = picked.sources[0]?.name ?? baseName(picked.photos[0]!.name);
  const [from, setFrom] = useState<Tongue | null>(null);
  const [mine, setMine] = useState<Tongue | null>(null);
  const [without, setWithout] = useState<readonly string[]>([]);
  const [at, setAt] = useState(0);
  const [view, setView] = useState<View>("translated");
  const [chosen, setChosen] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>(id === "translate-photo" ? "picture" : "pdf");
  const { work, need, to, detected, translation } = useTranslation(picked, { from, to: mine, last: prefs.translateTo, front: at, without }, locale);
  const { run, busy, error } = useToolRunner();
  const { save, saving } = useSaveToLibrary();

  const { sheets } = work;
  const how = { from, to, without };
  const sheet = sheets[Math.min(at, sheets.length - 1)]!;
  const said = saidOf(sheet, how);
  const stages = sheets.map((s) => stageOf(s, sheets, how));
  const stage = stages[sheets.indexOf(sheet)]!;
  const pending = stages.filter((s) => !isSettled(s) && s !== "failed").length;
  const settled = pending === 0 && stages.some((s) => s === "done");
  const failed = stage === "failed" ? at : stages.indexOf("failed");
  const readable = work.reader?.kind !== "none";
  /** Somebody has to answer first, or a download is in the way. */
  const held = need.ask || work.broken !== null;
  const target = tongueName(to, locale);
  const title = t("tools.translate.title", { title: name, name: target });
  useEffect(() => setChosen(null), [sheet.key, to, view]);

  // --------------------------------------------------------------------------------- languages
  const chooseFrom = (code: Tongue | null) => {
    setFrom(code);
    setWithout([]);
  };
  const chooseTo = (code: Tongue) => {
    if (code === from) setFrom(to);
    setMine(code);
    setWithout([]);
    updatePrefs({ translateTo: code });
  };
  const source = from ?? detected;
  const swap = () => {
    if (!isTongue(source)) return;
    setFrom(to);
    chooseTo(source);
    setFrom(to);
  };

  // ----------------------------------------------------------------------------- taking it along
  const copy = async (text: string) => {
    await copyText(text);
    toast.show({ message: t("act.copied"), tone: "success" });
  };
  const finish = (as: Format, use: (o: ToolOutput) => unknown) => void run(async () => use(await outputOf(as, { sheets, how, title, pictureOf: (s) => translation.pictureOf(s) })));

  const started = said !== undefined && Object.keys(said.texts).length > 0;
  const shown: View = started ? view : "original";
  const percent = (done: number) => fmt.number(done, { style: "percent" });
  const label = { read: "read.reading", say: "tools.translate.working", set: "tools.translate.setting" } as const;
  const doing = !held && !work.fetching && (stage === "read" || stage === "say" || stage === "set") ? `${t(label[stage])}${work.at[sheet.key] ? ` ${percent(work.at[sheet.key]!)}` : "…"}` : null;
  const piece = chosen && started ? sheet.read?.pieces.find((p) => p.id === chosen) : undefined;

  return (
    <Bench
      id={id}
      source={{ name, pages: sheets.length }}
      onChange={onChange}
      busy={doing !== null}
      stage={
        <div className="exam-stage tl-stage">
          {shown === "pairs" ? (
            <Pairs sheet={sheet} said={said!} from={tongueFor(sheet, sheets, how)} to={to} onCopy={(x) => void copy(x)} />
          ) : (
            <Paper key={sheet.key} sheet={sheet} said={said} original={shown === "original"} working={doing !== null} chosen={chosen} onChoose={setChosen} label={shown === "original" ? t("tools.translate.view.original") : t("tools.translate.page", { page: at + 1, name: target })} />
          )}
          <StageBar wide={need.ask || work.broken !== null || work.fetching !== null || piece !== undefined}>
            {need.ask ? (
              <Ask
                bytes={need.bytes}
                about={need.about}
                tongue={need.reader === 0 && need.tongues.length === 1 ? need.tongues[0]! : null}
                reader={need.reader + need.scripts.length > 0}
                onYes={() => translation.agree()}
                // What is done can be taken along without it.
                onSkip={need.reader === 0 && stages.includes("done") ? () => setWithout([...without, ...need.tongues]) : null}
              />
            ) : work.broken !== null ? (
              <DownloadBroken onRetry={() => translation.retry()} />
            ) : work.fetching ? (
              <DownloadProgress label={isScriptId(work.fetching.what) ? loadingLabel(work.fetching.what) : work.fetching.what === "reader" ? loadingLabel() : t("tools.translate.loading")} done={work.fetching.done} onStop={() => translation.decline()} />
            ) : piece ? (
              <PieceCard text={said!.texts[piece.id] ?? piece.text} source={piece.text} from={tongueFor(sheet, sheets, how)} to={to} onCopy={(x) => void copy(x)} onClose={() => setChosen(null)} />
            ) : null}
            {started || doing || sheets.length > 1 ? (
              <div className="exam-bar__row">
                {started ? (
                  <SegmentedControl
                    size="sm"
                    label={t("tools.common.view")}
                    value={shown}
                    onChange={setView}
                    options={(["translated", "original", "pairs"] as const).map((value) => ({ value, label: t(`tools.translate.view.${value}`) }))}
                  />
                ) : null}
                {doing ? (
                  <span className="exam-bar__wait" role="status">
                    <Spinner size={16} /> {doing}
                  </span>
                ) : null}
                <StagePager page={at + 1} pages={sheets.length} onPage={(n) => setAt(n - 1)} />
              </div>
            ) : null}
          </StageBar>
        </div>
      }
    >
      <section className="scan-section">
        <Tongues from={from} detected={detected} to={to} onFrom={(code) => (code === to ? swap() : chooseFrom(code))} onTo={chooseTo} onSwap={isTongue(source) && source !== to ? swap : null} />
      </section>
      {failed >= 0 ? (
        readable ? (
          <Banner tone="error" title={t("tools.translate.failed", { page: failed + 1 })} action={{ label: t("shell.retry"), onClick: () => (setAt(failed), translation.retry()) }} />
        ) : (
          <Banner tone="warning">{t("tools.translate.noReader")}</Banner>
        )
      ) : (
        <Note stage={stage} said={said} sheet={sheet} from={tongueFor(sheet, sheets, how)} />
      )}
      {sheets.length > 1 && pending > 0 && !held && !work.fetching ? (
        <ProgressBar label={t("tools.translate.working")} value={sheets.length - pending} max={sheets.length} valueText={`${fmt.number(sheets.length - pending)} / ${fmt.number(sheets.length)}`} />
      ) : null}
      {need.ask ? null : (
        <section className="scan-section">
          <SegmentedControl label={t("tools.translate.format")} value={format} onChange={setFormat} options={FORMATS.map((value) => ({ value, label: t(`tools.translate.format.${value}`) }))} />
          <ToolStatus error={error} />
          <PanelActions>
            <Button variant="primary" icon="download" disabled={!settled} loading={busy && !saving} onClick={() => finish(format, (o) => downloadBytes(o.bytes, o.name, o.mime))}>
              {t("act.download")}
            </Button>
            <Button variant="secondary" icon="folder" disabled={!settled} loading={!!saving} onClick={() => finish("pdf", save)}>
              {t("tools.common.saveToLibrary")}
            </Button>
            <Button variant="secondary" icon="copy" disabled={!settled} onClick={() => void run(async () => copy(await textOf({ sheets, how })))}>
              {t("tools.translate.copy")}
            </Button>
          </PanelActions>
        </section>
      )}
    </Bench>
  );
}

/** What is to be said about the page in view, when it isn't simply translated. */
function Note({ stage, said, sheet, from }: { stage: Stage; said: Said | undefined; sheet: Sheet; from: string | null }) {
  const { t, locale } = useI18n();
  const { layout } = sheet.read ?? {};
  if (stage === "same" && from) return <Banner tone="info">{t("tools.translate.same", { name: tongueName(from, locale) })}</Banner>;
  if (stage === "empty") return <Banner tone="info">{t("tools.translate.empty")}</Banner>;
  if (stage === "left" && from) return <Banner tone="info">{t("tools.translate.left", { name: tongueName(from, locale) })}</Banner>;
  // (A script that nobody here reads tells less than a language.)
  if (stage === "strange" && from) return <Banner tone="warning">{t("tools.translate.strange", { name: layout?.wants && isUnread(layout) ? t(`read.script.${layout.wants}`) : tongueName(from, locale) })}</Banner>;
  if (stage === "done" && said?.skipped.length) return <p className="scan-section__note">{t("tools.translate.skipped", { count: said.skipped.length })}</p>;
  return null;
}

/** From which language into which. The names are the buttons, the browser's own list opens on them. */
function Tongues({ from, detected, to, onFrom, onTo, onSwap }: { from: Tongue | null; detected: string | null; to: Tongue; onFrom: (code: Tongue | null) => void; onTo: (code: Tongue) => void; onSwap: (() => void) | null }) {
  const { t, locale } = useI18n();
  const auto = detected ? t("tools.translate.detected", { name: tongueName(detected, locale) }) : t("tools.translate.auto");
  const row = (label: string, value: string, shown: string, options: readonly { value: string; label: string }[], onPick: (value: string) => void): ReactNode => (
    <label className="tl-tongue">
      <span className="tl-tongue__label">{label}</span>
      <span className="tl-tongue__name" aria-hidden="true">
        {shown}
        <Icon name="chevronDown" size={16} />
      </span>
      <select value={value} onChange={(e) => onPick(e.currentTarget.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const all = OFFERED.map((code) => ({ value: code, label: tongueName(code, locale) }));
  return (
    <div className="tl-tongues">
      {row(t("tools.translate.from"), from ?? "", from ? tongueName(from, locale) : auto, [{ value: "", label: auto }, ...all], (v) => onFrom(isTongue(v) ? v : null))}
      {row(t("tools.translate.target"), to, tongueName(to, locale), all, (v) => isTongue(v) && onTo(v))}
      <Button size="sm" variant="secondary" icon="sort" iconOnly disabled={!onSwap} onClick={() => onSwap?.()}>
        {t("tools.translate.swap")}
      </Button>
    </div>
  );
}

function Ask({ bytes, about, tongue, reader, onYes, onSkip }: { bytes: number; about: boolean; tongue: string | null; reader: boolean; onYes: () => void; onSkip: (() => void) | null }) {
  const { t, fmt, locale } = useI18n();
  const size = fmt.bytes(bytes);
  const title = tongue ? t("tools.translate.ask.for", { name: tongueName(tongue, locale), size }) : t(about ? "tools.translate.ask.about" : "tools.translate.ask", { size });
  return <DownloadAsk art="translate" title={title} body={t(reader ? "tools.translate.ask.reader" : "tools.translate.ask.packs")} yes={t("tools.translate.ask.yes")} onYes={onYes} no={t("tools.translate.ask.no")} onNo={onSkip} />;
}

/** One passage of the page, large enough to read it: what it says and what stands there. */
function PieceCard({ text, source, from, to, onCopy, onClose }: { text: string; source: string; from: string | null; to: string; onCopy: (text: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <section className="tl-piece" aria-live="polite">
      <div className="tl-piece__text">
        <p className="tl-piece__to" lang={to} dir="auto">
          {text}
        </p>
        <p className="tl-piece__from" lang={from ?? undefined} dir="auto">
          {source}
        </p>
      </div>
      <div className="tl-piece__do">
        <Button size="sm" variant="ghost" icon="close" iconOnly onClick={onClose}>
          {t("shell.close")}
        </Button>
        <Button size="sm" variant="ghost" icon="copy" iconOnly onClick={() => onCopy(text)}>
          {t("tools.translate.copy")}
        </Button>
      </div>
    </section>
  );
}

const outline = (quads: readonly (readonly Corner[])[], w: number, h: number): string => quads.map((q) => `M${q.map(([x, y]) => `${(x * w).toFixed(1)} ${(y * h).toFixed(1)}`).join("L")}Z`).join("");
/** Width of the drawing of the marks. */
const WIDE = 1000;

/** The page. What already has its words is tinted until the page is set, then it fades in. A passage can be picked. */
function Paper({ sheet, said, original, working, chosen, onChoose, label }: { sheet: Sheet; said: Said | undefined; original: boolean; working: boolean; chosen: string | null; onChoose: (id: string | null) => void; label: string }) {
  const { t } = useI18n();
  const { picture, read } = sheet;
  // A photo shows as it is until the page was cut out of it.
  const before = useObjectUrl(picture?.blob ?? (sheet.source instanceof File ? sheet.source : null));
  const after = useObjectUrl(said?.made?.picture);
  const [natural, setNatural] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const aspect = picture ? picture.width / picture.height : (natural ?? 1 / Math.SQRT2);
  const tall = WIDE / aspect;
  const isSet = after !== null && loaded === after;

  /** Every passage, where it stands on the picture that is shown. */
  const places = useMemo(() => {
    if (!read || !said) return [];
    if (said.made && !original) return said.made.places.map(({ id, quad }) => ({ id, quad }));
    return read.pieces.filter((p) => said.texts[p.id] !== undefined).flatMap((p) => linesAt(read.layout, p).map((quad) => ({ id: p.id, quad })));
  }, [read, said, original]);
  const known = said && !said.made ? places.filter(({ id }) => said.texts[id] !== read!.pieces.find((p) => p.id === id)!.text) : [];
  const find = (e: PointerEvent<HTMLDivElement>): string | null => {
    const r = e.currentTarget.getBoundingClientRect();
    return pieceAt(places, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, aspect, e.pointerType === "touch" ? 0.03 : 0.008);
  };
  const marked = (id: string | null) => places.filter((p) => p.id === id).map((p) => p.quad);

  return (
    <div
      className={`exam-sheet tl-paper${working ? " exam-sheet--working" : ""}${over ? " tl-paper--over" : ""}`}
      style={{ aspectRatio: String(aspect) }}
      onPointerMove={(e) => e.pointerType !== "touch" && setOver(find(e))}
      onPointerLeave={() => setOver(null)}
      onClick={(e) => onChoose(find(e as unknown as PointerEvent<HTMLDivElement>))}
    >
      {before && !sheet.failed ? (
        <img
          src={before}
          alt={isSet && !original ? "" : label}
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth: w, naturalHeight: h } }) => w && h && setNatural(w / h)}
        />
      ) : null}
      {after ? <img className={`exam-sheet__blank${isSet && !original ? " exam-sheet__blank--on" : ""}`} src={after} alt={isSet && !original ? label : ""} draggable={false} onLoad={() => setLoaded(after)} /> : null}
      <svg className="tl-marks" viewBox={`0 0 ${WIDE} ${tall}`} preserveAspectRatio="none" aria-hidden="true">
        {known.length ? <path className="tl-marks__known" d={outline(known.map((p) => p.quad), WIDE, tall)} /> : null}
        {over && over !== chosen ? <path className="tl-marks__over" d={outline(marked(over), WIDE, tall)} /> : null}
        {chosen ? <path className="tl-marks__chosen" d={outline(marked(chosen), WIDE, tall)} /> : null}
      </svg>
      {sheet.failed ? (
        <p className="exam-sheet__failed">
          <Icon name="warning" size={28} />
          {t("tools.exam-clean.failedHere")}
        </p>
      ) : null}
    </div>
  );
}

/** Original and translation next to each other, passage by passage. Numbers and codes are the same in every language: they are left out. */
function Pairs({ sheet, said, from, to, onCopy }: { sheet: Sheet; said: Said; from: string | null; to: string; onCopy: (text: string) => void }) {
  const { t, locale } = useI18n();
  const list = sheet.read!.pieces.filter((p) => said.texts[p.id] !== undefined && said.texts[p.id] !== p.text.trim());
  return (
    <div className="tl-pairs">
      <div className="tl-pairs__head" aria-hidden="true">
        <span>{from ? tongueName(from, locale) : t("tools.translate.from")}</span>
        <span>{tongueName(to, locale)}</span>
      </div>
      <ul>
        {list.map((p) => (
          <li key={p.id} className={`tl-pair${p.kind === "heading" ? " tl-pair--title" : ""}`}>
            <p className="tl-pair__from" lang={from ?? undefined} dir="auto">
              {p.text}
            </p>
            <p className="tl-pair__to" lang={to} dir="auto">
              {said.texts[p.id]}
            </p>
            <Button size="sm" variant="ghost" icon="copy" iconOnly onClick={() => onCopy(said.texts[p.id]!)}>
              {`${t("tools.translate.copy")}: ${said.texts[p.id]}`}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
