/**
 * Region profiles (§4.2): every difference between the international and CN editions.
 * Prices are minor units. Facts that must be re-checked before launch carry
 * `verifyBeforeLaunch` / `pricesArePlaceholders` / `domainsArePlaceholders` flags.
 */
import {
  AI_TOP_UP_PAGES,
  LOCALES,
  SHARE_LINK_DEFAULT_DAYS,
  type PlanPrice,
  type RegionCode,
  type StorageKind,
} from "@freedomscan/schema";
import type { AiProviderEntry, RegionProfile, StorageProviderInfo } from "./types.ts";

const BRAND = { latin: "Freedomscan", zhHant: "自由掃描", zhHans: "自由扫描" } as const;

// ── Storage providers (§8.1 table, §8.9.4 implementation notes) ───────────────────────────────

const sp = (info: Omit<StorageProviderInfo, "nameKey">): StorageProviderInfo => ({ ...info, nameKey: `storage.${info.kind}` });

const DEVICE = sp({
  kind: "device",
  name: "This device",
  visibilityKey: "storage.visibility.only_you",
  web: "no",
  remoteAi: "no",
  auth: "none",
  notes: "Default until the user chooses. Remind users to export or switch location before changing phones.",
});

const cloud = (residency: "us" | "eu" | "cn"): StorageProviderInfo =>
  sp({
    kind: "freedomscan_cloud",
    name: "Freedomscan Cloud",
    visibilityKey: "storage.visibility.you_and_us_encrypted",
    web: "yes",
    remoteAi: "yes",
    auth: "account",
    notes: `Encrypted at rest, but the operator can technically read files — say so (§8.1 honesty line). Stored in ${residency.toUpperCase()}.`,
  });

const ICLOUD = sp({
  kind: "icloud_drive",
  name: "iCloud Drive",
  visibilityKey: "storage.visibility.you_and_apple",
  web: "no",
  remoteAi: "no",
  appleOnly: true,
  auth: "none",
  notes: "Apple devices only (app's iCloud container, signed-in Apple ID). No server-side access, so no web app or remote AI.",
});

const ICLOUD_CN = sp({
  ...ICLOUD,
  visibilityKey: "storage.visibility.you_and_apple_gcbd",
  notes: `${ICLOUD.notes} In mainland China iCloud is operated by GCBD (云上贵州).`,
});

const REMOTE = { web: "needs_remote_access", remoteAi: "needs_remote_access" } as const;

const GOOGLE_DRIVE = sp({
  kind: "google_drive",
  name: "Google Drive",
  visibilityKey: "storage.visibility.you_and_google",
  ...REMOTE,
  auth: "oauth",
  notes:
    "Use the non-sensitive drive.file scope (files the app created or the user picked); full-drive scopes are restricted and need a security assessment. Files added outside the app need 'Add to library' via the picker.",
});

const DROPBOX = sp({
  kind: "dropbox",
  name: "Dropbox",
  visibilityKey: "storage.visibility.you_and_dropbox",
  ...REMOTE,
  auth: "oauth",
  notes: "App-folder permission (Apps/Freedomscan). Use the cursor-based list_folder/longpoll API for changes.",
});

const ONEDRIVE = sp({
  kind: "onedrive",
  name: "OneDrive",
  visibilityKey: "storage.visibility.you_and_microsoft",
  ...REMOTE,
  auth: "oauth",
  notes: "App folder (special/approot) with Files.ReadWrite.AppFolder; delta queries for changes.",
});

const WEBDAV = sp({
  kind: "webdav",
  name: "NAS / WebDAV",
  visibilityKey: "storage.visibility.only_you",
  web: "self_host_only",
  remoteAi: "self_host_only",
  advanced: true,
  auth: "credentials",
  notes:
    "Server URL, user name and password stay in the device's secure storage. 'Only you' assumes the user's own NAS; a hosted WebDAV service can also see files. Web/remote AI only through a self-hosted server.",
});

