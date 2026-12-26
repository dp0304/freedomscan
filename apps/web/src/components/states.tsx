import { useCallback, useState, type ReactNode } from "react";
import { Banner, EmptyState, Spinner } from "@freedomscan/ui";
import { useLocation, useNavigate } from "react-router";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { useI18n } from "../i18n/index.tsx";
import { AccountRequiredError, ApiRequestError, errorMessage, isPartMissing, NotAgreedError, NotFoundError } from "../lib/errors.ts";

export function Loading({ label, inline = false }: { label?: string; inline?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={inline ? "loading loading--inline" : "loading"} role="status" aria-live="polite">
      <Spinner size={20} />
      <span>{label ?? t("shell.loading")}</span>
    </div>
  );
}

/** Placeholder cards while documents load (skeletons appear after 150 ms, so fast loads never flash). */
export function DocGridSkeleton({ view = "grid", count = 8 }: { view?: "grid" | "list"; count?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-live="polite" className="skeleton-wrap">
      <span className="fs-visually-hidden">{t("shell.loading")}</span>
      {view === "grid" ? (
        <ul className="doc-grid" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="doc-skeleton">
              <span className="fs-skeleton doc-skeleton__well" />
              <span className="fs-skeleton doc-skeleton__line" />
              <span className="fs-skeleton doc-skeleton__line doc-skeleton__line--short" />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="row-list" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <li key={i} className="row-skeleton">
              <span className="fs-skeleton row-skeleton__thumb" />
              <span className="row-skeleton__text">
                <span className="fs-skeleton doc-skeleton__line" />
                <span className="fs-skeleton doc-skeleton__line doc-skeleton__line--short" />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Shown for account-only features in local mode (§8.20): what it is for, in one sentence, and the way in. */
export function AccountRequired({ feature, art, headingLevel = 2 }: { feature: string; art?: ReactNode; headingLevel?: 2 | 3 }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { config } = useServices();
  return (
    <EmptyState
      illustration="lock"
      art={art}
      title={t("account.required.title", { feature })}
      description={t(config.apiBaseUrl ? "account.required.body" : "account.required.noServer")}
      headingLevel={headingLevel}
      action={{ label: t("account.required.action"), onClick: () => navigate(paths.signIn(pathname + search)), icon: "login" }}
    />
  );
}

export const isGone = (error: unknown): boolean => error instanceof NotFoundError || (error instanceof ApiRequestError && error.status === 404);

/** Nothing went wrong when a document is not there any more: what it is, and where to look. */
export function DocumentGone() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <EmptyState
      illustration="search"
      title={t("err.docGone")}
      description={t("err.docGone.body")}
      headingLevel={1}
      action={{ label: t("nav.allDocuments"), onClick: () => navigate(paths.documents) }}
      secondaryActions={[{ label: t("nav.trash"), icon: "trash", onClick: () => navigate(paths.trash) }]}
    />
  );
}

/** What went wrong, in the reader's language; the sentences a server sends are English. */
export function useErrorText(): (error: unknown) => string {
  const { t, fmt } = useI18n();
  return useCallback(
    (error) => {
      if (error instanceof AccountRequiredError) return t("account.required.title", { feature: error.feature });
      if (error instanceof NotAgreedError) return t("err.notAgreed");
      if (isGone(error)) return t("err.notFound");
      if (isPartMissing(error)) return t("err.partMissing");
      if (!(error instanceof ApiRequestError)) return t("err.generic", { message: errorMessage(error) });
      const about = (key: string): unknown => (error.details as Record<string, unknown> | undefined)?.[key];
      if (error.code === "network") {
        const [host, reason] = [String(about("host")), about("reason")];
        if (reason === "refuses_page") return t("err.refusesPage", { host, page: String(about("page")) });
        return reason === "unreachable" ? t("err.networkAt", { host }) : reason === "needs_https" ? t("err.needsHttps", { host }) : reason === "not_a_server" ? t("err.notAServer", { host }) : t("err.network");
      }
      if (error.status === 401) return t("err.signedOut");
      if (error.status === 429) return t("err.tooMany", { count: Math.max(1, Math.ceil((Number(about("retryAfterSeconds")) || 60) / 60)) });
      // 507: the storage is full. 403: as many links, cards … as the plan has.
      if (error.code === "quota_exceeded") return t(error.status === 507 ? "err.quota" : "err.planLimit");
      if (error.status === 402) return t("err.planLimit");
      if (error.status === 403) return t("err.forbidden");
      if (error.status === 409) return t(about("reason") === "name_taken" ? "err.folderExists" : about("reason") === "folder_in_use" ? "err.folderInUse" : "err.conflict");
      if (error.status === 410) return t("err.gone");
      if (error.status === 413) return about("maxBytes") ? t("err.tooLarge", { size: fmt.bytes(Number(about("maxBytes"))) }) : t("err.tooLargeAny");
      if (about("pdfError") === "encrypted" || about("pdfError") === "wrong_password") return t("err.locked");
      if (about("pdfError") === "invalid_pdf") return t("err.unreadable");
      // A code for signing in, or for proving an address.
      if (about("reason") === "invalid") return t("onboard.codeInvalid");
      if (about("reason") === "expired") return t("onboard.codeExpired");
      if (about("reason") === "too_many") return t("onboard.codeTooMany");
      if (about("reason") === "email") return t("err.email");
      if (about("reason") === "phone") return t("err.phone");
      if (error.status === 415) return t("err.fileType");
      if (about("feature") === "pdf.font") return t("err.font");
      if (error.status === 501) return t("err.notOnServer");
      return t(error.status >= 500 ? "err.server" : "err.refused");
    },
    [t, fmt],
  );
}

/** One place that turns errors into calm UI: account → sign in, everything else → what it was, and try again. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const errorText = useErrorText();
  if (error instanceof AccountRequiredError) return <AccountRequired feature={error.feature} />;
  return (
    <Banner tone="error" title={t("shell.loadFailed")} {...(onRetry ? { action: { label: t("shell.retry"), onClick: onRetry } } : {})}>
      {isPartMissing(error) ? t("err.partMissing.hint") : errorText(error)}
    </Banner>
  );
}

/** For dialogs that do something: they are busy meanwhile, and if it fails they stay open and say why. */
export function useSubmit() {
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (work: () => Promise<void> | void): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}
