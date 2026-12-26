# The reader for eastern digits: how the network is made

`src/scripts/digits-net.ts` holds the weights of the small network that reads numbers in ٠-٩ and ۰-۹ (`src/scripts/digits.ts`).
It is ours: trained from nothing on strips that `draw.mjs` draws in Chrome. No picture of a real paper was used.

An environment and the data **outside the repository** (140 000 strips take 700 MB, drawing them about 25 minutes):

```sh
uv venv --python 3.12 $W/env && uv pip install --python $W/env/bin/python torch numpy
D=packages/ocr/train/digits
node $D/draw.mjs 70000 $W/one 21 all;  node $D/draw.mjs 70000 $W/two 22 all
node $D/draw.mjs 5000 $W/test 23 held look
$W/env/bin/python $D/train.py 22 $W/net.pt $W/one,$W/two $W/test                # 6 minutes on an M4
$W/env/bin/python $D/export.py $W/net.pt packages/ocr/src/scripts/digits-net.ts
```

The one in the package saw 88 000 strips of this `draw.mjs` and 52 000 of an earlier one, which drew fewer words. It has not
been made a second time with these commands alone.

- **Strips** are numbers as papers have them (money with every sign for thousands, days in three calendars, times,
  telephones, long numbers, percent, brackets) in 48 typefaces (23 of macOS, 25 open ones from Google Fonts), 13 to 47 px
  high before they are brought to 32, blurred, tilted, squeezed, unevenly lit, as JPEG, some white on black, with a bit of
  the letter beside them. One in three is no such number: Arabic and Persian words, marks, western numbers, Latin words.
- **The network**: six convolutions, 31 000 weights in 8 bits, one answer for every 4 px, trained with CTC. All letters are
  one sign to it, western digits are signs of their own.
- **How well**: with six typefaces held out (Geeza Pro, Arial, Times New Roman, Vazirmatn, Noto Naskh Arabic, Cairo) it read
  132 of the 134 numbers on the bench's papers, which are set in exactly those, and 130 from a photo; the one in the package
  was trained with all of them: 132 and 132. The two others are telephone numbers whose groups stand the other way round.
