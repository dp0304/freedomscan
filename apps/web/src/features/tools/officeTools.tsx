import { useState } from "react";
import { Button, SegmentedControl, TextField } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { PdfPicker, renderDeps, tk, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

const pdfLib = () => import("@freedomscan/pdf");
const baseName = (name: string) => name.replace(/\.pdf$/i, "");

const OFFICE = {
  "pdf-to-word": { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  "pdf-to-excel": { ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  "pdf-to-ppt": { ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
} as const;
type OfficeId = keyof typeof OFFICE;

function OfficeTool({ id }: { id: OfficeId }) {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const convert = () =>
    run(async () => {
      if (!src) return;
      const pdf = await pdfLib();
      const bytes =
        id === "pdf-to-word" ? await pdf.pdfToDocx(src.bytes) : id === "pdf-to-excel" ? await pdf.pdfToXlsx(src.bytes) : await pdf.pdfToPptx(src.bytes, await renderDeps());
      setOut([{ name: `${baseName(src.name)}.${OFFICE[id].ext}`, bytes, mime: OFFICE[id].mime }]);
    });
  return (
    <ToolLayout id={id}>
      <PdfPicker onPick={([s]) => (setSrc(s ?? null), setOut(null))} />
      {src ? (
        <div className="tool-actions">
          <Button variant="primary" icon="sync" loading={busy} onClick={() => void convert()}>
            {t("act.convert")}
          </Button>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk(id, "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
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
  const { run, busy, error, soon } = useToolRunner();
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
      <PdfPicker onPick={([s]) => (setSrc(s ?? null), setOut(null))} />
      {src ? (
        <div className="tool-options">
          <SegmentedControl
            label={t("tools.protect.mode")}
            value={mode}
            onChange={(v) => setMode(v as "add" | "remove")}
            options={[
              { value: "add", label: t("tools.protect.add") },
              { value: "remove", label: t("tools.protect.remove") },
            ]}
          />
          <TextField label={t("tools.protect.password")} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {mode === "add" ? <p className="field-note">{t("tools.protect.hint")}</p> : null}
          <div className="tool-actions">
            <Button variant="primary" icon="lock" disabled={!password} loading={busy} onClick={() => void apply()}>
              {t(mode === "add" ? "tools.protect.runAdd" : "tools.protect.runRemove")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("protect", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}
