import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import type { AppNotification, NotificationKind } from "@freedomscan/schema";
import type { ApiClient } from "../../api/client.ts";
import { useAccount } from "../../app/services.tsx";
import { ApiRequestError } from "../../lib/errors.ts";

const EVERY_MS = 60_000;
/** What is seen together is told together. */
const TOGETHER_MS = 100;

/** These lead to the thing itself: whoever is there has seen it. A reminder leads to its paper, which doesn't say that it is due. */
const THERE: ReadonlySet<NotificationKind> = new Set(["inbox_submission", "family_new_document", "ai_write_request"]);

export interface News {
  /** What nobody has looked at yet, the newest first. */
  unread: readonly AppNotification[];
  /** Somebody has looked at these. */
  saw: (ids: readonly string[]) => void;
}

/** Does this address show what `link` leads to? */
export function isAt(link: string, at: { pathname: string; search: string }): boolean {
  const to = new URL(link, "https://app.invalid");
  const here = new URLSearchParams(at.search);
  return to.pathname === at.pathname && [...to.searchParams].every(([k, v]) => here.get(k) === v);
}

async function tellServer(api: ApiClient, ids: readonly string[]): Promise<void> {
  try {
    await api.call("POST /v1/notifications/read", { body: { ids: [...ids] } });
  } catch (err) {
    // A server of last month takes them one by one.
    if (!(err instanceof ApiRequestError && err.status === 404)) throw err;
    await Promise.all(ids.map((id) => api.call("POST /v1/notifications/:id/read", { params: { id } })));
  }
}

/** What the server has to tell; asked again every minute while the page is in sight. One of these for the whole app. */
export function useNews(): News {
  const api = useAccount()?.api;
  const location = useLocation();
  const [found, setFound] = useState<readonly AppNotification[]>([]);
  /** Everything looked at since the app was opened: an answer that is under way doesn't know of it yet. */
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const untold = useRef<string[]>([]);

  useEffect(() => {
    setFound([]);
    if (!api) return;
    let gone = false;
    const look = () => {
      if (document.visibilityState === "hidden") return;
      // Without a connection the number stays what it was. (An older server sends all there is.)
      api.call("GET /v1/notifications", { query: { unread: true } }).then((list) => gone || setFound(list.filter((n) => !n.readAt)), () => undefined);
    };
    look();
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [api]);

  const saw = useCallback(
    (ids: readonly string[]) => {
      if (!api || !ids.length) return;
      setSeen((s) => new Set([...s, ...ids]));
      if (!untold.current.length) {
        setTimeout(() => {
          const all = untold.current;
          untold.current = [];
          // (not told: next time the app is opened they are new again)
          tellServer(api, all).catch(() => undefined);
        }, TOGETHER_MS);
      }
      untold.current.push(...ids);
    },
    [api],
  );

  const unread = useMemo(() => found.filter((n) => !seen.has(n.id)), [found, seen]);
  useEffect(() => saw(unread.filter((n) => n.link && THERE.has(n.kind) && isAt(n.link, location)).map((n) => n.id)), [unread, location, saw]);
  return useMemo(() => ({ unread, saw }), [unread, saw]);
}
