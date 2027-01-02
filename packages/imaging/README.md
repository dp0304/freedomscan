# @freedomscan/imaging

Image processing for Freedomscan / 自由掃描: page detection and auto-capture, perspective
correction, capture-quality hints, scan filters, book spreads, long-receipt stitching, duplicate
hashing, ID cards printed 1:1, ID photos, handwriting removal and transparent signatures — and, for
finished scans, an eraser, watermark removal, changing words, flattening, HD, a check for signs of
editing, and counting things in a photo.

- **Pure TypeScript over RGBA buffers.** Every function takes and returns `RgbaImage`
  (`{ width, height, data: Uint8ClampedArray }`, row-major RGBA — the `ImageData` layout).
  No DOM, Canvas, Node or native APIs at runtime, so the same code runs in browsers, Web/Service
  Workers, Node and React Native (Hermes).
- **All of it also in Rust.** `installNative(code)` of `@freedomscan/imaging/native`, called once in a worker with the bytes
  (or the compiled module) of `@freedomscan/imaging/native.wasm`: from then on everything here that takes time, from finding
  the page to the looks and from the eraser to counting, takes a third to a half of it, with the same result to the pixel.
  Where it cannot run it returns false, and nothing changes. See [`crates/README.md`](../../crates/README.md).
- **Inputs are never modified** — except the drawing helpers `drawImage`, `fillRect` and
  `tileWatermark`, which draw in place on purpose.
- **ML is injected.** Face detection, person segmentation, glasses classification and text
  rendering are interfaces the app supplies (`FaceDetector`, `PersonSegmenter`, `TextRenderer`,
  `checkIdPhoto(…, { glasses })`). Everything has a heuristic fallback that works without them.
- **Fast by default.** Analysis runs on downscaled working copies (≈ 320–1024 px) and maps results
  back to input pixels; per-pixel work uses typed arrays, integral images and O(1)-per-pixel
  filters.
- **Small entries.** `@freedomscan/imaging/modes` (modes, looks, colours of forms), `/sizes` (ID sizes) and
  `/warp` hold what a screen needs without the pixel work. Bundlers that do not drop unused code (Metro) must
  never import values from the index in the app's own script.
- **No beautification**, ever (ID photos: no skin smoothing, reshaping or retouching — §8.7).

Coordinates are continuous canvas coordinates: pixel `(i, j)` covers `[i, i+1) × [j, j+1)`, so a
quad returned by `detectDocument` can be passed straight to `warpPerspective` or drawn on a
canvas overlay scaled by `overlayWidth / img.width`.

## API overview

