# Scan-quality bench: phone photo → clean scan (2026-12-22)

> **Kept for comparison.** This is the state of 22 December. The current results are in
> [scan-bench.md](scan-bench.md).

> **中文摘要**：用 45 个合成但物理真实的拍摄场景（合同、发票、身份证、护照、试卷、报关单、书本、白板、长小票、透印薄纸、屏幕翻拍、笔记本；加上身份证复印、小票拼接共 49 项评分），
> 按 App 的真实流程（1600 px 采集 → 找边 → 透视矫正 → 模式默认滤镜 → 工具）逐项打分，并与理想扫描件逐像素对比。
> 普通纸张在好光线下已经接近完美（找边误差 ≤ 0.4 %、纸白 255、文字对比 ≥ 理想值）。主要差距按影响排序：
> ① **采集分辨率只有约 110 dpi**（`CAPTURE_MAX_SIDE = 1600`），黑白滤镜下小字、上标笔画糊成一团，建议提到 2400–3200；
> ② **翻拍屏幕**时“自动”滤镜选了黑白，整页满是噪点；
> ③ **试卷去手写**：App 在已二值化的页面上去手写，蓝笔只去掉 44–88 %，黑色中性笔 22–33 %，铅笔 25–62 %；
> ④ **身份证 1:1 复印件**尺寸偏大 3–5 mm（找边吃进卡片边缘）；
> ⑤ **白色桌面上找不到纸**；⑥ **长小票拼接**重复 46 mm；⑦ **书本模式**没有分页/展平/去手指；
> ⑧ **报关单复写联**在强光下复写字迹丢失（`cleanCarbonForm` 能救回）；⑨ **护照**识别成整本护照、1:1 复印缩小到 66 %；
> ⑩ **反光、模糊提示**：13 个模糊场景一次都没提示。详见下文，每条都有证据图和输出文件。
>
> **更新（07:10 UTC）**：找边、拍摄提示和拼接已在库里修复。身份证复印件现在是 85.6×54.0 mm（角点误差 ≤ 0.1 mm），白色桌面上也能找到纸。
> 模糊提示 0/13 → 13/13，“手指”误报 6 → 0。小票拼接接缝误差 46 mm → 0.01 mm，找不到可靠重叠时返回 `ok: false`，不再静默拼接。
> 详见“After the capture fixes”一节。

Bench code: `packages/imaging/bench/` (see its [README](../../packages/imaging/bench/README.md) for metrics and
thresholds in full). All numbers below are from the full run of 2026-12-22 03:29 UTC (498 s) with the
library as it was then — every new function (`autoFix`, `cleanCarbonForm`, `findMrz`, `reduceMoire`,
`layoutCopies`, `flattenBookSpread`, …) included. `src/filters.ts`, `src/customs.ts` and
`src/internal/scan.ts` changed again at 03:40; a re-check of 16 key scenes at 03:44 (screen, exam,
customs, ID medium, contract / invoice / show-through medium) changed **no grade**: only `cleanCarbonForm`
lost its speckle (customs-hard paper σ 5.2 → 0.4) and exam-hard print loss went 4.7 → 4.5 %.

