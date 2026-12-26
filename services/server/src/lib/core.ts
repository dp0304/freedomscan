import * as core from "@freedomscan/core";
import type { CalendarDay, ParsedQuery, PlannedFolder, RuleSubject, PacketCandidate, ReviewOutcome } from "@freedomscan/core";
import type {
  DocumentMeta,
  DocumentType,
  FilingRule,
  Locale,
  Mistake,
  PacketItem,
  PacketTemplate,
  Reminder,
  ReminderSpec,
  Sensitivity,
  UseCase,
} from "@freedomscan/schema";
import { isoDate } from "../util/time.ts";

/** The part of @freedomscan/core the server uses. `today`: which day it is for the person it is about (services/days.ts). */
export interface CoreLib {
  planDefaultFolders(uses: UseCase[], year: number): PlannedFolder[];
  /** `locale`: who writes "1.234" for more than a thousand. Left out for an AI, which writes numbers like a program. */
  parseSearchQuery(q: string, locale?: Locale): ParsedQuery;
  /** The first rule that is switched on and fits. */
  evaluateRules(subject: RuleSubject, rules: FilingRule[]): FilingRule | null;
  /** Whether this one fits, switched on or not. */
  ruleMatches(subject: RuleSubject, rule: FilingRule): boolean;
  generateReminders(doc: Pick<DocumentMeta, "type" | "fields" | "documentDate">, today: string): ReminderSpec[];
  /** After a change of the document, or with the list as somebody has just made it (`wanted`). */
  remindersAfter(prev: DocumentMeta, next: DocumentMeta, today: string, wanted?: ReminderSpec[]): ReminderSpec[];
  /** Which of `had` each of them was in the version before. */
  matchReminders(specs: readonly ReminderSpec[], had: readonly Reminder[], documentTitle: string): (Reminder | undefined)[];
  calendarFile(days: readonly CalendarDay[], opts: { now: Date; host: string; name: string }): string;
  /** The days on which somebody is to hear of a reminder, the first one first. */
  reminderDays(spec: Pick<ReminderSpec, "dueDate" | "leadTimes">): string[];
  scheduleReview(
    m: Pick<Mistake, "status" | "step" | "nextReviewDate">,
    outcome: ReviewOutcome,
    today: string,
  ): Pick<Mistake, "status" | "step" | "nextReviewDate">;
  matchPacket(template: PacketTemplate, docs: PacketCandidate[], today: string): PacketItem[];
  defaultSensitivity(type: DocumentType, folderSensitive: boolean): Sensitivity;
  sanitizeFileName(name: string, maxLength?: number): string;
  uniqueFileName(name: string, taken: Iterable<string>): string;
  toCsvIndex(metas: DocumentMeta[]): string;
  maskValue(value: string, visible?: number): string;
  /** A number as people write it: "12,50", "1.234,56". */
  typedNumber(text: string, locale: Locale): number | null;
}

/** Core asks the clock of the machine which day it is: a moment at which it says this one. */
const on = (day: string): Date => new Date(`${day}T12:00:00`);

export function createCoreLib(): CoreLib {
  return {
    planDefaultFolders: (uses, year) => core.planDefaultFolders(uses, { year }),
    parseSearchQuery: core.parseSearchQuery,
    evaluateRules: core.evaluateRules,
    ruleMatches: core.ruleMatches,
    generateReminders: (doc, today) => core.generateReminders(doc, { now: on(today) }),
    remindersAfter: (prev, next, today, wanted) => core.remindersAfter(prev, next, { now: on(today), ...(wanted ? { wanted } : {}) }),
    matchReminders: core.matchReminders,
    calendarFile: core.calendarFile,
    reminderDays: (spec) => core.fireDates({ ...spec, enabled: true }, new Date(0), { hour: 0, utcOffsetMinutes: 0 }).map(isoDate),
    scheduleReview: core.scheduleReview,
    matchPacket: (template, docs, today) => core.matchPacket(template, docs, { now: on(today) }),
    defaultSensitivity: core.defaultSensitivity,
    sanitizeFileName: core.sanitizeFileName,
    uniqueFileName: core.uniqueFileName,
    toCsvIndex: core.toCsvIndex,
    maskValue: core.maskValue,
    typedNumber: core.typedNumber,
  };
}
