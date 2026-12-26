/** Connected components of a mask, found through its horizontal runs (union–find over runs). */

/** The horizontal runs of a mask's set pixels, each with its connected component. */
export interface Runs {
  /** Runs start[y] … start[y + 1] − 1 lie in row y, left to right. */
  start: Int32Array;
  /** First column of each run, and the column after its last. */
  from: Int32Array;
  to: Int32Array;
  /** Component of each run: 1 … count, in raster order of the components' first pixels. */
  component: Int32Array;
  count: number;
}

export function connectedRuns(mask: Uint8Array, w: number, h: number, eight = true): Runs {
  const start = new Int32Array(h + 1);
  let from = new Int32Array(1024);
  let to = new Int32Array(1024);
  let parent = new Int32Array(1024);
  let n = 0;
  const root = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const grown = (a: Int32Array): Int32Array<ArrayBuffer> => {
    const b = new Int32Array(2 * a.length);
    b.set(a);
    return b;
  };
  // empty stretches are skipped four pixels at a time
  const words = mask.byteOffset % 4 === 0 ? new Int32Array(mask.buffer, mask.byteOffset, mask.length >> 2) : new Int32Array(0);
  const near = eight ? 0 : 1; // columns two runs must share: diagonal neighbours count in 8-connectivity
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const end = o + w;
    const lastWord = Math.min(end >> 2, words.length);
    let up = y > 0 ? start[y - 1] : n; // first run of the row above that can still touch
    const upEnd = start[y];
    for (let i = o; i < end; ) {
      if (!mask[i]) {
        i++;
        if ((i & 3) === 0) {
          let k = i >> 2;
          while (k < lastWord && words[k] === 0) k++;
          i = Math.max(i, k << 2);
        }
        continue;
      }
      const a = i - o;
      while (i < end && mask[i]) i++;
      const b = i - o;
      if (n === from.length) {
        from = grown(from);
        to = grown(to);
        parent = grown(parent);
      }
      from[n] = a;
      to[n] = b;
      parent[n] = n;
      while (up < upEnd && to[up] < a + near) up++;
      for (let k = up; k < upEnd && from[k] + near <= b; k++) {
        const p = root(k);
        const q = root(n);
        if (p < q) parent[q] = p;
        else parent[p] = q;
      }
      n++;
    }
    start[y + 1] = n;
  }
  // parents point to earlier runs, so one pass in order resolves them
  const component = new Int32Array(n);
  let count = 0;
  for (let r = 0; r < n; r++) component[r] = parent[r] === r ? ++count : component[parent[r]];
  return { start, from: from.subarray(0, n), to: to.subarray(0, n), component, count };
}

/** Connected components with a label plane and per-component statistics. */
export interface Components {
  /** Number of components; labels run 1..count (0 = background). */
  count: number;
  labels: Int32Array;
  /** Indexed by label (length count + 1). */
  area: Int32Array;
  minX: Int32Array;
  maxX: Int32Array;
  minY: Int32Array;
  maxY: Int32Array;
}

export function labelComponents(mask: Uint8Array, w: number, h: number, eight = true): Components {
  const { start, from, to, component, count } = connectedRuns(mask, w, h, eight);
  const labels = new Int32Array(w * h);
  const area = new Int32Array(count + 1);
  const minX = new Int32Array(count + 1).fill(w);
  const maxX = new Int32Array(count + 1).fill(-1);
  const minY = new Int32Array(count + 1).fill(h);
  const maxY = new Int32Array(count + 1).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let r = start[y]; r < start[y + 1]; r++) {
      const l = component[r];
      const a = from[r];
      const b = to[r];
      for (let i = y * w + a, e = y * w + b; i < e; i++) labels[i] = l;
      area[l] += b - a;
      if (a < minX[l]) minX[l] = a;
      if (b > maxX[l]) maxX[l] = b - 1;
      if (y < minY[l]) minY[l] = y;
      maxY[l] = y;
    }
  }
  return { count, labels, area, minX, maxX, minY, maxY };
}

/** Label of the largest component (0 when none). */
export function largestComponent(c: Components, accept?: (label: number) => boolean): number {
  let best = 0;
  for (let l = 1; l <= c.count; l++) {
    if (accept && !accept(l)) continue;
    if (!best || c.area[l] > c.area[best]) best = l;
  }
  return best;
}
