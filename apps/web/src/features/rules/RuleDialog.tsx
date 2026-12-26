/**
 * Making or changing a filing rule: which papers, and where they go. Beside it (on a narrow screen: above it) it stands
 * as the sentence it will be in the list, with the papers that are there and fit.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { knownPeople, knownSenders, NOTHING_ASKED, ruleAsks, ruleConditions, ruleText, typedNumber, type ProposedRule, type RuleAsks } from "@freedomscan/core";
import { DOCUMENT_TYPES, type DocumentType, type FilingRule, type Folder, type Locale } from "@freedomscan/schema";
import { Banner, Button, Dialog, FilterChip, Icon, SegmentedControl, SelectField, Spinner, TextField } from "@freedomscan/ui";
import { folderHue } from "@freedomscan/ui/hues";
import { useServices } from "../../app/services.tsx";
import { Scene } from "../../components/Art.tsx";
import { docTypeFace } from "../../components/doc-types.ts";
import { DocThumb } from "../../components/DocThumb.tsx";
import { folderTree } from "../../components/folders.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { newLocalId } from "../../lib/id.ts";
import { useMediaQuery } from "../../lib/useMediaQuery.ts";
import { PaperLinks } from "./papers.tsx";
import { RuleBody, Sign, type SIGNS } from "./RuleFace.tsx";
import { fitting } from "./standing.ts";
import { TokenField } from "./TokenField.tsx";
import { useRuleWords } from "./words.ts";

export interface RuleStart {
  /** Null: nothing is chosen yet. */
  rule: FilingRule | null;
  /** Not one of the list yet. */
  fresh: boolean;
  /** Its folder is not there yet, either. */
  folder?: ProposedRule["fresh"] | undefined;
}

type Place = { id: string } | { name: string; under: string | null };

/** So many kinds stand there at once; the others are behind a button. */
const KINDS = 7;
/** "Other" is what the app could not tell the kind of: nothing to go by. */
const ALL_KINDS = DOCUMENT_TYPES.filter((k) => k !== "other");
const NEW = "+";

/** The value once it has not changed for a moment. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** One line of the form: what it is about, in its colour, and the field. */
function Line({ of, label, children }: { of: keyof typeof SIGNS; label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="rule-line" role="group" aria-labelledby={id}>
      <Sign of={of} />
      <span id={id} className="rule-line__label">
        {label}
      </span>
      <div className="rule-line__field">{children}</div>
    </div>
  );
}

/** Null: nothing is asked. Undefined: that is no amount. */
function amountIn(text: string, locale: Locale): number | null | undefined {
  if (!text.trim()) return null;
  const n = typedNumber(text, locale);
  return n === null || n < 0 ? undefined : n;
}

