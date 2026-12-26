# Real photos: the scanner outside the simulation (2026-12-24 to 26)

> **中文摘要**：以前所有调校都只用模拟照片。这次拿 1127 张公开的真实手机照片（小票、文件、皱褶的纸、证件）对照正确答案测量，另有 548 张没有纸的桌面。
>
> - **找边**：四角误差在对角线 5 % 以内的比例，小票 44 → **82 %**，文件 59 → **92 %**，皱纸 51 → **83 %**，证件 71 → **81 %**。
> - **找错却不问**（最糟的情况）：小票 26 → **1 %**，文件 13 → **1 %**，皱纸 14 → **4 %**，证件 6 → **2 %**。
> - 小票和文件被当成“照片”而不美化：11 → **2** 张（共 379 张）。手机挡光留下的硬边黑影现在能去掉。
> - “照片模糊”的提示在真实照片上太早出现：文件页 35 → **4 %**，小票 59 → **28 %**。
> - 纸翘起来或撕破时，边上会露出桌面：现在补成纸的颜色（319 张里有 211 张用得上），印在边上的字、色带、框线不动。
> - 身份证、护照现在当照片处理，人像自然：241 张真实证件照片里认出 206 张。
> - **傍晚拍的、有硬影子的、盖了章的（25 日）**：该白的地方没变白的面积，小票平均 1.6 → **1.1 %**，皱纸 3.6 → **2.2 %**，文件 8.9 → **7.8 %**
>   （含图片和色块）；光线暗时的杂点最多减到五分之一；模拟的六种硬影子，变白的从 1 种增加到 5 种。
> - **翻拍屏幕（62 张）**：文字够黑、颜色正确的从 47 张增加到 **61 张**；纸面看得出颜色的面积平均 16.7 → **4.0 %**（以前约十张发绿）。
> - **带颜色的硬影子（26 日凌晨）**：窗边偏蓝、灯下偏暖的影子以前会留下一大块深色，现在能去掉（24 张模拟小票全部变白，以前 19 张）；印在纸上的色块、表头不动。只在模拟页面上试过。
> - 还弱的：一叠白纸最上面那张、只拍到一部分的证件、不碰纸边或边缘很锐利的硬影子、极暗处的杂点、褪色的小票、屏幕反光下的字。
> - 模拟场景里，App 存下来的页面没有变差，反光的屏幕那张由“差”变成“弱”。照片只用来测量和调权重，不放进仓库。没有在真机上测过。

Everything in the scanner was tuned on simulated photos ([scan-bench.md](scan-bench.md)). This page says how it does on
photos that people took with phones, what went wrong there, what was repaired, and what is still weak.

## The photos

Openly available sets with the true outline of the page. They were used for measuring and for fitting the weights of the
page finder; no picture is in a repository and no network was trained on them.

