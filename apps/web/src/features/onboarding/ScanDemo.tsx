import { useState } from "react";
import { Icon, type IconName } from "@freedomscan/ui";
import { Scene } from "../../components/Art.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import "./scan-demo.css";

/** What each act shows; the times are in scan-demo.css. */
const ACTS: readonly { key: "look" | "found" | "pull" | "clean" | "done"; icon: IconName }[] = [
  { key: "look", icon: "camera" },
  { key: "found", icon: "scan" },
  { key: "pull", icon: "rotate" },
  { key: "clean", icon: "sparkle" },
  { key: "done", icon: "success" },
];

/**
 * What the app does, shown instead of told: a page on a desk is found, pulled straight and cleaned (the same film as in
 * the phone app). Plays once, a click plays it again; with reduced motion the finished page stands there at once.
 */
export function ScanDemo() {
  const { t } = useI18n();
  const [run, setRun] = useState(0);
  return (
    <button type="button" className="scan-demo" aria-label={t("onboard.demo.label")} title={t("onboard.demo.again")} onClick={() => setRun((n) => n + 1)}>
      <Scene name="desk" className="scan-demo__desk" />
      <span key={run} className="scan-demo__film">
        <span className="scan-demo__dim" />
        <span className="scan-demo__page">
          <Scene name="page_raw" />
          <span className="scan-demo__clean">
            <Scene name="page_clean" />
          </span>
          <span className="scan-demo__light" />
          <span className="scan-demo__frame">
            <svg viewBox="0 0 642 876" fill="none">
              <path d="M0 0H642V876H0Z" pathLength={1} />
            </svg>
            <i />
            <i />
            <i />
            <i />
          </span>
          <span className="scan-demo__check">
            <Icon name="check" size={30} strokeWidth={2.5} />
          </span>
        </span>
        <span className="scan-demo__caption">
          {ACTS.map((a) => (
            <span key={a.key} className={`scan-demo__act scan-demo__act--${a.key}`}>
              <Icon name={a.icon} size={18} />
              {t(`onboard.demo.${a.key}` as MessageKey)}
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
