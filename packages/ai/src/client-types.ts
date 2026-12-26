/**
 * Public types of the client side of @freedomscan/ai: the user's own key or own model, called from
 * the phone or the browser. (The server-side router with quotas has its types in `types.ts`.)
 *
 * CONTRACT: the app's screens are built on these names. Additions are optional fields and new
 * exports only.
 */
import type { CoeditResult, DiffPart, GradeItem, GradeResult, OcrPage, PiiKind, ProofResult, TextPage } from "@freedomscan/core";
import type { Box, Citation, DocumentType, Edition, Locale } from "@freedomscan/schema";
import type { AiProvider, DocContext, FetchLike } from "./types.ts";

// ---------------------------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------------------------

export type AiPresetId =
  | "anthropic"
  | "openai"
  | "gemini"
  | "deepseek"
  | "qwen"
  | "zhipu"
  | "kimi"
  | "doubao"
  | "siliconflow"
  | "openrouter"
  /** Ollama on the user's computer. */
  | "ollama"
  /** LM Studio on the user's computer. */
  | "lmstudio"
  /** Any other OpenAI-compatible address. */
  | "custom";

export interface ModelChoice {
  /** Fast and cheap: names, short summaries, proofreading. */
  small?: string;
  /** Best quality: solving, grading, long documents, translation. */
  large?: string;
  /** Used instead of the two above when a picture is sent and they cannot see pictures. */
  vision?: string;
}

/** What the app stores (the key belongs in the secure store). */
export interface AiConnection {
  preset: AiPresetId;
  apiKey?: string;
  /** Needed for "custom"; for Ollama and LM Studio e.g. "192.168.1.20" (scheme, port and path are filled in). */
  baseUrl?: string;
  /** Overrides the preset's models. Needed for "custom", Ollama and LM Studio (pick from `listModels`). */
  models?: ModelChoice;
  /** What `testConnection` found out; store it with the connection and pass it back. */
  learned?: LearnedFacts;
}

export interface LearnedFacts {
  /** Model id → can it see pictures? */
  images?: Record<string, boolean>;
  /** Model id → context window in tokens. */
  context?: Record<string, number>;
  /** How this server takes a request for JSON. */
  json?: "schema" | "object" | "none";
}

export interface AiModel {
  id: string;
  /** Display name when the provider has one. */
  name?: string;
  /** true / false when known, undefined when only a test can tell. */
  images?: boolean;
  contextTokens?: number;
  free?: boolean;
}

export type LocalText = { en: string; "zh-Hant": string; "zh-Hans": string };

/** Where a provider processes what it is sent. "own" = the user's own computer. */
export type ProcessedIn = "us" | "eu" | "cn" | "sg" | "own" | "various" | "unknown";

export interface AiPreset {
  id: AiPresetId;
  /** "DeepSeek", 「通義千問」… */
  name: LocalText;
  api: "anthropic" | "openai" | "gemini" | "openai_compatible";
  /** Empty for "custom", Ollama and LM Studio. */
  baseUrl: string;
  /** Other official addresses; keys often work on only one of them. */
  otherBaseUrls?: { baseUrl: string; label: LocalText }[];
  /** Page where the user makes a key; null when no key is needed. */
  keyUrl: string | null;
  /** How to get a key, step by step. */
  keySteps: { en: string[]; "zh-Hant": string[]; "zh-Hans": string[] };
  /** What a key looks like, for the placeholder: "sk-ant-…". */
  keyExample?: string;
  /** Null: the user has to pick (see `listModels`). */
  models: { small: string | null; large: string | null; vision: string | null };
  /** Which models read pictures, in words. */
  imageModels: LocalText;
  /** Free use, if any. */
  free: LocalText | null;
  /** The provider may use what free users send to improve its products. */
  freeTierTrains?: boolean;
  processedIn: ProcessedIn;
  privacyUrl?: string;
  editions: Edition[];
  /** When the facts above were last checked against the provider's own pages (YYYY-MM-DD). */
  checkedAt: string;
}

