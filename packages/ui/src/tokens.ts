/**
 * Design tokens — "Green Room" (docs/design/visual-language.md, refines §12).
 *
 * - The ground is a soft gradient from forest to sage. What is read lies on it: white and pale lime cards.
 * - Colours next to each other make the layers; hardly any shadow and no lines around boxes.
 * - Lime for what can be pressed, black for the numbers that count, orange only for counters, warnings and errors.
 *
 * Plain objects so web (CSS vars in tokens.css), React Native and Astro can all consume them.
 * Keep semantic key names stable — apps read `semantic.light.*` / `--fs-*` everywhere.
 */

/** Brand scale, from pale lime to forest. 400 is the accent (`semantic.*.accent`), 800 the words on 50 and 100. */
export const brand = {
  50: "#F3FCE4",
  100: "#E9FAD0", // pale lime cards
  200: "#D6F4A4",
  300: "#C4F47B",
  400: "#B2EE57", // the accent: black words on it 13:1
  500: "#8FD63C",
  600: "#5A9A22",
  700: "#3D7516",
  800: "#2B5912", // 8:1 on white
  900: "#1A3A0B",
} as const;

/** Neutral scale with a little green in it. */
export const ink = {
  0: "#FFFFFF",
  25: "#FAFCF8",
  50: "#F2F6EF",
  100: "#E7EEE2",
  200: "#DFE7DA", // hairlines
  300: "#C6D2BF", // strong borders, control outlines
  400: "#93A18B", // disabled, placeholder icons — NOT for text
  500: "#53614D", // tertiary text: 6.5:1 on white
  600: "#3E4B39", // secondary text 9.2:1
  700: "#2F3B2B",
  800: "#1E281B",
  900: "#121A10", // primary text 17.8:1
} as const;

/**
 * Hues of things: tools, folders, file kinds (never of a state or a button). `tint` is the card behind a scene,
 * `tint2` its second gradient stop, `text` is readable on both. White glyphs sit on `main` → `deep`: ≥ 3:1 everywhere.
 *
 * The names are older than the colours and stayed, because every app and the documents' data use them:
 * cobalt is lime, violet pine, emerald leaf, coral sand, amber citron, pink mint, teal eucalyptus, sky sage, ink black.
 * None of them is red or orange: those are for what is wrong.
 */
export const hue = {
  cobalt: { soft: "#CDF589", main: "#5E9F22", deep: "#346B10", light: { tint: "#E9FAD0", tint2: "#D6F4A4", text: "#2B5912" }, dark: { tint: "#26381A", tint2: "#34501F", text: "#CFF791" } },
  violet: { soft: "#93BC93", main: "#3F7049", deep: "#21452A", light: { tint: "#E2EFDF", tint2: "#CBE1C8", text: "#22472B" }, dark: { tint: "#1B2F1F", tint2: "#264330", text: "#A9D6AE" } },
  emerald: { soft: "#A5E49A", main: "#3C9543", deep: "#1F642A", light: { tint: "#E1F6DD", tint2: "#C8EEC2", text: "#1D5E28" }, dark: { tint: "#193219", tint2: "#234824", text: "#98E49E" } },
  coral: { soft: "#EBDCB3", main: "#A0803F", deep: "#6B5023", light: { tint: "#F8F1DF", tint2: "#F0E4C3", text: "#65491A" }, dark: { tint: "#332B19", tint2: "#483C22", text: "#EAD6A3" } },
  amber: { soft: "#EFF283", main: "#8C9117", deep: "#5C600B", light: { tint: "#F8FACB", tint2: "#EDF19C", text: "#52550A" }, dark: { tint: "#2F3112", tint2: "#434617", text: "#E6EC7C" } },
  pink: { soft: "#BFF0D3", main: "#369C6D", deep: "#1C6746", light: { tint: "#DFF8E9", tint2: "#C2F0D5", text: "#195F40" }, dark: { tint: "#173125", tint2: "#204736", text: "#9CE8C1" } },
  teal: { soft: "#9DD4C2", main: "#388673", deep: "#1B584A", light: { tint: "#DBF1EA", tint2: "#BFE5D9", text: "#195345" }, dark: { tint: "#15302A", tint2: "#1E453C", text: "#94DECA" } },
  sky: { soft: "#C7DBBF", main: "#6D9062", deep: "#425F39", light: { tint: "#EBF2E7", tint2: "#D8E6D1", text: "#3A5632" }, dark: { tint: "#26331F", tint2: "#354A2D", text: "#C6DFBB" } },
  ink: { soft: "#A7B3A1", main: "#3A4437", deep: "#10160E", light: { tint: "#EDF0EB", tint2: "#DCE2D9", text: "#2A3327" }, dark: { tint: "#252D22", tint2: "#323C2F", text: "#D5DED0" } },
} as const;
export type HueName = keyof typeof hue;

