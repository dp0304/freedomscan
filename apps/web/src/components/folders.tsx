import { Link } from "react-router";
import { Icon, SelectField } from "@freedomscan/ui";
import { folderHue } from "@freedomscan/ui/hues";
import type { DocumentSummary, Folder } from "@freedomscan/schema";
import { paths } from "../app/paths.ts";
import { useI18n } from "../i18n/index.tsx";
import { DocThumb } from "./DocThumb.tsx";

/** Folder path for display: "Finance › Receipts › 2026". */
export function displayPath(path: string, sep: string): string {
  return path.split("/").filter(Boolean).join(sep);
}

/** Depth-first order with depth, for trees and pickers. */
export function folderTree(folders: Folder[]): { folder: Folder; depth: number; hasChildren: boolean }[] {
  const byParent = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const list = byParent.get(f.parentId) ?? [];
    list.push(f);
    byParent.set(f.parentId, list);
  }
  const ids = new Set(folders.map((f) => f.id));
  const out: { folder: Folder; depth: number; hasChildren: boolean }[] = [];
  const walk = (parent: string | null, depth: number) => {
    const kids = (byParent.get(parent) ?? []).sort((a, b) => systemOrder(a) - systemOrder(b) || a.name.localeCompare(b.name));
    for (const f of kids) {
      out.push({ folder: f, depth, hasChildren: (byParent.get(f.id)?.length ?? 0) > 0 });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  // Orphans (parent missing) at top level.
  for (const f of folders) if (f.parentId && !ids.has(f.parentId) && !out.some((o) => o.folder.id === f.id)) out.push({ folder: f, depth: 0, hasChildren: false });
  return out;
}

/** Inbox first, Archive last, everything else alphabetical (§7.3). */
function systemOrder(f: Folder): number {
  if (f.systemKey === "inbox") return -1;
  if (f.systemKey === "archive") return 1;
  return 0;
}

/** Where something goes to: folders of others that are only for looking are left out. */
export function FolderSelect({
  folders,
  value,
  onChange,
  label,
  includeRoot = false,
  disabledIds = [],
  hint,
  emptyOption,
}: {
  folders: Folder[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  includeRoot?: boolean;
  disabledIds?: string[];
  hint?: string;
  /** First option with value "" (e.g. "Choose a folder for me"). */
  emptyOption?: string;
}) {
  const { t } = useI18n();
  const options = [
    ...(emptyOption ? [{ value: "", label: emptyOption }] : []),
    ...(includeRoot ? [{ value: "", label: t("docs.rootFolder") }] : []),
    ...folderTree(folders.filter((f) => !f.readOnly || f.id === value)).map(({ folder, depth }) => ({
      value: folder.id,
      label: `${"\u2003".repeat(depth)}${folder.name}${folder.sensitive && depth === 0 ? ` · ${t("nav.sensitive")}` : ""}`,
      disabled: disabledIds.includes(folder.id),
    })),
  ];
  return <SelectField label={label} value={value} onChange={(e) => onChange(e.currentTarget.value)} options={options} {...(hint ? { hint } : {})} />;
}

/** A folder as a folder: a coloured back with a tab, its newest pages peeking out, a pocket with the name. */
export function FolderCard({ folder, docs, count }: { folder: Folder; docs: DocumentSummary[]; count: number }) {
  const { t } = useI18n();
  const shown = docs.slice(0, 3);
  return (
    <li>
      <Link to={paths.folder(folder.id)} className="folder-card" data-hue={folderHue(folder)}>
        <span className="folder-card__fan" aria-hidden="true">
          {shown.map((d, i) => (
            <span key={d.id} className={`folder-card__sheet folder-card__sheet--${shown.length === 1 ? "solo" : i}`}>
              <DocThumb doc={d} size="mini" showCount={false} />
            </span>
          ))}
        </span>
        <span className="folder-card__pocket">
          <span className="folder-card__name">
            <span>{folder.name}</span>
            {folder.sensitive ? <Icon name="lock" size={14} title={t("nav.sensitive")} /> : null}
          </span>
          <span className="folder-card__count">{t("docs.count", { count })}</span>
        </span>
      </Link>
    </li>
  );
}
