/**
 * Tools that read what is in a PDF: fill a form, copy its text, tables → Excel, passport MRZ, and
 * the two AI translation tools (server only). Reading text from photos needs OCR, which the web
 * app does not have; these tools work on PDFs with a text layer (every Freedomscan scan has one).
 */
import { useState } from "react";
import { LOCALES, type Locale } from "@freedomscan/schema";
import type { FormField } from "@freedomscan/pdf";
import type { MrzResult } from "@freedomscan/core";
import { Badge, Banner, Button, Checkbox, SelectField, TextAreaField, TextField } from "@freedomscan/ui";
import { Link } from "react-router";
import { paths, type ToolId } from "../../app/paths.ts";
import { useAccount, useServices } from "../../app/services.tsx";
import { AccountRequired } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { localeEndonym } from "../../i18n/locales.ts";
import { downloadBytes } from "../../lib/download.ts";
import { prepareDocument, wordsToOcrPage } from "../upload/ingest.ts";
import { FileDrop, PdfPicker, tk, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";

const pdfLib = () => import("@freedomscan/pdf");
const baseName = (name: string) => name.replace(/\.pdf$/i, "");
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function pdfText(bytes: Uint8Array) {
  const pages = await (await pdfLib()).extractText(bytes);
  return { pages, hasText: pages.some((p) => p.text.trim().length > 0) };
}

// ------------------------------------------------------------------------------- fill a form
export function FillFormTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [flatten, setFlatten] = useState(false);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  const pick = (s: PdfSource | undefined) =>
    run(async () => {
      setSrc(s ?? null);
      setOut(null);
      if (!s) return;
      const list = (await (await pdfLib()).listFormFields(s.bytes)).filter((f) => f.kind !== "signature" && f.kind !== "button");
      setFields(list);
      setValues(Object.fromEntries(list.map((f) => [f.name, f.value ?? (f.kind === "checkbox" ? false : "")])));
    });
  const fill = () =>
    run(async () => {
      if (!src) return;
      const bytes = await (await pdfLib()).fillForm(src.bytes, values, { flatten });
      setOut([{ name: `${baseName(src.name)} (${t("tools.fill-form.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });
  const set = (name: string, v: string | boolean) => setValues((old) => ({ ...old, [name]: v }));

  return (
    <ToolLayout id="fill-form">
      <PdfPicker onPick={([s]) => void pick(s)} />
      {src && fields && !fields.length ? <Banner tone="info">{t("tools.fill-form.none")}</Banner> : null}
      {src && fields?.length ? (
        <form
          className="tool-options"
          onSubmit={(e) => {
            e.preventDefault();
            void fill();
          }}
        >
          {fields.map((f) =>
            f.kind === "checkbox" ? (
              <Checkbox key={f.name} label={f.name} checked={values[f.name] === true} onChange={(v) => set(f.name, v)} />
            ) : f.kind === "dropdown" || f.kind === "radio" ? (
              <SelectField
                key={f.name}
                label={f.name}
                value={String(values[f.name] ?? "")}
                onChange={(e) => set(f.name, e.target.value)}
                options={[{ value: "", label: "—" }, ...(f.options ?? []).map((o) => ({ value: o, label: o }))]}
              />
            ) : (
              <TextField key={f.name} label={f.name} value={String(values[f.name] ?? "")} onChange={(e) => set(f.name, e.target.value)} />
            ),
          )}
          <Checkbox label={t("tools.fill-form.flatten")} description={t("tools.fill-form.flattenHint")} checked={flatten} onChange={setFlatten} />
          <div className="tool-actions">
            <Button type="submit" variant="primary" icon="form" loading={busy}>
              {t("tools.fill-form.run")}
            </Button>
          </div>
        </form>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("fill-form", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------------ copy the text
export function ExtractTextTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { run, error, soon } = useToolRunner();

  const pick = (s: PdfSource | undefined) =>
    run(async () => {
      setSrc(s ?? null);
      setText(null);
      if (!s) return;
      const { pages, hasText } = await pdfText(s.bytes);
      setText(hasText ? pages.map((p) => (pages.length > 1 ? `— ${t("search.page", { page: p.page })} —\n${p.text.trim()}` : p.text.trim())).join("\n\n") : "");
    });
  const copy = async () => {
    await navigator.clipboard?.writeText(text ?? "");
    setCopied(true);
  };

  return (
    <ToolLayout id="extract-text">
      <p className="field-note">{t("tools.common.textLayerOnly")}</p>
      <PdfPicker onPick={([s]) => void pick(s)} />
      {src && text === "" ? <Banner tone="info">{t("tools.common.noTextLayer")}</Banner> : null}
      {src && text ? (
        <section className="tool-result" aria-label={t("tools.common.result")}>
          <TextAreaField label={t("tools.common.result")} value={text} readOnly rows={16} />
          <div className="tool-actions">
            <Button variant="primary" icon="copy" onClick={() => void copy()}>
              {copied ? t("act.copied") : t("act.copy")}
            </Button>
            <Button variant="secondary" icon="download" onClick={() => downloadBytes(new TextEncoder().encode(text), `${baseName(src.name)}.txt`, "text/plain;charset=utf-8")}>
              {t("tools.extract-text.download")}
            </Button>
          </div>
        </section>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("extract-text", "title"))} />
    </ToolLayout>
  );
}

// --------------------------------------------------------------------------- table → Excel
export function TableToExcelTool() {
  const { t } = useI18n();
  const [src, setSrc] = useState<PdfSource | null>(null);
  const [noText, setNoText] = useState(false);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error, soon } = useToolRunner();
  const convert = () =>
    run(async () => {
      if (!src) return;
      const { hasText } = await pdfText(src.bytes);
      setNoText(!hasText);
      if (!hasText) return;
      const bytes = await (await pdfLib()).pdfToXlsx(src.bytes);
      setOut([{ name: `${baseName(src.name)}.xlsx`, bytes, mime: XLSX }]);
    });
  return (
    <ToolLayout id="table-to-excel">
      <p className="field-note">{t("tools.common.textLayerOnly")}</p>
      <PdfPicker onPick={([s]) => (setSrc(s ?? null), setOut(null), setNoText(false))} />
      {src ? (
        <div className="tool-actions">
          <Button variant="primary" icon="table" loading={busy} onClick={() => void convert()}>
            {t("act.convert")}
          </Button>
        </div>
      ) : null}
      {noText ? <Banner tone="info">{t("tools.common.noTextLayer")}</Banner> : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("table-to-excel", "title"))} />
      {out ? <ToolResult outputs={out} /> : null}
    </ToolLayout>
  );
}

// -------------------------------------------------------------------------------- passport
export function PassportTool() {
  const { t } = useI18n();
  const [mrz, setMrz] = useState("");
  const [result, setResult] = useState<MrzResult | null | undefined>(undefined);
  const { run, busy, error, soon } = useToolRunner();

  const fromPdf = (s: PdfSource | undefined) =>
    run(async () => {
      if (!s) return;
      const core = await import("@freedomscan/core");
      const { pages } = await pdfText(s.bytes);
      setResult(core.findMrz(pages.map((p) => wordsToOcrPage(p.page, p.text, p.words))));
    });
  const fromText = () =>
    run(async () => {
      const core = await import("@freedomscan/core");
      setResult(core.parseMrz(mrz));
    });

  const rows: [string, string | null | undefined][] = result
    ? [
        [t("tools.passport.surname"), result.surname],
        [t("tools.passport.givenNames"), result.givenNames],
        [t("tools.passport.number"), result.documentNumber],
        [t("tools.passport.nationality"), result.nationality],
        [t("tools.passport.birthDate"), result.birthDate],
        [t("tools.passport.sex"), result.sex],
        [t("tools.passport.expiryDate"), result.expiryDate],
        [t("tools.passport.issuer"), result.issuingCountry],
      ]
    : [];

  return (
    <ToolLayout id="passport">
      <p className="field-note">{t("tools.passport.intro")}</p>
      <PdfPicker onPick={([s]) => void fromPdf(s)} />
      <form
        className="tool-options"
        onSubmit={(e) => {
          e.preventDefault();
          void fromText();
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
          <Button type="submit" variant="primary" icon="passport" disabled={!mrz.trim()} loading={busy}>
            {t("tools.passport.read")}
          </Button>
        </div>
      </form>
      {result === null ? <Banner tone="warning">{t("tools.passport.notFound")}</Banner> : null}
      {result ? (
        <section className="tool-result" aria-label={t("tools.common.result")}>
          <h2 className="section-header__title">{t("tools.common.result")}</h2>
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
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk("passport", "title"))} />
    </ToolLayout>
  );
}

// ------------------------------------------------------------------------- AI translation
type TranslateId = Extract<ToolId, "translate-photo" | "translate-document">;

function TranslateTool({ id }: { id: TranslateId }) {
  const { t, locale } = useI18n();
  const account = useAccount();
  const { data } = useServices();
  const [docId, setDocId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<Locale>(locale);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [consent, setConsent] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; documentId?: string; pagesUsed: number } | null>(null);
  const { run, busy, error, soon } = useToolRunner();

  if (!account) {
    return (
      <ToolLayout id={id}>
        <AccountRequired feature={t(tk(id, "title"))} />
      </ToolLayout>
    );
  }

  /** The AI works on library documents, so a file from this device is saved to the library first. */
  const saveFile = (file: File, label: string) =>
    run(async () => {
      setAnswer(null);
      const input = await prepareDocument(file, { locale, folders: await data.listFolders() });
      const doc = await data.createDocument({ ...input, source: { kind: "upload", originalFileName: file.name } });
      setDocId(doc.id);
      setName(label);
    });
  const pickPdf = (s: PdfSource | undefined) => {
    if (!s) return;
    setAnswer(null);
    if (s.documentId) {
      setDocId(s.documentId);
      setName(s.name);
    } else void saveFile(new File([s.bytes as BlobPart], `${s.name}.pdf`, { type: "application/pdf" }), s.name);
  };
  const translate = () =>
    run(async () => {
      if (!docId) return;
      const scope = { kind: "document" as const, id: docId };
      const estimate = await account.api.call("POST /v1/ai/estimate", { body: { task: "translate", scope, targetLanguage: target } });
      if (estimate.needsSensitiveConsent && !consent) {
        setNeedsConsent(true);
        return;
      }
      const res = await account.api.call("POST /v1/ai/tasks", {
        body: { task: "translate", scope, targetLanguage: target, saveAsDocument: id === "translate-document", ...(consent ? { consentSensitive: true } : {}) },
      });
      setAnswer(res);
    });

  return (
    <ToolLayout id={id}>
      {id === "translate-photo" ? (
        <FileDrop accept="image/jpeg,image/png,image/webp,image/heic" onFiles={([f]) => f && void saveFile(f, f.name)} label={t("tools.translate.dropPhoto")} />
      ) : (
        <PdfPicker onPick={([s]) => pickPdf(s)} />
      )}
      {docId ? (
        <div className="tool-options">
          <p className="tool-source__name">{name}</p>
          <SelectField
            label={t("tools.translate.target")}
            value={target}
            onChange={(e) => setTarget(e.target.value as Locale)}
            options={LOCALES.map((l) => ({ value: l, label: localeEndonym(l) }))}
          />
          {needsConsent ? <Checkbox label={t("doc.askSensitiveYes")} description={t("doc.askSensitive")} checked={consent} onChange={setConsent} /> : null}
          <div className="tool-actions">
            <Button variant="primary" icon="translate" loading={busy} disabled={needsConsent && !consent} onClick={() => void translate()}>
              {t("tools.translate.run")}
            </Button>
          </div>
        </div>
      ) : null}
      <ToolStatus soon={soon} error={error} feature={t(tk(id, "title"))} />
      {answer ? (
        <section className="tool-result" aria-label={t("tools.common.result")}>
          <TextAreaField label={t("tools.common.result")} value={answer.text} readOnly rows={14} />
          <p className="field-note">
            {t("ai.disclaimer")} · {t("ai.pagesUsed", { count: answer.pagesUsed })}
          </p>
          {answer.documentId ? (
            <Link className="text-link" to={paths.doc(answer.documentId)}>
              {t("tools.translate.openSaved")}
            </Link>
          ) : null}
        </section>
      ) : null}
    </ToolLayout>
  );
}

export const TranslatePhotoTool = () => <TranslateTool id="translate-photo" />;
export const TranslateDocumentTool = () => <TranslateTool id="translate-document" />;
