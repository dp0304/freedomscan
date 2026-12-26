/** Friendly drawn people for sample pictures: nobody real, no faces from anywhere. */
import { alpha, darken, lighten, mix } from "../kit/color.ts";
import { at, disc, fillBox, linear, radial, svg } from "../kit/draw.ts";
import type { Ctx } from "../types.ts";

export type Hair = "bob" | "short" | "long" | "bun" | "bowl" | "tails" | "crop";
export type Wear = "blazer" | "knit" | "shirt" | "dress" | "mandarin";

export interface Person {
  hair: Hair;
  hairColor?: string;
  skin?: string;
  wear?: Wear;
  color?: string;
  /** Shirt or lining under a blazer. */
  under?: string;
  glasses?: boolean;
  /** Bigger eyes, rounder face. */
  child?: boolean;
  smile?: "soft" | "open";
}

const FACE = "M-98-30C-100 40-86 90-46 116C-22 131 22 131 46 116C86 90 100 40 98-30C96-112 60-150 0-150C-60-150-96-112-98-30Z";
const CHILD_FACE = "M-104-20C-108 48-90 88-50 108C-24 120 24 120 50 108C90 88 108 48 104-20C100-108 62-146 0-146C-62-146-100-108-104-20Z";

/** Head and shoulders; (0, 0) is the middle of the face, the head is about 280 tall, shoulders end at y = 440. */
export function person(ctx: Ctx, p: Person): void {
  const skin = p.skin ?? "#F2C9A8";
  const hair = p.hairColor ?? "#2C2430";
  const color = p.color ?? "#27364F";
  const shade = mix(skin, "#C26B4E", 0.32);

  hairBack(ctx, p.hair, hair);
  // Neck, then clothes; children have hardly any neck.
  at(ctx, 0, p.child ? -58 : -40, {}, () => {
    ctx.fillStyle = linear(ctx, 0, 110, 0, 214, [[0, mix(skin, shade, 0.8)], [1, skin]]);
    ctx.fill(svg("M-44 70L-46 176C-60 214-30 236 0 236C30 236 60 214 46 176L44 70Z"));
    clothes(ctx, p.wear ?? "knit", color, p.under ?? "#FFFFFF", skin);
  });

  // Ears
  for (const s of [-1, 1]) {
    ctx.fillStyle = mix(skin, shade, 0.25);
    ctx.beginPath();
    ctx.ellipse(s * 99, 6, 17, 27, s * -0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  const face = svg(p.child ? CHILD_FACE : FACE);
  ctx.fillStyle = radial(ctx, -26, -50, 20, 250, [[0, lighten(skin, 0.16)], [0.55, skin], [1, mix(skin, shade, 0.5)]]);
  ctx.fill(face);

  features(ctx, p, skin);
  hairFront(ctx, p.hair, hair);
}

function features(ctx: Ctx, p: Person, skin: string): void {
  const ink = "#2A2230";
  const y = p.child ? 14 : 4;
  const dx = p.child ? 42 : 38;
  for (const s of [-1, 1]) {
    // Cheek
    ctx.fillStyle = radial(ctx, s * 62, y + 44, 2, 34, [[0, "rgba(236,104,88,0.34)"], [1, "rgba(236,104,88,0)"]]);
    ctx.fillRect(s * 62 - 36, y + 8, 72, 72);
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(s * dx, y, p.child ? 10 : 7.6, p.child ? 12.5 : 10, 0, 0, Math.PI * 2);
    ctx.fill();
    disc(ctx, s * dx + 3, y - 4, p.child ? 3.4 : 2.5, "rgba(255,255,255,0.92)");
    ctx.strokeStyle = alpha(p.hairColor ?? ink, 0.85);
    ctx.lineCap = "round";
    ctx.lineWidth = p.child ? 5 : 6;
    ctx.beginPath();
    ctx.moveTo(s * (dx - 17), y - 27);
    ctx.quadraticCurveTo(s * (dx + 2), y - 36, s * (dx + 20), y - 26);
    ctx.stroke();
  }
  ctx.strokeStyle = mix(skin, "#A8503A", 0.5);
  ctx.lineWidth = 4.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(2, y + 20);
  ctx.quadraticCurveTo(-8, y + 38, 6, y + 39);
  ctx.stroke();
  const my = y + (p.child ? 58 : 64);
  if (p.smile === "open") {
    ctx.fillStyle = "#8E2F33";
    ctx.beginPath();
    ctx.moveTo(-28, my - 4);
    ctx.quadraticCurveTo(0, my + 2, 28, my - 4);
    ctx.quadraticCurveTo(20, my + 28, 0, my + 28);
    ctx.quadraticCurveTo(-20, my + 28, -28, my - 4);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(-23, my - 2);
    ctx.quadraticCurveTo(0, my + 3, 23, my - 2);
    ctx.quadraticCurveTo(12, my + 9, 0, my + 9);
    ctx.quadraticCurveTo(-12, my + 9, -23, my - 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = "#A9423C";
    ctx.lineWidth = 5.4;
    ctx.beginPath();
    ctx.moveTo(-23, my);
    ctx.quadraticCurveTo(0, my + 19, 23, my);
    ctx.stroke();
  }
  if (p.glasses) {
    ctx.strokeStyle = "#3A3340";
    ctx.lineWidth = 5;
    for (const s of [-1, 1]) {
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.beginPath();
      ctx.arc(s * dx, y + 2, 29, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * (dx + 29), y - 4);
      ctx.lineTo(s * 96, y - 10);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-10, y);
    ctx.quadraticCurveTo(0, y - 7, 10, y);
    ctx.stroke();
  }
}

function hairBack(ctx: Ctx, style: Hair, color: string): void {
  ctx.fillStyle = darken(color, 0.22);
  if (style === "bob") ctx.fill(svg("M-122-40C-150 40-146 104-122 138C-90 150-60 146-44 130L44 130C60 146 90 150 122 138C146 104 150 40 122-40C110-150-110-150-122-40Z"));
  else if (style === "long") ctx.fill(svg("M-120-50C-150 60-156 190-150 300C-110 330-70 326-50 300L50 300C70 326 110 330 150 300C156 190 150 60 120-50C108-160-108-160-120-50Z"));
  else if (style === "bun") {
    disc(ctx, 8, -186, 54, color);
    ctx.fillStyle = darken(color, 0.14);
    ctx.fill(svg("M-112-20C-124 50-110 70-96 76L96 76C110 70 124 50 112-20C104-140-104-140-112-20Z"));
  } else if (style === "tails") {
    for (const s of [-1, 1]) {
      at(ctx, s * 112, 10, { flip: s < 0 }, () => {
        ctx.fillStyle = color;
        ctx.fill(svg("M0-22C46-34 78 6 70 62C66 100 44 122 26 126C34 96 22 70 4 52C-12 34-16-10 0-22Z"));
        disc(ctx, 2, -2, 15, "#E8604C");
      });
    }
  }
}

function hairFront(ctx: Ctx, style: Hair, color: string): void {
  const sheen = linear(ctx, -80, -170, 90, 20, [[0, lighten(color, 0.2)], [0.4, color], [1, darken(color, 0.12)]]);
  ctx.fillStyle = sheen;
  switch (style) {
    case "bob":
      ctx.fill(svg("M-112 74C-134 10-130-92-84-140C-40-184 52-186 94-136C132-92 134 12 112 74C108 30 104-12 92-46C44-44-14-66-44-106C-54-66-82-42-98-26C-108 8-110 44-112 74Z"));
      break;
    case "long":
      ctx.fill(svg("M-114 130C-136 30-134-90-84-142C-40-184 44-184 86-142C134-90 136 30 114 130C112 60 110-20 84-66C54-84 20-104-4-134C-24-100-58-78-84-62C-110-20-112 60-114 130Z"));
      break;
    case "bun":
      ctx.fill(svg("M-106 18C-122-50-108-128-54-156C-16-174 34-172 66-150C112-122 122-46 106 18C102-22 92-58 70-84C30-104-26-106-66-86C-90-60-102-24-106 18Z"));
      break;
    case "short":
      ctx.fill(svg("M-106 22C-124-34-122-104-92-140C-70-178-6-192 44-176C104-166 126-100 106 22C100-6 98-36 90-62C54-66 16-76-22-96C-40-76-70-62-88-54C-98-30-102-4-106 22Z"));
      break;
    case "crop":
      ctx.fill(svg("M-104 6C-116-46-108-116-60-148C-20-170 38-168 70-146C112-114 116-46 104 6C100-24 94-52 80-78C36-98-32-100-78-78C-94-52-100-22-104 6Z"));
      break;
    case "bowl":
      ctx.fill(svg("M-116 44C-138-60-110-168 0-170C110-168 138-60 116 44C110 24 106-8 102-34C60-52-58-52-102-34C-106-8-110 24-116 44Z"));
      break;
    case "tails":
      ctx.fill(svg("M-112 26C-128-64-96-162 0-164C96-162 128-64 112 26C106-10 98-44 78-66C44-74 14-94 0-128C-16-94-46-74-80-64C-98-42-106-10-112 26Z"));
      break;
  }
}

function clothes(ctx: Ctx, wear: Wear, color: string, under: string, skin: string): void {
  const body = "M-228 660L-228 480C-230 330-206 262-124 232C-88 220-64 210-50 190C-34 222 34 222 50 190C64 210 88 220 124 232C206 262 230 330 228 480L228 660Z";
  const cloth = linear(ctx, -200, 200, 220, 480, [[0, lighten(color, 0.1)], [1, darken(color, 0.14)]]);
  if (wear === "blazer" || wear === "shirt") {
    const outer = wear === "shirt" ? linear(ctx, -200, 200, 220, 480, [[0, "#FFFFFF"], [1, "#DCE3EE"]]) : cloth;
    ctx.fillStyle = under;
    ctx.fill(svg("M-70 206C-40 240 40 240 70 206L90 660L-90 660Z"));
    ctx.fillStyle = outer;
    if (wear === "blazer") {
      ctx.fill(svg("M-228 660L-228 480C-230 330-206 262-124 232C-96 222-74 214-60 200L0 372L60 200C74 214 96 222 124 232C206 262 230 330 228 480L228 660Z"));
      // Lapels
      ctx.fillStyle = darken(color, 0.22);
      ctx.fill(svg("M-60 200L-98 226L-84 292L-62 296L-8 392L0 372Z"));
      ctx.fill(svg("M60 200L98 226L84 292L62 296L8 392L0 372Z"));
    } else ctx.fill(svg(body));
    // Collar
    ctx.fillStyle = wear === "shirt" ? "#FFFFFF" : lighten(under, 0.4);
    ctx.strokeStyle = "rgba(60,72,104,0.22)";
    ctx.lineWidth = 3;
    for (const s of ["M-48 180L-70 208L-30 254L0 224Z", "M48 180L70 208L30 254L0 224Z"]) {
      ctx.fill(svg(s));
      ctx.stroke(svg(s));
    }
    if (wear === "shirt") {
      ctx.strokeStyle = "rgba(60,72,104,0.2)";
      ctx.beginPath();
      ctx.moveTo(0, 226);
      ctx.lineTo(0, 660);
      ctx.stroke();
      for (const y of [270, 330, 390, 450]) disc(ctx, 8, y, 4, "rgba(60,72,104,0.35)");
    }
    return;
  }
  ctx.fillStyle = cloth;
  ctx.fill(svg(body));
  if (wear === "knit") {
    ctx.strokeStyle = darken(color, 0.18);
    ctx.lineWidth = 15;
    ctx.lineCap = "round";
    ctx.stroke(svg("M-58 200C-42 240 42 240 58 200"));
    ctx.strokeStyle = alpha(darken(color, 0.4), 0.18);
    ctx.lineWidth = 3;
    for (let i = -4; i <= 4; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 44, 300 + Math.abs(i) * -2);
      ctx.quadraticCurveTo(i * 47, 400, i * 48, 480);
      ctx.stroke();
    }
  } else if (wear === "dress") {
    ctx.fillStyle = skin;
    ctx.fill(svg("M-84 218C-60 300 60 300 84 218C60 212 50 200 46 180L-46 180C-50 200-60 212-84 218Z"));
    ctx.strokeStyle = darken(color, 0.2);
    ctx.lineWidth = 5;
    ctx.stroke(svg("M-86 220C-60 302 60 302 86 220"));
  } else {
    // Standing collar with a knot button and a slanted opening.
    ctx.fillStyle = darken(color, 0.12);
    ctx.fill(svg("M-52 158C-30 188 30 188 52 158L58 206C40 232-40 232-58 206Z"));
    ctx.strokeStyle = "#E9C987";
    ctx.lineWidth = 5;
    ctx.stroke(svg("M-54 162C-30 192 30 192 54 162"));
    ctx.stroke(svg("M0 226C30 262 90 268 138 262"));
    disc(ctx, 4, 232, 9, "#E9C987");
    disc(ctx, 72, 262, 8, "#E9C987");
  }
}

// ---------------------------------------------------------------------------------------------
// Portraits and groups
// ---------------------------------------------------------------------------------------------

export const NORA: Person = { hair: "bob", hairColor: "#2B2333", skin: "#F4CDAF", wear: "blazer", color: "#2B3D5C", under: "#F5F7FB" };
export const IAN: Person = { hair: "short", hairColor: "#26222B", skin: "#EBBE99", wear: "shirt", glasses: true };
export const SUMMER: Person = { hair: "long", hairColor: "#3A2A2C", skin: "#F6D2B6", wear: "blazer", color: "#4B5568", under: "#FFFFFF" };

/** Head-and-shoulders photo, as for an ID or a résumé (`w` : `h` about 7 : 9). */
export function portrait(ctx: Ctx, w: number, h: number, p: Person, background: readonly [string, string] = ["#E6EDF6", "#C8D6E8"]): void {
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h, [[0, background[0]], [1, background[1]]]));
  const k = Math.min(w / 440, h / 556);
  at(ctx, w / 2, h - 340 * k, { scale: k }, () => person(ctx, p));
}

