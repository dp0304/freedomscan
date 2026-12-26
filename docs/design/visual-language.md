# Visual language: "Quiet Paper" v2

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

v2 keeps the calm base and adds three things: **colour for things, pictures of the result, and screens that belong together.**

## Principles

1. **Paper is the hero.** The UI sits on a soft canvas (`bg`). Documents are white paper with a real paper shadow.
   Thumbnails never turn dark in dark mode.
2. **Show the result.** A tool is introduced by a picture of what comes out: the exam without the pencil, the ID card on one A4 page,
   the table in Excel. A person who cannot read the label should still guess the tool.
3. **One colour for actions, nine for things.** Cobalt `primary` marks what can be pressed: the one main action, selection, links, focus.
   The nine **hues** give tools, folders and file kinds a face. A hue never means a state, and a button is never coloured by a hue.
4. **Depth, not lines.** Hierarchy comes from surface plus elevation. Use borders only for hairline list separators,
   form-control outlines (`border-control`) and dark-mode rings. Never combine a border and a shadow on the same box in light mode.
5. **Calm type, generous space.** Use a few clear sizes and strong titles. The secondary text tone does most of the hierarchy work.
6. **Our own frame, native behaviour.** Top bars, docks, sheets and dialogs are drawn by the app, so every screen has the same proportions.
   Gestures, haptics, back, text scaling, screen readers and the keyboard stay the platform's.
7. **Dark is designed, not derived.** Every screen is checked in both modes before it ships. The camera and the editors are always dark.
8. **Motion has a cause.** A sheet comes from the bottom because it returns there; a page flies into the counter because it was taken.
   With reduced motion, use fades only.
9. **Finish matters.** Nothing truncates awkwardly, nothing overlaps, nothing leads nowhere. Copy is fully localised, and counts agree with lists.

## Colour

Use semantic roles only (`semantic.light|dark.*` in TS, `--fs-*` in CSS). Never put raw hex in components.

| Role | Light | Dark | Use |
|---|---|---|---|
| `bg` | #F3F5FA | #0E0F13 | App canvas: window behind panels, sidebar, mobile screen background, document wells |
| `bgSecondary` | #E8ECF4 | #23262F | Sunken: search fields, segmented tracks, thumbnail wells, skeletons, hover on canvas |
| `surface` | #FFFFFF | #181A20 | Content panel, cards, list groups |
| `elevated` | #FFFFFF | #20232B | Menus, popovers, dialogs, sheets |
| `border` | #E3E7EF | #282C35 | Hairline separators |
| `borderStrong` | #CDD4E0 | #343944 | Dividers that must read; secondary button outline |
| `borderControl` | #838C9D | #6B7381 | Text-field, checkbox and radio outlines (3:1, WCAG 1.4.11) |
| `text` | #101828 | #F2F4F7 | Primary text (17.8 : 1 / 16.1 : 1) |
| `textSecondary` | #475467 | #B4BCC8 | Supporting text, inactive nav labels and icons |
| `textTertiary` | #5F697E | #929CAC | Metadata, timestamps, placeholders (≥ 4.5 : 1 on every surface) |
| `textDisabled` | #98A2B3 | #5D6573 | Disabled only; never meaningful text |
| `primary` | #2E5BFF | #7D9BFF | Primary button fill, links, selection, active icon |
| `primaryPressed` | #2148E0 | #9DB3FF | Hover/pressed fill |
| `primarySubtle` | #EEF3FF | #1A2547 | Selected row, tonal button, info tint |
| `primarySubtleStrong` | #DCE6FF | #22305C | Hover on selected row, tonal icon tile |
| `primaryText` | #1E43D6 | #A9BCFF | Text and icons on `primarySubtle*` |
| `onPrimary` | #FFFFFF | #0B1020 | Text on `primary` |
| `success` / `successBg` | #067647 / #ECFDF3 | #47CD89 / #0F2A1D | Saved, synced, done |
| `warning` / `warningBg` | #B54708 / #FFFAEB | #FDB022 / #2E2311 | Needs attention, expiring |
| `danger` / `dangerBg` | #D1281C / #FEF3F2 | #F97066 / #34171A | Errors, destructive actions |
| `overlay` | rgba(16,24,40,.45) | rgba(0,0,0,.6) | Modal scrim (web adds `backdrop-filter: blur(4px)`) |
| `paper` | #FFFFFF | #FFFFFF | Document paper, always white |
| `inverse` / `onInverse` | #101828 / #FFF | #F2F4F7 / #101828 | Toasts, tooltips |

