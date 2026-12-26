import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router";
import { Icon } from "@freedomscan/ui";
import { paths, tk, TOOL_SECTIONS, toolInfo, toolPath, TOOLS, type ToolId, type ToolInfo, type ToolSection } from "../../app/paths.ts";
import { ArtIcon, Scene } from "../../components/Art.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { Loading } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { findTools } from "./find.ts";
import { sceneFit } from "./sceneFit.ts";

const pick = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const pdfTools = () => import("./pdfTools.tsx");
const markTools = () => import("./markTools.tsx");
const idTools = () => import("./idTools.tsx");
const examTools = () => import("./examTools.tsx");
const officeTools = () => import("./officeTools.tsx");
const textTools = () => import("./textTools.tsx");
const studyTools = () => import("./studyTools.tsx");
const mistakeTool = () => import("./mistakeTool.tsx");
const copyTools = () => import("./copyTools.tsx");
const formTools = () => import("./formTools.tsx");
const translateTools = () => import("./translateTools.tsx");
const financeTools = () => import("./financeTools.tsx");
const formulaTool = () => import("./formulaTool.tsx");
const eraseTool = () => import("./eraseTool.tsx");
const tamperTool = () => import("./tamperTool.tsx");
const countTool = () => import("./countTool.tsx");
const collageTool = () => import("./collageTool.tsx");
const compareTool = () => import("../compare/CompareTool.tsx");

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
  "id-card": pick(copyTools, "IdCopyTool"),
  customs: pick(copyTools, "CustomsTool"),
  "id-photo": pick(idTools, "IdPhotoTool"),
  "exam-clean": pick(examTools, "ExamCleanTool"),
  "pdf-to-word": pick(officeTools, "PdfToWordTool"),
  "pdf-to-excel": pick(officeTools, "PdfToExcelTool"),
  "pdf-to-ppt": pick(officeTools, "PdfToPptTool"),
  protect: pick(officeTools, "ProtectTool"),
  "fill-form": pick(formTools, "FillFormTool"),
  erase: pick(eraseTool, "EraseTool"),
  tamper: pick(tamperTool, "TamperTool"),
  count: pick(countTool, "CountTool"),
  collage: pick(collageTool, "CollageTool"),
  compare: pick(compareTool, "CompareTool"),
  "extract-text": pick(textTools, "ExtractTextTool"),
  "table-to-excel": pick(textTools, "TableToExcelTool"),
  passport: pick(textTools, "PassportTool"),
  "translate-photo": pick(translateTools, "TranslatePhotoTool"),
  "translate-document": pick(translateTools, "TranslateDocumentTool"),
  "invoice-to-excel": pick(financeTools, "InvoiceToExcelTool"),
  "statement-to-excel": pick(financeTools, "StatementToExcelTool"),
  formula: pick(formulaTool, "FormulaTool"),
  "book-scan": pick(studyTools, "BookScanTool"),
  "mistake-book": pick(mistakeTool, "MistakeBookTool"),
};

/**
 * The hub as a bento: each section leads with pictures of what comes out, on a four-column grid. `wide` cards take
 * two columns, everything else is a line with the tool's icon.
 */
const HUB: Record<ToolSection, readonly { id: ToolId; wide?: boolean }[]> = {
  pdf: [{ id: "pdf-to-word" }, { id: "compress" }, { id: "merge" }, { id: "sign" }, { id: "compare", wide: true }, { id: "images-to-pdf" }, { id: "pdf-to-excel" }],
  picture: [{ id: "erase" }, { id: "collage" }, { id: "count" }, { id: "tamper" }],
  recognize: [{ id: "extract-text" }, { id: "table-to-excel" }, { id: "translate-photo" }, { id: "translate-document" }, { id: "invoice-to-excel", wide: true }, { id: "statement-to-excel" }, { id: "formula" }],
  study: [{ id: "exam-clean", wide: true }, { id: "mistake-book" }, { id: "book-scan" }],
  ids: [{ id: "id-card" }, { id: "passport" }, { id: "customs" }, { id: "id-photo" }],
  send: [{ id: "packets", wide: true }, { id: "inbox-links" }, { id: "share-links" }],
};

