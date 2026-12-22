import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { UseCase } from "@freedomscan/schema";
import { Banner, Button, ConsentDialog, FilterChip, Icon, StorageOptionCard, TextField } from "@freedomscan/ui";
import { normalizeServerUrl, saveServerUrl } from "../../app/config.ts";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { ApiRequestError } from "../../lib/errors.ts";
import { BrandMark } from "../../shell/Sidebar.tsx";

type Step = "welcome" | "uses" | "where" | "signin";
type Where = "browser" | "cloud" | "drive" | "selfhost";

export function useStorageLabels() {
  const { t } = useI18n();
  return {
    whoCanSee: t("storageCard.whoCanSee"),
    web: t("storageCard.web"),
    remoteAi: t("storageCard.remoteAi"),
    yes: t("storageCard.yes"),
    no: t("storageCard.no"),
    needsRemoteAccess: t("storageCard.needsRemoteAccess"),
    selfHostOnly: t("storageCard.selfHostOnly"),
    goodFor: t("storageCard.goodFor"),
  };
}

/** First run (§13.1, §13.2, §13.16): promises → uses → where documents live → (sign in). */
export default function WelcomeScreen() {
  const { t, labels } = useI18n();
  const { prefs, updatePrefs, config, local, publicClient, signIn, session } = useServices();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const storageLabels = useStorageLabels();
  const errorText = useErrorText();
  const [step, setStep] = useState<Step>((params.get("step") as Step | null) ?? "welcome");
  const [uses, setUses] = useState<UseCase[]>(prefs.uses);
  const [where, setWhere] = useState<Where | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [server, setServer] = useState(session?.serverUrl ?? config.apiBaseUrl ?? "");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsConsent = config.edition === "cn" && !prefs.consentAt;

  const finish = async (chosenUses: UseCase[]) => {
    updatePrefs({ uses: chosenUses, onboarded: true });
    if (local) await local.applyUses(chosenUses);
    navigate(paths.home, { replace: true });
  };

  const sendCode = async (e: FormEvent) => {
    e.preventDefault();
    const url = normalizeServerUrl(server);
    if (!url) {
      setError(t("onboard.noServer"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await publicClient(url).call("POST /v1/auth/email/start", { body: { email: email.trim() } });
      setCodeSent(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    const url = normalizeServerUrl(server);
    if (!url) return;
    setBusy(true);
    setError(null);
    try {
      const s = await publicClient(url).call("POST /v1/auth/email/verify", { body: { email: email.trim(), code: code.trim(), deviceName: "Web" } });
      if (url !== config.apiBaseUrl) saveServerUrl(url);
      signIn({ session: s, serverUrl: url });
      updatePrefs({ uses, onboarded: true });
      navigate(paths.home, { replace: true });
    } catch (err) {
      setError(err instanceof ApiRequestError && (err.status === 400 || err.status === 401 || err.code === "validation") ? t("onboard.codeInvalid") : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleUse = (u: UseCase, on: boolean) => setUses((list) => (on ? [...list, u] : list.filter((x) => x !== u)));

  return (
    <main id="main" className="welcome" tabIndex={-1}>
      <div className="welcome__card">
        <div className="welcome__brand">
          <BrandMark size={40} />
        </div>

        {step === "welcome" ? (
          <>
            <h1 className="welcome__title" tabIndex={-1} data-page-title="">
              {t("onboard.title")}
            </h1>
            <ul className="promise-list">
              {(["promise1", "promise2", "promise3"] as const).map((k) => (
                <li key={k}>
                  <Icon name="check" size={20} />
                  <span>{t(`onboard.${k}`)}</span>
                </li>
              ))}
            </ul>
            <div className="welcome__actions">
              <Button variant="primary" onClick={() => setStep("uses")} data-autofocus="">
                {t("onboard.start")}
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
            <div className="chip-row chip-row--large" role="group" aria-label={t("onboard.usesTitle")}>
              {UseCase.options.map((u) => (
                <FilterChip key={u} selected={uses.includes(u)} onChange={(on) => toggleUse(u, on)}>
                  {labels.useCase(u)}
                </FilterChip>
              ))}
            </div>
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
                web="yes"
                remoteAi="no"
                goodFor={t("onboard.browserGood")}
                note={t("onboard.browserNote")}
                selected={where === "browser"}
                onSelect={() => setWhere("browser")}
                labels={storageLabels}
              />
              <StorageOptionCard
                groupName="where"
                value="cloud"
                name={t("onboard.cloud")}
                icon="cloud"
                badge={t("onboard.cloudBadge")}
                visibility={t("onboard.cloudWho")}
                web="yes"
                remoteAi="yes"
                goodFor={t("onboard.cloudGood")}
                selected={where === "cloud"}
                onSelect={() => setWhere("cloud")}
                labels={storageLabels}
              />
              {/* CN: the user's own drive there is Baidu Netdisk, which has no CORS and needs a server
                  proxy — not available on the web yet. */}
              {config.edition === "cn" ? null : (
              <StorageOptionCard
                groupName="where"
                value="drive"
                name={t("onboard.drive")}
                icon="folder"
                visibility={t("onboard.driveWho")}
                web="yes"
                remoteAi="needs_remote_access"
                goodFor={t("onboard.driveGood")}
                note={t("onboard.driveNote")}
                selected={where === "drive"}
                onSelect={() => setWhere("drive")}
                labels={storageLabels}
              />
              )}
              <StorageOptionCard
                groupName="where"
                value="selfhost"
                name={t("onboard.selfHost")}
                icon="server"
                visibility={t("onboard.selfHostWho")}
                web="yes"
                remoteAi="self_host_only"
                goodFor={t("onboard.selfHostGood")}
                selected={where === "selfhost"}
                onSelect={() => setWhere("selfhost")}
                labels={storageLabels}
              />
            </div>
            <details className="welcome__help">
              <summary>{t("onboard.help")}</summary>
              <p>{t("onboard.helpBody")}</p>
            </details>
            <div className="welcome__actions">
              <Button variant="text" onClick={() => void finish(uses)}>
                {t("onboard.later")}
              </Button>
              <Button
                variant="primary"
                disabled={!where}
                onClick={() => {
                  if (where === "browser") void finish(uses);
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
            {!config.apiBaseUrl && where !== "selfhost" ? <Banner tone="info">{t("onboard.noServer")}</Banner> : null}
            {!codeSent ? (
              <form className="form-stack" onSubmit={sendCode}>
                <TextField label={t("onboard.email")} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
                {where === "selfhost" || !config.apiBaseUrl ? (
                  <TextField label={t("onboard.server")} hint={t("onboard.serverHint")} inputMode="url" value={server} onChange={(e) => setServer(e.currentTarget.value)} placeholder="https://" />
                ) : null}
                <Button type="submit" variant="primary" loading={busy} disabled={!email.trim()}>
                  {t("onboard.sendCode")}
                </Button>
              </form>
            ) : (
              <form className="form-stack" onSubmit={verify}>
                <p role="status">{t("onboard.codeSent", { email })}</p>
                <TextField label={t("onboard.code")} inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.currentTarget.value)} />
                <Button type="submit" variant="primary" loading={busy} disabled={!code.trim()}>
                  {t("onboard.verify")}
                </Button>
              </form>
            )}
            {error ? <Banner tone="error">{error}</Banner> : null}
            <div className="welcome__actions">
              <Button variant="text" onClick={() => void finish(uses)}>
                {t("onboard.useBrowser")}
              </Button>
            </div>
          </>
        ) : null}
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
        links={[
          { label: t("onboard.terms"), href: "/legal/terms" },
          { label: t("onboard.privacy"), href: "/legal/privacy" },
        ]}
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
