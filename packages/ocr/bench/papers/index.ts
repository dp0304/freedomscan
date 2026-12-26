import type { Paper } from "./common.ts";
import { ar, fa } from "./arab.ts";
import { cn } from "./cn.ts";
import { ru, uk } from "./cyrl.ts";
import { hi } from "./deva.ts";
import { es } from "./es.ts";
import { el } from "./grek.ts";
import { hk } from "./hk.ts";
import { it } from "./it.ts";
import { kr } from "./kr.ts";
import { later } from "./later.ts";
import { neighbours, neighboursLater } from "./neighbours.ts";
import { pt } from "./pt.ts";
import { de, fr, jp } from "./rest.ts";
import { th } from "./thai.ts";
import { tonguesFifth } from "./tongues-fifth.ts";
import { tonguesFourth } from "./tongues-fourth.ts";
import { tonguesLater } from "./tongues-later.ts";
import { tonguesThird } from "./tongues-third.ts";
import { tw } from "./tw.ts";
import { us } from "./us.ts";

export * from "./common.ts";

export const PAPERS: readonly Paper[] = [...tw, ...cn, ...hk, ...us, ...jp, ...de, ...fr];
/** In the scripts whose readers are downloads: Cyrillic, Greek, Arabic, Devanagari, Thai. */
export const SCRIPT_PAPERS: readonly Paper[] = [...ru, ...uk, ...el, ...ar, ...fa, ...hi, ...th].map((p) => (p.type === "medical_record" ? { ...p, open: [...(p.open ?? []), "kind"] } : p));
/** More of those, written after the rules (see there). */
export const LATER_PAPERS: readonly Paper[] = later;
/** In the languages that share a script with those: Bulgarian, Serbian, Kazakh, Marathi … */
export const NEIGHBOUR_PAPERS: readonly Paper[] = [...neighbours, ...neighboursLater];
/** From Korea, Spain, Mexico, Colombia, Portugal, Brazil and Italy. A third of them (`held`) was not looked at while the rules were made. */
export const TONGUE_PAPERS: readonly Paper[] = [...kr, ...es, ...pt, ...it];
/** Forty more in these languages, written after the rules (see there). */
export const TONGUES_LATER: readonly Paper[] = tonguesLater;
/** … and another forty, after the rules had been widened by those. */
export const TONGUES_THIRD: readonly Paper[] = tonguesThird;
/** … and forty everyday ones after those. */
export const TONGUES_FOURTH: readonly Paper[] = tonguesFourth;
/** … and 28 from the drawer beside the bills, when the rules were done. */
export const TONGUES_FIFTH: readonly Paper[] = tonguesFifth;
