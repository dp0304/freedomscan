import { useState } from "react";
import { useNavigate } from "react-router";
import { SHARE_LINK_DEFAULT_DAYS, type AiAnswer, type AiEstimate, type DocumentDetail, type ShareLink } from "@freedomscan/schema";
import { AiAnswerCard, Banner, Button, Checkbox, Dialog, SelectField, TextAreaField, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount } from "../../app/services.tsx";
import { AccountRequired, useErrorText } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";

/** "Ask this document" (§8.17): estimate first, explicit consent for sensitive documents. */
export function AskDialog({ doc, open, onClose, onCitation }: { doc: DocumentDetail; open: boolean; onClose: () => void; onCitation: (page: number) => void }) {
  const { t, locale } = useI18n();
  const account = useAccount();
  const errorText = useErrorText();
  const [question, setQuestion] = useState("");
  const [estimate, setEstimate] = useState<AiEstimate | null>(null);
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scope = { kind: "document" as const, id: doc.id };
  const ask = async (consentSensitive = false) => {
    if (!account || !question.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (!estimate) {
        const est = await account.api.call("POST /v1/ai/estimate", { body: { task: "ask", scope } });
        setEstimate(est);
        if (est.needsSensitiveConsent && !consentSensitive) return;
      }
      setAnswer(await account.api.call("POST /v1/ai/ask", { body: { scope, question: question.trim(), consentSensitive, locale } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("doc.ask")} description={doc.title} closeLabel={t("shell.close")} size="md">
      {!account ? (
        <>
          <p>{t("doc.askLocalOnly")}</p>
          <AccountRequired feature={t("doc.ask")} headingLevel={3} />
        </>
      ) : (
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <TextAreaField label={t("doc.askLabel")} placeholder={t("doc.askPlaceholder")} value={question} rows={2} onChange={(e) => setQuestion(e.currentTarget.value)} data-autofocus="" />
          {estimate ? (
            <p className="field-note">
              {t("doc.askEstimate", { count: estimate.pages, remaining: estimate.remainingThisMonth !== null ? t("doc.askRemaining", { count: estimate.remainingThisMonth }) : "" })}
            </p>
          ) : null}
          {estimate?.needsSensitiveConsent && !answer ? (
            <Banner tone="warning" title={t("doc.askSensitive")} action={{ label: t("doc.askSensitiveYes"), onClick: () => void ask(true) }} />
          ) : null}
          <div className="form-actions">
            <Button type="submit" variant="primary" loading={busy} disabled={!question.trim()}>
              {t("doc.askSubmit")}
            </Button>
          </div>
          {error ? <Banner tone="error">{error}</Banner> : null}
          {answer ? <AiAnswerCard answer={answer} onCitation={(c) => onCitation(c.page)} /> : null}
        </form>
      )}
    </Dialog>
  );
}

/** Share link (§8.12). Sensitive documents get a "redact first?" step (§13.17). */
export function ShareDialog({ doc, open, onClose }: { doc: DocumentDetail; open: boolean; onClose: () => void }) {
  const { t, fmt, labels } = useI18n();
  const account = useAccount();
  const navigate = useNavigate();
  const toast = useToast();
  const errorText = useErrorText();
  const [confirmedSensitive, setConfirmedSensitive] = useState(doc.sensitivity !== "sensitive");
  const [days, setDays] = useState(String(SHARE_LINK_DEFAULT_DAYS));
  const [password, setPassword] = useState("");
  const [allowDownload, setAllowDownload] = useState(true);
  const [watermark, setWatermark] = useState("");
  const [verifyEmail, setVerifyEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<ShareLink | null>(null);

  const create = async () => {
    if (!account) return;
    setBusy(true);
    try {
      const res = await account.api.call("POST /v1/share-links", {
        body: {
          documentIds: [doc.id],
          expiresInDays: Number(days),
          allowDownload,
          ...(password ? { password } : {}),
          ...(watermark.trim() ? { watermarkText: watermark.trim() } : {}),
          requireEmailVerification: verifyEmail,
        },
      });
      setLink(res);
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("doc.share.title")} description={doc.title} closeLabel={t("shell.close")} size="md">
      {!account ? (
        <AccountRequired feature={t("doc.share.title")} headingLevel={3} />
      ) : !confirmedSensitive ? (
        <div className="form-stack">
          <Banner tone="warning" title={t("doc.sensitiveShareTitle")}>
            {`${labels.docType(doc.type)} · ${t("doc.sensitiveShareBody")}`}
          </Banner>
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setConfirmedSensitive(true)}>
              {t("doc.shareAnyway")}
            </Button>
            <Button variant="primary" icon="redact" onClick={() => navigate(`${paths.tool("redact")}?doc=${encodeURIComponent(doc.id)}`)}>
              {t("doc.redactFirst")}
            </Button>
          </div>
        </div>
      ) : link ? (
        <div className="form-stack">
          <Banner tone="success">{t("doc.share.created", { date: fmt.date(link.expiresAt) })}</Banner>
          <TextField label={t("doc.share.title")} value={link.url} readOnly onFocus={(e) => e.currentTarget.select()} />
          {link.extractionCode ? <p>{t("doc.share.extractionCode", { code: link.extractionCode })}</p> : null}
          <Button
            variant="primary"
            icon="copy"
            onClick={() => {
              void navigator.clipboard?.writeText(link.url);
              toast.show({ message: t("act.copied") });
            }}
          >
            {t("doc.share.copyLink")}
          </Button>
        </div>
      ) : (
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <SelectField
            label={t("doc.share.expiry")}
            value={days}
            onChange={(e) => setDays(e.currentTarget.value)}
            options={[1, 7, 14, 30].map((d) => ({ value: String(d), label: t("doc.share.days", { count: d }) }))}
          />
          <TextField label={t("doc.share.password")} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
          <TextField
            label={t("doc.share.watermark")}
            hint={t("doc.share.watermarkHint", { date: isoDate(new Date()) })}
            value={watermark}
            onChange={(e) => setWatermark(e.currentTarget.value)}
          />
          <Checkbox label={t("doc.share.allowDownload")} checked={allowDownload} onChange={setAllowDownload} />
          <Checkbox label={t("doc.share.verifyEmail")} checked={verifyEmail} onChange={setVerifyEmail} />
          <div className="form-actions">
            <Button type="submit" variant="primary" loading={busy}>
              {t("doc.share.create")}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function RenameDialog({ open, title, onClose, onRename }: { open: boolean; title: string; onClose: () => void; onRename: (title: string) => Promise<void> }) {
  const { t } = useI18n();
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!value.trim()) return;
    setBusy(true);
    try {
      await onRename(value.trim());
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("docs.renameTitle")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={() => void submit()}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField label={t("docs.title.label")} value={value} onChange={(e) => setValue(e.currentTarget.value)} data-autofocus="" />
      </form>
    </Dialog>
  );
}
