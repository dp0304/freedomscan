/**
 * Design tokens — "clean & professional" (§12). One primary color; other colors only for status.
 * Plain objects so web (CSS vars in tokens.css), React Native and Astro can all consume them.
 */

export const color = {
  light: {
    primary600: "#3B5BDB", // buttons, links, selection — 5.7:1 on white
    primary700: "#364FC7", // pressed
    primary500: "#4C6EF5", // camera lock, large icons — NOT for small text (4.3:1)
    primary50: "#EDF2FF", // selected background
    gray900: "#212529", // primary text
    gray700: "#495057", // secondary text
    gray500: "#ADB5BD", // disabled icons — NOT for text
    gray300: "#DEE2E6", // strong borders
    gray200: "#E9ECEF", // dividers, card borders
    gray50: "#F8F9FA", // secondary background
    white: "#FFFFFF",
    success: "#1E6B2E",
    successBg: "#EBFBEE",
    warning: "#92400E",
    warningBg: "#FFF4E6",
    danger: "#C92A2A",
    dangerBg: "#FFF5F5",
  },
  dark: {
    bg: "#101113",
    surface: "#1A1B1E",
    elevated: "#25262B",
    border: "#2C2E33",
    text: "#F1F3F5",
    textSecondary: "#ADB5BD",
    primary: "#748FFC",
    onPrimary: "#101113",
    success: "#69DB7C",
    warning: "#FFC078",
    danger: "#FF8787",
  },
} as const;

/** Semantic roles resolved per scheme — prefer these in components. */
export const semantic = {
  light: {
    bg: color.light.white,
    bgSecondary: color.light.gray50,
    surface: color.light.white,
    elevated: color.light.white,
    border: color.light.gray200,
    borderStrong: color.light.gray300,
    text: color.light.gray900,
    textSecondary: color.light.gray700,
    textDisabled: color.light.gray500,
    primary: color.light.primary600,
    primaryPressed: color.light.primary700,
    primaryStrong: color.light.primary500,
    primarySubtle: color.light.primary50,
    onPrimary: color.light.white,
    success: color.light.success,
    successBg: color.light.successBg,
    warning: color.light.warning,
    warningBg: color.light.warningBg,
    danger: color.light.danger,
    dangerBg: color.light.dangerBg,
    focus: color.light.primary500,
  },
  dark: {
    bg: color.dark.bg,
    bgSecondary: color.dark.bg,
    surface: color.dark.surface,
    elevated: color.dark.elevated,
    border: color.dark.border,
    borderStrong: color.dark.border,
    text: color.dark.text,
    textSecondary: color.dark.textSecondary,
    textDisabled: "#5C5F66",
    primary: color.dark.primary,
    primaryPressed: "#91A7FF",
    primaryStrong: color.dark.primary,
    primarySubtle: "#1F2A4D",
    onPrimary: color.dark.onPrimary,
    success: color.dark.success,
    successBg: "#16261A",
    warning: color.dark.warning,
    warningBg: "#2B2116",
    danger: color.dark.danger,
    dangerBg: "#2C1A1A",
    focus: color.dark.primary,
  },
} as const;
export type ColorScheme = keyof typeof semantic;
export type SemanticColor = keyof (typeof semantic)["light"];

/** The camera UI is always dark (§12.2). Document thumbnails keep paper color + 1px border. */
export const camera = {
  background: "#000000",
  hintPillBg: "rgba(0,0,0,0.7)",
  hintPillText: "#FFFFFF",
  frameIdle: "#FFFFFF",
  frameLocked: color.light.primary500,
  shutter: "#FFFFFF",
} as const;

/** Mobile sizes in pt (iOS) / sp (Android); web body uses 16 (§12.3). */
export const typography = {
  largeTitle: { size: 28, lineHeight: 34, weight: "700" },
  title: { size: 22, lineHeight: 28, weight: "600" },
  headline: { size: 17, lineHeight: 24, weight: "600" },
  body: { size: 17, lineHeight: 22, lineHeightCjk: 26, weight: "400" },
  bodyWeb: { size: 16, lineHeight: 24, lineHeightCjk: 26, weight: "400" },
  secondary: { size: 15, lineHeight: 22, weight: "400" },
  footnote: { size: 13, lineHeight: 18, weight: "400" },
  label: { size: 12, lineHeight: 16, weight: "500" },
} as const;

/** System fonts only — no web fonts (fast, native, works in mainland China). */
export const fontFamily = {
  web: `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "PingFang SC", "PingFang TC", "Hiragino Sans", "Microsoft YaHei", "Microsoft JhengHei", "Yu Gothic", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK SC", "Noto Sans CJK TC", "Noto Sans CJK JP", "Noto Sans CJK KR", sans-serif`,
  mono: `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`,
} as const;

/** 4-based spacing scale (§12.4). */
export const space = [0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const;
export const pageMargin = { phone: 16, phoneLarge: 20, tablet: 24, web: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 16, full: 9999 } as const;

/** Only floating elements get a shadow; dark mode uses lighter surfaces instead. */
export const shadow = { floating: "0 2px 8px rgba(0,0,0,0.08)" } as const;

export const layout = {
  webColumns: 12,
  contentMaxWidth: 1200,
  sidebarWidth: 240,
  listWidth: 360,
  infoPanelWidth: 320,
  buttonHeight: { mobile: 48, web: 40 },
  minButtonWidth: 88,
  listRowHeight: 64,
  listThumb: { width: 40, height: 52 },
  scanButton: 64,
  shutter: 72,
  chipHeight: 32,
  touchTarget: { ios: 44, android: 48 },
  icon: { default: 24, list: 20, scanButton: 28 },
  emptyIllustration: 120,
} as const;

/** §12.7 — honour prefers-reduced-motion by switching to fades. */
export const motion = {
  duration: { micro: 120, normal: 200, panel: 300, shutterFlash: 80, thumbFly: 250 },
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  toastMs: 4000,
} as const;

export const tokens = { color, semantic, camera, typography, fontFamily, space, pageMargin, radius, shadow, layout, motion };
export default tokens;
