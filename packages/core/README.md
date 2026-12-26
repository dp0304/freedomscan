# @freedomscan/core

The document "brain" of Freedomscan (§8.3 steps 4–9, §8.2, §8.6, §8.8, §8.13–§8.15, App. A–D).
It is pure ES2022 TypeScript with no I/O and no Node or DOM APIs, so it runs on React Native/Hermes,
in browsers and on the server. It uses nothing of `Intl` (Hermes knows `\p{…}` and lookbehind, but no
`Intl.Segmenter`). `crypto.getRandomValues` is used only when it exists. Given the same input and
`now`, the output is always the same.

## API

Everything without a path of its own comes from `@freedomscan/core` (`src/index.ts`).

| Area | Exports | Module |
|---|---|---|
| Classification (§8.2) | `classifyDocument` | `classify.ts`, `lexicon.ts` |
| Extraction (App. A) | `extractFields`, `KEY_FIELDS`, `missingKeyFields`; `guessLocale`, `placeOf` (where a paper is from), `writingOf` (its script) | `extract/*`, `util/place.ts`, `scripts/letters.ts` |
| MRZ (ICAO 9303) | `parseMrz`, `findMrz`, `mrzCheckDigit`, `normalizeMrzLine` | `mrz.ts` |
| Naming (App. B) | `buildDocumentName`, `buildDocumentTitle`, `sanitizeFileName`, `uniqueFileName`, `TYPE_WORDS` | `naming.ts` |
| Filing (§7.3, §8.8.5) | `defaultFolderKeyFor`, `planDefaultFolders`, `evaluateRules`, `applyRule`, `ruleMatches`, `rulesInOrder`, `ruleLike`, `suggestRule`, `knownSenders`, `knownPeople`, `normalizeVendor` | `filing.ts`, `senders.ts` |
| Rules somebody makes in an app | what the moves by hand say: `noHabits`, `parseHabits`, `noteOf`, `withMoves`, `proposalAfter`, `turnedDown`, `exampleRules`; a rule as a sentence: `ruleText`, `offerText` | `filing-habits.ts`, `filing-words.ts` |
| Personal data to black out (§8.4) | `detectPrivate`, `PRIVATE_KINDS`, `privateMayHide`, `personNames` | `private.ts`, `people.ts` |
| Numbers of people (§9.1) | `detectPii`, `redactText`, `maskValue`, `defaultSensitivity`, plus validators (`isValidCnResidentId`, `isValidTwNationalId`, `isValidUsSsn`, `isValidIban`, `luhnValid`…) | `pii.ts` |
| Duplicates (§8.3 step 8) | `normalizeText`, `contentHash`, `simhash`, `hammingDistance`, `findDuplicates` | `dedupe.ts` |
| Reminders (§8.15) | `generateReminders`, `remindersAfter`, `fireDates`, `nextFireDate`, `leadTimeDate`; `calendarFile` (ICS) | `reminders.ts`, `calendar-file.ts` |
| Search (§8.8.4) | `parseSearchQuery`, `tokenize`, `SearchIndex`, `matchesFilters`, `FIELD_ALIASES`, `resolveDocumentType`, `searchSnippets`; folding: `searchFold`, `searchText`, `searchVariants` | `search.ts` |
| Questions (§8.8.4) | `readSentence`, `answerSentence`, `bestAnswers` | `sentence.ts` |
| Two papers side by side (§8.4, §8.8.3) | `compareDocuments` | `@freedomscan/core/compare` |
| Packets (§8.13, App. D) | `matchPacket`, `isPacketComplete` | `packets.ts` |
| Forms (§8.14) | `readForm`, `fillFromCard`, `cardChoices`, `dateFor`, `takesDate`, `cardOffers`, `learnFromForm`, `isOpenForm`, `isSensitiveKey` | `forms/*` |
| A person's card and a form being filled in | `draftsOf`, `personsOf`, `withValues`, `needsConsent`…; `planCard`, `countBlanks`, `neighbour`, `changedFields`… | `@freedomscan/core/cards`, `@freedomscan/core/sheet` |
| Mistakes (§8.6) | `scheduleReview`, `dueMistakes`, `newMistakeSchedule`; fields and name of a question that goes into the book: `mistakeFields`, `mistakeTitle` | `mistakes.ts` |
| Homework without a model (§8.6) | `gradeArithmetic`, `solveArithmetic`, `summarizeGrades` | `grade/*` |
| Proofreading, replacing, changes in a text | `proofread`, `findAll`, `planReplace`, `coeditByRules`, `applyEdits`, `diffText`, `amountToWords` | `proof/*` |
| Pipeline | `processCapture`, `documentDateFor`, `defaultFolderPath`, `DEFAULT_FOLDER_NAMES` | `pipeline.ts` |
| Export (§8.9.2, §8.9.7) | `toSidecarMarkdown`, `toCsvIndex`, `csvCell`, `yamlScalar` | `sidecar.ts` |
| Ids | `newId` (monotonic ULID), `ulidTime`, `isUlid`, `sha256Hex` | `ulid.ts`, `util/sha256.ts` |

