import { createContext, useContext } from "react";
import type { PortalApi } from "./api/types.ts";
import type { PortalEnv } from "./env.ts";
import type { PortalI18n, PortalLocale } from "./i18n/types.ts";

export interface AppServices {
  env: PortalEnv;
  api: PortalApi;
  i18n: PortalI18n;
  setLocale(locale: PortalLocale): void;
}

export const AppContext = createContext<AppServices | null>(null);

export function useApp(): AppServices {
  const v = useContext(AppContext);
  if (!v) throw new Error("AppContext missing");
  return v;
}

export function useT() {
  return useApp().i18n.t;
}
