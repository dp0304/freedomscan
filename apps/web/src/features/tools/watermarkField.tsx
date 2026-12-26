/** The words that go across a copy: written freely, or one of the usual ones with a tap. */
import { TextField } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { watermarkSuggestions } from "../../lib/scan/helpers.ts";

export function WatermarkField({ label, hint, placeholder, value, onChange }: { label: string; hint?: string; placeholder?: string; value: string; onChange: (value: string) => void }) {
  const { t, locale } = useI18n();
  return (
    <div className="wm-field">
      <TextField label={label} {...(hint ? { hint } : {})} {...(placeholder ? { placeholder } : {})} value={value} onChange={(e) => onChange(e.currentTarget.value)} />
      <div className="wm-chips" role="group" aria-label={t("copies.watermarkCommon")}>
        {watermarkSuggestions(locale).map((s) => (
          <button key={s} type="button" className={`wm-chip${value.trim() === s ? " wm-chip--on" : ""}`} aria-pressed={value.trim() === s} onClick={() => onChange(value.trim() === s ? "" : s)}>
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
