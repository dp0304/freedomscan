/**
 * 百度网盘 Baidu Netdisk provider (xpan open API; §8.9.4). Everything lives under the app folder
 * "/apps/<AppName>". Path-addressed, poll-based change detection. Uploads: precreate (4 MiB block
 * MD5 list) → superfile2 upload per block → create. Downloads: filemetas dlink, fetched with
 * `User-Agent: pan.baidu.com` — browsers cannot set that header (and the API has no CORS), so web
 * clients must go through the Freedomscan server (see README).
 */
import { SyncError, type SyncErrorCode } from "../errors.ts";
import { HttpClient, type HttpOptions, formBody, query, toIso } from "../http.ts";
import type { ChangeSet, ProviderCapabilities, RemoteEntry, StorageProvider, WriteOptions } from "../types.ts";
import { toHex } from "../util/bytes.ts";
import { md5Digest } from "../util/hash.ts";
import { buildMultipart } from "../util/multipart.ts";
import { basename, dirname, joinPath, normalizePath, relativeTo } from "../util/paths.ts";
import { BearerToken } from "./auth.ts";
import { PollFeed, walkTree } from "./feeds.ts";

const API = "https://pan.baidu.com/rest/2.0/xpan";
const PCS = "https://d.pcs.baidu.com/rest/2.0/pcs/superfile2";
const QUOTA = "https://pan.baidu.com/api/quota";
export const BAIDU_BLOCK = 4 * 1024 * 1024;

export interface BaiduOptions extends HttpOptions {
  accessToken: string;
  onAuthExpired?: () => Promise<string | null>;
  /** App folder, e.g. "/apps/Freedomscan" (provider path "/" maps here). */
  appRoot: string;
  /** Folder whose subtree `changes()` reports (provider path). Default "/". */
  root?: string;
}

export interface BaiduFile {
  fs_id: number;
  path: string;
  server_filename: string;
  size: number;
  server_mtime: number;
  isdir: number;
  md5?: string;
}

/** errno → SyncError code (xpan docs "错误码"). */
export function baiduErrorCode(errno: number): SyncErrorCode {
  switch (errno) {
    case -6:
    case 6:
    case 110:
    case 111:
    case 112:
      return "auth_expired";
    case -8:
    case 31061:
      return "conflict";
    case -9:
    case 31066:
      return "not_found";
    case -10:
    case 31112:
      return "quota_exceeded";
    case 31034:
    case 31023:
    case 9013:
      return "rate_limited";
    case 31064:
    case 4:
      return "forbidden";
    case -7:
    case 2:
    case 31062:
      return "invalid";
    default:
      return "server";
  }
}

interface BaiduReply {
  errno?: number;
  error_code?: number;
  error_msg?: string;
  errmsg?: string;
  info?: { errno?: number; path?: string }[];
}

function check<T extends BaiduReply>(r: T, what: string): T {
  let errno = r.errno ?? r.error_code ?? 0;
  if (errno === 12 && r.info?.length) errno = r.info.find((i) => i.errno)?.errno ?? errno; // batch failure
  if (errno !== 0) {
    throw new SyncError(baiduErrorCode(errno), `baidu_netdisk: ${what} failed (errno ${errno}${r.error_msg || r.errmsg ? ` ${r.error_msg ?? r.errmsg}` : ""})`, {
      providerCode: String(errno),
    });
  }
  return r;
}

export class BaiduNetdiskProvider implements StorageProvider {
  readonly kind = "baidu_netdisk" as const;
  readonly capabilities: ProviderCapabilities = {
    changeFeed: "poll",
    stableIds: false,
    serverSideTrash: true,
    trashRetentionDays: 10, // shorter than 30 days → the engine keeps its own .freedomscan/trash
    atomicWrites: true,
    maxFileBytes: 4 * 1024 ** 3,
  };
  private readonly http: HttpClient;
  private readonly token: BearerToken;
  private readonly appRoot: string;
  private readonly feed: PollFeed;
  private readonly fsIds = new Map<string, number>();

