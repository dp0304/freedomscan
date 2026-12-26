/** The bar below a page that is worked on: the question before a download, how far it is, and what the tool has to say. It stays in view. */
import type { ReactNode } from "react";
import { Banner, Button, type IconName, ProgressBar } from "@freedomscan/ui";
import type { IconArt } from "@freedomscan/ui/art/native";
import { ArtIcon } from "../../components/Art.tsx";
import { useI18n } from "../../i18n/index.tsx";
import "./stageBar.css";

/** `wide`: something to read is in it, not only a row of buttons. */
export function StageBar({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  return <div className={`exam-bar${wide ? " stage-bar--wide" : ""}`}>{children}</div>;
}

/** The question before a download: what for, how much, and what stays here. */
export function DownloadAsk({ art, title, body, yes, icon = "download", onYes, no, onNo }: { art: IconArt; title: string; body: string; yes: string; icon?: IconName; onYes: () => void; no?: string; onNo?: (() => void) | null }) {
  return (
    <section className="stage-ask" role="group" aria-label={title}>
      <ArtIcon name={art} size={44} />
      <div>
        <p className="reading__title">{title}</p>
        <p className="reading__body">{body}</p>
      </div>
      <div className="stage-ask__do">
        <Button variant="primary" icon={icon} onClick={onYes}>
          {yes}
        </Button>
        {onNo && no ? (
          <Button variant="secondary" onClick={onNo}>
            {no}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** `done`: 0..1 */
export function DownloadProgress({ label, done, onStop }: { label: string; done: number; onStop: () => void }) {
  const { t, fmt } = useI18n();
  return (
    <div className="stage-loading">
      <ProgressBar label={label} value={Math.round(done * 100)} valueText={fmt.number(done, { style: "percent" })} />
      <Button size="sm" variant="secondary" onClick={onStop}>
        {t("read.stop")}
      </Button>
    </div>
  );
}

export function DownloadBroken({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return <Banner tone="error" title={t("tools.common.broken")} action={{ label: t("shell.retry"), onClick: onRetry }} />;
}
