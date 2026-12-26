# Freedomscan file format — specification 1.0

Status: **public, stable within 1.x** (§11 "公開的規格", §8.9.2 "離開我們也能用").
Reference implementation: `packages/pdf` (`@freedomscan/pdf`, AGPL-3.0). Schema: `packages/schema` (`DocumentMeta`).

The goal is that a user's library stays useful **without our app**: every document is a normal PDF
that any viewer can open, search and copy from; everything the app knows about a document travels
inside that PDF; optional sidecar files make the same data available to tools that cannot read PDF
attachments.

Key words MUST, SHOULD, MAY are used as in RFC 2119.

---

## 1. One document = one PDF

A Freedomscan document is a single PDF file (PDF 1.7 syntax, written with object streams). It contains:

1. **Page content** — for scans, one image per page drawn over the full page; for generated
   documents (notes, AI outputs, text → PDF), ordinary text and vector graphics.
2. **An invisible text layer** on scanned pages (§2), so the page is searchable and selectable.
3. **Document metadata** in the Info dictionary and XMP (§3.2, §3.3).
4. **An embedded `document.json`** (§3.1) with all fields, confidences, source locations and reminders.

Readers MUST NOT require anything beyond ISO 32000 to display or search a document.

### 1.1 Coordinates

All boxes in `document.json` and in the API are **normalized** `[x0, y0, x1, y1]` in `0..1`, origin
**top-left** of the page *as displayed* (after `/CropBox` and `/Rotate` are applied), `x0 < x1`,
`y0 < y1`. Page numbers are 1-based.

---

## 2. Scanned pages: image + invisible text layer

### 2.1 Page image

- Drawn with `q <matrix> cm /FsImgN Do Q` covering the page (or centered on A4/Letter paper).
- The picture data of a JPEG photo is stored as it is (`/DCTDecode`, EXIF orientation applied through
  the placement matrix, never by re-encoding). What a camera or a program wrote beside it is left out:
  place, time, owner, the small preview, comments. The colour profile stays. PNG data is stored
  losslessly (`/FlateDecode` with `/DecodeParms << /Predictor 15 … >>`); 1-bit scans stay 1-bit.
- Page size for `fit` pages = image pixels ÷ DPI × 72 (DPI from the input, else the file header, else 300).

### 2.2 Text layer

The OCR words of a page are drawn as one **Form XObject** appended after the page content:

```
/Resources << /XObject << /FsTextLayer 12 0 R >> >>     % key may be FsTextLayer2, … if taken
content: q /FsTextLayer Do Q
```

The form dictionary carries a marker so tools can find and replace it:

```
/PieceInfo << /Freedomscan << /LastModified (D:…) /Private << /Role /TextLayer /Version 1 >> >> >>
```

Inside the form, for each word:

```
/FsWord BMC
  /FsG <size> Tf  <hscale> Tz  1 0 0 1 x y Tm  <cids> Tj
  [<0020> Tj]          % a real space between words on the same line (Latin etc.)
EMC
```

- Text render mode `3 Tr` (invisible). The font size is the word box height; horizontal scaling
  (`Tz`) stretches the advance to the box width so selection highlights match the image.
- Words of scripts written without spaces (Han, Kana, Thai, …) are not separated by spaces;
  adjacent words on a line are joined by extending the advance to the next word.
- Vertical CJK words (box much taller than wide) use a rotated text matrix `0 -1 1 0 x yTop`.

### 2.3 The glyphless font

One font object per file, shared by all pages (same approach as Tesseract/OCRmyPDF):

- `Type0` font, `/Encoding /Identity-H`, descendant `CIDFontType2` with
  `/CIDSystemInfo (Adobe, Identity, 0)`, `/DW 500`, `/BaseFont /GlyphLessFont`.
- Embedded `/FontFile2`: a tiny TrueType font with `.notdef` and one **empty** glyph
  (advance 500/1000 em); `/CIDToGIDMap` stream maps every CID to glyph 1. Font descriptor:
  `/Ascent 1000 /Descent -1 /FontBBox [0 -1 500 1000] /Flags 5` (a negative descent is required by
  some readers, e.g. Apple PDFKit).
