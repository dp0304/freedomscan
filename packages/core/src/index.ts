/**
 * @freedomscan/core — the document "brain" (§8.3 steps 4–9, §8.8, §8.13, §8.6, §8.15).
 * Pure TypeScript, no I/O, runs on device (React Native / Hermes), in browsers and on the server.
 *
 * The names exported here are what the other packages and the apps rely on: change one together with its users.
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
export { isFirmName, isNameInEmail } from "./extract/misc.ts";
export { guessLocale, placeOf, type Place } from "./util/place.ts";
export { calendarOf, type Calendar } from "./scripts/calendar.ts";
export { THOUSANDTHS } from "./scripts/countries.ts";
export { hasOtherLetters, OTHER_LETTERS, ownLetters, scriptOfWord, writingOf, type ScriptId, type Writing } from "./scripts/letters.ts";
export { withoutStampWords } from "./extract/stamp.ts";
export { isTransfer } from "./extract/receipt.ts";
export { isNobody } from "./extract/nobody.ts";
export { SUBJECTS, matchSubject, subjectId, subjectName, type Subject } from "./subjects.ts";

// Naming (App. B) ------------------------------------------------------------------------------------
export { TYPE_WORDS, buildDocumentName, buildDocumentTitle, sanitizeFileName, uniqueFileName } from "./naming.ts";

// Filing, folders, rules (§7.3, §8.8.5) ----------------------------------------------------------------
export {
  amountOf,
  applyRule,
  conditionMatches,
  defaultFolderKeyFor,
  evaluateRules,
  knownPeople,
  knownSenders,
  normalizeVendor,
  NOTHING_ASKED,
  peopleOf,
  planDefaultFolders,
  proposalKey,
  ruleAsks,
  ruleConditions,
  ruleLike,
  ruleMatches,
  rulesInOrder,
  senderOf,
  suggestRule,
  withNewRule,
  type FiledByHand,
  type KnownName,
  type RuleAsks,
} from "./filing.ts";
export {
  askedNow,
  exampleRules,
  handAfter,
  isUsualPlace,
  noHabits,
  noteOf,
  parseHabits,
  proposalAfter,
  ruledAfter,
  turnedDown,
  withMoves,
  withoutMoves,
  type FiledPaper,
  type FilingHabits,
  type FilingPlace,
  type MoveNote,
  type ProposedRule,
} from "./filing-habits.ts";
export { amountText, asksText, isShopRule, offerText, ruleText, type RuleWordKey, type RuleWords } from "./filing-words.ts";
export { commonNames, nameMeant, personMatches, sameSender, senderKey, senderMatches } from "./senders.ts";

// Sensitivity & PII (§9.1, §8.4) -----------------------------------------------------------------------
export {
  cardBrand,
  cnResidentIdInfo,
  defaultSensitivity,
  detectPii,
  isValidCnResidentId,
  isValidIban,
  isValidHkId,
  isValidTwNationalId,
  isValidUsSsn,
  luhnValid,
  maskValue,
  redactText,
  twNationalIdSex,
} from "./pii.ts";
export { PRIVATE_KINDS, detectPrivate, privateMayHide, type PrivateKind, type PrivateMatch } from "./private.ts";
export { personNames } from "./people.ts";

// Duplicates (§8.3 step 8) -----------------------------------------------------------------------------
export { contentHash, findDuplicates, hammingDistance, normalizeText, simhash } from "./dedupe.ts";

// Reminders (§8.15) ------------------------------------------------------------------------------------
export { fireDates, generateReminders, leadTimeDate, matchReminders, nextFireDate, remindersAfter } from "./reminders.ts";
export { calendarFile, type CalendarDay } from "./calendar-file.ts";

// Search (§8.8.4) --------------------------------------------------------------------------------------
export { FIELD_ALIASES, SearchIndex, documentTypeWords, findWord, matchesFilters, parseSearchQuery, resolveDocumentType, searchFold, searchSnippets, searchText, searchVariants, tokenize } from "./search.ts";
export { answerScore, answerSentence, bestAnswers, isTimely, readSentence, type Answer, type SearchedText, type Sentence } from "./sentence.ts";

// Packets (§8.13) & mistakes (§8.6) -------------------------------------------------------------------
export { isPacketComplete, matchPacket } from "./packets.ts";
export { dueMistakes, mistakeFields, mistakeTitle, newMistakeSchedule, scheduleReview, type MistakeDraft } from "./mistakes.ts";

// Homework grading without a model (批改) -------------------------------------------------------------
export type { GradeItem, GradeKind, GradeResult, GradeSource, GradeSummary, GradeVerdict } from "./grade/types.ts";
export { hanFold } from "./util/hanfold.ts";
export { gradeArithmetic, mergeGrades, solveArithmetic, summarizeGrades } from "./grade/index.ts";

// Proofreading and find-all without a model (糾錯, 協改) -----------------------------------------------
export type {
  CoeditCommand,
  CoeditResult,
  DiffPart,
  FindQuery,
  FoundText,
  ProofEdit,
  ProofKind,
  ProofOptions,
  ProofResult,
  ProofSeverity,
  TextEdit,
  TextPage,
  TextSpan,
} from "./proof/types.ts";
export {
  amountToWords,
  applyEdits,
  applyEditsToPages,
  coeditByRules,
  diffText,
  findAll,
  isValidCnCreditCode,
  isValidIsbn,
  isValidTwBusinessId,
  mergeProof,
  parseAmountWords,
  parseCoeditCommand,
  planReplace,
  proofread,
  toDoc,
} from "./proof/index.ts";

// Forms: whose value goes into which blank, and the cards the values come from (§8.14) -------------------
export { CARD_SOURCES, cardChoices, cardOffers, countryOf, dateFor, fillFromCard, isOpenForm, isSensitiveKey, learnFromForm, readForm, takesDate, type Asked, type CardChoice, type CardKey, type CardOffer, type DateUnit, type Doubt, type FilledBlank, type FormBlank, type FormCard, type FormOptions, type ReadBlank, type Whose } from "./forms/index.ts";

// Pipeline, sidecars, export, ids --------------------------------------------------------------------
export { DEFAULT_FOLDER_NAMES, defaultFolderPath, documentDateFor, processCapture } from "./pipeline.ts";
export { csvCell, toCsvIndex, toSidecarMarkdown, yamlScalar } from "./sidecar.ts";
export { isUlid, newId, ulidTime } from "./ulid.ts";
export { sha256Hex } from "./util/sha256.ts";

// Folding, dates and amounts for readers of printed documents (@freedomscan/ocr) ------------------------
export { fold1to1, toHalfWidth } from "./util/text.ts";
export { toTraditional } from "./proof/script.ts";
export { dateOrderFor, findDates, findYearlessDates, paperDateOrder, type DateMatch, type DateOrder, type PaperDateOrder } from "./util/dates.ts";
export { isPaperTitle, withoutPaperTitle } from "./util/title.ts";
export { inferCurrency, isYenOrYuanOpen, isZeroDecimalCurrency, parseAmount, yenOrYuan } from "./util/money.ts";
export { typedNumber } from "./typed.ts";
