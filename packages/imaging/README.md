# @freedomscan/imaging

Image processing for Freedomscan / 自由掃描: page detection and auto-capture, perspective
correction, capture-quality hints, scan filters, book spreads, long-receipt stitching, duplicate
hashing, ID cards printed 1:1, ID photos, handwriting removal and transparent signatures.

- **Pure TypeScript over RGBA buffers.** Every function takes and returns `RgbaImage`
  (`{ width, height, data: Uint8ClampedArray }`, row-major RGBA — the `ImageData` layout).
  No DOM, Canvas, Node or native APIs at runtime, so the same code runs in browsers, Web/Service
  Workers, Node and React Native (Hermes).
- **Inputs are never modified** — except the drawing helpers `drawImage`, `fillRect` and
  `tileWatermark`, which draw in place on purpose.
- **ML is injected.** Face detection, person segmentation, glasses classification and text
  rendering are interfaces the app supplies (`FaceDetector`, `PersonSegmenter`, `TextRenderer`,
  `checkIdPhoto(…, { glasses })`). Everything has a heuristic fallback that works without them.
- **Fast by default.** Analysis runs on downscaled working copies (≈ 320–1024 px) and maps results
  back to input pixels; per-pixel work uses typed arrays, integral images and O(1)-per-pixel
  filters.
- **No beautification**, ever (ID photos: no skin smoothing, reshaping or retouching — §8.7).

Coordinates are continuous canvas coordinates: pixel `(i, j)` covers `[i, i+1) × [j, j+1)`, so a
quad returned by `detectDocument` can be passed straight to `warpPerspective` or drawn on a
canvas overlay scaled by `overlayWidth / img.width`.

## API overview

| Area | Functions |
| --- | --- |
| Basics | `createImage`, `cloneImage`, `resize`, `resizeToFit`, `crop`, `rotate` (90° steps, **clockwise**), `toLuma`, `grayToImage`, `drawImage`, `fillRect` |
| Capture (§8.2.1) | `detectDocument(img, { maxSide=640, minConfidence=0.25, minAreaRatio=0.06 })` → `{ quad, confidence } \| null`; `isStable(prev, next, tol?)`; `createAutoCapture({ stableMs=500, minConfidence=0.6 })` → `update(det, nowMs)` → `{ locked, capture, progress }` |
| Perspective | `warpPerspective(img, quad, { width?, height?, aspect? })`, `estimateQuadSize`, `computeHomography`, `invertHomography`, `applyHomography` |
| Quality hints | `assessQuality(img, quad?, opts?)` → `{ brightness, sharpness, glareRatio, hints, suggestFlashOff, blurRatio? }` |
| Filters (§8.3 step 1) | `applyFilter(img, "auto" \| "color" \| "grayscale" \| "bw")`, `analyzeFilter`, `chooseAutoFilter`, `binarize` (Sauvola), `removeShadows`, `enhanceWhiteboard`, `fadeRuledLines` |
| Books (§8.2.2) | `findBookGutter`, `splitBookSpread(img, { gutterX? })`, `detectFingers`, `removeFingers` |
| Long receipts | `stitchVertical(images)`, `stitchVerticalDetailed` (overlaps + scores) |
| Duplicates | `differenceHash` (64-bit dHash, 16 hex chars), `hammingDistance` (≤ 6 ≈ same page) |
| ID cards (§8.7) | `layoutIdCard(front, back, { paper, dpi=300, watermark, renderText, … })`, `computeIdCardLayout`, `tileWatermark`, `ID1_CARD_MM`, `PAPER_MM` |
| ID photos (§8.7, App. E) | `estimateForegroundMask`, `replaceBackground`, `estimateHeadGeometry`, `planIdPhotoCrop`, `cropIdPhoto`, `idPhotoPixelSize`, `checkIdPhoto`, `planPrintSheet`, `layoutPrintSheet`, `BACKGROUND_RGB`, `PRINT_SHEETS_IN` |
| Exams (§8.6) | `removeHandwriting(img, { mode: "all" \| "answers_only", darkStrokes? })` → `{ image, mask }`, `applyBrush`, `classifyInk`, `INK_CLASS` |
| Signatures (§8.4) | `removeSignatureBackground(img, { threshold?, inkColor?, trim?, padding? })`, `trimTransparent` |

All option fields are optional unless shown otherwise; defaults are documented in the JSDoc.

## Algorithms (short)

- **detectDocument** — downscale to `maxSide`; luma + chroma channels with a small morphological
  closing (erases text so the page reads as one region); Gaussian blur; Sobel → non-max
  suppression → hysteresis (Canny) with sub-pixel edge positions. Candidates come from the Otsu
  bright region, a dark page on light background, and the strongest edge components (and their
  unions). Each candidate: convex hull → reduce to 4 vertices → robust total-least-squares line
  per side over the nearby edge pixels → corner = side intersections. Scored by edge support
  along the sides (with gradient-direction agreement), convexity, angles (25–155°) and area.
  `confidence = support × size × angle factors`. Result is in input pixels (≈ 0.1–0.3 px corner
  error on synthetic 800×600 – 1920×1080 scenes). Returns `null` when nothing page-like is found.
