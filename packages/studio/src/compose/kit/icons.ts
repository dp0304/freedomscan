/** Line icons on a 24 × 24 grid, drawn for this package. */
import type { Ctx } from "../types.ts";
import { type Paint, svg } from "./draw.ts";

const CLOUD = "M7 17.5A4.2 4.2 0 0 1 6.6 9.1A5.6 5.6 0 0 1 17.3 8.4A4.6 4.6 0 0 1 17 17.5Z";
const CLOUD_UP = "M7.4 14.5A3.7 3.7 0 0 1 7 7.1A5 5 0 0 1 16.6 6.4A4.1 4.1 0 0 1 16.4 14.5Z";

export const ICONS = {
  pin: "M12 21.4C12 21.4 19 15.2 19 9.9A7 7 0 0 0 5 9.9C5 15.2 12 21.4 12 21.4ZM14.6 9.9A2.6 2.6 0 1 1 9.4 9.9A2.6 2.6 0 1 1 14.6 9.9Z",
  clock: "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM12 6.8V12L15.4 14.1",
  person: "M16.1 8.1A4.1 4.1 0 1 1 7.9 8.1A4.1 4.1 0 1 1 16.1 8.1ZM4.6 20.4C5.2 16.8 8.2 14.9 12 14.9C15.8 14.9 18.8 16.8 19.4 20.4",
  building: "M5 20.8V4H14V20.8M14 9.5H19.5V20.8M2.8 20.8H21.2M8.2 8H10.8M8.2 11.8H10.8M8.2 15.6H10.8M16.8 13.2V13.3M16.8 16.8V16.9",
  note: "M6 3.5H14.5L19 8V20.5H6ZM14.5 3.5V8H19M9 12.5H16M9 16H13.5",
  check: "M5 12.6L10 17.4L19.2 7",
  cross: "M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5",
  alert: "M12 6V13.4M12 17.6V17.7",
  camera: "M3.8 7.8H7.6L9.2 5H14.8L16.4 7.8H20.2V19H3.8ZM15.5 13.2A3.5 3.5 0 1 1 8.5 13.2A3.5 3.5 0 1 1 15.5 13.2Z",
  phone: "M7.3 3.7L10 4.6L10.9 8.5L9 10.2C10 12.2 11.8 14 13.8 15L15.5 13.1L19.4 14L20.3 16.7C20.3 18.8 18.7 20.3 16.8 20.2C10 19.7 4.3 14 3.8 7.2C3.7 5.3 5.2 3.7 7.3 3.7Z",
  mail: "M3.5 5.8H20.5V18.4H3.5ZM3.9 6.4L12 12.8L20.1 6.4",
  globe: "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM3.2 12H20.8M12 3C9.2 5.8 8.2 8.8 8.2 12C8.2 15.2 9.2 18.2 12 21C14.8 18.2 15.8 15.2 15.8 12C15.8 8.8 14.8 5.8 12 3Z",
  calendar: "M4 5.8H20V20.2H4ZM4 10.4H20M8.4 3.4V7.6M15.6 3.4V7.6",
  box: "M12 3L20.4 7.5V16.5L12 21L3.6 16.5V7.5ZM3.6 7.5L12 12L20.4 7.5M12 12V21M7.8 5.3L16.3 9.8",
  heart: "M12 20.3C12 20.3 3.4 15.2 3.4 9.1A4.7 4.7 0 0 1 12 6.6A4.7 4.7 0 0 1 20.6 9.1C20.6 15.2 12 20.3 12 20.3Z",
  star: "M12 3.2L14.7 8.8L20.8 9.6L16.3 13.9L17.5 20L12 17L6.5 20L7.7 13.9L3.2 9.6L9.3 8.8Z",
  sun: "M16.3 12A4.3 4.3 0 1 1 7.7 12A4.3 4.3 0 1 1 16.3 12ZM12 2.4V4.6M12 19.4V21.6M2.4 12H4.6M19.4 12H21.6M5.2 5.2L6.8 6.8M17.2 17.2L18.8 18.8M5.2 18.8L6.8 17.2M17.2 6.8L18.8 5.2",
  partly: "M8.4 19A3.7 3.7 0 0 1 8 11.6A5 5 0 0 1 17.6 10.9A4.1 4.1 0 0 1 17.4 19ZM5.2 10.4A4 4 0 0 1 11 5.4M7.8 1.9V3.4M2.2 7.5L3.6 8.1M3.7 3.6L4.8 4.7M12.2 3.2L11.4 4.3",
  cloud: CLOUD,
  rain: `${CLOUD_UP}M8.6 17.4L7.4 20.8M12.6 17.4L11.4 20.8M16.6 17.4L15.4 20.8`,
  thunder: `${CLOUD_UP}M12.6 13.2L9.8 17.4H13L10.6 21.6`,
  snow: `${CLOUD_UP}M8.2 18V18.1M12 20.4V20.5M15.8 18V18.1M12 17.2V17.3M8.2 21.2V21.3M15.8 21.2V21.3`,
  fog: "M4 7.5H20M6.4 12H17.6M4 16.5H20",
  wind: "M3.5 8.8H14A2.7 2.7 0 1 0 11.5 5M3.5 12.6H18A2.8 2.8 0 1 1 15.5 16.6M3.5 16.4H10.6",
  moon: "M19.6 14.3A8.1 8.1 0 1 1 9.7 4.4A6.6 6.6 0 0 0 19.6 14.3Z",
  compass: "M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12ZM15.9 8.1L13.7 13.7L8.1 15.9L10.3 10.3Z",
  mountain: "M2.4 19L9 6.6L13.2 14.2L15.6 10.4L21.6 19Z",
  helmet: "M4.4 16C4.4 10.8 7.8 7 12 7C16.2 7 19.6 10.8 19.6 16M2.6 16H21.4V18.8H2.6ZM9.6 12V5.4H14.4V12",
  bowl: "M3.4 11.4H20.6C20.6 16.2 17 19.6 12 19.6C7 19.6 3.4 16.2 3.4 11.4ZM9 8.2C8 7 10 5.8 9 4.4M13.6 8.2C12.6 7 14.6 5.8 13.6 4.4",
  clipboard: "M6 5H18V20.8H6ZM9 3.2H15V6.8H9ZM9 11.2H15M9 15.2H13",
  medical: "M9.4 4.4H14.6V9.4H19.6V14.6H14.6V19.6H9.4V14.6H4.4V9.4H9.4Z",
  link: "M9.6 14.4L14.4 9.6M10.6 6.8L12.5 4.9A4.7 4.7 0 0 1 19.1 11.5L17.2 13.4M13.4 17.2L11.5 19.1A4.7 4.7 0 0 1 4.9 12.5L6.8 10.6",
  briefcase: "M3.4 7.8H20.6V19.2H3.4ZM8.8 7.8V4.8H15.2V7.8M3.4 12.6H20.6M12 11.4V13.8",
  cap: "M2.4 9.4L12 5L21.6 9.4L12 13.8ZM6.4 11.4V16.2C8 18.2 16 18.2 17.6 16.2V11.4M21.6 9.4V15",
  award: "M17.4 9.2A5.4 5.4 0 1 1 6.6 9.2A5.4 5.4 0 1 1 17.4 9.2ZM8.8 13.8L7.4 21L12 18.6L16.6 21L15.2 13.8",
  tool: "M14.8 6.4A4.4 4.4 0 0 0 9 11.8L3.8 17L7 20.2L12.2 15A4.4 4.4 0 0 0 17.6 9.2L14.8 12L12 9.2Z",
  book: "M12 6.4C10 4.8 7 4.4 3.6 4.8V18.4C7 18 10 18.4 12 20C14 18.4 17 18 20.4 18.4V4.8C17 4.4 14 4.8 12 6.4ZM12 6.4V20",
  chat: "M4 5H20V16.4H11.6L7.2 20.2V16.4H4Z",
  wifi: "M2.8 9.4C8 4.6 16 4.6 21.2 9.4M6 12.9C9.4 9.8 14.6 9.8 18 12.9M9.2 16.3C10.9 14.8 13.1 14.8 14.8 16.3M12 19.4V19.5",
} as const;
export type IconName = keyof typeof ICONS;

