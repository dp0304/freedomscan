import type { PublicInboxView, Submission } from "@freedomscan/schema";
import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { closedKindOf, isPortalError, type ClosedKind } from "../api/errors.ts";
import { DEMO_SECRETS } from "../api/demoData.ts";
import { useApp } from "../context.ts";
import { Banner, Button, ProgressBar, TextField } from "../ui/controls.tsx";
import { pageCount, plannedUploads, type ChecklistState, type ChecklistSummary } from "./checklist.ts";
import { runSubmission, SendError, type Checkpoint, type SendProgress } from "./submission.ts";

export interface SentResult {
  submission: Submission;
  copyTo: string | null;
}

export interface SendViewProps {
  token: string;
  view: PublicInboxView;
  state: ChecklistState;
  summary: ChecklistSummary;
  onSent(r: SentResult): void;
  onClosed(kind: ClosedKind): void;
  onBack(): void;
  headingRef?: Ref<HTMLHeadingElement>;
}

type Step = "details" | "code" | "sending" | "failed";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 60;

function normalizePhone(v: string): string {
  return v.replace(/[\s()-]/g, "");
}

/** Review what will be sent, who you are (+ verification code), then send with progress and resume. */
export function SendView({ token, view, state, summary, onSent, onClosed, onBack, headingRef }: SendViewProps) {
  const { api, env, i18n } = useApp();
  const { t } = i18n;
  const owner = view.ownerDisplayName;
  const verify = view.verification;
  const askEmail = verify === "email" || (verify === "none" && env.edition === "intl");
  const askPhone = verify === "phone";

  const [step, setStep] = useState<Step>("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [copy, setCopy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; contact?: string; code?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [codeTo, setCodeTo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [progress, setProgress] = useState<SendProgress | null>(null);
  const checkpoint = useRef<Checkpoint | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  const contactValue = askPhone ? normalizePhone(phone) : email.trim();

  function validateDetails(): boolean {
    const next: typeof errors = {};
    if (!name.trim()) next.name = t("send.errName");
    if (askPhone) {
      const ok = env.edition === "cn" ? /^(\+?86)?1[3-9]\d{9}$/.test(contactValue) : /^\+?\d{6,15}$/.test(contactValue);
      if (!ok) next.contact = env.edition === "cn" ? t("send.errPhone") : t("send.errPhoneIntl");
    } else if (askEmail) {
      const required = verify === "email" || copy;
      if ((required || email.trim()) && !EMAIL.test(email.trim())) next.contact = t("send.errEmail");
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function sendCode() {
    setFormError(null);
    setSendingCode(true);
    try {
      await api.startInboxVerification(token, askPhone ? { phone: contactValue } : { email: contactValue });
      setCodeTo(contactValue);
      setCooldown(RESEND_SECONDS);
      setStep("code");
    } catch (e) {
      const closed = closedKindOf(e);
      if (closed) return onClosed(closed);
      if (isPortalError(e) && e.code === "rate_limited") setFormError(t("send.errTooMany"));
      else if (isPortalError(e) && e.code === "validation") setErrors({ contact: askPhone ? t("send.errPhone") : t("send.errEmail") });
      else setFormError(t("closed.error.body"));
    } finally {
      setSendingCode(false);
    }
  }

  async function send() {
    setFormError(null);
    setStep("sending");
    const files = plannedUploads(state);
    const copyTo = askEmail && copy && EMAIL.test(email.trim()) ? email.trim() : null;
    try {
      const { submission } = await runSubmission(
        api,
        token,
        {
          senderName: name.trim(),
          ...(askEmail && email.trim() ? { email: email.trim() } : {}),
          ...(askPhone ? { phone: contactValue } : {}),
          ...(verify !== "none" ? { verificationCode: code.trim() } : {}),
          ...(copyTo ? { sendCopyTo: copyTo } : {}),
        },
        files,
        {
          checkpoint: checkpoint.current,
          onCheckpoint: (c) => (checkpoint.current = c),
          onProgress: setProgress,
        },
      );
      onSent({ submission, copyTo });
    } catch (e) {
      const err = e instanceof SendError ? e : new SendError("create", e, null);
      checkpoint.current = err.checkpoint;
      const cause = err.cause;
      const closed = closedKindOf(cause);
      if (closed) return onClosed(closed);
      if (isPortalError(cause) && err.stage === "create" && verify !== "none" && ["verification_required", "validation", "forbidden", "unauthorized"].includes(cause.code)) {
        setErrors({ code: t("send.errCodeWrong") });
        setStep("code");
        return;
      }
      if (isPortalError(cause) && cause.code === "rate_limited") setFormError(t("send.errTooMany"));
      else if (isPortalError(cause) && cause.code === "validation" && err.fileKey) {
        const f = files.find((x) => x.key === err.fileKey);
        setFormError(t("send.rejected", { file: f?.file.fileName ?? "", reason: cause.message }));
      } else setFormError(t("send.failed"));
      // Nothing created yet → back to the form (same button sends again); otherwise resume.
      if (!err.checkpoint) setStep(verify === "none" ? "details" : "code");
      else setStep("failed");
    }
  }

  function onSubmitDetails(e: FormEvent) {
    e.preventDefault();
    if (!validateDetails()) return;
    if (verify === "none") void send();
    else void sendCode();
  }

  function onSubmitCode(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setErrors({ code: t("send.errCode") });
      return;
    }
    setErrors({});
    void send();
  }

  const busy = step === "sending";
  const statusText = (() => {
    if (!progress) return t("send.creating");
    if (progress.waitingForNetwork) return t("send.waitingNetwork");
    if (progress.retrying) return t("send.retrying");
    if (progress.phase === "creating") return t("send.creating");
    if (progress.phase === "uploading") return t("send.uploading", { current: progress.current, total: progress.total });
    return t("send.finishing");
  })();

  const notIncluded = state.items.filter((i) => state.byId[i.id]?.status !== "ready");

  return (
    <section aria-labelledby="send-title">
      <Button variant="text" icon="arrow_back" className="back-link" onClick={onBack} disabled={busy}>
        {t("common.back")}
      </Button>
      <header className="intro">
        <h1 id="send-title" className="title" tabIndex={-1} ref={headingRef}>
          {t("send.title")}
        </h1>
        <p className="intro-meta">{t("send.to", { owner })}</p>
      </header>

      <div className="card">
        <h2 className="card-title">{t("send.included")}</h2>
        <ul className="plain-list">
          {summary.ready.map((it) => (
            <li key={it.id}>{t("send.itemLine", { item: it.name, pages: t("item.pages", { count: pageCount(state.byId[it.id]) }) })}</li>
          ))}
        </ul>
        {notIncluded.length > 0 ? (
          <>
            <h2 className="card-title muted">{t("send.notIncluded")}</h2>
            <ul className="plain-list muted">
              {notIncluded.map((it) => (
                <li key={it.id}>{it.name}</li>
              ))}
            </ul>
          </>
        ) : null}
      </div>

      {step === "details" ? (
        <form className="form" onSubmit={onSubmitDetails} noValidate>
          <TextField
            label={t("send.name")}
            help={t("send.nameHelp", { owner })}
            error={errors.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            required
          />
          {askPhone ? (
            <TextField
              label={t("send.phone")}
              help={t("send.phoneHelpVerify")}
              error={errors.contact}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
            />
          ) : null}
          {askEmail ? (
            <TextField
              label={t("send.email")}
              help={verify === "email" ? t("send.emailHelpVerify") : t("send.emailHelpOptional")}
              error={errors.contact}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              inputMode="email"
              autoComplete="email"
              required={verify === "email"}
            />
          ) : null}
          {askEmail ? (
            <label className="check">
              <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
              <span>{t("send.copy")}</span>
            </label>
          ) : null}
          {formError ? <Banner tone="error">{formError}</Banner> : null}
          <Button type="submit" block loading={sendingCode}>
            {verify === "none" ? t("send.send") : t("send.sendCode")}
          </Button>
        </form>
      ) : null}

      {step === "code" ? (
        <form className="form" onSubmit={onSubmitCode} noValidate>
          <p className="lead">
            {askPhone ? t("send.codeSentPhone", { phone: codeTo ?? "" }) : t("send.codeSentEmail", { email: codeTo ?? "" })}{" "}
            <Button
              variant="text"
              onClick={() => {
                setStep("details");
                setCode("");
                setErrors({});
              }}
            >
              {t("send.change")}
            </Button>
          </p>
          <TextField
            ref={codeRef}
            label={t("send.code")}
            error={errors.code}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            help={env.demo ? t("common.demoHint", { value: DEMO_SECRETS.code }) : undefined}
          />
          {askEmail ? (
            <label className="check">
              <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
              <span>{t("send.copy")}</span>
            </label>
          ) : null}
          {formError ? <Banner tone="error">{formError}</Banner> : null}
          <Button type="submit" block>
            {t("send.verifyAndSend")}
          </Button>
          <Button variant="text" block disabled={cooldown > 0 || sendingCode} onClick={() => void sendCode()}>
            {cooldown > 0 ? t("send.resendIn", { seconds: cooldown }) : t("send.resend")}
          </Button>
        </form>
      ) : null}

      {step === "sending" ? (
        <div className="card sending" aria-live="polite">
          <ProgressBar value={progress?.fraction ?? 0} label={statusText} />
          <p className="status-line">{statusText}</p>
          <p className="muted small">{t("send.keepOpen")}</p>
        </div>
      ) : null}

      {step === "failed" ? (
        <div className="form">
          {formError ? <Banner tone="error">{formError}</Banner> : null}
          <Button block icon="retake" onClick={() => void send()}>
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
