# Handwriting or print: how the network is made

`nets/handwriting.onnx` tells, for every pixel of a page, how likely it is handwriting and how likely it is print.
It is ours: trained from nothing on pages that these scripts draw. No page of a real person was used for training,
and nothing that may only be used for research.

## Making it again

An environment and a data folder **outside the repository** (the fonts take 1.6 GB, 30 000 pages 12 GB, the environment 1 GB):

```sh
uv venv --python 3.12 $W/env
uv pip install --python $W/env/bin/python torch numpy opencv-python-headless scipy scikit-image skia-python uharfbuzz zstandard onnx onnxruntime
P="$W/env/bin/python -B -I packages/vision/train/handwriting"

$P/fetch.py $W/data                                               # fonts and strokes, checked against sources.lock.json
$P/make.py  $W/data $W/pages/train 0 17000 --jobs 5               # all kinds of pages, about 50 minutes
$P/make.py  $W/data $W/pages/neat 700000 8300 --lettering 0.7 --kinds exam,exam,work,notes,maths,drill,form   # hands that write like print
$P/make.py  $W/data $W/pages/kai 730000 2200 --lettering 0.35 --kai 0.6 --kinds exam,exam,work,work,form,drill,grids,notes,book   # print that looks written
$P/make.py  $W/data $W/pages/maths 760000 2200 --kinds maths,maths,maths,exam,book   # fractions, roots, sums, matrices
$P/make.py  $W/data $W/pages/held 900000 160 --held-out           # fonts and hands that are never trained on
$P/make.py  $W/data $W/pages/maths-held 960000 60 --held-out --kinds maths
$P/train.py $W/run $W/pages/train $W/pages/neat=2 $W/pages/kai=2 $W/pages/maths=2 --steps 70000 --check $W/pages/held   # 4 hours on an M4
$P/export.py $W/run/last.pt packages/vision/nets/handwriting.onnx $W/pages/train   # 8 bits, bytes in and out

$P/measure.py pages packages/vision/nets/handwriting.onnx $W/pages/held $W/seen/held
$P/measure.py forms packages/vision/nets/handwriting.onnx $W/hsf_page.zip $W/seen/forms   # real handwriting
node packages/vision/train/handwriting/measure.mjs $W/seen/held $W/seen/forms             # with the vote of the app
```

Three kinds of pages are drawn only when they are asked for; they came later, and the seeds above must go on meaning the same pages:

```sh
$P/make.py  $W/data $W/pages/quiz 2500000 8000 --kinds quiz       # papers of a secondary school, close print full of formulas, worked on in black
$P/make.py  $W/data $W/pages/squares 2200000 6000 --lettering 0.75 --kinds squares,squares,over,exam,exam,work,notes,maths,drill,form
$P/make.py  $W/data $W/pages/quiz-held 2900000 60 --held-out --kinds quiz
$P/thaw.py  packages/vision/nets/handwriting.onnx $W/pages/train $W/warm.pt   # the network in the package, to go on from
$P/measure.py pages packages/vision/nets/handwriting.onnx $W/pages/quiz-held $W/seen/quiz --side 2240
```

`train.py … --from last.pt` goes on from a checkpoint, `folder=0.5` gives a folder of pages less weight, and
`export.py a.pt=1,b.pt=3 …` takes the mean of the weights of several. The ranges of the 8 bits are measured on random
tiles, so two exports of one checkpoint differ in a few bytes.

The first network of the package was not made in one go but in nine stages, while the pages got better: 7000 steps on the
first 4000 pages, 22 000 with 6000 more, 19 500 with 9200 more (steadier hands, lettering, printed solutions),
6500 with 2200 more (Kai), 4000 with 2200 more (formulas), 3000 with 1600 more (neat hands beside formulas),
2500 with 1800 more (neat hands with a pencil), 3500 with the last 2700 (print that says what pupils write) and 3500
more of the same. Stage 8 began at the mean of the weights of stages 5 to 7, stage 9 at that of 7 and 8, and the file
in the package is the mean of stages 7 to 9, which does a little better on the held-out pages than each of them. One
long run over all pages has not been tried.

