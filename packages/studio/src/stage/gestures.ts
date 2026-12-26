/**
 * Turns pointer events into drags, pinches and taps. Knows nothing about pages or layers: the host
 * decides what a press at a place does.
 */
export interface Point {
  /** CSS px from the stage's corner. */
  x: number;
  y: number;
  /** ms */
  t: number;
  type: "touch" | "mouse" | "pen";
  /** 0..1; 0.5 when the device has none. */
  pressure: number;
  shift: boolean;
  alt: boolean;
  /** Middle button or space bar: move the page whatever the tool. */
  pan: boolean;
}

/** What one finger does after it went down. */
export interface Drag {
  /** Distance in CSS px that starts it; a shorter press is a tap. 0: starts with the press. */
  readonly slop: number;
  start(p: Point): void;
  /** `all`: every sample since the last call; `ahead`: where the browser expects the finger next. */
  move(p: Point, all: readonly Point[], ahead: Point | null): void;
  /** Speed in px/ms. */
  end(p: Point, vx: number, vy: number): void;
  cancel(): void;
  /**
   * A second finger came down. "undo": this drag never happened, two fingers take over; "keep": they
   * go on from where it is; "ignore": the second one is the palm of a drawing hand.
   */
  second(heldMs: number, travel: number): "undo" | "keep" | "ignore";
}

/** What two fingers do. */
export interface Pair {
  move(a: Point, b: Point): void;
  /** One finger left: the other may go on with a new drag. */
  end(rest: Point): Drag | null;
  cancel(): void;
}

export interface GestureHost {
  press(p: Point): Drag | null;
  pair(a: Point, b: Point, running: Drag | null): Pair | null;
  /** `count` 2: second tap at the same place shortly after the first. */
  tap(p: Point, count: number): void;
  /** Finger rests without moving. True: it is used up, no tap will follow. */
  hold(p: Point): boolean;
  /** The finger that was used up by `hold` left. */
  letGo(): void;
  /** Mouse or stylus above the stage; null when it left. */
  hover(p: Point | null): void;
  zoomBy(factor: number, x: number, y: number): void;
  panBy(dx: number, dy: number): void;
  /** Contacts wider than this (CSS px) are palms. */
  readonly palm: number;
}

interface Finger {
  start: Point;
  now: Point;
  trail: { x: number; y: number; t: number }[];
}

const HOLD = 320;
const DOUBLE = 290;

