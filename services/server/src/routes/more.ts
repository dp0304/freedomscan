import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { FamilyRole, LIMITS, StorageKind } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { toldSize } from "../http/body.ts";
import { formFile, readForm, uploadSize } from "../http/multipart.ts";
import { HOUR } from "../http/rate-limit.ts";
import { clientIp, Id, idParam, jsonBody, requireAuth, type AppEnv } from "../http/util.ts";
import { connectTarget, deleteTarget, exportStatus, listTargets, startExport, updateTarget } from "../services/exports.ts";
import {
  createFamily,
  decideEmergencyAccess,
  getFamily,
  inviteMember,
  joinFamily,
  removeMember,
  requestEmergencyAccess,
  setEmergencyAccess,
  setMemberRole,
  setSharedFolders,
} from "../services/family.ts";
import { loadScope } from "../services/folders.ts";
import { resolveSession } from "../services/accounts.ts";
import { addHandoffFile, assertHandoffOpen, createHandoff, finishHandoff, handoffChannel, handoffEnd, hydrate, openHandoffStream, publicHandoff } from "../services/handoff.ts";
import { createPacket, deletePacket, exportPacket, getPacket, listPackets, refreshPacket } from "../services/packets.ts";

export function moreRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);

  // --- Family (§8.16) --------------------------------------------------------------------------
  app.get("/v1/family", auth, (c) => c.json(getFamily(deps, c.var.auth.account)));
  app.post("/v1/family", auth, (c) => c.json(createFamily(deps, c.var.auth.account)));
  app.post("/v1/family/invites", auth, async (c) => {
    const body = await jsonBody(c, z.object({ emailOrPhone: z.string().trim().min(3).max(254), role: FamilyRole }));
    return c.json(await inviteMember(deps, c.var.auth.account, body.emailOrPhone, body.role));
  });
  app.post("/v1/family/join", auth, async (c) => {
    const body = await jsonBody(c, z.object({ inviteToken: z.string().min(16).max(128) }));
    return c.json(joinFamily(deps, c.var.auth.account, body.inviteToken));
  });
  app.patch("/v1/family/members/:accountId", auth, async (c) => {
    const body = await jsonBody(c, z.object({ role: FamilyRole }));
    return c.json(setMemberRole(deps, c.var.auth.account, idParam(c, "accountId"), body.role));
  });
  app.delete("/v1/family/members/:accountId", auth, (c) => c.json(removeMember(deps, c.var.auth.account, idParam(c, "accountId"))));
  app.put("/v1/family/shared-folders", auth, async (c) => {
    const body = await jsonBody(c, z.object({ folderIds: z.array(Id).max(500) }));
    return c.json(setSharedFolders(deps, c.var.auth.account, body.folderIds));
  });
  app.put("/v1/family/emergency-access", auth, async (c) => {
    const body = await jsonBody(c, z.object({ trusteeAccountId: Id, folderIds: z.array(Id).max(500), waitingDays: z.int().min(0).max(90) }).nullable());
    return c.json(setEmergencyAccess(deps, c.var.auth.account, body));
  });
  app.post("/v1/family/emergency-access/request", auth, async (c) => {
    const body = await jsonBody(c, z.object({ ownerAccountId: Id }));
    return c.json(requestEmergencyAccess(deps, c.var.auth.account, body.ownerAccountId));
  });
  app.post("/v1/family/emergency-access/decide", auth, async (c) => {
    const body = await jsonBody(c, z.object({ trusteeAccountId: Id, decision: z.enum(["deny", "revoke"]) }));
    return c.json(decideEmergencyAccess(deps, c.var.auth.account, body.trusteeAccountId, body.decision));
  });

  // --- Packets (§8.13) -------------------------------------------------------------------------
  app.get("/v1/packets", auth, (c) => c.json(listPackets(deps, c.var.auth.account.id)));
  app.post("/v1/packets", auth, async (c) => {
    const body = await jsonBody(c, z.union([z.object({ templateId: z.string().min(1).max(100) }), z.object({ purpose: z.string().trim().min(LIMITS.purpose.min).max(LIMITS.purpose.max), title: z.string().max(200).optional() })]));
    return c.json(createPacket(deps, loadScope(deps, c.var.auth.account), body));
  });
  app.get("/v1/packets/:id", auth, (c) => c.json(getPacket(deps, c.var.auth.account.id, idParam(c))));
  app.delete("/v1/packets/:id", auth, async (c) => {
    await deletePacket(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });
  app.post("/v1/packets/:id/refresh", auth, (c) => c.json(refreshPacket(deps, loadScope(deps, c.var.auth.account), idParam(c))));
  app.post("/v1/packets/:id/export", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        method: z.enum(["preset_export", "share_link", "folder"]),
        recipient: z.string().max(200).optional(),
        presetId: z.string().max(100).optional(),
        shareExpiresInDays: z.int().min(1).max(3650).optional(),
      }),
    );
    return c.json(await exportPacket(deps, loadScope(deps, c.var.auth.account), idParam(c), body));
  });

  // --- Export & storage (§8.9) -------------------------------------------------------------------
  app.post("/v1/export", auth, async (c) => c.json(startExport(deps, c.var.auth.account.id)));
  app.get("/v1/export/:jobId", auth, (c) => c.json(exportStatus(deps, c.var.auth.account.id, idParam(c, "jobId"))));
  app.get("/v1/storage/targets", auth, (c) => c.json(listTargets(deps, c.var.auth.account.id)));
  app.post("/v1/storage/targets", auth, async (c) => {
    const body = await jsonBody(c, z.object({ kind: StorageKind, credentials: z.record(z.string().max(100), z.string().max(4000)), rootPath: z.string().max(500).optional() }));
    return c.json(await connectTarget(deps, c.var.auth.account.id, body));
  });
  app.patch("/v1/storage/targets/:id", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        remoteAccessEnabled: z.boolean().optional(),
        writeSidecars: z.boolean().optional(),
        versionRetention: z.object({ keepLast: z.int().min(1).max(1000), maxAgeDays: z.int().min(1).max(36500) }).optional(),
        rootPath: z.string().max(500).optional(),
        credentials: z.record(z.string().max(100), z.string().max(4000)).optional(),
      }),
    );
    return c.json(updateTarget(deps, c.var.auth.account.id, idParam(c), body));
  });
  app.delete("/v1/storage/targets/:id", auth, (c) => {
    deleteTarget(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });

  // --- Phone → desktop hand-off (§8.2.3) -------------------------------------------------------------
  /** Works without sign-in (one-time, anonymous); with a bearer token the session belongs to that account. */
  app.post("/v1/handoff", (c) => {
    const header = c.req.header("authorization");
    let accountId: string | null = null;
    if (header) {
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      const info = m ? resolveSession(deps, m[1]!) : null;
      if (!info) throw fail.unauthorized("Your session has expired. Sign in again, or start the hand-off without signing in.");
      accountId = info.account.id;
    }
    return c.json(createHandoff(deps, accountId, clientIp(c, deps)));
  });
  /** SSE stream of HandoffEvent; `?secret=` (EventSource can't send headers). */
  app.get("/v1/handoff/:id/events", (c) => {
    const { row, past } = openHandoffStream(deps, c.req.param("id"), c.req.query("secret"));
    // nginx collects an answer before it hands it on; here every event counts at once.
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let closed = false;
      const queue: Record<string, unknown>[] = [];
      let wake: (() => void) | null = null;
      const off = deps.bus.on(handoffChannel(row.id), (e) => {
        queue.push(e as Record<string, unknown>);
        wake?.();
      });
      stream.onAbort(() => {
        closed = true;
        wake?.();
      });
      try {
        for (const e of past) {
          await stream.writeSSE({ event: e.kind, data: JSON.stringify(e) });
          if (e.kind === "done") return;
        }
        while (!closed && deps.clock.now().getTime() < handoffEnd(deps, row.id) + 60_000) {
          if (!queue.length) {
            await new Promise<void>((resolve) => {
              wake = resolve;
              setTimeout(resolve, 15_000);
            });
            wake = null;
            if (!queue.length && !closed) await stream.writeSSE({ event: "ping", data: "{}" });
            continue;
          }
          const e = hydrate(deps, queue.shift()!);
          await stream.writeSSE({ event: e.kind, data: JSON.stringify(e) });
          if (e.kind === "done") break;
        }
      } finally {
        off();
      }
    });
  });
  // Public hand-off routes: the id is an unguessable 128-bit token; still cap requests per IP.
  app.use("/v1/public/handoff/*", async (c, next) => {
    deps.limiter.enforce(`public:handoff:${clientIp(c, deps)}`, 120, 60_000);
    await next();
  });
  app.get("/v1/public/handoff/:id", (c) => c.json(publicHandoff(deps, c.req.param("id"))));
  app.post("/v1/public/handoff/:id/files", async (c) => {
    const [id, ip, most] = [c.req.param("id"), clientIp(c, deps), deps.config.maxUploadBytes];
    // Before anything of the file is read: is there anybody who waits for it?
    assertHandoffOpen(deps, id);
    deps.limiter.enforce(`handoff:upload:${ip}`, 120, HOUR);
    return deps.strangersRoom.within(ip, toldSize(c) ?? uploadSize(most), async () => {
      const file = formFile(await readForm(c, most), most, "file");
      if (!file) throw fail.validation('The "file" part is required.');
      return c.json(await addHandoffFile(deps, id, file));
    });
  });
  app.post("/v1/public/handoff/:id/done", (c) => {
    finishHandoff(deps, c.req.param("id"));
    return c.json({ ok: true as const });
  });
}