const ALL: readonly ToolInfo[] = TOOLS;
/** These begin with photos, not with a document. */
const PHOTOS_ONLY: ReadonlySet<ToolId> = new Set(["images-to-pdf", "count", "book-scan", "id-card", "id-photo", "customs"]);
const takesDocument = (tool: ToolInfo) => !tool.href && !PHOTOS_ONLY.has(tool.id);

function SceneCard({ tool, wide = false }: { tool: ToolInfo; wide?: boolean }) {
  const { t } = useI18n();
  const fit = sceneFit(tool.scene);
  return (
    <Link to={toolPath(tool.id)} className={`scene-card${wide ? " scene-card--wide" : ""}`} data-hue={tool.hue}>
      <span className="scene-card__title">{t(tk(tool.id, "title"))}</span>
      <span className="scene-card__desc">{t(tk(tool.id, "desc"))}</span>
      <Scene name={tool.scene} className={`scene-card__art${fit.cut ? " scene-card__art--cut" : ""}`} style={fit.style} />
    </Link>
  );
}

function ToolLine({ tool, docId }: { tool: ToolInfo; docId?: string | undefined }) {
  const { t } = useI18n();
  return (
    <Link to={toolPath(tool.id, docId)} className="tool-line">
      <ArtIcon name={tool.art} size={40} />
      <span className="tool-line__text">
        <span className="tool-line__title">{t(tk(tool.id, "title"))}</span>
        <span className="tool-line__desc">{t(tk(tool.id, "desc"))}</span>
      </span>
    </Link>
  );
}

const sectionId = (section: ToolSection) => `tools-${section}`;

/** Which section somebody is looking at while the page moves, and whether the bar has left its place at the top. */
function useSectionInView(bar: RefObject<HTMLElement | null>, sections: readonly ToolSection[]) {
  const [state, setState] = useState<{ section: ToolSection; stuck: boolean }>({ section: TOOL_SECTIONS[0]!, stuck: false });
  /** The one that was asked for, until somebody moves the page by hand: the last ones are too short to reach the top. */
  const asked = useRef<ToolSection | null>(null);
  useEffect(() => {
    const scroller = bar.current?.closest(".shell__main");
    if (!scroller) return;
    const byHand = () => {
      asked.current = null;
    };
    const look = () => {
      const top = scroller.getBoundingClientRect().top;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      const seen = sections.filter((s) => (document.getElementById(sectionId(s))?.getBoundingClientRect().top ?? Infinity) - top < 160);
      const section = asked.current ?? (atEnd && scroller.scrollTop > 0 ? sections : seen).at(-1) ?? TOOL_SECTIONS[0]!;
      const stuck = (bar.current?.getBoundingClientRect().top ?? 0) - top <= 0;
      setState((old) => (old.section === section && old.stuck === stuck ? old : { section, stuck }));
    };
    const hands = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    scroller.addEventListener("scroll", look, { passive: true });
    for (const type of hands) scroller.addEventListener(type, byHand, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", look);
      for (const type of hands) scroller.removeEventListener(type, byHand);
    };
  }, [bar, sections]);
  const ask = (section: ToolSection) => {
    asked.current = section;
    setState((old) => ({ ...old, section }));
  };
  return { ...state, ask };
}

/**
 * Tools page (§13.6): find one by a word, go to a section, or look through what comes out of them. With `?doc=<id>`
 * it is the choice of a tool for that document.
 */
