/** Faces: where they are, their eyes, nose and mouth, and the chin. Network: YuNet (MIT), 230 KB. */
import type { Box, NetJob, PictureSource, PictureView, RawResult, VisionRuntime } from "./types.ts";

export interface FacePoint {
  x: number;
  y: number;
}

/** In pixels of the picture. "Left" and "right" are those of the picture. */
export interface Face {
  /** From the hairline to the chin. */
  box: Box;
  /** 0…1; real faces are above 0.8. */
  score: number;
  eyes: readonly [FacePoint, FacePoint];
  nose: FacePoint;
  mouth: readonly [FacePoint, FacePoint];
  chin: FacePoint;
  /** Clockwise turn of the head in degrees. */
  tilt: number;
}

export interface FaceOptions {
  /** Default 0.7. */
  minScore?: number;
  /** Longest side the network sees. Default 640: faces from about 2 % of the picture's height on. */
  side?: number;
  signal?: AbortSignal;
}

const STEPS = [8, 16, 32] as const;
type Part = "cls" | "obj" | "bbox" | "kps";
type Outputs = Record<`${Part}_${(typeof STEPS)[number]}`, { as: "raw" }>;
const OUTPUTS = Object.fromEntries(STEPS.flatMap((s) => (["cls", "obj", "bbox", "kps"] as const).map((p) => [`${p}_${s}`, { as: "raw" }]))) as Outputs;

export interface FoundFaces {
  /** The largest first. */
  faces: Face[];
  /** Size of the upright picture. */
  width: number;
  height: number;
}

export async function findFaces(runtime: VisionRuntime, image: PictureSource, { minScore = 0.7, side = 640, signal }: FaceOptions = {}): Promise<FoundFaces> {
  const job: NetJob<Outputs> = { net: "faces", inputs: { input: { image, side, multiple: 32, order: "bgr", scale: 1 } }, outputs: OUTPUTS, signal };
  const { outputs, views } = await runtime.run(job);
  const view = views.input as PictureView;
  return { faces: readFaces(outputs, view, minScore), width: view.width, height: view.height };
}

/** The network's answer: for every cell of three grids a score, a box and five points. */
export function readFaces(outputs: Record<string, Pick<RawResult, "data">>, view: PictureView, minScore: number): Face[] {
  const px = (v: number) => view.x + v * view.scaleX;
  const py = (v: number) => view.y + v * view.scaleY;
  const all: Face[] = [];
  for (const step of STEPS) {
    const get = (part: Part) => (outputs[`${part}_${step}`] as { data: Float32Array }).data;
    const [cls, obj, box, points] = [get("cls"), get("obj"), get("bbox"), get("kps")];
    const columns = Math.round(view.width / view.scaleX / step);
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i] as number)) * Math.min(1, Math.max(0, obj[i] as number)));
      if (score < minScore) continue;
      const column = i % columns;
      const row = (i - column) / columns;
      const cx = (column + (box[i * 4] as number)) * step;
      const cy = (row + (box[i * 4 + 1] as number)) * step;
      const w = Math.exp(box[i * 4 + 2] as number) * step;
      const h = Math.exp(box[i * 4 + 3] as number) * step;
      const at = (k: number): FacePoint => ({ x: px((column + (points[i * 10 + k * 2] as number)) * step), y: py((row + (points[i * 10 + k * 2 + 1] as number)) * step) });
      all.push(withChin({ box: { x: px(cx - w / 2), y: py(cy - h / 2), width: w * view.scaleX, height: h * view.scaleY }, score, eyes: [at(0), at(1)], nose: at(2), mouth: [at(3), at(4)] }));
    }
  }
  // Neighbouring cells see the same face: the surest one speaks for it.
  all.sort((a, b) => b.score - a.score);
  const faces: Face[] = [];
  for (const f of all) if (faces.every((g) => overlap(f.box, g.box) < 0.3)) faces.push(f);
  return faces.sort((a, b) => b.box.height - a.box.height);
}

const middle = (a: FacePoint, b: FacePoint): FacePoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * The box ends at the chin while the head is upright. A leaning head has a box around its corners;
 * there the chin follows from eyes and mouth (1.75 times as far, measured on 36 portraits: 1.69–1.88).
 */
function withChin(f: Omit<Face, "chin" | "tilt">): Face {
  const eye = middle(f.eyes[0], f.eyes[1]);
  const mouth = middle(f.mouth[0], f.mouth[1]);
  const turn = Math.atan2(f.eyes[1].y - f.eyes[0].y, f.eyes[1].x - f.eyes[0].x);
  const far = Math.max(1e-6, Math.hypot(mouth.x - eye.x, mouth.y - eye.y));
  const byBox = (f.box.y + f.box.height - eye.y) / Math.max(0.5, Math.cos(turn));
  const down = Math.min(1.95, Math.max(1.6, Math.abs(turn) < 0.17 ? byBox / far : 1.75)) * far;
  // Along the middle of the face, which stands upright on the line through the eyes.
  return { ...f, chin: { x: eye.x - Math.sin(turn) * down, y: eye.y + Math.cos(turn) * down }, tilt: (turn * 180) / Math.PI };
}

/** Shared part of two boxes. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.width * a.height + b.width * b.height - w * h);
}

/** Faces that could be meant too: small ones far behind don't count. */
export const rivals = (faces: readonly Face[]): number => faces.filter((f) => f.box.height > (faces[0] as Face).box.height * 0.4).length - (faces.length > 0 ? 1 : 0);

/**
 * The part of a picture that an ID photo can need: a person down to the waist (some countries want
 * that) and room to move the frame. Null when the picture has not much more than that.
 */
export function personArea(face: Face, picture: { width: number; height: number }): Box | null {
  // The box reaches from the hairline to the chin: three quarters of a head with hair.
  const head = face.box.height * 1.35;
  const middleX = face.box.x + face.box.width / 2;
  const x0 = Math.max(0, middleX - head * 1.9);
  const x1 = Math.min(picture.width, middleX + head * 1.9);
  const y0 = Math.max(0, face.chin.y - head * 1.85);
  const y1 = Math.min(picture.height, face.chin.y + head * 2.4);
  const box = { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0), height: Math.ceil(y1) - Math.floor(y0) };
  return box.width * box.height > picture.width * picture.height * 0.6 ? null : box;
}
