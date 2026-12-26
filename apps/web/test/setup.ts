import "fake-indexeddb/auto";
import { afterEach } from "vitest";
import { cleanup, configure } from "@testing-library/react";
import { loadCatalog } from "@freedomscan/i18n/core";

// Screens are loaded when they are first opened: on a busy computer that takes longer than the usual second.
configure({ asyncUtilTimeout: 10_000 });

// The app loads shared catalogs before its first render (see loadAppMessages); tests render in English.
await loadCatalog("en");

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// happy-dom leaves out a few browser APIs the app touches; inert stand-ins are enough for tests.
const g = globalThis as Record<string, unknown>;
if (!g.IntersectionObserver) {
  g.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
}
if (!g.ResizeObserver) {
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
