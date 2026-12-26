import type { ReactNode } from "react";
import { Link } from "react-router";
import { Banner, Button, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { copyText } from "../../lib/copy.ts";

/** An address that only this computer itself can open. */
export const onlyHere = (url: string): boolean => /^(localhost|127\.|\[?::1)/.test(new URL(url).hostname);

/** Whoever opens the link sees the name of the account: said before the link is made. */
export function NameNote({ text }: { text: "doc.share.yourName" | "links.inbox.yourName" }) {
  const { t } = useI18n();
  const { account } = useServices();
  return (
    <p className="field-note">
      {t(text, { name: account?.displayName ?? "" })} <Link className="text-link" to={paths.settings("account")}>{t("doc.share.changeName")}</Link>
    </p>
  );
}

/** The link to give away. It can also be marked, where a page may not copy. */
export function LinkField({ url, text = url, children }: { url: string; text?: string; children?: ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  return (
    <>
      <TextField label={t("links.link")} value={url} readOnly onFocus={(e) => e.currentTarget.select()} />
      {children}
      {onlyHere(url) ? <Banner tone="warning">{t("links.portalLocal")}</Banner> : null}
      <Button
        variant="primary"
        icon="copy"
        onClick={() => {
          void copyText(text).then(() => toast.show({ message: t("act.copied"), tone: "success" }), () => undefined);
        }}
      >
        {t("links.copy")}
      </Button>
    </>
  );
}