/** Raw palette kept for older imports (same names as v1). */
export const color = {
  light: {
    primary600: brand[700],
    primary700: brand[800],
    primary500: brand[600],
    primary50: brand[50],
    gray900: ink[900],
    gray700: ink[600],
    gray500: ink[400],
    gray300: ink[300],
    gray200: ink[200],
    gray50: ink[50],
    white: "#FFFFFF",
    success: "#1D6929",
    successBg: "#E0F6DC",
    warning: "#854706",
    warningBg: "#FFF0D2",
    danger: "#B8330E",
    dangerBg: "#FFE0D4",
  },
  dark: {
    bg: "#131D11",
    surface: "#243423",
    elevated: "#2D3F2B",
    border: "#304030",
    text: "#F2F8EE",
    textSecondary: "#C0CEB9",
    primary: "#B9F25A",
    onPrimary: "#10180C",
    success: "#7FDD8E",
    warning: "#FFC46B",
    danger: "#FF9F80",
  },
} as const;

/** The same in both modes. */
const both = {
  accent: brand[400], // filled buttons, switches, the chosen one, progress
  accentPressed: brand[500],
  onAccent: "#10180D", // words and glyphs on the accent and on the brand gradient
  badge: "#CC3D12", // counters that want a look; nothing else is this orange
  onBadge: "#FFFEFC",
} as const;

/**
 * Semantic roles resolved per scheme — use these in components, never raw hex.
 * These are the colours of what lies on **light ground**: white and pale cards, sheets, paper (in dark mode: on dark
 * cards). What stands on the green ground itself has its own inks, `canvas`, and so have the bars, `forest`.
 */
export const semantic = {
  light: {
    bg: "#DDE8D6", // the pale ground of the web apps; the phone apps paint `canvas` instead
    bgSecondary: "#EAF1E6", // sunken fields, segmented tracks, thumbnail wells
    surface: "#FFFFFF", // cards, lists, content panel
    elevated: "#FFFFFF", // menus, popovers, sheets, dialogs (with shadow)
    border: ink[200],
    borderStrong: ink[300],
    borderControl: "#717D6B", // input / checkbox outlines: 4.3:1 on white (WCAG 1.4.11)
    text: ink[900],
    textSecondary: ink[600],
    textTertiary: ink[500],
    textDisabled: ink[400],
    primary: "#2F6112", // links, the chosen one, rings: words on white. Fills are `accent`
    primaryPressed: "#234A0D",
    primaryStrong: "#3D7516",
    primarySubtle: brand[100], // selected backgrounds, info tint
    primarySubtleStrong: brand[200], // selected hover, tonal icon tiles
    primaryText: brand[800], // text/icons on primarySubtle
    onPrimary: "#FFFFFF",
    success: color.light.success,
    successBg: color.light.successBg,
    warning: color.light.warning,
    warningBg: color.light.warningBg,
    danger: color.light.danger,
    dangerBg: color.light.dangerBg, // the light salmon that goes with the orange
    focus: "#3D7516",
    overlay: "rgba(12,18,10,0.55)", // modal scrim
    paper: "#FFFFFF", // document paper (never inverted)
    inverse: "#16260F", // toasts, tooltips, the block with the number that counts
    onInverse: "#FFFFFF",
    ...both,
  },
  dark: {
    bg: color.dark.bg,
    bgSecondary: "#304230",
    surface: color.dark.surface,
    elevated: color.dark.elevated,
    border: color.dark.border,
    borderStrong: "#43553F",
    borderControl: "#7C9274",
    text: color.dark.text,
    textSecondary: color.dark.textSecondary,
    textTertiary: "#B4C4AD",
    textDisabled: "#66775F",
    primary: color.dark.primary,
    primaryPressed: "#CFF791",
    primaryStrong: color.dark.primary,
    primarySubtle: "#2A3D19",
    primarySubtleStrong: "#37501F",
    primaryText: "#CFF791",
    onPrimary: color.dark.onPrimary,
    success: color.dark.success,
    successBg: "#18351D",
    warning: color.dark.warning,
    warningBg: "#3A2C12",
    danger: color.dark.danger,
    dangerBg: "#43200F",
    focus: color.dark.primary,
    overlay: "rgba(0,0,0,0.62)",
    paper: "#FFFFFF",
    inverse: "#F2F8EE",
    onInverse: ink[900],
    ...both,
  },
} as const;
export type ColorScheme = keyof typeof semantic;
export type SemanticColor = keyof (typeof semantic)["light"];

