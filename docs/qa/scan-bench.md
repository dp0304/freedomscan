# Scan quality: phone photo → clean scan (2026-12-24, partly 25)

> **中文摘要**：45 张模拟手机照片（合同、发票、身份证、护照、试卷、报关单、书本、白板、长小票、薄纸透字、翻拍屏幕、笔记）加身份证复印件和小票拼接，
> 共 49 项，每张照片都走一遍 App 的真实流程，评的是 **App 真正存下来的那一页**（2400 或 3200 px），并且让 App 自己的离线识别再读一遍。
>
> | | 好 | 弱 | 差 |
> |---|---:|---:|---:|
> | 12 月 22 日 | 19 | 9 | 21 |
> | 现在（规则更严） | **26** | 14 | 9 |
>
> - 光线正常的 25 张照片（两张试卷除外）：18 张好，6 张弱，1 张差（护照，反光让浅色小字读错 5.9 %）。
> - 还不行的：强反光加手抖（发票、护照、报关单、白板各一张），白桌上的白书（App 会请你自己拉边），以及三张试卷：
>   这三张的“手写”用的是电脑字体，每个字一模一样，网络把它当成印刷字留下。用真人笔迹风格的练习卷，铅笔去掉 97–99 %，印刷字少掉 0–0.25 %。
> - 这一页都是模拟照片。公开的真实手机照片测出来怎样，见 [real-photos.md](real-photos.md)。

![Hard light: 22 December and now](img/2026-12-24-hard-light.jpg)

## How to run

```sh
cd packages/imaging
node --no-warnings bench/run.ts --stored       # the pages the app keeps (2400 / 3200 px), ~9 min → bench/out/stored/
node --no-warnings bench/run.ts                # every look and tool on the 1600 px copy, ~12 min → bench/out/
```

What the scenes are, what is measured and where the thresholds lie: [bench/README.md](../../packages/imaging/bench/README.md).
The state before all this work, with the ten worst problems of that day: [scan-bench-2026-12-22.md](scan-bench-2026-12-22.md).

Every photo goes through the app's own steps: the outline is looked for on a 1600 px copy, the page is cut out of
the photo itself, repaired where something is wrong with it, and given the look its mode starts with. The result is
compared with the ideal scan pixel by pixel, and since 24 December it is also **read back** with the recognizer that
comes with the app, next to the photo it was made from: a page may look clean and have lost a word.

## Results

49 results: **26 pass, 14 weak, 9 fail.** "Read" is the share of characters that come back wrong or missing, from the
page | from the flat photo before anything was done to it.

