import type { ServerConfig } from "../config.ts";
import { createAiLib, type AiLib } from "./ai.ts";
import { createCoreLib, type CoreLib } from "./core.ts";
import { createI18nLib, type I18nLib } from "./i18n.ts";
import { createMcpLib, type McpLib } from "./mcp.ts";
import { createPdfLib, type PdfLib } from "./pdf.ts";
import { createRegionsLib, type RegionsLib } from "./regions.ts";
import { createSyncLib, type SyncLib } from "./sync.ts";

/** All library integration points, overridable per test (`createApp({ libs: { pdf: fakePdf } })`). */
export interface Libs {
  core: CoreLib;
  pdf: PdfLib;
  regions: RegionsLib;
  i18n: I18nLib;
  sync: SyncLib;
  ai: AiLib;
  mcp: McpLib;
}

export function createLibs(config: ServerConfig, overrides: Partial<Libs> = {}): Libs {
  const regions = overrides.regions ?? createRegionsLib();
  return {
    core: overrides.core ?? createCoreLib(),
    pdf: overrides.pdf ?? createPdfLib(config.pdfFontFiles),
    regions,
    i18n: overrides.i18n ?? createI18nLib(),
    sync: overrides.sync ?? createSyncLib(),
    ai: overrides.ai ?? createAiLib(config, regions.policy(config.region)),
    mcp: overrides.mcp ?? createMcpLib(),
  };
}

export { LibraryUnavailable, isNotImplemented } from "./adapt.ts";
