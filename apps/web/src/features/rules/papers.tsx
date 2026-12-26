/** Papers in a dialog about a rule: small, one below the other. */
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { DocumentSummary } from "@freedomscan/schema";
import { paths } from "../../app/paths.ts";
import { dayLabel, nameBeside } from "../../components/docFacts.tsx";
import { DocThumb } from "../../components/DocThumb.tsx";
import { displayPath } from "../../components/folders.tsx";
import { Place, usePlaceHeight } from "../../components/LongList.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { dayOf } from "./standing.ts";

/** Thumbnail, name, day, and what else is to be said about it. */
export function PaperLine({ doc, children }: { doc: DocumentSummary; children?: ReactNode }) {
  const { t, locale } = useI18n();
  return (
    <>
      <span className="rule-paper__thumb">
        <DocThumb doc={doc} size="row" />
      </span>
      <span className="rule-paper__text">
        <span className="rule-paper__name">{nameBeside(doc.title, dayOf(doc))}</span>
        <span className="rule-paper__facts">{children ?? [dayLabel(dayOf(doc), locale), displayPath(doc.folderPath, t("misc.pathSep"))].join(" · ")}</span>
      </span>
    </>
  );
}

/** One below the other. There may be thousands: only what is near what can be seen is drawn. */
export function PaperList<T>({ of, idOf, children }: { of: readonly T[]; idOf: (x: T) => string; children: (x: T) => ReactNode }) {
  const box = usePlaceHeight("papers");
  return (
    <ul className="rule-papers" ref={box}>
      {of.map((x, i) => (
        <Place key={idOf(x)} at={i}>
          {() => children(x)}
        </Place>
      ))}
    </ul>
  );
}

/** To look at one of them doesn't throw away what is being written: it opens beside it. */
export function PaperLinks({ docs }: { docs: readonly DocumentSummary[] }) {
  return (
    <PaperList of={docs} idOf={(doc) => doc.id}>
      {(doc) => (
        <Link className="rule-paper" to={paths.doc(doc.id)} target="_blank" title={doc.title}>
          <PaperLine doc={doc} />
        </Link>
      )}
    </PaperList>
  );
}