export type ConnectionTest =
  | {
      ok: true;
      /** Round trip of the smallest possible request. */
      ms: number;
      model: string;
      /** Can the model that would be used for pictures see them? Undefined when not tested. */
      images?: boolean;
      /** Store this in `AiConnection.learned`. */
      learned: LearnedFacts;
    }
  | { ok: false; error: AiProblem };

/** An error in words for the user, with what to do about it. */
export interface AiProblem {
  kind: AiProblemKind;
  title: string;
  message: string;
  action: "check_key" | "add_credit" | "change_model" | "change_address" | "change_region" | "wait" | "retry" | "shorten" | "none";
  /** Page that helps (keys, billing). */
  url?: string;
  /** For "wait". */
  retryAfterMs?: number;
  /** What the provider said, without the key; for a "details" line. */
  detail?: string;
}

export type AiProblemKind =
  | "bad_key"
  | "no_credit"
  | "region_blocked"
  | "no_images"
  | "rate_limit"
  | "model_missing"
  | "too_long"
  | "refused"
  | "busy"
  | "timeout"
  | "offline"
  | "bad_address"
  | "bad_answer"
  | "cancelled"
  | "consent_needed"
  | "device_only"
  | "feature_off"
  | "bad_input"
  | "unknown";

// ---------------------------------------------------------------------------------------------
// Tasks: what goes in
// ---------------------------------------------------------------------------------------------

/** A picture to send: about 1500–2000 px on the long side is right for a page. */
export interface AiImage {
  mime: "image/jpeg" | "image/png" | "image/webp";
  /** Plain base64, no `data:` prefix. */
  base64: string;
  /** Pixel size; needed to turn the model's boxes into `Box`. */
  width: number;
  height: number;
  /** 1-based page this picture shows (default: position in the list). */
  page?: number;
}

/** Where the input came from; decides whether the user is asked first. */
export interface AiSource {
  documentId?: string;
  title?: string;
  type?: DocumentType;
  /** The document is marked sensitive (IDs, medical, tax, bank…). */
  sensitive?: boolean;
}

interface WithSource {
  /** Every document whose text or picture is in the input. */
  sources?: AiSource[];
}

export interface TextBlockIn {
  id: string;
  text: string;
  kind?: "heading" | "paragraph" | "list" | "row" | "cell" | "caption";
  page?: number;
}

export interface TranslateInput extends WithSource {
  blocks: TextBlockIn[];
  /** Locale code or a language name. */
  to: string;
  from?: string;
  glossary?: { from: string; to: string }[];
  tone?: "neutral" | "formal" | "casual";
  /** What this is: "menu of a noodle shop", "lease". Helps with short blocks. */
  about?: string;
}

export interface SolveInput extends WithSource {
  images?: AiImage[];
  text?: string;
  /** Which question, when the picture shows several: its number or its first words. */
  which?: string;
  subject?: string;
  /** "grade 5", 「國二」. */
  level?: string;
  /**
   * `answer`: short; `steps` (default): worked steps; `teach`: hints first, then steps; `hints`: hints
   * and knowledge points only, `answer` stays empty. `hints` also works where `solve` is switched off.
   */
  detail?: "answer" | "steps" | "teach" | "hints";
  /** An explanation that was not understood: it is explained another way, more simply. */
  again?: string;
}

export interface PracticeInput extends WithSource {
  /** The exercise to practise, as text. */
  question: string;
  subject?: string;
  level?: string;
  knowledgePoints?: string[];
  /** How many new exercises (default 3, at most 6). */
  count?: number;
}

export interface GradeInput extends WithSource {
  images: AiImage[];
  /** Recognised text of the same pages: exact boxes, and sums are checked on the device first. */
  pages?: OcrPage[];
  /** Sums that are judged already, in place of those `gradeArithmetic` finds in `pages`; an empty list: none. */
  sums?: readonly GradeItem[];
  subject?: string;
  level?: string;
  /** Answer key as text, if the user has one. */
  answers?: string;
}

export interface ProofreadInput extends WithSource {
  pages: TextPage[];
  /** `mistakes` (default): only what is wrong; `style`: clumsy wording too. */
  scope?: "mistakes" | "style";
  /** Words that are right although they look wrong (names, brands). */
  ignore?: string[];
}

export type PolishTone = "neutral" | "formal" | "friendly" | "concise" | "business" | "academic" | "simple";

