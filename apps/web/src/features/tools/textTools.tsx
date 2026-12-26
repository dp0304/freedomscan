/** Tools that read what is on a page: copy the text, tables → Excel, passport MRZ. Pages that are only a picture are read in this browser. */
import { useEffect, useMemo, useState } from "react";
import type { MrzResult } from "@freedomscan/core";
import { documentTables, documentText, toOcrPages, type OcrDocument } from "@freedomscan/ocr/documents";
import { Badge, Banner, Button, SegmentedControl, TextAreaField } from "@freedomscan/ui";
import { ReadingPanel, useReading } from "../../components/Reading.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";
import { downloadBytes } from "../../lib/download.ts";
import type { ScriptId } from "../../lib/read/scripts.ts";
import { AloudBar, canSpeak } from "../document/aloud/AloudBar.tsx";
import type { Sentence } from "../document/aloud/sentences.ts";
import { Bench, PanelActions, PdfPages } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { SheetTable, TextSheet } from "./textSheet.tsx";

const baseName = (name: string) => name.replace(/\.pdf$/i, "");
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A file that is read as soon as it is picked. `unread`: pages that stayed pictures. `lacks`: a script that nobody here reads, on the others. */
function useReadFile() {
  const reading = useReading();
  const { run, busy, error } = useToolRunner();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [read, setRead] = useState<{ document: OcrDocument; title: string; unread: number; lacks: ScriptId | null } | null>(null);
  const load = (s: PdfSource) =>
    run(async () => {
      const doc = await reading.open(s.bytes);
      if (!doc) return;
      setRead({ document: doc.document, title: doc.title ?? s.name, unread: doc.unread.length, lacks: doc.lacks?.script ?? null });
      await doc.close();
    });
  const pick = (s: PdfSource | undefined) => {
    reading.stop();
    setSrc(s ?? null);
    setRead(null);
    if (s) void load(s);
  };
  return { src, read, pick, again: () => src && void load(src), reading, busy, error, run };
}

/** Under the settings of a file that was not (or not completely) read: why, and the way to do it after all. */
function Unread({ file }: { file: ReturnType<typeof useReadFile> }) {
  const { t } = useI18n();
  if (file.busy || file.error || !file.src) return null;
  if (!file.read)
    return (
      <PanelActions>
        <Button variant="primary" icon="text" onClick={file.again}>
          {t("read.again")}
        </Button>
      </PanelActions>
    );
  const { unread, lacks } = file.read;
  return unread || lacks ? (
    <Banner tone="info" action={{ label: t("read.again"), onClick: file.again }}>
      {unread ? t("read.unread", { count: unread }) : t("read.script.part", { name: t(`read.script.${lacks!}`) })}
    </Banner>
  ) : null;
}

