/** Where a list that hangs on a button goes, so that all of it can be seen. */

export interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Between the button and its list, and between the list and the edge of what can be seen. */
const GAP = 6;
const EDGE = 8;
/** A list lower than this is no list any more: rather let it be scrolled to. */
const LEAST = 120;

/** What can be seen around `el`: the window, less what the boxes around it cut off. */
export function roomAround(el: Element): Edges {
  const room: Edges = { top: 0, right: window.innerWidth, bottom: window.innerHeight, left: 0 };
  for (let box = el.parentElement; box; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    // (a box that cuts off in one direction does it in both)
    if ([overflowX, overflowY].every((o) => !o || o === "visible")) continue;
    const edges = box.getBoundingClientRect();
    room.top = Math.max(room.top, edges.top);
    room.right = Math.min(room.right, edges.right);
    room.bottom = Math.min(room.bottom, edges.bottom);
    room.left = Math.max(room.left, edges.left);
  }
  return room;
}

/**
 * `up`: above the button, because there is more room than below and the list needs it. `shift`: how far to the right
 * (to the left when negative) of where it would stand flush with the button. `most`: how high it may be.
 */
export function hang(button: Edges, list: { width: number; height: number }, room: Edges, align: "start" | "end"): { up: boolean; shift: number; most: number } {
  const below = room.bottom - button.bottom - GAP - EDGE;
  const above = button.top - room.top - GAP - EDGE;
  const up = list.height > below && above > below;
  const left = align === "end" ? button.right - list.width : button.left;
  const shift = Math.max(room.left + EDGE - left, Math.min(0, room.right - EDGE - left - list.width));
  return { up, shift, most: Math.max(up ? above : below, LEAST) };
}
