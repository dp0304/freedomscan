/** A form while it is filled in: its blanks, page by page as they are found, what stands in them, and what a data card has for them. */
import { useEffect, useMemo, useRef, useState } from "react";
import { cardChoices, type CardKey, type CardOffer, dateFor, type Doubt, type FormOptions, readForm } from "@freedomscan/core";
import { type BlankValue, choiceValue, countBlanks, dayBlanks, type FormCount, hasFields, heldBy, isFillable, isFilled, neighbour, newsFor, planCard } from "@freedomscan/core/sheet";
import type { DocPage } from "@freedomscan/ocr";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { FormField } from "@freedomscan/pdf";
import type { ProfileCard } from "@freedomscan/schema";
import { type FormPage, formPage, freeBlank } from "@freedomscan/studio/forms";
import { type Reading, useReading } from "../../../components/Reading.tsx";
import { useToolRunner, type PdfSource } from "../common.tsx";
import { type Answers, dropStep, firstStep, type Ink, NOTHING, type Shift, step, stepBack, stepForward, withAnswer, withBlank, withShift, withSignature } from "./answers.ts";
import { type Edges, tickWords } from "./look.ts";

export interface FormSheet {
  /** From 1. */
  n: number;
  /** `none`: there is nothing to fill in, or nobody could look. It can still be written on. */
  status: "waiting" | "ready" | "none" | "sideways";
  blanks: readonly FoundBlank[];
  /** Where the words of its boxes to tick are printed. */
  words: ReadonlyMap<string, Edges>;
  page: FormPage;
}
/** An A4 page with ordinary print, until it is known better. */
const USUAL: FormPage = formPage(1000, 1414, 0.0125);

export interface Choice {
  value: BlankValue;
  text: string;
  key: CardKey | "today";
  /** From the card of somebody else, as for an emergency contact. */
  who?: ProfileCard;
}

export interface Form {
  reading: Reading;
  /** Still looking at pages. */
  busy: boolean;
  error: string | null;
  sheets: readonly FormSheet[];
  /** Null until the file has been looked into. */
  fields: readonly FormField[] | null;
  /** It came with fields to fill in. */
  fillable: boolean;
  /** Of all pages, in reading order. */
  blanks: readonly FoundBlank[];
  /** With those that were added by hand. */
  all: readonly FoundBlank[];
  answers: Answers;
  valueOf(b: FoundBlank): BlankValue;
  count: FormCount;
  pageOf(n: number): FormPage;
  /** Pages that were only a picture, as they were read here. */
  read: ReadonlyMap<number, DocPage>;
  write(b: FoundBlank, value: BlankValue): void;
  sign(b: FoundBlank, ink: Ink): void;
  /** A blank where somebody clicked, in shares of the page. */
  add(page: number, x: number, y: number): FoundBlank;
  drop(b: FoundBlank): void;
  move(b: FoundBlank, to: Shift): void;
  /** The end of a run of typing or moving: what comes next is a step of its own. */
  settle(): void;
  undo: (() => void) | null;
  redo: (() => void) | null;
  /** Puts what the card has into every blank that is still empty. How many it were. */
  apply(card: ProfileCard): number;
  choices(b: FoundBlank, cards: readonly ProfileCard[], mine: ProfileCard | null): Choice[];
  isDay(b: FoundBlank): boolean;
  day(b: FoundBlank, iso: string): BlankValue | null;
  doubts: readonly { blank: FoundBlank; doubt: Doubt }[];
  /** What the form asks for and the card did not have. */
  missing: readonly CardKey[];
  /** What was typed here and this card (null: no card at all) doesn't know yet. */
  news(card: ProfileCard | null): readonly CardOffer[];
  next(from: FoundBlank | null, by?: 1 | -1): FoundBlank | null;
  /** Something was filled in here. */
  begun: boolean;
}

