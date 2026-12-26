/** What `readerFiles()` of `@freedomscan/ocr-web/vite` puts into the build. */
declare module "virtual:freedomscan-reader" {
  /** null: this build was made without the networks (`pnpm --filter @freedomscan/ocr models`). */
  const files: import("./store.ts").ReaderFiles | null;
  export default files;
}
declare module "virtual:freedomscan-scripts" {
  /** Those that lie in `packages/ocr/models/scripts`; null: none. */
  const files: import("./scripts.ts").ScriptFiles | null;
  export default files;
}
declare module "virtual:freedomscan-writing" {
  const files: import("./store.ts").WritingFiles | null;
  export default files;
}
declare module "virtual:freedomscan-formula" {
  const files: import("./store.ts").FormulaFiles | null;
  export default files;
}
/** What `tongueFiles()` puts into the build. */
declare module "virtual:freedomscan-tongues" {
  /** null: this build was made without a language pack (`pnpm --filter @freedomscan/translate models`). */
  const files: import("./packs.ts").PackFiles | null;
  export default files;
}
