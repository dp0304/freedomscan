/** Draws codes in every style and reads them back: as they are, and the way a phone camera sees them. */
import jsQR from "jsqr";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { barcode } from "../../src/compose/code/barcode.ts";
import { qrPoster } from "../../src/compose/code/poster.ts";
import { qrCode } from "../../src/compose/code/style.ts";
import { sampleContent, TEMPLATES } from "../../src/compose/registry/index.ts";
import { scene } from "../../src/compose/samples/index.ts";
import type { BarcodeData, Canvas, QrData, QrPosterId, QrPosterOptions, QrStyle } from "../../src/compose/types.ts";

export interface Case {
  name: string;
  /** Text that has to come back. */
  want: string;
  kind: "qr" | "poster" | "barcode";
  data: QrData | BarcodeData | string;
  style?: QrStyle & Partial<QrPosterOptions>;
  /** Draw a picture in the middle. */
  logo?: boolean;
}
export interface Result {
  name: string;
  clean: string | null;
  /** Tilted, small, blurred, noisy, warm light. */
  camera: string | null;
  jsqr: string | null;
}

/** What is left of a sign photographed from the side in poor light. */
function photographed(c: Canvas, size: number, angle: number): Canvas {
  const s = Math.round(size * 1.5);
  const out = new OffscreenCanvas(s, Math.round((s * c.height) / c.width));
  const g = out.getContext("2d") as OffscreenCanvasRenderingContext2D;
  g.fillStyle = "#b9ad98";
  g.fillRect(0, 0, out.width, out.height);
  g.imageSmoothingQuality = "high";
  g.translate(out.width / 2, out.height / 2);
  g.rotate(angle);
  g.transform(1, 0.05, -0.08, 0.94, 0, 0);
  const k = size / c.width;
  // Shrunk in steps, then once more through a smaller canvas for the blur.
  const small = new OffscreenCanvas(Math.round(size * 0.72), Math.round((size * 0.72 * c.height) / c.width));
  const h = small.getContext("2d") as OffscreenCanvasRenderingContext2D;
  h.imageSmoothingQuality = "high";
  h.drawImage(c, 0, 0, small.width, small.height);
  g.drawImage(small, (-c.width * k) / 2, (-c.height * k) / 2, c.width * k, c.height * k);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "multiply";
  const light = g.createLinearGradient(0, 0, out.width, out.height);
  light.addColorStop(0, "#fff4dc");
  light.addColorStop(1, "#a49a8c");
  g.fillStyle = light;
  g.fillRect(0, 0, out.width, out.height);
  const img = g.getImageData(0, 0, out.width, out.height);
  let seed = 9;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    const n = ((seed >>> 16) % 25) - 12;
    for (let j = 0; j < 3; j++) img.data[i + j] = (img.data[i + j] as number) + n;
  }
  g.putImageData(img, 0, 0);
  return out;
}

async function read(c: Canvas, kind: Case["kind"]): Promise<string | null> {
  const img = (c.getContext("2d") as OffscreenCanvasRenderingContext2D).getImageData(0, 0, c.width, c.height);
  const r = await readBarcodes(img, { formats: kind === "barcode" ? ["EAN13", "Code128"] : ["QRCode"], tryHarder: true });
  return r[0]?.isValid ? r[0].text : null;
}

export default async (cases: readonly Case[]): Promise<Result[]> => {
  await prepareZXingModule({ overrides: { locateFile: () => new URL("/zxing.wasm", self.location.href).href }, fireImmediately: true });
  const list = cases.length > 0 ? cases : fromRegistry();
  const out: Result[] = [];
  const picture = scene("shop", 400, 400);
  for (const c of list) {
    const style = { ...c.style, ...(c.logo ? { logo: picture } : {}) };
    const canvas = c.kind === "barcode" ? barcode(c.data as BarcodeData) : c.kind === "poster" ? qrPoster(c.data as QrData, style as QrPosterOptions) : qrCode(c.data as QrData, style);
    const img = (canvas.getContext("2d") as OffscreenCanvasRenderingContext2D).getImageData(0, 0, canvas.width, canvas.height);
    out.push({
      name: c.name,
      clean: await read(canvas, c.kind),
      // Bars need about 3 px each: people go closer to a barcode than to a QR code.
      camera: await read(photographed(canvas, c.kind === "qr" ? 330 : 620, 0.12), c.kind),
      jsqr: c.kind === "qr" ? (jsQR(img.data, img.width, img.height)?.data ?? null) : null,
    });
  }
  return out;
};

/** Everything the app lists, with its sample. */
function fromRegistry(): Case[] {
  return TEMPLATES.filter((t) => t.group === "qr" || t.group === "barcode").flatMap((t): Case[] => {
    if (t.group === "barcode") {
      const d = sampleContent<BarcodeData>(t.id, "en");
      return [{ name: t.id, kind: "barcode", data: d, want: "" }];
    }
    const s = sampleContent<{ data: QrData; style?: QrStyle } & Omit<QrPosterOptions, "design">>(t.id, "zh-Hant");
    const poster = t.id.startsWith("qr-poster");
    const style = poster ? { ...s, design: t.id as QrPosterId, lang: "zh-Hant" as const } : { ...s.style, size: 600 };
    return [false, true].map((logo) => ({ name: `${t.id}${logo ? " + picture" : ""}`, kind: poster ? ("poster" as const) : ("qr" as const), data: s.data, style, logo, want: "" }));
  });
}
