# Freedomscan web app (`@freedomscan/web`)

The browser app: library, viewer, search, upload, tools, packets, links and settings
(§7, §8, §12–13 of the product design). React 19 + react-router, built with Vite. Works **without an
account** — documents then live in this browser's IndexedDB — and against a Freedomscan server when
signed in.

```sh
pnpm --filter @freedomscan/web dev        # http://localhost:5173
pnpm --filter @freedomscan/web build      # dist/ (static files + sw.js)
pnpm --filter @freedomscan/web typecheck
pnpm --filter @freedomscan/web test       # Vitest + happy-dom + Testing Library
```

## Configuration

| Variable | Meaning |
| --- | --- |
| `VITE_API_BASE_URL` | Default Freedomscan server. Unset = local mode only until the user sets a server in Settings › Account (stored in `localStorage["fs.server"]`). |
| `VITE_REGION` | `intl-us` (default), `intl-eu` or `cn`. `cn` is the CN edition: consent dialog first, and no "your own drive" option on the web (Baidu Netdisk needs a server proxy). |

Fonts for PDF text in non-Latin scripts (watermarks, text → PDF) are not bundled. Put TTF/OTF files
in `public/fonts/` as `<language>.ttf` (`zh-Hant.ttf`, `zh-Hans.ttf`, `ja.ttf`, `ko.ttf`) or
`default.ttf`; without one those tools say a font is needed.

## How it fits together

- `src/data/` — one `DataSource` interface, two implementations: `LocalDataSource` (IndexedDB; sample
  documents on first run; trash with 30-day purge; versions; local search) and `ApiDataSource`
  (the typed `/v1` client in `src/api/client.ts`). Screens only talk to `useDataSource()`.
- `src/i18n/` — app strings in `locales/{en,zh-Hant,zh-Hans}` (other locales fall back to English),
  shared labels (document types, fields, folders…) from `@freedomscan/i18n`, loaded per locale.
- `src/features/` — one folder per screen. Tools run in the browser on `@freedomscan/pdf` /
  `@freedomscan/imaging`; when an engine isn't ready the tool shows "Almost ready" instead of failing.
- `src/lib/pdfjs.ts` — pdf.js loads lazily (viewer, thumbnails) and is shared with `@freedomscan/pdf`
  through `setPdfjs({ loader, workerSrc })`, so only one pdf.js and one worker ship.
- PWA: `public/manifest.webmanifest` + a small service worker generated at build time
  (`sw/sw.template.js`) that caches the app shell for offline use; documents stay in IndexedDB.

## Accessibility

Keyboard first: skip link, `/` focuses search, ⌘K / Ctrl+K opens the command palette, focus moves to
the page title on navigation, dialogs trap focus, and controls are labelled. The three-column layout
collapses to a drawer below 1024 px and to one column on phones.
