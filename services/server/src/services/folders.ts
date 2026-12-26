import { ALWAYS_CREATED_FOLDERS, SENSITIVE_FOLDER_KEYS, USE_CASE_FOLDERS, type DefaultFolderKey, type DefaultFolderSpec, type FamilyRole, type Folder, type Locale, type UseCase } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { AccountRow, FolderRow } from "../db/rows.ts";
import { parseJson } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { iso } from "../util/time.ts";
import { familyMembership } from "./plans.ts";

/**
 * Folders and access scope. A user can reach:
 *  - every folder of their personal library (role "owner");
 *  - the family library and folders other members shared with the family (their family role, App. G);
 *  - folders an owner designated for emergency access once the waiting period passed ("trustee", read-only).
 */
export type Role = "owner" | FamilyRole | "trustee";

const STRENGTH: Record<Role, number> = { owner: 5, manager: 4, editor: 3, viewer: 2, trustee: 1 };

export const canRead = (_r: Role) => true;
export const canWrite = (r: Role) => r === "owner" || r === "manager" || r === "editor";
export const canShare = canWrite;
export const canManage = (r: Role) => r === "owner" || r === "manager";

export interface FolderInfo {
  row: FolderRow;
  path: string;
  role: Role;
  shared: boolean;
  /** This folder or an ancestor is marked sensitive. */
  sensitive: boolean;
}

export interface Scope {
  account: AccountRow;
  personalLibraryId: string;
  family: ReturnType<typeof familyMembership>;
  folders: Map<string, FolderInfo>;
}

function libraryFolders(deps: AppDeps, libraryId: string): FolderRow[] {
  return deps.db.all<FolderRow>("SELECT * FROM folders WHERE library_id = ? ORDER BY name", libraryId);
}

/** path + inherited sensitivity for every folder of a library */
function annotate(rows: FolderRow[]): Map<string, { path: string; sensitive: boolean }> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const memo = new Map<string, { path: string; sensitive: boolean }>();
  const visit = (r: FolderRow, depth = 0): { path: string; sensitive: boolean } => {
    const hit = memo.get(r.id);
    if (hit) return hit;
    const parent = r.parent_id ? byId.get(r.parent_id) : undefined;
    const up = parent && depth < 64 ? visit(parent, depth + 1) : { path: "", sensitive: false };
    const v = { path: up.path ? `${up.path}/${r.name}` : r.name, sensitive: up.sensitive || !!r.sensitive };
    memo.set(r.id, v);
    return v;
  };
  rows.forEach((r) => visit(r));
  return memo;
}

