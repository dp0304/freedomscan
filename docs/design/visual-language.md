# Visual language: "Green Room"

This refines §12 of the product design (`docs/product/自由掃描-完整產品設計.md`). The tokens live in
`packages/ui/src/tokens.ts` and `tokens.css`, the brand mark in `packages/ui/src/brand.ts` and `brand/*.svg`,
and the illustrations in `packages/ui/art`.
Every client (web, portal, tools site, iOS, Android) uses them. If this document and §12 disagree, follow this document.

## What went wrong before

**v1 looked cheap.** It was a generic admin template: white everywhere, a grey line around every box, documents as tiny blank
rectangles, and no brand anywhere.

**The first "Quiet Paper" was tidy but had no life.** It repaired the surfaces and still did not convince:

- Everything was one blue. Forty tools looked the same: a grey glyph on a pale blue tile.
- The toolbox read like a settings page. Words had to explain what a picture shows at a glance.
- The screens where people spend their time (camera, review, editor) were plain black with system headers and system dialogs.
- Dark mode was an inverted light mode.

v2 kept the calm base and added three things: **colour for things, pictures of the result, and screens that belong together.**

**v2 was still cold.** Blue on grey-white is what every office app looks like. "Green Room" (2027-01) keeps the layouts, the words and the drawings
of v2 and changes what they are made of: a green ground with a gradient (pale sage in light mode, deep forest in dark mode), white cards on it, lime with black words for what can be pressed,
forest green for the few things that count, hatched lines where a bar is still empty, and large light titles.

## Principles

1. **Paper is the hero.** The phone apps stand on a green ground, never on white, so white paper is the brightest thing on every screen.
   Documents are white paper with a real paper shadow. Thumbnails never turn dark in dark mode.
2. **Show the result.** A tool is introduced by a picture of what comes out: the exam without the pencil, the ID card on one A4 page,
   the table in Excel. A person who cannot read the label should still guess the tool.
3. **Lime is for pressing, forest is for what counts.** `accent`, always with black on it, marks the one main action and a switch that is on.
   In light mode the chosen one (`chosen`), the bars at the bottom and the block with the number that counts are forest green: few, dark and easy to find on a pale screen.
   Orange (`badge`) is only for counters that want a look. The nine **hues** give tools, folders and file kinds a face; they are shades of a garden,
   none of them red or orange, and they never mean a state.
4. **Every ground has its ink.** What stands on the canvas, on a card and on a dark bar is the same role in another colour. A component never picks the ink itself (see Grounds).
5. **Colour lifts, not shadow.** A white card on green needs no outline and next to no shadow. Real shadows are for what floats: sheets, toasts, the scan button.
6. **Calm type, generous space.** Use a few clear sizes, large light titles, and the secondary tone for the hierarchy.
7. **Our own frame, native behaviour.** Top bars, docks, sheets and dialogs are drawn by the app, so every screen has the same proportions.
   Gestures, haptics, back, text scaling, screen readers and the keyboard stay the platform's.
8. **Dark is designed, not derived.** Every screen is checked in both modes before it ships. The camera and the editors are always dark.
9. **Motion has a cause.** A sheet comes from the bottom because it returns there; a page flies into the counter because it was taken.
   With reduced motion, use fades only.
10. **Finish matters.** Nothing truncates awkwardly, nothing overlaps, nothing leads nowhere. Copy is fully localised, and counts agree with lists.

## Colour

Use semantic roles only (`semantic.light|dark.*` in TS, `--fs-*` in CSS). Never put raw hex in components.

| Role | Light | Dark | Use |
|---|---|---|---|
| `accent` / `onAccent` | #B2EE57 / #10180D | same | Filled buttons, switches. **Words on it are always `onAccent`**, never white |
| `accentPressed` | #8FD63C | same | Pressed fill, the deep end of the brand gradient |
| `chosen` / `onChosen` (apps) | #24401A / #EAFAD0 | #B2EE57 / #10180D | The chosen chip, part of a segmented control, day, tick |
| `badge` / `onBadge` | #CC3D12 / #FFFEFC | same | Counters that want a look. Nothing else is this orange |
| `inverse` / `onInverse` | #16260F / #FFF | #F2F8EE / #121A10 | Toasts, tooltips, the block with the number that counts |
| `bg` | #DDE8D6 | #131D11 | The pale ground of the web apps. The phone apps paint `canvas` instead |
| `bgSecondary` | #EAF1E6 | #304230 | Sunken inside a card: wells, tracks, quiet buttons, skeletons |
| `surface` | #FFFFFF | #243423 | Cards, list groups, panels of tools |
| `elevated` | #FFFFFF | #2D3F2B | Menus, popovers, dialogs, sheets |
| `border` | #DFE7DA | #304030 | Hairline separators |
| `borderStrong` | #C6D2BF | #43553F | Dividers that must read |
| `borderControl` | #717D6B | #7C9274 | Outlines of fields, boxes and radios (3:1, WCAG 1.4.11) |
| `text` | #121A10 | #F2F8EE | Primary text (17.8 : 1 on white) |
| `textSecondary` | #3E4B39 | #C0CEB9 | Supporting text |
| `textTertiary` | #53614D | #B4C4AD | Metadata, timestamps, placeholders (≥ 4.5 : 1 on every surface) |
| `textDisabled` | #93A18B | #66775F | Disabled only; never meaningful text |
| `primary` | #2F6112 | #B9F25A | **Words, glyphs and rings**: links, the glyph in use, the ring of the chosen one. Not a fill |
| `primarySubtle` / `primaryText` | #E9FAD0 / #2B5912 | #2A3D19 / #CFF791 | The chosen row, a quiet button on a card, a hint |
| `success` / `successBg` | #1D6929 / #E0F6DC | #7FDD8E / #18351D | Saved, synced, done |
| `warning` / `warningBg` | #854706 / #FFF0D2 | #FFC46B / #3A2C12 | Needs attention, expiring |
| `danger` / `dangerBg` | #B8330E / #FFE0D4 (salmon) | #FF9F80 / #43200F | Errors, destructive actions |
| `overlay` | rgba(12,18,10,.55) | rgba(0,0,0,.62) | Modal scrim |
| `paper` | #FFFFFF | #FFFFFF | Document paper, always white |