/**
 * The green ground of the phone apps: a gradient from `from` (top) to `to` (from 70% of the height on, so that bars at
 * the bottom can stand on one flat colour), and the inks for what stands on it. A pale sage in light mode, a deep forest
 * in dark mode. Every ink reaches 4.5:1 on all of it, on `quiet` and on `well`, and a colour never means two roles: the
 * app tells from it which role it was (`inkOn`).
 */
export const canvas = {
  light: {
    from: "#DFEFCB",
    to: "#C3D9B3",
    /** Second-rank cards, chips and the squares of glyph buttons: a lighter step between the ground and a white card. */
    quiet: "rgba(255,255,255,0.46)",
    /** Fields, tracks and wells. Made for every ground: a darker green on the canvas, a pale one on white, a lighter one on the bar. */
    well: "rgba(112,156,84,0.20)",
    hairline: "rgba(112,146,92,0.28)",
    hairlineStrong: "rgba(104,138,84,0.55)",
    text: "#14200F",
    textSecondary: "#33422D",
    textTertiary: "#3F4F38",
    textDisabled: "#7F9174",
    primary: "#28560E", // links and glyphs in use: never the lime, it would be gone
    primaryText: "#244D0C",
    borderControl: "#586951",
    success: "#14551E",
    warning: "#693702",
    danger: "#8F2608",
    focus: "#2F6510",
  },
  dark: {
    from: "#0E160D",
    to: "#1A2818",
    quiet: "rgba(255,255,255,0.06)",
    well: "rgba(160,196,142,0.14)",
    hairline: "rgba(160,190,146,0.16)",
    hairlineStrong: "rgba(160,190,146,0.30)",
    text: color.dark.text,
    textSecondary: color.dark.textSecondary,
    textTertiary: "#B4C4AD",
    textDisabled: "#66775F",
    primary: color.dark.primary,
    primaryText: "#CFF791",
    borderControl: "#7C9274",
    success: color.dark.success,
    warning: color.dark.warning,
    danger: color.dark.danger,
    focus: color.dark.primary,
  },
} as const;

/**
 * The deep forest green, in both modes: the bars at the bottom of a screen, and in light mode the few things that count
 * (the chosen one, the block with the number). It has light inks of its own.
 */
export const forest = {
  light: {
    ground: "#1E3318",
    text: "#FBFEF8",
    textSecondary: "#DCE8D5",
    textTertiary: "#CBDAC2",
    textDisabled: "#7E9473",
    primary: "#C3F56E",
    primaryText: "#D8FCA2",
    borderControl: "#9FB694",
    success: "#A9EDA6",
    warning: "#FFD596",
    danger: "#FFC0AB",
    focus: "#D3FA98",
  },
  dark: {
    ground: "#0D140C",
    text: color.dark.text,
    textSecondary: color.dark.textSecondary,
    textTertiary: "#B4C4AD",
    textDisabled: "#66775F",
    primary: color.dark.primary,
    primaryText: "#CFF791",
    borderControl: "#7C9274",
    success: color.dark.success,
    warning: color.dark.warning,
    danger: color.dark.danger,
    focus: color.dark.primary,
  },
} as const;

