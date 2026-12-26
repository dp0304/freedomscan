/**
 * Grey morphology (max / min filters) four bytes at a time.
 *
 * A word holds four independent 8-bit lanes: the R, G, B and A of one pixel (`dilatePacked`), or
 * the same column of four horizontal strips of a single plane (`maxRect`). `maxLanes` takes the
 * per-lane maximum with a dozen integer operations, so one load, one store and one bounds check
 * serve four samples: 2–4× faster than a scalar van Herk filter in V8 and JavaScriptCore, with
 * identical results. Minimum = maximum of the complement.
 *
 * Outside the image counts as the identity (the window shrinks at the borders).
 */

const HIGH = 0x80808080 | 0;
const LOW = 0x7f7f7f7f;

/** Per-lane unsigned maximum of two words of four bytes. */
function maxLanes(a: number, b: number): number {
  const x = a ^ b;
  // a ≥ b in a lane: decided by the high bits if they differ, else by the low seven bits (the
  // subtraction cannot borrow across lanes: every lane of the first operand is ≥ 128, b's < 128)
  const t = ((a | HIGH) - (b & LOW)) | 0;
  const ge = (((a & x) | (t & ~x)) & HIGH) >>> 7;
  return b ^ (x & (((ge << 8) - ge) | 0));
}

/** Horizontal max over ±r, in place. */
function rowsMax(P: Int32Array, w: number, h: number, r: number): void {
  if (r <= 0) return;
  if (r <= 2) {
    // registers only: out(x) = max of a sliding window of 3 / 5
    for (let y = 0; y < h; y++) {
      const b = y * w;
      if (r === 1) {
        let p = P[b];
        let c = p;
        for (let x = 0; x < w; x++) {
          const n = x + 1 < w ? P[b + x + 1] : c;
          const m = maxLanes(c, n);
          P[b + x] = maxLanes(p, m);
          p = c;
          c = n;
        }
      } else {
        let a = P[b];
        let pab = a; // max of the two pixels left of the centre
        let c = a;
        let n = w > 1 ? P[b + 1] : a;
        for (let x = 0; x < w; x++) {
          const q = x + 2 < w ? P[b + x + 2] : n;
          P[b + x] = maxLanes(maxLanes(pab, maxLanes(c, n)), q);
          pab = maxLanes(a, c);
          a = c;
          c = n;
          n = q;
        }
      }
    }
    return;
  }
  const k = 2 * r + 1;
  const W = Math.ceil((w + 2 * r) / k) * k;
  const row = new Int32Array(W); // padded with 0 = identity
  const g = new Int32Array(W); // running max from the start of each block of k …
  const e = new Int32Array(W); // … and from its end
  for (let y = 0; y < h; y++) {
    const b = y * w;
    row.set(P.subarray(b, b + w), r);
    for (let s = 0; s < W; s += k) {
      let m = row[s];
      g[s] = m;
      for (let j = s + 1; j < s + k; j++) g[j] = m = maxLanes(m, row[j]);
      m = row[s + k - 1];
      e[s + k - 1] = m;
      for (let j = s + k - 2; j >= s; j--) e[j] = m = maxLanes(m, row[j]);
    }
    for (let x = 0; x < w; x++) P[b + x] = maxLanes(e[x], g[x + 2 * r]);
  }
}

/**
 * Vertical max over ±r. Input rows hold image rows −pad … ; `hOut` rows are returned (row y looks
 * at input rows y + pad − r … y + pad + r; rows outside the input are the identity).
 */
