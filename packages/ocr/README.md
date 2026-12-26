# @freedomscan/ocr

Text recognition that runs on the device: PP-OCRv6 (Apache-2.0) finds and reads the text, TypeScript
turns it into a document: reading order, titles, paragraphs, lists, tables, figures, stamps, headers
and footers. On top of that: invoices and bank statements. `@freedomscan/pdf/office` writes the
result as Word, Excel, PowerPoint, HTML, Markdown, CSV and text.

No Node, DOM or React Native APIs in the core: it runs in a worker, in Node and in browsers from
Chrome 91 and Safari 16.4 on.

## API

The names and shapes here are a contract; later changes only add optional fields. All types are in
[`src/types.ts`](src/types.ts) and [`src/finance/types.ts`](src/finance/types.ts), with comments.

Everything that takes a document takes any of these (`DocInput`): an `OcrDocument`, a list of them,
or the stored pages alone (`DocPage[]`).

### Read a page

```ts
import { createOcrEngine, sessionRuntime } from "@freedomscan/ocr";

const ocr = createOcrEngine({ runtime });                       // runtime: see "Runtime"

const doc = await ocr.read(image);                              // RgbaImage → OcrDocument with one page
doc.pages[0].blocks;                                            // titles, paragraphs, lists, tables, figures, stamps
doc.pages[0].lines;                                             // every line with box and confidence

const book = await ocr.readPages([image1, () => load(2)], {     // several pages; functions are called one by one
  signal,
  onProgress: (share) => {},                                    // 0..1
});

const part = await ocr.read(image, { region: [x0, y0, x1, y1] }); // only this part; boxes stay in page px
const line = await ocr.readLine(image, [x0, y0, x1, y1]);         // one line or word, no detection: TextLine | null
const { rotation } = await ocr.uprightTurn(image);              // which way is up, from at most 12 lines: { rotation, confidence }
await ocr.dispose();
```

`ReadOptions` (all optional): `region`, `page` (number of the first page, default 1), `autoRotate`
(default true), `layout: "full" | "text"` (`"text"` skips tables, figures and stamps: faster),
`minConfidence` (default 0.5), `maxSide` (detector size, default automatic), `dpi`, `scripts` and `main`
(see "Other scripts"), `signal`, `onProgress`.

`image` is an `RgbaImage`, or a `PageSource` `{ pixels, width, height, ref }` when the runtime reads
the file itself: `width` × `height` is then the size of the file, and `pixels` may be a smaller copy
for the layout. A copy of 2000 px on the longer side gives the same result as the full picture on 67
of the 72 bench pages; with 1600 px it is 53, and what differs is the weight or the typeface of
single lines and a few blanks.

Boxes refer to the upright page. When `page.rotation` is not 0, `toPictureQuad(page, box)` gives the
place in the picture as it was handed in, which is what `readLine` and native modules expect.

**Turning a page that was read.** When its picture is turned clockwise by `turn`, only one number
follows; boxes, tables and text stay as they are, because they belong to the upright page:

```ts
const moved = { ...page, rotation: (page.rotation - turn + 360) % 360 };
```

Every export of `moved` with the turned picture equals the one from before, byte for byte. A page
that is cropped or straightened again has to be read again.

`layoutPage({ page: 1, width, height, lines, pixels })` builds the structure again from lines that
were read before, without the models. For lines that come out of a file (the text of a PDF) say
`exact: true`: they are what the file says, and no character is put right. Without it a page that is clearly
in Traditional Chinese or Japanese loses its strays from the other script (金额 on an invoice from Taiwan
becomes 金額), which is right for a reader's mistakes and wrong for a file that says so.

### Other scripts (`@freedomscan/ocr/scripts`)

The base reader knows Chinese, Japanese, English and other languages in Latin letters. For six more scripts there are
readers to download, one file each: PaddleOCR's PP-OCRv5 mobile recognizers (Apache-2.0), pinned with their checksums in
[`src/scripts/models.ts`](src/scripts/models.ts). They take the same lines and answer the same way as the base one.

| | Reader for | MB |
| --- | --- | --- |
| `kore` | Korean | 13.4 |
| `cyrl` | Russian, Ukrainian, Bulgarian, Serbian, Kazakh and others in Cyrillic letters | 8.0 |
| `thai` | Thai | 7.9 |
| `arab` | Arabic, Persian (not Urdu: one letter in five comes out wrong) | 8.0 |
| `grek` | Greek | 7.8 |
| `deva` | Hindi, Marathi and others in Devanagari letters | 7.9 |

```ts
import { SCRIPT_READERS, scriptOf } from "@freedomscan/ocr/scripts";

const doc = await ocr.read(image, { scripts: ["kore"] });   // the readers that are here
doc.pages[0].wants;                                         // "cyrl": nobody here can read this page; offer that reader, then read again
await ocr.read(image, { scripts: ["kore"], main: "kore" }); // somebody said it is Korean: its reader looks at every line
SCRIPT_READERS.cyrl.net;                                    // { name, bytes, sha256, urls }: from the publisher, else from a mirror
scriptOf("ru-RU");                                          // "cyrl"
```

