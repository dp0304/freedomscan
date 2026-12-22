/**
 * Destination presets (§8.10 "output to an institution's rules"). Data licensed CC BY-SA 4.0.
 * `name` is an English literal; UI uses i18n `destination.<id>`.
 * Byte limits use decimal units (1 MB = 1,000,000 bytes) — the conservative reading.
 */
import type { DestinationPreset } from "@freedomscan/schema";

type Preset = Omit<DestinationPreset, "color" | "paper" | "combine"> & Partial<Pick<DestinationPreset, "color" | "paper" | "combine">>;
const preset = (p: Preset): DestinationPreset => ({ ...p, color: p.color ?? "any", paper: p.paper ?? "any", combine: p.combine ?? "any" });

const EMAIL_NOTE =
  "Generic: many mail services reject messages over 10–25 MB, and attachments grow about a third when encoded. Keeps the total under 10 MB.";
const WEB_2MB_NOTE = "Generic: a common per-file limit on government, school and employer web forms. Check the form's own limit.";

export const DESTINATION_PRESETS: readonly DestinationPreset[] = [
  preset({
    id: "uscis-online-evidence",
    edition: "intl",
    country: "US",
    name: "USCIS online filing (evidence upload)",
    formats: ["pdf", "jpg", "tiff"],
    maxFileBytes: 12_000_000,
    combine: "file_per_item",
    notes: "PDF or JPG/JPEG; TIF/TIFF only for some forms. Up to 12 MB per file. No passwords or encryption.",
    source: { url: "https://www.uscis.gov/file-online/tips-for-filing-forms-online", checkedAt: "2026-12-21" },
  }),
  preset({
    id: "uk-visa-document-upload",
    edition: "intl",
    country: "GB",
    name: "UK visa application (document upload)",
    formats: ["pdf", "jpg", "png"],
    maxFileBytes: 6_000_000,
    combine: "file_per_item",
    notes: "Unverified: uploads go through the visa application centre's service and limits differ by provider. Check the upload page.",
    source: { url: null, checkedAt: null, note: "Limit not verified." },
  }),
  preset({
    id: "generic-email-10mb",
    edition: "intl",
    country: "generic",
    name: "Email attachment (10 MB)",
    formats: ["pdf", "jpg"],
    maxTotalBytes: 10_000_000,
    notes: EMAIL_NOTE,
    source: { url: null, checkedAt: null, note: "Generic preset, no official source." },
  }),
  preset({
    id: "generic-rental-portal",
    edition: "intl",
    country: "generic",
    name: "Online rental application",
    formats: ["pdf", "jpg", "png"],
    maxFileBytes: 5_000_000,
    combine: "file_per_item",
    notes: "Generic: typical per-file limit on rental application portals. Check the portal.",
    source: { url: null, checkedAt: null, note: "Generic preset, no official source." },
  }),
  preset({
    id: "generic-web-upload-2mb",
    edition: "intl",
    country: "generic",
    name: "Web form upload (2 MB per file)",
    formats: ["pdf", "jpg"],
    maxFileBytes: 2_000_000,
    combine: "file_per_item",
    notes: WEB_2MB_NOTE,
    source: { url: null, checkedAt: null, note: "Generic preset, no official source." },
  }),
  preset({
    id: "cn-email-10mb",
    edition: "cn",
    country: "generic",
    name: "Email attachment (10 MB)",
    formats: ["pdf", "jpg"],
    maxTotalBytes: 10_000_000,
    notes: EMAIL_NOTE,
    source: { url: null, checkedAt: null, note: "Generic preset, no official source." },
  }),
  preset({
    id: "cn-web-upload-2mb",
    edition: "cn",
    country: "generic",
    name: "Web form upload (2 MB per file)",
    formats: ["pdf", "jpg"],
    maxFileBytes: 2_000_000,
    combine: "file_per_item",
    notes: WEB_2MB_NOTE,
    source: { url: null, checkedAt: null, note: "Generic preset, no official source." },
  }),
];