The network that is there now went on from that one (`thaw.py`), because it took printed formulas for writing when they
were small, and small print altogether when a pen had crossed it. 35 000 new pages (8000 `quiz`, 6000 with `squares` and `over`, the
others of the old kinds), five stages of 3000, 3000, 5000, 8000 and 9000 steps at a learning rate of 2 to 3 · 10⁻⁴ (the second
with a term in the loss that held it to the first network; it changed nothing and is gone); the third began at
the mean of the first two, the fourth at that of the second and third. The file is the mean of the first network, the
fourth and the fifth stage, 1 : 3 : 4. Two things to know before going on from here:

- With 8 · 10⁻⁴ and mostly new pages the network forgot the old ones within 2000 steps (87 → 76 % found on held-out pages). A third of
  that rate, half of the pages of the old kinds and the mean with its predecessors kept them.
- Where a pen crosses print the answer for the print counts nine times as much as elsewhere. Before that the network
  said "writing" there and nothing else, and the letter below was lost whatever the vote did.

| File | What |
|---|---|
| `sources.py`, `sources.lock.json` | every font and stroke file with address, revision, licence, SHA-256; the families held out |
| `glyphs.py`, `texts.py` | letters as outlines or as single strokes; what is printed and what is written, in 12 scripts |
| `sheet.py` | the press: text, blanks, tables, figures, stamps, bar codes, grey and faint print |
| `formula.py` | formulas in two dimensions, printed as in a textbook and the same ones by hand |
| `pen.py` | the hand: gel pen, ball pen, pencil, felt pen; slant, slips, joins, tremor, ticks, rings, scribbles |
| `pages.py` | exam papers, worksheets, forms, contracts, receipts, notes … printed, then written on (on a fifth nobody writes) |
| `quiz.py` | papers of a secondary school: formulas in print and the same ones by hand beside them, ticks, rings, lines and sums across the print |
| `photo.py` | a phone photographs the page: light, shadows, glare, blur, curl, noise, JPEG; then the paper is divided out as in the app. Or the page has been scanned and cleaned before |
| `net.py`, `train.py`, `export.py` | the network, the training, the 8-bit file |
| `thaw.py` | the 8-bit file back into a checkpoint |
| `measure.py`, `measure.mjs` | how well it does on what it has never seen, before and after the vote |
| `papers.py`, `scans.py` | Chinese school papers for measuring the whole way through the app: twelve-megapixel photos, and scans of two pages side by side; in faces and hands that no training page has |

## The network

A small U-Net of plain 3×3 convolutions that starts at a quarter of the resolution: 2.2 million weights in 8 bits,
2.5 billion multiplications for 512 × 512 pixels. A depthwise design with a third of the multiplications took
longer, on the phone and in training. Input: how much darker than the paper each pixel is (`inkPlane`), 1600 pixels
on the long side, or 2240 when the letters would be too small (`withReadableLetters`); no colour, because the ink classes of `@freedomscan/imaging` know more about that. Two
answers per pixel that do not exclude each other: where a pen crosses a printed line both are true.

A single pixel is not a stroke. `voteStrokes` (`packages/imaging/src/internal/strokes.ts`) takes the ink apart into
regions of one opinion and one colour and pools their evidence along words and lines; the numbers of that vote (`VOTE`)
were searched on held-out pages, on test documents and on half of the NIST forms, with a price of 15 points of
handwriting for each percent of print.

## How well it does

On pages that had no part in the training, with the vote of the app (`measure.mjs`; ink where writing and print touch is
not counted). "Without": the rules of `packages/imaging/src/handwriting.ts` alone, in brackets with `blackInk: "remove"`.
All of it is black on white, so that colour helps neither.

| | Writing found | Print taken for writing | Without: found | Without: print taken |
|---|---|---|---|---|
| 150 pages of all kinds, fonts and hands held out | 94.0 % | 0.33 % | 12 % (25 %) | 4.0 % (8.3 %) |
| 60 pages of maths, fonts and hands held out | 89.5 % | 0.14 % | 16 % (24 %) | 3.4 % (5.3 %) |
| 48 forms of NIST: real people, mostly ball pens | 99.1 % | 0.04 % | 0 % (47 %) | 0.00 % (0.05 %) |