  constructor(opts: BaiduOptions) {
    if (!opts.accessToken || !opts.appRoot) throw new SyncError("invalid", "baidu_netdisk: accessToken and appRoot are required");
    this.token = new BearerToken(opts.accessToken, opts.onAuthExpired);
    // The token travels as the access_token query parameter (built per attempt in `call`).
    this.http = new HttpClient({
      ...opts,
      label: "baidu_netdisk",
      mapError: (res, text) => {
        try {
          const j = JSON.parse(text) as BaiduReply;
          const errno = j.errno ?? j.error_code;
          if (typeof errno === "number" && errno !== 0) {
            return new SyncError(baiduErrorCode(errno), `baidu_netdisk: HTTP ${res.status} errno ${errno}`, { status: res.status, providerCode: String(errno) });
          }
        } catch {
          /* not JSON → status mapping */
        }
        return null;
      },
    });
    this.appRoot = normalizePath(opts.appRoot);
    this.feed = new PollFeed(() => walkTree((p) => this.list(p), normalizePath(opts.root ?? "/")));
  }

  abs(path: string): string {
    return joinPath(this.appRoot, normalizePath(path));
  }

  private rel(absPath: string): string {
    const r = relativeTo(this.appRoot, absPath);
    return r === null ? normalizePath(absPath) : normalizePath(`/${r}`);
  }

  private call<T extends BaiduReply>(
    url: string,
    params: Record<string, string | number | undefined>,
    what: string,
    init: { form?: Record<string, string | number>; multipart?: Uint8Array; idempotent?: boolean } = {},
  ): Promise<T> {
    return this.token.run(async () => {
      const full = `${url}${query({ ...params, access_token: this.token.value })}`;
      let r: T;
      if (init.multipart) {
        const mp = buildMultipart([{ name: "file", fileName: "blob", contentType: "application/octet-stream", body: init.multipart }]);
        r = await this.http.json<T>(full, { method: "POST", headers: { "content-type": mp.contentType }, body: mp.body });
      } else if (init.form) {
        r = await this.http.json<T>(full, { method: "POST", ...formBody(init.form) });
      } else {
        r = await this.http.json<T>(full, { idempotent: init.idempotent ?? true });
      }
      return check(r, what);
    });
  }

  private entry(f: BaiduFile): RemoteEntry {
    const path = this.rel(f.path);
    this.fsIds.set(path, f.fs_id);
    const folder = f.isdir === 1;
    return {
      id: path,
      path,
      name: f.server_filename ?? basename(path),
      kind: folder ? "folder" : "file",
      size: folder ? 0 : f.size,
      modifiedAt: toIso(f.server_mtime),
      // Baidu's md5 field is not always the real MD5 of the content → only an opaque change tag.
      ...(folder ? {} : { etag: `${f.md5 ?? f.fs_id}:${f.size}:${f.server_mtime}` }),
    };
  }

  async list(path: string): Promise<RemoteEntry[]> {
    const out: RemoteEntry[] = [];
    const limit = 1000;
    for (let start = 0; ; start += limit) {
      const r = await this.call<BaiduReply & { list?: BaiduFile[] }>(
        `${API}/file`,
        { method: "list", dir: this.abs(path), start, limit, order: "name", web: 0, folder: 0 },
        "list",
      );
      const page = r.list ?? [];
      out.push(...page.map((f) => this.entry(f)));
      if (page.length < limit) return out;
    }
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const p = normalizePath(path);
    if (p === "/") return { id: "/", path: "/", name: "", kind: "folder", size: 0, modifiedAt: new Date(0).toISOString() };
    try {
      return (await this.list(dirname(p))).find((e) => e.path === p) ?? null;
    } catch (e) {
      if (e instanceof SyncError && e.code === "not_found") return null;
      throw e;
    }
  }

  async read(idOrPath: string): Promise<Uint8Array> {
    const p = normalizePath(idOrPath);
    let fsId = this.fsIds.get(p);
    if (fsId === undefined) {
      if (!(await this.stat(p))) throw new SyncError("not_found", `baidu_netdisk: ${p} not found`);
      fsId = this.fsIds.get(p);
    }
    const meta = await this.call<BaiduReply & { list?: { dlink?: string }[] }>(
      `${API}/multimedia`,
      { method: "filemetas", fsids: JSON.stringify([fsId]), dlink: 1 },
      "filemetas",
    );
    const dlink = meta.list?.[0]?.dlink;
    if (!dlink) throw new SyncError("not_found", `baidu_netdisk: no download link for ${p}`);
    return this.token.run(() =>
      this.http.bytes(`${dlink}${dlink.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(this.token.value)}`, {
        headers: { "user-agent": "pan.baidu.com" },
      }),
    );
  }

