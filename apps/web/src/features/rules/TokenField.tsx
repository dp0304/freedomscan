/** Several names or words in one field: written, or chosen from those that are known while somebody types. */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { nameMeant, type KnownName } from "@freedomscan/core";
import { Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

const SHOWN = 8;
const plain = (s: string): string => s.normalize("NFKC").toLowerCase();
/** (The sign between several names in a condition.) */
const clean = (s: string): string => s.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
const has = (list: readonly string[], name: string): boolean => list.some((x) => plain(x) === plain(name));

export function TokenField({
  label,
  value,
  onChange,
  known = [],
  placeholder,
  hint,
  sign = "",
  tidy = clean,
}: {
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  /** To choose from, the best first. */
  known?: readonly KnownName[];
  placeholder: string;
  hint?: string;
  /** Before each of them: "#". */
  sign?: string;
  tidy?: (typed: string) => string;
}) {
  const { t } = useI18n();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const typed = tidy(text);
  /** `as`: what papers call it, where that is what somebody is typing: "cos" finds 好市多. */
  const found: { name: string; as: string | null; count: number | null }[] = known
    .flatMap((k) => {
      const as = has(value, k.name) ? null : nameMeant(typed, k.name, k.also);
      return as === null ? [] : [{ name: k.name, as: as === k.name ? null : as, count: k.count }];
    })
    .slice(0, SHOWN);
  const isNew = typed !== "" && !has(value, typed) && !has(found.map((k) => k.name), typed);
  const options = isNew ? [...found, { name: typed, as: null, count: null }] : found;
  const active = open && at >= 0 && at < options.length ? at : -1;

  const add = (name: string) => {
    setText("");
    setAt(-1);
    setOpen(false); // (it lies over the next lines)
    if (name && !has(value, name)) onChange([...value, name]);
  };
  const remove = (name: string) => onChange(value.filter((x) => x !== name));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // Enter belongs to the input method for Chinese then.
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!options.length) return;
      e.preventDefault();
      setOpen(true);
      setAt((active + (e.key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + options.length) % options.length);
    } else if (e.key === "Enter") {
      if (!typed && active < 0) return;
      e.preventDefault();
      add(options[active]?.name ?? typed);
    } else if (e.key === "Escape" && open && options.length) {
      // (the dialog around it stays)
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Backspace" && !text && value.length) remove(value[value.length - 1]!);
  };

  return (
    <div className="tokens">
      <div className="tokens__box" onPointerDown={(e) => e.target === e.currentTarget && (e.preventDefault(), input.current?.focus())}>
        {value.map((name) => (
          <span key={name} className="tokens__one">
            <span>
              {sign}
              {name}
            </span>
            <button type="button" aria-label={`${t("act.remove")}: ${name}`} onClick={() => (remove(name), input.current?.focus())}>
              <Icon name="close" size={13} strokeWidth={2} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          value={text}
          role="combobox"
          aria-label={label}
          aria-expanded={open && options.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          placeholder={value.length ? "" : placeholder}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(e) => (setText(e.currentTarget.value), setOpen(true), setAt(-1))}
          onClick={() => setOpen(true)}
          onKeyDown={onKey}
          onBlur={() => add(typed)} // What was written counts, also without Enter.
        />
      </div>
      {open && options.length ? (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="tokens__list">
          {options.map((o, i) => (
            // The field keeps the focus: its blur would take what is typed.
            <li key={o.name} id={`${id}-${i}`} role="option" aria-selected={i === active} className={i === active ? "tokens__at" : ""} onPointerDown={(e) => e.preventDefault()} onClick={() => add(o.name)}>
              {o.count === null ? <Icon name="plus" size={16} /> : null}
              <span className="tokens__name">
                {o.count === null ? t("ru.add", { text: o.name }) : `${sign}${o.name}`}
                {o.as ? <small>{o.as}</small> : null}
              </span>
              {o.count ? <span className="tokens__count">{o.count}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="tokens__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
