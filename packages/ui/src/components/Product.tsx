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
  price: ReactNode;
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
      <p className="fs-plan__price">{price}</p>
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
// StorageOptionCard (§12.6, §8.1, §13.2): brand mark, name, three attribute rows
// (who can see / web / remote AI) as ✓ or ✕ with text, and one "good for" line.
// Native radio input: no option is preselected (decision #3).
// ---------------------------------------------------------------------------
export type Availability = "yes" | "no" | "needs_remote_access" | "self_host_only";

export interface StorageOptionLabels {
  whoCanSee: string;
  web: string;
  remoteAi: string;
  yes: string;
  no: string;
  needsRemoteAccess: string;
  selfHostOnly: string;
  goodFor: string;
}

export const DEFAULT_STORAGE_OPTION_LABELS: StorageOptionLabels = {
  whoCanSee: "Who can see",
  web: "Web",
  remoteAi: "Remote AI",
  yes: "Yes",
  no: "No",
  needsRemoteAccess: "After you turn on remote access",
  selfHostOnly: "With a self-hosted server",
  goodFor: "Good for",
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

function AvailabilityValue({ value, labels }: { value: Availability; labels: StorageOptionLabels }) {
  const ok = value === "yes";
  const partial = value === "needs_remote_access" || value === "self_host_only";
  const text = value === "yes" ? labels.yes : value === "no" ? labels.no : value === "needs_remote_access" ? labels.needsRemoteAccess : labels.selfHostOnly;
  return (
    <span className={cx("fs-avail", ok ? "fs-avail--yes" : partial ? "fs-avail--partial" : "fs-avail--no")}>
      <Icon name={ok ? "check" : partial ? "info" : "close"} size={16} />
      <span>{text}</span>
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
      <span className="fs-storage__head">
        <span className="fs-storage__mark" aria-hidden="true">
          <Icon name={icon} size={24} />
        </span>
        <span className="fs-storage__name">{name}</span>
        {badge ? <span className="fs-storage__badge">{badge}</span> : null}
      </span>
      <span className="fs-storage__attrs">
        <span className="fs-storage__attr">
          <span className="fs-storage__key">{L.whoCanSee}</span>
          <span>{visibility}</span>
        </span>
        <span className="fs-storage__attr">
          <span className="fs-storage__key">{L.web}</span>
          <AvailabilityValue value={web} labels={L} />
        </span>
        <span className="fs-storage__attr">
          <span className="fs-storage__key">{L.remoteAi}</span>
          <AvailabilityValue value={remoteAi} labels={L} />
        </span>
      </span>
      {goodFor ? (
        <span className="fs-storage__good">
          {L.goodFor}: {goodFor}
        </span>
      ) : null}
      {note ? <span className="fs-storage__note">{note}</span> : null}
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
