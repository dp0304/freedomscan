import { useEffect, useState } from "react";
import { useAccount } from "../../app/services.tsx";

const EVERY_MS = 60_000;
const listeners = new Set<() => void>();

/** Somebody decided about a request: every count on the screen looks again. */
export function requestsChanged(): void {
  for (const look of listeners) look();
}

/** How many requests of connected AIs wait for an answer; looked up again every minute while the page is in sight. */
export function useWaitingRequests(): number {
  const api = useAccount()?.api;
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!api) return setWaiting(0);
    let gone = false;
    const look = () => {
      if (document.visibilityState === "hidden") return;
      // Without a connection the number stays what it was: the page itself says what is wrong.
      api.call("GET /v1/proposals", { query: { status: "pending" } }).then((list) => gone || setWaiting(list.length), () => undefined);
    };
    look();
    listeners.add(look);
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      gone = true;
      listeners.delete(look);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [api]);
  return waiting;
}
