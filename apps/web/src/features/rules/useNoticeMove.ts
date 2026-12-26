import type { DocumentSummary, FilingRule } from "@freedomscan/schema";
import { useToast } from "@freedomscan/ui";
import { useNavigate } from "react-router";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { ruleWords } from "./words.ts";

/** Long enough to read a question that nobody waited for. */
const ASK_MS = 12_000;

/**
 * To be told of documents somebody has just moved by hand. With the third one of the same sort it asks in passing: "Put
 * every receipt from Costco in Home from now on?" What it returns takes that back, together with the move.
 */
export function useNoticeMove(): (docs: readonly Pick<DocumentSummary, "id" | "type" | "sensitivity">[], folderId: string) => () => Promise<void> {
  const i18n = useI18n();
  const { t } = i18n;
  const { data } = useServices();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const failed = (e: unknown) => toast.show({ message: errorText(e), tone: "error" });
  return (docs, folderId) => {
    if (!docs.length) return async () => undefined;
    // (the engine for rules is large, and a list of documents does without it)
    const noticed = Promise.all([import("./moves.ts"), import("@freedomscan/core")]).then(async ([moves, { offerText }]) => {
      const { proposal, forget } = await moves.noticeMove(data, docs, folderId);
      const folder = proposal && (await data.listFolders()).find((f) => f.id === folderId);
      if (!proposal || !folder) return forget;
      const words = ruleWords(i18n);
      const done = (_: FilingRule) => toast.show({ message: t("ru.offer.done"), tone: "success", action: { label: t("ru.offer.show"), onClick: () => navigate(paths.rules()) } });
      const shown = toast.show({
        message: offerText(words, proposal.rule, folder.name),
        durationMs: ASK_MS,
        other: { label: t("ru.offer.no"), onClick: () => void moves.decline(data, proposal).catch(() => undefined) },
        action: { label: t("ru.offer.yes"), onClick: () => void moves.take(data, words, proposal).then(done, failed) },
      });
      return async () => {
        toast.dismiss(shown);
        await forget();
      };
    });
    // The documents are where somebody wanted them, whatever becomes of this.
    const back = noticed.catch(() => async () => undefined);
    return async () => (await back)();
  };
}
