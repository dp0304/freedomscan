import type { ReactNode } from "react";
import { cx } from "./cx.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Button } from "./Button.tsx";

// ---------------------------------------------------------------------------
// PlanCard (§12.6, §13.14): name, price, 3 points, "How to cancel", action(s).
// Rules: no countdowns, no fake discounts, no preselected yearly — every period choice is
// rendered with the same variant so nothing is nudged. The grid header always says that all
// features are free.
// ---------------------------------------------------------------------------
export interface PlanChoice {
  label: string;
  onClick: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export interface PlanCardProps {
  name: string;
  /** Left out while it is not known. */
  price?: ReactNode;
  /** e.g. "or $2.99 / month". Plain text — never a strike-through or "save X%". */
  priceNote?: ReactNode;
  /** Up to three points (§12.6). */
  features: string[];
  current?: boolean;
  currentLabel?: string;
  choices?: PlanChoice[];
  cancelHref?: string;
  cancelLabel?: string;
  onCancelInfo?: () => void;
  className?: string;
}

export function PlanCard({
  name,
  price,
  priceNote,
  features,
  current = false,
  currentLabel = "Current plan",
  choices = [],
  cancelHref,
  cancelLabel = "How to cancel",
  onCancelInfo,
  className,
}: PlanCardProps) {
  return (
    <section className={cx("fs-plan", current && "fs-plan--current", className)} aria-label={name}>
      <header className="fs-plan__header">
        <h3 className="fs-plan__name">{name}</h3>
        {current ? (
          <span className="fs-plan__current">
            <Icon name="check" size={16} />
            {currentLabel}
          </span>
        ) : null}
      </header>
      {price ? <p className="fs-plan__price">{price}</p> : null}
      {priceNote ? <p className="fs-plan__note">{priceNote}</p> : null}
      <ul className="fs-plan__features">
        {features.slice(0, 3).map((f) => (
          <li key={f}>
            <Icon name="check" size={18} />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      {choices.length && !current ? (
        <div className="fs-plan__choices">
          {choices.map((c) => (
            <Button key={c.label} variant="secondary" block onClick={c.onClick} loading={c.loading} disabled={c.disabled}>
              {c.label}
            </Button>
          ))}
        </div>
      ) : null}
      {cancelHref || onCancelInfo ? (
        cancelHref ? (
          <a className="fs-plan__cancel" href={cancelHref} target="_blank" rel="noreferrer">
            {cancelLabel}
          </a>
        ) : (
          <button type="button" className="fs-plan__cancel" onClick={onCancelInfo}>
            {cancelLabel}
          </button>
        )
      ) : null}
    </section>
  );
}

export const PLAN_GRID_HEADER = "All features are free. This is the plan for cloud and AI.";

export function PlanGrid({ header = PLAN_GRID_HEADER, children, footer }: { header?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="fs-plan-grid">
      <p className="fs-plan-grid__header">{header}</p>
      <div className="fs-plan-grid__cards">{children}</div>
      {footer ? <div className="fs-plan-grid__footer">{footer}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// StorageOptionCard (§12.6, §8.1, §13.2): mark, name, whom it suits, and three facts in one
// line: who can see, other devices, remote AI (✓ or ✕, in words for screen readers).
// Native radio input: no option is preselected (decision #3).
// ---------------------------------------------------------------------------
export type Availability = "yes" | "no" | "needs_remote_access" | "self_host_only";

export interface StorageOptionLabels {
  web: string;
  remoteAi: string;
  yes: string;
  no: string;
  /** What it takes, a sentence under the facts. */
  needsRemoteAccess: string;
  selfHostOnly: string;
}

export const DEFAULT_STORAGE_OPTION_LABELS: StorageOptionLabels = {
  web: "Other devices",
  remoteAi: "Remote AI",
  yes: "yes",
  no: "no",
  needsRemoteAccess: "Remote AI works after you turn on remote access.",
  selfHostOnly: "Remote AI works if the server can be reached from the internet.",
};

export interface StorageOptionCardProps {
  groupName: string;
  value: string;
  name: string;
  icon?: IconName;
  badge?: ReactNode;
  visibility: string;
  web: Availability;
  remoteAi: Availability;
  goodFor?: string;
  selected: boolean;
  onSelect: (value: string) => void;
  disabled?: boolean;
  note?: ReactNode;
  labels?: Partial<StorageOptionLabels>;
  className?: string;
}

function AvailabilityFact({ name, value, labels }: { name: string; value: Availability; labels: StorageOptionLabels }) {
  const ok = value !== "no";
  return (
    <span className={cx("fs-storage__fact", ok && "fs-storage__fact--yes")}>
      <Icon name={ok ? "check" : "close"} size={16} strokeWidth={2} />
      {name}
      <span className="fs-visually-hidden">: {ok ? labels.yes : labels.no}</span>
    </span>
  );
}

export function StorageOptionCard({
  groupName,
  value,
  name,
  icon = "cloud",
  badge,
  visibility,
  web,
  remoteAi,
  goodFor,
  selected,
  onSelect,
  disabled,
  note,
  labels,
  className,
}: StorageOptionCardProps) {
  const L = { ...DEFAULT_STORAGE_OPTION_LABELS, ...labels };
  const condition = [web, remoteAi].includes("needs_remote_access") ? L.needsRemoteAccess : [web, remoteAi].includes("self_host_only") ? L.selfHostOnly : null;
  return (
    <label className={cx("fs-storage", selected && "fs-storage--selected", disabled && "fs-storage--disabled", className)}>
      <input
        type="radio"
        className="fs-storage__input"
        name={groupName}
        value={value}
        checked={selected}
        disabled={disabled}
        onChange={() => onSelect(value)}
      />
      <span className="fs-storage__mark" aria-hidden="true">
        <Icon name={icon} size={24} />
      </span>
      <span className="fs-storage__text">
        <span className="fs-storage__name">
          {name}
          {badge ? <span className="fs-storage__badge">{badge}</span> : null}
        </span>
        {goodFor ? <span className="fs-storage__good">{goodFor}</span> : null}
      </span>
      <span className="fs-storage__tick" aria-hidden="true">
        {selected ? <Icon name="check" size={14} strokeWidth={2.75} /> : null}
      </span>
      <span className="fs-storage__facts">
        <span className="fs-storage__fact">
          <Icon name="eye" size={16} />
          {visibility}
        </span>
        <AvailabilityFact name={L.web} value={web} labels={L} />
        <AvailabilityFact name={L.remoteAi} value={remoteAi} labels={L} />
        {condition || note ? (
          <span className="fs-storage__note">
            {note}
            {condition}
          </span>
        ) : null}
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// AiAnswerCard (§12.6, §8.17): answer text, citation chips ("Lease · p. 3") that open and
// highlight, footer "AI-generated, may be wrong" + pages used. "Not found" is said plainly.
// ---------------------------------------------------------------------------
export interface AnswerCitation {
  documentId: string;
  title: string;
  page: number;
  quote?: string;
}

export interface AiAnswerLabels {
  aiGenerated: string;
  sources: string;
  notFound: string;
  page: (page: number) => string;
  pagesUsed: (pages: number) => string;
}

export const DEFAULT_AI_ANSWER_LABELS: AiAnswerLabels = {
  aiGenerated: "AI-generated, may be wrong",
  sources: "Sources",
  notFound: "I couldn't find this in the documents I was allowed to read.",
  page: (p) => `p. ${p}`,
  pagesUsed: (n) => (n === 1 ? "Used 1 page" : `Used ${n} pages`),
};

export interface AiAnswerCardProps {
  answer: { text: string; citations: AnswerCitation[]; notFound: boolean; pagesUsed: number; provider?: string };
  onCitation?: (citation: AnswerCitation) => void;
  labels?: Partial<AiAnswerLabels>;
  className?: string;
}

export function AiAnswerCard({ answer, onCitation, labels, className }: AiAnswerCardProps) {
  const L = { ...DEFAULT_AI_ANSWER_LABELS, ...labels };
  return (
    <section className={cx("fs-ai-answer", answer.notFound && "fs-ai-answer--not-found", className)}>
      <div className="fs-ai-answer__text">
        {answer.notFound && !answer.text ? (
          <p>{L.notFound}</p>
        ) : (
          answer.text.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)
        )}
      </div>
      {answer.citations.length ? (
        <div className="fs-ai-answer__sources">
          <span className="fs-ai-answer__sources-label">{L.sources}</span>
          <ul>
            {answer.citations.map((c) => (
              <li key={`${c.documentId}-${c.page}`}>
                <button type="button" className="fs-citation" onClick={() => onCitation?.(c)} title={c.quote}>
                  <Icon name="document" size={16} />
                  <span>
                    {c.title} · {L.page(c.page)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <footer className="fs-ai-answer__footer">
        <Icon name="sparkle" size={16} />
        <span>{L.aiGenerated}</span>
        <span aria-hidden="true">·</span>
        <span>{L.pagesUsed(answer.pagesUsed)}</span>
        {answer.provider ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{answer.provider}</span>
          </>
        ) : null}
      </footer>
    </section>
  );
}

// ---------------------------------------------------------------------------
// AiChangeConfirm (§12.6, §8.18.6): before/after, Allow / Deny. Copy names the AI and the
// target ("Claude wants to add 1 document to Tax/2026", §12.10).
// ---------------------------------------------------------------------------
export interface AiChangeLabels {
  field: string;
  before: string;
  after: string;
  allow: string;
  deny: string;
  view: string;
  none: string;
  removed: string;
}

export const DEFAULT_AI_CHANGE_LABELS: AiChangeLabels = {
  field: "What changes",
  before: "Before",
  after: "After",
  allow: "Allow",
  deny: "Deny",
  view: "View content",
  none: "—",
  removed: "Removed",
};

export interface AiChangeConfirmProps {
  title: string;
  description?: ReactNode;
  diff: { label: string; before: string | null; after: string | null }[];
  onAllow: () => void;
  onDeny: () => void;
  onView?: () => void;
  busy?: "allow" | "deny" | null;
  labels?: Partial<AiChangeLabels>;
  className?: string;
}

export function AiChangeConfirm({ title, description, diff, onAllow, onDeny, onView, busy = null, labels, className }: AiChangeConfirmProps) {
  const L = { ...DEFAULT_AI_CHANGE_LABELS, ...labels };
  return (
    <section className={cx("fs-ai-change", className)} aria-label={title}>
      <p className="fs-ai-change__title">
        <Icon name="sparkle" size={20} />
        <span>{title}</span>
      </p>
      {description ? <p className="fs-ai-change__desc">{description}</p> : null}
      <table className="fs-ai-change__diff">
        <thead>
          <tr>
            <th scope="col">{L.field}</th>
            <th scope="col">{L.before}</th>
            <th scope="col">{L.after}</th>
          </tr>
        </thead>
        <tbody>
          {diff.map((d) => (
            <tr key={d.label}>
              <th scope="row">{d.label}</th>
              <td className="fs-ai-change__before">{d.before ?? L.none}</td>
              <td className="fs-ai-change__after">{d.after ?? <em>{L.removed}</em>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="fs-ai-change__actions">
        {onView ? (
          <Button variant="text" onClick={onView}>
            {L.view}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={onDeny} loading={busy === "deny"} disabled={busy === "allow"}>
          {L.deny}
        </Button>
        <Button variant="primary" onClick={onAllow} loading={busy === "allow"} disabled={busy === "deny"}>
          {L.allow}
        </Button>
      </div>
    </section>
  );
}