// ------------------------------------------------------------------------------ copy the text
export function ExtractTextTool() {
  const { t } = useI18n();
  const file = useReadFile();
  const { src, read, reading } = file;
  const [view, setView] = useState<"text" | "page">("text");
  const [copied, setCopied] = useState(false);
  /** Read aloud: the player is there, and what it says at the moment. */
  const [aloud, setAloud] = useState(false);
  const [sentence, setSentence] = useState<Sentence | null>(null);
  const text = useMemo(() => {
    const pages = read?.document.pages ?? [];
    const each = pages.map((p) => ({ page: p.page, text: documentText([p], { headersAndFooters: true, stamps: true }).trim() })).filter((p) => p.text);
    return each.map((p) => (pages.length > 1 ? `— ${t("search.page", { page: p.page })} —\n${p.text}` : p.text)).join("\n\n");
  }, [read, t]);
  const copy = async () => {
    await copyText(text);
    setCopied(true);
  };
  const pick = (s: PdfSource | undefined) => {
    file.pick(s);
    setCopied(false);
    setAloud(false);
    setView("text");
  };

  return (
    <ToolLayout id="extract-text">
      {!src ? (
        <PdfPicker photos onPick={([s]) => pick(s)} />
      ) : (
        <Bench
          id="extract-text"
          source={src}
          onChange={() => pick(undefined)}
          busy={file.busy}
          stage={
            <>
              {read && text && view === "text" ? <TextSheet doc={read.document} now={sentence} label={t("tools.common.result")} /> : <PdfPages bytes={src.bytes} pages={src.pages} />}
              {read && text && aloud ? <AloudBar of={read} load={async () => (await import("../document/aloud/sentences.ts")).sentencesOf(read.document)} page={null} onSentence={setSentence} onClose={() => setAloud(false)} /> : null}
            </>
          }
        >
          <ReadingPanel reading={reading} />
          {text ? (
            <section className="scan-section">
              <SegmentedControl
                label={t("tools.common.view")}
                value={view}
                onChange={setView}
                options={[
                  { value: "text", label: t("tools.common.viewText") },
                  { value: "page", label: t("tools.common.viewPage") },
                ]}
              />
              <PanelActions>
                <Button variant={aloud ? "secondary" : "primary"} icon={copied ? "check" : "copy"} onClick={() => void copy()}>
                  {copied ? t("act.copied") : t("tools.extract-text.copy")}
                </Button>
                <Button variant="secondary" icon="download" onClick={() => downloadBytes(new TextEncoder().encode(text), `${baseName(src.name)}.txt`, "text/plain;charset=utf-8")}>
                  {t("tools.extract-text.download")}
                </Button>
                {canSpeak() ? (
                  <Button variant="secondary" icon="speaker" onClick={() => (setAloud(!aloud), setView("text"))}>
                    {t(aloud ? "aloud.close" : "aloud.title")}
                  </Button>
                ) : null}
              </PanelActions>
            </section>
          ) : read && !read.unread ? (
            <Banner tone="info">{t("read.nothing")}</Banner>
          ) : null}
          <Unread file={file} />
          <ToolStatus error={file.error} />
        </Bench>
      )}
    </ToolLayout>
  );
}

// --------------------------------------------------------------------------- table → Excel
/** Rows shown of a table before it is saved. */
const TABLE_ROWS = 60;

export function TableToExcelTool() {
  const { t, locale } = useI18n();
  const file = useReadFile();
  const { src, read, reading } = file;
  const [view, setView] = useState<"tables" | "page">("tables");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const tables = useMemo(() => (read ? documentTables(read.document) : []), [read]);
  const save = () =>
    file.run(async () => {
      if (!src || !read) return;
      const { documentToXlsx } = await import("@freedomscan/pdf/office");
      const bytes = await documentToXlsx(read.document, { title: read.title, sheets: tables.length ? "tables" : "pages", language: locale === "zh-Hant" || locale === "zh-Hans" ? locale : "en" });
      setOut([{ name: `${baseName(src.name)}.xlsx`, bytes, mime: XLSX }]);
    });
  const words = read?.document.pages.some((p) => p.lines.length) ?? false;

  return (
    <ToolLayout id="table-to-excel">
      {!src ? (
        <PdfPicker photos onPick={([s]) => (file.pick(s), setOut(null), setView("tables"))} />
      ) : (
        <Bench
          id="table-to-excel"
          source={src}
          onChange={() => file.pick(undefined)}
          busy={file.busy}
          stage={
            tables.length && view === "tables" ? (
              <div className="table-sheets">
                {tables.map((table, i) => (
                  <figure key={table.id} className="table-sheet">
                    <figcaption>{t("tools.table-to-excel.nth", { n: i + 1 })}</figcaption>
                    <SheetTable table={table} most={TABLE_ROWS} />
                    {table.rows > TABLE_ROWS ? <p className="field-note">{t("tools.table-to-excel.more", { count: table.rows - TABLE_ROWS })}</p> : null}
                  </figure>
                ))}
              </div>
            ) : (
              <PdfPages bytes={src.bytes} pages={src.pages} />
            )
          }
        >
          <ReadingPanel reading={reading} />
          {tables.length ? (
            <section className="scan-section">
              <SegmentedControl
                label={t("tools.common.view")}
                value={view}
                onChange={setView}
                options={[
                  { value: "tables", label: t("tools.table-to-excel.found", { count: tables.length }) },
                  { value: "page", label: t("tools.common.viewPage") },
                ]}
              />
            </section>
          ) : words ? (
            <Banner tone="info">{t("tools.table-to-excel.none")}</Banner>
          ) : read && !read.unread ? (
            <Banner tone="info">{t("read.nothing")}</Banner>
          ) : null}
          <Unread file={file} />
          <ToolStatus error={file.error} />
          {out ? (
            <ToolResult outputs={out} />
          ) : words ? (
            <PanelActions>
              <Button variant="primary" icon="table" loading={file.busy} onClick={() => void save()}>
                {t("tools.table-to-excel.run")}
              </Button>
            </PanelActions>
          ) : null}
        </Bench>
      )}
    </ToolLayout>
  );
}

