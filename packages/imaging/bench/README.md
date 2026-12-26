# Scan-quality bench (`@freedomscan/imaging`)

Hard numbers for "phone photo → clean scan", scenario by scenario. The bench renders clean
ground-truth documents, photographs them with its own camera / lighting simulator, runs exactly
what the app does with the photo, runs every other relevant library function, and scores every
output against the ground truth **pixel for pixel through the known geometry** (no registration).
What the app makes of a page is also **read back** with its own offline recognizer, next to the
photo it was made from.

```sh
pnpm --filter @freedomscan/imaging bench          # full: 13 scenarios × easy/medium/hard + extras (~10 min first run)
node bench/run.ts --stored                        # only the pages the app keeps, at their size (~9 min) → out/stored/
node bench/run.ts --quick                         # medium variants only, no timing sweep (~3 min)
node bench/run.ts --only exam,book                # scenarios or scene-id substrings
node bench/run.ts --report                        # re-grade + re-render from out/results.json (after editing grade.ts)
node bench/run.ts --no-save                       # metrics only, no images
node bench/run.ts --sweep | --no-sweep            # force / skip the 1600/2400/3200 timing sweep
node bench/run.ts --merge --only exam             # keep the other scenes (and the sweep) of the last results.json
node bench/run.ts --max-side 2400                 # working resolution (app: ANALYSIS_MAX_SIDE = 1600)
```

There is no `--help`: whatever it does not know starts a full run. `--stored` goes together with `--only`,
`--merge` and `--report`. The results of both runs are written up in
[docs/qa/scan-bench.md](../../../docs/qa/scan-bench.md).

Needs **Google Chrome** installed (driven headless by `playwright-core`, `channel: "chrome"`; no
browser download). Chrome is used to render the documents with real CJK fonts, as the JPEG codec
and to draw the contact sheets. Everything else (scene synthesis, metrics) is plain TypeScript in
`bench/lib`, independent of the library under test. Not part of `typecheck` / `test`. Reading back
needs the text networks (`pnpm --filter @freedomscan/ocr models`); without them the bench says so and
leaves that check out.

Outputs (`bench/out/`, git-ignored; with `--stored` all but the scenes and the ground truth lie in `bench/out/stored/`):

| path | content |
|---|---|
| `report.html` | summary matrix, rules, timing, per scene: input with GT (green) / detected (red) corners, every output, ideal, metric table |
| `summary.md` | the same tables in Markdown + sorted list of failing checks |
| `results.json` | every number |
| `sheets/<scene>.jpg` | one JPEG contact sheet per scene (thumbnails + 1:1 detail crops), < 250 KB |
| `results/<scene>/` | every output at full size (`*.jpg`), thumbnails (`*.t.jpg`), 1:1 crops (`*.c.jpg`) |
| `scenes/<scene>/` | the synthetic camera photo (`scene.jpg`, 4032×3024) + `truth.json` (cached, keyed by spec + source hash) |
| `gt/<doc>/` | ground-truth renders: texture, clean target, one coverage mask per layer (cached) |

## What runs

Per scene, replaying `freedomscan-android/src/lib/pipeline/chain.ts`:

1. camera JPEG (4032×3024, q 0.70–0.92) → downscale to **1600 px** + JPEG q 0.92. That is the copy the app
   finds the page on and makes its preview from; an A4 page has ≈ 110 dpi in it. The page it stores is cut out
   of the photo itself, 2400 or 3200 px long (3200: contract, invoice, exam, customs, book). `--stored` judges
   that page and leaves the other looks and tools out; the full run judges everything at the preview's size
2. `detectDocument` → `isConvexQuad ? clampQuad : full frame` → `assessQuality(img, quad)`
3. `warpPerspective` (skipped for a full-frame quad, like `warpPage`)
4. the mode's own step (`fadeRuledLines` for notes, `cleanCarbonForm` for customs forms on tinted paper,
   `cleanExamPaper` with the handwriting network for exams, the data page cut out of a passport) →
   `autoFix(page, { beforeLook: true })` → **the look the app starts the mode with** (`whiteboard` for a
   whiteboard, `original` after a carbon form, `auto` for the rest) = **"app" output**. A book spread first
   goes through `removeFingers` → `removeGutterShadow`; the two pages the app keeps of it
   (`flattenBookSpread{remove}` + look) are what is read back
5. every `FilterMode` the library accepts (auto-detected), plus the mode tools:
   * exam: the app's exam tool (`app:exam-all`, `app:exam-answers_only` = red marks stay) with the network of
     `packages/vision`; the same by rules alone (`hw:*`, `exam:clean*`)
   * book: `removeFingers` (+auto), `findBookGutter` + `splitBookSpread`, `flattenBookSpread{fingers}`, `dewarpPage` per half
   * ID card: front + back as the app stores them → `layoutIdCard(A4, 300 dpi)` (app), the same from the color
     look, photocopy-filtered cards, GT-corner oracle
   * receipt: 3 overlapping shots → `stitchVerticalDetailed` (colour, bw, GT corners, exact same-scale strips)
   * passport / customs / contract: `findMrz` (box IoU on the passport, false positives elsewhere), `layoutCopies`
   * screen / show-through / customs: `reduceMoire`, `removeShowThrough`, `cleanCarbonForm`
   * all: `sharpen`, `autoFix`
