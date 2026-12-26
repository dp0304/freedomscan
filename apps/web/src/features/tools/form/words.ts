/** What the blanks of a form are called. */
import { useMemo } from "react";
import { titleOf } from "@freedomscan/core/sheet";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import { useI18n } from "../../../i18n/index.tsx";
import type { Form } from "./useForm.ts";

/** One without any print beside it goes by its number. */
export function useBlankName({ blanks }: Pick<Form, "blanks">): (b: FoundBlank) => string {
  const { t } = useI18n();
  return useMemo(() => {
    const at = new Map(blanks.map((b, i) => [b.name, i + 1]));
    return (b) => titleOf(b) || (at.has(b.name) ? t("form.blank", { n: at.get(b.name)! }) : t("form.free"));
  }, [blanks, t]);
}