- **CIDs are UTF-16 code units** for the Basic Multilingual Plane. Characters outside the BMP
  (e.g. CJK Extension B) are assigned private CIDs in `0xD800–0xDFFF`.
- `/ToUnicode` CMap: identity ranges for the BMP (`bfrange`, excluding surrogates) plus a `bfchar`
  entry for each supplementary character used.

Any conforming text extractor therefore returns the exact Unicode text.

---

## 3. Metadata

### 3.1 Embedded `document.json` (authoritative)

| Property | Value |
|---|---|
| File name | `document.json` (`/F` and `/UF`) |
| Location | catalog `/Names /EmbeddedFiles` name tree **and** catalog `/AF` array (PDF 2.0 / PDF/A-3 style associated file) |
| `/AFRelationship` | `/Data` |
| Embedded file `/Subtype` | `application/json` |
| `/Desc` | `Freedomscan document metadata (freedomscan.document/1.x)` |
| Encoding | UTF-8 JSON, no BOM |
| Content | a `DocumentMeta` object (App. C), `"schema": "freedomscan.document/1.<minor>"` |

There MUST be at most one `document.json`. Writers replace an existing one (removing it from both
the name tree and `/AF`). Readers SHOULD prefer the entry listed in `/AF` with `/AFRelationship /Data`,
then any entry named `document.json` (name trees may use `/Kids`).

### 3.2 Info dictionary (mirrors, for search tools and file managers)

| Key | Value |
|---|---|
| `Title` | `title` |
| `Keywords` | `tags` joined with `", "` |
| `FreedomscanId` | `id` |
| `FreedomscanType` | `type` |
| `FreedomscanSchema` | `schema` |
| `Producer` / `Creator` | `Freedomscan (@freedomscan/pdf)` / `Freedomscan` |

The catalog `/Lang` is set from `language`; `/ViewerPreferences /DisplayDocTitle true`.

### 3.3 XMP (`/Metadata` stream, uncompressed)

`dc:format` (`application/pdf`), `dc:title`, `dc:subject` (tags), `dc:language`, `dc:date`
(`documentDate`), `xmp:CreateDate`, `xmp:ModifyDate`, `xmp:CreatorTool`, `pdf:Producer`,
`pdf:Keywords`, `xmpMM:DocumentID` = `freedomscan:<id>`, `xmpMM:VersionID` = version number, and the
Freedomscan namespace **`https://github.com/dp0304/freedomscan/ns/document/1/`** (prefix `fs`):
`fs:schema`, `fs:id`, `fs:type`, `fs:version`. (Files written before 26 December 2026 name it
`https://freedomscan.app/ns/document/1/`, an address that was never ours; nothing reads it.)

Mirrors are conveniences; on conflict `document.json` wins.

### 3.4 Reading rules

| Situation | Result |
|---|---|
| No `document.json` | foreign PDF (`absent`); the app may import it as a new document |
| Invalid JSON / fails validation | `invalid` — keep the PDF, do not trust the metadata |
| `freedomscan.document/1.x` with x ≥ 0 | accepted; unknown keys are ignored (and dropped on rewrite) |
| `type`, a reminder's `kind` or `source.mode` the reader does not know | the type counts as `other`; the reminder or the mode is left out |
| `freedomscan.document/2.x` or later | `unsupported_version` — read-only, do not rewrite |
| Encrypted PDF | metadata, and every other text in the file, is readable only with the password (§7) |

---

## 4. Sidecar files (optional)

Next to `Name.pdf` an app MAY write, with the **same base name**:

- `Name.json` — the same `DocumentMeta` as the embedded `document.json`, pretty-printed UTF-8.
- `Name.md` — human/AI-readable Markdown: title, key fields, then the full text (§8.9.2: "全文加上欄位"),
  for Obsidian, scripts and AI agents.

Sidecars are derived data: the PDF's embedded `document.json` is authoritative and sidecars are
regenerated from it. A sidecar without its PDF SHOULD be ignored (or moved to trash).

---

## 5. The `.freedomscan/` system folder

At the root of the library folder (cloud drive or local):

