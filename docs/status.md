# Build status — 2026-12-30

What works, how it was checked, and what was not. What is new for users, and what somebody with a server has to do:
[release notes](release-notes/2026-12-26.md).

**Nothing here has run on a real phone yet.** The Android app was used on an emulator (Pixel 8, Android 16),
screen by screen. The iOS app was never compiled as a whole: this machine has no Xcode. Its Swift modules were
compiled and run on the Mac.

**Never checked at all:** a live AI model, the Docker image, any file in Word, Excel, PowerPoint or WPS, a real
printer, a real mail service, any cloud drive, the voices that read aloud, and the texts of the languages nobody here
speaks.

## Verification (this repository)

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

| Package | Tests | What works | Main gaps |
|---|---:|---|---|
| `packages/schema` | 10 | Contracts: `document.json`, domain model, MCP tools, 124 REST routes; a reader of today understands files of a later version | — |
| `packages/core` | 1,096 | What a paper is and says: 23 types in ten languages, the commonest ones also in Russian, Ukrainian, Greek, Arabic, Persian, Hindi and Thai; fields, currencies, MRZ, names, reminders. Filing rules and the offer to make one; search by words, by kind and amount, and in sentences; two papers compared word by word; forms filled in from a card; personal data to black out; duplicates; checking sums (`grade`), proofreading rules (`proof`) | Tested on made-up papers. In Cyrillic, Greek, Arabic, Hindi and Thai a photo hides more: of the papers kept aside 62 % of the names and 50 % of the numbers were found for blacking out, and the app says so. Korean and Japanese ID numbers |
| `packages/imaging` | 567 | Page finding, perspective, 17 looks, shadows with soft and hard edges, glare, the grain of evening photos, show-through, photos of a screen, bends, fingers, the table beside a torn sheet, card corners, books, true-size copies, customs forms, ID photos, handwriting and watermark removal, eraser, words changed in place, counting, traces of editing | A white sheet on white ones; print under a pen stroke is lost; text pale under a strong reflection; stripes of sun across a page; shadows as sharp as print when they have a colour |
| `crates/imaging` | with `packages/imaging` | The whole of `packages/imaging` that takes time once more in Rust: from the photo to the scan with all repairs and looks, and the tools: eraser, words, watermarks, cards and passports, ID photos, copies, counting, traces of editing, long screenshots, signatures. One WebAssembly file (2.2 MB, 0.8 MB compressed) for the web app and both phone apps; the same pixels as the TypeScript, to the bit, and the TypeScript takes over where it cannot run | The tools site and the page for sending documents still run the TypeScript |
| `packages/ocr` | 281 | Text in Chinese, Japanese, English and other languages with Latin letters (PP-OCRv6); with a download each Korean, Cyrillic, Thai, Arabic and Persian, Greek, Hindi (PP-OCRv5), pages from right to left too; layout, tables, invoices (also from photos taken from the side), bank statements, printed formulas, the blanks of forms | Vietnamese only in part; Urdu, Hebrew, other scripts of India; handwriting |
| `packages/ocr-web` | 40 | The same in a browser: reading, the handwriting network, formulas, translation; in workers, files kept for use without a network | To load once: 29 MB for reading, 5.5 MB for handwriting, 31 MB for formulas, 22–34 MB for each direction of translation |
| `packages/pdf` | 141 | Searchable PDFs with embedded data, merge, split, compress to a size, AES-256, forms, true redaction, Word / Excel / PowerPoint / HTML / Markdown, the words of a PDF in the order they are read (vertical and right to left too), traces of later changes | XFA forms; digital signatures; outputs never opened in Word or WPS |
| `packages/studio` | 207 | Page editor (canvas), 85 templates: collages, cards, resumes, letters, stamps, QR codes | No handwritten or Kai typeface for Chinese on Android |
| `packages/vision` | 33 | Faces, cutting people out, photos made clear; own network that tells handwriting (pencil too, and on colour-printed sheets) from print | Real handwriting only from one open set (US forms); writing as even as print stays |
| `packages/translate` | 68 | Translation on the device between English and 8 languages; numbers, dates, units, codes and names stay right; set words of invoices, statements, forms and signs | Long sentences are stiff; pairs without English go through English |
| `packages/ai` | 182 | One client for Anthropic, OpenAI, Gemini, OpenRouter, DeepSeek, Qwen, Zhipu, Kimi, Doubao, Ollama and any compatible server: solve, grade, proofread, polish, ask, translate, explain | **Never run against a live model** |
| `packages/sync` | 134 | Two-way sync that survives being cut off, renamed and swapped files, both sides changed; filing rules travel along; WebDAV, S3, Google Drive, Dropbox, OneDrive, Baidu, Aliyun, a Freedomscan server. Several papers may have one name, also on a server that knows titles only | Tried against a small WebDAV server and our own server on one Mac; S3 never, the drives need client IDs |
| `packages/regions` | 51 | Region profiles (`intl-us`, `intl-eu`, `cn`), 27 ID-photo specs, 9 packet templates, 7 upload rules | 14 specs, 7 templates and 6 upload rules unverified |
| `packages/i18n` | 134 | 10 languages, plurals, formats, names of places and specs | Review by native speakers |
| `packages/mcp` | 163 | Remote MCP server: 10 tools, permission levels, masking, approvals | Local server (v2) |
| `packages/ui` | 70 | Design tokens, web components, 68 icons and 59 scenes | — |
| `services/server` | 374 | All 124 routes. Sign-in by mail and SMS; library, sharing, inbox links, packets, family, news, reminders at nine where the person is, filing rules, AI with citations, MCP with OAuth 2.1. Later versions are stored as what changed. The web app and the pages behind links come from the same address. Mails, news and AI pages in ten languages | Apple, Google and WeChat sign-in, passkeys, billing (they answer 501); no sync to drives; `semantic` search looks for words; virus scanning is a test signature. The files are encrypted, the database with titles and text is not. The Docker image was never built |
| `apps/web` | 593 | Library in the browser or signed in, scanning from photos or with a phone, all looks. In the browser, without uploading: reading, naming and filing, translation, invoices and statements to Excel, formulas, eraser, counting, collage, tamper check, exam papers without the answers, forms from data cards, redaction, comparison of two papers or versions, mistake book, reading aloud, Word and Excel from scans, ID photos, copies. Packets, links, news, filing rules. Works without a network | AI only answers questions about a document, and only with an account on a server that has a model; pictures in a collage can't be cropped one by one |
| `apps/portal` | 114 | Inbox, share and hand-off pages with a camera; photos are cleaned in a worker; at most 115 KB per page | Camera on real devices |
| `apps/tools` | 123 | 10 tools, ID photos and a check of upload rules, in 10 languages; edition for China; all work is done in workers | New texts not checked by native speakers |