### Grounds

The phone apps have three grounds, and each has its own set of inks: `canvas`, `forest` and `semantic` in `tokens.ts`.

| | Light mode | Dark mode |
|---|---|---|
| **Canvas** (`Canvas`), the screen | Gradient from a lime sage #DFEFCB (top) to sage #C3D9B3, flat from 70% of the height on, so that bars at the bottom stand on one colour | #0E160D → #1A2818 |
| Inks on it | `text` #14200F, `textSecondary` #33422D, `textTertiary` #3F4F38, `primary` #28560E, `success` #14551E, `warning` #693702, `danger` #8F2608 | The inks of the dark table above |
| Second-rank cards, chips, the squares of glyph buttons, the well behind a thumbnail (`quiet`, `tray`) | White at 46%: a step between the ground and a white card | White at 6%, thumbnails on `well` |
| Search fields (`field`) | White | `well` |
| Tracks and wells (`well`) | A darker green | A lighter green |
| **Surface** (`Surface`), cards, sheets, fields | White or a pale tint, the inks of the table above | A lighter green, light inks |
| **Forest** (`Surface on="forest"`), docks, action bars, the storage block | #1E3318 with light inks: `text` #FBFEF8, `textSecondary` #DCE8D5, `primary` #C3F56E, `danger` #FFC0AB | #0D140C |

It has to be seen that the light ground is green. Do not let it fade to an off-white: the white cards have no shadow and would be gone.

How a screen uses them (`src/ui/ground.tsx`):

- `Canvas` is the background of every screen that is not a camera or an editor. `Surface` is a `View` with a light background, `Press ground="surface"` a button with one.
  They tell what is inside them which ground it stands on.
- `Txt`, `Text`, `TextInput`, `ActivityIndicator`, `View` and `Icon` from `src/ui` translate the colour of a role to that ground (`inkOn`). So a screen takes `c` once, hands `c.textSecondary` to a line,
  and the line is legible everywhere. This works because no colour means two roles: keep it so when a value changes.
- A dark bar is `Surface on="forest"` with `c.bar`, and calls `useDarkBottom()`: Android's own buttons under it turn light. On every other light screen they are dark. The status bar is dark on the canvas and light on `DarkScreen`.
- The tints of the hues are a step lighter on the canvas (`useHue` does that), or a tinted card would melt into it.
- Marks that lie **on paper** (a frame, a ring, a highlighted word) use `LIGHT_THEME`: paper is white in dark mode too.
- The web apps have only the surface inks, on `bg`, and use `primary` for filled buttons.
- What cannot use a variable of `tokens.css` carries the value and has a test that compares it: the theme colours, the manifest, the waiting page and the icons of the web apps
  (`packages/ui/test/shells.test.ts`), and the pages of the server where somebody signs in to connect an AI app (`services/server/test/connect-pages.test.ts`).
- Two brushes that do opposite things never share a colour family: erasing is green, bringing back is the brown of `warning`.

Contrast rules:

- Every pair of words and ground reaches 4.5 : 1 (WCAG 2.2 AA), large words and glyphs 3 : 1: the surface inks on `bg`, `bgSecondary`, `surface`, `elevated` and the tints, the canvas inks on both
  ends of the gradient, on `quiet` and `well`, the forest inks on the bar. `chosen` stands out from ground and card by 3 : 1. `packages/ui/test/contrast.test.ts` enforces this; add new pairs there.
- **Never white on lime or on a medium green.** White on #B2EE57 has 1.4 : 1. On the accent and the brand gradient the ink is `onAccent` (≥ 10 : 1); white stands only on `main` → `deep` of a hue, and only as a glyph.
- **Never lime words, thin lines or dots on a light ground.** There a link, a tab's underline, a bullet and a ring are `primary`, a deep green. Lime is a large fill with black on it, or a mark on the forest.
- Status is never conveyed by colour alone. Success is a tick, an error a cross or an exclamation mark, both with a word: for some eyes the green and the orange are one colour.

### Hues

A hue belongs to a *thing*: a tool, a folder, a kind of file, a reminder. Each has a light and a dark set
(`hue.<name>` in TS, `--fs-hue-<name>-*` in CSS, `data-hue="<name>"` maps one to `--hue-*`):
`tint` → `tint2` is the card behind a picture, `text` is readable on both, and `soft` → `main` → `deep` is the gradient of an icon.

**The names are older than the colours.** They are ids in the apps and in people's data (the colour of a folder), so they stayed:

| Name | Is now | Main | Examples |
|---|---|---|---|
| `cobalt` | lime | #5E9F22 | Scan, Word, edit text, codes, guide |
| `teal` | eucalyptus | #388673 | ID cards, copies, wallet, forms, flattening |
| `emerald` | leaf | #3C9543 | Excel, receipts, signatures, evidence, compression |
| `sky` | sage | #6D9062 | Whiteboard, customs, translation, ID photos, sending to a computer |
| `violet` | pine | #3F7049 | AI, solving, text, formulas, handwriting pad |
| `pink` | mint | #369C6D | Erasing, removing handwriting, collage |
| `coral` | sand | #A0803F | PDF, slides, exams, invoices, grading |
| `amber` | citron | #8C9117 | Books, mistakes book, encryption, photo HD |
| `ink` | black | #3A4437 | Redaction, print, trash, everything neutral |

The full list is `hue` in the app's `src/lib/tools.ts`: one tool has the same hue wherever it appears.

- A group of cards uses hues side by side; one card uses one hue. Neighbours never share one. The hues are closer to each other than they used to be, so a thing is known by its
  picture and its name, never by its hue alone.
