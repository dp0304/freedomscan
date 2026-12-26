import { USE_CASES, type UseCase } from "@freedomscan/schema";
import { Icon } from "@freedomscan/ui";
import type { HueName } from "@freedomscan/ui/tokens";
import { useI18n } from "../i18n/index.tsx";
import { Scene, type SceneArt } from "./Art.tsx";

const ART: Record<UseCase, { scene: SceneArt; hue: HueName }> = {
  study: { scene: "grade", hue: "amber" },
  work: { scene: "sign", hue: "cobalt" },
  household: { scene: "receipt", hue: "emerald" },
  applications: { scene: "id_card", hue: "teal" },
};

/** What people scan for: a picture each, more than one may be chosen. */
export function UseCards({ value, onChange, label }: { value: readonly UseCase[]; onChange: (uses: UseCase[]) => void; label: string }) {
  const { labels } = useI18n();
  return (
    <div className="use-cards" role="group" aria-label={label}>
      {USE_CASES.map((u) => {
        const on = value.includes(u);
        return (
          <button key={u} type="button" className="use-card" data-hue={ART[u].hue} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== u) : [...value, u])}>
            <span className="use-card__label">{labels.useCase(u)}</span>
            <span className="use-card__mark" aria-hidden="true">
              {on ? <Icon name="check" size={14} strokeWidth={2.75} /> : null}
            </span>
            <Scene name={ART[u].scene} className="use-card__art" />
          </button>
        );
      })}
    </div>
  );
}
