import type { InboxItem } from "@freedomscan/schema";
import type { UploadFile } from "../api/types.ts";
import type { CapturedPage } from "../capture/types.ts";

/**
 * Sender-side checklist (§8.12 "sender flow"): tap an item → add pages → confirm ("ready").
 * Changing a ready item's pages sends it back to "draft" so nothing unconfirmed is ever sent.
 *
 *   empty ──add──▶ draft ──confirm──▶ ready
 *     ▲             │  ▲                 │
 *     └─remove all──┘  └──add/remove/reopen┘
 */
export type ItemStatus = "empty" | "draft" | "ready";

export interface ItemState {
  status: ItemStatus;
  pages: CapturedPage[];
  /** Built at confirm time (one PDF, or JPEG fallback); cleared when pages change. */
  files: UploadFile[];
  usedFallback: boolean;
}

export interface ChecklistNotice {
  itemId: string;
  kind: "max_pages";
  max: number;
  rejected: number;
}

export interface ChecklistState {
  items: InboxItem[];
  byId: Record<string, ItemState>;
  notice: ChecklistNotice | null;
}

export type ChecklistAction =
  | { type: "add_pages"; itemId: string; pages: CapturedPage[] }
  | { type: "remove_page"; itemId: string; pageId: string }
  | { type: "insert_page"; itemId: string; page: CapturedPage; index: number }
  | { type: "replace_page"; itemId: string; pageId: string; page: CapturedPage }
  | { type: "confirm"; itemId: string; files: UploadFile[]; usedFallback?: boolean }
  | { type: "reopen"; itemId: string }
  | { type: "clear_notice" };

const EMPTY: ItemState = { status: "empty", pages: [], files: [], usedFallback: false };

export function initChecklist(items: InboxItem[]): ChecklistState {
  const byId: Record<string, ItemState> = {};
  for (const it of items) byId[it.id] = EMPTY;
  return { items, byId, notice: null };
}

export function pageCount(s: ItemState | undefined): number {
  return (s?.pages ?? []).reduce((n, p) => n + p.pageCount, 0);
}

/** Pages still allowed for an item (null = no limit). */
export function remainingPages(item: InboxItem, s: ItemState | undefined): number | null {
  if (!item.maxPages) return null;
  return Math.max(0, item.maxPages - pageCount(s));
}

function withPages(pages: CapturedPage[]): ItemState {
  return { status: pages.length ? "draft" : "empty", pages, files: [], usedFallback: false };
}

export function checklistReducer(state: ChecklistState, action: ChecklistAction): ChecklistState {
  if (action.type === "clear_notice") return state.notice ? { ...state, notice: null } : state;
  const item = state.items.find((i) => i.id === action.itemId);
  const cur = state.byId[action.itemId];
  if (!item || !cur) return state;
  const put = (next: ItemState, notice: ChecklistNotice | null = null): ChecklistState => ({
    ...state,
    byId: { ...state.byId, [item.id]: next },
    notice,
  });

  switch (action.type) {
    case "add_pages": {
      let left = remainingPages(item, cur);
      const accepted: CapturedPage[] = [];
      let rejected = 0;
      for (const p of action.pages) {
        if (left !== null && p.pageCount > left) {
          rejected += 1;
          continue;
        }
        accepted.push(p);
        if (left !== null) left -= p.pageCount;
      }
      const notice = rejected > 0 ? { itemId: item.id, kind: "max_pages" as const, max: item.maxPages ?? 0, rejected } : null;
      if (accepted.length === 0) return { ...state, notice };
      return put(withPages([...cur.pages, ...accepted]), notice);
    }
    case "remove_page": {
      if (!cur.pages.some((p) => p.id === action.pageId)) return state;
      return put(withPages(cur.pages.filter((p) => p.id !== action.pageId)));
    }
    case "insert_page": {
      const left = remainingPages(item, cur);
      if (left !== null && action.page.pageCount > left) {
        return { ...state, notice: { itemId: item.id, kind: "max_pages", max: item.maxPages ?? 0, rejected: 1 } };
      }
      const pages = [...cur.pages];
      pages.splice(Math.max(0, Math.min(action.index, pages.length)), 0, action.page);
      return put(withPages(pages));
    }
    case "replace_page": {
      const idx = cur.pages.findIndex((p) => p.id === action.pageId);
      if (idx < 0) return state;
      const old = cur.pages[idx]!;
      const left = (remainingPages(item, cur) ?? Number.POSITIVE_INFINITY) + old.pageCount;
      if (action.page.pageCount > left) {
        return { ...state, notice: { itemId: item.id, kind: "max_pages", max: item.maxPages ?? 0, rejected: 1 } };
      }
      const pages = [...cur.pages];
      pages[idx] = action.page;
      return put(withPages(pages));
    }
    case "confirm": {
      if (cur.pages.length === 0 || action.files.length === 0) return state;
      return put({ status: "ready", pages: cur.pages, files: action.files, usedFallback: Boolean(action.usedFallback) });
    }
    case "reopen": {
      if (cur.status !== "ready") return state;
      return put(withPages(cur.pages));
    }
  }
}

export interface ChecklistSummary {
  total: number;
  done: number;
  requiredTotal: number;
  requiredDone: number;
  missingRequired: InboxItem[];
  /** Every required item is confirmed and at least one item is ready. */
  canSubmit: boolean;
  /** First item that still needs work: required ones first, then optional ones not started. */
  next: InboxItem | null;
  /** Items that will actually be sent (ready). */
  ready: InboxItem[];
  /** Items with pages that were never confirmed — they are NOT sent. */
  drafts: InboxItem[];
}

export function summarize(state: ChecklistState): ChecklistSummary {
  const status = (it: InboxItem) => state.byId[it.id]?.status ?? "empty";
  const required = state.items.filter((i) => i.required);
  const missingRequired = required.filter((i) => status(i) !== "ready");
  const ready = state.items.filter((i) => status(i) === "ready");
  const drafts = state.items.filter((i) => status(i) === "draft");
  const next = missingRequired[0] ?? state.items.find((i) => !i.required && status(i) !== "ready") ?? null;
  return {
    total: state.items.length,
    done: ready.length,
    requiredTotal: required.length,
    requiredDone: required.length - missingRequired.length,
    missingRequired,
    canSubmit: missingRequired.length === 0 && ready.length > 0,
    next,
    ready,
    drafts,
  };
}

/** Everything that will be uploaded, in checklist order, with stable keys for resume. */
export function plannedUploads(state: ChecklistState): { key: string; itemId: string; file: UploadFile }[] {
  const out: { key: string; itemId: string; file: UploadFile }[] = [];
  for (const it of state.items) {
    const s = state.byId[it.id];
    if (s?.status !== "ready") continue;
    s.files.forEach((file, i) => out.push({ key: `${it.id}#${i}`, itemId: it.id, file }));
  }
  return out;
}
