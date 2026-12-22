import { lazy, Suspense, type ComponentType } from "react";
import { Link, Navigate, Route, Routes, useParams } from "react-router";
import { Icon } from "@freedomscan/ui";
import { paths, TOOL_SECTIONS, toolInfo, TOOLS, type ToolId } from "../../app/paths.ts";
import { PageHeader } from "../../components/PageHeader.tsx";
import { Loading } from "../../components/states.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { ComingSoonTool } from "./ComingSoonTool.tsx";
import { tk } from "./common.tsx";

const pick = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const pdfTools = () => import("./pdfTools.tsx");
const markTools = () => import("./markTools.tsx");
const idTools = () => import("./idTools.tsx");
const examTools = () => import("./examTools.tsx");
const officeTools = () => import("./officeTools.tsx");
const textTools = () => import("./textTools.tsx");
const studyTools = () => import("./studyTools.tsx");

const TOOL_COMPONENTS: Partial<Record<ToolId, ComponentType>> = {
  merge: pick(pdfTools, "MergeTool"),
  split: pick(pdfTools, "SplitTool"),
  compress: pick(pdfTools, "CompressTool"),
  "images-to-pdf": pick(pdfTools, "ImagesToPdfTool"),
  "pdf-to-images": pick(pdfTools, "PdfToImagesTool"),
  watermark: pick(pdfTools, "WatermarkTool"),
  pages: pick(pdfTools, "PagesTool"),
  sign: pick(markTools, "SignTool"),
  redact: pick(markTools, "RedactTool"),
  "id-card": pick(idTools, "IdCardTool"),
  "id-photo": pick(idTools, "IdPhotoTool"),
  "exam-clean": pick(examTools, "ExamCleanTool"),
  "pdf-to-word": pick(officeTools, "PdfToWordTool"),
  "pdf-to-excel": pick(officeTools, "PdfToExcelTool"),
  "pdf-to-ppt": pick(officeTools, "PdfToPptTool"),
  protect: pick(officeTools, "ProtectTool"),
  "fill-form": pick(textTools, "FillFormTool"),
  "extract-text": pick(textTools, "ExtractTextTool"),
  "table-to-excel": pick(textTools, "TableToExcelTool"),
  passport: pick(textTools, "PassportTool"),
  "translate-photo": pick(textTools, "TranslatePhotoTool"),
  "translate-document": pick(textTools, "TranslateDocumentTool"),
  "book-scan": pick(studyTools, "BookScanTool"),
  "mistake-book": pick(studyTools, "MistakeBookTool"),
};

/** Tools page (§13.6). */
export function ToolsHub() {
  const { t } = useI18n();
  return (
    <div className="page">
      <PageHeader title={t("nav.tools")} subtitle={t("tools.hub.subtitle")} />
      {TOOL_SECTIONS.map((section) => (
        <section key={section} className="tool-section" aria-labelledby={`tools-${section}`}>
          <h2 id={`tools-${section}`} className="section-header__title">
            {t(`tools.section.${section}` as MessageKey)}
          </h2>
          <ul className="tool-grid">
            {TOOLS.filter((tool) => tool.section === section).map((tool) => (
              <li key={tool.id}>
                <Link to={"href" in tool && tool.href ? tool.href : paths.tool(tool.id)} className="tool-card">
                  <span className="tool-card__icon" aria-hidden="true">
                    <Icon name={tool.icon} size={24} />
                  </span>
                  <span className="tool-card__text">
                    <span className="tool-card__title">{t(tk(tool.id, "title"))}</span>
                    <span className="tool-card__desc">{t(tk(tool.id, "desc"))}</span>
                  </span>
                  {!tool.ready ? <span className="tool-card__soon">{t("tools.hub.soon")}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ToolPage() {
  const { toolId = "" } = useParams();
  const info = toolInfo(toolId);
  if (!info) return <Navigate to={paths.tools} replace />;
  if (info.href) return <Navigate to={info.href} replace />;
  const Component = TOOL_COMPONENTS[info.id];
  if (!info.ready || !Component) return <ComingSoonTool id={info.id} />;
  return (
    <Suspense fallback={<Loading />}>
      <Component />
    </Suspense>
  );
}

export default function ToolsRoot() {
  return (
    <Routes>
      <Route index element={<ToolsHub />} />
      <Route path=":toolId" element={<ToolPage />} />
    </Routes>
  );
}