function colsMax(P: Int32Array, w: number, hIn: number, r: number, pad: number, hOut: number, inv: number): Int32Array {
  const out = new Int32Array(w * hOut);
  if (r <= 2) {
    const last = hIn - 1;
    const at = (y: number) => (y < 0 ? 0 : y > last ? last : y) * w; // (repeating a row in the window is harmless)
    for (let y = 0; y < hOut; y++) {
      const c = y + pad;
      const o = y * w;
      const r0 = at(c);
      if (r === 0) {
        for (let x = 0; x < w; x++) out[o + x] = P[r0 + x] ^ inv;
        continue;
      }
      const a = at(c - 1);
      const b = at(c + 1);
      if (r === 1) {
        for (let x = 0; x < w; x++) out[o + x] = maxLanes(maxLanes(P[a + x], P[r0 + x]), P[b + x]) ^ inv;
      } else {
        const aa = at(c - 2);
        const bb = at(c + 2);
        for (let x = 0; x < w; x++) {
          out[o + x] = maxLanes(maxLanes(maxLanes(P[aa + x], P[a + x]), maxLanes(P[r0 + x], P[b + x])), P[bb + x]) ^ inv;
        }
      }
    }
    return out;
  }
  // van Herk on whole rows: blocks of k rows; `back` = running max from the end of the block,
  // `fwd` = running max from the start of the next one
  const k = 2 * r + 1;
  const back = new Int32Array(k * w);
  const fwd = new Int32Array(w);
  const shift = pad - r; // output row y ↔ input rows y + shift … y + shift + 2r
  for (let y0 = 0; y0 < hOut; y0 += k) {
    for (let j = k - 1; j >= 0; j--) {
      const s = y0 + j + shift;
      const o = j * w;
      if (s < 0 || s >= hIn) {
        if (j === k - 1) back.fill(0, o, o + w);
        else back.copyWithin(o, o + w, o + 2 * w);
      } else if (j === k - 1) back.set(P.subarray(s * w, s * w + w), o);
      else for (let x = 0, q = s * w; x < w; x++, q++) back[o + x] = maxLanes(back[o + w + x], P[q]);
    }
    fwd.fill(0);
    for (let j = 0; j < k && y0 + j < hOut; j++) {
      const s = y0 + k + j - 1 + shift;
      if (j > 0 && s >= 0 && s < hIn) for (let x = 0, q = s * w; x < w; x++, q++) fwd[x] = maxLanes(fwd[x], P[q]);
      const o = (y0 + j) * w;
      const bo = j * w;
      for (let x = 0; x < w; x++) out[o + x] = maxLanes(back[bo + x], fwd[x]) ^ inv;
    }
  }
  return out;
}

/** Per-channel max over (2r + 1)² pixels of packed RGBA; `erode`: the min. */
export function dilatePacked(src: Int32Array, w: number, h: number, r: number, erode = false): Int32Array {
  const inv = erode ? -1 : 0;
  const P = new Int32Array(w * h);
  for (let i = 0; i < P.length; i++) P[i] = src[i] ^ inv;
  rowsMax(P, w, h, r);
  return colsMax(P, w, h, r, 0, h, inv);
}

/** Max over a (2rx + 1) × (2ry + 1) rectangle of a byte plane (grey or 0 / 1); `erode`: the min. */
export function maxRect(src: Uint8Array, w: number, h: number, rx: number, ry: number, erode = false): Uint8Array {
  if (rx <= 0 && ry <= 0) return src.slice();
  const inv = erode ? 255 : 0;
  const word = erode ? -1 : 0;
  // four strips side by side in the lanes, each with ry rows of its neighbours as context
  const lanes = h >= 8 && h >= 8 * ry ? 4 : 1;
  const hs = Math.ceil(h / lanes);
  const hp = hs + 2 * ry;
  const P = new Int32Array(w * hp);
  for (let j = 0; j < hp; j++) {
    const o = j * w;
    const y = j - ry; // row of the first strip; the others are hs apart
    if (lanes === 4 && y >= 0 && y + 3 * hs < h) {
      const a = y * w;
      const b = a + hs * w;
      const c = b + hs * w;
      const d = c + hs * w;
      for (let x = 0; x < w; x++) P[o + x] = (src[a + x] | (src[b + x] << 8) | (src[c + x] << 16) | (src[d + x] << 24)) ^ word;
      continue;
    }
    for (let k = 0; k < lanes; k++) {
      const yk = y + k * hs;
      if (yk < 0 || yk >= h) continue; // stays 0
      for (let x = 0, q = yk * w; x < w; x++, q++) P[o + x] |= (src[q] ^ inv) << (8 * k);
    }
  }
  rowsMax(P, w, hp, rx);
  const M = colsMax(P, w, hp, ry, ry, hs, word);
  const out = new Uint8Array(w * h);
  for (let j = 0; j < hs; j++) {
    const m = j * w;
    if (lanes === 4 && j + 3 * hs < h) {
      const b = m + hs * w;
      const c = b + hs * w;
      const d = c + hs * w;
      for (let x = 0; x < w; x++) {
        const v = M[m + x];
        out[m + x] = v;
        out[b + x] = v >>> 8;
        out[c + x] = v >>> 16;
        out[d + x] = v >>> 24;
      }
      continue;
    }
    for (let k = 0; k < lanes; k++) {
      const y = j + k * hs;
      if (y < h) for (let x = 0, q = y * w; x < w; x++, q++) out[q] = M[m + x] >>> (8 * k);
    }
  }
  return out;
}

/** Morphological opening with a (2r + 1)² square: removes everything set that is narrower. */
export function opening(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return maxRect(maxRect(src, w, h, r, r, true), w, h, r, r);
}
