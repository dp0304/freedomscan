/** Which words of one row stand again in the other, in the same order. */

/** `n` words that are the same, from `a` in the first row and `b` in the second. */
export interface Match {
  a: number;
  b: number;
  n: number;
}

/** Up to this many words (both sides) are compared one by one; longer stretches are cut at places that are certain. */
const SMALL = 1200;
/** Steps apart at most, so that two texts that have nothing in common don't take minutes. */
const APART = 1600;

export function alignWords(left: readonly string[], right: readonly string[]): Match[] {
  const ids = new Map<string, number>();
  const id = (s: string): number => {
    let n = ids.get(s);
    if (n === undefined) ids.set(s, (n = ids.size));
    return n;
  };
  const a = Int32Array.from(left, id);
  const b = Int32Array.from(right, id);
  const out: Match[] = [];
  const add = (x: number, y: number, n: number): void => {
    if (n <= 0) return;
    const last = out[out.length - 1];
    if (last && last.a + last.n === x && last.b + last.n === y) last.n += n;
    else out.push({ a: x, b: y, n });
  };
  between(a, 0, a.length, b, 0, b.length, add);
  return out;
}

type Add = (a: number, b: number, n: number) => void;

function between(a: Int32Array, a0: number, a1: number, b: Int32Array, b0: number, b1: number, add: Add): void {
  let start = 0;
  while (a0 + start < a1 && b0 + start < b1 && a[a0 + start] === b[b0 + start]) start++;
  add(a0, b0, start);
  a0 += start;
  b0 += start;
  let end = 0;
  while (a1 - end > a0 && b1 - end > b0 && a[a1 - end - 1] === b[b1 - end - 1]) end++;
  a1 -= end;
  b1 -= end;
  if (a0 < a1 && b0 < b1) {
    const small = a1 - a0 + (b1 - b0) <= SMALL;
    // Long stretches are cut first: at rows of words that both have exactly once.
    const cuts = small ? [] : certain(a, a0, a1, b, b0, b1);
    if (cuts.length > 0) {
      let [x, y] = [a0, b0];
      for (const c of cuts) {
        between(a, x, c.a, b, y, c.b, add);
        add(c.a, c.b, c.n);
        x = c.a + c.n;
        y = c.b + c.n;
      }
      between(a, x, a1, b, y, b1, add);
    } else step(a, a0, a1, b, b0, b1, add);
  }
  add(a1, b1, end);
}

/** Rows of words that are there once on either side, those that keep their order. */
function certain(a: Int32Array, a0: number, a1: number, b: Int32Array, b0: number, b1: number): Match[] {
  for (const n of [8, 4, 2, 1]) {
    const once = (s: Int32Array, from: number, to: number): Map<string, number> => {
      const at = new Map<string, number>();
      for (let i = from; i + n <= to; i++) {
        let k = "";
        for (let j = 0; j < n; j++) k += `${s[i + j]},`;
        at.set(k, at.has(k) ? -1 : i);
      }
      return at;
    };
    const [left, right] = [once(a, a0, a1), once(b, b0, b1)];
    const both: [number, number][] = [];
    for (const [k, i] of left) {
      const j = i < 0 ? undefined : right.get(k);
      if (j !== undefined && j >= 0) both.push([i, j]);
    }
    const kept = ascending(both);
    if (kept.length === 0) continue;
    const out: Match[] = [];
    for (const [i, j] of kept) {
      const last = out[out.length - 1];
      if (last && i <= last.a + last.n && i - last.a === j - last.b) last.n = i - last.a + n;
      else if (!last || (i >= last.a + last.n && j >= last.b + last.n)) out.push({ a: i, b: j, n });
    }
    return out;
  }
  return [];
}

/** The longest row of pairs in which both numbers grow. `pairs` are in the order of the first. */
function ascending(pairs: readonly [number, number][]): [number, number][] {
  const ends: number[] = [];
  const before = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, y], i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[ends[mid]!]![1] < y) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[i] = ends[lo - 1]!;
    ends[lo] = i;
  });
  const out: [number, number][] = [];
  for (let i = ends[ends.length - 1] ?? -1; i >= 0; i = before[i]!) out.push(pairs[i]!);
  return out.reverse();
}

/** Myers' O(ND): the fewest words taken out and put in. Nothing is added when the two are too far apart. */
function step(a: Int32Array, a0: number, a1: number, b: Int32Array, b0: number, b1: number, add: Add): void {
  const n = a1 - a0;
  const m = b1 - b0;
  const max = Math.min(n + m, APART);
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(max - d, max + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = d === 0 ? 0 : k === -d || (k !== d && v[max + k - 1]! < v[max + k + 1]!) ? v[max + k + 1]! : v[max + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++;
        y++;
      }
      v[max + k] = x;
      if (x < n || y < m) continue;
      const found: Match[] = [];
      let [cx, cy] = [n, m];
      for (let e = d; e > 0; e--) {
        // `trace[e]` holds the furthest points after e − 1 steps, for the diagonals −e … e.
        const at = (q: number): number => trace[e]![q + e] ?? -1;
        const q = cx - cy;
        const down = q === -e || (q !== e && at(q - 1) < at(q + 1));
        const px = at(down ? q + 1 : q - 1);
        const py = px - (down ? q + 1 : q - 1);
        const same = down ? cx - px : cy - py;
        if (same > 0) found.push({ a: a0 + cx - same, b: b0 + cy - same, n: same });
        cx = px;
        cy = py;
      }
      if (cx > 0) found.push({ a: a0, b: b0, n: cx });
      for (const f of found.reverse()) add(f.a, f.b, f.n);
      return;
    }
  }
}