export function useForm(src: PdfSource, opts: FormOptions & { region: string }): Form {
  const reading = useReading();
  const { run, error } = useToolRunner();
  const [fields, setFields] = useState<readonly FormField[] | null>(null);
  const [sheets, setSheets] = useState<readonly FormSheet[]>(() => Array.from({ length: src.pages }, (_, i) => ({ n: i + 1, status: "waiting", blanks: [], words: new Map(), page: USUAL })));
  const [read, setRead] = useState<ReadonlyMap<number, DocPage>>(new Map());
  const [steps, setSteps] = useState(() => firstStep(NOTHING));
  const [doubts, setDoubts] = useState<ReadonlyMap<string, Doubt>>(new Map());
  const [missing, setMissing] = useState<readonly CardKey[]>([]);
  const { region } = opts;

  const latest = useRef(reading);
  latest.current = reading;
  useEffect(() => {
    let gone = false;
    void run(() =>
      latest.current.run(async (signal) => {
        const [{ listFormFields }, { openDocument }, { openPdf }, { blanksOn }] = await Promise.all([import("@freedomscan/pdf"), import("../../../lib/read/document.ts"), import("../../../lib/pdfjs.ts"), import("../../../lib/forms/find.ts")]);
        const own = await listFormFields(src.bytes);
        signal.throwIfAborted();
        setFields(own);
        const show = (n: number, sheet: Partial<FormSheet>) => gone || setSheets((old) => old.map((s) => (s.n === n ? { ...s, ...sheet } : s)));
        const doc = await openDocument(src.bytes, signal);
        const pdf = await openPdf(src.bytes);
        try {
          const find = async (p: DocPage) => {
            const { page: n, width, height } = p;
            if (p.rotation !== 0 && !hasFields(own, n)) return show(n, { status: "sideways", page: formPage(width, height, 0.0125) });
            // The fields of the other pages count as well: behind a form that has them all come its instructions.
            const { blanks, textSize } = await blanksOn(pdf, p, own, region, signal);
            signal.throwIfAborted();
            show(n, { status: blanks.length ? "ready" : "none", blanks, words: tickWords(blanks, p), page: formPage(width, height, textSize) });
          };
          const { pages } = doc.document;
          setRead(doc.read);
          // What the file says about its fields is enough for a page without print.
          const unread = doc.unread.filter((n) => !hasFields(own, n));
          for (const p of pages) if (!unread.includes(p.page)) await find(p);
          if (!unread.length) return;
          try {
            if (await latest.current.ready(unread.length, signal)) {
              const total = pages.length;
              for (const [i, n] of unread.entries()) {
                const at = (f: number) => latest.current.progress(n, total, (i + f) / unread.length);
                at(0);
                await find(await doc.readPage(n, { signal, onProgress: (f) => at(0.9 * f) }));
              }
              const rest = () => doc.readRest({ signal, onProgress: (page, _of, done) => latest.current.progress(page, total, done) });
              await rest();
              // Only now it shows that some of it is in another script.
              while (doc.lacks && (await latest.current.learn(doc.lacks, signal))) {
                const before = doc.read;
                await rest();
                for (const [n, p] of doc.read) if (before.get(n) !== p) await find(p);
              }
            }
          } finally {
            if (!gone) {
              setRead(doc.read);
              // Not looked at, by the reader's own wish: it can be written on all the same.
              setSheets((old) => old.map((s) => (s.status === "waiting" ? { ...s, status: "none" } : s)));
            }
          }
        } finally {
          await Promise.all([doc.close(), pdf.loadingTask.destroy()]);
        }
      }),
    );
    return () => {
      gone = true;
    };
    // A new file is a new form: the bench is mounted again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const blanks = useMemo(() => sheets.flatMap((s) => s.blanks), [sheets]);
  // What the file came with stands in its fields until somebody changes it.
  const held = useMemo(() => new Map(blanks.flatMap((b) => (b.field === undefined ? [] : [[b.name, heldBy(b, fields ?? [])] as const]))), [blanks, fields]);
  const answers = useMemo((): Answers => ({ ...steps.now, values: new Map([...held, ...steps.now.values]) }), [steps.now, held]);
  const all = useMemo(() => [...blanks, ...answers.free], [blanks, answers.free]);
  // A field that shows its answer in several places asks once.
  const asked = useMemo(() => blanks.filter((b) => !b.again), [blanks]);
  const days = useMemo(() => dayBlanks(asked, opts), [asked, opts]);
  const reads = useMemo(() => new Map(readForm(asked, opts).map((r) => [r.name, r])), [asked, opts]);
  const count = useMemo(() => countBlanks(blanks, answers.values), [blanks, answers.values]);
  const lead = (b: FoundBlank): FoundBlank => (b.again ? (asked.find((o) => o.field === b.field && o.option === b.option) ?? b) : b);
  const valueOf = (b: FoundBlank): BlankValue => answers.values.get(b.name) ?? (b.kind === "checkbox" || b.kind === "signature" ? false : "");
  const pageOf = (n: number): FormPage => sheets[n - 1]?.page ?? USUAL;
  const change = (make: (a: Answers) => Answers, about?: string) => setSteps((s) => step(s, make({ ...s.now, values: new Map([...held, ...s.now.values]) }), about));
  /** Somebody has looked at it now. */
  const seen = (b: FoundBlank) => setDoubts((old) => (old.has(b.name) ? new Map([...old].filter(([n]) => n !== b.name)) : old));

  return {
    reading,
    busy: error === null && sheets.some((s) => s.status === "waiting"),
    error,
    sheets,
    fields,
    fillable: isFillable(fields ?? []),
    blanks,
    all,
    answers,
    valueOf,
    count,
    pageOf,
    read,
    write(b, value) {
      change((a) => withAnswer(a, blanks, b, value), typeof value === "boolean" ? undefined : `write:${b.name}`);
      seen(b);
    },
    sign: (b, ink) => change((a) => withSignature(a, b, ink)),
    add(page, x, y) {
      const p = pageOf(page);
      const b: FoundBlank = freeBlank(Date.now().toString(36), x * 1000, y * p.high, page, p);
      change((a) => withBlank(a, b), `write:${b.name}`);
      return b;
    },
    drop: (b) => setSteps((s) => dropStep(s, b.name)),
    move: (b, to) => change((a) => withShift(a, b, to), `move:${b.name}`),
    settle: () => setSteps((s) => (s.about === null ? s : { ...s, about: null })),
    undo: steps.past.length ? () => setSteps(stepBack) : null,
    redo: steps.future.length ? () => setSteps(stepForward) : null,
    apply(card) {
      const plan = planCard(asked, answers.values, card, opts);
      setMissing(plan.missing);
      if (!plan.fills.length) return 0;
      change((a) => plan.fills.reduce((now, f) => withAnswer(now, blanks, f.blank, f.value), a));
      setDoubts((old) => new Map([...old, ...plan.fills.flatMap((f) => (f.doubt ? [[f.blank.name, f.doubt] as const] : []))]));
      return plan.fills.length;
    },
    choices(b, cards, mine) {
      if (b.kind === "checkbox" || b.kind === "signature") return [];
      const first = lead(b);
      const read = reads.get(first.name);
      const of = (card: ProfileCard) => cardChoices(asked.includes(first) ? asked : [b], first.name, card, opts);
      const own = mine ? of(mine) : [];
      // Where the form asks for a postal code the card has not, a name is no choice.
      const known = Boolean(read?.asks);
      const mineToo = (known && !own.some((c) => c.fits) ? [] : known && !isFilled(valueOf(b)) ? own.filter((c) => c.fits) : own).map((c): Choice => ({ value: choiceValue(b, c), text: c.value, key: c.key }));
      if (read?.whose === "own") return mineToo;
      return [...cards.filter((c) => c.id !== mine?.id).flatMap((who) => of(who).flatMap((c): Choice[] => (c.fits && c.key !== "today" ? [{ value: choiceValue(b, c), text: c.value, key: c.key, who }] : []))), ...mineToo];
    },
    isDay: (b) => days.has(lead(b).name),
    day(b, iso) {
      const r = dateFor(asked, lead(b).name, iso, opts);
      return r && (b.units ? (r.parts ?? null) : r.value);
    },
    doubts: blanks.flatMap((blank) => (doubts.has(blank.name) && isFilled(valueOf(blank)) ? [{ blank, doubt: doubts.get(blank.name)! }] : [])),
    missing,
    // What the file came with may be about anybody.
    news: (card) => newsFor(asked, new Map([...answers.values].filter(([name, v]) => v !== held.get(name))), card ?? { values: [] }, opts),
    next: (from, by = 1) => neighbour(blanks, from?.name ?? null, by),
    begun: steps.past.length > 0,
  };
}
