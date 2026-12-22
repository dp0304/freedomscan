import type { BackgroundColor } from "@freedomscan/imaging";
import type { DestinationPreset, IdPhotoSpec, Locale } from "@freedomscan/schema";
import { fmt, formatSize, getCopy } from "../i18n/index.ts";
import { LOCALE_INFO, brandName } from "../i18n/locales.ts";
import type { FaqItem, SiteCopy } from "../i18n/types.ts";
import type { CompressPdfProps } from "../islands/CompressPdf.tsx";
import type { IdCardCopyProps } from "../islands/IdCardCopy.tsx";
import type { IdPhotoMakerProps } from "../islands/IdPhotoMaker.tsx";
import type { JpgToPdfProps } from "../islands/JpgToPdf.tsx";
import type { MergePdfProps } from "../islands/MergePdf.tsx";
import type { PdfToWordProps } from "../islands/PdfToWord.tsx";
import type { PhotoToScanProps } from "../islands/PhotoToScan.tsx";
import type { PresetCheckerProps } from "../islands/PresetChecker.tsx";
import type { SignatureCutoutProps } from "../islands/SignatureCutout.tsx";
import type { BuildData } from "./build-data.ts";
import { presetPageText, presetTableRows } from "./presets.ts";
import { type PageRef, type RouteEntry, alternatesOf, findRoute, pageKey } from "./routes.ts";
import { type PageMeta, absoluteUrl, fullTitle, breadcrumbLd, buildPageMeta, faqPageLd, howToLd, webApplicationLd, websiteLd } from "./seo.ts";
import {
  type SourceLine,
  type SpecRow,
  fileSizeRangeLabel,
  groupSpecsByRegion,
  sourceLine,
  specDisplayNames,
  specPageText,
  specTableRows,
} from "./specs.ts";
import { COMPRESS_TARGETS, TOOLS, TOOL_IDS, type ToolId, compressTargetBytes } from "./tools.ts";

/**
 * Everything one page renders, computed in TypeScript (typechecked, unit-tested) so the .astro
 * templates stay dumb. One model per route-table entry (§8.19 page structure).
 */

export type IslandRef =
  | { name: "PhotoToScan"; props: PhotoToScanProps }
  | { name: "IdCardCopy"; props: IdCardCopyProps }
  | { name: "SignatureCutout"; props: SignatureCutoutProps }
  | { name: "CompressPdf"; props: CompressPdfProps }
  | { name: "PdfToWord"; props: PdfToWordProps }
  | { name: "JpgToPdf"; props: JpgToPdfProps }
  | { name: "MergePdf"; props: MergePdfProps }
  | { name: "IdPhotoMaker"; props: IdPhotoMakerProps }
  | { name: "PresetChecker"; props: PresetCheckerProps };

export interface LinkCard {
  href: string;
  name: string;
  summary?: string;
}

export interface CardSection {
  title: string;
  lead?: string;
  cards: LinkCard[];
  more?: LinkCard;
}

export interface LanguageLink {
  locale: Locale;
  /** BCP 47 tag for lang/hreflang attributes. */
  lang: string;
  name: string;
  href: string;
  current: boolean;
}

export interface PageView {
  locale: Locale;
  brand: string;
  copy: SiteCopy;
  meta: PageMeta;
  kind: PageRef["kind"];
  h1: string;
  lead: string;
  breadcrumbs: LinkCard[];
  island: IslandRef | null;
  steps: string[] | null;
  specTable: { rows: SpecRow[]; source: SourceLine } | null;
  sections: CardSection[];
  why: { title: string; body: string }[] | null;
  faq: FaqItem[];
  related: LinkCard[];
  languages: LanguageLink[];
  homeHref: string;
  appUrl: string;
  sourceUrl: string | null;
  icpLine: string | null;
}

const ISLAND_BY_TOOL: Record<ToolId, IslandRef["name"]> = {
  photoToScan: "PhotoToScan",
  idCardCopy: "IdCardCopy",
  signature: "SignatureCutout",
  compressPdf: "CompressPdf",
  pdfToWord: "PdfToWord",
  jpgToPdf: "JpgToPdf",
  mergePdf: "MergePdf",
};

