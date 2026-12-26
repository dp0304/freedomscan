import { useState } from "react";
import { Link } from "react-router";
import { PLAN_LIMITS, type PlanId } from "@freedomscan/schema";
import { Dialog, PlanCard, PlanGrid, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useAccount, useServices } from "../../app/services.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { webPage } from "../../lib/web-page.ts";

export function PlansSection() {
  const { t, labels, fmt } = useI18n();
  const { config, account: who, me, refreshMe } = useServices();
  const account = useAccount();
  const toast = useToast();
  const errorText = useErrorText();
  const prices = useData(async () => (account ? account.api.call("GET /v1/plans") : null), [account?.api]);
  const [cancelInfo, setCancelInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const current: PlanId = who?.plan ?? "free";
  const price = (plan: PlanId) => prices.data?.find((p) => p.plan === plan);
  const money = (minor: number | null | undefined, currency: string) => (minor == null ? null : fmt.money(minor / 100, currency));
  const features = (plan: PlanId) => {
    const l = PLAN_LIMITS[plan];
    const out: string[] = [];
    if (l.storageBytes) out.push(t("settings.plans.storage", { size: fmt.bytes(l.storageBytes) }));
    if (l.aiPagesPerMonth) out.push(t("settings.plans.ai", { count: fmt.number(l.aiPagesPerMonth) }));
    out.push(l.members > 1 ? t("settings.plans.members", { count: l.members }) : l.mcpCallsPerDay ? t("settings.plans.mcp", { count: l.mcpCallsPerDay }) : t("settings.plans.mcpUnlimited"));
    return out;
  };
  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast.show({ message: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const choose = (plan: PlanId) =>
    void attempt(async () => {
      if (!account) return;
      const checkout = webPage((await account.api.call("POST /v1/billing/checkout", { body: { plan, period: "yearly" } })).checkoutUrl);
      if (!checkout) throw new Error("The server sent no page to pay on");
      location.assign(checkout);
    });
  const tryPlus = () =>
    void attempt(async () => {
      if (!account) return;
      const { trialEndsAt } = await account.api.call("POST /v1/billing/trial");
      toast.show({ message: t("settings.plans.trialUntil", { date: fmt.date(trialEndsAt) }), tone: "success" });
      await refreshMe();
    });
  /** Once for every account, and only for those that have nothing yet. */
  const canTry = Boolean(me) && current === "free" && !who?.trialEndsAt;
  return (
    <>
      <PlanGrid
        header={t("settings.plans.header")}
        footer={
          <p className="field-note">
            {/* Prices come from the server: without an account nothing can be chosen here, and nothing pretends to be. */}
            {account ? (canTry ? t("settings.plans.trial") : null) : t(config.apiBaseUrl ? "settings.plans.signIn" : "account.required.noServer")}{" "}
            {account ? (
              <button type="button" className="text-link" onClick={() => setCancelInfo(true)}>
                {t("settings.plans.howToCancel")}
              </button>
            ) : config.apiBaseUrl ? (
              <Link to={paths.signIn(paths.settings("plans"))} className="text-link">
                {t("account.required.action")}
              </Link>
            ) : null}
          </p>
        }
      >
        {(["free", "plus", "family"] as const).map((plan) => {
          const p = price(plan);
          const yearly = p ? money(p.yearly, p.currency) : null;
          const monthly = p ? money(p.monthly, p.currency) : null;
          const choices = plan === "free" || plan === current || !yearly ? [] : [{ label: t("settings.plans.choose", { plan: labels.plan(plan) }), onClick: () => choose(plan) }];
          if (plan === "plus" && canTry) choices.push({ label: t("settings.plans.tryPlus"), onClick: tryPlus });
          return (
            <PlanCard
              key={plan}
              name={labels.plan(plan)}
              price={yearly && plan !== "free" ? t("settings.plans.perYear", { price: yearly }) : null}
              priceNote={monthly ? t("settings.plans.perMonth", { price: monthly }) : undefined}
              features={features(plan)}
              current={plan === current}
              currentLabel={t("settings.plans.current")}
              choices={choices}
              cancelLabel={t("settings.plans.howToCancel")}
              {...(yearly && plan !== "free" ? { onCancelInfo: () => setCancelInfo(true) } : {})}
            />
          );
        })}
      </PlanGrid>
      {cancelInfo ? (
        <Dialog open onClose={() => setCancelInfo(false)} title={t("settings.plans.howToCancel")} closeLabel={t("shell.close")} size="sm">
          <p>{t("settings.plans.cancelBody")}</p>
        </Dialog>
      ) : null}
    </>
  );
}
