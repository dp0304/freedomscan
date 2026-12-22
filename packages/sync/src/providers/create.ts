import type { StorageTarget } from "@freedomscan/schema";
import { SyncError } from "../errors.ts";
import type { HttpOptions } from "../http.ts";
import type { FetchLike, StorageProvider } from "../types.ts";
import { normalizePath } from "../util/paths.ts";
import { AliyunDriveProvider } from "./aliyun.ts";
import { BaiduNetdiskProvider } from "./baidu.ts";
import { DropboxProvider } from "./dropbox.ts";
import { FreedomscanCloudProvider } from "./freedomscan-cloud.ts";
import { GoogleDriveProvider } from "./google-drive.ts";
import { OneDriveProvider } from "./onedrive.ts";
import { S3Provider } from "./s3.ts";
import { JIANGUOYUN_DAV_URL, WebDavProvider } from "./webdav.ts";

export interface ProviderOptions extends HttpOptions {
  fetch?: FetchLike;
  /**
   * Called once when the provider gets a 401. Return a fresh access token (the app/server refreshes
   * OAuth tokens — providers never see client secrets) or null to surface `auth_expired`.
   */
  onAuthExpired?: () => Promise<string | null>;
}

/** Credential fields per kind (all strings, as stored in the app's keychain / server vault). */
export type ProviderCredentials = Record<string, string | undefined>;

/**
 * Build a provider for a storage target. `credentials` depend on kind:
 * - webdav: { url, username, password } or { url, bearerToken }
 * - jianguoyun: { username, password (application password), url? = https://dav.jianguoyun.com/dav/ }
 * - s3: { bucket, accessKeyId, secretAccessKey, region?, endpoint?, sessionToken?, prefix?, forcePathStyle?: "true", etagIsMd5?: "true" }
 * - google_drive: { accessToken, rootFolderId? } · dropbox: { accessToken } · onedrive: { accessToken, folder?: "approot" | "root" }
 * - baidu_netdisk: { accessToken, appRoot? = "/apps/Freedomscan" } · aliyun_drive: { accessToken, driveId? }
 * - freedomscan_cloud / self_hosted: { baseUrl, accessToken }
 * - device / icloud_drive: handled by the app's native file layer (throws `unsupported`).
 * `target.rootPath` is the watched library folder inside the provider.
 */
export function createProvider(
  target: Pick<StorageTarget, "kind" | "rootPath">,
  credentials: ProviderCredentials,
  opts: ProviderOptions = {},
): StorageProvider {
  const need = (field: string): string => {
    const v = credentials[field];
    if (!v) throw new SyncError("invalid", `${target.kind}: missing credential "${field}"`);
    return v;
  };
  const root = normalizePath(target.rootPath || "/");
  const oauth = { ...opts, accessToken: "", root, ...(opts.onAuthExpired ? { onAuthExpired: opts.onAuthExpired } : {}) };
  switch (target.kind) {
    case "webdav":
      return new WebDavProvider({
        ...opts,
        url: need("url"),
        root,
        ...(credentials.username !== undefined ? { username: credentials.username } : {}),
        ...(credentials.password !== undefined ? { password: credentials.password } : {}),
        ...(credentials.bearerToken !== undefined ? { bearerToken: credentials.bearerToken } : {}),
      });
    case "jianguoyun":
      return new WebDavProvider({
        ...opts,
        kind: "jianguoyun",
        url: credentials.url || JIANGUOYUN_DAV_URL,
        username: need("username"),
        password: need("password"),
        root,
      });
    case "s3":
      return new S3Provider({
        ...opts,
        bucket: need("bucket"),
        accessKeyId: need("accessKeyId"),
        secretAccessKey: need("secretAccessKey"),
        root,
        ...(credentials.region ? { region: credentials.region } : {}),
        ...(credentials.endpoint ? { endpoint: credentials.endpoint } : {}),
        ...(credentials.sessionToken ? { sessionToken: credentials.sessionToken } : {}),
        ...(credentials.prefix ? { prefix: credentials.prefix } : {}),
        ...(credentials.forcePathStyle ? { forcePathStyle: credentials.forcePathStyle === "true" } : {}),
        ...(credentials.etagIsMd5 ? { etagIsMd5: credentials.etagIsMd5 === "true" } : {}),
      });
    case "google_drive":
      return new GoogleDriveProvider({
        ...oauth,
        accessToken: need("accessToken"),
        ...(credentials.rootFolderId ? { rootFolderId: credentials.rootFolderId } : {}),
      });
    case "dropbox":
      return new DropboxProvider({ ...oauth, accessToken: need("accessToken") });
    case "onedrive":
      return new OneDriveProvider({
        ...oauth,
        accessToken: need("accessToken"),
        ...(credentials.folder === "root" ? { folder: "root" as const } : {}),
      });
    case "baidu_netdisk":
      return new BaiduNetdiskProvider({ ...oauth, accessToken: need("accessToken"), appRoot: credentials.appRoot || "/apps/Freedomscan" });
    case "aliyun_drive":
      return new AliyunDriveProvider({
        ...oauth,
        accessToken: need("accessToken"),
        ...(credentials.driveId ? { driveId: credentials.driveId } : {}),
      });
    case "freedomscan_cloud":
    case "self_hosted":
      return new FreedomscanCloudProvider({ ...opts, kind: target.kind, baseUrl: need("baseUrl"), accessToken: need("accessToken"), ...(opts.onAuthExpired ? { onAuthExpired: opts.onAuthExpired } : {}) });
    case "device":
    case "icloud_drive":
      throw new SyncError("unsupported", `${target.kind}: handled by the app's native file layer, not a fetch provider`);
    default:
      throw new SyncError("unsupported", `${String(target.kind)}: unknown storage kind`);
  }
}
