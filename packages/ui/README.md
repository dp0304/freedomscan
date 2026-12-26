# @freedomscan/ui

The look of Freedomscan: colours and sizes for every app, the pictures, and React components for the web app.
Plain React 19 + one CSS file on the design tokens. No CSS-in-JS, no runtime dependencies besides React.
What it should look like, and why: [`docs/design/visual-language.md`](../../docs/design/visual-language.md).

```ts
import "@freedomscan/ui/tokens.css";      // --fs-* custom properties, light + dark
import "@freedomscan/ui/components.css";  // styles for the components below
import { Button, Dialog, ToastProvider } from "@freedomscan/ui";
```

| Entry | What | Used by |
| --- | --- | --- |
| `.` | the components below, and the tokens | web app |
| `./tokens`, `./tokens.css` | colours, sizes, shadows, motion: the same values in TypeScript and CSS | every app; the phone takes the TypeScript |
| `./hues` | `folderHue`: which of the nine colours a folder has | phone, web app |
| `./brand`, `./brand/*` | the mark as a path, and as SVG files | web app, link pages, tools site |
| `./progress` | `useWorkBar`: a bar that says how far a piece of work is | link pages, tools site |
| `./art/icons/*.webp`, `./art/scenes/*.webp` | 68 icons of tools, 59 pictures | every app |
| `./art/native` | the same pictures for React Native | phone |

The pictures are drawn by code (`art/src`). `node packages/ui/art/build.mjs` makes the files again; it needs an installed
Chrome.

## Components

| Group | Exports |
| --- | --- |
| Basics | `Icon` (inline SVG set, `ICON_NAMES`), `Button`, `LinkButton`, `Kbd`, `Spinner`, `VisuallyHidden`, `cx` |
| Form | `TextField`, `TextAreaField`, `SelectField`, `Switch`, `Checkbox`, `RadioGroup`, `SegmentedControl`, `Slider`, `MenuButton` |
| Status | `FilterChip`, `Badge`, `SyncStatus`, `ProgressBar`, `Banner`, `EmptyArt`, `EmptyState` |
| Cards | `DocumentCard`, `ListRow` |
| Overlays | `Dialog` (modal, focus trap, Esc, restores focus), `BottomSheet`, `ConsentDialog`, `ToastProvider` / `useToast` (one line for 4 s unless told otherwise, with an answer such as Undo, or two) |
| Product | `PlanCard`, `PlanGrid`, `StorageOptionCard`, `AiAnswerCard` (citations + “AI-generated, may be wrong”), `AiChangeConfirm` |

Every component that shows text takes it as props or a `labels` object (defaults are English), so the
app translates through its own i18n. Links are rendered through an optional `renderLink` prop, so
the package doesn't depend on a router.

## Accessibility

Aimed at WCAG 2.2 AA: real buttons and inputs, visible focus (`--fs-focus`), labelled controls,
`aria-live` toasts, dialogs that trap and restore focus, `prefers-reduced-motion` respected, colours
only from the token palette (light and dark).

## Develop

```sh
pnpm --filter @freedomscan/ui typecheck
pnpm --filter @freedomscan/ui test      # Vitest + happy-dom + Testing Library
```