/** Three generations, for family pictures. */
export function family(ctx: Ctx, w: number, h: number, palette: { sky: readonly [string, string]; clothes: readonly [string, string, string, string]; /** Higher in the picture, share of its height. */ lift?: number }): void {
  fillBox(ctx, { x: 0, y: 0, w, h }, linear(ctx, 0, 0, 0, h, [[0, palette.sky[0]], [1, palette.sky[1]]]));
  const k = Math.max(Math.min(w / 1000, h / 820), h / 1120);
  // Soft lights in the background
  for (const [x, y, r, a] of [[0.12, 0.18, 0.09, 0.35], [0.3, 0.08, 0.05, 0.3], [0.86, 0.14, 0.1, 0.3], [0.66, 0.07, 0.05, 0.35], [0.96, 0.4, 0.06, 0.25], [0.03, 0.46, 0.05, 0.25]] as const) {
    disc(ctx, x * w, y * h, r * w, `rgba(255,255,255,${a})`);
  }
  const [a, b, c, d] = palette.clothes;
  const put = (x: number, y: number, s: number, p: Person) => at(ctx, w / 2 + x * k, h * (1 - (palette.lift ?? 0)) + y * k, { scale: s * k }, () => person(ctx, p));
  put(-262, -420, 0.86, { hair: "bun", hairColor: "#A9A6AE", skin: "#F0C7A6", wear: "mandarin", color: a, glasses: true });
  put(262, -462, 0.94, { hair: "short", hairColor: "#2A262E", skin: "#E9BC96", wear: "knit", color: b });
  put(12, -432, 0.86, { hair: "long", hairColor: "#33262B", skin: "#F5CFB3", wear: "knit", color: c, smile: "open" });
  put(-112, -205, 0.66, { hair: "tails", hairColor: "#30242A", skin: "#F7D6BC", wear: "knit", color: d, child: true, smile: "open" });
  put(150, -196, 0.64, { hair: "bowl", hairColor: "#2A2228", skin: "#F3CBAA", wear: "knit", color: mix(b, "#ffffff", 0.25), child: true });
}
