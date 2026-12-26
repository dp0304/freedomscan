/** Saves what somebody corrects about a document, and shows it before the library has it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { reminderSpec, type DocumentDetail, type DocumentType, type Field } from "@freedomscan/schema";
import { useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { useErrorText } from "../../components/states.tsx";
import type { DocumentPatch } from "../../data/types.ts";
import { useI18n } from "../../i18n/index.tsx";
import { asKind, corrected, isEmptyValue, sameValue, titleAfter, type Correction, type PageText } from "./value.ts";

type Told = Pick<DocumentDetail, "type" | "fields" | "documentDate">;

export function useCorrections(doc: DocumentDetail) {
  const { t, labels, locale } = useI18n();
  const { data, config } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const [ahead, setAhead] = useState<Told | null>(null);
  const waiting = useRef(0);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const shown = ahead ? { ...doc, ...ahead } : doc;

  // The library has caught up.
  useEffect(() => {
    if (!waiting.current) setAhead(null);
  }, [doc]);

  /** One after the other, each made from what the one before has left: two quick corrections must not undo each other. */
  const save = useCallback(
    (make: (now: DocumentDetail) => DocumentPatch, soon?: Told): Promise<{ was: DocumentDetail; patch: DocumentPatch } | null> => {
      if (soon) setAhead(soon);
      waiting.current++;
      const run = last.current.then(async () => {
        const was = await data.getDocument(doc.id);
        const patch = make(was);
        const { type, fields, documentDate } = await data.updateDocument(doc.id, patch);
        return { was, patch, told: { type, fields, documentDate } };
      });
      last.current = run.catch(() => undefined);
      return run.then(
        ({ was, patch, told }) => {
          if (!--waiting.current) setAhead(told);
          return { was, patch };
        },
        (e: unknown) => {
          if (!--waiting.current) setAhead(null);
          toast.show({ message: errorText(e), tone: "error" });
          return null;
        },
      );
    },
    [data, doc.id, toast, errorText],
  );

  /** Another value, or none. Changing nothing says that it was right. */
  const correct = async (c: Correction): Promise<void> => {
    const before = shown.fields.find((f) => f.key === c.key);
    const label = labels.field(c.key, doc.type);
    if (sameValue(before?.value, c.value) && !c.currency) {
      if (before && !before.confirmed && !isEmptyValue(c.value)) await confirm([c.key]);
      return;
    }
    const message = t(isEmptyValue(c.value) ? "doc.fieldRemoved" : isEmptyValue(before?.value) ? "doc.fieldAdded" : "doc.fieldChanged", { label });
    const next = corrected(shown, c);
    const done = await save((now) => ({ ...corrected(now, c), reason: message }), { type: shown.type, fields: next.fields, documentDate: next.documentDate === undefined ? shown.documentDate : next.documentDate });
    if (done) toast.show({ message, tone: "success", action: { label: t("act.undo"), onClick: () => void takeBack(done, c.key, message) } });
  };

  const takeBack = ({ was, patch }: { was: DocumentDetail; patch: DocumentPatch }, key: string, what: string) =>
    save((now) => {
      const at = was.fields.findIndex((f) => f.key === key);
      const fields: Field[] = now.fields.filter((f) => f.key !== key);
      if (at >= 0) fields.splice(at, 0, was.fields[at]!);
      return {
        // (another currency has changed all the amounts)
        fields: key === "currency" ? fields.map((f) => ({ ...f, ...(f.currency ? { currency: was.fields.find((x) => x.key === f.key)?.currency ?? f.currency } : {}) })) : fields,
        ...(patch.documentDate !== undefined ? { documentDate: was.documentDate } : {}),
        ...(patch.title !== undefined && now.title === patch.title ? { title: was.title } : {}),
        reminders: [...now.reminders.filter((r) => r.fieldKey !== key).map((r) => reminderSpec(r, now.title)), ...was.reminders.filter((r) => r.fieldKey === key).map((r) => reminderSpec(r, was.title))],
        reason: t("doc.undone", { what }),
      };
    });

  /** They are right as they are. Without keys all of them. */
  const confirm = async (keys?: readonly string[]): Promise<void> => {
    const right = (fields: readonly Field[]) => fields.map((f) => (!keys || keys.includes(f.key) ? { ...f, confirmed: true, needsReview: false } : f));
    const message = keys?.length === 1 ? t("doc.fieldConfirmed", { label: labels.field(keys[0]!, doc.type) }) : t("doc.confirmAll");
    const done = await save((now) => ({ fields: right(now.fields), ...(keys ? {} : { needsReview: false }), reason: message }), { type: shown.type, fields: right(shown.fields), documentDate: shown.documentDate });
    if (done && keys) toast.show({ message, tone: "success" });
  };

  /** The day of the document itself: what it is sorted by. */
  const setDate = async (day: string | null): Promise<void> => {
    if (day === shown.documentDate) return;
    const label = t("doc.documentDate");
    const message = t(day === null ? "doc.fieldRemoved" : shown.documentDate === null ? "doc.fieldAdded" : "doc.fieldChanged", { label });
    const dated = (now: DocumentDetail, to: string | null): DocumentPatch => {
      const title = titleAfter(now, { ...now, documentDate: to });
      return { documentDate: to, ...(title ? { title } : {}) };
    };
    const done = await save((now) => ({ ...dated(now, day), reason: message }), { type: shown.type, fields: shown.fields, documentDate: day });
    if (!done) return;
    const { was, patch } = done;
    toast.show({
      message,
      tone: "success",
      action: { label: t("act.undo"), onClick: () => void save((now) => ({ documentDate: was.documentDate, ...(patch.title !== undefined && now.title === patch.title ? { title: was.title } : {}), reason: t("doc.undone", { what: message }) })) },
    });
  };

  /** Another kind of paper. The one it has already: then that was right. */
  const setKind = async (type: DocumentType, pages: () => Promise<PageText[]>): Promise<void> => {
    if (type === shown.type) return void (await save(() => ({ type, reason: t("doc.fieldConfirmed", { label: labels.docType(type) }) })));
    setAhead({ type, fields: shown.fields, documentDate: shown.documentDate });
    const text = await pages();
    const as = (now: DocumentDetail) => asKind(now, type, text, { locale, region: config.region });
    const next = as(shown);
    const message = t(next.fields ? "doc.typeReread" : "doc.typeChanged", { type: labels.docType(type) });
    const done = await save((now) => ({ ...as(now), reason: message }), { type, fields: next.fields ?? shown.fields, documentDate: next.documentDate ?? shown.documentDate });
    if (!done) return;
    const { was, patch } = done;
    const back = (now: DocumentDetail): DocumentPatch => ({
      type: was.type,
      fields: was.fields,
      documentDate: was.documentDate,
      reminders: was.reminders.map((r) => reminderSpec(r, was.title)),
      // (an ID locks a document)
      ...(now.sensitivity !== was.sensitivity ? { sensitivity: was.sensitivity } : {}),
      ...(patch.title !== undefined && now.title === patch.title ? { title: was.title } : {}),
      reason: t("doc.undone", { what: message }),
    });
    toast.show({ message, tone: "success", action: { label: t("act.undo"), onClick: () => void save(back) } });
  };

  return { shown, correct, confirm, setDate, setKind, save };
}
