import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { useServices } from "../../app/services.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { useReaderState } from "../../lib/read/reader.ts";
import { readReceived } from "./received.ts";

/** Draws nothing. While it is there, papers that came by link as pictures are read, once this browser has the reader for that. */
export default function ReadReceived() {
  const { t, locale } = useI18n();
  const { data, config, prefs } = useServices();
  const { pathname, search } = useLocation();
  const at = useRef("");
  at.current = pathname + search;
  const reader = useReaderState()?.kind;
  const lacked = useRef(false);
  if (reader === "missing") lacked.current = true;
  const can = reader === "stored" && prefs.readText !== false;

  useEffect(() => {
    if (!can) return;
    const stop = new AbortController();
    readReceived({ data, locale, region: config.region, reason: t("doc.readText.version"), at: () => at.current, soon: lacked.current, signal: stop.signal }).catch(() => {
      // Stopped.
    });
    return () => stop.abort();
  }, [can, data, locale, config.region, t]);
  return null;
}
