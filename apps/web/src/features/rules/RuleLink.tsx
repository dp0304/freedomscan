/** Below the folder of a document: the rule that such documents go there by, or the offer to make one from it. */
import { Link } from "react-router";
import type { DocumentDetail } from "@freedomscan/schema";
import { Icon } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { ruleAt } from "./apply.ts";
import { ruleWords } from "./words.ts";

export function RuleLink({ doc }: { doc: DocumentDetail }) {
  const i18n = useI18n();
  const { t } = i18n;
  const { data: at } = useData(
    async (ds) => {
      const [found, { ruleText }] = await Promise.all([ruleAt(ds, doc), import("@freedomscan/core")]);
      return found && { edit: found.has?.id, what: found.has ? ruleText(ruleWords(i18n), found.has) : null };
    },
    [doc.id, doc.folderId, doc.type, doc.title, doc.versionNumber, i18n],
  );
  if (!at) return null;
  return (
    <Link className="info-rule" to={paths.rules(at.edit ? { edit: at.edit } : { like: doc.id })}>
      <Icon name="smartFolder" size={16} />
      <span>{at.what ? t("ru.link", { what: at.what }) : t("ru.like")}</span>
    </Link>
  );
}
