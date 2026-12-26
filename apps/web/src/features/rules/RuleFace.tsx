/** A filing rule at a glance: the picture of its kind of paper, the sentence, and where the papers go. */
import type { ReactNode } from "react";
import { ruleAsks, ruleText, type RuleAsks } from "@freedomscan/core";
import type { FilingRule, Folder } from "@freedomscan/schema";
import { Icon, type IconName } from "@freedomscan/ui";
import { folderHue } from "@freedomscan/ui/hues";
import type { HueName } from "@freedomscan/ui/tokens";
import { ArtIcon } from "../../components/Art.tsx";
import { docTypeFace } from "../../components/doc-types.ts";
import { displayPath } from "../../components/folders.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { folderIcon } from "../../shell/Sidebar.tsx";
import { useRuleWords } from "./words.ts";

/** What each line of a rule goes by, the same in a card and in the form. */
export const SIGNS = {
  kind: { icon: "layers", hue: "cobalt" },
  sender: { icon: "shop", hue: "violet" },
  words: { icon: "text", hue: "sky" },
  amount: { icon: "banknote", hue: "emerald" },
  person: { icon: "user", hue: "teal" },
  folder: { icon: "folder", hue: "amber" },
  tags: { icon: "tag", hue: "pink" },
} as const satisfies Record<string, { icon: IconName; hue: HueName }>;

/** A white glyph on the gradient of its hue. */
export function Sign({ of, size = 28 }: { of: keyof typeof SIGNS; size?: number }) {
  const { icon, hue } = SIGNS[of];
  return (
    <span className="rule-sign" data-hue={hue} style={{ width: size, height: size, borderRadius: Math.round(size * 0.29) }} aria-hidden="true">
      <Icon name={icon} size={Math.round(size * 0.57)} strokeWidth={2} />
    </span>
  );
}

/** Its kinds of papers, the second one looking out from behind; without a kind, what it goes by. */
export function RuleArt({ asks }: { asks: RuleAsks }) {
  const [first, second] = asks.kinds;
  if (!first)
    return (
      <span className="rule-art" aria-hidden="true">
        <Sign of={asks.senders.length ? "sender" : asks.people.length ? "person" : asks.words.length ? "words" : "amount"} size={38} />
      </span>
    );
  return (
    <span className={`rule-art${second ? " rule-art--two" : ""}`} aria-hidden="true">
      {second ? <ArtIcon name={docTypeFace(second).art} size={34} className="rule-art__behind" /> : null}
      <ArtIcon name={docTypeFace(first).art} size={second ? 36 : 44} />
    </span>
  );
}

/** Where they go: the folder in its colour, and the tags. `fresh`: a folder that is made with the rule. */
export function RuleTarget({ rule, folders, lost, fresh }: { rule: Pick<FilingRule, "action">; folders: readonly Folder[]; lost?: boolean; fresh?: { name: string; under: string | null } | undefined }) {
  const { t } = useI18n();
  const sep = t("misc.pathSep");
  if (lost)
    return (
      <span className="rule-to rule-to--lost">
        <Icon name="warning" size={16} />
        <span>{t("ru.lost")}</span>
      </span>
    );
  const at = folders.find((f) => f.id === rule.action.moveToFolderId);
  const under = fresh ? folders.find((f) => f.id === fresh.under) : undefined;
  const path = fresh ? [under?.path, fresh.name].filter(Boolean).join("/") : at?.path;
  return (
    <span className="rule-to">
      {path ? (
        <span className="rule-to__folder" data-hue={folderHue(at ?? { name: fresh!.name })}>
          <Icon name={at ? folderIcon(at) : "folder"} size={17} />
          <span>{displayPath(path, sep)}</span>
          {fresh ? <span className="rule-to__new">{t("ru.folder.fresh")}</span> : null}
        </span>
      ) : null}
      {(rule.action.addTags ?? []).map((tag) => (
        <span key={tag} className="rule-to__tag">
          #{tag}
        </span>
      ))}
    </span>
  );
}

/** The upper part of everything that shows a rule. `sentence` wraps the sentence, where it is a button. */
export function RuleBody({ rule, folders, lost, fresh, sentence = (text) => <strong className="rule-body__text">{text}</strong> }: { rule: FilingRule; folders: readonly Folder[]; lost?: boolean; fresh?: { name: string; under: string | null } | undefined; sentence?: (text: string) => ReactNode }) {
  const words = useRuleWords();
  return (
    <>
      <RuleArt asks={ruleAsks(rule)} />
      <div className="rule-body">
        {sentence(ruleText(words, rule))}
        <RuleTarget rule={rule} folders={folders} {...(lost ? { lost } : {})} fresh={fresh} />
      </div>
    </>
  );
}