6. **oracle**: the same with the ground-truth corners (separates detection errors from filter quality)

Feature detection: the runner imports `src/index.ts` **and** every `src/*.ts` module, so functions
that exist but are not exported from `index.ts` yet are still tested (listed in the report header).
Filter modes are found by calling `applyFilter` with each candidate name (`FILTER_MODES` when
exported). Optional functions are called with a few plausible signatures (`adapters.ts`); a call
that throws is reported as an error output, never a crash.

## Scenes

Documents (all data fake, marked 样本 / SPECIMEN) are HTML/CSS rendered at 300–600 dpi with macOS
CJK fonts (Songti, PingFang, Kaiti, HanziPen/Hannotate handwriting, Xingkai signatures):
contract (A4, 2 red seals, blue signatures), VAT invoice (brown form, oval + round seal, small
print), ID card front/back (ID-1, guilloche, glare), passport data page (TD3 with valid check
digits, booklet), exam paper (print + blue ballpoint, black gel, pencil, red marks — separate
masks), customs declaration on pink / yellow carbon paper (bluish carbon text, red stamp, 6 pt
print), book spread, whiteboard (markers + ghosting of old strokes), 33 cm receipt, thin paper
with mirrored show-through (back print #c4c4c4, blurred σ 0.2 mm as light scattering in the paper
does), LCD screen, ruled notebook.

The camera simulator (`scene.ts`, own math): pinhole camera (26 mm-equivalent), tilt 3–35°, yaw,
backgrounds (cloth, wood, dark wood, white table, granite with clutter, wall), illuminant
gradient + vignetting + white-balance cast in linear light, soft hand/phone shadow, specular
glare, Gaussian / motion blur, ISP sharpening, signal-dependent luma/chroma noise, JPEG via
Chrome. Books are a 3-D mesh (arc-length preserving curl, gutter ambient occlusion, page edge
"smile", thumbs with cast shadows). Screens are a sub-pixel RGB stripe LCD sampled through a Bayer
mosaic (real colour moiré). Variants: **easy** (cloth, 3–8°, even light, q 0.92), **medium** (wood,
15–22°, warm lamp, soft shadow, q 0.85), **hard** (white table or granite with clutter, 28–35°,
hard shadow, glare, cool cast, blur, q 0.70); plus 1600-px low-res captures, a yellow customs copy
and 3 receipt segments.

## Metrics

Every output that keeps the page geometry is compared with an **ideal**: the clean target
resampled into the output's own pixel grid through output px → working px (the homography of
the warp) → scene px → document px (inverse camera homography, or the rasterized book mesh),
trilinear mip sampling with the true footprint. Masks are resampled the same way, so every pixel
knows whether it is print, seal, blue pen, pencil, carbon, ghost… Detection errors therefore show
up as they would to a user (cut-off or extra margin) without any image registration.

