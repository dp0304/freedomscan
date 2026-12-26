import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { UseCase } from "@freedomscan/schema";
import { Button, ConsentDialog, Icon, StorageOptionCard } from "@freedomscan/ui";
import { useServerInfo } from "../../api/useServerInfo.ts";
import { paths } from "../../app/paths.ts";
import type { StoredSession } from "../../app/prefs.ts";
import { useServices } from "../../app/services.tsx";
import { BrandTile } from "../../components/Brand.tsx";
import { legalPages } from "../../components/LegalLinks.tsx";
import { UseCards } from "../../components/UseCards.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { ScanDemo } from "./ScanDemo.tsx";
import { SignInForm } from "./SignInForm.tsx";

type Step = "welcome" | "uses" | "where" | "signin";
type Where = "browser" | "server" | "selfhost";

/** First run (§13.1, §13.2, §13.16): promises → uses → where documents live → (sign in). */
export default function WelcomeScreen() {
  const { t, locale } = useI18n();
  const { prefs, updatePrefs, config, local, publicClient, signIn } = useServices();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const storageLabels = { web: t("storageCard.web"), remoteAi: t("storageCard.remoteAi"), yes: t("storageCard.yes"), no: t("storageCard.no"), selfHostOnly: t("storageCard.selfHostOnly") };
  const [step, setStep] = useState<Step>((params.get("step") as Step | null) ?? "welcome");
  const [uses, setUses] = useState<UseCase[]>(prefs.uses);
  const [where, setWhere] = useState<Where | null>(null);
  /** The server this copy comes with: Freedomscan's own, or that of whoever set this copy up. */
  const { apiBaseUrl } = config;
  const info = useServerInfo(apiBaseUrl);
  const isCloud = info?.selfHosted === false;
  const needsConsent = config.edition === "cn" && !prefs.consentAt;

  // Folders and sample papers are made while somebody answers the questions. Whoever only looks at the first page, or has an account, doesn't download them.
  useEffect(() => {
    if (step === "uses" || step === "where") local?.init().catch(() => undefined);
  }, [step, local]);

  const finish = (chosenUses: UseCase[]) => {
    updatePrefs({ uses: chosenUses, onboarded: true });
    // Not waited for: the pages of the library wait themselves, and show that they do.
    local?.applyUses(chosenUses).catch((e: unknown) => console.warn("Could not make the folders for the chosen uses", e));
    navigate(paths.home, { replace: true });
  };

  /** Signed in: the choices made on the way here go along, or those of the account come here. */
  const enter = async (stored: StoredSession) => {
    const api = publicClient(stored.serverUrl, stored.session.token);
    let mine = uses;
    try {
      if (uses.length) {
        await api.call("PATCH /v1/me", { body: { useProfile: { uses } } });
        await api.call("POST /v1/folders/defaults", { body: { uses, locale, year: new Date().getFullYear() } });
      } else mine = (await api.call("GET /v1/me")).useProfile?.uses ?? [];
    } catch (e) {
      // Being signed in is what counts; folders are made when something goes into them.
      console.warn("Could not take the chosen uses along", e);
    }
    updatePrefs({ uses: mine, onboarded: true });
    signIn(stored);
    const next = params.get("next");
    navigate(next?.startsWith("/") && !next.startsWith("//") ? next : paths.home, { replace: true });
  };

  return (
    <main id="main" className={`welcome welcome--${step}`} tabIndex={-1}>
      <div className="welcome__panel">
        <div className="welcome__brand">
          <BrandTile size={32} />
          <span>{t("app.name")}</span>
        </div>
        <div className="welcome__body">

        {step === "welcome" ? (
          <>
            <h1 className="welcome__display" tabIndex={-1} data-page-title="">
              {t("onboard.tagline")}
            </h1>
            <ul className="promise-list">
              {(
                [
                  ["promise1", "star", "amber"],
                  ["promise2", "folder", "cobalt"],
                  ["promise3", "shield", "emerald"],
                ] as const
              ).map(([k, icon, hue]) => (
                <li key={k} data-hue={hue}>
                  <span className="promise-list__icon" aria-hidden="true">
                    <Icon name={icon} size={18} />
                  </span>
                  <span>{t(`onboard.${k}`)}</span>
                </li>
              ))}
            </ul>
            <div className="welcome__actions welcome__actions--start">
              <Button variant="primary" iconEnd="arrowRight" onClick={() => setStep("uses")} data-autofocus="">
                {t("onboard.start")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setWhere("server");
                  setStep("signin");
                }}
              >
                {t("onboard.haveAccount")}
              </Button>
            </div>
          </>
        ) : null}

        {step === "uses" ? (
          <>
            <h1 className="welcome__title" tabIndex={-1} data-page-title="">
              {t("onboard.usesTitle")}
            </h1>
            <p className="welcome__hint">{t("onboard.usesHint")}</p>
            <UseCards value={uses} onChange={setUses} label={t("onboard.usesTitle")} />
            <div className="welcome__actions">
              <Button
                variant="text"
                onClick={() => {
                  setUses([]);
                  setStep("where");
                }}
              >
                {t("act.skip")}
              </Button>
              <Button variant="primary" onClick={() => setStep("where")}>
                {t("act.next")}
              </Button>
            </div>
          </>
        ) : null}

        {step === "where" ? (
          <>
            <h1 className="welcome__title" tabIndex={-1} data-page-title="">
              {t("onboard.whereTitle")}
            </h1>
            <p className="welcome__hint">{t("onboard.whereHint")}</p>
            <div className="storage-options" role="radiogroup" aria-label={t("onboard.whereTitle")}>
              <StorageOptionCard
                groupName="where"
                value="browser"
                name={t("onboard.browser")}
                icon="monitor"
                visibility={t("onboard.browserWho")}
                web="no"
                remoteAi="no"
                goodFor={t("onboard.browserGood")}
                note={t("onboard.browserNote")}
                selected={where === "browser"}
                onSelect={() => setWhere("browser")}
                labels={storageLabels}
              />
              {apiBaseUrl ? (
                <StorageOptionCard
                  groupName="where"
                  value="server"
                  name={isCloud ? t("onboard.cloud") : new URL(apiBaseUrl).host}
                  icon={isCloud ? "cloud" : "server"}
                  badge={isCloud ? t("onboard.cloudBadge") : undefined}
                  visibility={t(isCloud ? "onboard.cloudWho" : "onboard.serverWho")}
                  web="yes"
                  remoteAi={isCloud ? "yes" : "self_host_only"}
                  goodFor={t("onboard.cloudGood")}
                  selected={where === "server"}
                  onSelect={() => setWhere("server")}
                  labels={storageLabels}
                />
              ) : null}
              {/* Whoever set up this copy with a server of their own has said where the documents go. */}
              {!apiBaseUrl || isCloud ? (
                <StorageOptionCard
                  groupName="where"
                  value="selfhost"
                  name={t("onboard.selfHost")}
                  icon="server"
                  visibility={t("onboard.serverWho")}
                  web="yes"
                  remoteAi="self_host_only"
                  goodFor={t("onboard.selfHostGood")}
                  selected={where === "selfhost"}
                  onSelect={() => setWhere("selfhost")}
                  labels={storageLabels}
                />
              ) : null}
            </div>
            <div className="welcome__actions">
              <Button variant="text" onClick={() => finish(uses)}>
                {t("onboard.later")}
              </Button>
              <Button
                variant="primary"
                disabled={!where}
                onClick={() => {
                  if (where === "browser") finish(uses);
                  else setStep("signin");
                }}
              >
                {t("act.continue")}
              </Button>
            </div>
          </>
        ) : null}

        {step === "signin" ? (
          <>
            <h1 className="welcome__title" tabIndex={-1} data-page-title="">
              {t("onboard.signInTitle")}
            </h1>
            <p className="welcome__hint">{t("onboard.signInHint")}</p>
            <SignInForm serverField={where === "selfhost"} onSignedIn={(stored) => void enter(stored)} />
            <div className="welcome__actions">
              <Button variant="text" onClick={() => finish(uses)}>
                {t("onboard.useBrowser")}
              </Button>
            </div>
          </>
        ) : null}
        </div>
      </div>
      <div className="welcome__art">
        <ScanDemo />
      </div>

      <ConsentDialog
        open={needsConsent}
        title={t("onboard.consentTitle")}
        agreeLabel={t("onboard.consentAgree")}
        disagreeLabel={t("onboard.consentDisagree")}
        onAgree={() => updatePrefs({ consentAt: new Date().toISOString() })}
        onDisagree={() => {
          updatePrefs({ consentAt: null, onboarded: true });
          navigate(paths.home, { replace: true });
        }}
        links={legalPages(info).map(({ key, href }) => ({ label: t(key), href }))}
      >
        <p>{t("onboard.consentBody")}</p>
        <ul>
          <li>{t("onboard.consentCamera")}</li>
          <li>{t("onboard.consentPhotos")}</li>
          <li>{t("onboard.consentSensitive")}</li>
        </ul>
        <p>{t("onboard.basicMode")}</p>
      </ConsentDialog>
    </main>
  );
}