/** Index pages list at most this many entries per home-page section before "See all". */
const HOME_LIST_LIMIT = 8;

function toolIsland(tool: ToolId, locale: Locale, copy: SiteCopy, appUrl: string, initialTarget?: number): IslandRef {
  const ui = copy.ui;
  switch (tool) {
    case "photoToScan":
      return { name: "PhotoToScan", props: { locale, ui, t: copy.tools.photoToScan.ui, appUrl } };
    case "idCardCopy":
      return { name: "IdCardCopy", props: { locale, ui, t: copy.tools.idCardCopy.ui, appUrl } };
    case "signature":
      return { name: "SignatureCutout", props: { locale, ui, t: copy.tools.signature.ui, appUrl } };
    case "compressPdf": {
      const targets = COMPRESS_TARGETS.map((x) => ({ bytes: x.bytes, label: formatSize(x.bytes, locale) }));
      const props: CompressPdfProps = { locale, ui, t: copy.tools.compressPdf.ui, appUrl, targets };
      if (initialTarget !== undefined) props.initialTarget = initialTarget;
      return { name: "CompressPdf", props };
    }
    case "pdfToWord":
      return { name: "PdfToWord", props: { locale, ui, t: copy.tools.pdfToWord.ui, appUrl } };
    case "jpgToPdf":
      return { name: "JpgToPdf", props: { locale, ui, t: copy.tools.jpgToPdf.ui, appUrl } };
    case "mergePdf":
      return { name: "MergePdf", props: { locale, ui, t: copy.tools.mergePdf.ui, appUrl } };
  }
}

export interface ModelContext {
  data: BuildData;
}

