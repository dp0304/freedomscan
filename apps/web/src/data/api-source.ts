import type {
  DocumentDetail,
  DocumentSummary,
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
import { DOCUMENT_SCHEMA_VERSION } from "@freedomscan/schema";
import type { ApiClient } from "../api/client.ts";
import { ApiRequestError } from "../lib/errors.ts";
import type { CreateDocumentInput, DataSource, DocumentPatch, DocumentQuery, MistakeOutcome, NewVersionInput, RouteQuery } from "./types.ts";

/**
 * Server-backed library (Freedomscan Cloud, a drive with remote access, or a self-hosted server).
 * Every call maps 1:1 to a route in packages/schema/src/api.ts.
 */
export class ApiDataSource implements DataSource {
  readonly kind = "api" as const;
  readonly storageLabel: string;
  private readonly api: ApiClient;
  private readonly listeners = new Set<() => void>();

  constructor(api: ApiClient, storageLabel = "Freedomscan Cloud") {
    this.api = api;
    this.storageLabel = storageLabel;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Mutations notify subscribers so open screens refetch. */
  private async mutate<T>(p: Promise<T>): Promise<T> {
    const out = await p;
    for (const l of this.listeners) l();
    return out;
  }

  listFolders(): Promise<Folder[]> {
    return this.api.call("GET /v1/folders");
  }

  createFolder(input: { name: string; parentId: string | null; sensitive?: boolean }): Promise<Folder> {
    return this.mutate(this.api.call("POST /v1/folders", { body: input }));
  }

  updateFolder(id: string, patch: { name?: string; parentId?: string | null; sensitive?: boolean }): Promise<Folder> {
    return this.mutate(this.api.call("PATCH /v1/folders/:id", { params: { id }, body: patch }));
  }

  listDocuments(q: DocumentQuery = {}): Promise<Page<DocumentSummary>> {
    return this.api.call("GET /v1/documents", {
      query: {
        ...(q.folderId ? { folderId: q.folderId } : {}),
        ...(q.tag ? { tag: q.tag } : {}),
        ...(q.type ? { type: q.type } : {}),
        ...(q.needsReview !== undefined ? { needsReview: q.needsReview } : {}),
        ...(q.sort ? { sort: q.sort } : {}),
        ...(q.cursor ? { cursor: q.cursor } : {}),
        ...(q.limit ? { limit: q.limit } : {}),
      },
    });
  }

  getDocument(id: string): Promise<DocumentDetail> {
    return this.api.call("GET /v1/documents/:id", { params: { id } });
  }

  async getDocumentFile(id: string, version?: number): Promise<Uint8Array> {
    const { url } = await this.api.call("GET /v1/documents/:id/file", {
      params: { id },
      query: version ? { version } : {},
    });
    const absolute = new URL(url, `${this.api.baseUrl}/`).toString();
    let res: Response;
    try {
      res = await fetch(absolute);
    } catch (e) {
      throw new ApiRequestError(0, "network", (e as Error).message);
    }
    if (!res.ok) throw new ApiRequestError(res.status, res.status === 404 ? "not_found" : "internal", res.statusText);
    return new Uint8Array(await res.arrayBuffer());
  }

  async getDocumentText(id: string): Promise<{ page: number; text: string }[]> {
    return (await this.api.call("GET /v1/documents/:id/text", { params: { id } })).pages;
  }

  createDocument(input: CreateDocumentInput): Promise<DocumentDetail> {
    const form = new FormData();
    form.append("file", input.file, input.fileName);
    // Optional document.json override (App. C); the server fills id/region/version/folder path.
    const meta = {
      schema: DOCUMENT_SCHEMA_VERSION,
      title: input.title,
      type: input.type,
      ...(input.language ? { language: input.language } : {}),
      documentDate: input.documentDate ?? null,
      source: input.source,
      folderId: input.folderId,
      tags: input.tags ?? [],
      ...(input.sensitivity ? { sensitivity: input.sensitivity } : {}),
      pages: input.pages,
      fields: input.fields ?? [],
      reminders: (input.reminders ?? []).map((r) => ({
        kind: r.kind,
        ...(r.fieldKey ? { fieldKey: r.fieldKey } : {}),
        dueDate: r.dueDate,
        leadTimes: r.leadTimes,
        enabled: r.enabled,
      })),
      ...(input.typeConfidence !== undefined ? { typeConfidence: input.typeConfidence } : {}),
      ...(input.versionLabel ? { versionLabel: input.versionLabel } : {}),
      ...input.meta,
    };
    form.append("meta", new Blob([JSON.stringify(meta)], { type: "application/json" }), "document.json");
    return this.mutate(this.api.call("POST /v1/documents", { body: form }));
  }

  updateDocument(id: string, patch: DocumentPatch): Promise<DocumentDetail> {
    const { sensitivity: _s, needsReview: _n, ...body } = patch;
    return this.mutate(this.api.call("PATCH /v1/documents/:id", { params: { id }, body }));
  }

  addVersion(id: string, input: NewVersionInput): Promise<DocumentDetail> {
    const form = new FormData();
    form.append("file", input.file, "document.pdf");
    form.append("reason", input.reason);
    if (input.label) form.append("label", input.label);
    return this.mutate(this.api.call("POST /v1/documents/:id/versions", { params: { id }, body: form }));
  }

  restoreVersion(id: string, number: number): Promise<DocumentDetail> {
    return this.mutate(this.api.call("POST /v1/documents/:id/versions/:number/restore", { params: { id, number: String(number) } }));
  }

  trashDocument(id: string): Promise<{ trashedAt: string }> {
    return this.mutate(this.api.call("DELETE /v1/documents/:id", { params: { id } }));
  }

  restoreDocument(id: string): Promise<DocumentSummary> {
    return this.mutate(this.api.call("POST /v1/documents/:id/restore", { params: { id } }));
  }

  listTrash(): Promise<DocumentSummary[]> {
    return this.api.call("GET /v1/trash");
  }

  /** The server purges Trash after 30 days; there is no "delete forever" route in v1. */
  async purgeDocument(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/trash/:id", { params: { id } }));
  }

  batch(input: RouteBody<"POST /v1/documents/batch">): Promise<{ ok: number; failed: string[] }> {
    return this.mutate(this.api.call("POST /v1/documents/batch", { body: input }));
  }

  listTags(): Promise<{ name: string; count: number }[]> {
    return this.api.call("GET /v1/tags");
  }

  search(req: SearchRequest): Promise<{ hits: SearchHit[]; nextCursor: string | null }> {
    return this.api.call("GET /v1/search", { query: req });
  }

  listSmartFolders(): Promise<SmartFolder[]> {
    return this.api.call("GET /v1/smart-folders");
  }

  createSmartFolder(input: { name: string; query: string }): Promise<SmartFolder> {
    return this.mutate(this.api.call("POST /v1/smart-folders", { body: input }));
  }

  async deleteSmartFolder(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/smart-folders/:id", { params: { id } }));
  }

  listReminders(withinDays?: number): Promise<Reminder[]> {
    return this.api.call("GET /v1/reminders", { query: withinDays ? { withinDays } : {} });
  }

  updateReminder(id: string, patch: Partial<Pick<Reminder, "enabled" | "leadTimes" | "dueDate">>): Promise<Reminder> {
    return this.mutate(this.api.call("PATCH /v1/reminders/:id", { params: { id }, body: patch }));
  }

  listPackets(): Promise<Packet[]> {
    return this.api.call("GET /v1/packets");
  }

  getPacket(id: string): Promise<Packet> {
    return this.api.call("GET /v1/packets/:id", { params: { id } });
  }

  createPacket(input: RouteBody<"POST /v1/packets">): Promise<Packet> {
    return this.mutate(this.api.call("POST /v1/packets", { body: input }));
  }

  refreshPacket(id: string): Promise<Packet> {
    return this.mutate(this.api.call("POST /v1/packets/:id/refresh", { params: { id } }));
  }

  /** No delete route in v1 (packets are kept with their hand-in history). */
  async deletePacket(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/packets/:id", { params: { id } }));
  }

  listMistakes(query: RouteQuery<"GET /v1/mistakes"> = {}): Promise<Mistake[]> {
    return this.api.call("GET /v1/mistakes", { query });
  }

  createMistake(input: RouteBody<"POST /v1/mistakes">): Promise<Mistake> {
    return this.mutate(this.api.call("POST /v1/mistakes", { body: input }));
  }

  reviewMistake(id: string, outcome: MistakeOutcome): Promise<Mistake> {
    return this.mutate(this.api.call("POST /v1/mistakes/:id/review", { params: { id }, body: { outcome } }));
  }

  listProfileCards(): Promise<ProfileCard[]> {
    return this.api.call("GET /v1/profile-cards");
  }

  createProfileCard(input: Omit<ProfileCard, "id" | "updatedAt">): Promise<ProfileCard> {
    return this.mutate(this.api.call("POST /v1/profile-cards", { body: input }));
  }

  updateProfileCard(id: string, patch: Partial<Omit<ProfileCard, "id">>): Promise<ProfileCard> {
    return this.mutate(this.api.call("PATCH /v1/profile-cards/:id", { params: { id }, body: patch }));
  }

  async deleteProfileCard(id: string): Promise<void> {
    await this.mutate(this.api.call("DELETE /v1/profile-cards/:id", { params: { id } }));
  }
}