The contract signatures from the original stub are unchanged. Extra parameters are all optional:

- `classifyDocument({ now })`
- `parseMrz(lines, { now })` and `findMrz(pages, { now })` (used for century inference)
- `detectPii(input, { now })`
- `defaultFolderKeyFor({ available })`
- `suggestRule(history, { existing })`
- `generateReminders(doc, { utcOffsetMinutes, before })`; `before`: the reminders the document has. One the user turned off stays off, one with other lead times keeps them
- `fireDates(spec, now, { hour, utcOffsetMinutes })`: all notification times still to come; `nextFireDate(…)`: the first of them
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
  - keyword lexicons in 10 languages, and word lists for papers in Cyrillic, Greek, Arabic, Devanagari
    and Thai letters (`scripts/kinds.ts`)
  - structure signals: MRZ, valid CN/TW id numbers, line items, questions, contact blocks, form
    blanks
  - the heading (`TITLE_KINDS`): 「晴光診所 轉診單」, 「在學證明」, 「會議紀錄」 say what they are, but only at the top and with nothing
    else in the line than who wrote it; 「請攜帶學生證」 is no student's card
  - a prior from the capture mode (`MODE_DEFAULT_TYPE`)

  The scores go through a softmax with an "unknown" floor, so a page with no evidence gets type
  `other` with low confidence. The result also carries alternatives and `signals`.
- **Extraction.** Values are found by labels in 10 languages, looking on the same line, then the
  same row, then the line below (aligned under the label). On top of that are type-specific rules:
  - receipts: total vs subtotal arithmetic, tax, JP `¥3,300-`
  - dates: ROC and Japanese eras, month names in 6 languages; the paper itself settles D/M/Y or M/D/Y
    (a 27 can only be a day), and a day that stays open is one to confirm
  - travellers' declarations: name, passport, nationality, birth date, flight and date from boxes
    whose titles stand above, beside or in two languages
  - money: symbols and ISO codes; a paper from abroad says itself whose money it is (`AED`, `Rs.`, `S/`, `zł`), whoever
    reads it: characters that only the mainland writes make `¥` and 元 the yuan in Taipei and Tokyo, too, and in English
    Osaka or Shenzhen on the paper decides. Where nothing does (`yenOrYuan`), the reader's language is taken and the user asked
  - a rent by the year becomes a twelfth of it, and one to confirm
  - periods are stored as ISO intervals (`2026-10-15/2026-11-13`) or as months

  Contracts and leases compute `noticeDeadline` as end date minus the notice period, using
  calendar months.
- **Whose name it is** (`extract/nobody.ts`, `extract/stamp.ts`, `util/title.ts`). Names decide which folder a paper goes to,
  so every one passes the same gate before it becomes a field, a sender or a person: the words of a stamp (「發票專用章」, "PAID"),
  the title of a box or a column (「名」, "Terms"), a sum, an address, "Table 12" are nobody, and what the paper calls itself is cut
  off behind a name (「晴光診所 初診病歷表」, "Lakeside Family Medicine New Patient Form"). An empty field is better than such a word.
  On a mainland invoice the place tells buyer and seller apart, also when only one of them was read. `isNobody` is exported
  for readers that find names in their own ways.
