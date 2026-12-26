/**
 * Both papers beside each other. They scroll together by what they have in common (together.ts), and a band joins the
 * two places of every difference across the gap between them. On a phone one of them is shown at a time; the other one
 * follows out of sight, so that switching stays at the same place.
 */
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref, type RefObject } from "react";
import type { Change, Fit, Place } from "@freedomscan/core/compare";
import { cx } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import { columnOf, follow, laid, level, pxAt, sideways, together, type Column, type Laid, type Pair } from "./together.ts";
import type { Sheets, Size } from "./sheets.ts";

export type Which = "a" | "b";

export interface PaperView {
  name: string;
  sheets: Sheets;
  sizes: readonly Size[];
}

/** A difference with the number it has in the list. Without one: only the number of a clause, which nobody counts. */
export interface Mark {
  n: number | null;
  change: Change;
}

export interface PapersHandle {
  /** Both papers go to this difference. */
  show(change: Change, calm?: boolean): void;
}

/** Room between two pages, and above and below all of them. */
const GAP = 16;
/** Nobody reads a page wider than this; the rest of a large screen stays free. */
const WIDEST = 980;
/** Of the paper's outer edge to the edge of the window. */
const AIR = 20;

const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface PaneLayout {
  column: Column;
  /** Width of the pages and where they begin. */
  width: number;
  left: number;
  /** Everything there is to scroll. */
  full: number;
}

const EMPTY = { width: 0, height: 0 };

