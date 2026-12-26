import { useCallback, useEffect, useRef, useState } from "react";
import { rulesInOrder } from "@freedomscan/core";
import type { FilingRule } from "@freedomscan/schema";
import { useDataSource, useData, type QueryState } from "../../data/hooks.ts";

type Change = (rules: FilingRule[]) => FilingRule[];
const inOrder = (rules: FilingRule[]): FilingRule[] => rules.map((r, order) => (r.order === order ? r : { ...r, order }));

/**
 * The rules as they stand on the screen: a change shows at once and is kept behind it, one after the other. What comes
 * from the library meanwhile is older than that, and waits.
 */
export function useRuleSet(): Pick<QueryState<FilingRule[]>, "error" | "reload"> & { rules: FilingRule[] | undefined; change: (fn: Change) => Promise<FilingRule[]> } {
  const data = useDataSource();
  const kept = useData((ds) => ds.listRules().then(rulesInOrder), []);
  const [changed, setChanged] = useState<FilingRule[] | null>(null);
  const [waiting, setWaiting] = useState(0);
  const rules = changed ?? kept.data;
  const latest = useRef(rules);
  latest.current = rules;
  const last = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!waiting && !kept.loading) setChanged(null);
  }, [kept.data, kept.loading, waiting]);

  const { reload } = kept;
  const change = useCallback(
    async (fn: Change): Promise<FilingRule[]> => {
      const next = inOrder(fn(latest.current ?? (await data.listRules())));
      latest.current = next;
      setChanged(next);
      setWaiting((n) => n + 1);
      const run = last.current.then(() => data.saveRules(next));
      last.current = run.catch(() => undefined);
      try {
        await run;
      } catch (e) {
        // It was not kept: what is kept shows again.
        latest.current = undefined;
        setChanged(null);
        throw e;
      } finally {
        setWaiting((n) => n - 1);
        reload();
      }
      return next;
    },
    [data, reload],
  );
  return { rules, error: kept.error, reload, change };
}
