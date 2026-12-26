import {
  CreateShareLinkInput,
  EditAction,
  FillFormInput,
  SaveDocumentInput,
  type Proposal,
} from "@freedomscan/schema";
import { z } from "zod";
import type { McpContext, McpDataSource } from "./types.ts";

/**
 * Proposals (§8.18.6): writes that need the user's confirmation are stored as a Proposal with a
 * before/after diff and pushed to the phone ("Claude wants to add 1 document to Tax/2026 —
 * Allow / Deny"). `payload` holds what to execute after approval; the host calls
 * `executeProposal` from its approve endpoint (POST /v1/proposals/:id/approve).
 */

export const ProposalPayload = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("save_document"), folderId: z.string(), input: SaveDocumentInput }),
  z.object({ tool: z.literal("edit"), documentId: z.string(), action: EditAction, reason: z.string().optional() }),
  z.object({ tool: z.literal("fill_form"), input: FillFormInput }),
  z.object({ tool: z.literal("create_share_link"), input: CreateShareLinkInput }),
]);
export type ProposalPayload = z.infer<typeof ProposalPayload>;

export type ProposalResult =
  | { tool: "save_document"; documentId: string; versionNumber: number; path: string }
  | { tool: "edit"; documentId: string; versionNumber: number }
  | { tool: "fill_form"; documentId: string; versionNumber: number }
  | { tool: "create_share_link"; url: string; expiresAt: string };

/**
 * Execute an APPROVED proposal (the user decided; AI permissions are not re-checked here).
 * Re-validates the stored payload. The host then marks the proposal approved with
 * `resultVersion` and records an audit event (actor: the user).
 */
export async function executeProposal(dataSource: McpDataSource, ctx: McpContext, proposal: Proposal): Promise<ProposalResult> {
  const payload = ProposalPayload.parse(proposal.payload);
  switch (payload.tool) {
    case "save_document": {
      const r = await dataSource.saveDocument(ctx, payload.input, payload.folderId);
      return { tool: "save_document", ...r };
    }
    case "edit": {
      const r = await dataSource.applyEdit(ctx, payload.documentId, payload.action);
      return { tool: "edit", documentId: r.documentId ?? payload.documentId, versionNumber: r.versionNumber };
    }
    case "fill_form": {
      const r = await dataSource.fillForm(ctx, payload.input);
      return { tool: "fill_form", documentId: payload.input.documentId, versionNumber: r.versionNumber };
    }
    case "create_share_link": {
      const r = await dataSource.createShareLink(ctx, payload.input);
      return { tool: "create_share_link", ...r };
    }
  }
}

/** Short human text for a value in a diff, with its line breaks. Never contains more than a preview of content. */
export function preview(text: string, max = 300): string {
  const t = text.replace(/[^\S\n]+/g, " ").replace(/ ?\n\s*/g, "\n").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