export function Papers({
  a,
  b,
  pairs,
  over,
  held,
  onHold,
  marks,
  chosen,
  onChoose,
  only,
  zoom,
  onZoom,
  below,
  ref,
}: {
  a: PaperView;
  b: PaperView;
  pairs: readonly Pair[];
  /** How the pages of one lie on those of the other. */
  over: readonly Fit[];
  /** On this paper the other one is shown, for as long as somebody holds it. */
  held: Which | null;
  onHold: (which: Which | null) => void;
  marks: readonly Mark[];
  chosen: string | null;
  onChoose: (id: string) => void;
  /** Where there is room for one only. */
  only: Which | null;
  /** 1: as wide as there is room. */
  zoom: number;
  onZoom: (zoom: number) => void;
  /** Px that something else covers at the lower edge. */
  below: number;
  ref?: Ref<PapersHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const panes = { a: useRef<HTMLDivElement>(null), b: useRef<HTMLDivElement>(null) };
  const links = useRef<SVGSVGElement>(null);
  const [room, setRoom] = useState(EMPTY);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const now = { width: panes.a.current?.clientWidth ?? 0, height: el.clientHeight };
      setRoom((old) => (old.width === now.width && old.height === now.height ? old : now));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [only !== null]);

  // ------------------------------------------------------------------------------------ where everything stands
  const layout = useMemo(() => {
    const fit = only ? Math.max(0, room.width - 24) : Math.min(WIDEST, Math.max(0, room.width - AIR));
    const width = Math.round(fit * zoom);
    const air = { above: only ? 12 : GAP, below: below + GAP };
    const of = (sizes: readonly Size[], which: Which): PaneLayout => {
      const column = columnOf(sizes, width, GAP, air);
      // Both papers lean towards the middle: the way from one place to the other is short.
      const left = only ? Math.max(12, (room.width - width) / 2) : which === "a" ? Math.max(AIR, room.width - width) : 0;
      return { column, width, left, full: Math.max(room.width, left + width + (only ? 12 : which === "b" ? AIR : 0)) };
    };
    return { a: of(a.sizes, "a"), b: of(b.sizes, "b") };
  }, [a.sizes, b.sizes, room.width, zoom, only, below]);
  const both = useMemo(() => together(layout.a.column, layout.b.column, pairs), [layout, pairs]);
  /** Those that a band joins. Numbers of clauses change by the dozen: only the one somebody asks for has its band. */
  const joined = useMemo(() => marks.filter((m) => m.n !== null || m.change.id === chosen), [marks, chosen]);
  /** From where to where every difference reaches on either paper, px. */
  const bands = useMemo(() => {
    const span = (places: readonly Place[], { column }: PaneLayout): [number, number] | null => {
      if (!places.length) return null;
      const y = (p: Place, at: number) => pxAt(column, p.page - 1 + Math.min(at, 0.9999));
      return [Math.min(...places.map((p) => y(p, p.box[1]))), Math.max(...places.map((p) => y(p, p.box[3])))];
    };
    return joined.map((m) => {
      const [left, right] = [span(m.change.a.places, layout.a), span(m.change.b.places, layout.b)];
      return { m, left, right };
    });
  }, [joined, layout]);

  // ------------------------------------------------------------------------------------ scrolling
  /** The one that is scrolled by hand. */
  const lead = useRef<Which | null>(null);
  const gliding = useRef(0);
  const [near, setNear] = useState<{ a: [number, number]; b: [number, number] }>({ a: [0, 1], b: [0, 1] });
  const view = room.height;

  /** The bands are set by hand: they have to keep up with the papers. */
  const join = useCallback(() => {
    const svg = links.current;
    const [pa, pb] = [panes.a.current, panes.b.current];
    if (!svg || !pa || !pb) return;
    const w = svg.clientWidth;
    const m = w / 2;
    const f = (n: number) => n.toFixed(1);
    /** The numbers, those of one height together. */
    const rows: { y: number; signs: Element[] }[] = [];
    bands.forEach(({ left, right }, i) => {
      const g = svg.children[i] as SVGGElement | undefined;
      const [a0, a1] = [(left?.[0] ?? 0) - pa.scrollTop - 2, (left?.[1] ?? 0) - pa.scrollTop + 2];
      const [b0, b1] = [(right?.[0] ?? 0) - pb.scrollTop - 2, (right?.[1] ?? 0) - pb.scrollTop + 2];
      const seen = left && right && !(a1 < 0 && b1 < 0) && !(a0 > view && b0 > view);
      g?.setAttribute("visibility", seen ? "visible" : "hidden");
      if (!g || !seen) return;
      g.children[0]!.setAttribute("d", `M0 ${f(a0)}C${m} ${f(a0)} ${m} ${f(b0)} ${w} ${f(b0)}V${f(b1)}C${m} ${f(b1)} ${m} ${f(a1)} 0 ${f(a1)}Z`);
      const sign = g.children[1];
      if (!sign) return;
      const y = (a0 + a1 + b0 + b1) / 4;
      const row = rows.find((r) => Math.abs(r.y - y) < 21);
      if (row) row.signs.push(sign);
      else rows.push({ y, signs: [sign] });
    });
    for (const { y, signs } of rows) {
      // There is room for two; the chosen one is always among them.
      const on = signs.findIndex((s) => s.parentElement!.dataset.on === "1");
      const shown = signs.length < 3 || on < 2 ? signs.slice(0, 2) : [signs[on]!];
      for (const s of signs) {
        const at = shown.indexOf(s);
        s.setAttribute("visibility", at < 0 ? "hidden" : "inherit");
        if (at >= 0) s.setAttribute("transform", `translate(${f(m + (shown.length > 1 ? (at ? 12 : -12) : 0))} ${f(y)})`);
      }
    }
  }, [bands, view]);

  const look = useCallback(() => {
    const seen = (which: Which): [number, number] => {
      const { tops, heights } = layout[which].column;
      const top = panes[which].current?.scrollTop ?? 0;
      const [from, to] = [top - view * 0.75, top + view * 1.75];
      const first = tops.findIndex((t, i) => t + heights[i]! >= from);
      const last = tops.findLastIndex((t) => t <= to);
      return first < 0 ? [0, 0] : [first, Math.max(first, last)];
    };
    const now = { a: seen("a"), b: seen("b") };
    setNear((old) => (old.a.join() === now.a.join() && old.b.join() === now.b.join() ? old : now));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, view]);

  const settle = useCallback(() => {
    join();
    look();
  }, [join, look]);

  const scrolled = (which: Which) => {
    if (!gliding.current && (lead.current === null || lead.current === which)) {
      const [own, other] = which === "a" ? (["a", "b"] as const) : (["b", "a"] as const);
      const [from, to] = [panes[own].current!, panes[other].current!];
      const y = follow(from.scrollTop, { height: layout[own].column.height, view }, { height: layout[other].column.height, view }, own === "a" ? both.toB : both.toA);
      lead.current = which;
      if (Math.abs(to.scrollTop - y) >= 0.5) to.scrollTop = y;
      if (to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
    }
    settle();
  };
  const takes = (which: Which) => () => {
    cancelAnimationFrame(gliding.current);
    gliding.current = 0;
    lead.current = which;
  };

  // The window or the size of the pages changed: what stood in the middle stays there.
  const before = useRef<{ layout: typeof layout; view: number } | null>(null);
  useLayoutEffect(() => {
    const old = before.current;
    before.current = { layout, view };
    const own: Which = lead.current ?? "a";
    const pane = panes[own].current;
    if (old && pane && old.view && (old.layout[own].column.height !== layout[own].column.height || old.view !== view)) {
      const mid = pane.scrollTop + old.view / 2;
      const from = old.layout[own].column;
      const at = Math.max(0, from.tops.findLastIndex((t) => t <= mid));
      const share = Math.min(1, Math.max(0, (mid - from.tops[at]!) / from.heights[at]!));
      const across = (pane.scrollLeft + pane.clientWidth / 2) / old.layout[own].full;
      lead.current = own;
      pane.scrollTop = pxAt(layout[own].column, at + Math.min(share, 0.9999)) - view / 2;
      pane.scrollLeft = across * layout[own].full - pane.clientWidth / 2;
    }
    settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, view, settle]);
  useLayoutEffect(join, [join, chosen]);
  useEffect(() => () => cancelAnimationFrame(gliding.current), []);

  useImperativeHandle(ref, () => ({
    show(change, calm = false) {
      const [pa, pb] = [panes.a.current, panes.b.current];
      const [p, q] = [change.a.places[0], change.b.places[0]];
      if (!pa || !pb || !view || (!p && !q)) return;
      const y = (which: Which, place: Place | undefined): number => (place ? pxAt(layout[which].column, place.page - 1 + place.box[1]) : 0);
      const [ya, yb] = [p ? y("a", p) : both.toA(y("b", q)), q ? y("b", q) : both.toB(y("a", p))];
      const free = view - below;
      const to = level(ya, yb, free, { a: Math.max(0, layout.a.column.height - view), b: Math.max(0, layout.b.column.height - view) }, free * 0.38);
      // Enlarged, the words may also stand beside the window. The paper that has them comes first.
      const sides = (change.a.text ? (["a", "b"] as const) : (["b", "a"] as const)).filter((which) => !only || which === only);
      const reach = sides.flatMap((which): [number, number][] => {
        const [{ left, width }, place] = [layout[which], which === "a" ? p : q];
        return place ? [[left + place.box[0] * width, left + place.box[2] * width]] : [];
      });
      const x = sideways(reach, only === "b" ? pb : pa, layout[only ?? "a"].full);
      cancelAnimationFrame(gliding.current);
      const from = { a: pa.scrollTop, b: pb.scrollTop, x: pa.scrollLeft };
      const far = Math.max(Math.abs(to.a - from.a), Math.abs(to.b - from.b));
      const put = (share: number) => {
        pa.scrollTop = from.a + (to.a - from.a) * share;
        pb.scrollTop = from.b + (to.b - from.b) * share;
        pa.scrollLeft = pb.scrollLeft = from.x + (x - from.x) * share;
      };
      if (calm || reducedMotion() || far < 1 || far > 6 * view) {
        gliding.current = requestAnimationFrame(() => (gliding.current = 0));
        put(1);
        return settle();
      }
      const start = performance.now();
      const long = Math.min(420, 180 + far / 6);
      const step = (now: number) => {
        const s = Math.min(1, Math.max(0, (now - start) / long));
        put(1 - (1 - s) ** 3);
        gliding.current = s < 1 ? requestAnimationFrame(step) : requestAnimationFrame(() => (gliding.current = 0));
      };
      gliding.current = requestAnimationFrame(step);
    },
  }));

  // Two fingers on a trackpad, or the wheel with ctrl. (React's own listener can't keep the browser from zooming.)
  const zooming = useRef({ zoom, onZoom });
  zooming.current = { zoom, onZoom };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zooming.current.onZoom(zooming.current.zoom * Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 40 ? 0.01 : 0.002)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const now = held && (marks.find((m) => m.change.id === chosen)?.change ?? null);
  const pane = (which: Which, paper: PaperView, other: PaperView) => (
    <Pane
      ref={panes[which]}
      which={which}
      paper={paper}
      other={other.sheets}
      over={held === which ? (page) => laid(over, which, page, now) : null}
      onHold={over.length ? onHold : null}
      layout={layout[which]}
      near={near[which]}
      marks={marks}
      chosen={chosen}
      hidden={only !== null && only !== which}
      onChoose={onChoose}
      onScroll={() => scrolled(which)}
      onTake={takes(which)}
    />
  );
  return (
    <div ref={box} className={cx("cmp-papers", only && "cmp-papers--one")}>
      {pane("a", a, b)}
      {only ? null : (
        <svg ref={links} className="cmp-links" aria-hidden="true">
          {joined.map(({ n, change }) => (
            <g key={change.id} className={cx("cmp-link", tone(change), chosen === change.id && "cmp-link--on")} data-on={chosen === change.id ? "1" : undefined} onClick={() => onChoose(change.id)}>
              <path />
              {n === null ? null : (
                <g>
                  <rect x={n > 99 ? -15 : n > 9 ? -12 : -10} y={-10} width={n > 99 ? 30 : n > 9 ? 24 : 20} height={20} rx={10} />
                  <text textAnchor="middle" dy="0.35em">
                    {n}
                  </text>
                </g>
              )}
            </g>
          ))}
        </svg>
      )}
      {pane("b", b, a)}
    </div>
  );
}

/** Colour and shape of a difference, the same in the list, on the papers and between them. */
export const tone = (c: Change): string => `cmp-tone cmp-tone--${c.numbering ? "numbering" : c.doubt ? "doubt" : c.kind}`;

function Pane({
  ref,
  which,
  paper,
  other,
  over,
  onHold,
  layout,
  near,
  marks,
  chosen,
  hidden,
  onChoose,
  onScroll,
  onTake,
}: {
  ref: RefObject<HTMLDivElement | null>;
  which: Which;
  paper: PaperView;
  other: Sheets;
  /** Which page of the other paper lies on this one; null while nobody wants to see it. */
  over: ((page: number) => Laid | null) | null;
  onHold: ((which: Which | null) => void) | null;
  layout: PaneLayout;
  /** First and last page (from 0) that are drawn. */
  near: [number, number];
  marks: readonly Mark[];
  chosen: string | null;
  hidden: boolean;
  onChoose: (id: string) => void;
  onScroll: () => void;
  onTake: () => void;
}) {
  const { t } = useI18n();
  const side = t(which === "a" ? "compare.before" : "compare.after");
  const { column, width, left, full } = layout;
  const places = useMemo(() => ({ a: placesOn("a", marks), b: placesOn("b", marks) }), [marks]);
  const marksOn = (side: Which, page: number, bare = false) =>
    places[side].get(page)?.map(({ mark, place: { box }, key }) => <MarkOn key={key} mark={mark} box={box} which={side} bare={bare} on={mark.change.id === chosen} onChoose={onChoose} />);
  const keys = (e: KeyboardEvent) => {
    if (["PageDown", "PageUp", "Home", "End"].includes(e.key)) onTake();
  };
  const press = useLongPress(onHold && ((down) => onHold(down ? which : null)));
  return (
    <div
      ref={ref}
      className={cx("cmp-pane", `cmp-pane--${which}`, hidden && "cmp-pane--hidden")}
      tabIndex={hidden ? -1 : 0}
      role="region"
      aria-label={t("compare.paper", { side, name: paper.name })}
      aria-hidden={hidden || undefined}
      onScroll={onScroll}
      onWheel={onTake}
      {...press}
      onPointerDown={(e) => {
        onTake();
        press.onPointerDown(e);
      }}
      onTouchStart={onTake}
      onKeyDown={keys}
    >
      <div className="cmp-column" style={{ width: full, height: column.height }}>
        {paper.sizes.map((_, i) => {
          if (i < near[0] || i > near[1] || width <= 0) return null;
          const lies = over?.(i + 1);
          return (
            <div key={i} className="cmp-sheet" style={{ top: column.tops[i], left, width, height: column.heights[i] }}>
              <Drawing sheets={paper.sheets} page={i + 1} width={width} label={t("compare.page", { side, page: i + 1 })} />
              {lies ? (
                <Other key={lies.page} sheets={other} lies={lies} width={width}>
                  {marksOn(which === "a" ? "b" : "a", lies.page, true)}
                </Other>
              ) : (
                marksOn(which, i + 1)
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The marks of one paper by its pages. */
function placesOn(side: Which, marks: readonly Mark[]): Map<number, { mark: Mark; place: Place; key: string }[]> {
  const by = new Map<number, { mark: Mark; place: Place; key: string }[]>();
  for (const mark of marks) {
    mark.change[side].places.forEach((place, i) => by.set(place.page, [...(by.get(place.page) ?? []), { mark, place, key: `${mark.change.id}-${i}` }]));
  }
  return by;
}

const pct = (n: number): string => `${(n * 100).toFixed(3)}%`;

function MarkOn({ mark: { n, change }, box: [x0, y0, x1, y1], which, bare, on, onChoose }: { mark: Mark; box: Place["box"]; which: Which; /** Without the way to the other paper. */ bare: boolean; on: boolean; onChoose: (id: string) => void }) {
  const none = !change[which].text;
  const place: CSSProperties = { left: pct(x0), top: pct(y0), width: pct(x1 - x0), height: pct(y1 - y0) };
  // From the words to the edge, where the band goes on.
  const way: CSSProperties = which === "a" ? { left: pct(x1), right: 0 } : { left: 0, width: pct(x0) };
  return (
    <>
      {bare || (n === null && !on) ? null : <span className={cx("cmp-way", tone(change), on && "cmp-way--on")} style={{ top: pct(y0), height: pct(y1 - y0), ...way }} />}
      <span className={cx("cmp-mark", tone(change), none && "cmp-mark--none", on && "cmp-mark--on")} data-change={change.id} style={place} onClick={() => onChoose(change.id)} />
    </>
  );
}

/** So many device pixels a page is drawn with. */
const pixels = (width: number): number => Math.min(2600, width * Math.min(2, devicePixelRatio || 1));

/** The page of the other paper in the place of this one: what is not the same jumps, also a signature or a picture. */
function Other({ sheets, lies: { page, left, top, width: wide, height }, width, children }: { sheets: Sheets; lies: Laid; width: number; children: ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    // A drawing can hang at one place only: this is a print of it.
    const print = (from: HTMLCanvasElement) => {
      const to = ref.current;
      if (!to || !from.width) return;
      [to.width, to.height] = [from.width, from.height];
      to.getContext("2d")?.drawImage(from, 0, 0);
    };
    const there = sheets.now(page);
    if (there) return print(there);
    return sheets.want(page, pixels(width), print);
  }, [sheets, page, width]);
  return (
    <span className="cmp-other" aria-hidden="true">
      <span className="cmp-other__page" style={{ left: pct(left), top: pct(top), width: pct(wide), height: pct(height) }}>
        <canvas ref={ref} />
        {children}
      </span>
    </span>
  );
}

/** Ms until a press is a long one, and px a finger may move meanwhile. */
const LONG = { ms: 280, px: 8 };

/** Holding the paper itself, with a finger or the mouse. A finger that begins to scroll lets go. */
function useLongPress(onHold: ((down: boolean) => void) | null) {
  const now = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; on: boolean } | null>(null);
  const end = () => {
    if (!now.current) return;
    clearTimeout(now.current.timer);
    if (now.current.on) onHold?.(false);
    now.current = null;
  };
  const last = useRef(end);
  last.current = end;
  useEffect(() => () => last.current(), []);
  return {
    onPointerDown(e: PointerEvent) {
      end();
      if (!onHold || e.button !== 0 || !(e.target instanceof Element) || !e.target.closest(".cmp-sheet")) return;
      const mine = { x: e.clientX, y: e.clientY, on: false, timer: setTimeout(() => ((mine.on = true), onHold(true)), LONG.ms) };
      now.current = mine;
    },
    onPointerMove(e: PointerEvent) {
      const p = now.current;
      if (p && !p.on && Math.hypot(e.clientX - p.x, e.clientY - p.y) > LONG.px) end();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    // On a phone the menu of the browser would come up instead.
    onContextMenu(e: MouseEvent) {
      if (now.current) e.preventDefault();
    },
  };
}

/** A page, or the look of one while it is drawn. */
function Drawing({ sheets, page, width, label }: { sheets: Sheets; page: number; width: number; label: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const show = (canvas: HTMLCanvasElement) => {
      if (host.current?.firstChild !== canvas) host.current?.replaceChildren(canvas);
      setReady(true);
    };
    const old = sheets.now(page);
    if (old) show(old);
    return sheets.want(page, pixels(width), show, () => setFailed(true));
  }, [sheets, page, width]);
  return (
    <>
      <span ref={host} className="cmp-drawing" role="img" aria-label={label} />
      {ready || failed ? null : <span className="cmp-lines" aria-hidden="true" />}
    </>
  );
}
