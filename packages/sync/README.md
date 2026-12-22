# @freedomscan/sync

Storage providers, the on-disk library layout and the two-way sync engine (design doc §8.8–§8.9,
§13.17, §14.3). Pure TypeScript: it uses only an injectable `fetch`, WebCrypto (`crypto.subtle`,
with a pure-JS fallback) and typed arrays, so the same code runs in browsers, React Native and Node.
OAuth is done by the apps or the server. Providers only receive access tokens.

**Rule #1: never lose a user's file.** Every engine path is built around it: nothing remote is ever
overwritten without a matching etag, both copies are kept when two edits collide, and deletes go to a
30-day trash.

```sh
pnpm --filter @freedomscan/sync typecheck
pnpm --filter @freedomscan/sync test        # vitest --maxWorkers=2
```

## Public API (src/index.ts)

| Area | Exports |
| --- | --- |
| Contract | `StorageProvider`, `RemoteEntry`, `Change`, `ChangeSet`, `ProviderCapabilities`, `WriteOptions`, `FetchLike`, `SyncError` and its codes |
| Providers | `MemoryProvider`, `WebDavProvider` (+ `JIANGUOYUN_DAV_URL`), `S3Provider` (+ `signV4`), `GoogleDriveProvider`, `DropboxProvider`, `OneDriveProvider`, `BaiduNetdiskProvider`, `AliyunDriveProvider`, `FreedomscanCloudProvider`, `createProvider(target, credentials, opts)` |
| Layout | `libraryPaths`, `versionPath`, `sidecarPaths`, `initLibrary`, `conflictFileName`, `applyRetention`, `readmeText` |
| Engine | `SyncEngine` (`syncOnce`, `on`, `stateOf`, `resolveConflict`, `state`), `copyDocumentId`, `SyncEvent`, `SyncReport`, `CleanupSuggestion` |
| Local side | `LocalStore`, `LocalDocRecord`, `MemoryLocalStore` |
| ZIP | `createZip`, `readZip`, `createExportZip` (PDF + JSON + `index.csv`), `prepareImport` (→ `ImportReport`) |
| Utils | hashes (`sha256Hex`, `md5Hex`, `dropboxContentHash`, …), path helpers, `ulid` |

## Providers

| Kind | Class | Ids / change feed | Trash | Verification |
| --- | --- | --- | --- | --- |
| memory / device (tests) | `MemoryProvider` | configurable | configurable | complete reference semantics, offline/auth/quota/failure simulation |
| `webdav`, `jianguoyun` (Nextcloud, Synology, 堅果雲) | `WebDavProvider` | path ids, poll (PROPFIND depth 1 + snapshot diff) | none (engine trash) | mocked HTTP + an end-to-end engine run against an in-memory WebDAV server. **Not tried against real servers.** 堅果雲's rate limits and If-Match support are unverified. |
| `s3` (AWS, R2, MinIO, B2, Wasabi) | `S3Provider` | path ids, poll (ListObjectsV2) | none (engine trash) | SigV4 matches 4 AWS test-suite vectors; the request shapes are tested with mocks. Conditional PUT (`If-Match`/`If-None-Match`) works on AWS since 2024. **Not verified on other S3 services.** |
| `google_drive` (`drive.file`) | `GoogleDriveProvider` | stable ids, cursor (changes.list), md5 | 30 days | mocked; **not run against Google** |
| `dropbox` (app folder) | `DropboxProvider` | stable ids, cursor (list_folder/continue), content_hash | 30 days | mocked; **not run against Dropbox** |
| `onedrive` (approot) | `OneDriveProvider` | stable ids, cursor (delta, falls back to polling), cTag | 30 days | mocked; **delta on OneDrive for Business app folders is unverified** |
| `baidu_netdisk` (`/apps/<App>`) | `BaiduNetdiskProvider` | path ids, poll | 10 days → engine trash | mocked from the xpan docs; **errno table and `return_type` semantics are unverified** |
| `aliyun_drive` (alipan open API) | `AliyunDriveProvider` | stable ids, poll, sha1 | ~10 days assumed → engine trash | mocked; **not run against alipan** |
| `freedomscan_cloud`, `self_hosted` | `FreedomscanCloudProvider` | document ids, cursor (`/v1/sync/changes`), etag = version | server, 30 days | tested against the `@freedomscan/schema` contract with mocks; **the server must accept the `meta` part and `If-Match` header described below** |
| `device`, `icloud_drive` | (none) | handled by the app's native file layer | | `createProvider` throws `unsupported` |

Common behavior:

- Errors map to `SyncError`. 401 becomes `auth_expired`. 507, or the provider's own "storage full" code, becomes `quota_exceeded`. A network failure becomes `offline`. 429 becomes `rate_limited` and is retried, honoring `Retry-After`.
- 412/409 becomes `conflict`. `write` honors `ifMatch` and `ifNoneMatch: "*"` natively where the service supports it. Otherwise it checks first, which leaves a small race window (Google, Baidu, Aliyun, Cloud).
- `move` never overwrites. `remove` uses the provider's trash.
- On 401, OAuth providers call `onAuthExpired()` once and retry with the token it returns.
- Platform limits:
  - Baidu downloads require `User-Agent: pan.baidu.com`, and the API sends no CORS headers. Web clients must proxy Baidu through the Freedomscan server.
  - WebDAV and S3 in browsers need CORS to be configured on the server or bucket.

## Library layout (§8.9.2)

```
<root>/住家/租約.pdf            documents (+ optional .json/.md sidecars)
<root>/.freedomscan/README.txt  localized "system folder" note (+ English)
<root>/.freedomscan/versions/<docId>/<n>.pdf   archived versions (keep 10 / 1 year)
<root>/.freedomscan/trash/<YYYY-MM-DD>/…       engine trash when the provider has none (30 days)
<root>/.freedomscan/tmp/                        staged uploads (non-atomic providers), swept after 24 h
```

## Engine rules (§8.9.3)

| Situation | What `syncOnce()` does | Event |
| --- | --- | --- |
| New/edited in the app | upload; `local → syncing → synced`; the previous remote bytes are archived as a version | `uploaded` |
| Renamed/moved in the drive | follow it (stable id, or the embedded document id / content hash for path-only providers) | `renamed` / `moved` |
| Deleted in the drive | local copy moves to the trash (`trashedAt`) and is purged after 30 days | `trashed` |
| Edited outside the app | old local copy archived as a version, new version adopted, `changedPages` via the injected `pageHashes` | `new_version` |
| File dropped into the folder | imported, or `downloaded` if it carries a Freedomscan id. Junk files are skipped. Limited scope is respected (`fullRescan` after a picker grant) | `imported` |
| Duplicated in the drive | separate document, deterministic id `copyDocumentId` | `imported` (`copy_of:`) |
| Both sides changed | keep both: the remote copy is saved as `名稱（衝突 2026-12-21 iPhone）.pdf` (10 locales) | `conflict` |
| Offline | state `offline`; the queue and cursor are kept | (none) |
| Storage full | uploads stop; nothing is deleted; cleanup suggestions: large files, duplicates, old versions | `quota_exceeded` |
| Sign-in expired | state `failed`; queue kept; `pendingCount` reported | `auth_expired` |

Crash safety:

- `pendingOp` is journaled before every remote write.
- Uploads are verified by size and checksum before they are committed.
- On providers without atomic writes, new files are staged in `.freedomscan/tmp` and then moved into place.
- An interrupted upload is adopted by hash on the next pass.
- Truncated downloads never replace local files.
- The cursor is saved only after a pull with no transient failures.
- Concurrent `syncOnce()` calls share one pass.

## Implementing `LocalStore` (apps)

- `put(record)` must be durable before it resolves. Store the record **losslessly**, including the
  engine bookkeeping fields (`remotePath`, `remoteHash`, `baseHash`, `pendingOp`, `trashOrigin`, …;
  see `LocalDocRecord`). These fields are what make retries crash-safe.
- `writeFile` and `readFile` hold the PDF bytes by document id. `delete` removes both the record and the file.
- `getCursor`/`setCursor` persist one opaque string per storage target.
- Inject `readDocumentId(pdf)` (reads the id embedded in `document.json`) and `pageHashes(pdf)` from the PDF layer.
- Give each device a `deviceName`; it is used in conflict file names.

## Notes for the server / app teams

- Freedomscan Cloud provider:
  - Creating a document sends `POST /v1/documents` with the multipart parts `file` (PDF) and `meta` = `{"title","folderId"}` JSON.
  - A new version sends `POST /v1/documents/:id/versions` with the parts `file` and `reason`, plus an `If-Match: "<versionNumber>"` header. The server should answer `409 conflict` when the version is stale.
  - The provider maps `/v1/sync/changes` `trash`/`purge` to deletes. A null cursor is not treated as a complete listing.
- The provider path of a cloud document is `/<folderPath>/<title>.pdf` (`cloudDocPath`).

## Not done / TODO

- Real-service runs for every adapter (needs test accounts). Everything except SigV4 is verified only with mocks.
- OneDrive `quickXorHash` is not implemented. Business accounts only report that hash, so their uploads are verified by size alone; personal accounts that still report `sha1Hash` are checksum-verified. OneDrive `copy` is async in Graph and not implemented, so versions are archived by read+write.
- Resumable or chunked downloads for very large files. Aliyun `copy`, and rapid upload by sha1 + proof code.
- A Node local-filesystem provider (`@freedomscan/sync/node`); the desktop apps can use their own file layer through `LocalStore`.
