import { PERMISSION_ORDER, type AiGrant, type Folder, type PermissionLevel, type Sensitivity } from "@freedomscan/schema";

/**
 * Permission engine (§8.18.3, App. G, §9.1).
 *
 * Per AI client, per folder: hidden < titles < read < propose < write.
 * 1. An expired grant hides everything.
 * 2. An explicit grant on a folder wins.
 * 3. Otherwise a folder inherits from its parent — but a SENSITIVE folder never inherits from a
 *    non-sensitive ancestor (granting "Finance" does not open "Finance/Bank statements"), and
 *    everything below a hidden-by-default sensitive folder stays hidden.
 * 4. Folders with no granted ancestor get `grant.defaultLevel`, except sensitive ones: hidden.
 * Sensitive DOCUMENTS (IDs, passports, tax…) are visible only inside a "sensitive grant": a
 * sensitive folder the user explicitly granted, or anything below it. Elsewhere they are hidden
 * and sensitive field values are masked.
 */

export type AccessSource = "explicit" | "inherited" | "default" | "sensitive_default" | "expired";

export interface FolderAccess {
  level: PermissionLevel;
  source: AccessSource;
  /** The user knowingly opened a sensitive subtree to this AI (sensitive docs + unmasked fields). */
  sensitiveGrant: boolean;
}

export function levelAtLeast(level: PermissionLevel, min: PermissionLevel): boolean {
  return PERMISSION_ORDER[level] >= PERMISSION_ORDER[min];
}

export function grantExpired(grant: AiGrant, now: Date = new Date()): boolean {
  if (!grant.expiresAt) return false;
  const t = Date.parse(grant.expiresAt);
  return Number.isNaN(t) || t <= now.getTime();
}

/** Lowest level wins when a folder is listed twice (fail safe). */
function explicitLevels(grant: AiGrant): Map<string, PermissionLevel> {
  const m = new Map<string, PermissionLevel>();
  for (const g of grant.folders) {
    const prev = m.get(g.folderId);
    m.set(g.folderId, prev === undefined || PERMISSION_ORDER[g.level] < PERMISSION_ORDER[prev] ? g.level : prev);
  }
  return m;
}

const HIDDEN_SENSITIVE: FolderAccess = { level: "hidden", source: "sensitive_default", sensitiveGrant: false };

/** Resolves folder access for one grant; memoized, cycle-safe. Create one per request. */
export class AccessResolver {
  private readonly byId = new Map<string, Folder>();
  private readonly explicit: Map<string, PermissionLevel>;
  private readonly memo = new Map<string, FolderAccess>();
  private readonly expired: boolean;

  constructor(
    private readonly grant: AiGrant,
    folders: Folder[],
    now: Date = new Date(),
  ) {
    for (const f of folders) this.byId.set(f.id, f);
    this.explicit = explicitLevels(grant);
    this.expired = grantExpired(grant, now);
  }

  get folders(): Folder[] {
    return [...this.byId.values()];
  }

  folder(id: string): Folder | undefined {
    return this.byId.get(id);
  }

  access(folderOrId: Folder | string): FolderAccess {
    const folder = typeof folderOrId === "string" ? this.byId.get(folderOrId) : folderOrId;
    if (!folder) return { level: "hidden", source: "default", sensitiveGrant: false };
    if (this.expired) return { level: "hidden", source: "expired", sensitiveGrant: false };
    return this.resolve(folder, new Set());
  }

  private resolve(f: Folder, visiting: Set<string>): FolderAccess {
    const cached = this.memo.get(f.id);
    if (cached) return cached;
    visiting.add(f.id);
    const parentFolder = f.parentId && !visiting.has(f.parentId) ? this.byId.get(f.parentId) : undefined;
    const parent = parentFolder ? this.resolve(parentFolder, visiting) : undefined;

    let result: FolderAccess;
    const own = this.explicit.get(f.id);
    if (own !== undefined) {
      result = { level: own, source: "explicit", sensitiveGrant: f.sensitive || (parent?.sensitiveGrant ?? false) };
    } else if (!parent) {
      result = f.sensitive ? HIDDEN_SENSITIVE : { level: this.grant.defaultLevel, source: "default", sensitiveGrant: false };
    } else if (parent.source === "sensitive_default" || (f.sensitive && !parent.sensitiveGrant)) {
      result = HIDDEN_SENSITIVE;
    } else if (parent.source === "default") {
      result = { level: this.grant.defaultLevel, source: "default", sensitiveGrant: false };
    } else {
      result = { level: parent.level, source: "inherited", sensitiveGrant: parent.sensitiveGrant };
    }
    this.memo.set(f.id, result);
    return result;
  }

  /** Effective level for a document; sensitive documents need a sensitive grant. */
  documentAccess(doc: { folderId: string; sensitivity: Sensitivity }): FolderAccess & { maskSensitiveFields: boolean } {
    const fa = this.access(doc.folderId);
    if (fa.level === "hidden") return { ...fa, maskSensitiveFields: true };
    if (doc.sensitivity === "sensitive" && !fa.sensitiveGrant) {
      return { level: "hidden", source: "sensitive_default", sensitiveGrant: false, maskSensitiveFields: true };
    }
    return { ...fa, maskSensitiveFields: !fa.sensitiveGrant };
  }

  /** Folders whose effective level is at least `min`, sorted by path. */
  foldersAtLeast(min: PermissionLevel): { folder: Folder; level: PermissionLevel; access: FolderAccess }[] {
    const out: { folder: Folder; level: PermissionLevel; access: FolderAccess }[] = [];
    for (const folder of this.byId.values()) {
      const access = this.access(folder);
      if (access.level !== "hidden" && levelAtLeast(access.level, min)) out.push({ folder, level: access.level, access });
    }
    return out.sort((a, b) => a.folder.path.localeCompare(b.folder.path));
  }
}

/** Effective level for a folder (expired grant → hidden; sensitive default hidden; inheritance from parents). */
export function folderLevel(grant: AiGrant, folder: Folder, allFolders: Folder[], now?: Date): PermissionLevel {
  const folders = allFolders.some((f) => f.id === folder.id) ? allFolders : [...allFolders, folder];
  return new AccessResolver(grant, folders, now).access(folder.id).level;
}

export function visibleFolders(grant: AiGrant, folders: Folder[], now?: Date): { folder: Folder; level: PermissionLevel }[] {
  return new AccessResolver(grant, folders, now).foldersAtLeast("titles").map(({ folder, level }) => ({ folder, level }));
}