export function RuleDialog({ start, folders, onClose, onSave, onDelete }: { start: RuleStart; folders: Folder[]; onClose: () => void; onSave: (rule: FilingRule) => Promise<void>; onDelete: (rule: FilingRule) => void }) {
  const { t, labels, locale } = useI18n();
  const words = useRuleWords();
  const { data } = useServices();
  const { busy, error, submit } = useSubmit();
  const [asks, setAsks] = useState<RuleAsks>(() => (start.rule ? ruleAsks(start.rule) : NOTHING_ASKED));
  const [low, setLow] = useState(() => (asks.from === null ? "" : String(asks.from)));
  const [high, setHigh] = useState(() => (asks.to === null ? "" : String(asks.to)));
  const [any, setAny] = useState(start.rule?.match === "any");
  const [place, setPlace] = useState<Place | null>(() => {
    const id = start.rule?.action.moveToFolderId;
    return start.folder ?? (id && folders.some((f) => f.id === id) ? { id } : null);
  });
  const [tags, setTags] = useState<string[]>(start.rule?.action.addTags ?? []);
  const [allKinds, setAllKinds] = useState(false);
  const wide = useMediaQuery("(min-width: 900px)");
  /** On a narrow screen the papers stand in the place of the form. */
  const [looked, setLooking] = useState(false);
  const looking = looked && !wide;
  const [leaving, setLeaving] = useState(false);
  const [id] = useState(() => (start.fresh || !start.rule ? newLocalId() : start.rule.id));
  const change = (more: Partial<RuleAsks>) => setAsks((now) => ({ ...now, ...more }));

  const [from, to] = [amountIn(low, locale), amountIn(high, locale)];
  const crossed = typeof from === "number" && typeof to === "number" && from > to;
  const isAmount = from !== undefined && to !== undefined && !crossed;
  const conditions = ruleConditions({ ...asks, from: isAmount ? from : null, to: isAmount ? to : null });
  const { moveToFolderId: _to, addTags: _tags, ...rest } = start.rule?.action ?? {};
  const said: Omit<FilingRule, "name"> = {
    id,
    order: start.rule?.order ?? 0,
    enabled: start.rule?.enabled ?? true,
    match: any && conditions.length > 1 ? "any" : "all",
    conditions,
    action: { ...rest, ...(place && "id" in place ? { moveToFolderId: place.id } : {}), ...(tags.length ? { addTags: tags } : {}) },
  };
  const rule: FilingRule = { ...said, name: conditions.length ? ruleText(words, said) : "" };
  const asked = conditions.length > 0;
  const named = place !== null && ("id" in place || place.name.trim() !== "");
  const ready = asked && isAmount && (place === null ? tags.length > 0 : named);
  const now = JSON.stringify([conditions, rule.match, place, tags, low, high]);
  const [first] = useState(now);
  const changed = start.fresh ? asked || place !== null || tags.length > 0 : now !== first;

  // What there is to choose from: kinds and names from the papers of the library.
  const papers = useData(async (ds) => {
    const [all, read, cards, used] = await Promise.all([ds.allDocuments(), ds.readDocuments(), ds.listProfileCards().catch(() => []), ds.listTags()]);
    const kinds = new Map<DocumentType, number>();
    for (const d of all) kinds.set(d.type, (kinds.get(d.type) ?? 0) + 1);
    return { kinds, senders: knownSenders(read), people: knownPeople(read, cards.map((c) => c.displayName)), tags: used };
  }, []);
  const { kinds = new Map<DocumentType, number>(), senders = [], people = [] } = papers.data ?? {};
  const offered = useMemo(() => {
    const most = [...ALL_KINDS].sort((a, b) => (kinds.get(b) ?? 0) - (kinds.get(a) ?? 0));
    // Those chosen at the start stay where they are while others are chosen.
    const own = start.rule ? ruleAsks(start.rule).kinds : [];
    return allKinds ? most : [...new Set([...own, ...most.filter((k) => kinds.has(k)), ...most])].slice(0, Math.max(KINDS, own.length));
  }, [kinds, allKinds, start.rule]);
  const shownKinds = [...offered, ...asks.kinds.filter((k) => !offered.includes(k))];

  const key = useSettled(JSON.stringify([rule.match, conditions]), 250);
  const fits = useData(async (ds) => (conditions.length ? fitting(ds, rule) : null), [key]);
  const docs = asked ? (fits.data ?? null) : null;

  const tree = useMemo(() => folderTree(folders.filter((f) => !f.readOnly)), [folders]);
  const nest = (list: typeof tree) => list.map(({ folder, depth }) => ({ value: folder.id, label: `${"\u2003".repeat(depth)}${folder.name}${folder.sensitive && depth === 0 ? ` · ${t("nav.sensitive")}` : ""}` }));

  const save = () =>
    submit(async () => {
      let at = place;
      if (at && !("id" in at)) {
        const { name, under } = { ...at, name: at.name.trim() };
        at = folders.find((f) => f.parentId === under && f.name.toLowerCase() === name.toLowerCase()) ?? (await data.createFolder({ name, parentId: under }));
      }
      await onSave({ ...rule, action: { ...rule.action, ...(at ? { moveToFolderId: at.id } : {}) } });
    });
  const leave = () => (changed && !busy ? setLeaving(true) : onClose());

  const count = docs ? t("ru.live", { count: docs.length }) : "";
  // In the colour of where they go; before that is chosen, of what they are. (That of a new folder comes with its name.)
  const at = place === null ? null : "id" in place ? folders.find((f) => f.id === place.id) : place;
  const hue = useSettled(at?.name ? folderHue(at) : asks.kinds[0] ? docTypeFace(asks.kinds[0]).hue : "amber", 300);
  const sentence = (
    <div className="rule-form__sentence">
      {asked ? (
        <RuleBody
          rule={rule}
          folders={folders}
          fresh={place && !("id" in place) ? place : undefined}
          sentence={(text) => (
            <>
              <strong className="rule-body__text">{text}</strong>
              {place === null && !tags.length ? <span className="rule-form__next">{t("ru.next")}</span> : null}
            </>
          )}
        />
      ) : (
        <>
          {wide ? (
            <Scene name="packet" />
          ) : (
            <span className="rule-sign rule-sign--big" data-hue="amber" aria-hidden="true">
              <Icon name="smartFolder" size={24} />
            </span>
          )}
          <span className="rule-form__next">{t("ru.first")}</span>
        </>
      )}
    </div>
  );
  // On a wide screen the papers stand beside the form all the time.
  const beside = (
    <section className={`rule-form__said rule-form__said--beside${asked ? "" : " rule-form__said--blank"}`} data-hue={hue} aria-label={t("ru.look")}>
      {sentence}
      {asked ? (
        <>
          <p className="rule-form__count" aria-live="polite">
            {count || <Spinner size={16} />}
          </p>
          {docs?.length ? <PaperLinks docs={docs} /> : null}
        </>
      ) : null}
    </section>
  );
  const above = (
    <div className="rule-form__said" data-hue={hue}>
      {sentence}
      {asked ? (
        <button type="button" className="rule-form__fits" disabled={!docs?.length} onClick={() => setLooking(true)}>
          <span aria-live="polite">{count || <Spinner size={16} />}</span>
          {docs?.length ? (
            <>
              <span className="rule-form__thumbs" aria-hidden="true">
                {docs.slice(0, 3).map((d) => (
                  <DocThumb key={d.id} doc={d} size="mini" showCount={false} />
                ))}
              </span>
              <Icon name="chevronRight" size={18} />
            </>
          ) : null}
        </button>
      ) : null}
    </div>
  );
  return (
    <Dialog
      open
      size="lg"
      className={`rule-dialog${wide ? " rule-dialog--wide" : ""}`}
      onClose={looking ? () => setLooking(false) : leave}
      dismissible={!busy}
      title={looking ? t("ru.look") : t(start.fresh ? "ru.new" : "ru.edit")}
      closeLabel={t("shell.close")}
      footer={
        looking ? (
          <Button variant="secondary" icon="chevronLeft" onClick={() => setLooking(false)}>
            {t("ru.back")}
          </Button>
        ) : (
          <>
            {error ? <Banner tone="error">{error}</Banner> : null}
            {leaving ? (
              <>
                <strong className="rule-form__leave" role="alert">
                  {t("ru.leave")}
                </strong>
                <Button variant="secondary" onClick={onClose}>
                  {t("ru.leave.drop")}
                </Button>
                <Button variant="secondary" onClick={() => setLeaving(false)}>
                  {t("ru.leave.stay")}
                </Button>
              </>
            ) : (
              <>
                {start.fresh ? null : (
                  <Button variant="ghost" icon="trash" className="rule-form__delete" onClick={() => onDelete(rule)}>
                    {t("ru.delete")}
                  </Button>
                )}
                <Button variant="secondary" onClick={onClose}>
                  {t("act.cancel")}
                </Button>
              </>
            )}
            <Button variant="primary" loading={busy} disabled={!ready || !changed} onClick={() => void save()}>
              {t("act.save")}
            </Button>
          </>
        )
      }
    >
      {looking && docs ? (
        docs.length ? <PaperLinks docs={docs} /> : <p className="rule-form__none">{t("ru.look.none")}</p>
      ) : (
        <div className={`rule-form${wide ? " rule-form--wide" : ""}`}>
          {wide ? null : above}
          <div className="rule-form__fields">
            <section className="rule-part" aria-label={t("ru.what")}>
              <h3>{t("ru.what")}</h3>
              <Line of="kind" label={t("ru.kind")}>
                <div className="rule-chips">
                  {shownKinds.map((k) => (
                    <FilterChip key={k} selected={asks.kinds.includes(k)} {...(kinds.get(k) ? { count: kinds.get(k)! } : {})} onChange={(on) => change({ kinds: on ? [...asks.kinds, k] : asks.kinds.filter((x) => x !== k) })}>
                      {labels.docType(k)}
                    </FilterChip>
                  ))}
                  {allKinds ? null : (
                    <Button size="sm" variant="text" onClick={() => setAllKinds(true)}>
                      {t("ru.kinds.all")}
                    </Button>
                  )}
                </div>
              </Line>
              <Line of="sender" label={t("ru.sender")}>
                <TokenField label={t("ru.sender")} value={asks.senders} onChange={(x) => change({ senders: x })} known={senders} placeholder={t("ru.sender.new")} {...(asks.senders.length ? { hint: t("ru.sender.d") } : {})} />
              </Line>
              <Line of="words" label={t("ru.words")}>
                <TokenField label={t("ru.words")} value={asks.words} onChange={(x) => change({ words: x })} placeholder={t("ru.words.new")} {...(asks.words.length ? { hint: t("ru.words.d") } : {})} />
              </Line>
              <Line of="amount" label={t("ru.amount")}>
                <div className="rule-amount">
                  <TextField label={t("ru.amount.from")} hideLabel placeholder={t("ru.amount.from")} inputMode="decimal" autoComplete="off" value={low} onChange={(e) => setLow(e.currentTarget.value)} {...(from === undefined ? { error: t("ru.amount.digits") } : {})} />
                  <span aria-hidden="true">–</span>
                  <TextField label={t("ru.amount.to")} hideLabel placeholder={t("ru.amount.to")} inputMode="decimal" autoComplete="off" value={high} onChange={(e) => setHigh(e.currentTarget.value)} {...(to === undefined ? { error: t("ru.amount.digits") } : crossed ? { error: t("ru.amount.wrong") } : {})} />
                </div>
                {low || high ? <p className="tokens__hint">{t("ru.amount.d")}</p> : null}
              </Line>
              {people.length > 1 || asks.people.length ? (
                <Line of="person" label={t("ru.person")}>
                  <TokenField label={t("ru.person")} value={asks.people} onChange={(x) => change({ people: x })} known={people} placeholder={t("ru.person.new")} />
                </Line>
              ) : null}
              {conditions.length > 1 ? (
                <SegmentedControl<"all" | "any">
                  label={t("ru.match")}
                  value={any ? "any" : "all"}
                  onChange={(v) => setAny(v === "any")}
                  options={[
                    { value: "all", label: t("ru.all") },
                    { value: "any", label: t("ru.one") },
                  ]}
                />
              ) : null}
            </section>

            <section className="rule-part" aria-label={t("ru.where")}>
              <h3>{t("ru.where")}</h3>
              <Line of="folder" label={t("ru.folder")}>
                <SelectField
                  label={t("ru.folder")}
                  hideLabel
                  value={place === null ? "" : "id" in place ? place.id : NEW}
                  onChange={(e) => {
                    const to = e.currentTarget.value;
                    setPlace(to === "" ? null : to === NEW ? { name: "", under: null } : { id: to });
                  }}
                  options={[{ value: "", label: t("ru.folder.none") }, { value: NEW, label: t("ru.folder.new") }, ...nest(tree)]}
                />
                {place && !("id" in place) ? (
                  <div className="rule-new-folder">
                    <TextField label={t("docs.folderName")} autoFocus={!place.name} value={place.name} onChange={(e) => setPlace({ ...place, name: e.currentTarget.value })} />
                    <SelectField label={t("docs.parentFolder")} value={place.under ?? ""} onChange={(e) => setPlace({ ...place, under: e.currentTarget.value || null })} options={[{ value: "", label: t("docs.rootFolder") }, ...nest(tree)]} />
                  </div>
                ) : null}
              </Line>
              <Line of="tags" label={t("ru.tags")}>
                <TokenField label={t("ru.tags")} sign="#" value={tags} onChange={setTags} known={papers.data?.tags ?? []} placeholder={t("ru.tags.new")} tidy={(x) => x.trim().replace(/^#+/, "").trim()} />
              </Line>
            </section>
          </div>
          {wide ? beside : null}
        </div>
      )}
    </Dialog>
  );
}