function subtree(rows: FolderRow[], rootIds: Set<string>): Set<string> {
  const children = new Map<string, string[]>();
  for (const r of rows) if (r.parent_id) children.set(r.parent_id, [...(children.get(r.parent_id) ?? []), r.id]);
  const out = new Set<string>();
  const stack = [...rootIds].filter((id) => rows.some((r) => r.id === id));
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

export function emergencyActive(
  row: { status: string | null; grants_at: string | null },
  now: Date,
): boolean {
  if (row.status === "granted") return true;
  return row.status === "pending" && !!row.grants_at && Date.parse(row.grants_at) <= now.getTime();
}

export function loadScope(deps: AppDeps, account: AccountRow): Scope {
  const folders = new Map<string, FolderInfo>();
  const add = (rows: FolderRow[], ids: Set<string> | null, role: Role, shared: boolean) => {
    const ann = annotate(rows);
    for (const r of rows) {
      if (ids && !ids.has(r.id)) continue;
      const existing = folders.get(r.id);
      if (existing && STRENGTH[existing.role] >= STRENGTH[role]) {
        if (shared) existing.shared = true;
        continue;
      }
      const a = ann.get(r.id)!;
      folders.set(r.id, { row: r, path: a.path, role, shared: shared || !!existing?.shared, sensitive: a.sensitive });
    }
  };

  const personal = libraryFolders(deps, account.personal_library_id);
  add(personal, null, "owner", false);

  const family = familyMembership(deps, account.id);
  if (family) {
    add(libraryFolders(deps, family.libraryId), null, family.role, true);
    const shared = deps.db.all<{ folder_id: string; library_id: string }>(
      "SELECT s.folder_id, f.library_id FROM family_shared_folders s JOIN folders f ON f.id = s.folder_id WHERE s.family_id = ?",
      family.familyId,
    );
    const byLib = new Map<string, Set<string>>();
    for (const s of shared) byLib.set(s.library_id, (byLib.get(s.library_id) ?? new Set()).add(s.folder_id));
    for (const [libId, roots] of byLib) {
      if (libId === family.libraryId) continue;
      const rows = libId === account.personal_library_id ? personal : libraryFolders(deps, libId);
      const ids = subtree(rows, roots);
      add(rows, ids, libId === account.personal_library_id ? "owner" : family.role, true);
    }
  }

  const now = deps.clock.now();
  const emergency = deps.db.all<{ owner_account_id: string; folder_ids: string; status: string | null; grants_at: string | null }>(
    "SELECT owner_account_id, folder_ids, status, grants_at FROM emergency_access WHERE trustee_account_id = ? AND status IS NOT NULL",
    account.id,
  );
  for (const e of emergency) {
    if (!emergencyActive(e, now)) continue;
    const owner = deps.db.get<{ personal_library_id: string }>("SELECT personal_library_id FROM accounts WHERE id = ?", e.owner_account_id);
    if (!owner) continue;
    const rows = libraryFolders(deps, owner.personal_library_id);
    add(rows, subtree(rows, new Set(parseJson<string[]>(e.folder_ids, []))), "trustee", false);
  }

  return { account, personalLibraryId: account.personal_library_id, family, folders };
}

/** The folder and everything below it that the caller can see. */
export function folderSubtree(scope: Scope, rootId: string): string[] {
  const rows = [...scope.folders.values()].map((f) => f.row);
  return [...subtree(rows, new Set([rootId]))];
}

export function toFolder(info: FolderInfo, scope: Scope): Folder {
  const parentVisible = info.row.parent_id && scope.folders.has(info.row.parent_id);
  return {
    id: info.row.id,
    libraryId: info.row.library_id,
    parentId: parentVisible ? info.row.parent_id : null,
    name: info.row.name,
    path: info.path,
    sensitive: !!info.row.sensitive,
    ...(info.row.system_key ? { systemKey: info.row.system_key as DefaultFolderKey } : {}),
    ...(info.shared ? { shared: true } : {}),
    ...(canWrite(info.role) ? {} : { readOnly: true }),
  };
}

export function listFolders(scope: Scope): Folder[] {
  return [...scope.folders.values()].sort((a, b) => a.path.localeCompare(b.path)).map((f) => toFolder(f, scope));
}

export function requireFolder(scope: Scope, id: string, need: "read" | "write" = "read"): FolderInfo {
  const f = scope.folders.get(id);
  if (!f) throw fail.notFound("Folder");
  if (need === "write" && !canWrite(f.role)) throw fail.forbidden("You can only view this folder.");
  return f;
}

/** Folder names: no path separators or control chars, trimmed, ≤ 120 chars. */
export function cleanFolderName(deps: AppDeps, raw: string): string {
  const name = deps.libs.core.sanitizeFileName(raw.replace(/[/\\]/g, " "), 120);
  if (!name || name === "." || name === ".." || name.startsWith(".freedomscan")) throw fail.validation("Choose a different folder name.");
  return name;
}

const nameTaken = () => fail.conflict("A folder with this name already exists here.", { reason: "name_taken" });

function siblingExists(deps: AppDeps, libraryId: string, parentId: string | null, name: string, exceptId?: string): FolderRow | undefined {
  return deps.db.get<FolderRow>(
    "SELECT * FROM folders WHERE library_id = ? AND ifnull(parent_id, '') = ? AND lower(name) = lower(?) AND id != ?",
    libraryId,
    parentId ?? "",
    name,
    exceptId ?? "",
  );
}

export function insertFolder(
  deps: AppDeps,
  f: { libraryId: string; parentId: string | null; name: string; sensitive: boolean; systemKey?: string | null },
): FolderRow {
  const row: FolderRow = {
    id: newId(),
    library_id: f.libraryId,
    parent_id: f.parentId,
    name: f.name,
    sensitive: f.sensitive ? 1 : 0,
    system_key: f.systemKey ?? null,
    created_at: iso(deps.clock.now()),
  };
  deps.db.run(
    "INSERT INTO folders (id, library_id, parent_id, name, sensitive, system_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    row.id,
    row.library_id,
    row.parent_id,
    row.name,
    row.sensitive,
    row.system_key,
    row.created_at,
  );
  return row;
}

export function createFolder(deps: AppDeps, scope: Scope, input: { name: string; parentId: string | null; sensitive?: boolean }): Folder {
  const name = cleanFolderName(deps, input.name);
  let libraryId = scope.personalLibraryId;
  let parentSensitive = false;
  if (input.parentId) {
    const parent = requireFolder(scope, input.parentId, "write");
    libraryId = parent.row.library_id;
    parentSensitive = parent.sensitive;
  }
  if (siblingExists(deps, libraryId, input.parentId, name)) throw nameTaken();
  const row = insertFolder(deps, { libraryId, parentId: input.parentId, name, sensitive: input.sensitive ?? parentSensitive });
  const fresh = loadScope(deps, scope.account);
  return toFolder(fresh.folders.get(row.id)!, fresh);
}

export function updateFolder(
  deps: AppDeps,
  scope: Scope,
  id: string,
  patch: { name?: string; parentId?: string | null; sensitive?: boolean },
): { folder: Folder; /** What the documents in it say of themselves has changed. */ documentsToo: boolean } {
  const f = requireFolder(scope, id, "write");
  let name = f.row.name;
  let parentId = f.row.parent_id;
  if (patch.name !== undefined) name = cleanFolderName(deps, patch.name);
  if (patch.parentId !== undefined && patch.parentId !== f.row.parent_id) {
    if (patch.parentId !== null) {
      const parent = requireFolder(scope, patch.parentId, "write");
      if (parent.row.library_id !== f.row.library_id) throw fail.validation("Folders can only move within the same library.");
      // cycle check: the new parent must not be inside the moved folder
      let cur: FolderRow | undefined = parent.row;
      for (let i = 0; cur && i < 64; i++) {
        if (cur.id === f.row.id) throw fail.validation("A folder can't be moved into itself.");
        cur = cur.parent_id ? deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", cur.parent_id) : undefined;
      }
    } else if (f.row.library_id !== scope.personalLibraryId && f.role !== "manager") {
      throw fail.forbidden("Only family managers can move folders to the top level.");
    }
    parentId = patch.parentId;
  }
  if (patch.sensitive !== undefined && !canManageFolderSettings(f.role)) throw fail.forbidden("Only managers can change folder settings.");
  if ((name !== f.row.name || parentId !== f.row.parent_id) && siblingExists(deps, f.row.library_id, parentId, name, f.row.id)) {
    throw nameTaken();
  }
  deps.db.run(
    "UPDATE folders SET name = ?, parent_id = ?, sensitive = ? WHERE id = ?",
    name,
    parentId,
    patch.sensitive === undefined ? f.row.sensitive : patch.sensitive ? 1 : 0,
    f.row.id,
  );
  const fresh = loadScope(deps, scope.account);
  const now = fresh.folders.get(f.row.id)!;
  const locked = now.sensitive && !f.sensitive;
  if (locked) {
    // Like a document that is moved into such a folder: it stays sensitive wherever it goes from here.
    const ids = folderSubtree(fresh, f.row.id);
    deps.db.run(`UPDATE documents SET sensitivity = 'sensitive' WHERE folder_id IN (${ids.map(() => "?").join(", ")})`, ...ids);
  }
  return { folder: toFolder(now, fresh), documentsToo: locked || name !== f.row.name || parentId !== f.row.parent_id };
}

const canManageFolderSettings = (r: Role) => r === "owner" || r === "manager";

/** Returns (creating if needed) the system folder `key` at the root of `libraryId`. */
export function ensureSystemFolder(deps: AppDeps, libraryId: string, key: DefaultFolderKey, locale: Locale): FolderRow {
  const existing = deps.db.get<FolderRow>("SELECT * FROM folders WHERE library_id = ? AND system_key = ?", libraryId, key);
  if (existing) return existing;
  const name = deps.libs.i18n.folderLabel(key, locale);
  const clash = siblingExists(deps, libraryId, null, name);
  if (clash) {
    if (!clash.system_key) deps.db.run("UPDATE folders SET system_key = ? WHERE id = ?", key, clash.id);
    return clash;
  }
  return insertFolder(deps, { libraryId, parentId: null, name, sensitive: false, systemKey: key });
}

/** Creates the default folders for the chosen use cases (§7.3). Idempotent by system key. */
export function createDefaultFolders(deps: AppDeps, scope: Scope, uses: UseCase[], locale: Locale, year: number): Folder[] {
  const planned = deps.libs.core.planDefaultFolders(uses, year);
  deps.db.tx(() => {
    const byKey = new Map<string, FolderRow>(
      deps.db
        .all<FolderRow>("SELECT * FROM folders WHERE library_id = ? AND system_key IS NOT NULL", scope.personalLibraryId)
        .map((r) => [r.system_key!, r]),
    );
    for (const p of planned) {
      if (byKey.has(p.key)) continue;
      const parent = p.parent ? byKey.get(p.parent) : undefined;
      const parentId = parent?.id ?? null;
      const name = p.isYear ? String(year) : deps.libs.i18n.folderLabel(p.key, locale);
      const clash = siblingExists(deps, scope.personalLibraryId, parentId, name);
      if (clash) {
        if (!clash.system_key) deps.db.run("UPDATE folders SET system_key = ? WHERE id = ?", p.key, clash.id);
        byKey.set(p.key, { ...clash, system_key: p.key });
        continue;
      }
      const row = insertFolder(deps, {
        libraryId: scope.personalLibraryId,
        parentId,
        name,
        sensitive: p.sensitive || !!parent?.sensitive,
        systemKey: p.key,
      });
      byKey.set(p.key, row);
    }
  });
  return listFolders(loadScope(deps, scope.account));
}

const FOLDER_SPECS: DefaultFolderSpec[] = [...ALWAYS_CREATED_FOLDERS, ...Object.values(USE_CASE_FOLDERS).flat()];

/** The folder for one kind of document, made now, with the one it lies in, when this library has none. */
export function defaultFolder(deps: AppDeps, scope: Scope, key: DefaultFolderKey, locale: Locale, year: number): Folder {
  const libraryId = scope.personalLibraryId;
  const place = (k: DefaultFolderKey): FolderRow => {
    const spec = FOLDER_SPECS.find((s) => s.key === k);
    const name = spec?.isYear ? String(year) : deps.libs.i18n.folderLabel(k, locale);
    const own = deps.db.get<FolderRow>("SELECT * FROM folders WHERE library_id = ? AND system_key = ?", libraryId, k);
    if (own && (!spec?.isYear || own.name === name)) return own;
    const parent = spec?.parent ? place(spec.parent) : undefined;
    // One folder carries the key; those of other years are plain folders beside it.
    const systemKey = own ? null : k;
    const same = siblingExists(deps, libraryId, parent?.id ?? null, name);
    if (same) {
      if (!same.system_key && systemKey) deps.db.run("UPDATE folders SET system_key = ? WHERE id = ?", systemKey, same.id);
      return same;
    }
    return insertFolder(deps, { libraryId, parentId: parent?.id ?? null, name, sensitive: !!spec?.sensitive || SENSITIVE_FOLDER_KEYS.has(k) || !!parent?.sensitive, systemKey });
  };
  const row = deps.db.tx(() => place(key));
  const fresh = loadScope(deps, scope.account);
  return toFolder(fresh.folders.get(row.id)!, fresh);
}

/**
 * Resolves a human folder path ("Finance/Receipts/2026") inside the personal library, creating
 * missing segments. Empty path → Inbox.
 */
export function resolveFolderPath(deps: AppDeps, scope: Scope, path: string): FolderRow {
  const segments = path
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..");
  if (!segments.length) return ensureSystemFolder(deps, scope.personalLibraryId, "inbox", scope.account.locale as Locale);
  let parentId: string | null = null;
  let row: FolderRow | undefined;
  for (const seg of segments.slice(0, 32)) {
    const name = cleanFolderName(deps, seg);
    row = siblingExists(deps, scope.personalLibraryId, parentId, name);
    if (!row) {
      const parent: FolderRow | undefined = parentId ? deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", parentId) : undefined;
      row = insertFolder(deps, { libraryId: scope.personalLibraryId, parentId, name, sensitive: !!parent?.sensitive });
    }
    parentId = row.id;
  }
  return row!;
}

/** Path of a folder (any library), used where no scope is loaded (jobs, public routes). */
export function folderPath(deps: AppDeps, folderId: string): string {
  const parts: string[] = [];
  let cur = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", folderId);
  for (let i = 0; cur && i < 64; i++) {
    parts.unshift(cur.name);
    cur = cur.parent_id ? deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", cur.parent_id) : undefined;
  }
  return parts.join("/");
}

export function folderIsSensitive(deps: AppDeps, folderId: string): boolean {
  let cur = deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", folderId);
  for (let i = 0; cur && i < 64; i++) {
    if (cur.sensitive) return true;
    cur = cur.parent_id ? deps.db.get<FolderRow>("SELECT * FROM folders WHERE id = ?", cur.parent_id) : undefined;
  }
  return false;
}

/** Finds or creates a child folder by name (used for inbox "<destination>/<sender>/"). */
export function ensureChildFolder(deps: AppDeps, parent: FolderRow, name: string): FolderRow {
  const clean = cleanFolderName(deps, name);
  return (
    siblingExists(deps, parent.library_id, parent.id, clean) ??
    insertFolder(deps, { libraryId: parent.library_id, parentId: parent.id, name: clean, sensitive: !!parent.sensitive })
  );
}
