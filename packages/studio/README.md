# @freedomscan/studio

Everything drawn on or around a page with a 2D canvas. The page editor stores **layers** (signature, stamp, text, pen,
shapes, redaction, watermark, page numbers) next to a page picture; this package shows them, lets fingers change them and
burns them in.

| Import | What | Where it runs |
| --- | --- | --- |
| `@freedomscan/studio/types` | The contract: `Layer`, `StageState`, `StageEvent`, `StageTool` | anywhere |
| `…/create` | New layers and tools with good defaults, placed where the user looks | anywhere, React Native too |
| `…/fit` | Where the page sits in a view | anywhere, React Native too |
| `…/paint` | The painter: `paintLayers`, `fillMask`, text layout | page, worker (`OffscreenCanvas`) |
| `…/stage` | The touch editor: `createStage` | page, WebView |
| `…/words` | Other words where the printed ones stood: `setWords` | worker (`OffscreenCanvas`), WebView |
| `…/forms` | Values of a form as layers in its blanks: `withValue`, `valueOf`, `signatureFor`, `blankAt` | anywhere, React Native too |
| `…/compose` | Collages, long images, cards, evidence and camera stamps | worker, see [`src/compose`](./src/compose/README.md) |

**Page units.** A page is always 1000 units wide, whatever its pixels; heights use the same unit (A4 = 1414). Boxes have
their origin in the centre, angles are degrees clockwise. A layer therefore looks the same on a thumbnail and at 600 dpi.

## The editor

```ts
const stage = createStage(div, (e) => { … });          // web
<PageStage ref={stage} state={state} onEvent={…} />    // app: src/native/stage.tsx, same state and events
stage.update({ image, layers, selected: null, tool: defaultTool("select"), assets, insets, theme, page });
```

The app owns the state. The stage applies a gesture at once and then reports it; hand the reported value back as state.
One `layers` or `mask` event is one undo step. ⌘Z arrives as `undo` / `redo`: the history is the app's.

| Tool | What a finger does | What comes back |
| --- | --- | --- |
| `select` | tap picks, drag moves, corner scales, knob turns; two fingers on a layer turn and scale it | `select`, `layers` (`move` `resize` `rotate` `duplicate` `delete`), `edit-text` (tap on the picked text) |
| `select` with `place` | the same; a tap on an empty place always reports `tap`, also when it ends a selection (filling a form) | also `tap` |
| `pan` | moves the page | `tap` |
| `pen` `marker` | draws; holding still at the end makes it a straight line; all strokes go into one ink layer until another layer lies on top | `layers` (`draw`) |
| `eraser` | takes away ink of ink layers, never the page | `layers` (`draw`) |
| `shape` | drag draws, tap places it in a handy size; ticks and crosses one after another | `layers` (`draw`), `select` |
| `mask-brush` `mask-box` | veils what should go; boxes can be moved, pulled and removed | `mask`: the whole mask |
| `hotspot` | taps one of `hotspots` (lines of text, counted objects) | `hotspot` |

Two fingers always zoom and pan, a double tap zooms in and out. After a stylus was seen, fingers only move the page.

`view` events tell the zoom, the frame of the picked layer in CSS px (for a toolbar that follows it) and `visible`, the
part of the page between the app's bars. `haptic` events are moments worth a tick of the phone's motor.

### New layers from a tool bar

```ts
const add = (l: Layer) => setState((s) => ({ ...s, layers: [...s.layers, l], selected: l.id, tool: defaultTool("select") }));
const put = <L extends Layer>(l: L) => placeLayer(l, stage.visible(), state.layers);

add(put(defaultLayer("text", { text: "Approved" })));       // also "date", "title", "cell" (one character per form box)
add(put(defaultLayer("signature", { asset: "sig", picture: { width: 900, height: 380 }, tint: "#12329B" })));
add(put(defaultLayer("stamp", { asset: "s1", picture })));  // also "picture", "qr"
add(put(defaultLayer("arrow", { stroke: "#E5484D" })));     // any shape
add(defaultLayer("watermark", { text: "Copy, for the bank only" }));
add(defaultLayer("margin", { text: "{page} / {pages}", at: "bottom-center" }));
```

