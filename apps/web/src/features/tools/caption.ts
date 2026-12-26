/** A page or photo with marks on it and lines below that say what they mean: the picture people pass on. */

export const CAPTION_FONT = "system-ui, sans-serif";
/** Always on white, whatever the app looks like. */
export const INK = "#101828";
export const DIM = "#475467";
const RULE = "#e4e7ec";

/** To write on. A canvas outside the page doesn't know the page's language, and without it Chinese gets the letters and commas of the mainland. */
export function writing(width = 8, height = 8): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  canvas.lang = document.documentElement.lang;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("Canvas is not available in this browser");
  return g;
}

/** Lines that fit; words of Latin script and numbers stay whole. */
export function wrapped(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const piece of text.match(/[\p{Script=Latin}\p{N}.,:;!?'’%$/()+-]+\s*|\s+|[^\s]/gu) ?? []) {
    if (line && g.measureText(line + piece.trimEnd()).width > width) {
      out.push(line.trimEnd());
      line = piece.trimStart();
    } else line += piece;
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}

/** A number in a dot, with a white rim so that it stands out from any photo. */
export function badge(g: CanvasRenderingContext2D, n: number, x: number, y: number, r: number, color: string): void {
  g.beginPath();
  g.arc(x, y, r * 1.16, 0, 7);
  g.fillStyle = "#fff";
  g.fill();
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = color;
  g.fill();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `700 ${r * (n > 99 ? 0.85 : n > 9 ? 1.05 : 1.25)}px ${CAPTION_FONT}`;
  g.fillText(String(n), x, y + r * 0.06);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
}

/** The picture on a sheet of white with `foot` pixels of room below it. */
export function withFoot(picture: HTMLCanvasElement, foot: number): CanvasRenderingContext2D {
  const g = writing(picture.width, picture.height + Math.ceil(foot));
  g.fillStyle = "#fff";
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  g.drawImage(picture, 0, 0);
  g.fillStyle = RULE;
  g.fillRect(0, picture.height, g.canvas.width, Math.max(1, Math.min(picture.width, picture.height) / 700));
  return g;
}
