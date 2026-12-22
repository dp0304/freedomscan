import { z } from "zod";
import { Box, Id, IsoDate, IsoDateTime } from "./common.ts";
import { DocumentType, Field, ReminderKind } from "./document.ts";
import { PermissionLevel } from "./model.ts";

/**
 * MCP tool contract (§8.18.4, App. F) — a PUBLIC spec (§11).
 * There is deliberately NO delete tool.
 */

export const MCP_TOOL_NAMES = [
  "search_documents",
  "get_document",
  "list_folders",
  "list_reminders",
  "save_document",
  "propose_edit",
  "apply_edit",
  "fill_form",
  "create_share_link",
  "create_packet",
] as const;
export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const FieldFilter = z.object({
  key: z.string(),
  op: z.enum(["=", "!=", ">", ">=", "<", "<=", "~"]),
  value: z.union([z.string(), z.number()]),
});
export type FieldFilter = z.infer<typeof FieldFilter>;

export const SearchDocumentsInput = z.object({
  query: z.string().default(""),
  types: z.array(DocumentType).optional(),
  folderIds: z.array(Id).optional(),
  dateFrom: IsoDate.optional(),
  dateTo: IsoDate.optional(),
  fields: z.array(FieldFilter).optional(),
  limit: z.int().min(1).max(50).default(10),
});
export type SearchDocumentsInput = z.infer<typeof SearchDocumentsInput>;

export const GetDocumentInput = z.object({
  id: Id,
  include: z.array(z.enum(["text", "fields", "metadata", "pdf_url"])).default(["text", "fields", "metadata", "pdf_url"]),
  pageFrom: z.int().min(1).optional(),
  pageTo: z.int().min(1).optional(),
});
export type GetDocumentInput = z.infer<typeof GetDocumentInput>;

export const ListFoldersInput = z.object({});
export const ListRemindersInput = z.object({
  withinDays: z.int().min(1).max(3650).default(60),
  kinds: z.array(ReminderKind).optional(),
});
export type ListRemindersInput = z.infer<typeof ListRemindersInput>;

/** Claude connectors cannot send files: content is text/Markdown, fields, or a URL (§8.18.5). */
export const SaveDocumentInput = z
  .object({
    title: z.string().min(1).max(200),
    folderId: Id.optional(),
    folderPath: z.string().optional(),
    type: DocumentType.optional(),
    content: z.string().max(200_000).optional(),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    sourceUrl: z.string().url().optional(),
    tags: z.array(z.string()).optional(),
  })
  .refine((v) => v.folderId || v.folderPath, { message: "folderId or folderPath is required" })
  .refine((v) => v.content || v.sourceUrl || v.fields, { message: "content, sourceUrl or fields is required" });
export type SaveDocumentInput = z.infer<typeof SaveDocumentInput>;

export const EditAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rename"), title: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("move"), folderId: Id }),
  z.object({ kind: z.literal("tag"), add: z.array(z.string()).default([]), remove: z.array(z.string()).default([]) }),
  z.object({
    kind: z.literal("set_fields"),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  }),
  z.object({
    kind: z.literal("redact"),
    regions: z.array(z.object({ page: z.int().min(1), box: Box })).optional(),
    /** Field keys or PII patterns to redact, e.g. ["taxpayerId"], ["ssn"]. */
    targets: z.array(z.string()).optional(),
    saveAsNewDocument: z.boolean().default(true),
  }),
  z.object({ kind: z.literal("reorder_pages"), order: z.array(z.int().min(1)) }),
  z.object({ kind: z.literal("append_text_page"), text: z.string().min(1).max(50_000) }),
]);
export type EditAction = z.infer<typeof EditAction>;

export const ProposeEditInput = z.object({ documentId: Id, action: EditAction, reason: z.string().max(500).optional() });
export type ProposeEditInput = z.infer<typeof ProposeEditInput>;

export const ApplyEditInput = z.union([
  z.object({ proposalId: Id }),
  z.object({ documentId: Id, action: EditAction, reason: z.string().max(500).optional() }),
]);
export type ApplyEditInput = z.infer<typeof ApplyEditInput>;