- None of them is red or orange: that is `danger` and `badge`.
- White glyphs (`onHue`) sit on the gradient `main` → `deep`, at least 3 : 1, and have their name next to them.
- A mark that has nothing but its colour (a folder glyph in a row, a bar, a dot) is `glyph` from `useHue`: `main` on a white card, `soft` on a dark one.
- `packages/ui/test/contrast.test.ts` checks `text` on both tints in both modes, and that `tokens.css` mirrors `tokens.ts`.

The brand scale (`brand.50…900`) and neutral scale (`ink.0…900`) exist for illustrations and charts. Components use roles and hues.

**Gradient:** `linear-gradient(150deg, #DDFCAA 0%, #B2EE57 48%, #8FD63C 100%)` (`--fs-gradient-brand`, `gradient.brand`), with a top sheen (`--fs-highlight`) on filled hero buttons.
Words and glyphs on it are black at every size. For the scan button, the brand mark, the one hero button of a screen, and the storage block on 我. The scan button of the phone is flat lime (`accent`): it stands beside a white field, and a gradient would make it the loudest thing on a screen that belongs to the papers.

### Hatch and bars

- **What is not there yet is hatched.** The empty part of a progress bar is a row of slanted lines (`hatch`, `Hatch` in `src/ui/hatch.tsx`), the done part a solid pill (`fx.done`: a deep green on light grounds, lime on dark ones). The two differ in shape, so the
  bar reads without its colour.
- **Bars of a chart** are firm at the top and fade to nothing at the foot (`fx.bar`; `fx.barNow` in `warning` for the one that waits for the user). Each has its number above it. The area under a curve fades the same way.

## Pictures

Everything is drawn in code: SVG in `packages/ui/art/src/{icons,scenes}.mjs`, rendered to transparent WebP by
`node packages/ui/art/build.mjs`. No stock art, no photos of people, no emoji. Two families:

- **Icons** (68, `icons/<id>.webp`, 48 dp): one per tool. A rounded coloured body with a gradient, one white or paper-coloured detail,
  light from the top left, a soft shadow below. They are green, sand and black. They stand on `surface` without a tile. Use them from 26 to 48 dp.
- **Scenes** (59, `scenes/<id>.webp`): the result of a tool, on the hue's tint. Paper is white with grey text lines, one element carries the hue,
  one small badge tells the action (check, arrow, sparkle). Kinds: `wide` and `third` for the cards of the web app's tools, `tall` for guide cards,
  `hero` and `ai` for banners, `desk` and the two states of a page for the welcome demo and the web app's home, and four **messages**: `delivered` (sent), `link_expired`, `link_missing` and `offline`.

Rules for drawing:

- Text in pictures is grey lines, or the few characters that carry the meaning (A, 文, Σ, W). Never a sentence: pictures are not translated.
- No real logos, no currency of one country, no flags. A person is a head and shoulders without a face.
- Every picture works on `tint` in light *and* dark. White paper stays white; shadows use the hue's `deep`, not black.
- Where a control is a control (back, close, more, share), use a monochrome glyph (SF Symbols on iOS, Material Symbols on Android,
  `Icon` on the web). Illustrated icons are for tools only.

## Elevation

Elevation is layered: canvas, then quiet, then surface, then elevated. In light mode each is a step lighter than the one below, and that is what lifts a card; in dark mode a lighter green plus a faint ring does.

| Token | Light | Use |
|---|---|---|
| `xs` | 1 px, hardly there | Secondary button (web), segmented thumb (web) |
| `sm` | 1 px soft | Cards, list groups |
| `md` | soft lift | Floating toolbar, hovered card |
| `lg` | ambient + key | Menus, popovers, dialogs, toasts, command palette |
| `paper` | hairline ring + contact + ambient | Every document/page thumbnail and page in the viewer |
| `brand` | neutral, close | Scan button and the one hero CTA per screen, never on lists. In dark mode a faint lime glow |
| `fx.rise` (app) | upward, soft | Panels that stand at the bottom and cover what goes on behind them |

In dark mode every level is a 1 px ring (4–8%) on a lighter surface; `md`, `lg` and `paper` add a dark ambient shadow.
React Native (new architecture) accepts the same CSS strings via the `boxShadow` style prop.

## Type

Use system fonts only. Latin system UI comes first, then the CJK family **for the page language**. `tokens.css` switches it via
`:lang(zh-Hant)` and similar; React Native uses the platform default. Traditional Chinese UIs must list PingFang TC /
Microsoft JhengHei before SC / YaHei.

| Role | Size / line (CJK line) | Weight | Use |
|---|---|---|---|
| `display` | 34 / 41 (44) | 400 | Welcome hero, onboarding |
| `largeTitle` | 28 / 34 (38) | 400 | Mobile large titles; web page title on wide screens |
| `title` | 22 / 28 (32) | 500 | Web page titles, dialog hero, section heroes |
| `headline` | 17 / 24 (26) | 500 | Card titles, dialog titles, list-group headers on web |
| `body` | 17 mobile · 16 web / 24 (26–27) | 400 | Running text |
| `callout` | 16 / 22 (24) | 400 | Dense body, form fields on web |
| `secondary` | 15 / 21 (23) | 400 | Row titles (500), descriptions |
| `subhead` | 14 / 20 (21) | 500 | Nav items, buttons on web, grid card titles |
| `footnote` | 13 / 18 (20) | 400 | Metadata, helper text |
| `label` | 12 / 16 (18) | 500 | Pills, section labels, kbd |
| `caption` | 11 / 14 (16) | 500 | Labels in docks, tiny counters |

Type rules:

