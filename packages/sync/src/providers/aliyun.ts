/**
 * 阿里云盘 Aliyun Drive provider (alipan open platform, openapi.alipan.com; §8.9.4). Stable
 * file ids, SHA-1 content hashes, poll-based change detection. Uploads: openFile/create with part
 * list → PUT each part to its pre-signed URL → openFile/complete. The open API cannot overwrite a
 * file in place, so a replacement is uploaded under a temporary hidden name, the old file goes to
 * the recycle bin and the new one is renamed (the file id changes).
 */
import { SyncError, codeForStatus, isSyncError, parseRetryAfter } from "../errors.ts";
import { HttpClient, type HttpOptions, jsonBody, toIso } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { isPathRef } from "../types.ts";
import { randomToken } from "../util/ids.ts";
import { basename, dirname, joinPath, normalizePath } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";
import { PollFeed, walkTree } from "./feeds.ts";

const API = "https://openapi.alipan.com";
const PART = 10 * 1024 * 1024;

export interface AliyunDriveOptions extends HttpOptions {
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  /** Drive to use; default: resource drive ("资源库") if present, else the default drive. */
  driveId?: string;
  /** Folder whose subtree `changes()` reports (provider path). Default "/". */
  root?: string;
  apiBase?: string;
}

export interface AliyunFile {
  file_id: string;
  parent_file_id?: string;
  name: string;
  type: "file" | "folder";
  size?: number;
  updated_at?: string;
  content_hash?: string;
  content_hash_name?: string;
  exist?: boolean;
  upload_id?: string;
  part_info_list?: { part_number: number; upload_url: string }[];
}

export function aliyunError(res: Response, text: string): SyncError {
  let code = "";
  let message = "";
  try {
    const j = JSON.parse(text) as { code?: string; message?: string };
    code = j.code ?? "";
    message = j.message ?? "";
  } catch {
    message = text.slice(0, 200);
  }
  let mapped = codeForStatus(res.status);
  if (/AccessToken(Invalid|Expired)|Unauthorized/i.test(code)) mapped = "auth_expired";
  else if (/QuotaExhausted|SpaceNotEnough|InsufficientSpace/i.test(code)) mapped = "quota_exceeded";
  else if (/^NotFound/i.test(code)) mapped = "not_found";
  else if (/AlreadyExist/i.test(code)) mapped = "conflict";
  else if (/TooManyRequests|Throttling/i.test(code)) mapped = "rate_limited";
  else if (/FileSizeExceed|SizeExceed/i.test(code)) mapped = "too_large";
  else if (/^Forbidden/i.test(code)) mapped = "forbidden";
  return new SyncError(mapped, `aliyun_drive: HTTP ${res.status} ${code} ${message}`.trim(), {
    status: res.status,
    providerCode: code,
    retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
  });
}

export class AliyunDriveProvider implements StorageProvider {
  readonly kind = "aliyun_drive" as const;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "poll",
    stableIds: true,
    serverSideTrash: true,
    trashRetentionDays: 10, // conservative; shorter than 30 days → engine keeps its own trash
    atomicWrites: true,
    contentHashAlgorithm: "sha1",
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly api: string;
  private driveIdP: Promise<string> | null = null;
  private readonly feed: PollFeed;

  constructor(private readonly opts: AliyunDriveOptions) {
    if (!opts.accessToken) throw new SyncError("invalid", "aliyun_drive: accessToken is required");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    this.http = new HttpClient({ ...opts, label: "aliyun_drive", mapError: aliyunError, authorize: this.token.authorize });
    this.api = (opts.apiBase ?? API).replace(/\/+$/, "");
    this.feed = new PollFeed(() => walkTree((p) => this.list(p), normalizePath(opts.root ?? "/")));
  }

  private post<T>(route: string, body: Record<string, unknown>, idempotent = false): Promise<T> {
    return this.token.run(() => this.http.json<T>(`${this.api}${route}`, { method: "POST", ...jsonBody(body), idempotent }));
  }

