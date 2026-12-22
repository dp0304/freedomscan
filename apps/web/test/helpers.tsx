import { render } from "@testing-library/react";
import { editionOf } from "@freedomscan/schema";
import { App } from "../src/app/App.tsx";
import type { AppConfig } from "../src/app/config.ts";
import type { Prefs } from "../src/app/prefs.ts";
import { MemoryStore } from "../src/data/store.ts";
import { enMessages } from "../src/i18n/messages.ts";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";

export const localConfig: AppConfig = { apiBaseUrl: null, region: "intl-us", edition: editionOf("intl-us") };

/** Renders the whole app in local mode (in-memory store, English) at `path`. */
export function renderApp(path: string, opts: { prefs?: Partial<Prefs>; store?: MemoryStore } = {}) {
  const store = opts.store ?? new MemoryStore();
  const utils = render(
    <App
      initialEntries={[path]}
      config={localConfig}
      locale="en"
      messages={enMessages}
      store={store}
      initialPrefs={{ onboarded: true, ...opts.prefs }}
    />,
  );
  return { ...utils, store };
}

/** A small, valid text PDF. */
export function samplePdf(lines: string[] = ["Hello"], pages = 1): Uint8Array {
  return buildMiniPdf(Array.from({ length: pages }, () => ({ lines: lines.map((text) => ({ text })) }))).bytes;
}

export function pdfFile(name: string, bytes = samplePdf()): File {
  return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: "application/pdf" });
}
