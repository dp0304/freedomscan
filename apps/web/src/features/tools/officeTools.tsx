/** PDFs and photos → Word, Excel, PowerPoint; passwords. */
import { useState } from "react";
import { Banner, Button, RadioGroup, SegmentedControl, TextField } from "@freedomscan/ui";
import { ReadingPanel, useReading } from "../../components/Reading.tsx";
import { useI18n } from "../../i18n/index.tsx";
import type { ScriptId } from "../../lib/read/scripts.ts";
import { Bench, PanelActions, PdfPages } from "./bench.tsx";
import { PdfPicker, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

const pdfLib = () => import("@freedomscan/pdf");
const baseName = (name: string) => name.replace(/\.pdf$/i, "");
const OPENXML = "application/vnd.openxmlformats-officedocument";

const OFFICE = {
  "pdf-to-word": { ext: "docx", mime: `${OPENXML}.wordprocessingml.document`, modes: ["flow", "exact"] },
  "pdf-to-excel": { ext: "xlsx", mime: `${OPENXML}.spreadsheetml.sheet`, modes: ["tables", "pages", "single"] },
  "pdf-to-ppt": { ext: "pptx", mime: `${OPENXML}.presentationml.presentation`, modes: ["auto", "none"] },
} as const;
type OfficeId = keyof typeof OFFICE;
type OfficeMode = (typeof OFFICE)[OfficeId]["modes"][number];

function OfficeTool({ id }: { id: OfficeId }) {
  const { t, locale } = useI18n();
  const { ext, mime, modes } = OFFICE[id];
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [mode, setMode] = useState<OfficeMode>(modes[0]);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  /** Pages that went in as pictures, because reading them was declined or is not possible here. */
  const [unread, setUnread] = useState<number | null>(null);
  /** Some lines of the others are in this script, which nobody here reads. */
  const [lacks, setLacks] = useState<ScriptId | null>(null);
  const { run, busy, error, setError } = useToolRunner();
  const reading = useReading();

  const convert = () =>
    run(async () => {
      if (!src) return;
      const doc = await reading.open(src.bytes);
      if (!doc) return;
      try {
        setUnread(doc.unread.length);
        setLacks(doc.lacks?.script ?? null);
        // A workbook of nothing helps nobody.
        if (id === "pdf-to-excel" && doc.unread.length === src.pages) return;
        const office = await import("@freedomscan/pdf/office");
        const common = { title: doc.title ?? src.name, images: doc.images, codec: doc.codec };
        const bytes =
          id === "pdf-to-word"
            ? await office.documentToDocx(doc.document, { ...common, mode: mode as "flow" | "exact" })
            : id === "pdf-to-excel"
              ? await office.documentToXlsx(doc.document, { title: common.title, sheets: mode as "tables" | "pages" | "single", language: locale === "zh-Hant" || locale === "zh-Hans" ? locale : "en" })
              : await office.documentToPptx(doc.document, { ...common, background: mode as "auto" | "none" });
        setOut([{ name: `${baseName(src.name)}.${ext}`, bytes, mime }]);
      } finally {
        await doc.close();
      }
    });
  const pick = (s: PdfSource | undefined) => {
    reading.stop();
    setSrc(s ?? null);
    setOut(null);
    setUnread(null);
    setLacks(null);
    setError(null);
  };

  return (
    <ToolLayout id={id}>
      {!src ? (
        <PdfPicker photos onPick={([s]) => pick(s)} />
      ) : (
        <Bench id={id} source={src} onChange={() => pick(undefined)} busy={busy} stage={<PdfPages bytes={src.bytes} pages={src.pages} />}>
          <section className="scan-section">
            <RadioGroup
              label={t(`tools.${id}.mode`)}
              value={mode}
              onChange={(m) => {
                setMode(m);
                setOut(null);
              }}
              options={modes.map((m: OfficeMode) => ({ value: m, label: t(`tools.office.${m}`), description: t(`tools.office.${m}Hint`) }))}
            />
          </section>
          <ReadingPanel reading={reading} declineLabel={t("read.ask.skip")} />
          {unread ? (
            <Banner tone="info">{t(id === "pdf-to-excel" ? "tools.office.notRead" : "tools.office.asPictures", { count: unread })}</Banner>
          ) : lacks && !reading.step ? (
            <Banner tone="info">{t("read.script.part", { name: t(`read.script.${lacks}`) })}</Banner>
          ) : null}
          <ToolStatus error={error} />
          {out ? (
            <ToolResult outputs={out} />
          ) : reading.step ? null : (
            <PanelActions>
              <Button variant="primary" icon="sync" loading={busy} onClick={() => void convert()}>
                {t(`tools.${id}.run`)}
              </Button>
            </PanelActions>
          )}
        </Bench>
      )}
    </ToolLayout>
  );
}

export const PdfToWordTool = () => <OfficeTool id="pdf-to-word" />;
export const PdfToExcelTool = () => <OfficeTool id="pdf-to-excel" />;
export const PdfToPptTool = () => <OfficeTool id="pdf-to-ppt" />;

export function ProtectTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [password, setPassword] = useState("");
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error } = useToolRunner();
  const apply = () =>
    run(async () => {
      if (!src || !password) return;
      const pdf = await pdfLib();
      const bytes = mode === "add" ? await pdf.encryptPdf(src.bytes, { userPassword: password }) : await pdf.decryptPdf(src.bytes, password);
      const suffix = t(mode === "add" ? "tools.protect.lockedSuffix" : "tools.protect.unlockedSuffix");
      setOut([{ name: `${baseName(src.name)} (${suffix}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });
  return (
    <ToolLayout id="protect">
      {!src ? (
        <PdfPicker locked onPick={([s]) => (setSrc(s ?? null), setOut(null), setMode(s?.locked ? "remove" : "add"))} />
      ) : (
        <Bench id="protect" source={src} onChange={() => (setSrc(null), setOut(null))} busy={busy} stage={<PdfPages bytes={mode === "remove" && out ? out[0]!.bytes : src.bytes} pages={src.pages} />}>
          <form
            className="scan-section"
            onSubmit={(e) => {
              e.preventDefault();
              void apply();
            }}
          >
            <SegmentedControl
              label={t("tools.protect.mode")}
              value={mode}
              onChange={(v) => {
                setMode(v);
                setOut(null);
              }}
              options={[
                { value: "add", label: t("tools.protect.add") },
                { value: "remove", label: t("tools.protect.remove") },
              ]}
            />
            <TextField
              label={t("tools.protect.password")}
              type="password"
              reveal={{ show: t("act.showPassword"), hide: t("act.hidePassword") }}
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setOut(null);
              }}
            />
            {mode === "add" ? <p className="scan-section__note">{t("tools.protect.hint")}</p> : null}
            <ToolStatus error={error} />
            {out ? null : (
              <PanelActions>
                <Button type="submit" variant="primary" icon="lock" disabled={!password} loading={busy}>
                  {t(mode === "add" ? "tools.protect.runAdd" : "tools.protect.runRemove")}
                </Button>
              </PanelActions>
            )}
          </form>
          {out ? <ToolResult outputs={out} /> : null}
        </Bench>
      )}
    </ToolLayout>
  );
}
