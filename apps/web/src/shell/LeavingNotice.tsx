import { Banner, useToast } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";
import { useErrorText } from "../components/states.tsx";
import { useI18n } from "../i18n/index.tsx";

/** Above every page while an account waits to be deleted: nobody should be surprised by an empty library. */
export function LeavingNotice() {
  const { t, fmt } = useI18n();
  const { account, api, refreshMe } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  if (!api || !account?.deletionScheduledAt) return null;
  const keep = async () => {
    try {
      await refreshMe(await api.call("POST /v1/me/keep"));
      toast.show({ message: t("settings.account.kept"), tone: "success" });
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    }
  };
  return (
    <Banner tone="warning" title={t("settings.account.leaving", { date: fmt.date(account.deletionScheduledAt) })} action={{ label: t("settings.account.keep"), onClick: () => void keep() }}>
      {t("settings.account.leavingBody")}
    </Banner>
  );
}