export function buildPageView(route: RouteEntry, ctx: ModelContext): PageView {
  const { data } = ctx;
  const { site, table } = data;
  const locale = route.locale;
  const copy = getCopy(locale);
  const brand = brandName(locale);
  const url = absoluteUrl(site, route.path);
  const href = (page: PageRef) => findRoute(table, locale, pageKey(page))?.path ?? null;
  const homeHref = href({ kind: "home" }) ?? `/${locale}/`;
  const toolCard = (id: ToolId): LinkCard | null => {
    const h = href({ kind: "tool", tool: id });
    return h ? { href: h, name: copy.tools[id].name, summary: copy.tools[id].summary } : null;
  };
  const cards = (ids: readonly ToolId[]) => ids.map(toolCard).filter((c): c is LinkCard => c !== null);
  const specById = new Map(data.specs.map((s) => [s.id, s]));
  const specNames = specDisplayNames(data.specs, locale, copy);
  const specName = (s: IdPhotoSpec) => specNames.get(s.id) ?? s.name;
  const presetById = new Map(data.presets.map((p) => [p.id, p]));
  const idPhotoIndexHref = href({ kind: "idPhotoIndex" });
  const presetIndexHref = href({ kind: "presetIndex" });
  const crumbHome: LinkCard = { href: homeHref, name: copy.site.breadcrumbHome };

  let title = "";
  let description = "";
  let h1 = "";
  let lead = "";
  let island: IslandRef | null = null;
  let steps: string[] | null = null;
  let specTable: PageView["specTable"] = null;
  let sections: CardSection[] = [];
  let why: PageView["why"] = null;
  let faq: FaqItem[] = [];
  let related: LinkCard[] = [];
  let breadcrumbs: LinkCard[] = [];
  let appName = "";

  const page = route.page;
  switch (page.kind) {
    case "home": {
      ({ title, description, h1, lead } = copy.home);
      const specCards = data.specs.slice(0, HOME_LIST_LIMIT).flatMap((s) => {
        const h = href({ kind: "idPhoto", specId: s.id, slug: data.specSlugs.get(s.id) ?? "" });
        return h ? [{ href: h, name: specName(s) }] : [];
      });
      const presetCards = data.presets.slice(0, HOME_LIST_LIMIT).flatMap((p) => {
        const h = href({ kind: "preset", presetId: p.id, slug: data.presetSlugs.get(p.id) ?? "" });
        return h ? [{ href: h, name: p.name }] : [];
      });
      sections = [
        { title: copy.home.scanTitle, cards: cards(TOOL_IDS.filter((id) => TOOLS[id].category === "scan")) },
        { title: copy.home.pdfTitle, cards: cards(TOOL_IDS.filter((id) => TOOLS[id].category === "pdf")) },
      ];
      if (specCards.length > 0 && idPhotoIndexHref) {
        sections.push({
          title: copy.home.idPhotoTitle,
          lead: copy.home.idPhotoLead,
          cards: specCards,
          more: { href: idPhotoIndexHref, name: copy.home.seeAll },
        });
      }
      if (presetCards.length > 0 && presetIndexHref) {
        sections.push({
          title: copy.home.presetTitle,
          lead: copy.home.presetLead,
          cards: presetCards,
          more: { href: presetIndexHref, name: copy.home.seeAll },
        });
      }
      why = copy.home.why;
      break;
    }
    case "tool": {
      const t = copy.tools[page.tool];
      ({ title, description, h1, lead } = t);
      appName = t.name;
      steps = [...t.steps];
      faq = t.faq;
      island = toolIsland(page.tool, locale, copy, site.appUrl);
      related = cards(TOOLS[page.tool].related);
      breadcrumbs = [crumbHome, { href: route.path, name: t.name }];
      if (page.tool === "compressPdf") {
        related = [
          ...COMPRESS_TARGETS.flatMap((x) => {
            const h = href({ kind: "compressTo", target: x.id });
            return h ? [{ href: h, name: fmt(copy.compressTo.name, { size: formatSize(x.bytes, locale) }) }] : [];
          }),
          ...related,
        ];
      }
      break;
    }
    case "compressTo": {
      const bytes = compressTargetBytes(page.target);
      const params = { size: formatSize(bytes, locale) };
      const c = copy.compressTo;
      title = fmt(c.title, params);
      description = fmt(c.description, params);
      h1 = fmt(c.h1, params);
      lead = fmt(c.lead, params);
      appName = fmt(c.name, params);
      steps = [...copy.tools.compressPdf.steps];
      faq = [{ q: fmt(c.faqQ, params), a: fmt(c.faqA, params) }, ...copy.tools.compressPdf.faq];
      island = toolIsland("compressPdf", locale, copy, site.appUrl, bytes);
      const main = toolCard("compressPdf");
      related = [
        ...(main ? [main] : []),
        ...COMPRESS_TARGETS.filter((x) => x.id !== page.target).flatMap((x) => {
          const h = href({ kind: "compressTo", target: x.id });
          return h ? [{ href: h, name: fmt(c.name, { size: formatSize(x.bytes, locale) }) }] : [];
        }),
      ];
      breadcrumbs = [crumbHome, ...(main ? [{ href: main.href, name: main.name }] : []), { href: route.path, name: appName }];
      break;
    }
    case "idPhotoIndex": {
      const ix = copy.idPhoto.index;
      ({ title, description, h1, lead } = ix);
      sections = groupSpecsByRegion(data.specs, locale, copy).map((g) => ({
        title: g.region,
        cards: g.specs.flatMap((s) => {
          const h = href({ kind: "idPhoto", specId: s.id, slug: data.specSlugs.get(s.id) ?? "" });
          return h ? [{ href: h, name: specName(s) }] : [];
        }),
      }));
      faq = copy.idPhoto.faq;
      related = cards(["idCardCopy", "photoToScan", "jpgToPdf"]);
      breadcrumbs = [crumbHome, { href: route.path, name: ix.name }];
      break;
    }
    case "idPhoto": {
      const spec = specById.get(page.specId) as IdPhotoSpec;
      const text = specPageText(spec, locale, copy);
      ({ title, description, h1, lead } = text);
      appName = text.name;
      steps = [...copy.idPhoto.steps];
      faq = text.faq;
      specTable = { rows: specTableRows(spec, locale, copy), source: sourceLine(spec.source, locale, copy) };
      const size = fileSizeRangeLabel(spec, locale, copy);
      island = {
        name: "IdPhotoMaker",
        props: {
          locale,
          ui: copy.ui,
          t: copy.idPhoto.ui,
          spec,
          specName: text.name,
          backgrounds: spec.backgrounds.map((b) => {
            const label = copy.idPhoto.backgrounds[b];
            return { value: b as BackgroundColor, label: label.charAt(0).toLocaleUpperCase(locale) + label.slice(1) };
          }),
          fileSizeRule: size ? `${copy.idPhoto.table.fileSize}: ${size}` : null,
          appUrl: site.appUrl,
        },
      };
      const siblings = data.specs
        .filter((s) => s.country === spec.country && s.id !== spec.id)
        .slice(0, 6)
        .flatMap((s) => {
          const h = href({ kind: "idPhoto", specId: s.id, slug: data.specSlugs.get(s.id) ?? "" });
          return h ? [{ href: h, name: specName(s) }] : [];
        });
      related = [...siblings, ...cards(["idCardCopy", "photoToScan"])];
      breadcrumbs = [crumbHome, ...(idPhotoIndexHref ? [{ href: idPhotoIndexHref, name: copy.idPhoto.index.name }] : []), { href: route.path, name: specName(spec) }];
      break;
    }
    case "presetIndex": {
      const ix = copy.presets.index;
      ({ title, description, h1, lead } = ix);
      sections = [
        {
          title: ix.name,
          cards: data.presets.flatMap((p) => {
            const h = href({ kind: "preset", presetId: p.id, slug: data.presetSlugs.get(p.id) ?? "" });
            return h ? [{ href: h, name: p.name }] : [];
          }),
        },
      ];
      faq = copy.presets.faq;
      related = cards(["compressPdf", "jpgToPdf", "mergePdf"]);
      breadcrumbs = [crumbHome, { href: route.path, name: ix.name }];
      break;
    }
    case "preset": {
      const preset = presetById.get(page.presetId) as DestinationPreset;
      const text = presetPageText(preset, locale, copy);
      ({ title, description, h1, lead } = text);
      appName = text.name;
      steps = [...copy.presets.steps];
      faq = copy.presets.faq;
      specTable = { rows: presetTableRows(preset, locale, copy), source: sourceLine(preset.source, locale, copy) };
      island = {
        name: "PresetChecker",
        props: {
          locale,
          ui: copy.ui,
          t: copy.presets.ui,
          preset: {
            formats: preset.formats,
            maxFileBytes: preset.maxFileBytes,
            maxTotalBytes: preset.maxTotalBytes,
            maxPagesPerFile: preset.maxPagesPerFile,
            combine: preset.combine,
          },
          appUrl: site.appUrl,
        },
      };
      related = cards(["compressPdf", "jpgToPdf", "mergePdf"]);
      breadcrumbs = [crumbHome, ...(presetIndexHref ? [{ href: presetIndexHref, name: copy.presets.index.name }] : []), { href: route.path, name: text.name }];
      break;
    }
  }

  const jsonLd: Record<string, unknown>[] = [];
  if (page.kind === "home") jsonLd.push(websiteLd({ site, brand, url, description, locale }));
  if (island) jsonLd.push(webApplicationLd({ site, brand, name: appName || h1, description, url, locale }));
  if (steps) jsonLd.push(howToLd({ name: h1, steps, locale, url }));
  if (faq.length > 0) jsonLd.push(faqPageLd(faq, locale));
  if (breadcrumbs.length > 1) jsonLd.push(breadcrumbLd(breadcrumbs.map((b) => ({ name: b.name, url: absoluteUrl(site, b.href) }))));

  const meta = buildPageMeta({ site, table, route, title, description, brand, jsonLd });
  const languages = site.locales.map((loc) => {
    const alt = alternatesOf(table, route.key).find((r) => r.locale === loc);
    return { locale: loc, lang: LOCALE_INFO[loc].htmlLang, name: LOCALE_INFO[loc].name, href: alt?.path ?? `/${loc}/`, current: loc === locale };
  });
  return {
    locale,
    brand,
    copy,
    meta,
    kind: page.kind,
    h1,
    lead,
    breadcrumbs,
    island,
    steps,
    specTable,
    sections,
    why,
    faq,
    related,
    languages,
    homeHref,
    appUrl: site.appUrl,
    sourceUrl: site.sourceUrl,
    icpLine: site.showIcp ? (site.icpNumber ?? copy.site.footer.icpPending) : null,
  };
}

