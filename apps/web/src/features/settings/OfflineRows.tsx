/** What this browser has fetched so that it works by itself: the readers of text and of formulas, and the languages. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, ListRow, useToast, type IconName } from "@freedomscan/ui";
import { useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { forgetFormula, useFormulaState } from "../../lib/read/formula.ts";
import { forgetReader, prepareReader, useReaderState } from "../../lib/read/reader.ts";
import { forgetScripts, scriptSize, useScriptsHere } from "../../lib/read/scripts.ts";
import { forgetPacks, sizeOf, usePacksHere, type Pack } from "../../lib/translate/packs.ts";
import { tongueName } from "../../lib/translate/tongues.ts";

/** One of them: fetched on request, or removed to free its space. */
function Row({ title, icon, meta, stored, fetch, remove, removed }: { title: string; icon: IconName; meta: string; stored: boolean; fetch?: (opts: { signal: AbortSignal; onProgress: (done: number) => void }) => Promise<void>; remove: () => Promise<void>; removed: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const errorText = useErrorText();
  const [loading, setLoading] = useState<number | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);

  const change = async () => {
    const { signal } = (job.current = new AbortController());
    try {
      if (stored) {
        await remove();
        toast.show({ message: removed });
      } else if (fetch) {
        setLoading(0);
        await fetch({ signal, onProgress: setLoading });
      }
    } catch (e) {
      if (!signal.aborted) toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setLoading(null);
    }
  };

  return (
    <ListRow
      title={title}
      leadingIcon={icon}
      meta={loading !== null ? t("settings.storage.reader.loading", { percent: `${Math.round(loading * 100)}%` }) : meta}
      trailing={
        <Button size="sm" variant="secondary" aria-label={`${t(loading !== null ? "act.cancel" : stored ? "act.remove" : "act.download")}: ${title}`} onClick={() => (loading !== null ? job.current?.abort() : void change())}>
          {t(loading !== null ? "act.cancel" : stored ? "act.remove" : "act.download")}
        </Button>
      }
    />
  );
}

export function OfflineRows() {
  const { t, fmt, locale } = useI18n();
  const reader = useReaderState();
  const scripts = useScriptsHere();
  const formula = useFormulaState();
  const packs = usePacksHere();
  const rows: ReactNode[] = [];
  if (reader && reader.kind !== "none") {
    const stored = reader.kind === "stored";
    rows.push(
      <Row
        key="reader"
        title={t("settings.storage.reader")}
        icon="text"
        meta={t(stored ? "settings.storage.reader.stored" : "settings.storage.reader.missing", { size: fmt.bytes(reader.bytes) })}
        stored={stored}
        fetch={prepareReader}
        remove={forgetReader}
        removed={t("settings.storage.reader.removed")}
      />,
    );
  }
  // Pages ask for these: here they only show once they take room.
  if (scripts?.length) {
    rows.push(
      <Row
        key="scripts"
        title={t("settings.storage.scripts")}
        icon="text"
        meta={t("settings.storage.scripts.stored", { names: fmt.list(scripts.map((id) => t(`read.script.${id}`))), size: fmt.bytes(scripts.reduce((n, id) => n + scriptSize(id), 0)) })}
        stored
        remove={forgetScripts}
        removed={t("settings.storage.scripts.removed")}
      />,
    );
  }
  // The tool asks for it: here it only shows once it takes room.
  if (formula?.kind === "stored") {
    rows.push(
      <Row
        key="formula"
        title={t("settings.storage.formula")}
        icon="text"
        meta={t("settings.storage.reader.stored", { size: fmt.bytes(formula.bytes) })}
        stored
        remove={forgetFormula}
        removed={t("settings.storage.formula.removed")}
      />,
    );
  }
  // Which languages one needs, the translator finds out: here they are only listed.
  if (packs?.length) {
    const way = (p: Pack) => p.split("-").map((code) => tongueName(code, locale)).join(" → ");
    rows.push(
      <Row
        key="tongues"
        title={t("settings.storage.tongues")}
        icon="translate"
        meta={t("settings.storage.tongues.stored", { ways: fmt.list(packs.map(way)), size: fmt.bytes(sizeOf(packs)) })}
        stored
        remove={forgetPacks}
        removed={t("settings.storage.tongues.removed")}
      />,
    );
  }
  if (!rows.length) return null;
  return (
    <>
      <h3 className="section-header__title">{t("settings.storage.offline")}</h3>
      {rows}
    </>
  );
}
