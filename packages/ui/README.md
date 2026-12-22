# @freedomscan/ui

Shared React components for the Freedomscan web app and portal (§12 of the product design).
Plain React 19 + one CSS file on the design tokens. No CSS-in-JS, no runtime dependencies besides React.

```ts
import "@freedomscan/ui/tokens.css";      // --fs-* custom properties, light + dark (owned by the lead)
import "@freedomscan/ui/components.css";  // styles for the components below
import { Button, Dialog, ToastProvider, FieldRow } from "@freedomscan/ui";
```

## Components

| Group | Exports |
| --- | --- |
| Basics | `Icon` (inline SVG set, `ICON_NAMES`), `Button`, `LinkButton`, `Spinner`, `VisuallyHidden`, `cx` |
| Form | `TextField`, `TextAreaField`, `SelectField`, `Switch`, `Checkbox`, `RadioGroup`, `SegmentedControl`, `MenuButton` |
| Status | `FilterChip`, `Badge`, `SyncStatus`, `ProgressBar`, `Banner`, `EmptyState` |
| Cards | `DocumentCard`, `ListRow`, `FieldRow` (confidence, “Please confirm”, masked sensitive values with Show) |
| Overlays | `Dialog` (modal, focus trap, Esc, restores focus), `BottomSheet`, `ConsentDialog`, `ToastProvider` / `useToast` (with Undo actions) |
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
