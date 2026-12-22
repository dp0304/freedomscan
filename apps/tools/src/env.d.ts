/// <reference types="astro/client" />

// Vite asset URL imports (e.g. the pdf.js worker): `import url from "x?url"`.
declare module "*?url" {
  const src: string;
  export default src;
}

// @freedomscan/pdf (consumed as TypeScript source) imports the untyped pdf.js worker; its own
// src/types/modules.d.ts declares it, but that file isn't part of this program, so mirror it here.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs";
