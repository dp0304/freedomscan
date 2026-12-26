/** Two versions of one document: what the app knows about it changed, too (its name, its day, the amount in its fields). */
import type { DocumentMeta, Field } from "@freedomscan/schema";
import type { I18nValue } from "../../i18n/index.tsx";

/** What a version says about itself. */
export type Known = Pick<DocumentMeta, "title" | "type" | "fields" | "documentDate">;

export interface DataChange {
  key: string;
  label: string;
  /** null: nothing was written there. */
  a: string | null;
  b: string | null;
}

export function dataChanges(a: Known, b: Known, { t, labels, fmt }: Pick<I18nValue, "t" | "labels" | "fmt">): DataChange[] {
  const out: DataChange[] = [];
  const add = (key: string, label: string, x: string | null, y: string | null): void => {
    if ((x || null) !== (y || null)) out.push({ key, label, a: x || null, b: y || null });
  };
  add("title", t("compare.data.title"), a.title, b.title);
  add("type", t("compare.data.type"), labels.docType(a.type), labels.docType(b.type));
  const day = (d: string | null | undefined): string | null => (d ? fmt.date(d) : null);
  add("date", t("compare.data.date"), day(a.documentDate), day(b.documentDate));
  /** By key; a paper may have two of a kind (two phone numbers). */
  const values = (k: Known): Map<string, { field: Field; said: string | null }> => {
    const seen = new Map<string, number>();
    return new Map(
      k.fields.map((field) => {
        const n = seen.get(field.key) ?? 0;
        seen.set(field.key, n + 1);
        const { value } = field;
        return [`${field.key}#${n}`, { field, said: value === null || value === "" ? null : fmt.fieldValue(field, k.type) }];
      }),
    );
  };
  const [left, right] = [values(a), values(b)];
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const [x, y] = [left.get(id), right.get(id)];
    add(id, labels.field((y ?? x)!.field.key, b.type), x?.said ?? null, y?.said ?? null);
  }
  return out;
}

/** The versions of a file that an app of ours wrote have it inside them; of others only the latest is known. */
export async function knownOf(bytes: Uint8Array): Promise<Known | null> {
  const { readDocumentMeta } = await import("@freedomscan/pdf");
  return readDocumentMeta(bytes).catch(() => null);
}
