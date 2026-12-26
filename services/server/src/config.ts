import { resolve } from "node:path";
import { z } from "zod";
import { LoginMethod, RegionCode, editionOf, type Edition } from "@freedomscan/schema";
import { isTimeZone, ownTimeZone } from "./util/time.ts";

/**
 * Typed environment loader. Every variable is documented in `infra/.env.example`.
 * One deployment serves exactly ONE region (§4.1, §14.1): editions never mix.
 */

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === "") return def;
      const s = v.trim().toLowerCase();
      if (["1", "true", "yes", "on"].includes(s)) return true;
      if (["0", "false", "no", "off"].includes(s)) return false;
      ctx.addIssue({ code: "custom", message: `expected a boolean, got "${v}"` });
      return z.NEVER;
    });

const int = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === "") return def;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: "custom", message: `expected an integer in [${min}, ${max}], got "${v}"` });
        return z.NEVER;
      }
      return n;
    });

/** How many proxies of one's own stand before the server: `true` for one, or their number. */
const proxies = z
  .string()
  .optional()
  .transform((v, ctx) => {
    const s = (v ?? "").trim().toLowerCase();
    if (["", "0", "false", "no", "off"].includes(s)) return 0;
    if (["true", "yes", "on"].includes(s)) return 1;
    if (/^[1-9]$/.test(s)) return Number(s);
    ctx.addIssue({ code: "custom", message: `expected true, false or a number up to 9, got "${v}"` });
    return z.NEVER;
  });

/** Without a default an empty one stays "": what it is then depends on the other settings. */
const url = (def = "") =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      const s = (v ?? "").trim() || def;
      if (!s) return "";
      try {
        const u = new URL(s);
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
        return s.replace(/\/+$/, "");
      } catch {
        ctx.addIssue({ code: "custom", message: `expected an http(s) URL, got "${s}"` });
        return z.NEVER;
      }
    });

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).optional().default("development"),
  REGION: RegionCode.optional().default("intl-us"),
  SELF_HOSTED: bool(true),
  HOST: z.string().optional().default("0.0.0.0"),
  PORT: int(8787, 1, 65535),
  DATA_DIR: z.string().optional().default("./data"),
  DATABASE_PATH: z.string().optional(),
  PUBLIC_BASE_URL: url("http://localhost:8787"),
  SITE_DIR: z.string().optional(),
  APP_BASE_URL: url(),
  PORTAL_BASE_URL: url(),
  CORS_ORIGINS: list,
  PRIVACY_URL: url(),
  TRUST_PROXY: proxies,
  /** Comma list of headers carrying an approximate country / subdivision (CDN geo headers). */
  GEO_COUNTRY_HEADERS: list,
  GEO_SUBDIVISION_HEADERS: list,
  DATA_ENCRYPTION_KEY: z.string().optional(),
  DATA_ENCRYPTION_KEYS: z.string().optional(),
  SIGNING_SECRET: z.string().optional(),
  BLOB_STORE: z.enum(["local", "s3"]).optional().default("local"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().optional().default("us-east-1"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool(true),
  S3_PREFIX: z.string().optional().default(""),
  MAIL_TRANSPORT: z.enum(["console", "webhook"]).optional().default("console"),
  MAIL_WEBHOOK_URL: z.string().optional(),
  MAIL_WEBHOOK_TOKEN: z.string().optional(),
  MAIL_FROM: z.string().optional().default("Freedomscan <no-reply@localhost>"),
  SMS_TRANSPORT: z.enum(["console", "webhook"]).optional().default("console"),
  SMS_WEBHOOK_URL: z.string().optional(),
  SMS_WEBHOOK_TOKEN: z.string().optional(),
  PUSH_TRANSPORT: z.enum(["console", "webhook", "none"]).optional().default("console"),
  PUSH_WEBHOOK_URL: z.string().optional(),
  PUSH_WEBHOOK_TOKEN: z.string().optional(),
  VIRUS_SCANNER: z.enum(["eicar", "none"]).optional().default("eicar"),
  MODERATION: z.enum(["none", "webhook"]).optional().default("none"),
  MODERATION_WEBHOOK_URL: z.string().optional(),
  LOGIN_METHODS: list,
  SIGN_UP_ALLOWED: list,
  MAX_UPLOAD_MB: int(100, 1, 2048),
  PDF_FONT_FILES: list,
  INBOX_MAX_FILE_MB: int(25, 1, 512),
  SESSION_TTL_DAYS: int(90, 1, 3650),
  AI_PROVIDER_ORDER: list,
  AI_FAKE: bool(false),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  DEEPSEEK_API_KEY: z.string().optional(),
  QWEN_API_KEY: z.string().optional(),
  DOUBAO_API_KEY: z.string().optional(),
  KIMI_API_KEY: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).optional().default("info"),
  JOBS_INTERVAL_SECONDS: int(60, 0, 86_400),
  TZ: z
    .string()
    .optional()
    .transform((v) => (v && isTimeZone(v) ? v : ownTimeZone())),
});

