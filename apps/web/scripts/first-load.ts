import { gzipSync } from "node:zlib";
import type { Plugin, Rolldown } from "vite";

/** Pages somebody may come in by, and what each of them may weigh as it is sent (gzip), with the script and the texts it takes to show it. */
export const VISITS = [
  { what: "every visit", limit: 190, pages: [] },
  { what: "the first one, up to the welcome", limit: 250, pages: ["/onboarding/WelcomeScreen.tsx", "/locales/zh-Hant/index.ts", "/catalogs/zh-Hant.ts"] },
  { what: "the home page", limit: 255, pages: ["/home/HomeScreen.tsx", "/locales/zh-Hant/index.ts", "/catalogs/zh-Hant.ts"] },
];

/** Large, and needed later or never: reading and comparing papers, drawing and writing PDFs, the search in five scripts, the samples. (Not the address of a file, `?url`, nor what tells the PDF library where its files are.) */
const LATER = /\/(?:pdfjs-dist|zxing-wasm|katex)\/(?!.*\?url$)|\/packages\/(?:core|imaging|ocr|ocr-web|regions|studio|translate|vision)\/|\/packages\/pdf\/src\/(?!setup|pdfjs|errors|util\/|adapters\/left-out)|\/src\/features\/(?:compare|tools|search)\/|\/src\/data\/seed/;

type Chunk = Pick<Rolldown.OutputChunk, "type" | "fileName" | "code" | "imports" | "moduleIds" | "isEntry"> & { viteMetadata?: { importedCss: Set<string> } | undefined };
type File = Chunk | Pick<Rolldown.OutputAsset, "type" | "fileName" | "source">;

/** What a visit loads before it shows something: the start, the pages, and all they import. */
export function visit(bundle: Record<string, File>, pages: string[]): { kb: number; later: string[] } {
  const chunks = Object.values(bundle).filter((f): f is Chunk => f.type === "chunk");
  const roots = [chunks.find((c) => c.isEntry), ...pages.map((page) => chunks.find((c) => c.moduleIds.some((id) => id.endsWith(page))))];
  const missing = [undefined, ...pages].filter((_, i) => !roots[i]);
  if (missing.length) throw new Error(`Not in this build: ${missing.map((m) => m ?? "the start").join(", ")} (renamed? see scripts/first-load.ts)`);
  const names = new Set<string>();
  const take = (name: string) => {
    const file = bundle[name];
    if (!file || names.has(name)) return;
    names.add(name);
    if (file.type === "chunk") [...file.imports, ...(file.viteMetadata?.importedCss ?? [])].forEach(take);
  };
  for (const root of roots) take(root!.fileName);
  let bytes = 0;
  const later: string[] = [];
  for (const name of names) {
    const file = bundle[name]!;
    bytes += gzipSync(file.type === "chunk" ? file.code : file.source, { level: 9 }).length;
    if (file.type === "chunk") later.push(...file.moduleIds.filter((id) => LATER.test(id)));
  }
  return { kb: bytes / 1024, later };
}

/** Says after every build what a visit loads, and stops one that lets it grow. */
export function firstLoad(): Plugin {
  return {
    name: "freedomscan-first-load",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        for (const { what, limit, pages } of VISITS) {
          const { kb, later } = visit(bundle as Record<string, File>, pages);
          if (later.length) this.error(`${what} loads what is needed later: ${later.slice(0, 5).join(", ")}. Reach it by import() where it is used.`);
          if (kb > limit) this.error(`${what} loads ${kb.toFixed(1)} KB, more than ${limit}. Find what can wait (import() where it is used), or raise the limit in scripts/first-load.ts and say why.`);
          this.info(`${what}: ${kb.toFixed(1)} KB (at most ${limit})`);
        }
      },
    },
  };
}