**Update (07:10 UTC)**: problems 4, 5 and 6 and the blur / finger part of 10 are fixed in the library. The
new numbers are in [After the capture fixes](#after-the-capture-fixes). The baseline results and problem
descriptions below are kept as they were, for comparison.

## How to run

```sh
pnpm --filter @freedomscan/imaging bench            # full: 45 scenes (49 graded) + resolution sweep, ≈ 8 min (≈ 11 min the very first time)
node bench/run.ts --quick                           # (in packages/imaging) medium variants only, no sweep
node bench/run.ts --only exam,idcard --merge        # re-run some scenes, keep the rest of the last run
node bench/run.ts --sweep-only                      # only the 1600/2400/3200 timing + resolution sweep
node bench/run.ts --report --doc-sheets ../../docs/qa/img   # re-grade, re-render report + these sheets
```

Needs Google Chrome (driven headless through `playwright-core`). Output: `packages/imaging/bench/out/`
(`report.html` with every output image and metric, `summary.md`, `results.json`, `results/<scene>/*.jpg`,
`sheets/*.jpg`; git-ignored).

## Method in one paragraph

Every document is a fake specimen (样本 / SPECIMEN, impossible ID numbers, ICAO test state "UTO") rendered
by Chrome from HTML at 300–600 dpi with real CJK fonts, with **separate masks per layer** (print, red seal,
blue/black/pencil/red handwriting, carbon copy, show-through, ghosting, ruled lines, MRZ). A camera
simulator (own math, `bench/lib/scene.ts`) photographs it: pinhole camera, 3–35° tilt, six backgrounds
(cloth, wood, dark wood, white table + clutter, granite, wall), lamp colour cast and gradient in linear light,
hand/phone shadow, specular glare, Gaussian/motion blur, ISP sharpening, sensor noise, JPEG. Books are a
3-D curled mesh with gutter shadow and thumbs; screens are an RGB-stripe LCD sampled through a Bayer
mosaic (real colour moiré). The bench then runs **exactly what the app runs** (copied from
`freedomscan-android`: decode to 1600 px + JPEG q0.92, `detectDocument` → convex check → `warpPerspective`
→ mode cleanup → mode default filter; the ID-card tool = `layoutIdCard(…, {paper, dpi: 200})` on the colour
pages; the exam tool = `removeHandwriting` on the stored page) plus every filter and every new library
function. Each output is compared with the **ideal scan resampled into that output's own pixel grid** through
the exact geometry (detected quad → scene → document), so a 1 px detection error, a missing stroke or a grey
paper all show up. Variants per scenario: **easy** (cloth, 3–8° tilt, even light), **medium** (wood, 12–22°,
lamp cast, soft shadow, mild glare), **hard** (white/granite table with clutter, 25–35°, strong shadow and
glare, blur, noise).

> Important: "pass" on legibility means *as good as a perfect scan at the same resolution*. The bench grades
> each output against an ideal at its own resolution, so it cannot penalize the resolution itself — that is
> what the resolution sweep (problem 1) is for.

## Scenarios

| scenario | document | app mode → default | what is tested |
|---|---|---|---|
| contract | A4 contract, 2 red seals, blue signatures | contract → auto | text, seals, signatures |
| invoice | VAT invoice, brown form, small print, oval + round seal | invoice → auto | small print, seals |
| idcard (front/back + copy) | ID-1 card, guilloche, portrait, red SPECIMEN | id_card → color → tools/id-card | 1:1 copy size, legibility, side detection |
| passport | TD3 data page in an open booklet | passport → color | data page, MRZ, 1:1 copy |
| exam | exam paper: print + blue ballpoint, black gel, pencil, red marks | exam_paper → auto → exam tool | handwriting removal per ink |
| customs (+ yellow copy) | 报关单 carbon copy on pink / yellow paper, red stamp, 6 pt print | form → auto | faint carbon text, coloured paper |
| book | open book spread, curl 35–70°, fingers | book → auto | gutter, curl, fingers |
| whiteboard | whiteboard, 4 marker colours, ghosting | whiteboard → enhanceWhiteboard + color | ghosts, colours, glare |
| receipt (full + 3 segments) | 33 cm thermal receipt | receipt → bw | long document, stitching |
| showthrough | thin paper, mirrored blurred back print | document → auto | show-through removal |
| screen | contract shown on an LCD | document → auto | moiré |
| notes | ruled notebook, blue + black handwriting | handwritten_notes → fadeRuledLines + auto | ruled lines, ink colour |
| lowres | contract / invoice photographed at 1600 px, more noise | as above | weak camera |

## Thresholds (why)

| check | pass | weak | reason |
|---|---|---|---|
| corner error (max corner ÷ page diagonal) | ≤ 1 % | ≤ 3 % | 1 % of an A4 diagonal ≈ 3.6 mm: invisible after cropping; 3 % cuts text at the margin |
| text legibility C/C* (text contrast ÷ ideal's) | ≥ 0.9 | ≥ 0.7 | below 0.7 strokes visibly fade; > 1 means darker than ideal (fine) |
| glyph shape (ink F1 vs ideal ÷ ideal's own F1) | ≥ 0.85 | ≥ 0.7 | catches broken / blotchy strokes that contrast misses |
| paper white / paper clean (σ) / shading (σ of block means) | ≥ 235, ≤ 6, ≤ 3 | ≥ 220, ≤ 12, ≤ 6 | what reads as "clean white scan" on screen and print |
| red seal retention / hue error | ≥ 0.7 & ≤ 15° | ≥ 0.4 & ≤ 30° | a seal must stay recognisably red |
| handwriting removal (share of the ink gone) | ≥ 95 % | ≥ 80 % | a blank exam must not show answers |
| print lost (exam) | ≤ 1 % | ≤ 3 % | removing handwriting must not eat the questions |
| 1:1 copy size / corner error | ≤ 1 mm | ≤ 2.5 mm | copier tolerance; offices reject visibly wrong-size ID copies |
| stitch seam error | ≤ 1 mm | ≤ 3 mm | a duplicated or missing line changes the receipt |
| gutter split | ≤ 2 mm | ≤ 5 mm | text is ≥ 10 mm from the gutter |
| line bow p90 (flattened − ground truth) | ≤ 0.08 | ≤ 0.2 | in line heights; 0.2 is clearly curved |
| ghost / show-through / ruled lines removed | ≥ 90 % | ≥ 60 % | |
| moiré band / chroma RMS | ≤ 1.5 / 3 | ≤ 3 / 6 | levels of 0–255 after removing the ideal |

## Results (49 graded results: 19 pass, 9 weak, 21 fail)

| scene | overall | corners | app output | text C/C* | glyph shape | paper | weak / failing checks |
|---|---|---|---|---|---|---|---|
| contract-easy | pass | 0.0% | auto | 1.65 | 0.95 | 255±0.1 | – |
| contract-medium | pass | 0.0% | auto | 1.63 | 0.90 | 255±0.1 | – |
| contract-hard | **fail** | not found | auto | 1.18 | 0.96 | 255±0.2 | page not found on white table → full frame |
| invoice-easy / medium | pass | 0.0% | auto | 1.49 / 1.46 | 0.98 / 0.93 | 255±0.0 | – |
| invoice-hard | weak | 0.0% | auto | 0.83 | 0.72 | 255±0.0 | motion blur: legibility 0.83, shape 0.72 |
| idcard-front / back easy | weak / pass | 2.7% / 0.0% | color | 1.28 / 1.33 | 0.99 | 255 | corners 2.7 % |
| idcard-front / back medium | weak | 2.4% / 2.2% | color | 0.98 / 0.93 | 0.98 / 0.95 | 255 | corners; red print 0.51 |
| idcard-front / back hard | **fail** | 0.4% / 0.2% | color | 0.56 / 0.52 | 0.82 / 0.78 | 255 | glare: text 0.52–0.56, red print 0.12 |
| idcard-copy-easy / medium | **fail** | – | layoutIdCard @200 | 1.25 / 0.95 | – | – | **card printed 90.2×55.9 / 88.6×55.7 mm** (ID-1 = 85.6×54.0) |
| idcard-copy-hard | **fail** | – | layoutIdCard @200 | 0.53 | – | – | size OK (0.7 mm) but text 0.53, red 0.13 (glare) |
| passport-easy | weak | booklet 0.0% | color | 1.38 | 0.98 | 255 | whole booklet instead of data page |
| passport-medium | **fail** | booklet 0.0% | color | 0.63 | 0.89 | 255 | glare washes light print; booklet |
| passport-hard | **fail** | 100.7% | color | – | – | – | wrong object; MRZ not found |
| exam-easy | **fail** | 0.0% | exam tool | 1.55 | 0.95 | 255 | removed: blue 88 %, black gel 22 %, pencil 25 %, red 100 % |
| exam-medium | **fail** | 0.0% | exam tool | 1.54 | 0.88 | 255 | blue 55 %, black 33 %, pencil 28 %, red 100 % |
| exam-hard | **fail** | 0.4% | exam tool | 1.36 | 0.89 | 255 | blue 44 %, black 23 %, pencil 62 %; 4.7 % of print lost |
| customs-easy / medium | pass | 0.0% / 0.1% | auto | 2.23 / 2.09 | 0.98 / 0.95 | 255 | carbon text 4.18 / 3.63 (but see problem 8) |
| customs-hard | **fail** | 0.1% | auto | 1.45 | 0.96 | 255 | **carbon text 0.58** (lost) |
| customs-yellow-medium | weak | 0.0% | auto | 1.70 | 0.89 | 255 | seal hue +16° |
| book-easy | weak | 0.2% | auto | 1.67 | 0.97 | 255±0.8 | colour cast 5.0; flattenBookSpread bow 0.25 (lib only) |
| book-medium | **fail** | 0.4% | auto | 1.50 | 0.92 | 253±10.4 | gutter shading 7.0, fingers in scan |
| book-hard | **fail** | 27.4% | auto | 0.78 | 0.81 | 254±9.6 | spread not found |
| whiteboard-easy / medium | weak / pass | 1.1% / 0.8% | enhanceWhiteboard+color | 1.36 / 1.25 | 0.97 / 0.95 | 255 | frame instead of board (fine); ghosts 98–99 % removed |
| whiteboard-hard | **fail** | 2.8% | enhanceWhiteboard+color | 0.72 | 0.82 | 255 | glare: marker colours 0.42 |
| receipt-full-easy / medium | pass | 0.0% | bw | 1.73 | 0.98 / 0.95 | 255 | – |
| receipt-full-hard | **fail** | not found | bw | 1.69 | 0.96 | 255 | not found on granite |
| receipt-stitch | **fail** | – | stitchVertical | – | – | – | **46 mm duplicated** at seam 1 |
| showthrough-easy / medium | pass | 0.0% | auto | 1.61 / 1.65 | 0.96 / 0.91 | 255 | 94 % removed (by bw thresholding) |
| showthrough-hard | weak | 0.1% | auto | 1.18 | 0.84 | 255 | glyph shape 0.84 |
| screen-easy | **fail** | 1.7% | auto (→ bw_stamp) | 1.04 | 0.84 | **213±88.9** | page full of speckle, moiré 41.7 |
| screen-medium | **fail** | 1.6% | auto (→ color) | 1.14 | 1.01 | 247±15.4 | moiré 7.6 / 13.4 |
| screen-hard | **fail** | 1.3% | auto (→ color) | 0.62 | 0.95 | 252±10.9 | moiré, legibility 0.62 |
| notes-easy / medium | pass | 0.0% | fadeRuledLines+auto | 1.45 | 0.95 / 0.93 | 255 | ruled lines 100 % gone; blue ink → navy (0.35–0.49) |
| notes-hard | **fail** | not found | fadeRuledLines+auto | 1.08 | 1.00 | 255 | not found; ruled lines 27 % |
| contract-lowres / invoice-lowres | pass | 0.0% / 0.1% | auto | 1.51 / 1.36 | 0.95 / 0.89 | 255 | – |
| receipt-seg1–3 | pass | 0.1–0.2% | bw | 1.37–1.47 | 0.99–1.01 | 255 | – |

Full per-check table: `packages/imaging/bench/out/summary.md`; every image: `bench/out/report.html`.

**What already works well** (at par with a good scanner app on these inputs): corner detection on paper
against cloth / wood (≤ 0.4 % of the diagonal), perspective, white paper without shading or cast, red seals
kept red (retention 0.8–1.2, hue ≤ 2°), blue signatures, receipts as single shots, whiteboard ghosting
(98–99 % removed), ruled-line fading (100 %), red-mark removal and red-keeping on exams, show-through in
black-and-white output (94–99 %), `findMrz` on the passport (IoU 0.72–0.74, TD3, 2 lines), gutter location
for splitting books (1.6–1.9 mm).

## After the capture fixes

2026-12-22, 07:10 UTC. `src/detect.ts`, `src/quality.ts` and `src/stitch.ts` were reworked after the
baseline above (`src/warp.ts` needed no change). Two targeted bench runs (`--only … --merge`, 07:03 and
07:07 UTC) re-measured every scene whose corners, hints or stitching could change: 35 of the 49 graded
results. The other 14 keep their results from earlier runs. On those, the dev harness with the new code
gives the same corners (± 0.01 %) and no new hints. The other agents' filter and mode work is still
landing, so checks other than corners, hints and seams are not final. The next full run replaces every
number in this section.

**Grades** (all 49): 19 pass / 9 weak / 21 fail → **26 pass / 8 weak / 15 fail**. All 9 changed grades
come from these fixes:

| scene | before | after | why |
|---|---|---|---|
| contract-hard, receipt-full-hard | **fail** (not found) | pass | page found on the white / granite table (corners 0.12 % / 0.05 %) |
| notes-hard | **fail** (not found; ruled lines 27 % faded) | weak (glyph shape 0.84) | found (0.19 %), so the ruled lines are faded now |
| idcard-front-easy, idcard-back-medium | weak (corners 2.7 / 2.2 %) | pass | 0.03 / 0.06 % |
| idcard-copy-easy | **fail** (card printed 90.2×55.9 mm) | pass | 85.60×53.99 mm, worst corner 0.05 mm |
| idcard-copy-medium | **fail** (88.6×55.7 mm) | weak (red SPECIMEN print 0.52) | 85.64×54.01 mm, worst corner 0.08 mm |
| whiteboard-easy | weak (corners 1.1 %) | pass | board found, 0.03 % |
| receipt-stitch | **fail** (46.3 mm duplicated) | pass | seams 0.01 mm |

### Corners

![white table after](img/after-05-detect-white-table.jpg)

Max corner error in % of the page diagonal (detector confidence in brackets).

| scene | before | after |
|---|---|---|
| idcard-front / back easy | 2.68 % (0.27) / 0.04 % | 0.03 % (0.99) / 0.03 % |
| idcard-front / back medium | 2.45 % / 2.22 % (0.41) | 0.06 % / 0.06 % (0.99) |
| idcard-front / back hard | 0.42 % / 0.17 % | 0.42 % / 0.18 % (glare + blur) |
| contract-hard / receipt-full-hard / notes-hard | not found ×3 | 0.12 % (0.79) / 0.05 % (0.96) / 0.19 % (0.81) |
| whiteboard easy / medium / hard | 1.14 / 0.82 / 2.79 % (frame or part of it) | 0.03 / 0.04 / 0.05 % (the board) |
| exam-hard / book-medium | 0.38 % / 0.44 % (0.58) | 0.10 % / 0.32 % (0.74) |
| passport-hard | 100.7 % (wrong object) | 0.57 % (the data page) |
| book-hard | 27.4 % (0.26) | 35.8 % (0.58, `reliable: false`) |
| passport easy / medium | booklet (0.0 % vs booklet) | unchanged |
| screen easy / medium / hard | 1.7 / 1.6 / 1.3 % | unchanged |
| the other 24 scenes | ≤ 0.23 % | unchanged except receipt-seg2: 0.08 → 0.21 % |

New in the result: `reliable` (and `edgeSupport` per side). It is `false` on 4 of the 45 photos.
book-hard is the only wrong quad other than the passport booklet. The three receipt segments are cut off
by design: top / bottom support ≈ 0.

**ID-card 1:1 copy** (app path: colour pages → `layoutIdCard` at 200 dpi; card printed size, worst corner
error):

![id copy after](img/after-04-idcard-copy.jpg)

| scene | before | after |
|---|---|---|
| idcard-copy-easy | 90.2×55.9 mm, 4.6 mm | **85.60×53.99 mm, 0.05 mm** |
| idcard-copy-medium | 88.6×55.7 mm, 3.4 mm | **85.64×54.01 mm, 0.08 mm** |
| idcard-copy-hard | 86.1×54.6 mm, 0.66 mm | 86.16×54.49 mm, 0.62 mm (glare + blur) |

The ±0.5 mm target is met on easy and medium. `layoutCopies([{ sizeId: "id1" }])` agrees (0.05 /
0.08 mm). With ground-truth corners it is 0.03 mm.

### Quality hints

`assessQuality` on the 1600 px capture with the detected quad:

| hint | before | after |
|---|---|---|
| glare | 14 / 15, 2 false alarms | 15 / 15, 2 false alarms (whiteboard-easy, screen-hard, as before) |
| blurry | **0 / 13** | **13 / 13**, plus contract-lowres and invoice-lowres (see below) |
| finger | 1 / 2, **6 false alarms** (invoice-medium, invoice-lowres, both ID-card backs, exam-hard, whiteboard-medium) | 2 / 2, **0 false alarms** |
| no_document | 3 (pages not found) | 0 |

New `blurSigma` (edge spread in px of the analysed ≤ 1600 px frame):

- 0.39–0.47 on every sharp capture;
- 0.53–0.67 on the 13 blurred hard scenes;
- 0.75–0.77 on the two low-res captures.

The low-res flags are correct. The bench's "expected blurry" rule (σ > 1.4 or motion > 4 in *scene*
pixels) misses that those two scenes are rendered at capture size: their 0.8 px blur stays 0.8 px, more
than the 0.6 px left of the hard scenes' blur after downscaling. Measured at capture size (σ ≥ 0.5 or
motion ≥ 1.5 px; new `quality.blurAtCapture` in `results.json`, informational only), blur scores
**15 / 15 with no false alarm**. Glare damage itself is unchanged: the ID card's text is still 0.52–0.56
under hard light.

### Receipt stitching

![stitch after](img/after-06-receipt-stitch.jpg)

| strips | before (seam 1 / seam 2) | after (seam 1 / seam 2) |
|---|---|---|
| detected corners → colour | −46.3 mm (no match → concatenated) / 0.18 mm | 0.006 / −0.011 mm, confidence 1.00 / 1.00, scale 0.998 / 0.997 |
| detected corners → bw (app) | −46.3 / 0.18 mm | 0.008 / −0.010 mm |
| ground-truth corners | −46.6 / −47.6 mm (false 39-row match) | 0.001 / 0.000 mm |
| exact same-scale strips | 0.04 / −0.02 mm | −0.002 / −0.019 mm |

The detailed result now carries `ok`, `seams[{ overlap, confidence, scale }]` and `placements`.

- `test/stitch-v2.test.ts`: keystoned, relit and 1.5°-rotated shots join (band NCC > 0.9). Shots with a
  gap give `ok: false` (overlap 0, confidence 0, plain concatenation). Endlessly repeated lines give
  `ok: false` (confidence < 0.35).
- Dev sweep: rotation up to ±3.5°, scale −7…+6 % and overlap 6–70 % all join.

### Time

Old and new code were timed back to back on this machine (load 3–6; desktop V8, Hermes is several
times slower).

| function | before | after |
|---|---|---|
| `detectDocument` (median of 45 captures at 1600 px, min of 5) | 35 ms | 48 ms |
| `assessQuality` (same) | 36 ms | 58 ms |
| `stitchVerticalDetailed` (3 × 900×1700, median of 7) | 42 ms | 104 ms |

### For the apps

1. Pass `expect` per mode: `"card"` (ID card), `"passport"`, `"spread"` (book), otherwise `"page"`.
2. Show the corner editor when `detectDocument` returns `null` or `reliable === false`, instead of the
   full frame. Receipt segments are the exception: their open ends are expected, so check the left and
   right sides instead (`edgeSupport` runs top, right, bottom, left: use `[1]` and `[3]`).
3. `blurry` can now drive a "hold still" retake prompt; `blurSigma` gives the amount.
4. Receipts: when `stitchVerticalDetailed(…).ok === false`, ask for a retake with more overlap instead of
   saving the joined image. A multi-shot receipt mode can be wired now.

### Still open

- **passport easy / medium**: the booklet is still returned. An open booklet and the data page are both
  ≈ √2, so `expect: "passport"` cannot tell them apart. The fix is the MRZ → data-page helper (modes
  agent).
- **passport-hard**: the data page is found now, but the page fails on glare and blur (text 0.31, MRZ
  not found).
- **book-hard** (curled spread with the cover board around it, white table): the quad is wrong, but it
  comes back `reliable: false`.
- **ID cards under hard light**: the copy is 0.6 mm off; that passes (≤ 1 mm) but misses ±0.5 mm.

**Evidence**:

- Contact sheets: `img/after-04-idcard-copy.jpg`, `img/after-05-detect-white-table.jpg` and
  `img/after-06-receipt-stitch.jpg` (same layout as sheets 04–06 below).
- Per scene: `bench/out/sheets/<scene>.jpg` and `bench/out/results/<scene>/input.t.jpg` (green = ground
  truth, red = detected).
- `bench/out/results.json`:
  - `detection.cornerErrPct`, `.confidence`, `.reliable`, `.edgeSupport`;
  - `quality.hints`, `.blurSigma`, `.blurAtCapture`;
  - receipt-stitch `metrics.seam1ErrMm`, `.seam1Conf`, `.seam1Scale`, `.stitchOk`.
- `bench/out/report.html`: new columns conf1, conf2 and stitch ok.
- Tests: `packages/imaging/test/detect-v2.test.ts`, `quality-v2.test.ts`, `stitch-v2.test.ts`. The suite
  passes (21 files, 153 tests) and the typecheck is clean.

## The 10 worst problems (ranked by user impact)

### 1. Pages are stored at ~110 dpi — small print and superscripts break up in black-and-white

![resolution](img/01-resolution.jpg)

- **What**: `CAPTURE_MAX_SIDE = 1600` (`freedomscan-android/src/lib/pipeline/capture.ts:42`) caps an A4 page
  at **915×1292 px ≈ 111 dpi** (invoice 137 dpi). At that size `auto` (→ `bw_stamp`) turns exponents,
  6–8 pt labels and dense hanzi into blobs: on the exam the exponents are unreadable ("C. a⁶" reads like
  "C. n⁵", "B." like "Ii."), dense characters (若, 则) clog up, and the invoice's brown labels (购买方,
  纳税人识别号) become smudges. 2400 (166 dpi) is clean, 3200 (221 dpi) is close to the ground truth.
