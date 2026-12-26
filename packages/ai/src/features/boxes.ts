import type { Box } from "@freedomscan/schema";
import type { AiImage } from "../client-types.ts";

/**
 * Where on the picture? Model families speak different languages (their documentation, 2026-12-22):
 * Claude counts pixels of the picture as it was scaled for it, Gemini gives [y, x, y, x] from 0 to
 * 1000, Qwen, GLM and Doubao [x, y, x, y] from 0 to 1000. The rest is asked for the last form.
 * Recognised text lines are always the better choice; these boxes are for pages without them.
 */
export type BoxStyle = "pixels" | "yx1000" | "xy1000";

export function boxStyle(model: string): BoxStyle {
  if (/claude|qwen2\.5-?vl/i.test(model)) return "pixels";
  return /gemini|gemma/i.test(model) ? "yx1000" : "xy1000";
}

/** Claude 4.7 and later. */
const MAX_EDGE = 2576;
const MAX_TOKENS = 4784;

/** Python's `round`, which the API uses: exact halves go to the even neighbour. */
function roundEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** The size Claude scales a picture to before it looks at it. */
export function claudeSize(width: number, height: number, maxEdge = MAX_EDGE, maxTokens = MAX_TOKENS): [number, number] {
  const fits = (w: number, h: number): boolean => {
    const a = Math.ceil(w / 28);
    const b = Math.ceil(h / 28);
    return a * 28 <= maxEdge && b * 28 <= maxEdge && a * b <= maxTokens;
  };
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = claudeSize(height, width, maxEdge, maxTokens);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid, Math.max(roundEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(roundEven(lo / aspect), 1)];
}

/** What to ask for, as the last part of a rule. */
export function boxRequest(style: BoxStyle, image: AiImage): string {
  if (style === "yx1000") return "[ymin, xmin, ymax, xmax], 0–1000";
  if (style === "xy1000") return "[x1, y1, x2, y2], 0–1000";
  const [w, h] = claudeSize(image.width, image.height);
  return `[x1, y1, x2, y2], pixels, ${w}×${h}`;
}

/** The model's four numbers → our box (0..1). Undefined when they make no sense. */
export function toBox(numbers: readonly number[], style: BoxStyle, image: AiImage): Box | undefined {
  if (numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n))) return undefined;
  const [a, b, c, d] = numbers as [number, number, number, number];
  let box: Box;
  if (style === "pixels") {
    const [w, h] = claudeSize(image.width, image.height);
    box = [a / w, b / h, c / w, d / h];
  } else if (style === "yx1000") box = [b / 1000, a / 1000, d / 1000, c / 1000];
  else box = [a / 1000, b / 1000, c / 1000, d / 1000];
  // Some models answer 0..1 whatever they are asked for.
  if (numbers.every((n) => n >= 0 && n <= 1)) box = style === "yx1000" ? [b, a, d, c] : [a, b, c, d];
  if (box.some((n) => n < -0.02 || n > 1.02)) return undefined;
  const r = box.map((n) => Math.min(1, Math.max(0, n))) as Box;
  return r[2] - r[0] > 0.002 && r[3] - r[1] > 0.002 ? r : undefined;
}

export function around(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
}
