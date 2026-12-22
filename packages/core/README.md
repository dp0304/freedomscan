# @freedomscan/core

The document "brain" of Freedomscan (§8.3 steps 4–9, §8.2, §8.6, §8.8, §8.13, §8.15, App. A–D).
It is pure ES2022 TypeScript with no I/O and no Node or DOM APIs, so it runs on React Native/Hermes,
in browsers and on the server. It never uses `\p{…}` regexes, lookbehind, `Intl.Segmenter` or
`Intl.PluralRules`. `crypto.getRandomValues` is used only when it exists. Given the same input and
`now`, the output is always the same.

## API (all re-exported from `src/index.ts`)

| Area | Exports | Module |
|---|---|---|
| Classification (§8.2) | `classifyDocument` | `classify.ts`, `lexicon.ts` |
| Extraction (App. A) | `extractFields`, `KEY_FIELDS`, `missingKeyFields`, `guessLocale` | `extract/*` |
| MRZ (ICAO 9303) | `parseMrz`, `findMrz`, `mrzCheckDigit`, `normalizeMrzLine` | `mrz.ts` |
| Naming (App. B) | `buildDocumentName`, `buildDocumentTitle`, `sanitizeFileName`, `uniqueFileName`, `TYPE_WORDS` | `naming.ts` |
| Filing (§7.3, §8.8.5) | `defaultFolderKeyFor`, `planDefaultFolders`, `evaluateRules`, `ruleMatches`, `conditionMatches`, `suggestRule`, `normalizeVendor` | `filing.ts` |
| PII (§9.1, §8.4) | `detectPii`, `redactText`, `maskValue`, `defaultSensitivity`, plus validators (`isValidCnResidentId`, `isValidTwNationalId`, `isValidUsSsn`, `isValidIban`, `luhnValid`…) | `pii.ts` |
| Duplicates (§8.3 step 8) | `normalizeText`, `contentHash`, `simhash`, `hammingDistance`, `findDuplicates` | `dedupe.ts` |
| Reminders (§8.15) | `generateReminders`, `nextFireDate`, `leadTimeDate` | `reminders.ts` |
| Search (§8.8.4) | `parseSearchQuery`, `tokenize`, `SearchIndex`, `matchesFilters`, `FIELD_ALIASES`, `searchFold`, `resolveDocumentType` | `search.ts` |
| Packets (§8.13, App. D) | `matchPacket`, `isPacketComplete` | `packets.ts` |
| Mistakes (§8.6) | `scheduleReview`, `dueMistakes`, `newMistakeSchedule` | `mistakes.ts` |
| Pipeline | `processCapture`, `documentDateFor`, `defaultFolderPath`, `DEFAULT_FOLDER_NAMES` | `pipeline.ts` |
| Export (§8.9.2, §8.9.7) | `toSidecarMarkdown`, `toCsvIndex`, `csvCell`, `yamlScalar` | `sidecar.ts` |
| Ids | `newId` (monotonic ULID), `ulidTime`, `isUlid`, `sha256Hex` | `ulid.ts`, `util/sha256.ts` |

The contract signatures from the original stub are unchanged. Extra parameters are all optional:

- `classifyDocument({ now })`
- `parseMrz(lines, { now })` and `findMrz(pages, { now })` (used for century inference)
- `detectPii(input, { now })`
- `defaultFolderKeyFor({ available })`
- `suggestRule(history, { existing })`
- `generateReminders(doc, { utcOffsetMinutes })`
- `nextFireDate(spec, now, { hour, utcOffsetMinutes })`
- `scheduleReview(m, outcome, now: Date | "YYYY-MM-DD")`
- `processCapture({ utcOffsetMinutes })`
- `toSidecarMarkdown(meta, pages, { includeSensitive })`
- `toCsvIndex(metas, { includeSensitive, bom })`
- `newId(now, { random })`

Two types also gained optional fields: `PlannedFolder.year` and `ParsedQuery.exclude`.

## How it works

- **Input.** The input is `OcrPage[]` with line and word boxes. Every extractor works on
  length-preserving folded text, so a match maps straight back to a `box` on a `page`. Each field
  confidence is multiplied by the OCR word confidence.
- **Classification.** It combines:
  - keyword lexicons in 10 languages
  - structure signals: MRZ, valid CN/TW id numbers, line items, questions, contact blocks, form
    blanks
  - a prior from the capture mode (`MODE_DEFAULT_TYPE`)

  The scores go through a softmax with an "unknown" floor, so a page with no evidence gets type
  `other` with low confidence. The result also carries alternatives and `signals`.