  private driveId(): Promise<string> {
    if (this.opts.driveId) return Promise.resolve(this.opts.driveId);
    this.driveIdP ??= this.post<{ default_drive_id: string; resource_drive_id?: string }>("/adrive/v1.0/user/getDriveInfo", {}, true).then(
      (r) => r.resource_drive_id || r.default_drive_id,
      (e: unknown) => {
        this.driveIdP = null;
        throw e;
      },
    );
    return this.driveIdP;
  }

  private entry(f: AliyunFile, path: string): RemoteEntry {
    const folder = f.type === "folder";
    const sha1 = !folder && f.content_hash && (f.content_hash_name ?? "sha1").toLowerCase() === "sha1" ? f.content_hash.toLowerCase() : undefined;
    return {
      id: f.file_id,
      path,
      name: f.name,
      kind: folder ? "folder" : "file",
      size: folder ? 0 : (f.size ?? 0),
      modifiedAt: toIso(f.updated_at),
      ...(folder ? {} : { etag: sha1 ?? f.updated_at ?? f.file_id }),
      ...(sha1 ? { contentHash: `sha1:${sha1}` } : {}),
      ...(f.parent_file_id ? { parentId: f.parent_file_id } : {}),
    };
  }

  private async byPath(path: string): Promise<AliyunFile | null> {
    const p = normalizePath(path);
    if (p === "/") return { file_id: "root", name: "", type: "folder" };
    try {
      return await this.post<AliyunFile>("/adrive/v1.0/openFile/get_by_path", { drive_id: await this.driveId(), file_path: p }, true);
    } catch (e) {
      if (isSyncError(e, "not_found")) return null;
      throw e;
    }
  }

  private async byId(id: string): Promise<AliyunFile> {
    return this.post<AliyunFile>("/adrive/v1.0/openFile/get", { drive_id: await this.driveId(), file_id: id }, true);
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const base = normalizePath(path);
    const folder = await this.byPath(base);
    if (!folder || folder.type !== "folder") throw new SyncError("not_found", `aliyun_drive: ${base} not found`);
    const out: RemoteEntry[] = [];
    let marker: string | undefined;
    do {
      const r: { items: AliyunFile[]; next_marker?: string } = await this.post(
        "/adrive/v1.0/openFile/list",
        { drive_id: await this.driveId(), parent_file_id: folder.file_id, limit: 100, ...(marker ? { marker } : {}), order_by: "name", order_direction: "ASC" },
        true,
      );
      for (const f of r.items) out.push(this.entry(f, joinPath(base, f.name)));
      marker = r.next_marker || undefined;
    } while (marker);
    return out;
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    const f = await this.byPath(p);
    return f ? this.entry(f, p) : null;
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    const id = isPathRef(idOrPath) ? (await this.byPath(idOrPath))?.file_id : idOrPath;
    if (!id) throw new SyncError("not_found", `aliyun_drive: ${idOrPath} not found`);
    const { url } = await this.post<{ url: string }>("/adrive/v1.0/openFile/getDownloadUrl", { drive_id: await this.driveId(), file_id: id }, true);
    // Pre-signed URL: adding Authorization would break the signature.
    return this.http.bytes(url, { noAuth: true });
  }