| metric | definition |
|---|---|
| corner error | max distance between detected and true corners (best cyclic order), px and % of the page diagonal; IoU of the quads. (Of a tablet's screen the dark status bar may stay outside: it looks like the bezel.) Also recorded: the library's `confidence`, `reliable` and `edgeSupport`, when it reports them |
| SSIM / PSNR | luma, Gaussian σ 1.5, over document pixels (informational: filters change tone on purpose) |
| text C/C\* | legibility: mean (local paper level − text luma) of the output ÷ the same for the ideal, over pixels with ≥ 50 % mask coverage. 1 = as legible as the original print; filters that deepen ink score > 1 |
| glyph shape | F1 of "ink" pixels against the true strokes near this layer, ÷ the ideal's own F1. Ink is what lies ≥ 40 % of the stroke contrast below the local paper: of the ideal's contrast, or of the output's own where that is higher (a look that prints pale strokes black is not judged by the level of the pale ones; `…ShapeFixed` keeps the value against the ideal's level). Broken (over-thresholded), bloated or faded strokes score < 1 |
| read back | the recognizer of `packages/ocr` reads the clean document (once, cached as `gt/<doc>/lines.json`) and the app's page. Counted are the characters of the clean page's sure lines (confidence ≥ 0.93, three characters or more) that come back wrong, missing or in pieces; the same for the flat photo before anything was done to it, because small print is as hard to read there. Exams: the blank paper against the paper without answers |
| paper mean / σ / ≥250 | luma statistics over paper pixels far from any ink |
| shading σ | std of the paper level over 1/24-page blocks (shadow / gutter / vignetting residue) |
| colour cast | CbCr distance of the paper from the ideal paper colour or from pure white, whichever is nearer: cream book paper may come out white |
| seal chroma / hue | red seal chroma retention (output ÷ ideal) and hue error, seal pixels not under print |
| ink chroma | same for coloured pens / markers / carbon |
| removed / ghost / kept | per layer (blue, black, pencil, red, ghost, show-through, ruled): share of the layer's pixels that end up within 18 levels of the local paper and achromatic; mean residual darkness; contrast kept ÷ ideal |
| print lost | strong print pixels (away from handwriting) that lost > 65 % of their contrast |
| 1:1 size | GT card corners mapped through warp → `layoutIdCard`'s cover crop → page px → mm at the layout dpi: printed card size and worst corner displacement |
| seam error | receipt: jump of the document coordinate across each stitch seam (centre column) minus one row, mm (negative = duplicated content). Each segment is mapped through the library's own `placements` when it reports them. Also recorded: `seam{i}Conf`, `seam{i}Scale` and `stitchOk` (the library's verdict) |
| gutter error | split column vs the column where the true spread centre lies, mm on paper |
| line bow | text lines found by smearing + connected components; quadratic fit of each line's centre; sagitta ÷ line height; 90th percentile over lines, worst page |
| finger area clean | dilated true finger polygons, paper pixels: share within ±12 levels of the local paper |
| moiré | DoG (σ 0.7 − 3.5) RMS of the paper luma, and chroma RMS |
| capture hints | `assessQuality` hints vs what the scene contains (glare, blur, dark, fingers). "Blurry" is expected when σ > 1.4 or motion > 4 *scene* px. Also recorded: `blurSigma`, the blur at capture size (`captureBlurPx`, `captureMotionPx`) and `blurAtCapture` (σ ≥ 0.5 or motion ≥ 1.5 px at capture size). The low-res scenes are rendered at capture size, so only this capture-size flag counts their blur |
| timing | ms per step on Node (V8 JIT); Hermes on a phone is typically 3–10× slower |

## Grading (`lib/grade.ts`)

| check | pass | weak | why |
|---|---|---|---|
| corners | ≤ 1 % diag | ≤ 3 % | 1 % of an A4 diagonal ≈ 3.6 mm: a visible sliver of table / cut margin |
| legibility (C/C\*) | ≥ 0.9 | ≥ 0.7 | below 0.7 light print and pencil visibly fade |
| glyph shape | ≥ 0.85 | ≥ 0.7 | below 0.85 small CJK strokes break up in B&W. A page that reads back with ≤ 1 % errors is at worst weak by its strokes |
| read back | ≤ 1 % wrong, or ≤ 0.5 points more than on the photo | ≤ 5 %, or ≤ 3 points more | a look may cost a hard photo a little small print, not whole words |
| paper white (white paper only) | ≥ 235 | ≥ 220 | a "scan" should look white, not grey |
| paper σ | ≤ 6 | ≤ 12 | speckle / texture noise |
| shading σ | ≤ 3 | ≤ 6 | a 6-level gradient is visible on a white page |
| colour cast (white paper only) | ≤ 4 | ≤ 8 | |
| red seal | retention ≥ 0.7, hue ≤ 15° | ≥ 0.4, ≤ 30° | seals must stay red and solid on contracts / invoices |
| handwriting removed (exam) | ≥ 95 % | ≥ 80 % | leftovers are visible as grey ghosts |
| red kept (answers_only) | ≥ 0.6 | ≥ 0.4 | |
| print lost (exam) | ≤ 1 % | ≤ 3 % | |
| ID 1:1 size | ≤ 1 mm | ≤ 2.5 mm | offices reject copies that are visibly scaled |
| receipt seams | ≤ 1 mm | ≤ 3 mm | duplicated / missing lines |
| gutter split | ≤ 2 mm | ≤ 5 mm | |
| line bow p90 | ≤ GT + 0.08 | ≤ GT + 0.2 | |
| ghosting / show-through / ruled lines removed | ≥ 90 % | ≥ 60 % | |
| moiré | ≤ 1.5 / chroma ≤ 3 | ≤ 3 / ≤ 6 | |
| finger area clean | ≥ 90 % | ≥ 70 % | |

A scene's overall status is the worst non-informational check. Edit thresholds, then
`node bench/run.ts --report` re-grades without re-running.

## Limits

Synthetic scenes are not real photos (no paper fibre texture, no lens distortion, no real ink
spread); they are realistic enough to separate good from bad processing and are perfectly
repeatable (seeded). Reading back is blind where a paragraph stands on the page twice (the thin
paper scene) and says nothing about pages people read more easily than a network. The exam's answers
are set in macOS typefaces: letters that are alike like print, which the handwriting network leaves
standing on purpose; `packages/vision/README.md` has its numbers on real-looking and real hands. The
ID card / book / receipt group steps need their partner scenes, `--only` pulls them in automatically.