- **What the base reader is sure of stays as it is.** Only lines in doubt go further. A small network (26 KB, part of the
  package, trained on drawn text) looks at their picture and says which script it is; that reader reads the line, and the
  better of the two readings counts. So one page may hold Korean with English and Chinese in it. Pages in the languages the
  base reader knows come out the same with all six readers installed, letter by letter.
- **A page asks for a reader (`wants`)** only when much of its text could not be read and its lines agree on the script.
- **Letters that look like Latin ones**: a Cyrillic or Greek line can be read by the base reader with great confidence and
  be nonsense ("Уважаемая" → "YBaxaeMaa"). Such a page is known by its other lines and by the small network.
- **Right to left** (`src/scripts/arabic.ts`): the Arabic reader gives the letters as they stand on the paper and loses what
  is not Arabic between them: numbers, Latin words, full stops. Their ink shows where they are; they are read by
  themselves and put back, and then the line is put in the order it is read in. The text of a line is always in reading
  order. A page that is mostly Arabic is laid out in the mirror: its columns, tables and tabs begin at the right.
- **Eastern digits** (`src/scripts/digits.ts`): the base reader does not know ٠-٩ and ۰-۹, and the Arabic one gets 43 % of
  such numbers right. A net of our own (31 000 weights, 32 KB, part of the package) reads nothing else: 132 of 134 numbers
  on the bench's papers, also from a photo and from a picture 1200 px high (the two others are telephone numbers whose
  groups it gives as they stand). It looks where an Arabic line has ink and no letter, and at the cells of an Arabic page
  that nobody took for words; it also finds the rows of noughts the text finder overlooks. 2 ms each on a computer; a page
  without such digits costs it eight looks. It was trained on 140 000 strips drawn in Chrome with 48 typefaces.
- `src/letterforms.ts` has the widths and heights of the letters of these scripts, from which the layout takes type sizes.

### What a page holds

`DocPage` = `blocks` in reading order (`text`, `table`, `figure`, `stamp`) over `lines`. Optional
fields that a screen or an export may use:

| Field | Meaning |
| --- | --- |
| `DocPage.rules` | separating lines printed across the page |
| `DocPage.wants` | the page is in a script that no reader here knows: the one to download for it |
| `DocPage.rtl` | read from right to left (Arabic): column 0 of a table is the rightmost one, and `columnEdges` count from the right side of the page; `columnsAcross(page, table)` gives them as places on it |
| `TextLine.script` | read by the reader for this script, not by the base one |
| `TextBlock.runs` | parts in another weight or colour than the block's `style` |
| `TextBlock.fill`, `TableCell.fill` | background colour, when it is not the paper's |
| `TextBlock.tabs` | where the pieces after each `"\t"` start, px from the left edge of the column |
| `TableBlock.lineColor`, `lineDashed` | how the printed lines look |
| `TableBlock.continues` | id of the table on the page before that goes on here |
| `TableCell.vertical` | text from top to bottom in a page that is read across |

Ids: blocks are `p1b3`, table cells `p1b3r0c2`. They are stable for the same reading, so a
translation or a correction can come back by id.

### Work with a document

Everything in this section and the next one, except `cropBlock`, is also exported by `@freedomscan/ocr/documents`,
without the networks and the imaging library: import it from there in screens.

```ts
import {
  mergeDocuments, documentText, documentTables, tableGrid, textUnits, withTexts,
  lineWords, lineChars, toOcrPages, toComparePages, documentWords, cropBlock,
} from "@freedomscan/ocr";

mergeDocuments([docA, docB]);        // one document: pages renumbered, tables linked across pages, repeated headers and page numbers marked
documentText(doc);                   // plain text in reading order (cells separated by tabs)
documentTables(doc);                 // TableBlock[] with tables that run over several pages joined
tableGrid(table);                    // string[][], merged cells filled at their top-left position

textUnits(doc);                      // [{ id, text, page, box, role }]: every paragraph and cell, for translation, proofreading, editing
withTexts(doc, { p1b0: "New text", "p1b2r0c1": "12.50" });   // a copy with those texts replaced; layout stays

lineWords(line);                     // TextWord[]: Latin words and single CJK characters with boxes
lineChars(line);                     // TextChar[]

toOcrPages(doc);                     // OcrPage[] of @freedomscan/core (search, classification, fields)
toComparePages(doc);                 // the same for `compareDocuments` of @freedomscan/core/compare: with the worst character of each word, a seal as a line of its own
documentWords(doc);                  // per page [{ text, box }] normalized 0..1, for `imagesToPdf` (searchable PDF)
cropBlock(image, page, block);       // the picture or stamp of a block as RgbaImage; stamps on transparent ground, without the print under them
```

### How wide a text is (`@freedomscan/ocr/metrics`)

Widths of characters in common fonts, for whoever has to know where a word stands and has no canvas: the layout takes type
sizes from them, the Word files keep their line breaks, and the words of a PDF get their places (a PDF tells only how wide a
whole piece of text is). `charWidth`, `textWidth` and `countLines` in em; `sharesOf(chars, serif, pitch?)` gives each
character its share of a line, `pitchOf` tells a font of fixed pitch.

