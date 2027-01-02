# @freedomscan/vision

Small networks for pictures that run on the device: faces, cutting people out down to single hairs,
small, grainy or squeezed photos made clear and twice as large, and handwriting told from print. No
request leaves the device; the networks are downloaded once, the one for handwriting is ours and a
part of the package.

Pure TypeScript around a runtime that the platform provides. No Node, DOM or React Native APIs
outside `src/node.ts`. Big things never pass through JavaScript: pictures are files.

It does not beautify, change clothes or reshape faces.

## API

```ts
import { cutOut, findFaces, personArea, rivals, upscale } from "@freedomscan/vision";

// Faces, largest first: box, eyes, nose, mouth, chin, tilt, in pixels of the upright picture.
const { faces, width, height } = await findFaces(runtime, "file:///photo.jpg");
const face = faces[0];                       // undefined: nobody
if (rivals(faces) > 0) {}                    // somebody else is about as large
const crop = personArea(face, { width, height }); // the part an ID photo can need; null: all of it

// A person without the background. Null when there is nobody.
const cut = await cutOut(runtime, { image: "file:///photo.jpg", width, height, face, signal });
cut.mask;                                    // { uri, width, height }: grey, white where the person is
cut.person;                                  // { uri, … }: the photo with one even colour behind the person
cut.fine;                                    // false: the hair network did not fit into memory, edges are softer

// Clean and twice as large. Larger photos are made smaller first (at most to a half).
const large = await upscale(runtime, { image: "file:///old.jpg", width, height, seconds: 45, onProgress, signal });
```

Lay `cut.person` over the new background with `cut.mask`: its colours at the edge are free of the
old one, so blond hair from a green wall is not green on white. Both have at most 1600 px on the
longer side (`side`), which is more than any ID photo needs.

`upscale` measures its own speed: when it would take much longer than `seconds`, it starts again
with a smaller photo, once, and only when that is faster than going on.

Apps import the narrow paths (`@freedomscan/vision/faces`, `/portrait`, `/upscale`, `/handwriting`,
`/models`, `/graphs`, `/clear`, `/types`): bundlers for phones take whole files.

### Handwriting

```ts
import { findHandwriting, HANDWRITING_SIDE } from "@freedomscan/vision/handwriting";
import { cleanExamPaper, inkPlane, removeHandwriting, withReadableLetters } from "@freedomscan/imaging";

// `page`: a flat, straightened page. What is ink on it, one byte per pixel, without shadows and colour:
const ink = withReadableLetters(inkPlane(page, HANDWRITING_SIDE));
// Per pixel, how likely it is writing and how likely it is print (both, where a pen crosses print).
const segmentation = await findHandwriting(runtime, ink, { signal });

// The decision, stroke by stroke and together with the colours of the ink:
const { image, mask } = cleanExamPaper(page, { segmentation });                  // an exam paper to do again
const answers = cleanExamPaper(page, { segmentation, keepRed: true });           // the marks of the teacher stay
const plain = removeHandwriting(page, { mode: "all", segmentation });            // any page, as photographed
```

`findHandwriting` is `handwritingInput(ink)` → `runtime.run({ net: "handwriting", … })` →
`handwritingResult(size, planes, ink)`. An app whose pictures live in another process calls the two
ends itself and passes the planes as files. One segmentation serves every size of the same page: a preview
and the stored picture lose the same strokes.

### Runtime

A `VisionRuntime` has one function, `run(job)`. Its shapes are a part of those of the phone's native
module, so the app's adapter is a few lines (`src/native/vision-models.ts` of the Android app).
For tests and scripts there is one with onnxruntime-node:

```ts
import { nodeRuntime } from "@freedomscan/vision/node";
const runtime = nodeRuntime({ models: "packages/vision/models", out: "/tmp/vision" });
```

`NetId` names what a runtime has to be able to open:

| Net | File |
|---|---|
| `faces`, `person`, `hair` | as downloaded |
| `handwriting` | `nets/handwriting.onnx`, a part of the package (`@freedomscan/vision/nets/handwriting.onnx`) |
| `trimap`, `clean` | written by `trimapGraph()` and `cleanGraph()`, 2 and 3 KB |
| `clear` | written by `clearGraph(bytes, name)`, 39 KB, saved **in the folder of** `nerve2x.onnx`, whose weights it uses |

