import { EAST } from "./east.ts";
import type { FormDoc } from "./mark.ts";
import { PLAIN } from "./plain.ts";
import { WEST } from "./west.ts";

export const FORMS: FormDoc[] = [...EAST, ...WEST, ...PLAIN];
export { PEOPLE } from "./cards.ts";
export { type FormDoc, readBlanks, type TrueBlank } from "./mark.ts";