| Area | Functions |
| --- | --- |
| Basics | `createImage`, `cloneImage`, `resize`, `resizeToFit`, `crop`, `rotate` (90° steps, **clockwise**), `toLuma`, `grayToImage`, `drawImage`, `fillRect` |
| Capture (§8.2.1) | `detectDocument(img, { maxSide=640, minConfidence=0.25, minAreaRatio=0.06, expect?, whole=false })` → `{ quad, confidence, reliable?, edgeSupport?, whole? } \| null` (`expect`: `DocumentKind` = `"page"`, `"card"`, `"passport"`, `"spread"`; show the corner editor when `reliable === false`; pass `whole: true` for a photo that has been taken or chosen, not for a live camera frame: it gets a longer look, `minConfidence` is then 0.1, and a picture that **is** the page already comes back with its own frame and `whole: true` instead of `null`); `isStable(prev, next, tol?)`; `createAutoCapture({ stableMs=500, minConfidence=0.6 })` → `update(det, nowMs)` → `{ locked, capture, progress }` |
| Perspective | `warpPerspective(img, quad, { width?, height?, aspect?, trim? })` (`trim: true` leaves out the outermost 0.15 % of the page on each side, so that no hairline of the table shows at the border; the size of the result stays the same), `estimateQuadSize`, `computeHomography`, `invertHomography`, `applyHomography` |
| Quality hints | `assessQuality(img, quad?, opts?)` → `{ brightness, sharpness, glareRatio, hints, suggestFlashOff, blurRatio?, blurSigma? }` |
| Filters (§8.3 step 1) | `applyFilter(img, mode, { window?, k?, moire? })` with `mode` ∈ `FILTER_MODES` = `"auto"`, `"original"`, `"clear"` (智能高清), `"brighten"`, `"sharpen_strong"`, `"no_shadow"`, `"color"`, `"enhance"`, `"lighten"`, `"grayscale"`, `"bw"`, `"bw_stamp"`, `"eco"`, `"photocopy"`, `"whiteboard"`, `"no_handwriting"`, `"no_watermark"`, `"invert"`; `FILTER_INFO[mode]` → `{ kind, keepsColor, suitableFor, minSide? }` (ids only, apps localise); `analyzeFilter(img, { moire? })` → `{ mode, … }`, `chooseAutoFilter(img, { moire? })` (`moire`: the page's moiré score before it was reduced, e.g. `autoFix(…).analysis.moire.score` — ≥ 0.5 counts as a photo of a screen), `binarize` (Sauvola), `removeShadows`, `enhanceWhiteboard`, `fadeRuledLines` |
| Sharpen & adjust | `sharpen(img, { amount=0.8, radius=1.2, threshold=3, overshoot=2 })`; `adjustImage(img, { brightness, contrast, saturation: −1…1, sharpness: 0…1 })`, `adjustmentCurve(brightness, contrast)` → 256-entry LUT (for histograms / previews) |
| One-tap fixes | `autoFix(img, { skip?, force?, replay?, specks=false, dryRun=false, beforeLook=false, steps? })` → `{ image, applied: AutoFixId[], analysis }` (`replay`: the `applied` of a smaller copy of the page, to be repeated on the photo), `autoFixAsync` (async injected steps), `AUTO_FIXES`; `analyzeGrain(img)` → `{ level, share } \| null`, `reduceGrain(img)`; `detectShowThrough(img)` → `{ score, ghostFraction, textSharpness, textMarks }`, `removeShowThrough(img, { strength=1, sharpness=0.75 })`; `analyzeMoire(img)` → `{ score, peaks, lumaProminence, chromaProminence, coverage, lumaAmplitude, chromaAmplitude, texture, texturePeriod, concentration }` (measured on a 1400 px copy of the page: a preview and the full page get the same answer), `detectMoire(img)` → score 0…1, `reduceMoire(img, { strength=1, minProminence=16 }, analysis?)` |
| Round corners of cards | `cardCorners(img, { longSideMm=85.6 })` → `{ image, corners }`: the table that shows outside the round corners of a card cut out along its sides is painted over with the card's own colour; the input itself when there is nothing to do |
| Table beside the page / 去黑邊 | `pageEdges(page, photo, quad)` → `PageEdges \| null` (`page`: cut out of `photo` along `quad`, any size; how deep the table reaches in on each side, in thousandths of the page), `coverEdges(page, edges)` → the page with its paper carried on over it, at any size |
| Books (§8.2.2) | `findBookGutter`, `splitBookSpread(img, { gutterX? })`, `detectFingers`, `removeFingers` |
| Long receipts | `stitchVertical(images, { maxScale=0.08, … })`, `stitchVerticalDetailed` → `{ image, overlaps, scores, ok?, seams?: StitchSeam[], placements?: StitchPlacement[] }` (`ok === false` → ask for a retake with more overlap) |
| Duplicates | `differenceHash` (64-bit dHash, 16 hex chars), `hammingDistance` (≤ 6 ≈ same page) |
| ID cards (§8.7) | `layoutIdCard(front, back, { paper, dpi=300, watermark, renderText, … })`, `computeIdCardLayout`, `tileWatermark`, `ID1_CARD_MM`, `PAPER_MM` |
| ID photos (§8.7, App. E) | `estimateForegroundMask`, `replaceBackground`, `estimateHeadGeometry`, `planIdPhotoCrop`, `cropIdPhoto`, `idPhotoPixelSize`, `checkIdPhoto`, `planPrintSheet`, `layoutPrintSheet`, `BACKGROUND_RGB`, `PRINT_SHEETS_IN` |
| Exams (§8.6) | `removeHandwriting(img, { mode: "all" \| "answers_only", darkStrokes?, segmentation? })` → `{ image, mask }`, `applyBrush`, `classifyInk`, `INK_CLASS` (`letterhead`: coloured print that stays — logo, name and line of a letterhead, seals and stamps) |
| Signatures (§8.4) | `removeSignatureBackground(img, { threshold?, inkColor?, trim?, padding? })`, `trimTransparent` |

All option fields are optional unless shown otherwise; defaults are documented in the JSDoc.

## Algorithms (short)

- **detectDocument** — downscale to `maxSide`; luma closing (erases text) and chroma opening +
  closing (erases ruled lines and coloured strokes); Gaussian blur; Sobel on the stronger of the
  two → non-max suppression → hysteresis (Canny) with sub-pixel edge positions, plus a weaker
  "fine" pass when the strong one finds nothing reliable (white page on a light table).
  Candidates come from the Otsu bright region, a dark page on light background, the strongest
  edge components (and their unions) and pairs of long straight segments (LSD-style region
  growing) closed by perpendicular cuts or crossing segments. Each candidate: convex hull → 4
  vertices → robust wide-band side fit (angle × offset votes, then total least squares) → corner =
  side intersections, so rounded card corners land on the virtual sharp corner. Scored by edge
  support along the sides (gradient-direction agreement, discounted when the luma step across a
  side is weak), convexity, angles and area; sides on the frame border count half, cut-off quads
  lose 15 %. `expect` adds an aspect prior (ID-1 85.6 × 54 mm, passport page 125 × 88 mm).
  `reliable` = confidence ≥ 0.6, every side supported ≥ 0.4, inside the frame and no distinct
  near-equal alternative. Result is in input pixels. Returns `null` when nothing page-like is found.
  **Pictures that are the page already** (a scan, a saved invoice, a photo cut before): a table or a
  portrait on such a page looks like a page on a desk. When nothing was found, the find is weak, or
  it is an exact rectangle, the rim of the picture is looked at: smooth paper of one colour all
  around (the corner pieces may differ: round corners of a card) *and* print outside of the find
  mean that the picture is the page. A live camera frame like that gives `null` (nothing to draw
  yet), a finished picture gives its own frame when asked with `whole: true`.
  **Photographs on the page** have stronger edges than a white page on a pale desk, and one that is
  printed to the edge hides it: a find whose sides run on along paper is let out to where that paper
  ends (`internal/parts.ts`), and one with print beside it on the same paper was a part of the page.
  **A photo that has been taken** (`whole: true`) gets a longer look, because real paper curls, lies half in somebody's
  shadow and runs out of the picture, and straight edges alone then find a wrong outline or none (`internal/judge.ts`).
  What the edges gave is joined by the sheets among the areas of even tone (`regions.ts`: a tree of areas that melt into
  each other), the best few get their sides moved to the next edges and their corners set where the ends of bowed sides
  meet (`bowed.ts`), and 26 plain measures of each outline (`evidence.ts`: how clear its sides are, whether paper and
  print go on beyond them, how much of the picture it takes) are weighed against each other. The weights come from 755
  real photos and the scenes of the bench; those and 394 pictures of tables without a page say how sure it is. Of the outlines
  called `reliable` one in fifty is off by more than 5 % of the diagonal, on crumpled sheets one in seventeen. On real photos
  within 5 %: documents 92 % (59 % before), receipts 82 % (44 %), crumpled sheets 83 % (51 %), cards 81 % (71 %); the sets,
  more numbers and the limits: [docs/qa/real-photos.md](../../docs/qa/real-photos.md).
- **warpPerspective** — Hartley-normalized DLT homography, inverse mapping with incremental
  evaluation and bilinear sampling (pre-shrink when minifying ≥ 2×). Output size defaults to the
  true aspect ratio recovered from the quad (Zhang & He 2007 focal-length estimate; falls back to
  mean opposite edge lengths for near-affine quads). Pass `width`/`height` to force A4 etc.
- **assessQuality** — hints in display priority: `no_document` (quad is `null`; `undefined` means
  "judge the whole frame"), `out_of_frame_*` (corner within 0.6 % of a frame edge), `too_dark`,
  `glare` (near-white low-chroma blobs above the local mean → `suggestFlashOff`), `blurry`
  (edge spread σ at ≤ 1600 px from luma profiles across text and page-border edges, sampled every
  0.5 px — ≈ 0.4 px floor, good photos of real phones 0.44–0.65; flagged from 0.7, where print looks
  soft and text recognition begins to fail, also when only one direction is that wide (motion); the
  re-blur ratio `blurRatio` at ≤ 1024 px still counts), `finger` (a solid
  skin blob inside the page border that continues outside it or touches the frame; skin-toned
  print, marker strokes and wooden desks along the edge are ignored).
- **Paper background estimate** (`estimatePaperBackground`: handwriting, signatures, whiteboard,
  scan modes v2) — per-channel max
  filter on a ≈ 320 px copy, cells classified as blank paper grown from the brightest seeds in
  ≤ 3 % steps, non-paper cells filled by normalized convolution, smoothed and sampled bilinearly
  per row. Dividing by it removes shading and shadows without washing out photos.
- **Paper model of the filters & fixes** (internal `estimatePaper`, also behind `removeShadows`)
  — per-channel morphological *closing* (van Herk max → min, radius ≈ 1 % of a 640 px copy): ink
  narrower than the window is filled, but shading ramps and shadow penumbras are reproduced
  without the outward bias of a plain max filter (no grey band along shadow edges). Paper cells
  grow from blank seeds through gradual luma/chroma steps only; photos, fills and dark bars are
  filled push–pull from the surrounding paper. Dividing by it (12-bit fixed point) gives paper
  ≈ 255 with no shading and no colour cast; a filter costs one model + one pass.
  Paper is what gets at least 12 % of the light of its brightest part: with a flashlight or one lamp the far corner has
  no more. How fast the light may change from cell to cell depends on how much there is (10 % of it, at most 3 % of the
  brightest). In the grain of a dark part the closing follows the lightest grains; what the model lies above the paper
  there, more than in the light part, is taken off again (`settle`), or a grey veil would stay.
  The hard edge of a shadow (the phone over the page, in the sun) stops that growth like the edge of a printed box. What
  is dark and comes in from the rim is a shadow, and paper after all (`underShadow`, internal/shadow.ts), when it is one paper
  under one light and its edge is softer than those of the print: neither the sun nor a lamp is a point, while a printed
  area ends as sharply as a letter. 1.8 times as wide is enough, 1.6 times if print runs through the edge. The light in it may have
  a colour of its own, that of a window or of a lamp: blue is to red up to 1.65 times what it is beside it, and green lies
  between them. With a sharper edge it has to have the hue of the paper, and black print has to be darker in it by as much as
  the paper is. It may cover most of the page, a till slip with only its top in the light, if there are rows of print all
  over it. Coloured boxes and table heads in the shadow keep their colour.
  To a camera red ink can be redder than the paper, in warm light above all: it sends back more of that one channel, and
  the closing would take the lightest of every channel for the paper, which leaves the inside of a stamp cyan. Around
  coloured ink the paper is therefore closed over the page without that ink (`withoutColour`).
  The red, green and blue dots of a screen lie side by side, and so do the places where a photo of it is lightest in each:
  the closing puts them together into a white the paper has nowhere, and divided by it the paper comes out pale green.
  Where in a quarter of 20 × 20 places the usual paper is greener than the model, and red and blue follow one another there
  instead of being dark in the same place as under ink, the model gets the colour of the usual paper and keeps its light
  (`usualWhite`, ≈ 4 ms, on a screen ≈ 10). `pattern` says how much colour such paper has by itself: that much is neither
  colour nor a printed area to the looks. It is seen on 41 of 62 real photos of screens, and on none of 475 other real pages,
  686 cards and slips, 60 photo prints and 19 drawn certificates, squared and striped papers. Visibly coloured paper in those
  62 finished pages: 7.1 → 4.0 % on average, over 5 % on 18 → 11 of them.
  `isPhotograph`: mottled paper in poor light has no even spots either, and a page with a shadow in its middle has a light
  rim like a framed picture; rows of print vouch for a page then (`inRows`: strokes that lie more unevenly from row to row
  than by chance; the grain of a picture taken at dusk has dark spots, too, but anywhere).
- **applyFilter** — every mode except `original` starts from the paper-normalized page. `auto`
  (`analyzeFilter`, on the model's 640 px copy): ≥ 35 % picture with hardly any print beside it →
  `enhance`; everything else → `clear` — unless the "paper" is textured like a photographed screen (fine-texture RMS ≥ 10, or
  ≥ 8 with moiré ≥ 0.5): → `grayscale`, or `color` when it has solid colour (reason `moire`; more
  contrast would bring the pattern out). A page that `reduceMoire` has cleaned (the caller's `moire`
  hint ≥ 0.5) is a page like any other — unless a good part of the pattern is left on it, or all its
  print is pale: 28 % of the places on the paper have nothing darker than 160 but something below 200 —
  then the same two looks. (Of 62 real photos of screens 12 more come out with black print and their
  own colours that way, instead of grey.)
  `auto` never picks black and white: on 19 photographed pages text recognition got 5.5 % of the
  characters wrong after `bw` / `bw_stamp`, 1.9 % after `clear`, 1.4 % after `no_shadow` (the look
  to read text from); clean small print 2.8 / 0.9 / 0.3 %. The files are no larger.
  `clear` (智能高清) = white paper, print black and crisp with smooth edges, true colours, pictures
  natural (saturation × 1.08 against 1.3 for ink: faces stay faces). Faint print is stretched to
  full contrast cell by cell (`inkContrast`, up to × 6.5), colour with it: plain ink first, then
  print under glare — glare adds light, so the *step* from paper to ink in the photo stays about
  what it is in the print around it, while the paper gets brighter (a little less counts where it
  is brighter: cameras squeeze bright tones); ink whose step is much smaller is faint by itself
  (show-through, the pattern of a card, creases) and stays so, as do the long pale rules of
  notebooks and forms (`findRules`, told from soft rows of small print by the even amount of ink
  along them). Grey print and pencil are judged by the ink of like darkness around them, on a sliding
  scale: a line comes out in one tone, and so do the lines of one pencil. The contrast is smoothed as the share that is *left* (1 / factor), so faint ink
  beside good print doesn't make the print bolder. Where a lamp has all but washed the paper out
  (> 226 of 255) noise is squeezed as well: ink 15 levels off the paper still counts, up to × 9,
  and the part of the darkness that is left alone as noise falls from 20 levels to 7. If the
  reflection overflows one channel of the paper, dividing by it would leave black print golden:
  `GlareCast` takes that cast off, and fades colours nobody can know any more.
  `no_shadow` = even light, nothing else. `lighten` =
  gentle levels only (natural colours); `enhance` = clarity (large-σ unsharp mask on a 400 px
  copy) + luma sharpening + mild levels; `color` = deep black point, γ 1.2, saturation × 1.4.
  `whiteboard` = `clear` with a lower white point (old, wiped-off writing goes) and stronger colours.
  Colour is taken from darkness-weighted 3 × 3 chroma, so camera fringes on black text cancel
  (no rainbow text). Coloured ink keeps a share of its own lightness (`vivid`), never darker than
  75 by the contrast alone, yellow and orange less dark: a curve that blackens text would turn dark
  green print, gold or red seals black. Dark ink whose channel would be cut off keeps its hue.
  **Printed areas** (`internal/fills.ts`: the shaded head of a table, every other row, coloured
  boxes, bars, charts) are neither ink nor paper nor picture to a tone curve; it leaves them blotchy,
  or their letters pale. They are found first, by what no stroke is — broad, straight, of one colour —
  and told apart: *tints* (light, or with black letters on them), *bars* (light letters, or nothing
  on them) and pictures. The page is divided by its tints (`internal/tinted.ts`), so that what stands
  on them comes out as it does on white, and the tints are printed again afterwards, each in one
  colour from edge to edge, as from the file. Bars keep their colour, without a dark rim. In black
  and white (`internal/bars.ts`) a bar is solid ink with white letters however light it is itself —
  its letters are what is lighter than its *own* ground —, a tint is paper, and one that means
  something (the bars of a chart) gets a line around it, along the edge in the photo.
  `bw` = Sauvola (block-sum integral image, bilinear threshold surface) with
  true stroke width at soft edges, ridge rescue of thin *sharp* strokes (pencil, hairlines; blurry
  show-through is not rescued), areas darker than 50 % of the paper kept solid (no hollow
  blocks), specks dropped. `bw_stamp` binarizes text but keeps seals / signatures in vivid colour
  (denser-ink Beer–Lambert curve), black text under a seal stays black; bars of a colour keep it, gray ones are black. `eco` = `bw`
  text with pictures and fills at ≈ 30 % ink plus a crisp outline; bars are pale with black letters.
  `invert` = white on black for reading in the dark: tints become dark ones, bars and pictures stay. `photocopy` (复印件) = steep
  S-curve (paper and security tints → white, text deep black) with a gentler curve in picture
  areas so ID photos stay recognisable, toner-crisp sharpening. `enhanceWhiteboard` flattens the
  board to white and deepens/saturates marker ink; `fadeRuledLines` fades long thin
  horizontal/vertical lines while protecting darker writing.
- **sharpen** — unsharp mask on luma only (separable integer Gaussian; chroma untouched, so no
  colour fringes), soft coring `threshold` (paper / sensor noise not amplified) and a clamp to the
  local 3 × 3 min/max ± `overshoot` (steeper edges, no halos). **adjustImage** — brightness
  (γ = 2^−b) and contrast (logistic S-curve around mid-grey) as one 256-entry curve, saturation
  around luma in fixed point, sharpness = `sharpen` with σ scaled to the image; ≈ 20 ms on a
  1024 px preview, so sliders can run live and the full page once on release.
- **removeShowThrough** (透字) — the back side's print is not darker or lighter than pencil, it is
  *blurrier* (light scatters in the paper). On a ≤ 1800 px copy: black top-hat T (closing − Y),
  marks from 4.5 × the median detail; edge steepness R = max |∇Y| / max T relative to the page's
  own text (median at its dark peaks, per cell of a 6 × 6 grid — blur varies across a photo), so
  camera blur cancels; marks are judged as whole connected components, by their own edges and depth
  (the edges of dark print beside a ghost would make it look sharp): light, shallow for their
  depth, the paper's own colour — not a pen, stamp or carbon copy —, not in a picture, no longer
  than a text line and no bigger than body text — not a gutter or a glare-washed heading → ghost;
  very light compact neutral marks get a little more leeway, as at ≈ 100 dpi the paper's blur is
  under a pixel; a pencil character has steep strokes even where its core blurs. Where ghosts are
  found the page is looked at **a second time**: the back is one ink behind one paper, so its ghosts
  are about equally deep all over the page, and what is deeper than 1.8 × that is ink of the front,
  however soft it looks — print under a lamp's reflection is as soft as a ghost. The ghosts are lifted
  to the local paper colour. Nothing is a ghost without something to compare it with: a page with 50 dark marks
  or fewer — a worn till slip, all of it pale and soft — keeps everything that is on it. All depths go by the
  light on the paper: in a dark corner black print is no deeper than a ghost elsewhere, so where the paper has less
  than 40 % of its usual light nothing is taken for one, and nowhere anything deeper than 45 % of that light. The outer
  3 % of the page are no part of the comparison: what is dark there is mostly a rest of the table, and a worn till slip
  on a dark table would lose its print as "paler than the text".
  `detectShowThrough` → `{ score, … }`. Five thin pages in three lights
  (a letter, a book, a form, a newspaper, an exercise sheet with pencil; photos made by the bench's
  camera, 1600 and 2400 px), before / with the second look: print of the back gone in good light
  72–97 / 93–100 %, in hard light 80–98 / 88–99 %; print of the front lost in good light ≤ 0.15 %, in
  hard light, where whole words under the reflection had gone with the ghosts, 0.6–9.8 / 0.7–8.3 %
  (the letter 7.2 / 3.0 %); pencil lost ≤ 0.3 %, in hard light 6–14 / 1–7 %; faint pencil 0 / 1 %, in
  hard light 37–49 / 26–29 %.
  27 ordinary pages: at most 0.18 % of the page taken for ghosts (removal starts at 0.7 %).
- **reduceMoire** (摩尔纹) — `analyzeMoire`: Hann-windowed 128² FFT tiles (≤ 8 × 8 tiles of the
  page resampled to a long side of 1400 px — ≈ 120 dpi on A4, exactly `resizeToFit(img, 1400)`, so
  the decision depends on the document, not on the pixels it is handed in at: a 1400 px preview and
  the full page get the same score), luma and chroma spectra averaged; a screen / halftone is a
  sharp off-axis peak far above the radial median (text-line rhythm sits on the axes, natural
  content is 1/f);
  `coverage` = share of non-blank tiles with a strong bin near the main peaks. A peak counts if
  its pattern covers the page (≥ 60 %) with ≥ 1.2 % of the detail power in it, or carries ≥ 2 % of
  it where it is (`concentration`: print screens, pixel beats) — guilloche (the fine lines on ID
  cards, ≈ 0.6 % all over the card) and resampling residue spread theirs.
  Curved rainbow bands (the beat drifting across the frame) smear any peak; they are measured
  directly: `texture` = median chroma RMS at periods 3–24 px over the tiles (screens ≥ 4, printed
  pages and guilloche cards ≤ 2.5; `texturePeriod` = their typical period). Screen moiré (pattern
  or bands everywhere): each peak of a page-wide pattern (frequencies re-measured on a ≤ 2400 px
  copy) removed by local demodulation — a spatial notch (demodulate,
  Gaussian σ ≈ 1.2 periods, amplitude cap, remodulate, subtract), so broadband text and edges
  stay sharp (near-duplicate peaks share one notch). A photographed screen (colour texture ≥ 4) has
  no page-wide peak: its bands are curved, ± 15 % in brightness and ± 40 levels in colour, on the
  letters as well as between them. Over 64 px they are a few plane waves (`internal/screen.ts`):
  in every window the pixels of its ground (the commonest brightness and colour) are transformed,
  print left out; bins whose *colour* stands out ≥ 4 × from those around are the pattern's (print
  is neutral, and off the ground), so are single sharp peaks of the luma (≥ 8 ×). What they carry
  goes from every pixel in proportion to its light: letters keep their edges, black ones give
  nothing away. Where the camera's pixels nearly keep step with the screen's, the bands are broader than any
  tile: waves of 2–12 % of the page, green here and pink there (`internal/waves.ts`). They are looked for on
  the paper alone, in blocks of 4 × 4 px against the average around: they swing many times across *and* down
  the page, as far to the one side as to the other, and softly; light, stains and printed stripes do not. Where
  the beat stands nearly still they fade, so they may cover a fifth of the paper only; there they have to go
  round in a circle of colours, as no printed tint does. The beat lies over everything the screen shows, so the page is
  divided by it first (`waveGains`): on 21 of 62 real photos of screens, on none of 475 other real pages and
  686 cards and receipts. Slow bands, and those of the colour, are found the same way on a copy of a quarter
  of the size, and only on the page's own paper — the step from the paper to a picture, a bar or a
  coloured bubble is no band. Grain left behind: a small bilateral filter. What still swings on the
  paper is then flattened: on the 1400 px copy,
  per 1/16-page cell, the paper's median level and how far the bands swing (median → 85th
  percentile of the light pixels); text = cores below the paper by > 2.2 × the swing, grown 3 px
  through pixels below it by > the swing; every other light pixel takes the average of the paper
  around it (normalized convolution, σ ≈ 1.2 % of the page for luma, 2.5 × for colour; a
  full-size page keeps, near text, whatever is darker than the bands could make it). Then the
  chroma is guided-filtered by the cleaned luma over ≈ 2 band periods, and a tint on print goes
  unless it is strong or the print around it is, on average, of that colour too (a link, a red
  total; the tints of the bands change from letter to letter and cancel out). A pale printed area (a table's
  head, a highlighter's line, a frame) looks like one broad band to all of this: it is found beforehand as an area
  whose mean colour is not the paper's (`internal/keeptints.ts`) and gets its colour back, and so does a picture. Printed halftone (pattern only in
  pictures): the screened areas are found
  by their share of detail energy at the screen frequencies (plus picture texture) and
  descreened with a Gaussian at the screen scale; text is not touched.