| set | photos | licence | what it shows |
|---|---:|---|---|
| [CORD v2](https://huggingface.co/datasets/naver-clova-ix/cord-v2) | 199 | CC BY 4.0 | shop receipts, held in the hand or lying, with their true text; names and addresses are smeared by the makers |
| [Real5-OmniDocBench](https://huggingface.co/datasets/PaddlePaddle/Real5-OmniDocBench) | 180 | Apache-2.0 | some 60 printed pages, each bent, under a hard lamp, and from the side; 8 to 16 MP |
| [WildDoc](https://huggingface.co/datasets/ByteDance/WildDoc) | 96 | card says academic use | crumpled and folded sheets. **Never used for fitting, only for testing** |
| [MIDV-500](https://arxiv.org/abs/1807.05786) | 300 | CC BY-SA 2.5 | 50 identity papers (specimens) on tables, keyboards, in the hand, among clutter, partly out of the picture; video frames |
| MIDV-2019 | 52 | licence file not read | the same papers strongly tilted and in poor light |
| [SmartDoc 2015, 1](https://github.com/jchazalon/smartdoc15-ch1-dataset) | 300 | CC BY 4.0 | sheets on five tables, video frames; one table is a stack of white sheets |
| pictures with no page | 548 | as above | the largest strip beside the page, cut out of the photos above |
| Wikimedia Commons | 27 | CC0, public domain, CC BY(-SA) | photographs, which must not be bleached like paper |

The corners of CORD, Real5 and WildDoc were read off by eye (right to about 1–1.5 % of the diagonal), those of MIDV and
SmartDoc come with the sets. A third of every set was kept out of the fitting, WildDoc altogether.

## Finding the page

A photo that has been taken or chosen (`detectDocument(img, { whole: true })`), from the same reduced copy the app uses.
"Within" is the worst corner, in per cent of the page's diagonal. **Wrong and unasked** is the case that hurts: more than
5 % off, and the app does not open the corner editor.

| set | within 1 / 2 / 5 % before | now | wrong and unasked before | now | asks before | now |
|---|---:|---:|---:|---:|---:|---:|
| receipts (CORD) | 22 / 34 / 44 | **33 / 62 / 82** | 26 % ¹ | **1 %** | 35 % ¹ | 40 % |
| documents (Real5) | 53 / 53 / 59 | **59 / 76 / 92** | 13 % | **1 %** | 53 % | 28 % |
| crumpled sheets (WildDoc) | 24 / 27 / 51 | **27 / 56 / 83** | 14 % | **4 %** | 51 % | 29 % |
| identity papers (MIDV-500) | 58 / 65 / 71 | **63 / 71 / 81** | 6 % | **2 %** | 37 % | 33 % |
| tilted, dark (MIDV-2019) | 73 / 77 / 83 | **75 / 83 / 90** | 0 | 2 % (1 of 52) | 19 % | 17 % |
| sheets on tables (SmartDoc) | 71 / 77 / 79 | 71 / 79 / 80 | 4 % | **0.3 %** | 18 % | 21 % |
| simulated scenes (45) | 87 / 93 / 93 | 84 / 93 / 93 | 4 % (2 passports) | the same 2 | 9 % | 4 % |
| pictures with no page (548) | – | – | 4 % cut | **1 %** cut | | |

¹ With the rule receipts had in the phone app: only the sides had to be clear. It is gone; receipts are now "sure" like everything else.

The third that was kept aside (68 receipts, 36 documents, 96 + 16 identity papers, 60 sheets) against the two thirds the
weights were fitted on, within 5 %: receipts 81 | 83, documents 94 | 92, MIDV-500 81 | 81, MIDV-2019 81 | 94, SmartDoc
78 | 80. Wrong and unasked: 5 of 276 | 7 of 755. WildDoc, which nothing was fitted on, gained as much as the others.

The simulated bench as a whole is where it was before all of this: 26 pass, 13 weak, 10 fail, and no scene changed its grade.

**What the live picture says.** On the phone the outline shown by the camera is at hand as well. It used to win over the photo's
own answer from confidence 0.6 on: wrong and unasked 5 % of the receipts. Now a photo that is sure of itself wins, and the live
outline only fills in from 0.7 on: 1.5 %.

### What was wrong

The old finder joins straight edges. Real paper curls, lies half in the shadow of the hand that takes the picture, runs out of the
picture, and a table has grain. For a photo that has been taken there are now a second look at the areas of even tone, corners set
where the *ends* of bowed sides meet, and 26 plain measures of every outline that are weighed against each other
(`packages/imaging/src/internal/judge.ts`; [README](../../packages/imaging/README.md)). The weights were fitted on 755 of the photos
and the 45 simulated scenes, "how sure" also on 394 pictures with no page. Calls without `whole` are unchanged; the live finder has its own C++ (see below).
It costs 60 instead of 20 ms on a Mac for a 1920 × 1080 picture and 80 instead of 30 ms for one of 8 MP.

## What happens to the page then

The phone's whole chain, with the true outline handed over, before → now (share of the photos):

| | receipts (199) | documents (180) | crumpled sheets (96) |
|---|---:|---:|---:|
| taken for a photograph (grey paper and shade then stay) | 3 % → **0** | 2 % → **0.6 %** (1) | 6 % → **1 %** (1) |
| shadows removed | 96 → 99 % | 92 → 98 % | 78 → 83 % |
| uneven light | 63 → 65 % | 28 → 27 % | 27 → 29 % |
| colour cast | 36 → 35 % | 15 → 14 % | 8 → 7 % |
| made crisper | 65 → 64 % | 34 → 33 % | 51 → 56 % |
| print from the back removed ² | 36 → 35 % | 2 → 1 % | 15 → 17 % |
| bent page straightened | 12 → 12 % | 19 → 19 % (mostly the bent ones) | 34 → 35 % |
| fingers painted over | 8 → 8 % (all 16 are fingers) | 2 → 0 % (there are none) | 5 → 10 % (there are none, see below) |
| note "blurry" | 59 → **28 %** | 35 → **4 %** | 57 → **16 %** |
| note "glare" | 3 → 3 % | 11 → 12 % (all but one under the hard lamp) | 6 → 7 % |

² On receipts mostly the smeared names and addresses of this set, which look like print from the back. Not what a user's receipt does.

- **Receipts and documents taken for photographs** (11 of 379 → 2; under the hard lamp 1 in 12): mottled paper in poor light has no even
  spots, like a photograph. Rows of print now vouch for a page. The 27 photographs from Wikimedia are judged as before.
- **A hard shadow** (the phone over the page) stayed as a dark block, because its edge looks like the edge of a printed grey box. It
  is told from one now: it comes in from the rim, has the hue of the paper, and black print is darker in it. It fired on 8 of 199
  receipts, 6 of 180 documents and 1 of 96 crumpled sheets; all of them look better or the same, none worse.
- **"The photo is blurry"** came on every third page, most of them crisp: the limit (edge spread 0.56 px at 1600 px) was where the
  simulated photos differ. Real phone photos lie between 0.44 and 0.65 and are crisp to the eye; receipts are read as well at 0.65 as at 0.45 and
  worse from 0.7 on. That is the limit now, also for smears in one direction, which curled paper imitates. The price: eleven of the
  45 simulated photos, those with a slightly shaky hand, no longer get the note (three do).

## The table beside the page (2026-12-25)

The best outline still has four straight sides, and paper that curls or is torn has not: wedges of the table stay along the
sides, dark on a white scan. They are covered with the paper beside them now (`pageEdges`, `coverEdges`):

| | pages | something covered |
|---|---:|---:|
| crumpled sheets (WildDoc) | 99 | 82 |
| receipts (CORD) | 96 | 74 |
| documents (Real5) | 124 | 55 |
| simulated and drawn, bent | 50 | 12 |

The danger is print at the very edge: a coloured band, a frame, a picture that runs off the page. So the photo outside the
outline is asked first, and only what looks like it is covered. Every page of the last round of changes with a new or a larger covered
place was looked at (29): only table. 61 covered pages were read before and after with the app's own recognizer: no line was lost.

Left as they are: wedges deeper than a tenth of the shorter side, a table as light as the paper, and open books, which are trimmed
in their own way.

## Poor light, stamps and screens (2026-12-25, later that day)

The same photos went through the app's own steps once more, this time to see what still makes a finished page look bad: grey or
coloured paper, specks, pale print. "Before" is the morning of the 25th.

![Six hard shadows on a made-up receipt: the photo, the page before, the page now](img/2026-12-25-hard-shadows.jpg)

**Paper that did not come out white**, as a share of the page. Print is left out; pictures and coloured boxes are not, which is why
the printed documents never reach zero:

| | pages | on average | on more than a tenth of the page |
|---|---:|---:|---:|
| receipts (CORD) | 199 | 1.6 → **1.1 %** | 3 → 1 |
| documents (Real5) | 180 | 8.9 → **7.8 %** (every second one below 1.5 → 1.2 %) | 48 → 43 |
| … those under one hard lamp | 56 | | 24 → 20; really dark 18 → 13 |
| crumpled sheets (WildDoc) | 96 | 3.6 → **2.2 %** | 7 → 6 |

- **Evening photos.** In a weak light the camera adds grain. Nobody sees it in the photo, but where the paper is made white it turns
  into specks. It is measured on the blank paper and cleaned first; a page with little of it stays as it is, to the pixel. Of 194
  pages in all kinds of light 78 were cleaned. Specks per million pixels, median:

  | how strong the grain would be on white paper, in levels of 255 | below 3 | 4–5 | 5–7 | 7–10 | above 10 |
  |---|---:|---:|---:|---:|---:|
  | before | the same | 912 | 2,416 | 4,323 | 10,624 |
  | now | the same | **573** | **964** | **862** | **4,845** |

- **Hard shadows** (the phone over the page, in the sun): of the six made-up receipts above one came out white before, now five. The
  sixth shadow touches no edge of the page and could as well be a printed grey box.
- **Hard shadows with a colour of their own** (repaired in the night to the 26th): beside a window a shadow is bluish, under a lamp
  warm, and such a one stayed on the page as a big dark patch. What tells a shadow from print now is its edge. Neither the sun nor a
  lamp is a point, so the edge of a shadow is soft, while a printed area ends as sharply as a letter.

  ![Two made-up pages under a bluish shadow: the photo, the page on 25 December, the page now](img/2026-12-26-coloured-shadows.jpg)

  | made-up pages; there were no real photos to try it on | before | now |
  |---|---:|---:|
  | a receipt under the shadow of a hand and two others, four colours of the light: white | 19 of 24 | **24** |
  | twelve other papers under a bluish or warm shadow: white | 24 of 108 | **81** |
  | the same papers under a grey one: white | **57 of 60** | 52 |
  | drawn pages with coloured areas up to the rim: an area is lost | 18 of 120 | **2** |
  | the same with a blurred shape under the text: lost | **4 of 10** | 8 |

  Nearly all shadows that stay are as sharp as print, as when a hand lies on the page. A printed shape with a blurred edge under running text cannot be
  told from a shadow. Coloured boxes, table heads and pictures in a shadow keep their colour now, but for a smear where its edge
  crosses them, and pale print in it is no longer washed out.
- **Stamps.** In warm light red ink sends back more red than the paper does, and the inside of a stamp came out cyan. The
  paper around coloured ink is now judged without that ink.
- **Cards and slips.** A card keeps the look of a photograph. A till slip has the shape of one often enough, and warm light gives
  it "skin". What tells them apart is the way the lines run, asked in small parts with one vote each: 206 of 241 photos of real cards
  are recognised, and 5 of 445 card-shaped pieces of receipts and documents are taken for one.
- **Reading** (68 receipts, 7,504 characters): the photo itself comes back with 1.84 % wrong characters. The copy the app reads
  went from 2.47 to **1.79 %** (words right 93.1 → 94.9 %), the default look from 7.18 to 6.93 %.

### Photos of a screen

62 photos of pages on a computer screen, from the same set as the documents. A screen brings two patterns along: broad waves of
colour across the paper, and a fine one of its red, green and blue dots.

![A page on a screen, photographed with the bench's camera: the photo, the page before, the page now](img/2026-12-25-screens.jpg)

| | before | now |
|---|---:|---:|
| dark print and the page's own colours in the default look | 47 of 62 | **61** |
| the colours of the pattern stayed | 7 | 1 |
| turned grey, because the pattern was still in it | 8 | **0** |
| visibly coloured paper, average share of the page | 16.7 % | **4.0 %** |
| … every second page below | 7.9 % | **0.6 %** |

- **Broad waves** are found on 21 of the 62 and taken off, brightness and colour. The danger is paper that has such a pattern by
  itself: none of 475 photos of pages, 686 of cards and slips and 66 flat pages of the bench is taken for a screen, but 1 of 42 photo
  prints.
- **A pale green tint** stayed on about ten pages, on some over a third of the paper. The dots of a screen lie side by side; put together,
  the lightest red, green and blue make a white that the paper has nowhere, and measured against it the paper is green. Now white is
  what most of the paper looks like. That alone took the coloured paper from 7.1 to 4.0 % on average; more than a fifth of it is left on
  two pages, a colourful slide and a comic. It is done only where red and blue lie beside each other. Ink is dark in all colours at the
  same place, however fine the pattern: none of 1,161 photos of paper, cards and slips and none of 193 other pages (certificates,
  squared paper, magazine pages, graphics, photo prints) is changed by it.
- **Reading** 20 of them (about 30,000 characters): 0.98 % wrong from the photo, 0.89 % from the copy the app reads, 1.15 % from the
  default look. (Measured before the last step, the one about the green tint.)

## Reading the text

66 receipts that were kept aside, read with the recognizer that comes with the app, against the true text (characters wrong | words right):

| copy | before | now |
|---|---:|---:|
| the flat photo, nothing done to it | 2.9 % \| 93.5 % | 1.9 % \| 94.4 % |
| the copy the app reads | 3.5 % \| 92.7 % | **2.2 % \| 93.9 %** |
| the default look | 7.6 % \| 87.0 % | 6.8 % \| 88.0 % |

The app reads its own copy, not the look, and on real receipts too that is right: the look costs the reader, not the eye, five receipts
in dotted needle print whose dots it separates.

## Still weak

- **Portraits on identity cards** used to turn into hard black-and-white drawings in 7 of 20 cards (the default look treated a card as
  white paper with print on it). Cards and passports are treated like photographs now, and look natural: 206 of 241 photos of real
  ones are recognized (`isIdCard`). The others still get the look of a page, and under warm or hard light a card stays a little yellow or dark.
- **A sheet on a stack of white sheets** (SmartDoc's fifth table): found in 2 % of the photos. The edge between white and white is
  too faint; the app asks.
- **Identity papers partly out of the picture**: 40 % within 5 %; on tables and keyboards 96–100 %.
- **Both simulated passports** are still cut with the whole booklet around them.
- **Asks although right**: 15 % of the receipts, 16 % of the documents (26 % of those from the side, whose corners lie just outside the
  picture).
- **Stripes of shadow across a page in the sun** (a window frame), **a hard shadow that touches no edge of the page or is as sharp as
  print**, and **corners in near darkness** under one hard lamp stay dark: 13 of the 56 pages under the hard lamp still have more than a
  tenth of their area dark where nothing is printed (21 before the 24th, 18 on the morning of the 25th; of the same pages without that
  lamp 6 or 7, those with large pictures).
- **Two pages under the hard lamp were cut to a narrow strip** by the page finder. Whether the app asks there, as it should, has not been
  looked at yet.
- **Almost no light**: specks stay, and the edge of a flashlight's circle leaves a yellowish band. Small print the camera has smeared
  stays smeared.
- **Very pale slips** come out patchy, dark grey printed covers can turn white, and light of one pure colour (a green sign in a bar)
  cannot be taken off.
- **Screens**: where a reflection has washed the print out, strokes stay pale or are missing; the coarse pixels of a laptop from close by
  leave a faint rest, and an extreme pattern stays. A certificate printed all over with broad pale waves could be taken for a screen. Dense pale green squared
  paper could as well, seen through a lens that shifts red against blue; with the automatic fixes on, as they are, that changes nothing.
- **The live finder of the phone** (C++) knows less than the photo and decides less now, since the photo itself is asked. Within 5 % on
  81 % of SmartDoc, 53 % of the receipts, 60 % of WildDoc, 69 % of Real5, 76 % of MIDV-500 and 81 % of MIDV-2019; another outline is on
  show on 11 % (SmartDoc) to 35 % (WildDoc). MIDV-500 was at 50 % (14 % among other things on a desk, now 76 %) until the long edge of a
  card on a busy desk was told from the edges of a striped cloth, which never come alone. On bent pages its straight sides cross beside
  the corners. Corners at the ends of the bent sides were tried: closer (WildDoc 66 %), but they jump from frame to frame.
- **Fingers on crumpled paper**: on 10 of the 96 WildDoc photos the wedge of light wood beside a bent edge is taken for a finger and
  painted over with paper. On the five looked at closely that touched no print and looks better than the wood; the name of the fix is wrong.

## Limits of these numbers

- MIDV-500, MIDV-2019 and SmartDoc are frames of videos, most of the receipts are small pictures. Only Real5 is what a phone of today
  delivers. Nothing here was taken with the app, and nothing was tried on a real phone.
- No set shows open books, white boards, exam papers or forms in several copies. For those there are only the simulated scenes, and an open
  book is therefore kept out of the rule for bowed sides.
- Which fix was right was judged by eye on contact sheets, not measured. The limits for blur and shadows were set while looking at all the
  photos, not only at two thirds of them.
- Text reading was measured on receipts and on 20 photos of a screen, nowhere else.
- The 62 photos of a screen, the receipts and the documents were looked at again and again while the repairs of the 25th were made. There
  is no second set of screens to try them on; what could be checked is that paper which is no screen stays as it was.
- No photo is kept with the code. Whoever wants to repeat a number has to fetch the sets again. The rule for coloured shadows has seen
  made-up pages only.