### Other words in the same places (`@freedomscan/ocr/pieces`)

What a translation needs to know about a page, without the networks:

```ts
import { jobsOf, pageIn, pieceAt, piecesOf, wordsIn } from "@freedomscan/ocr/pieces";

const pieces = piecesOf(page);           // [{ id, text, kind, … }]: paragraphs, titles, cells, labels, in reading order
const texts = { p1b0: "租賃契約" };       // what came back; a piece without one stays as it is printed
jobsOf(page, pieces, texts);             // what comes off the paper and where the new words may go: for `setWords` of @freedomscan/studio/words
pageIn(page, pieces, texts);             // the DocPage in the other language, for Word files and plain text
wordsIn(page, pieces, places);           // the words of the page as it looks now, for the text layer of a PDF
pieceAt(places, x, y, aspect, reach);    // the piece under a finger
```

### Invoices and bank statements

```ts
import { readDocumentFields, readInvoice, readStatement, parseInvoiceQr, amountInWords, parseAmountInWords, checkTaxId } from "@freedomscan/ocr";

const { fields, invoice, statement } = readDocumentFields({ doc, type: "invoice", qr }); // for the library

const invoice = readInvoice(doc, { qr });      // Invoice; `qr` = text of the QR codes on it, if you scanned them
invoice.total?.value; invoice.seller.taxId?.value; invoice.items;
invoice.checks.filter((c) => !c.ok);           // what does not add up

const statement = readStatement([page1, page2]);   // BankStatement; pages or documents in order
statement.rows.filter((r) => r.issues.length);     // rows to look at

parseInvoiceQr("01,10,031001900111,12345678,…");   // InvoiceQr | null
amountInWords(99940.8, "zh-Hans");                 // "玖万玖仟玖佰肆拾元捌角整"
parseAmountInWords("壹拾贰万元整");                 // 120000
checkTaxId("91310000…");                           // { scheme: "cn_uscc", valid: true }
```

Values are `Found<T>`: `{ value, text, confidence, page, box, source }`. A check that agrees (大寫
against digits, lines against totals, tax-id check digits, QR code against print) raises the
confidence of the values it covers to 0.97 or more, one that fails lowers it to 0.6 or less; below
0.8 a screen should ask. Where the QR code and the print differ, the code wins (`source: "qr"`, 0.85)
and `qr_matches_text` fails. Numbers come in one spelling: `number.value` of a Taiwanese invoice is
`AB12345678` (as in its QR code), `number.text` is what is printed (`AB-12345678`).

`@freedomscan/ocr/finance` has what a screen for them needs: which values to ask about and why
(`doubtsOf`), corrections on top of what was read (`editInvoice`, `editStatement`), slips of a pile put
together page by page and twins found (`pileOf`, `doubles`), sums by currency (`sumsOf`), amounts as people type them (`parseAmount` reads
"8.399,91" and "1 234,5" too), and `settled`: what somebody looked at isn't coloured in the Excel file.

When somebody corrects a value, run the checks again on what stands there now. What was only compared
with the paper (a QR code, a printed total) keeps its answer as long as its values did not change:

```ts
recheckInvoice(changed, invoice);       // the same invoice with `checks` and the validity of tax ids as of now
recheckStatement(changed, statement);   // `issues`, `expectedBalance`, `totals`, `checks` and `flagged` as of now
```

`readDocumentFields` returns the same `Field[]` as `extractFields` of `@freedomscan/core` (keys of
`DOCUMENT_FIELDS[type]`, boxes 0..1, `needsReview`), but takes the values of invoices, receipts and
statements from the readers above, which see the tables. For other types it is `extractFields`.

The readers know the labels, columns and forms of firms of papers in Chinese, English, Japanese, German, French, Spanish,
Portuguese, Italian and Korean, and of those in Cyrillic, Greek, Arabic, Devanagari and Thai letters
(`src/finance/labels-other.ts`). On made-up papers `readInvoice` alone finds 85 of 99 values in Korean, Spanish, Portuguese and
Italian (61 before those words were added) and 145 of 189 in the other scripts (50), and 131 of 162 rows of goods. It leaves
out a seller that no label names on a paper in Korean or another script; core finds more of those, and `withFiled` puts them in.
Tax numbers with a check digit are checked for the EU, mainland China, Taiwan, Japan, Korea and Brazil.

### Formulas (`src/formula/`)

A picture of one formula → LaTeX, with a second network of its own (Pix2Text-MFR 1.0, MIT, 41 MB) that
apps download when somebody needs it (`pnpm --filter @freedomscan/ocr models` puts it into
`models/formula/` for a build of the web app, which runs it with `@freedomscan/ocr-web/formula`).

