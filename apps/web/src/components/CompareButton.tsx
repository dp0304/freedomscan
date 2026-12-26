import { Icon } from "@freedomscan/ui";
import { useI18n } from "../i18n/index.tsx";

/** As long as it is held, with a pointer or a key, the picture shows what it was before. */
export function CompareButton({ on, onChange, original, className = "" }: { on: boolean; onChange: (on: boolean) => void; /** What is shown then. */ original: string; className?: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`scan-compare${on ? " scan-compare--on" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={on}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        onChange(true);
      }}
      onPointerUp={() => onChange(false)}
      onPointerCancel={() => onChange(false)}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          onChange(true);
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") onChange(false);
      }}
    >
      <Icon name={on ? "eyeOff" : "eye"} size={16} />
      {on ? original : t("scan.compare")}
    </button>
  );
}