// ---------------------------------------------------------------------------
// Root language picker and 404 (not in the route table)
// ---------------------------------------------------------------------------

export interface ChromeView {
  locale: Locale;
  brand: string;
  copy: SiteCopy;
  meta: PageMeta;
  languages: LanguageLink[];
  homeHref: string;
  appUrl: string;
  sourceUrl: string | null;
  icpLine: string | null;
  heading?: { h1: string; lead: string };
}

function chromeView(data: BuildData, path: string, title: string, description: string, withAlternates: boolean): ChromeView {
  const { site } = data;
  const locale = site.defaultLocale;
  const copy = getCopy(locale);
  const brand = brandName(locale);
  const languages = site.locales.map((loc) => ({
    locale: loc,
    lang: LOCALE_INFO[loc].htmlLang,
    name: LOCALE_INFO[loc].name,
    href: `/${loc}/`,
    current: false,
  }));
  const alternates =
    withAlternates && site.locales.length > 1
      ? [
          ...languages.map((l) => ({ hreflang: LOCALE_INFO[l.locale].hreflang, href: absoluteUrl(site, l.href) })),
          { hreflang: "x-default", href: absoluteUrl(site, "/") },
        ]
      : [];
  const url = absoluteUrl(site, path);
  return {
    locale,
    brand,
    copy,
    meta: {
      title: fullTitle(title, brand),
      description,
      canonical: url,
      htmlLang: LOCALE_INFO[locale].htmlLang,
      alternates,
      og: [
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: brand },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: url },
        { property: "og:locale", content: LOCALE_INFO[locale].ogLocale },
      ],
      jsonLd: withAlternates ? [websiteLd({ site, brand, url, description, locale })] : [],
    },
    languages,
    homeHref: `/${locale}/`,
    appUrl: site.appUrl,
    sourceUrl: site.sourceUrl,
    icpLine: site.showIcp ? (site.icpNumber ?? copy.site.footer.icpPending) : null,
  };
}