- **Large and light.** Size makes a title, not weight. A number that is the point of a card (a total, the storage used) is light too, at 34 and more. Nothing under 17 is lighter than 400.
- Negative tracking (`tracking`, em) applies to **Latin** headings only. CJK stays at 0; `tokens.css` resets it under `:lang(zh|ja|ko)`.
- Use tabular numerals (`font-variant-numeric: tabular-nums`) for counts, sizes, dates in tables and timers.
- Section labels are sentence case (CJK has no case). No ALL CAPS except for kbd glyphs.
- Do not go below 12 px for meaningful text (11 px only for tab-bar captions).

## Shape and space

- **Radii.** `paper` 4 for document thumbnails and pages; `xs` 7 for counters and kbd; `sm` 10 for nav and menu items;
  `control` 13 for web buttons and inputs and for the glyph buttons of the app; `md` 16 for tiles and fields inside a card, menus and toasts;
  `lg` 20 for web cards, the content panel and dialogs; `card` 24 for mobile cards;
  `xl` 28 for mobile sheets, docks and hero art; `full` for buttons with words, chips and labels. A picture inside a card uses the card's radius minus the gap.
- **Spacing.** Spacing is 4-based (`space` / `--fs-space-*`). Gaps inside a card are 12–16; between cards 16–24;
  between page sections 32–48. Page margins are 16 (phone), 20 (large phone), 24 (tablet), and 32 (web content panel).
- **Touch targets.** Touch targets are ≥ 44 pt on iOS, ≥ 48 dp on Android, and ≥ 32 px on web pointer UIs. The visual size may be smaller; extend the hit area.
- **Icons.** Icons use a 24 grid. Size 20 in lists and navigation, 24 default, 28 in the scan button. On web, use one stroke icon set
  (`packages/ui` `Icon`, 1.75 stroke). On mobile, use SF Symbols (iOS) and Material Symbols (Android). **Never emoji.**
  Tools use their illustrated icon (see Pictures).

## Brand

- **Mark.** The mark is a scan frame whose top-right corner opens into an outward line: files are free to leave.
  The path lives in `brandMark.path` (`packages/ui/src/brand.ts`), and the sources are `brand/mark.svg`, `brand/logo-tile.svg` and `brand/app-icon.svg`.
