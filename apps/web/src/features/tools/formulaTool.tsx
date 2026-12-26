/**
 * Formulas to LaTeX, MathML and Word. What a formula says is read in this browser (formula.ts); the picture stands beside
 * the typeset result, and what was read can be put right where it stands.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Box } from "@freedomscan/ocr/formula";
import { Banner, Button, Icon, Spinner, useToast } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { canvasToBlob, isImageFile } from "../../lib/codec.ts";
import { copyText } from "../../lib/copy.ts";
import { homePaper } from "../../lib/country.ts";
import { baseName, downloadBytes } from "../../lib/download.ts";
import { mathMl, typeset } from "../../lib/math.ts";
import { cut, paperOf } from "../../lib/read/formula.ts";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { useObjectUrl } from "../../lib/useObjectUrl.ts";
import { Bench, StagePager } from "./bench.tsx";
import { PdfPicker, ToolLayout, type PdfSource } from "./common.tsx";
import { type Formula, Formulas, type FormulaSheet, lacking, listed } from "./formula.ts";
import { formulasDocx, WORD } from "./formulaOut.ts";
import { type Mark, PageView } from "./pageView.tsx";
import { DownloadAsk, DownloadBroken, DownloadProgress, StageBar } from "./stageBar.tsx";
import "./formula.css";

const isMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.userAgent);

export function FormulaTool() {
  const { t } = useI18n();
  const touch = useTouchDevice(); // (no keys to paste with)
  const [open, setOpen] = useState<{ formulas: Formulas; name: string } | null>(null);
  const [front, setFront] = useState(0);
  const take = useCallback(
    (sources: PdfSource[], photos: File[]) => {
      if (open) return setFront(open.formulas.take(sources, photos));
      setFront(0);
      setOpen({ formulas: new Formulas(sources, photos), name: sources[0]?.name ?? baseName(photos[0]!.name) });
    },
    [open],
  );
  // A screenshot goes from the clipboard straight to the bench, one after the other.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const photos = [...(e.clipboardData?.files ?? [])].filter(isImageFile);
      if (!photos.length) return;
      e.preventDefault();
      take([], photos.map((f) => new File([f], `${t("fm.shot")}.${f.name.split(".").pop()}`, { type: f.type })));
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [take, t]);
  return (
    <ToolLayout id="formula">
      {open ? <FormulaBench {...open} front={front} onFront={setFront} onChange={() => setOpen(null)} /> : <PdfPicker multiple photos="untouched" label={t("fm.drop")} {...(touch ? {} : { hint: t("fm.drop.hint", { keys: isMac() ? "⌘V" : "Ctrl+V" }) })} onPick={take} />}
    </ToolLayout>
  );
}

function FormulaBench({ formulas, name, front, onFront, onChange }: { formulas: Formulas; name: string; front: number; onFront: (page: number) => void; onChange: () => void }) {
  const { t, fmt } = useI18n();
  const toast = useToast();
  const work = useSyncExternalStore(formulas.subscribe, formulas.get);
  useEffect(() => {
    formulas.start();
    return () => formulas.stop();
  }, [formulas]);
  useEffect(() => formulas.look(front), [formulas, front]);

  const sheet = work.sheets[Math.min(front, work.sheets.length - 1)]!;
  const list = useMemo(() => listed(work), [work]);
  const [picked, setPicked] = useState<string | null>(null);
  // Without a choice it is the first one of the page in view.
  const chosen = list.find((f) => f.id === picked) ?? list.find((f) => f.sheet === sheet.key) ?? list[0];
  const here = work.formulas.filter((f) => f.sheet === sheet.key);
  const found = here.filter((f) => f.state === "found");
  const { width = 1, height = 1 } = sheet.picture ?? {};
  const marks = here.map((f): Mark => ({ id: f.id, box: [f.box[0] * width, f.box[1] * height, f.box[2] * width, f.box[3] * height], faint: f.state === "found", doubt: f.check || f.state === "unread" }));
  // As it lies: frames are parts of the picture, not of the text on it.
  const shown = useMemo(() => ({ ...sheet, read: null }), [sheet]);
  const searching = !sheet.failed && !sheet.searched && (sheet.picture === null || sheet.ink === null || sheet.read !== null || work.at[sheet.key] !== undefined);

  const choose = (id: string) => {
    formulas.want(found.some((f) => f.id === id) ? [id] : []);
    setPicked(id);
  };
  const show = (f: Formula) => {
    setPicked(f.id);
    onFront(work.sheets.findIndex((s) => s.key === f.sheet));
  };
  const remove = (f: Formula) => {
    const back = formulas.remove(f.id);
    toast.show({ message: t("fm.removed"), action: { label: t("act.undo"), onClick: back } });
  };

  const ask = lacking(work);
  const bar =
    work.fetching !== null ? (
      <DownloadProgress label={t("fm.loading")} done={work.fetching.done} onStop={() => formulas.decline()} />
    ) : work.broken !== null ? (
      <DownloadBroken onRetry={() => formulas.retry()} />
    ) : ask > 0 && !work.agreed.formula ? (
      <DownloadAsk art="formula" title={t("fi.ask", { size: fmt.bytes(ask) })} body={t("fm.ask.body")} yes={t("read.ask.yes")} onYes={() => formulas.agree()} />
    ) : null;
  const pages = work.sheets.length;
  const files = new Set(work.sheets.map(({ source }) => (source instanceof File ? source : source.pdf))).size;
  const read = list.filter((f) => f.state === "read" && f.tex.trim());
  const word = () => downloadBytes(formulasDocx(read.map((f) => f.tex), homePaper()), `${name}.docx`, WORD);

  return (
    <div className="fm-bench">
      <Bench
        id="formula"
        source={{ name: files > 1 ? t("fi.files", { name, count: files - 1 }) : name, pages }}
        onChange={onChange}
        busy={searching || list.some((f) => f.state === "reading")}
        stage={
          <>
            {sheet.failed ? (
              <Banner tone="error" title={t("fi.failed", { count: 1 })} action={{ label: t("shell.retry"), onClick: () => formulas.retry() }} />
            ) : (
              <PageView sheet={shown} marks={marks} chosen={chosen?.id ?? null} onChoose={choose} {...(sheet.picture ? { onDraw: (b) => setPicked(formulas.frame(sheet, [b[0] / width, b[1] / height, b[2] / width, b[3] / height])) } : {})} working={searching} label={t("fi.page", { page: front + 1 })} />
            )}
            {bar ? <StageBar wide>{bar}</StageBar> : null}
            {pages > 1 ? (
              <StageBar>
                <StagePager page={front + 1} pages={pages} onPage={(n) => onFront(n - 1)} />
              </StageBar>
            ) : null}
          </>
        }
      >
        {work.net?.kind === "none" ? <Banner tone="warning">{t("fm.no")}</Banner> : null}
        {searching ? (
          <p className="fm-status" role="status">
            <Spinner size={16} /> {t("fm.looking")}
          </p>
        ) : found.length ? (
          <div className="fm-found">
            <Button block icon="text" variant={list.length ? "secondary" : "primary"} onClick={() => formulas.want(found.map((f) => f.id))}>
              {t("fm.go", { count: found.length })}
            </Button>
            <p>{t("fm.hint.found")}</p>
          </div>
        ) : list.length === 0 && !sheet.failed ? (
          <div className="fm-empty">
            <span aria-hidden="true">
              <Icon name="scan" size={22} />
            </span>
            <p>{t("fm.hint.title")}</p>
            <p>{t("fm.hint")}</p>
            {/* Also the way for those who can't drag. */}
            {sheet.ink ? (
              <Button variant="secondary" onClick={() => setPicked(formulas.frame(sheet, [0, 0, 1, 1]))}>
                {t("fm.whole")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {list.length ? (
          <ol className="fm-list">
            {list.map((f, i) => (
              <li key={f.id}>{f.id === chosen?.id ? <Card formulas={formulas} f={f} sheet={work.sheets.find((s) => s.key === f.sheet)!} n={i + 1} waits={ask > 0} onRemove={() => remove(f)} /> : <Line f={f} n={i + 1} onOpen={() => show(f)} />}</li>
            ))}
          </ol>
        ) : null}
        {read.length ? (
          <div className="fm-all">
            <Button block variant="secondary" icon="download" onClick={word}>
              {t("fm.word")}
            </Button>
            {read.length > 1 ? <Copy variant="secondary" block label={t("fm.copy.all")} text={() => read.map((f) => f.tex).join("\n\n")} /> : null}
          </div>
        ) : null}
      </Bench>
    </div>
  );
}

function Copy({ label, text, variant, block = false, disabled = false }: { label: string; text: () => string | null; variant: "primary" | "secondary"; block?: boolean; disabled?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const back = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(back);
  }, [done]);
  const copy = async () => {
    await copyText(text() ?? "");
    setDone(true);
    toast.show({ message: t("act.copied") });
  };
  return (
    <Button variant={variant} block={block} icon={done ? "check" : "copy"} disabled={disabled} onClick={() => void copy()}>
      {label}
    </Button>
  );
}

