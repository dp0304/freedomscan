/**
 * Design tokens — "Quiet Paper" v2 (docs/design/visual-language.md, refines §12).
 *
 * - Documents are the hero: the UI sits on a soft canvas so white paper thumbnails stand out.
 * - Depth comes from layered soft shadows (light) and tonal surfaces (dark), not borders everywhere.
 * - One colour for actions (cobalt), nine hues for things, status colours for states.
 *
 * Plain objects so web (CSS vars in tokens.css), React Native and Astro can all consume them.
 * Keep semantic key names stable — apps read `semantic.light.*` / `--fs-*` everywhere.
 */

/** Brand scale (cobalt). 600 is the primary; 500 only for large shapes, focus rings and icons. */
export const brand = {
  50: "#EEF3FF",
  100: "#DCE6FF",
  200: "#BCCDFF",
  300: "#8FAAFF",
  400: "#6484FF",
  500: "#3F67FF", // 4.6:1 on white — large text, icons, focus ring
  600: "#2E5BFF", // 5.2:1 on white — buttons, links, selection
  700: "#2148E0", // 6.9:1 — pressed
  800: "#1C3BB5",
  900: "#172F8C",
} as const;

/** Cool neutral ink scale. */
export const ink = {
  0: "#FFFFFF",
  25: "#FAFBFC",
  50: "#F3F5FA", // canvas
  100: "#E8ECF4", // sunken: search fields, wells, segmented tracks
  200: "#E3E7EF", // hairlines
  300: "#CDD4E0", // strong borders, control outlines
  400: "#98A2B3", // disabled, placeholder icons — NOT for text
  500: "#5F697E", // tertiary text: 4.7:1 on ink100, 5.5:1 on white
  600: "#475467", // secondary text 7.7:1
  700: "#344054",
  800: "#1D2939",
  900: "#101828", // primary text 17.7:1
} as const;

/**
 * Hues of things: tools, folders, file kinds (never of a state or a button). `tint` is the card behind a scene,
 * `tint2` its second gradient stop, `text` is readable on both. White glyphs sit on `main` → `deep` and always
 * have their name next to them: `main` alone gives 3.1–5:1, amber 2.2:1.
 */
export const hue = {
  cobalt: { soft: "#8FACFF", main: "#3D68FF", deep: "#1F45D8", light: { tint: "#E7EEFF", tint2: "#D3E1FF", text: "#1E43D6" }, dark: { tint: "#1B2645", tint2: "#24345F", text: "#A9BCFF" } },
  violet: { soft: "#B9A1FF", main: "#7A5AF8", deep: "#5B35D9", light: { tint: "#EFEAFF", tint2: "#E0D6FF", text: "#5B35D9" }, dark: { tint: "#27204A", tint2: "#352B66", text: "#C4B5FD" } },
  emerald: { soft: "#5FDDA5", main: "#12A671", deep: "#067647", light: { tint: "#E0F7EC", tint2: "#C6F0DC", text: "#067647" }, dark: { tint: "#122E24", tint2: "#194234", text: "#75E0A7" } },
  coral: { soft: "#FFA08C", main: "#F6523F", deep: "#C9271A", light: { tint: "#FFECE8", tint2: "#FFDAD3", text: "#B42318" }, dark: { tint: "#3A1D1C", tint2: "#532724", text: "#FDA29B" } },
  amber: { soft: "#FFD36B", main: "#F79A0B", deep: "#C26406", light: { tint: "#FFF3DF", tint2: "#FFE6BC", text: "#93450A" }, dark: { tint: "#362713", tint2: "#4C3717", text: "#FEC84B" } },
  pink: { soft: "#FFA9D2", main: "#E63B9B", deep: "#B91C74", light: { tint: "#FFEAF5", tint2: "#FFD6EA", text: "#A8155F" }, dark: { tint: "#381A2D", tint2: "#50233F", text: "#FAA7E0" } },
  teal: { soft: "#6FE3D6", main: "#0FA396", deep: "#0B6E66", light: { tint: "#DEF7F4", tint2: "#C2EFEA", text: "#0B6E66" }, dark: { tint: "#112E2C", tint2: "#17423F", text: "#5FE9D0" } },
  sky: { soft: "#8ED6FF", main: "#1295E0", deep: "#0668A8", light: { tint: "#E2F3FF", tint2: "#C8E8FF", text: "#065986" }, dark: { tint: "#122C3F", tint2: "#184059", text: "#7CD4FD" } },
  ink: { soft: "#B7C0CE", main: "#667085", deep: "#3B4658", light: { tint: "#EDF0F6", tint2: "#DFE5EF", text: "#344054" }, dark: { tint: "#22262F", tint2: "#2D333F", text: "#CDD5DF" } },
} as const;
export type HueName = keyof typeof hue;

