/**
 * Watermark camera (水印相機): time, place and notes drawn onto a photo.
 *
 * A stamp is laid out in units of a thousandth of the photo's shorter side, so it takes the same
 * share of the picture in the live preview, in portrait, in landscape and in the final file.
 * `cameraStampLayer` gives the stamp alone, cropped and transparent, for the camera preview;
 * `cameraStamp` burns exactly the same pixels into the photo.
 */
import { contextOf, drawPicture, makeCanvas } from "../kit/canvas.ts";
import { clamp } from "../kit/math.ts";
import { moment } from "../kit/date.ts";
import type { Canvas, Picture, Size, StampLayer, StampOptions } from "../types.ts";
import type { Drawing, Scene } from "./common.ts";
import { DESIGNS } from "./designs.ts";

export function cameraStampLayer(size: Size, options: StampOptions): StampLayer {
  const design = DESIGNS[options.design];
  if (!design) throw new RangeError(`@freedomscan/studio: unknown stamp ${options.design}`);
  const lang = options.lang ?? "zh-Hant";
  const fields = options.fields ?? {};
  const when = moment(fields.time ?? new Date(), options.timeZone) ?? (moment(new Date(), options.timeZone) as NonNullable<ReturnType<typeof moment>>);
  let u = (Math.min(size.width, size.height) / 1000) * clamp(options.scale ?? 1, 0.4, 2.5);
  let scene: Scene;
  let d: Drawing;
  for (let i = 0; ; i++) {
    scene = { W: size.width / u, H: size.height / u, lang, f: fields, when, ...(options.accent ? { accent: options.accent } : {}), at: options.at ?? design.at };
    d = design.draw(scene);
    if (d.whole || i > 3) break;
    // Too much text for a small or very narrow photo: smaller, but whole.
    const fit = Math.min((scene.W - 2 * Math.min(d.margin, 24)) / d.w, (scene.H - 2 * Math.min(d.margin, 24)) / d.h);
    if (fit >= 1) break;
    u *= Math.max(0.35, fit * 0.98);
  }
  const mx = d.whole ? 0 : Math.max(0, Math.min(d.margin, (scene.W - d.w) / 2));
  const my = d.whole ? 0 : Math.max(0, Math.min(d.margin, (scene.H - d.h) / 2));
  const x = scene.at.endsWith("left") ? mx : scene.W - mx - d.w;
  const y = scene.at.startsWith("top") ? my : scene.H - my - d.h;
  // Shadows and scrims reach further than the box.
  const left = Math.max(0, Math.floor((x - d.bleed) * u));
  const top = Math.max(0, Math.floor((y - d.bleed) * u));
  const right = Math.min(Math.round(size.width), Math.ceil((x + d.w + d.bleed) * u));
  const bottom = Math.min(Math.round(size.height), Math.ceil((y + d.h + d.bleed) * u));
  const canvas = makeCanvas(Math.max(1, right - left), Math.max(1, bottom - top));
  const ctx = contextOf(canvas);
  ctx.translate(-left, -top);
  ctx.scale(u, u);
  ctx.translate(x, y);
  d.paint(ctx, { x, y });
  if (options.opacity !== undefined && options.opacity < 1) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = `rgba(0,0,0,${clamp(options.opacity, 0, 1)})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return { canvas, x: left, y: top, width: canvas.width, height: canvas.height };
}

export function cameraStamp(photo: Picture, options: StampOptions): Canvas {
  const canvas = makeCanvas(photo.width, photo.height);
  const ctx = contextOf(canvas);
  drawPicture(ctx, photo, { x: 0, y: 0, w: canvas.width, h: canvas.height });
  const s = cameraStampLayer(canvas, options);
  ctx.drawImage(s.canvas, s.x, s.y);
  return canvas;
}
