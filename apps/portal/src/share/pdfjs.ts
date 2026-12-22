/**
 * pdf.js, loaded only when an unlocked share is shown. The *legacy* build is used on purpose:
 * the modern build relies on very new JS (Map#getOrInsertComputed, Uint8Array.fromBase64) that
 * older phones and in-app browsers (e.g. WeChat) don't have.
 */
type PdfjsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let loading: Promise<PdfjsModule> | null = null;

export function loadPdfjs(): Promise<PdfjsModule> {
  loading ??= Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")])
    .then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}

/** Self-hosted support files (emitted by vite.config.ts) — never a third-party CDN. */
export function pdfjsAssetUrls() {
  const base = `${import.meta.env.BASE_URL}pdfjs/`;
  return {
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  };
}