| Path | Content | Can be rebuilt? |
|---|---|---|
| `.freedomscan/index/` | search index cache | yes |
| `.freedomscan/versions/<docId>/<n>.pdf` | previous versions of a document, `n` = `version.number` | **no** |
| `.freedomscan/thumbnails/` | page thumbnails | yes |
| `.freedomscan/settings/` | library settings | yes (defaults) |
| `.freedomscan/settings/rules.json` | the filing rules, one set for all devices that use this folder | **no** |
| `.freedomscan/trash/` | deleted documents, purged after 30 days | — |
| `.freedomscan/tmp/` | uploads on their way | yes |
| `.freedomscan/README.txt` | "This is a system folder… If deleted, the index will be rebuilt, but version history will be lost." (localized) | yes |

Default version retention: the last 10 versions, and every one younger than 365 days. The internal
formats of `index/`, `thumbnails/` and `settings/` are implementation details, not part of this spec.

Document files themselves live in ordinary, human-readable folders and file names (§8.9.2).

---

## 6. Identity and versions

- `id` (ULID) identifies a document across renames and moves; sync engines match drive file IDs
  plus this ID (§8.9.3).
- Every change that alters the PDF produces a new file with `version.number + 1`; the previous file
  is moved to `.freedomscan/versions/<id>/<n>.pdf`. Tools never modify a PDF in place.
- After page edits or redaction, `contentHash`, `fingerprint` and per-page `textHash`/`imageHash`
  are cleared or recomputed.

---

## 7. Behaviour of the toolbox (informative)

- **Watermarks** are drawn on top of the content inside `/Artifact <</Type /Pagination /Subtype /Watermark>> BDC … EMC`,
  so text extraction can skip them.
- **Annotations** (highlight, text, ink, stamp) are flattened into page content.
- **Redaction** removes data, not just covers it: on scanned pages the boxes are burned into the
  image pixels and every text-layer word touching a box is deleted; other pages are re-rendered as
  an image (boxes burned in) plus a text layer of the remaining words. Annotations touching a box,
  page thumbnails and (for re-rendered pages) the structure tree are removed. `document.json` fields
  that lie in a box or say what was removed, in whatever notation, are deleted with their reminders,
  unless the value can still be read elsewhere. Attached files, scripts, the data behind a form and
  what the file says about its author go; title and bookmarks stay unless they name what was removed.
  Unreachable objects are not written.
- **Encryption** uses AES-256 (PDF 2.0, revision 6), for the streams and for every string: title, tags,
  form values, notes, bookmarks and the names of attachments, too.

---

## 8. Compatibility rules

1. Within `1.x`, schema changes are **additive only** (new optional keys, new enum values only where
   readers are told to tolerate them). `1.0` is what this document describes; it stays open until the apps are
   released for the first time. After that an addition gets the next minor version, and writers name it.
2. Readers of `1.x` MUST ignore unknown keys and MUST NOT fail on a higher minor version.
3. Breaking changes require `2.0` and a public proposal (§11 "格式變更走公開提案").
4. The PDF-level conventions in §2–§3 (names `FsTextLayer`, `FsWord`, `GlyphLessFont`,
   `/PieceInfo /Freedomscan`, Info keys, XMP namespace, attachment name) are frozen for 1.x.

## 9. Example

See App. C of the product design for a complete `document.json`. A minimal one:

```json
{
  "schema": "freedomscan.document/1.0",
  "id": "01JFZ6Q8K3V5W7X9Y2Z4A6B8C0",
  "region": "intl-us",
  "title": "Receipt Costco 83.20",
  "type": "receipt",
  "capturedAt": "2026-03-14T18:22:05-07:00",
  "source": { "kind": "camera", "mode": "receipt" },
  "folder": "Finance/Receipts/2026",
  "tags": ["groceries"],
  "sensitivity": "normal",
  "pages": 1,
  "fields": [{ "key": "total", "value": 83.2, "currency": "USD", "confidence": 0.96, "page": 1, "box": [0.55, 0.81, 0.88, 0.86] }],
  "reminders": [],
  "version": { "number": 1, "author": { "kind": "user" }, "createdAt": "2026-03-14T18:22:40-07:00" }
}
```
