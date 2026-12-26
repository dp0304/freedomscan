import type { Hono } from "hono";
import { z } from "zod";
import { FolderGrant, GrantDuration, PermissionLevel } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { Id, idParam, jsonBody, query, requireAuth, type AppEnv } from "../http/util.ts";
import { approveProposal, createMcpEndpoint, proposalPreview, rejectProposal } from "../mcp/index.ts";
import { listAiClients, listAudit, listProposals, revokeAiClient, revokeAllAiClients, saveGrant } from "../services/aiclients.ts";
import { loadScope } from "../services/folders.ts";

/** §8.18: AI connections management + the remote MCP endpoint itself. */
export function connectionRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);

  app.get("/v1/ai/clients", auth, (c) => c.json(listAiClients(deps, c.var.auth.account.id)));
  app.put("/v1/ai/clients/:id/grant", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        folders: z.array(FolderGrant).max(1000),
        defaultLevel: PermissionLevel.default("hidden"),
        profileCards: z.boolean().default(false),
        shareLinks: z.boolean().default(false),
        duration: GrantDuration,
      }),
    );
    return c.json(saveGrant(deps, loadScope(deps, c.var.auth.account), idParam(c), body));
  });
  app.delete("/v1/ai/clients/:id", auth, (c) => {
    revokeAiClient(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });
  app.delete("/v1/ai/clients", auth, (c) => c.json({ revoked: revokeAllAiClients(deps, c.var.auth.account.id) }));

  app.get("/v1/audit", auth, (c) => {
    const q = query(c, z.object({ clientId: Id.optional(), cursor: z.string().max(100).optional() }));
    return c.json(listAudit(deps, c.var.auth.account.id, q));
  });
  app.get("/v1/proposals", auth, (c) => {
    const q = query(c, z.object({ status: z.enum(["pending", "approved", "rejected", "expired"]).optional() }));
    return c.json(listProposals(deps, c.var.auth.account.id, q.status));
  });
  app.get("/v1/proposals/:id/preview", auth, async (c) => {
    const bytes = await proposalPreview(deps, loadScope(deps, c.var.auth.account), idParam(c));
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { "content-type": "application/pdf", "cache-control": "no-store" });
  });
  app.post("/v1/proposals/:id/approve", auth, async (c) => c.json(await approveProposal(deps, c.var.auth.account.id, idParam(c))));
  app.post("/v1/proposals/:id/reject", auth, (c) => c.json(rejectProposal(deps, c.var.auth.account.id, idParam(c))));

  // --- Remote MCP (Streamable HTTP, stateless; bearer = OAuth access token) ---------------------------
  const handler = createMcpEndpoint(deps);
  app.all("/mcp", (c) => handler(c.req.raw));
}
