import type {
  DocumentDetail,
  DocumentMeta,
  DocumentSource,
  DocumentSummary,
  DocumentType,
  Field,
  Folder,
  Mistake,
  Packet,
  Page,
  ProfileCard,
  Reminder,
  RouteBody,
  SearchHit,
  SearchRequest,
  SmartFolder,
} from "@freedomscan/schema";

/** `GET /v1/documents` query + local-only conveniences. */
export interface DocumentQuery {
  folderId?: string;
  /** Include documents in subfolders of `folderId` (default true on the web, like a file browser tree). */
  includeSubfolders?: boolean;
  tag?: string;
  type?: DocumentType;
  needsReview?: boolean;
  sensitive?: boolean;
  sort?: "document_date" | "captured_at" | "title";
  cursor?: string;
  limit?: number;
}

export interface CreateDocumentInput {
  /** The PDF (with or without embedded document.json). */
  file: Blob;
  fileName: string;
  title: string;
  type: DocumentType;
  folderId: string;
  pages: number;
  fields?: Field[];
  tags?: string[];
  documentDate?: string | null;
  source: DocumentSource;
  sensitivity?: "normal" | "sensitive";
  needsReview?: boolean;
  typeConfidence?: number;
  language?: string;
  /** Text per page (from the PDF text layer / OCR) for local search. */
  text?: { page: number; text: string }[];
  /** Reminders derived from fields (core.generateReminders). */
  reminders?: Omit<Reminder, "id" | "documentId">[];
  /** Version label, e.g. "Original" (exam papers, §8.6). */
  versionLabel?: string;
  meta?: Partial<DocumentMeta>;
}

export type RouteQuery<R extends "GET /v1/mistakes"> = NonNullable<import("@freedomscan/schema").ApiRoutes[R] extends { query: infer Q } ? Q : never>;
export type MistakeOutcome = RouteBody<"POST /v1/mistakes/:id/review">["outcome"];

export type DocumentPatch = RouteBody<"PATCH /v1/documents/:id"> & { sensitivity?: "normal" | "sensitive"; needsReview?: boolean };

export interface NewVersionInput {
  file: Blob;
  reason: string;
  label?: string;
  pages?: number;
  text?: { page: number; text: string }[];
}

/**
 * Everything the library screens need. Two implementations:
 *  - LocalDataSource: IndexedDB in this browser, no account ("local mode").
 *  - ApiDataSource: a Freedomscan server (Freedomscan Cloud, remote-access drives, self-hosted).
 * Account-only features (share links, inbox links, family, AI connections…) live in AccountServices.
 */
export interface DataSource {
  readonly kind: "local" | "api";
  /** Human label of where documents live, for "Saved to …" copy. */
  readonly storageLabel: string;

  listFolders(): Promise<Folder[]>;
  createFolder(input: { name: string; parentId: string | null; sensitive?: boolean }): Promise<Folder>;
  updateFolder(id: string, patch: { name?: string; parentId?: string | null; sensitive?: boolean }): Promise<Folder>;

  listDocuments(query?: DocumentQuery): Promise<Page<DocumentSummary>>;
  getDocument(id: string): Promise<DocumentDetail>;
  /** PDF bytes of the current (or given) version. */
  getDocumentFile(id: string, version?: number): Promise<Uint8Array>;
  getDocumentText(id: string): Promise<{ page: number; text: string }[]>;
  createDocument(input: CreateDocumentInput): Promise<DocumentDetail>;
  updateDocument(id: string, patch: DocumentPatch): Promise<DocumentDetail>;
  addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail>;
  restoreVersion(id: string, number: number): Promise<DocumentDetail>;
  trashDocument(id: string): Promise<{ trashedAt: string }>;
  restoreDocument(id: string): Promise<DocumentSummary>;
  listTrash(): Promise<DocumentSummary[]>;
  /** Permanently delete from Trash (local mode; the server purges after 30 days). */
  purgeDocument(id: string): Promise<void>;
  batch(input: RouteBody<"POST /v1/documents/batch">): Promise<{ ok: number; failed: string[] }>;
  listTags(): Promise<{ name: string; count: number }[]>;

  search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null }>;
  listSmartFolders(): Promise<SmartFolder[]>;
  createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder>;
  deleteSmartFolder(id: string): Promise<void>;

  listReminders(withinDays?: number): Promise<Reminder[]>;
  updateReminder(id: string, patch: Partial<Pick<Reminder, "enabled" | "leadTimes" | "dueDate">>): Promise<Reminder>;

  listPackets(): Promise<Packet[]>;
  getPacket(id: string): Promise<Packet>;
  createPacket(input: RouteBody<"POST /v1/packets">): Promise<Packet>;
  refreshPacket(id: string): Promise<Packet>;
  deletePacket(id: string): Promise<void>;

  // Mistake book (§8.6): spaced review of wrong answers cropped from exam papers.
  listMistakes(query?: RouteQuery<"GET /v1/mistakes">): Promise<Mistake[]>;
  createMistake(input: RouteBody<"POST /v1/mistakes">): Promise<Mistake>;
  reviewMistake(id: string, outcome: MistakeOutcome): Promise<Mistake>;

  listProfileCards(): Promise<ProfileCard[]>;
  createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard>;
  updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard>;
  deleteProfileCard(id: string): Promise<void>;

  /** Subscribe to any change (documents, folders, …) — screens refetch. Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}
