import { useSearchParams } from "react-router";
import { SegmentedControl } from "@freedomscan/ui";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { AccountRequired } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { InboxLinks } from "./InboxLinks.tsx";
import { ShareLinks } from "./ShareLinks.tsx";

/** Send & receive (§8.11 share links, §8.12 request links). Both need an account (server). */
export default function LinksScreen() {
  const { t } = useI18n();
  const account = useAccount();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "inbox" ? "inbox" : "share";
  return (
    <div className="page page--narrow">
      <PageHeader title={t("links.title")} />
      <SegmentedControl
        label={t("links.title")}
        value={tab}
        onChange={(v) => setParams({ tab: v })}
        options={[
          { value: "share", label: t("links.tab.share"), icon: "share" },
          { value: "inbox", label: t("links.tab.inbox"), icon: "inbox" },
        ]}
      />
      <div className="tab-panel">
        {!account ? (
          <AccountRequired feature={tab === "share" ? t("links.tab.share") : t("links.tab.inbox")} art={tab === "share" ? <EmptyScene name="send_pc" hue="sky" /> : <EmptyScene name="import_files" hue="amber" />} />
        ) : tab === "share" ? (
          <ShareLinks />
        ) : (
          <InboxLinks />
        )}
      </div>
    </div>
  );
}