export interface PolishInput extends WithSource {
  text: string;
  tone: PolishTone;
  /** The user's own wish: "shorter, for my landlord". */
  wish?: string;
}

export interface CoeditInput extends WithSource {
  pages: TextPage[];
  /** 「把所有日期改成 2027-01-15」, "change Smith to Smyth everywhere". */
  instruction: string;
}

export type BeautifyTemplate = "auto" | "letter" | "notice" | "minutes" | "contract" | "resume" | "report";

export interface BeautifyInput extends WithSource {
  text: string;
  template: BeautifyTemplate;
}

export interface SummarizeInput extends WithSource {
  pages: TextPage[];
  length?: "short" | "long";
}

export interface AskInput {
  question: string;
  documents: DocContext[];
  /** Earlier questions and answers of this conversation, oldest first. */
  history?: { question: string; answer: string }[];
}

/** One finding of the tamper check (`inspectTampering` in @freedomscan/imaging, `inspectPdf` in @freedomscan/pdf). */
export interface TamperFinding {
  /** "compression", "copied", "covered", "editor" …; several signs at one place joined by "+". */
  code: string;
  page?: number;
  box?: Box;
  /** 0..1 */
  score?: number;
  /** Anything else worth telling: the name of the program, the words before and after. */
  note?: string;
}

export interface ExplainTamperingInput extends WithSource {
  findings: TamperFinding[];
  images?: AiImage[];
  /** What the detector concluded overall. */
  level?: "none" | "look_closer" | "likely_edited";
}

export interface SuggestNameInput extends WithSource {
  text?: string;
  images?: AiImage[];
  type?: DocumentType;
  /** The name built by rules, if any. */
  current?: string;
}

export interface ReadFormulaInput extends WithSource {
  /** A picture for each formula, or whole pages. */
  images: AiImage[];
}

export interface AiInputs {
  translate: TranslateInput;
  solve: SolveInput;
  practice: PracticeInput;
  grade: GradeInput;
  proofread: ProofreadInput;
  polish: PolishInput;
  coedit: CoeditInput;
  beautify: BeautifyInput;
  summarize: SummarizeInput;
  ask: AskInput;
  explainTampering: ExplainTamperingInput;
  suggestName: SuggestNameInput;
  readFormula: ReadFormulaInput;
}

export type AiTaskName = keyof AiInputs;

// ---------------------------------------------------------------------------------------------
// Tasks: what comes out
// ---------------------------------------------------------------------------------------------

export interface TranslatedBlock {
  id: string;
  /** The original text, so that both can be shown (`bilingualText`). */
  source: string;
  text: string;
  /** `kept`: nothing to translate (numbers, codes, already that language); `failed`: the model skipped it, `text` is the original. */
  status: "done" | "kept" | "failed";
}

export interface TranslateResult {
  /** Same ids and order as the input. While streaming: only the finished ones. */
  blocks: TranslatedBlock[];
}

export interface SolveResult {
  /** `retake`: the picture can't be read, see `retake`; `no_question`: there is nothing to solve. */
  status: "solved" | "retake" | "no_question";
  /** Subject id from core's `SUBJECTS`, or the model's own word for it. */
  subject: string;
  /** The question as text. Maths is LaTeX between `$…$` or `$$…$$` in all text fields. */
  question: string;
  steps: { title?: string; text: string }[];
  answer: string;
  knowledgePoints: string[];
  sure: "high" | "medium" | "low";
  /** What to do for a better picture. */
  retake?: { reason: "blurry" | "dark" | "glare" | "cut_off" | "too_small" | "unreadable"; message: string };
  /** Other questions in the picture; pass `number` or `text` as `which` to solve one. */
  others: { number?: string; text: string }[];
}

export interface PracticeResult {
  /** New exercises of the same kind. Where solving is switched off, `answer` is always empty. */
  exercises: { text: string; hint: string; answer: string }[];
}

export type { GradeResult, ProofResult, CoeditResult };

export interface PolishResult {
  text: string;
  /** From the original to `text`, for showing what changed. */
  diff: DiffPart[];
  /** Numbers, dates and amounts that the new text lost or added: show them, the user decides. */
  facts: { missing: string[]; added: string[] };
}

