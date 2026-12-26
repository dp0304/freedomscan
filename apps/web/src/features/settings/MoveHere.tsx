import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Banner, Button, Icon, ProgressBar, useToast, type IconName } from "@freedomscan/ui";
import type { HueName } from "@freedomscan/ui/tokens";
import { useAccount, useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { useErrorText } from "../../components/states.tsx";
import type { LocalDataSource, OwnThings } from "../../data/local-source.ts";
import { howMany, moveIn, THINGS, type Moved, type Step, type Thing } from "../../data/move.ts";
import { useI18n } from "../../i18n/index.tsx";

/** One move at a time, and it goes on while somebody looks at other pages. */
interface Move {
  running: Step | null;
  /** What the server didn't take the last time. */
  stayed: Moved["stayed"];
}
let state: Move = { running: null, stayed: [] };
const watching = new Set<() => void>();
const tell = (next: Partial<Move>) => {
  state = { ...state, ...next };
  for (const w of watching) w();
};
const watch = (w: () => void) => {
  watching.add(w);
  return () => void watching.delete(w);
};

const FACE: Record<Thing, { icon: IconName; hue: HueName }> = {
  documents: { icon: "document", hue: "cobalt" },
  cards: { icon: "idCard", hue: "teal" },
  searches: { icon: "search", hue: "violet" },
  packets: { icon: "packet", hue: "sky" },
  mistakes: { icon: "book", hue: "amber" },
};

/** For somebody who has just signed in: what this browser kept until now, and the way to take it along. */
export function MoveHere({ onLater }: { onLater?: () => void }) {
  const { t } = useI18n();
  const { data, browserLibrary } = useServices();
  const { session } = useAccount()!;
  const toast = useToast();
  const errorText = useErrorText();
  const { running, stayed } = useSyncExternalStore(watch, () => state);
  const [here, setHere] = useState<{ library: LocalDataSource; own: OwnThings; count: Record<Thing, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const where = session.session.account.id;
  const host = new URL(session.serverUrl).host;

  const look = useCallback(async () => {
    const library = await browserLibrary().catch(() => null);
    const own = library && (await library.own(where));
    const count = own && howMany(own);
    setHere(library && own && count && THINGS.some((thing) => count[thing]) ? { library, own, count } : null);
  }, [browserLibrary, where]);
  const busy = running !== null;
  useEffect(() => {
    if (!busy) void look();
  }, [busy, look]);

  if (!here) return null;
  const { count } = here;
  const things = THINGS.filter((thing) => count[thing]);
  const move = async () => {
    setError(null);
    tell({ running: { thing: things[0]!, n: 1, part: 0 }, stayed: [] });
    try {
      const { moved, stayed } = await moveIn(here.library, data, where, (running) => tell({ running }));
      tell({ stayed });
      if (THINGS.some((thing) => moved[thing])) toast.show({ message: t(stayed.length ? "move.doneRest" : "move.done", { host }), tone: "success" });
    } catch (e) {
      setError(errorText(e));
    } finally {
      tell({ running: null });
    }
  };
  const title = count.documents ? t("move.title", { count: count.documents }) : t("move.titleRest");
  // (as long as it is still here)
  const refused = stayed.filter((r) => here.own[r.thing].some((x) => x.id === r.id));
  return (
    <section className="move-here" aria-label={title}>
      <ArtIcon name="backup" size={48} className="move-here__art" />
      <h2 className="section-header__title">{title}</h2>
      <div className="move-here__body">
        <p>{t("move.body", { host })}</p>
        {things.length > 1 || !count.documents ? (
          <ul className="move-here__things">
            {things.map((thing) => (
              <li key={thing} data-hue={FACE[thing].hue}>
                <Icon name={FACE[thing].icon} size={18} />
                {t(`move.${thing}`, { count: count[thing] })}
              </li>
            ))}
          </ul>
        ) : null}
        {count.documents && !refused.length ? <p className="move-here__note">{t("move.along")}</p> : null}
        {error ? <Banner tone="error">{error}</Banner> : null}
        {refused.length ? (
          <Banner tone="warning" title={t("move.refused", { count: refused.length })}>
            <ul className="move-here__refused">
              {refused.map((r) => (
                <li key={r.id}>
                  {r.name ? <strong>{r.name}</strong> : null}
                  <span>{r.thing === "packets" && "status" in r.error && r.error.status === 404 ? t("move.refused.packet") : errorText(r.error)}</span>
                </li>
              ))}
            </ul>
          </Banner>
        ) : null}
        {running ? (
          <ProgressBar value={running.part} max={1} label={running.thing === "documents" ? t("move.progress", { n: running.n, count: count.documents }) : t("move.progressRest")} />
        ) : (
          <div className="form-actions">
            {onLater ? (
              <Button variant="secondary" onClick={onLater}>
                {t("move.later")}
              </Button>
            ) : null}
            <Button variant="primary" icon={error || refused.length ? "sync" : "upload"} onClick={() => void move()}>
              {t(error || refused.length ? "shell.retry" : "move.action")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
