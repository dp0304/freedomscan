import { createContext, use } from "react";
import type { IconName } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";
import { useTouchDevice } from "../lib/useMediaQuery.ts";

/** Shell-level actions any screen can trigger. */
export interface ShellApi {
  /** Opens the upload dialog (optionally with dropped files, into a folder). */
  openUpload(opts?: { files?: File[]; folderId?: string }): void;
  /** Scan: with the phone's camera (QR hand-off, §8.18), or with this device's own when it is a phone. */
  scan(): void;
  /** ⌘K / Ctrl+K. */
  openPalette(): void;
  /** Focus the top search box ("/"). */
  focusSearch(): void;
}

const noop = () => {};

export const ShellContext = createContext<ShellApi>({
  openUpload: noop,
  scan: noop,
  openPalette: noop,
  focusSearch: noop,
});

export function useShell(): ShellApi {
  return use(ShellContext);
}

/** The scan button: with the phone's camera next to a computer, with its own camera on a phone. */
export function useScanAction(): { label: string; icon: IconName; onClick: () => void } {
  const { t } = useI18n();
  const shell = useShell();
  const touch = useTouchDevice();
  return { label: t(touch ? "shell.scanHere" : "shell.scanWithPhone"), icon: touch ? "camera" : "qr", onClick: shell.scan };
}

/**
 * Where a page puts its title and actions: the content panel's top bar. Null outside the shell
 * (the welcome flow, tests of single screens) — pages then render their header inline.
 */
export interface TopbarSlots {
  title: HTMLElement | null;
  actions: HTMLElement | null;
}

export const TopbarContext = createContext<TopbarSlots>({ title: null, actions: null });

export function useTopbar(): TopbarSlots {
  return use(TopbarContext);
}