/** `/`: lists every language; a tiny inline script sends first-time visitors to their language. */
export function buildRootView(data: BuildData): ChromeView {
  const copy = getCopy(data.site.defaultLocale);
  // Single-language builds (CN edition) describe the site itself, not a language choice.
  const text = data.site.locales.length > 1 ? copy.root : copy.home;
  const view = chromeView(data, "/", text.title, text.description, true);
  return { ...view, heading: { h1: text.h1, lead: text.lead } };
}

export function buildNotFoundView(data: BuildData): ChromeView {
  const copy = getCopy(data.site.defaultLocale);
  return chromeView(data, "/404/", copy.site.notFound.title, copy.site.notFound.body, false);
}

/**
 * Inline script for `/` (the only non-island JS on the site, ~0.5 KB): same rules as `pickLocale`.
 * Visitors who navigated to `/` from inside the site (language list) are not redirected.
 */
export function rootRedirectScript(locales: readonly Locale[]): string {
  return `(function(){try{var d=document.referrer;if(d&&new URL(d).origin===location.origin)return;var a=${JSON.stringify(locales)};var r=navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||""];var f=a.indexOf("en")>=0?"en":a[0];for(var i=0;i<r.length;i++){var t=String(r[i]).trim().toLowerCase();if(!t)continue;var c=null;if(t.indexOf("zh")===0){c=/hant|-tw|-hk|-mo/.test(t)?"zh-Hant":"zh-Hans"}else{var b=t.split(/[-_]/)[0];for(var j=0;j<a.length;j++)if(a[j].toLowerCase()===b)c=a[j]}if(c&&a.indexOf(c)>=0){f=c;break}}location.replace("/"+f+"/")}catch(e){}})();`;
}
