import type { PublicShareView } from "@freedomscan/schema";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DEMO_SECRETS } from "../api/demoData.ts";
import { closedKindOf, isPortalError, type ClosedKind } from "../api/errors.ts";
import type { ShareUnlockBody } from "../api/types.ts";
import { useApp } from "../context.ts";
import { Button, TextField } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[A-Za-z0-9]{4}$/;

export interface LockScreenProps {
  token: string;
  view: PublicShareView;
  onUnlocked(view: PublicShareView): void;
  onClosed(kind: ClosedKind): void;
  /** Extraction code from the link (`?pwd=` / `?code=`), tried once automatically. */
  initialCode?: string | null;
}

/** Password / CN 4-character extraction code / email code gates (§8.11, §9.5). */
export function LockScreen({ token, view, onUnlocked, onClosed, initialCode }: LockScreenProps) {
  const { api, env, i18n } = useApp();
  const { t } = i18n;
  const owner = view.ownerDisplayName;
  const kind = view.lockKind ?? "password";
  const [value, setValue] = useState(kind === "extraction_code" && initialCode && CODE.test(initialCode) ? initialCode.toUpperCase() : "");
  const [email, setEmail] = useState("");
  const [emailSentTo, setEmailSentTo] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoTried = useRef(false);

  const wrongText = kind === "password" ? t("share.lock.password.wrong") : kind === "extraction_code" ? t("share.lock.code.wrong") : t("share.lock.email.wrong");

  async function unlock(body: ShareUnlockBody, opts: { expectCodeStep?: boolean } = {}) {
    setBusy(true);
    setError(null);
    try {
      const next = await api.unlockShare(token, body);
      if (!next.locked) return onUnlocked(next);
      if (opts.expectCodeStep) {
        setEmailSentTo(body.email ?? null);
        setValue("");
        return;
      }
      setError(wrongText);
    } catch (e) {
      const closed = closedKindOf(e);
      if (closed) return onClosed(closed);
      if (isPortalError(e) && e.code === "rate_limited") setError(t("share.lock.tooMany"));
      else if (isPortalError(e) && ["password_required", "verification_required", "forbidden", "unauthorized", "validation"].includes(e.code)) setError(wrongText);
      else setError(t("closed.error.body"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (kind === "extraction_code" && !autoTried.current && CODE.test(value)) {
      autoTried.current = true;
      void unlock({ extractionCode: value });
    }
    // Only for the code that came with the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (kind === "password") {
      if (!value) return setError(wrongText);
      void unlock({ password: value });
    } else if (kind === "extraction_code") {
      if (!CODE.test(value)) return setError(t("share.lock.code.invalid"));
      void unlock({ extractionCode: value });
    } else if (!emailSentTo) {
      if (!EMAIL.test(email.trim())) return setError(t("send.errEmail"));
      void unlock({ email: email.trim() }, { expectCodeStep: true });
    } else {
      if (!/^\d{6}$/.test(value)) return setError(t("send.errCode"));
      void unlock({ email: emailSentTo, emailCode: value });
    }
  }

  const title = kind === "password" ? t("share.lock.password.title") : kind === "extraction_code" ? t("share.lock.code.title") : t("share.lock.email.title");
  const body =
    kind === "password"
      ? t("share.lock.password.body", { owner })
      : kind === "extraction_code"
        ? t("share.lock.code.body", { owner })
        : t("share.lock.email.body", { owner });
  const demoValue = kind === "password" ? DEMO_SECRETS.password : kind === "extraction_code" ? DEMO_SECRETS.extractionCode : emailSentTo ? DEMO_SECRETS.code : null;

  return (
    <section className="lock" aria-labelledby="lock-title">
      <Icon name="lock" size={48} className="lock-icon" />
      <h1 id="lock-title" className="title">
        {title}
      </h1>
      <p className="lock-doc">
        <Icon name="document" size={20} />
        <span>{view.title}</span>
      </p>
      <p className="lead">{t("share.sharedBy", { owner })}</p>
      <p>{body}</p>
      <form className="form" onSubmit={onSubmit} noValidate>
        {kind === "password" ? (
          <TextField
            label={t("share.lock.password.label")}
            type={show ? "text" : "password"}
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error}
            help={env.demo && demoValue ? t("common.demoHint", { value: demoValue }) : undefined}
            trailing={
              <button type="button" className="icon-btn field-trailing" aria-pressed={show} aria-label={t("share.lock.password.show")} onClick={() => setShow((s) => !s)}>
                <Icon name="visibility" />
              </button>
            }
          />
        ) : null}
        {kind === "extraction_code" ? (
          <TextField
            label={t("share.lock.code.label")}
            className="field-code"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={4}
            error={error}
            help={env.demo && demoValue ? t("common.demoHint", { value: demoValue }) : undefined}
          />
        ) : null}
        {kind === "email" && !emailSentTo ? (
          <TextField
            label={t("share.lock.email.label")}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
          />
        ) : null}
        {kind === "email" && emailSentTo ? (
          <>
            <p className="muted">{t("share.lock.email.sent", { email: emailSentTo })}</p>
            <TextField
              label={t("share.lock.email.code")}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 6))}
              error={error}
              help={env.demo && demoValue ? t("common.demoHint", { value: demoValue }) : undefined}
            />
          </>
        ) : null}
        <Button type="submit" block loading={busy}>
          {kind === "email" && !emailSentTo ? t("share.lock.email.send") : t("share.lock.open")}
        </Button>
        {kind === "email" && emailSentTo ? (
          <Button variant="text" block onClick={() => void unlock({ email: emailSentTo }, { expectCodeStep: true })} disabled={busy}>
            {t("send.resend")}
          </Button>
        ) : null}
      </form>
      <p className="muted small">{t("share.until", { date: i18n.formatDate(view.expiresAt, "medium") })}</p>
    </section>
  );
}
