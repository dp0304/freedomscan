/** The data cards of the library (§8.14), and the papers they are made from. */
import { useEffect, useMemo, useState } from "react";
import { CARD_SOURCES, cardOffers, type OcrPage } from "@freedomscan/core";
import { inOrder } from "@freedomscan/core/cards";
import type { DocumentType, Field, ProfileCard } from "@freedomscan/schema";
import { useDataSource, useData } from "../../data/hooks.ts";
import type { DataSource } from "../../data/types.ts";

/** Null until they are there. */
export function useCards(): readonly ProfileCard[] | null {
  const { data } = useData((ds) => ds.listProfileCards(), []);
  return useMemo(() => (data ? inOrder(data) : null), [data]);
}

/** A passport, an identity card or a driving licence with something for a card. */
export interface Paper {
  id: string;
  type: DocumentType;
  capturedAt: string;
  meta: { fields: Field[] };
  pages?: OcrPage[];
}

const asPage = ({ page, text }: { page: number; text: string }): OcrPage => ({ page, text, lines: text.split("\n").map((line) => ({ text: line, box: [0, 0, 0, 0], words: [] })) });

export async function papersOf(data: Pick<DataSource, "listDocuments" | "getDocument" | "getDocumentText">): Promise<Paper[]> {
  const lists = await Promise.all(CARD_SOURCES.map((type) => data.listDocuments({ type, limit: 100 })));
  const papers = await Promise.all(
    lists.flatMap((l) => l.items).map(async ({ id, type, capturedAt }): Promise<Paper[]> => {
      const { fields } = await data.getDocument(id);
      // Copies and scans that could not be read have nothing for a card.
      if (!cardOffers({ type, fields }).length) return [];
      // The name in Latin letters stands in the machine-readable lines of a passport.
      const pages = type === "passport" ? await data.getDocumentText(id).then((all) => all.map(asPage), () => undefined) : undefined;
      return [{ id, type, capturedAt, meta: { fields }, ...(pages ? { pages } : {}) }];
    }),
  );
  return papers.flat();
}

/** Null until they are there; nothing is looked for before `on`. */
export function usePapers(on: boolean): readonly Paper[] | null {
  const data = useDataSource();
  const [papers, setPapers] = useState<readonly Paper[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let gone = false;
    papersOf(data).then(
      (p) => gone || setPapers(p),
      () => gone || setPapers([]),
    );
    return () => {
      gone = true;
    };
  }, [on, data]);
  return papers;
}