const S3 = sp({
  kind: "s3",
  name: "S3-compatible storage",
  visibilityKey: "storage.visibility.you_and_storage_provider",
  web: "self_host_only",
  remoteAi: "self_host_only",
  advanced: true,
  auth: "credentials",
  notes: "Any S3-compatible bucket (AWS, Cloudflare R2, Backblaze B2, MinIO). Keys stay in the device's secure storage.",
});

const SELF_HOSTED = sp({
  kind: "self_hosted",
  name: "Self-hosted server",
  visibilityKey: "storage.visibility.only_you",
  web: "yes",
  remoteAi: "yes",
  advanced: true,
  auth: "account",
  notes: "The AGPL Freedomscan server on the user's own hardware; web app and remote AI run there with the user's own model keys.",
});

const BAIDU = sp({
  kind: "baidu_netdisk",
  name: "百度网盘",
  visibilityKey: "storage.visibility.you_and_baidu",
  ...REMOTE,
  auth: "oauth",
  notes:
    "Baidu Netdisk open platform: app directory /apps/<app name>; no change notifications, so poll for changes and respect rate limits. Verify API terms before launch.",
});

const ALIYUN = sp({
  kind: "aliyun_drive",
  name: "阿里云盘",
  visibilityKey: "storage.visibility.you_and_alibaba",
  ...REMOTE,
  auth: "oauth",
  notes: "Aliyun Drive open platform (OAuth). Poll for changes. Verify API terms before launch.",
});

const JIANGUOYUN = sp({
  kind: "jianguoyun",
  name: "坚果云",
  visibilityKey: "storage.visibility.you_and_nutstore",
  ...REMOTE,
  auth: "credentials",
  notes:
    "WebDAV with an app password created in Nutstore's security settings (not the account password). Endpoint https://dav.jianguoyun.com/dav/ — verify before launch. Free accounts have monthly traffic limits.",
});

// ── AI providers (§8.17) ─────────────────────────────────────────────────────────────────────

const VERIFY_MODELS = "Verify model ids before launch.";

const ANTHROPIC: AiProviderEntry = {
  id: "anthropic",
  name: "Anthropic Claude",
  kind: "anthropic",
  baseUrl: "https://api.anthropic.com",
  models: { small: "claude-haiku-5-5", large: "claude-sonnet-5-5" },
  dataRegions: ["us"],
};

const OPENAI: AiProviderEntry = {
  id: "openai",
  name: "OpenAI",
  kind: "openai",
  baseUrl: "https://api.openai.com/v1",
  models: { small: "gpt-5-mini", large: "gpt-5" },
  dataRegions: ["us"],
  verifyBeforeLaunch: true,
  notes: VERIFY_MODELS,
};

const OPENAI_EU: AiProviderEntry = {
  ...OPENAI,
  id: "openai-eu",
  name: "OpenAI (EU data residency)",
  baseUrl: "https://eu.api.openai.com/v1",
  dataRegions: ["eu"],
  notes: `${VERIFY_MODELS} Needs an OpenAI project created with EU data residency; check which models are available there.`,
};

const GEMINI: AiProviderEntry = {
  id: "gemini",
  name: "Google Gemini",
  kind: "gemini",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  models: { small: "gemini-2.5-flash", large: "gemini-2.5-pro" },
  dataRegions: ["us"],
  verifyBeforeLaunch: true,
  notes: `${VERIFY_MODELS} The Gemini API does not pin processing to the EU; EU residency would need Vertex AI (not configured).`,
};

const CN_FILED = "Use only models filed with the CAC generative-AI registry (备案). Filed models only — verify ids and filing status before launch.";

const cnProvider = (p: Omit<AiProviderEntry, "kind" | "dataRegions" | "verifyBeforeLaunch" | "notes">): AiProviderEntry => ({
  ...p,
  kind: "openai_compatible",
  dataRegions: ["cn"],
  verifyBeforeLaunch: true,
  notes: CN_FILED,
});

