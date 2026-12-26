import type { Locale } from "@freedomscan/schema";
import type { z } from "zod";
import type { AiImage, AiInputs, AiOutputs, AiOutputWarning, AiTaskName } from "../client-types.ts";
import type { Effort } from "../types.ts";

/** What a task may know about where it runs. */
export interface TaskContext {
  locale: Locale;
  model: string;
  /** Tokens the model can take. */
  context: number;
  /** A home computer: slow, small window, one call at a time. */
  local: boolean;
  /** Solving exercises is allowed in this edition. */
  solving: boolean;
  /** The pictures of the input are sent. false: there are none, or the model cannot see and the task goes on without. */
  pictures: boolean;
}

export interface JsonCall<S extends z.ZodType> {
  /** Short name for the schema, letters only. */
  name: string;
  schema: S;
  system: string;
  user: string;
  images?: AiImage[];
  effort?: Effort;
  maxTokens?: number;
  /** The answer so far, already in shape; `complete` is false while the last item may still grow. */
  onPartial?: (value: z.infer<S>, complete: boolean) => void;
  /** Answers in the right shape that are useless all the same are asked for once more. */
  valid?: (value: z.infer<S>) => boolean;
}

export interface TextCall {
  system: string;
  user: string;
  history?: { question: string; answer: string }[];
  effort?: Effort;
  maxTokens?: number;
  onPartial?: (text: string) => void;
}

/** Hands of a running task. */
export interface TaskRun<O> extends TaskContext {
  json<S extends z.ZodType>(call: JsonCall<S>): Promise<z.infer<S>>;
  text(call: TextCall): Promise<string>;
  /** The result so far, for the screen. */
  emit(partial: O): void;
  progress(done: number, total: number): void;
  warn(warning: AiOutputWarning): void;
  /** The user cancelled, or an error came up after which no further call can work. */
  stopped(): boolean;
  /** Several calls at a time. A failed part becomes undefined and "incomplete"; when all fail, so does the task. */
  each<T, R>(parts: readonly T[], fn: (part: T, index: number) => Promise<R>): Promise<(R | undefined)[]>;
}

export interface SendPlan {
  /** All text that leaves the device. */
  text: string;
  images: AiImage[];
  calls: number;
  /** Documents that are really read, when a task chooses among them. */
  documentIds?: string[];
}

export interface Task<K extends AiTaskName> {
  quality(input: AiInputs[K]): "fast" | "best";
  /** Throws `AiInputError` when there is nothing to work on. */
  check(input: AiInputs[K]): void;
  /** There is enough text to go on when the model cannot see the pictures. */
  withoutPictures?(input: AiInputs[K]): boolean;
  /** A result without any model, if rules can do it. */
  offline?(input: AiInputs[K], c: { locale: Locale }): AiOutputs[K] | null;
  plan(input: AiInputs[K], c: TaskContext): SendPlan;
  run(input: AiInputs[K], c: TaskRun<AiOutputs[K]>): Promise<AiOutputs[K]>;
}
