import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cx } from "./cx.ts";
import { hang, roomAround } from "./hang.ts";
import { Icon, type IconName } from "./Icon.tsx";

// Inputs use the small radius (6) per §12.4. Labels are always visible (no placeholder-only labels).

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Visually hide the label (still announced). Use only when context makes the purpose obvious. */
  hideLabel?: boolean;
  icon?: IconName;
  /** Words of the button that shows what is typed into a password field. */
  reveal?: { show: string; hide: string };
  ref?: Ref<HTMLInputElement>;
  multiline?: false;
}

export function TextField({ label, hint, error, hideLabel, icon, reveal, className, id, type, ...rest }: TextFieldProps) {
  const [shown, setShown] = useState(false);
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errId = error ? `${inputId}-err` : undefined;
  return (
    <div className={cx("fs-field-input", error && "fs-field-input--error", className)}>
      <label htmlFor={inputId} className={cx("fs-field-input__label", hideLabel && "fs-visually-hidden")}>
        {label}
      </label>
      <div className={cx("fs-input-wrap", icon && "fs-input-wrap--icon", reveal && "fs-input-wrap--reveal")}>
        {icon ? <Icon name={icon} size={20} className="fs-input-wrap__icon" /> : null}
        <input
          id={inputId}
          type={reveal && shown ? "text" : type}
          className="fs-input"
          aria-invalid={error ? true : undefined}
          aria-describedby={[hintId, errId].filter(Boolean).join(" ") || undefined}
          {...(reveal ? { spellCheck: false, autoCapitalize: "none" } : {})}
          {...rest}
        />
        {reveal ? (
          <button type="button" className="fs-input-wrap__reveal" aria-label={shown ? reveal.hide : reveal.show} title={shown ? reveal.hide : reveal.show} onClick={() => setShown(!shown)}>
            <Icon name={shown ? "hide" : "show"} size={20} />
          </button>
        ) : null}
      </div>
      {hint ? (
        <p id={hintId} className="fs-field-input__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errId} className="fs-field-input__error">
          <Icon name="error" size={16} />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  hint?: ReactNode;
  hideLabel?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export function TextAreaField({ label, hint, hideLabel, className, id, ...rest }: TextAreaFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <div className={cx("fs-field-input", className)}>
      <label htmlFor={inputId} className={cx("fs-field-input__label", hideLabel && "fs-visually-hidden")}>
        {label}
      </label>
      <textarea id={inputId} className="fs-input fs-input--multiline" aria-describedby={hintId} {...rest} />
      {hint ? (
        <p id={hintId} className="fs-field-input__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  hint?: ReactNode;
  hideLabel?: boolean;
  options: { value: string; label: string; disabled?: boolean }[];
  ref?: Ref<HTMLSelectElement>;
}

export function SelectField({ label, hint, hideLabel, options, className, id, ...rest }: SelectFieldProps) {
  const auto = useId();
  const selectId = id ?? auto;
  const hintId = hint ? `${selectId}-hint` : undefined;
  return (
    <div className={cx("fs-field-input", className)}>
      <label htmlFor={selectId} className={cx("fs-field-input__label", hideLabel && "fs-visually-hidden")}>
        {label}
      </label>
      <div className="fs-select-wrap">
        <select id={selectId} className="fs-input fs-select" aria-describedby={hintId} {...rest}>
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" size={18} className="fs-select-wrap__icon" />
      </div>
      {hint ? (
        <p id={hintId} className="fs-field-input__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** On/off setting (role="switch"). The state is also written as text, not only shown by color. */
export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function Switch({ checked, onChange, label, description, disabled, className }: SwitchProps) {
  const id = useId();
  return (
    <div className={cx("fs-switch-row", className)}>
      <div className="fs-switch-row__text">
        <span id={`${id}-l`} className="fs-switch-row__label">
          {label}
        </span>
        {description ? (
          <span id={`${id}-d`} className="fs-switch-row__desc">
            {description}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        className={cx("fs-switch", checked && "fs-switch--on")}
        onClick={() => onChange(!checked)}
      >
        <span className="fs-switch__track" aria-hidden="true">
          <span className="fs-switch__thumb" />
        </span>
      </button>
    </div>
  );
}

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> {
  label: ReactNode;
  description?: ReactNode;
  onChange: (checked: boolean) => void;
}

export function Checkbox({ label, description, onChange, className, ...rest }: CheckboxProps) {
  return (
    <label className={cx("fs-check", className)}>
      <input type="checkbox" className="fs-check__input" onChange={(e) => onChange(e.currentTarget.checked)} {...rest} />
      <span className="fs-check__box" aria-hidden="true">
        <Icon name="check" size={14} />
      </span>
      <span className="fs-check__text">
        <span>{label}</span>
        {description ? <span className="fs-check__desc">{description}</span> : null}
      </span>
    </label>
  );
}

export interface RadioGroupProps<V extends string> {
  label: ReactNode;
  value: V | null;
  onChange: (value: V) => void;
  options: { value: V; label: ReactNode; description?: ReactNode; disabled?: boolean }[];
  name?: string;
  inline?: boolean;
  /** Each choice is a row as wide as the group, with a tick at the end of the chosen one: for a list on a page of its own. */
  rows?: boolean;
  hideLabel?: boolean;
  className?: string;
}

export function RadioGroup<V extends string>({ label, value, onChange, options, name, inline, rows, hideLabel, className }: RadioGroupProps<V>) {
  const auto = useId();
  const groupName = name ?? auto;
  return (
    <fieldset className={cx("fs-radio-group", inline && "fs-radio-group--inline", rows && "fs-radio-group--rows", className)}>
      <legend className={cx("fs-radio-group__legend", hideLabel && "fs-visually-hidden")}>{label}</legend>
      {options.map((o) => (
        <label key={o.value} className={cx("fs-radio", o.disabled && "fs-radio--disabled")}>
          <input type="radio" name={groupName} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} />
          {rows ? <Icon name="check" size={18} strokeWidth={2.25} className="fs-radio__tick" /> : <span className="fs-radio__dot" aria-hidden="true" />}
          <span className="fs-radio__text">
            <span>{o.label}</span>
            {o.description ? <span className="fs-radio__desc">{o.description}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Two-to-five mutually exclusive views (e.g. Original | Blank, List | Grid). Radio semantics. */
export interface SegmentedControlProps<V extends string> {
  label: string;
  value: V;
  onChange: (value: V) => void;
  options: { value: V; label: string; icon?: IconName; iconOnly?: boolean }[];
  className?: string;
  size?: "md" | "sm";
}

export function SegmentedControl<V extends string>({ label, value, onChange, options, className, size = "md" }: SegmentedControlProps<V>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = (index + delta + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx("fs-segmented", size === "sm" && "fs-segmented--sm", className)}
      style={{ "--fs-seg-count": options.length, "--fs-seg-index": index } as CSSProperties}
    >
      <span className="fs-segmented__thumb" aria-hidden="true" />
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={o.iconOnly ? o.label : undefined}
            title={o.iconOnly ? o.label : undefined}
            tabIndex={checked ? 0 : -1}
            className={cx("fs-segmented__item", checked && "fs-segmented__item--on")}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.icon ? <Icon name={o.icon} size={18} /> : null}
            {o.iconOnly ? null : <span className="fs-segmented__label">{o.label}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Slider: a labelled range with its value shown. Ranges that straddle 0 (brightness −100…100)
// fill from the centre; others fill from the start. Native <input type="range"> underneath, so
// arrows / Page Up / Home / End and screen readers work as usual.
// ---------------------------------------------------------------------------
export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Called once when the user lets go (pointer up, key up, blur). */
  onCommit?: (value: number) => void;
  /** Visible / spoken value, e.g. `v => Math.round(v * 100)`. */
  format?: (value: number) => string;
  disabled?: boolean;
  className?: string;
}

export function Slider({ label, value, min, max, step = 0.01, onChange, onCommit, format, disabled, className }: SliderProps) {
  const id = useId();
  const text = format ? format(value) : String(value);
  const pos = (v: number) => ((v - min) / (max - min)) * 100;
  const zero = min < 0 && max > 0 ? pos(0) : 0;
  const at = pos(value);
  const commit = (e: { currentTarget: HTMLInputElement }) => onCommit?.(Number(e.currentTarget.value));
  return (
    <div className={cx("fs-slider", disabled && "fs-slider--disabled", className)}>
      <div className="fs-slider__head">
        <label htmlFor={id} className="fs-slider__label">
          {label}
        </label>
        <output htmlFor={id} className="fs-slider__value">
          {text}
        </output>
      </div>
      <input
        id={id}
        type="range"
        className="fs-slider__input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={text}
        style={{ "--fs-slider-from": `${Math.min(zero, at)}%`, "--fs-slider-to": `${Math.max(zero, at)}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// MenuButton: a button that opens a list of actions (role="menu"), arrow-key navigation,
// Escape / outside click closes and returns focus to the trigger.
// ---------------------------------------------------------------------------
export interface MenuItem {
  id: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  /** Makes the item a radio choice (sort order, view): a check marks the current one. */
  checked?: boolean;
  /** Keyboard shortcut or short trailing hint. */
  hint?: string;
  /** Draw a hairline above this item. */
  separator?: boolean;
  onSelect: () => void;
}

export interface MenuButtonProps {
  label: string;
  items: MenuItem[];
  /** Trigger icon; `null` for a text-only trigger. */
  icon?: IconName | null;
  /** Show only the icon; `label` becomes the accessible name (and tooltip). */
  iconOnly?: boolean;
  /** Visible trigger text when it differs from the accessible `label` (e.g. the current sort). */
  text?: ReactNode;
  /** Adds a trailing chevron (dropdown look). */
  caret?: boolean;
  variant?: "secondary" | "text" | "ghost" | "tonal";
  align?: "start" | "end";
  className?: string;
  size?: "md" | "sm";
}

export function MenuButton({
  label,
  items,
  icon = "more",
  iconOnly = true,
  text,
  caret = false,
  variant = "ghost",
  align = "end",
  className,
  size = "md",
}: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  // Below the button and flush with it, unless something would be cut off there: a card at the edge is narrower than its menu.
  useLayoutEffect(() => {
    const box = list.current;
    if (!open || !box || !wrap.current) return;
    const height = box.offsetHeight;
    const { up, shift, most } = hang(wrap.current.getBoundingClientRect(), { width: box.offsetWidth, height }, roomAround(wrap.current), align);
    if (shift) box.style[align === "end" ? "right" : "left"] = `${align === "end" ? -shift : shift}px`;
    if (up) Object.assign(box.style, { top: "auto", bottom: "calc(100% + 6px)", transformOrigin: align === "end" ? "bottom right" : "bottom left" });
    if (height > most) box.style.maxHeight = `${most}px`;
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const first = items.findIndex((i) => !i.disabled);
    itemRefs.current[first]?.focus();
    const onDoc = (e: Event) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open, items]);

  const hasIcons = items.some((i) => i.icon);
  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
    const current = itemRefs.current.findIndex((el) => el === document.activeElement);
    const pos = enabled.indexOf(current);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const nextPos = (pos + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length;
      itemRefs.current[enabled[nextPos]!]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      itemRefs.current[enabled[0]!]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      itemRefs.current[enabled[enabled.length - 1]!]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div className={cx("fs-menu", className)} ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className={cx("fs-btn", `fs-btn--${variant}`, size === "sm" && "fs-btn--sm", iconOnly && "fs-btn--icon")}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly || text != null ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="fs-btn__content">
          {icon ? <Icon name={icon} size={iconOnly ? 20 : size === "sm" ? 16 : 18} /> : null}
          {iconOnly ? null : <span className="fs-btn__label">{text ?? label}</span>}
          {caret ? <Icon name="chevronDown" size={14} strokeWidth={2} className="fs-btn__end" /> : null}
        </span>
      </button>
      {open ? (
        <div ref={list} id={menuId} role="menu" aria-label={label} className={cx("fs-menu__list", align === "end" && "fs-menu__list--end")} onKeyDown={onMenuKey}>
          {items.map((it, i) => (
            <button
              key={it.id}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role={it.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={it.checked === undefined ? undefined : it.checked}
              tabIndex={-1}
              disabled={it.disabled}
              className={cx("fs-menu__item", it.danger && "fs-menu__item--danger", it.separator && "fs-menu__item--separated")}
              onClick={() => {
                close(false);
                it.onSelect();
              }}
            >
              {it.icon ? <Icon name={it.icon} size={18} /> : hasIcons ? <span className="fs-menu__spacer" /> : null}
              <span className="fs-menu__label">{it.label}</span>
              {it.hint ? <span className="fs-menu__hint">{it.hint}</span> : null}
              {it.checked ? <Icon name="check" size={16} strokeWidth={2.25} className="fs-menu__check" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
