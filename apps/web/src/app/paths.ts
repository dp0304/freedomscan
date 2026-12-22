import type { IconName } from "@freedomscan/ui";
import type { Shortcut } from "@freedomscan/schema";

/** All in-app URLs in one place. */
export const paths = {
  home: "/",
  welcome: "/welcome",
  documents: "/documents",
  folder: (id: string) => `/documents?folder=${encodeURIComponent(id)}`,
  smartFolder: (id: string) => `/documents?smart=${encodeURIComponent(id)}`,
  tag: (tag: string) => `/documents?tag=${encodeURIComponent(tag)}`,
  review: "/documents?review=1",
  expiring: "/documents?expiring=1",
  doc: (id: string, opts: { page?: number; q?: string; field?: string } = {}) => {
    const sp = new URLSearchParams();
    if (opts.page) sp.set("page", String(opts.page));
    if (opts.q) sp.set("q", opts.q);
    if (opts.field) sp.set("field", opts.field);
    const qs = sp.toString();
    return `/d/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
  },
  search: (q?: string, semantic?: boolean) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (semantic) sp.set("semantic", "1");
    const qs = sp.toString();
    return `/search${qs ? `?${qs}` : ""}`;
  },
  upload: "/upload",
  trash: "/trash",
  tools: "/tools",
  tool: (id: ToolId) => `/tools/${id}`,
  packets: "/packets",
  packet: (id: string) => `/packets/${encodeURIComponent(id)}`,
  links: "/links",
  settings: (section?: SettingsSection) => (section ? `/settings/${section}` : "/settings"),
} as const;

export type SettingsSection =
  | "account"
  | "storage"
  | "ai"
  | "plans"
  | "family"
  | "profile-cards"
  | "home"
  | "language"
  | "appearance"
  | "privacy";

export const SETTINGS_SECTIONS: { id: SettingsSection; icon: IconName }[] = [
  { id: "account", icon: "user" },
  { id: "storage", icon: "cloud" },
  { id: "ai", icon: "sparkle" },
  { id: "plans", icon: "star" },
  { id: "family", icon: "users" },
  { id: "profile-cards", icon: "idCard" },
  { id: "home", icon: "home" },
  { id: "language", icon: "globe" },
  { id: "appearance", icon: "sun" },
  { id: "privacy", icon: "shield" },
];

/**
 * Tools page (§13.6). `ready` = works in this browser today; the rest show a calm "coming soon"
 * (or need an account for cloud AI). Titles/descriptions: `tools.<id>.title` / `tools.<id>.desc`.
 */
export type ToolSection = "pdf" | "recognize" | "study" | "ids" | "send";

export interface ToolInfo {
  id: ToolId;
  section: ToolSection;
  icon: IconName;
  ready: boolean;
  /** Some entries open another part of the app instead of a tool page. */
  href?: string;
}

export const TOOLS = [
  { id: "merge", section: "pdf", icon: "layers", ready: true },
  { id: "split", section: "pdf", icon: "scissors", ready: true },
  { id: "compress", section: "pdf", icon: "compress", ready: true },
  { id: "pdf-to-word", section: "pdf", icon: "document", ready: true },
  { id: "pdf-to-excel", section: "pdf", icon: "table", ready: true },
  { id: "pdf-to-ppt", section: "pdf", icon: "monitor", ready: true },
  { id: "images-to-pdf", section: "pdf", icon: "image", ready: true },
  { id: "pdf-to-images", section: "pdf", icon: "image", ready: true },
  { id: "protect", section: "pdf", icon: "lock", ready: true },
  { id: "watermark", section: "pdf", icon: "droplet", ready: true },
  { id: "pages", section: "pdf", icon: "pages", ready: true },
  { id: "sign", section: "pdf", icon: "pen", ready: true },
  { id: "fill-form", section: "pdf", icon: "form", ready: true },
  { id: "redact", section: "pdf", icon: "redact", ready: true },
  { id: "extract-text", section: "recognize", icon: "text", ready: true },
  { id: "table-to-excel", section: "recognize", icon: "table", ready: true },
  { id: "handwriting", section: "recognize", icon: "pen", ready: false },
  { id: "translate-photo", section: "recognize", icon: "translate", ready: true },
  { id: "translate-document", section: "recognize", icon: "translate", ready: true },
  { id: "exam-clean", section: "study", icon: "eraser", ready: true },
  { id: "mistake-book", section: "study", icon: "book", ready: true },
  { id: "book-scan", section: "study", icon: "book", ready: true },
  { id: "handouts", section: "study", icon: "layers", ready: false },
  { id: "id-card", section: "ids", icon: "idCard", ready: true },
  { id: "id-photo", section: "ids", icon: "portrait", ready: true },
  { id: "passport", section: "ids", icon: "passport", ready: true },
  { id: "packets", section: "send", icon: "packet", ready: true, href: "/packets" },
  { id: "inbox-links", section: "send", icon: "inbox", ready: true, href: "/links?tab=inbox" },
  { id: "share-links", section: "send", icon: "share", ready: true, href: "/links?tab=share" },
] as const satisfies readonly { id: string; section: ToolSection; icon: IconName; ready: boolean; href?: string }[];

export type ToolId = (typeof TOOLS)[number]["id"];

export const TOOL_SECTIONS: ToolSection[] = ["pdf", "recognize", "study", "ids", "send"];

export function toolInfo(id: string): ToolInfo | undefined {
  return (TOOLS as readonly ToolInfo[]).find((t) => t.id === id);
}

/** Home shortcuts (§7.4) → where they lead on the web. `handoff` = "Scan with phone". */
export const SHORTCUT_TARGETS: Record<Shortcut, { href?: string; action?: "handoff" | "upload"; icon: IconName }> = {
  exam_clean: { href: "/tools/exam-clean", icon: "eraser" },
  book_scan: { action: "handoff", icon: "book" },
  extract_text: { href: "/tools/extract-text", icon: "text" },
  mistake_book: { href: "/tools/mistake-book", icon: "book" },
  scan: { action: "handoff", icon: "scan" },
  pdf_to_word: { href: "/tools/pdf-to-word", icon: "document" },
  table_to_excel: { href: "/tools/table-to-excel", icon: "table" },
  sign: { href: "/tools/sign", icon: "pen" },
  scan_receipt: { action: "handoff", icon: "receipt" },
  scan_bill: { action: "handoff", icon: "receipt" },
  scan_id: { action: "handoff", icon: "idCard" },
  expiring: { href: "/documents?expiring=1", icon: "clock" },
  id_front_back: { href: "/tools/id-card", icon: "idCard" },
  id_photo: { href: "/tools/id-photo", icon: "portrait" },
  packet: { href: "/packets", icon: "packet" },
  compress_to_size: { href: "/tools/compress", icon: "compress" },
};