// -------------------------------------------------------------------------------- passport
function PassportFields({ result }: { result: MrzResult }) {
  const { t } = useI18n();
  const rows: [string, string | null | undefined][] = [
    [t("tools.passport.surname"), result.surname],
    [t("tools.passport.givenNames"), result.givenNames],
    [t("tools.passport.number"), result.documentNumber],
    [t("tools.passport.nationality"), result.nationality],
    [t("tools.passport.birthDate"), result.birthDate],
    [t("tools.passport.sex"), result.sex],
    [t("tools.passport.expiryDate"), result.expiryDate],
    [t("tools.passport.issuer"), result.issuingCountry],
  ];
  return (
    <section className="tool-result" aria-label={t("tools.common.result")}>
      <p>
        <Badge tone={result.valid ? "success" : "warning"}>{t(result.valid ? "tools.passport.valid" : "tools.passport.invalid")}</Badge>
      </p>
      <dl className="details-list">
        {rows.map(([label, value]) => (
          <div key={label} style={{ display: "contents" }}>
            <dt>{label}</dt>
            <dd>{value || "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function PassportTool() {
  const { t } = useI18n();
  const file = useReadFile();
  const { src, read, reading } = file;
  const [mrz, setMrz] = useState("");
  const [typed, setTyped] = useState<MrzResult | null | undefined>(undefined);
  const [found, setFound] = useState<{ of: OcrDocument; result: MrzResult | null } | null>(null);
  const document = read?.document;
  useEffect(() => {
    if (document) void import("@freedomscan/core").then((core) => setFound({ of: document, result: core.findMrz(toOcrPages(document)) }));
  }, [document]);
  const result = found && found.of === document ? found.result : undefined;

  if (src) {
    return (
      <ToolLayout id="passport">
        <Bench id="passport" source={src} onChange={() => file.pick(undefined)} busy={file.busy} stage={<PdfPages bytes={src.bytes} pages={src.pages} />}>
          <ReadingPanel reading={reading} />
          {result ? <PassportFields result={result} /> : null}
          {result === null && !read?.unread ? <Banner tone="warning">{t("tools.passport.notFound")}</Banner> : null}
          <Unread file={file} />
          <ToolStatus error={file.error} />
        </Bench>
      </ToolLayout>
    );
  }
  return (
    <ToolLayout id="passport">
      <PdfPicker photos onPick={([s]) => file.pick(s)} label={t("tools.passport.drop")} hint={t("tools.passport.intro")} />
      <form
        className="tool-options"
        onSubmit={(e) => {
          e.preventDefault();
          void file.run(async () => setTyped((await import("@freedomscan/core")).parseMrz(mrz)));
        }}
      >
        <TextAreaField
          label={t("tools.passport.paste")}
          hint={t("tools.passport.pasteHint")}
          value={mrz}
          onChange={(e) => setMrz(e.target.value)}
          rows={3}
          spellCheck={false}
          style={{ fontFamily: "var(--fs-font-mono)" }}
        />
        <div className="tool-actions">
          <Button type="submit" variant="primary" icon="passport" disabled={!mrz.trim()} loading={file.busy}>
            {t("tools.passport.read")}
          </Button>
        </div>
      </form>
      {typed === null ? <Banner tone="warning">{t("tools.passport.notFound")}</Banner> : null}
      {typed ? <PassportFields result={typed} /> : null}
      <ToolStatus error={file.error} />
    </ToolLayout>
  );
}