```ts
import { cleanLatex, findFormulas, FORMULA_MODEL, formulaSquares, inkMarks, inkPieces, oneFormula, readFormula, snapTo, wordParts } from "@freedomscan/ocr/formula";

const marks = inkMarks(page);                     // pieces of ink of a page (its longest side `INK_SIDE` at most), as fractions of it
findFormulas(docPage, marks);                     // where its formulas are, from the text that was read (or a PDF has)
snapTo(frame, marks, page.height / page.width);   // a frame drawn by hand, tightened to its ink
oneFormula(inkPieces(shot), width, height);       // the box of the formula when the picture shows nothing else | null

const squares = formulaSquares(image);            // RgbaImage of one formula → two grey pictures of 384 px | null (empty paper)

const net = {                                     // runs the graph once per picture
  async run(square, limit) {                      // `picture`: float32 [1,1,384,384], grey / 127.5 − 1; `limit`: int64 scalar
    const { ids, probs } = await session.run({ picture: tensorOf(square), limit });
    return { ids, probs };                        // a number and a probability for every token
  },
};
const { tex, trust } = await readFormula(net, squares);
// { tex: "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}", trust: "good" }

cleanLatex("\\frac { a } { b");                   // "\\frac{a}{b}": tidy, complete, and KaTeX can always draw it
wordParts([mathml]);                              // KaTeX's MathML → what is in a .docx, [name, content] each: formulas Word can edit

FORMULA_MODEL.files;                              // [{ name, bytes, sha256, urls }]
FORMULA_MODEL.graph;                              // "formula.onnx": has to lie next to the files
```

Every formula is read twice, cut a little differently. `trust` is `good` when both readings show the
same signs, typefaces aside, `check` when they differ in details (more than half of those are wrong:
show the picture next to it), and `none` when they have little in common, when the network was unsure
or did not come to an end. Then `tex` is empty: say that it could not be read instead of showing a guess.

`cleanLatex` also makes plain letters of upright and bold ones where the whole formula was typed like
other text (`2\mathrm{a}+3\mathrm{b}` → `2a+3b`); units, words, substances and vectors keep theirs.

**One graph.** The network writes a formula token by token, and every step needs 7 MB of what the
step before it left behind. `graph/build.py` therefore joins the encoder, the decoder and the loop
around it into one graph with standard operators (190 KB, opset 18), so that a runtime is called once
per picture. (With a call per token the phone app needs 14 ms for each, 6 of them for the network.)
Its weights stay in the three downloaded files: they are "external data" with offsets into them. The
app ships only the graph. To build it again (the same bytes every time):

```sh
python3 -m venv py && py/bin/pip install onnx numpy
py/bin/python -I src/formula/graph/build.py <folder with the three files and tokenizer.json> formula.onnx src/formula/tokens.ts
```

### Blanks of a form (`src/blanks/`)

What a printed form leaves open, and what belongs there: ruled and dotted lines, empty cells, rows of small
cells, boxes to tick, room between brackets and between 年, 月 and 日. No network; about a tenth of a second for a page.

```ts
import { findBlanks } from "@freedomscan/ocr/blanks";

const { blanks, textSize } = findBlanks({ page: 1, width, height, lines, pixels, fields }, { region: "TW" });
fillFromCard(blanks, card, { region: "TW", locale: "zh-Hant", today });   // @freedomscan/core
```

- `lines`: the words of the page, read or from the PDF itself (a Korean form on paper needs the reader `kore`, see
  "Other scripts"; without it no label is read); `pixels`: its picture, any size;
  `width` and `height` are those of the page the lines are measured in.
- `fields`: the fields of a fillable PDF (`listFormFields` of `@freedomscan/pdf`). Each becomes a blank with `field` set,
  named by the print around it; only without any print does the name for programs speak (`txtLastName` → "Last Name").
- A `FoundBlank` has its `label`, `kind`, `question` and `group` of the boxes that belong together, the `units` of a
  split date, and `parts`: the lines, cells or gaps it is written into, with the height at which letters stand.
- Whoever made a file with fields gave one to every blank: beside them only the place to sign is kept, with its date, also
  on the pages behind. So pass the fields of the whole file with every page. One or two fields say nothing about the rest.
- A page that is no form has no blanks: lines under headings, tables of an invoice, borders and answered lines are left out.

Where the words go on the page is `@freedomscan/studio/forms`, whose value goes where is `src/forms` of
`@freedomscan/core`.

### Export (`@freedomscan/pdf/office`)

```ts
import {
  documentToDocx, documentToXlsx, documentToPptx, documentToHtml, documentToMarkdown,
  documentToText, documentToCsv, invoicesToXlsx, statementsToXlsx,
} from "@freedomscan/pdf/office";

const images = (page: number) => loadPixels(uris[page - 1]);    // the pictures that were read; called page by page
await documentToDocx(doc, { images, codec });                   // editable: text flows, tables, pictures and stamps in place
await documentToDocx(doc, { mode: "exact", images, codec });    // every line where it was on the page
await documentToXlsx(doc);                                      // one sheet per table; sheets: "pages" | "single"
await documentToPptx(doc, { images, codec });                   // one slide per page: text boxes over a cleaned picture
await documentToHtml(doc, { images, codec });
documentToMarkdown(doc);
documentToText(doc);
documentToCsv(doc);                                             // all tables, or { table: id }

await invoicesToXlsx([invoice1, invoice2], { language: "zh-Hant" });   // summary sheet + one sheet with all lines
await statementsToXlsx([statement], { language: "zh-Hans" });          // typed rows, flagged rows marked
```

