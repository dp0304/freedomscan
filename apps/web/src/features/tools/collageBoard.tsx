/** The sheets of a collage as they will be printed. Pictures are dragged to another place, and picked to be turned or removed. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { CollagePlan } from "@freedomscan/studio/compose/collage";
import { useI18n } from "../../i18n/index.tsx";
import type { CollageItem, CollageLook } from "./collage.ts";

/** A picture in its place. Its canvas is the only one there is: it moves along. */
function Picture({ item, crop }: { item: Pick<CollageItem, "small" | "turns">; crop: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => host.current?.replaceChildren(item.small), [item.small]);
  return <span ref={host} className={`collage-pic__image${item.turns % 2 ? " collage-pic__image--aside" : ""}`} style={{ "--turn": `${item.turns * 90}deg`, "--fit": crop ? "cover" : "fill" } as CSSProperties} aria-hidden="true" />;
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** A finger that rests so long means the picture, not the page. */
const HOLD_MS = 280;
/** A mouse that goes no further than this has clicked. */
const STILL = 5;

interface Held {
  id: number;
  name: string;
  /** What hangs on the pointer. */
  copy: HTMLCanvasElement;
  width: number;
  height: number;
  /** Where on the picture it was taken. */
  dx: number;
  dy: number;
  x: number;
  y: number;
}

export function CollageBoard({ items, plan, look, picked, onPick, onMove, onTurn, onDrop }: { items: readonly CollageItem[]; plan: CollagePlan; look: CollageLook; picked: number | null; onPick: (id: number | null) => void; onMove: (id: number, to: number, tag?: string) => void; onTurn: (id: number) => void; onDrop: (id: number) => void }) {
  const { t } = useI18n();
  const board = useRef<HTMLOListElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const press = useRef<{ id: number; pointer: number; x: number; y: number; touch: boolean; wait: ReturnType<typeof setTimeout> | null; tag: string } | null>(null);
  /** The picture that was just made way for: it stays where it is until the pointer has been somewhere else. */
  const passed = useRef<number | null>(null);
  const latest = useRef({ items, plan, held });
  latest.current = { items, plan, held };
  const pics = () => [...(board.current?.querySelectorAll<HTMLElement>("[data-pic]") ?? [])];

  // Pictures glide to their new places, also from one sheet to another. Not while a slider is drawn: there they follow at once.
  const places = useRef(new Map<string, DOMRect>());
  const order = `${look.layout} ${look.paper} ${look.way} ${items.map((i) => `${i.id}.${i.turns}`).join()}`;
  const before = useRef(order);
  useLayoutEffect(() => {
    const from = board.current?.getBoundingClientRect();
    if (!from) return;
    const glide = before.current !== order && !calm();
    before.current = order;
    const now = new Map<string, DOMRect>();
    for (const el of pics()) {
      const id = el.dataset.pic!;
      const r = el.getBoundingClientRect();
      const to = new DOMRect(r.x - from.x, r.y - from.y, r.width, r.height);
      now.set(id, to);
      const was = places.current.get(id);
      if (!glide || !was || !to.width || !to.height || (Math.abs(was.x - to.x) < 1 && Math.abs(was.y - to.y) < 1 && Math.abs(was.width - to.width) < 1)) continue;
      el.animate?.([{ transform: `translate(${was.x - to.x}px, ${was.y - to.y}px) scale(${was.width / to.width}, ${was.height / to.height})` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" });
    }
    places.current = now;
  });

  const lift = () => {
    const p = press.current;
    const el = pics().find((x) => x.dataset.pic === String(p?.id));
    const item = latest.current.items.find((i) => i.id === p?.id);
    if (!p || !el || !item) return;
    const r = el.getBoundingClientRect();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [item.small.width, item.small.height];
    canvas.getContext("2d")?.drawImage(item.small, 0, 0);
    if (p.touch) navigator.vibrate?.(8);
    board.current?.setPointerCapture?.(p.pointer);
    onPick(null);
    setHeld({ id: item.id, name: item.name, copy: canvas, width: r.width, height: r.height, dx: p.x - r.x, dy: p.y - r.y, x: p.x, y: p.y });
  };
  const down = (id: number, e: ReactPointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const touch = e.pointerType === "touch";
    press.current = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, touch, wait: touch ? setTimeout(lift, HOLD_MS) : null, tag: `drag-${e.timeStamp}` };
    passed.current = null;
  };
  const move = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointer) return;
    if (!latest.current.held) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= STILL) return;
      if (!p.touch) lift();
      // The finger scrolls.
      else end();
      return;
    }
    if (copy.current) copy.current.style.transform = `translate(${e.clientX - latest.current.held.dx}px, ${e.clientY - latest.current.held.dy}px) rotate(1.5deg)`;
    const over = pics().find((el) => {
      const r = el.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    const id = over ? Number(over.dataset.pic) : null;
    if (id === null || id === p.id) return void (passed.current = null);
    if (id === passed.current) return;
    passed.current = id;
    onMove(p.id, latest.current.items.findIndex((i) => i.id === id), p.tag);
  };
  const end = () => {
    const p = press.current;
    press.current = null;
    if (p?.wait) clearTimeout(p.wait);
    if (!latest.current.held) return;
    // It settles down in its place.
    const el = pics().find((x) => x.dataset.pic === String(p?.id));
    const r = el?.getBoundingClientRect();
    const settle = r && !calm() ? copy.current?.animate?.([{ transform: `translate(${r.x}px, ${r.y}px)`, width: `${r.width}px`, height: `${r.height}px` }], { duration: 160, easing: "cubic-bezier(0.2, 0, 0, 1)" }) : undefined;
    if (settle) settle.onfinish = () => setHeld(null);
    else setHeld(null);
  };

  // A held picture must not scroll the page; React listens passively.
  useEffect(() => {
    const el = board.current;
    const stay = (e: TouchEvent) => {
      if (latest.current.held && e.cancelable) e.preventDefault();
    };
    el?.addEventListener("touchmove", stay, { passive: false });
    return () => el?.removeEventListener("touchmove", stay);
  }, []);

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const { widthMm: W, heightMm: H, sheets, footerY, radiusMm } = plan;
  const dark = look.background === "#101828";
  return (
    <>
      <ol
        ref={board}
        className={`collage-sheets${sheets.length > 1 ? " collage-sheets--several" : ""}`}
        style={{ "--aspect": H / W } as CSSProperties}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onClick={(e) => (e.target as HTMLElement).closest("[data-pic]") || onPick(null)}
      >
        {sheets.map((cells, s) => (
          <li key={s} className={`collage-sheet${dark ? " collage-sheet--dark" : ""}`} style={{ aspectRatio: `${W} / ${H}`, background: look.background, "--mm": `${100 / W}cqw` } as CSSProperties} aria-label={t("tools.collage.sheet", { n: s + 1 })}>
            {cells.map(({ index, box, crop }) => {
              const item = items[index];
              if (!item) return null;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-pic={item.id}
                  className={`collage-pic collage-pic--${look.border}${item.id === picked ? " collage-pic--on" : ""}${item.id === held?.id ? " collage-pic--away" : ""}`}
                  style={{ left: pct(box.x, W), top: pct(box.y, H), width: pct(box.w, W), height: pct(box.h, H), "--radius": radiusMm } as CSSProperties}
                  aria-label={t("tools.collage.picture", { n: index + 1, name: item.name })}
                  aria-pressed={item.id === picked}
                  onPointerDown={(e) => down(item.id, e)}
                  onContextMenu={(e) => press.current && e.preventDefault()}
                  onClick={() => latest.current.held || onPick(item.id === picked ? null : item.id)}
                  onKeyDown={(e) => {
                    const to = { ArrowLeft: index - 1, ArrowRight: index + 1 }[e.key];
                    if (to !== undefined) onMove(item.id, to);
                    else if (e.key === "Delete" || e.key === "Backspace") onDrop(item.id);
                    else if (e.key === "r" && !e.metaKey && !e.ctrlKey) onTurn(item.id);
                    else return;
                    e.preventDefault();
                  }}
                >
                  <Picture item={item} crop={crop} />
                </button>
              );
            })}
            {look.numbers
              ? cells.map(({ index, box }) => (
                  <span key={index} className="collage-n" style={{ left: pct(box.x + box.w / 2, W), top: pct(box.y + box.h + 1.7, H) }} aria-hidden="true">
                    {index + 1}
                  </span>
                ))
              : null}
            {look.pageNumbers ? (
              <span className="collage-n collage-n--page" style={{ left: "50%", top: pct(footerY, H), "--size": Math.min(3.9, W * 0.026) * 0.86 } as CSSProperties} aria-hidden="true">
                {s + 1} / {sheets.length}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {held ? (
        <div ref={copy} className="collage-held" style={{ width: held.width, height: held.height, transform: `translate(${held.x - held.dx}px, ${held.y - held.dy}px) rotate(1.5deg)` }} aria-hidden="true">
          <Picture item={{ small: held.copy, turns: items.find((i) => i.id === held.id)?.turns ?? 0 }} crop />
        </div>
      ) : null}
    </>
  );
}

/** The first sheet of a plan, as a small drawing. */
export function PlanDrawing({ plan }: { plan: CollagePlan }) {
  return (
    <svg className="plan-drawing" viewBox={`0 0 ${plan.widthMm} ${plan.heightMm}`} aria-hidden="true">
      <rect className="plan-drawing__paper" width={plan.widthMm} height={plan.heightMm} rx={plan.widthMm * 0.03} />
      {(plan.sheets[0] ?? []).map(({ index, box }) => (
        <rect key={index} className="plan-drawing__pic" x={box.x} y={box.y} width={box.w} height={box.h} rx={plan.widthMm * 0.018} />
      ))}
    </svg>
  );
}