/** Draw an icon into the square at (`x`, `y`). `weight` is the line width on the 24-unit grid. */
export function icon(ctx: Ctx, name: IconName, x: number, y: number, size: number, color: Paint, o: { weight?: number; fill?: Paint } = {}): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  const p = svg(ICONS[name]);
  if (o.fill) {
    ctx.fillStyle = o.fill;
    ctx.fill(p);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = o.weight ?? 1.8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(p);
  ctx.restore();
}

/** The picture for a weather word in Chinese or English. */
export function weatherIcon(text: string, hour = 12): IconName {
  const t = text.toLowerCase();
  if (/雷|thunder|storm/.test(t)) return "thunder";
  if (/雪|冰雹|snow|sleet|hail/.test(t)) return "snow";
  if (/雨|rain|drizzle|shower/.test(t)) return "rain";
  if (/霧|雾|霾|沙|塵|尘|fog|mist|haze|smog|dust/.test(t)) return "fog";
  if (/風|风|wind|breez/.test(t)) return "wind";
  if (/多雲|多云|晴時|晴时|partly|mostly/.test(t)) return "partly";
  if (/陰|阴|雲|云|cloud|overcast|gray|grey/.test(t)) return "cloud";
  return hour >= 19 || hour < 5 ? "moon" : "sun";
}