- **warpPerspective** — Hartley-normalized DLT homography, inverse mapping with incremental
  evaluation and bilinear sampling (pre-shrink when minifying ≥ 2×). Output size defaults to the
  true aspect ratio recovered from the quad (Zhang & He 2007 focal-length estimate; falls back to
  mean opposite edge lengths for near-affine quads). Pass `width`/`height` to force A4 etc.
- **assessQuality** — hints in display priority: `no_document` (quad is `null`; `undefined` means
  "judge the whole frame"), `out_of_frame_*` (corner within 0.6 % of a frame edge), `too_dark`,
  `glare` (near-white low-chroma blobs above the local mean → `suggestFlashOff`), `blurry`
  (re-blur ratio of the variance of Laplacian at ≤ 1024 px — content independent), `finger`
  (skin-colored blob in a band along the page edge).
- **Paper background estimate** (shared by filters, handwriting, signatures) — per-channel max
  filter on a ≈ 320 px copy, cells classified as blank paper grown from the brightest seeds in
  ≤ 3 % steps, non-paper cells filled by normalized convolution, smoothed and sampled bilinearly
  per row. Dividing by it removes shading and shadows without washing out photos.
- **applyFilter** — `auto` picks color / grayscale / bw from a 512 px analysis (colored ink area,
  solid mid-tones = photos). `bw` = shading removal + Sauvola (integral images over block sums,
  bilinear threshold surface) + speck removal; `grayscale` = shading removal + black-point
  stretch; `color` = levels + mild saturation. `enhanceWhiteboard` flattens the board to white
  and deepens/saturates marker ink; `fadeRuledLines` fades long thin horizontal/vertical lines
  while protecting darker writing.
- **Books** — gutter = shadow valley + empty band + centrality in the 30–70 % column range.
  Fingers = border-touching skin components (YCbCr + RGB rule), filled with the surrounding paper
  color with a feathered edge.
- **stitchVertical** — normalized cross-correlation of row profiles, coarse (64 px wide) then
  fine (128 px), joined at the middle of the overlap; no match → plain concatenation.
- **differenceHash** — 9×8 area-averaged luma, bit = right > left.
- **layoutIdCard** — ID-1 card 85.6 × 53.98 mm at `floor(mm × dpi / 25.4)` (300 dpi → 1011 × 637,
  never larger than the real card); A4 2480 × 3508, Letter 2550 × 3300; front above back,
  centered, 20 mm gap; portrait cards stay portrait. Watermark text is rendered once by the
  injected `TextRenderer` and tiled diagonally (−30°, staggered rows) over the cards (or
  `watermarkScope: "page"`). Without `renderText` the watermark is skipped silently.
- **ID photos** — `estimateForegroundMask` (when no `PersonSegmenter` mask is available): YCbCr at
  384 px, a robust plane fit of the background color from the top/side borders, region growing
  with edge stops, the face box and a neck column protected, the component holding the face
  kept, and a color-line alpha matte in the boundary band. `replaceBackground` composites with
  color decontamination (removes the old background's tint from hair edges). `planIdPhotoCrop`
  scales so the head (crown → chin) sits in the middle of `spec.headHeightMm` (default 50–80 % of
  the height) and the eye line in `spec.eyeLineFromBottomMm`, centered between the eyes.
  `checkIdPhoto` returns `pass` / `warn` / `unknown` for `head_height`, `eye_position`,
  `background_uniform`, `shadow`, `glasses`, `centered`, `resolution`. Glasses are `unknown`
  unless the app passes a classifier result. The UI must state that acceptance is decided by the
  receiving office.
- **Print sheets** — 4×6 in (1200 × 1800 @ 300 dpi), 5×7 in, "5in" (3.5 × 5 in); tries gaps of
  3/2/1/0 mm (margin = gap), portrait and landscape, allows ≤ 1 % shrink, draws light cut lines.
- **removeHandwriting** — background-normalized color classification: blue / purple / green /
  other chromatic ink = answers; red (a red sector of the Cb–Cr hue circle) = grading, removed in `all`, kept in
  `answers_only`; achromatic strokes are only removed when clearly lighter than the page's print
  (pencil; `darkStrokes: "keep"` disables). Removed pixels are filled with the estimated paper
  color; the returned `mask` (255 = removed) drives `applyBrush` touch-ups (`erase` / `restore`).
- **removeSignatureBackground** — paper-normalized luma, Otsu threshold, soft alpha ramp
  (anti-aliased edges), specks removed, one uniform ink color (the signature's median color
  deepened to luma ≤ 80, or `inkColor`).

## Using it from apps

### Web (Canvas / OffscreenCanvas / Workers)

```ts
import { detectDocument, warpPerspective, applyFilter } from "@freedomscan/imaging";

const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
const img = { width: id.width, height: id.height, data: id.data }; // zero copy
const det = detectDocument(img);
if (det) {
  const page = applyFilter(warpPerspective(img, det.quad), "auto");
  // ImageData requires an ArrayBuffer-backed array; copy when the type is ArrayBufferLike.
  ctx2.putImageData(new ImageData(new Uint8ClampedArray(page.data), page.width, page.height), 0, 0);
}
```

Run heavy calls in a Worker and transfer `img.data.buffer`. For live preview, call
`detectDocument` on a ~640 px frame (already the default working size) every frame or two and
feed results to `createAutoCapture().update(det, performance.now())`.

### Watermark text renderer (canvas)

```ts
const renderText: TextRenderer = (text, sizePx) => {
  const c = new OffscreenCanvas(1, 1);
  let g = c.getContext("2d")!;
  g.font = `${sizePx}px system-ui, "Noto Sans CJK TC", sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 2;
  const h = Math.ceil(sizePx * 1.3);
  c.width = w; c.height = h;
  g = c.getContext("2d")!;
  g.font = `${sizePx}px system-ui, "Noto Sans CJK TC", sans-serif`;
  g.textBaseline = "middle";
  g.fillText(text, 1, h / 2);
  const d = g.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data }; // only alpha is used
};
layoutIdCard(front, back, { paper: "A4", watermark: "僅供辦理護照使用", renderText });
```

On React Native, draw the text with Skia (`Skia.Surface.Make` + `canvas.drawText`) and
`readPixels()` the result the same way.

### React Native (Skia / VisionCamera)

```ts
const pixels = skImage.readPixels(0, 0, {
  width: skImage.width(), height: skImage.height(),
  colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul,
}) as Uint8Array;
const img = { width: skImage.width(), height: skImage.height(),
              data: new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength) };