All return `Uint8Array` (or a string). `images` gets the page's place in the document (1, 2, …) and
returns the picture as it was read, in any size: the writers turn it by `page.rotation` themselves.
Without it pictures and stamps are left out.
`codec` is an `ImageCodec` of `@freedomscan/pdf`: `createCanvasCodec()` from
`@freedomscan/pdf/canvas-codec` in browsers and workers; the built-in one is plain TypeScript and slower.

PDFs with real text take the same way: `pdfToDocument(pdf)` gives an `OcrDocument` without
recognition, and `pdfToDocx`, `pdfToXlsx`, `pdfToPptx` use it.

### Runtime

A platform implements two calls (`OcrRuntime`): `detectText` (page → probability map) and
`recognizeText` (quads → token ids, time steps, probabilities). Where only raw tensors are
available, wrap two sessions:

```ts
const runtime = sessionRuntime({ detector, recognizer });       // ModelSession: { run(tensor), runArgmax?(tensor) }
```

For other scripts `recognizeText` gets `script`, and `sessionRuntime` a function `script: (id) => session` that is called
when a page needs that reader.

**Batches.** The recognizer reads a line a little differently when it is padded to the width of a
longer one. `sessionRuntime` therefore puts lines of similar width together (up to 8). The Android
module reads every line in a run of its own, padded only to the next multiple of 8 px: a batch size of
1, which is the right setting for phones. Of 4207 lines 86 came out differently that way, as often
better as worse, and every number below holds for both: 42 instead of 43 wrong characters on the clean
pages, 65 and 65 on the scans, the same invoices, statements and fields. Lines of mixed width must
not share a batch. Padding short lines to 320 px, as the model's own tools do, is not worth its time
(44 and 53 wrong characters).

`@freedomscan/ocr/node` has `createNodeOcr(modelsDir)` for tests and scripts. The character list is
part of the package, so apps only ship the two `.onnx` files (31 MB, `pnpm --filter @freedomscan/ocr
models`; revisions, checksums and licence are in [`src/models.ts`](src/models.ts)). The same command
fetches the readers for other scripts into `models/scripts` (53 MB) and the network for formulas into
`models/formula` (41 MB).

## Accuracy

`node bench/run.ts` renders 36 synthetic pages (letters, reports, papers, newspapers, vertical
books, ruled, borderless and striped tables, forms, 增值稅發票, 數電票, 統一發票, invoices, receipts,
statements of five banks) twice: clean at 200 dpi, and as a scan at 150 dpi, slightly turned, noisy and
unevenly lit. All names and numbers are invented. The first run needs the models and Chrome;
readings are cached, so later runs only repeat the layout. `--notes` lists what went wrong.

| | clean | scan |
| --- | --- | --- |
| Characters wrong | 0.2 % | 0.3 % |
| Pairs of blocks in the right order | 99.2 % | 98.3 % |
| Table cells right (text and place) | 96.8 % | 96.5 % |
| – of ruled, borderless and striped tables | 99.8 % | 99.7 % |
| – of forms | 100 % | 98.1 % |
| – of bank statements | 100 % | 99.6 % |
| – of invoices | 86.1 % | 84.3 % |
| – of receipts | 61.4 % | 67.1 % |
| Tables without a single mistake | 30 of 43 | 25 of 43 |
| Paragraphs exactly joined | 177 of 179 | 177 of 179 |
| Titles and headings found (wrong ones) | 52 of 55 (3) | 53 of 55 (4) |
| Stamps, figures found | 4 of 4, 1 of 1 | 4 of 4, 1 of 1 |

On the 296 made-up papers of `bench/papers` (short pages with few wrapped lines) two texts are run together 36 times on
clean pages and 41 times on photos, one is torn 22 and 28 times, of some 1,700. What tells them apart where every line seems
to reach the edge: the paper going on at the right, the distance of the lines, a label or a number in front, a sentence that
has ended. Titles in the middle of the page are found as such whatever text stands below them (243 of 247).

Invoices and receipts score low because their pages contain rows and borders that cannot be seen: a
filler row above 合計, or label and amount of 價稅合計 in two cells without a line between them. In
the exported files the amounts stand in their columns.

On the same pages `readInvoice` returns all 186 values right in both conditions, `readStatement` all
rows, and `readDocumentFields` 75 of 75. The type size is off by 1.3 % (clean) and 0.6 % (scan) in the
median. These are the pages it was built with: expect less on layouts it has not seen, and on photos
that were not flattened. From photos of an old VAT invoice under two stamps and of a till slip with 22
goods (scenes `invoice-*` and `receipt-full-*` of `packages/imaging`, easy and medium), taken through
the app's own scan, every sum, party and line of goods is right. From the hard and the low-resolution
photo of the invoice only the total written in words comes out, and only nearly right (99940 and 99904
for 99940.80); its confidence is below 0.8, so a screen asks for a look.

