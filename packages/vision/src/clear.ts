/**
 * NERVE in 8-bit arithmetic: three times as fast on a phone, and to the eye the same picture. This
 * writes a small graph that takes its weights out of the downloaded file next to it; ONNX Runtime
 * rounds them to 8 bits when it opens the graph. What is missing for that in the downloaded file is
 * how large the values between the layers get; that is the table below.
 */
import { Graph, placesIn } from "./onnx.ts";

type Range = readonly [low: number, high: number];

/**
 * Smallest and largest values, for each block: of what comes in, of what is between its two layers
 * (nothing below 0 gets through there), and of what the block adds. Measured by `bench/ranges.py`.
 */
const STREAM = [[-1.55, 1.58], [-1.59, 1.08], [-1.7, 1.03], [-1.61, 1.05], [-1.64, 1.09], [-1.69, 1.1], [-1.64, 1.02], [-1.7, 1.15], [-1.69, 1.16], [-1.72, 1.37], [-1.55, 1.31], [-1.55, 1.36], [-1.56, 1.44], [-1.44, 1.39], [-1.32, 1.32], [-1.43, 1.95], [-1.52, 2.18], [-1.75, 2.4], [-2.06, 2.61], [-1.94, 2.58], [-1.99, 2.69], [-2.82, 2.94], [-3, 3.76], [-4.22, 4.97]] as const;
const HIDDEN = [1.28, 1.02, 0.82, 1.32, 1.04, 1.37, 1.27, 1.55, 1.41, 1.41, 1.7, 1.45, 1.62, 1.53, 1.86, 2.07, 2.12, 2.6, 2.82, 2.61, 3.6, 3.75, 4.64, 10.28] as const;
const CHANGE = [[-1.44, 0.96], [-0.48, 0.72], [-0.39, 0.56], [-0.46, 0.39], [-0.55, 0.56], [-0.76, 0.64], [-0.61, 0.72], [-0.66, 0.63], [-0.62, 0.68], [-0.76, 1.01], [-1.07, 1.01], [-0.8, 1.2], [-0.92, 1.07], [-0.98, 0.91], [-0.93, 1.11], [-1.24, 1.69], [-1.16, 0.74], [-1.18, 1.01], [-1.21, 1.12], [-0.94, 0.92], [-1.33, 1.37], [-1.61, 1.49], [-3.35, 2.66], [-4.95, 4.65]] as const;

/** Has to be in the name of saved graphs: a new number when something changes here. */
export const CLEAR_VERSION = 1;

/** `file`: the downloaded network, `name`: how it is called on the disk. The graph has to be saved in the same folder. */
export function clearGraph(file: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  const places = placesIn(file);
  const g = new Graph("clear");
  const weights = (layer: string): string => {
    const place = places.get(`${layer}.weight`);
    if (!place) throw new Error(`"${name}" has no layer "${layer}"`);
    return g.stored(name, place);
  };
  /** Rounded to 256 steps and back: the runtime turns a layer between two of these into an 8-bit one. */
  const steps = (value: string, [low, high]: Range): string => {
    const [scale, zero] = [g.scalar("float32", (high - low) / 255), g.scalar("uint8", Math.round((-low / (high - low)) * 255))];
    return g.node("DequantizeLinear", [g.node("QuantizeLinear", [value, scale, zero]), scale, zero]);
  };
  const layer = (value: string, name: string, planes: number): string => {
    const w = weights(name);
    // One scale for each plane that comes out; never 0, not even for a plane that does nothing.
    const largest = g.node("ReduceMax", [g.node("Abs", [w]), g.ints(1, 2, 3)], { keepdims: 0 });
    const scale = g.node("Max", [g.div(largest, g.float(127)), g.float(1e-9)]);
    const zero = g.zeros(planes);
    const rounded = g.node("DequantizeLinear", [g.node("QuantizeLinear", [w, scale, zero], { axis: 0 }), scale, zero], { axis: 0 });
    return g.node("Conv", [value, rounded], { kernel_shape: [3, 3], pads: [1, 1, 1, 1] });
  };

  const x = g.input("photo", "float32", [1, 3, "height", "width"]);
  // The first and the last layer are small and stay exact.
  const first = g.node("Conv", [x, weights("stem")], { kernel_shape: [5, 5], pads: [2, 2, 2, 2] });
  let stream = first;
  HIDDEN.forEach((high, i) => {
    const hidden = steps(layer(steps(stream, STREAM[i] as Range), `blocks.${i}.conv1`, 64), [0, high]);
    stream = g.add2(stream, steps(layer(hidden, `blocks.${i}.conv2`, 64), CHANGE[i] as Range));
  });
  const last = g.node("Conv", [g.add2(first, stream), weights("upsampler.0")], { kernel_shape: [3, 3], pads: [1, 1, 1, 1] });
  // The network only makes what plain enlarging leaves out. That is a layer here too: "Resize" takes ten times as long.
  const wide = g.node("Pad", [x, g.ints(0, 0, 2, 2, 0, 0, 2, 2)], { mode: "edge" });
  const plain = g.node("Conv", [wide, g.planes([12, 1, 5, 5], [0, 1, 2].flatMap(() => CUBIC))], { kernel_shape: [5, 5], group: 3 });
  g.output("picture", g.node("DepthToSpace", [g.add2(last, plain)], { blocksize: 2, mode: "CRD" }), "float32", [1, 3, "height2", "width2"]);
  return g.bytes();
}

/** Cubic enlarging to twice the size: four new pixels, each out of 5 × 5 old ones. */
const CUBIC = (() => {
  const a = -0.75;
  const weight = (d: number) => (d <= 1 ? (a + 2) * d ** 3 - (a + 3) * d ** 2 + 1 : d < 2 ? a * (d ** 3 - 5 * d ** 2 + 8 * d - 4) : 0);
  const [before, after] = [-0.25, 0.25].map((at) => [-2, -1, 0, 1, 2].map((i) => weight(Math.abs(i - at)))) as [number[], number[]];
  return [before, after].flatMap((row) => [before, after].flatMap((column) => row.flatMap((y) => column.map((x) => x * y))));
})();