- **Numbers** (contract-medium, 1600 → 2400 → 3200): SSIM vs ideal 0.838 → 0.895 → 0.917, ink F1 0.774 →
  0.786 → 0.800, over-darkening C/C* 1.63 → 1.48 → 1.39 (1 = ideal). `detectMoire` also only sees the
  screen-medium moiré from 2400 up (0.00 → 0.82).
- **Evidence**: `bench/out/sweep/*@1600.jpg` vs `@2400` / `@3200` / `@gt` (same physical scale, nearest
  neighbour = the real output pixels).
- **Fix**: app — decode at ≥ 2400 (3200 for exam / form / invoice / book), keep detection on a ≤ 1600 copy;
  filters — binarize at ≥ 200 dpi equivalent (upsample ×2 before thresholding when the page is < 150 dpi).

### 2. Photo of a screen → "auto" binarizes the moiré → a page of black speckle

![screen](img/02-screen-moire.jpg)

- **What**: on screen-easy `chooseAutoFilter` resolves to `bw_stamp`; the LCD moiré becomes 1-bit noise over
  the whole page (paper 213 ± 88.9, band RMS 41.7; ideal paper is 255 ± 0). `reduceMoire + auto` (band 41.1) and
  `autoFix + auto` (41.5) are no better because the threshold still fires on the residual pattern.
  `photocopy` / `grayscale` / `color` give readable pages (band 6–11).
