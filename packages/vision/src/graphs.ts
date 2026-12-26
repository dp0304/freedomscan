/**
 * The arithmetic around the matting networks, as networks of their own (see `onnx.ts`): it works on
 * millions of values and runs where they are.
 */
import { Graph } from "./onnx.ts";

/** Raise it when a graph changes: apps keep the files under this name. */
export const GRAPHS_VERSION = 1;

/** Below and above, the rough outline is taken at its word. */
const SURE = { out: 0.04, in: 0.96 };
/** Half the width of the zone around the outline that is looked at closely, in px of the rough outline. */
const ZONE = 8;

/**
 * From the rough outline to what the hair network wants to know: surely person, surely not, and
 * "look here" in between.
 *
 * in: `image` [1,3,H,W] −1…1, `rough` [1,1,h,w] 0…255, `keep` [1,1,·,·] 0: leave out, 128: as `rough` says, 255: person
 * out: `pixels` [1,4,H,W], `zones` [1,1,H,W] 0 / 127 / 255
 */
export function trimapGraph(): Uint8Array<ArrayBuffer> {
  const g = new Graph("trimap");
  const image = g.input("image", "float32", [1, 3, "H", "W"]);
  const rough = g.input("rough", "uint8", [1, 1, "h", "w"]);
  const keep = g.input("keep", "uint8", [1, 1, "kh", "kw"]);
  const byte = g.float(1 / 255);
  const one = g.float(1);
  const said = g.resize(g.mul(g.asFloat(keep), g.float(1 / 128)), g.sizeOf(rough), "linear", 1);
  const outline = g.node("Max", [g.mul(g.mul(g.asFloat(rough), byte), g.unit(said)), g.unit(g.sub(said, one))]);
  // A zone shrinks where anything else is near. Beyond the picture's edge there is nothing.
  const shrink = (test: string): string => {
    let other = g.sub(one, g.asFloat(test));
    other = g.node("MaxPool", [other], { kernel_shape: [1, 2 * ZONE + 1], pads: [0, ZONE, 0, ZONE] });
    other = g.node("MaxPool", [other], { kernel_shape: [2 * ZONE + 1, 1], pads: [ZONE, 0, ZONE, 0] });
    return g.sub(one, other);
  };
  const inside = shrink(g.node("Greater", [outline, g.float(SURE.in)]));
  const outside = shrink(g.node("Less", [outline, g.float(SURE.out)]));
  const half = g.float(0.5);
  const zones = g.resize(g.add2(half, g.mul(half, g.sub(inside, outside))), g.sizeOf(image), "nearest", 1);
  g.output("pixels", g.node("Concat", [image, zones], { axis: 1 }), "float32", [1, 4, "H", "W"]);
  g.output("zones", g.node("Cast", [g.mul(zones, g.float(255))], { to: 2 }), "uint8", [1, 1, "H", "W"]);
  return g.bytes();
}

/** The coarse steps work on pieces of this many px. */
const COARSE = 8;

/**
 * The finished outline, and the person's own colours up to the tips of the hair. At a soft edge a
 * pixel is a mixture of the person and what was behind; put on another colour, the old background
 * shines through as a seam. What each of the two looks like near an edge is estimated from around
 * it, first widely, then closely (Forte 2021, "Approximate Fast Foreground Colour Estimation").
 *
 * in: `picture` [1,3,Y,X] 0…1, `outline` [1,1,H,W] 0…1, `zones` [1,1,H,W] from the first graph
 * out: `mask` [1,1,Y,X], `person` [1,3,Y,X]: the person on one even colour, that of the picture's upper corners
 */
export function cleanGraph(): Uint8Array<ArrayBuffer> {
  const g = new Graph("clean");
  const picture = g.input("picture", "float32", [1, 3, "Y", "X"]);
  const outline = g.input("outline", "float32", [1, 1, "H", "W"]);
  const zones = g.asFloat(g.input("zones", "uint8", [1, 1, "H", "W"]));
  const one = g.float(1);
  const zero = g.float(0);
  const tiny = g.float(1e-5);
  const size = g.sizeOf(picture);

  // Only the zone in between is the network's to decide; the last two percent are noise.
  const decided = g.node("Where", [g.node("Less", [zones, g.float(64)]), zero, g.node("Where", [g.node("Greater", [zones, g.float(191)]), one, outline])]);
  const small = g.unit(g.div(g.sub(decided, g.float(0.02)), g.float(0.96)));
  // Not "cubic": it took four fifths of the time of this graph, and the finished photo is half as large.
  const a = g.unit(g.resize(small, size, "linear", 1));
  const b = g.sub(one, a);

  const mean = (v: string, k: number): string => g.node("AveragePool", [v], { kernel_shape: [k, k], pads: [k >> 1, k >> 1, k >> 1, k >> 1] });
  const pieces = (v: string): string => g.node("AveragePool", [v], { kernel_shape: [COARSE, COARSE], strides: [COARSE, COARSE] });
  /** A pixel's own colour, once it is known what person and background look like around it. */
  const own = (person: string, behind: string): string => g.unit(g.add2(person, g.mul(a, g.sub(picture, g.add2(g.mul(a, person), g.mul(b, behind))))));

  const personSum = pieces(g.mul(picture, a));
  const behindSum = pieces(g.mul(picture, b));
  const share = pieces(a);
  const wide = 11;
  const shareWide = mean(share, wide);
  const personWide = g.resize(g.div(mean(personSum, wide), g.add2(shareWide, tiny)), size, "linear", 3);
  const behindWide = g.resize(g.div(mean(behindSum, wide), g.add2(g.sub(one, shareWide), tiny)), size, "linear", 3);
  const first = own(personWide, behindWide);

  const close = 7;
  const shareClose = mean(a, close);
  const personClose = g.div(mean(g.mul(first, a), close), g.add2(shareClose, tiny));
  const behindClose = g.div(mean(g.mul(behindWide, b), close), g.add2(g.sub(one, shareClose), tiny));
  const colours = own(personClose, behindClose);

  const corners = g.resize(g.add2(personSum, behindSum), g.ints(8, 8), "linear", 3, { antialias: 1 });
  const corner = (x: number): string => g.node("Slice", [corners, g.ints(0, x), g.ints(1, x + 1), g.ints(2, 3)]);
  const wall = g.mul(g.add2(corner(0), corner(7)), g.float(0.5));

  g.output("mask", a, "float32", [1, 1, "Y", "X"]);
  g.output("person", g.add2(g.mul(a, colours), g.mul(b, wall)), "float32", [1, 3, "Y", "X"]);
  return g.bytes();
}