Contrast rules:

- Every text pair in the table meets WCAG 2.2 AA (≥ 4.5 : 1) on `bg`, `bgSecondary`, `surface` and `elevated`.
  `packages/ui/test/contrast.test.ts` enforces this; add new pairs there.
- **One exception:** `primary` text on `bgSecondary` is 4.4 : 1. Use `primaryText` for links or labels inside sunken fields.
- White text on the gradient's light end (#5B7CFF) is only 3.6 : 1, so the gradient carries **icons and large text (≥ 24 px / 19 px bold)** only.
  Buttons with normal-size labels use solid `primary`.
- Status is never conveyed by colour alone. Pills carry an icon or a text label.

### Hues

A hue belongs to a *thing*: a tool, a folder, a kind of file, a reminder. Each has a light and a dark set
(`hue.<name>` in TS, `--fs-hue-<name>-*` in CSS, `data-hue="<name>"` maps one to `--hue-*`):
`tint` → `tint2` is the card behind a picture, `text` is readable on both, and `soft` → `main` → `deep` is the gradient of an icon.

| Hue | Main | Examples |
|---|---|---|
| `cobalt` | #3D68FF | Scan, Word, edit text, codes, guide |
| `teal` | #0FA396 | ID cards, copies, wallet, forms, flattening |
| `emerald` | #12A671 | Excel, receipts, signatures, evidence, compression |
| `sky` | #1295E0 | Whiteboard, customs, translation, ID photos, sending to a computer |
| `violet` | #7A5AF8 | AI, solving, text, formulas, handwriting pad |
| `pink` | #E63B9B | Erasing, removing handwriting, collage |
| `coral` | #F6523F | PDF, slides, exams, invoices, grading |
| `amber` | #F79A0B | Books, mistakes book, encryption, photo HD |
| `ink` | #667085 | Redaction, print, trash, everything neutral |

The full list is `hue` in the app's `src/lib/tools.ts`: one tool has the same hue wherever it appears.

- A group of cards uses hues side by side; one card uses one hue. Neighbours never share one.
- Red as a warning is `danger`, never `coral`.
- White glyphs sit on the gradient `main` → `deep` and always have their name next to them (amber alone reaches only 2.2 : 1).
- `packages/ui/test/contrast.test.ts` checks `text` on both tints in both modes, and that `tokens.css` mirrors `tokens.ts`.

The brand scale (`brand.50…900`) and neutral scale (`ink.0…900`) exist for illustrations and charts. Components use roles and hues.

**Gradient:** `linear-gradient(135deg, #5B7CFF 0%, #2E5BFF 55%, #2148E0 100%)` (`--fs-gradient-brand`,
`gradient.brand`). Pair it with a top sheen (`--fs-highlight`) on filled hero buttons and with `shadow.brand` beneath.
On a hero card the light end sits at the top right (`--fs-veil`); buttons and bars on it are `--fs-shade`. White text of normal size stays on the
600–700 part: on the 400 end it has only 3.6 : 1.

## Pictures

Everything is drawn in code: SVG in `packages/ui/art/src/{icons,scenes}.mjs`, rendered to transparent WebP by
`node packages/ui/art/build.mjs`. No stock art, no photos of people, no emoji. Two families:

- **Icons** (68, `icons/<id>.webp`, 48 dp): one per tool. A rounded coloured body with a gradient, one white or paper-coloured detail,
  light from the top left, a soft shadow below. They stand on `surface` without a tile. Use them from 26 to 48 dp.
- **Scenes** (59, `scenes/<id>.webp`): the result of a tool, on the hue's tint. Paper is white with grey text lines, one element carries the hue,
  one small badge tells the action (check, arrow, sparkle). Kinds: `wide` and `third` for toolbox cards, `tall` for guide cards,
  `hero` and `ai` for banners, `desk` and the two states of a page for the welcome demo and the web app's home, and four **messages**: `delivered` (sent), `link_expired`, `link_missing` and `offline`.

Rules for drawing:

