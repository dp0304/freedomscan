# Rust

`imaging` is everything between a photo and a finished scan a second time: finding the page, straightening it, fingers, the
table beside it, bends, the light on it, repairs, all looks, handwriting. Compiled to WebAssembly it is one file,
`packages/imaging/src/native/imaging.wasm`, and the web app, Android and iPhone all load that one. It takes about a third of
the time of the TypeScript.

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
| `grain`, `showthrough` | repairs: the grain of dark photos, print from the back |
| `moire`, `waves`, `screen`, `keeptints`, `demoire` | the pattern of a photographed screen: found, and taken off |
| `filters`, `looks`, `look`, `ink`, `colour` | the looks: tone curves with sharpening and colour, or a threshold; `auto` |
| `divide`, `curves`, `chroma`, `rows` | the page divided by its paper, tones, colour |
| `handwriting` | what somebody wrote on it, seals and letterheads that look like it, the paper under it |
| `carbon`, `ruled` | carbon copies, notes on ruled paper |
| `photohd`, `dct`, `upscale`, `sharpen` | old photos and scans: blocks and noise off, twice the size |
| `plane`, `channel`, `morph`, `components`, `pullpush`, `fourier`, `num`, `image` | tools |

Each has a counterpart in `packages/imaging/src`, mostly with the same name.

## Rules

- The same numbers as JavaScript: `f64`, `f32` only where the TypeScript keeps a `Float32Array`; `num::round` for
  `Math.round`; `exp`, `log`, `pow` from the `libm` crate, never from the system.
- A picture that is given is never changed. No threads, no clock, no chance.
- What cannot happen may panic: the caller starts over with a fresh instance.

## Still only in TypeScript

- What is decided: which repairs a page needs and in which order (`autoFix`), what a look falls back to, options.
- What runs once by hand or on few pages: round corners of cards, the lines of a passport, watermarks, the eraser, words
  changed in place, traces of editing, counting, ID photos, long screenshots, copies in true size, signatures, brightness and
  contrast set by hand. They use the parts above where they need them.