export type StyledBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string; align?: "left" | "center" | "right"; indent?: boolean }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; header?: string[]; rows: string[][] }
  /** Label and value lines: "Date: …", 「主席：…」. */
  | { type: "fields"; items: { label: string; value: string }[] }
  | { type: "signature"; parties: { role?: string; name?: string; date?: string }[] }
  | { type: "divider" };

export interface StyledDocument {
  template: Exclude<BeautifyTemplate, "auto">;
  title: string;
  blocks: StyledBlock[];
}

export interface BeautifyResult {
  document: StyledDocument;
  facts: { missing: string[]; added: string[] };
}

export interface SummarizeResult {
  /** One or two sentences. */
  summary: string;
  points: { text: string; page?: number }[];
  /** Deadlines and things to do found in the text. */
  todos: { text: string; date?: string; page?: number }[];
}

export interface AskResult {
  text: string;
  citations: Citation[];
  notFound: boolean;
}

export interface ExplainTamperingResult {
  /** Two or three careful sentences. Never says that somebody forged something. */
  summary: string;
  points: { text: string; weight: "strong" | "weak"; page?: number; box?: Box; code?: string }[];
  /** What the user can do: ask for the original, call the issuer… */
  advice: string[];
}

export interface SuggestNameResult {
  /** File names without extension, best first, already safe for every file system. */
  names: string[];
}

export interface ReadFormulaResult {
  /** In reading order. `latex` has no dollar signs around it; `image` is the index of its picture. */
  formulas: { latex: string; image: number }[];
}

export interface AiOutputs {
  translate: TranslateResult;
  solve: SolveResult;
  practice: PracticeResult;
  grade: GradeResult;
  proofread: ProofResult;
  polish: PolishResult;
  coedit: CoeditResult;
  beautify: BeautifyResult;
  summarize: SummarizeResult;
  ask: AskResult;
  explainTampering: ExplainTamperingResult;
  suggestName: SuggestNameResult;
  readFormula: ReadFormulaResult;
}

/** Comes with every result. */
export interface AiMeta {
  /** Always show `notice` next to the result. */
  aiGenerated: boolean;
  /** 「由 AI 產生，可能有錯」; empty when no model was used. */
  notice: string;
  provider: string;
  model: string;
  /** Tokens and calls used, as far as the provider tells. */
  usage: { calls: number; inputTokens?: number; outputTokens?: number };
  warnings: AiOutputWarning[];
}

export type AiOutputWarning =
  /** The model stopped at its output limit; the end is missing. */
  | "truncated"
  /** Some parts could not be done (blocks with status "failed", pages without an answer). */
  | "incomplete"
  /** Numbers or dates differ from the original. */
  | "facts_changed"
  /** An answer without a source. */
  | "no_citations"
  /** The text was too long for the model; only the most relevant pages were read. */
  | "partly_read";

export type WithMeta<T> = T & { meta: AiMeta };

// ---------------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------------

export interface AiFeatureFlags {
  /** 搜題. Regulated in mainland China: off in the CN edition. */
  solve: boolean;
  /** 批改 with a model. The offline check of sums is not affected. */
  grade: boolean;
}

export interface AiClientOptions {
  connection: AiConnection;
  /** React Native: pass `fetch` from "expo/fetch", which can stream. Default: the global one. */
  fetch?: FetchLike;
  /** Language of results, notices and errors (default "en"). */
  locale?: Locale;
  edition?: Edition;
  /** Overrides what the edition allows. */
  features?: Partial<AiFeatureFlags>;
  /** "ask" (default) or never send sensitive documents to anyone. */
  sensitivePolicy?: "ask" | "device_only";
  /** Give up when nothing arrives for this long (default 90 s). */
  timeoutMs?: number;
  /** `onPartial` is called at most this often (default 80 ms). */
  partialMs?: number;
  /** Instead of the built-in HTTP adapters: for tests (`fakeProvider`) and gateways. */
  provider?: AiProvider;
}

