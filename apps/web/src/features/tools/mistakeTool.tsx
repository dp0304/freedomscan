/**
 * The mistake book (§8.6): questions that went wrong, framed on the exam paper they stand on or collected with the
 * phone, and shown again after 1, 3, 7, 14 and 30 days until they sit.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { dueMistakes, scheduleReview } from "@freedomscan/core";
import { MISTAKE_REVIEW_INTERVAL_DAYS, MistakeCause, type Box } from "@freedomscan/schema";
import { Button, Dialog, FilterChip, Icon, MenuButton, TextField, useToast } from "@freedomscan/ui";
import { paths } from "../../app/paths.ts";
import { useServices } from "../../app/services.tsx";
import { MathText } from "../../components/MathText.tsx";
import { ErrorState, Loading, useErrorText } from "../../components/states.tsx";
import { useData } from "../../data/hooks.ts";
import type { MistakeOutcome } from "../../data/types.ts";
import { daysBetween, parseDate, useI18n, type MessageKey } from "../../i18n/index.tsx";
import { isoDate } from "../../lib/dates.ts";
import { watchNear } from "../../lib/near.ts";
import { useObjectUrl } from "../../lib/useObjectUrl.ts";
import { Bench, PanelActions, StagePager, StageWork } from "./bench.tsx";
import { BoxEditor, usePagePicture } from "./boxes.tsx";
import { PdfPicker, ToolLayout, ToolStatus, useToolRunner, type PdfSource } from "./common.tsx";
import { changeQuestion, comingUp, keepQuestion, questionPicture, readBook, removeQuestion, reviewQuestion, subjectChoices, subjectKey, subjectsOf, subjectText, type About, type Cut, type Question, type ReadQuestions } from "./mistakes.ts";
import "./mistakes.css";

const WEEK = 7;

/** A frame that has given a question to the book, on a page of the paper it was drawn on. */
interface Taken {
  paper: string;
  page: number;
  box: Box;
}
/** What one paper is told from another by, also when it is only on this device. */
const paperOf = (src: PdfSource) => src.documentId ?? `${src.name} ${src.bytes.length}`;

export function MistakeBookTool() {
  const { t } = useI18n();
  const { data } = useServices();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- (another library: other questions)
  const read = useMemo<ReadQuestions>(() => new Map(), [data]);
  const book = useData((ds) => readBook(ds, read), []);
  const [src, setSrc] = useState<PdfSource | null>(null);
  /** A question doesn't know its paper: what this visit has taken is marked for as long as it lasts, also when another paper came between. */
  const [taken, setTaken] = useState<readonly Taken[]>([]);
  // In the address, so that "back" leads from the papers to the book.
  const [params, setParams] = useSearchParams();
  const adding = params.has("add") || params.has("doc");
  const all = book.data;
  const home = () => {
    setSrc(null);
    setParams({}, { replace: true });
  };
  /** (the book may have been empty when the first paper came: the way to the next one is the same) */
  const another = () => {
    setSrc(null);
    setParams({ add: "1" }, { replace: true });
  };
  return (
    <ToolLayout id="mistake-book" privacy={data.kind === "api" ? t("tools.mistake-book.private") : undefined}>
      {src ? (
        <AddMistakes src={src} all={all ?? []} taken={taken} onTaken={(frame) => setTaken((list) => [...list, frame])} onChange={another} onDone={home} />
      ) : adding || all?.length === 0 ? (
        <div className="mb-add">
          {all?.length ? (
            <Button variant="text" size="sm" icon="chevronLeft" onClick={home}>
              {t("tools.mistake-book.back")}
            </Button>
          ) : null}
          {/* (a question of the book has nothing to be taken from) */}
          <PdfPicker photos fits={(d) => d.type !== "mistake"} onPick={([s]) => setSrc(s ?? null)} label={t("tools.mistake-book.drop")} hint={t("tools.mistake-book.dropHint")} />
        </div>
      ) : all ? (
        <Book all={all} read={read} onAdd={() => setParams({ add: "1" })} />
      ) : book.error ? (
        <ErrorState error={book.error} onRetry={book.reload} />
      ) : (
        <Loading />
      )}
    </ToolLayout>
  );
}

