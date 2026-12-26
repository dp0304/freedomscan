/** How large cards, passports and paper are, and where each number comes from. For screens: `@freedomscan/imaging/sizes`. */

export interface DocumentSize {
  /** Width × height in mm, as the document is read (landscape cards: width > height). */
  widthMm: number;
  heightMm: number;
  label: string;
  /**
   * true: the size is fixed by a published standard (ISO/IEC 7810, ICAO 9303, ISO 216, …).
   * false: typical / commonly cited size that wasn't checked against the issuing specification —
   * measure the document, or pass `sizeMm`.
   */
  verified: boolean;
  source: string;
  /**
   * Corner radius, mm. Copies are rounded to it, so the background caught in a card's corners
   * doesn't print. ISO/IEC 7810 cards: 3.18 mm. None for paper and booklet pages.
   */
  cornerRadiusMm?: number;
}

/** ISO/IEC 7810: 3.18 ± 0.30 mm corner radius for ID-1 and ID-2 cards. */
const CARD_CORNER_RADIUS_MM = 3.18;
const ID1 = { widthMm: 85.6, heightMm: 53.98, cornerRadiusMm: CARD_CORNER_RADIUS_MM } as const;

export const DOCUMENT_SIZES_MM = {
  id1: { ...ID1, label: "ID-1 card", verified: true, source: "ISO/IEC 7810 ID-1 (85.60 × 53.98 mm)" },
  id2: {
    widthMm: 105,
    heightMm: 74,
    cornerRadiusMm: CARD_CORNER_RADIUS_MM,
    label: "ID-2 card / TD2",
    verified: true,
    source: "ISO/IEC 7810 ID-2; ICAO 9303 TD2",
  },
  id3: { widthMm: 125, heightMm: 88, label: "ID-3 / TD3", verified: true, source: "ISO/IEC 7810 ID-3; ICAO 9303 TD3" },
  passport: {
    widthMm: 125,
    heightMm: 88,
    label: "Passport data page 护照资料页",
    verified: true,
    source: "ICAO 9303 Part 4: TD3 machine readable passport data page, 125.0 × 88.0 mm",
  },
  visa_a: {
    widthMm: 120,
    heightMm: 80,
    label: "Visa (MRV-A) 签证",
    verified: true,
    source: "ICAO 9303 Part 7: MRV-A, 80.0 × 120.0 mm (outer limits, ±1.0 mm)",
  },
  visa_b: {
    widthMm: 105,
    heightMm: 74,
    label: "Visa (MRV-B)",
    verified: false,
    source: "ICAO 9303 Part 7 §5.1 MRV-B; 74 × 105 mm as summarised by secondary sources",
  },
  cn_id_card: {
    ...ID1,
    label: "居民身份证 (CN resident ID card)",
    verified: true,
    source: "GA 450 card body in ISO/IEC 7810 ID-1 format",
  },
  bank_card: { ...ID1, label: "Bank card 银行卡", verified: true, source: "ISO/IEC 7810 ID-1 / ISO/IEC 7813" },
  eu_driving_licence: {
    ...ID1,
    label: "EU driving licence card",
    verified: true,
    source: "Directive 2006/126/EC Annex I: card per ISO/IEC 7810 (ID-1)",
  },
  cn_driving_licence: {
    widthMm: 88,
    heightMm: 60,
    label: "机动车驾驶证 (CN driving licence, insert)",
    verified: false,
    source: "commonly cited 88 × 60 mm (±0.5) insert; not checked against GA 482",
  },
  cn_vehicle_licence: {
    widthMm: 88,
    heightMm: 60,
    label: "机动车行驶证 (CN vehicle licence, insert)",
    verified: false,
    source: "commonly cited 88 × 60 mm insert; not checked against GA 241",
  },
  cn_hukou_page: {
    widthMm: 105,
    heightMm: 143,
    label: "居民户口簿 内页 (CN household register page)",
    verified: false,
    source: "typical page size; no public specification found — measure the booklet",
  },
  cn_hk_macau_permit: {
    ...ID1,
    label: "往来港澳通行证 (card)",
    verified: false,
    source: "card-type permit in ID-1 / ICAO TD1 format; not checked against the issuing spec",
  },
  cn_taiwan_permit: {
    ...ID1,
    label: "往来台湾通行证 (card)",
    verified: false,
    source: "card-type permit in ID-1 format; not checked against the issuing spec",
  },
  cn_residence_permit_hmt: {
    ...ID1,
    label: "港澳台居民居住证",
    verified: false,
    source: "same card body as the resident ID card (ID-1); not checked",
  },
  hk_id_card: { ...ID1, label: "香港身份證 (HKID)", verified: false, source: "ID-1 smart card; not checked" },
  tw_id_card: { ...ID1, label: "國民身分證 (Taiwan)", verified: false, source: "ID-1 size; not checked" },
  residence_permit_card: {
    ...ID1,
    label: "Residence permit card (TD1)",
    verified: true,
    source: "ICAO 9303 TD1 / ISO/IEC 7810 ID-1 (e.g. EU Regulation 1030/2002 card format)",
  },
  a4: { widthMm: 210, heightMm: 297, label: "A4", verified: true, source: "ISO 216" },
  a5: { widthMm: 148, heightMm: 210, label: "A5", verified: true, source: "ISO 216" },
  a6: { widthMm: 105, heightMm: 148, label: "A6", verified: true, source: "ISO 216" },
  letter: { widthMm: 215.9, heightMm: 279.4, label: "US Letter", verified: true, source: "ANSI/ASME Y14.1" },
} as const satisfies Record<string, DocumentSize>;

export type DocumentSizeId = keyof typeof DOCUMENT_SIZES_MM;
