import type { ServerConfig } from "../config.ts";
import type { Logger } from "../util/logger.ts";
import { createAiLib, type AiLib } from "./ai.ts";
import { createCoreLib, type CoreLib } from "./core.ts";
import { createI18nLib, type I18nLib } from "./i18n.ts";
import { createMcpLib, type McpLib } from "./mcp.ts";
import { findFonts, type PdfFonts } from "./fonts.ts";
import { createPdfLib, type PdfLib } from "./pdf.ts";
import { createRegionsLib, type RegionsLib } from "./regions.ts";
import { createSyncLib, type SyncLib } from "./sync.ts";

/** What the server uses of the shared libraries, overridable per test (`createDeps(config, { libs: { pdf: fakePdf } })`). */
export interface Libs {
  core: CoreLib;
  pdf: PdfLib;
  regions: RegionsLib;
  i18n: I18nLib;
  sync: SyncLib;
  ai: AiLib;
  mcp: McpLib;
}

export function createLibs(config: ServerConfig, log: Logger, overrides: Partial<Libs> = {}): Libs {
  const regions = overrides.regions ?? createRegionsLib();
  const warn = (msg: string, fields?: Record<string, unknown>) => log.warn(msg, fields);
  const fonts = (): PdfFonts => {
    const found = findFonts(config.pdfFontFiles, config.edition === "cn" ? "zh-Hans" : "zh-Hant", warn);
    const chinese = found.chinese();
    if (chinese) log.info("font for Chinese text in PDFs", { font: chinese.name, file: chinese.file });
    else log.warn("no font for Chinese text in PDFs: notes on shared pages, forms and pages written by an AI are refused in Chinese. Install one (Debian and Ubuntu: fonts-noto-cjk) or name it in PDF_FONT_FILES.");
    return found;
  };
  return {
    core: overrides.core ?? createCoreLib(),
    pdf: overrides.pdf ?? createPdfLib(fonts(), warn),
    regions,
    i18n: overrides.i18n ?? createI18nLib(),
    sync: overrides.sync ?? createSyncLib({ ownNetwork: config.selfHosted }),
    ai: overrides.ai ?? createAiLib(config, regions.policy(config.region)),
    mcp: overrides.mcp ?? createMcpLib(),
  };
}