/** Names of all settings. */
export const SETTINGS = Object.keys(EnvSchema.shape);

export interface ServerConfig {
  env: "development" | "production" | "test";
  region: RegionCode;
  edition: Edition;
  selfHosted: boolean;
  host: string;
  port: number;
  dataDir: string;
  databasePath: string;
  publicBaseUrl: string;
  /** Folder with `web/` and `portal/`, built to be served by this server (`scripts/site.mjs`). null = only the API. */
  siteDir: string | null;
  appBaseUrl: string;
  portalBaseUrl: string;
  corsOrigins: string[];
  /** What the people behind this server say about personal data. null = they gave no address. */
  privacyUrl: string | null;
  /** How many of the addresses at the end of `X-Forwarded-For` proxies of one's own have written. */
  trustProxy: number;
  geo: { countryHeaders: string[]; subdivisionHeaders: string[] };
  /** Raw key material; resolved into a keyring by `crypto/keys.ts`. */
  encryptionKeys: string | undefined;
  signingSecret: string | undefined;
  blobStore:
    | { kind: "local" }
    | {
        kind: "s3";
        endpoint: string;
        region: string;
        bucket: string;
        accessKeyId: string;
        secretAccessKey: string;
        forcePathStyle: boolean;
        prefix: string;
      };
  mail: { transport: "console" | "webhook"; webhookUrl?: string; webhookToken?: string; from: string };
  sms: { transport: "console" | "webhook"; webhookUrl?: string; webhookToken?: string };
  push: { transport: "console" | "webhook" | "none"; webhookUrl?: string; webhookToken?: string };
  virusScanner: "eicar" | "none";
  moderation: { kind: "none" | "webhook"; webhookUrl?: string };
  /** Explicit override of the region profile's login methods (self-hosters). Empty = use profile. */
  loginMethods: LoginMethod[];
  /** Who may open an account: addresses, `*@example.org`, phone numbers. Empty = everybody who can reach the server. */
  signUpAllowed: string[];
  maxUploadBytes: number;
  /** TTF/OTF/TTC files used when PDF text (textToPdf, watermarks) needs more than Latin glyphs. */
  pdfFontFiles: string[];
  inboxMaxFileBytes: number;
  sessionTtlDays: number;
  ai: {
    order: string[];
    forceFake: boolean;
    keys: Partial<Record<"anthropic" | "openai" | "gemini" | "deepseek" | "qwen" | "doubao" | "kimi", string>>;
  };
  logLevel: "debug" | "info" | "warn" | "error" | "silent";
  jobsIntervalSeconds: number;
  /** Counts for accounts that haven't said where they are. */
  timeZone: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  const dataDir = resolve(e.DATA_DIR);