- Text in pictures is grey lines, or the few characters that carry the meaning (A, 文, Σ, W). Never a sentence: pictures are not translated.
- No real logos, no currency of one country, no flags. A person is a head and shoulders without a face.
- Every picture works on `tint` in light *and* dark. White paper stays white; shadows use the hue's `deep`, not black.
- Where a control is a control (back, close, more, share), use a monochrome glyph (SF Symbols on iOS, Material Symbols on Android,
  `Icon` on the web). Illustrated icons are for tools only.

## Elevation

Elevation is layered: canvas, then surface, then elevated. In light mode it comes from shadows; in dark mode from lighter
surfaces plus a 1 px white ring.

| Token | Light | Use |
|---|---|---|
| `xs` | 1 px soft | Active nav pill, segmented thumb, secondary button |
| `sm` | 2-layer soft, slightly blue | Cards, content panel, list groups |
| `md` | soft lift | Hovered card, floating toolbar |
| `lg` | ambient + key | Menus, popovers, dialogs, toasts, command palette |
| `paper` | hairline ring + contact + ambient | Every document/page thumbnail and page in the viewer |
| `brand` | cobalt glow | Scan button and the one hero CTA per screen, never on lists |

In dark mode, every level is a 1 px white ring (5–8%) on a lighter tonal surface; `md`, `lg` and `paper` add a dark ambient shadow.
React Native (new architecture) accepts the same CSS strings via the `boxShadow` style prop.

## Type

Use system fonts only. Latin system UI comes first, then the CJK family **for the page language**. `tokens.css` switches it via
`:lang(zh-Hant)` and similar; React Native uses the platform default. Traditional Chinese UIs must list PingFang TC /
Microsoft JhengHei before SC / YaHei.

| Role | Size / line (CJK line) | Weight | Use |
|---|---|---|---|
| `display` | 34 / 41 (44) | 700 | Welcome hero, onboarding |
| `largeTitle` | 28 / 34 (38) | 700 | Mobile large titles; web page title on wide screens |
| `title` | 22 / 28 (32) | 600 | Web page titles, dialog hero, section heroes |
| `headline` | 17 / 24 (26) | 600 | Card titles, dialog titles, list-group headers on web |
| `body` | 17 mobile · 16 web / 24 (26–27) | 400 | Running text |
| `callout` | 16 / 22 (24) | 400 | Dense body, form fields on web |
| `secondary` | 15 / 21 (23) | 400 | Row titles (500), descriptions |
| `subhead` | 14 / 20 (21) | 500 | Nav items, buttons on web, grid card titles |
| `footnote` | 13 / 18 (20) | 400 | Metadata, helper text |
| `label` | 12 / 16 (18) | 500 | Pills, section labels, kbd |
| `caption` | 11 / 14 (16) | 500 | Tab bar labels (iOS), tiny counters |

Type rules:

- Negative tracking (`tracking`, em) applies to **Latin** headings only. CJK stays at 0; `tokens.css` resets it under `:lang(zh|ja|ko)`.
- Use tabular numerals (`font-variant-numeric: tabular-nums`) for counts, sizes, dates in tables and timers.
- Section labels are sentence case (CJK has no case). No ALL CAPS except for kbd glyphs.
- Do not go below 12 px for meaningful text (11 px only for tab-bar captions).

## Shape and space

- **Radii.** `paper` 4 for document thumbnails and pages; `xs` 6 for badges and kbd; `sm` 8 for nav and menu items;
  `control` 10 for web buttons, inputs and segmented controls; `md` 12 for mobile buttons, cards, menus and toasts;
  `lg` 16 for web cards, the content panel and dialogs; `card` 20 for mobile cards and the toolbox;
  `xl` 24 for mobile sheets, docks and hero art. A picture inside a card uses the card's radius minus the gap.
- **Spacing.** Spacing is 4-based (`space` / `--fs-space-*`). Gaps inside a card are 12–16; between cards 16–24;
  between page sections 32–48. Page margins are 16 (phone), 20 (large phone), 24 (tablet), and 32 (web content panel).
