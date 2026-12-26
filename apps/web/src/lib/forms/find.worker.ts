/// <reference lib="webworker" />
/** Finds the blanks of a page (@freedomscan/ocr/blanks), off the page's thread. */
import { findBlanks, type PageBlanks } from "@freedomscan/ocr/blanks";
import { serve } from "../serve.ts";
import type { FindJob } from "./find.ts";

serve<FindJob, PageBlanks>(async ({ region, ...page }) => findBlanks(page, { region }));