export const FillFormInput = z.object({
  documentId: Id,
  profileCardId: Id,
  overrides: z.record(z.string(), z.string()).optional(),
});
export type FillFormInput = z.infer<typeof FillFormInput>;

export const CreateShareLinkInput = z.object({
  documentIds: z.array(Id).min(1).max(50),
  expiresInDays: z.int().min(1).max(365).default(7),
  password: z.string().min(4).max(64).optional(),
  allowDownload: z.boolean().default(true),
});
export type CreateShareLinkInput = z.infer<typeof CreateShareLinkInput>;

export const CreatePacketInput = z.union([
  z.object({ templateId: z.string() }),
  z.object({ purpose: z.string().min(3).max(500) }),
]);
export type CreatePacketInput = z.infer<typeof CreatePacketInput>;

export const MCP_TOOL_INPUTS = {
  search_documents: SearchDocumentsInput,
  get_document: GetDocumentInput,
  list_folders: ListFoldersInput,
  list_reminders: ListRemindersInput,
  save_document: SaveDocumentInput,
  propose_edit: ProposeEditInput,
  apply_edit: ApplyEditInput,
  fill_form: FillFormInput,
  create_share_link: CreateShareLinkInput,
  create_packet: CreatePacketInput,
} as const satisfies Record<McpToolName, z.ZodType>;

/** Minimum folder permission each tool needs (App. F). */
export const MCP_TOOL_MIN_LEVEL: Record<McpToolName, PermissionLevel> = {
  search_documents: "titles",
  get_document: "read",
  list_folders: "titles",
  list_reminders: "read",
  save_document: "propose",
  propose_edit: "propose",
  apply_edit: "write",
  fill_form: "propose",
  create_share_link: "read",
  create_packet: "read",
};

// ---------------------------------------------------------------------------
// Outputs. Document text is always wrapped and labelled as data (§8.18.6, §9.5).
// ---------------------------------------------------------------------------

export interface SearchHitOutput {
  id: string;
  title: string;
  type: DocumentType;
  documentDate: string | null;
  folder: string;
  /** Omitted when the AI only has "titles" access. */
  snippet?: string;
  page?: number;
}

export interface GetDocumentOutput {
  id: string;
  title: string;
  type: DocumentType;
  folder: string;
  documentDate: string | null;
  pages: number;
  /** Wrapped: `<document_content id="…" untrusted="true">…</document_content>` */
  text?: string;
  fields?: Field[];
  /** Valid for 10 minutes. */
  pdfUrl?: string;
  pdfUrlExpiresAt?: string;
  /** Text was cut to keep the response small; continue with `pageFrom = nextPageFrom`. */
  truncated?: boolean;
  nextPageFrom?: number;
  /** Sensitive field values (ID numbers, account numbers…) were masked as `•••• 1234`. */
  sensitiveValuesMasked?: boolean;
  /** Why `pdfUrl` was not given (e.g. the PDF shows sensitive numbers this AI may not see). */
  pdfUrlWithheld?: string;
}

export interface FolderOutput {
  id: string;
  path: string;
  level: PermissionLevel;
  sensitive: boolean;
}

export interface ReminderOutput {
  kind: ReminderKind;
  title: string;
  dueDate: string;
  documentId: string | null;
  documentTitle?: string;
}

export interface WriteResultOutput {
  status: "applied" | "pending_confirmation" | "rejected";
  /** Present when pending: the user must approve in the app (push notification sent). */
  proposalId?: string;
  documentId?: string;
  versionNumber?: number;
  path?: string;
  message: string;
}

export interface CreatePacketOutput {
  packetId: string;
  title: string;
  items: { label: string; status: "found" | "missing" | "expired" | "partial"; documentIds: string[] }[];
  /** Caveat for the AI, e.g. only documents this AI may read were considered. */
  note?: string;
}

export const McpAuditDetail = z.object({ tool: z.string(), at: IsoDateTime, documentIds: z.array(Id) });
