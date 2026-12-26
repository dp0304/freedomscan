/** A data card (§8.14): made from the papers in the library or typed, and changed. Every value is looked at before it is kept. */
import { useMemo, useState } from "react";
import { type CardKey, isSensitiveKey } from "@freedomscan/core";
import { CARD_KEYS, DATE_KEYS, type Draft, draftsOf, FIRST_KEYS, needsConsent, newCard, personsOf, type Relation, RELATIONS, textOf, valueOf, withValues, wrongValue } from "@freedomscan/core/cards";
import { CONFIDENCE, type ProfileCard } from "@freedomscan/schema";
import { Banner, Button, Checkbox, ConsentDialog, Dialog, FilterChip, Icon, MenuButton, SelectField, TextAreaField, TextField, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { nowIso } from "../../lib/dates.ts";
import { type Paper, usePapers } from "./useCards.ts";
import { useCardWords } from "./words.ts";
import "./cards.css";

type Texts = Readonly<Partial<Record<CardKey, string>>>;

/** One value to type. Numbers that open doors show while somebody is at them. */
function ValueField({ name, value, onChange, hint }: { name: CardKey; value: string; onChange: (value: string) => void; hint?: string | undefined }) {
  const { t } = useI18n();
  const words = useCardWords();
  const [here, setHere] = useState(false);
  const common = { label: words.nameOf(name), autoComplete: "off", ...(hint ? { hint } : {}) } as const;
  if (name === "sex") return <SelectField {...common} value={value} onChange={(e) => onChange(e.currentTarget.value)} options={[{ value: "", label: "—" }, ...(["F", "M"] as const).map((s) => ({ value: s, label: t(`cards.sex.${s}`) }))]} />;
  if (DATE_KEYS.has(name)) return <TextField {...common} type="date" value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
  if (name === "address") return <TextAreaField {...common} rows={2} value={value} onChange={(e) => onChange(e.currentTarget.value)} className="card-field--wide" />;
  const text = here ? value : words.shown(name, value);
  return (
    <TextField
      {...common}
      type={name === "email" ? "email" : name === "phone" || name === "homePhone" ? "tel" : "text"}
      spellCheck={false}
      value={here && name === "nationality" ? words.shown(name, value) : text}
      onFocus={() => setHere(true)}
      onBlur={() => setHere(false)}
      onChange={(e) => onChange(words.stored(name, e.currentTarget.value))}
      {...(!here && wrongValue(name, value) === "email" ? { error: t("cards.wrong.email") } : {})}
    />
  );
}

interface FromPaperProps {
  draft: Draft;
  source: string;
  taken: boolean;
  onTake: (taken: boolean) => void;
  onChange: (value: string) => void;
}

/** A value a paper has, to say yes or no to. */
function FromPaper({ draft, source, taken, onTake, onChange }: FromPaperProps) {
  const { t } = useI18n();
  const words = useCardWords();
  const [edit, setEdit] = useState(false);
  const [open, setOpen] = useState(false);
  const { key, value, confidence } = draft;
  const name = words.nameOf(key);
  if (edit)
    return (
      <li className="card-draft card-draft--edit">
        <ValueField name={key} value={value} onChange={onChange} hint={source} />
      </li>
    );
  return (
    <li className="card-draft" data-taken={taken}>
      <Checkbox
        checked={taken}
        onChange={onTake}
        aria-label={t("cards.include", { name })}
        label={
          <>
            <span className="card-draft__key">{name}</span>
            <span className="card-draft__value">{words.shown(key, value, open)}</span>
          </>
        }
        description={
          <>
            {source}
            {confidence < CONFIDENCE.high ? (
              <span className="card-draft__check">
                <Icon name="warning" size={14} /> {t("cards.check")}
              </span>
            ) : null}
          </>
        }
      />
      {isSensitiveKey(key) ? (
        <Button size="sm" variant="ghost" iconOnly icon={open ? "hide" : "show"} aria-label={t(open ? "cards.hide" : "cards.reveal", { name })} onClick={() => setOpen(!open)} />
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        iconOnly
        icon="pen"
        aria-label={`${t("cards.edit")}: ${name}`}
        onClick={() => {
          setEdit(true);
          onTake(true);
        }}
      />
    </li>
  );
}

export interface CardDialogProps {
  open: boolean;
  onClose: () => void;
  /** Null: a new one. */
  card: ProfileCard | null;
  cards: readonly ProfileCard[];
  /** What a form asked for and the card did not have. */
  wanted?: readonly CardKey[];
  /** What was typed into that form: it is here already, to be looked at and kept. */
  known?: Texts;
  onKept?: (card: ProfileCard) => void;
}

export function CardDialog({ open, onClose, ...rest }: CardDialogProps) {
  const { t } = useI18n();
  return open ? <Card key={rest.card?.id ?? "new"} onClose={onClose} {...rest} /> : <Dialog open={false} onClose={onClose} title={t("cards.title")} />;
}

function Card({ onClose, card, cards, wanted = [], known = {}, onKept }: Omit<CardDialogProps, "open">) {
  const { t, fmt, labels } = useI18n();
  const words = useCardWords();
  const { data, config } = useServices();
  const toast = useToast();
  const { busy, error, submit } = useSubmit();
  const papers = usePapers(true);
  const [relation, setRelation] = useState<Relation>(() => card?.relation ?? RELATIONS.find((r) => r !== "other" && !cards.some((c) => c.relation === r)) ?? "other");
  const [picked, setPicked] = useState<number | null>(null);
  const [typed, setTyped] = useState<Texts>(known);
  const [read, setRead] = useState<Texts>({});
  const [taken, setTaken] = useState<Readonly<Partial<Record<CardKey, boolean>>>>({});
  const [more, setMore] = useState<readonly CardKey[]>([]);
  const [asking, setAsking] = useState(false);

  // The papers of somebody who has no card yet; with a card, those its values came from.
  const persons = useMemo(() => personsOf(papers ?? []), [papers]);
  const first = useMemo(() => {
    const usedBy = (c: ProfileCard) => new Set(c.values.flatMap((v) => v.sourceDocumentId ?? []));
    if (card) {
      const own = usedBy(card);
      const i = persons.findIndex((p) => p.papers.some((d) => own.has(d.id)));
      return i >= 0 ? i : persons.findIndex((p) => p.name !== "" && p.name === card.displayName);
    }
    const others = new Set(cards.flatMap((c) => [...usedBy(c)]));
    return persons.findIndex((p) => !p.papers.some((d) => others.has(d.id)));
  }, [persons, card, cards]);
  const person = persons[picked ?? first];
  const found = useMemo(() => draftsOf(person?.papers ?? []), [person]);
  const drafts = found.filter((d) => !card || textOf(valueOf(card, d.key)) !== d.value).map((d): Draft => (read[d.key] === undefined ? d : { key: d.key, value: read[d.key]!, confidence: 1 }));
  const isTaken = (d: Draft) => taken[d.key] ?? (d.confidence >= CONFIDENCE.high && !(card && valueOf(card, d.key)));

  const offered = new Set(drafts.map((d) => d.key));
  const has = (k: CardKey) => Boolean(card && valueOf(card, k));
  const fields = CARD_KEYS.filter((k) => !(offered.has(k) && !has(k)) && (has(k) || FIRST_KEYS.includes(k) || wanted.includes(k) || more.includes(k)));
  const others = CARD_KEYS.filter((k) => !offered.has(k) && !fields.includes(k));
  const now = (k: CardKey) => typed[k] ?? (card ? textOf(valueOf(card, k)) : "");
  const sourceOf = (id: string | undefined, date: string | undefined, all: readonly Paper[] | null) => {
    const paper = id ? all?.find((p) => p.id === id) : undefined;
    return paper ? t("cards.source", { paper: labels.docType(paper.type), date: fmt.date(date ?? paper.capturedAt) }) : undefined;
  };

  const changes: Pick<Draft, "key" | "value" | "documentId" | "date">[] = [
    // Where a paper has a value it is the paper's that is shown.
    ...CARD_KEYS.flatMap((key) => (typed[key] !== undefined && !(offered.has(key) && !has(key)) && typed[key] !== (card ? textOf(valueOf(card, key)) : "") ? [{ key, value: typed[key]! }] : [])),
    ...drafts.filter(isTaken),
  ];
  const wrong = changes.some((c) => wrongValue(c.key, c.value));
  const kept = changes.filter((c) => c.value.trim());
  const base = card ?? newCard(relation, "", "");
  const ready = !wrong && (card ? changes.length > 0 || relation !== card.relation : kept.length > 0);

  const store = (what: typeof changes, agreed: boolean) =>
    submit(async () => {
      setAsking(false);
      const at = nowIso();
      const { id, updatedAt: _, ...next } = withValues({ ...base, relation, ...(agreed ? { sensitiveConsentAt: at } : {}) }, what, at);
      const saved = card ? await data.updateProfileCard(id, next) : await data.createProfileCard(next);
      // A form shows by itself what the card was good for.
      if (onKept) onKept(saved);
      else toast.show({ message: t("cards.kept"), tone: "success" });
      onClose();
    });
  const keep = () => (needsConsent(config.region, base, kept.map((c) => c.key)) ? setAsking(true) : void store(changes, false));
  const local = data.kind === "local";

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={card ? card.displayName || t(`cards.relation.${card.relation}`) : t("cards.new")}
        closeLabel={t("shell.close")}
        className="card-dialog"
        footer={
          <Button variant="primary" icon="idCard" disabled={!ready} loading={busy} onClick={keep}>
            {t("cards.keep")}
          </Button>
        }
      >
        <form
          className="card-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) keep();
          }}
        >
          <fieldset className="card-form__part">
            <legend>{t("cards.who")}</legend>
            <div className="card-form__chips">
              {RELATIONS.map((r) => (
                <FilterChip key={r} selected={relation === r} onChange={() => setRelation(r)}>
                  {t(`cards.relation.${r}`)}
                </FilterChip>
              ))}
            </div>
          </fieldset>
          {persons.length && (drafts.length || persons.length > 1) ? (
            <fieldset className="card-form__part">
              <legend>{t("cards.papers")}</legend>
              {persons.length > 1 ? (
                <div className="card-form__chips">
                  {persons.map((p, i) => (
                    <FilterChip
                      key={p.papers[0]!.id}
                      selected={p === person}
                      onChange={() => {
                        setPicked(i);
                        setRead({});
                        setTaken({});
                      }}
                    >
                      {[p.name, p.papers.map((d) => labels.docType(d.type)).filter((x, j, all) => all.indexOf(x) === j).join(" + ")].filter(Boolean).join(" · ")}
                    </FilterChip>
                  ))}
                </div>
              ) : null}
              {drafts.length ? (
                <>
                  <p className="card-form__note">{t("cards.confirm")}</p>
                  <ul className="card-drafts">
                    {drafts.map((d) => (
                      <FromPaper key={`${person?.papers[0]?.id}-${d.key}`} draft={d} source={sourceOf(d.documentId, d.date, papers) ?? t("cards.typed")} taken={isTaken(d)} onTake={(v) => setTaken((was) => ({ ...was, [d.key]: v }))} onChange={(v) => setRead((was) => ({ ...was, [d.key]: v }))} />
                    ))}
                  </ul>
                </>
              ) : null}
            </fieldset>
          ) : papers && !card && !persons.length ? (
            <p className="card-form__none">
              <Icon name="passport" size={20} /> <span>{t("cards.papers.none")}</span>
            </p>
          ) : null}
          {fields.length || others.length ? (
            <fieldset className="card-form__part">
              <legend>{t("cards.more")}</legend>
              <div className="card-fields">
                {fields.map((k) => (
                  <ValueField key={k} name={k} value={now(k)} onChange={(v) => setTyped((was) => ({ ...was, [k]: v }))} hint={typed[k] === undefined && card ? sourceOf(valueOf(card, k)?.sourceDocumentId, valueOf(card, k)?.sourceDate, papers) : undefined} />
                ))}
              </div>
              {others.length ? <MenuButton label={t("cards.more")} icon="plus" iconOnly={false} variant="text" size="sm" align="start" items={others.map((k) => ({ id: k, label: words.nameOf(k), onSelect: () => setMore((was) => [...was, k]) }))} /> : null}
            </fieldset>
          ) : null}
          {error ? <Banner tone="error">{error}</Banner> : null}
          <p className="card-form__private">
            <Icon name="lock" size={14} strokeWidth={2} /> {t(local ? "cards.private.here" : "cards.private.account")}
          </p>
        </form>
      </Dialog>
      <ConsentDialog
        open={asking}
        title={t("cards.consent")}
        agreeLabel={t("cards.consent.yes")}
        disagreeLabel={t("cards.consent.no")}
        onAgree={() => void store(changes, true)}
        onDisagree={() => {
          const rest = changes.filter((c) => !isSensitiveKey(c.key));
          if (rest.length) void store(rest, false);
          else setAsking(false);
        }}
      >
        <p>{t("cards.consent.what")}</p>
        <p>{t(local ? "cards.consent.here" : "cards.consent.account")}</p>
        <p>{t("cards.consent.end")}</p>
      </ConsentDialog>
    </>
  );
}