- **Tile.** The tile is a gradient rounded square (radius 22.5%) in lime with the black mark (#10180D) at 65% scale, stroke 2.3.
  It is used for the web sidebar lockup (28 px), favicon, welcome hero, mobile onboarding and splash.
- **Lockup.** The lockup is the tile plus the wordmark (「自由掃描」 or "Freedomscan", `headline` 600, `text` colour), with an 10 px gap.
- **App icon.** The iOS and generic icon is a full-bleed gradient with the black mark (`assets/icon.png`). The Android adaptive icon uses a gradient background,
  a black foreground and a monochrome layer for themed icons. The splash uses the tile on the canvas.
- **Clear space.** Clear space around the mark is ≥ 25% of the tile size. Do not recolour the mark, except `onAccent`, white, `text` or `primary`.

## Components (shared spec)

### Buttons

| Kind | On a card | On the canvas | Words | Elevation |
|---|---|---|---|---|
| primary | `accent` | `accent` | `onAccent` | none |
| hero (one per screen at most) | brand gradient + highlight | the same | `onAccent` | `brand` |
| secondary | `bgSecondary` | `surface` | `text` of the card | none |
| tonal | `primarySubtle` | `quiet` | `primaryText`; on the canvas `text` | none |
| ghost | transparent | transparent | `textSecondary` | none |
| danger | `danger` | `danger` of the card | `onPrimary` | none |
| danger, quiet | transparent | transparent | `danger` | none |

- **Shape.** A button with words is a pill. A button with a glyph only is a rounded square (`control`) on `quiet`, on a card on `bgSecondary`.
- **Heights.** Web buttons are 40 (default) or 32 (small); icon-only buttons are 32 or 36 square with an `aria-label`. Mobile buttons are 50.
  Labels are `subhead` 500 on web and `headline` 500 on mobile.
- **Deleting and ending.** On a page the quiet one opens the question, so that it is never the loudest thing there. The filled one stands in the question and says what it does.
- **Disabled.** Use 40% opacity and no shadow.
- **Loading.** Show a spinner in place of the leading icon, keep the width fixed, and set `aria-busy`.

### Inputs

- **Shape.** Web inputs are 40 tall with `control` radius, a `surface` fill, a 1 px `borderControl` outline and a focus ring `--fs-focus-ring` plus border `primary`.
- **In the app** a field is white with radius `md`, on the canvas as on a card, so the keyboard always writes dark on light; an error has a `danger` outline, a glyph and a sentence.
- **Search.** Search fields are a **sunken pill**: `well` in the app, `bgSecondary` on the web, no border, radius full, 36–40 tall, a leading search icon, and a trailing `⌘K` kbd chip on web.
- **Labels.** Labels sit above the field (`subhead`, `text`). Helper and error text sits below (`footnote`; errors in `danger` with an icon).
- **Switch (web).** 40 × 24. Off is a ring with a small grey thumb, on is an `accent` track with a full black one and, in the app, a tick in it: place and size say it without the colour, so no word stands beside it.
- **One of several (web).** Rows as wide as the group, at least 44 high, hairlines between them, a `primary` tick at the end of the chosen one and its name in 600.
  What has a look is shown instead of named: the three appearances are small pictures of the app in their own colours.

### Cards and groups

- **Card.** A card is a `surface` with `lg` radius (app: `card`) and next to no shadow, padded 16–20. What comes second is a `quiet` card, half way between the ground and white. No border in light mode.
- **List group.** A list group (settings, mobile lists) is a single card containing rows separated by hairlines (`border`, inset to the text start).
  The group title sits above it in `footnote` or `label` `textTertiary`.
  Rows that are views of their own overlap by `SEAM`, or the green shines through between them.

### Document thumbnail (the signature element)

- **Paper.** The paper is always white (`paper`), uses `paper` radius 4 and `paper` shadow, keeps the true page aspect ratio, and has `object-fit: cover` from the top.
- **Well.** On grid cards the paper sits in a **well**: a `bg` / `bgSecondary` area with `md` radius and 16–20 padding, so white paper pops even inside a white panel.
- **Fallback.** While rendering or when there is no preview, show a paper with skeleton text lines (3–6 grey bars of varying width) instead of a blank sheet.
  A blank white rectangle is never acceptable.
- **Multi-page.** Multi-page documents show a second sheet peeking behind, offset 4/4 with `paper` shadow at 60%, plus a page-count badge (`label`, inverse pill).
- **Hover (web).** The well darkens one step, the paper lifts 2 px (`md`), and quick actions fade in (top-right, 28 px ghost icon buttons on a white pill).
- **Selected.** A 2 px `primary` ring on the well, plus a `chosen` badge with a tick.

### Grid card (web documents)

- **Layout.** At least 144 wide (`--fs-grid-thumb-min`) with the well at aspect 4 : 5: six in a row at 1280. On wider windows the papers grow instead of getting more.
  Months with few documents share a group, so that no paper stands alone in a row.
- **Text.** Below the well: title in `subhead` 500 (2 lines max, ellipsis, full title in `title` attr). A day that the name begins with is left out when it stands below anyway.
- **One quiet line** in `footnote` `textTertiary`: the day, the pages when there are several, a small lock, "請確認". Words instead of a pill each: a page full of pills says that
  everything is urgent.

### List row (web and mobile)

- **Size and thumbnail.** Rows are 64 tall (mobile 72), with a 36×48 paper thumbnail.
- **Text and trailing content.** The title is `secondary` 500, metadata is `footnote` `textTertiary`, and the trailing side shows status or date plus a more button.
- **States.** Hover uses `bgSecondary` at 60%. Selected uses `primarySubtle` with a `primary` check.

### Status pill

- **Shape.** Height 22, radius full, padding 0 8, `label` text, and a leading 6 px dot or 12 px icon.
- **Tones.**
  - neutral: `bgSecondary` with `textSecondary`;
  - info: `primarySubtle` with `primaryText`;
  - success / warning / danger: their `*Bg` with the matching role.

### Navigation (web sidebar)

- **Container.** The sidebar is 248 wide on the **canvas** (no border, no panel), with 12 padding.
- **Top.** The lockup comes first, with the bell at the end of its line when there is a server. Below it the hero "用手機掃描" and, beside it, "上傳" as an icon.
- **Order.** What people come for (home, documents, tools, what needs a look, reminders, requests of an AI while some wait), then the folders, then the mistake book, packets,
  links and the trash.
- **Items.** Nav items are 36 tall with `sm` radius, a 20 icon, `subhead` text and `textSecondary` colour. Hover uses `bgSecondary`.
- **Active item.** The **active** item is a `surface` pill with `xs` shadow, `text` colour and a `primary` icon.
- **Sections.** Section labels use `label` `textTertiary` with a 16 top margin. After five folders the others wait behind "顯示全部 (n)": so everything fits a window 800 high.
  When it doesn't, the list fades at the bottom as long as there is more.
- **Bottom.** One small `surface` card outside of what scrolls: where the documents are (this browser, or the person and their server), and the gear for the settings.

### Content panel (web)

- **Panel.** The content panel floats on the canvas: `surface`, `lg` radius, `sm` shadow, inset by `--fs-shell-inset` (8) on top, right and bottom.
  It scrolls internally.
- **Top bar.** Inside the panel, the top bar is 60 tall with the page title (`title`) on the left, the search pill in the middle (max 480, flexible), and actions on the right.
  It must never overlap or truncate. At narrow widths, actions collapse to icon buttons with tooltips and then into a ⋯ menu.
  A single action keeps its words as long as there is room and never hides in a menu: a lonely + says nothing.
- **Width.** Pages of one column are at most 1024 wide. In a window of 1280 that is the whole panel: lists end where the top bar ends, and an empty page stands below the search field.

### The mobile frame

The app draws its own bars and overlays (`src/ui` in the mobile repositories), so all screens share one set of proportions.

- **Top bar (`NavBar`).** The same on every screen that is not a tab; the system's header is used nowhere. It stands on the canvas without a ground of its own, 58 high (iOS 46), the back arrow in a translucent rounded square with a 44 target, the title as `headline` on the left with an optional `label` line under it
  ("2026-12-22 · 3 頁 · 2.2MB"). The line also reports work in progress ("正在寫入 PDF"). Actions are 1–3 glyphs on the right; more go into a sheet.
- **Dock (`Dock`).** The bottom bar of document screens: forest green with light glyphs, top corners `xl`, 64 high plus the safe area,
  3–5 actions as glyph over `caption`. At most one is the **hero**: a 48 gradient circle with a black glyph for what people come for (share).
  A row of suggestion pills may stand above the actions, chosen by the document's type.
- **Home bar (`HomeBar`).** What floats at the bottom of home, 全部文件, 想做什麼？ and 全部功能: a white field, 64 high and fully round, and a lime scan button, 84 × 64, 12 apart.
  There is no tab bar. Behind the bar the canvas fades in (`bg`, 0 → 94 %), so that papers don't show between the two. It grows with the type of the phone up to 1.25 times, is at most 520 wide,
  and rides 10 above the keyboard. The field is a button everywhere but on 想做什麼？, where it is a real field in the same place. A long press on the scan button opens the capture modes; the camera has them, too.
- **Large title (`BigTitle`).** 40 / 52, weight 300: 想做什麼？, 全部功能, 全部文件, 我 and the empty home screen. Everything deeper has a `NavBar`. Once the title has scrolled away, its name stands in the bar.
- **Paper on the table (`ShelfPaper`).** The page itself without a card, its name (`secondary`, 500), one line below it: what is due in `warning`, a sum, or the day. In a row the papers stand on one line; a long one shows its top.
- **Sheet (`Sheet`).** `elevated`, top corners `xl`; one that holds cards of its own stands on the canvas green instead. A grabber, title left and close right; drag down, tap outside or back closes it.
  Choices, menus and small forms open here. A sheet never opens on top of another one: the first closes.
- **Question (`ask`).** iOS shows its own alert. Android shows a card (radius 26, title 20, `callout` text) with the answers side by side when they are short,
  the safe answer on the left. The button names the action ("放棄", "移到回收桶"), never "OK".
- **Toast.** `inverse` block above the dock or the home bar: forest green in light mode, nearly white in dark mode. It stays as long as it takes to read, 4 to 10 s: a second to notice it, 0.2 s for a Chinese character, 0.055 s for a letter,
  two more with a button (`toast-time.ts`). A touch removes it. At most one action (`復原`). A proposal ("以後…都自動放這裡？") has two answers and stays 16 s.
- **Work that takes time.** Under 300 ms: nothing. Up to 2 s: the button shows a spinner. Longer: `BusyOverlay` with the tool's scene, what is happening in words,
  a real progress bar and a cancel button.
- **Dark tools (`dark.tsx`).** Black canvas, controls `rgba(255,255,255,.11)`, inactive text at 68%, the active tool in `accent`. Panels are `camera.panel`, what floats over the picture `camera.chip`.
  Order from the bottom: main bar, tool panel, options of the tool; the page keeps the rest of the screen.
- **Rows of documents.** The name over two lines, never with a single character left alone on the second; what still needs a look is one word with a dot in the line below;
  one "more" button, no second one beside it.

### Wide windows (tablets, unfolded phones, split screen)

Android lets no app insist on portrait there. A row or a button as wide as a table is hard to use, so what is read stands in a column in the middle. What scrolls still goes from
edge to edge. The numbers are in `src/ui/column.tsx`; on a phone the column is the window and nothing changes.

| What | At most (dp) |
|---|---|
| Text, rows, cards, settings | 760 |
| Pages and pictures side by side | 1160 |
| Sheets and what stands in them | 640 |
| A button at the bottom of a screen | 520 |

A window that is at least 840 wide and lies down (wider than 1.1 times its height) puts what belongs to a picture **beside** it instead of below: the options of a look, a corner or a
filter 372, the controls of the camera 320, the list of a comparison 408.

### Overlays

- **Menus and popovers.** `elevated`, `md` radius, `lg` shadow, 6 padding; items are 32 tall with `sm` radius, a 16–20 icon and an optional kbd hint.
- **Dialogs.** Web dialogs are `elevated` with `lg` radius, `lg` shadow, a scrim (`overlay`) and 4 px backdrop blur. Width is 440, 560 or 720.
  The header has a `headline` title and a close button, actions are right-aligned and the primary action comes last. No footer that can only close: the × does that.
  Mobile uses native sheets (`xl` radius top corners) with a grabber.
- **Command palette.** `elevated`, `lg` radius, `lg` shadow, a 52-tall input with no border, grouped results with icons, and kbd hints on the right.
  What is called like the words typed comes before what only has to do with them, and the last line looks for them inside the documents.
- **Toast.** `inverse` background, `onInverse` text, `md` radius, `lg` shadow, a leading status icon and an optional action in `brand.300`. Place it bottom-centre (web) or above what floats at the bottom (mobile).
  Web: 4 s, 8 to 10 when there is something to decide; the pointer or the focus on it stops the clock, an × closes it. Phone: see the mobile frame. Use `aria-live="polite"`, and never steal focus.

### Showing a change

Old and new words stand in a correction, a comparison, a rewritten sentence, a request of an AI. All of them look the same:

- What was there: `danger` on `dangerBg`. Then an arrow. What is there now: `success` on `successBg`, weight 600.
- **No line through the old words.** It makes 三 of 二 and 日 of 口, hides 一 altogether, and turns an amount into another one.
- Colour is not the only sign: the order and the arrow say which one is old, and words that are only gone or only new say so ("少了", "多了").
- Colour only the letters that differ. When two sentences have little in common, colour both as a whole.
- Words that only moved are neither lost nor new: `primaryText` on `primarySubtle`.

### Segmented control and tabs

- **Track.** `bgSecondary`, `control` radius, 2 padding.
- **Thumb.** `surface`, `xs` shadow, `sm` radius. Animate it with `transform`.
- **In the app** the track is a pill and the thumb `chosen`. A chip that is on is filled with `chosen`, too, and has a tick.

### Empty states and illustration

- **Pages for something you make** (packets, links, AI): the scene of that thing on a tinted panel (`EmptyScene`), so the page shows what it will hold.
- **Pages for something that is gone or not found** (trash, no results): 120 px, two or three paper sheets (white, `paper` shadow, slight rotations of −6° / 4°)
  with one small gradient badge that names the place. Nothing to look forward to, so no big picture.
- **Text.** The title is `headline` without a full stop, the body one sentence in `secondary` `textSecondary` (max 36ch), then one button. A second, quiet one only where there are
  really several ways on. What the empty page explains is not said again above it.
- **What needs an account** says so in one sentence, with the way in. What works without one comes first: "分享" sends or saves the PDF, and names the link as what an account adds.

### Row that scrolls sideways (web)

- `Scroller`: the row fades out where it goes on, and a mouse gets a round button there (a wheel cannot scroll sideways). Fingers and trackpads just move it.
  The item chosen comes to the middle, so its neighbours are one tap away.

### Skeletons

- **Look.** Use `bgSecondary` blocks with radii that match the content and a 1.2 s shimmer, static under reduced motion.
- **Timing.** Show them after 150 ms to avoid flashes.

## Web screens

- **Shell.** Canvas, then the sidebar, then the floating content panel. The info panel (340) slides in inside the content panel as a separate `surface` column with a hairline on the left.
- **Scan button.** On a computer it says "用手機掃描" and shows how the phone sends pages here: with a server a code to scan, without one three pictured steps over the local network.
  On a phone or tablet it says "拍照掃描" and opens the camera. Only this button has the gradient.
- **Home.**
  - Greeting row (`title`, "早安" plus a date `footnote`).
  - The **scan card** is a desk: a crooked photo of a page with its found edges, an arrow, the clean page. The wood is dark in both themes, so the paper is the brightest thing in the window.
    Two buttons, the likelier one filled: at a computer "選照片或 PDF", on a touch device the camera.
  - Eight tools in one row as illustrated icons, those for the person's uses first ("調整首頁").
  - "最近" as a row of six grid cards. Before the first paper: the place where it will lie, not a sentence.
  - "待確認" and "近期提醒" as two list cards, shown only when there is something in them.
  - "資料夾" as **coloured folders with real pages sticking out**, as in the phone app.
- **Documents.** Grid by default (list toggle remembered). Use a sticky filter bar inside the panel with breadcrumbs, the sort menu, the view segmented control and the selection count.
  The count shown must equal the items listed.
- **Document.** The viewer sits on a `bg` well with pages as paper (`paper` shadow, 24 gap, centred). A floating pill (`elevated`, `md` shadow, radius full) has zoom, reading aloud and,
  when there are several, the pages. In the top bar one button has a word, "分享"; the others are quiet icons.
- **The fact panel** beside it is a fact sheet, not a form: picture, kind, day, pages and size; then what was read as rows of name | value. A value looks like text until it is pointed at.
  Only what is unsure has a yellow dot and an "OK" button; a click on a value shows its place on the page. Then reminders, folder, tags, versions when there are several.
- **Search.** A big sunken search field. Before a search: the library by **document type** as tinted tiles with a picture and a count, then tags. While searching: filter chips (tonal when active)
  and results as list rows with highlighted matches (`primarySubtle` background, not bold yellow).
- **Tools.** The phone app's toolbox on a wider grid: six sections by what people want to do, each led by picture cards on flat hue tints, then icons with a name and one line.
  Above them a **bar that stays** while the page moves: the six sections, and "找工具", which also knows other words ("馬賽克", "发票", "ocr") and opens the first hit with Enter.
- **Wide windows.** Above 1600 the page stands in the middle, as wide as it would be below that.
- **A tool's page.** The tool's icon with one line on what it does and where it runs; the drop zone in the tool's hue with its scene; below it "從你的文件選" as paper thumbnails, because the file is
  often already here. Results replace the drop zone, never a second page.
- **Scan review.** The page on a desk-coloured stage, the looks as a `Scroller` of thumbnails rendered from this very page, what was fixed as chips, then adjust, rotate and corners.
- **Settings.** First the list of its parts, each with how it stands now, so that nobody has to open one to find out. An open one is a card with rows (label + description + control),
  with the others beside it (same style as the sidebar items); in a narrow window the way back leads to the list. Many things with the same answer share one line
  (the folders an AI may see), and only what differs has its own.
- **Welcome (`/welcome`).**
  - Split layout. On the left: the lockup, `display` headline, three promises (icon tile in its hue + text), and the primary plus secondary actions.
  - On the right: the phone app's film (`ScanDemo`): a page on a desk is found, pulled straight, wiped clean and done, with a caption for each step. A click plays it again; reduced motion shows the end.
  - Then picture cards for the use and the places for the files, with nothing chosen beforehand.
  - On narrow screens the film comes first.

### Tools site

Every page answers one search ("compress PDF to 1 MB"), so the tool comes first and the words after it.

- **Home.** The hero card with before and after in one picture and the two most used tools as buttons; under it one line of **promises** (files stay in the browser, free, no account, no watermark).
  Then the tools by what people want to do, as picture cards on hue tints with one line each.
- **A tool's page.** Icon, title and one line; then the tool itself as one panel whose drop zone carries the tool's scene and hue. Results replace the drop zone, with the download as the one filled button.
  Below it: how it works in three steps, the numbers of the format when there are any (size, limit, date and source), questions, and related tools as picture cards.
- **ID photo sizes and upload limits** are lists of rows on a panel, by country, never a wall of links.
- **Share picture** (`public/share.jpg`): the hero, drawn by the same build. No script, no request to another server.

### Portal (links people open without an account)

The person may be in a hurry, on an old phone, inside WeChat. Each page says who asks, what for, and what happens with the files.

- **Inbox.** The hero card: "李安娜 向你收文件", the deadline and a progress bar. Then the list, each item with the picture of its kind, its state in words and a tick when done. One filled button for the next step.
  A calm green card says that nothing leaves the phone before "送出".
- **An item.** Its picture as a stage with what to scan first; then the pages as cards. A photo becomes a **scan** by itself, and a switch under every page (掃描件 / 原圖) takes it back.
- **Shared document.** A lock card with one field, then the pages as paper and one dark floating bar with the page counter and the download, if it is allowed.
- **Messages** (sent, expired, full, withdrawn, not found, offline): one picture on the tint of its hue, one title, one line on what to do. No error codes, no red.
- **Consent (China edition).** No picture and no emphasis: two buttons of the same weight.
- **No tricks of the new browsers.** The pages must be complete without `:has`, `color-mix` and `aspect-ratio`.

## Mobile screens

- **Background.** The canvas (see Grounds). Groups are `surface` cards with `card` radius (24).
- **Home.** The file comes first. The paper that came in last is large, at the left; beside it its name, "剛剛掃的", and up to three things to do next, as pills (`quiet`, 44 high).
  A scan or an edit that is not saved stands there instead when it is the last thing somebody did: "繼續" on white, "丟掉" without a ground. Others that wait have a line each.
  Below: one line of what the app has to say, never two; then the other papers, three in a row (more on wide windows), and "全部 N 份文件".
  Import, folders and 我 are three plain glyphs at the top right; they scroll away with the page. A dot on 我 when the backup failed or two versions wait for a decision, not when the phone is merely offline; a screen reader hears the reason.
  No greeting, no grid of icons, no banner, no section heads. Nothing asks for an account, a rating or money.
- **Home without files.** One sentence in large light type, the lime button "掃一張", a white one for the photos, and a quiet line for PDFs. The home bar leaves its scan button out: one is enough.
- **想做什麼？** Lines of large light type (23, weight 300; results 24) with hairlines between them, in the words people use: "去掉考卷上的手寫", not "去手寫". No icons: seven sentences read faster than seven pictures.
  Typing finds functions above and papers below, two in a row; what was found is marked (`primarySubtleStrong`). The keyboard waits for a tap on the field, so that the list is seen first.
- **全部功能.** Six groups of words as pills. This is the only place where all of them stand, and no picture makes it longer.
- **Documents.** Filter chips by kind, folders as **coloured folders with real pages sticking out**, then all documents as a paper grid or rows (remembered), sort in the section head.
  Select, add and the trash stand in the bar at the top; while documents are selected the action bar takes the place of the home bar.
- **AI.** Four tabs (通用, 學習, 編輯, 美化); each row is icon, name, one line that says what comes back. A tool that works without a network carries the pill 離線可用.
- **Me.** The storage card on the brand gradient says first *where the files are* and how much room they take. Then four shortcuts (證件夾, 錯題本, 提醒, 回收桶) and grouped settings
  with coloured glyph tiles and a second line that tells what is inside.
- **Document.** Pages as paper on the canvas, page counter as a dark pill, suggestions by type, and the dock with share as hero.
  Tap a page for the full-screen viewer; hold it for the page manager.
- **Page manager.** Two-column grid, tick to select, hold to drag, the dock acts on the selection.
- **Camera.** Black. Flash, look, quality, grid and help on top; the live outline in `frameLocked` (lime) with its hint as a pill ("拿近一點", "別動，正在拍"); the mode dial with the selected mode in the middle;
  shutter 72 between import and the page counter. Taken pages fly into the counter.
- **Review.** The page on black, a strip of **looks rendered from this very page**, chips for what was found (glare, a cut corner) and what the mode can do
  (remove handwriting, blank paper, 1 : 1 copy), then crop, rotate, adjust, sort, retake and the one filled button "儲存". It says where the file goes before it goes there.
- **Editors.** The page stays put; tools open from the bottom. Every tool shows its effect on the page while it is set, undo and redo stand at the top, leaving asks only when something would be lost.
- **Onboarding.** The welcome *shows* the product: a live demo finds a page on a desk, straightens and cleans it. Then four picture cards for the use, the place for the files
  with nothing chosen beforehand, the camera with its reason, and the first scan. Every step can be skipped; nothing is asked twice.
- **Icons and splash.** `assets/icon.png`, `assets/splash-icon.png`, and on Android the two layers `assets/adaptive-*.png`; the front one is also the themed icon.
  Android's notifications wear the outline of the sign (`modules/fs-remind`). The home screen widget has the same colours (`modules/fs-entry`): a lime tile with black words, the others on pale or dark green.

## Motion

- **Durations.** Micro 120 ms (hover, press), normal 200 ms (enter), panel 300 ms. Use easing `--fs-ease` for entering and `--fs-ease-exit` for leaving.
  Exits run at about 70% of the entry duration.
- **Press.** Scale 0.97, restored on release. Do not change layout bounds.
- **Hover (web).** Cards lift 1–2 px with a shadow step. Only animate `transform`, `opacity`, `box-shadow` and `background-color`.
- **Lists.** First paint staggers 30 ms per item, for 8 items at most.
- **Reduced motion.** All durations drop to 0 except fades, and the press scale is 1.

## Dark mode

- **Surfaces.** Surfaces get lighter as they rise: canvas #0E160D → #1A2818, then surface #243423, then elevated #2D3F2B. All of them are green, none is grey: with the lime
  buttons that is what makes it the same app. There are no big black shadows on cards.
- **Accent.** Lime and black words stay exactly as they are. `primary` becomes lime itself (#B9F25A), because on a dark card it may be a word.
- **Paper.** Paper stays white. Dim it slightly with `filter: brightness(.92)` on thumbnails only, never in the viewer.
- **Gradient.** The gradient is unchanged; the brand shadow becomes a faint glow.
- **Toasts** turn nearly white, so they stand out on the dark as the forest green ones do on the light.
- **The chosen one** is lime in the dark, where a forest green would be gone.
- **Hues.** Tints turn into deep tones of the same hue (`hue.<name>.dark`), pictures stay as they are. Icons keep their colours.
- **Status bar.** Light content on the dark screens (camera, review, editors) even when the app is in light mode, and back when they close.

## Don't

- Use raw hex or ad-hoc shadows in components (use roles and tokens).
- Put white words on lime or on a medium green, or lime words on white.
- Put a light background on a dark bar without `Surface`: what is in it would be written in light ink.
- Use more than one forest block on a screen besides the bar. Two are decoration, one is an emphasis.
- Use orange for anything but counters, warnings and errors.
- Put a border and a shadow on the same light-mode card.
- Show more than one filled primary button per view, or put the gradient on small buttons.
- Use emoji as icons, mix icon sets, or mix filled and outline icons at one level.
- Use tinted full-width section backgrounds or coloured sidebars. The ground is one gradient, tints belong to cards.
- Recolour what belongs to a document: pages, thumbnails, exports, stamps, signatures, pens and the designs of cards and résumés have their own colours.
- Put a hue on a button, or use a hue to say that something is wrong or done.
- Introduce a tool with a sentence where a picture of the result fits.
- Announce features that do not exist ("即將推出"), or show an entry that leads nowhere.
- Use the platform's default header, dialog or grey menu on a screen that has our own.
- Show blank white thumbnails, or truncate titles without a tooltip or full text.
- Draw a line through words, and leave a single character alone on the last line of a title.
- Say "saved" or "backed up" before it is true, or that something failed without saying why and what to do.
- Use English seed or demo content in a Chinese UI, or let counts disagree with lists.