/** Raw palette kept for older imports (same names as v1). */
export const color = {
  light: {
    primary600: brand[600],
    primary700: brand[700],
    primary500: brand[500],
    primary50: brand[50],
    gray900: ink[900],
    gray700: ink[600],
    gray500: ink[400],
    gray300: ink[300],
    gray200: ink[200],
    gray50: ink[50],
    white: "#FFFFFF",
    success: "#067647",
    successBg: "#ECFDF3",
    warning: "#B54708",
    warningBg: "#FFFAEB",
    danger: "#D1281C",
    dangerBg: "#FEF3F2",
  },
  dark: {
    bg: "#0E0F13",
    surface: "#181A20",
    elevated: "#20232B",
    border: "#282C35",
    text: "#F2F4F7",
    textSecondary: "#B4BCC8",
    primary: "#7D9BFF",
    onPrimary: "#0B1020",
    success: "#47CD89",
    warning: "#FDB022",
    danger: "#F97066",
  },
} as const;

/** Semantic roles resolved per scheme — use these in components, never raw hex. */
export const semantic = {
  light: {
    bg: ink[50], // app canvas (screens, sidebar, document wells)
    bgSecondary: ink[100], // sunken fields, segmented tracks, thumbnail wells
    surface: "#FFFFFF", // cards, lists, content panel
    elevated: "#FFFFFF", // menus, popovers, sheets, dialogs (with shadow)
    border: ink[200],
    borderStrong: ink[300],
    borderControl: "#838C9D", // input / checkbox outlines: 3.4:1 on white (WCAG 1.4.11)
    text: ink[900],
    textSecondary: ink[600],
    textTertiary: ink[500],
    textDisabled: ink[400],
    primary: brand[600],
    primaryPressed: brand[700],
    primaryStrong: brand[500],
    primarySubtle: brand[50], // selected backgrounds, info tint
    primarySubtleStrong: brand[100], // selected hover, tonal icon tiles
    primaryText: "#1E43D6", // text/icons on primarySubtle (6.7:1)
    onPrimary: "#FFFFFF",
    success: color.light.success,
    successBg: color.light.successBg,
    warning: color.light.warning,
    warningBg: color.light.warningBg,
    danger: color.light.danger,
    dangerBg: color.light.dangerBg,
    focus: brand[500],
    overlay: "rgba(16,24,40,0.45)", // modal scrim
    paper: "#FFFFFF", // document paper (never inverted)
    inverse: ink[900], // toasts, tooltips
    onInverse: "#FFFFFF",
  },
  dark: {
    bg: color.dark.bg,
    bgSecondary: "#23262F",
    surface: color.dark.surface,
    elevated: color.dark.elevated,
    border: color.dark.border,
    borderStrong: "#343944",
    borderControl: "#6B7381",
    text: color.dark.text,
    textSecondary: color.dark.textSecondary,
    textTertiary: "#929CAC",
    textDisabled: "#5D6573",
    primary: color.dark.primary,
    primaryPressed: "#9DB3FF",
    primaryStrong: color.dark.primary,
    primarySubtle: "#1A2547",
    primarySubtleStrong: "#22305C",
    primaryText: "#A9BCFF",
    onPrimary: color.dark.onPrimary,
    success: color.dark.success,
    successBg: "#0F2A1D",
    warning: color.dark.warning,
    warningBg: "#2E2311",
    danger: color.dark.danger,
    dangerBg: "#34171A",
    focus: color.dark.primary,
    overlay: "rgba(0,0,0,0.6)",
    paper: "#FFFFFF",
    inverse: "#F2F4F7",
    onInverse: ink[900],
  },
} as const;
export type ColorScheme = keyof typeof semantic;
export type SemanticColor = keyof (typeof semantic)["light"];

