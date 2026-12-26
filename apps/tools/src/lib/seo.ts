import type { Locale } from "@freedomscan/schema";
import { LOCALE_INFO } from "../i18n/locales.ts";
import type { RouteEntry } from "./routes.ts";
import { alternatesOf } from "./routes.ts";
import type { SiteConfig } from "./site.ts";

/**
 * SEO meta builder (§8.19): unique title + description, canonical, hreflang alternates (+ x-default),
 * Open Graph, and JSON-LD (WebApplication, FAQPage, HowTo, BreadcrumbList, WebSite).
 * Pure functions: the Astro layout only prints what this returns.
 */

export interface AlternateLink {
  hreflang: string;
  href: string;
}

export interface MetaTag {
  property: string;
  content: string;
}

export interface PageMeta {
  /** Full `<title>`, brand included. */
  title: string;
  description: string;
  canonical: string;
  htmlLang: string;
  alternates: AlternateLink[];
  og: MetaTag[];
  jsonLd: Record<string, unknown>[];
}

export interface FaqEntry {
  q: string;
  a: string;
}

export function absoluteUrl(site: Pick<SiteConfig, "origin">, path: string): string {
  return `${site.origin}${path.startsWith("/") ? path : `/${path}`}`;
}

/** "Compress PDF to 200 KB | Freedomscan" — the brand is not repeated if the title has it. */
export function fullTitle(title: string, brand: string): string {
  return title.includes(brand) ? title : `${title} | ${brand}`;
}

/**
 * hreflang links for every translation of the page + x-default. Single-language builds (the CN
 * edition) emit none: there is nothing to alternate with, and the intl domain is a separate site.
 * x-default: the root language picker for locale homes, the default-locale page otherwise.
 */
export function hreflangLinks(site: SiteConfig, table: readonly RouteEntry[], route: RouteEntry): AlternateLink[] {
  if (site.locales.length < 2) return [];
  const translations = alternatesOf(table, route.key).filter((r) => site.locales.includes(r.locale));
  const links = translations.map((r) => ({ hreflang: LOCALE_INFO[r.locale].hreflang, href: absoluteUrl(site, r.path) }));
  const xDefault =
    route.page.kind === "home" ? "/" : translations.find((r) => r.locale === site.defaultLocale)?.path ?? route.path;
  links.push({ hreflang: "x-default", href: absoluteUrl(site, xDefault) });
  return links;
}

/** The picture of a link in chats and posts: no words, so one file serves every language (public/share.jpg). */
export function shareImage(site: SiteConfig): MetaTag[] {
  return [
    { property: "og:image", content: absoluteUrl(site, "/share.jpg") },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
  ];
}

export interface MetaInput {
  site: SiteConfig;
  table: readonly RouteEntry[];
  route: RouteEntry;
  /** Page title without the brand. */
  title: string;
  description: string;
  brand: string;
  jsonLd?: Record<string, unknown>[];
}

export function buildPageMeta(input: MetaInput): PageMeta {
  const { site, table, route, brand } = input;
  const canonical = absoluteUrl(site, route.path);
  const title = fullTitle(input.title, brand);
  const info = LOCALE_INFO[route.locale];
  const alternates = hreflangLinks(site, table, route);
  const og: MetaTag[] = [
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: brand },
    { property: "og:title", content: input.title },
    { property: "og:description", content: input.description },
    { property: "og:url", content: canonical },
    { property: "og:locale", content: info.ogLocale },
    ...shareImage(site),
  ];
  for (const alt of alternatesOf(table, route.key)) {
    if (alt.locale !== route.locale && site.locales.includes(alt.locale)) {
      og.push({ property: "og:locale:alternate", content: LOCALE_INFO[alt.locale].ogLocale });
    }
  }
  return {
    title,
    description: input.description,
    canonical,
    htmlLang: info.htmlLang,
    alternates,
    og,
    jsonLd: input.jsonLd ?? [],
  };
}

// ---------------------------------------------------------------------------
// JSON-LD builders
// ---------------------------------------------------------------------------

const CONTEXT = "https://schema.org";

export function publisherLd(site: SiteConfig, brand: string): Record<string, unknown> {
  return { "@type": "Organization", name: brand, url: `${site.origin}/` };
}

export function webApplicationLd(args: {
  site: SiteConfig;
  brand: string;
  name: string;
  description: string;
  url: string;
  locale: Locale;
}): Record<string, unknown> {
  return {
    "@context": CONTEXT,
    "@type": "WebApplication",
    name: args.name,
    description: args.description,
    url: args.url,
    inLanguage: LOCALE_INFO[args.locale].htmlLang,
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires JavaScript and a current browser. Files are processed on your device.",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: args.site.edition === "cn" ? "CNY" : "USD" },
    license: "https://www.gnu.org/licenses/agpl-3.0.html",
    publisher: publisherLd(args.site, args.brand),
  };
}

export function faqPageLd(faq: readonly FaqEntry[], locale: Locale): Record<string, unknown> {
  return {
    "@context": CONTEXT,
    "@type": "FAQPage",
    inLanguage: LOCALE_INFO[locale].htmlLang,
    mainEntity: faq.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}

export function howToLd(args: { name: string; steps: readonly string[]; locale: Locale; url: string }): Record<string, unknown> {
  return {
    "@context": CONTEXT,
    "@type": "HowTo",
    name: args.name,
    inLanguage: LOCALE_INFO[args.locale].htmlLang,
    totalTime: "PT2M",
    step: args.steps.map((text, i) => ({
      "@type": "HowToStep",
      position: i + 1,
      name: text,
      text,
      url: `${args.url}#step-${i + 1}`,
    })),
  };
}

export function breadcrumbLd(items: readonly { name: string; url: string }[]): Record<string, unknown> {
  return {
    "@context": CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
  };
}

export function websiteLd(args: { site: SiteConfig; brand: string; url: string; description: string; locale: Locale }): Record<string, unknown> {
  return {
    "@context": CONTEXT,
    "@type": "WebSite",
    name: args.brand,
    url: args.url,
    description: args.description,
    inLanguage: LOCALE_INFO[args.locale].htmlLang,
    publisher: publisherLd(args.site, args.brand),
  };
}

/** JSON for a `<script type="application/ld+json">`; escapes `<` so text can't close the tag. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