/** The chosen chip, tab, day or row mark. In light mode a pale lime would be lost on the pale ground, so it is the forest green there. */
export const chosen = {
  light: { fill: "#24401A", ink: "#EAFAD0" },
  dark: { fill: both.accent, ink: both.onAccent },
} as const;

/** Brand gradient for hero moments only: scan button, brand mark, the one hero button. Black on it, never white. */
export const gradient = {
  brand: { from: "#DDFCAA", via: brand[400], to: brand[500], angle: 150 },
  brandCss: `linear-gradient(150deg, #DDFCAA 0%, ${brand[400]} 48%, ${brand[500]} 100%)`,
} as const;

/** The slanted lines in the empty part of a progress bar: `gap` of the track, then `width` of `line`. */
export const hatch = { gap: 5, width: 1.25, light: "rgba(61,117,22,0.42)", dark: "rgba(185,242,90,0.38)" } as const;

/**
 * Elevation. CSS box-shadow strings work on web and in React Native's `boxShadow` style
 * (new architecture). Cards have next to none: their colour lifts them. Only overlays keep a real shadow.
 */
export const shadow = {
  light: {
    xs: "0 1px 1px rgba(18,26,16,0.04)",
    sm: "0 1px 2px rgba(18,26,16,0.05)",
    md: "0 6px 16px -6px rgba(12,18,10,0.22)",
    lg: "0 16px 40px -8px rgba(12,18,10,0.34), 0 4px 12px -4px rgba(12,18,10,0.14)",
    paper: "0 0 0 1px rgba(18,26,16,0.06), 0 1px 2px rgba(18,26,16,0.08), 0 6px 14px -6px rgba(18,26,16,0.22)",
    brand: "0 6px 18px -8px rgba(12,18,10,0.55)",
  },
  dark: {
    xs: "0 0 0 1px rgba(222,250,205,0.04)",
    sm: "0 0 0 1px rgba(222,250,205,0.05)",
    md: "0 0 0 1px rgba(222,250,205,0.08), 0 8px 20px rgba(0,0,0,0.35)",
    lg: "0 0 0 1px rgba(222,250,205,0.08), 0 16px 40px rgba(0,0,0,0.5)",
    paper: "0 0 0 1px rgba(255,255,255,0.08), 0 6px 16px rgba(0,0,0,0.45)",
    brand: "0 6px 20px -8px rgba(185,242,90,0.35)",
  },
  /** v1 name, kept for older imports. */
  floating: "0 16px 40px -8px rgba(12,18,10,0.34), 0 4px 12px -4px rgba(12,18,10,0.14)",
} as const;

/** The camera UI is always dark (§12.2). Document thumbnails keep paper color. */
export const camera = {
  background: "#000000",
  /** Behind a picture that does not fill its frame. */
  well: "#0A0E09",
  /** Panels of tools that rise from the bottom, and the small things that float over the picture. */
  panel: "#161E14",
  chip: "#243022",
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
  display: { size: 34, lineHeight: 41, lineHeightCjk: 44, weight: "400", tracking: -0.022 },
  largeTitle: { size: 28, lineHeight: 34, lineHeightCjk: 38, weight: "400", tracking: -0.02 },
  title: { size: 22, lineHeight: 28, lineHeightCjk: 32, weight: "500", tracking: -0.014 },
  headline: { size: 17, lineHeight: 24, lineHeightCjk: 26, weight: "500", tracking: -0.01 },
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
 * Radii: paper 4 (document thumbnails), xs 7 (counters, kbd), sm 10 (nav items, menu items),
 * control 13 (web buttons / inputs, glyph buttons, segmented), md 16 (tiles and fields inside a card, menus),
 * lg 20 (web cards, content panel, dialogs), card 24 (mobile cards, toolbox), xl 28 (mobile sheets, docks, hero art),
 * full for buttons with words, chips and labels.
 */
export const radius = { paper: 4, xs: 7, sm: 10, control: 13, md: 16, lg: 20, card: 24, xl: 28, full: 9999 } as const;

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

export const tokens = { brand, ink, hue, color, semantic, canvas, gradient, hatch, shadow, camera, typography, fontFamily, space, pageMargin, radius, layout, motion };
export default tokens;
