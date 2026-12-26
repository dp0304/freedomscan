/**
 * @freedomscan/sync — storage providers, library layout on disk, and the two-way sync engine
 * (§8.9). Files are plain PDFs in human-readable folders; `.freedomscan/` holds caches and
 * versions. Rule #1: never lose a file — originals are immutable, deletes go to trash (30 days),
 * conflicts keep BOTH copies.
 *
 * Providers are fetch-based (inject `fetch` for tests) so they run in browsers, RN and Node.
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
 */

// Provider contract
export type {
  Change,
  ChangeSet,
  FetchLike,
  ProviderCapabilities,
  RemoteEntry,
  StorageProvider,
  WriteOptions,
} from "./types.ts";
export { isPathRef } from "./types.ts";
export { SyncError, isSyncError, toSyncError, codeForStatus, TRANSIENT_CODES, FATAL_CODES, PERMANENT_CODES } from "./errors.ts";
export type { SyncErrorCode, SyncErrorOptions } from "./errors.ts";

// Providers
export { MemoryProvider } from "./providers/memory.ts";
export type { MemoryProviderOptions } from "./providers/memory.ts";
export { PollFeed, RemoteTree, walkTree } from "./providers/feeds.ts";
export { createProvider } from "./providers/create.ts";
export type { ProviderCredentials, ProviderOptions } from "./providers/create.ts";
export { BearerToken } from "./providers/auth.ts";
export { JIANGUOYUN_DAV_URL, WebDavProvider, parseMultistatus } from "./providers/webdav.ts";
export type { WebDavOptions } from "./providers/webdav.ts";
export { S3Provider, s3ErrorCode } from "./providers/s3.ts";
export type { S3Options } from "./providers/s3.ts";
export { amzDate, signV4, uriEncode } from "./providers/sigv4.ts";
export type { AwsCredentials, SignV4Input, SignV4Result } from "./providers/sigv4.ts";
export { GoogleDriveProvider } from "./providers/google-drive.ts";
export type { GoogleDriveOptions } from "./providers/google-drive.ts";
export { DropboxProvider, dropboxApiArg } from "./providers/dropbox.ts";
export type { DropboxOptions } from "./providers/dropbox.ts";
export { OneDriveProvider } from "./providers/onedrive.ts";
export type { OneDriveOptions } from "./providers/onedrive.ts";
export { BaiduNetdiskProvider, baiduErrorCode } from "./providers/baidu.ts";
export type { BaiduOptions } from "./providers/baidu.ts";
export { AliyunDriveProvider } from "./providers/aliyun.ts";
export type { AliyunDriveOptions } from "./providers/aliyun.ts";
export { FreedomscanCloudProvider, cloudDocPath } from "./providers/freedomscan-cloud.ts";
export type { FreedomscanCloudOptions } from "./providers/freedomscan-cloud.ts";

// Library layout (§7.3, §8.8.3, §8.9.2)
export {
  applyRetention,
  conflictFileName,
  initLibrary,
  isSystemPath,
  libraryPaths,
  parseVersionFileName,
  readmeText,
  sidecarPaths,
  versionDir,
  versionPath,
  README_FILE_NAME,
  SYSTEM_TMP_DIR,
} from "./layout.ts";
export type { LibraryPaths } from "./layout.ts";

// Sync engine (§8.9.3, §14.3)
export { MemoryLocalStore, cloneRecord } from "./local-store.ts";
export type { LocalDocRecord, LocalStore, PendingOp } from "./local-store.ts";
export { LIBRARY_GONE, SyncEngine, copyDocumentId } from "./engine/engine.ts";
export type {
  CleanupSuggestion,
  SyncEngineOptions,
  SyncEvent,
  SyncEventType,
  SyncOnceOptions,
  SyncProgress,
  SyncReport,
} from "./engine/types.ts";
export { defaultImportFilter, isJunkPath } from "./util/filters.ts";

// Export & leave (§8.9.7), import (§8.21)
export {
  createExportZip,
  createZip,
  csvCell,
  exportFiles,
  exportIndexCsv,
  looksLikePdf,
  prepareImport,
  readZip,
  safeArchivePath,
  EXPORT_INDEX_FILE,
} from "./zip.ts";
export type { ExportDocument, ImportCandidate, PrepareImportOptions, ReadZipOptions, ZipFile } from "./zip.ts";

// Utilities apps and the server reuse
export {
  computeContentHash,
  defaultContentHash,
  dropboxContentHash,
  hmacSha256,
  md5,
  md5Digest,
  md5Hex,
  setNativeDigest,
  sha1,
  sha256,
  sha256Hex,
} from "./util/hash.ts";
export type { ContentHashAlgorithm, NativeDigest } from "./util/hash.ts";
export { ulid } from "./util/ids.ts";
export {
  basename,
  dirname,
  extname,
  joinPath,
  normalizePath,
  relativeTo,
  sameTitle,
  sanitizeFileName,
  numberedName,
} from "./util/paths.ts";
export { utf8Decode, utf8Encode } from "./util/bytes.ts";
export { buildMultipart } from "./util/multipart.ts";