/** Brand gradient for hero moments only: scan button, brand mark, onboarding art. */
export const gradient = {
  brand: { from: "#5B7CFF", via: brand[600], to: brand[700], angle: 135 },
  brandCss: `linear-gradient(135deg, #5B7CFF 0%, ${brand[600]} 55%, ${brand[700]} 100%)`,
} as const;

/**
 * Elevation. CSS box-shadow strings work on web and in React Native's `boxShadow` style
 * (new architecture). Dark mode relies on tonal surfaces; only overlays keep a shadow.
 */
export const shadow = {
  light: {
    xs: "0 1px 2px rgba(16,24,40,0.05)",
    sm: "0 1px 2px rgba(31,45,92,0.05), 0 4px 16px -6px rgba(31,45,92,0.10)",
    md: "0 6px 16px -4px rgba(16,24,40,0.10), 0 2px 4px -2px rgba(16,24,40,0.05)",
    lg: "0 16px 40px -8px rgba(16,24,40,0.16), 0 4px 12px -4px rgba(16,24,40,0.06)",
    paper: "0 0 0 1px rgba(16,24,40,0.06), 0 1px 2px rgba(16,24,40,0.06), 0 6px 14px -6px rgba(16,24,40,0.16)",
    brand: "0 8px 20px -6px rgba(46,91,255,0.45)",
  },
  dark: {
    xs: "0 0 0 1px rgba(255,255,255,0.05)",
    sm: "0 0 0 1px rgba(255,255,255,0.06)",
    md: "0 0 0 1px rgba(255,255,255,0.08), 0 8px 20px rgba(0,0,0,0.35)",
    lg: "0 0 0 1px rgba(255,255,255,0.08), 0 16px 40px rgba(0,0,0,0.5)",
    paper: "0 0 0 1px rgba(255,255,255,0.08), 0 6px 16px rgba(0,0,0,0.45)",
    brand: "0 8px 24px -6px rgba(125,155,255,0.35)",
  },
  /** v1 name, kept for older imports. */
  floating: "0 16px 40px -8px rgba(16,24,40,0.16), 0 4px 12px -4px rgba(16,24,40,0.06)",
} as const;

/** The camera UI is always dark (§12.2). Document thumbnails keep paper color. */
export const camera = {
  background: "#000000",
  hintPillBg: "rgba(0,0,0,0.6)",
  hintPillText: "#FFFFFF",
  frameIdle: "#FFFFFF",
  frameLocked: brand[400],
  shutter: "#FFFFFF",
  controlBg: "rgba(255,255,255,0.14)",
} as const;

/**
 * Type roles. Mobile sizes in pt (iOS) / sp (Android); web uses the same roles in px.
 * `tracking` is for Latin text only (em) — CJK keeps 0. `lineHeightCjk` ≥ 1.5×.
 */