- **Other scripts** (`scripts/`, `extract/clauses.ts`). Papers in Russian, Ukrainian, Greek, Arabic, Persian, Hindi and
  Thai are filed, named and reminded of like the others, and so are the commonest kinds in Bulgarian, Serbian, Macedonian,
  Belarusian, Kazakh, Kyrgyz, Mongolian, Marathi and Nepali, which share their letters with one of them. A paper in Latin
  letters or in Chinese, Japanese or Korean never gets there.
  - `find.ts`: words end where the letters and vowel signs of their script end; `*` stands for any ending (`договор*`),
    the Arabic article and the letters that grow onto a word are allowed for, Thai is searched as pieces. Case, ё/е,
    tonos, harakat, forms of alef and ya are the same; capitals that look alike in two alphabets are, too.
  - `calendar.ts`: month names in all their cases, Buddhist years (2569, short 69), Persian solar years. An Islamic year
    counts only with ours beside it, and a Nepali one (२०८३) is left out: it is not converted. Digits ٠-٩, ۰-۹, ०-९ and ๐-๙.
  - `countries.ts`: whose riyal, dirham, dinar or rouble it is, by the other signs of the country on the paper.
  - Contracts are prose: `clauses.ts` gives every amount to the word next to it, and finds who signs by
    «именуемый … «Арендодатель»», "(طرف أول مؤجر)" or "ผู้ให้เช่า:".
    On a form the first and the last day stand in boxes of their own: the last is the one below the first, not the day
    the tenant's card ends. A rent by the year is shared out over the months and shown for a look.
  - What has a day to be paid by is a `bill`, a fine and a notice of a premium, too. Papers of a marriage or a car are
    certificates, a power of attorney is `other`.
- **Korean, Spanish, Portuguese, Italian.** `speechOf` (`util/speech.ts`) tells from the words, tax numbers and letters of a paper
  whether it is in one of these. What follows only runs then, so papers in other languages never meet it.
  - Korean (`util/hangul.ts`, `extract/korean.ts`): titles set wide (「영 수 증」, 「성 | 명」) are put together, the two sides of a
    세금계산서 told apart, sums in words read (금 일백이십만원정). A name is a family name and what follows; 「이상민」, 「한도윤」
    are people though they begin like 「이상」, 「한도」. A person's number is hidden as `id_number`.
  - Clauses (`extract/prose.ts`): who signs, from when to when, how much, the notice and whether it renews itself, out of the
    sentences of a lease or a contract ("en adelante el ARRENDADOR", "doravante designado", 「(이하 "임대인"이라 한다)」).
  - Nobody's label (`extract/house.ts`): the school, office, clinic, club or bank a paper is from, by its name at the head, in
    front of "certifica que" or at the foot (「예시초등학교장」), and who signed a receipt for the rent.
  - Whose peso or real it is follows from the tax number, the form of the firm and the towns on the paper (`util/place.ts`).
  - A day that is counted (the last one of a lease "for a year"), a rent out of a yearly sum and a value without a label of its
    own are marked for a look.
- **Review flags.** `extractFields` sets `needsReview` on fields below `CONFIDENCE.high`. A value with
  one doubtful character (`OcrWord.low`), an amount that lost its sign or its cents, and a value whose
  readings disagree stay below it, however clear the label is.
  `processCapture.needsReview` is also true when the type confidence is low or a key field is
  missing (`KEY_FIELDS`, for example a receipt without a total).
- **Names.** File names follow App. B:
  - `2026-03-14 Receipt Costco 83.20`, `2026-11 PG&E Bill`
  - `Passport Wang Ming exp2031` / `護照 王小明 2031`
  - `2026 W-2 Acme Inc`, `2026-12-18 數學 考卷`, `ID Photo US Passport 2026-12-20`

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
  Simplified Chinese are folded together, so 帳單 finds 账单. Thai is indexed in pairs of letters, Arabic with and
  without its article; case, accents, harakat and the kind of digits do not matter. Queries are AND, with an OR fallback.
  The index also supports phrases, `-exclusions`, filter aliases (`expires:` covers expiryDate,
  validUntil, warrantyExpiry, renewalDate, the end of a lease and the due date of a bill; `amount:`,
  `vendor:`, `date:`, `due:`, `year:`), year/month prefix matching, per-page snippets with highlight
  ranges, and `toJSON`/`fromJSON`. Amounts are read as people type them (`amount>12,50`);
  `parseSearchQuery(q, locale)` needs the reader's language only for "1.234".
  An index that keeps folded texts and looks for pieces of them, as the server's does, folds with `searchText`: "㈱" becomes
  (株) and "ß" ss, signs a word is the same without are gone, and the length changes. Where a match has to be shown in the
  text, `searchFold` keeps the length.
