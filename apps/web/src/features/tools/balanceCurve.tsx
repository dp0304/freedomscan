/** How much was on the account from day to day. The pointer, or the arrow keys, read it off. */
import { useMemo, useState } from "react";
import { useI18n } from "../../i18n/index.tsx";
import { useRoom } from "./pageView.tsx";

const HEIGHT = 96;
const TOP = 10;
const FOOT = 8;
/** Room for the dot at both ends. */
const SIDE = 6;

export function BalanceCurve({ points, money }: { points: readonly { date: string; balance: number }[]; money: (n: number) => string }) {
  const { t, fmt } = useI18n();
  const [ref, room] = useRoom<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const width = room?.width ?? 260;
  const shape = useMemo(() => {
    const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
    const [from, to] = [day(points[0]!.date), day(points.at(-1)!.date)];
    const values = points.map((p) => p.balance);
    const [least, most] = [Math.min(...values), Math.max(...values)];
    // The area says how much there was, so it stands on zero. An account that hardly moves would be a flat line that way: line only.
    const whole = least < 0.7 * most;
    const [lo, hi] = whole ? [Math.min(0, least), Math.max(0, most)] : [least, most];
    const x = points.map((p) => SIDE + (to > from ? (day(p.date) - from) / (to - from) : 0) * (width - 2 * SIDE));
    const up = (v: number) => TOP + (hi > lo ? 1 - (v - lo) / (hi - lo) : 0.5) * (HEIGHT - TOP - FOOT);
    const y = values.map(up);
    // A balance stays until the next booking: steps, not slopes.
    const line = points.map((_, i) => (i === 0 ? `M${x[0]!.toFixed(1)} ${y[0]!.toFixed(1)}` : `H${x[i]!.toFixed(1)}V${y[i]!.toFixed(1)}`)).join("");
    return { x, y, line, zero: whole ? up(0) : null };
  }, [points, width]);
  const last = points.length - 1;
  const i = Math.min(at ?? last, last);
  const [first, now, end] = [points[0]!, points[i]!, points[last]!];
  const find = (px: number) => {
    // The last booking before the pointer.
    let best = 0;
    shape.x.forEach((x, k) => x <= px + 2 && (best = k));
    setAt(best);
  };
  return (
    <figure className="fi-curve">
      <figcaption className="fi-curve__head">
        <span>{at === null ? t("fi.balance.end") : fmt.date(now.date, "medium")}</span>
        <strong>{money(now.balance)}</strong>
      </figcaption>
      <div
        ref={ref}
        className="fi-curve__plot"
        role="slider"
        tabIndex={0}
        aria-label={t("fi.balance.curve", { from: money(first.balance), to: money(end.balance) })}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={i}
        aria-valuetext={`${fmt.date(now.date, "medium")}: ${money(now.balance)}`}
        onPointerDown={(e) => find(e.clientX - e.currentTarget.getBoundingClientRect().left)}
        onPointerMove={(e) => find(e.clientX - e.currentTarget.getBoundingClientRect().left)}
        onPointerLeave={() => setAt(null)}
        onPointerCancel={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1, Home: -last, End: last }[e.key];
          if (step === undefined) return;
          e.preventDefault();
          setAt(Math.min(last, Math.max(0, i + step)));
        }}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {shape.zero !== null ? (
            <>
              <path className="fi-curve__area" d={`${shape.line}V${shape.zero}H${shape.x[0]}Z`} />
              <line className="fi-curve__zero" x1={0} x2={width} y1={shape.zero} y2={shape.zero} />
            </>
          ) : null}
          <path className="fi-curve__line" d={shape.line} />
          {at !== null ? <line className="fi-curve__at" x1={shape.x[i]} x2={shape.x[i]} y1={0} y2={HEIGHT} /> : null}
          <circle className="fi-curve__dot" cx={shape.x[i]} cy={shape.y[i]} r={5} />
        </svg>
      </div>
      <div className="fi-curve__days">
        <span>{fmt.date(first.date, "medium")}</span>
        <span>{fmt.date(end.date, "medium")}</span>
      </div>
    </figure>
  );
}