Time per page outside the models (Apple M-series, V8, picture ≤ 2400 px): structure 61 ms in the
median, 84 ms at most; Word 1–15 ms, Excel 1–2 ms, PowerPoint 48–145 ms, fields 2–8 ms, everything
else below 10 ms. The models take 1.1 s per page in Node with four threads.

### Everyday papers (`bench/papers`)

`node bench/papers.ts` asks what the user sees: is the type right, is the name one a person would give,
is each field right, and does the app ask where it is not sure. 157 made-up papers of all types from
Taiwan (36), mainland China (40), Hong Kong (18), the US (39), Japan (11), Germany (7) and France (6)
are printed, photographed (simulated: slant, curl, blur, shadow, noise) and read. "Photo" is a steady
one by daylight, "poor" one in a hurry in the evening.

| | clean | photo | poor |
| --- | --- | --- | --- |
| Type right | 100 % | 100 % | 97 % |
| Name good | 97 % | 99 % | 74 % |
| Fields right (780) | 99 % | 99 % | 82 % |
| – wrong or missing | 1 % | 0.3 % | 16 % |
| Wrong without a question | 0 | 0 | 3 |
| Tables with the rows and columns of the print | | 131 of 152 | |

The faults were repaired on the readings of these same papers, so expect less on layouts it has not
seen; "poor" shows what is left when the letters themselves go wrong. `test/papers.test.ts` repeats the
"photo" column from kept readings in two seconds.

**Photos that were not cut out.** On a photo taken from the side the rows open like a fan and the columns lean. `layout/level.ts`
reads from the lines how the camera was held, lays the page out as it looks from above and puts everything back: boxes are
those of the photo. And the dark table around a paper is no picture any more that swallows its text. 142 invoices, receipts,
bills and statements of these papers, and 74 Korean, Spanish, Portuguese and Italian ones that were not used while this was
made, read as photographed:

| | goods found with their amount | seller | total |
| --- | --- | --- | --- |
| up to 24° from the side, the 142 | 78 % (11 % before) | 51 % (26 %) | 90 % (84 %) |
| – the 74 | 87 % (8 %) | 56 % (13 %) | 88 % (81 %) |
| from above, on a dark table, the 142 | 77 % (25 %) | 52 % (20 %) | 94 % (90 %) |
| – the 74 | 90 % (21 %) | 59 % (9 %) | 91 % (81 %) |
| cut out and straightened, the 142 and the 74 | 80 and 90 % | 52 and 59 % | 96 and 91 % |

It takes 7 ms to look, and 30 ms for a page that is tilted. The values behind labels are still looked for on the photo as it
is: from the side 94 % of the fields are right, cut out 98 %. So cut the paper out where its corners can be seen.

Real photos are harder. Of 192 receipts from Indonesian shops (the CORD data set, not in this repository,
and a language the reader has few words for) 146 are known as receipts and 143 totals are right, 13 are
wrong and 36 are not found; every wrong one is given to be confirmed. The rules were completed on these
receipts, too: on the 136 that had not been looked at before, 5 wrong totals were given without a question.

A value is given without a question only when its label is clear and every one of its characters was
read clearly: a letter below 0.6 or a digit below 0.7 makes it one to confirm, and so do an amount
without the sign or the cents that the others on the paper have, and a day that could also be a month.

### The same papers in other scripts (`bench/papers.ts --scripts`)

83 more made-up papers: Russian (16), Ukrainian (6), Greek (12), Arabic from Egypt, the Gulf and Morocco (19), Persian (6),
Hindi (12) and Thai (12), of the kinds people scan most. 29 of them were set aside when they were written and not looked at
while the rules were made (`held back`), so they show what to expect of papers the rules have not seen. "Text" is what is
printed, "clean" and "photo" what the readers return of the drawn page and of a photo by daylight; "before" is the text with
the rules that knew none of these languages.

| | before | text | clean | photo |
| --- | --- | --- | --- | --- |
| Type right (83) | 18 % | 100 % | 100 % | 100 % |
| Name good, worked on (54) | 4 % | 100 % | 93 % | 93 % |
| Name good, held back (29) | 7 % | 86 % | 72 % | 69 % |
| Fields right, worked on (260) | 12 % | 100 % | 97 % | 97 % |
| Fields right, held back (139) | 12 % | 91 % | 86 % | 79 % |
| – wrong | 12 % | 4 % | 5 % | 6 % |
| – missing | 76 % | 5 % | 6 % | 9 % |
| Wrong without a question, all | 24 | 3 | 2 | 2 |

What "text" lacks is a fault of the rules, the rest is one of reading: Greek capitals that come back as Latin ones, and words
of an Arabic line run together or torn. `--held` prints only the papers set aside, `--take text` needs no browser and no model.

`--later` runs 56 more, written when the rules were made and first read before a rule was touched for them. That first
reading is the best guess at how papers from real life fare: of the fields 69 % were right in the first 35 (58 % from a
photo) and 84 % in the 21 after them (71 %); the kind was right in 54 of 56. Now it is 100 % and 92 % of all 56.

