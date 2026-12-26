/** The papers that are there already and a filing rule: what would go where. Every one can be left out (§8.8.5). */
import { useEffect, useState } from "react";
import { ruleText } from "@freedomscan/core";
import type { FilingRule, Folder } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Dialog, EmptyState, Icon, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { dayLabel } from "../../components/docFacts.tsx";
import { displayPath } from "../../components/folders.tsx";
import { useUndo } from "../../components/Many.tsx";
import { ErrorState, Loading, useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { PaperLine, PaperList } from "./papers.tsx";
import { dayOf, filingOf, trialOf, type Trial } from "./standing.ts";
import { applyTrials } from "./trial.ts";
import { useRuleWords } from "./words.ts";

function Row({ trial, folders, on, onChange }: { trial: Trial; folders: readonly Folder[]; on: boolean; onChange: (on: boolean) => void }) {
  const { t, locale } = useI18n();
  const { doc, to, tags } = trial;
  const sep = t("misc.pathSep");
  const there = folders.find((f) => f.id === to);
  return (
    <Checkbox
      className="rule-paper rule-paper--pick"
      checked={on}
      onChange={onChange}
      label={
        <PaperLine doc={doc}>
          {/* (receipts of one shop have the same name) */}
          <span>{`${dayLabel(dayOf(doc), locale)} · ${displayPath(doc.folderPath, sep)}`}</span>
          {there ? (
            <>
              <Icon name="arrowRight" size={13} strokeWidth={2} />
              <b>{there.name}</b>
            </>
          ) : null}
          {tags.map((x) => (
            <b key={x}>#{x}</b>
          ))}
        </PaperLine>
      }
    />
  );
}

export function TrialDialog({ rule, folders, onClose }: { rule: FilingRule; folders: readonly Folder[]; onClose: () => void }) {
  const { t } = useI18n();
  const words = useRuleWords();
  const { data } = useServices();
  const toast = useToast();
  const { busy, error, submit } = useSubmit();
  const undoing = useUndo();
  /** So many are filed already; a few thousand take a minute. */
  const [filed, setFiled] = useState(0);
  // Looked up once: while they are moved the list would run away under the pointer.
  const [trials, setTrials] = useState<Trial[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    setFailed(null);
    filingOf(data).then(
      (filing) => {
        if (gone) return;
        const found = trialOf(rule.id, filing);
        setTrials(found);
        setTicked(new Set(found.filter((x) => !x.hand).map((x) => x.doc.id)));
      },
      (e: unknown) => gone || setFailed(e),
    );
    return () => {
      gone = true;
    };
  }, [data, rule.id, tries]);

  const chosen = (trials ?? []).filter((x) => ticked.has(x.doc.id));
  const all = trials !== null && trials.length > 0 && chosen.length === trials.length;
  const tick = (id: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const go = () =>
    submit(async () => {
      setFiled(0);
      const { done, failed: left, undo } = await applyTrials(data, chosen, setFiled);
      onClose();
      if (done) toast.show({ message: t("ru.try.done", { count: done }), tone: "success", durationMs: 10_000, action: undoing(done, undo) });
      if (left) toast.show({ message: t("err.someFailed", { count: left }), tone: "error" });
    });

  const list = (of: Trial[]) => (
    <PaperList of={of} idOf={(x) => x.doc.id}>
      {(x) => <Row trial={x} folders={folders} on={ticked.has(x.doc.id)} onChange={(on) => tick(x.doc.id, on)} />}
    </PaperList>
  );
  const [own, hand] = [(trials ?? []).filter((x) => !x.hand), (trials ?? []).filter((x) => x.hand)];
  return (
    <Dialog
      open
      size="lg"
      className="rule-dialog"
      onClose={onClose}
      dismissible={!busy}
      title={t("ru.try")}
      description={ruleText(words, rule)}
      closeLabel={t("shell.close")}
      footer={
        trials?.length ? (
          <>
            {error ? <Banner tone="error">{error}</Banner> : null}
            {busy && filed ? (
              <span className="rule-form__delete rule-form__filed" role="status">
                {t("ru.try.done", { count: filed })}
              </span>
            ) : (
              <Button variant="ghost" className="rule-form__delete" disabled={busy} onClick={() => setTicked(new Set(all ? [] : trials.map((x) => x.doc.id)))}>
                {t(all ? "act.clearSelection" : "act.selectAll")}
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={onClose}>
              {t("act.cancel")}
            </Button>
            <Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => void go()}>
              {t("ru.try.go", { count: chosen.length })}
            </Button>
          </>
        ) : undefined
      }
    >
      {failed ? <ErrorState error={failed} onRetry={() => setTries(tries + 1)} /> : null}
      {!trials && !failed ? <Loading /> : null}
      {trials && !trials.length ? <EmptyState compact illustration="none" title={t("ru.try.none")} headingLevel={3} /> : null}
      {own.length ? list(own) : null}
      {hand.length ? (
        <section className="rule-hand">
          <h3>{t("ru.try.hand")}</h3>
          <p>{t("ru.try.hand.d")}</p>
          {list(hand)}
        </section>
      ) : null}
    </Dialog>
  );
}