export interface TaskOptions<P> {
  signal?: AbortSignal;
  /** Called while the answer arrives, with the result so far (same shape, still incomplete). */
  onPartial?: (partial: P) => void;
  /** For long documents: parts done and parts in total. */
  onProgress?: (done: number, total: number) => void;
  /** The user has agreed to send a sensitive document. */
  consentSensitive?: boolean;
  /** Default: what suits the task. */
  quality?: "fast" | "best";
  /** Language of the result, if not the client's. */
  locale?: Locale;
}

/** For the sheet that says what is sent and where, before anything is sent. */
export interface SendPreview {
  provider: string;
  /** "api.deepseek.com" */
  host: string;
  processedIn: ProcessedIn;
  /** The user's own computer in the same network. */
  local: boolean;
  /** false: plain http inside the local network. */
  encrypted: boolean;
  model: string;
  images: number;
  characters: number;
  /** Calls the task will need. */
  calls: number;
  /** Nothing is sent: rules on the device can do it. */
  offline: boolean;
  sensitive: boolean;
  /** Personal numbers found in the text, by kind. */
  personalData: { kind: PiiKind; count: number }[];
  /** Ask the user, then pass `consentSensitive: true`. */
  needsConsent: boolean;
  /** Why the task cannot run at all. */
  blocked?: AiProblem;
  /** All of this in one or two sentences. */
  text: string;
}

export interface AiClient {
  readonly connection: AiConnection;
  readonly features: AiFeatureFlags;
  /** Same as the methods below, by name. Rejects with an `AiError`-family error; use `explainError`. */
  run<K extends AiTaskName>(task: K, input: AiInputs[K], options?: TaskOptions<AiOutputs[K]>): Promise<WithMeta<AiOutputs[K]>>;
  /** What `run` would send, and where. Sends nothing. */
  preview<K extends AiTaskName>(task: K, input: AiInputs[K], options?: { quality?: "fast" | "best"; locale?: Locale }): SendPreview;
  translate(input: TranslateInput, options?: TaskOptions<TranslateResult>): Promise<WithMeta<TranslateResult>>;
  solve(input: SolveInput, options?: TaskOptions<SolveResult>): Promise<WithMeta<SolveResult>>;
  practice(input: PracticeInput, options?: TaskOptions<PracticeResult>): Promise<WithMeta<PracticeResult>>;
  grade(input: GradeInput, options?: TaskOptions<GradeResult>): Promise<WithMeta<GradeResult>>;
  proofread(input: ProofreadInput, options?: TaskOptions<ProofResult>): Promise<WithMeta<ProofResult>>;
  polish(input: PolishInput, options?: TaskOptions<PolishResult>): Promise<WithMeta<PolishResult>>;
  coedit(input: CoeditInput, options?: TaskOptions<CoeditResult>): Promise<WithMeta<CoeditResult>>;
  beautify(input: BeautifyInput, options?: TaskOptions<BeautifyResult>): Promise<WithMeta<BeautifyResult>>;
  summarize(input: SummarizeInput, options?: TaskOptions<SummarizeResult>): Promise<WithMeta<SummarizeResult>>;
  ask(input: AskInput, options?: TaskOptions<AskResult>): Promise<WithMeta<AskResult>>;
  explainTampering(input: ExplainTamperingInput, options?: TaskOptions<ExplainTamperingResult>): Promise<WithMeta<ExplainTamperingResult>>;
  suggestName(input: SuggestNameInput, options?: TaskOptions<SuggestNameResult>): Promise<WithMeta<SuggestNameResult>>;
  readFormula(input: ReadFormulaInput, options?: TaskOptions<ReadFormulaResult>): Promise<WithMeta<ReadFormulaResult>>;
}

// ---------------------------------------------------------------------------------------------
// Hand-off (no key)
// ---------------------------------------------------------------------------------------------

export interface Handoff {
  /** Title for the share sheet. */
  title: string;
  /** Ready to paste into any AI app. */
  prompt: string;
  /** Files to attach, in this order: pictures by page, or text that is too long for the prompt. */
  attachments: ({ kind: "image"; page: number } | { kind: "text"; name: string; text: string })[];
  /** One sentence: what to do, and that the other app gets the text and pictures. */
  hint: string;
  /** The user should be asked first (sensitive document). */
  needsConsent: boolean;
}
