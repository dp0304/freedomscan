# Rust

`imaging` is the work on pictures a second time. From a photo to a finished scan: finding the page, straightening it, fingers,
the table beside it, bends, the light on it, repairs, all looks, handwriting. And the tools: the eraser, words changed in
place, watermarks, cards and passports, ID photos, copies in true size, signatures, counting, traces of editing, long
screenshots. Compiled to WebAssembly it is one file, `packages/imaging/src/native/imaging.wasm`, and the web app, Android and
iPhone all load that one. It takes a third to a half of the time of the TypeScript.

**It gives what the TypeScript gives, to the pixel.** So a page looks alike wherever it was made, and where the file cannot
run (browsers before Chrome 91, Firefox 89, Safari 16.4) or something goes wrong in it, the TypeScript goes on and nobody
sees a difference. `packages/imaging/test/native*.test.ts` hold the two together: change one, change the other. (Numbers that
are only reported, such as the strength of a pattern, may differ in their last digit: sine and cosine of the browser do.)

## Build

The built file is in the repository: only who changes the Rust needs [its tools](https://rustup.rs).

```sh
node scripts/native.ts            # builds the file
node scripts/native.ts --check    # is it what the sources give?
cd crates && cargo clippy && cargo fmt
```

## What is where (`imaging/src`)

| | |
|---|---|
| `abi` | the way in from outside: C functions; `packages/imaging/src/native/index.ts` is the other side |
| `detect`, `geometry`, `quality` | the page in a photo, and what the photo should be taken again for |
| `warp`, `resample` | straightening, other sizes |
| `fingers`, `uncover`, `pageedges`, `flatten`, `dewarp`, `book` | the sheet itself: who holds it, the table beside it, how it bends, the fold of a book |
| `paper`, `shadow`, `tints`, `photograph`, `screen_white`, `background` | where a page is paper, and the light on it |
| `fills`, `tinted`, `bars`, `rules`, `sparse` | printed areas, bars and lines of tables, the page on a small grid |
| `fixes`, `page` | which repairs a page needs, and in which order (`autoFix`); what all of them share about a page |
| `grain`, `showthrough`, `specks` | repairs: the grain of dark photos, print from the back, dust |
| `moire`, `waves`, `screen`, `keeptints`, `demoire` | the pattern of a photographed screen: found, and taken off |
| `filters`, `looks`, `look`, `ink`, `colour` | the looks: tone curves with sharpening and colour, or a threshold; `auto` |
| `divide`, `curves`, `chroma`, `rows` | the page divided by its paper, tones, colour |
| `handwriting` | what somebody wrote on it, seals and letterheads that look like it, the paper under it |
| `carbon`, `ruled` | carbon copies, notes on ruled paper |
| `photohd`, `dct`, `upscale`, `sharpen` | old photos and scans: blocks and noise off, twice the size |
| `erase`, `sheet`, `inpaint`, `patchfill`, `brush` | what is taken off by hand, and what comes in its place |
| `textstyle`, `watermark` | words that are changed in place, marks across a page |
| `cards`, `cardcorners`, `mrz`, `passport` | sides and round corners of cards, the lines a machine reads, the page of a passport |
| `idphoto`, `printing`, `signature` | the person before the wall, sheets of photos and copies in true size, signatures without their paper |
| `count`, `tamper`, `stitch` | how many of a thing there are, traces of editing, photos joined to a long one |
| `adjust`, `hash` | light and contrast set by hand, a short number that is alike for alike pictures |
| `plane`, `channel`, `morph`, `components`, `pullpush`, `fourier`, `num`, `trig`, `sort`, `image` | the ground they stand on |

Each has a counterpart in `packages/imaging/src`, mostly with the same name.

## Rules

- The same numbers as JavaScript: `f64`, `f32` only where the TypeScript keeps a `Float32Array`; `num::round` for
  `Math.round`; `exp`, `log`, `atan2` from the `libm` crate, never from the system. Sine, cosine, tangent and powers of the
  browser are not those of the crate in the last digit: where that can decide anything both sides use `trig`, or multiply.
- `sort` for everything that is sorted: the library's own sort brings a copy of itself for every type, 400 KB in the end.
- A picture that is given is never changed. No threads, no clock, no chance.
- What cannot happen may panic: the caller starts over with a fresh instance.

## Only in TypeScript

- What is no work on pixels: options and what they are when left out, the arithmetic of sheets and layouts, which hints and
  warnings there are, what a file says about itself, deciding when the camera may take the photo by itself.
- What comes from outside: networks that find faces, people or handwriting, and the drawing of letters.
- What copies pixels and nothing else, such as cutting a part out: bringing them in and out takes longer than the work.