`placeLayer` puts it in the middle of what is visible, smaller only when it would not fit, a step aside when another layer
sits there already. Use `withText(layer, text)` for every change of the text field: a line that would run off the page
starts to wrap. For a layer that was just added pass what is visible too, `withText(layer, text, stage.visible())`, until a
finger has moved it: it grows from its middle and stays in sight. The box of a text (`w`, `h`) follows its content; the
painter corrects it.

### Erase: mask → engine → new picture

```ts
// e.mask = { strokes: [{ points: [x, y, x, y, …], width }], boxes: [[x, y, w, h], …] } in page units
const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
fillMask(g, mask, { width: w, grow: 3 });          // white where something goes; exactly what was veiled, plus 3 units
maskBounds(mask, (1000 * h) / w, 40);              // the part worth giving to a model, with 40 units around it
```

Then change picture and mask **in one update**: `{ image: erased, mask: undefined }`. The old picture and its veil stay until
the new one is decoded, then both fade into it (160 ms); `ready` follows. Layers and hotspots in the same update wait too, so
a picture with burned-in layers never shows them twice. Undo works the same way. If the picture can't be read, an `error`
event comes and the rest of the update shows on the old picture.

### Redact

`redact` (solid block) and `mosaic` are shape layers: they can be moved until the page is saved, and `paintLayers` replaces the
pixels below. The saved picture no longer contains them, **but recognised text does**: leave out the words under these boxes
(`toBox(layer, x, y)`, `layerBounds`) before writing a searchable PDF or an index.

## Other words on the page

```ts
import { jobsOf, piecesOf } from "@freedomscan/ocr/pieces";
import { setWords } from "@freedomscan/studio/words";

const pieces = piecesOf(layout);                                   // the passages of a page that was read
const jobs = jobsOf(layout, pieces, { [pieces[0].id]: "租賃契約" }); // what takes their place
const { places, failed } = await setWords(ctx, jobs, "zh-Hant", { onProgress, pause });
```

`ctx` draws on a canvas of the whole picture (`willReadFrequently`). The printed words come off the paper,
and the new ones take their place in the same size, weight, typeface and colour. What needs more room runs
on into the blank next to it, then becomes smaller, together with the text around it. `places` tells where
every line stands now, for a layer of text behind the picture (`wordsIn` of `@freedomscan/ocr/pieces`).
Translation and "edit the printed text" are both this.

## Filling in a form

```ts
import { blankAt, formPage, freeBlank, signatureFor, valueOf, withValue } from "@freedomscan/studio/forms";

const p = formPage(width, height, textSize);                     // `textSize` and the blanks: @freedomscan/ocr/blanks
layers = withValue(layers, blank, "王小明", { color }, p, blanks); // words on the line, one character per cell, a tick …
valueOf(blank, layers);                                           // … and back
```

The layers are all there is: what a blank holds is read from them, so undo, a later visit and a finger that moved
something need nothing else. All words of a page have one size; what is too long becomes smaller or breaks into the
lines the form has. `freeBlank` is a place where nothing was found.

## Saving a page

```ts
const g = canvas.getContext("2d", { willReadFrequently: true });
g.drawImage(page, 0, 0, w, h);
paintLayers(g, layers, { width: w, height: h, assets, page: { title, page: 1, pages: 3, date }, under: page });
```

- `willReadFrequently` paints on the CPU. The pixels are read back anyway, and the GPU of the Android emulator (ANGLE on
  Vulkan / Metal) loses everything around a path when it is filled on a canvas that already has content. The stage tests for
  that once (`stage/gpu.ts`) and works around it; a saved page has nobody who would notice.
- Leave `alpha` alone: on an opaque canvas Chrome gives text coloured edges, which the editor doesn't show.
- `assets` are decoded pictures by key. Layers whose picture is missing are left out.

## Tests

`pnpm test`. `test/stage.browser.test.ts` plays fingers on the stage in the installed Chrome and WebKit and compares its pixels
with `paintLayers`; it is skipped where neither is installed.
