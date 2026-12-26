/** Nets of a few ten thousand weights that look at the picture of a line. They need no runtime and no file: a few milliseconds each. */
export interface LayerShape {
  from: number;
  to: number;
  size: [h: number, w: number];
  /** Down and along the line; one number: the same for both. */
  stride: number | readonly [y: number, x: number];
  pad: [y: number, x: number];
}

interface Layer extends LayerShape {
  weights: Float32Array;
  bias: Float32Array;
}
export type Net = readonly Layer[];

/** `weights` (base64) holds for each layer the steps and biases of its outputs (32-bit), then its weights (8-bit). */
export function loadNet(shapes: readonly LayerShape[], weights: string): Net {
  const bytes = Uint8Array.from(atob(weights), (c) => c.charCodeAt(0));
  let at = 0;
  const take = (n: number): Uint8Array => bytes.slice(at, (at += n));
  return shapes.map((s) => {
    const each = s.from * s.size[0] * s.size[1];
    const steps = new Float32Array(take(4 * s.to).buffer);
    const bias = new Float32Array(take(4 * s.to).buffer);
    const w = Float32Array.from(new Int8Array(take(s.to * each).buffer), (v, i) => v * steps[Math.floor(i / each)]!);
    return { ...s, weights: w, bias };
  });
}

export interface Plane {
  data: Float32Array;
  channels: number;
  height: number;
  width: number;
}

/** What the last layer says; between the layers nothing is below zero. */
export const run = (net: Net, x: Plane): Plane => net.reduce<Plane>((p, l, i) => convolve(p, l, i === net.length - 1), x);

/** The same with nothing (0) around it. */
function padded(x: Plane, [py, px]: readonly [number, number]): Plane {
  if (!py && !px) return x;
  const [height, width] = [x.height + 2 * py, x.width + 2 * px];
  const data = new Float32Array(x.channels * height * width);
  for (let c = 0; c < x.channels; c++) for (let y = 0; y < x.height; y++) {
    const from = (c * x.height + y) * x.width;
    data.set(x.data.subarray(from, from + x.width), (c * height + y + py) * width + px);
  }
  return { ...x, height, width, data };
}

/** (Three weights at a time: phones run this without a compiler, where each turn of a loop costs more than a product.) */
function convolve(x: Plane, l: Layer, last: boolean): Plane {
  const [kh, kw] = l.size;
  const [down, along] = typeof l.stride === "number" ? [l.stride, l.stride] : l.stride;
  const { data: src, height: high, width: wide } = padded(x, l.pad);
  const height = Math.floor((high - kh) / down) + 1;
  const width = Math.floor((wide - kw) / along) + 1;
  const data = new Float32Array(l.to * height * width);
  const { weights } = l;
  let k = 0;
  for (let o = 0; o < l.to; o++) {
    const base = o * height * width;
    data.fill(l.bias[o]!, base, base + height * width);
    for (let i = 0; i < l.from; i++) for (let ky = 0; ky < kh; ky++) {
      for (let kx = 0; kx < kw; kx += 3) {
        const n = Math.min(3, kw - kx);
        const [a, b, c] = [weights[k + kx]!, n > 1 ? weights[k + kx + 1]! : 0, n > 2 ? weights[k + kx + 2]! : 0];
        if (!a && !b && !c) continue;
        for (let r = 0; r < height; r++) {
          let from = (i * high + r * down + ky) * wide + kx;
          let to = base + r * width;
          const end = to + width;
          if (n === 3) for (; to < end; to++, from += along) data[to]! += a * src[from]! + b * src[from + 1]! + c * src[from + 2]!;
          else if (n === 2) for (; to < end; to++, from += along) data[to]! += a * src[from]! + b * src[from + 1]!;
          else for (; to < end; to++, from += along) data[to]! += a * src[from]!;
        }
      }
      k += kw;
    }
    if (!last) for (let i = base; i < base + height * width; i++) if (data[i]! < 0) data[i] = 0;
  }
  return { data, channels: l.to, height, width };
}
