/**
 * @freedomscan/core — the document "brain" (§8.3 steps 4–9, §8.8, §8.13, §8.6, §8.15).
 * Pure TypeScript, no I/O, runs on device (React Native / Hermes), in browsers and on the server.
 *
 * CONTRACT: the exported names and signatures below are relied on by other workstreams.
 * Additions are optional parameters and new exports only.
 */

// Types --------------------------------------------------------------------------------------------
export type {
  Classification,
  DuplicateMatch,
  IndexedDocument,
  LocalSearchHit,
  MoveEvent,
  MrzResult,
  NamingInput,
  OcrLine,
  OcrPage,
  OcrWord,
  PacketCandidate,
  ParsedQuery,
  PiiKind,
  PiiMatch,
  PlannedFolder,
  ProcessedCapture,
  ReviewOutcome,
  RuleSubject,
} from "./types.ts";

// Classification & extraction (§8.2, App. A) ---------------------------------------------------------
export { classifyDocument } from "./classify.ts";
export { extractFields, KEY_FIELDS, missingKeyFields } from "./extract/index.ts";
export { findMrz, mrzCheckDigit, normalizeMrzLine, parseMrz } from "./mrz.ts";
export { guessLocale } from "./extract/misc.ts";
export { SUBJECTS, matchSubject, subjectId, subjectName, type Subject } from "./subjects.ts";

// Naming (App. B) ------------------------------------------------------------------------------------
export { TYPE_WORDS, buildDocumentName, buildDocumentTitle, sanitizeFileName, uniqueFileName } from "./naming.ts";

// Filing, folders, rules (§7.3, §8.8.5) ----------------------------------------------------------------
export { conditionMatches, defaultFolderKeyFor, evaluateRules, normalizeVendor, planDefaultFolders, ruleMatches, suggestRule } from "./filing.ts";

// Sensitivity & PII (§9.1, §8.4) -----------------------------------------------------------------------
export {
  cardBrand,
  cnResidentIdInfo,
  defaultSensitivity,
  detectPii,
  isValidCnResidentId,
  isValidIban,
  isValidTwNationalId,
  isValidUsSsn,
  luhnValid,
  maskValue,
  redactText,
  twNationalIdSex,
} from "./pii.ts";

// Duplicates (§8.3 step 8) -----------------------------------------------------------------------------
export { contentHash, findDuplicates, hammingDistance, normalizeText, simhash } from "./dedupe.ts";

// Reminders (§8.15) ------------------------------------------------------------------------------------
export { generateReminders, leadTimeDate, nextFireDate } from "./reminders.ts";

// Search (§8.8.4) --------------------------------------------------------------------------------------
export { FIELD_ALIASES, SearchIndex, matchesFilters, parseSearchQuery, resolveDocumentType, searchFold, tokenize } from "./search.ts";

// Packets (§8.13) & mistakes (§8.6) -------------------------------------------------------------------
export { isPacketComplete, matchPacket } from "./packets.ts";
export { dueMistakes, newMistakeSchedule, scheduleReview } from "./mistakes.ts";

// Pipeline, sidecars, export, ids --------------------------------------------------------------------
export { DEFAULT_FOLDER_NAMES, defaultFolderPath, documentDateFor, processCapture } from "./pipeline.ts";
export { csvCell, toCsvIndex, toSidecarMarkdown, yamlScalar } from "./sidecar.ts";
export { isUlid, newId, ulidTime } from "./ulid.ts";
export { sha256Hex } from "./util/sha256.ts";