The drawn pages were made (seeds 1200000 and 1210000) when the network and the numbers of the vote were settled. On the
held-out pages that had helped to choose both it is 93.9 % and 0.20 %. The forms helped to choose too. The network before this
one: 93.5 / 0.28 %, 86.7 / 0.34 %, 99.0 / 0.05 %.

Papers of Chinese schools, through everything the app does (find the sheet, flatten it, take the writing off at 3200
pixels), none of them looked at before the network and the vote were settled (`papers.py` seeds 5000–5119, `scans.py` seeds 9500–9547,
`--set final`). "Before" is the app before these pages were drawn:

| | Writing gone, before | now | Print lost, before | now |
|---|---|---|---|---|
| 120 photos | 96.9 % | 99.0 % | 0.78 % | 0.51 % |
| … black pen (56) | 94.9 % | 98.9 % | | |
| … blue pen (32) | 99.5 % | 99.5 % | | |
| … pencil (32) | 97.9 % | 98.9 % | | |
| … red marks (39) | 98.8 % | 99.5 % | | |
| 48 scans, black pen | 95.9 % | 96.1 % | 0.66 % | 0.30 % |

What counts on a paper is whether the question can still be read. Of the scans, every printed sign there: options that no
pen had touched 100 → 100 %, options with a pen across them 32 → 58 %, questions with a pen across them 37 → 55 %,
whole questions with all their options 41 → 54 %.

The rendered photographs of `packages/imaging/bench` with their coloured pens are in the README of the package.

What it still gets wrong:

- Lettering as even as a typeface, above all bold black, is print to it. The test exam is answered in such letters.
- A sign that a pen of the same black covers altogether, a letter written into a figure, a dot of the pen beside the print.
- A formula in a face it has never seen can lose a root, a letter or, blurred and bold beside the marks of a pen, all
  of itself.
- Small printed drawings (icons, a cartoon in the margin) can look like scribbles, large headings in a slanted
  typewriter face or in Kai like lettering.
- A digit alone in a table cell, a dash, a dot: there is nothing to compare them with, so the vote lends them the
  opinion of their neighbours.

## Sources

| What | Licence | Used for |
|---|---|---|
| 250 families of [google/fonts](https://github.com/google/fonts) at `ba5b6e57` | OFL-1.1, 14 of them Apache-2.0 | print, handwriting |
| [LXGW WenKai](https://github.com/lxgw/LxgwWenKai) 1.530, [Zhuque Fangsong](https://github.com/TrionesType/zhuque) 0.212 | OFL-1.1 | Kai and Fangsong print |
| [Xiaolai](https://github.com/lxgw/kose-font) 3.126, [Yozai](https://github.com/lxgw/yozai-font) 0.868, [ChenYuluoyan](https://github.com/Chenyu-otf/chenyuluoyan_thin), [Jason Handwriting](https://github.com/jasonhandwriting/JasonHandwriting) 1–9 | OFL-1.1 | Chinese handwriting |
| [KaTeX fonts](https://github.com/KaTeX/katex-fonts) out of the npm package `katex` 0.16.22 | OFL-1.1 | printed formulas |
| [EMS fonts](https://gitlab.com/oskay/svg-fonts) (single lines) | OFL-1.1 | letters drawn with our own pen |
| 9574 characters from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (`graphics.txt`) | Arphic Public License | their middle lines, drawn stroke by stroke with our own pen; their outlines, as the Kai of textbooks |
| [NIST Special Database 19](https://www.nist.gov/srd/nist-special-database-19), 3600 scanned forms | US government work; the page names no licence for the data | **measuring only**, and choosing the numbers of the vote; not in the training |
| [Korean Handwriting Strokes](https://huggingface.co/datasets/jbaudanza/korean-handwriting-strokes) | CC BY-SA 4.0 | **measuring only** (`papers.py`, `scans.py`) |

The fonts draw training pages; neither they nor the pages are in the repository or in the app. Deliberately not used:
SCUT-EnsExam, IAM, CASIA, CROHME, MathWriting and other sets for research only, and the fonts of macOS (the test
documents of `packages/imaging/bench` and the measuring papers are set in those, which makes them a fair test).