  private async upload(parentId: string, name: string, bytes: Uint8Array, mode: "refuse" | "auto_rename"): Promise<AliyunFile> {
    const driveId = await this.driveId();
    const parts: Uint8Array[] = [];
    for (let i = 0; i < Math.max(bytes.length, 1); i += PART) parts.push(bytes.subarray(i, i + PART));
    const created = await this.post<AliyunFile>("/adrive/v1.0/openFile/create", {
      drive_id: driveId,
      parent_file_id: parentId,
      name,
      type: "file",
      check_name_mode: mode,
      size: bytes.length,
      part_info_list: parts.map((_, i) => ({ part_number: i + 1 })),
    });
    if (created.exist) throw new SyncError("conflict", `aliyun_drive: ${name} already exists`);
    for (const info of created.part_info_list ?? []) {
      // Pre-signed OSS URL: no Authorization and no Content-Type (both are part of the signature).
      await this.http.request(info.upload_url, { method: "PUT", noAuth: true, body: parts[info.part_number - 1]!, idempotent: true });
    }
    return this.post<AliyunFile>("/adrive/v1.0/openFile/complete", { drive_id: driveId, file_id: created.file_id, upload_id: created.upload_id });
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const parent = await this.mkdir(dirname(p));
    const existing = await this.byPath(p);
    if (existing?.type === "folder") throw new SyncError("conflict", `aliyun_drive: ${p} is a folder`);
    if (opts.ifNoneMatch === "*" && existing) throw new SyncError("conflict", `aliyun_drive: ${p} already exists`);
    if (opts.ifMatch !== undefined && (!existing || this.entry(existing, p).etag !== opts.ifMatch)) {
      throw new SyncError("conflict", `aliyun_drive: ${p} changed remotely`);
    }
    if (!existing) return this.entry(await this.upload(parent.id, basename(p), bytes, "refuse"), p);
    // Replace: upload beside it, recycle the old file, rename the new one into place.
    const tmp = await this.upload(parent.id, `.${basename(p)}.${randomToken(4)}.uploading`, bytes, "refuse");
    await this.remove(existing.file_id);
    const renamed = await this.post<AliyunFile>("/adrive/v1.0/openFile/update", {
      drive_id: await this.driveId(),
      file_id: tmp.file_id,
      name: basename(p),
      check_name_mode: "refuse",
    });
    return this.entry({ ...tmp, ...renamed, name: basename(p) }, p);
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    const existing = await this.byPath(p);
    if (existing) {
      if (existing.type !== "folder") throw new SyncError("conflict", `aliyun_drive: ${p} is a file`);
      return this.entry(existing, p);
    }
    const parent = await this.mkdir(dirname(p));
    const f = await this.post<AliyunFile>("/adrive/v1.0/openFile/create", {
      drive_id: await this.driveId(),
      parent_file_id: parent.id === "/" ? "root" : parent.id,
      name: basename(p),
      type: "folder",
      check_name_mode: "refuse",
    });
    return this.entry({ ...f, type: "folder", name: basename(p) }, p);
  }

  async move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    const to = normalizePath(toPath);
    const id = isPathRef(idOrPath) ? (await this.byPath(idOrPath))?.file_id : idOrPath;
    if (!id) throw new SyncError("not_found", `aliyun_drive: ${idOrPath} not found`);
    const parent = await this.mkdir(dirname(to));
    const r = await this.post<{ file_id: string; exist?: boolean }>("/adrive/v1.0/openFile/move", {
      drive_id: await this.driveId(),
      file_id: id,
      to_parent_file_id: parent.id,
      check_name_mode: "refuse",
      new_name: basename(to),
    });
    if (r.exist) throw new SyncError("conflict", `aliyun_drive: ${to} already exists`);
    return this.entry(await this.byId(r.file_id || id), to);
  }

  async remove(idOrPath: string): Promise<void> {
    const id = isPathRef(idOrPath) ? (await this.byPath(idOrPath))?.file_id : idOrPath;
    if (!id) throw new SyncError("not_found", `aliyun_drive: ${idOrPath} not found`);
    await this.post("/adrive/v1.0/openFile/recyclebin/trash", { drive_id: await this.driveId(), file_id: id });
  }

  changes(cursor: string | null): Promise<ChangeSet> {
    return this.feed.changes(cursor);
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const r = await this.post<{ personal_space_info?: { used_size?: number; total_size?: number } }>("/adrive/v1.0/user/getSpaceInfo", {}, true);
    return { usedBytes: r.personal_space_info?.used_size ?? 0, totalBytes: r.personal_space_info?.total_size ?? null };
  }
}