// ---------------------------------------------------------------------------- the book
function Book({ all: kept, read, onAdd }: { all: Question[]; read: ReadQuestions; onAdd: () => void }) {
  const { t, locale, fmt } = useI18n();
  const { data } = useServices();
  const toast = useToast();
  const errorText = useErrorText();
  const today = isoDate(new Date());
  /** Answered or taken out just now: the next one is there at once, also while the book is still being read again. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<Question | null>(null);
  const all = useMemo(() => kept.filter((q) => !gone.has(q.id)), [kept, gone]);
  const due = useMemo(() => dueMistakes(all, today).filter((q) => !answered.has(q.id)), [all, today, answered]);
  const subjects = useMemo(() => subjectsOf(all), [all]);
  const [picked, setPicked] = useState<string | null>(null);
  const subject = subjects.some((s) => s.key === picked) ? picked : null;
  const shown = subject === null ? all : all.filter((q) => q.subject === subject);
  const mastered = all.filter((q) => q.status === "mastered").length;
  const [first] = due;

  const remove = async (q: Question) => {
    const here = () => setGone((s) => new Set([...s].filter((id) => id !== q.id)));
    const failed = (e: unknown) => {
      here();
      toast.show({ message: errorText(e), tone: "error" });
    };
    setGone((s) => new Set(s).add(q.id));
    try {
      const back = await removeQuestion(data, q);
      toast.show({ message: t(q.note ? "tools.mistake-book.removed" : "tools.mistake-book.trashed"), action: { label: t("act.undo"), onClick: () => void back().then(here, failed) } });
    } catch (e) {
      failed(e);
    }
  };
  const menu = (q: Question) => <QuestionMenu q={q} onEdit={() => setEditing(q)} onRemove={() => void remove(q)} />;

  return (
    <div className="mb-book">
      <section className="mb-today" aria-labelledby="mb-today">
        <div className="mb-today__text">
          <h2 id="mb-today" className="mb-today__title" aria-live="polite">
            {/* (after a review the end of it is a success, not an empty day) */}
            {first ? t("tools.mistake-book.today", { count: due.length }) : t(answered.size ? "tools.mistake-book.today.done" : "tools.mistake-book.today.none")}
          </h2>
          <p>{t("tools.mistake-book.known", { count: fmt.number(mastered), total: fmt.number(all.length) })}</p>
        </div>
        <Week all={all} today={today} />
      </section>
      {first ? (
        <Review
          key={first.id}
          q={first}
          menu={menu(first)}
          onAnswer={async (outcome) => {
            await reviewQuestion(data, read, first, outcome);
            setAnswered((s) => new Set(s).add(first.id));
          }}
        />
      ) : null}
      <section aria-labelledby="mb-all">
        <div className="mb-head">
          <h2 id="mb-all" className="section-header__title">
            {t("tools.mistake-book.all")}
          </h2>
          {subjects.length > 1 ? (
            <div className="mb-chips" role="group" aria-label={t("tools.mistake-book.subject")}>
              <FilterChip selected={subject === null} count={all.length} onChange={() => setPicked(null)}>
                {t("tools.mistake-book.any")}
              </FilterChip>
              {subjects.map((s) => (
                <FilterChip key={s.key} selected={subject === s.key} count={s.count} onChange={() => setPicked(s.key)}>
                  {subjectText(s.key, locale)}
                </FilterChip>
              ))}
            </div>
          ) : null}
          <Button variant={first ? "secondary" : "primary"} size="sm" icon="plus" onClick={onAdd}>
            {t("tools.mistake-book.add")}
          </Button>
        </div>
        <ul className="mb-cards">
          {shown.map((q) => (
            <li key={q.id}>
              <QuestionCard q={q} today={today} menu={menu(q)} />
            </li>
          ))}
        </ul>
      </section>
      {editing ? <EditQuestion q={editing} all={all} read={read} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

/** What it is called for whoever can't see it: its subject and what it is about. */
function useName(q: Question): [string, string?] {
  const { t, locale } = useI18n();
  const [name = t("tools.mistake-book.question"), about] = [q.subject && subjectText(q.subject, locale), q.point || (q.cause && t(`tools.mistake-book.cause.${q.cause}` as MessageKey))].filter(Boolean) as string[];
  return [name, about];
}

/** What else can be done with a question. */
function QuestionMenu({ q, onEdit, onRemove }: { q: Question; onEdit: () => void; onRemove: () => void }) {
  const { t } = useI18n();
  return (
    <MenuButton
      size="sm"
      label={`${t("act.more")}: ${useName(q).filter(Boolean).join(" · ")}`}
      items={[
        { id: "edit", label: t("tools.mistake-book.edit"), icon: "pen", onSelect: onEdit },
        { id: "remove", label: t(q.note ? "act.remove" : "act.delete"), icon: "trash", danger: true, separator: true, onSelect: onRemove },
      ]}
    />
  );
}

/** Its subject, topic and cause, put right without leaving the book. */
function EditQuestion({ q, all, read, onClose }: { q: Question; all: Question[]; read: ReadQuestions; onClose: () => void }) {
  const { t, locale, labels } = useI18n();
  const { data } = useServices();
  const { run, busy, error } = useToolRunner();
  const [about, setAbout] = useState<Said>({ subject: q.subject && subjectText(q.subject, locale), point: q.point, cause: q.cause });
  const form = useId();
  const save = () =>
    run(async () => {
      await changeQuestion(data, read, q, meant(about), { locale, untitled: labels.docType("mistake") });
      onClose();
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("tools.mistake-book.edit")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button type="submit" form={form} variant="primary" loading={busy} disabled={!about.subject.trim()}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <form
        id={form}
        className="mb-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <AboutFields value={about} all={all} onChange={(p) => setAbout((a) => ({ ...a, ...p }))} />
        <ToolStatus error={error} />
      </form>
    </Dialog>
  );
}

/** What waits today and in the next days, as bars. */
function Week({ all, today }: { all: Question[]; today: string }) {
  const { t, locale, fmt } = useI18n();
  const days = useMemo(() => comingUp(all, today, WEEK), [all, today]);
  const most = Math.max(1, ...days.map((d) => d.count));
  const name = (day: string, i: number) => (i ? parseDate(day).toLocaleDateString(locale, { weekday: "short" }) : t("tools.mistake-book.day"));
  return (
    <div className="mb-week" role="img" aria-label={fmt.list(days.map((d, i) => `${name(d.day, i)} ${fmt.number(d.count)}`))}>
      {days.map((d, i) => (
        <span key={d.day} className={`mb-week__day${d.count ? "" : " mb-week__day--none"}`}>
          <span className="mb-week__n">{fmt.number(d.count)}</span>
          <span className="mb-week__bar" style={{ blockSize: `${6 + (d.count / most) * 30}px` }} />
          <span className="mb-week__name">{name(d.day, i)}</span>
        </span>
      ))}
    </div>
  );
}

/** The question that is due: seen as it was on the paper, answered in the head, and judged by whoever answered. */
function Review({ q, menu, onAnswer }: { q: Question; menu: ReactNode; onAnswer: (outcome: MistakeOutcome) => Promise<void> }) {
  const { t } = useI18n();
  const { run, busy, error } = useToolRunner();
  const answer = (outcome: MistakeOutcome) => void run(() => onAnswer(outcome));
  /** When it comes back, so that nobody has to guess what an answer does. */
  const later = (outcome: MistakeOutcome) => {
    const now = new Date();
    const { nextReviewDate } = scheduleReview(q, outcome, now);
    return nextReviewDate ? t("tools.mistake-book.later", { count: daysBetween(now, parseDate(nextReviewDate)) }) : t("tools.mistake-book.mastered");
  };
  return (
    <div className="tool-bench mb-review">
      <aside className="tool-panel" aria-label={t("tools.mistake-book.due")}>
        <AboutQuestion q={q} menu={menu} />
        <Answer q={q} />
        <ToolStatus error={error} />
        <PanelActions>
          <Button variant="primary" icon="check" disabled={busy} onClick={() => answer("good")}>
            {t("tools.mistake-book.good")}
            <span className="mb-later">{later("good")}</span>
          </Button>
          <Button variant="secondary" icon="close" disabled={busy} onClick={() => answer("again")}>
            {t("tools.mistake-book.again")}
            <span className="mb-later">{later("again")}</span>
          </Button>
          <Button variant="text" disabled={busy} onClick={() => answer("mastered")}>
            {t("tools.mistake-book.master")}
          </Button>
        </PanelActions>
      </aside>
      <div className="tool-stage">
        <OnPaper q={q} className="mb-question" />
      </div>
    </div>
  );
}

function AboutQuestion({ q, menu }: { q: Question; menu: ReactNode }) {
  const { t, locale } = useI18n();
  return (
    <div className="mb-about">
      <div className="mb-about__head">
        <p className="mb-about__subject">{q.subject ? subjectText(q.subject, locale) : t("tools.mistake-book.question")}</p>
        {menu}
      </div>
      {q.point ? <p>{q.point}</p> : null}
      {q.cause ? <p className="mb-about__more">{t(`tools.mistake-book.cause.${q.cause}` as MessageKey)}</p> : null}
      {q.source ? <p className="mb-about__more">{t("tools.mistake-book.from", { source: q.source })}</p> : null}
      <Link className="text-link" to={placeOf(q)}>
        {t(q.own ? "tools.mistake-book.open" : "tools.mistake-book.paper")}
      </Link>
    </div>
  );
}

const placeOf = (q: Question) => (q.own ? paths.doc(q.documentId) : paths.doc(q.documentId, { page: q.page }));

/** What the phone knows of the answer. Behind a button: first one tries it. */
function Answer({ q }: { q: Question }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  if (!q.answer && !q.explanation) return null;
  if (!shown) {
    return (
      <Button variant="secondary" icon="eye" onClick={() => setShown(true)}>
        {t("tools.mistake-book.answer")}
      </Button>
    );
  }
  return (
    <div className="mb-answer" role="status">
      {q.answer ? (
        <p className="mb-answer__is">
          <MathText>{q.answer}</MathText>
        </p>
      ) : null}
      {q.explanation ? (
        <p>
          <MathText>{q.explanation}</MathText>
        </p>
      ) : null}
    </div>
  );
}

/** A question, cut from its paper when it comes near the view. It knows its size on the paper: how large it is shown is the place's own business. */
function OnPaper({ q, className }: { q: Question; className: string }) {
  const { t } = useI18n();
  const { data } = useServices();
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [cut, setCut] = useState<Cut | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (near || !box.current) return;
    return watchNear(box.current, 300, (now) => now && setNear(true));
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let left = false;
    questionPicture(data, q).then(
      (c) => left || setCut(c),
      () => left || setGone(true),
    );
    return () => {
      left = true;
    };
    // (the same question after a review is still the same picture)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, data, q.id, q.own?.version]);
  const url = useObjectUrl(cut?.picture);
  return (
    <span ref={box} className={className}>
      {url && cut ? (
        <span className="mb-cut">
          <img src={url} alt={t("tools.mistake-book.question")} draggable={false} style={{ "--points": cut.width } as CSSProperties} />
        </span>
      ) : gone ? (
        <span className="mb-gone">{t("tools.mistake-book.gone")}</span>
      ) : null}
    </span>
  );
}

/** Its picture, what it is about and how far the reviews are. It leads to the paper. */
function QuestionCard({ q, today, menu }: { q: Question; today: string; menu: ReactNode }) {
  const { t, fmt } = useI18n();
  const [name, about] = useName(q);
  const mastered = q.status === "mastered" || !q.nextReviewDate;
  const due = !mastered && q.nextReviewDate! <= today;
  const steps = MISTAKE_REVIEW_INTERVAL_DAYS.length;
  return (
    <article className="mb-card">
      <Link className="mb-card__link" to={placeOf(q)}>
        <OnPaper q={q} className="mb-card__paper" />
        <span className="mb-card__foot">
          <span className="mb-card__name">
            <strong>{name}</strong>
            {about ? ` · ${about}` : ""}
          </span>
          <span className="mb-steps" aria-hidden="true">
            {Array.from({ length: steps }, (_, i) => (
              <i key={i} className={i < (mastered ? steps : q.step) ? "mb-steps__done" : undefined} />
            ))}
          </span>
          <span className={`mb-card__next${mastered ? " mb-card__next--known" : due ? " mb-card__next--due" : ""}`}>
            {mastered ? <Icon name="check" size={14} strokeWidth={2.2} /> : null}
            {mastered ? t("tools.mistake-book.mastered") : due ? t("tools.mistake-book.day") : fmt.relativeDays(q.nextReviewDate!)}
          </span>
        </span>
      </Link>
      <div className="mb-card__more">{menu}</div>
    </article>
  );
}

// ---------------------------------------------------------------------------- more questions
/** What is being written about a question: the subject in the words of the reader. */
type Said = About;
const meant = ({ subject, point, cause }: Said): About => ({ subject: subjectKey(subject), point: point.trim(), cause });

/** One paper after another: frame a question, say what it is about, and on to the next one. */
function AddMistakes({ src, all, taken, onTaken, onChange, onDone }: { src: PdfSource; all: Question[]; taken: readonly Taken[]; onTaken: (frame: Taken) => void; onChange: () => void; onDone: () => void }) {
  const { t, locale, labels } = useI18n();
  const { data, config } = useServices();
  const [page, setPage] = useState(1);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [about, setAbout] = useState<Said>({ subject: "", point: "", cause: null });
  const [saved, setSaved] = useState(0);
  const picture = usePagePicture(src.bytes, page);
  const paper = useRef<HTMLDivElement>(null);
  const { run, busy, error, setError } = useToolRunner();

  // A paper of the library says which subject it is.
  const from = src.documentId;
  useEffect(() => {
    if (!from) return;
    let gone = false;
    void data.getDocument(from).then(
      (doc) => {
        const said = doc.fields.find((f) => f.key === "subject")?.value;
        if (!gone && typeof said === "string") setAbout((a) => ({ ...a, subject: a.subject || subjectText(subjectKey(said), locale) }));
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [data, from, locale]);

  const save = () =>
    run(async () => {
      const [frame] = boxes;
      if (!frame || !about.subject.trim()) return;
      const source = src.pages > 1 ? `${src.name} · ${t("search.page", { page })}` : src.name;
      const kept = await keepQuestion(data, src.bytes, { page, frame, source, ...meant(about) }, { locale, edition: config.edition, untitled: labels.docType("mistake") });
      if (!kept) return setError(t("tools.mistake-book.blank"));
      onTaken({ paper: paperOf(src), page, box: frame });
      setBoxes([]);
      setAbout((a) => ({ ...a, point: "", cause: null }));
      setSaved((n) => n + 1);
      // On a phone the form stands under the paper: back to it, for the next question.
      if (paper.current && paper.current.offsetHeight < innerHeight) paper.current.scrollIntoView({ block: "nearest" });
    });
  /** What this page has given to the book already. */
  const marks = [...all.flatMap((q) => (q.box && q.documentId === from ? [{ page: q.page, box: q.box }] : [])), ...taken.filter((x) => x.paper === paperOf(src))].filter((x) => x.page === page);

  return (
    <Bench
      id="mistake-book"
      source={src}
      onChange={onChange}
      busy={busy}
      stage={
        <StageWork aspect={picture.aspect}>
          <div ref={paper} className="mb-sheet">
            <p className={`mb-mark${boxes.length ? " mb-mark--done" : ""}`}>
              <Icon name={boxes.length ? "check" : "scan"} size={18} /> {t(boxes.length ? "tools.mistake-book.marked" : "tools.mistake-book.mark")}
            </p>
            <BoxEditor src={picture.url} aspect={picture.aspect} boxes={boxes} onChange={setBoxes} single label={t("tools.mistake-book.mark")}>
              {picture.url ? marks.map(({ box }) => <Mark key={box.join()} box={box} />) : null}
            </BoxEditor>
          </div>
          <StagePager page={page} pages={src.pages} onPage={(p) => (setPage(p), setBoxes([]))} />
        </StageWork>
      }
    >
      <form
        className="scan-section mb-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <AboutFields value={about} all={all} onChange={(p) => setAbout((a) => ({ ...a, ...p }))} />
        <ToolStatus error={error} />
        <p className="fs-visually-hidden" role="status">
          {saved ? t("tools.mistake-book.see", { count: saved }) : ""}
        </p>
        <PanelActions>
          <Button type="submit" variant="primary" icon="plus" loading={busy} disabled={!boxes.length || !about.subject.trim()}>
            {t("tools.mistake-book.save")}
          </Button>
          {saved || all.length ? (
            <Button variant="secondary" disabled={busy} onClick={onDone}>
              {saved ? t("tools.mistake-book.see", { count: saved }) : t("tools.mistake-book.back")}
            </Button>
          ) : null}
        </PanelActions>
      </form>
    </Bench>
  );
}

/** Subject, topic and cause of a question. */
function AboutFields({ value: { subject, point, cause }, all, onChange }: { value: Said; all: Question[]; onChange: (patch: Partial<Said>) => void }) {
  const { t, locale } = useI18n();
  return (
    <>
      <div className="wm-field">
        <TextField label={t("tools.mistake-book.subject")} value={subject} onChange={(e) => onChange({ subject: e.target.value })} required />
        <Choices label={t("tools.mistake-book.subject")}>
          {subjectChoices(all).map((key) => (
            <Choice key={key} on={subjectKey(subject) === key} onPick={(on) => onChange({ subject: on ? subjectText(key, locale) : "" })}>
              {subjectText(key, locale)}
            </Choice>
          ))}
        </Choices>
      </div>
      <TextField label={t("tools.mistake-book.point")} value={point} onChange={(e) => onChange({ point: e.target.value })} />
      <div className="fs-field-input">
        <span className="fs-field-input__label">{t("tools.mistake-book.cause")}</span>
        <Choices label={t("tools.mistake-book.cause")}>
          {MistakeCause.options.map((c) => (
            <Choice key={c} on={cause === c} onPick={(on) => onChange({ cause: on ? c : null })}>
              {t(`tools.mistake-book.cause.${c}` as MessageKey)}
            </Choice>
          ))}
        </Choices>
      </div>
    </>
  );
}

/** A question that is in the book. */
function Mark({ box: [x0, y0, x1, y1] }: { box: Box }) {
  return (
    <span className="mb-taken" style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` }}>
      <Icon name="check" size={14} strokeWidth={2.5} />
    </span>
  );
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="wm-chips" role="group" aria-label={label}>
      {children}
    </div>
  );
}

function Choice({ on, onPick, children }: { on: boolean; onPick: (on: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" className={`wm-chip${on ? " wm-chip--on" : ""}`} aria-pressed={on} onClick={() => onPick(!on)}>
      {children}
    </button>
  );
}
