import type {
  DefaultFolderKey,
  DocumentDetail,
  DocumentSource,
  DocumentSummary,
  DocumentType,
  Field,
  FilingRule,
  Folder,
  ListedReminder,
  Mistake,
  Packet,
  Page,
  ProfileCard,
  Reminder,
  RouteBody,
  SearchHit,
  SearchRequest,
  SmartFolder,
  UseCase,
} from "@freedomscan/schema";
import type { KeptHabits } from "./habits.ts";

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
  /** When it came into the library, if that was not just now. */
  capturedAt?: string;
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
  /** When the file was made, if it lay somewhere else until now. */
  versionCreatedAt?: string;
  /** Somebody has put it into this folder already: rules that file documents leave it there. */
  filed?: boolean;
}

export type RouteQuery<R extends "GET /v1/mistakes"> = NonNullable<import("@freedomscan/schema").ApiRoutes[R] extends { query: infer Q } ? Q : never>;
export type MistakeOutcome = RouteBody<"POST /v1/mistakes/:id/review">["outcome"];

export type DocumentPatch = RouteBody<"PATCH /v1/documents/:id">;

export interface NewVersionInput {
  file: Blob;
  reason: string;
  /** The version it was made from: refused (409) when the pages have changed since. */
  basedOn?: number;
  label?: string;
  pages?: number;
  text?: { page: number; text: string }[];
  /** When it was made, if it lay somewhere else until now. */
  createdAt?: string;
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
  /** With the folders in it; its documents move to the inbox. Folders documents are filed into by themselves (`systemKey`) stay. */
  deleteFolder(id: string): Promise<{ moved: number }>;
  /** Folders for what somebody uses Freedomscan for; what is there already stays. */
  applyUses(uses: UseCase[]): Promise<void>;
  /** The folder for one kind of document (§7.3), made when the library has none yet. */
  defaultFolder?(key: DefaultFolderKey, year: number): Promise<Folder>;

  /** The first of them, as many as `limit` says. */
  listDocuments(query?: DocumentQuery): Promise<Page<DocumentSummary>>;
  /**
   * All that match, however many. While a long list is on its way from a server for the first time, `first` gets its
   * beginning and how many there are.
   */
  allDocuments(query?: Omit<DocumentQuery, "limit" | "cursor">, first?: (docs: DocumentSummary[], total: number) => void): Promise<DocumentSummary[]>;
  getDocument(id: string): Promise<DocumentDetail>;
  /** PDF bytes of the current (or given) version. */
  getDocumentFile(id: string, version?: number): Promise<Uint8Array>;
  getDocumentText(id: string): Promise<{ page: number; text: string }[]>;
  /** The first page as a small picture. null: there is none to be had. undefined: it has to be drawn from the PDF. */
  thumbnail(doc: DocumentSummary): Promise<Uint8Array | null | undefined>;
  /** The one that was drawn, for next time. */
  saveThumbnail(doc: DocumentSummary, picture: Uint8Array | null): Promise<void>;
  createDocument(input: CreateDocumentInput): Promise<DocumentDetail>;
  /** Comes before that, where a kind of paper takes somebody's consent (`app/SensitiveConsent.tsx`); throws when they said no. */
  beforeKeeping?: ((input: CreateDocumentInput) => Promise<void>) | undefined;
  updateDocument(id: string, patch: DocumentPatch): Promise<DocumentDetail>;
  addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail>;
  restoreVersion(id: string, number: number): Promise<DocumentDetail>;
  trashDocument(id: string): Promise<{ trashedAt: string }>;
  restoreDocument(id: string): Promise<DocumentSummary>;
  listTrash(): Promise<DocumentSummary[]>;
  /** Delete for good, before the 30 days in Trash are over. */
  purgeDocument(id: string): Promise<void>;
  /** The same with many documents. `onDone` hears now and then how many are behind it. */
  batch(input: RouteBody<"POST /v1/documents/batch">, onDone?: (count: number) => void): Promise<{ ok: number; failed: string[] }>;
  listTags(): Promise<{ name: string; count: number }[]>;

  /** `total`: how many there are in all, as far as the server says. */
  search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null; total?: number }>;
  /** Every document a query finds, the best first. */
  searchAll(q: string): Promise<DocumentSummary[]>;
  listSmartFolders(): Promise<SmartFolder[]>;
  createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder>;
  deleteSmartFolder(id: string): Promise<void>;

  /** Rules that file new documents (§8.8.5), in the order they are asked. */
  listRules(): Promise<FilingRule[]>;
  /** All of them as they are from now on, in their order. */
  saveRules(rules: readonly FilingRule[]): Promise<void>;
  /** The documents each of these rules fits, whatever the others say. */
  matchRules(rules: readonly FilingRule[]): Promise<DocumentSummary[][]>;
  /** Documents with what was read on them, the newest first; of a library on a server the last few dozen. Names to choose from, and what somebody does with their papers. */
  readDocuments(): Promise<DocumentDetail[]>;
  readonly habits: KeptHabits;

  /** What is due from today until then, and the missed questions of the mistake book; without a number all there are, those whose day has passed as well. */
  listReminders(withinDays?: number): Promise<ListedReminder[]>;
  /** An address calendars can subscribe to. Only a server has one: it answers while no browser is open. */
  calendarFeed?(): Promise<string | null>;
  updateReminder(id: string, patch: Partial<Pick<Reminder, "enabled" | "leadTimes" | "dueDate">>): Promise<Reminder>;

  listPackets(): Promise<Packet[]>;
  getPacket(id: string): Promise<Packet>;
  createPacket(input: RouteBody<"POST /v1/packets">): Promise<Packet>;
  refreshPacket(id: string): Promise<Packet>;
  deletePacket(id: string): Promise<void>;

  // Mistake book (§8.6). A question is a document of the type "mistake"; these are the notes beside a paper that were made before that.
  listMistakes(query?: RouteQuery<"GET /v1/mistakes">): Promise<Mistake[]>;
  createMistake(input: RouteBody<"POST /v1/mistakes">): Promise<Mistake>;
  reviewMistake(id: string, outcome: MistakeOutcome): Promise<Mistake>;
  /** For good: there is no trash for them. */
  deleteMistake(id: string): Promise<void>;

  listProfileCards(): Promise<ProfileCard[]>;
  createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard>;
  updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard>;
  deleteProfileCard(id: string): Promise<void>;

  /** Subscribe to any change (documents, folders, …) — screens refetch. Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** The library was changed by somebody else (a request of an AI that was allowed): screens refetch. */
  changed(): void;
  /** Asks quietly whether a phone or somebody else has changed something; screens refetch if so. Only a server has others. */
  look?(): Promise<void>;
}