// back:
const out = Skia.Image.MakeImage(
  { width: res.width, height: res.height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul },
  Skia.Data.fromBytes(new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength)),
  res.width * 4,
);
```

Hermes is several times slower than V8's JIT: in frame processors resize the frame first and use
`detectDocument(img, { maxSide: 320–480 })`, `assessQuality(img, quad, { maxSide: 384, blurMaxSide: 640 })`.
Process the full-resolution capture once, off the UI thread.

### Injected models

```ts
const faces = await faceDetector.detect(img);          // FaceDetector (MediaPipe, ML Kit, Vision…)
const mask = segmenter ? await segmenter.segment(img)  // PersonSegmenter → alpha 0..255
                       : estimateForegroundMask(img, faces[0]);
const photo = cropIdPhoto(replaceBackground(img, mask, "white"), faces[0], spec, { mask });
const checks = checkIdPhoto(photo, faceInPhoto, maskInPhoto, spec, { glasses: classifierResult });
```

## Performance (Node 24, Apple Silicon, single thread)

| Operation | Size | Time |
| --- | --- | --- |
| `detectDocument` | 1920 × 1080 | ≈ 22 ms |
| `assessQuality` | 1920 × 1080 | ≈ 23 ms |
| `warpPerspective` | → 2480 × 3508 | ≈ 90 ms |
| `applyFilter("bw" / "auto")` | 2480 × 3508 | ≈ 200 / 260 ms |
| `removeShadows` | 2480 × 3508 | ≈ 430 ms |
| `removeHandwriting` | 2480 × 3508 | ≈ 390 ms |
| `estimateForegroundMask` | 1200 × 1600 | ≈ 50 ms |
| `removeSignatureBackground` | 1600 × 600 | ≈ 50 ms |

## Limits

- **Detection** needs some contrast between page and background (white on white tables is hard);
  heavily curved book pages are detected as their outer quad only.
- **Shadows**: soft shadows and shading are removed well; hard-edged cast shadows can leave a
  faint edge; a large uniform photo that is nearly as bright as paper may be partly flattened.
- **Handwriting**: colored pens and pencil are reliable; **black/dark-blue ballpoint that matches
  the printed text cannot be separated by color** — those strokes are kept (use the brush). Red
  printed elements on the worksheet are treated as grading marks.
- **ID photos**: the heuristic mask assumes a plain, reasonably uniform background; for busy
  backgrounds pass a `PersonSegmenter` mask. Without a crown landmark the head top is taken from
  the mask (or estimated from eye–chin distance). Glasses need an injected classifier; otherwise
  `unknown`. Checks are advisory only.
- **Stitching** expects segments in order, same orientation, overlapping by 3–85 %.

## TODO

- Book page flattening / curvature correction from text lines (§8.2.2) and automatic page-turn
  detection for continuous book capture.
- Stroke-width and texture features to separate dark handwriting from print (§8.6).
- Optional WebAssembly/SIMD fast paths for full-resolution filters.

## Tests

```sh
pnpm --filter @freedomscan/imaging typecheck
pnpm --filter @freedomscan/imaging test
# perf log for detectDocument (Vitest hides console output of passing tests):
cd packages/imaging && ../../node_modules/.bin/vitest run --silent=false test/detect.test.ts
```

All tests use synthetic images (no fixtures): rotated/perspective pages on textured backgrounds,
checkerboard warps, shaded pages, worksheets with print + blue answers + red marks, signatures,
portraits, receipts, book spreads.