- **Touch targets.** Touch targets are ≥ 44 pt on iOS, ≥ 48 dp on Android, and ≥ 32 px on web pointer UIs. The visual size may be smaller; extend the hit area.
- **Icons.** Icons use a 24 grid. Size 20 in lists and navigation, 24 default, 28 in the scan button. On web, use one stroke icon set
  (`packages/ui` `Icon`, 1.75 stroke). On mobile, use SF Symbols (iOS) and Material Symbols (Android). **Never emoji.**
  Tools use their illustrated icon (see Pictures).

## Brand

- **Mark.** The mark is a scan frame whose top-right corner opens into an outward line: files are free to leave.
  The path lives in `brandMark.path` (`packages/ui/src/brand.ts`), and the sources are `brand/mark.svg`, `brand/logo-tile.svg` and `brand/app-icon.svg`.
- **Tile.** The tile is a gradient rounded square (radius 22.5%) with the white mark at 65% scale, stroke 2.3.
  It is used for the web sidebar lockup (28 px), favicon, welcome hero, mobile onboarding and splash.
- **Lockup.** The lockup is the tile plus the wordmark (「自由掃描」 or "Freedomscan", `headline` 600, `text` colour), with an 10 px gap.
- **App icon.** The iOS and generic icon is a full-bleed gradient with the white mark (`assets/icon.png`). The Android adaptive icon uses a gradient background,
  a white foreground and a monochrome layer for themed icons. The splash uses the tile on `bg`.
- **Clear space.** Clear space around the mark is ≥ 25% of the tile size. Do not recolour the mark, except white, `text` or `primary`.

## Components (shared spec)

### Buttons

| Kind | Fill | Text | Elevation | Hover / pressed |
|---|---|---|---|---|
| primary | `primary` + `--fs-highlight` | `onPrimary` | `xs` | `primaryPressed`; press scale .97 |
| hero (scan, one per screen max) | gradient + highlight | white | `brand` | brightness 1.05, lift −1 px |
| secondary | `surface` | `text` | `xs` + 1 px `borderStrong` ring | `surface-hover` |
| tonal | `primarySubtle` | `primaryText` | none | `primarySubtleStrong` |
| ghost | transparent | `textSecondary` | none | `bgSecondary` (8% ink) |
| danger | `danger` + highlight | `onPrimary` | `xs` | darker |
| danger, quiet | `surface` | `danger` | `xs` + 1 px `borderStrong` ring | `dangerBg` |

- **Heights.** Web buttons are 40 (default) or 32 (small); icon-only buttons are 32 or 36 square with an `aria-label`. Mobile buttons are 50.
  Labels are `subhead` 500 on web and `headline` 600 on mobile.
- **Deleting and ending.** On a page the quiet one opens the question, so that it is never the loudest thing there. The filled one stands in the question and says what it does.
- **Disabled.** Use 40% opacity and no shadow.
- **Loading.** Show a spinner in place of the leading icon, keep the width fixed, and set `aria-busy`.

### Inputs

- **Shape.** Web inputs are 40 tall with `control` radius, a `surface` fill, a 1 px `borderControl` outline and a focus ring `--fs-focus-ring` plus border `primary`.
- **Search.** Search fields are a **sunken pill**: `bgSecondary` fill, no border, radius full, 36–40 tall, a leading search icon, and a trailing `⌘K` kbd chip on web.
- **Labels.** Labels sit above the field (`subhead`, `text`). Helper and error text sits below (`footnote`; errors in `danger` with an icon).
- **Switch (web).** 40 × 24. Off is a ring with a small grey thumb, on is a `primary` track with a full one: place and size say it without the colour, so no word stands beside it.
- **One of several (web).** Rows as wide as the group, at least 44 high, hairlines between them, a `primary` tick at the end of the chosen one and its name in 600.
  What has a look is shown instead of named: the three appearances are small pictures of the app in their own colours.

### Cards and groups

- **Card.** A card is a `surface` with `lg` radius and `sm` shadow, padded 16–20. In dark mode it is a `surface` with an `md` ring. No border in light mode.
- **List group.** A list group (settings, mobile lists) is a single card containing rows separated by hairlines (`border`, inset to the text start).
  The group title sits above it in `footnote` or `label` `textTertiary`.

### Document thumbnail (the signature element)