| scene | overall | corners | text C/C* | glyph shape | read | what is weak |
|---|---|---:|---:|---:|---:|---|
| contract easy / medium | pass | 0.0 % | 1.30 / 1.25 | 0.97 / 0.92 | 0.3 \| 0.1 · 0.1 \| 0.1 | – |
| contract hard | weak | 0.1 % | 1.19 | 0.81 | 3.0 \| 1.5 | words under the lamp |
| contract low-res | weak | 0.0 % | 1.36 | 0.73 | 3.8 \| 0.9 | 1600 px camera: small print runs together |
| invoice easy / medium | pass | 0.0 % | 1.22 | 0.98 / 0.96 | 0.6 \| 0.8 · 0.8 \| 0.0 | – |
| invoice hard | **fail** | 0.0 % | 0.95 | 0.75 | 17.8 \| 10.0 | motion blur: zeros of the small print fill up |
| invoice low-res | weak | 0.1 % | 1.31 | 0.79 | 3.5 \| 1.7 | as the contract |
| ID card front easy / medium | pass | 0.0 / 0.1 % | 1.22 | 1.00 / 0.98 | 0.0 \| 0.0 · 1.2 \| 1.2 | – |
| ID card back easy / medium | pass / weak | 0.0 / 0.1 % | 1.28 / 1.23 | 1.00 / 0.98 | 0.0 \| 0.0 · 6.9 \| 5.6 | one word under a reflection |
| ID card hard, front / back | weak | 0.4 / 0.2 % | 1.07 / 1.01 | 0.94 / 0.89 | 4.9 \| 3.7 · 13.9 \| 11.1 | the lamp covers part of the card |
| **ID copy** easy / medium / hard | pass | – | 1.26 / 1.26 / 1.05 | – | – | printed 85.6 × 54.0 mm, worst corner 0.06 / 0.09 / 0.59 mm off |
| passport easy / medium | weak / **fail** | booklet | 1.41 / 1.24 | 0.98 / 0.92 | 0.0 \| 0.0 · 5.9 \| 1.5 | the booklet is found first, the data page then by its two lines of code; pale print under a reflection |
| passport hard | **fail** | 0.6 % | 0.75 | 0.69 | 25.2 \| 17.8 | blur and lamp; code not found |
| exam easy / medium | **fail** | 0.0 % | 1.26 / 1.21 | 0.96 / 0.90 | 0.6 \| 1.3 | "handwriting" in a typeface: see [below](#handwriting-off-exam-papers); blue 100 %, red 97–98 % gone |
| exam hard | **fail** | 0.1 % | 1.11 | 0.80 | 6.8 \| 5.9 | the same; 4 % of the print lost under the lamp |
| customs form easy / medium / yellow | weak | 0.0–0.1 % | 1.47 / 1.45 / 1.43 | 0.83 / 0.76 / 0.78 | 0.0 \| 0.1 · 0.0 \| 0.0 · 0.3 \| 0.2 | carbon strokes are printed heavier than they were; seal on yellow paper 20° off |
| customs form hard | **fail** | 0.1 % | 1.31 | 0.62 | 10.1 \| 6.8 | carbon text under the lamp |
| book easy / medium | pass | 0.2 / 0.3 % | 1.34 / 1.30 | 0.97 / 0.93 | 0.0 \| 0.0 · 0.8 \| 0.5 | two flat pages without fingers: line bow 0.14 and 0.15 (ideal 0.12, 0.13) |
| book hard | **fail** | 35.8 % | – | – | – | white book on a white table: not found, the app asks for the corners |
| whiteboard easy / medium | pass | 0.0 % | 1.16 / 1.14 | 1.00 / 0.98 | 0.0 \| 0.0 | wiped-off strokes 100 % gone |
| whiteboard hard | **fail** | 0.0 % | 0.85 | 0.86 | 20.9 \| 3.3 | the pale footer line breaks into dashes; colours 0.61 |
| receipt easy / medium / hard | pass / pass / weak | 0.0 % | 1.49 / 1.48 / 1.40 | 1.01 / 0.99 / 0.88 | 0.0 \| 0.0 · 0.0 \| 0.0 · 2.3 \| 1.7 | the lamp on one line |
| receipt in three shots | pass | 0.1–0.2 % | 1.33 | – | – | seams 0.01 mm |
| thin paper easy / medium / hard | pass / pass / weak | 0.0–0.1 % | 1.35 / 1.34 / 1.23 | 0.98 / 0.93 / 0.85 | 0.0 \| 0.0 | the back is 96 / 96 / 93 % gone |
| screen easy / medium | pass / weak | 0.0 % | 1.14 / 1.13 | 0.98 / 0.94 | 0.5 \| 1.3 · 0.5 \| 0.7 | moiré 1.1 / 1.8 left (0.0 in colour) |
| screen hard | weak | 0.0 % | 1.06 | 0.84 | 0.4 \| 0.5 | the print is black now, also under the reflection; strokes are missing in the middle of it, and moiré stays in one corner (1.4, colour 1.2) |
| notes easy / medium / hard | pass | 0.0–0.2 % | 1.26 / 1.28 / 1.21 | 0.99 / 0.97 / 0.89 | 1.1 \| 1.9 · 0.8 \| 2.1 · 4.5 \| 6.9 | ruled lines 99–100 % gone, blue stays blue |

### How it got here

| run | pass | weak | fail |
|---|---:|---:|---:|
| 22 December, 03:29 UTC | 19 | 9 | 21 |
| after the fixes to page finding and stitching, 07:10 UTC | 26 | 8 | 15 |
| 24 December, rules of the 22nd | 22 | 14 | 13 |
| 24 December, new rules, on the 1600 px copy | 21 | 16 | 12 |
| 24 December, new rules, on the pages the app keeps | 26 | 13 | 10 |
| 25 December, evening, receipts, customs forms, books, thin paper and screens once more, on the 1600 px copy | 21 | 14 | 14 |
| **… and on the pages the app keeps** | **26** | **14** | **9** |

The third row is lower than the second one because the old rules marked down what the looks of today do on purpose:
pale text printed black, cream paper made white. The new rules put that right and ask for more elsewhere: every page
has to be legible to a reader too.

### Rules that changed

- **Read back** is new: at most 1 % wrong characters, or half a point more than on the photo itself, is a pass.
- **Glyph shape** asked for ink at 40 % of the *ideal's* stroke contrast. A look that prints pale carbon text black
  was then judged by strokes nobody sees. The output's own contrast counts where it is higher; the old value is kept
  beside it (customs forms easy / medium / hard / yellow: 0.70 / 0.69 / 0.59 / 0.69 now, 0.56 / 0.53 / 0.50 / 0.55 by
  the old rule, both on the 1600 px copy).
- **Colour cast** is measured against the paper's tint or pure white, whichever is nearer: cream book paper may come
  out white.
- **Books** are judged on the two flattened pages the app keeps.
- **Screens:** a dark status bar at the top edge may stay outside the outline.
- **ID copies** are laid out from the app's own two pages, at 300 dpi.

## What changed since 22 December

### Light, blur, thin paper, screens

![Screens, thin paper, books and whiteboards: 22 December and now](img/2026-12-24-screen-thin-book.jpg)

- **Page finding.** Apart from the passports, which lie in their booklet, and the white book, all 41 photos are
  outlined to within 0.42 % of the page's diagonal, 0.08 % on average. White table, granite and pages full of
  photographs are found (magazine pages: 6 of 6, 3 before). Of 60 made-up desks 45 come out right (28 before); 14 of the
  rest are ambiguous by nature, and the app asks when it is unsure.
- **Thin paper.** 96 % of the back is gone in good light (78 % before), also in the preview. Two faults went with it:
  whole lines of the back had stayed next to dark print, and on thin pages *words under a lamp's reflection had been
  taken for print of the back and deleted* (print lost in the hard photo 7.2 → 3.0 %). Pencil stays; very pale pencil
  that lies on a line of the back loses a quarter to a third of its strokes.
- **Photos of a screen.** The pattern, its colours and the tints it leaves on letters are gone; links, coloured bars,
  buttons and pictures keep their colour. Moiré left, brightness / colour, on the 1600 px copy: easy 10.9 / 9.8 →
  2.3 / 0.0, medium 7.6 / 13.4 → 2.9 / 0.1; on the page the app keeps 1.0 / 0.0 and 1.7 / 0.0. It takes about 2 s for a
  page at full size. Pale panels fade, and the pixels of a coarse laptop screen can leave lines.
- **Since the 25th** (evening photos, hard shadows, stamps and 62 real photos of a screen: [real-photos.md](real-photos.md#poor-light-stamps-and-screens-2026-12-25-later-that-day)):
  the receipts, customs forms, books, thin paper and screens of this bench were run once more at the size the app keeps. The hard
  screen went from fail to weak, because its print comes out black under the reflection; no other grade changed, and the other numbers
  stayed practically the same. The price is on the 1600 px copy, from which the preview is made: darker print makes what is left of a
  pattern darker as well. The hard screen is legible there now (0.62 → 1.24) with more of the pattern around the print, and the two
  easier ones went from weak to fail for it (moiré 2.3 → 3.4 and 2.9 → 3.2; 3 is the limit).
- **A window on one side, a lamp on the other.** Paper that turned from bluish to orange across the page kept a yellow
  band in every look: beyond a tint of a quarter it was no longer taken for paper. Now the colour of the light is
  followed across the page, and both edges come out white.
- **Photo prints.** Every look took the light parts of a photo for paper and bleached them: sky, petals and feathers
  came out pure white. A photograph is told from a page now, by its blank border, or by how little blank ground with
  print there is on it, and keeps its tones in every look. The border also says what light fell on the print: shading
  and the lamp's tint go, faded blacks come back, and a yellowed black-and-white print turns neutral. Of 162 document
  pages two are taken for a picture, a full-page flower and a screen of dark code. Tried on six prints in three lights,
  made from stock pictures. A light, even picture without a border can still pass for a page; the mode for old photos
  tells the app what it is.
- **"Blurry"** is told from the edges of the page and its print, not from how much detail a page has: 17 photo prints,
  pale forms and soft pictures among some 110 scenes were called blurry before and are not any more. The limit was moved
  up on the evening of 24 December, because crisp photos of real phones were noted ([real-photos.md](real-photos.md)): of
  the 14 slightly shaky scenes here only the three worst are noted now.
- **Every look on tinted print.** Shaded table heads, coloured boxes and bars come out even; black-and-white looks
  keep headings on coloured bars readable.

### Fingers

![Fingers off the page](img/2026-12-24-fingers.jpg)

Real photographs changed this one. A rule by the colour of skin alone had damaged 35 of 44 pages with skin-coloured tabs
or pictures at the edge, and a petal at the edge of a photo print. A rule by roundness was right on every drawing, and
found the fingers on 8 of 31 receipts held in a real hand. The rule now also asks what lies around a finger (paper), how
its light falls, and whether there are small things on it. In doubt the finger stays, because a portrait wiped off a page
is worse:

| | pages | right |
|---|---:|---:|
| receipts held in a hand (photographs, CORD data set), 29 with fingers | 31 | 20 cleaned, 9 missed, nothing else touched |
| drawn fingers: five skins, warm, cold and dim light, coloured forms, painted nails | 136 | 132; four lie on pictures or coloured fields and are left |
| portraits cut by the edge of the page | 342 | 342 untouched |
| tabs, bars and pictures in the colour of skin at the edge | 44 | 43 |

The paper beside the finger goes on in its place, with its grain. The finger's shadow is lifted, also one with a hard
edge, which used to leave a thin line, and the shaded head of a table next to it keeps its shade. What was printed under
the finger is lost.

### Customs forms

Carbon text is evenly dark now: the palest twentieth of the words went from 127 to 171 levels of darkness (hard light:
100 → 136), and the pale lines that ran through small numbers are gone. Characters read wrong on the 1600 px copy,
easy / medium / hard / yellow: 0.1 / 0.0 / 8.0 / 0.0 %, against 1.4 / 1.2 / 22.5 / 0.9 % with the ordinary look.
Number, declaration date, shipper and consignee are read from the form, and the file is named after it.

### Handwriting off exam papers

![Worksheets: 22 December and now](img/2026-12-24-handwriting.jpg)

An own network (2.3 MB, 0.1–0.14 s per page on the emulator) tells handwriting from print. Share of the writing gone |
share of the print lost, at 2400 px:

| page | easy | medium | hard |
|---|---:|---:|---:|
| worksheet in neat pencil | 98.4 \| 0.02 % | 99.0 \| 0.02 % | 88.8 \| 5.34 % |
| quiz in pencil | 99.7 \| 0.02 % | 99.8 \| 0.00 % | 98.1 \| 9.89 % |

On 160 pages with typefaces and hands the network had never seen it finds 90 % of the writing and takes 0.24 % of the
print. On colour-printed worksheets 0.1–0.3 % of the print goes (10–28 % before), red marks 99.9 %, pencil 79 %, blue
pen 68 %: neat blue pen in a coloured table stays. So does writing as even as print, which is what the three exam
scenes of this bench have (they are set in macOS typefaces with identical letters). There is a brush for the rest.

### Text is read from the photo, not from the beautified page

The look people like is not what a recognizer likes. The app reads a copy in the photo's own colours, cut like the
page, with only thin paper and screen patterns repaired. Wrong characters on 42 of the photos, at the size the app
keeps:

| copy that is read | all | easy + medium | hard |
|---|---:|---:|---:|
| the page as people see it | 2.12 % | 0.64 % | 4.87 % |
| without shadows (until 24 December) | 1.59 % | | |
| **the photo's own colours** | **1.33 %** | **0.40 %** | **3.32 %** |

### Printed colours in Word and Excel, and seals

A page read in the photo's own colours brings its light along: on pink paper or under a warm lamp every cell of a table
got a background. Colours are now measured against the blank paper around them.

| 36 pages under nine kinds of light and paper; the photos of this bench | before | now |
|---|---:|---:|
| cells and headings with a colour nobody printed, one kind of light | 1,896 of 2,124 | 6 |
| … on all photos of the bench | 352 | 0 |
| printed colours kept | 58 of 58 | 58 of 58 (57 in a cast shadow) |
| how far off they are, of 255 | 52–131 | 0–3 |
| seals found: contracts / customs forms | 1 of 8 / 2 of 4 | 8 of 8 / 4 of 4 |

Worn seals, of which only parts of the ring are left, are found too; a finger at the edge of a book and the bars of a
chart are no longer taken for one.

## Still open

1. **A lamp on the page plus a shaky hand.** Nothing brings back print the light has washed out. The app says so right
   after the shot ("glare", "blurry") and offers to take the page again.
2. **Very small print from a blurred photo**: zeros fill up, pale footers break into dashes. People read the page more
   easily than the photo; the recognizer does not.
3. **White book on a white table**: the app asks for the corners.
4. **Writing as even as print**, black block letters, and pen in coloured tables stay.
5. **Real photos.** All of this is simulated: no lens distortion, no HDR, no real paper. What 1127 openly available phone
   photos say is in [real-photos.md](real-photos.md); the first thing to do with a phone at hand is still to take thirty and
   look at them.
