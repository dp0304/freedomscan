# @freedomscan/translate

Translation on the device. No account, no key, no server: small networks by Mozilla (Firefox Translations), run
by our own WebAssembly kernels, and a layer of rules around them that keeps numbers, dates, sums, codes and names
as they are on the paper.

English ⇄ Chinese (Taiwan and mainland), Japanese, Korean, Spanish, French, German, Italian, Portuguese. Pairs
without English go through English. No DOM, Node or React Native in `src/`; it needs WebAssembly with SIMD
(Chrome 91, Safari 16.4).

```ts
import { bytesOf, createTranslator, filesOf, languageOf, Model, route, taiwanese, mainland, tongueOf } from "@freedomscan/translate";

// What a pair of languages takes: [] between the two Chinese scripts, null when there is no way.
route("ja", "zh-Hant");                    // ["ja-en", "en-zh"]
bytesOf("en-zh");                          // 33455052, the size of the download
filesOf("en-zh");                          // [{ name: "network", url, bytes, sha256, size }, …]

// A model from its files, still packed as they were downloaded.
const model = await Model.load({ network: { data, size }, source: { data, size }, target: { data, size } }, false);
//                                                         `true` when it writes a language with Latin letters ┘

const t = createTranslator(async (pack) => models[pack] ?? null);
const said = await t.translate(
  [{ id: "a", text: "The rent is $1,850.00, due on 5 May 2026." }],
  { to: "zh-Hant", from: "en", signal, onProgress: (share) => {}, onPart: (block) => {} },
);                                         // [{ id: "a", text: "租金為$1,850.00，預計於2026年5月5日到期。" }]
// `skipped: true`: nothing could be said without changing a number; `text` is the original.
// `likely` instead of `from`: what the page seems to be in. Blocks in another language are still taken for what they are.
// `around`: the text of the whole paper, when it is translated page by page. Only the last one may say what 元 is.

tongueOf(blocks);                          // "zh-Hant": what most of a paper is in, for `route` and `likely`
languageOf("本日はご利用いただき");          // "ja"
taiwanese("请打印文件");                     // "請列印檔案"
mainland("請列印檔案");                      // "请打印文件"
```

