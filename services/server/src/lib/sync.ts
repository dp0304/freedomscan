import * as sync from "@freedomscan/sync";
import type { StorageKind } from "@freedomscan/schema";
import { isNotImplemented, LibraryUnavailable, probe, requireLib } from "./adapt.ts";

export interface SyncLib {
  /** PDF file name of a document inside its folder — same rule as the sync clients (`cloudDocPath`). */
  documentFileName(title: string): string;
  createZip(files: { path: string; bytes: Uint8Array }[]): Promise<Uint8Array>;
  readZip(zip: Uint8Array): Promise<{ path: string; bytes: Uint8Array }[]>;
  available(feature: "createZip" | "readZip"): Promise<boolean>;
  /** Connectivity check for a drive the user connects for remote access (§8.9.5). */
  testConnection(
    kind: StorageKind,
    rootPath: string,
    credentials: Record<string, string>,
  ): Promise<{ ok: true } | { ok: false; reason: "unavailable" | "failed"; message: string }>;
}

/** Fallback naming if the sync library is unavailable: strip characters drives reject, cap at 200 code points. */
function fallbackFileName(title: string): string {
  const base = title.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+$/, "") || "untitled";
  return `${Array.from(base).slice(0, 196).join("").trimEnd()}.pdf`;
}

export function createSyncLib(): SyncLib {
  const cache = new Map<string, Promise<boolean>>();
  return {
    documentFileName(title) {
      try {
        const path = sync.cloudDocPath("", title);
        return path.slice(path.lastIndexOf("/") + 1) || fallbackFileName(title);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        return fallbackFileName(title);
      }
    },
    createZip: (files) => requireLib("sync.createZip", () => sync.createZip(files)),
    readZip: (zip) => requireLib("sync.readZip", () => sync.readZip(zip)),
    available(feature) {
      let p = cache.get(feature);
      if (!p) {
        p = feature === "createZip" ? probe(() => sync.createZip([])) : probe(() => sync.readZip(new Uint8Array(0)));
        cache.set(feature, p);
      }
      return p;
    },
    async testConnection(kind, rootPath, credentials) {
      try {
        const provider = sync.createProvider({ kind, rootPath }, credentials);
        await provider.stat(rootPath);
        return { ok: true };
      } catch (err) {
        if (isNotImplemented(err)) return { ok: false, reason: "unavailable", message: "Storage providers are not available on this server yet." };
        if (err instanceof LibraryUnavailable) return { ok: false, reason: "unavailable", message: err.message };
        return { ok: false, reason: "failed", message: "Could not connect with these credentials." };
      }
    },
  };
}
