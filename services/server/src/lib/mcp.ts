import * as mcp from "@freedomscan/mcp";
import type { FreedomscanMcpOptions, McpContext } from "@freedomscan/mcp";
import type { AiGrant, Folder, PermissionLevel } from "@freedomscan/schema";

export interface McpLib {
  /** Fetch-style Streamable HTTP handler. */
  createHandler(
    opts: FreedomscanMcpOptions & { authenticate(req: Request): Promise<McpContext | null>; resourceMetadataUrl?: string },
  ): (req: Request) => Promise<Response>;
  /** Effective level of an AI grant on a folder (§8.18.3). */
  folderLevel(grant: AiGrant, folder: Folder, allFolders: Folder[], now: Date): PermissionLevel;
}

export function createMcpLib(): McpLib {
  return { createHandler: mcp.createMcpHttpHandler, folderLevel: mcp.folderLevel };
}
