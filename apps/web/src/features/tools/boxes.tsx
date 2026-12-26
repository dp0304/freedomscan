/** Boxes on a page: areas to black out, the place of a signature, the question that went wrong. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Box } from "@freedomscan/schema";
import { Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";
import type { PagePicture } from "../../lib/pdfjs.ts";
import { usePageDrawer } from "./bench.tsx";

/** Smallest side of a box, as a part of the page. */
const LEAST = 0.01;
/** One press of an arrow key. */
const STEP = 0.01;

const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Moved by (dx, dy), but not off the page. */
export function moveBox([x0, y0, x1, y1]: Box, dx: number, dy: number): Box {
  const x = Math.min(1 - x1, Math.max(-x0, dx));
  const y = Math.min(1 - y1, Math.max(-y0, dy));
  return [x0 + x, y0 + y, x1 + x, y1 + y];
}

export type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/** One corner pulled to (x, y), the opposite one stays. With `ratio` (height ÷ width, in parts of the page) the box keeps its form. */
export function resizeBox(b: Box, corner: Corner, x: number, y: number, ratio?: number): Box {
  const west = corner.endsWith("w");
  const north = corner.startsWith("n");
  const ax = west ? b[2] : b[0];
  const ay = north ? b[3] : b[1];
  const roomX = west ? ax : 1 - ax;
  const roomY = north ? ay : 1 - ay;
  let w = between(west ? ax - x : x - ax, LEAST, roomX);
  let h = between(north ? ay - y : y - ay, LEAST, roomY);
  if (ratio) {
    w = Math.min(Math.max(w, h / ratio), roomX, roomY / ratio);
    h = w * ratio;
  }
  return [west ? ax - w : ax, north ? ay - h : ay, west ? ax : ax + w, north ? ay : ay + h];
}

type Point = [number, number];
type Hold = { kind: "draw"; from: Point } | { kind: "move"; index: number; from: Point } | { kind: "pull"; index: number; corner: Corner };

/**
 * A page with boxes that are drawn, moved, pulled at their corners and taken away, with a mouse, a
 * finger or the keyboard. Boxes are parts of the page: [x0, y0, x1, y1] from the top left.
 */
