import { createContext, use } from "react";

/** Shell-level actions any screen can trigger. */
export interface ShellApi {
  /** Opens the upload dialog (optionally with dropped files, into a folder). */
  openUpload(opts?: { files?: File[]; folderId?: string }): void;
  /** "Scan with phone" (QR hand-off, §8.18). */
  openHandoff(): void;
  /** ⌘K / Ctrl+K. */
  openPalette(): void;
  /** Focus the top search box ("/"). */
  focusSearch(): void;
}

const noop = () => {};

export const ShellContext = createContext<ShellApi>({
  openUpload: noop,
  openHandoff: noop,
  openPalette: noop,
  focusSearch: noop,
});

export function useShell(): ShellApi {
  return use(ShellContext);
}
