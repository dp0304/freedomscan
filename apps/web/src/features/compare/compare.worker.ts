/// <reference lib="webworker" />
/** A hundred pages take a second or two: long enough to be felt, so it happens off the page's thread. */
import { compareDocuments, type Comparison } from "@freedomscan/core/compare";
import { serve } from "../../lib/serve.ts";
import type { CompareJob } from "./work.ts";

serve<CompareJob, Comparison>(async ({ a, b, exact }) => compareDocuments(a, b, { exact }));