## Networks

`pnpm --filter @freedomscan/vision models` downloads them to `models/` (not in git) and checks the
hashes. Addresses with pinned revisions and a second host for mainland China are in
[`src/models.ts`](src/models.ts).

| File | Bytes | Licence | What | SHA-256 |
|---|---|---|---|---|
| yunet.onnx | 229 738 | MIT | [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet), faces | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` |
| modnet.onnx | 12 984 781 | Apache-2.0 | [MODNet](https://github.com/ZHKKKe/MODNet), who the person is; [16-bit copy](https://huggingface.co/Xenova/modnet) | `25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6` |
| vitmatte.onnx | 27 499 369 | Apache-2.0 | [ViTMatte small](https://huggingface.co/hustvl/vitmatte-small-composition-1k), hair; [8-bit copy](https://huggingface.co/Xenova/vitmatte-small-composition-1k) | `8216103d998864e122333e17d7d346feb1d6558d96bf08695a9838dba4f114e0` |
| nerve2x.onnx | 7 145 533 | Apache-2.0 | [NERVE 2× OTF GAN](https://huggingface.co/Phips/NERVE) by Philip Hofmann, trained on CC0 pictures | `85a6f5d8afc1b8cd1d2513ab6f87dafc083c921e9d5a7fb948ccaa98f3c7cb38` |

One more is a part of the package, because it is ours: `nets/handwriting.onnx`, 2 316 847 bytes, the licence of
this repository, SHA-256 `a2043ac6b989ab03c09080bda31fec5e9bdc01cf94ab51e01651820c24a9ef21`.
It was trained from nothing on pages that [`train/handwriting`](train/handwriting) draws with free fonts; the
README there lists every source and how to make it again.

The page of the 8-bit ViTMatte copy names no licence of its own; the network it was made from is
Apache-2.0. ViTMatte was trained on Composition-1k, a data set for research.

## Numbers

Emulator (4 cores, development build) on a Mac that others were using too, load 7 to 20. A real
phone was not measured.

| | Time | Memory of the app |
|---|---|---|
| Faces | 0.15–0.5 s | |
| Cut out a person, 13-megapixel photo | 6.3–9.0 s (hair 1.1–3.3 s of it) | peak 1.28–1.35 GB, 0.73 GB before |
| Clear photo, 1200 × 1604 → 2400 × 3208 | 27 s: 14 s per megapixel | peak 1.04 GB |

**Handwriting.** On the emulator the network takes 0.10 to 0.14 s for a page of an exam (1600 × 1152), 0.2 to 0.4 s
with the files that carry the page there and the answer back, also the first time; twice that for the few pages whose
letters are so small that they are enlarged for it (`withReadableLetters`). How much of the ink goes and how
much print is lost with it, with `cleanExamPaper` on the rendered photographs of `packages/imaging/bench`, measured with the first network (1600 /
2400 px on the long side; the fonts of the writing were never trained on), without and with the network:

| | gone before | gone now | print lost before | print lost now |
|---|---|---|---|---|
| Worksheet (Chinese), pencil | 88.6 / 94.6 % | 83.2 / 83.8 % | 0.12 / 0.30 % | 0.00 / 0.00 % |
| the same, hard light | 62.2 / 88.6 % | 84.4 / 84.8 % | 6.82 / 10.56 % | 4.61 / 5.41 % |
| English test, pencil | 82.7 / 88.9 % | 99.0 / 99.3 % | 0.95 / 0.38 % | 0.01 / 0.00 % |
| the same, hard light | 72.1 / 67.9 % | 98.6 / 97.2 % | 12.47 / 9.71 % | 10.82 / 9.84 % |
| Exam lettered like print, pencil | 17.4 / 24.7 % | 41.1 / 36.9 % | 0.01 / 0.03 % | 0.01 / 0.03 % |
| Exam lettered like print, black pen | 19.1 / 16.4 % | 28.1 / 26.4 % | 0.01 / 0.03 % | 0.01 / 0.03 % |
| the same, hard light: pencil | 28.5 / 24.7 % | 41.8 / 36.8 % | 1.64 / 3.87 % | 1.61 / 3.07 % |
| the same, hard light: black pen | 21.6 / 18.5 % | 31.6 / 28.0 % | 1.64 / 3.87 % | 1.61 / 3.07 % |
| Notebook, black pen | 0 / 0 % | 100 / 100 % | 0.00 / 0.00 % | 0.00 / 0.00 % |
| Contract, blue signature | 97.8 / 98.5 % | 96.5 / 96.9 % | 0.28 / 0.40 % | 0.29 / 0.37 % |
| Invoice in brown, blue pen | 93.4 / 93.6 % | 98.5 / 91.6 % | 0.00 / 0.04 % | 0.00 / 0.01 % |
| the same, hard light | 72.5 / 81.1 % | 98.8 / 93.4 % | 14.18 / 14.38 % | 14.70 / 14.65 % |
| Customs forms | – | – | 0.00 / 0.01 % | 0.00 / 0.03 % |
| the same, hard light | – | – | 11.77 / 4.80 % | 10.91 / 4.34 % |
| Receipt | – | – | 0.00 / 0.02 % | 0.00 / 0.01 % |
| Gray letter | – | – | 0.00 / 0.00 % | 0.00 / 0.00 % |
| the same, hard light | – | – | 5.05 / 5.63 % | 5.05 / 5.63 % |

On 48 forms filled in by real people (NIST Special Database 19) 99 % of the writing is found and 0.04 % of the print
taken for writing; on 150 drawn pages in held-out fonts and hands 94 % and 0.33 %; on 120 photographed papers of Chinese
schools, through the whole app, 99 % and 0.5 %. More in [`train/handwriting`](train/handwriting).

**8 bits for NERVE.** `clearGraph` rounds the weights when the network is opened and works with
bytes in between. On a processor like that of a phone (no matrix unit) this takes 3.5 s per
megapixel instead of 11.1 with four threads of the Mac, and the picture is the same to the eye:
40 to 48 dB from the exact one (15 photos). How large the values get was measured once
([`bench/ranges.py`](bench/ranges.py)).

**Against other ways to enlarge** (4 photos, each made worse on purpose in three ways and compared
with the original; PSNR in dB, more is closer):

| | grainy and squeezed | soft |
|---|---|---|
| Cubic | 27.1 | |
| The app without a network | 27.6 | 28.1 |
| NERVE | **28.3** | **28.5** |
| Real-ESRGAN x4v3 | 27.9 | |

Real-ESRGAN makes skin look painted. For photos from the web that are already sharp the network is
no closer to the original than cubic enlarging (29.6 against 30.1), only cleaner.

**Portraits.** `node bench/portraits.ts` puts 33 public-domain portraits of NASA on white, blue and
red (`bench/out/portraits-*.jpg`). All 33 faces are found, heads and hair are right on all of them.

## What is weak

- Things that touch the person can stay: a flag at the shoulder (2 of 33 portraits).
- In a group the neighbours' shoulders stay or a head is lost. `rivals` is there to say so.
- Mirrors and glass on a person (a helmet) can get holes.
- On a busy background very thin hair can keep a trace of colour.
- `upscale` guesses: letters of a few pixels become shapes that look like letters. Not for documents.
  Skin loses its grain.
- Handwriting that is as even as a typeface stays, or half of it does: block letters in bold black, some single
  neat numbers, dashed lines drawn along a ruler. That is on purpose, lost print is worse than a trace of a pen.
  On the Chinese worksheet of the bench a sum and a sentence in neat pencil stay that the rules alone take.
- Print that a black pen covers goes with it where nothing of it shows: the bracket under a thick tick, a small
  sign between two answers. Printed lines are drawn on, letters are not.
- Slanted typewriter faces, small line drawings and signs standing alone near writing are the print most often
  taken for a pen.
- In glare and hard shadow print is lost to the light, not to the network (up to 15 % of a page in the bench's
  hard scenes, with or without it).

## Tests

`pnpm --filter @freedomscan/vision test`. Only the comparison with the downloaded NERVE needs `models/`;
it is skipped without it.
