/** The same blanks one below the other as ordinary fields: for narrow windows, and for people who read a page by its labels. */
import { Fragment } from "react";
import { type BlankValue, isFilled, shownText, typedValue } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import { Button, Checkbox, SelectField, TextAreaField, TextField } from "@freedomscan/ui";
import { useI18n } from "../../../i18n/index.tsx";
import type { Form } from "./useForm.ts";
import { useBlankName } from "./words.ts";

export function BlankList({ form, onSign }: { form: Form; onSign: (b: FoundBlank) => void }) {
  const { t } = useI18n();
  const nameOf = useBlankName(form);
  const several = form.sheets.length > 1;
  const one = (b: FoundBlank) => {
    const value = form.valueOf(b);
    const put = (v: BlankValue) => form.write(b, v);
    const common = { label: nameOf(b), onBlur: () => form.settle() };
    if (b.kind === "checkbox") return <Checkbox label={nameOf(b)} checked={value === true} onChange={put} />;
    if (b.kind === "signature")
      return (
        <Button variant="secondary" size="sm" icon={isFilled(value) ? "check" : "pen"} aria-label={`${t("form.sign")}: ${nameOf(b)}`} onClick={() => onSign(b)}>
          {nameOf(b)}
        </Button>
      );
    if (b.kind === "dropdown") return <SelectField {...common} value={shownText(value)} onChange={(e) => put(e.currentTarget.value)} options={[{ value: "", label: "—" }, ...(b.options ?? []).map((o, i) => ({ value: o, label: b.optionLabels?.[i] ?? o }))]} />;
    const typing = { ...common, autoComplete: "off", ...(b.maxLength ? { maxLength: b.maxLength } : {}) } as const;
    if (b.multiline || b.parts.length > 1) return b.units ? <TextField {...typing} value={shownText(value)} onChange={(e) => put(typedValue(b, e.currentTarget.value))} /> : <TextAreaField {...typing} rows={2} value={shownText(value)} onChange={(e) => put(e.currentTarget.value)} />;
    return <TextField {...typing} value={shownText(value)} onChange={(e) => put(typedValue(b, e.currentTarget.value))} />;
  };
  return form.sheets.map((s) => {
    const own = form.all.filter((b) => b.page === s.n && !b.again);
    if (!own.length) return null;
    return (
      <Fragment key={s.n}>
        {several ? <h3 className="blank-list__page">{t("tools.pages.pageLabel", { n: s.n })}</h3> : null}
        {own.map((b) => (
          <Fragment key={b.name}>{one(b)}</Fragment>
        ))}
      </Fragment>
    );
  });
}
