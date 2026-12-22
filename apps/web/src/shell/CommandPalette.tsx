import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { LOCALES } from "@freedomscan/schema";
import { Dialog, Icon, type IconName } from "@freedomscan/ui";
import { paths, TOOLS } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { useData } from "../data/hooks.ts";
import { useI18n, type MessageKey } from "../i18n/index.tsx";
import { localeEndonym } from "../i18n/locales.ts";
import { useShell } from "./ShellContext.tsx";

interface Command {
  id: string;
  group: "navigate" | "actions" | "documents" | "tools";
  label: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

function matches(cmd: Command, q: string): boolean {
  if (!q) return true;
  const hay = `${cmd.label} ${cmd.keywords ?? ""}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** ⌘K / Ctrl+K: jump anywhere, run any action, open any document (§12.5 keyboard). */
export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const shell = useShell();
  const { prefs, updatePrefs, setLocale } = useServices();
  const docs = useData(async (ds) => (await ds.listDocuments({ limit: 500 })).items, []);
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
        id: "handoff",
        group: "actions",
        label: t("shell.scanWithPhone"),
        icon: "qr",
        run: () => {
          onClose();
          shell.openHandoff();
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
        keywords: tool.id.replace(/-/g, " "),
        run: go("href" in tool && tool.href ? tool.href : paths.tool(tool.id)),
      })),
    ];
    for (const d of docs.data ?? []) {
      list.push({ id: `doc-${d.id}`, group: "documents", label: d.title, icon: "document", keywords: d.tags.join(" "), run: go(paths.doc(d.id)) });
    }
    return list;
  }, [t, navigate, onClose, shell, prefs.theme, updatePrefs, setLocale, docs.data]);

  const filtered = useMemo(() => {
    const out = commands.filter((c) => matches(c, q.trim()));
    // Without a query, keep documents out of the way.
    return q.trim() ? out.slice(0, 50) : out.filter((c) => c.group !== "documents" && !c.id.startsWith("lang-")).slice(0, 30);
  }, [commands, q]);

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

  const groups: Command["group"][] = ["navigate", "actions", "tools", "documents"];
  let index = -1;

  return (
    <Dialog open={open} onClose={onClose} title={t("palette.title")} closeLabel={t("shell.close")} size="md" className="palette" initialFocus={inputRef}>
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
      <ul id="palette-list" ref={listRef} role="listbox" className="palette__list" aria-label={t("palette.title")}>
        {filtered.length === 0 ? <li className="palette__empty">{t("palette.empty")}</li> : null}
        {groups.map((g) => {
          const items = filtered.filter((c) => c.group === g);
          if (!items.length) return null;
          return (
            <li key={g} role="presentation">
              <div className="palette__group" aria-hidden="true">
                {t(`palette.group.${g}` as MessageKey)}
              </div>
              <ul role="group" aria-label={t(`palette.group.${g}` as MessageKey)}>
                {items.map((c) => {
                  index++;
                  const i = filtered.indexOf(c);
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
                      <Icon name={c.icon} size={18} />
                      <span>{c.label}</span>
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
        {index < 0 ? null : null}
      </p>
    </Dialog>
  );
}