`@freedomscan/translate/models` has only the list of packs, for code that must stay small (the phone app's own bundle).

## What happens to a line

1. `text/clean.ts` joins lines that were broken for the paper, reads "$1,85o.oo" as $1,850.00 (old-style figures
   come out of text recognition like that), and calms down CAPITALS.
2. `text/phrases.ts`: labels, signs and set sentences are looked up (some 635 rows, English, both kinds of Chinese,
   Japanese; `text/words.ts` has what stands on invoices, bank statements, leave forms, letters and signs in the six
   other languages, 175 rows). A network needs a sentence to know what 尾款 or "Push" means. Labels that are set
   wide (名　称) are read as one word. What can be ticked (□事假 ☑特休) and what stands between dots (A · B · C) is
   translated piece by piece.
3. `text/protect.ts`: web and mail addresses, codes, accounts, card and phone numbers, street addresses, firms and
   names are taken out. The network sees "X1", which it carries over reliably.
   `text/names.ts` finds persons: networks write them as they sound (Whitmore → 惠特莫爾) or guess (Takeshi Yamamoto →
   山本武石), and nobody finds them on the paper any more. It asks the network's own vocabulary: words are one piece
   without a capital, names are not. Behind "Name:" everything is a name. From Chinese and Japanese both are given:
   "Name: Wang Xiaoming (王小明)". Lines that are printed in both languages (姓/Surname) and the foot of a passport stay.
4. `text/numbers.ts` writes numerals as digits (貳萬捌仟元, twenty-four (24), 民國115年, 9時から), because digits can be
   compared. On a paper from Taiwan 115年3月9日 and 115/03/09 are the year 2026. `text/dates.ts` reads the dates of
   nine languages: 14/03/2026 is the 14th of March, 03/04/2026 can be two days and stays as it is printed.
   Lines that are only a value are written by rule, without the network: ¥85.99 (八十五元九角九分), 200 × 100 cm, 3個月.
   So are the numbers of clauses and months without a day: a network made Article XI of 第十二條 and "11 months" of 11月分,
   which is November. A set phrase with its month (11月分電費) is "Electricity bill, November".
5. The network translates. `text/guard.ts` sits next to it: a digit can only be written when it goes on with a
   number that stands in the sentence.
6. `text/facts.ts` compares: every sum with its currency, every measure, date, time of the day and number has to be
   there, and none too many. Currencies, units and a.m./p.m. are put right on the spot. If something is missing, the
   sentence is translated again with all of these taken out, then clause by clause. If that fails it stays as it is
   printed.
   `text/denial.ts` does the same for "do not": what the paper forbids has to stay forbidden.
7. `text/clean.ts` sets the marks of the language, `chinese/` the words of the mainland.

## Models

Networks and vocabularies: Mozilla, [Firefox Translations](https://github.com/mozilla/translations), **MPL-2.0**
("The model files are distributed under the MPL 2.0 license"). They are not in the repository. `src/packs.ts` has the
address, the size and the SHA-256 of every file; `scripts/packs.ts` writes it from Mozilla's public list.

| Pack | Download | Unpacked | COMET-22 (Mozilla, flores200+) |
|---|---|---|---|
| en-zh / zh-en | 33.5 / 32.8 MB | 45 MB | .870 / .860 |
| en-ja / ja-en | 33.1 / 32.6 MB | 45 MB | .900 / .862 |
| en-ko / ko-en | 34.1 / 32.1 MB | 45 MB | .871 / .864 |
| en-es / es-en | 22.4 / 23.2 MB | 32 MB | .854 / .857 |
| en-fr / fr-en | 22.9 / 23.1 MB | 32 MB | .865 / .886 |
| en-de / de-en | 22.8 / 22.0 MB | 32 MB | .867 / .881 |
| en-it / it-en | 23.9 / 23.2 MB | 32 MB | .866 / .869 |
| en-pt / pt-en | 23.3 / 22.4 MB | 32 MB | .889 / .887 |

`en-zh` is Mozilla's network for Traditional Chinese; Simplified is made from it. `zh-en` is the one for Simplified;
Traditional is converted before. One pack per direction instead of two costs nothing (chrF, networks alone, 57 lines):

| | own network | converted |
|---|---|---|
| en → Traditional | **42.4** | 35.6 (from the Simplified one) |
| en → Simplified | 41.1 | **42.9** (from the Traditional one) |
| Traditional → en | 59.7 | 59.5 (into the Simplified one) |

Chinese scripts and words: [OpenCC](https://github.com/BYVoid/OpenCC) 1.4.2 dictionaries, Apache-2.0, packed into
`src/chinese/data.ts` by `scripts/opencc.ts`; about 90 words of our own on top. Unpacking: fzstd, MIT.

## What was measured

Mac (M-series, Node 24); `bench/run.ts`, chrF against one translation written by hand:

| | 24 unseen lines | networks alone | 57 lines the rules were written with |
|---|---|---|---|
| en → zh-Hant | 33.7 | 33.4 | 61.5 |
| zh-Hant → en | 58.3 | 58.0 | 72.2 |
| en → zh-Hans | 38.3 | 38.0 | 54.6 |
| zh-Hans → en | 61.9 | 60.9 | 65.5 |
| en → ja | 46.2 | 45.5 | 60.8 |
| ja → en | 65.6 | 65.5 | 70.0 |
| ja → zh-Hant | 31.5 | 31.9 | 55.4 |
| zh-Hant → ja | 39.1 | 41.1 | 61.4 |

So the rules don't make unseen sentences more fluent; they make them safe. The "unseen" lines were written after the
rules. Reading the results showed five mistakes, which were repaired afterwards: 佐 (served with) on a menu, 第3月台 taken for three months, "twenty
minutes" not taken for 20, "miss a dose" turned into a vaccine, and a "must not" that became "need not" in Japanese.
The last one led to `text/denial.ts`; of 78 other prohibitions in six directions none was lost.

`bench/numbers.mjs`, random values in fixed sentences, searched for without the package's own checks:

| | sentences with a changed or lost value | networks alone |
|---|---|---|
| en ⇄ zh (both scripts) | 0 of 4,480 | 8–9 % |
| ja ⇄ en, ja ⇄ zh-Hant | 0 of 3,060 | 9–14 % |

(Once more with the present rules, which also know dates, sizes and sums in words: 0 of 1,712 sentences with 3,912
values in the eight directions.) A few are reported and are right: "下午3:30至7:30" as "3:30 p.m. to 7:30 p.m.", "raised to B
from A". No sentence was left in the original. These are 28 sentence patterns, not every paper there is.

Names, 40 in 8 kinds of line (alone, in capitals, in sentences, behind "Name:"), English → Traditional Chinese and
Japanese: 59 and 35 of 320 were changed before there was `text/names.ts`. With 40 new names afterwards: 4 and 2, all of
them lines in capitals whose family name is a word ("JUDITH CRANE"). The Chinese ones have been repaired since.

Speed and memory against the original engine (Bergamot, the WebAssembly build of Marian), 57 lines: 0.6 s instead of
2.2–2.7 s, 45 MB per network instead of 342 MB. A larger network of Mozilla ("base") and beam search made no
difference that was worth their size and time.

## Limits

- Long sentences with several clauses come out stiff, dish names can be wrong, and pairs without English lose more.
- Formal Chinese of laws and old-fashioned letters is understood in parts.
- A family name alone in a sentence, without Mr. or Ms., can still be written as it sounds, above all in Japanese and
  Korean. Names of hospitals, schools and shops are translated.
- Two values of one kind can change places in a sentence without being noticed ("from A to B").
- Simplified output is made from Taiwanese wording; what neither OpenCC nor our list knows stays Taiwanese. There is
  no Hong Kong wording.

## Work on it

```sh
node scripts/fetch-models.ts en-zh zh-en     # into models/, checked by hash; without names: these two
node scripts/packs.ts                        # newest networks of Mozilla → src/packs.ts
node scripts/kernels.mjs                     # WebAssembly text → src/nmt/kernels.ts
node scripts/opencc.ts                       # dictionaries → src/chinese/data.ts
pnpm test                                    # the last test needs models/en-zh and models/zh-en
node bench/run.ts show en zh-Hant            # quality, with every sentence
node bench/numbers.mjs zh-Hant en 40         # numbers
```