export class Gestures {
  private readonly fingers = new Map<number, Finger>();
  private readonly ignored = new Set<number>();
  private drag: { d: Drag; id: number; started: boolean } | null = null;
  private pair: { p: Pair; a: number; b: number } | null = null;
  private moved = false;
  private held = false;
  private timer = 0;
  private last: { t: number; x: number; y: number; n: number } | null = null;
  private space = false;
  private readonly off: (() => void)[] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly host: GestureHost,
  ) {
    const on = <K extends string>(t: EventTarget, k: K, f: (e: never) => void, o: AddEventListenerOptions = {}): void => {
      t.addEventListener(k, f as unknown as EventListener, o);
      this.off.push(() => t.removeEventListener(k, f as unknown as EventListener, o));
    };
    on(el, "pointerdown", (e: PointerEvent) => this.down(e));
    on(el, "pointermove", (e: PointerEvent) => this.move(e));
    on(el, "pointerup", (e: PointerEvent) => this.up(e));
    on(el, "pointercancel", (e: PointerEvent) => this.lost(e));
    on(el, "pointerleave", (e: PointerEvent) => {
      if (!this.fingers.has(e.pointerId)) this.host.hover(null);
    });
    on(el, "wheel", (e: WheelEvent) => this.wheel(e), { passive: false });
    on(el, "contextmenu", (e: Event) => e.preventDefault());
    // A long press on a page would select it or open a menu.
    for (const k of ["touchstart", "selectstart", "dragstart"]) on(el, k, (e: Event) => e.cancelable && e.preventDefault(), { passive: false });
    // Trackpad pinch in Safari. On touch screens these fire too, but there the pointers are known.
    let scale = 1;
    on(el, "gesturestart", (e: Event) => {
      e.preventDefault();
      scale = 1;
    });
    on(el, "gesturechange", (e: Event & { scale: number; clientX: number; clientY: number }) => {
      e.preventDefault();
      if (this.fingers.size > 0) return;
      const r = el.getBoundingClientRect();
      this.host.zoomBy(e.scale / scale, e.clientX - r.left, e.clientY - r.top);
      scale = e.scale;
    });
  }

  /** The space bar is down: every drag moves the page. */
  setSpace(on: boolean): void {
    this.space = on;
  }

  get busy(): boolean {
    return this.fingers.size > 0;
  }

  private point(e: PointerEvent, r = this.el.getBoundingClientRect()): Point {
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      t: e.timeStamp,
      type: e.pointerType === "mouse" || e.pointerType === "pen" ? e.pointerType : "touch",
      pressure: e.pressure > 0 ? e.pressure : 0.5,
      shift: e.shiftKey,
      alt: e.altKey,
      pan: this.space || (e.buttons & 4) !== 0,
    };
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === "mouse" && e.button === 2) return;
    const p = this.point(e);
    if (this.fingers.has(e.pointerId)) return;
    if ((p.type === "touch" && Math.max(e.width, e.height) > this.host.palm) || this.fingers.size >= 2) {
      this.ignored.add(e.pointerId);
      return;
    }
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; its events still arrive while it is over the stage.
    }
    const first = [...this.fingers.entries()][0];
    this.fingers.set(e.pointerId, { start: p, now: p, trail: [{ x: p.x, y: p.y, t: p.t }] });
    if (!first) {
      this.moved = false;
      this.held = false;
      const d = this.host.press(p);
      this.drag = d ? { d, id: e.pointerId, started: false } : null;
      if (this.drag && this.drag.d.slop === 0) this.begin(p);
      else this.timer = window.setTimeout(() => (this.held = !this.moved && this.fingers.size === 1 && this.host.hold(p)), HOLD);
      return;
    }
    const [id, f] = first;
    let running: Drag | null = null;
    if (this.drag?.started) {
      const what = this.drag.d.second(p.t - f.start.t, Math.hypot(f.now.x - f.start.x, f.now.y - f.start.y));
      if (what === "ignore") {
        this.fingers.delete(e.pointerId);
        this.ignored.add(e.pointerId);
        return;
      }
      if (what === "undo") this.drag.d.cancel();
      else running = this.drag.d;
    }
    this.stopHold();
    this.moved = true;
    this.drag = null;
    const pair = this.host.pair(f.now, p, running);
    this.pair = pair ? { p: pair, a: id, b: e.pointerId } : null;
  }

  private begin(p: Point): void {
    if (!this.drag) return;
    this.drag.started = true;
    this.moved = true;
    this.stopHold();
    this.drag.d.start(p);
  }

  private stopHold(): void {
    window.clearTimeout(this.timer);
    if (this.held) this.host.letGo();
    this.held = false;
  }

  private move(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (!f) {
      if (e.pointerType !== "touch" && !this.ignored.has(e.pointerId)) this.host.hover(this.point(e));
      return;
    }
    const r = this.el.getBoundingClientRect();
    const p = this.point(e, r);
    const all = (e.getCoalescedEvents?.() ?? []).map((c) => this.point(c, r));
    if (all.length === 0) all.push(p);
    f.now = p;
    f.trail.push({ x: p.x, y: p.y, t: p.t });
    while (f.trail.length > 2 && p.t - (f.trail[0] as { t: number }).t > 90) f.trail.shift();
    if (this.pair) {
      const a = this.fingers.get(this.pair.a);
      const b = this.fingers.get(this.pair.b);
      if (a && b) this.pair.p.move(a.now, b.now);
      return;
    }
    if (this.held) return;
    const travel = Math.hypot(p.x - f.start.x, p.y - f.start.y);
    if (!this.drag) {
      if (travel > 8) this.moved = true;
      if (this.moved) this.stopHold();
      return;
    }
    if (this.drag.id !== e.pointerId) return;
    if (!this.drag.started) {
      if (travel <= this.drag.d.slop) return;
      this.begin(f.start);
    }
    const next = e.getPredictedEvents?.() ?? [];
    const ahead = next.length > 0 ? this.point(next[Math.min(1, next.length - 1)] as PointerEvent, r) : null;
    this.drag.d.move(p, all, ahead);
  }

  private speed(f: Finger, t: number): [number, number] {
    const a = f.trail[0];
    const b = f.trail[f.trail.length - 1];
    if (!a || !b || b.t - a.t < 8 || t - b.t > 60) return [0, 0];
    return [(b.x - a.x) / (b.t - a.t), (b.y - a.y) / (b.t - a.t)];
  }

  private up(e: PointerEvent): void {
    this.ignored.delete(e.pointerId);
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    const p = { ...this.point(e), pressure: f.now.pressure };
    if (this.pair) {
      const { p: pair, a, b } = this.pair;
      this.pair = null;
      const id = e.pointerId === a ? b : a;
      const rest = this.fingers.get(id);
      const next = rest ? pair.end(rest.now) : null;
      if (rest && next) {
        rest.trail.length = 0;
        this.drag = { d: next, id, started: true };
        next.start(rest.now);
      } else if (rest) {
        this.fingers.delete(id);
        this.ignored.add(id);
      }
      return;
    }
    const used = this.held;
    this.stopHold();
    if (used) return;
    const drag = this.drag;
    if (drag && drag.id !== e.pointerId) return;
    this.drag = null;
    if (drag?.started) {
      const [vx, vy] = this.speed(f, p.t);
      drag.d.end(p, vx, vy);
      this.last = null;
      return;
    }
    if (this.moved) return;
    const l = this.last;
    const n = l && p.t - l.t < DOUBLE && Math.hypot(p.x - l.x, p.y - l.y) < 36 && l.n < 2 ? l.n + 1 : 1;
    this.last = { t: p.t, x: p.x, y: p.y, n };
    this.host.tap(p, n);
  }

  private lost(e: PointerEvent): void {
    this.ignored.delete(e.pointerId);
    if (this.fingers.has(e.pointerId)) this.cancel();
  }

  /** Stop whatever runs, as if it had never begun. */
  cancel(): void {
    this.stopHold();
    const { drag, pair } = this;
    this.drag = null;
    this.pair = null;
    for (const id of this.fingers.keys()) this.ignored.add(id);
    this.fingers.clear();
    if (pair) pair.p.cancel();
    if (drag?.started) drag.d.cancel();
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const r = this.el.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (e.ctrlKey || e.metaKey) this.host.zoomBy(Math.exp(-Math.max(-32, Math.min(32, e.deltaY * unit)) * 0.0095), x, y);
    else if (e.shiftKey && e.deltaX === 0) this.host.panBy(-e.deltaY * unit, 0);
    else this.host.panBy(-e.deltaX * unit, -e.deltaY * unit);
  }

  destroy(): void {
    this.cancel();
    for (const f of this.off) f();
    this.off.length = 0;
  }
}
