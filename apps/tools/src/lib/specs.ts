import { idPhotoSpecName } from "@freedomscan/i18n";
import type { IdPhotoSpec, Locale, SourceRef } from "@freedomscan/schema";
import { fmt, formatAndList, formatDate, formatOrList, formatSize } from "../i18n/format.ts";
import { LOCALE_INFO } from "../i18n/locales.ts";
import { recordNote } from "../i18n/spec-notes.ts";
import type { BackgroundKey, FaqItem, SiteCopy } from "../i18n/types.ts";

/**
 * ID photo spec pages (§8.7, §8.19 "證件照：每種規格一頁", App. E). Everything shown is derived from
 * the @freedomscan/regions record; nothing here invents requirements.
 */

export interface SpecRow {
  label: string;
  value: string;
}

const MM_PER_INCH = 25.4;

function numberFmt(locale: Locale, maxFractionDigits: number): Intl.NumberFormat {
  return new Intl.NumberFormat(LOCALE_INFO[locale].htmlLang, { maximumFractionDigits: maxFractionDigits });
}

/** True when a length is (within 0.6 mm) a multiple of half an inch, e.g. 51 mm ≈ 2 in. */
export function isHalfInchMultiple(mm: number): boolean {
  const halfInches = mm / (MM_PER_INCH / 2);
  return Math.abs(halfInches - Math.round(halfInches)) * (MM_PER_INCH / 2) <= 0.6;
}

/** "2×2 in (51×51 mm)" for inch-based specs, else "35×45 mm". */
export function specSizeLabel(spec: Pick<IdPhotoSpec, "widthMm" | "heightMm">, locale: Locale): string {
  const mm = numberFmt(locale, 1);
  const metric = `${mm.format(spec.widthMm)}×${mm.format(spec.heightMm)} mm`;
  if (isHalfInchMultiple(spec.widthMm) && isHalfInchMultiple(spec.heightMm)) {
    const inch = numberFmt(locale, 1);
    const w = Math.round((spec.widthMm / MM_PER_INCH) * 2) / 2;
    const h = Math.round((spec.heightMm / MM_PER_INCH) * 2) / 2;
    return `${inch.format(w)}×${inch.format(h)} in (${metric})`;
  }
  return metric;
}

/** "358×441 px" or "" when the spec has no pixel size. */
export function specPixelsLabel(spec: Pick<IdPhotoSpec, "pixels">): string {
  return spec.pixels ? `${spec.pixels.width}×${spec.pixels.height} px` : "";
}

/** Localized country/region name; non-ISO codes (e.g. "schengen") use the copy's regionNames. */
export function specRegionName(spec: Pick<IdPhotoSpec, "country" | "id">, locale: Locale, copy: SiteCopy): string | null {
  const names = copy.idPhoto.regionNames;
  const code = spec.country.trim();
  const lower = code.toLowerCase();
  if (/schengen/i.test(spec.id) && names.schengen) return names.schengen;
  if (names[lower]) return names[lower];
  if (/^[a-z]{2}$/i.test(code)) {
    try {
      const display = new Intl.DisplayNames([LOCALE_INFO[locale].htmlLang], { type: "region" });
      const name = display.of(code.toUpperCase());
      if (name && name.toUpperCase() !== code.toUpperCase()) return name;
    } catch {
      // fall through
    }
  }
  return null;
}

/** "United States passport" / "美國護照"; falls back to the record's own name. */
export function specLabel(spec: IdPhotoSpec, locale: Locale, copy: SiteCopy): string {
  const purpose = copy.idPhoto.purposes[spec.purpose];
  const region = specRegionName(spec, locale, copy);
  if (purpose && region) return fmt(copy.idPhoto.specLabel, { country: region, purpose }).trim();
  return spec.name;
}

export function backgroundLabels(spec: Pick<IdPhotoSpec, "backgrounds">, copy: SiteCopy): string[] {
  return spec.backgrounds.map((b) => copy.idPhoto.backgrounds[b as BackgroundKey] ?? b);
}

/** "white or off-white" in the page language. */
export function backgroundPhrase(spec: Pick<IdPhotoSpec, "backgrounds">, locale: Locale, copy: SiteCopy): string {
  return formatOrList(backgroundLabels(spec, copy), locale);
}

export function rangeLabel(range: { min: number; max: number }, locale: Locale, template: string): string {
  const f = numberFmt(locale, 1);
  return fmt(template, { min: f.format(range.min), max: f.format(range.max) });
}

export function fileSizeRangeLabel(spec: Pick<IdPhotoSpec, "minFileBytes" | "maxFileBytes">, locale: Locale, copy: SiteCopy): string | null {
  const { minFileBytes: min, maxFileBytes: max } = spec;
  if (min && max) return fmt(copy.idPhoto.rangeBytes, { min: formatSize(min, locale), max: formatSize(max, locale) });
  if (max) return fmt(copy.idPhoto.upTo, { max: formatSize(max, locale) });
  if (min) return fmt(copy.idPhoto.atLeast, { min: formatSize(min, locale) });
  return null;
}