- **Paper.** The paper is always white (`paper`), uses `paper` radius 4 and `paper` shadow, keeps the true page aspect ratio, and has `object-fit: cover` from the top.
- **Well.** On grid cards the paper sits in a **well**: a `bg` / `bgSecondary` area with `md` radius and 16–20 padding, so white paper pops even inside a white panel.
- **Fallback.** While rendering or when there is no preview, show a paper with skeleton text lines (3–6 grey bars of varying width) instead of a blank sheet.
  A blank white rectangle is never acceptable.
- **Multi-page.** Multi-page documents show a second sheet peeking behind, offset 4/4 with `paper` shadow at 60%, plus a page-count badge (`label`, inverse pill).
- **Hover (web).** The well darkens one step, the paper lifts 2 px (`md`), and quick actions fade in (top-right, 28 px ghost icon buttons on a white pill).
- **Selected.** A 2 px `primary` ring on the well, plus a filled check badge at the top-left.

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

- **Top bar (`NavBar`).** The same on every screen that is not a tab; the system's header is used nowhere. `bg`, 58 high (iOS 46), back arrow in a 44 target, the title as `headline` on the left with an optional `label` line under it
  ("2026-12-22 · 3 頁 · 2.2MB"). The line also reports work in progress ("正在寫入 PDF"). Actions are 1–3 glyphs on the right; more go into a sheet.
- **Dock (`Dock`).** The bottom bar of document screens: `surface`, top corners `xl`, soft upward shadow, 64 high plus the safe area,
  3–5 actions as glyph over `caption`. At most one is the **hero**: a 48 gradient circle for what people come for (share).
  A row of suggestion pills may stand above the actions, chosen by the document's type.
- **Tab bar.** Four tabs plus the scan button (see Mobile screens). A `danger` dot on 我 when the backup failed or two versions wait for a decision, not when the phone is merely offline.
  A screen reader hears the reason with the name of the tab.
- **Sheet (`Sheet`).** `elevated`, top corners `xl`, grabber, title left and close right; drag down, tap outside or back closes it.
  Choices, menus and small forms open here. A sheet never opens on top of another one: the first closes.
- **Question (`ask`).** iOS shows its own alert. Android shows a card (radius 26, title 20, `callout` text) with the answers side by side when they are short,
  the safe answer on the left. The button names the action ("放棄", "移到回收桶"), never "OK".
- **Toast.** `inverse` pill above the dock or tab bar. It stays as long as it takes to read, 4 to 10 s: a second to notice it, 0.2 s for a Chinese character, 0.055 s for a letter,
  two more with a button (`toast-time.ts`). A touch removes it. At most one action (`復原`). A proposal ("以後…都自動放這裡？") has two answers and stays 16 s.
- **Work that takes time.** Under 300 ms: nothing. Up to 2 s: the button shows a spinner. Longer: `BusyOverlay` with the tool's scene, what is happening in words,
  a real progress bar and a cancel button.
- **Dark tools (`dark.tsx`).** Black canvas, controls `rgba(255,255,255,.11)`, inactive text at 68%, the active tool in the dark `primary`.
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
- **Toast.** `inverse` background, `onInverse` text, `md` radius, `lg` shadow, a leading status icon and an optional action in `brand.300`. Place it bottom-centre (web) or above the tab bar (mobile).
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

- **Background.** `bg` with a faint brand glow behind the top of the four tabs. Groups are `surface` cards with `card` radius (20) and `sm` shadow.
- **Tab bar.** `surface` with rounded top corners. Four tabs (首頁, 文件, 工具箱, 我) plus the raised **scan button**: a 64 gradient circle with the scan glyph, `brand` shadow
  and a `bg` ring. A long press on it opens the capture modes.
- **Home.** Brand row with the AI entry; the search field with the code scanner at its end; one card with eight tools (the person can choose which);
  one row of slim notices, only when there is something: a scan or an edit that is not finished, papers to look at, what runs out within a month, news of the person's own server;
  then recent documents as rows. Nothing asks for an account, a rating or money.
- **Documents.** Filter chips by kind, folders as **coloured folders with real pages sticking out**, then all documents as a paper grid or rows (remembered), sort in the section head.
- **Toolbox.** A bento: the AI banner, then sections by what people want to do (掃描, 格式轉換, 智慧識別, 編輯與保護, 學習與求職, 實用工具, 其他). Each section leads with one to three
  **picture cards** on hue tints and continues with a four-column grid of icons. The search field filters all tools, including by synonyms.