## Mobile apps (separate repositories)

[freedomscan-android](https://github.com/dp0304/freedomscan-android) and
[freedomscan-ios](https://github.com/dp0304/freedomscan-ios) hold the same Expo app, with this repository as the
submodule `freedomscan/`.

| | Tests | State |
|---|---:|---|
| Android | 1,011 | Every tool works on the emulator, light and dark, in Traditional Chinese; English and Simplified Chinese were looked at on some screens. Phones, tablets in both directions, a widget, the library in the file picker of other apps. Signs in to a server of one's own: documents, filing rules, news and the requests of an AI go both ways. No sync while the app is closed |
| iOS | 1,011 | Same screens and logic. Swift versions of the camera, the offline networks, file sharing and the quick actions compile and run on the Mac (Mac Catalyst); the app itself was never compiled, and nothing has run on an iPhone. No widget. A build on GitHub's machines is prepared (`.github/workflows/ios.yml`), not run |

Measured on the emulator (Apple M4 behind it, so a phone will differ):

| | |
|---|---|
| Photo to finished preview | 0.5–1.0 s, an exam paper 1.5 s; before the Rust version 1.5–2.7 and 3.0 s |
| Another look | 0.1 s |
| The finished scan, 1,697 × 2,400 px | 0.4 s; from a dark photo 1.0 s, of a screen 1.5 s; before the Rust version 0.9, 2.5 and 3.5 s |
| A box rubbed out; a photo searched for traces of editing; 2,000 logs counted | 0.16, 0.8 and 0.8 s; before the Rust version 0.26, 1.3 and 2.4 s |
| Reading an A4 page | 1.3 s |
| PDF of ten scans | 0.4–0.9 s |
| Finding the page in the camera | 3 ms per frame, 28–30 frames per second |

## How good it is

Every number is from made-up papers or open photo sets, none from users.

| | Measured on | Result |
|---|---|---|
| Finding the page, corners within 5 % | about 1,130 real photos ([real-photos.md](qa/real-photos.md)) | receipts 82 %, documents 92 %, crumpled sheets 83 %, cards 81 %; wrong without asking 1–4 % |
| The finished scan | 45 simulated photos, 49 results ([scan-bench.md](qa/scan-bench.md)) | 26 good, 14 weak, 9 bad (19, 9 and 21 on 22 December) |
| Kind and fields of a paper, from a photo | 157 made-up papers in Chinese, English, Japanese, German, French ¹ | kind 100 %, fields 99.6 %; poor photos 97 and 82 % |
| The same in Russian, Ukrainian, Greek, Arabic, Persian, Hindi, Thai | 83 made-up papers ¹ | kind 100 %, fields 91 %; on the 29 kept aside 79 % |
| The same in Korean, Spanish, Portuguese, Italian | 99 made-up papers no rule had seen | kind 82–100 %, names 62–78 %, fields 80–91 % |
| Goods of an invoice with their amounts | 142 made-up papers | cut out 80 %, photographed from the side 78 %, on a dark table 77 % |
| Total of a receipt | 192 real receipts of an open set | 143 right, 13 wrong, 36 not found |
| Blanks of a form found, filled in from a card | 32 drawn forms of 11 countries ¹ | scan 99 and 94 %, photo 98 and 92 %, poor photo 75 and 47 % |
| Differences between two papers | 150 made-up changes | between files all, none wrong; against a photo 146, 2 wrong ones, both marked as doubtful |
| Keeping papers when the phone app is cut off | every step of saving, moving, deleting, in tests | 3,498 cut-offs, nothing lost (before the repairs 467 of 2,298 lost something) |
| Two phones changing one drive at the same time | 2,400 random histories in tests, with pretended drives, clocks apart, broken connections | nothing lost |

¹ The rules were written with these papers at hand. Expect less from papers of your own.

## Needs a decision or input from the owner

- **Decisions 29, 31, 33–36 and 37–42** in the [product design](product/自由掃描-完整產品設計.md) (§0.1): solving and
  grading in the China edition, who pays for AI, what is done to a photo without asking, what is downloaded, unsaved
  scans, no system backup, mistakes as documents, when a filing rule is offered.
- **Google Drive:** the phone apps can sign in with Google and sync with it, tested against a pretended Google only. Each
  build needs client IDs of a Google Cloud project (README of the apps); without them the app says so.
- **Other drives:** Dropbox, OneDrive, Baidu and Aliyun need client IDs. They are hidden until then.
- **A public server:** a machine, a domain, a mail service behind the webhook, a privacy policy (`PRIVACY_URL`). Builds of
  the tools site and of the pages behind links need its addresses (`SITE_URL`, `APP_URL`, `VITE_SITE_URL`).
- **Networks we do not host:** formulas and the readers for other scripts come from the publishers' repositories,
  translation from Mozilla's server. All are pinned by checksum, but the owner should keep copies. The network that cuts
  out hair (ViTMatte) is Apache-2.0 and was trained on a data set for research.
- **iPhone:** a Mac with Xcode 26.4 or later (or the prepared workflow), and an Apple account; what to do first is in
  the README of the iOS repository.
- **Legal review:** terms, privacy texts, consent ages, renewal wording, items for China (design §9.4).
- **China edition:** domain, ICP number, address of the privacy policy.
- **`SOURCE_URL`** for the web app and the tools site (AGPL): https://github.com/dp0304/freedomscan is proposed.
- 14 unverified ID-photo specs, the packet templates and upload rules; review of the other languages by native speakers.