export function ToolsHub() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const asked = useSearchParams()[0].get("doc") ?? undefined;
  const doc = useData(async (ds) => (asked ? ds.getDocument(asked) : undefined), [asked]);
  /** A document that is gone leaves the page as it always is. */
  const docId = asked && !doc.error ? asked : undefined;
  const [query, setQuery] = useState("");
  const found = useMemo(() => findTools(query, t).filter((tool) => !docId || takesDocument(tool)), [query, t, docId]);
  const sections = useMemo(() => (docId ? TOOL_SECTIONS.filter((s) => ALL.some((tool) => tool.section === s && takesDocument(tool))) : TOOL_SECTIONS), [docId]);
  const searching = query.trim() !== "";
  const bar = useRef<HTMLDivElement>(null);
  const { section: inView, stuck, ask } = useSectionInView(bar, sections);

  const goTo = (section: ToolSection) => {
    // The sections come back with this; only then there is something to go to.
    flushSync(() => setQuery(""));
    ask(section);
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(sectionId(section))?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  };

  return (
    <div className="page page--tools">
      <PageHeader
        title={t("nav.tools")}
        subtitle={
          docId ? (
            <span className="tools-for">
              <span>{doc.data ? t("tools.hub.forDoc", { title: doc.data.title }) : "\u00a0"}</span>
              <Link className="text-link" to={paths.tools}>
                {t("tools.hub.all")}
              </Link>
            </span>
          ) : (
            t("tools.hub.subtitle")
          )
        }
      />
      <div className={`tools-bar${stuck ? " tools-bar--stuck" : ""}`} ref={bar}>
        <nav className="tools-bar__sections" aria-label={t("tools.hub.sections")}>
          {sections.map((section) => {
            const on = !searching && section === inView;
            return (
              <button key={section} type="button" className={`tools-bar__section${on ? " tools-bar__section--on" : ""}`} aria-current={on || undefined} onClick={() => goTo(section)}>
                {t(`tools.section.${section}` as MessageKey)}
              </button>
            );
          })}
        </nav>
        <label className="tools-find">
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label={t("tools.hub.find")}
            placeholder={t("tools.hub.find")}
            value={query}
            autoComplete="off"
            enterKeyHint="go"
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              // Enter also ends the writing of a Chinese word: that one is not for us.
              if (e.key === "Enter" && !e.nativeEvent.isComposing && found[0]) navigate(toolPath(found[0].id, docId));
            }}
          />
        </label>
      </div>

      {searching ? (
        found.length ? (
          <ul className="tool-lines tool-lines--found">
            {found.map((tool) => (
              <li key={tool.id}>
                <ToolLine tool={tool} docId={docId} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="tools-none" role="status">
            {t("tools.hub.none", { q: query.trim() })}
          </p>
        )
      ) : (
        sections.map((section) => {
          // For a document it is a choice, not a shop window: short lines, and only what can take it.
          const cards = docId ? [] : HUB[section].flatMap(({ id, wide }) => ALL.filter((tool) => tool.id === id).map((tool) => ({ tool, wide })));
          const lines = ALL.filter((tool) => tool.section === section && !cards.some((c) => c.tool.id === tool.id) && (!docId || takesDocument(tool)));
          return (
            <section key={section} className="tool-section" id={sectionId(section)} aria-labelledby={`${sectionId(section)}-title`}>
              <h2 id={`${sectionId(section)}-title`} className="tool-section__title">
                {t(`tools.section.${section}` as MessageKey)}
              </h2>
              {cards.length ? (
                <ul className="bento">
                  {cards.map(({ tool, wide }) => (
                    <li key={tool.id} className={wide ? "bento__wide" : undefined}>
                      <SceneCard tool={tool} wide={Boolean(wide)} />
                    </li>
                  ))}
                </ul>
              ) : null}
              {lines.length ? (
                <ul className="tool-lines">
                  {lines.map((tool) => (
                    <li key={tool.id}>
                      <ToolLine tool={tool} docId={docId} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })
      )}
    </div>
  );
}

function ToolPage() {
  const { toolId = "" } = useParams();
  const info = toolInfo(toolId);
  if (!info) return <Navigate to={paths.tools} replace />;
  if (info.href) return <Navigate to={info.href} replace />;
  const Component = TOOL_COMPONENTS[info.id];
  if (!Component) return <Navigate to={paths.tools} replace />;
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
