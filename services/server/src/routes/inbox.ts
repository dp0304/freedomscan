import type { Hono } from "hono";
import { z } from "zod";
import { InboxItem, LIMITS } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { fail } from "../http/errors.ts";
import { toldSize } from "../http/body.ts";
import { formFile, formText, readForm, uploadSize } from "../http/multipart.ts";
import { HOUR } from "../http/rate-limit.ts";
import { clientIp, Id, idParam, jsonBody, requireAuth, type AppEnv } from "../http/util.ts";
import { loadScope } from "../services/folders.ts";
import {
  addSubmissionFile,
  assertSubmissionOpen,
  createInboxLink,
  createSubmission,
  listInboxLinks,
  listSubmissions,
  nudgeMessage,
  publicInboxView,
  revokeInboxLink,
  startSenderVerification,
  submitSubmission,
} from "../services/inbox.ts";

export function inboxRoutes(app: Hono<AppEnv>, deps: AppDeps): void {
  const auth = requireAuth(deps);
  app.get("/v1/inbox-links", auth, (c) => c.json(listInboxLinks(deps, c.var.auth.account.id)));
  app.post("/v1/inbox-links", auth, async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        name: z.string().trim().min(1).max(LIMITS.requestName),
        items: z
          .array(InboxItem.extend({ id: z.string().min(1).max(64), name: z.string().trim().min(1).max(LIMITS.requestItemName), description: z.string().max(1000).optional() }))
          .min(1)
          .max(LIMITS.requestItems),
        destinationFolderId: Id,
        expiresAt: z.iso.datetime({ offset: true }),
        maxSubmissions: z.int().min(1).max(10_000).nullable().optional(),
        verification: z.enum(["none", "email", "phone"]),
        notifyOnSubmission: z.boolean(),
      }),
    );
    return c.json(await createInboxLink(deps, loadScope(deps, c.var.auth.account), body));
  });
  app.delete("/v1/inbox-links/:id", auth, (c) => {
    revokeInboxLink(deps, c.var.auth.account.id, idParam(c));
    return c.json({ ok: true as const });
  });
  app.get("/v1/inbox-links/:id/submissions", auth, (c) => c.json(listSubmissions(deps, c.var.auth.account.id, idParam(c))));
  app.post("/v1/inbox-links/:id/nudge", auth, async (c) => {
    const body = await jsonBody(c, z.object({ submissionId: Id }));
    return c.json({ message: nudgeMessage(deps, c.var.auth.account, idParam(c), body.submissionId) });
  });

  // --- Public sender side (apps/portal) ----------------------------------------------------------
  app.get("/v1/public/inbox/:token", (c) => {
    deps.limiter.enforce(`public:inbox:${clientIp(c, deps)}`, 120, 60_000);
    return c.json(publicInboxView(deps, c.req.param("token")));
  });
  app.post("/v1/public/inbox/:token/verify/start", async (c) => {
    const body = await jsonBody(c, z.object({ email: z.string().max(254).optional(), phone: z.string().max(32).optional() }));
    await startSenderVerification(deps, c.req.param("token"), body, clientIp(c, deps));
    return c.json({ ok: true as const });
  });
  app.post("/v1/public/inbox/:token/submissions", async (c) => {
    const body = await jsonBody(
      c,
      z.object({
        senderName: z.string().trim().min(1).max(LIMITS.senderName),
        email: z.string().max(254).optional(),
        phone: z.string().max(32).optional(),
        verificationCode: z.string().max(12).optional(),
      }),
    );
    return c.json(createSubmission(deps, c.req.param("token"), body, clientIp(c, deps)));
  });
  /** (multipart) `file`, `itemId`; header `X-Upload-Token`. */
  app.post("/v1/public/inbox/:token/submissions/:submissionId/files", async (c) => {
    const [ip, most] = [clientIp(c, deps), deps.config.inboxMaxFileBytes];
    const session = [c.req.param("token"), idParam(c, "submissionId"), c.req.header("x-upload-token")] as const;
    deps.limiter.enforce(`inbox:upload:${ip}`, 200, HOUR);
    // Before anything of the file is read: did somebody ask for it?
    assertSubmissionOpen(deps, ...session);
    return deps.strangersRoom.within(ip, toldSize(c) ?? uploadSize(most), async () => {
      const form = await readForm(c, most);
      const file = formFile(form, most, "file");
      if (!file) throw fail.validation('The "file" part is required.');
      const itemId = formText(form, "itemId", 100)?.trim();
      if (!itemId) throw fail.validation('The "itemId" part is required.');
      return c.json(await addSubmissionFile(deps, ...session, file, itemId));
    });
  });
  /** Header `X-Upload-Token` (the same token as for uploads). */
  app.post("/v1/public/inbox/:token/submissions/:submissionId/submit", async (c) => {
    const body = await jsonBody(c, z.object({ sendCopyTo: z.string().max(254).optional() }).optional());
    return c.json(await submitSubmission(deps, c.req.param("token"), idParam(c, "submissionId"), c.req.header("x-upload-token"), body ?? {}));
  });
}
