/**
 * 自動歸檔 (§8.8.5): which papers go where by themselves. Every rule is a sentence with a switch; the first one that fits
 * counts, so their order can be changed. Without any there are examples made from the user's own papers.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { exampleRules, NOTHING_ASKED, ruleAsks, ruleConditions, ruleLike, ruleText, type ProposedRule } from "@freedomscan/core";
import type { DocumentDetail, FilingRule, Folder } from "@freedomscan/schema";
import { Button, EmptyState, Icon, MenuButton, Switch, useToast, type ToastOptions } from "@freedomscan/ui";
import { folderHue } from "@freedomscan/ui/hues";
import type { HueName } from "@freedomscan/ui/tokens";
import { useServices } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { docTypeFace } from "../../components/doc-types.ts";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import type { DataSource } from "../../data/types.ts";
import { useI18n, type I18nValue } from "../../i18n/index.tsx";
import { newLocalId } from "../../lib/id.ts";
import { moved } from "../tools/order.tsx";
import { isIdle } from "./apply.ts";
import { RuleDialog, type RuleStart } from "./RuleDialog.tsx";
import { RuleBody } from "./RuleFace.tsx";
import { SortList } from "./SortList.tsx";
import { filingOf, isLost, standingOf, trialOf, withDraft, type Standing } from "./standing.ts";
import { TrialDialog } from "./TrialDialog.tsx";
import { useRuleSet } from "./useRuleSet.ts";
import { useRuleWords } from "./words.ts";
import "./rules.css";

type Open = { edit: RuleStart } | { fileBy: FilingRule };

const newRule = (more: Pick<FilingRule, "conditions" | "action">): FilingRule => ({ id: newLocalId(), name: "", order: 0, enabled: true, match: "all", ...more });

/** For somebody whose papers say nothing yet: a shop and a word that many people have. */
function samples({ t }: I18nValue, folders: readonly Folder[]): ProposedRule[] {
  const at = (...keys: string[]) => folders.find((f) => f.systemKey && keys.includes(f.systemKey))?.id;
  const [work, home] = [at("work_expense_receipts", "finance_receipts", "finance"), at("home", "finance_bills", "finance")];
  const of = (key: string, rule: FilingRule): ProposedRule => ({ key, rule, papers: 0 });
  return [
    ...(work ? [of("shop", newRule({ conditions: ruleConditions({ ...NOTHING_ASKED, kinds: ["receipt"], senders: [t("ru.e.sender")] }), action: { moveToFolderId: work, addTags: [t("ru.e.tag")] } }))] : []),
    ...(home ? [of("word", newRule({ conditions: ruleConditions({ ...NOTHING_ASKED, kinds: ["bill"], words: [t("ru.e.word")] }), action: { moveToFolderId: home } }))] : []),
  ];
}

async function examplesFrom(data: DataSource, folders: readonly Folder[]): Promise<ProposedRule[]> {
  const [papers, habits] = await Promise.all([data.readDocuments(), data.habits.get()]);
  // What is sensitive is not named here, either.
  const open = papers.filter((d) => d.sensitivity !== "sensitive").map((d: DocumentDetail) => ({ id: d.id, type: d.type, title: d.title, fields: d.fields, tags: d.tags, capturedAt: d.capturedAt, folder: d.folderId }));
  const places = folders.filter((f) => !f.readOnly).map((f) => ({ key: f.id, name: f.name, parent: f.parentId, systemKey: f.systemKey }));
  return exampleRules(open, places, { declined: habits.no });
}

/** A rule prepared from one paper where it lies; without anything to go by, only its folder. */
async function likeDocument(data: DataSource, id: string): Promise<RuleStart> {
  const doc = await data.getDocument(id);
  const rule = ruleLike([doc], doc.folderId) ?? newRule({ conditions: [], action: { moveToFolderId: doc.folderId } });
  return { rule: { ...rule, id: newLocalId() }, fresh: true };
}

