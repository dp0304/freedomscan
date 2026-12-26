/**
 * A canvas for tests: happy-dom has the element, not the drawing. Pixels go in and out; lines and letters
 * are left out, letters only have a width, and what is drawn from another canvas only comes over with
 * `copies`. What is saved from it is only the head of a JPEG, with the right size.
 */
import type { RgbaImage } from "@freedomscan/imaging";

const drawn = new WeakMap<HTMLCanvasElement, RgbaImage>();

export function pixelsOf(canvas: HTMLCanvasElement): RgbaImage {
  const [width, height] = [canvas.width, canvas.height];
  let img = drawn.get(canvas);
  if (img?.width !== width || img.height !== height) drawn.set(canvas, (img = { width, height, data: new Uint8ClampedArray(width * height * 4) }));
  return img;
}

export function canvasOf(img: RgbaImage): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [img.width, img.height];
  drawn.set(canvas, { ...img, data: new Uint8ClampedArray(img.data) });
  return canvas;
}

/** The head of a JPEG: enough to be put into a PDF. */
export const jpegHead = (w: number, h: number): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);

function copy(from: RgbaImage, to: RgbaImage, dx: number, dy: number) {
  for (let y = Math.max(0, -dy); y < Math.min(from.height, to.height - dy); y++) {
    for (let x = Math.max(0, -dx); x < Math.min(from.width, to.width - dx); x++) {
      const i = (y * from.width + x) * 4;
      to.data.set(from.data.subarray(i, i + 4), ((y + dy) * to.width + x + dx) * 4);
    }
  }
}

/** Another canvas, laid on this one larger or smaller than it is. */
function lay(from: RgbaImage, to: RgbaImage, dx: number, dy: number, w: number, h: number) {
  for (let y = Math.max(0, Math.round(dy)); y < Math.min(to.height, dy + h); y++) {
    for (let x = Math.max(0, Math.round(dx)); x < Math.min(to.width, dx + w); x++) {
      const [u, v] = [Math.floor(((x - dx) / w) * from.width), Math.floor(((y - dy) / h) * from.height)];
      if (u < 0 || v < 0 || u >= from.width || v >= from.height) continue;
      const i = (v * from.width + u) * 4;
      to.data.set(from.data.subarray(i, i + 4), (y * to.width + x) * 4);
    }
  }
}

export function installCanvas({ copies = false }: { copies?: boolean } = {}): void {
  (globalThis as Record<string, unknown>).ImageData = class {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      [this.data, this.width, this.height] = [data, width, height];
    }
  };
  (globalThis as Record<string, unknown>).Path2D ??= class {
    addPath() {}
  };
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    const nothing = () => undefined;
    return {
      canvas: this,
      globalCompositeOperation: "source-over",
      fillStyle: "#000",
      ...Object.fromEntries(["fillRect", "drawImage", "beginPath", "arc", "roundRect", "fill", "stroke", "setLineDash", "translate", "rotate", "fillText"].map((name) => [name, nothing])),
      ...(copies ? { drawImage: (from: HTMLCanvasElement, x: number, y: number, w = from.width, h = from.height) => lay(pixelsOf(from), pixelsOf(this), x, y, w, h) } : {}),
      measureText: (text: string) => ({ width: [...text].length * 10 }),
      getImageData: (x: number, y: number, width: number, height: number) => {
        const part = { width, height, data: new Uint8ClampedArray(width * height * 4) };
        copy(pixelsOf(this), part, -x, -y);
        return part;
      },
      putImageData: (img: RgbaImage, x: number, y: number) => copy(img, pixelsOf(this), x, y),
    };
  } as unknown as HTMLCanvasElement["getContext"];
  HTMLCanvasElement.prototype.toDataURL = (type = "image/png") => `data:${type};base64,`;
  HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, done, type) {
    done(new Blob([jpegHead(this.width, this.height) as BlobPart], { type: type ?? "image/png" }));
  };
}