- **Questions.** "上個月麵包店的收據在哪裡", "where is my lease from last year": `readSentence` takes out the kind of paper
  (named in any of the ten languages) and the time, drops what says nothing (Chinese and English), and of the rest any
  word counts. `answerSentence` puts the best first; a kind or a time is no condition when nothing would be left.
- **Filing rules.** The first rule that fits, from top to bottom, decides (`rulesInOrder`, `evaluateRules`). After three papers of
  the same kind or sender that somebody put into the same folder, `proposalAfter` offers a rule. An offer without an
  answer comes back after two more papers, three times at most; one that was turned down never does. Which papers were
  placed by hand and which by a rule is remembered apart: no rule moves the first ones.
- **Two papers.** `compareDocuments(first, second, { exact })` says what one paper has that the other doesn't, word by word.
  - Amounts, days and numbers come whole, with the words around them and their places on both pages. 1,200 and 1200, 臺 and
    台, another line break are no difference. A paragraph that moved is told once (`moved`).
  - A clause that is taken out is one change; the numbers of those that follow are told apart (`numbering`).
  - Give it pages of `toComparePages` (`@freedomscan/ocr/documents`): they have the worst character of each word and each
    seal as a line of its own. Say `exact` for a side whose words stand in the file. For a photo, what may only be a
    mistake of the reader is marked (`doubt`), so that somebody looks at the picture.
  - `alike` near 0 means these are two different papers. `beside` and `over` lay one page over the other.
  - Measured on 24 pairs of made-up papers with 150 changes: between two files all of them and nothing else; between a file
    and a photo of the other one 146, and 2 that were none, both marked as doubtful. A hundred pages take a few seconds.
- **Packets.** `anyOfGroup` is `"group"` or `"group/option"`, the same convention as
  `@freedomscan/regions`. The I-9 rule (List A, or List B and List C) is `"i9/a"` vs `"i9/bc"`.
  - Each document is used once.
  - Generic types (`other`, `form`, `certificate`) only count when the title mentions the
    requirement.
  - `maxAgeDays` uses `ageField` (a period counts from its end date).
  - Documents whose expiry date has passed count as expired.
  - In a group that is satisfied, the alternatives that were not used are reported as `found`
    with `documentIds: []` and `detail: "not needed: …"`.
- **Forms.** `fillFromCard` says for every blank of a form which value of a person's card belongs there, in the notation
  the form asks for: the order of a date, 民國 years, a name in parts, a street apart from its city, sex as a word, a
  letter or a box. Labels are understood in ten languages.
  - The worst fault is a wrong value. What asks for somebody else (緊急聯絡人, father, employer, "for office use only")
    gets nothing; the second of two equal labels gets nothing unless it is clear whose it is.
  - `sure: false` with a `doubt` marks what deserves a look, `missing` what the form asks for and the card doesn't have.
  - A signature is never filled in.
  - `cardOffers` makes a card from a passport, an ID card or a driving licence. Each value is one to confirm.
  - `learnFromForm` tells what was typed into a form and is worth keeping on the card (the telephone, the address), if it
    is about the same person and has the shape of such a value.
- **Duplicates.** `contentHash` is SHA-256 of the normalized text (NFKC, case, accents,
  punctuation, whitespace). `simhash` is a 64-bit FNV-1a simhash over word shingles, with
  single CJK characters as tokens.