export function RulesSection() {
  const i18n = useI18n();
  const { t } = i18n;
  const words = useRuleWords();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const { rules, error, reload, change } = useRuleSet();
  const folders = useData((ds) => ds.listFolders(), []);
  const [open, setOpen] = useState<Open | null>(null);
  const none = rules?.length === 0;
  const said = JSON.stringify((rules ?? []).map((r) => [r.id, r.enabled, r.match, r.conditions, r.action]));
  const standing = useData(async (ds) => (rules?.length ? standingOf(await filingOf(ds)) : null), [said]);
  const examples = useData(
    async (ds) => {
      if (!none) return null;
      const at = await ds.listFolders();
      const own = await examplesFrom(ds, at);
      return own.length ? own : samples(i18n, at);
    },
    [none, i18n],
  );

  // What was said about the rule before goes: several notes of the same words would lie on top of each other.
  const last = useRef("");
  const say = (note: ToastOptions) => {
    toast.dismiss(last.current);
    last.current = toast.show(note);
  };
  const failed = (e: unknown) => toast.show({ message: errorText(e), tone: "error" });
  const act = (fn: (rules: FilingRule[]) => FilingRule[]) => void change(fn).catch(failed);

  // From a document: its rule, or one made from it. Once: going back must not open it again.
  const [params, setParams] = useSearchParams();
  const [edit, like] = [params.get("edit"), params.get("like")];
  useEffect(() => {
    if (!rules || (!edit && !like)) return;
    setParams({}, { replace: true });
    const rule = rules.find((r) => r.id === edit);
    if (rule) setOpen({ edit: { rule, fresh: false } });
    else if (like) void likeDocument(data, like).then((start) => setOpen({ edit: start }), failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules, edit, like]);

  if (error && !rules) return <ErrorState error={error} onRetry={reload} />;
  if (!rules || !folders.data) return <Loading />;
  const at = folders.data;

  const save = async (rule: FilingRule) => {
    await change((now) => withDraft(now, rule));
    setOpen(null);
    const trials = rule.enabled ? await filingOf(data).then((f) => trialOf(rule.id, f).filter((x) => !x.hand), () => []) : [];
    say({ message: t("ru.saved"), tone: "success", ...(trials.length ? { durationMs: 10_000, action: { label: t("ru.apply.n", { count: trials.length }), onClick: () => setOpen({ fileBy: rule }) } } : {}) });
  };
  const remove = (rule: FilingRule) => {
    setOpen(null);
    const place = rules.findIndex((r) => r.id === rule.id);
    const gone = rules[place];
    if (!gone) return;
    change((now) => now.filter((r) => r.id !== gone.id)).then(
      () => say({ message: t("ru.deleted"), action: { label: t("act.undo"), onClick: () => act((now) => [...now.slice(0, place), gone, ...now.slice(place)]) } }),
      failed,
    );
  };
  const move = (from: number, to: number) => act((now) => moved(now, from, to));

  return (
    <>
      {none ? (
        <Empty examples={examples.data ?? []} folders={at} onNew={() => setOpen({ edit: { rule: null, fresh: true } })} onUse={(p) => setOpen({ edit: { rule: { ...p.rule, id: newLocalId() }, fresh: true, folder: p.fresh } })} />
      ) : (
        <>
          <SortList items={rules} keyOf={(r) => r.id} nameOf={(r) => ruleText(words, r)} label={t("settings.section.rules")} onMove={move}>
            {(rule, i, handle) => (
              <RuleCard
                rule={rule}
                folders={at}
                standing={standing.data?.get(rule.id) ?? null}
                handle={handle}
                onOpen={() => setOpen({ edit: { rule, fresh: false } })}
                onTurn={(enabled) => act((now) => now.map((r) => (r.id === rule.id ? { ...r, enabled } : r)))}
                onFile={() => setOpen({ fileBy: rule })}
                onUp={i > 0 ? () => move(i, i - 1) : undefined}
                onDown={i < rules.length - 1 ? () => move(i, i + 1) : undefined}
                onDelete={() => remove(rule)}
              />
            )}
          </SortList>
          <div className="rules-foot">
            <Button variant="secondary" icon="plus" onClick={() => setOpen({ edit: { rule: null, fresh: true } })}>
              {t("ru.new")}
            </Button>
            {rules.length > 1 ? <p>{t("ru.order")}</p> : null}
          </div>
        </>
      )}
      {open && "edit" in open ? <RuleDialog start={open.edit} folders={at} onClose={() => setOpen(null)} onSave={save} onDelete={remove} /> : null}
      {open && "fileBy" in open ? <TrialDialog rule={open.fileBy} folders={at} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function RuleCard({ rule, folders, standing, handle, onOpen, onTurn, onFile, onUp, onDown, onDelete }: { rule: FilingRule; folders: readonly Folder[]; standing: Standing | null; handle: ReactNode; onOpen: () => void; onTurn: (on: boolean) => void; onFile: () => void; onUp: (() => void) | undefined; onDown: (() => void) | undefined; onDelete: () => void }) {
  const { t } = useI18n();
  const words = useRuleWords();
  const what = ruleText(words, rule);
  const lost = isLost(rule, folders);
  const idle = isIdle(rule, folders);
  const on = rule.enabled && !idle;
  return (
    <article className={`rule-card${on ? "" : " rule-card--off"}${handle ? "" : " rule-card--only"}`}>
      {handle}
      <div className="rule-card__main">
        <RuleBody
          rule={rule}
          folders={folders}
          lost={lost}
          sentence={(text) => (
            <h2 className="rule-body__text">
              <button type="button" className="fs-stretched" onClick={onOpen}>
                {text}
              </button>
            </h2>
          )}
        />
      </div>
      <div className="rule-card__acts">
        <Switch label={what} checked={on} disabled={idle} onChange={onTurn} />
        <MenuButton
          size="sm"
          label={t("ru.options", { what })}
          items={[
            { id: "edit", label: t("ru.change"), icon: "pen", onSelect: onOpen },
            { id: "file", label: t("ru.apply"), icon: "layers", disabled: idle, onSelect: onFile },
            { id: "up", label: t("ru.up"), icon: "arrowUp", disabled: !onUp, separator: true, onSelect: () => onUp?.() },
            { id: "down", label: t("ru.down"), icon: "arrowDown", disabled: !onDown, onSelect: () => onDown?.() },
            { id: "delete", label: t("ru.delete"), icon: "trash", danger: true, separator: true, onSelect: onDelete },
          ]}
        />
      </div>
      <p className="rule-card__count">{standing ? t(standing.above ? "ru.fits.above" : "ru.fits.n", { count: standing.above || standing.fits }) : null}</p>
      {standing?.open && on ? (
        <button type="button" className="rule-card__file" onClick={onFile}>
          <span>{t("ru.apply.n", { count: standing.open })}</span>
          <Icon name="chevronRight" size={16} strokeWidth={2} />
        </button>
      ) : null}
    </article>
  );
}

/** The colour of the folder; no two that stand side by side have the same. */
function huesOf(examples: readonly ProposedRule[], folders: readonly Folder[]): HueName[] {
  const out: HueName[] = [];
  for (const { rule, fresh } of examples) {
    const at = folders.find((f) => f.id === rule.action.moveToFolderId) ?? { name: fresh?.name ?? "" };
    const wanted: HueName[] = [folderHue(at), docTypeFace(ruleAsks(rule).kinds[0] ?? "other").hue, "amber", "violet"];
    out.push(wanted.find((h) => h !== out.at(-1))!);
  }
  return out;
}

function Empty({ examples, folders, onNew, onUse }: { examples: readonly ProposedRule[]; folders: readonly Folder[]; onNew: () => void; onUse: (p: ProposedRule) => void }) {
  const { t } = useI18n();
  const words = useRuleWords();
  const hues = huesOf(examples, folders);
  return (
    <>
      <EmptyState art={<EmptyScene name="packet" hue="amber" />} title={t("ru.empty")} description={t("ru.empty.d")} headingLevel={2} action={{ label: t("ru.new"), icon: "plus", onClick: onNew }} />
      {examples.length ? (
        <section className="rule-examples">
          <h2>{t(examples.some((p) => p.papers) ? "ru.examples" : "ru.e")}</h2>
          <ul>
            {examples.map((p, i) => (
              <li key={p.key} className="rule-example" data-hue={hues[i]}>
                <div className="rule-card__main">
                  <RuleBody rule={p.rule} folders={folders} fresh={p.fresh} />
                </div>
                <div className="rule-example__foot">
                  <span>{p.papers ? t("ru.example.n", { count: p.papers }) : null}</span>
                  <Button size="sm" variant="tonal" aria-label={`${t("ru.example.use")}: ${ruleText(words, p.rule)}`} onClick={() => onUse(p)}>
                    {t("ru.example.use")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
