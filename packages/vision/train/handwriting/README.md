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

`train.py … --from last.pt` goes on from a checkpoint, `folder=0.5` gives a folder of pages less weight, and
`export.py a.pt,b.pt …` takes the mean of the weights of several. The ranges of the 8 bits are measured on random
tiles, so two exports of one checkpoint differ in a few bytes.

The network in the package was not made in one go but in nine stages, while the pages got better: 7000 steps on the
first 4000 pages, 22 000 with 6000 more, 19 500 with 9200 more (steadier hands, lettering, printed solutions),
6500 with 2200 more (Kai), 4000 with 2200 more (formulas), 3000 with 1600 more (neat hands beside formulas),
2500 with 1800 more (neat hands with a pencil), 3500 with the last 2700 (print that says what pupils write) and 3500
more of the same. Stage 8 began at the mean of the weights of stages 5 to 7, stage 9 at that of 7 and 8, and the file
in the package is the mean of stages 7 to 9, which does a little better on the held-out pages than each of them. One
long run over all pages has not been tried.

| File | What |
|---|---|
| `sources.py`, `sources.lock.json` | every font and stroke file with address, revision, licence, SHA-256; the families held out |
| `glyphs.py`, `texts.py` | letters as outlines or as single strokes; what is printed and what is written, in 12 scripts |
| `sheet.py` | the press: text, blanks, tables, figures, stamps, bar codes, grey and faint print |
| `formula.py` | formulas in two dimensions, printed as in a textbook and the same ones by hand |
| `pen.py` | the hand: gel pen, ball pen, pencil, felt pen; slant, slips, joins, tremor, ticks, rings, scribbles |
| `pages.py` | exam papers, worksheets, forms, contracts, receipts, notes … printed, then written on (on a fifth nobody writes) |
| `photo.py` | a phone photographs the page: light, shadows, glare, blur, curl, noise, JPEG; then the paper is divided out as in the app |
| `net.py`, `train.py`, `export.py` | the network, the training, the 8-bit file |
| `measure.py`, `measure.mjs` | how well it does on what it has never seen, before and after the vote |

## The network

A small U-Net of plain 3×3 convolutions that starts at a quarter of the resolution: 2.2 million weights in 8 bits,
2.5 billion multiplications for 512 × 512 pixels. A depthwise design with a third of the multiplications took
longer, on the phone and in training. Input: how much darker than the paper each pixel is (`inkPlane`), 1600 pixels
on the long side; no colour, because the ink classes of `@freedomscan/imaging` know more about that. Two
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
| 150 pages of all kinds, fonts and hands held out | 93.4 % | 0.29 % | 12 % (25 %) | 4.0 % (8.3 %) |
| 60 pages of maths, fonts and hands held out | 86.8 % | 0.33 % | 16 % (24 %) | 3.4 % (5.3 %) |
| 48 forms of NIST: real people, mostly ball pens | 99.0 % | 0.05 % | 0 % (47 %) | 0.00 % (0.05 %) |

The drawn pages were made (seeds 1200000 and 1210000) when the network and the numbers of the vote were settled. On the
held-out pages that had helped to choose both it is 92.7 % and 0.12 %, for maths 92.0 % and 0.23 %. The forms helped
to choose too.

The rendered photographs of `packages/imaging/bench` with their coloured pens are in the README of the package.

What it still gets wrong:

- Lettering as even as a typeface, above all bold black, is print to it. The test exam is answered in such letters.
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

The fonts draw training pages; neither they nor the pages are in the repository or in the app. Deliberately not used:
SCUT-EnsExam, IAM, CASIA, CROHME, MathWriting and other sets for research only, and the fonts of macOS (the test
documents of `packages/imaging/bench` are set in those, which makes them a fair test).