const DEEPSEEK = cnProvider({
  id: "deepseek",
  name: "DeepSeek",
  baseUrl: "https://api.deepseek.com",
  models: { small: "deepseek-chat", large: "deepseek-chat" },
});
const QWEN = cnProvider({
  id: "qwen",
  name: "通义千问 Qwen (DashScope)",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  models: { small: "qwen-turbo", large: "qwen-plus" },
});
const DOUBAO = cnProvider({
  id: "doubao",
  name: "豆包 Doubao (Volcengine Ark)",
  baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  models: { small: "doubao-seed-1-6-flash-250615", large: "doubao-seed-1-6-250615" },
});
const KIMI = cnProvider({
  id: "kimi",
  name: "Kimi (Moonshot AI)",
  baseUrl: "https://api.moonshot.cn/v1",
  models: { small: "moonshot-v1-8k", large: "kimi-k2-0905-preview" },
});

// ── Plans (§10) ──────────────────────────────────────────────────────────────────────────────

const plans = (currency: string, plus: [number, number], familyYearly: number): PlanPrice[] => [
  { plan: "free", currency, monthly: 0, yearly: 0 },
  { plan: "plus", currency, monthly: plus[0], yearly: plus[1] },
  { plan: "family", currency, monthly: null, yearly: familyYearly },
  { plan: "selfhost", currency, monthly: 0, yearly: 0 },
];

// ── Profiles ─────────────────────────────────────────────────────────────────────────────────

const INTL_LOGIN = ["apple", "google", "email_link", "passkey"] as const;
const INTL_ACCOUNT_OPTIONAL: StorageKind[] = ["device", "icloud_drive", "google_drive", "dropbox", "onedrive", "webdav", "s3", "self_hosted"];
const INTL_LEGAL_NOTES =
  "Minimum age follows the local digital-consent age (see getDigitalConsentAge). US state auto-renewal laws (e.g. California) may require reminders for yearly plans — legal review before launch.";

// Nobody has registered an address for either edition yet. A name that merely sounds like ours would belong to whoever
// takes it first, so until then these lead nowhere (".invalid" is reserved for that, RFC 2606).
const INTL_PLACEHOLDER_HOST = "intl-domain-pending.invalid";

const INTL_US: RegionProfile = {
  code: "intl-us",
  edition: "intl",
  brand: { ...BRAND },
  locales: [...LOCALES],
  defaultLocale: "en",
  loginMethods: [...INTL_LOGIN],
  accountOptionalStorage: INTL_ACCOUNT_OPTIONAL,
  paymentMethods: ["app_store", "google_play", "card"],
  storage: [DEVICE, cloud("us"), ICLOUD, GOOGLE_DRIVE, DROPBOX, ONEDRIVE, WEBDAV, S3, SELF_HOSTED],
  ai: { providers: [ANTHROPIC, OPENAI, GEMINI], defaultOrder: ["anthropic", "openai", "gemini"], onDevice: true },
  plans: plans("USD", [299, 2499], 4999),
  aiTopUp: { pages: AI_TOP_UP_PAGES, price: 399, currency: "USD" },
  share: { extractionCodeByDefault: false, contentModeration: false, defaultExpiryDays: SHARE_LINK_DEFAULT_DAYS, reportAbuse: true },
  inbox: { verification: "email", contentModeration: false },
  legal: {
    consentBeforeAnything: false,
    separateSensitiveConsent: false,
    autoRenewNoticeDays: null,
    minAgeWithoutGuardian: "local_digital_consent_age",
    privacyPolicyUrl: `https://${INTL_PLACEHOLDER_HOST}/privacy`,
    termsUrl: `https://${INTL_PLACEHOLDER_HOST}/terms`,
    healthDataExplicitConsent: true,
    notes: INTL_LEGAL_NOTES,
  },
  domains: {
    app: `app.${INTL_PLACEHOLDER_HOST}`,
    tools: INTL_PLACEHOLDER_HOST,
    share: `share.${INTL_PLACEHOLDER_HOST}`,
    api: `api.${INTL_PLACEHOLDER_HOST}`,
  },
  domainsArePlaceholders: true,
  dataResidency: "us",
};

