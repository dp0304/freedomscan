import { useEffect, useState } from "react";
import { useServices } from "../app/services.tsx";
import { askServer, type ServerInfo } from "./server.ts";

/** What the server at `url` says about itself. null until it has, and when it doesn't: why is said when somebody signs in there. */
export function useServerInfo(url: string | null): ServerInfo | null {
  const { publicClient } = useServices();
  const [told, setTold] = useState<{ url: string; info: ServerInfo } | null>(null);
  useEffect(() => {
    if (!url) return;
    let left = false;
    askServer(publicClient(url)).then(
      (info) => !left && setTold({ url, info }),
      () => {},
    );
    return () => {
      left = true;
    };
  }, [url, publicClient]);
  return told && told.url === url ? told.info : null;
}
