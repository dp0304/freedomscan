import { describe, expect, it } from "vitest";
import type { McpToolName, PermissionLevel } from "@freedomscan/schema";
import { callTool, type ToolCallResult } from "../src/index.ts";
import { ctx, grant, setup, text } from "./fixtures.ts";

/**
 * Full permission matrix (App. F): 10 tools × 5 levels on the folder "Home" (d_receipt).
 * The AI also has the profile-card and share-link grants, so only the folder level decides.
 */

const ARGS: Record<McpToolName, unknown> = {
  search_documents: { query: "coffee" },
  get_document: { id: "d_receipt" },
  list_folders: {},
  list_reminders: { withinDays: 60 },
  save_document: { title: "Note", folderId: "f_home", content: "Buy milk" },
  propose_edit: { documentId: "d_receipt", action: { kind: "rename", title: "Coffee receipt (March)" } },
  apply_edit: { documentId: "d_receipt", action: { kind: "rename", title: "Coffee receipt (March)" } },
  fill_form: { documentId: "d_receipt", profileCardId: "pc_anna" },
  create_share_link: { documentIds: ["d_receipt"] },
  create_packet: { purpose: "tax filing" },
};

type Row = [hidden: string, titles: string, read: string, propose: string, write: string];

const EXPECTED: Record<McpToolName, Row> = {
  search_documents: ["results:0", "results:1 snippet:no", "results:1 snippet:yes", "results:1 snippet:yes", "results:1 snippet:yes"],
  get_document: ["notfound", "denied", "ok", "ok", "ok"],
  list_folders: ["home:none", "home:titles", "home:read", "home:propose", "home:write"],
  list_reminders: ["reminders:0", "reminders:0", "reminders:2", "reminders:2", "reminders:2"], // Home + Home/Bills; never the sensitive passport,
  save_document: ["notfound", "denied", "denied", "pending", "applied"],
  propose_edit: ["notfound", "denied", "denied", "pending", "pending"],
  apply_edit: ["notfound", "denied", "denied", "denied", "applied"],
  fill_form: ["notfound", "denied", "denied", "pending", "pending"],
  create_share_link: ["notfound", "denied", "pending", "pending", "pending"],
  create_packet: ["denied", "denied", "Tax forms:missing,Receipts:found", "Tax forms:missing,Receipts:found", "Tax forms:missing,Receipts:found"],
};

const LEVELS: PermissionLevel[] = ["hidden", "titles", "read", "propose", "write"];

function summarize(tool: McpToolName, r: ToolCallResult): string {
  const t = text(r);
  if (r.isError) {
    if (/not found/i.test(t)) return "notfound";
    if (/permission denied|needs "read" access/i.test(t)) return "denied";
    return `error: ${t}`;
  }
  const s = r.structuredContent as Record<string, any>;
  switch (tool) {
    case "search_documents":
      return s.results.length === 0 ? "results:0" : `results:${s.results.length} snippet:${s.results[0].snippet ? "yes" : "no"}`;
    case "list_folders":
      return `home:${s.folders.find((f: { path: string }) => f.path === "Home")?.level ?? "none"}`;
    case "list_reminders":
      return `reminders:${s.reminders.length}`;
    case "create_packet":
      return s.items.map((i: { label: string; status: string }) => `${i.label}:${i.status}`).join(",");
    default:
      if (s.status === "pending_confirmation") return "pending";
      if (s.status === "applied") return "applied";
      return "ok";
  }
}

describe("permission matrix: 10 tools × 5 levels", () => {
  const cases = (Object.keys(EXPECTED) as McpToolName[]).flatMap((tool) =>
    LEVELS.map((level, i) => ({ tool, level, expected: EXPECTED[tool][i]! })),
  );

  it.each(cases)("$tool at $level → $expected", async ({ tool, level, expected }) => {
    const { opts, audit, notifier, dataSource } = setup();
    const c = ctx(grant({ f_home: level }, { profileCards: true, shareLinks: true }));
    const r = await callTool(c, opts, tool, ARGS[tool]);
    expect(summarize(tool, r)).toBe(expected);

    // Exactly one audit event per call, with the right outcome.
    expect(audit.events).toHaveLength(1);
    const ev = audit.events[0]!;
    expect(ev.action).toBe(tool);
    expect(ev.actor).toEqual({ kind: "ai", id: "cl_claude", name: "Claude" });
    expect(ev.outcome).toBe(expected === "notfound" || expected === "denied" ? "denied" : "ok");

    // Proposals are created (and pushed) only for pending results; nothing else is written.
    expect(notifier.sent).toHaveLength(expected === "pending" ? 1 : 0);
    expect(dataSource.proposals.size).toBe(expected === "pending" ? 1 : 0);
    expect(dataSource.shareLinks).toHaveLength(0);
  });

  it("hidden documents and nonexistent documents give the same answer", async () => {
    const { opts, audit } = setup();
    const c = ctx(grant({ f_home: "read" }));
    const hidden = await callTool(c, opts, "get_document", { id: "d_bank" });
    const missing = await callTool(c, opts, "get_document", { id: "d_nope" });
    expect(text(hidden).replace("d_bank", "ID")).toBe(text(missing).replace("d_nope", "ID"));
    expect(audit.events.map((e) => e.outcome)).toEqual(["denied", "error"]);
  });
});
