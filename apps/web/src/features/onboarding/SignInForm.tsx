import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Banner, Button, TextField } from "@freedomscan/ui";
import { askServer, type ServerInfo } from "../../api/server.ts";
import { useServerInfo } from "../../api/useServerInfo.ts";
import { normalizeServerUrl, saveServerUrl } from "../../app/config.ts";
import type { StoredSession } from "../../app/prefs.ts";
import { useServices } from "../../app/services.tsx";
import { LegalLinks } from "../../components/LegalLinks.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { browserName } from "../../lib/device.ts";

/**
 * Signing in with a code that is sent to an e-mail address or a phone number. The address of the server is asked for
 * when this copy has none. With `again`, somebody was signed in there before: only the code is missing.
 */
export function SignInForm({ again, serverField = false, onSignedIn, children }: { again?: { serverUrl: string; target: string }; serverField?: boolean; onSignedIn: (stored: StoredSession) => void; /** More buttons below. */ children?: ReactNode }) {
  const { t, locale } = useI18n();
  const { config, publicClient } = useServices();
  const errorText = useErrorText();
  const [server, setServer] = useState(again?.serverUrl ?? config.apiBaseUrl ?? "");
  const [target, setTarget] = useState(again?.target ?? "");
  const [asked, setAsked] = useState<ServerInfo | null>(null);
  const [code, setCode] = useState("");
  /** Where the code went, and how often. */
  const [sent, setSent] = useState<{ url: string; target: string; times: number } | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const codeField = useRef<HTMLDivElement>(null);
  const [ownServer, setOwnServer] = useState(false);
  const askAddress = serverField || ownServer || !config.apiBaseUrl;

  // What a server that is known already asks for: an e-mail address, a phone number, or either.
  const told = useServerInfo(again || askAddress ? null : config.apiBaseUrl);
  const info = asked ?? told;
  const byMail = info ? info.loginMethods.includes("email_link") : config.edition !== "cn";
  const byPhone = info ? info.loginMethods.includes("phone_sms") : config.edition === "cn";

  useEffect(() => {
    if (sent) codeField.current?.querySelector("input")?.focus();
  }, [sent]);

  const attempt = async (what: "send" | "verify", work: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const send = () =>
    attempt("send", async () => {
      const url = normalizeServerUrl(server);
      if (!url) return setError(t("onboard.serverMissing"));
      const client = publicClient(url);
      const now = await askServer(client);
      setAsked(now);
      const to = target.trim();
      const mail = to.includes("@");
      if (!mail && !now.loginMethods.includes("phone_sms")) return setError(t("err.email"));
      if (mail && !now.loginMethods.includes("email_link")) return setError(t("onboard.phoneOnly"));
      if (mail) await client.call("POST /v1/auth/email/start", { body: { email: to, locale } });
      else await client.call("POST /v1/auth/sms/start", { body: { phone: to, locale } });
      setCode("");
      setSent((s) => ({ url, target: to, times: s?.target === to ? s.times + 1 : 1 }));
    });

  const verify = () =>
    attempt("verify", async () => {
      const { url, target: to } = sent!;
      const client = publicClient(url);
      const who = { code: code.replace(/\s/g, ""), deviceName: browserName(), platform: "web" as const };
      const session = to.includes("@") ? await client.call("POST /v1/auth/email/verify", { body: { email: to, ...who } }) : await client.call("POST /v1/auth/sms/verify", { body: { phone: to, ...who } });
      if (!again && url !== config.apiBaseUrl) saveServerUrl(url);
      onSignedIn({ session, serverUrl: url });
    });

  const submit = (work: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void work();
  };
  const inLog = sent && info?.codesInLog?.includes(sent.target.includes("@") ? "email_link" : "phone_sms");

  return (
    <>
      {!sent ? (
        <form className="form-stack" onSubmit={submit(send)} noValidate>
          {askAddress && !again ? (
            <TextField label={t("onboard.server")} hint={t("onboard.serverHint")} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} autoComplete="url" required value={server} onChange={(e) => setServer(e.currentTarget.value)} placeholder="docs.example.com" />
          ) : null}
          {again ? (
            <p>{t("onboard.againHint", { target: again.target })}</p>
          ) : (
            <TextField
              label={t(byMail && byPhone ? "onboard.emailOrPhone" : byPhone ? "onboard.phone" : "onboard.email")}
              type={byMail && byPhone ? "text" : byPhone ? "tel" : "email"}
              autoComplete={byMail ? "email" : "tel"}
              autoCapitalize="none"
              required
              value={target}
              onChange={(e) => setTarget(e.currentTarget.value)}
            />
          )}
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button type="submit" variant="primary" loading={busy === "send"} disabled={!target.trim() || (askAddress && !again && !server.trim())} data-autofocus={again ? "" : undefined}>
            {t("onboard.sendCode")}
          </Button>
          {askAddress || again ? null : (
            <div className="signin-more">
              <Button variant="text" size="sm" icon="server" onClick={() => setOwnServer(true)}>
                {t("onboard.ownServer")}
              </Button>
            </div>
          )}
        </form>
      ) : (
        <form className="form-stack" onSubmit={submit(verify)} noValidate>
          <p role="status">{t(inLog ? "onboard.codeInLog" : sent.times > 1 ? "onboard.codeSentAgain" : "onboard.codeSent", { email: sent.target })}</p>
          <div ref={codeField}>
            <TextField label={t("onboard.code")} inputMode="numeric" autoComplete="one-time-code" maxLength={12} required value={code} onChange={(e) => setCode(e.currentTarget.value)} />
          </div>
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button type="submit" variant="primary" loading={busy === "verify"} disabled={!code.trim() || busy === "send"}>
            {t("onboard.verify")}
          </Button>
          <div className="signin-more">
            <Button variant="text" size="sm" loading={busy === "send"} disabled={busy === "verify"} onClick={() => void send()}>
              {t("onboard.sendAgain")}
            </Button>
            {again ? null : (
              <Button
                variant="text"
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  setSent(null);
                  setError(null);
                }}
              >
                {t("onboard.otherAddress")}
              </Button>
            )}
          </div>
        </form>
      )}
      {again ? null : <LegalLinks info={info} />}
      {children}
    </>
  );
}