  async write(path: string, bytes: Uint8Array, opts: WriteOptions = {}): Promise<RemoteEntry> {
    const p = normalizePath(path);
    // No conditional upload in xpan: check first (small race window), then fail-or-overwrite.
    if (opts.ifNoneMatch === "*" || opts.ifMatch !== undefined) {
      const cur = await this.stat(p);
      if (opts.ifNoneMatch === "*" && cur) throw new SyncError("conflict", `baidu_netdisk: ${p} already exists`);
      if (opts.ifMatch !== undefined && cur?.etag !== opts.ifMatch) throw new SyncError("conflict", `baidu_netdisk: ${p} changed remotely`);
    }
    const target = this.abs(p);
    const blocks: Uint8Array[] = [];
    for (let i = 0; i < Math.max(bytes.length, 1); i += BAIDU_BLOCK) blocks.push(bytes.subarray(i, i + BAIDU_BLOCK));
    const prints: string[] = [];
    for (const b of blocks) prints.push(toHex(await md5Digest(b)));
    const blockList = JSON.stringify(prints);
    const rtype = opts.ifNoneMatch === "*" ? 0 : 3; // 0 = fail if the name exists, 3 = overwrite
    const pre = await this.call<BaiduReply & { uploadid?: string; return_type?: number; block_list?: number[] }>(
      `${API}/file`,
      { method: "precreate" },
      "precreate",
      { form: { path: target, size: bytes.length, isdir: 0, autoinit: 1, rtype, block_list: blockList } },
    );
    if (pre.return_type !== 2) {
      const todo = pre.block_list?.length ? pre.block_list : blocks.map((_, i) => i);
      for (const i of todo) {
        await this.call(PCS, { method: "upload", type: "tmpfile", path: target, uploadid: pre.uploadid, partseq: i }, "upload", {
          multipart: blocks[i]!,
        });
      }
    }
    const created = await this.call<BaiduReply & BaiduFile>(`${API}/file`, { method: "create" }, "create", {
      form: { path: target, size: bytes.length, isdir: 0, rtype, uploadid: pre.uploadid ?? "", block_list: blockList },
    });
    return this.entry({
      fs_id: created.fs_id,
      path: created.path ?? target,
      server_filename: created.server_filename ?? basename(created.path ?? target),
      size: created.size ?? bytes.length,
      server_mtime: created.server_mtime ?? (created as unknown as { mtime?: number }).mtime ?? Math.floor(Date.now() / 1000),
      isdir: 0,
      ...(created.md5 ? { md5: created.md5 } : {}),
    });
  }

  async mkdir(path: string): Promise<RemoteEntry> {
    const p = normalizePath(path);
    if (p !== "/") {
      try {
        await this.call(`${API}/file`, { method: "create" }, "mkdir", { form: { path: this.abs(p), isdir: 1, rtype: 0 } });
      } catch (e) {
        if (!(e instanceof SyncError && e.code === "conflict")) throw e; // already exists
      }
    }
    const e = await this.stat(p);
    if (!e || e.kind !== "folder") throw new SyncError("conflict", `baidu_netdisk: ${p} is not a folder`);
    return e;
  }

  private async manage(opera: "move" | "copy", from: string, to: string): Promise<RemoteEntry> {
    const src = normalizePath(from);
    const dst = normalizePath(to);
    await this.mkdir(dirname(dst));
    await this.call(`${API}/file`, { method: "filemanager", opera }, opera, {
      form: { async: 0, filelist: JSON.stringify([{ path: this.abs(src), dest: this.abs(dirname(dst)), newname: basename(dst), ondup: "fail" }]) },
    });
    const e = await this.stat(dst);
    if (!e) throw new SyncError("server", `baidu_netdisk: ${dst} missing after ${opera}`);
    return e;
  }

  move(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.manage("move", idOrPath, toPath);
  }

  copy(idOrPath: string, toPath: string): Promise<RemoteEntry> {
    return this.manage("copy", idOrPath, toPath);
  }

  async remove(idOrPath: string): Promise<void> {
    await this.call(`${API}/file`, { method: "filemanager", opera: "delete" }, "delete", {
      form: { async: 0, filelist: JSON.stringify([this.abs(idOrPath)]) },
    });
  }

  changes(cursor: string | null): Promise<ChangeSet> {
    return this.feed.changes(cursor);
  }

  async quota(): Promise<{ usedBytes: number; totalBytes: number | null }> {
    const r = await this.call<BaiduReply & { total?: number; used?: number }>(QUOTA, { checkfree: 1, checkexpire: 1 }, "quota");
    return { usedBytes: r.used ?? 0, totalBytes: r.total ?? null };
  }
}
