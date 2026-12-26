# @freedomscan/portal

The public, no-login pages people open from a link on their phone. No account and no app install.
They have to work on low-end phones, over bad connections, and in in-app browsers such as WeChat.

| Route        | Who opens it                          | What it does                                                             | Design doc     |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------ | -------------- |
| `/r/:token`  | Someone asked to send documents       | Checklist → scan or upload each item → review → verify → send → done     | §8.12, §13.13  |
| `/s/:token`  | Someone a document was shared with    | Lock screen (password, extraction code or email code) → PDF reader       | §8.11          |
| `/h/:id`     | The owner, scanning with their phone  | Scan pages → send them to the computer that showed the QR code → finish  | §8.2.3         |
| `/`          | n/a                                   | What this site is (production), or an index of every demo state (demo)   | n/a            |

## Run

```sh
pnpm --filter @freedomscan/portal dev        # http://localhost:5175 (demo mode unless VITE_API_BASE_URL is set)
pnpm --filter @freedomscan/portal test       # vitest + happy-dom, --maxWorkers=2
pnpm --filter @freedomscan/portal typecheck
pnpm --filter @freedomscan/portal build      # vite build, then scripts/size.mjs prints per-route download size
pnpm --filter @freedomscan/portal preview
```

### Environment (build time)

| Variable             | Meaning                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL`  | API origin, e.g. `https://scan.example.org`. `/` = the server these pages come from (`pnpm --filter @freedomscan/server build:site`, with `--base /portal/`). If unset, the portal runs in **demo mode**. |
| `VITE_REGION`        | `intl-us` (default), `intl-eu` or `cn`. `cn` is the China edition (zh-Hans, phone verification, extraction codes, ICP footer). |
| `VITE_SITE_URL`      | Website the footer links to. Without it the footer has no link.                                 |
| `VITE_PRIVACY_URL`   | Privacy policy link (default `<VITE_SITE_URL>/privacy`, none without either). A server that serves these pages itself writes the link into the page when it sends it (`PRIVACY_URL` of the server, `<meta name="freedomscan:privacy">`); that one counts. A build with `VITE_API_BASE_URL=/` has no default: without either there is no link. |
| `VITE_ICP_NUMBER`    | CN only: ICP filing number shown in the footer, linked to beian.miit.gov.cn.                    |
| `VITE_DISABLE_DEMO`  | `true` stops `?demo=1` from working on a production build.                                      |

## Demo mode

Demo mode turns on when no API is configured, or when `?demo=1` is in the URL (unless the build sets `VITE_DISABLE_DEMO`).
In demo mode an in-memory fixture API (`src/api/demo.ts`) answers every call and nothing leaves the page.
The fixtures are localized. `?lang=en|zh-Hant|zh-Hans` sets the language and `?region=cn` previews the CN edition.
Open `/?demo=1` to get a list of every link below.

- **Inbox** `/r/…`: `demo` (no verification on intl, phone on CN), `demo-verify` (email code on intl, SMS on CN), `demo-flaky` (the first upload of each file fails, then the retry succeeds), `demo-expired`, `demo-full`, `demo-revoked`, `demo-missing`
- **Share** `/s/…`: `demo` (open on intl, extraction code on CN), `demo-password`, `demo-code`, `demo-email`, `demo-viewonly` (download off, watermark), `demo-expired`, `demo-missing`
- **Hand-off** `/h/…`: `demo`, `demo-expired`
- **Secrets**: password `1234`, extraction code `AB12` (it can also come in the link as `?pwd=AB12`), email or SMS code `123456`

## How it works

