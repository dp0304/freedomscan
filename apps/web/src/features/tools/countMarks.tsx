/**
 * Dots with numbers over a photo that is counted in, and the area that counts. They are drawn in pixels
 * of the screen, so numbers stay as large as they are read, however far the photo is enlarged.
 */
import { memo, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { Example, Mark, Place } from "../../lib/scan/count.ts";
import { activeOf, colorOf, dotAt, marksOf, newDotAt, shapeOf, shapePath, type Tally } from "./tally.ts";

/** A pointer that moved less than this on the screen has clicked. */
const CLICK = 4;
/** How far off a mouse and a finger may be, on the screen. */
const REACH = { mouse: 5, pen: 8, touch: 16 };
const reachOf = (type: string) => REACH[type as keyof typeof REACH] ?? REACH.mouse;

export function CountMarks({
  tally,
  aspect,
  pending,
  trying,
  drawing,
  onPick,
  onTap,
  onArea,
}: {
  tally: Tally;
  /** Height ÷ width of the photo. */
  aspect: number;
  /** Picked just now; the others are still being looked for. */
  pending: Place | null;
  /** The size that is being set for the example. */
  trying: number | null;
  /** The pointer draws the area that counts. */
  drawing: boolean;
  onPick: (example: Example) => void;
  onTap: (at: Place, reach: number) => void;
  onArea: (line: Place[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  /** Under the mouse. */
  const [over, setOver] = useState<Place | null>(null);
  /** What the pointer has drawn so far: a box around the first one, or the area. */
  const [line, setLine] = useState<Place[] | null>(null);
  const from = useRef<{ x: number; y: number; far: boolean } | null>(null);
  const kind = activeOf(tally);
  const marks = useMemo(() => marksOf(tally, tally.active), [tally]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const placeOf = (e: { currentTarget: Element; clientX: number; clientY: number }): Place => {
    const r = e.currentTarget.getBoundingClientRect();
    const within = (v: number, most: number) => Math.min(most, Math.max(0, v));
    return { x: within((e.clientX - r.left) / r.width, 1), y: within((e.clientY - r.top) / r.width, aspect) };
  };
  /** A box can be drawn around the first one, with a mouse: a finger moves the photo. */
  const boxes = (e: PointerEvent) => !kind.example && e.pointerType !== "touch";

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || (!drawing && !boxes(e))) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    from.current = { x: e.clientX, y: e.clientY, far: false };
    setLine([placeOf(e)]);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const at = placeOf(e);
    if (e.pointerType === "mouse") setOver(at);
    const f = from.current;
    if (!f || !e.isPrimary) return;
    f.far ||= Math.hypot(e.clientX - f.x, e.clientY - f.y) > CLICK;
    if (f.far) setLine((l) => (l ? (drawing ? [...l, at] : [l[0]!, at]) : null));
  };
  const up = () => {
    const f = from.current;
    if (!f || !line) return;
    if (!f.far) from.current = null;
    else if (drawing) onArea(line);
    else {
      const [a, b] = [line[0]!, line.at(-1)!];
      const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
      // Drawn along one edge only, it is no box: the middle of it was meant.
      const least = 8 / Math.max(1, width);
      onPick(x1 - x0 > least && y1 - y0 > least ? { x0, y0, x1, y1 } : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
    }
    setLine(null);
  };

  const height = width * aspect;
  const reach = REACH.mouse / Math.max(1, width);
  const hit = over && kind.example && !drawing && !pending ? dotAt(tally, over, reach, marks) : null;
  const ghost = over && kind.example && !drawing && !pending && !hit ? newDotAt(tally, over, reach) : null;
  const ring = (m: Mark) => shapePath(shapeOf(kind.look), m.x * width, m.y * width, Math.max(4, m.r * width));

  return (
    <div
      ref={box}
      className={`tally${drawing ? " tally--drawing" : kind.example ? "" : " tally--picking"}${hit ? " tally--hit" : ""}`}
      style={{ "--kind": colorOf(kind.look) } as React.CSSProperties}
      aria-hidden="true"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        from.current = null;
        setLine(null);
      }}
      onPointerLeave={() => setOver(null)}
      onClick={(e) => {
        // The end of a box or an area is a click as well.
        const drawn = from.current?.far;
        from.current = null;
        if (drawn || drawing) return;
        const at = placeOf(e);
        if (!kind.example) onPick(at);
        else onTap(at, reachOf((e.nativeEvent as globalThis.PointerEvent).pointerType) / Math.max(1, width));
      }}
    >
      <Dots tally={tally} width={width} height={height} />
      <svg className="tally__draw">
        {hit ? <path d={ring(hit)} className="tally__hit" /> : null}
        {ghost ? <path d={ring(ghost)} className="tally__ghost" /> : null}
        {trying && kind.example ? <path d={ring({ ...kind.example, r: trying })} className="tally__trying" /> : null}
        {pending ? <circle cx={pending.x * width} cy={pending.y * width} r={13} className="tally__pending" /> : null}
        {line && line.length > 1 ? drawing ? <polyline points={line.map((p) => `${p.x * width},${p.y * width}`).join(" ")} className="tally__line" /> : <Box a={line[0]!} b={line.at(-1)!} width={width} /> : null}
      </svg>
    </div>
  );
}

const Box = ({ a, b, width }: { a: Place; b: Place; width: number }) => <rect x={Math.min(a.x, b.x) * width} y={Math.min(a.y, b.y) * width} width={Math.abs(a.x - b.x) * width} height={Math.abs(a.y - b.y) * width} rx={3} className="tally__box" />;

/** Number and dot stay so small that the thing itself can be seen: that is what is checked. */
export const numberSize = (r: number, digits: number, most: number): number => Math.min(most, (r * 0.76) / (0.44 + 0.27 * digits));
export const dotSize = (size: number, digits: number): number => size * (0.44 + 0.27 * digits);

/** Smallest type for a number on the photo, in pixels of the screen. */
const READABLE = 8.5;

const Dots = memo(function Dots({ tally, width, height }: { tally: Tally; width: number; height: number }) {
  const kinds = useMemo(() => tally.kinds.map((kind) => ({ kind, marks: marksOf(tally, kind.id) })), [tally]);
  if (!width) return null;
  const outline = tally.area ? `M${tally.area.map((p) => `${(p.x * width).toFixed(1)} ${(p.y * width).toFixed(1)}`).join("L")}z` : null;
  return (
    <svg className="tally__draw">
      {outline ? (
        <>
          <path d={`M0 0H${width}V${height}H0z${outline}`} fill="#101828" fillOpacity={0.45} fillRule="evenodd" />
          <path d={outline} className="tally__area" />
        </>
      ) : null}
      {kinds.map(({ kind, marks }) => {
        if (!marks.length) return null;
        const radii = marks.map((m) => m.r * width);
        const digits = (i: number) => String(i + 1).length;
        // Numbers nobody can read only hide what has to be checked: they come with enlarging.
        const numbers = numberSize([...radii].sort((a, b) => a - b)[radii.length >> 1]!, digits(marks.length - 1), 13) >= READABLE;
        const dot = (i: number) => (numbers ? dotSize(numberSize(radii[i]!, digits(i), 13), digits(i)) : Math.min(4.5, Math.max(2.4, radii[i]! * 0.45)));
        const rings = marks.map((m, i) => shapePath(shapeOf(kind.look), m.x * width, m.y * width, Math.max(3, radii[i]! * 0.94))).join("");
        const line = numbers ? 2 : 1.5;
        return (
          <g key={kind.id} className={kind.id === tally.active ? undefined : "tally__other"}>
            <path d={rings} fill="none" stroke="#fff" strokeOpacity={0.75} strokeWidth={line + 1.6} />
            <path d={rings} fill="none" stroke={colorOf(kind.look)} strokeWidth={line} />
            <path d={marks.map((m, i) => shapePath("circle", m.x * width, m.y * width, dot(i))).join("")} fill={colorOf(kind.look)} fillOpacity={0.9} />
            {numbers
              ? marks.map((m, i) => {
                  const size = numberSize(radii[i]!, digits(i), 13);
                  return (
                    <text key={i} x={m.x * width} y={m.y * width + size * 0.36} fontSize={size} className="tally__n">
                      {i + 1}
                    </text>
                  );
                })
              : null}
          </g>
        );
      })}
    </svg>
  );
});

/** The mark of a kind on its own, for lists. */
export function KindMark({ look, size = 16 }: { look: number; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" className="kind-mark">
      <path d={shapePath(shapeOf(look), size / 2, size / 2 + (shapeOf(look) === "triangle" ? size * 0.07 : 0), size * 0.36)} fill={colorOf(look)} />
    </svg>
  );
}
