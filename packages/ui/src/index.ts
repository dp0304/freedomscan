/**
 * @freedomscan/ui — design tokens (§12, stable) + React web components (§12.6).
 *
 * Tokens: `@freedomscan/ui/tokens` (TS) and `@freedomscan/ui/tokens.css` (CSS variables).
 * Components: import from `@freedomscan/ui` and load the stylesheet once:
 *   import "@freedomscan/ui/tokens.css";
 *   import "@freedomscan/ui/components.css";
 * Components are locale-agnostic: every visible string is a prop with an English default,
 * so apps pass translated labels.
 */
export * from "./tokens.ts";

export { cx } from "./components/cx.ts";
export { Icon, ICON_NAMES, type IconName, type IconProps } from "./components/Icon.tsx";
export { Button, LinkButton, Spinner, VisuallyHidden, type ButtonProps, type ButtonVariant, type ButtonSize, type LinkButtonProps } from "./components/Button.tsx";
export {
  FilterChip,
  Badge,
  SyncStatus,
  DEFAULT_SYNC_LABELS,
  ProgressBar,
  Banner,
  EmptyState,
  type FilterChipProps,
  type BadgeProps,
  type Tone,
  type SyncStatusProps,
  type ProgressBarProps,
  type BannerProps,
  type BannerTone,
  type EmptyStateProps,
} from "./components/Status.tsx";
export {
  DocumentCard,
  ListRow,
  FieldRow,
  DEFAULT_FIELD_ROW_LABELS,
  type DocumentCardProps,
  type ListRowProps,
  type FieldRowProps,
  type FieldRowLabels,
  type RenderLink,
} from "./components/Cards.tsx";
export { Dialog, BottomSheet, ConsentDialog, type DialogProps, type ConsentDialogProps } from "./components/Dialog.tsx";
export { ToastProvider, useToast, type ToastApi, type ToastOptions, type ToastTone, type ToastProviderProps } from "./components/Toast.tsx";
export {
  PlanCard,
  PlanGrid,
  PLAN_GRID_HEADER,
  StorageOptionCard,
  DEFAULT_STORAGE_OPTION_LABELS,
  AiAnswerCard,
  DEFAULT_AI_ANSWER_LABELS,
  AiChangeConfirm,
  DEFAULT_AI_CHANGE_LABELS,
  type PlanCardProps,
  type PlanChoice,
  type Availability,
  type StorageOptionCardProps,
  type StorageOptionLabels,
  type AiAnswerCardProps,
  type AiAnswerLabels,
  type AnswerCitation,
  type AiChangeConfirmProps,
  type AiChangeLabels,
} from "./components/Product.tsx";
export {
  TextField,
  TextAreaField,
  SelectField,
  Switch,
  Checkbox,
  RadioGroup,
  SegmentedControl,
  MenuButton,
  type TextFieldProps,
  type TextAreaFieldProps,
  type SelectFieldProps,
  type SwitchProps,
  type CheckboxProps,
  type RadioGroupProps,
  type SegmentedControlProps,
  type MenuButtonProps,
  type MenuItem,
} from "./components/Form.tsx";
