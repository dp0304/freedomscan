import * as mcp from "@freedomscan/mcp";
import type { FreedomscanMcpOptions, McpContext } from "@freedomscan/mcp";
import type { AiGrant, Folder, PermissionLevel } from "@freedomscan/schema";
import { isNotImplemented, noteFallback } from "./adapt.ts";

export interface McpLib {
  /** Fetch-style Streamable HTTP handler, or null while @freedomscan/mcp is a stub. */
  createHandler(
    opts: FreedomscanMcpOptions & { authenticate(req: Request): Promise<McpContext | null>; resourceMetadataUrl?: string },
  ): ((req: Request) => Promise<Response>) | null;
  /** Effective level of an AI grant on a folder (§8.18.3). */
  folderLevel(grant: AiGrant, folder: Folder, allFolders: Folder[], now: Date): PermissionLevel;
}

/**
 * Fallback for `folderLevel`: expired grant → hidden; explicit grant on the folder or nearest ancestor
 * wins, except that a sensitive folder never inherits from a non-sensitive ancestor; otherwise sensitive
 * → hidden, else the grant's default level.
 */
export function folderLevelFallback(grant: AiGrant, folder: Folder, allFolders: Folder[], now: Date): PermissionLevel {
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= now.getTime()) return "hidden";
  const byId = new Map(allFolders.map((f) => [f.id, f]));
  const explicit = new Map(grant.folders.map((g) => [g.folderId, g.level]));
  let cur: Folder | undefined = folder;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    const lvl = explicit.get(cur.id);
    if (lvl) {
      if (folder.sensitive && !cur.sensitive) return "hidden";
      return lvl;
    }
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return folder.sensitive ? "hidden" : (grant.defaultLevel ?? "hidden");
}

export function createMcpLib(): McpLib {
  return {
    createHandler(opts) {
      try {
        return mcp.createMcpHttpHandler(opts);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("mcp.createMcpHttpHandler");
        return null;
      }
    },
    folderLevel(grant, folder, allFolders, now) {
      try {
        return mcp.folderLevel(grant, folder, allFolders, now);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("mcp.folderLevel");
        return folderLevelFallback(grant, folder, allFolders, now);
      }
    },
  };
}