export const typography = {
  display: { size: 34, lineHeight: 41, lineHeightCjk: 44, weight: "700", tracking: -0.022 },
  largeTitle: { size: 28, lineHeight: 34, lineHeightCjk: 38, weight: "700", tracking: -0.02 },
  title: { size: 22, lineHeight: 28, lineHeightCjk: 32, weight: "600", tracking: -0.014 },
  headline: { size: 17, lineHeight: 24, lineHeightCjk: 26, weight: "600", tracking: -0.01 },
  body: { size: 17, lineHeight: 24, lineHeightCjk: 27, weight: "400", tracking: -0.004 },
  bodyWeb: { size: 16, lineHeight: 24, lineHeightCjk: 26, weight: "400", tracking: -0.003 },
  callout: { size: 16, lineHeight: 22, lineHeightCjk: 24, weight: "400", tracking: -0.003 },
  secondary: { size: 15, lineHeight: 21, lineHeightCjk: 23, weight: "400", tracking: 0 },
  subhead: { size: 14, lineHeight: 20, lineHeightCjk: 21, weight: "500", tracking: 0 },
  footnote: { size: 13, lineHeight: 18, lineHeightCjk: 20, weight: "400", tracking: 0 },
  label: { size: 12, lineHeight: 16, lineHeightCjk: 18, weight: "500", tracking: 0.01 },
  caption: { size: 11, lineHeight: 14, lineHeightCjk: 16, weight: "500", tracking: 0.02 },
} as const;
export type TypeRole = keyof typeof typography;

/**
 * System fonts only (§12.3). Latin system font first, then the CJK family for the locale —
 * order matters: zh-Hant must list PingFang TC / JhengHei before SC / YaHei.
 */
const latin = `-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial`;
export const fontFamily = {
  web: `${latin}, "PingFang TC", "PingFang SC", "Hiragino Sans", "Microsoft JhengHei", "Microsoft YaHei", "Noto Sans CJK TC", "Noto Sans CJK SC", sans-serif`,
  byLocale: {
    "zh-Hant": `${latin}, "PingFang TC", "PingFang HK", "Noto Sans TC", "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif`,
    "zh-Hans": `${latin}, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`,
    ja: `${latin}, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", sans-serif`,
    ko: `${latin}, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif`,
  },
  mono: `ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace`,
} as const;

/** 4-based spacing scale (§12.4). */
export const space = [0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const;
export const pageMargin = { phone: 16, phoneLarge: 20, tablet: 24, web: 32 } as const;

/**
 * Radii: paper 4 (document thumbnails), xs 6 (badges, kbd), sm 8 (nav items, menu items),
 * control 10 (web buttons / inputs / segmented), md 12 (mobile buttons, cards, menus),
 * lg 16 (web cards, content panel, dialogs), card 20 (mobile cards, toolbox), xl 24 (mobile sheets, hero art).
 */
export const radius = { paper: 4, xs: 6, sm: 8, control: 10, md: 12, lg: 16, card: 20, xl: 24, full: 9999 } as const;

export const layout = {
  webColumns: 12,
  contentMaxWidth: 1200,
  sidebarWidth: 248,
  listWidth: 360,
  infoPanelWidth: 340,
  topBarHeight: 60,
  shellInset: 8, // gap between the window edge and the floating content panel (web)
  buttonHeight: { mobile: 50, web: 40, webSmall: 32 },
  minButtonWidth: 88,
  listRowHeight: 64,
  listThumb: { width: 36, height: 48 },
  gridThumbMin: 144, // web grid column min width: six in a row at 1280 px
  scanButton: 64,
  shutter: 72,
  chipHeight: 32,
  tabBarHeight: { ios: 49, android: 64 },
  touchTarget: { ios: 44, android: 48 },
  icon: { sm: 16, list: 20, default: 24, scanButton: 28 },
  iconStroke: 1.75,
  emptyIllustration: 120,
} as const;

/** §12.7 — honour prefers-reduced-motion by switching to fades. */
export const motion = {
  duration: { micro: 120, normal: 200, panel: 300, shutterFlash: 80, thumbFly: 250 },
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  easingExit: "cubic-bezier(0.3, 0, 1, 1)",
  pressScale: 0.97,
  toastMs: 4000,
} as const;

export const tokens = { brand, ink, hue, color, semantic, gradient, shadow, camera, typography, fontFamily, space, pageMargin, radius, layout, motion };
export default tokens;
