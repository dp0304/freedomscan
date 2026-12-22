import type { InboxItem } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { checklistReducer, initChecklist, pageCount, plannedUploads, remainingPages, summarize, type ChecklistState } from "../src/inbox/checklist.ts";
import { fakePage, fakeUpload } from "./helpers.tsx";

const ITEMS: InboxItem[] = [
  { id: "id", name: "ID card", required: true, maxPages: 2 },
  { id: "pay", name: "Payslips", required: true },
  { id: "ref", name: "Reference", required: false, maxPages: 1 },
];

function addAndConfirm(s: ChecklistState, itemId: string, pages = 1): ChecklistState {
  const page = Array.from({ length: pages }, () => fakePage());
  s = checklistReducer(s, { type: "add_pages", itemId, pages: page });
  return checklistReducer(s, { type: "confirm", itemId, files: [fakeUpload(itemId, pages)] });
}

describe("inbox checklist", () => {
  it("starts with every item empty and nothing sendable", () => {
    const s = initChecklist(ITEMS);
    const sum = summarize(s);
    expect(Object.values(s.byId).map((i) => i.status)).toEqual(["empty", "empty", "empty"]);
    expect(sum).toMatchObject({ total: 3, done: 0, requiredTotal: 2, requiredDone: 0, canSubmit: false });
    expect(sum.next?.id).toBe("id");
  });

  it("moves empty → draft → ready, and back to draft when reopened or edited", () => {
    let s = initChecklist(ITEMS);
    s = checklistReducer(s, { type: "add_pages", itemId: "id", pages: [fakePage()] });
    expect(s.byId.id?.status).toBe("draft");
    s = checklistReducer(s, { type: "confirm", itemId: "id", files: [fakeUpload("id")] });
    expect(s.byId.id?.status).toBe("ready");
    expect(summarize(s).next?.id).toBe("pay");

    s = checklistReducer(s, { type: "reopen", itemId: "id" });
    expect(s.byId.id).toMatchObject({ status: "draft", files: [] });

    s = checklistReducer(s, { type: "confirm", itemId: "id", files: [fakeUpload("id")] });
    s = checklistReducer(s, { type: "add_pages", itemId: "id", pages: [fakePage()] });
    expect(s.byId.id).toMatchObject({ status: "draft", files: [] });
    expect(pageCount(s.byId.id)).toBe(2);
  });

  it("does not confirm an item without pages or without built files", () => {
    let s = initChecklist(ITEMS);
    expect(checklistReducer(s, { type: "confirm", itemId: "id", files: [fakeUpload()] })).toBe(s);
    s = checklistReducer(s, { type: "add_pages", itemId: "id", pages: [fakePage()] });
    expect(checklistReducer(s, { type: "confirm", itemId: "id", files: [] }).byId.id?.status).toBe("draft");
  });

  it("enforces the item's page limit and explains what was left out", () => {
    let s = initChecklist(ITEMS);
    s = checklistReducer(s, { type: "add_pages", itemId: "id", pages: [fakePage(), fakePage(), fakePage()] });
    expect(pageCount(s.byId.id)).toBe(2);
    expect(s.notice).toEqual({ itemId: "id", kind: "max_pages", max: 2, rejected: 1 });
    expect(remainingPages(ITEMS[0]!, s.byId.id)).toBe(0);

    s = checklistReducer(s, { type: "clear_notice" });
    expect(s.notice).toBeNull();

    // A 3-page PDF does not fit a 1-page item; a 1-page one does.
    s = checklistReducer(s, { type: "add_pages", itemId: "ref", pages: [fakePage({ kind: "pdf", pageCount: 3 })] });
    expect(pageCount(s.byId.ref)).toBe(0);
    expect(s.notice?.rejected).toBe(1);
    s = checklistReducer(s, { type: "add_pages", itemId: "ref", pages: [fakePage({ kind: "pdf", pageCount: 1 })] });
    expect(pageCount(s.byId.ref)).toBe(1);
    expect(remainingPages(ITEMS[1]!, s.byId.pay)).toBeNull();
  });

  it("deletes, restores (undo) and retakes pages within the limit", () => {
    let s = initChecklist(ITEMS);
    const [a, b] = [fakePage(), fakePage()];
    s = checklistReducer(s, { type: "add_pages", itemId: "id", pages: [a, b] });
    s = checklistReducer(s, { type: "remove_page", itemId: "id", pageId: a.id });
    expect(s.byId.id?.pages.map((p) => p.id)).toEqual([b.id]);
    s = checklistReducer(s, { type: "insert_page", itemId: "id", page: a, index: 0 });
    expect(s.byId.id?.pages.map((p) => p.id)).toEqual([a.id, b.id]);

    const c = fakePage();
    s = checklistReducer(s, { type: "replace_page", itemId: "id", pageId: b.id, page: c });
    expect(s.byId.id?.pages.map((p) => p.id)).toEqual([a.id, c.id]);
    // Retaking with a 2-page PDF would exceed the 2-page limit.
    const tooBig = checklistReducer(s, { type: "replace_page", itemId: "id", pageId: c.id, page: fakePage({ kind: "pdf", pageCount: 2 }) });
    expect(tooBig.byId.id?.pages.map((p) => p.id)).toEqual([a.id, c.id]);
    expect(tooBig.notice?.kind).toBe("max_pages");

    s = checklistReducer(s, { type: "remove_page", itemId: "id", pageId: a.id });
    s = checklistReducer(s, { type: "remove_page", itemId: "id", pageId: c.id });
    expect(s.byId.id?.status).toBe("empty");
  });

  it("can submit once every required item is ready; optional items and drafts are not required", () => {
    let s = initChecklist(ITEMS);
    s = addAndConfirm(s, "id", 2);
    expect(summarize(s).canSubmit).toBe(false);
    s = addAndConfirm(s, "pay", 3);
    s = checklistReducer(s, { type: "add_pages", itemId: "ref", pages: [fakePage()] }); // draft, never confirmed
    const sum = summarize(s);
    expect(sum).toMatchObject({ canSubmit: true, done: 2, requiredDone: 2 });
    expect(sum.drafts.map((i) => i.id)).toEqual(["ref"]);
    expect(sum.next?.id).toBe("ref");
    expect(plannedUploads(s).map((u) => [u.key, u.itemId])).toEqual([
      ["id#0", "id"],
      ["pay#0", "pay"],
    ]);
  });

  it("ignores actions for unknown items", () => {
    const s = initChecklist(ITEMS);
    expect(checklistReducer(s, { type: "add_pages", itemId: "nope", pages: [fakePage()] })).toBe(s);
  });
});
