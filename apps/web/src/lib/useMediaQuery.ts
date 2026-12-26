import { useSyncExternalStore } from "react";

/** True while the media query matches (false where matchMedia is unavailable). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = typeof window !== "undefined" ? window.matchMedia?.(query) : undefined;
      mql?.addEventListener?.("change", onChange);
      return () => mql?.removeEventListener?.("change", onChange);
    },
    () => (typeof window !== "undefined" ? (window.matchMedia?.(query).matches ?? false) : false),
    () => false,
  );
}

/** A phone or tablet: it has its own camera, and nothing can be dragged onto the page. */
export function useTouchDevice(): boolean {
  return useMediaQuery("(hover: none) and (pointer: coarse)");
}

/** ⌘ on Apple platforms, Ctrl elsewhere. */
export function modKeyLabel(): string {
  if (typeof navigator === "undefined") return "Ctrl";
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform) ? "⌘" : "Ctrl ";
}
