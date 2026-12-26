/** Greeting cards: 20 drawings with a photo slot, in three shapes and three languages. */
import { contextOf, makeCanvas } from "../kit/canvas.ts";
import { sampleContent } from "../registry/index.ts";
import type { Canvas, CardAspect, CardContent, CardId, CardOptions } from "../types.ts";
import { fathersDay, mothersDay, teachersDay } from "./family.ts";
import { dragonBoatFestival, lanternFestival, midAutumn, springFestival } from "./festival.ts";
import { award, invitation } from "./formal.ts";
import { type Card, type Draw, wordsOf } from "./kit.ts";
import { birthday, fullMonth, wedding } from "./life.ts";
import { graduation, housewarming, opening, thankYou } from "./places.ts";
import { christmas, goodMorning, newYear, valentine } from "./season.ts";

const HEIGHT: Record<CardAspect, number> = { "3:4": 4000 / 3, "1:1": 1000, "9:16": 16000 / 9 };

const CARDS: Record<CardId, Draw> = {
  "card-spring-festival": springFestival,
  "card-lantern-festival": lanternFestival,
  "card-dragon-boat": dragonBoatFestival,
  "card-mid-autumn": midAutumn,
  "card-mothers-day": mothersDay,
  "card-fathers-day": fathersDay,
  "card-teachers-day": teachersDay,
  "card-birthday": birthday,
  "card-wedding": wedding,
  "card-full-month": fullMonth,
  "card-housewarming": housewarming,
  "card-opening": opening,
  "card-graduation": graduation,
  "card-thank-you": thankYou,
  "card-christmas": christmas,
  "card-new-year": newYear,
  "card-valentine": valentine,
  "card-good-morning": goodMorning,
  "card-invitation": invitation,
  "card-award": award,
};

export function greetingCard(template: CardId, content: CardContent, options: CardOptions = {}): Canvas {
  const draw = CARDS[template];
  if (!draw) throw new RangeError(`@freedomscan/studio: unknown card ${template}`);
  const aspect = options.aspect ?? "3:4";
  const h = HEIGHT[aspect];
  const width = Math.max(16, Math.round(options.width ?? 1242));
  const canvas = makeCanvas(width, (width * h) / 1000);
  const ctx = contextOf(canvas);
  const lang = options.lang ?? "zh-Hant";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / 1000, canvas.height / h);
  // Not filled in yet: the usual greeting. Emptied on purpose: no title.
  const t = wordsOf(content.title === undefined ? { ...content, title: sampleContent<CardContent>(template, lang).title ?? "" } : content);
  const card: Card = { ctx, w: 1000, h, lang, en: lang === "en", aspect, tall: aspect === "9:16", square: aspect === "1:1", t, photo: options.photo ?? null };
  draw(card);
  return canvas;
}