- **Hiding personal data.** `detectPrivate` says where on the pages it stands who somebody is: names, days of birth,
  addresses, telephones, the numbers of cards, passports, policies and accounts. A title and something that may be its
  value are enough, since a box too many is taken away with a tap. Firms and offices get none.
  - In Cyrillic, Greek, Arabic, Devanagari and Thai letters (`src/scripts/private.ts`) it is measured on 179 made-up
    papers. Of the names 98 % get a box in the text and 94 % on a photo (88 and 62 % on the papers held back), of the
    numbers 96 and 91 % (78 and 50 %), of the addresses 83 and 93 %. So people should look before they send:
    `privateMayHide(pages)` is true for such a paper, and the apps then ask for a look at every page.
  - In Korean, Spanish, Portuguese and Italian (`src/private-tongues.ts`) 19 % got a box before. Now 79 of 80 do on the 32 papers
    held back (76 of 77 on a photo), and at first sight 90 of 94 did on forty later ones. A given name that everybody knows is
    enough there. `privateMayHide` is not true for these papers. The name on a business card gets no box, as in the other languages.

## Limits and TODO

- In a question an amount is only a word: "receipts over $100" finds what has 100 on it, `type:receipt amount>100` what
  was meant. Times and filler words are known in Chinese and English; in other languages every word counts.
- A comparison is about words. It says nothing about signatures, pictures or the layout, and nothing about a word that
  the reader got wrong in the same way on both photos.
- A rule for somebody's papers goes by the name on them as it was read: a sender the reader misses is no sender.
- `simhash` on short pages (under ~600 characters) can move 3–6 bits for one OCR error. For
  re-scans of short documents, use `findDuplicates(…, { maxDistance: 6 })` together with a
  type/date check.
- `PiiKind` has no Korean RRN or Japanese My Number kinds. The validators run during tax-id
  extraction, but `detectPii` doesn't report those numbers, and `detectPrivate` hides a Korean one as an `id_number`.
- Field extraction is heuristic. It is measured on 157 made-up papers that were photographed and read
  (`packages/ocr/bench/papers.ts`), not on a corpus of real ones. Low-confidence fields are flagged for
  review rather than guessed silently.
- For the other scripts 83 made-up papers measure it (`bench/papers.ts --scripts`). On the 29 that were not looked at
  while the rules were made, 91 % of the fields are right when the text is, and 79 % from a photo; every paper gets the
  right type. 56 more (`--later`) were read once before a rule was touched for them: 69 and 84 % of their fields came out
  right from the text, 58 and 71 % from a photo. 40 are in languages that share their letters with a larger one
  (`--neighbours`): 80 % and 70 % of the fields in the last 15 at first sight. Of 135 more, typed in other layouts and
  never photographed, 116 got the right type at first sight; what the others showed is repaired and tested. `isOpenForm`
  and the forms (`forms/*`) know no labels in these scripts yet.
- Korean, Spanish, Portuguese and Italian are measured on 239 made-up papers (`--tongues`, `--tongues-later`), by the hand that
  made the rules. So look at the ones no rule had seen: of the last 39 bills and slips 82 % got the right type at first sight
  (69 % with the rules from before) and 88 % of their fields were right (66 %), of the last 28 papers from beside the bills
  (wages, accounts, transfers, cards) 93 % (64 %) and 80 % (63 %). A lease has no field for the tenant, who stays among the
  words.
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
- questions in Chinese and English (`test/sentence.test.ts`), rules and what moves by hand say (`test/rules.test.ts`,
  `test/filing-habits.test.ts`)
- pairs of papers: amounts, days, clauses that moved or are gone, tables, seals, doubtful words (`test/compare.test.ts`)
- names: stamps, boxes, titles behind a name, whose name it is on an invoice, and 60 names that look like such words (`test/names.test.ts`)
- sanitizer edge cases
- 38 papers in 16 languages with Cyrillic, Greek, Arabic, Devanagari or Thai letters (`test/script-papers.ts`, half of them as read from a photo), and
  their words, digits, calendars and signs for money (`test/scripts.test.ts`)
- 46 papers in Korean, Spanish, Portuguese and Italian (`test/tongue-papers.ts`, half of them as read from a photo), and what
  is particular to each (`test/tongues.test.ts`)
- more types: invoice, bank statement, pay stub, insurance, warranty, exam, business card,
  contract, medical record, certificate
