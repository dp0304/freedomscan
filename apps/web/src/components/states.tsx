import { Banner, EmptyState, Spinner } from "@freedomscan/ui";
import { useNavigate } from "react-router";
import { paths } from "../app/paths.ts";
import { useServices } from "../app/services.tsx";
import { useI18n } from "../i18n/index.tsx";
import { AccountRequiredError, ApiRequestError, errorMessage, isNotImplemented, NotFoundError } from "../lib/errors.ts";

export function Loading({ label, inline = false }: { label?: string; inline?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={inline ? "loading loading--inline" : "loading"} role="status" aria-live="polite">
      <Spinner size={20} />
      <span>{label ?? t("shell.loading")}</span>
    </div>
  );
}

/** Calm "coming soon" — used whenever a library function is still a stub (never a crash). */
export function ComingSoon({ feature, headingLevel = 2, onBack }: { feature: string; headingLevel?: 2 | 3; onBack?: () => void }) {
  const { t } = useI18n();
  return (
    <EmptyState
      illustration="tool"
      title={t("soon.title")}
      description={t("soon.body", { feature })}
      headingLevel={headingLevel}
      {...(onBack ? { action: { label: t("shell.back"), onClick: onBack, icon: "arrowLeft" as const } } : {})}
    />
  );
}

/** Shown for account-only features in local mode (§8.20). */
export function AccountRequired({ feature, headingLevel = 2 }: { feature: string; headingLevel?: 2 | 3 }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { config } = useServices();
  return (
    <EmptyState
      illustration="lock"
      title={t("account.required.title")}
      description={
        <>
          <span>{t("account.required.body", { feature })}</span>
          {!config.apiBaseUrl ? <span className="block-hint">{t("account.required.noServer")}</span> : null}
        </>
      }
      headingLevel={headingLevel}
      action={{ label: t("account.required.action"), onClick: () => navigate(`${paths.welcome}?step=signin`), icon: "login" }}
    />
  );
}

/**
 * One place that turns errors into calm UI: stubs → coming soon, account → sign in,
 * network → retry, not found → explanation.
 */
export function ErrorState({ error, onRetry, feature }: { error: unknown; onRetry?: () => void; feature?: string }) {
  const { t } = useI18n();
  if (isNotImplemented(error)) return <ComingSoon feature={feature ?? t("app.name")} />;
  if (error instanceof AccountRequiredError) return <AccountRequired feature={error.feature} />;
  let message: string;
  if (error instanceof NotFoundError || (error instanceof ApiRequestError && error.status === 404)) message = t("err.notFound");
  else if (error instanceof ApiRequestError && error.code === "network") message = t("err.network");
  else if (error instanceof ApiRequestError && error.status === 401) message = t("err.signedOut");
  else if (error instanceof ApiRequestError && error.code === "quota_exceeded") message = t("err.quota");
  else message = t("err.generic", { message: errorMessage(error) });
  return (
    <Banner tone="error" title={t("shell.loadFailed")} {...(onRetry ? { action: { label: t("shell.retry"), onClick: onRetry } } : {})}>
      {message}
    </Banner>
  );
}

/** Short human message for toasts. */
export function useErrorText() {
  const { t } = useI18n();
  return (error: unknown, feature?: string): string => {
    if (isNotImplemented(error)) return t("soon.body", { feature: feature ?? t("app.name") });
    if (error instanceof AccountRequiredError) return t("account.required.body", { feature: error.feature });
    if (error instanceof NotFoundError) return t("err.notFound");
    if (error instanceof ApiRequestError && error.code === "network") return t("err.network");
    if (error instanceof ApiRequestError && error.code === "quota_exceeded") return t("err.quota");
    return t("err.generic", { message: errorMessage(error) });
  };
}