`--neighbours` runs 40 papers in languages that share their letters with a larger one: Bulgarian (10), Serbian (8), Kazakh
(6), Marathi (4), Macedonian, Belarusian (3 each), Kyrgyz, Mongolian and Nepali (2 each). Of the first 25 papers 62 % of
the fields were right at first sight (50 % from a photo), of the 15 written after the words for those had been added 80 %
(70 %). Now it is 100 % and 87 %; what is missing are letters the reader confuses (Қ, Ү, Ұ, Ә for К, У, Э, Љ for Л).

### In Korean, Spanish, Portuguese and Italian (`bench/papers.ts --tongues`)

92 made-up papers from Korea (22), Spain and Latin America (23), Portugal and Brazil (25) and Italy (22), 32 of them held back.
"Before" is the text with the rules that had only met these languages by the way.

| | before | text | clean | photo |
| --- | --- | --- | --- | --- |
| Type right (92) | 86 % | 100 % | 100 % | 100 % |
| Name good, worked on (60) | 38 % | 92 % | 85 % | 88 % |
| Name good, held back (32) | 44 % | 78 % | 78 % | 81 % |
| Fields right, worked on (311) | 64 % | 99 % | 97 % | 97 % |
| Fields right, held back (185) | 65 % | 91 % | 91 % | 91 % |
| Wrong without a question, all | 33 | 7 | 6 | 5 |

`--tongues-later` runs 147 more, in four lots. Each was written when the rules for the ones before were done and read once
before a rule was touched for it, so its first column is the best guess at papers from real life (text; from a photo the
same within two points):

| | type | name | fields | wrong without a question |
| --- | --- | --- | --- | --- |
| first 40: before → at first sight → now | 78 → 83 → 100 % | 30 → 48 → 98 % | 59 → 75 → 100 % | 14 → 8 → 0 |
| next 40 (fees, fines, clinics, sales) | 65 → 78 → 100 % | 28 → 48 → 98 % | 60 → 77 → 100 % | 5 → 6 → 0 |
| next 39 (slips, notices, everyday bills) | 69 → 82 → 100 % | 38 → 62 → 100 % | 66 → 88 → 100 % | 7 → 4 → 0 |
| last 28 (wages, accounts, transfers, cards) | 64 → 93 → 100 % | 21 → 64 → 100 % | 63 → 80 → 100 % | 8 → 6 → 0 |

### Other scripts (`bench/tongues`)

`node bench/tongues.ts` draws 80 made-up pages in 25 languages (letter, notice, form, receipt, table, menu, book and
sign in the six main ones), each clean and as a photo by daylight, and reads them with and without the readers of
`@freedomscan/ocr/scripts`. The base reader alone gets 88 to 100 % of their characters wrong. With them:

| characters wrong | clean | photo | | clean | photo |
| --- | --- | --- | --- | --- | --- |
| Korean | 0.2 % | 1.1 % | Belarusian | 0.0 % | 0.0 % |
| Russian | 0.8 % | 1.0 % | Macedonian | 0.0 % | 0.6 % |
| Thai | 0.8 % | 1.8 % | Mongolian | 0.0 % | 0.5 % |
| Arabic | 0.3 % | 0.8 % | Kyrgyz | 0.0 % | 0.8 % |
| Greek | 0.4 % | 0.4 % | Kazakh | 2.3 % | 3.7 % |
| Hindi | 2.4 % | 2.7 % | Tajik | 3.3 % | 6.0 % |
| Ukrainian | 0.0 % | 0.2 % | Persian | 2.1 % | 3.4 % |
| Bulgarian | 0.0 % | 0.5 % | Marathi | 2.8 % | 2.3 % |
| Serbian | 0.5 % | 0.9 % | Nepali | 3.2 % | 4.2 % |

Every page asks for the right reader (`DocPage.wants`), and pages in Latin letters ask for none. On 159 real photos
(50 kinds of identity papers from MIDV-500, receipts, screens, notices) two pages ask for one, both rightly (a Serbian
and a Ukrainian identity card); passports that mix two scripts mostly ask for none, although one would help. All blocks come in the
right order. Of the table cells 72 to 91 % are right: receipts lose rows as they do in the known languages, and a form
with shaded labels gets a column too many. Urdu (20 % and 55 % wrong) is not a language of `scriptOf`, but its pages ask
for the Arabic reader. Of the languages in Latin letters, which need no other reader, Polish, Czech, Turkish, Romanian
and Hungarian are at 0.0 to 1.1 %, Vietnamese is at 16 %. The rules were completed on these same pages, and real paper
in these scripts has not been tried.

### Formulas

Exact: KaTeX draws the same signs in the same places. Bold, script and blackboard letters count, spaces
and upright or slanted letters do not; in handwriting ε and ϵ, φ and ϕ are the same. Counted are all
readings, also the few right ones that `trust` holds back (2 of 121 scans, 6 of 220 in handwriting).
The first four rows are 121 formulas from school and university maths, physics and statistics, set by
MathJax in nine typefaces, and 111 in handwriting fonts with shaky lines; the rest is a sample of
UniMER-Test, pictures of real pages and real handwriting. Nobody can say which common formulas the
network saw while it was trained.

