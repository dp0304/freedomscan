import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { LIMITS, PLAN_LIMITS, SHARE_LINK_DEFAULT_DAYS, type DocumentDetail, type ShareLink } from "@freedomscan/schema";
import { Banner, Button, Checkbox, Dialog, ListRow, SelectField, TextField } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount, useServices } from "../../app/services.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { safeFileName } from "../../lib/download.ts";
import { LinkField, NameNote } from "./shared.tsx";

interface Props {
  doc: DocumentDetail;
  /** The document as a PDF, once it has come. */
  file: Uint8Array | null | undefined;
  onDownload: () => void;
  open: boolean;
  onClose: () => void;
}

/** A link lives on a server, so it takes an account. The file itself can go out without one. */
export function ShareDialog(props: Props) {
  return useAccount() ? <LinkDialog {...props} /> : <FileDialog {...props} />;
}

/** Without an account: through another app on this device, as a file, and what a link would take. */
function FileDialog({ doc, file, onDownload, open, onClose }: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { error, submit } = useSubmit();
  // Asked before it is offered: many browsers on a computer have nobody to hand a file to.
  const packed = useMemo(() => {
    if (!file) return null;
    const files = [new File([file as BlobPart], safeFileName(doc.title), { type: "application/pdf" })];
    return navigator.canShare?.({ files }) ? files : null;
  }, [file, doc.title]);
  const send = () =>
    submit(async () => {
      try {
        await navigator.share({ files: packed!, title: doc.title });
        onClose();
      } catch (e) {
        // Closing the list of apps is no failure.
        if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
      }
    });
  return (
    <Dialog open={open} onClose={onClose} title={t("act.share")} description={doc.title} closeLabel={t("shell.close")} size="md">
      <ul className="row-list row-list--card">
        {packed ? (
          <li>
            <ListRow leadingIcon="share" title={t("doc.send")} meta={t("doc.send.hint")} onOpen={() => void send()} />
          </li>
        ) : null}
        <li>
          <ListRow
            leadingIcon="download"
            title={t("doc.save")}
            meta={t("doc.save.hint")}
            onOpen={() => {
              onDownload();
              onClose();
            }}
          />
        </li>
        {doc.sensitivity === "sensitive" ? (
          <li>
            <ListRow leadingIcon="redact" title={t("doc.redactFirst")} meta={t("doc.redactFirst.hint")} onOpen={() => navigate(paths.tool("redact", doc.id))} />
          </li>
        ) : null}
        <li>
          <ListRow leadingIcon="link" title={t("doc.share.title")} meta={t("doc.share.needsAccount")} onOpen={() => navigate(paths.signIn(pathname + search))} />
        </li>
      </ul>
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}

/** Share link (§8.12). Sensitive documents get a "redact first?" step (§13.17). */
function LinkDialog({ doc, open, onClose }: Props) {
  const { t, fmt, labels } = useI18n();
  const account = useAccount();
  const { me, account: person } = useServices();
  const navigate = useNavigate();
  const { busy, error, submit } = useSubmit();
  const [confirmedSensitive, setConfirmedSensitive] = useState(doc.sensitivity !== "sensitive");
  const [days, setDays] = useState(String(SHARE_LINK_DEFAULT_DAYS));
  const [password, setPassword] = useState("");
  const [allowDownload, setAllowDownload] = useState(true);
  const [watermark, setWatermark] = useState("");
  const [verifyEmail, setVerifyEmail] = useState(false);
  const [link, setLink] = useState<ShareLink | null>(null);
  const longest = PLAN_LIMITS[person?.plan ?? "free"].shareLinkMaxDays ?? 365;
  const short = password.length > 0 && password.length < LIMITS.sharePassword.min;

  const create = () =>
    submit(async () => {
      if (!account || short) return;
      setLink(
        await account.api.call("POST /v1/share-links", {
          body: {
            documentIds: [doc.id],
            expiresInDays: Number(days),
            allowDownload,
            ...(password ? { password } : {}),
            ...(watermark.trim() ? { watermarkText: watermark.trim() } : {}),
            requireEmailVerification: verifyEmail,
          },
        }),
      );
    });

  return (
    <Dialog open={open} onClose={onClose} title={t("doc.share.title")} description={doc.title} closeLabel={t("shell.close")} size="md">
      {!confirmedSensitive ? (
        <div className="form-stack">
          <Banner tone="warning" title={t("doc.sensitiveShareTitle")}>
            {`${labels.docType(doc.type)} · ${t("doc.sensitiveShareBody")}`}
          </Banner>
          <div className="form-actions">
            <Button variant="secondary" onClick={() => setConfirmedSensitive(true)}>
              {t("doc.shareAnyway")}
            </Button>
            <Button variant="primary" icon="redact" onClick={() => navigate(paths.tool("redact", doc.id))}>
              {t("doc.redactFirst")}
            </Button>
          </div>
        </div>
      ) : link ? (
        <div className="form-stack">
          <Banner tone="success">{t("doc.share.created", { date: fmt.date(link.expiresAt) })}</Banner>
          <LinkField url={link.url} text={link.extractionCode ? `${link.url}\n${t("doc.share.extractionCode", { code: link.extractionCode })}` : link.url}>
            {link.extractionCode ? <p>{t("doc.share.extractionCode", { code: link.extractionCode })}</p> : null}
          </LinkField>
          {link.hasPassword ? <p className="field-note">{t("doc.share.tellPassword")}</p> : null}
          <p className="field-note">
            {t("doc.share.stopHint")} <Link className="text-link" to={paths.links}>{t("links.title")}</Link>
          </p>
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
            options={[1, 7, 14, 30, 90].filter((d) => d <= longest).map((d) => ({ value: String(d), label: t("doc.share.days", { count: d }) }))}
          />
          <TextField
            label={t("doc.share.password")}
            hint={short ? undefined : t("doc.share.passwordHint", { count: LIMITS.sharePassword.min })}
            error={short ? t("doc.share.passwordHint", { count: LIMITS.sharePassword.min }) : undefined}
            type="password"
            reveal={{ show: t("act.showPassword"), hide: t("act.hidePassword") }}
            autoComplete="new-password"
            maxLength={LIMITS.sharePassword.max}
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
          />
          <TextField
            label={t("doc.share.watermark")}
            hint={t("doc.share.watermarkHint", { date: isoDate(new Date()) })}
            maxLength={LIMITS.shareNote}
            value={watermark}
            onChange={(e) => setWatermark(e.currentTarget.value)}
          />
          <Checkbox label={t("doc.share.allowDownload")} checked={allowDownload} onChange={setAllowDownload} />
          {/* The code for it goes by mail: from a server that sends none, nobody could ever open the link. */}
          {me?.sendsMail === false ? null : <Checkbox label={t("doc.share.verifyEmail")} checked={verifyEmail} onChange={setVerifyEmail} />}
          <NameNote text="doc.share.yourName" />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <div className="form-actions">
            <Button type="submit" variant="primary" loading={busy} disabled={short}>
              {t("doc.share.create")}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
