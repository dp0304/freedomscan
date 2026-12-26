/** 我的資料卡: everybody with a card, what is on it, and the paper each value came from. */
import { useState } from "react";
import { Link } from "react-router";
import { type CardKey, isSensitiveKey } from "@freedomscan/core";
import { CARD_GROUPS, textOf, valueOf } from "@freedomscan/core/cards";
import type { ProfileCard } from "@freedomscan/schema";
import { Button, EmptyState, Icon, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { ConfirmDialog } from "../documents/dialogs.tsx";
import { CardDialog } from "./CardDialog.tsx";
import { useCards } from "./useCards.ts";
import { useCardWords } from "./words.ts";
import "./cards.css";

/** The first letter of a name: the family name in Chinese, the first one elsewhere. */
export const initialOf = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? "";

export function CardFace({ card }: { card: Pick<ProfileCard, "displayName"> }) {
  return (
    <span className="card-face" aria-hidden="true">
      {initialOf(card.displayName) || <Icon name="user" size={18} />}
    </span>
  );
}

function Value({ card, name, here }: { card: ProfileCard; name: CardKey; here: ReadonlySet<string> }) {
  const { t, fmt, labels } = useI18n();
  const words = useCardWords();
  const [open, setOpen] = useState(false);
  const v = valueOf(card, name)!;
  const label = words.nameOf(name);
  const paper = v.sourceDocumentId && here.has(v.sourceDocumentId) ? v.sourceDocumentId : null;
  const source = useData(async (ds) => (paper ? (await ds.getDocument(paper)).type : null), [paper]);
  return (
    <div className="data-card__value">
      <dt>{label}</dt>
      <dd>
        <span className="data-card__text">{words.shown(name, textOf(v), open)}</span>
        {isSensitiveKey(name) ? <Button size="sm" variant="ghost" iconOnly icon={open ? "hide" : "show"} aria-label={t(open ? "cards.hide" : "cards.reveal", { name: label })} onClick={() => setOpen(!open)} /> : null}
        {paper && source.data ? (
          <Link className="data-card__source" to={paths.doc(paper)} title={t("cards.open")}>
            {v.sourceDate ? t("cards.source", { paper: labels.docType(source.data), date: fmt.date(v.sourceDate) }) : labels.docType(source.data)}
          </Link>
        ) : null}
      </dd>
    </div>
  );
}

export function CardsSection() {
  const { t } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const cards = useCards();
  const [open, setOpen] = useState<{ card: ProfileCard | null } | null>(null);
  const [gone, setGone] = useState<ProfileCard | null>(null);
  const papers = useData(async (ds) => new Set((await ds.allDocuments()).map((d) => d.id)), []);
  if (!cards) return null;
  return (
    <>
      {cards.length ? (
        <>
          <ul className="data-cards">
            {cards.map((c) => (
              <li key={c.id} className="data-card" data-hue="teal">
                <header className="data-card__head">
                  <CardFace card={c} />
                  <div className="data-card__who">
                    <h2>{c.displayName || t(`cards.relation.${c.relation}`)}</h2>
                    <p>{[...(c.displayName ? [t(`cards.relation.${c.relation}`)] : []), t("cards.count", { count: c.values.length })].join(" · ")}</p>
                  </div>
                  <Button size="sm" variant="secondary" icon="pen" onClick={() => setOpen({ card: c })}>
                    {t("cards.edit")}
                  </Button>
                  <Button size="sm" variant="ghost" iconOnly icon="trash" aria-label={`${t("cards.delete")}: ${c.displayName}`} onClick={() => setGone(c)} />
                </header>
                {c.values.length ? (
                  <dl className="data-card__values">
                    {CARD_GROUPS.flatMap((g) => g.keys.filter((k) => valueOf(c, k)).map((k) => <Value key={k} card={c} name={k} here={papers.data ?? new Set()} />))}
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
          <Button variant="secondary" icon="plus" onClick={() => setOpen({ card: null })}>
            {t("cards.new")}
          </Button>
          <p className="data-cards__private">
            <Icon name="lock" size={14} strokeWidth={2} /> {t(data.kind === "local" ? "cards.private.here" : "cards.private.account")}
          </p>
        </>
      ) : (
        <EmptyState art={<EmptyScene name="fill_form" hue="teal" />} title={t("cards.empty")} description={t("cards.empty.hint")} headingLevel={2} action={{ label: t("cards.new"), icon: "plus", onClick: () => setOpen({ card: null }) }} />
      )}
      <CardDialog open={open !== null} card={open?.card ?? null} cards={cards} onClose={() => setOpen(null)} />
      <ConfirmDialog
        open={gone !== null}
        danger
        title={t("cards.delete.ask")}
        body={t("cards.delete.hint")}
        confirmLabel={t("cards.delete")}
        onClose={() => setGone(null)}
        onConfirm={async () => {
          await data.deleteProfileCard(gone!.id);
          setGone(null);
          toast.show({ message: t("cards.deleted") });
        }}
      />
    </>
  );
}