| | pictures | exact | marked `good` | – of these right |
| --- | --- | --- | --- | --- |
| Printed, clean | 121 | 97.5 % | 97.5 % | 99 % |
| Printed, scan (turned, noisy, uneven light) | 121 | 96.7 % | 95.0 % | 97 % |
| Printed, poor photo (blurred, small, dark) | 121 | 71.1 % | 76.9 % | 78 % |
| Handwriting fonts | 111 | 81.1 % | 82.9 % | 90 % |
| UniMER: printed pages | 144 | 84.7 % | 95.1 % | 85 % |
| UniMER: screenshots | 150 | 75.3 % | 83.3 % | 83 % |
| UniMER: real handwriting | 220 | 70.9 % | 67.3 % | 82 % |
| UniMER: long, several lines | 50 | 40.0 % | 34.0 % | 76 % |

Of 17 pictures without a formula (Chinese and Japanese lines, a doodle, empty paper) 12 are refused, 2
are marked `check`; three English sentences are read as text. Both readings take 0.15 to 0.25 s in Node
with four threads, and 0.2 to 0.9 s on the Android emulator; the picture 4 ms.

### Blanks of a form (`bench/forms`)

`node bench/forms.ts` draws 32 forms from eleven countries in ten languages and 8 papers that are no forms, prints
them, photographs them (simulated), reads them and fills them in from the cards of invented people.
"Filled" counts the blanks a card has a value for; "wrong" are values where they don't belong.

| | blanks found (600) | false ones | right label | filled (170) | wrong | – and not marked |
| --- | --- | --- | --- | --- | --- | --- |
| Fields of a PDF (642 and 194) | 100 % | 0 | 97.0 % | 95.4 % | 0 | 0 |
| PDF without fields | 100 % | 2 | 99.3 % | 99.4 % | 0 | 0 |
| Its picture, read | 97.3 % | 0 | 99.1 % | 94.7 % | 0 | 0 |
| Scan | 98.7 % | 3 | 95.9 % | 93.5 % | 0 | 0 |
| Photo | 98.3 % | 2 | 96.6 % | 91.8 % | 1 | 0 |
| Poor photo | 74.7 % | 21 | 65.6 % | 46.5 % | 7 | 3 |

The rules were completed on these same forms, so expect less on layouts they have not seen. Of forms by others only
four of American authorities were tried (W-9, W-4, 4506-T and I-9, which are not in the repository). As they are, with
their fields: 34 of the 35 places the card has a value for, none wrong. Without the fields, from the printed page alone:
29, and 2 wrong, both marked; 205 of the 279 fields are found there (missed are above all columns for amounts and the
cells of the W-9's numbers), and 45 places that are none, 35 of them on the pages behind the first. These forms, too, were
used to complete the rules.

## Limits

- The base reader knows Simplified and Traditional Chinese, Japanese, English and other languages in
  Latin letters; six more scripts need a download. Of Vietnamese it knows only a part: letters with two
  marks are left out ("tạm" → "tm"), which hits half of the words.
  Nobody reads Urdu, Hebrew, Tamil, Bengali and the other scripts of India, Armenian, Georgian, Khmer.
- In lines from right to left `blanks`, `finance` and `formula` still look for things as if the line began
  at the left.
- A line has one style in a scan; a bold word inside a line is not marked. PDFs keep it (`runs`).
- Totals of a receipt end up in the same table as the goods, and what stands in one printed cell of the
  價稅合計 row is joined with blanks. `readInvoice` handles both.
- A comma read as a full stop (88.318 for 88,318) is put right when the other numbers of the column show
  it; such a cell gets a confidence of 0.75 at most. A misread digit is only noticed by the checks of
  invoices and statements.
- Letterheads and labels that stand alone ("Bill To", "Notes") are sometimes taken for headings.
- A character that a stamp covers completely is lost; checkbox marks (☑) sometimes are.
- Similar rare characters are mixed up on poor scans (蔥 → 蕙). Nothing corrects words from a dictionary.
- The formula network is sure of itself even where it is wrong, so `trust` compares two readings. It
  still misses mistakes that both make: on poor photos about one in five formulas marked `good`. It
  mixes up what looks alike (C/c, i/1, l/I, π/x, in handwriting also y/x and 3/5), loses script
  letters (`\mathcal`), and gets only two of five long formulas with several lines right. A half that is
  one character (½) is read as V₂; such formulas are marked `check`.
- Barcodes that a PDF draws with gradients are not found as figures.
- Blanks: rings to tick that are as small as letters (○M ○L) and a single box without a neighbour on a grainy scan are
  missed most. Fields without print around them and with names like `Text12` stay without a label.
- Forms in Korean on paper were only tried without the Korean reader: their blanks are found, their labels not. Forms in
  Cyrillic, Greek, Arabic, Devanagari and Thai letters are not filled in from a card.

`pnpm --filter @freedomscan/ocr test` runs the tests; they need neither the models nor a browser.
