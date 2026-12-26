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
| `VITE_API_BASE_URL` | Default Freedomscan server. `/` = the server this app comes from (`pnpm --filter @freedomscan/server build:site`). Unset = local mode only until the user sets a server when signing in (stored in `localStorage["fs.server"]`). |
| `VITE_REGION` | `intl-us` (default), `intl-eu` or `cn`. `cn` is the CN edition: consent dialog first, and no "your own drive" option on the web (Baidu Netdisk needs a server proxy). |

Watermarks and form values in Chinese, Japanese or Korean are drawn with the fonts of the device.
Only text → PDF needs a font file for them, and none is bundled: put TTF/OTF files in
`public/fonts/` as `<language>.ttf` (`zh-Hant.ttf`, `zh-Hans.ttf`, `ja.ttf`, `ko.ttf`) or
`default.ttf`; without one the tool says a font is needed.

The networks that read text and those that translate are not in the repository. Fetch them once before a
build: `pnpm --filter @freedomscan/ocr models` (125 MB: text recognition 31, six more scripts 53, formulas 41) and
`pnpm --filter @freedomscan/translate models en-zh zh-en ja-en …` (one file per direction, 22–34 MB; all
16 are 409 MB, `dist/tongues/`). Without them everything else works. The language packs can also lie on
another server: `FREEDOMSCAN_TONGUES_URL=https://… pnpm build` leaves them out of `dist/`.

**On a web server of its own** (`services/server` serves the app by itself): answer every address that is no file with
`index.html`, keep `/assets/*`, `/reader/*` and `/tongues/*` for good and nothing else, and send this policy with the page:
`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:;
media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data: http: https:;
object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`. With it nothing in a document somebody
else has made can run in the app.

## How it fits together

- `src/data/` — one `DataSource` interface, two implementations: `LocalDataSource` (IndexedDB; sample
  documents on first run; trash with 30-day purge; versions; local search) and `ApiDataSource`
  (the typed `/v1` client in `src/api/client.ts`). Screens only talk to `useDataSource()`.
- `src/i18n/` — app strings in `locales/{en,zh-Hant,zh-Hans}` (other locales fall back to English),
  shared labels (document types, fields, folders…) from `@freedomscan/i18n`, loaded per locale.
- `src/features/` — one folder per screen. Tools run in the browser on `@freedomscan/pdf` /
  `@freedomscan/imaging`, loaded when they are needed. A part that doesn't come (no connection, or a newer version
  on the server) and a network this build has no files for are said in words, on the page.
- `src/lib/pdfjs.ts` — pdf.js loads lazily (viewer, thumbnails) and is shared with `@freedomscan/pdf`
  through `setPdfjs({ loader, workerSrc })`, so only one pdf.js and one worker ship.
- `src/lib/read/`: text recognition and telling handwriting from print, in this browser
  (`@freedomscan/ocr-web`). The files come from the site itself (29 MB and 5.5 MB, asked for before the
  first), stay in the browser and work offline. Photos and scans are read when they are added, named
  and filed by what they say, and get a text layer (`src/features/upload/recognize.ts`); stored ones
  can be read later on their page.
- `src/lib/translate/` and `src/features/tools/translate*`: photos and PDFs in another language, in this
  browser. Every page is read, translated and set again where its words stood, side by side with the page
  after it. The site serves the language packs itself (`tongues/`), asks before the first one and keeps
  them in the browser; Settings › Storage lists them.
- `src/features/tools/finance*`, `invoiceView`, `statementView`, `balanceCurve`: invoices and bank
  statements to Excel. `finance.ts` holds the work outside of the screen (files, pages read, corrections);
  what a value is worth asking about is decided in `@freedomscan/ocr/finance`. QR codes are read by
  `src/lib/read/codes.worker.ts` (zxing-wasm, from our own site).
- `src/features/tools/formula*`, `src/lib/read/formula.ts`, `src/lib/math.ts`: formulas to LaTeX,
  MathML and Word. KaTeX comes with that tool only; of its fonts the service worker keeps the woff2.
