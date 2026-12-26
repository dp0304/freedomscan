import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { LOCALES } from "@freedomscan/schema";
import { Dialog, Icon, type IconName } from "@freedomscan/ui";
import { paths, toolPath, TOOLS } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n, type MessageKey } from "../i18n/index.tsx";
import { localeEndonym } from "../i18n/locales.ts";
import { useScanAction, useShell } from "./ShellContext.tsx";

interface Command {
  id: string;
  group: "navigate" | "actions" | "documents" | "tools" | "find";
  label: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

const GROUPS: readonly Command["group"][] = ["navigate", "actions", "tools", "documents"];

/** 0: the words stand in its name. 1: in what else it goes by (another word for a tool, a tag). 2: nowhere. */
function distance(cmd: Command, words: readonly string[]): 0 | 1 | 2 {
  const name = cmd.label.toLowerCase();
  if (words.every((w) => name.includes(w))) return 0;
  const all = `${name} ${(cmd.keywords ?? "").toLowerCase()}`;
  return words.every((w) => all.includes(w)) ? 1 : 2;
}

/**
 * In the order they stand on the screen, which is the order of the arrow keys. What is called like that comes before
 * what only has to do with it, its group included: Enter after "lease" opens the lease, not the tool that packs papers for one.
 */
function find(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // Without a query, documents and languages keep out of the way.
  if (!words.length) return GROUPS.flatMap((g) => commands.filter((c) => c.group === g && g !== "documents" && !c.id.startsWith("lang-")));
  const far = new Map(commands.map((c) => [c, distance(c, words)]));
  const groups = GROUPS.map((g) => commands.filter((c) => c.group === g && far.get(c)! < 2).sort((a, b) => far.get(a)! - far.get(b)!)).filter((g) => g.length);
  return groups.sort((a, b) => far.get(a[0]!)! - far.get(b[0]!)!).flat().slice(0, 50);
}

/** ⌘K / Ctrl+K: jump anywhere, run any action, open any document (§12.5 keyboard). */
export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const shell = useShell();
  const scan = useScanAction();
  const { prefs, updatePrefs, setLocale } = useServices();
  const docs = useData((ds) => ds.allDocuments(), []);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => {
      onClose();
      navigate(to);
    };
    const list: Command[] = [
      { id: "home", group: "navigate", label: t("nav.home"), icon: "home", run: go(paths.home) },
      { id: "docs", group: "navigate", label: t("nav.allDocuments"), icon: "folder", run: go(paths.documents) },
      { id: "search", group: "navigate", label: t("nav.search"), icon: "search", run: go(paths.search()) },
      { id: "review", group: "navigate", label: t("home.toReview"), icon: "warning", run: go(paths.review) },
      { id: "expiring", group: "navigate", label: t("home.expiring"), icon: "clock", run: go(paths.expiring) },
      { id: "reminders", group: "navigate", label: t("rem.title"), icon: "calendar", run: go(paths.reminders) },
      { id: "tools", group: "navigate", label: t("nav.tools"), icon: "tools", run: go(paths.tools) },
      { id: "packets", group: "navigate", label: t("nav.packets"), icon: "packet", run: go(paths.packets) },
      { id: "links", group: "navigate", label: t("nav.sendReceive"), icon: "link", run: go(paths.links) },
      { id: "trash", group: "navigate", label: t("nav.trash"), icon: "trash", run: go(paths.trash) },
      { id: "settings", group: "navigate", label: t("nav.settings"), icon: "settings", run: go(paths.settings()) },
      {
        id: "upload",
        group: "actions",
        label: t("shell.upload"),
        icon: "upload",
        run: () => {
          onClose();
          shell.openUpload();
        },
      },
      {
        id: "scan",
        group: "actions",
        label: scan.label,
        icon: scan.icon,
        run: () => {
          onClose();
          scan.onClick();
        },
      },
      {
        id: "theme",
        group: "actions",
        label: t("palette.toggleTheme"),
        icon: "moon",
        keywords: "dark light theme",
        run: () => {
          const dark = prefs.theme === "dark" || (prefs.theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
          updatePrefs({ theme: dark ? "light" : "dark" });
          onClose();
        },
      },
      ...LOCALES.map<Command>((l) => ({
        id: `lang-${l}`,
        group: "actions",
        label: `${t("palette.language")}: ${localeEndonym(l)}`,
        icon: "globe",
        keywords: `language ${l}`,
        run: () => {
          void setLocale(l);
          onClose();
        },
      })),
      ...TOOLS.map<Command>((tool) => ({
        id: `tool-${tool.id}`,
        group: "tools",
        label: t(`tools.${tool.id}.title` as MessageKey),
        icon: tool.icon,
        keywords: `${tool.id.replace(/-/g, " ")} ${t(`tools.${tool.id}.words` as MessageKey)}`,
        run: go(toolPath(tool.id)),
      })),
    ];
    for (const d of docs.data ?? []) {
      list.push({ id: `doc-${d.id}`, group: "documents", label: d.title, icon: "document", keywords: d.tags.join(" "), run: go(paths.doc(d.id)) });
    }
    return list;
  }, [t, navigate, onClose, shell, prefs.theme, updatePrefs, setLocale, docs.data]);

  const filtered = useMemo(() => {
    const query = q.trim();
    const out = find(commands, query);
    // Never a dead end: the words may stand inside a document.
    if (query) out.push({ id: "find", group: "find", label: t("palette.find", { query }), icon: "search", run: () => (onClose(), navigate(paths.search(query))) });
    return out;
  }, [commands, q, t, onClose, navigate]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      filtered[active]?.run();
    }
  };

  const groups = [...new Set(filtered.map((c) => c.group))];

  return (
    <Dialog open={open} onClose={onClose} title={t("palette.title")} closeLabel={t("shell.close")} size="md" className="palette" initialFocus={inputRef} hideHeader>
      <div className="palette__search">
        <Icon name="search" size={20} className="palette__search-icon" />
        <input
          ref={inputRef}
          className="palette__input"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={filtered[active] ? `cmd-${filtered[active]!.id}` : undefined}
          aria-label={t("palette.placeholder")}
          placeholder={t("palette.placeholder")}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          autoComplete="off"
        />
        <kbd className="fs-kbd" aria-hidden="true">
          esc
        </kbd>
      </div>
      <ul id="palette-list" ref={listRef} role="listbox" className="palette__list" aria-label={t("palette.title")}>
        {groups.map((g) => {
          const name = g === "find" ? t("nav.search") : t(`palette.group.${g}`);
          return (
            <li key={g} role="presentation">
              <div className="palette__group" aria-hidden="true">
                {name}
              </div>
              <ul role="group" aria-label={name}>
                {filtered.map((c, i) => {
                  if (c.group !== g) return null;
                  return (
                    <li
                      key={c.id}
                      id={`cmd-${c.id}`}
                      role="option"
                      aria-selected={i === active}
                      data-index={i}
                      className="palette__item"
                      onMouseMove={() => setActive(i)}
                      onClick={() => c.run()}
                    >
                      <span className="palette__icon" aria-hidden="true">
                        <Icon name={c.icon} size={16} />
                      </span>
                      <span className="palette__label">{c.label}</span>
                      {i === active ? (
                        <kbd className="fs-kbd palette__enter" aria-hidden="true">
                          ↵
                        </kbd>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      <p className="palette__hint" aria-hidden="true">
        {t("palette.hint")}
      </p>
    </Dialog>
  );
}