- **Detector**: `detectMoire` @1600: screens 0.63 / **0.00** / 0.72 (easy / medium / hard); ≥ 0.5 on **5 of 39
  non-screen pages** (ID-card guilloche ×3, notes-easy ruled paper, book-hard) — not reliable
  enough to switch modes automatically. `autoFix` applies `moire` on those 5 pages too, and not on
  screen-medium.
- **Evidence**: `bench/out/results/screen-easy/filter_auto.jpg`, `…/opt_reduceMoire_auto.jpg`.
- **Fix**: auto must never pick a binary mode when the page has a strong periodic / high-frequency texture
  (use grayscale or photocopy, descreen first); moiré detection should include the low-frequency beat bands
  and be validated against guilloche and ruled paper.

### 3. Exam mode (试卷) leaves most of the handwriting

![exam](img/03-exam.jpg)

- **What** (app path = exam tool on the stored `auto` page): removed blue 88 / 55 / 44 %, black gel pen
  22 / 33 / 23 %, pencil 25 / 28 / 62 %, red 100 % (easy / medium / hard); exam-hard also loses 4.7 % of the
  printed questions. At 1:1 the "4" and parts of "(a+3)(a−3)" are still visible.
- **Diagnosis**:
  1. The app feeds `removeHandwriting` the **filtered** page (`exam-clean.tsx:55` → `readPagePreview` = the
     stored `bw_stamp` page): ink colour is gone. On the colour page the same call removes blue **99–100 %**
     (easy/medium).
  2. Black gel pen is kept by default; `cleanExamPaper({ blackInk: "remove" })` currently removes no more than
     the default (25–31 %) and on exam-medium erases part of the bold printed heading 填空题 (print lost
     2.4 %, visible in the sheet's middle crop).
  3. Pencil is barely treated as handwriting: on the colour page `removeHandwriting` removes 4–5 % of it,
     `cleanExamPaper` 21–50 %; and `auto` turns it into solid strokes like print (79 % of the pencil pixels
     darker than mid-grey after `auto` vs 19 % in the photo, exam-easy).
  4. Under a warm lamp (exam-hard) `removeHandwriting` on the raw page removes 26 % of the blue and **24 % of
     the print**; `cleanExamPaper` normalizes the paper first: blue 95 %, pencil 50 %, red 100 %, but 7.1 %
     of the print lost.
- **Evidence**: `bench/out/results/exam-medium/app_exam-all.jpg`, `…/hw_all.jpg`,
  `…/exam_clean-black.jpg`, `bench/out/results/exam-hard/hw_all.jpg`.
- **Fix**: app — run the exam tool on the unfiltered warped page (keep it, or re-warp from the source), then
  filter; library — black-ink handwriting needs stroke-shape cues (width variation, slant, connectedness
  vs the print's font), not colour; normalize white balance before ink classification.

### 4. ID-card 1:1 copy (身份证复印件) is 3–5 mm too large and cuts the card edge

![id copy](img/04-idcard-copy.jpg)

- **What**: on cloth / wood the detector snaps 1.5–2.5 mm **inside** the card outline on 3 of the 4 easy /
  medium card photos (corner error 2.2–2.7 % of the diagonal). `layoutIdCard` then scales that crop to 85.6 mm, so the card content prints at
  **90.2×55.9 mm (easy) / 88.6×55.7 mm (medium)** instead of 85.6×53.98, with the rounded corners and the
  outer 1–2 mm missing. With ground-truth corners the same code prints 85.6×54.0 mm exactly (0.0 mm).
  `layoutCopies([{sizeId:"id1"}])` gives the same 3.3–4.6 mm error. The aspect ratio stays right (the cut is
  even on all sides), so no aspect check can catch it; `layoutCopies` warns at most `upscaled`.
- **Evidence**: `bench/out/results/idcard-copy-medium/app_layout200.jpg` (+ `.c.jpg`: green = true 85.6 ×
  53.98 mm frame), `bench/out/results/idcard-front-medium/input.t.jpg` (red = detected).
- **Fix**: card-specific corner refinement (sub-pixel edge fit along the four sides, rounded-corner model,
  ID-1 aspect as a prior); the app should show the detected outline on the card before printing.
- **Status (07:10 UTC)**: fixed. Card corners are 0.03–0.06 % and the copies print at 85.60×53.99 /
  85.64×54.01 mm (worst corner 0.05 / 0.08 mm). See [After the capture fixes](#after-the-capture-fixes).

### 5. White or light table: page not found → the "scan" is the whole photo

![white table](img/05-detect-white-table.jpg)

- **What**: contract-hard, receipt-full-hard, notes-hard: `detectDocument` returns nothing on a white /
  light-grey table with clutter, strong shadow and glare; the app falls back to the full frame, so the output
  keeps the perspective, the table, the pen and the sticky note. book-hard (27 % error) and passport-hard
  (100.7 %, wrong object) are wrong detections. The page edge is clearly visible to a person (green outline).
- **Evidence**: `bench/out/results/contract-hard/input.t.jpg`, `…/filter_auto.jpg`.
- **Fix**: detection on low-contrast backgrounds (colour/chroma edges, shadow-side edges, line voting with
  the page aspect as prior), and a manual-corner prompt when confidence is low instead of a silent full frame.
- **Status (07:10 UTC)**: the three pages are found (0.05–0.19 %) and passport-hard finds the data page
  (0.57 %). book-hard is still wrong (35.8 %), but it comes back with `reliable: false`, the app's cue for
  the corner editor.

### 6. Long receipt stitching duplicates 46 mm

![stitch](img/06-receipt-stitch.jpg)

- **What**: three overlapping shots of a 33 cm receipt → `stitchVerticalDetailed`: seam 1 not matched
  (overlap 0, score 0 → silent plain concatenation), items 06–10 appear twice (**46.3 mm duplicated**);
  seam 2 is fine (0.18 mm). With ground-truth corners both seams go wrong (46.6 mm concatenated, 47.6 mm from
  a false 39-row match). With three strips cut from one exact rectangle at one scale it is perfect
  (0.04 mm), so the single-scale row-profile NCC is too brittle for real shots, whose warped strips differ
  in scale by a few per cent (the warp size is estimated per shot), in light and in blur.
- **App**: receipt mode is single-page (`SINGLE_PAGE` in `camera.ts`); stitching is not wired.
- **Evidence**: `bench/out/results/receipt-stitch/app_stitch-bw.jpg` (+ `.c.jpg`, seam marked red).
- **Fix**: search vertical scale (±10 %) in the overlap match or match 2-D features, normalize lighting
  first; when no overlap is found, return an error ("retake with more overlap") instead of concatenating;
  then wire a multi-shot receipt mode.
- **Status (07:10 UTC)**: fixed. Seams are 0.01 mm (0.00 mm with ground-truth corners). When no reliable
  overlap is found the result says `ok: false` instead of concatenating silently. The multi-shot mode can
  be wired now.

### 7. Book mode is plain warp + auto: gutter shadow, curved lines, fingers in the scan

![book](img/07-book.jpg)

- **What**: the app output is one image with both pages, a dark gutter band (shading 7.0, paper σ 10.4),
  curved lines (bow p90 0.43 / 0.76 line heights on easy / medium vs 0.13 for flat print) and the user's thumbs in colour.
- **Library parts already there** (not wired): `findBookGutter` + `splitBookSpread` within 1.6–1.9 mm;
  `flattenBookSpread` straightens the lines (bow p90 0.11–0.17 on medium vs 0.13 for flat print, but
  0.19–0.30 on the mild easy curl and up to 0.59 on hard); `{ fingers: "remove" }` leaves skin on 1.1–1.3 %
  of the page (4.5 % with `keep`);
  `removeFingers` on the spread leaves white patches with the finger's shadow outline (paper σ 18 before the
  filter; 100 % paper-like after `auto`). `autoFix` reports `show_through` on book pages that have none.
- **Evidence**: `bench/out/results/book-medium/filter_auto.jpg`, `…/book_flatten-remove-0-auto.jpg`,
  `…/book_removeFingers.jpg`.
- **Fix**: wire book mode = `flattenBookSpread({ fingers: "remove" })` → filter per page; inpaint fingers with
  paper texture instead of flat white.

### 8. Customs carbon copy (报关单): carbon writing lost under strong light; `cleanCarbonForm` recovers it

![customs](img/08-customs-carbon.jpg)

- **What**: customs-hard (granite table, glare): `auto` keeps the print but drops the bluish carbon writing
  (**C/C* 0.58**, glyph shape 0.34 — only fragments of 样本测试有限公司 / YB-2026-0001 remain). The library's
  `cleanCarbonForm` brings it back (carbon 3.15) — legible at 1:1, but blotchy (shape 0.49) and speckled
  (paper σ 5.2; after the 03:40 change σ 0.4, shape 0.53 — the sheet shows the earlier output).
  In easy / medium `auto` keeps the carbon text (3.6–4.2) but at 111 dpi the hanzi are broken.
  Yellow copy: seal hue +16°. The app's form mode does not call `cleanCarbonForm`.
- **Evidence**: `bench/out/results/customs-hard/filter_auto.jpg`, `…/opt_cleanCarbonForm.jpg`.
- **Fix**: a 报关单 / carbon mode using `cleanCarbonForm`, at ≥ 2400 capture; smoother stroke reconstruction.

### 9. Passport: the whole booklet is detected, and the 1:1 copy shrinks the data page to 66 %

![passport](img/09-passport.jpg)

- **What**: the detector returns the open booklet (correct as an outline: 0.0 % vs the booklet), so the page
  is half blank visa page. `layoutCopies([{ sizeId: "passport" }])` turns the 125×88 mm frame upright to
  match the portrait booklet (≈ 133×184 mm, aspect within the 4 % stretch tolerance) and squeezes the whole
  booklet into it → data page printed at **82.7×59.8 mm**, warnings only `upscaled`. With the data page's
  own corners: 125.0×88.0 mm, 0.0 mm. Glare (medium) washes out light print in `color` (C/C* 0.63, same with
  ground-truth corners). passport-hard: wrong object, MRZ not found.
- **Evidence**: `bench/out/results/passport-medium/copies_passport.jpg`, `…/filter_color.jpg`.
- **Fix**: use `findMrz` (works: IoU 0.72–0.74, TD3) to locate the data page inside the booklet (TD3 page =
  125×88 mm with the MRZ at its bottom); reject a "passport" item whose aspect only fits after rotation.
- **Status (07:10 UTC), detection only**: passport-hard now finds the data page (0.57 %). On easy and
  medium the booklet is still returned: booklet and data page are both ≈ √2, so
  `detectDocument(…, { expect: "passport" })` cannot separate them. The MRZ → data-page helper has to.

### 10. Glare and blur: no warning for blur, glare destroys cards and whiteboards

![glare](img/11-idcard-glare.jpg)

- **What**: `assessQuality` flags glare in 14 of 15 glare scenes but **blur in 0 of 13** blurred scenes;
  "finger" is spurious on 6 scenes (wood backgrounds). Under hard light the ID card's text drops to
  C/C* 0.52–0.56 and the red print to 0.12; whiteboard-hard marker colours 0.42; nothing downstream can
  restore what the glare removed.
- **Evidence**: `bench/out/results/idcard-front-hard/filter_color.jpg`, `bench/out/results/whiteboard-hard/app.jpg`,
  `quality` in `bench/out/results.json`.
- **Fix**: a working blur hint (Laplacian / edge-width on the page area), glare hint → "tilt the card",
  optionally two-shot glare fusion for cards.
- **Status (07:10 UTC)**: the hints are fixed: blur 13 / 13 (with the new `blurSigma`), finger 2 / 2 with
  no false alarm, glare 15 / 15. The glare damage itself is unchanged.

### Also found

- **Show-through** (`10-showthrough.jpg`): `detectShowThrough` scores **0.00** on pages with visible mirrored,
  blurred show-through at 1600 / 2400 / 3200 (ghost fraction ≤ 0.0002), so `removeShowThrough` and
  `autoFix` do nothing (6–18 % removed); `auto` / `photocopy` remove 91–99 % by thresholding, but `color`
  keeps 43–56 % and `grayscale` 58–73 % of the ghosts.
- **Notes** (`12-notes-ink.jpg`): ruled lines 100 % faded, writing kept; blue ink ends up navy/black (colour
  retention 0.35–0.49) — fine for archiving, not for "keep my blue notes blue".
- **classifyCardSide** (with a stylized skin-tone portrait): 3 of 6 sides right, 2 `unknown`, front-hard
  (glare) called `back`. A real face detector would do better; the bench portrait is a cartoon.
- **autoFix** (42 pages): `shadows` 32×, `lighting` 22×, `color_cast` 20×, `moire` 7× (2 of 3 screens + 5
  false), `show_through` 2× (both on book pages without show-through, 0 of 3 show-through pages),
  **`sharpen` 0×** — not even on the 13 blurred hard scenes. Followed by the mode's default filter it is
  mostly neutral: paper evenness improves on 3 pages (idcard-back-hard σ 3.1 → 0.2, book-medium 10.4 → 8.3,
  screen-hard 10.9 → 8.7), legibility drops on book-hard (C/C* 0.78 → 0.67, false `moire`), all other
  scores within ± 0.03. On its own (paper ≈ 242 median) it has less text contrast than `color` on 37 of
  38 pages (median −0.37 C/C*).
- **Sharpen before the default filter** helps exactly where autoFix does not apply it: invoice-hard
  (motion blur) C/C* 0.83 → **0.96**, ID hard 0.52–0.56 → 0.60–0.65, passport-medium 0.63 → 0.74, book-hard
  0.78 → 0.85; it slightly roughens sharp captures (glyph shape −0.02 … −0.07) and amplifies screen moiré
  (paper σ +7 … +11) — so it needs a working blur detector (problem 10).

## Timing and resolution

Apple M4 (10 cores), Node 24; each cell is the minimum of 4 timings (2 per bench run, 2 runs) because
other agents were running tests (load average 3–5; single timings vary ±20 %). The phone runs this
TypeScript in Hermes (bytecode interpreter, no JIT) on slower cores: expect several times these numbers —
measure on a device before changing the default.

| document | capture side | page px | ≈ dpi | detect | warp | auto | color | bw | mode step | SSIM vs ideal | ink F1 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| contract (A4) | 1600 | 915×1292 | 111 | 39 | 19 | 115 | 84 | 77 | – | 0.838 | 0.774 |
| contract (A4) | 2400 | 1372×1941 | 166 | 43 | 48 | 180 | 134 | 106 | – | 0.895 | 0.786 |
| contract (A4) | 3200 | 1830×2587 | 221 | 49 | 82 | 264 | 203 | 141 | – | 0.917 | 0.800 |
| invoice (240 mm) | 1600 | 1298×757 | 137 | 39 | 16 | 89 | 68 | 57 | – | 0.897 | 0.824 |
| invoice (240 mm) | 2400 | 1947×1135 | 206 | 43 | 35 | 140 | 109 | 84 | – | 0.935 | 0.843 |
| invoice (240 mm) | 3200 | 2596×1514 | 275 | 48 | 63 | 204 | 168 | 116 | – | 0.947 | 0.861 |
| exam (A4) | 1600 | 915×1294 | 111 | 39 | 19 | 103 | 79 | 67 | removeHandwriting 134, cleanExamPaper 185 | 0.905 | 0.811 |
| exam (A4) | 2400 | 1372×1940 | 166 | 42 | 42 | 170 | 133 | 102 | 234, 328 | 0.942 | 0.836 |
| exam (A4) | 3200 | 1829×2588 | 221 | 49 | 74 | 247 | 210 | 142 | 454, 585 | 0.956 | 0.845 |
| book spread (296 mm) | 1600 | 1394×1067 | 120 | 38 | 23 | 110 | 97 | 83 | flattenBookSpread 145 | – | – |
| book spread (296 mm) | 2400 | 2087×1568 | 179 | 42 | 52 | 171 | 159 | 125 | 193 | – | – |
| book spread (296 mm) | 3200 | 2783×2091 | 239 | 48 | 92 | 273 | 259 | 176 | 264 | – | – |

Times in ms. Medians over all 45 scenes at 1600 (last run): detect 39, assessQuality 48, warp 21,
auto 117, bw 80, color 81, photocopy 83, sharpen 21, reduceMoire 99, detectMoire 95, removeShowThrough 159,
cleanCarbonForm 94, findMrz 83, **autoFix 313** (max 747).

**Recommendation**: detection stays at ≤ 1600 (already accurate; its cost barely grows); decode and warp
the page at **2400 by default** (≈ 166 dpi on A4; warp + auto +70 %, 122–134 → 211–228 ms here) and
**3200 for exam, form/customs, invoice and book** (≈ 220 dpi; ×2.6), or show the 1600 result at once and
render the full-resolution page in the background. The exam steps grow ×3.2–3.4 at 3200 and `autoFix`
(313 ms at 1600) was not swept — measure both on a device first.

## Wiring gaps in the app (cheap wins)

1. Exam tool runs on the filtered page → pass the unfiltered warped page (problem 3).
2. Book mode: no split / dewarp / finger removal although `flattenBookSpread` exists (problem 7).
3. Receipt: single page, no stitching (problem 6 must be fixed first).
4. Form/customs: no `cleanCarbonForm` (problem 8). Screen photos: no moiré path (problem 2).
5. ID-card tool lays out at 200 dpi; the bench shows the same size error at 300 dpi, so dpi is not the
   cause — corner accuracy is (problem 4).
6. All new library functions (`autoFix`, `sharpen`, `adjustImage`, `reduceMoire`, `removeShowThrough`,
   `cleanExamPaper`, `flattenBookSpread`, `dewarpPage`, `layoutCopies`, `classifyCardSide`, `findMrz`,
   `cleanCarbonForm`, …) are exported from `src/index.ts` now; none of them is called by the app yet.

## What the bench picks up automatically

- New filter modes (from `FILTER_MODES`, or by probing `applyFilter`): all are run, graded and timed.
- Optional functions, whether exported from `index.ts` or only from a `src/*.ts` module: `sharpen`,
  `adjustImage`, `removeShowThrough`, `reduceMoire`, `autoFix` (with its `applied` list), `dewarpPage`,
  `flattenBookSpread`, `cleanExamPaper`, `layoutCopies`, `findMrz`, `cleanCarbonForm`, `classifyCardSide`,
  `detectMoire`, `detectShowThrough`; pre-steps are also chained into the mode's default filter.
- App constants are copied into `bench/lib/pipeline.ts` (`CFG`, capture size via `--max-side`): if the app
  changes a mode's default filter, cleanup or the ID-card dpi, update `CFG`.

## Limits

Synthetic scenes, however careful, are not phone photos: no lens distortion, rolling shutter, HDR tone
mapping or real paper texture; the portrait is a cartoon; handwriting is font-based (HanziPen / Kaiti /
Xingkai), so stroke-shape cues may be easier or harder than real pens. Timing is desktop V8, not Hermes.
Confirm the top items with a handful of real photos before large rewrites.

Contact sheets: `img/01-resolution.jpg` … `img/12-notes-ink.jpg` (regenerate with `--doc-sheets`).
