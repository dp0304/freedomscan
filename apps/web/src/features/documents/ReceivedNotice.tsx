import { Button, useToast } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { ArtIcon } from "../../components/Art.tsx";
import { ReadingPanel } from "../../components/Reading.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { fetchReader, stopFetching, useFetching } from "../../lib/read/fetching.ts";
import { useReaderState } from "../../lib/read/reader.ts";

/**
 * Above a list with papers that came by link as pictures (`count`), while this browser has no reader for them: offers to
 * fetch it. Once it is here, they are read by themselves (../upload/ReadReceived.tsx), and their cards say so.
 */
export function ReceivedNotice({ count }: { count: number }) {
  const { t, fmt } = useI18n();
  const { updatePrefs } = useServices();
  const toast = useToast();
  const reader = useReaderState();
  const done = useFetching();
  if (count && done !== null) {
    return (
      <div className="received">
        <ReadingPanel reading={{ step: { kind: "load", done }, stop: stopFetching }} />
      </div>
    );
  }
  if (!count || reader?.kind !== "missing") return null;

  const read = () => {
    updatePrefs({ readText: true });
    fetchReader().catch(() => toast.show({ message: t("docs.received.failed"), tone: "error" }));
  };
  const title = t("docs.received.title", { count });
  return (
    <div className="received">
      <section className="reading reading--ask" role="group" aria-label={title}>
        <ArtIcon name="text" size={44} />
        <div className="reading__text">
          <p className="reading__title">{title}</p>
          <p className="reading__body">{t("docs.received.body", { size: fmt.bytes(reader.bytes) })}</p>
        </div>
        <div className="reading__actions">
          <Button variant="primary" icon="download" onClick={read}>
            {t("read.ask.yes")}
          </Button>
          <Button variant="secondary" onClick={() => updatePrefs({ readText: false })}>
            {t("read.ask.no")}
          </Button>
        </div>
      </section>
    </div>
  );
}
