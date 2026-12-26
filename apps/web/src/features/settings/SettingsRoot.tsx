import { useId, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { LOCALES, type Locale } from "@freedomscan/schema";
import { Button, Icon, ListRow, RadioGroup, useToast, type IconName } from "@freedomscan/ui";
import { semantic } from "@freedomscan/ui/tokens";
import { useServerInfo } from "../../api/useServerInfo.ts";
import { paths, SETTINGS_SECTIONS, type SettingsSection } from "../../app/paths.ts";
import { consentKey } from "../../app/SensitiveConsent.tsx";
import { useAccount, useServices } from "../../app/services.tsx";
import { legalPages } from "../../components/LegalLinks.tsx";
import { PageHeader } from "../../components/PageHeader.tsx";
import { UseCards } from "../../components/UseCards.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { COMPLETE_LOCALES, localeEndonym } from "../../i18n/locales.ts";
import { CardsSection } from "../cards/CardsSection.tsx";
import { RulesSection } from "../rules/RulesSection.tsx";
import { AccountSection } from "./AccountSection.tsx";
import { AiSection } from "./AiSection.tsx";
import { FamilySection } from "./FamilySection.tsx";
import { PlansSection } from "./PlansSection.tsx";
import { StorageSection } from "./StorageSection.tsx";

const sk = (s: SettingsSection) => `settings.section.${s}` as MessageKey;

function HomeSection() {
  const { t } = useI18n();
  const { prefs, updatePrefs, data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  return (
    <div className="form-stack">
      <p>{t("settings.home.intro")}</p>
      <UseCards
        value={prefs.uses}
        label={t(sk("home"))}
        onChange={(uses) => {
          updatePrefs({ uses, homeShortcuts: null });
          data.applyUses(uses).then(
            () => toast.show({ message: t("settings.home.saved") }),
            (e: unknown) => toast.show({ message: errorText(e), tone: "error" }),
          );
        }}
      />
    </div>
  );
}

function LanguageSection() {
  const { t, locale } = useI18n();
  const { setLocale } = useServices();
  const choose = (l: Locale) => void setLocale(l);
  const options = (some: readonly Locale[]) => some.map((l) => ({ value: l, label: <span lang={l}>{localeEndonym(l)}</span> }));
  return (
    <div className="form-stack">
      <RadioGroup rows hideLabel label={t(sk("language"))} value={locale} onChange={choose} options={options(COMPLETE_LOCALES)} />
      {/* Said once for all of them, not under each. */}
      <RadioGroup rows label={t("settings.language.partial")} value={locale} onChange={choose} options={options(LOCALES.filter((l) => !COMPLETE_LOCALES.includes(l)))} />
      <p className="field-note">{t("settings.language.intro")}</p>
    </div>
  );
}

/** The app in miniature, in the colours it will have. */
function Miniature({ look }: { look: "light" | "dark" }) {
  const c = semantic[look];
  return (
    <>
      <rect width="160" height="100" fill={c.bg} />
      <rect x="9" y="12" width="28" height="9" rx="3" fill={c.primary} />
      {[30, 42, 54].map((y) => (
        <rect key={y} x="9" y={y} width="28" height="5" rx="2.5" fill={c.borderStrong} />
      ))}
      <rect x="46" y="8" width="106" height="100" rx="8" fill={c.surface} stroke={c.border} />
      <rect x="56" y="18" width="36" height="6" rx="3" fill={c.textTertiary} />
      {[56, 88, 120].map((x) => (
        <g key={x}>
          <rect x={x} y="34" width="26" height="36" rx="3" fill={c.bgSecondary} />
          <rect x={x + 5} y="39" width="16" height="26" rx="1.5" fill="#fff" />
          <rect x={x + 8} y="43" width="10" height="2" rx="1" fill={c.primary} />
          <rect x={x + 8} y="48" width="10" height="1.5" rx=".75" fill={semantic.light.borderStrong} />
          <rect x={x + 8} y="52" width="7" height="1.5" rx=".75" fill={semantic.light.borderStrong} />
          <rect x={x} y="75" width="20" height="4" rx="2" fill={c.borderStrong} />
        </g>
      ))}
    </>
  );
}

function ThemePicture({ theme }: { theme: "system" | "light" | "dark" }) {
  const half = useId();
  return (
    <svg className="theme-choice__picture" viewBox="0 0 160 100" aria-hidden="true">
      <Miniature look={theme === "dark" ? "dark" : "light"} />
      {theme === "system" ? (
        <>
          <clipPath id={half}>
            <path d="M104 0h56v100H56z" />
          </clipPath>
          <g clipPath={`url(#${half})`}>
            <Miniature look="dark" />
          </g>
        </>
      ) : null}
    </svg>
  );
}

function AppearanceSection() {
  const { t } = useI18n();
  const { prefs, updatePrefs } = useServices();
  return (
    <RadioGroup
      className="theme-choice"
      hideLabel
      label={t("settings.appearance.theme")}
      value={prefs.theme}
      onChange={(theme) => updatePrefs({ theme })}
      options={(["system", "light", "dark"] as const).map((theme) => ({
        value: theme,
        label: (
          <>
            <ThemePicture theme={theme} />
            <span>{t(`settings.appearance.${theme}`)}</span>
          </>
        ),
      }))}
    />
  );
}

function PrivacySection() {
  const { t, fmt } = useI18n();
  const { prefs, config, session, updatePrefs } = useServices();
  const toast = useToast();
  const info = useServerInfo(session?.serverUrl ?? null);
  const { [consentKey(session)]: agreedAt, ...otherConsents } = prefs.sensitiveConsent;
  const withdraw = () => {
    updatePrefs({ sensitiveConsent: otherConsents });
    toast.show({ message: t("settings.privacy.withdrawn") });
  };
  const facts: { icon: IconName; title: string; detail: string; action?: ReactNode }[] = [
    { icon: "shield", title: t("settings.privacy.short"), detail: t("settings.privacy.none.hint") },
    session
      ? { icon: "cloud", title: t("settings.privacy.server", { host: new URL(session.serverUrl).host }), detail: t("settings.privacy.server.hint") }
      : { icon: "monitor", title: t("settings.privacy.here"), detail: t("settings.privacy.here.hint") },
    { icon: "sparkle", title: t("settings.privacy.ai"), detail: t("settings.privacy.ai.hint") },
    ...(config.edition === "cn"
      ? [
          { icon: "user" as const, title: t("settings.privacy.consent"), detail: prefs.consentAt ? t("settings.privacy.consentGiven", { date: fmt.date(prefs.consentAt) }) : t("settings.privacy.consentNone") },
          {
            icon: "idCard" as const,
            title: t("settings.privacy.sensitive"),
            detail: agreedAt ? t("settings.privacy.consentGiven", { date: fmt.date(agreedAt) }) : t("settings.privacy.sensitiveNone"),
            ...(agreedAt
              ? {
                  action: (
                    <Button size="sm" variant="secondary" onClick={withdraw}>
                      {t("settings.privacy.withdraw")}
                    </Button>
                  ),
                }
              : {}),
          },
        ]
      : []),
  ];
  const pages = [
    ...legalPages(info).map(({ key, href }) => ({ name: t(key), href })),
    { name: t("settings.privacy.sourceCode"), href: "https://github.com/dp0304/freedomscan" },
    ...(import.meta.env.PROD ? [{ name: t("settings.privacy.licences"), href: `${import.meta.env.BASE_URL}licences.txt` }] : []),
  ];
  return (
    <div className="form-stack">
      <ul className="row-list">
        {facts.map((f) => (
          <li key={f.title}>
            <ListRow leadingIcon={f.icon} title={f.title} meta={f.detail} trailing={f.action} />
          </li>
        ))}
      </ul>
      <p className="legal-links">
        {pages.map((p) => (
          <a key={p.href} className="text-link" href={p.href} rel="noopener noreferrer" target="_blank">
            {p.name} <Icon name="external" size={14} />
          </a>
        ))}
      </p>
    </div>
  );
}

const SECTIONS: Record<SettingsSection, () => React.ReactNode> = {
  account: () => <AccountSection />,
  storage: () => <StorageSection />,
  ai: () => <AiSection />,
  plans: () => <PlansSection />,
  family: () => <FamilySection />,
  rules: () => <RulesSection />,
  "profile-cards": () => <CardsSection />,
  home: () => <HomeSection />,
  language: () => <LanguageSection />,
  appearance: () => <AppearanceSection />,
  privacy: () => <PrivacySection />,
};

/** Your own server has no plans, and without any server there is nothing to choose. */
function useSections() {
  const { config, session, me } = useServices();
  const plans = session ? me?.selfHosted === false : Boolean(config.apiBaseUrl);
  return SETTINGS_SECTIONS.filter((s) => s.id !== "plans" || plans);
}

function SectionPage({ id }: { id: SettingsSection }) {
  const { t } = useI18n();
  return (
    <div className="settings-content">
      <PageHeader title={t(sk(id))} back={{ to: paths.settings(), label: t("settings.title") }} />
      {/* Each person, and each filing rule, has a card of its own. */}
      <div className={id === "profile-cards" || id === "rules" ? "form-stack" : "settings-card"}>{SECTIONS[id]()}</div>
    </div>
  );
}

/** How each of them stands at the moment, or what it is for: nobody has to open one to find out. */
function useNow(): Partial<Record<SettingsSection, string>> {
  const { t, fmt, labels, locale } = useI18n();
  const { prefs, me } = useServices();
  const session = useAccount()?.session;
  const docs = useData(async (ds) => (session ? [] : await ds.allDocuments()), [session]);
  const size = (docs.data ?? []).reduce((n, d) => n + (d.sizeBytes ?? 0), 0);
  const rules = useData((ds) => ds.listRules(), []).data?.length;
  return {
    account: session ? [me?.account.displayName, new URL(session.serverUrl).host].filter(Boolean).join(" · ") : t("shell.localModeShort"),
    storage: session
      ? me?.usage
        ? t("settings.storage.used", { size: fmt.bytes(me.usage.storageBytes) })
        : ""
      : [t("settings.storage.browser"), ...(docs.data ? [t("settings.storage.count", { count: docs.data.length, size: fmt.bytes(size) })] : [])].join(" · "),
    ai: t("settings.ai.short"),
    family: t("settings.family.short"),
    rules: rules ? t("ru.count", { count: rules }) : t("ru.desc"),
    "profile-cards": t("settings.cards.short"),
    home: prefs.uses.length ? fmt.list(prefs.uses.map((u) => labels.useCase(u))) : t("settings.home.short"),
    language: localeEndonym(locale),
    appearance: t(`settings.appearance.${prefs.theme}`),
    privacy: t("settings.privacy.short"),
  };
}

function SettingsIndex() {
  const { t } = useI18n();
  const sections = useSections();
  const now = useNow();
  return (
    <div className="settings-content">
      <PageHeader title={t("settings.title")} />
      <ul className="row-list row-list--card settings-list">
        {sections.map((s) => (
          <li key={s.id} data-hue={s.hue}>
            <ListRow title={t(sk(s.id))} meta={now[s.id]} leadingIcon={s.icon} renderLink={(p) => <Link to={paths.settings(s.id)} {...p} />} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SettingsRoot() {
  const { t } = useI18n();
  const { me } = useServices();
  const sections = useSections();
  const { pathname } = useLocation();
  const index = pathname.replace(/\/$/, "") === paths.settings();
  return (
    <div className={`page page--settings${index ? " page--settings-index" : ""}`}>
      {/* Beside the open one where there is room; in a narrow window the way back leads to the same list. */}
      <nav className="settings-nav" aria-label={t("settings.title")}>
        <ul>
          {sections.map((s) => (
            <li key={s.id}>
              <NavLink to={paths.settings(s.id)} className="nav-item">
                <Icon name={s.icon} size={18} className="nav-item__icon" />
                <span className="nav-item__label">{t(sk(s.id))}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Routes>
        <Route index element={<SettingsIndex />} />
        {SETTINGS_SECTIONS.filter((s) => s.id !== "plans" || !me?.selfHosted).map((s) => (
          <Route key={s.id} path={s.id} element={<SectionPage id={s.id} />} />
        ))}
        <Route path="*" element={<Navigate to={paths.settings()} replace />} />
      </Routes>
    </div>
  );
}