  let blobStore: ServerConfig["blobStore"] = { kind: "local" };
  if (e.BLOB_STORE === "s3") {
    const missing = (["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((k) => !e[k]);
    if (missing.length) throw new ConfigError(`BLOB_STORE=s3 needs ${missing.join(", ")}`);
    blobStore = {
      kind: "s3",
      endpoint: e.S3_ENDPOINT!.replace(/\/+$/, ""),
      region: e.S3_REGION,
      bucket: e.S3_BUCKET!,
      accessKeyId: e.S3_ACCESS_KEY_ID!,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY!,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      prefix: e.S3_PREFIX.replace(/^\/+|\/+$/g, ""),
    };
  }
  if (e.MAIL_TRANSPORT === "webhook" && !e.MAIL_WEBHOOK_URL) throw new ConfigError("MAIL_TRANSPORT=webhook needs MAIL_WEBHOOK_URL");
  if (e.SMS_TRANSPORT === "webhook" && !e.SMS_WEBHOOK_URL) throw new ConfigError("SMS_TRANSPORT=webhook needs SMS_WEBHOOK_URL");
  if (e.PUSH_TRANSPORT === "webhook" && !e.PUSH_WEBHOOK_URL) throw new ConfigError("PUSH_TRANSPORT=webhook needs PUSH_WEBHOOK_URL");
  if (e.MODERATION === "webhook" && !e.MODERATION_WEBHOOK_URL) throw new ConfigError("MODERATION=webhook needs MODERATION_WEBHOOK_URL");

  const loginMethods: LoginMethod[] = [];
  for (const m of e.LOGIN_METHODS) {
    const r = LoginMethod.safeParse(m);
    if (!r.success) throw new ConfigError(`LOGIN_METHODS: unknown method "${m}"`);
    loginMethods.push(r.data);
  }

  const encryptionKeys = e.DATA_ENCRYPTION_KEYS || (e.DATA_ENCRYPTION_KEY ? `1:${e.DATA_ENCRYPTION_KEY}` : undefined);
  if (e.NODE_ENV === "production" && !e.SELF_HOSTED && !encryptionKeys) {
    throw new ConfigError("DATA_ENCRYPTION_KEY is required in production (hosted). Self-hosters get a generated key in DATA_DIR.");
  }

  const siteDir = e.SITE_DIR && e.SITE_DIR !== "none" ? resolve(e.SITE_DIR) : null;
  // A server that brings its pages along has them at its own address; otherwise the development servers of both apps.
  const appBaseUrl = e.APP_BASE_URL || (siteDir ? e.PUBLIC_BASE_URL : "http://localhost:5173");
  const portalBaseUrl = e.PORTAL_BASE_URL || (siteDir ? e.PUBLIC_BASE_URL : "http://localhost:5175");

  // CORS_ORIGINS names further addresses of the web app, e.g. the one in the home network. Browsers send an origin without a path.
  const originOf = (address: string): string => {
    try {
      const { protocol, origin } = new URL(address);
      if (protocol === "http:" || protocol === "https:") return origin;
    } catch {
      // Said below.
    }
    throw new ConfigError(`CORS_ORIGINS: "${address}" is not an address like https://docs.example.org`);
  };
  const corsOrigins = [...new Set([appBaseUrl, portalBaseUrl, ...e.CORS_ORIGINS].map(originOf))];

  return {
    env: e.NODE_ENV,
    region: e.REGION,
    edition: editionOf(e.REGION),
    selfHosted: e.SELF_HOSTED,
    host: e.HOST,
    port: e.PORT,
    dataDir,
    databasePath: e.DATABASE_PATH ? resolve(e.DATABASE_PATH) : resolve(dataDir, "freedomscan.db"),
    publicBaseUrl: e.PUBLIC_BASE_URL,
    siteDir,
    appBaseUrl,
    portalBaseUrl,
    corsOrigins,
    privacyUrl: e.PRIVACY_URL || null,
    trustProxy: e.TRUST_PROXY,
    geo: {
      countryHeaders: e.GEO_COUNTRY_HEADERS.length
        ? e.GEO_COUNTRY_HEADERS.map((h) => h.toLowerCase())
        : ["cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-country-code"],
      subdivisionHeaders: e.GEO_SUBDIVISION_HEADERS.length
        ? e.GEO_SUBDIVISION_HEADERS.map((h) => h.toLowerCase())
        : ["x-vercel-ip-country-region", "cloudfront-viewer-country-region", "cf-region-code"],
    },
    encryptionKeys,
    signingSecret: e.SIGNING_SECRET,
    blobStore,
    mail: { transport: e.MAIL_TRANSPORT, webhookUrl: e.MAIL_WEBHOOK_URL, webhookToken: e.MAIL_WEBHOOK_TOKEN, from: e.MAIL_FROM },
    sms: { transport: e.SMS_TRANSPORT, webhookUrl: e.SMS_WEBHOOK_URL, webhookToken: e.SMS_WEBHOOK_TOKEN },
    push: { transport: e.PUSH_TRANSPORT, webhookUrl: e.PUSH_WEBHOOK_URL, webhookToken: e.PUSH_WEBHOOK_TOKEN },
    virusScanner: e.VIRUS_SCANNER,
    moderation: { kind: e.MODERATION, webhookUrl: e.MODERATION_WEBHOOK_URL },
    loginMethods,
    maxUploadBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
    pdfFontFiles: e.PDF_FONT_FILES,
    inboxMaxFileBytes: e.INBOX_MAX_FILE_MB * 1024 * 1024,
    signUpAllowed: e.SIGN_UP_ALLOWED.map((x) => x.toLowerCase()),
    sessionTtlDays: e.SESSION_TTL_DAYS,
    ai: {
      order: e.AI_PROVIDER_ORDER,
      forceFake: e.AI_FAKE,
      keys: {
        anthropic: e.ANTHROPIC_API_KEY || undefined,
        openai: e.OPENAI_API_KEY || undefined,
        gemini: e.GEMINI_API_KEY || undefined,
        deepseek: e.DEEPSEEK_API_KEY || undefined,
        qwen: e.QWEN_API_KEY || undefined,
        doubao: e.DOUBAO_API_KEY || undefined,
        kimi: e.KIMI_API_KEY || undefined,
      },
    },
    logLevel: e.LOG_LEVEL,
    jobsIntervalSeconds: e.JOBS_INTERVAL_SECONDS,
    timeZone: e.TZ,
  };
}