export function BoxEditor({
  src,
  aspect,
  boxes,
  onChange,
  single = false,
  label,
  tone = "primary",
  picture,
  onPlace,
  children,
}: {
  src: string | null;
  /** Height ÷ width of the page. */
  aspect: number;
  boxes: Box[];
  onChange: (boxes: Box[]) => void;
  single?: boolean;
  label: string;
  tone?: "primary" | "danger";
  /** What lies in the boxes (a signature); they keep its form then, and nothing is drawn by dragging. */
  picture?: { url: string; aspect: number } | undefined;
  /** A click on the bare page, for boxes that are placed and not drawn. */
  onPlace?: ((x: number, y: number) => void) | undefined;
  /** On the page, under the boxes. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const surface = useRef<HTMLDivElement>(null);
  const hold = useRef<Hold | null>(null);
  const [draft, setDraft] = useState<{ index: number; box: Box } | null>(null);
  const [on, setOn] = useState<number | null>(null);
  const ratio = picture ? picture.aspect / aspect : undefined;
  const shown = draft ? (draft.index < boxes.length ? boxes.map((b, i) => (i === draft.index ? draft.box : b)) : [...(single ? [] : boxes), draft.box]) : boxes;
  const active = single ? 0 : on;

  const at = (e: ReactPointerEvent): Point => {
    const r = surface.current!.getBoundingClientRect();
    return [between((e.clientX - r.left) / r.width, 0, 1), between((e.clientY - r.top) / r.height, 0, 1)];
  };
  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button")) return;
    const box = target.closest<HTMLElement>("[data-box]");
    const index = box ? Number(box.dataset.box) : -1;
    const from = at(e);
    if (box) {
      setOn(index);
      const corner = target.dataset.corner as Corner | undefined;
      hold.current = corner ? { kind: "pull", index, corner } : { kind: "move", index, from };
    } else {
      setOn(null);
      if (picture) return onPlace?.(...from);
      hold.current = { kind: "draw", from };
    }
    surface.current?.setPointerCapture?.(e.pointerId);
  };
  const boxAt = (h: Hold, [x, y]: Point): Box => {
    if (h.kind === "draw") return [Math.min(h.from[0], x), Math.min(h.from[1], y), Math.max(h.from[0], x), Math.max(h.from[1], y)];
    const b = boxes[h.index]!;
    return h.kind === "move" ? moveBox(b, x - h.from[0], y - h.from[1]) : resizeBox(b, h.corner, x, y, ratio);
  };
  const move = (e: ReactPointerEvent) => {
    const h = hold.current;
    if (h) setDraft({ index: h.kind === "draw" ? Number.MAX_SAFE_INTEGER : h.index, box: boxAt(h, at(e)) });
  };
  const up = (e: ReactPointerEvent) => {
    const h = hold.current;
    if (!h) return;
    hold.current = null;
    setDraft(null);
    const b = boxAt(h, at(e));
    if (h.kind !== "draw") {
      if (b.some((v, i) => v !== boxes[h.index]![i])) onChange(boxes.map((x, i) => (i === h.index ? b : x)));
    } else if (b[2] - b[0] > LEAST && b[3] - b[1] > LEAST / 2) {
      onChange(single ? [b] : [...boxes, b]);
      setOn(single ? 0 : boxes.length);
    }
  };
  const remove = (i: number) => {
    onChange(boxes.filter((_, j) => j !== i));
    setOn(null);
  };
  const key = (e: KeyboardEvent, i: number) => {
    const b = boxes[i];
    if (!b || e.target !== e.currentTarget) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return remove(i);
    }
    const [dx, dy] = e.key === "ArrowLeft" ? [-STEP, 0] : e.key === "ArrowRight" ? [STEP, 0] : e.key === "ArrowUp" ? [0, -STEP] : e.key === "ArrowDown" ? [0, STEP] : [0, 0];
    if (!dx && !dy) return;
    e.preventDefault();
    const next = e.shiftKey ? resizeBox(b, "se", b[2] + dx, b[3] + dy, ratio) : moveBox(b, dx, dy);
    onChange(boxes.map((x, j) => (j === i ? next : x)));
  };

  return (
    <div
      ref={surface}
      className={`box-editor box-editor--${tone}${picture ? " box-editor--place" : ""}`}
      style={{ aspectRatio: String(1 / aspect) }}
      role="group"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        hold.current = null;
        setDraft(null);
      }}
    >
      {src ? <img className="box-editor__page" src={src} alt="" draggable={false} /> : null}
      {children}
      {shown.map((b, i) => (
        <div
          key={i}
          data-box={i}
          className={`box-editor__box${active === i || draft?.index === i ? " box-editor__box--on" : ""}`}
          style={{ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${(b[2] - b[0]) * 100}%`, height: `${(b[3] - b[1]) * 100}%` }}
          role="group"
          tabIndex={0}
          aria-label={t("tools.box.name", { n: i + 1 })}
          aria-description={t("tools.box.keys")}
          onFocus={() => setOn(i)}
          onKeyDown={(e) => key(e, i)}
        >
          {picture ? <img src={picture.url} alt="" draggable={false} /> : null}
          {CORNERS.map((c) => (
            <span key={c} data-corner={c} className={`box-editor__grip box-editor__grip--${c}`} aria-hidden="true" />
          ))}
          <button type="button" className="box-editor__remove" aria-label={t("tools.box.remove", { n: i + 1 })} onClick={() => remove(i)}>
            <Icon name="close" size={14} strokeWidth={2.5} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** One page of a PDF, large. The page before stays until the next one is drawn. */
export function usePagePicture(bytes: Uint8Array, page: number, width = 900): { url: string | null; aspect: number } {
  const drawer = usePageDrawer(bytes);
  const [picture, setPicture] = useState<(PagePicture & { page: number; of: Uint8Array }) | null>(null);
  useEffect(() => {
    let gone = false;
    void drawer.draw(page, width * Math.min(2, devicePixelRatio || 1)).then(
      (p) => gone || setPicture({ ...p, page, of: bytes }),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [drawer, bytes, page, width]);
  const mine = picture && picture.of === bytes && picture.page === page ? picture : null;
  return { url: mine?.url ?? null, aspect: mine?.aspect ?? picture?.aspect ?? Math.SQRT2 };
}