function Typeset({ tex }: { tex: string }) {
  const { t } = useI18n();
  const html = useMemo(() => typeset(tex), [tex]);
  if (html === null) return <p className="fm-open">{tex.trim() ? t("fm.open") : t("fm.none")}</p>;
  // KaTeX writes this itself and escapes what was typed.
  return <div className="fm-set" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** One that isn't open. */
function Line({ f, n, onOpen }: { f: Formula; n: number; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="fm-line" aria-label={t("fm.frame", { n })} onClick={onOpen}>
      <span className="fm-n">{n}</span>
      {f.state === "read" ? (
        <Typeset tex={f.tex} />
      ) : (
        <span className="fm-line__state">
          {f.state === "reading" ? <Spinner size={16} /> : null}
          {t(f.state === "reading" ? "fm.working" : f.state === "unread" ? "fm.unread.s" : "fm.waits")}
        </span>
      )}
      {f.check || f.state === "unread" ? <Icon name="warning" size={18} title={t("fm.check.s")} /> : null}
    </button>
  );
}

/** The one that is looked at: its picture, what was read, and the LaTeX of it. */
function Card({ formulas, f, sheet, n, waits, onRemove }: { formulas: Formulas; f: Formula; sheet: FormulaSheet; n: number; /** for the download */ waits: boolean; onRemove: () => void }) {
  const { t } = useI18n();
  const done = f.state === "read" || f.state === "unread";
  const ready = f.tex.trim() !== "";
  return (
    <section className="fm-card" aria-label={t("fm.frame", { n })}>
      <Cut picture={sheet.picture?.blob ?? null} box={f.box} label={t("fm.picture", { n })} />
      {!done ? (
        <p className="fm-status" role="status">
          {f.state === "reading" || !waits ? <Spinner size={16} /> : null} {t(f.state === "reading" || !waits ? "fm.working" : "fm.waits")}
        </p>
      ) : (
        <>
          {f.state === "read" ? <Typeset tex={f.tex} /> : null}
          {f.check ? (
            <div className="fm-doubt">
              <p>
                <Icon name="warning" size={18} /> {t("fm.check")}
              </p>
              <Button size="sm" variant="tonal" icon="check" onClick={() => formulas.confirm(f.id)}>
                {t("fm.check.ok")}
              </Button>
            </div>
          ) : f.state === "unread" ? (
            <div className="fm-doubt">
              <p>
                <Icon name="warning" size={18} /> {t("fm.unread")}
              </p>
            </div>
          ) : null}
          <textarea className="fm-tex" aria-label={t("fm.field")} rows={2} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={f.tex} onChange={(e) => formulas.write(f.id, e.currentTarget.value)} />
          <div className="fm-do">
            <Copy variant="primary" label={t("fm.copy.tex")} text={() => f.tex} disabled={!ready} />
            <Copy variant="secondary" label={t("fm.copy.ml")} text={() => mathMl(f.tex)} disabled={!ready || mathMl(f.tex) === null} />
            <Button variant="ghost" icon="trash" iconOnly onClick={onRemove}>
              {t("act.remove")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function Cut({ picture, box, label }: { picture: Blob | null; box: Box; label: string }) {
  const [part, setPart] = useState<{ blob: Blob; paper: string } | null>(null);
  const [x0, y0, x1, y1] = box;
  useEffect(() => {
    if (!picture) return;
    let gone = false;
    void cut(picture, [x0, y0, x1, y1])
      .then((canvas) => canvasToBlob(canvas, "image/png").then((blob) => gone || setPart({ blob, paper: paperOf(canvas) })))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [picture, x0, y0, x1, y1]);
  const url = useObjectUrl(part?.blob ?? null);
  // The paper goes on around it, whatever its colour: a dark window stays dark.
  return <div className="fm-cut" style={part ? { background: part.paper } : undefined}>{url ? <img src={url} alt={label} draggable={false} /> : null}</div>;
}
