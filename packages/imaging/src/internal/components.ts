/** Connected-component labeling (two-pass union-find) with per-component statistics. */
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
  const n = w * h;
  const labels = new Int32Array(n);
  let parent = new Int32Array(Math.max(64, (n >> 4) + 1));
  let next = 1;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number): number => {
    a = find(a);
    b = find(b);
    if (a === b) return a;
    if (a < b) {
      parent[b] = a;
      return a;
    }
    parent[a] = b;
    return b;
  };
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (!mask[i]) continue;
      let l = 0;
      if (x > 0 && labels[i - 1]) l = labels[i - 1];
      if (y > 0) {
        const up = labels[i - w];
        if (up) l = l ? union(l, up) : up;
        if (eight) {
          if (x > 0) {
            const ul = labels[i - w - 1];
            if (ul) l = l ? union(l, ul) : ul;
          }
          if (x < w - 1) {
            const ur = labels[i - w + 1];
            if (ur) l = l ? union(l, ur) : ur;
          }
        }
      }
      if (!l) {
        if (next >= parent.length) {
          const np = new Int32Array(parent.length * 2);
          np.set(parent);
          parent = np;
        }
        parent[next] = next;
        l = next++;
      }
      labels[i] = l;
    }
  }
  // Resolve: parents always point to smaller indices, so one increasing pass flattens.
  const compact = new Int32Array(next);
  let count = 0;
  for (let l = 1; l < next; l++) {
    const p = parent[l];
    if (p === l) compact[l] = ++count;
    else {
      parent[l] = parent[p];
      compact[l] = compact[parent[l]];
    }
  }
  const area = new Int32Array(count + 1);
  const minX = new Int32Array(count + 1).fill(w);
  const maxX = new Int32Array(count + 1).fill(-1);
  const minY = new Int32Array(count + 1).fill(h);
  const maxY = new Int32Array(count + 1).fill(-1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const l0 = labels[i];
      if (!l0) continue;
      const l = compact[l0];
      labels[i] = l;
      area[l]++;
      if (x < minX[l]) minX[l] = x;
      if (x > maxX[l]) maxX[l] = x;
      if (y < minY[l]) minY[l] = y;
      if (y > maxY[l]) maxY[l] = y;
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