const INTL_EU: RegionProfile = {
  ...INTL_US,
  code: "intl-eu",
  storage: [DEVICE, cloud("eu"), ICLOUD, GOOGLE_DRIVE, DROPBOX, ONEDRIVE, WEBDAV, S3, SELF_HOSTED],
  // §8.17 rule 5: providers that can process in the EU first.
  ai: { providers: [OPENAI_EU, ANTHROPIC, OPENAI, GEMINI], defaultOrder: ["openai-eu", "anthropic", "openai", "gemini"], onDevice: true },
  plans: plans("EUR", [299, 2499], 4999),
  aiTopUp: { pages: AI_TOP_UP_PAGES, price: 399, currency: "EUR" },
  pricesArePlaceholders: true,
  pricingNote: "EUR prices (VAT included) mirror the USD numbers until App Store / Google Play price tiers are chosen.",
  legal: {
    ...INTL_US.legal,
    notes: "Minimum age follows the member state's GDPR Art. 8 age (see getDigitalConsentAge). EU DSA: keep notice-and-action (report abuse) for share links.",
  },
  domains: { ...INTL_US.domains, share: `share.eu.${INTL_PLACEHOLDER_HOST}`, api: `api.eu.${INTL_PLACEHOLDER_HOST}` },
  dataResidency: "eu",
};

const CN_PLACEHOLDER_HOST = "cn-domain-pending-icp.invalid";

const CN: RegionProfile = {
  code: "cn",
  edition: "cn",
  brand: { ...BRAND },
  locales: ["zh-Hans", "en"],
  defaultLocale: "zh-Hans",
  loginMethods: ["phone_sms", "wechat", "apple"],
  accountOptionalStorage: ["device"],
  paymentMethods: ["app_store", "wechat_pay", "alipay", "huawei"],
  storage: [DEVICE, cloud("cn"), BAIDU, ALIYUN, JIANGUOYUN, ICLOUD_CN, WEBDAV, SELF_HOSTED],
  ai: { providers: [DEEPSEEK, QWEN, DOUBAO, KIMI], defaultOrder: ["deepseek", "qwen", "doubao", "kimi"], onDevice: "check_at_launch" },
  plans: plans("CNY", [1000, 8800], 16800),
  aiTopUp: { pages: AI_TOP_UP_PAGES, price: 2500, currency: "CNY" },
  share: { extractionCodeByDefault: true, contentModeration: true, defaultExpiryDays: SHARE_LINK_DEFAULT_DAYS, reportAbuse: true },
  inbox: { verification: "phone", contentModeration: true },
  legal: {
    consentBeforeAnything: true,
    separateSensitiveConsent: true,
    autoRenewNoticeDays: 5,
    minAgeWithoutGuardian: 14,
    privacyPolicyUrl: `https://${CN_PLACEHOLDER_HOST}/privacy`,
    termsUrl: `https://${CN_PLACEHOLDER_HOST}/terms`,
    healthDataExplicitConsent: true,
    notes: "PIPL: separate consent for sensitive personal information (ID numbers, health, financial accounts); under-14s need guardian consent. Huawei payments apply to the HarmonyOS/Huawei build only.",
  },
  domains: {
    app: `app.${CN_PLACEHOLDER_HOST}`,
    tools: CN_PLACEHOLDER_HOST,
    share: `share.${CN_PLACEHOLDER_HOST}`,
    api: `api.${CN_PLACEHOLDER_HOST}`,
  },
  domainsArePlaceholders: true,
  dataResidency: "cn",
};

export const REGION_PROFILES: Readonly<Record<RegionCode, RegionProfile>> = { "intl-us": INTL_US, "intl-eu": INTL_EU, cn: CN };
