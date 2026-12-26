/**
 * Filling in forms (§8.14): what a form asks for and which value of a person's data card belongs there.
 * Pure rules, no page needed. `FormBlank` takes the fields of a fillable PDF (`FormField` of
 * @freedomscan/pdf) as they are, and the blanks found on paper (@freedomscan/ocr/blanks).
 */
import type { Locale, ProfileValueKey } from "@freedomscan/schema";

/** A value of the card (`ProfileCard` of @freedomscan/schema). */
export type CardKey = ProfileValueKey;

export interface FormCard {
  relation?: "self" | "spouse" | "child" | "parent" | "other";
  values: readonly { key: CardKey; value: string | readonly string[] }[];
}

type BoxOf = readonly [number, number, number, number];

export type DateUnit = "era" | "year" | "month" | "day";

/** Something a form leaves open. */
export interface FormBlank {
  /** Unique in the form. In fillable PDFs often a name for programs: it is only read when there is no label. */
  name: string;
  /** The print that belongs to it. */
  label?: string;
  kind: "text" | "checkbox" | "radio" | "dropdown" | "signature" | "button";
  /** Title of the part of the form it stands in, or the cell that names its rows ("Emergency contact"). */
  section?: string;
  /** How to write it, printed inside, below or behind: "MM/DD/YYYY", "years", "民國". */
  hint?: string;
  value?: string | boolean;
  options?: readonly string[];
  /** What is printed beside each option when `options` are names for programs. */
  optionLabels?: readonly string[];
  /** Boxes to tick that answer one question. `label` is then the text of the one box, `question` that of all. */
  group?: string;
  question?: string;
  /** Characters it takes at most; with `cells` one in each cell. */
  maxLength?: number;
  cells?: boolean;
  /** A date with places of its own for its parts, in the order of the form: 「　年　月　日」. */
  units?: readonly DateUnit[];
  multiline?: boolean;
  readOnly?: boolean;
  page?: number;
  /** Shares of the page (0..1). */
  box?: BoxOf;
  places?: readonly { page: number; box: BoxOf; option?: string }[];
}

/** What a blank asks for. Not everything here is on a card: some of it is known so that it is not mistaken for something else. */
export type Asked =
  | "name"
  | "familyName"
  | "givenName"
  | "middleName"
  | "middleInitial"
  | "latinName"
  | "latinFamilyName"
  | "latinGivenName"
  | "formerName"
  | "nameReading"
  | "title"
  | "sex"
  | "birthDate"
  | "age"
  | "birthPlace"
  | "nationality"
  | "address"
  | "street"
  | "houseNumber"
  | "unit"
  | "district"
  | "city"
  | "state"
  | "postalCode"
  | "cityLine"
  | "country"
  | "phone"
  | "mobile"
  | "homePhone"
  | "workPhone"
  | "fax"
  | "email"
  | "idNumber"
  | "passportNumber"
  | "passportExpiry"
  | "passportIssueDate"
  | "licenseNumber"
  | "licenseExpiry"
  | "expiry"
  | "issueDate"
  | "employer"
  | "occupation"
  | "today"
  | "signature"
  | "relationship";

export type Whose =
  /** The person the form is about. */
  | "own"
  /** Somebody else: emergency contact, parent, employer, witness. */
  | "other"
  /** The office fills it in. */
  | "office"
  /** It could be either. */
  | "unclear";

/** Why a value deserves a look before it is trusted. */
export type Doubt =
  /** The label says more than is understood. */
  | "label"
  /** It may be about somebody else. */
  | "person"
  /** The card's value is of another kind: a mobile number for "home phone", one address for two. */
  | "kind"
  /** Worked out from another value: the family name out of the whole name. */
  | "derived"
  /** Today's date. */
  | "today";

/** What was understood of one blank. */
export interface ReadBlank {
  name: string;
  asks: Asked | null;
  whose: Whose;
  /** 0..1 */
  confidence: number;
  /** The language its label is written in. */
  locale: Locale;
}

export interface FilledBlank extends ReadBlank {
  /** Ready to be put in: text for text fields and lists (one of `options`), `true` for a box to tick. null: stays empty. */
  value: string | boolean | null;
  /** With `units`: the text for each of them, in the same order. */
  parts?: string[];
  /** The value of the card it is made from. */
  key: CardKey | "today" | null;
  /** Good enough to stand without a second look. */
  sure: boolean;
  doubt?: Doubt;
  /** The form asks for it and the card doesn't have it yet. */
  missing?: CardKey;
}

export interface FormOptions {
  /** The user's country (ISO 3166: "TW", "US") or a `RegionCode` ("cn"). Settles what a form leaves open: the order of a date, whose ID number is meant. */
  region?: string;
  /** Language of the user; the form's own language comes from its labels. */
  locale?: Locale;
  /** YYYY-MM-DD. */
  today?: string;
}
