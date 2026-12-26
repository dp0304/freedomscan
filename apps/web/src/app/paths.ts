import type { IconName } from "@freedomscan/ui";
import type { IconArt, SceneArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";
import type { Shortcut } from "@freedomscan/schema";
import type { MessageKey } from "../i18n/messages.ts";

/** All in-app URLs in one place. */
export const paths = {
  home: "/",
  welcome: "/welcome",
  /** Signing in, and back to where that was needed. */
  signIn: (next?: string) => `/welcome?step=signin${next && next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`,
  documents: "/documents",
  folder: (id: string) => `/documents?folder=${encodeURIComponent(id)}`,
  smartFolder: (id: string) => `/documents?smart=${encodeURIComponent(id)}`,
  tag: (tag: string) => `/documents?tag=${encodeURIComponent(tag)}`,
  review: "/documents?review=1",
  expiring: "/documents?expiring=1",
  reminders: "/reminders",
  doc: (id: string, opts: { page?: number; q?: string; field?: string; /** One of its reminders, to be written; "new": another one. */ reminder?: string } = {}) => {
    const sp = new URLSearchParams();
    if (opts.page) sp.set("page", String(opts.page));
    if (opts.q) sp.set("q", opts.q);
    if (opts.field) sp.set("field", opts.field);
    if (opts.reminder) sp.set("reminder", opts.reminder);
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
  /** The tools for a document of the library, and one of them with that document in it. */
  toolsFor: (docId: string) => `/tools?doc=${encodeURIComponent(docId)}`,
  tool: (id: ToolId, docId?: string) => `/tools/${id}${docId ? `?doc=${encodeURIComponent(docId)}` : ""}`,
  /** Two versions of a document beside each other. */
  versions: (docId: string, from: number, to: number) => `/tools/compare?doc=${encodeURIComponent(docId)}&from=${from}&to=${to}`,
  packets: "/packets",
  packet: (id: string) => `/packets/${encodeURIComponent(id)}`,
  links: "/links",
  /** What AI connections ask for. The server's notifications link to one of them. */
  requests: (id?: string) => (id ? `/proposals/${encodeURIComponent(id)}` : "/proposals"),
  settings: (section?: SettingsSection) => (section ? `/settings/${section}` : "/settings"),
  /** The filing rules; with one of them open, or a new one made from a document. */
  rules: (open: { edit?: string; like?: string } = {}) => `/settings/rules${open.edit ? `?edit=${encodeURIComponent(open.edit)}` : open.like ? `?like=${encodeURIComponent(open.like)}` : ""}`,
} as const;

export type SettingsSection =
  | "account"
  | "storage"
  | "ai"
  | "plans"
  | "family"
  | "rules"
  | "profile-cards"
  | "home"
  | "language"
  | "appearance"
  | "privacy";

export const SETTINGS_SECTIONS: { id: SettingsSection; icon: IconName; hue: HueName }[] = [
  { id: "account", icon: "user", hue: "cobalt" },
  { id: "storage", icon: "cloud", hue: "sky" },
  { id: "ai", icon: "sparkle", hue: "violet" },
  { id: "plans", icon: "star", hue: "amber" },
  { id: "family", icon: "users", hue: "emerald" },
  { id: "rules", icon: "smartFolder", hue: "amber" },
  { id: "profile-cards", icon: "idCard", hue: "pink" },
  { id: "home", icon: "home", hue: "coral" },
  { id: "language", icon: "globe", hue: "teal" },
  { id: "appearance", icon: "sun", hue: "amber" },
  { id: "privacy", icon: "shield", hue: "ink" },
];

/**
 * Tools page (§13.6): everything listed works in this browser. `art` and `hue` are the tool's face (the same as in
 * the phone app), `scene` the picture of its result. Titles/descriptions: `tools.<id>.title` / `tools.<id>.desc`.
 */
export type ToolSection = "pdf" | "picture" | "recognize" | "study" | "ids" | "send";

export interface ToolInfo {
  id: ToolId;
  section: ToolSection;
  icon: IconName;
  art: IconArt;
  hue: HueName;
  scene: SceneArt;
  /** Some entries open another part of the app instead of a tool page. */
  href?: string;
}

export const TOOLS = [
  { id: "merge", section: "pdf", icon: "layers", art: "merge", hue: "violet", scene: "merge" },
  { id: "split", section: "pdf", icon: "scissors", art: "split", hue: "amber", scene: "split" },
  { id: "compress", section: "pdf", icon: "compress", art: "compress", hue: "emerald", scene: "compress" },
  { id: "pdf-to-word", section: "pdf", icon: "document", art: "word", hue: "cobalt", scene: "word" },
  { id: "pdf-to-excel", section: "pdf", icon: "table", art: "excel", hue: "emerald", scene: "excel" },
  { id: "pdf-to-ppt", section: "pdf", icon: "monitor", art: "ppt", hue: "coral", scene: "ppt" },
  { id: "images-to-pdf", section: "pdf", icon: "image", art: "pdf", hue: "coral", scene: "to_pdf" },
  { id: "pdf-to-images", section: "pdf", icon: "image", art: "pages_to_images", hue: "sky", scene: "images" },
  { id: "protect", section: "pdf", icon: "lock", art: "encrypt", hue: "amber", scene: "encrypt" },
  { id: "watermark", section: "pdf", icon: "droplet", art: "watermark", hue: "sky", scene: "watermark" },
  { id: "pages", section: "pdf", icon: "pages", art: "pages", hue: "cobalt", scene: "pages" },
  { id: "sign", section: "pdf", icon: "pen", art: "sign", hue: "emerald", scene: "sign" },
  { id: "fill-form", section: "pdf", icon: "form", art: "fill_form", hue: "teal", scene: "fill_form" },
  { id: "redact", section: "pdf", icon: "redact", art: "redact", hue: "ink", scene: "redact" },
  { id: "compare", section: "pdf", icon: "layers", art: "compare", hue: "violet", scene: "compare" },
  { id: "erase", section: "picture", icon: "eraser", art: "erase", hue: "pink", scene: "erase" },
  { id: "collage", section: "picture", icon: "layers", art: "collage", hue: "pink", scene: "collage" },
  { id: "count", section: "picture", icon: "grid", art: "count", hue: "cobalt", scene: "count" },
  { id: "tamper", section: "picture", icon: "search", art: "tamper", hue: "coral", scene: "tamper" },
  { id: "extract-text", section: "recognize", icon: "text", art: "text", hue: "violet", scene: "text" },
  { id: "table-to-excel", section: "recognize", icon: "table", art: "excel", hue: "emerald", scene: "excel" },
  { id: "translate-photo", section: "recognize", icon: "translate", art: "translate", hue: "sky", scene: "translate" },
  { id: "translate-document", section: "recognize", icon: "translate", art: "translate", hue: "teal", scene: "same_layout" },
  { id: "invoice-to-excel", section: "recognize", icon: "receipt", art: "invoice", hue: "coral", scene: "invoice" },
  { id: "statement-to-excel", section: "recognize", icon: "table", art: "statement", hue: "emerald", scene: "statement" },
  { id: "formula", section: "recognize", icon: "text", art: "formula", hue: "violet", scene: "formula" },
  { id: "exam-clean", section: "study", icon: "eraser", art: "no_handwriting", hue: "pink", scene: "no_handwriting" },
  { id: "mistake-book", section: "study", icon: "book", art: "mistakes", hue: "amber", scene: "mistakes" },
  { id: "book-scan", section: "study", icon: "book", art: "book", hue: "amber", scene: "book" },
  { id: "id-card", section: "ids", icon: "idCard", art: "id_card", hue: "teal", scene: "id_card" },
  { id: "id-photo", section: "ids", icon: "portrait", art: "id_photo", hue: "sky", scene: "id_photo" },
  { id: "passport", section: "ids", icon: "passport", art: "customs", hue: "sky", scene: "passport" },
  { id: "customs", section: "ids", icon: "stamp", art: "copies", hue: "teal", scene: "carbon" },
  { id: "packets", section: "send", icon: "packet", art: "wallet", hue: "teal", scene: "packet", href: "/packets" },
  { id: "inbox-links", section: "send", icon: "inbox", art: "import_files", hue: "amber", scene: "import_files", href: "/links?tab=inbox" },
  { id: "share-links", section: "send", icon: "share", art: "send_pc", hue: "sky", scene: "send_pc", href: "/links?tab=share" },
] as const satisfies readonly (Omit<ToolInfo, "id"> & { id: string })[];

export type ToolId = (typeof TOOLS)[number]["id"];

export const TOOL_SECTIONS: ToolSection[] = ["pdf", "picture", "recognize", "study", "ids", "send"];

export function toolInfo(id: string): ToolInfo | undefined {
  return (TOOLS as readonly ToolInfo[]).find((t) => t.id === id);
}

/** Where a tool opens. */
export const toolPath = (id: ToolId, docId?: string) => toolInfo(id)?.href ?? paths.tool(id, docId);

/** The name of a tool, and the line that says what it does, among the texts. */
export const tk = (id: ToolId, part: "title" | "desc") => `tools.${id}.${part}` as MessageKey;

/** Home shortcuts (§7.4) → where they lead on the web. A tool goes by its own name and picture there; `scan` = with the phone, or with this device when it is one. */
export const SHORTCUT_TARGETS: Record<Shortcut, { tool: ToolId } | { href: string; art: IconArt } | { scan: true; art: IconArt }> = {
  exam_clean: { tool: "exam-clean" },
  book_scan: { scan: true, art: "book" },
  extract_text: { tool: "extract-text" },
  mistake_book: { tool: "mistake-book" },
  scan: { scan: true, art: "scan" },
  pdf_to_word: { tool: "pdf-to-word" },
  table_to_excel: { tool: "table-to-excel" },
  sign: { tool: "sign" },
  scan_receipt: { scan: true, art: "receipt" },
  scan_bill: { scan: true, art: "invoice" },
  scan_id: { scan: true, art: "id_card" },
  expiring: { href: paths.expiring, art: "wallet" },
  id_front_back: { tool: "id-card" },
  id_photo: { tool: "id-photo" },
  packet: { tool: "packets" },
  compress_to_size: { tool: "compress" },
};
