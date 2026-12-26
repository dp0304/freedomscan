/**
 * A page to look things up on. It is shown whole, and goes to the place somebody asks about, as near as its print has
 * to be to be read. A click does the same for any other place, and the near page can be moved around.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react";
import type { Bounds, DocPage } from "@freedomscan/ocr";
import { canvasToBlob } from "../../lib/codec.ts";
import { useObjectUrl } from "../../lib/useObjectUrl.ts";
import type { Sheet } from "./sheets.ts";
import "./pageView.css";

interface Size {
  width: number;
  height: number;
}
type Shown = Pick<Sheet<{ layout: DocPage }>, "source" | "picture" | "read">;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How much room an element has, as it changes. */
export function useRoom<T extends HTMLElement>(): [RefObject<T | null>, Size | null] {
  const ref = useRef<T>(null);
  const [room, setRoom] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setRoom((old) => (old && old.width === box.clientWidth && old.height === box.clientHeight ? old : { width: box.clientWidth, height: box.clientHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  return [ref, room && room.width > 0 && room.height > 0 ? room : null];
}

const prints = new WeakMap<DocPage, number>();
/** How tall a line of the usual print is, px of the page. */
function printOf(page: DocPage): number {
  let print = prints.get(page);
  if (print === undefined) {
    const tall = page.lines.map((l) => (l.vertical ? l.bounds[2] - l.bounds[0] : l.bounds[3] - l.bounds[1])).sort((a, b) => a - b);
    prints.set(page, (print = tall[tall.length >> 1] || page.height / 60));
  }
  return print;
}
/** … and how tall it is shown when somebody looks at it, px. */
const NEAR = 25;

/** Where the page lies, and how large it is. `place`: what has to be seen, px of the page. */
export function placeOf(room: Size, page: Size, print: number, place: Bounds | null): { x: number; y: number; k: number } {
  const whole = Math.min(room.width / page.width, room.height / page.height);
  const [x0, y0, x1, y1] = place ?? [0, 0, page.width, page.height];
  const near = Math.min(NEAR / print, 5 * whole, (0.86 * room.width) / Math.max(1, x1 - x0), (0.7 * room.height) / Math.max(1, y1 - y0));
  const k = place ? Math.max(whole, near) : whole;
  const put = (has: number, takes: number, middle: number) => (takes * k <= has ? (has - takes * k) / 2 : clamp(has / 2 - middle * k, has - takes * k, 0));
  return { k, x: put(room.width, page.width, (x0 + x1) / 2), y: put(room.height, page.height, (y0 + y1) / 2) };
}

/** The picture of a page, turned upright and as large as the box it is in. */
function Paper({ sheet, label, onShape }: { sheet: Shown; label: string; onShape?: (shape: Size) => void }) {
  // A photo shows as it is until the page was cut out of it.
  const url = useObjectUrl(sheet.picture?.blob ?? (sheet.source instanceof File ? sheet.source : null));
  const [bad, setBad] = useState<string | null>(null);
  const turn = sheet.read?.layout.rotation ?? 0;
  const { width: w = 1, height: h = 1 } = sheet.read?.layout ?? {};
  if (!url || bad === url) return <PaperLines />;
  const aside = turn % 180 !== 0;
  const style: CSSProperties = turn ? { inset: "auto", top: "50%", left: "50%", width: `${aside ? (h / w) * 100 : 100}%`, height: `${aside ? (w / h) * 100 : 100}%`, transform: `translate(-50%, -50%) rotate(${turn}deg)` } : {};
  return <img src={url} alt={label} draggable={false} style={style} onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => width && height && onShape?.({ width, height })} onError={() => setBad(url)} />;
}
/** A page nobody can show yet: a photo in a format of its own, a file that is still being opened. */
export const PaperLines = () => (
  <span className="page-lines" aria-hidden="true">
    {[58, 92, 84, 96, 71, 88].map((w) => (
      <i key={w} style={{ width: `${w}%` }} />
    ))}
  </span>
);

const small = new WeakMap<Blob, Promise<Blob | null>>();
/** Thumbnails are made one after the other: a pile of photos is a lot of pixels to unpack. */
let queue: Promise<unknown> = Promise.resolve();
function smallOf(blob: Blob): Promise<Blob | null> {
  let made = small.get(blob);
  if (!made) {
    made = queue.then(async () => {
      const bitmap = await createImageBitmap(blob, { resizeWidth: 112, resizeQuality: "high" });
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvasToBlob(canvas, "image/jpeg", 0.85);
    }).catch(() => null);
    small.set(blob, made);
    queue = made;
  }
  return made;
}

/** A page in a list. */
export function PageThumb({ sheet, working = false }: { sheet: Shown; working?: boolean }) {
  const from = sheet.picture?.blob ?? (sheet.source instanceof File ? sheet.source : null);
  const [thumb, setThumb] = useState<Blob | null>(null);
  useEffect(() => {
    if (!from) return;
    let gone = false;
    // The page that was cut out takes the place of its photo.
    void smallOf(from).then((made) => gone || !made || setThumb(made));
    return () => {
      gone = true;
    };
  }, [from]);
  const { width, height } = sheet.read?.layout ?? sheet.picture ?? { width: 210, height: 297 };
  return (
    <span className="page-thumb" aria-hidden="true">
      <span className={`page-thumb__paper${working ? " exam-sheet--working" : ""}`} style={{ "--aspect": width / height } as CSSProperties}>
        {thumb ? <Paper sheet={{ ...sheet, picture: { blob: thumb, width, height, dpi: 0 } }} label="" /> : <PaperLines />}
      </span>
    </span>
  );
}

export interface Mark {
  id: string;
  /** px of the page */
  box: Bounds;
  doubt?: boolean;
  /** Only proposed. */
  faint?: boolean;
}

/** `onDraw`: dragging draws a frame (px of the page) instead of moving the page, and the page stays where it is whatever is chosen. */
export function PageView({ sheet, marks = [], chosen = null, onChoose, onDraw, working = false, label }: { sheet: Shown & { key: string }; marks?: readonly Mark[]; /** The mark somebody asks about. */ chosen?: string | null; onChoose?: (id: string) => void; onDraw?: (box: Bounds) => void; working?: boolean; label: string }) {
  const [ref, room] = useRoom<HTMLDivElement>();
  const [shape, setShape] = useState<Size | null>(null);
  /** What a click asked for: a spot, or the whole page again; null: the chosen mark decides. */
  const [spot, setSpot] = useState<readonly [number, number] | "whole" | null>(null);
  const [pan, setPan] = useState<readonly [number, number]>([0, 0]);
  const [over, setOver] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; pan: readonly [number, number]; moved: boolean } | null>(null);
  const [moving, setMoving] = useState(false);
  const [frame, setFrame] = useState<Bounds | null>(null);
  const layout = sheet.read?.layout ?? null;
  const page: Size = layout ?? sheet.picture ?? shape ?? { width: 210, height: 297 };
  const box = onDraw ? null : (marks.find((m) => m.id === chosen)?.box ?? null);
  const asked = onDraw ? null : chosen;

  useEffect(() => {
    setSpot(null);
    setPan([0, 0]);
  }, [asked, sheet.key]);

  const place: Bounds | null = spot === null ? box : spot === "whole" ? null : [...spot, ...spot];
  const at = room ? placeOf(room, page, layout ? printOf(layout) : page.height / 60, place) : null;
  const whole = room ? Math.min(room.width / page.width, room.height / page.height) : 1;
  const near = at !== null && at.k > whole * 1.05;
  /** As far as it was moved, but never off the desk. */
  const slide = (has: number, takes: number, from: number, by: number) => (takes <= has ? from : clamp(from + by, has - takes, 0));
  const x = at && room ? slide(room.width, page.width * at.k, at.x, pan[0]) : 0;
  const y = at && room ? slide(room.height, page.height * at.k, at.y, pan[1]) : 0;

  const pointOf = (e: PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [(e.clientX - r.left - x) / at!.k, (e.clientY - r.top - y) / at!.k];
  };
  const markAt = (e: PointerEvent): string | null => {
    const [px, py] = pointOf(e);
    const pad = (e.pointerType === "touch" ? 12 : 3) / at!.k;
    const area = (b: Bounds) => (b[2] - b[0]) * (b[3] - b[1]);
    return marks.filter(({ box: b }) => px >= b[0] - pad && px <= b[2] + pad && py >= b[1] - pad && py <= b[3] + pad).sort((a, b) => area(a.box) - area(b.box))[0]?.id ?? null;
  };

  /** From where it was pressed to where the pointer is, on the page. */
  const drawn = (e: PointerEvent, d: { x: number; y: number }): Bounds => {
    const r = ref.current!.getBoundingClientRect();
    const [ax, ay] = [clamp((d.x - r.left - x) / at!.k, 0, page.width), clamp((d.y - r.top - y) / at!.k, 0, page.height)];
    const [bx, by] = pointOf(e);
    const [cx, cy] = [clamp(bx, 0, page.width), clamp(by, 0, page.height)];
    return [Math.min(ax, cx), Math.min(ay, cy), Math.max(ax, cx), Math.max(ay, cy)];
  };

  return (
    <div
      ref={ref}
      className={`page-view${near ? " page-view--near" : ""}${onDraw ? " page-view--draw" : ""}${over ? " page-view--over" : ""}${moving ? " page-view--moving" : ""}`}
      style={{ "--aspect": page.width / page.height } as CSSProperties}
      onPointerDown={(e) => {
        if (!at || e.button !== 0) return;
        drag.current = { x: e.clientX, y: e.clientY, pan: [x - at.x, y - at.y], moved: false };
        if (near || onDraw) e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!at) return;
        const d = drag.current;
        if (d && onDraw) {
          if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
          d.moved = true;
          return setFrame(drawn(e, d));
        }
        if (d && near) {
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
          if (!d.moved && Math.hypot(dx, dy) < 5) return;
          if (!d.moved) setMoving(true);
          d.moved = true;
          return setPan([d.pan[0] + dx, d.pan[1] + dy]);
        }
        if (e.pointerType !== "touch") setOver(markAt(e));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setMoving(false);
        setFrame(null);
        if (at && d?.moved && onDraw) return onDraw(drawn(e, d));
        if (!at || !d || d.moved) return;
        const id = onChoose ? markAt(e) : null;
        if (id && id !== chosen) return onChoose!(id);
        setPan([0, 0]);
        setSpot(near ? "whole" : pointOf(e));
      }}
      onPointerCancel={() => {
        drag.current = null;
        setMoving(false);
        setFrame(null);
      }}
      onPointerLeave={() => setOver(null)}
    >
      <div
        className={`page-view__paper${working ? " exam-sheet--working" : ""}`}
        style={room && at ? { width: page.width * whole, height: page.height * whole, transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(at.k / whole).toFixed(4)})`, "--zoom": at.k / whole } as CSSProperties : { position: "relative", width: "100%", aspectRatio: String(page.width / page.height) }}
      >
        <Paper sheet={sheet} label={label} onShape={setShape} />
        {marks.length || frame ? (
          <svg className="page-marks" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" aria-hidden="true">
            {marks.map(({ id, box: [x0, y0, x1, y1], doubt, faint }) => {
              const pad = (id === chosen ? 4 : 2) / (at?.k ?? whole);
              return <rect key={id} className={`page-mark${doubt ? " page-mark--doubt" : ""}${faint ? " page-mark--faint" : ""}${id === chosen ? " page-mark--chosen" : id === over ? " page-mark--over" : ""}`} x={x0 - pad} y={y0 - pad} width={x1 - x0 + 2 * pad} height={y1 - y0 + 2 * pad} rx={pad} />;
            })}
            {frame ? <rect className="page-mark page-mark--chosen" x={frame[0]} y={frame[1]} width={frame[2] - frame[0]} height={frame[3] - frame[1]} rx={3 / (at?.k ?? whole)} /> : null}
          </svg>
        ) : null}
      </div>
    </div>
  );
}

/** A row across a page, large enough to be read. It begins at its end, where the amounts are. */
export function RowStrip({ sheet, box, label, onNeed }: { sheet: Shown; box: Bounds; label: string; /** Nobody has drawn the page yet. */ onNeed: () => void }) {
  const [ref, room] = useRoom<HTMLDivElement>();
  const drawn = sheet.picture !== null;
  useEffect(() => {
    if (!drawn) onNeed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn]);
  const page: Size = sheet.read?.layout ?? { width: 210, height: 297 };
  const print = sheet.read ? printOf(sheet.read.layout) : page.height / 60;
  const k = room ? Math.max(room.width / page.width, 18 / print) : 1;
  const [, y0, x1, y1] = box;
  const height = Math.round(clamp((y1 - y0) * k + 36, 64, 132));
  const width = room?.width ?? 0;
  useLayoutEffect(() => {
    if (ref.current && width) ref.current.scrollLeft = Math.max(0, x1 * k + 20 - width);
  }, [ref, width, k, x1]);
  return (
    <div ref={ref} className="page-strip" style={{ height }} tabIndex={page.width * k > width + 1 ? 0 : -1} role="img" aria-label={label}>
      <div className="page-strip__paper" style={{ width: page.width * k, height: page.height * k, marginTop: clamp(height / 2 - ((y0 + y1) / 2) * k, height - page.height * k, 0) }}>
        <Paper sheet={sheet} label="" />
        <span className="page-strip__row" style={{ top: y0 * k - 5, height: (y1 - y0) * k + 10 }} />
      </div>
    </div>
  );
}