/** Spec table rows (§8.19 page structure #5). Rows without data are omitted, never guessed. */
export function specTableRows(spec: IdPhotoSpec, locale: Locale, copy: SiteCopy): SpecRow[] {
  const note = recordNote(spec, locale);
  const t = copy.idPhoto.table;
  const rows: SpecRow[] = [{ label: t.size, value: specSizeLabel(spec, locale) }];
  const px = specPixelsLabel(spec);
  if (px) rows.push({ label: t.pixels, value: px });
  if (spec.dpi) rows.push({ label: t.dpi, value: `${spec.dpi} dpi` });
  if (spec.headHeightMm) rows.push({ label: t.headHeight, value: rangeLabel(spec.headHeightMm, locale, copy.idPhoto.rangeMm) });
  if (spec.eyeLineFromBottomMm) {
    rows.push({ label: t.eyeLine, value: rangeLabel(spec.eyeLineFromBottomMm, locale, copy.idPhoto.rangeMm) });
  }
  rows.push({ label: t.background, value: formatAndList(backgroundLabels(spec, copy), locale) });
  rows.push({ label: t.glasses, value: spec.glassesAllowed ? copy.idPhoto.glassesAllowed : copy.idPhoto.glassesNotAllowed });
  const bytes = fileSizeRangeLabel(spec, locale, copy);
  if (bytes) rows.push({ label: t.fileSize, value: bytes });
  if (note) rows.push({ label: t.notes, value: note });
  return rows;
}

/** The data-driven FAQ entry that makes each spec page unique. */
export function specSizeFaq(spec: IdPhotoSpec, locale: Locale, copy: SiteCopy): FaqItem {
  const name = specLabel(spec, locale, copy);
  const px = specPixelsLabel(spec);
  return {
    q: fmt(copy.idPhoto.sizeFaqQ, { spec: name }),
    a: fmt(copy.idPhoto.sizeFaqA, {
      size: specSizeLabel(spec, locale),
      pixels: px ? ` · ${px}` : "",
      background: backgroundPhrase(spec, locale, copy),
    }),
  };
}

export interface SpecPageText {
  name: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
  faq: FaqItem[];
}

export function specPageText(spec: IdPhotoSpec, locale: Locale, copy: SiteCopy): SpecPageText {
  const params = {
    spec: specLabel(spec, locale, copy),
    size: specSizeLabel(spec, locale),
    background: backgroundPhrase(spec, locale, copy),
  };
  return {
    name: params.spec,
    title: fmt(copy.idPhoto.page.title, params),
    description: fmt(copy.idPhoto.page.description, params),
    h1: fmt(copy.idPhoto.page.h1, params),
    lead: copy.idPhoto.page.lead,
    faq: [specSizeFaq(spec, locale, copy), ...copy.idPhoto.faq],
  };
}

// ---------------------------------------------------------------------------
// Source / verification line, shared by ID photo specs and destination presets (§8.13, §8.19 #5)
// ---------------------------------------------------------------------------

export interface SourceLine {
  verified: boolean;
  /** "Last verified March 14, 2026" or "Not yet verified — …". */
  text: string;
  url: string | null;
  linkLabel: string;
}

export function sourceLine(source: SourceRef, locale: Locale, copy: SiteCopy): SourceLine {
  const s = copy.site.source;
  const verified = source.checkedAt !== null && source.checkedAt !== undefined;
  return {
    verified,
    text: verified ? fmt(s.verified, { date: formatDate(source.checkedAt as string, locale) }) : s.notVerified,
    url: source.url ?? null,
    linkLabel: source.url ? s.official : s.none,
  };
}

/** Group specs by country for the index page; groups and entries keep a stable, readable order. */
export function groupSpecsByRegion(
  specs: readonly IdPhotoSpec[],
  locale: Locale,
  copy: SiteCopy,
): { region: string; specs: IdPhotoSpec[] }[] {
  const groups = new Map<string, IdPhotoSpec[]>();
  for (const spec of specs) {
    const region = specRegionName(spec, locale, copy) ?? spec.country;
    const list = groups.get(region) ?? [];
    list.push(spec);
    groups.set(region, list);
  }
  const collator = new Intl.Collator(LOCALE_INFO[locale].htmlLang);
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([region, list]) => ({ region, specs: list }));
}

/**
 * Short names for lists and breadcrumbs. Specs that would read the same get their size appended, so
 * every link is distinguishable.
 */
export function specDisplayNames(specs: readonly IdPhotoSpec[], locale: Locale, copy: SiteCopy): Map<string, string> {
  // "1-inch photo" says more than "China ID photo" for a size that no single document asks for.
  const base = new Map(specs.map((s) => [s.id, s.purpose === "general" ? idPhotoSpecName(s, locale) : specLabel(s, locale, copy)]));
  const counts = new Map<string, number>();
  for (const name of base.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Map(
    specs.map((s) => {
      const name = base.get(s.id) as string;
      return [s.id, (counts.get(name) ?? 0) > 1 ? `${name} (${specSizeLabel(s, locale)})` : name];
    }),
  );
}