- **Extraction.** Values are found by labels in 10 languages, looking on the same line, then the
  same row, then the line below (aligned under the label). On top of that are type-specific rules:
  - receipts: total vs subtotal arithmetic, tax, JP `¥3,300-`
  - dates: ROC and Japanese eras, D/M/Y vs M/D/Y by region, month names in 6 languages
  - money: symbols and ISO codes; `$` means TWD in Traditional-Chinese documents and `¥` means
    JPY or CNY depending on context
  - periods are stored as ISO intervals (`2026-10-15/2026-11-13`) or as months

  Contracts and leases compute `noticeDeadline` as end date minus the notice period, using
  calendar months.
- **Review flags.** `extractFields` sets `needsReview` on fields below `CONFIDENCE.high`.
  `processCapture.needsReview` is also true when the type confidence is low or a key field is
  missing (`KEY_FIELDS`, for example a receipt without a total).
- **Names.** File names follow App. B:
  - `2026-03-14 Receipt Costco 83.20`, `2026-11 PG&E Bill`
  - `Passport Wang Ming exp2031` / `護照 王小明 2031`
  - `2026 W-2 Acme Inc`, `2026-12-18 數學 試卷`, `ID Photo US Passport 2026-12-20`

  Type words exist for all 10 locales. Templates accept English or Chinese placeholders
  (`{日期} {商家} {金額}`). `sanitizeFileName`:
  - maps `/\:|` to `-` and `"` to `'`, and drops `*?<>`
  - removes control and bidi characters, and leading or trailing dots and spaces
  - avoids Windows reserved names
  - caps names at 120 UTF-16 units and 240 UTF-8 bytes without splitting a grapheme
  - keeps the extension
- **Folders.** `processCapture` builds the folder path from its own table of localized folder
  names, unless the caller passes `folderPath`. Receipts, bills and statements get a year
  subfolder (`財務/收據/2026`, App. C), and tax forms go under the tax year.
- **Search.** BM25 over title ×3, fields ×2, tags ×2, localized type words and page text. Latin
  words are accent-folded and matched by prefix. CJK is indexed as bigrams, and Traditional and
  Simplified Chinese are folded together, so 帳單 finds 账单. Queries are AND, with an OR fallback.
  The index also supports phrases, `-exclusions`, filter aliases (`expires:` covers expiryDate,
  validUntil, warrantyExpiry and renewalDate; `amount:`, `vendor:`, `date:`, `due:`, `year:`),
  year/month prefix matching, per-page snippets with highlight ranges, and `toJSON`/`fromJSON`.
- **Packets.** `anyOfGroup` is `"group"` or `"group/option"`, the same convention as
  `@freedomscan/regions`. The I-9 rule (List A, or List B and List C) is `"i9/a"` vs `"i9/bc"`.
  - Each document is used once.
  - Generic types (`other`, `form`, `certificate`) only count when the title mentions the
    requirement.
  - `maxAgeDays` uses `ageField` (a period counts from its end date).
  - Documents whose expiry date has passed count as expired.
  - In a group that is satisfied, the alternatives that were not used are reported as `found`
    with `documentIds: []` and `detail: "not needed: …"`.
- **Duplicates.** `contentHash` is SHA-256 of the normalized text (NFKC, case, accents,
  punctuation, whitespace). `simhash` is a 64-bit FNV-1a simhash over word shingles, with
  single CJK characters as tokens.

## Limits and TODO

- Natural-language queries ("receipts over $100 last month") are not parsed; only the structured
  syntax is (§8.8.4).
- `simhash` on short pages (under ~600 characters) can move 3–6 bits for one OCR error. For
  re-scans of short documents, use `findDuplicates(…, { maxDistance: 6 })` together with a
  type/date check.
- `PiiKind` has no Korean RRN or Japanese My Number kinds. The validators run during tax-id
  extraction, but `detectPii` cannot report those numbers.
- Field extraction is heuristic. It is tested on realistic synthetic OCR (see `test/`), not on a
  real scan corpus. Low-confidence fields are flagged for review rather than guessed silently.
- The built-in folder names in `pipeline.ts` are a fallback. The app should name folders through
  `@freedomscan/i18n`.

## Tests

`pnpm --filter @freedomscan/core test` (Vitest, `--maxWorkers=2`). The fixtures in
`test/fixtures.ts` include:

- receipts: a US Costco receipt, a Taiwan e-invoice receipt, a Japanese 領収書
- a W-2, a PG&E bill and a lease
- an ICAO passport specimen MRZ (TD1, TD2 and TD3, including noisy OCR)
- CN and TW id numbers
- I-9 and US rental packets
- search in English and Chinese
- naming in en, zh-Hant and ja
- sanitizer edge cases
- more types: invoice, bank statement, pay stub, insurance, warranty, exam, business card,
  contract, medical record, certificate
