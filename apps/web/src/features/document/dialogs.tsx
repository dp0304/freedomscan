import { useState } from "react";
import { LIMITS, type AiAnswer, type AiEstimate, type DocumentDetail } from "@freedomscan/schema";
import { AiAnswerCard, Banner, Button, Dialog, TextAreaField, TextField } from "@freedomscan/ui";
import { useAccount } from "../../app/services.tsx";
import { EmptyScene } from "../../components/Art.tsx";
import { AccountRequired, useErrorText, useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";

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
        <AccountRequired feature={t("doc.ask")} art={<EmptyScene name="ai" hue="violet" />} headingLevel={3} />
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

export function RenameDialog({ open, title, onClose, onRename }: { open: boolean; title: string; onClose: () => void; onRename: (title: string) => Promise<void> }) {
  const { t } = useI18n();
  const [value, setValue] = useState(title);
  const { busy, error, submit } = useSubmit();
  const rename = () => (value.trim() ? void submit(() => onRename(value.trim())) : undefined);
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
          <Button variant="primary" loading={busy} disabled={!value.trim()} onClick={rename}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}
      >
        <TextField label={t("docs.title.label")} maxLength={LIMITS.title} value={value} onChange={(e) => setValue(e.currentTarget.value)} data-autofocus="" />
        {error ? <Banner tone="error">{error}</Banner> : null}
      </form>
    </Dialog>
  );
}
