/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Freedomscan API for this region, e.g. `https://api.freedomscan.app`. Unset → demo mode. */
  readonly VITE_API_BASE_URL?: string;
  /** `intl-us` (default) | `intl-eu` | `cn`. One deployment serves one region. */
  readonly VITE_REGION?: string;
  /** Main site for the "Organize your own documents" CTA and the footer link. */
  readonly VITE_SITE_URL?: string;
  /** CN edition: ICP filing number shown in the footer (§9.4), e.g. `京ICP备00000000号`. */
  readonly VITE_ICP_NUMBER?: string;
  /** Privacy policy URL (defaults to `<site>/privacy`). */
  readonly VITE_PRIVACY_URL?: string;
  /** `true` → `?demo=1` is ignored when an API is configured. */
  readonly VITE_DISABLE_DEMO?: string;
}

/** Untyped pdf.js entry imported by @freedomscan/pdf's main-thread fallback (type-checked via its source). */
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs";