- `src/features/tools/formTools.tsx`, `src/features/tools/form/`, `src/lib/forms/`: forms filled in from "my data
  cards" (`src/features/cards/`, kept with the library: in this browser or on one's own server). A worker finds
  the blanks (`@freedomscan/ocr/blanks`); pages without text of their own are read first. Fields of a fillable PDF get their
  answers in the file (`formOut.ts`), everything else lies on the page as text that can be searched.
- `src/lib/copy.ts` copies text on pages without https too, where browsers have no `navigator.clipboard`.
- `src/features/tools/sheets.ts` is what translation, finance and formulas have in common: pages opened,
  drawn and read in lanes, the page in view first, and nothing fetched before somebody agreed.
- `src/lib/scan/`: the scan engine, in a worker: edges, bent sheets, fingers, looks, copies at true size,
  blank exam papers, erasing, counting, the tamper check of photos.
- `src/features/tools/{erase,tamper,count,collage}*`: the tools for pictures. `pagePictures.ts` opens photos
  and PDF pages for all of them, `board.tsx` is the sheet that is painted and pointed on. What a tool found
  or will print lives outside of the screen (`tally.ts`, `tamperReport.ts`, `collage.ts`).
- `src/features/document/{useCorrections,ValueRows,ValueEditor,value}`: what was read is corrected in its row. `value.ts` holds
  the rules without a screen (what somebody types → the value that is kept; the document's day and name follow it;
  another kind of paper → its values are read again).
  Corrections are saved one after the other, each made from what the one before has left.
- `src/features/compare/`: two papers, or two versions of one, beside each other. `@freedomscan/core/compare` finds what
  differs (in a worker, `compare.worker.ts`), `together.ts` keeps both sides at the same place while somebody scrolls, `told.ts` says it in words and `report.ts`
  puts it into a PDF. `/tools/compare?doc=…&from=1&to=2` opens two versions. Only words are compared; what may be a misread
  letter stands apart with both places enlarged.
- `src/features/document/aloud/`: a document read aloud with the voices of the device (`speechSynthesis`). `sentences.ts` cuts
  it into sentences and leaves out what stands on every page, `speaker.ts` says one after another, `voices.ts` picks a voice for the
  language of each. One that needs the internet reads only when somebody chose it: the words are sent there.
  `AloudBar` is used in two places: on the document page, and under the text of 照片轉文字 (`src/features/tools/textSheet.tsx`),
  where the sentence it says is lit.
- `src/features/rules/`: filing rules (Settings › Filing rules). A rule files a new paper once, after it was read. After three
  moves by hand of the same sort `useNoticeMove.ts` offers one; `src/data/habits.ts` remembers those moves, in this browser.
  `standing.ts` and `trial.ts` say what a rule would do with the papers that are there, and do it with a way back.
- `src/features/tools/mistake*`: the mistake book. A question is a document of the type `mistake`, with its page as the picture,
  so phone, browser and server have one book. The plan of the days is in `@freedomscan/core`.
- `src/features/notifications/` and `src/features/requests/`, with a server only: the bell shows what happened (a reminder that is
  due, papers that came by link, something in the family); what a connected AI wants to change is shown on the pages it changes, and
  waits for a yes. Both ask the server once a minute while the page is in sight.
- `src/data/move.ts` takes along what this browser has kept when somebody signs in to a server.
- Reminders (`RemindersGroup.tsx` on a document, `src/features/reminders/` for all): nothing rings in a browser. With a server
  calendars subscribe to its feed, without one the day goes into the calendar as a file (`src/lib/calendar.ts`).
- `src/features/tools/find.ts`: the search of the tools page; other words for a tool are `tools.<id>.words`
  in the message files, and ⌘K knows them too.
- PWA: `public/manifest.webmanifest` + a small service worker generated at build time
  (`sw/sw.template.js`) that caches the app shell for offline use; documents stay in IndexedDB, and
  the networks (`reader/`, `tongues/`) are kept once they were used.

## Accessibility

Keyboard first: skip link, `/` focuses search, ⌘K / Ctrl+K opens the command palette, focus moves to
the page title on navigation, dialogs trap focus, and controls are labelled. The three-column layout
collapses to a drawer below 1024 px and to one column on phones.
