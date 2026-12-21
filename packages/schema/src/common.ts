import { z } from "zod";

/**
 * Common primitives shared by every Freedomscan package.
 * Design doc: docs/product/自由掃描-完整產品設計.md (§4, §7.1, App. C)
 */

/** ULID-style identifier (26 chars Crockford base32) — but any non-empty string is accepted. */
export const Id = z.string().min(1).max(64);
export type Id = z.infer<typeof Id>;

/** Calendar date `YYYY-MM-DD` (file names always use this, §App. B). */
export const IsoDate = z.iso.date();
export type IsoDate = z.infer<typeof IsoDate>;

/** ISO-8601 timestamp, offset allowed (e.g. `2026-03-14T18:22:05-07:00`). */
export const IsoDateTime = z.iso.datetime({ offset: true });
export type IsoDateTime = z.infer<typeof IsoDateTime>;

/**
 * Two completely separate editions (decision #5, #22). Accounts/data never mix.
 * International data residency is chosen at sign-up (US or EU).
 */
export const Edition = z.enum(["intl", "cn"]);
export type Edition = z.infer<typeof Edition>;

export const RegionCode = z.enum(["intl-us", "intl-eu", "cn"]);
export type RegionCode = z.infer<typeof RegionCode>;

export function editionOf(region: RegionCode): Edition {
  return region === "cn" ? "cn" : "intl";
}

/** The 10 UI languages of the international edition (§4.3, decision #21). CN edition: zh-Hans (+ en). */
export const Locale = z.enum(["en", "zh-Hans", "zh-Hant", "ja", "ko", "es", "pt", "fr", "de", "it"]);
export type Locale = z.infer<typeof Locale>;
export const LOCALES = Locale.options;

/** First-run "what do you use it for" choices (§3.1). */
export const UseCase = z.enum(["study", "work", "household", "applications"]);
export type UseCase = z.infer<typeof UseCase>;

/**
 * Normalized rectangle on a page: [x0, y0, x1, y1], each 0..1, origin top-left (App. C).
 */
export const Box = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export type Box = z.infer<typeof Box>;

export const PaperSize = z.enum(["A4", "Letter"]);
export type PaperSize = z.infer<typeof PaperSize>;

export const DateFormat = z.enum(["YMD", "MDY", "DMY"]);
export type DateFormat = z.infer<typeof DateFormat>;

/** ISO 4217 currency code. */
export const Currency = z.string().regex(/^[A-Z]{3}$/);
export type Currency = z.infer<typeof Currency>;

export const Platform = z.enum(["ios", "android", "web", "mac", "windows", "harmony", "wechat", "server"]);
export type Platform = z.infer<typeof Platform>;

/** Paginated list envelope used by REST endpoints. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
