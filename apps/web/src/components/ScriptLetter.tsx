import type { HueName } from "@freedomscan/ui/tokens";
import type { ScriptId } from "../lib/read/scripts.ts";
import "./scriptLetter.css";

/** The same letters and hues as in the phone app. */
const LOOK: Record<ScriptId, { letter: string; lang: string; hue: HueName }> = {
  kore: { letter: "한", lang: "ko", hue: "violet" },
  cyrl: { letter: "Я", lang: "ru", hue: "cobalt" },
  thai: { letter: "ก", lang: "th", hue: "coral" },
  arab: { letter: "ع", lang: "ar", hue: "emerald" },
  grek: { letter: "Ω", lang: "el", hue: "sky" },
  deva: { letter: "अ", lang: "hi", hue: "amber" },
};

/** A letter of a script on a tile, where a tool has its picture. */
export function ScriptLetter({ script }: { script: ScriptId }) {
  const { letter, lang, hue } = LOOK[script];
  return (
    <span className="script-letter" data-hue={hue} lang={lang} aria-hidden="true">
      {letter}
    </span>
  );
}
