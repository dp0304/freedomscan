/** Drawn stand-ins for missing pictures: used in template thumbnails and in the gallery, never in what people save. */
import { contextOf, makeCanvas } from "../kit/canvas.ts";
import type { Canvas, Ctx, Lang } from "../types.ts";
import { booklet, idBack, idFront, licenceBack, licenceFront, passportSpread, receipt, studentBack, studentFront } from "./papers.ts";
import { IAN, NORA, portrait, SUMMER } from "./people.ts";
import * as scenes from "./scenes.ts";

const SCENES = {
  sunrise: scenes.sunrise,
  dusk: scenes.dusk,
  lake: scenes.lake,
  couple: scenes.couple,
  baby: scenes.baby,
  crayon: scenes.crayon,
  noodles: scenes.noodles,
  site: scenes.site,
  parcel: scenes.parcel,
  room: scenes.room,
  shop: scenes.shop,
  cake: scenes.cake,
  leak: scenes.leak,
  "family-red": scenes.familyRed,
  "family-moon": scenes.familyMoon,
  "family-green": scenes.familyGreen,
  nora: (ctx: Ctx, w: number, h: number) => portrait(ctx, w, h, NORA),
  ian: (ctx: Ctx, w: number, h: number) => portrait(ctx, w, h, IAN),
  summer: (ctx: Ctx, w: number, h: number) => portrait(ctx, w, h, SUMMER, ["#F4F0EA", "#DDD6CB"]),
  "summer-blue": (ctx: Ctx, w: number, h: number) => portrait(ctx, w, h, SUMMER, ["#5FA0DC", "#3F7FC4"]),
} as const;
export type SceneId = keyof typeof SCENES;
export const SCENE_IDS = Object.keys(SCENES) as SceneId[];

/** A scene drawn at `width` × `height` px. */
export function scene(id: SceneId, width: number, height: number): Canvas {
  const c = makeCanvas(width, height);
  SCENES[id](contextOf(c), c.width, c.height);
  return c;
}

export { booklet, idBack, idFront, licenceBack, licenceFront, passportSpread, receipt, studentBack, studentFront };
export { sampleSeal, sampleSignature } from "./papers.ts";
export type { Lang };