- **AI.** Four tabs (通用, 學習, 編輯, 美化); each row is icon, name, one line that says what comes back. A tool that works without a network carries the pill 離線可用.
- **Me.** The storage card on the brand gradient says first *where the files are* and how much room they take. Then four shortcuts (證件夾, 錯題本, 提醒, 回收桶) and grouped settings
  with coloured glyph tiles and a second line that tells what is inside.
- **Document.** Pages as paper on `bg`, page counter as a dark pill, suggestions by type, and the dock with share as hero.
  Tap a page for the full-screen viewer; hold it for the page manager.
- **Page manager.** Two-column grid, tick to select, hold to drag, the dock acts on the selection.
- **Camera.** Black. Flash, look, quality, grid and help on top; the live outline in `frameLocked` with its hint as a pill ("拿近一點", "別動，正在拍"); the mode dial with the selected mode in the middle;
  shutter 72 between import and the page counter. Taken pages fly into the counter.
- **Review.** The page on black, a strip of **looks rendered from this very page**, chips for what was found (glare, a cut corner) and what the mode can do
  (remove handwriting, blank paper, 1 : 1 copy), then crop, rotate, adjust, sort, retake and the one filled button "儲存". It says where the file goes before it goes there.
- **Editors.** The page stays put; tools open from the bottom. Every tool shows its effect on the page while it is set, undo and redo stand at the top, leaving asks only when something would be lost.
- **Onboarding.** The welcome *shows* the product: a live demo finds a page on a desk, straightens and cleans it. Then four picture cards for the use, the place for the files
  with nothing chosen beforehand, the camera with its reason, and the first scan. Every step can be skipped; nothing is asked twice.
- **Icons and splash.** `assets/icon.png`, `assets/splash-icon.png`, and on Android the two layers `assets/adaptive-*.png`; the front one is also the themed icon.
  Android's notifications wear the outline of the sign (`modules/fs-remind`).

## Motion

- **Durations.** Micro 120 ms (hover, press), normal 200 ms (enter), panel 300 ms. Use easing `--fs-ease` for entering and `--fs-ease-exit` for leaving.
  Exits run at about 70% of the entry duration.
- **Press.** Scale 0.97, restored on release. Do not change layout bounds.
- **Hover (web).** Cards lift 1–2 px with a shadow step. Only animate `transform`, `opacity`, `box-shadow` and `background-color`.
- **Lists.** First paint staggers 30 ms per item, for 8 items at most.
- **Reduced motion.** All durations drop to 0 except fades, and the press scale is 1.

## Dark mode

- **Surfaces.** Surfaces get lighter as they rise: canvas #0E0F13, then surface #181A20, then elevated #20232B. There are no big black shadows on cards.
- **Primary.** Primary lightens to #7D9BFF with dark text (`onPrimary` #0B1020).
- **Paper.** Paper stays white. Dim it slightly with `filter: brightness(.92)` on thumbnails only, never in the viewer.
- **Gradient.** The gradient is unchanged; the brand shadow becomes a softer glow.
- **Hues.** Tints turn into deep tones of the same hue (`hue.<name>.dark`), pictures stay as they are. Icons keep their colours.
- **Status bar.** Light content on the dark screens (camera, review, editors) even when the app is in light mode, and back when they close.

## Don't

- Use raw hex or ad-hoc shadows in components (use roles and tokens).
- Put a border and a shadow on the same light-mode card.
- Show more than one filled primary button per view, or put the gradient on text-heavy or small buttons.
- Use emoji as icons, mix icon sets, or mix filled and outline icons at one level.
- Use tinted full-width section backgrounds or coloured sidebars. Tints belong to cards.
- Put a hue on a button, or use a hue to say that something is wrong or done.
- Introduce a tool with a sentence where a picture of the result fits.
- Announce features that do not exist ("即將推出"), or show an entry that leads nowhere.
- Use the platform's default header, dialog or grey menu on a screen that has our own.
- Show blank white thumbnails, or truncate titles without a tooltip or full text.
- Draw a line through words, and leave a single character alone on the last line of a title.
- Say "saved" or "backed up" before it is true, or that something failed without saying why and what to do.
- Use English seed or demo content in a Chinese UI, or let counts disagree with lists.