- **autoFix** (one tap, "Omnifix"-like) — measures, then fixes only what is needed: `moire`
  first (score ≥ 0.5; the bands would otherwise be taken for shading and lifted into the paper), or
  `grain` (`reduceGrain`, below; not on a screen, whose pattern looks like it),
  then `shadows` (paper shading ≥ 10 %), `lighting` (paper level < 215 → 245), `color_cast` (paper
  tint 0.05–0.5) — the three are one division by a rescaled paper model, one pass; decided on the
  input's paper, so a dry run decides the same —
  `show_through` (score ≥ 0.5; not on a photographed screen, which has no back: what is pale there
  is print under a reflection), `sharpen` (text softness ≥ 0.25 from the
  edge steepness of its dark marks, `textSharpness` ≤ 0.69 — resolution independent; amount and
  radius grow with it; skipped on moiré pages and where a screen's colour texture ≥ 2 shows),
  `specks` (opt-in: isolated dots on flat
  paper filled with the ring colour; punctuation, dotted lines and dots near text are kept).
  `applied` lists the fixes in `AUTO_FIXES` order. What a preview decided is repeated on the photo with
  `replay: applied`: nothing else is looked for, but for grain, of which a small copy has hardly any.
  `steps` replaces any fix with an injected
  implementation (e.g. an on-device model), `autoFixAsync` accepts async ones. **Pass
  `beforeLook: true` when `applyFilter` follows** (any mode but `original`): every look evens out
  the paper itself, and it tells print washed out by a lamp from the pale pattern of an ID card or
  old writing on a whiteboard by the light in the photo. Evened out twice, the pattern comes out as
  strong as the print. The three light fixes are then listed but left to the look (faster, too),
  except on a page that is mostly picture (< 35 % paper), whose light looks leave alone.
- **reduceGrain** — where a camera has little light it adds grain, ±4 levels on paper of 70. Nobody sees it in
  the photo, but a look makes that paper white and the grain ±15. It is measured on blank blocks, for 16
  brightnesses and for each part of the page (lens correction makes up to twice as much of it in the corners), as
  it will be on white paper: below 3 levels nothing is touched, to the pixel, from 5 on all of it goes. The page
  is cleaned like a photo (`photoHd`: 8 × 8 DCT, shifted grids), with a gentler limit in blocks that hold strokes,
  so thin print stays. A photograph and a photographed screen are left alone. Every look but `original` does it by
  itself; `autoFix` does it before it looks for print from the back and for soft edges, which grain imitates. 194
  real pages of all lights (1600 px): 78 are cleaned; specks per million pixels in the default look, by the
  strength of the grain: below 3 the same, 4–5 912 → 573, 5–7 2416 → 964, 7–10 4323 → 862, above 10 10624 → 4845
  (medians). For the eye only: text recognition makes as many mistakes with it as without
  (5.8 / 7.7 / 9.5 / 8.5 % of the characters on made-up evening photos of four kinds, cleaned 5.9 / 7.4 / 10.2 / 7.2).
- **isIdCard** — in the shape of a bank card (± 3.5 %), with a portrait or an emblem (`classifyCardSide`), and print
  that runs along the long side: a till slip of that shape in warm light has "skin", too, but its lines run across.
  Which way they run is asked in small parts of two or three lines, each with one vote, as the name of the shop down
  the side of a slip is larger and blacker than all the rest. Where only the colour of skin or a small red spot (a stamp)
  speaks for a card, three quarters of the votes are needed instead of 45 %, and without a portrait there must be print
  in 12 % of the parts and more: a stamp on a faded slip is a few. 241 photographs of cards: 206 are recognised (the others are
  treated as a page); 445 card-shaped pieces of receipts and documents: 5; receipts cut out along their sides that
  happen to have the shape (45 of 199): none.
- **cardCorners** — in each corner the pixels are sorted by the radius of the arc (touching both
  sides) they lie on, in rings of 0.1 mm; the radius between 1.2 and 4.4 mm that splits them best
  into two colours is the edge of the card. It counts when it explains ≥ 55 % of the differences
  there and the step is ≥ 26 levels (≥ 12 once two corners are sure); one corner alone is print.
  Outside it the card's mean colour just inside the arc is carried on, before any look, so that
  white stays white and an inverted card black. A few ms.
- **pageEdges** — an outline has four straight sides, paper curls and tears, and in the wedge between the
  two the table shows. On a copy of 800 px every side is a strip of pixels going in up to 10 % of the shorter
  side; what is table there is the cheapest line along the strip (dynamic programming) between what looks like
  the photo *outside* the outline and what looks like the paper further in. Something dark at the edge may as
  well be printed, so a stretch only counts when it is the colour of the table right beside it (or the page's
  own shadow on it), even, ends at once and ends at clean paper; a band as deep from corner to corner is print.
  Nothing is found where the photo ends with the page, on a table as light as the paper, or when more than
  12 % of the page would go. `coverEdges` lays the colour of the paper beside it over the wedge, before any
  look, so every look treats it like the rest. 20–35 ms and 5–12 ms. On crumpled and bent pages of the public
  sets: `docs/qa/real-photos.md`.
- **Books** — gutter = shadow valley + empty band + centrality in the 30–70 % column range.
- **Fingers** — skin that comes in from the border, lies on paper and is round. Its colour is judged
  against the paper beside it (as if that were white under a coloured lamp, and as if the lamp were
  white and the paper coloured). At least 90 % of the outline of its inner part has paper beyond it,
  or half of it when it is plainly round: not so with a face, which has hair or a picture around it.
  Its light and dark is no straight fade (take a plane off the brightness, and ≥ 9.5 % are left):
  a printed tab stays even, also under a lamp. No small things lie on it, like letters or eyes. Up to
  5 % of the page is covered by one; a page with more than 5 % in pictures or coloured fields is left
  alone. Painted nails go with the finger, and so does the next finger that touches it. In doubt it
  stays: a portrait wiped off a page is worse than a finger left on it. Measured on 31 photos of
  receipts held in a hand: found on 20 of the 29 pages with fingers (very pale, very dark and
  half-hidden ones stay), 0 false; 136 pages with drawn fingers: 132 (the other four lie on pictures
  and coloured fields); 342 pages with a portrait cut by the edge: none touched; 44 pages with
  skin-coloured tabs and pictures at the edge: 1 (a round, faded flower); 31 cards and pages without
  fingers: 0. (The colour of skin alone spoiled 35 of the 44.)
- **stitchVertical** — per seam: coarse search 64 px wide on lighting-normalized luma (overlap ×
  vertical scale ±`maxScale` × shear up to ≈ 6°, plus a sideways offset), then block matching at
  ≈ 256 px through the local Jacobian and a RANSAC fit (shift, shear, affine or homography —
  the simplest that fits); the candidate overlap with the most agreeing blocks wins, confidence
  drops when another overlap fits almost as well (repeated lines). Joined at a quiet row near the
  middle of the overlap with a short cross-fade; the lower strip eases from the seam alignment
  back to its own geometry. A seam without a reliable match is concatenated and reported
  (`ok: false`, `seams[i].confidence` 0).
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
  `answers_only`; seals, stamps, a coloured letterhead and the lines and labels of a form printed in
  a colour are print and stay; achromatic strokes are only removed when clearly lighter than the
  print around them and not set like print (pencil; `darkStrokes: "keep"` disables). Removed
  strokes are filled with the paper right around them; the returned `mask` (255 = removed) drives
  `applyBrush` touch-ups (`erase` / `restore`).
- **removeSignatureBackground** — paper-normalized luma, Otsu threshold, soft alpha ramp
  (anti-aliased edges), specks removed, one uniform ink color (the signature's median color
  deepened to luma ≤ 80, or `inkColor`).

## Scan modes v2 (book curl, exam v2, true-size copies, customs)

| Mode | Functions |
| --- | --- |
| Book curl (§8.2.2) | `estimatePageCurl(img, { focalLength?, nadir?, maxSide=1000, minCurlPx=1.5, arcLength=true, cropToEdges=false })` → `PageCurl`; `dewarpPage(img, { …, curl? })`; `flattenBookSpread(img, { gutterX?, shadow="remove", fingers="keep", cropToEdges=true, … })` → `[left, right]`; `removeGutterShadow(img, { maxGain=3 })` |
| Exam v2 (§8.6) | `cleanExamPaper(img, { keepRed=false, pencil="remove" \| "keep", blackInk="keep", segmentation?, whiten=true, base=true })` → `{ image, mask, base, paperColor, stats }`; `cleanExamPaperWith(segmenter, img, opts)`; `removeHandwriting` gains `blackInk` and `segmentation`; `HandwritingSegmentation` = `{ width, height, handwriting, print?, grading?, ink? }` (a byte per pixel, any size; from `findHandwriting` of `@freedomscan/vision`), `HandwritingSegmenter`; `inkPlane(img, side?)` → `{ width, height, data }`, what that network looks at; `withReadableLetters(ink)` → the same, 1.4 times as large when the letters are small (two pages in one picture, close print) |
| True-size copies (§8.7) | `layoutCopies(items, { paper="a4", dpi=300, gapMm=12, marginMm=10, orientation="portrait", filter?, watermark?, renderText?, border?, borderMm=0.2, stretchTolerance=0.04, … })` (item: `{ image, sizeId? \| sizeMm?, label?, cornerRadiusMm? }`) → `{ dpi, page, pages, placements, warnings }`; `DOCUMENT_SIZES_MM`; `classifyCardSide(img, { faces? })` → `{ side, confidence, score, features }`; `orderCardSides(a, b)` |
| Customs / 海关 | `findMrz(img)` → `{ box, chars, lines, format: "TD1" \| "TD2" \| "TD3" \| null, charsPerLine, pitch, charHeight, rotation, skew, upsideDown, confidence } \| null`; `passportDataPageQuad(img, mrz, { refine=true })` → `Quad \| null`; `cleanCarbonForm(img, { keepStamps=true, boostFaint=true })` |

Where a mode wants a photocopy / colour look it takes `filter?: (img) => RgbaImage` (pass a
`FilterMode` from `applyFilter`) instead of depending on the filters at import time.

- **dewarpPage** — an open page is a generalized cylinder: a straight text line at flat ordinate
  `Y` appears at `y(x) = a(x) + b(x)·Y`. Text lines (closing of character-sized components) and,
  when visible, the page's top/bottom edges are fitted by cubic B-splines `a`, `b` with one `Y`
  per line (alternating robust least squares, smoothness penalty, Cauchy weights, outlier lines
  dropped) on a ≈ 1000 px copy; columns are re-spaced by arc length from the magnification
  (`z = f·(1 − b_min / b)`) and the page is resampled once (bilinear) at full resolution. No
  measurable curl → a pixel-identical copy. `flattenBookSpread` = gutter → shadow removal
  (per-column gain, ≤ `maxGain`) → split → `dewarpPage` per page, cropped to the page
  (`cropToEdges`) → with `fingers: "remove"`, `removeFingers` on each flattened page (last: the
  crop has dropped the desk — a wooden desk is skin-coloured — and nothing painted gets stretched
  by the dewarp). `removeFingers` lets the paper right beside a finger go on in its place (push–pull
  over samples of paper only, so that print beside it does not run in; its grain is copied in tiles of
  16 px, with which the place cannot be told from the photo around it), and lifts the shadow the finger
  throws within 4 % of the page's length to the level of the paper beyond. The edge of a hard shadow
  leaves no line: each pixel takes the gain of those around it that are as light as itself. Text in the
  shadow keeps its contrast, and shaded rows and columns of a table, which come into the shadow from
  outside, stay shaded.
  Measured: synthetic curl (test) line waviness 11 / 20 / 29 px → ≈ 2 px (the measure's floor on a
  flat page); rendered book photo (strong curl, 2678 × 1998) text-line bow max 16.9 → 3.1 px,
  ground-truth vertical error p90 5.1 → 0.5 px. Fingers (test, spread on a striped wooden desk):
  skin left 0.00 %, no streak (worst column step 12 vs 55 when painted before flattening); cast
  shadow 182 → 235 (paper 235). Bench book-medium: finger area 100 % paper-like (60 % before).
- **Exam v2 (removeHandwriting / cleanExamPaper)** — lateral chromatic aberration is measured
  (affine R/B vs G shift by Gauss–Newton on strong edges) and undone while normalising by the
  paper, so the coloured fringes of black print are not "blue ink". Highlighters are separated
  first (light, chromatic, area-like regions at half resolution) and un-mixed (÷ highlighter
  colour), so print under them survives. Long thin rules (with pen crossings bridged) are print.
  Ink components are classified by a d²-weighted colour relative to a robust quadratic tint field
  fitted on print (warm / cool light), with a 5×5 colour test that cancels fringes; low-chroma
  blue-black by a hue sector; pencil = clearly lighter than the local print (its level is measured
  per region, so print under a lamp is not "light"); red / pink (60–150° hue) = grading.
  Light strokes are then judged by the line they form: print stands on one height in one darkness
  and a hand wobbles in both, so gray headings, table rules and dotted answer lines stay and
  pencil goes; signs, dots and dashes go with what stands next to them. The hue of the page's long
  straight lines is the colour of the form when most of the ink in it looks printed: brown, green
  or blue lines and labels stay, a pen in another colour on them goes. The paper is the model of
  the looks (`paperOf`), so the hard edge of a shadow is no dark band that turns the print in it
  into pencil. `blackInk: "remove"` (experimental,
  precision first) removes dark components that are answers by place or by look: on a blank's
  underline inline with printed text; in a choice slot "（　）" that ends its line; and, off the
  printed lines, runs that lean (structure-tensor shear), are bigger than the body print and are
  not aligned to the pixel like print (heavier strokes need more evidence; bold-weight strokes
  never qualify). A line is printed when its glyphs look like the body print, share one top line
  or centre line while upright, form a centred title, or hold a blank; table headers match the
  print in the other cells. Analysis runs at
  ≤ 2400 px; the mask is upsampled and grown 1–2 px (never into print). `cleanExamPaper` takes
  the strokes off the photograph and gives what is left the look `clear` (`whiten: false`: the
  paper as photographed), so print in glare or shadow comes out as on any other page.
  **Seals, stamps, letterheads** (`internal/seals.ts`): a round, oval or square frame of one hue
  that is full of print of the same hue is a seal, not a grading mark or a ring round an answer. It
  is taken out before the ink is grouped, so the black print under it stays too, and a signature or
  date written across it in another colour still goes. At the top of a page a large connected
  coloured shape without the width of a pen stroke is a logo, and print on its line and the
  coloured line below belong to it. Bench: the seals stay on all five pages that have one
  (contract easy / medium / hard, both customs forms), and none is seen on the other pages.
  Measured, synthetic worksheet (test, warm light + CA): print false-removal 0.05 %, blue /
  blue-black / pencil / red 100 %, black kept; `blackInk: "remove"` → black 100 %, print 0.05 %.
  Worksheet answered in black pen only (test, 150 dpi, 2 lights), `blackInk: "remove"`: print and
  bold print 0.00 %, answers 73 % (slots 100 %, blanks 87 %, table cell 100 %, answer area 73 %,
  margin scratch 34 %); 73–100 % over 6 seeds, 56–97 % at the app's 110 dpi.
  Rendered exam photos (4 lights, 1654 × 2338 and 910 × 1286): print 0.0–0.1 %, blue 100 %,
  blue-black 88–100 %, red 99.7–99.9 %, pencil 66–67 % (misses are pencil lines touching printed
  figures); `blackInk: "remove"` → black 80 % with no extra print loss; on a page answered in
  black only 43–56 %, +0.02–0.04 % print (one or two glyph pieces). Bench (exam easy / medium /
  hard): pencil 72 / 73 / 37 % (`removeHandwriting`), 77 / 78 / 56 % (`cleanExamPaper`); black
  25 / 31 / 29 % → 33 / 34 / 41 % with `blackInk: "remove"`, print loss unchanged.
  **With a network** (`segmentation`, `internal/strokes.ts`). The network sees only how dark the ink is, the ink
  analysis above only its colour, form and place; the decision takes both. Never a pixel, always a stroke:
  - Ink is cut into regions of one opinion and one colour. A region's evidence is the sum over its ink of how
    much more likely writing is than print, plus the *lean* of its ink: what the network says about all ink of
    that colour on the page. So a blue pen goes as a whole, also where it crosses print, an invoice printed in brown
    stays as a whole, and the blue headings of a worksheet stay beside a pen of another blue: inks are told
    apart by their colour itself and not only by their hue. Print of which the network is sure stays in any colour,
    unless most of that ink is writing to it. Black, gray and pencil lean by how dark they are against the print
    beside them.
  - Evidence is pooled over what touches or stands beside: half a word that the network doubts follows the other
    half. Rules, boxes and tables are too long to have an opinion lent by what crosses them, crumbs follow the
    stroke they belong to, and long thin lines under a highlighter's colour (ruled notebooks, a red margin) are
    paper, not a pen.
  - Where a pen crosses print the seam is drawn per pixel; a sign that lies whole under a stroke (a letter or minus under
    a tick) stays where the network is sure of it; what is left of a printed line is drawn on under the
    stroke that covered it, also across a whole letter on the four lines of an English exercise. The mask grows over
    the soft edge of a stroke, never into print.
  - All of it happens on the grid of the network, whatever the size of the picture: preview and stored page lose
    the same strokes. Without `segmentation` nothing of this runs.
  - Pencil gray is a colour like the others: where the network finds most of the ink that the ink analysis calls pencil to
    be writing, the rest of that gray counts as writing too, however neat. Whether ink is that gray is asked of what
    stands together, not of a letter: small letters are too few pixels to tell, and a pale printed footer must not lose
    its tall ones. Worksheet in pencil 83 → 97–99 % gone. On 160 held-out pages of unseen fonts and hands the share of the
    print that goes stays at 0.24 %, on 60 of maths it becomes 0.27 instead of 0.25 %; pages whose gray is print
    (`graynote-*`) lose nothing.

  **Printed areas** (`internal/fills.ts`, with and without the network). The shaded head of a table, the bar behind a
  title, a coloured box, the bars of a chart, a picture: to whoever looks for strokes an area is ground like the paper.
  Ink is what is darker than the ground right around it, a pen on a blue cell has its own colour and not the cell's, and
  where a stroke is taken off, the colour of the cell comes back. An area is found by what no stroke can be: even in
  colour and broader than a pen. From there it grows through the gaps between the letters on it up to its edges, and to
  the corner that a red tick has cut off. White letters in a dark bar belong to it. Small black squares (QR codes, bullets,
  filled bubbles) and lines of bold letters are ink. A highlighter leaves an area, too, but somebody drew it: light yellow is
  always one, other colours are when their edges waver as a hand does; it goes, and the print under it stays.
  Pages without areas pay for one look at a small copy; the others 60–190 ms at 1600 px.

  Bench at 1600 / 2400 px, `cleanExamPaper` without and with the network (means; the mask is compared with the exact layers):

  | | gone without | gone with | print lost without | print lost with |
  |---|---|---|---|---|
  | Worksheet (Chinese), pencil | 88.6 / 94.6 % | 97.7 / 98.7 % | 0.12 / 0.30 % | 0.13 / 0.02 % |
  | the same, hard light | 62.2 / 88.6 % | 85.5 / 88.8 % | 6.82 / 10.56 % | 4.55 / 5.34 % |
  | English test, pencil | 82.7 / 88.9 % | 99.3 / 99.8 % | 4.13 / 0.38 % | 0.02 / 0.01 % |
  | the same, hard light | 72.1 / 67.9 % | 98.6 / 98.1 % | 12.47 / 9.71 % | 10.82 / 9.78 % |
  | Exam lettered like print, pencil | 17.4 / 24.7 % | 41.1 / 36.9 % | 0.01 / 0.03 % | 0.01 / 0.03 % |
  | Exam lettered like print, black pen | 19.1 / 16.4 % | 14.8 / 15.5 % | 0.01 / 0.03 % | 0.01 / 0.03 % |
  | the same, hard light: pencil | 28.5 / 24.7 % | 41.5 / 37.3 % | 1.64 / 3.87 % | 1.57 / 2.93 % |
  | the same, hard light: black pen | 21.6 / 18.5 % | 17.7 / 13.7 % | 1.64 / 3.87 % | 1.57 / 2.93 % |
  | Exam, blue pen | 99.8 / 100 % | 97.2 / 97.5 % | 0.56 / 1.31 % | 0.53 / 1.00 % |
  | Exam and worksheet, red pen | 99.9 / 99.8 % | 98.8 / 98.7 % | 1.46 / 2.52 % | 1.03 / 1.39 % |
  | Notebook, black pen | 0 / 0 % | 100 / 100 % | 0.00 / 0.00 % | 0.00 / 0.00 % |
  | Notebook, blue pen | 100 / 100 % | 99.0 / 97.2 % | 0.00 / 0.00 % | 0.00 / 0.00 % |
  | Contract, blue signature | 97.8 / 98.5 % | 97.6 / 97.7 % | 0.28 / 0.40 % | 0.28 / 0.37 % |
  | Invoice in brown, blue pen | 93.4 / 93.6 % | 95.0 / 88.8 % | 0.00 / 0.04 % | 0.00 / 0.01 % |
  | the same, hard light | 72.5 / 81.1 % | 91.9 / 88.0 % | 14.13 / 14.38 % | 14.54 / 14.48 % |
  | Customs forms | – | – | 0.00 / 0.01 % | 0.00 / 0.04 % |
  | the same, hard light | – | – | 11.77 / 4.80 % | 10.85 / 4.25 % |
  | Receipt | – | – | 0.00 / 0.02 % | 0.00 / 0.01 % |
  | Gray letter | – | – | 0.00 / 0.00 % | 0.00 / 0.00 % |
  | the same, hard light | – | – | 5.05 / 5.63 % | 5.05 / 5.63 % |
  | Print of the other side showing through | – | – | 0.01 / 0.01 % | 0.00 / 0.00 % |

  Worksheets printed in colour (a page of a Chinese primary-school book and an English unit test, three lights each,
  1600 px; "before" = the same code without areas and with inks told apart by hue only):

  | | network, before | network, now | rules, before | rules, now |
  |---|---|---|---|---|
  | Pale print lost (tints, boxes, table heads) | 28.1 % | 0.1 % | 46.2 % | 5.0 % |
  | Strong print lost (text, headings, lines, pictures) | 9.9 % | 0.3 % | 37.9 % | 6.4 % |
  | Pencil gone | 74.5 % | 78.9 % | 67.0 % | 52.7 % |
  | Blue pen gone | 42.3 % | 67.5 % | 85.8 % | 91.8 % |
  | Red pen gone | 99.0 % | 99.9 % | 71.9 % | 90.8 % |

  On such pages the network is worth its 2.3 MB: without it coloured headings and lines go with the pens.
- **layoutCopies** — every copy at `floor(mm × dpi / 25.4)` px (300 dpi: ID-1 1011 × 637, passport
  1476 × 1039); orientation follows the image; turned 90° only if that is the only way it fits;
  larger than the printable area → scaled down with a `too_large` warning (the only case that
  is not true size). One centred column when everything fits one page, else rows across pages
  in order. A slightly-off crop is stretched to the exact size (≤ `stretchTolerance`), a clearly
  different aspect is fitted inside the true-size frame (`aspect`). Source resolution below
  0.9 × dpi → `upscaled` (never silently). `DOCUMENT_SIZES_MM` marks each size `verified`
  (ISO/IEC 7810, ICAO 9303, ISO 216, GA 450 …) or not (typical sizes of 驾驶证, 行驶证, 户口本,
  港澳/台湾通行证 … → `unverified_size` warning: measure the original). `border` draws a light-gray
  cutting outline just outside each copy, `borderMm` wide (default 0.2 mm, ≥ 1 px). Cards are
  rounded to the ISO/IEC 7810 corner radius (3.18 mm; the size's `cornerRadiusMm`, also when no
  size is given) with an anti-aliased edge, so the desk caught in a card's corners prints as
  paper; booklet pages and paper sizes keep square corners. `cornerRadiusMm` on an item
  overrides it (0 = off); an off-aspect image fitted inside the frame is never rounded.
- **classifyCardSide** — on a 360 px background-normalised copy: best portrait-shaped skin window
  (photo), or thick sharp-edged dark print in a head-and-shoulders window (`portrait`: hair and
  clothes when glare or a filter defeats the skin test), vivid red / gold compact region
  (emblem), printed rows (`rows`) and the widest empty band between them (`gap`: ≈ 0.2–0.3 of
  the short side on the 国徽面, ≲ 0.12 on the 人像面), small dark strokes (text), flat cells;
  no evidence → `unknown`. Injected face boxes make it a near-certain `front`. Bench: 6 / 6 sides
  (easy, medium, hard with glare), 3 / 6 before.
- **findMrz** — no OCR: on a 1400 px stroke-only ink plane (solid areas removed by an opening),
  row projections give text lines; per line the column-profile autocorrelation gives the
  character pitch (fundamental checked, refined on a lag of ~⅓ line), the cell phase is put in
  the inter-character gaps. A zone = 3 × 30 / 2 × 36 / 2 × 44 lines with equal pitch, height,
  start and end, no empty cells, and a run of ≥ 3 identical, light, chevron-shaped `<` cells (the
  MRZ signature; tables of digits and CJK text fail it). The way the chevrons open and where the
  fillers sit give upside-down; a page turned a quarter is analysed rotated; when nothing is found
  straight, the tilt (±8°) is found by projection profiles and the plane sheared. Measured on
  rendered TD1 / TD2 / TD3 specimens: 24/24 orientations (clean and photo), 72/72 tilts of
  ±0.5–6° (incl. upside down), 30/30 quarter turn + tilt, 0 false positives on 26 negatives
  (card sides, exam, book, CJK / monospace-digit page); ≈ 20–150 ms. `box` is the zone with a
  margin for cropping (one pitch left / right, 0.4 character heights above / below), `chars` the
  tight box of the characters; neither is a document edge.
- **passportDataPageQuad** — the TD3 data page (125 × 88 mm) from its MRZ: the 2.54 mm pitch gives
  the scale, the lines the orientation, the ICAO 9303-4 print position (first character 6.0 mm
  from the left edge, line centres 15.75 / 9.40 mm above the bottom) the offset; then each side
  snaps to the straight page edge or booklet fold found within a few mm whose inner side looks
  like the page (`refine: false` keeps the pure MRZ geometry). Corners in reading order of the
  upright page, for `warpPerspective(img, quad, { width, height })`. Measured (test, rendered
  booklet): corner error 0.5–0.6 % on the warped page, also upside down (MRZ geometry alone
  0.3 %), 0.6–1.2 % on a perspective photo, also turned 90° (MRZ geometry alone 7.8–9.5 %).
- **cleanCarbonForm** — paper-normalised darkness (any paper colour → white), 3×3 mean, then per
  cell the paper level and noise σ from robust quantiles (shading the paper estimate missed and
  the higher noise of shadowed areas are measured, not guessed); candidate pieces ≥ 1.6 σ are
  judged in local σ units — kept with a ≥ 4.5 σ peak and ≥ 2.9 σ mean, or when long (≥ 1.2 mm²);
  weaker pieces only within 1 mm of kept ink; pieces < 0.3 mm² need a ≥ 10 σ peak, isolated small
  ones are dropped unless very dark (despeckle). Table rules are toned as print, their soft edges
  with them; a rule is a long run with nothing beside it (the middles of small figures run together as
  well). Writing is stretched against its own usual depth (`boostFaint`), part by part: a part is
  what stands ≥ 4 σ clear of the paper, so a faint word is not measured by the dark label or frame its
  haze runs into. Red ink (Cr-dominant) keeps its hue. The strokes stay a little soft on purpose:
  crisper ones look thinner and read worse. Four photographed forms at 1600 px, characters that text
  recognition gets wrong — `cleanCarbonForm` / with crisp strokes / `clear`: easy, medium and yellow
  0.0–0.1 / 1.1–2.0 / 0.9–1.4 %, in hard light 8.0 / 22–29 / 22.5 %. Darkness of a faint word (median
  of its strokes; palest / middle word): easy 127 / 186 → 171 / 218, hard light 100 / 157 → 136 / 185.

**Customs mode, composed:**

```ts
const det = detectDocument(photo);
const doc = det ? warpPerspective(photo, det.quad) : photo;
const mrz = findMrz(doc);                                    // layout only, no OCR
const page = mrz && mrz.rotation ? rotate(doc, mrz.rotation) : doc;
// OCR (injected) reads just the zone: crop(page, findMrz(page)!.box)
const size = mrz?.format === "TD3" ? "passport" : mrz?.format === "TD1" ? "id1" : "id2";
const sheet = layoutCopies([{ image: page, sizeId: size }], { watermark: "仅供办理签证使用", renderText });
// declaration copies on coloured carbon paper:
const form = cleanCarbonForm(doc);
```

`@freedomscan/core` also has a `findMrz(pages)` that parses OCR text; this one only locates the
zone and its orientation, so it can run before (and crop for) the OCR.

**Speed** (Node 24 / V8, A4 300 dpi 2480 × 3508, from `test/modes-perf.test.ts`):
`removeHandwriting` ≈ 730 ms, `cleanExamPaper` ≈ 870 ms, `cleanCarbonForm` ≈ 750 ms, `findMrz`
≈ 100–130 ms, `dewarpPage` (2000 × 2600) ≈ 210 ms, `layoutCopies` (2 cards) ≈ 60 ms,
`classifyCardSide` ≈ 70 ms. At app size: `removeHandwriting` 910 × 1286 ≈ 190 ms (230 ms with
`blackInk: "remove"`), `flattenBookSpread` 1394 × 1067 ≈ 260 ms (+ ≈ 60 ms for
`fingers: "remove"`). All work is O(pixels) on typed arrays; analysis runs on downscaled
copies (exam ≤ 2400 px, MRZ 1400 px, curl 1000 px, card side 360 px). Hermes is several times
slower: run these once per capture, off the UI thread.

**Limits, and what an injected model adds:**

- *Black / dark-blue ink like the print* stays by default. `blackInk: "remove"` is experimental and
  precision first (no print or bold print lost on the synthetic and rendered exams; +0.02–0.04 %
  on a page answered in black only), so it misses: upright, print-sized writing (it looks like
  print), writing on a printed line outside a blank or slot, short marks and scratch work, digits
  in table cells written with a heavy pen, strokes touching print (a stroke run into a printed
  label is kept whole), and underlines the rule mask misses. Recall: 80 % on the mixed-ink
  rendered exam, 43–56 % when every answer is black, 33–41 % on the bench pages — below the
  ≥ 80 % needed to make it a default. With a `segmentation` (see
  "With a network" above) none of this applies: black pen goes too.
- *Pencil touching print* (construction lines on figures) is often kept; very light pencil can
  be below the noise.
- *Extreme curl*: the model is one cylinder per page; folded corners, pages curled along both
  axes, or a spine that is not roughly vertical are not modelled, and pages with too few text
  lines (photos, sparse tables) are returned unchanged (`flat`). Strongly foreshortened text
  next to the spine is stretched back but stays softer. A depth / page-mesh model would add
  2-D warps.
- *Card side* is a heuristic (photo-like skin window or dark portrait print, emblem colour, row
  layout); cards without a portrait return `unknown`. An injected `FaceDetector` makes it
  near-certain.
- *Book spread split*: the gutter is searched in the middle 30–70 % of the image; a spread that
  was not cropped to the pages (cover board, desk) can be split in the wrong place — pass
  `gutterX`.
- *Fingers*: text under one cannot be recovered. About a third of the receipts held in a hand keep one:
  very pale or dark skin, a finger of which only a sliver is on the paper, skin against a pattern. One
  that lies on a picture or a coloured field stays: nothing is known that could take its place. A
  finger that reaches past the page onto a dark desk leaves white where the desk was.
- *Table beside the page*: wedges deeper than 10 % of the shorter side stay, and so does a table that is as
  light as the paper. What was printed on the part that curled away can't be had back.
- *MRZ* tested on Menlo-rendered and synthetic specimens (not yet on real OCR-B prints); needs
  MRZ characters ≳ 12 px at 1400 px (document ≥ ~30 % of the frame width) and tilt ≤ 8°; a
  glared and blurred MRZ (bench passport-hard) is not found, so neither is the data page.
- *Carbon forms*: blue carbon becomes gray (only red stamps keep colour); writing that touches
  print where both are dark is toned with it; a carbon impression weaker than the paper texture is lost.
- *Sizes* marked `verified: false` are typical values — the UI should ask to measure.

## Editing and checking (eraser, watermark, words, HD, flat pages, signs of editing, counting)

| Task | Functions |
| --- | --- |
| Eraser / 擦除 | `erase(img, { strokes?, boxes?, mask?, tap? }, { snap=true, text=false })` → `{ image, mask, bounds }` (`text`: a line of text goes; in a small cut-out the borders of a cell can look like a picture, and where most of the line stands on paper all of it does); `eraseMask(img, target, opts?)` → the selection only; `inpaint(img, mask, { mode="auto" })` → fills any mask (`≥ 128`), `mode`: `"auto"`, `"document"`, `"photo"` |
| Watermark / 去浮水印 | `removeWatermark(img, { minConfidence=0.5 })` → `{ found, confidence, image }`; `detectWatermark(img)` → `{ found, confidence }` |
| Words in a scan / 編輯文字 | `textStyle(img, area, { text? })` → `TextStyle \| null`; `clearText(img, areas)`; `blendText(img, layer, style, at?)` (`area`: `Rect`, or a `Quad` for a tilted line) |
| One page laid flat / 彎曲矯正 | `flattenPage(img, { minBow?, cropToEdges=true, focalLength? })` → `{ image, flat, bow, sideBow }` |
| Picture HD / 照片高清 | `photoHd(img, { scale?: 1 \| 2, denoise=1, sharpen=1 })` → `{ image, steps, noise, jpegQuality, blur }` |
| Smart HD / 智慧高清 | `smartHd(img, { skip?, look?, small=1300 })` → `{ image, steps }`; `SMART_HD_STEPS` |
| Signs of editing / PS 檢測 | `inspectTampering(img, { fileBytes? })` → `{ level, regions, notes, map }` |
| Counting / 拍照計數 | `countObjects(img, { example?, region? })` → `{ objects, unsure, clear, example }` |

```ts
// eraser: a brush stroke, a box, a tap, or the brush mask of a canvas (one byte per pixel)
const { image, bounds } = erase(page, { strokes: [{ points: [{ x: 310, y: 420 }, { x: 640, y: 424 }], radius: 24 }] });
erase(page, { tap: { x: 900, y: 1200 } });              // the word, stamp or line under the finger
erase(page, { mask: brushed }, { snap: false });        // exactly what was brushed, whatever it shows

// watermark: the same image object comes back when there is none
const clean = removeWatermark(page).image;

// change a word: read the style, clear the place, draw with a system font, set it into the page
const style = textStyle(page, box, { text: "Total 1,280.00" });
if (style) {
  const empty = clearText(page, box);
  const edited = blendText(empty, drawn, style, { x: box.x, y: box.y }); // `drawn`: transparent RGBA layer
}

const flat = flattenPage(page);                         // flat.image === page when nothing bends
const hd = photoHd(photo);                              // doubles pictures up to 2.5 megapixels
const smart = smartHd(page, { look: "clear", skip: ["fingers"] });

const report = inspectTampering(pixelsOfTheFile, { fileBytes });
const { objects, unsure, clear } = countObjects(photo, { example: { x: 512, y: 388 } });
```

- **erase** — the brush means the *ink* under it: strokes that lie mostly under the brush go as a
  whole, neighbouring print is not nibbled at, table lines and rules run on through the hole.
  Behind it comes the page's own paper (light, shadow, grain) or, in a picture, more of the picture
  (patches from its surroundings). Tables, invoices, coloured forms and notes come out seamless;
  in photos small things vanish well, a wide hole is filled plausibly at best. Where a seal
  crossed black text small reddish remains can stay. `inpaint` alone does not carry on short
  dividers of a table, `erase` does.
- **removeWatermark** — a mark has one light tone, the same everywhere: the tone is found as a peak
  in the darkness of strokes, and then has to behave as no part of a form does (strokes much
  broader than print, running at an angle, print across it). Its tone is mapped back to paper, the
  print over it to the tone of print elsewhere. Measured on 10 marked pages (2400 px; single, tiled,
  grey, red): all found (confidence 0.55–1.0), mean error of the paper under the mark 15–25 → 2–5
  levels; no false alarm on 17 clean pages (highest confidence 0.39). Offer it unasked only from
  ≈ 0.8. Print of exactly the mark's tone next to it loses pieces, thin tiled marks leave slightly
  paler spots, and small level pale text, marks darker than about 44 % and the white date stamps of
  cameras are not treated.
- **textStyle / clearText / blendText** — measured on a strip cut out along the line, as ink
  coverage relative to the paper; the mean profile across many strokes is fitted with a blurred bar,
  which gives stroke width, softness and true ink colour together. 145 test lines with their OCR text:
  printed typefaces 121 of 125 in the right class, script 145 of 145; median / 90 % error of the size
  1.6 / 5.4 %, baseline 0.01 / 0.06 em, angle 0.00 / 0.07°, weight 0 / 100, colour 7 / 23 levels. Neat
  handwriting is mostly read as `sans` (8 of 20 right); very small soft print is ambiguous; no
  vertical text; a seal over the line is cleared with it. A line of ideographs is taken for tilted against
  its frame only where the ends of its glyphs or three level strokes agree: of 786 upright ones, most of them short, 7 come
  out more than 0.3° off (65 before); the price is that a frame 0.8° off is put right for 55 % of the lines (61 % before).
- **flattenPage** — paper bends in one direction at a time. Curved from left to right the text lines
  bow (`dewarpPage`); curved from top to bottom what comes closer gets wider: margins, page sides and
  upright table lines bow and rows are squeezed. Both are solved with the same model and the page is
  resampled once. The page may lie on its side or upside down and the writing may run from top to
  bottom; a bend only counts when the odd and the even lines show the same one. All 45 bench pages
  in all four positions (1200 px, `minBow` 0.4 %): the two bent ones are found, no false bend; with
  the default `minBow` a page can report a bow of 2–3 px that nobody sees. Left-over distortion of
  8 kinds of bends (rms x / y at 2400 px): a rolled receipt 8.0 / 11.0 → 1.0 / 1.8, a folded letter
  5.7 / 3.9 → 0.7 / 1.3, bent both ways 4.5 / 6.3 → 1.3 / 1.6, a book page at the spine 9.2 / 6.9 →
  8.2 / 1.9 (lines straight, letters next to the spine stay narrow). Bulging pages come out 2–5 %
  too large. Two pages in one picture are for `flattenBookSpread`.
- **photoHd** — grain and JPEG steps are measured in the picture, cleaned in the frequency domain (8×8
  DCT, shifted grids), soft edges made steeper without halos, and doubled along the edges. Mean PSNR
  of 9 pictures: doubled 28.8 → 30.2 dB (against bicubic), forwarded JPEG of quality 45 26.5 → 26.9,
  grainy 25.0 → 26.3; at the same size grain 25.6 → 30.2, quality 40 31.4 → 31.8, soft 26.9 → 27.9;
  sharp originals stay as they are. Nothing is made up: what the pixels don't hold does not appear.
- **smartHd** — for a cropped page with several faults: grain / JPEG blocks → fingers → curl → `autoFix`
  → doubling of small pages, each only where it is needed; `steps` says what was done, and what the
  user switches off goes into `skip`. Colours stay natural; `look: "clear"` gives white paper. Text
  under a finger is lost, and after heavy compression ripples round the letters can show.
- **countObjects** — the outline of the tapped thing gives size and shape; every place is described by
  the rings around it; what looks alike serves as further examples, and the gap between sure finds
  and the rest decides where to stop. Taps near the middle work best; for long thin or strongly
  patterned things pass a box. `clear` below ≈ 0.9: other things look much the same, so suggest a box or
  mark the region (`region` also limits what is learned). `example: null` and no finds: there is
  nothing at that spot. Drawn piles (1200 × 900 px, three taps each): 60–264 pipes, logs, pills, coins and
  boxes exact from every tap; 507–532 of 527–533 stacked bars, none wrong; 961–966 of 966 small bars.
  Real photos: a pile of logs 46–47, all right (66 when the smallest log is tapped); a full, cluttered
  egg box 21 plus 11 unsure for about 22 eggs; a heap of coins that cover each other 51–100, not to be
  trusted. Of 109 taps on bare table or wall 3 still gave finds, and the dark gaps between pipes can be
  counted too. Without an example the most frequent round thing is counted: right on most scenes, but
  not to be relied on. Things of another colour or a clearly different size count as another kind.

### Signs of editing: what the codes mean

Pass the **file as it came** as `fileBytes`, with the pixels of that very file at full size, before any
crop, resize or filter (turning by Exif is fine): the strongest signs lie in the 8×8 blocks of the
JPEG and in its own rounding table. `level` is `likely_edited` from a score of 0.8 on, `look_closer` for anything
weaker or a file that names an editor, else `none`. **These are hints, not proof, and `none` proves
nothing**: a stronger compression, a chat app, a screenshot or a photo of the print wipes the traces out.
A region with several reasons is stronger than each of them; `map` holds the strength per 8 × 8 pixels.

| Reason (`regions[].reasons`) | Meaning | When it is wrong or silent |
| --- | --- | --- |
| `compression` | The place was not there when the picture was first saved as a JPEG: its blocks do not fit the rounding of all others, lack the ripples around print, or were rounded once while the rest was rounded twice. The strongest sign. | Next to coloured graphics of a web page that was saved twice (1 of 230 clean screenshots, `look_closer`). Silent when the last saving was as coarse as the first or coarser, and when the picture had never been a JPEG before the change. Without `fileBytes` a change under a second saving is missed in screenshots and often in photos. |
| `copied` | The same grain or the very same print at two places; `twin` is the other one. | Only in photos: a computer draws equal digits alike, so it is never given for screenshots, rendered pages, scans cleaned to white and photos of a screen (their pixel pattern repeats itself). It cannot say which of the two is the original. |
| `painted` | An area without any grain in a photo that has grain everywhere else. | Overexposed and defocused areas and photos of a screen are left out; a cover with grain of its own is not seen. |
| `text` | Writing blacker and sharper than all other print in a photo: typed in later. | A label, or print of another machine on the same paper, looks the same; so on its own it is never more than `look_closer` (score ≤ 0.7). Never in screenshots. |

| Note (`notes[].code`) | Meaning |
| --- | --- |
| `editor` | The file names an editing program (`detail`). Cropping or turning it there leaves this too. |
| `changed_later` | The file was changed more than two minutes after the photo was taken (`detail`: when). |
| `resaved` | The picture was saved more than once. Every chat app does this. |
| `traces_lost` | So strongly compressed that earlier changes would hardly show. |

Measured on synthetic pictures (photographed pages of the bench at 2400 px, drawn screenshots), always with `fileBytes`:

| Untouched pictures | Flagged |
| --- | --- |
| 230 screenshots and rendered pages: light, dark, tables, transfers, chats; PNG, JPEG 75–95, saved twice, forwarded | `likely_edited` 0, `look_closer` 1 |
| 78 photographed pages and photos; 255 pages saved twice (75–95, then 85–92); 120 scans with our own looks | 0 |
| 45 camera photos (all but two 12 MP): as they are, saved again at 80 and at 90 (135 files) | 1 (`look_closer`: the bench draws its sensor noise from a table that repeats) |

| A word retyped, copied, covered, taken from another photo, or a stamp added | Found |
| --- | --- |
| Photographed pages, stored as PNG or saved again at 95 | 72 of 72, all `likely_edited` |
| saved again at 88 | 20 of 36: all 18 whose first saving was coarser (75–85), 2 of the others |
| saved again at 75 | 4 of 36: only typing that is blacker than all other print, as `look_closer` |
| An amount in a screenshot that had been a JPEG, stored as PNG | 24 of 30 (19 `likely_edited`) |
| saved again at a higher quality than before | 45 of 60 (38 `likely_edited`) |
| saved again at the same or a lower quality | 0 of 30 |
| An amount in a screenshot that had never been a JPEG | 0 of 20: there is no trace in the pixels |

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
| `detectDocument`, live / a photo that has been taken (`whole`) | 1920 × 1080 | ≈ 20–30 / 60 ms |
| `assessQuality` (blur σ at ≤ 1600 px) | 1920 × 1080 | ≈ 50 ms |
| `stitchVerticalDetailed` | 3 × 900 × 1700 | ≈ 90 ms |
| `warpPerspective` | → 2480 × 3508 | ≈ 90 ms |
| `applyFilter` on an M4, first look on a page (with its paper and its printed areas) / each further look on it: clear | 1700 × 2400 | ≈ 85–340 / 25–85 ms |
| the same: color, enhance, grayscale, bw, photocopy | 1700 × 2400 | ≈ 45–260 / 10–40 ms |
| the same: bw_stamp, eco, invert | 1700 × 2400 | ≈ 50–300 / 10–80 ms |
| `removeShadows` / `analyzeFilter` | 2480 × 3508 | ≈ 90 / 60 ms |
| `sharpen` | 2480 × 3508 | ≈ 135 ms |
| `adjustImage` brightness + contrast + saturation / + sharpness | 2480 × 3508 | ≈ 25 / 165 ms |
| `adjustImage` (all four, live preview) | 724 × 1024 | ≈ 22 ms |
| `detectShowThrough` an ordinary page / a thin one (second look) | 1700 × 2400 | ≈ 105 / 120 ms |
| `analyzeMoire` (1400 px copy ≈ 65 ms + tiles ≈ 50 ms) / `reduceMoire` (no strong peak) | 2480 × 3508 | ≈ 120 / 125 ms |
| `analyzeMoire` / `reduceMoire` / `autoFix` photo of a screen | 1703 × 2400 | ≈ 45 / 1950 / 2050 ms |
| the same at the editor's preview size | 993 × 1400 | ≈ 15 / 710 / 750 ms |
| `reduceMoire` printed halftone | 1654 × 2150 | ≈ 630 ms |
| `autoFix` (shadows + lighting + colour cast; moiré analysis ≈ 120 ms of it) | 2480 × 3508 | ≈ 390 ms |
| `removeHandwriting` | 2480 × 3508 | ≈ 600–800 ms |
| `erase` a brush stroke of 400 px / a box of 1200 × 200 px | 1697 × 2400 | ≈ 150 / 150–180 ms |
| `removeWatermark` with a mark / without one | 1697 × 2400 | ≈ 420 / 165 ms |
| `textStyle` first line / each further line of the picture, `clearText`, `blendText` | 1697 × 2400 | ≈ 90 / 20, 125, 15 ms |
| `flattenPage` flat page (warmed up; ≈ 70 ms in the first calls) | 848 × 1200 | ≈ 45–55 ms |
| `flattenPage` flat page / bent page | 1697 × 2400 | ≈ 100 / 510 ms |
| `analyzeGrain` (≈ 35 ms of it the paper model, which the looks need anyway) / `reduceGrain` on a grainy page | 1697 × 2400 | ≈ 50 / 460 ms |
| `photoHd` same size | 1697 × 2400 | ≈ 95 ms |
| `photoHd` doubled | 990 × 1400 → 1980 × 2800 | ≈ 510 ms |
| `smartHd` clean page / bent, grainy page | 1697 × 2400 | ≈ 570 / 1400 ms |
| `inspectTampering` photographed page / camera file / screenshot | 1697 × 2400 / 12 MP / ≈ 1100 × 2100 | ≈ 470–570 / 1100–1700 / 75–165 ms |
| `countObjects` 60–260 things / 530 bars | 1200 × 900 | ≈ 330–970 / 1100–2300 ms |
| `estimateForegroundMask` | 1200 × 1600 | ≈ 50 ms |
| `removeSignatureBackground` | 1600 × 600 | ≈ 50 ms |

## Limits

- **Detection** needs some contrast between page and background: a white page on a white table
  is found from its faint border and shadow, and comes back `reliable: false` when the evidence is
  thin; the top sheet of a stack of white sheets is not told from those under it; heavily curved book
  pages are detected as their outer quad only.
- **Shadows**: soft shadows and shading are removed well; hard-edged cast shadows can leave a
  faint edge, and a smear where that crosses a coloured box; narrow stripes of shadow across a page and corners in near
  darkness stay dark; a large uniform photo that is nearly as bright as paper may be partly flattened. A shadow as sharp as
  print (something lay on the page) stays when it has a colour of its own, or when no print runs through its edge. A printed shape with a
  blurred edge and running text across it is taken for a shadow, and a grey one with a sharp edge can be. Coloured
  shadows have been tried on made-up pages only (`test/shadow.test.ts`, docs/qa/real-photos.md).
- **Filters & fixes** (heuristic, no model): coloured show-through (a pen on both sides of a sheet)
  and pictures on the back stay — a carbon copy looks just like the first; very pale pencil on a thin
  page loses up to a third of its strokes; on a page without any dark print show-through stays. A till slip
  that has faded to grey stays pale and patchy in the looks. Light of one pure colour (a green sign in a dark bar)
  cannot be taken off. Screen photos: documents come out clean, but rows of dots can stay where two differently lit areas
  meet (the edge of a page, of a picture), a pale panel or label fades to the paper, a pattern stays
  visible inside dark pictures, very coarse pixels (a laptop from close by) leave lines, a small solid
  grey box can turn black, and under a strong reflection the print stays pale. A certificate printed all over
  with broad pale waves could be taken for a screen, and so is dense pale green squared paper if the lens shifts red and blue
  apart by half a pixel (its lines come out paler and greyer in a look without the fixes; after them nothing changes). Pass the score on, `auto` cannot see it on the fixed page:
  `applyFilter(fixed, "auto", { moire: fix.analysis.moire?.score })`. A mild screen photographed
  at ≈ 1600 px can fall below detection (its colour texture is then at guilloche level).
  Descreening softens printed pictures by about half a screen period. `specks`
  is opt-in and conservative (isolated dots on flat paper; dust touching text stays). Run fixes
  on the warped page, not the camera frame (a photo of a screen costs ≈ 500 ms per MP). A model adds
  most for hard shadows and folds, front/back text that overlaps, broad-band screen moiré and
  real deblurring — plug it in per fix with `autoFix(img, { steps: { moire: … } })` (or
  `autoFixAsync` for async inference); the other fixes keep running.
- **Printed areas**: in `bw` a bar has either white or black letters: of a bar with both the black
  ones are lost, as are black ones on a very dark bar (`eco` and the colour looks keep them). The
  small slices of a pie and the squares of a legend can lose their labels in `bw`; grid lines end
  two pixels before a tinted chart bar.
- **Handwriting**: colored pens and pencil are reliable; **black/dark-blue ballpoint that matches
  the printed text cannot be separated by color** — without a `segmentation` those strokes are kept
  (use the brush); with one, lettering as even as a typeface is (§ "With a network"). On a page printed
  in colour the rules alone take coloured headings, lines and small pictures for pens; use the network there. The
  dashes of a 田字格 under pencil, thin table lines beside a red tick and soft pencil on a tint are not always right
  with it either. Seals and
  stamps with a frame and a coloured letterhead stay; other red print on a page is treated as a
  grading mark, and so are badly worn seals and seals without a frame. Blue dot-matrix or carbon
  print on forms looks like pen and is removed (`cleanCarbonForm` keeps it). In the edge of a strong
  shadow some black print, and small grey print away from a logo, can go as pencil.
- **ID photos**: the heuristic mask assumes a plain, reasonably uniform background; for busy
  backgrounds pass a `PersonSegmenter` mask. Without a crown landmark the head top is taken from
  the mask (or estimated from eye–chin distance). Glasses need an injected classifier; otherwise
  `unknown`. Checks are advisory only.
- **Stitching** expects segments in order, same orientation, overlapping by 3–85 % (≥ 6 % to
  match reliably); scale ±8 %, shear and rotation up to ≈ 3–4° between shots. Endlessly
  repeated lines cannot be placed and come back with low confidence.

## TODO

- Automatic page-turn detection for continuous book capture; 2-D page meshes for folded corners
  (§8.2.2; cylinder dewarping is done — `dewarpPage`).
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
Scan-mode scenes are in `test/modes-synth.ts`: curled pages, camera-like exam photos (lateral CA,
blur, highlighter, pencil, three pen inks), SPECIMEN MRZs in four rotations and tilts, pink carbon
forms with seals, ID-1 cards. `test/modes-perf.test.ts` logs A4 @ 300 dpi timings (`--silent=false`).
Filter / fix scenes are in `test/scan-pages.ts`: shaded A4-shaped pages with text, a red seal, a
blue signature, a photo and a portrait; show-through pages (mirrored blurred back print + pencil);
screen-moiré and halftone-magazine pages with known pattern frequencies. `test/perf-v2.test.ts`
logs every filter and fix at 2480 × 3508 (`--silent=false`).
The editing tools and checks have a file each (`erase`, `watermark`, `textstyle`, `flatten`, `photohd`,
`tamper`, `count`, `seals`): pages, screenshots and piles are drawn with known truth, and the untouched
version has to come back untouched. `tamper.test.ts` rounds 8 × 8 blocks itself as a JPEG does, once or twice.