- **Boot** (`main.tsx`, `boot.ts`, `App.tsx`). The entry chunk holds React and the shell. Three things load in parallel: the route's page chunk, the portal catalogs (`i18n/load.ts`) and, in demo mode only, the fixtures. Everything else loads lazily: the camera view, the edge-detection Web Worker, pdf.js and its worker, and `@freedomscan/i18n`.
- **Local first** (§8.12). Scans stay on the phone and nothing is uploaded until the sender taps Send. Each item's pages are turned into one PDF when the sender confirms that item (`@freedomscan/pdf/photos`: 2 KB, no pdf-lib, the JPEGs go in as they are). `inbox/submission.ts` then creates the submission, uploads each file (XHR with progress, stall timeout, retries with backoff, `Retry-After`, and a wait for `online`), and submits. It records a checkpoint after every file, so "Try again" resumes where it stopped instead of starting over.
- **Camera** (`capture/`). `getUserMedia` runs a preview. About 5 times a second a downscaled frame goes to `@freedomscan/imaging.detectDocument` in a Web Worker (it runs inline if the Worker can't start), and the result is drawn as an SVG overlay. Auto-capture fires after about 0.5 s of stability (`isStable`). There is also a manual shutter. The captured frame then goes through `warpPerspective` and `applyFilter` in a second worker, so the outline of the next page is there meanwhile: "auto" makes clean paper, cards and passports get "enhance", which keeps their colours and fine patterns. After a capture the hint asks for the next page. The fallback is `<input type=file capture=environment>`, and photos taken that way get the same cleanup. Each item has thumbnails with retake and delete (delete can be undone), and a per-item page limit.
- **Photos are worked on off the page's thread** (`capture/cleanup.ts` → `detect.worker.ts` → `photo.ts`: open, find the page, clean, save as JPEG). One photo at a time, what the camera took before what was picked; a phone has the memory for one. A photo is scaled down while it is opened, never over the 16.7 million pixels of a canvas in Safari. `useUploads.ts` keeps the line: each page is there as soon as it is read, what is picked meanwhile waits, the card says what is being done, and "Stop" ends it at once and keeps what is read. A worker that crashes is replaced once, then the photo is sent as it was taken. Where a worker can't draw (Safari before 16.4, Firefox before 105) the page opens and saves the pictures and the worker does the rest; without a worker the page does all of it, with a pause between the steps. A photo that can't be opened is named, an iPhone's HEIC with what to do about it.
- **Uploads become scans**. A photo from the phone's library in which a page clearly lies on something is cut out, straightened and cleaned; anything else (a scan already, a screenshot, a picture of something) stays as it is. Every cleaned page keeps its photo, and the switch under it ("Scan" / "Photo") sends the one the sender wants.
- **When a phone cannot do it**. A step that fails three times in a row is switched off, so nobody gets stuck:
  - no edge detection: manual capture, and photos are sent as taken
  - no PDF: each page is sent as a JPEG
  - `@freedomscan/i18n` missing: the built-in ICU-lite formatter is used, which produces the same output
- **Share viewer**. Uses the legacy build of pdf.js, because older WebViews lack the newer JS features the modern build needs. Its cmaps, fonts and wasm are self-hosted under `/pdfjs/` and no CDN is used. Pages render lazily with a text layer. Download is shown only when the share allows it, and a watermark overlay is drawn when the share has one. The "Shared with Freedomscan" footer and a report form are always present.
- **i18n**. Catalogs are complete for en, zh-Hant and zh-Hans (`src/i18n/messages`), and other languages fall back to en. Tests check that every key and placeholder matches across the three catalogs. The first paint uses the built-in formatter. `@freedomscan/i18n/core` (no catalogs; the portal passes its own messages) loads when the browser is idle and then takes over. It is kept off the critical path; it costs about 8 KB gzip.
- **CN edition** (§9.4–9.5):
  - zh-Hans by default
  - a PIPL consent screen before scanning, with a separate tick for sensitive personal information
  - phone verification
  - extraction-code shares
  - the ICP number in the footer
- **Accessibility and design** (§12):
  - plain CSS on `@freedomscan/ui/tokens.css`, with light and dark themes; no `:has`, `color-mix` or `aspect-ratio` without a fallback, because old phones open these pages
  - the product's own pictures (`@freedomscan/ui/art`), each a file of its own, so a page loads only what it shows (2 to 6, about 10 KB each). `ui/Art.tsx` picks the picture of a requested item: by its scan mode, else by the words of its name, else a plain sheet
  - touch targets of 44 px or more, and 17 px inputs so iOS doesn't zoom
  - status is always shown with an icon and text, never with color alone
  - focus moves to the new heading on every step
  - phone Back goes back one step, using history entries
  - fades only when the user prefers reduced motion, and forced-colors support

## Bundle size (from `pnpm build`)

These are the initial downloads per route: entry, catalogs and page chunk.

| Route | JS | CSS |
| --- | --- | --- |
| inbox | 324.5 KB raw (106.2 KB gzip) | 8.0 KB gzip |
| share | 288.5 KB raw (92.7 KB gzip) | 8.0 KB gzip |
| hand-off | 305.4 KB raw (100.1 KB gzip) | 8.0 KB gzip |

React + react-dom account for about 60 KB gzip of each figure.

These load later, only when needed (gzip):

| Chunk | Size | When it loads |
| --- | --- | --- |
| camera view | 4.6 KB | when the camera opens |
| photo worker | 98 KB | with an open item (it is started before the first photo is picked) |
| pdf.js | 159 KB | after a share is unlocked |
| pdf.js worker | 387 KB | after a share is unlocked |
| `@freedomscan/i18n/core` | 8 KB | when the browser is idle |

`capture/imaging.ts` names the five library functions these pages use; importing the library whole would double the worker.

`scripts/size.mjs` warns if a route goes over 120 KB gzip, or if zod or pdf.js ends up in an initial chunk.

## Deploying

- **SPA fallback**: serve `index.html` for `/r/*`, `/s/*` and `/h/*`.
- **Caching**: cache `/assets/*` and `/pdfjs/*` as immutable.
- **Headers**: send `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`. The page sets both as meta tags as well.
- **Content-Security-Policy**: `services/server` sends one with these pages (`policy()` in `src/routes/site.ts`). On another host take the same and add the address of the API: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data: <api>; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
- **API**:
  - CORS must allow the portal origin and the `X-Upload-Token` request header.
  - Cookies are never sent (`credentials: "omit"`).
  - The upload token goes on file uploads and on submit.

## Tests

What `test/` covers:

- **Checklist**: the state machine and page limits
- **Submission**: create → upload per item → submit, plus retries, resume from a checkpoint, conflict-after-retry, and a wrong code
- **HTTP client**: route building matches `@freedomscan/schema`, error decoding, multipart upload
- **Retry and backoff**
- **Routes and env**
- **i18n**: the catalogs are complete, and the output matches `@freedomscan/i18n`
- **Auto-capture gate and imaging engine guards**, including a run against the real `@freedomscan/imaging`
- **PDF building and its JPEG fallback**
- **File picking, and photos that become scans** (when, with which look, and back to the photo)
- **The line of photos and their worker**: one after the other, true progress, stop, HEIC, a crash, and the way back to the page
- **The picture of a requested item**
- **UI flows in happy-dom**:
  - the inbox send flow, including email verification and the closed states
  - the CN consent screen
  - share unlock: password, extraction code, `?pwd=`, email code, expired and missing links, view-only, report
  - hand-off with a dropped upload that is retried
  - app boot in en and zh-Hant
- **A phone on which every library call fails**
